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

import type { FastifyInstance } from "fastify";
import type { SendMailOptions, SMTPTransportOptions } from "nodemailer";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { computeBodyHash, computeSignature } from "../src/hmac.js";
import type { MailTransport } from "../src/mailer.js";
import { CONTENT_HASH, PLUGIN_ID, PLUGIN_VERSION } from "../src/manifest.js";

const SECRET = "test-secret-0123456789";
const CONFIG_ID = "11111111-1111-1111-1111-111111111111";
const BASE = `/plugins/${PLUGIN_ID}/${PLUGIN_VERSION}`;

interface StubState {
  options: SMTPTransportOptions[];
  sent: SendMailOptions[];
  closed: number;
  fail?: unknown;
}

function stubFactory(state: StubState) {
  return (options: SMTPTransportOptions): MailTransport => {
    state.options.push(options);
    return {
      async sendMail(message) {
        state.sent.push(message);
        if (state.fail) throw state.fail;
        return { messageId: "<abc@example.com>", rejected: [] };
      },
      close() {
        state.closed++;
      },
    };
  };
}

let tick = 0;
function signedHeaders(method: string, path: string, body = "") {
  // Distinct timestamps keep repeated identical requests clear of the replay check.
  const timestamp = new Date(Date.now() + tick++).toISOString();
  return {
    "content-type": "application/json",
    "x-valtimo-timestamp": timestamp,
    "x-valtimo-signature": computeSignature(SECRET, method, path, timestamp, computeBodyHash(body)),
  };
}

async function signed(app: FastifyInstance, method: "GET" | "POST" | "DELETE", url: string, body?: unknown) {
  const payload = body === undefined ? "" : JSON.stringify(body);
  const headers = signedHeaders(method, url.split("?")[0]!, payload);
  if (!payload) delete (headers as Partial<typeof headers>)["content-type"];
  return app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
}

const smtpProperties = { host: "smtp.example.com", port: 587, username: "user", password: "pw-secret" };

async function pushConfig(app: FastifyInstance, extra: Record<string, unknown> = {}) {
  return signed(app, "POST", `/api/host/configurations/${CONFIG_ID}`, {
    pluginId: PLUGIN_ID,
    pluginVersion: PLUGIN_VERSION,
    title: "SMTP (test)",
    properties: smtpProperties,
    serviceToken: "eyJ-token",
    gzacBaseUrl: "http://gzac:8080",
    ownerId: "owner-1",
    expectedContentHash: CONTENT_HASH,
    ...extra,
  });
}

