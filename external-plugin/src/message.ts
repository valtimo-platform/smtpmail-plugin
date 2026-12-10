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

import type { SendMailOptions } from "nodemailer";
import { type Address, parseAddressList, requireNoControlChars, requireValidAddress } from "./address.js";
import { invalidPayload, MailError } from "./errors.js";

export interface MailAttachment {
  filename: string;
  contentType: string | undefined;
  content: Buffer;
}

export interface MailMessage {
  from: Address;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  replyTo: Address[];
  subject: string;
  html: string | undefined;
  text: string | undefined;
  attachments: MailAttachment[];
  /** Requester trace id; SMTP has no field for it, so it only goes into log lines. */
  reference: string | undefined;
}

const MAX_TOTAL_ATTACHMENT_BYTES = 25_000_000;
const PAYLOAD_FIELDS = new Set([
  "to",
  "cc",
  "bcc",
  "replyTo",
  "from",
  "subject",
  "html",
  "text",
  "attachments",
  "reference",
]);
const ADDRESS_FIELDS = new Set(["email", "name"]);
const ATTACHMENT_FIELDS = new Set(["filename", "contentType", "contentBase64"]);
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const MIME_TOKEN = "[A-Za-z0-9!#$&^_.+\\-]+";
const BASE_CONTENT_TYPE = new RegExp(`^${MIME_TOKEN}/${MIME_TOKEN}$`);

const unsupported = (field: string) => new MailError("UNSUPPORTED_FIELD", `SMTP does not support ${field}`);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(value: Record<string, unknown>, allowed: Set<string>, prefix: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw unsupported(`${prefix}${key}`);
  }
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw invalidPayload(`Field '${field}' must be a string`);
  return value;
}

function contractAddress(value: unknown, field: string): Address {
  if (!isRecord(value)) throw invalidPayload(`Field '${field}' must be an object with an email`);
  rejectUnknownKeys(value, ADDRESS_FIELDS, `${field}.`);
  const email = optionalString(value.email, `${field}.email`)?.trim();
  if (!email) throw invalidPayload(`Field '${field}.email' is required`);
  const name = optionalString(value.name, `${field}.name`)?.trim();
  return requireValidAddress(name ? { email, name } : { email }, field);
}

function contractAddressList(value: unknown, field: string): Address[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw invalidPayload(`Field '${field}' must be an array`);
  return value.map((entry, i) => contractAddress(entry, `${field}[${i}]`));
}

// Cleaned like the classic plugin: no control characters, no path, never empty.
export function sanitizeFilename(value: string): string {
  const cleaned = value
    .replace(/\p{Cc}/gu, " ")
    .split("/")
    .pop()!
    .split("\\")
    .pop()!
    .trim();
  return cleaned || "attachment";
}

// Only type/subtype is kept: parameters can carry line breaks. Multipart is dropped, nodemailer
// would otherwise need the stripped boundary; without a type nodemailer derives one from the name.
export function baseContentType(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const base = value.split(";")[0]!.trim();
  if (!BASE_CONTENT_TYPE.test(base)) return undefined;
  if (base.toLowerCase().startsWith("multipart/")) return undefined;
  return base;
}

function decodeBase64(value: string, field: string): Buffer {
  const compact = value.replace(/\s+/g, "");
  if (compact.length % 4 !== 0 || !BASE64.test(compact)) {
    throw invalidPayload(`Field '${field}' is not valid base64`);
  }
  return Buffer.from(compact, "base64");
}

function contractAttachments(value: unknown): MailAttachment[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw invalidPayload("Field 'attachments' must be an array");
  return value.map((entry, i) => {
    const field = `attachments[${i}]`;
    if (!isRecord(entry)) throw invalidPayload(`Field '${field}' must be an object`);
    rejectUnknownKeys(entry, ATTACHMENT_FIELDS, `${field}.`);
    const filename = optionalString(entry.filename, `${field}.filename`);
    if (!filename) throw invalidPayload(`Field '${field}.filename' is required`);
    const contentBase64 = optionalString(entry.contentBase64, `${field}.contentBase64`);
    if (contentBase64 === undefined) throw invalidPayload(`Field '${field}.contentBase64' is required`);
    return {
      filename: sanitizeFilename(filename),
      contentType: baseContentType(optionalString(entry.contentType, `${field}.contentType`)),
      content: decodeBase64(contentBase64, `${field}.contentBase64`),
    };
  });
}

