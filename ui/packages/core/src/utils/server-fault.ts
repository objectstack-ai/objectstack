/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { declaredUserMessage } from './declared-user-message.js';

/**
 * What a person reads when the server crashed and its answer says nothing more
 * (objectstack#42846). `key` names the locale-pack entry (`@object-ui/i18n`'s
 * packs define it), `defaultValue` is the English source.
 */
export const SERVER_FAULT = {
  key: 'actions.serverFault',
  defaultValue: 'The action did not finish because of an error on the server. Try again. If it keeps happening, contact your administrator.',
} as const;

/**
 * What a person reads when the withheld error is a commit whose answer was lost
 * ({@link OUTCOME_UNKNOWN}): the write may be stored, so "did not finish, try
 * again" would be wrong. The sentence `saveOutcomeMessage` (`@object-ui/react`)
 * reads the same code as.
 */
const OUTCOME_UNKNOWN_SENTENCE = {
  key: 'form.saveOutcome.unconfirmedList',
  defaultValue:
    'The connection was lost, so it is not known whether this was saved. Check the list before you try again.',
} as const;

const OUTCOME_UNKNOWN = 'ERR_TRANSACTION_OUTCOME_UNKNOWN';

/** The fixed phrases the server answers in place of a crash it withholds, by the code it usually names. */
export const WITHHELD_FAULT_PHRASES: ReadonlyMap<string, string> = new Map([
  ['INTERNAL_ERROR', 'Internal server error'],
  ['DATABASE_ERROR', 'Internal data error'],
]);

const PHRASES: ReadonlySet<string> = new Set(WITHHELD_FAULT_PHRASES.values());

const isPhrase = (text: unknown): boolean => typeof text === 'string' && PHRASES.has(text.trim());

/** The body `ApiDataSource` appends to its message (`… — {"error":…}`), or `null`. */
function bodyInMessage(message: string): unknown {
  const brace = message.indexOf('{');
  if (brace < 0) return null;
  try {
    return JSON.parse(message.slice(brace));
  } catch {
    return null;
  }
}

/** The code a response body carries, flat or enveloped. */
function codeOf(body: unknown): unknown {
  if (!body || typeof body !== 'object') return undefined;
  const { error, code } = body as { error?: unknown; code?: unknown };
  return code ?? (error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined);
}

/** Whether a response body, flat or enveloped, says only the fixed phrase. */
function bodySaysOnlyPhrase(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const { error, message } = body as { error?: unknown; message?: unknown };
  if (error && typeof error === 'object') return isPhrase((error as { message?: unknown }).message);
  return isPhrase(error ?? message);
}

/**
 * The sentence for a write the server crashed on, or `null` for any other
 * failure (objectstack#46557).
 *
 * The data door withholds a crash behind one fixed English phrase
 * (`Internal server error`), which tells the person nothing in any language.
 * The PHRASE decides, not the code: the door sends it beside several codes,
 * and the same codes also carry real sentences, which are kept. One code picks
 * another sentence: a commit whose answer was lost may be stored, so it says to
 * check before trying again. A sentence the
 * server marked for the person ({@link declaredUserMessage}) is kept too, so a
 * caller may ask this before or after that reader.
 */
export function serverFaultMessage(
  err: unknown,
  t: (key: string, options: { defaultValue: string }) => string,
): string | null {
  if (!err || typeof err !== 'object' || declaredUserMessage(err) !== null) return null;
  const e = err as Record<string, unknown>;
  const status = [e.httpStatus, e.status, e.statusCode].find((s) => typeof s === 'number') as number | undefined;
  if (status !== undefined && status < 500) return null;
  const message = typeof e.message === 'string' ? e.message : '';
  const tail = bodyInMessage(message);
  if (!isPhrase(message) && !bodySaysOnlyPhrase(e.details) && !bodySaysOnlyPhrase(tail)) return null;
  const outcomeUnknown = [e.code, codeOf(e.details), codeOf(tail)].includes(OUTCOME_UNKNOWN);
  const { key, defaultValue } = outcomeUnknown ? OUTCOME_UNKNOWN_SENTENCE : SERVER_FAULT;
  return t(key, { defaultValue });
}