describe("app routes", () => {
  let app: FastifyInstance;
  let state: StubState;

  beforeEach(async () => {
    state = { options: [], sent: [], closed: 0 };
    app = await buildApp({ appSecret: SECRET, transportFactory: stubFactory(state) });
  });

  afterEach(async () => {
    await app.close();
  });

  it("serves health unsigned", async () => {
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "UP" });
  });

  it("refuses unsigned discovery", async () => {
    const res = await app.inject({ method: "GET", url: "/api/host/plugins" });
    expect(res.statusCode).toBe(401);
  });

  it("serves discovery with manifest and content hash", async () => {
    const res = await signed(app, "GET", "/api/host/plugins");
    expect(res.statusCode).toBe(200);
    const [entry] = res.json();
    expect(entry.pluginId).toBe("ritense.smtp-mail");
    expect(entry.version).toBe(PLUGIN_VERSION);
    expect(entry.contentHash).toBe(CONTENT_HASH);
    expect(entry.manifest.provides[0].contract).toBe("nl.gzac.mail@1");
    expect(entry.manifest.configurationSchema.properties.password["x-secret"]).toBe(true);
  });

  it("stores a pushed configuration and lists only a summary", async () => {
    expect((await pushConfig(app)).statusCode).toBe(201);
    expect((await pushConfig(app)).statusCode).toBe(201);
    const res = await signed(app, "GET", "/api/host/configurations");
    expect(res.json()).toEqual([
      { configurationId: CONFIG_ID, pluginId: PLUGIN_ID, pluginVersion: PLUGIN_VERSION, ownerId: "owner-1" },
    ]);
    expect(res.body).not.toContain("pw-secret");
    expect(res.body).not.toContain("eyJ-token");
  });

  it("refuses a push without a service token", async () => {
    expect((await pushConfig(app, { serviceToken: undefined })).statusCode).toBe(400);
  });

  it("refuses a push pinned to another content hash", async () => {
    expect((await pushConfig(app, { expectedContentHash: "sha256:other" })).statusCode).toBe(409);
  });

  it("deletes a configuration", async () => {
    await pushConfig(app);
    expect((await signed(app, "DELETE", `/api/host/configurations/${CONFIG_ID}`)).statusCode).toBe(204);
    expect((await signed(app, "DELETE", `/api/host/configurations/${CONFIG_ID}`)).statusCode).toBe(404);
  });

  it("runs the send-mail action through the transport", async () => {
    await pushConfig(app);
    const res = await signed(app, "POST", `${BASE}/actions/send-mail`, {
      configurationId: CONFIG_ID,
      processInstanceId: "p-1",
      activityId: "SendMail",
      properties: {
        to: "Jane <jane@example.com>, john@example.com",
        cc: "",
        from: "noreply@example.com",
        fromName: "Gemeente",
        subject: "Hello",
        content: "<p>Hi</p>",
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "completed", result: { messageId: "<abc@example.com>" } });
    expect(state.options[0]).toMatchObject({ host: "smtp.example.com", port: 587, requireTLS: true });
    expect(state.sent[0]).toMatchObject({
      from: { name: "Gemeente", address: "noreply@example.com" },
      to: [{ name: "Jane", address: "jane@example.com" }, "john@example.com"],
      subject: "Hello",
      html: "<p>Hi</p>",
    });
    expect(state.closed).toBe(1);
  });

  it("uses the configured default sender when the action names none", async () => {
    await pushConfig(app, {
      properties: { ...smtpProperties, defaultFrom: "noreply@example.com", defaultFromName: "Gemeente" },
    });
    const res = await signed(app, "POST", `${BASE}/actions/send-mail`, {
      configurationId: CONFIG_ID,
      properties: { to: "a@example.com", subject: "s", content: "c" },
    });
    expect(res.statusCode).toBe(200);
    expect(state.sent[0]?.from).toEqual({ name: "Gemeente", address: "noreply@example.com" });
  });

  it("answers 422 when neither the action nor the configuration names a sender", async () => {
    await pushConfig(app);
    const res = await signed(app, "POST", `${BASE}/actions/send-mail`, {
      configurationId: CONFIG_ID,
      properties: { to: "a@example.com", subject: "s", content: "c" },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().errorCode).toBe("INVALID_PAYLOAD");
    expect(state.sent).toHaveLength(0);
  });

  it("answers 422 with a contract error code when the action fails", async () => {
    await pushConfig(app);
    state.fail = Object.assign(new Error("Invalid login"), { code: "EAUTH", responseCode: 535 });
    const res = await signed(app, "POST", `${BASE}/actions/send-mail`, {
      configurationId: CONFIG_ID,
      properties: { to: "a@example.com", from: "b@example.com", subject: "s", content: "c" },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ status: "error", errorCode: "PROVIDER_AUTH_FAILED" });
    expect(state.closed).toBe(1);
  });

  it("answers 404 CONFIGURATION_NOT_FOUND for an unknown configuration", async () => {
    const res = await signed(app, "POST", `${BASE}/actions/send-mail`, { configurationId: "nope", properties: {} });
    expect(res.statusCode).toBe(404);
    expect(res.json().errorCode).toBe("CONFIGURATION_NOT_FOUND");
  });

  it("serves the send-rendered contract operation", async () => {
    await pushConfig(app);
    const url = `${BASE}/contracts/nl.gzac.mail@1/send-rendered`;
    const res = await signed(app, "POST", url, {
      configurationId: CONFIG_ID,
      caller: { pluginId: "mail-facade", version: "0.1.0", configurationId: "c-2" },
      chain: ["c-2"],
      timeoutMs: 38_500,
      payload: {
        from: { email: "noreply@example.com" },
        to: [{ email: "jane@example.com", name: "Jane" }],
        bcc: [{ email: "archive@example.com" }],
        subject: "Decision",
        html: "<p>Granted</p>",
        text: "Granted",
        attachments: [{ filename: "decision.txt", contentType: "text/plain", contentBase64: "R3JhbnRlZA==" }],
        reference: "ref-1",
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "completed", result: { messageId: "<abc@example.com>" } });
    expect(state.sent[0]).toMatchObject({
      to: [{ name: "Jane", address: "jane@example.com" }],
      bcc: ["archive@example.com"],
      text: "Granted",
      attachments: [{ filename: "decision.txt", contentType: "text/plain", content: Buffer.from("Granted") }],
    });
  });

  it("answers 200 with an error for an unsupported field", async () => {
    await pushConfig(app);
    const res = await signed(app, "POST", `${BASE}/contracts/nl.gzac.mail@1/send-rendered`, {
      configurationId: CONFIG_ID,
      payload: { to: [{ email: "a@example.com" }], subject: "s", html: "h", templateId: "t" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: "error",
      errorCode: "UNSUPPORTED_FIELD",
      errorMessage: "SMTP does not support templateId",
    });
    expect(state.sent).toHaveLength(0);
  });

  it("maps a recipient rejection to PROVIDER_REJECTED", async () => {
    await pushConfig(app);
    state.fail = Object.assign(new Error("Recipient unknown"), { code: "EENVELOPE", responseCode: 550 });
    const res = await signed(app, "POST", `${BASE}/contracts/nl.gzac.mail@1/send-rendered`, {
      configurationId: CONFIG_ID,
      payload: { from: { email: "b@example.com" }, to: [{ email: "a@example.com" }], subject: "s", html: "h" },
    });
    expect(res.json()).toMatchObject({ status: "error", errorCode: "PROVIDER_REJECTED" });
  });

  it("uses the configured default sender for a contract call without from", async () => {
    await pushConfig(app, { properties: { ...smtpProperties, defaultFrom: "noreply@example.com" } });
    const res = await signed(app, "POST", `${BASE}/contracts/nl.gzac.mail@1/send-rendered`, {
      configurationId: CONFIG_ID,
      payload: { to: [{ email: "a@example.com" }], subject: "s", html: "h" },
    });
    expect(res.json()).toMatchObject({ status: "completed" });
    expect(state.sent[0]?.from).toEqual({ name: "noreply@example.com", address: "noreply@example.com" });
  });

  it("maps a permanent 554 reply to the message to PROVIDER_REJECTED", async () => {
    await pushConfig(app);
    state.fail = Object.assign(new Error("Message rejected"), { code: "EMESSAGE", responseCode: 554 });
    const res = await signed(app, "POST", `${BASE}/contracts/nl.gzac.mail@1/send-rendered`, {
      configurationId: CONFIG_ID,
      payload: { from: { email: "b@example.com" }, to: [{ email: "a@example.com" }], subject: "s", html: "h" },
    });
    expect(res.json()).toMatchObject({ status: "error", errorCode: "PROVIDER_REJECTED" });
  });

  it("refuses an operation it does not provide", async () => {
    await pushConfig(app);
    const res = await signed(app, "POST", `${BASE}/contracts/nl.gzac.mail@1/send-template`, {
      configurationId: CONFIG_ID,
      payload: {},
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().errorCode).toBe("CONTRACT_OPERATION_NOT_PROVIDED");
  });

  it("refuses another plugin version", async () => {
    await pushConfig(app);
    const res = await signed(app, "POST", `/plugins/${PLUGIN_ID}/9.9.9/contracts/nl.gzac.mail@1/send-rendered`, {
      configurationId: CONFIG_ID,
      payload: {},
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().errorCode).toBe("PLUGIN_NOT_LOADED");
  });

  it("refuses a replayed contract call", async () => {
    await pushConfig(app);
    const url = `${BASE}/contracts/nl.gzac.mail@1/send-rendered`;
    const payload = JSON.stringify({
      configurationId: CONFIG_ID,
      payload: { from: { email: "b@example.com" }, to: [{ email: "a@example.com" }], subject: "s", html: "h" },
    });
    const headers = signedHeaders("POST", url, payload);
    expect((await app.inject({ method: "POST", url, headers, payload })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url, headers, payload })).statusCode).toBe(401);
    expect(state.sent).toHaveLength(1);
  });

  it("refuses a body that does not match the signature", async () => {
    await pushConfig(app);
    const url = `${BASE}/actions/send-mail`;
    const headers = signedHeaders("POST", url, JSON.stringify({ configurationId: CONFIG_ID }));
    const res = await app.inject({ method: "POST", url, headers, payload: JSON.stringify({ configurationId: "other" }) });
    expect(res.statusCode).toBe(401);
  });

  it("serves the logo publicly", async () => {
    const res = await app.inject({ method: "GET", url: `${BASE}/logo` });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("image/svg+xml");
  });
});
