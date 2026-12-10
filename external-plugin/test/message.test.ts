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
import {
  baseContentType,
  fromActionProperties,
  fromContractPayload,
  sanitizeFilename,
  toNodemailerMessage,
} from "../src/message.js";

const failure = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e as MailError;
  }
  throw new Error("expected a failure");
};

const payload = (overrides: Record<string, unknown> = {}) => ({
  from: { email: "noreply@example.com", name: "Gemeente" },
  to: [{ email: "jane@example.com", name: "Jane Doe" }, { email: "john@example.com" }],
  subject: "Your request",
  html: "<p>Hello</p>",
  ...overrides,
});

describe("contract payload to nodemailer message", () => {
  it("maps every field", () => {
    const message = fromContractPayload(
      payload({
        cc: [{ email: "cc@example.com" }],
        bcc: [{ email: "bcc@example.com", name: "Archive" }],
        replyTo: [{ email: "desk@example.com", name: "Front desk" }],
        text: "Hello",
        attachments: [
          { filename: "letter.pdf", contentType: "application/pdf; name=letter.pdf", contentBase64: "JVBERi0=" },
        ],
        reference: "ref-123",
      }),
    );
    expect(message.reference).toBe("ref-123");

    const options = toNodemailerMessage(message);
    expect(options).toEqual({
      from: { name: "Gemeente", address: "noreply@example.com" },
      to: [{ name: "Jane Doe", address: "jane@example.com" }, "john@example.com"],
      cc: ["cc@example.com"],
      bcc: [{ name: "Archive", address: "bcc@example.com" }],
      replyTo: [{ name: "Front desk", address: "desk@example.com" }],
      subject: "Your request",
      html: "<p>Hello</p>",
      text: "Hello",
      attachments: [{ filename: "letter.pdf", content: Buffer.from("%PDF-"), contentType: "application/pdf" }],
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  });

  it("uses the address as display name when the sender has none, like the classic plugin", () => {
    const options = toNodemailerMessage(fromContractPayload(payload({ from: { email: "noreply@example.com" } })));
    expect(options.from).toEqual({ name: "noreply@example.com", address: "noreply@example.com" });
  });

  it("leaves empty lists out", () => {
    const options = toNodemailerMessage(fromContractPayload(payload()));
    expect(options.cc).toBeUndefined();
    expect(options.bcc).toBeUndefined();
    expect(options.replyTo).toBeUndefined();
    expect(options.attachments).toEqual([]);
  });

  it("accepts text without html", () => {
    const options = toNodemailerMessage(fromContractPayload(payload({ html: undefined, text: "Plain" })));
    expect(options.html).toBeUndefined();
    expect(options.text).toBe("Plain");
  });

  it("refuses unknown top-level fields as unsupported", () => {
    const err = failure(() => fromContractPayload(payload({ templateId: "x" })));
    expect(err.code).toBe("UNSUPPORTED_FIELD");
    expect(err.message).toBe("SMTP does not support templateId");
  });

  it("refuses unknown nested fields as unsupported", () => {
    expect(failure(() => fromContractPayload(payload({ to: [{ email: "a@example.com", phone: "1" }] }))).message).toBe(
      "SMTP does not support to[0].phone",
    );
    expect(
      failure(() =>
        fromContractPayload(payload({ attachments: [{ filename: "a", contentBase64: "", inline: true }] })),
      ).code,
    ).toBe("UNSUPPORTED_FIELD");
  });

  it("requires a sender when the configuration has no default", () => {
    const err = failure(() => fromContractPayload(payload({ from: undefined })));
    expect(err.code).toBe("INVALID_PAYLOAD");
  });

  it("falls back to the default sender", () => {
    const message = fromContractPayload(payload({ from: undefined }), { email: "default@example.com", name: "Default" });
    expect(message.from).toEqual({ email: "default@example.com", name: "Default" });
  });

  it("prefers the payload's sender over the default", () => {
    const message = fromContractPayload(payload(), { email: "default@example.com" });
    expect(message.from.email).toBe("noreply@example.com");
  });

  it.each([
    ["no recipients", { to: [] }],
    ["an invalid recipient", { to: [{ email: "nope" }] }],
    ["CR/LF in the subject", { subject: "Hi\r\nBcc: x@example.com" }],
    ["CR/LF in a name", { from: { email: "a@example.com", name: "A\nB" } }],
    ["an empty subject", { subject: " " }],
    ["no body", { html: " ", text: undefined }],
    ["invalid base64", { attachments: [{ filename: "a.txt", contentBase64: "not base64!" }] }],
    ["a non-object payload", null],
  ])("refuses %s as invalid", (_name, overrides) => {
    const input = overrides === null ? null : payload(overrides as Record<string, unknown>);
    expect(failure(() => fromContractPayload(input)).code).toBe("INVALID_PAYLOAD");
  });
});

describe("action properties to message", () => {
  it("parses the flat recipient strings", () => {
    const message = fromActionProperties({
      to: "a@example.com; Jane <jane@example.com>",
      cc: "cc@example.com",
      bcc: "",
      replyTo: "desk@example.com",
      from: "noreply@example.com",
      fromName: "Gemeente",
      subject: "Hello",
      content: "<p>Hi</p>",
    });
    expect(toNodemailerMessage(message)).toMatchObject({
      from: { name: "Gemeente", address: "noreply@example.com" },
      to: ["a@example.com", { name: "Jane", address: "jane@example.com" }],
      cc: ["cc@example.com"],
      bcc: undefined,
      replyTo: ["desk@example.com"],
      subject: "Hello",
      html: "<p>Hi</p>",
      text: undefined,
    });
  });

  it("requires exactly one sender", () => {
    const base = { to: "a@example.com", subject: "s", content: "c" };
    expect(failure(() => fromActionProperties({ ...base })).code).toBe("INVALID_PAYLOAD");
    expect(failure(() => fromActionProperties({ ...base, from: " " })).code).toBe("INVALID_PAYLOAD");
    expect(failure(() => fromActionProperties({ ...base, from: "a@example.com, b@example.com" })).code).toBe(
      "INVALID_PAYLOAD",
    );
  });

  it("falls back to the default sender and its name", () => {
    const base = { to: "a@example.com", subject: "s", content: "c" };
    const fallback = { email: "default@example.com", name: "Default" };
    expect(fromActionProperties({ ...base, from: "" }, fallback).from).toEqual(fallback);
    expect(fromActionProperties({ ...base, fromName: "Desk" }, fallback).from).toEqual({
      email: "default@example.com",
      name: "Desk",
    });
    expect(fromActionProperties({ ...base, from: "own@example.com" }, fallback).from).toEqual({ email: "own@example.com" });
  });

  it("refuses CR/LF in the sender name", () => {
    const err = failure(() =>
      fromActionProperties({ to: "a@example.com", from: "b@example.com", fromName: "x\r\ny", subject: "s", content: "c" }),
    );
    expect(err.code).toBe("INVALID_PAYLOAD");
  });

  it("requires content", () => {
    const err = failure(() => fromActionProperties({ to: "a@example.com", from: "b@example.com", subject: "s", content: " " }));
    expect(err.code).toBe("INVALID_PAYLOAD");
  });
});

describe("attachment cleaning", () => {
  it("strips paths and control characters from file names", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("C:\\temp\\a\r\nb.pdf")).toBe("a  b.pdf");
    expect(sanitizeFilename("  ")).toBe("attachment");
  });

  it("keeps only a base content type and drops multipart", () => {
    expect(baseContentType("text/plain; charset=utf-8")).toBe("text/plain");
    expect(baseContentType("multipart/mixed; boundary=x")).toBeUndefined();
    expect(baseContentType("text/plain\r\nX-Evil: 1")).toBeUndefined();
    expect(baseContentType("garbage")).toBeUndefined();
    expect(baseContentType(undefined)).toBeUndefined();
  });
});
