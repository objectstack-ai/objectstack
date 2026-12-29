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
 * (`actionBodyCrashSentences`, `packages/types/src/action-body-crash.ts`), and spells
 * the same registered symbol, as the mark of a stored write does
 * (`stored-write-mark.ts`).
 *
 * Only the runner sets it, and only for the crash of a body a door called
 * ({@link callForDoor}). An error a host call raised and the body let through
 * unchanged (a platform hook's `TypeError`, a driver's error, a crashed hook
 * body) gets none. No property of a thrown value is copied out of the VM under
 * a symbol, so a body cannot make one.
 *
 * Its limit: past that one test the runner sees native error text and not where
 * it came from. So the door still names the action where the platform failed
 * first and the body or the engine made a new error of it. Measured: a body that
 * catches a platform error and throws a new `TypeError` that quotes it, the
 * `AggregateError` of a `Promise.any` over reads that all fail, and a failure of
 * the host's logger or of its `randomUUID` under `ctx.log` or `ctx.crypto`. What
 * it says of the writes is true there too.
 */
const ACTION_BODY_CRASH = Symbol.for('objectstack.actionBodyCrash');

/** The handler a door is having the engine enter: the call's own context, and the key it is registered under. */
let entering: { readonly context: unknown; readonly key: string } | undefined;

/**
 * Have the engine run the handler under `key` (`OBJECT:NAME`) for a door that
 * was asked for that action. What the runner knows is what ONE run wrote. A
 * door may say "nothing was saved" only when that run is the whole of what it
 * dispatched, so the body it enters here is told apart from one that a handler,
 * or a hook a write set off, runs in turn ({@link isCalledByDoor}): those get
 * a context of their own, or start after the first `await`, or go by another key.
 *
 * `enter` is synchronous on purpose: the engine enters the handler before it
 * awaits anything, and nothing that starts later is taken for the door's call.
 * What is left: a host handler that passes the very context it got to a body
 * under the same key, before it awaits anything, is taken for that body.
 */
export function callForDoor<T>(context: unknown, key: string, enter: () => T): T {
  const outer = entering;
  entering = { context, key };
  try {
    return enter();
  } finally {
    entering = outer;
  }
}

/** Is a door calling the body registered under `key` with `context`? Ask it before the first `await`. */
export function isCalledByDoor(context: unknown, key: string): boolean {
  return entering !== undefined && entering.context === context && entering.key === key;
}

const calledByOther = new WeakSet<object>();

/** The run given `sandboxCtx` was started by a handler, a hook or other host code, and what that wrote is not known here. */
export function markCalledByOther(sandboxCtx: object): void {
  calledByOther.add(sandboxCtx);
}

export function isCalledByOther(sandboxCtx: object): boolean {
  return calledByOther.has(sandboxCtx);
}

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

/** What a run marks its body's crash with. Nothing is marked for a hook, a job, or an action no door called. */
export interface ActionCrashMarker {
  /**
   * Run the engine on the body. A run that ended before this (a record too large
   * for the memory limit) is no crash of the body's code, and is not marked. A body that recurses without end can use up the
   * HOST's stack before the engine's own limit, and then leaves as the host's
   * bare `RangeError`: {@link left} knows it by identity.
   */
  watch<T>(run: () => T): T;
  /** `err`, made of what the body threw: marked where that is a crash. Never call it with an error a host call raised. */
  mark<E extends { readonly innerMessage?: string }>(err: E): E;
  /** `err` as it leaves the run: marked where it is the overflow {@link watch} saw. */
  left(err: unknown): unknown;
}

/** `mayBeStored` is asked when the crash is marked: the run's writes up to there. `forDoor`: a door called this run. */
export function actionCrashMarker(origin: Pick<ScriptOrigin, 'kind' | 'name'>, forDoor: boolean, mayBeStored: () => boolean): ActionCrashMarker {
  let overflow: RangeError | undefined;
  let started = false;
  const marked = <E extends object>(err: E): E => {
    if (origin.kind !== 'action' || !forDoor || !started) return err;
    const crash: ActionBodyCrash = { action: origin.name, mayBeStored: mayBeStored() };
    return Object.defineProperty(err, ACTION_BODY_CRASH, { value: crash, configurable: true });
  };
  return {
    watch(run) {
      started = true;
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
