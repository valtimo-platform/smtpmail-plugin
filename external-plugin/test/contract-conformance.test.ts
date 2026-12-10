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


import { runMailConformance, runMailProvidesCheck } from "@valtimo/plugin-contracts/testing";
import type { SendMailOptions } from "nodemailer";
import { describe } from "vitest";
import { runContractCall, SEND_RENDERED } from "../src/handlers.js";
import type { MailTransport } from "../src/mailer.js";
import { manifest } from "../src/manifest.js";
import type { ConfigRecord } from "../src/store.js";

const record: ConfigRecord = {
  configurationId: "11111111-1111-1111-1111-111111111111",
  pluginId: manifest.pluginId,
  pluginVersion: manifest.version,
  title: "SMTP (conformance)",
  properties: { host: "smtp.example.com", port: 587, auth: false, defaultFrom: "noreply@example.com" },
  gzacBaseUrl: "http://gzac:8080",
  ownerId: null,
};

const transport = (): MailTransport => ({
  async sendMail(message: SendMailOptions) {
    return { messageId: `<${String(message.subject ?? "").length}@example.com>`, rejected: [] };
  },
  close() {},
});

const silent = { info() {}, warn() {} };

describe("nl.gzac.mail@1", () => {
  runMailProvidesCheck(manifest);

  runMailConformance({
    operation: SEND_RENDERED,
    capabilities: ["multipleTo", "cc", "bcc", "replyTo", "from", "attachments", "html", "text", "htmlAndText"],
    call: (payload) => runContractCall(SEND_RENDERED, record, payload, transport, silent),
  });
});
