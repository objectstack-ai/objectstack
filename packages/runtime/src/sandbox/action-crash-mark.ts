// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { isNativeErrorName } from '@objectstack/types';
import type { ScriptOrigin } from './script-runner.js';

/**
 * The mark on the error of an ACTION whose own body crashed.
 *
 * The actions door answers a crash without a word of its text (#17273), and
 * from the error alone it can only say "Internal server error": not whose fault
 * it is, not whether anything was saved. The runner knows both, so it says them
 * here, beside the error and never in it. The door reads them back
 * (`actionBodyCrashOf`, `packages/types/src/action-body-crash.ts`), and spells
 * the same registered symbol, as the mark of a stored write does
 * (`stored-write-mark.ts`).
 *
 * Only the runner sets it, and only for the body's own crash. An error a host
 * call raised and the body let through (a platform hook's `TypeError`, a
 * driver's error, a crashed hook body) gets none, so the door never blames the
 * action for the platform. No property of a thrown value is copied out of the
 * VM under a symbol, so a body cannot make one.
 */
const ACTION_BODY_CRASH = Symbol.for('objectstack.actionBodyCrash');

export interface ActionBodyCrash {
  /** The action's machine name. */
  readonly action: string;
  /**
   * The body asked for a write that no rollback of its run takes back
   * (`TxState.mayBeStored`, `quickjs-runner.ts`). `false`: nothing is stored.
   */
  readonly mayBeStored: boolean;
  /** What the person who started the action reads, set by the body runner (`action-timeout-message.ts`). */
  userMessage?: string;
}

/** What a run of `origin` marks its body's crash with. For a hook or a job, nothing is marked. */
export interface ActionCrashMarker {
  /**
   * Run the engine on the body. A body that recurses without end can use up the
   * HOST's stack before the engine's own limit, and then leaves as the host's
   * bare `RangeError`: {@link left} knows it by identity.
   */
  watch<T>(run: () => T): T;
  /** `err`, made of what the body threw: marked where that is a crash. Never call it with an error a host call raised. */
  mark<E extends { readonly innerMessage?: string }>(err: E): E;
  /** `err` as it leaves the run: marked where it is the overflow {@link watch} saw. */
  left(err: unknown): unknown;
}

/** `mayBeStored` is asked when the crash is marked: the run's writes up to there. */
export function actionCrashMarker(origin: Pick<ScriptOrigin, 'kind' | 'name'>, mayBeStored: () => boolean): ActionCrashMarker {
  let overflow: RangeError | undefined;
  const marked = <E extends object>(err: E): E => {
    if (origin.kind !== 'action') return err;
    const crash: ActionBodyCrash = { action: origin.name, mayBeStored: mayBeStored() };
    return Object.defineProperty(err, ACTION_BODY_CRASH, { value: crash, configurable: true });
  };
  return {
    watch(run) {
      try {
        return run();
      } catch (err) {
        if (err instanceof RangeError) overflow = err;
        throw err;
      }
    },
    mark: (err) => (err.innerMessage !== undefined && isNativeErrorName(err.innerMessage.trim()) ? marked(err) : err),
    left: (err) => (overflow !== undefined && err === overflow ? marked(overflow) : err),
  };
}

/** The mark on `err`, for the body runner to put the person's sentence on. */
export function actionBodyCrashOf(err: unknown): ActionBodyCrash | undefined {
  return typeof err === 'object' && err !== null
    ? (err as Record<symbol, ActionBodyCrash | undefined>)[ACTION_BODY_CRASH]
    : undefined;
}
