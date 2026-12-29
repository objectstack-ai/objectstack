/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * How the adapter sends a save to a server that stores one save per key
 * (discovery's `idempotentBatch`, objectstack#44545). There, and only there, a
 * save whose answer was lost can be sent again without storing it twice.
 */

import { renewRepeatableSave, SaveAlreadyStoredError, SaveNotConfirmedError } from '@object-ui/core';
import type { BatchTransactionOperation, RepeatableSave } from '@object-ui/types';

type Payload = { results: any[] };

interface AnsweredError {
  httpStatus?: unknown;
  code?: unknown;
  retryable?: unknown;
  retryAfterSeconds?: unknown;
}

/** How long to wait before asking again after a lost answer: a network change takes a moment. */
const ASK_AGAIN_MS = 1_000;
/** The longest a server may have the person wait for the automatic repeat. */
const LONGEST_RETRY_MS = 10_000;

/**
 * Is the save stored or not? Nobody said: the connection was lost, a gateway
 * answered for the server (a 5xx without a code), or the server itself lost its
 * database during the commit.
 */
function outcomeUnknown(err: unknown): boolean {
  const { httpStatus, code, retryable } = (err ?? {}) as AnsweredError;
  if (code === 'ERR_TRANSACTION_OUTCOME_UNKNOWN') return true;
  if (typeof httpStatus !== 'number') return true;
  // `retryable`: the environment is still starting and nothing was executed.
  return httpStatus >= 500 && !code && retryable !== true;
}

/** Milliseconds after which a refused save may be sent again, when the server said so. */
function retryAfter(err: unknown): number | undefined {
  const { httpStatus, retryable, retryAfterSeconds } = (err ?? {}) as AnsweredError;
  if (httpStatus !== 409 || retryable !== true || typeof retryAfterSeconds !== 'number') return undefined;
  return Math.min(Math.max(retryAfterSeconds, 0) * 1000, LONGEST_RETRY_MS);
}

const isKeyReused = (err: unknown): boolean =>
  (err as AnsweredError | null | undefined)?.code === 'ERR_IDEMPOTENCY_KEY_REUSED';

/** The answer to a repeat names records only; a first answer carries what was written. */
export function namesRecordsOnly(results: unknown): results is Array<{ id: string }> {
  return Array.isArray(results) && results.length > 0
    && results.every((r) => r && typeof r === 'object' && Object.keys(r).join() === 'id');
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Send `operations` as `save`, and once more by itself: after an answer that
 * was lost, or when the server asked for a later try.
 *
 * Rejects with `SaveNotConfirmedError` when the outcome is still unknown, with
 * `SaveAlreadyStoredError` when an earlier attempt with other content turns out
 * to be stored, and with the server's refusal otherwise.
 */
export async function sendRepeatableSave(
  operations: BatchTransactionOperation[],
  save: RepeatableSave,
  send: (operations: BatchTransactionOperation[], idempotencyKey: string) => Promise<Payload>,
  onConfirming?: () => void,
): Promise<Payload> {
  for (let repeated = false; ; repeated = true) {
    try {
      const payload = await send(operations, save.key);
      renewRepeatableSave(save);
      return payload;
    } catch (err) {
      if (isKeyReused(err)) throw await alreadyStored(save, send);
      if (outcomeUnknown(err)) {
        if (!save.unconfirmed.includes(operations)) save.unconfirmed.push(operations);
        if (repeated) throw new SaveNotConfirmedError(err);
        onConfirming?.();
        await wait(ASK_AGAIN_MS);
        continue;
      }
      const later = retryAfter(err);
      if (later === undefined || repeated) {
        // "Not now" and "not here" do not say what became of an earlier attempt
        // whose answer was lost.
        const saysNothing = later !== undefined || Number((err as AnsweredError).httpStatus) >= 500;
        throw saysNothing && save.unconfirmed.length > 0 ? new SaveNotConfirmedError(err) : err;
      }
      await wait(later);
    }
  }
}

/**
 * Another content is stored under this save's key: one of those sent before.
 * Sending that one again stores nothing and answers with its records.
 */
async function alreadyStored(
  save: RepeatableSave,
  send: (operations: BatchTransactionOperation[], idempotencyKey: string) => Promise<Payload>,
): Promise<Error> {
  for (const earlier of [...save.unconfirmed].reverse()) {
    try {
      return new SaveAlreadyStoredError((await send(earlier, save.key)).results);
    } catch (err) {
      if (!isKeyReused(err)) return new SaveNotConfirmedError(err);
    }
  }
  return new SaveAlreadyStoredError();
}
