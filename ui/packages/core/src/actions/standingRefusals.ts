/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The refusals on screen that wait for the person to close them
 * (objectstack#46050), each by the run it answered: one action on one record.
 * What runs outside the action runner (a delete, a restore, a step of a screen
 * flow) raises its refusals through {@link refusalToast} (objectstack#46108).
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

/** The toast functions a standing refusal needs; sonner's `toast` satisfies it. */
export interface RefusalToastSink {
  error(message: string, data?: { description?: string; duration?: number }): unknown;
  /** Takes a toast off the screen, by the id `error` answered. */
  dismiss?(id?: string | number): unknown;
}

/** The refusal of one run that is not the action runner's. */
export interface RefusalToast {
  /** The run starts again: its earlier refusal leaves. */
  close(): void;
  /** The run was refused: says so until the person closes it, or the run starts again. */
  raise(message: string, data?: { description?: string }): void;
}

/**
 * The refusal of `run`, for a surface that raises its own toasts
 * (objectstack#46108): call `close` when the run starts and `raise` when it is
 * refused. A sink with no `dismiss` keeps its own duration, because nothing
 * could take a standing toast off its screen when the run succeeds or the
 * person signs out.
 *
 * A record id counts by its text: a list hands on the row's `7` where the
 * record page has the address's `"7"`, and both are the same record.
 */
export function refusalToast(
  sink: RefusalToastSink,
  run: { name: string; objectName?: unknown; recordId?: unknown },
): RefusalToast {
  const key = refusalKeyOf({ name: run.name }, run.objectName, run.recordId == null ? undefined : String(run.recordId));
  return {
    close: () => closeStandingRefusal(key),
    raise: (message, data) => {
      closeStandingRefusal(key);
      if (typeof sink.dismiss !== 'function') {
        if (data) sink.error(message, data);
        else sink.error(message);
        return;
      }
      const id = sink.error(message, { ...data, duration: Infinity });
      if (typeof id === 'string' || typeof id === 'number') keepStandingRefusal(key, () => { sink.dismiss?.(id); });
    },
  };
}
