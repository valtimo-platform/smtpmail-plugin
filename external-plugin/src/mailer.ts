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

import nodemailer, { type SendMailOptions, type SMTPTransportOptions } from "nodemailer";
import { MailError, mapSendError } from "./errors.js";
import type { Address } from "./address.js";
import { type MailMessage, toNodemailerMessage } from "./message.js";
import { parseDefaultFrom, parseSmtpSettings, toTransportOptions } from "./smtp-config.js";

export interface SentInfo {
  messageId?: string | null;
  rejected?: unknown[];
}

export interface MailTransport {
  sendMail(message: SendMailOptions): Promise<SentInfo>;
  close(): void;
}

export type TransportFactory = (options: SMTPTransportOptions) => MailTransport;

export const nodemailerTransportFactory: TransportFactory = (options) => nodemailer.createTransport(options);

export interface SendLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export type SendOutcome =
  | { status: "completed"; messageId: string | null }
  | { status: "error"; errorCode: MailError["code"]; errorMessage: string };

export const errorOutcome = (err: MailError): SendOutcome => ({
  status: "error",
  errorCode: err.code,
  errorMessage: err.message,
});

/** The one send path behind both the direct action and the contract operation. */
export async function sendMail(
  properties: Record<string, unknown>,
  buildMessage: (defaultFrom: Address | undefined) => MailMessage,
  transportFactory: TransportFactory,
  log: SendLogger,
  context: { configurationId: string; via: string },
): Promise<SendOutcome> {
  let message: MailMessage;
  let options: SMTPTransportOptions;
  try {
    options = toTransportOptions(parseSmtpSettings(properties));
    message = buildMessage(parseDefaultFrom(properties));
  } catch (err) {
    const mapped = mapSendError(err);
    log.warn({ ...context, errorCode: mapped.code }, `Mail not sent: ${mapped.message}`);
    return errorOutcome(mapped);
  }

  // No subject, addresses or body: they often carry personal data.
  const logContext = {
    ...context,
    reference: message.reference,
    recipients: message.to.length + message.cc.length + message.bcc.length,
    attachments: message.attachments.length,
  };
  const transport = transportFactory(options);
  try {
    const info = await transport.sendMail(toNodemailerMessage(message));
    const rejected = Array.isArray(info.rejected) ? info.rejected.length : 0;
    if (rejected > 0) {
      log.warn({ ...logContext, rejected }, "SMTP server accepted the mail for some recipients and rejected others");
    }
    log.info(logContext, "Sent SMTP mail");
    return { status: "completed", messageId: typeof info.messageId === "string" ? info.messageId : null };
  } catch (err) {
    const mapped = mapSendError(err);
    log.warn({ ...logContext, errorCode: mapped.code }, `Mail not sent: ${mapped.message}`);
    return errorOutcome(mapped);
  } finally {
    transport.close();
  }
}
