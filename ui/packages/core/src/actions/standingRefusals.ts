/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The refusals on screen that wait for the person to close them
 * (objectstack#46050), each by the run it answered: one action on one record.
 *
 * A refused action's toast stays until it is closed, so it needs a second end:
 * the next run of the same action on the same record. Without one, each press
 * stacks another refusal, and the success that follows stands beside
 * "refused". Only that action's own refusal goes; a sibling's in a parallel
 * chain, or one of another record, is still unread and stays.
 *
 * Module state, not the runner's: a host builds a new runner whenever the
 * page's context changes, and the toast outlives it.
 */
const standing = new Map<string | symbol, () => void>();

/**
 * The run a refusal answers, by the action's name, its target or its label.
 * `undefined` for an action with none of them: nothing tells its next run from
 * another action's, so its refusals wait for the person, or for
 * {@link closeStandingRefusals}.
 */
export function refusalKeyOf(
  action: { name?: unknown; target?: unknown; label?: unknown },
  objectName: unknown,
  recordId: unknown,
): string | undefined {
  const id = [action.name, action.target, action.label].find((v): v is string => typeof v === 'string' && v !== '');
  return id === undefined ? undefined : JSON.stringify([objectName ?? null, id, recordId ?? null]);
}

/**
 * Takes the refusal of an earlier run off the screen, if it still stands. A
 * host's closer that throws never stops the run it makes way for.
 */
export function closeStandingRefusal(key: string | symbol | undefined): void {
  if (key === undefined) return;
  const close = standing.get(key);
  standing.delete(key);
  try { close?.(); } catch { /* the toast stays, the run goes on */ }
}

/**
 * Takes every standing refusal off the screen, whoever raised it. For the host
 * whose signed-in person changes: a refusal names records, and the next person
 * at the screen must not read it.
 */
export function closeStandingRefusals(): void {
  for (const key of [...standing.keys()]) closeStandingRefusal(key);
}

/** Holds what the toast handler returned for a refusal; a handler that returns no function has nothing to close. */
export function keepStandingRefusal(key: string | undefined, close: unknown): void {
  if (typeof close === 'function') standing.set(key ?? Symbol('unidentified run'), close as () => void);
}
