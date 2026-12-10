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

import { invalidPayload } from "./errors.js";

export interface Address {
  email: string;
  name?: string;
}

// Same address rule as the classic plugin (ported from graph-mail): a dotted domain with an
// alphabetic TLD, or a single label such as localhost or mailhog.
const HOST_LABEL = "[a-zA-Z0-9](?:[a-zA-Z0-9\\-]{0,61}[a-zA-Z0-9])?";
const HOST = `(?:(?:${HOST_LABEL}\\.)+[a-zA-Z]{2,63}|${HOST_LABEL})`;
const EMAIL_REGEX = new RegExp(`^[a-zA-Z0-9._%+\\-]+@${HOST}$`);
const MAX_EMAIL_LENGTH = 254;

export function isValidEmail(value: string): boolean {
  return value.length <= MAX_EMAIL_LENGTH && !value.includes("..") && EMAIL_REGEX.test(value);
}

/** Header injection guard: CR or LF in any header-bearing field is refused. */
export function containsControlChars(value: string | undefined): boolean {
  return value !== undefined && /[\r\n]/.test(value);
}

export function requireNoControlChars(value: string | undefined, field: string): void {
  if (containsControlChars(value)) {
    throw invalidPayload(`Field '${field}' must not contain CR or LF characters`);
  }
}

export function requireValidAddress(address: Address, field: string): Address {
  requireNoControlChars(address.email, field);
  requireNoControlChars(address.name, field);
  if (!isValidEmail(address.email)) {
    throw invalidPayload(`Invalid email address in '${field}'`);
  }
  return address;
}

// Splits on , and ; outside quotes and angle brackets. A semicolon is not RFC 5322 but is what
// Outlook users type.
function splitList(value: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  let angle = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    if (quoted && ch === "\\" && i + 1 < value.length) {
      current += ch + value[++i];
      continue;
    }
    if (ch === '"' && !angle) quoted = !quoted;
    else if (ch === "<" && !quoted) angle = true;
    else if (ch === ">" && !quoted) angle = false;
    if ((ch === "," || ch === ";") && !quoted && !angle) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

function unquote(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\(.)/g, "$1");
  }
  return trimmed;
}

function parseOne(token: string, field: string): Address {
  const open = token.lastIndexOf("<");
  if (open >= 0 && token.endsWith(">")) {
    const email = token.slice(open + 1, -1).trim();
    const name = unquote(token.slice(0, open));
    return requireValidAddress(name ? { email, name } : { email }, field);
  }
  return requireValidAddress({ email: token }, field);
}

/**
 * Parses `a@x.nl, B <b@y.nl>; "Doe, J." <j@z.nl>` into addresses. Accepts a string, a list of
 * strings (what a value resolver may hand over), or nothing.
 */
export function parseAddressList(value: unknown, field: string): Address[] {
  if (value === undefined || value === null) return [];
  const values = Array.isArray(value) ? value : [value];
  return values.flatMap((entry) => {
    if (typeof entry !== "string") {
      throw invalidPayload(`Field '${field}' must be an email address or a list of email addresses`);
    }
    // Checked on the raw value so the guard cannot end up behind the split.
    requireNoControlChars(entry, field);
    return splitList(entry).map((token) => parseOne(token, field));
  });
}
