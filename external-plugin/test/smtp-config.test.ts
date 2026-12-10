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

import { describe, expect, it } from "vitest";
import { MailError } from "../src/errors.js";
import { parseDefaultFrom, parseSmtpSettings, toTransportOptions } from "../src/smtp-config.js";

const options = (properties: Record<string, unknown>) => toTransportOptions(parseSmtpSettings(properties));
const creds = { username: "user", password: "secret" };

describe("SMTP settings", () => {
  it("applies the classic defaults: port 25, smtp, auth on, STARTTLS required", () => {
    expect(options({ host: " smtp.example.com ", ...creds })).toMatchObject({
      host: "smtp.example.com",
      port: 25,
      secure: false,
      requireTLS: true,
      ignoreTLS: false,
      auth: { user: "user", pass: "secret" },
      connectionTimeout: 10_000,
      socketTimeout: 600_000,
      logger: false,
      debug: false,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  });

  it("uses implicit TLS on port 465", () => {
    expect(options({ host: "h", port: 465, ...creds })).toMatchObject({ secure: true, requireTLS: false });
  });

  it("uses implicit TLS for smtps on any port", () => {
    expect(options({ host: "h", port: 2465, protocol: "SMTPS", ...creds })).toMatchObject({ secure: true });
  });

  it("does not attempt STARTTLS when it is off", () => {
    expect(options({ host: "h", port: 1025, startTlsEnable: false, auth: false })).toMatchObject({
      secure: false,
      requireTLS: false,
      ignoreTLS: true,
      auth: undefined,
    });
  });

  it("does not hand over credentials when authentication is off", () => {
    expect(options({ host: "h", auth: false, ...creds }).auth).toBeUndefined();
  });

  it.each([
    ["no host", { host: " ", ...creds }],
    ["an invalid port", { host: "h", port: 0, ...creds }],
    ["a non-integer port", { host: "h", port: "abc", ...creds }],
    ["an unsupported protocol", { host: "h", protocol: "lmtp", ...creds }],
    ["auth without a password", { host: "h", username: "user" }],
  ])("refuses %s", (_name, properties) => {
    let error: unknown;
    try {
      parseSmtpSettings(properties);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(MailError);
    expect((error as MailError).code).toBe("INVALID_CONFIGURATION");
    expect((error as MailError).message).not.toContain("secret");
  });
});

describe("default sender", () => {
  it("is absent when not configured", () => {
    expect(parseDefaultFrom({})).toBeUndefined();
    expect(parseDefaultFrom({ defaultFrom: " ", defaultFromName: "Ignored" })).toBeUndefined();
  });

  it("reads the address and the optional name", () => {
    expect(parseDefaultFrom({ defaultFrom: " noreply@example.com " })).toEqual({ email: "noreply@example.com" });
    expect(parseDefaultFrom({ defaultFrom: "noreply@example.com", defaultFromName: "Gemeente" })).toEqual({
      email: "noreply@example.com",
      name: "Gemeente",
    });
  });

  it.each([
    ["an invalid address", { defaultFrom: "nope" }],
    ["CR/LF in the name", { defaultFrom: "a@example.com", defaultFromName: "a\r\nb" }],
  ])("refuses %s", (_name, properties) => {
    let error: unknown;
    try {
      parseDefaultFrom(properties);
    } catch (e) {
      error = e;
    }
    expect((error as MailError).code).toBe("INVALID_CONFIGURATION");
  });
});
