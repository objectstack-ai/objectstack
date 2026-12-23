/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * "The environment is still starting, and this save was not executed"
 * (objectstack#43218): the one reader of that answer, and the one sentence
 * every save surface says for it.
 *
 * The server declares it (`declaredNotReady` in `@objectstack/types`): a `503`
 * whose body carries `retryable: true` and a positive `retryAfterSeconds`.
 * `@objectstack/client` lifts the three onto its error. A bare `503` is also
 * what a fault in the middle of a write answers, so a status alone says
 * nothing about whether the record was written.
 *
 * ⛔ A request that got NO answer (a dropped connection, a timeout) is never
 * this answer: the server may have executed it. It carries no status, so the
 * reader below answers `false` for it by construction.
 */

import type { TranslateFn } from '@object-ui/i18n';
import type { ApiError } from '@objectstack/spec/api';

/** The declared retry fields, by the contract's own names. */
type DeclaredRetry = Pick<ApiError, 'retryable' | 'retryAfterSeconds'>;

/** Whether part of the save this error ends is written and stays written. */
function leftSomethingWritten(details: unknown): boolean {
  const committed = (details as { committedOperations?: unknown } | null | undefined)?.committedOperations;
  return Array.isArray(committed) && committed.length > 0;
}

/**
 * True when `err` is the declared "environment starting, not executed" answer
 * to a save, so the save may be said to be not submitted.
 *
 * All three fields are required: status `503` (`httpStatus`, or `status` on an
 * error a surface built from the response itself), `retryable: true`, and a
 * positive `retryAfterSeconds`. A `429` declares its wait in `details` and is
 * not this answer.
 *
 * A client-side batch (`emulateBatchTransaction` in `@object-ui/core`) can end
 * on this answer after earlier operations were written; it lists those in
 * `details.committedOperations`. That save WAS partly submitted, so it answers
 * `false` too.
 *
 * Ask it about the error of the WRITE. A read made after the write landed can
 * be refused with the same answer, and says nothing about the save.
 */
export function isNotExecutedAnswer(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as Partial<DeclaredRetry> & { httpStatus?: unknown; status?: unknown; details?: unknown };
  if ((e.httpStatus ?? e.status) !== 503) return false;
  if (e.retryable !== true) return false;
  if (typeof e.retryAfterSeconds !== 'number' || !(e.retryAfterSeconds > 0)) return false;
  return !leftSomethingWritten(e.details);
}

/** The English of the two sentences, for a `t` that has no pack loaded. */
const WITH_BUTTON_EN =
  'The environment is starting up, so this save was not submitted. Everything you entered is still here. Click "{{button}}" again in a moment.';
const WITHOUT_BUTTON_EN =
  'The environment is starting up, so this save was not submitted. What you entered is still here. Try again in a moment.';

/**
 * The sentence a person reads when their save met a starting environment
 * ({@link isNotExecutedAnswer}), or `null` when the failure is anything else
 * and the surface says what it says today.
 *
 * The sentence names the button to press again. `button` is that button's own
 * label, for a surface whose submit reads otherwise ("Create", "Submit"); left
 * out, it is "Save". `null` is for a surface with no such button (a list cell
 * or a field edited in place saves by itself) or whose label the caller does
 * not know: the sentence then only says to try again.
 *
 * Ask it before every other reader: the answer may also carry a sentence
 * marked for the person (`declaredUserMessage`), which says the environment is
 * starting but not that the save was left out.
 */
export function notExecutedSaveMessage(
  err: unknown,
  t: TranslateFn,
  { button }: { button?: string | null } = {},
): string | null {
  if (!isNotExecutedAnswer(err)) return null;
  if (button === null) return t('form.environmentStartingNoButton', { defaultValue: WITHOUT_BUTTON_EN });
  return t('form.environmentStarting', {
    button: button || t('common.save', { defaultValue: 'Save' }),
    defaultValue: WITH_BUTTON_EN,
  });
}
