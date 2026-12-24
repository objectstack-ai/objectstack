// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45071] A savepoint holds its own work and nothing else's.
 *
 * A savepoint covers every statement its connection runs until it ends, also
 * those of other code that writes in the same transaction at the same moment.
 * So a rollback to it undid writes that had been answered as done, and on
 * PostgreSQL a statement that arrived between the refusal and the rollback was
 * itself refused (`25P02`).
 *
 * So the other statements of a transaction wait while one of its savepoints is
 * open. What runs INSIDE the savepoint is told by the async context its body
 * was called in, not by the handle a statement names: a hook the body sets off
 * may still hold the transaction's own handle, and must not wait for its caller.
 *
 * With no savepoint open a statement passes with one property read. The
 * statements of the savepoint's own handle, COMMIT and ROLLBACK never wait.
 *
 * ## Why a wait can end early
 *
 * The savepoint's body can wait for work that waits here: a read two callers
 * share, a line in this process. Neither would ever go on. So a savepoint that
 * has sent nothing for {@link SAVEPOINT_QUIET_MS} lets the others in. If it then
 * rolls back over a write it let in, that write is gone although it was answered
 * as done, so the transaction can no longer be committed
 * ({@link lostBesideSavepoint}): the caller is told, and nothing is half stored.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { StandardErrorCode } from '@objectstack/spec/api';
import type { Knex } from 'knex';

/** How long an open savepoint may send nothing before the statements that wait for it go on. */
export const SAVEPOINT_QUIET_MS = 1_000;

interface Signal { readonly given: Promise<void>; give(): void }

function signal(): Signal {
  let give!: () => void;
  const given = new Promise<void>((resolve) => { give = resolve; });
  return { given, give };
}

/** One open savepoint of a handle. */
interface Savepoint {
  /** The savepoint it was opened in. */
  readonly outer: Savepoint | undefined;
  readonly ended: Signal;
  /** Given when the savepoint ended, or when it went quiet and lets the others in (`shared`). */
  readonly letIn: Signal;
  shared: boolean;
  /** A write of other code went into it. */
  tookIn: boolean;
  /** Its statements on their way now, and when the last one was answered. */
  running: number;
  quietSince: number;
  /** Set once somebody waits, so a savepoint nobody waits for starts no timer. */
  timer?: ReturnType<typeof setTimeout>;
}

/** What the handles of one transaction share. `lost`: a savepoint rolled back over a write it had let in. */
interface Whole { lost: boolean }

const wholes = new WeakMap<object, Whole>();

/** The savepoint the running code is inside. */
const inside = new AsyncLocalStorage<Savepoint>();

function isInside(savepoint: Savepoint): boolean {
  for (let at = inside.getStore(); at; at = at.outer) if (at === savepoint) return true;
  return false;
}

/** A read that takes no lock leaves nothing a rollback could undo. */
const PLAIN_READ = /^\s*select\b(?![\s\S]*\bfor\s+(?:no\s+key\s+|key\s+)?(?:update|share)\b)/i;

type Send = (connection: unknown, query: unknown, ...rest: unknown[]) => Promise<unknown>;
type Nest = (body: (nested: Knex.Transaction) => Promise<unknown>, config?: unknown) => Promise<unknown>;

/** Make the statements of `trx`, a transaction just opened, wait for its savepoints, and theirs for the ones inside them. */
export function keepSavepointsApart(trx: Knex.Transaction): void {
  const whole: Whole = { lost: false };
  wholes.set(trx, whole);
  guard(trx, whole);
}

/**
 * The error `commit` ends in when a savepoint of `trx` rolled back over a write
 * it had let in, or `undefined`. The transaction must then be rolled back.
 */
export function lostBesideSavepoint(trx: unknown): Error | undefined {
  if (wholes.get(trx as object)?.lost !== true) return undefined;
  const err = new Error(
    'Two steps of this operation wrote at the same time, and undoing one of them undid the other too, ' +
      'so nothing of the operation was stored. It can be sent again.',
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.LOCK_CONFLICT;
  err.status = 409;
  return err;
}

function guard(trx: Knex.Transaction, whole: Whole): void {
  /** The savepoint of this handle that is open now. There is one at a time, as knex runs them. */
  let open: Savepoint | undefined;

  const client = trx.client as Record<'query' | 'stream', Send>;
  for (const method of ['query', 'stream'] as const) {
    const send = client[method];
    const pass: Send = (connection, query, ...rest) => {
      if (open && !isInside(open) && !PLAIN_READ.test(String((query as { sql?: unknown }).sql))) open.tookIn = true;
      const mine = inside.getStore();
      return mine ? counted(mine, send(connection, query, ...rest)) : send(connection, query, ...rest);
    };
    const wait: Send = async (connection, query, ...rest) => {
      while (open && !open.shared && !isInside(open)) await quietOrEnded(open);
      // Nothing may come between the look above and the sending.
      return pass(connection, query, ...rest);
    };
    client[method] = (connection, query, ...rest) => {
      // knex sends its own steps (COMMIT, ROLLBACK, RELEASE …) as a bare string.
      if (typeof query === 'string') return send(connection, query, ...rest);
      return (open ? wait : pass)(connection, query, ...rest);
    };
  }

  // The handle forwards to its context, which is where knex puts the nested form too.
  const context = (trx as unknown as { context: { transaction: Nest } }).context;
  const nest = context.transaction.bind(context);
  const nestApart: Nest = async (body, config) => {
    // Without a body the caller ends the savepoint by hand, and nothing says what runs in it.
    if (typeof body !== 'function') return nest(body, config);
    while (open && !isInside(open)) await open.ended.given;
    if (open) return nest(body, config);
    const mine: Savepoint = {
      outer: inside.getStore(), ended: signal(), letIn: signal(), shared: false, tookIn: false, running: 0, quietSince: performance.now(),
    };
    open = mine;
    try {
      return await nest((nested) => {
        guard(nested, whole);
        return inside.run(mine, () => body(nested));
      }, config);
    } catch (error) {
      if (mine.tookIn) whole.lost = true;
      throw error;
    } finally {
      open = undefined;
      clearTimeout(mine.timer);
      mine.letIn.give();
      mine.ended.give();
    }
  };
  context.transaction = nestApart;
}

/** Count a statement as one of `savepoint`'s, and of those around it, until it is answered. */
async function counted<T>(savepoint: Savepoint, statement: Promise<T>): Promise<T> {
  for (let at: Savepoint | undefined = savepoint; at; at = at.outer) at.running += 1;
  try {
    return await statement;
  } finally {
    for (let at: Savepoint | undefined = savepoint; at; at = at.outer) {
      at.running -= 1;
      at.quietSince = performance.now();
    }
  }
}

function quietOrEnded(savepoint: Savepoint): Promise<void> {
  const look = (): void => {
    const quietFor = savepoint.running > 0 ? 0 : performance.now() - savepoint.quietSince;
    if (quietFor < SAVEPOINT_QUIET_MS) {
      savepoint.timer = setTimeout(look, SAVEPOINT_QUIET_MS - quietFor);
      return;
    }
    savepoint.shared = true;
    savepoint.letIn.give();
  };
  if (savepoint.timer === undefined) look();
  return savepoint.letIn.given;
}
