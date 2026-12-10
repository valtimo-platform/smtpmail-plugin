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

import type { SMTPTransportOptions } from "nodemailer";
import { type Address, containsControlChars, isValidEmail } from "./address.js";
import { MailError } from "./errors.js";

export interface SmtpSettings {
  host: string;
  port: number;
  protocol: "smtp" | "smtps";
  auth: boolean;
  username: string | undefined;
  password: string | undefined;
  startTlsEnable: boolean;
}

const DEFAULT_PORT = 25;
const IMPLICIT_TLS_PORT = 465;
// Same as the classic plugin. RFC 5321 4.5.3.2: a relay may take up to 10 minutes to accept the data.
const CONNECTION_TIMEOUT_MS = 10_000;
const SOCKET_TIMEOUT_MS = 600_000;

const invalidConfiguration = (message: string) => new MailError("INVALID_CONFIGURATION", message);

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function booleanOr(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

export function parseSmtpSettings(properties: Record<string, unknown>): SmtpSettings {
  const host = optionalString(properties.host)?.trim();
  if (!host) throw invalidConfiguration("The configuration has no SMTP host");

  const rawPort = properties.port ?? DEFAULT_PORT;
  const port = typeof rawPort === "string" ? Number(rawPort) : rawPort;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw invalidConfiguration("The SMTP port must be an integer between 1 and 65535");
  }

  const protocol = (optionalString(properties.protocol) ?? "smtp").trim().toLowerCase();
  if (protocol !== "smtp" && protocol !== "smtps") {
    throw invalidConfiguration(`Unsupported protocol '${protocol}', use smtp or smtps`);
  }

  const auth = booleanOr(properties.auth, true);
  const username = optionalString(properties.username);
  const password = optionalString(properties.password);
  if (auth && (!username || !password)) {
    throw invalidConfiguration("Authentication is on but the username or password is empty");
  }

  return {
    host,
    port,
    protocol,
    auth,
    username,
    password,
    startTlsEnable: booleanOr(properties.startTlsEnable, true),
  };
}

/** The configured fallback sender, used when a mail names none. */
export function parseDefaultFrom(properties: Record<string, unknown>): Address | undefined {
  const email = optionalString(properties.defaultFrom)?.trim();
  const name = optionalString(properties.defaultFromName)?.trim();
  if (!email) return undefined;
  if (containsControlChars(email) || !isValidEmail(email)) {
    throw invalidConfiguration("The default sender address of the configuration is invalid");
  }
  if (containsControlChars(name)) {
    throw invalidConfiguration("The default sender name of the configuration must not contain CR or LF characters");
  }
  return name ? { email, name } : { email };
}

export function toTransportOptions(settings: SmtpSettings): SMTPTransportOptions {
  // Port 465 is implicit TLS (RFC 8314); any other port must upgrade with STARTTLS, never fall back.
  const secure = settings.protocol === "smtps" || (settings.startTlsEnable && settings.port === IMPLICIT_TLS_PORT);
  return {
    host: settings.host,
    port: settings.port,
    secure,
    requireTLS: settings.startTlsEnable && !secure,
    // Like JavaMail: no STARTTLS unless it is switched on.
    ignoreTLS: !settings.startTlsEnable,
    // Credentials only when authentication is on, so nodemailer never logs in otherwise.
    auth: settings.auth ? { user: settings.username, pass: settings.password } : undefined,
    connectionTimeout: CONNECTION_TIMEOUT_MS,
    socketTimeout: SOCKET_TIMEOUT_MS,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}
