// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47769] One caller's write, and the writes of roll-up totals it causes.
 *
 * A save of a line writes its parent's total, that one the total above it, and an import
 * the totals of every parent it touches. Each is an engine write of its own, so what a
 * write asks the database was asked again for each of them. What is the same question for
 * all of them is kept here, for as long as that one caller's write runs:
 *
 *  - an answer that none of these writes can change ({@link answerOfCallersWrite});
 *  - work that is only right once the last of them is stored ({@link openRollUps}).
 *
 * ⛔ Nothing outlives the write, so what another server stores meanwhile is seen by the
 * next one. A write that a hook makes is a caller's write of its own. A recompute that no
 * write waits for (the end of a roll-up batch, a repair) counts as one.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

/** One caller's write on one engine, while it runs. */
interface CallersWrite {
  /** The engine, by its ambient transaction store, which every host of its bodies shares. */
  readonly engine: unknown;
  /** By who answers, then by question. */
  readonly answers: Map<object, Map<string, Promise<unknown>>>;
  readonly afterRollUps: Array<() => Promise<void>>;
  ended: boolean;
}

const running = new AsyncLocalStorage<{ readonly write: CallersWrite; readonly rollUp: boolean }>();

/** The write running here on `engine`; work nobody waited for finds none once it has ended. */
function runningOn(engine: unknown) {
  const open = running.getStore();
  return open && !open.write.ended && open.write.engine === engine ? open : undefined;
}

/**
 * Run `body`, one write. With `rollUp` it stores a total, and is part of the caller's
 * write it runs in, where there is one. Any other is a caller's write of its own.
 */
export async function asCallersWrite<T>(engine: unknown, rollUp: boolean, body: () => Promise<T>): Promise<T> {
  const around = rollUp ? runningOn(engine) : undefined;
  if (around) return around.rollUp ? await body() : await running.run({ write: around.write, rollUp }, body);
  const write: CallersWrite = { engine, answers: new Map(), afterRollUps: [], ended: false };
  try {
    return await running.run({ write, rollUp }, body);
  } finally {
    // A total that was stored stays stored when the write failed after it.
    write.ended = true;
    for (const work of write.afterRollUps) await work();
  }
}

/** Whether a write runs here on `engine` that the writes of totals made now are part of. */
export function inCallersWrite(engine: unknown): boolean {
  return runningOn(engine) !== undefined;
}

/** What `ask` answers to `question`, asked of `who` once for the caller's write running here. A failure is no answer: the next one asks again. */
export function answerOfCallersWrite<T>(who: object, question: string, ask: () => Promise<T>): Promise<T> {
  const open = running.getStore();
  if (!open || open.write.ended) return ask();
  let answers = open.write.answers.get(who);
  if (!answers) open.write.answers.set(who, answers = new Map());
  const given = answers.get(question) as Promise<T> | undefined;
  if (given) return given;
  const asked = ask();
  answers.set(question, asked);
  asked.catch(() => { if (answers.get(question) === asked) answers.delete(question); });
  return asked;
}

/** The writes of totals that one caller's write causes. */
export interface OpenRollUps {
  /** The same object for all of them, to keep by it (weakly) what is left for their end. */
  readonly key: object;
  /** Run `work` once the last of them is stored, before the caller's write answers. ⛔ `work` reports its own failures and never throws. */
  afterwards(work: () => Promise<void>): void;
}

/** Those the write running here on `engine` is one of; `undefined` in any other write. */
export function openRollUps(engine: unknown): OpenRollUps | undefined {
  const open = runningOn((engine as { txStore?: unknown } | undefined)?.txStore);
  if (!open?.rollUp) return undefined;
  const { write } = open;
  return { key: write, afterwards: (work) => { write.afterRollUps.push(work); } };
}
