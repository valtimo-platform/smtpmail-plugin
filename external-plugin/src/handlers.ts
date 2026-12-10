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

import { fromActionProperties, fromContractPayload } from "./message.js";
import { type SendLogger, type SendOutcome, sendMail, type TransportFactory } from "./mailer.js";
import type { ConfigRecord } from "./store.js";

export const SEND_MAIL_ACTION = "send-mail";
export const MAIL_CONTRACT = "nl.gzac.mail@1";
export const SEND_RENDERED = "send-rendered";

export type HandlerResult =
  | { status: "completed"; result: { messageId: string | null } }
  | { status: "error"; errorCode: string; errorMessage: string };

function toResult(outcome: SendOutcome): HandlerResult {
  return outcome.status === "completed" ? { status: "completed", result: { messageId: outcome.messageId } } : outcome;
}

export async function runAction(
  actionKey: string,
  record: ConfigRecord,
  properties: Record<string, unknown>,
  transportFactory: TransportFactory,
  log: SendLogger,
): Promise<HandlerResult> {
  if (actionKey !== SEND_MAIL_ACTION) {
    return { status: "error", errorCode: "UNKNOWN_ACTION", errorMessage: `Unknown action: ${actionKey}` };
  }
  return toResult(
    await sendMail(record.properties, (defaultFrom) => fromActionProperties(properties, defaultFrom), transportFactory, log, {
      configurationId: record.configurationId,
      via: `action:${actionKey}`,
    }),
  );
}

export async function runContractCall(
  operation: string,
  record: ConfigRecord,
  payload: unknown,
  transportFactory: TransportFactory,
  log: SendLogger,
): Promise<HandlerResult> {
  if (operation !== SEND_RENDERED) {
    return {
      status: "error",
      errorCode: "CONTRACT_OPERATION_NOT_PROVIDED",
      errorMessage: `Operation '${operation}' is not provided`,
    };
  }
  return toResult(
    await sendMail(record.properties, (defaultFrom) => fromContractPayload(payload, defaultFrom), transportFactory, log, {
      configurationId: record.configurationId,
      via: `contract:${MAIL_CONTRACT}/${operation}`,
    }),
  );
}
