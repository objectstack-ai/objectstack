/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A pending action's stored `result` as a value. The row keeps it serialised
 * (`PendingActionRow.result`), the approve answer carries the value itself; a
 * string that is not JSON is that string.
 */
export function storedResultOf(result: unknown): unknown {
  if (typeof result !== 'string') return result;
  try {
    return JSON.parse(result);
  } catch {
    return result;
  }
}

/**
 * What an approved action says it did, in the words of its author: the
 * `successMessage` of its result, plain text the server wrote in the language
 * of the person who approved. `undefined` where there is none, and the caller
 * keeps its own words.
 *
 * Takes the approve answer or the stored row; both carry `status` and `result`.
 * Only a run that is done has such a sentence, so an answer that is held or
 * failed gives none, whatever it carries.
 *
 * ⛔ Never `result.message`: that text is written for the model.
 */
export function outcomeSentenceOf(answer: { status?: unknown; result?: unknown }): string | undefined {
  if (answer.status !== 'executed') return undefined;
  const result = storedResultOf(answer.result);
  if (!result || typeof result !== 'object') return undefined;
  const { ok, successMessage } = result as { ok?: unknown; successMessage?: unknown };
  if (ok === false) return undefined;
  return typeof successMessage === 'string' && successMessage.trim() ? successMessage : undefined;
}
