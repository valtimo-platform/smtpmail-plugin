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
import { MailError, mapSendError } from "../src/errors.js";

const smtpError = (code: string | undefined, responseCode?: number, response?: string) =>
  Object.assign(new Error("boom"), { code, responseCode, response });

describe("mapSendError", () => {
  it.each([
    ["EAUTH 535", smtpError("EAUTH", 535), "PROVIDER_AUTH_FAILED"],
    ["ENOAUTH", smtpError("ENOAUTH"), "PROVIDER_AUTH_FAILED"],
    ["530 at MAIL FROM", smtpError("EENVELOPE", 530), "PROVIDER_AUTH_FAILED"],
    ["ECONNECTION", smtpError("ECONNECTION"), "PROVIDER_UNAVAILABLE"],
    ["ETIMEDOUT", smtpError("ETIMEDOUT"), "PROVIDER_UNAVAILABLE"],
    ["ESOCKET", smtpError("ESOCKET"), "PROVIDER_UNAVAILABLE"],
    ["EDNS", smtpError("EDNS"), "PROVIDER_UNAVAILABLE"],
    ["ETLS", smtpError("ETLS"), "PROVIDER_UNAVAILABLE"],
    ["ECONNREFUSED", smtpError("ECONNREFUSED"), "PROVIDER_UNAVAILABLE"],
    ["5xx reply to DATA", smtpError("EMESSAGE", 554), "PROVIDER_REJECTED"],
    ["552 size exceeded", smtpError("EMESSAGE", 552), "PROVIDER_REJECTED"],
    ["503 bad sequence", smtpError("EPROTOCOL", 503), "PROVIDER_UNAVAILABLE"],
    ["503 without a network code", smtpError("EMESSAGE", 503), "PROVIDER_UNAVAILABLE"],
    ["4xx reply to DATA", smtpError("EMESSAGE", 451), "PROVIDER_UNAVAILABLE"],
    ["ETIMEDOUT with a 421", smtpError("ETIMEDOUT", 421), "PROVIDER_UNAVAILABLE"],
    ["5xx recipient reject", smtpError("EENVELOPE", 550), "PROVIDER_REJECTED"],
    ["4xx recipient reject", smtpError("EENVELOPE", 452), "PROVIDER_REJECTED"],
    ["ECONFIG", smtpError("ECONFIG"), "INVALID_CONFIGURATION"],
    ["unknown error", new Error("?"), "PROVIDER_UNAVAILABLE"],
    ["non-error value", "string thrown", "PROVIDER_UNAVAILABLE"],
  ])("%s", (_name, err, expected) => {
    expect(mapSendError(err).code).toBe(expected);
  });

  it("passes a MailError through", () => {
    const err = new MailError("INVALID_PAYLOAD", "x");
    expect(mapSendError(err)).toBe(err);
  });

  it("keeps the server's reply text out of the message", () => {
    const mapped = mapSendError(smtpError("EENVELOPE", 550, "550 5.1.1 <jane@example.com>: Recipient unknown"));
    expect(mapped.message).toBe("SMTP server rejected the sender or recipients (550 EENVELOPE)");
    expect(mapped.message).not.toContain("jane@example.com");
  });
});
