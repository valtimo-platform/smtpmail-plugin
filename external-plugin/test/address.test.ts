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
import { isValidEmail, parseAddressList } from "../src/address.js";
import { MailError } from "../src/errors.js";

const failure = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e as MailError;
  }
  throw new Error("expected a failure");
};

describe("parseAddressList", () => {
  it("splits on comma and semicolon and trims", () => {
    expect(parseAddressList(" a@example.com ; b@example.nl,c@example.org ", "to")).toEqual([
      { email: "a@example.com" },
      { email: "b@example.nl" },
      { email: "c@example.org" },
    ]);
  });

  it("reads display names", () => {
    expect(parseAddressList("Jane Doe <jane@example.com>, <bare@example.com>", "to")).toEqual([
      { email: "jane@example.com", name: "Jane Doe" },
      { email: "bare@example.com" },
    ]);
  });

  it("keeps separators inside a quoted name", () => {
    expect(parseAddressList('"Doe, Jane; sales" <jane@example.com>, x@example.com', "to")).toEqual([
      { email: "jane@example.com", name: "Doe, Jane; sales" },
      { email: "x@example.com" },
    ]);
  });

  it("unescapes quoted names", () => {
    expect(parseAddressList('"Jane \\"JD\\" Doe" <jane@example.com>', "to")).toEqual([
      { email: "jane@example.com", name: 'Jane "JD" Doe' },
    ]);
  });

  it("drops empty remainders", () => {
    expect(parseAddressList("a@example.com,, ;", "to")).toEqual([{ email: "a@example.com" }]);
    expect(parseAddressList("", "to")).toEqual([]);
    expect(parseAddressList(" ; ", "to")).toEqual([]);
    expect(parseAddressList(undefined, "to")).toEqual([]);
    expect(parseAddressList(null, "to")).toEqual([]);
  });

  it("accepts a list of strings, each possibly separated", () => {
    expect(parseAddressList(["a@example.com; b@example.com", "c@example.com"], "to")).toHaveLength(3);
  });

  it("accepts single-label hosts such as localhost and mailhog", () => {
    expect(parseAddressList("dev@localhost, test@mailhog", "to")).toHaveLength(2);
  });

  it("refuses CR and LF before splitting", () => {
    const err = failure(() => parseAddressList("a@example.com,\r\nBcc: evil@example.com", "to"));
    expect(err.code).toBe("INVALID_PAYLOAD");
    expect(err.message).toContain("CR or LF");
  });

  it("refuses an invalid address without echoing it", () => {
    const err = failure(() => parseAddressList("a@example.com, not-an-address", "cc"));
    expect(err.code).toBe("INVALID_PAYLOAD");
    expect(err.message).toBe("Invalid email address in 'cc'");
  });

  it("refuses non-string entries", () => {
    expect(failure(() => parseAddressList([42], "to")).code).toBe("INVALID_PAYLOAD");
    expect(failure(() => parseAddressList({ email: "a@example.com" }, "to")).code).toBe("INVALID_PAYLOAD");
  });
});

describe("isValidEmail", () => {
  it.each(["a@example.com", "first.last+tag@sub.example.co.uk", "x_y%z@host-name.nl", "dev@localhost"])("accepts %s", (v) =>
    expect(isValidEmail(v)).toBe(true),
  );

  it.each(["", "a@", "@example.com", "a..b@example.com", "a@example..com", "a@-example.com", "a b@example.com", "a@example.c0m"])(
    "refuses %s",
    (v) => expect(isValidEmail(v)).toBe(false),
  );

  it("refuses addresses over 254 characters", () => {
    expect(isValidEmail(`${"a".repeat(250)}@x.nl`)).toBe(false);
  });
});