function validated(message: MailMessage): MailMessage {
  requireNoControlChars(message.subject, "subject");
  if (message.subject.trim() === "") throw invalidPayload("Field 'subject' is required");
  if (message.to.length === 0) throw invalidPayload("Field 'to' must contain at least one email address");
  if (!message.html?.trim() && !message.text?.trim()) {
    throw invalidPayload("The mail needs an html or a text body");
  }
  const total = message.attachments.reduce((sum, a) => sum + a.content.length, 0);
  if (total > MAX_TOTAL_ATTACHMENT_BYTES) throw invalidPayload("Email exceeds max size of 25 mb");
  return message;
}

const NO_SENDER = "Field 'from' is required: the configuration has no default sender";

/** `nl.gzac.mail@1` / `send-rendered` payload → message. */
export function fromContractPayload(payload: unknown, defaultFrom?: Address): MailMessage {
  if (!isRecord(payload)) throw invalidPayload("The payload must be an object");
  rejectUnknownKeys(payload, PAYLOAD_FIELDS, "");
  const hasFrom = payload.from !== undefined && payload.from !== null;
  if (!hasFrom && !defaultFrom) throw invalidPayload(NO_SENDER);
  return validated({
    from: hasFrom ? contractAddress(payload.from, "from") : defaultFrom!,
    to: contractAddressList(payload.to, "to"),
    cc: contractAddressList(payload.cc, "cc"),
    bcc: contractAddressList(payload.bcc, "bcc"),
    replyTo: contractAddressList(payload.replyTo, "replyTo"),
    subject: optionalString(payload.subject, "subject") ?? "",
    html: optionalString(payload.html, "html"),
    text: optionalString(payload.text, "text"),
    attachments: contractAttachments(payload.attachments),
    reference: optionalString(payload.reference, "reference"),
  });
}

/** Flat `send-mail` action properties → message. */
export function fromActionProperties(properties: Record<string, unknown>, defaultFrom?: Address): MailMessage {
  const fromList = parseAddressList(properties.from, "from");
  if (fromList.length > 1) throw invalidPayload("Field 'from' must contain exactly one email address");
  const sender = fromList[0] ?? defaultFrom;
  if (!sender) throw invalidPayload(NO_SENDER);
  const fromName = optionalString(properties.fromName, "fromName")?.trim();
  requireNoControlChars(fromName, "fromName");
  const from = fromName ? { email: sender.email, name: fromName } : sender;

  const content = optionalString(properties.content, "content");
  return validated({
    from,
    to: parseAddressList(properties.to, "to"),
    cc: parseAddressList(properties.cc, "cc"),
    bcc: parseAddressList(properties.bcc, "bcc"),
    replyTo: parseAddressList(properties.replyTo, "replyTo"),
    subject: optionalString(properties.subject, "subject") ?? "",
    html: content?.trim() ? content : undefined,
    text: undefined,
    attachments: [],
    reference: undefined,
  });
}

const toNodemailerAddress = (a: Address) => (a.name ? { name: a.name, address: a.email } : a.email);

export function toNodemailerMessage(message: MailMessage): SendMailOptions {
  return {
    // Like the classic plugin: without a name the address doubles as the display name.
    from: { name: message.from.name || message.from.email, address: message.from.email },
    to: message.to.map(toNodemailerAddress),
    cc: message.cc.length ? message.cc.map(toNodemailerAddress) : undefined,
    bcc: message.bcc.length ? message.bcc.map(toNodemailerAddress) : undefined,
    replyTo: message.replyTo.length ? message.replyTo.map(toNodemailerAddress) : undefined,
    subject: message.subject,
    html: message.html,
    text: message.text,
    attachments: message.attachments.map((a) => ({
      filename: a.filename,
      content: a.content,
      ...(a.contentType ? { contentType: a.contentType } : {}),
    })),
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}
