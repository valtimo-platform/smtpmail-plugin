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

export type MailErrorCode =
  | "UNSUPPORTED_FIELD"
  | "INVALID_PAYLOAD"
  | "INVALID_CONFIGURATION"
  | "PROVIDER_AUTH_FAILED"
  | "PROVIDER_REJECTED"
  | "PROVIDER_UNAVAILABLE";

export class MailError extends Error {
  constructor(
    readonly code: MailErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MailError";
  }
}

export const invalidPayload = (message: string) => new MailError("INVALID_PAYLOAD", message);

const AUTH_CODES = new Set(["EAUTH", "ENOAUTH", "EOAUTH2"]);
// 530 authentication required, 534 mechanism too weak, 535 credentials invalid.
const AUTH_RESPONSE_CODES = new Set([530, 534, 535]);
const NETWORK_CODES = new Set([
  "ECONNECTION",
  "ETIMEDOUT",
  "ESOCKET",
  "EDNS",
  "ETLS",
  "EREQUIRETLS",
  "EPROTOCOL",
  "EPROXY",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
]);

interface SmtpErrorLike {
  code?: unknown;
  responseCode?: unknown;
}

/**
 * Maps a nodemailer failure onto the contract's error codes. Messages carry only codes: the
 * server's reply text can echo recipient addresses.
 */
export function mapSendError(err: unknown): MailError {
  if (err instanceof MailError) return err;
  const e = (typeof err === "object" && err !== null ? err : {}) as SmtpErrorLike;
  const code = typeof e.code === "string" ? e.code : undefined;
  const responseCode = typeof e.responseCode === "number" ? e.responseCode : undefined;
  const detail = [responseCode, code].filter((v) => v !== undefined).join(" ");
  const suffix = detail ? ` (${detail})` : "";

  if ((code && AUTH_CODES.has(code)) || (responseCode && AUTH_RESPONSE_CODES.has(responseCode))) {
    return new MailError("PROVIDER_AUTH_FAILED", `SMTP server refused the login${suffix}`);
  }
  if (code === "EENVELOPE") {
    return new MailError("PROVIDER_REJECTED", `SMTP server rejected the sender or recipients${suffix}`);
  }
  if (code === "ECONFIG") {
    return new MailError("INVALID_CONFIGURATION", `Invalid SMTP configuration${suffix}`);
  }
  if (code && NETWORK_CODES.has(code)) {
    return new MailError("PROVIDER_UNAVAILABLE", `SMTP connection failed${suffix}`);
  }
  // RFC 5321: 5yz is permanent, 4yz transient. 503 (bad sequence) only says the session was off.
  if (responseCode !== undefined && responseCode >= 500 && responseCode !== 503) {
    return new MailError("PROVIDER_REJECTED", `SMTP server rejected the message${suffix}`);
  }
  if (responseCode !== undefined && responseCode >= 400) {
    return new MailError("PROVIDER_UNAVAILABLE", `SMTP server temporarily refused the message${suffix}`);
  }
  return new MailError("PROVIDER_UNAVAILABLE", `Sending the mail failed${suffix}`);
}
