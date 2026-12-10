/*
 * Copyright 2026 Ritense BV, the Netherlands.
 *
 * Licensed under EUPL, Version 1.2 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * https://joinup.ec.europa.eu/collection/eupl/eupl-text-eupl-12
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" basis,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import Fastify, { type FastifyBaseLogger, type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import rawBody from "fastify-raw-body";
import { readFile } from "node:fs/promises";
import { createHmacAuthHook, HmacVerifier } from "./hmac.js";
import { runAction, runContractCall } from "./handlers.js";
import { type TransportFactory } from "./mailer.js";
import { CONTENT_HASH, LOGO_PATH, manifest, PLUGIN_ID, PLUGIN_VERSION, providesOperation } from "./manifest.js";
import { type ConfigRecord, ConfigStore } from "./store.js";

export interface AppDeps {
  appSecret: string;
  transportFactory: TransportFactory;
  store?: ConfigStore;
  logger?: boolean | { level: string };
}

const CORRELATION_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const LOGO_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

function withCorrelationId(request: FastifyRequest): FastifyBaseLogger {
  const value = request.headers["x-valtimo-correlation-id"];
  return typeof value === "string" && CORRELATION_ID_PATTERN.test(value)
    ? request.log.child({ correlationId: value })
    : request.log;
}

const bodyOf = (request: FastifyRequest) =>
  (request.body && typeof request.body === "object" ? request.body : {}) as Record<string, unknown>;

const nonEmptyString = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

type PluginParams = { pluginId: string; version: string };

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const fastify = Fastify({ logger: deps.logger ?? false });
  const store = deps.store ?? new ConfigStore();
  const hmac = createHmacAuthHook(new HmacVerifier(deps.appSecret));
  const pluginBase = "/plugins/:pluginId/:version";

  // Exact request bytes for the HMAC check, per route via `config: { rawBody: true }`.
  await fastify.register(rawBody, { field: "rawBody", global: false, encoding: false, runFirst: true });

  // Coded 404s tell GZAC "temporarily unavailable" apart from "no such route".
  const lookupRecord = (params: PluginParams, configurationId: unknown, reply: FastifyReply): ConfigRecord | null => {
    if (params.pluginId !== PLUGIN_ID || params.version !== PLUGIN_VERSION) {
      void reply.code(404).send({
        status: "error",
        errorCode: "PLUGIN_NOT_LOADED",
        errorMessage: `Plugin not loaded: ${params.pluginId}@${params.version}`,
      });
      return null;
    }
    const id = nonEmptyString(configurationId);
    if (!id) {
      void reply.code(400).send({ status: "error", errorCode: "INVALID_REQUEST", errorMessage: "Missing configurationId" });
      return null;
    }
    const record = store.get(id);
    if (!record) {
      void reply.code(404).send({
        status: "error",
        errorCode: "CONFIGURATION_NOT_FOUND",
        errorMessage: `Configuration not found: ${id}`,
      });
      return null;
    }
    return record;
  };

  fastify.get("/health", async () => ({ status: "UP" }));

  fastify.get("/api/host/plugins", { preHandler: hmac }, async () => [
    { pluginId: PLUGIN_ID, version: PLUGIN_VERSION, manifest, contentHash: CONTENT_HASH },
  ]);

  fastify.post<{ Params: { configId: string } }>(
    "/api/host/configurations/:configId",
    { preHandler: hmac, config: { rawBody: true } },
    async (request, reply) => {
      const body = bodyOf(request);
      const gzacBaseUrl = nonEmptyString(body.gzacBaseUrl);
      if (!nonEmptyString(body.serviceToken) || !gzacBaseUrl) {
        return reply.code(400).send({ error: "Missing required field: serviceToken and/or gzacBaseUrl" });
      }
      const pluginId = nonEmptyString(body.pluginId) ?? PLUGIN_ID;
      const pluginVersion = nonEmptyString(body.pluginVersion) ?? PLUGIN_VERSION;
      if (pluginId !== PLUGIN_ID || pluginVersion !== PLUGIN_VERSION) {
        return reply.code(400).send({ error: `This app serves ${PLUGIN_ID}@${PLUGIN_VERSION}, not ${pluginId}@${pluginVersion}` });
      }
      const expected = nonEmptyString(body.expectedContentHash);
      if (expected && expected !== CONTENT_HASH) {
        return reply.code(409).send({ error: "expectedContentHash does not match the plugin this app serves" });
      }
      const properties = body.properties && typeof body.properties === "object" ? body.properties : {};
      const record: ConfigRecord = {
        configurationId: request.params.configId,
        pluginId,
        pluginVersion,
        title: nonEmptyString(body.title),
        properties: properties as Record<string, unknown>,
        gzacBaseUrl,
        ownerId: nonEmptyString(body.ownerId),
      };
      store.set(record);
      request.log.debug({ configurationId: record.configurationId }, "Configuration pushed");
      return reply.code(201).send({ configurationId: record.configurationId });
    },
  );

  fastify.delete<{ Params: { configId: string } }>(
    "/api/host/configurations/:configId",
    { preHandler: hmac },
    async (request, reply) => {
      if (!store.delete(request.params.configId)) {
        return reply.code(404).send({ error: `Configuration not found: ${request.params.configId}` });
      }
      return reply.code(204).send();
    },
  );

  // Summaries only: one app can serve several GZACs that share the secret.
  fastify.get("/api/host/configurations", { preHandler: hmac }, async () =>
    store.list().map((r) => ({
      configurationId: r.configurationId,
      pluginId: r.pluginId,
      pluginVersion: r.pluginVersion,
      ownerId: r.ownerId,
    })),
  );

  fastify.post<{ Params: PluginParams & { actionKey: string } }>(
    `${pluginBase}/actions/:actionKey`,
    { preHandler: hmac, config: { rawBody: true } },
    async (request, reply) => {
      const body = bodyOf(request);
      const record = lookupRecord(request.params, body.configurationId, reply);
      if (!record) return reply;
      const properties = body.properties && typeof body.properties === "object" ? body.properties : {};
      const output = await runAction(
        request.params.actionKey,
        record,
        properties as Record<string, unknown>,
        deps.transportFactory,
        request.log,
      );
      // GZAC raises an incident on any non-2xx.
      return reply.code(output.status === "error" ? 422 : 200).send(output);
    },
  );

  fastify.post<{ Params: PluginParams & { contract: string; operation: string } }>(
    `${pluginBase}/contracts/:contract/:operation`,
    { preHandler: hmac, config: { rawBody: true } },
    async (request, reply) => {
      const { contract, operation } = request.params;
      const body = bodyOf(request);
      const record = lookupRecord(request.params, body.configurationId, reply);
      if (!record) return reply;
      if (!providesOperation(contract, operation)) {
        return reply.code(404).send({
          status: "error",
          errorCode: "CONTRACT_OPERATION_NOT_PROVIDED",
          errorMessage: `${PLUGIN_ID}@${PLUGIN_VERSION} does not provide operation '${operation}' of '${contract}'`,
        });
      }
      const output = await runContractCall(operation, record, body.payload, deps.transportFactory, withCorrelationId(request));
      // Plugin-level outcomes, errors included, answer 200; non-200 means refused.
      return reply.code(200).send(output);
    },
  );

  // Public, so GZAC's plugin pickers can show the logo.
  fastify.get<{ Params: PluginParams }>(`${pluginBase}/logo`, async (request, reply) => {
    if (request.params.pluginId !== PLUGIN_ID || request.params.version !== PLUGIN_VERSION) {
      return reply.code(404).send({ error: "Not found" });
    }
    return reply
      .header("Content-Type", "image/svg+xml")
      .header("Content-Security-Policy", LOGO_CSP)
      .header("X-Content-Type-Options", "nosniff")
      .header("Cache-Control", "public, max-age=3600")
      .header("Access-Control-Allow-Origin", "*")
      .send(await readFile(LOGO_PATH));
  });

  return fastify;
}
