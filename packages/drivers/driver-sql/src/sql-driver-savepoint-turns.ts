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
 * So a statement waits while any savepoint open in its transaction is one it is
 * not inside. It is inside the savepoint whose handle it names, and those its
 * code was called in: that is told by the async context, for a hook a savepoint
 * sets off may still hold the transaction's own handle, and must not wait for
 * its caller. The handle alone does not answer, for a savepoint can be open
 * inside the one it names.
 *
 * With no such savepoint open a statement passes with one property read. COMMIT
 * and ROLLBACK never wait.
 *
 * ## Why a wait can end early
 *
 * The savepoint's body can wait for work that waits here: a read two callers
 * share, a line in this process. Neither would ever go on. So a savepoint that
 * has sent nothing for {@link SAVEPOINT_QUIET_MS} lets the others in. If it then
 * rolls back over a write it let in, that write is gone although it was answered
 * as done, so the transaction can no longer be committed
 * ({@link lostBesideSavepoint}): the caller is told, and nothing is half stored.
 *
 * ## A body that catches a refused statement and returns (#44854)
 *
 * PostgreSQL then refuses the RELEASE too (`25P02`), and with nothing rolled
 * back to the savepoint the whole transaction stayed aborted: its COMMIT stored
 * nothing. So such a savepoint is rolled back, and its caller gets the error the
 * statement was refused with, marked {@link SAVEPOINT_UNDONE}. The transaction
 * around it goes on, without what the savepoint wrote. Any other error a
 * savepoint ends in, a refused RELEASE or ROLLBACK included, carries no mark: the
 * transaction may be gone.
 *
 * The mark is put on only when the database has answered the ROLLBACK (#45836).
 * knex waits 5 seconds for that answer and then ends the savepoint in the same
 * error as if it had come. So the answer itself is noted; without it there is no
 * mark, and the transaction around the savepoint is rolled back as a whole.
 *
 * ## A savepoint opened by its body's first statement (#46095)
 *
 * Asked for through {@link SAVEPOINT_ON_FIRST_STATEMENT}, a savepoint takes its
 * place in the line, and its body runs with a handle of its own, but nothing is
 * sent. The first statement of the body opens it, and is sent after it:
 * whichever handle the statement names, and with the savepoints around it that
 * are not open either. Statements the body makes together share the one opening,
 * and each is sent only when the database has opened the savepoint.
 * From there on it is a savepoint like any other. A body that sends nothing ends
 * with nothing sent.
 *
 * Until it is open it holds no work, so no statement waits for it and none goes
 * into it. Another savepoint does wait, so that bodies still run one at a time.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { StandardErrorCode } from '@objectstack/spec/api';
import type { Knex } from 'knex';
import {
  SAVEPOINT_ON_FIRST_STATEMENT, handleBeforeSavepoint, type LateSavepoint, type Nest,
} from './savepoint-on-first-statement.js';
import { leaveEventLoopTurns, statementsGone, type EventLoopTurn } from './sqlite-event-loop-turn.js';

/** How long an open savepoint may send nothing before the statements that wait for it go on. */
export const SAVEPOINT_QUIET_MS = 1_000;

/** Something that happens once. Its promise is made when somebody waits, which for most savepoints is never. */
class Signal {
  private over = false;
  private promise: Promise<void> | undefined;
  private resolve: (() => void) | undefined;
  get given(): Promise<void> {
    return (this.promise ??= this.over ? Promise.resolve() : new Promise((resolve) => { this.resolve = resolve; }));
  }
  give(): void {
    this.over = true;
    this.resolve?.();
  }
}

/**
 * On the error of a savepoint that was rolled back, as the database confirmed,
 * because its body had caught a refused statement. `@objectstack/objectql` reads
 * it by this registered name (`hook-write-unit.ts`): the transaction around the
 * savepoint can go on.
 */
export const SAVEPOINT_UNDONE: unique symbol = Symbol.for('objectstack.driver.savepointUndone');

/** One open savepoint. */
interface Savepoint {
  /** The savepoint whose handle it was opened on. */
  readonly outer: Savepoint | undefined;
  readonly ended: Signal;
  /** Given when the savepoint ended, or when it went quiet and lets the others in (`shared`). */
  readonly letIn: Signal;
  shared: boolean;
  /** A write of code outside it went into it. */
  tookIn: boolean;
  /** What it, or one inside it, has under way at the database now, and when the last of that was answered. */
  running: number;
  quietSince: number;
  /** The first statement PostgreSQL refused in it: the savepoint can only be rolled back. */
  refused?: { readonly error: unknown };
  /** The database answered its ROLLBACK TO, and without an error. */
  rolledBack: boolean;
  /** True until its first statement comes and has it opened. Until then the savepoint holds no work. */
  unopened?: boolean;
  /** There until the database has opened it: a statement inside it waits for that, and is sent after it. */
  opens?: SavepointInLine;
  /** knex's own nested form of its handle, once it is open. */
  nest?: Nest;
  /** Set once somebody waits, so a savepoint nobody waits for starts no timer. */
  timer?: ReturnType<typeof setTimeout>;
}

/** What the handles of one transaction share. */
interface Whole {
  readonly trx: Knex.Transaction;
  readonly turn: EventLoopTurn;
  /**
   * The innermost open savepoint; the ones around it are its `outer`s. There is
   * one such line at a time, as knex runs the savepoints of a handle in turn.
   */
  innermost: Savepoint | undefined;
  /** A savepoint rolled back over a write it had let in. */
  lost: boolean;
}

const wholes = new WeakMap<object, Whole>();

/** The savepoints the running code was called in, of whichever transaction. */
const calledIn = new AsyncLocalStorage<ReadonlySet<Savepoint>>();

function* outwards(from: Savepoint | undefined): Generator<Savepoint> {
  for (let at = from; at; at = at.outer) yield at;
}

/** The innermost savepoint a statement has to go into that is not open yet. */
function toOpen(whole: Whole, handle: Savepoint | undefined): SavepointInLine | undefined {
  if (!whole.innermost?.opens && !whole.innermost?.outer) return undefined;
  const inside = insideOf(handle);
  return [...outwards(whole.innermost)].find((at) => at.opens && inside.has(at))?.opens;
}

/** The savepoints a statement on `handle`'s handle is inside, asked where it is made. */
function insideOf(handle: Savepoint | undefined): ReadonlySet<Savepoint> {
  const inside = new Set(calledIn.getStore());
  for (let at = handle; at; at = at.outer) inside.add(at);
  return inside;
}

/** The step knex rolls a savepoint back with, sent on the savepoint's own handle. */
const ROLLBACK_TO = /^rollback to savepoint\b/i;

/** A read that takes no lock, of a row or of an object, leaves nothing a rollback could undo. */
const PLAIN_READ = /^\s*select\b(?![\s\S]*\b(?:for\s+(?:no\s+key\s+|key\s+)?(?:update|share)\b|pg_(?:try_)?advisory_xact_lock(?:_shared)?\([^()]*,))/i;

type Send = (connection: unknown, query: unknown, ...rest: unknown[]) => Promise<unknown>;

/** Make the statements of `trx`, a transaction just opened, wait for its savepoints, and theirs for the ones inside them. */
export function keepSavepointsApart(trx: Knex.Transaction): void {
  const whole: Whole = { trx, innermost: undefined, lost: false, turn: {} };
  wholes.set(trx, whole);
  guard(trx, whole, undefined);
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

/** `own` is the savepoint `trx` is the handle of, or `undefined` for the transaction's own handle. */
function guard(trx: Knex.Transaction, whole: Whole, own: Savepoint | undefined): void {
  const client = trx.client as Record<'query' | 'stream', Send>;
  const abortsOnRefusal = (trx.client as { dialect?: unknown }).dialect === 'postgresql';
  /** Note a refusal on the savepoint the statement went into, before the caller can catch it. */
  const noted = (sent: Promise<unknown>): Promise<unknown> => {
    const at = [...outwards(whole.innermost)].find((open) => !open.unopened);
    if (!abortsOnRefusal || !at) return sent;
    return sent.catch((error: unknown) => {
      if (isServerRefusal(error)) at.refused ??= { error };
      throw error;
    });
  };
  // Below the counting, so a statement that waits for its turn is under way and its savepoint is not quiet.
  leaveEventLoopTurns(trx, whole.turn);
  for (const method of ['query', 'stream'] as const) {
    const send = client[method];
    const held: Send = async (connection, query, ...rest) => {
      const inside = insideOf(own);
      const inTheWay = () => [...outwards(whole.innermost)].find((at) => !at.shared && !at.unopened && !inside.has(at));
      for (let at = inTheWay(); at; at = inTheWay()) await quietOrEnded(at);
      // Nothing may come between the look above and the sending.
      if (!PLAIN_READ.test(String((query as { sql?: unknown }).sql))) {
        for (const at of outwards(whole.innermost)) if (!at.unopened && !inside.has(at)) at.tookIn = true;
      }
      return counted(inside, noted(send(connection, query, ...rest)));
    };
    client[method] = (connection, query, ...rest) => {
      // knex sends its own steps (COMMIT, ROLLBACK, RELEASE …) as a bare string.
      if (typeof query === 'string') {
        const step = send(connection, query, ...rest);
        if (!own || !ROLLBACK_TO.test(query)) return step;
        return step.then((answer) => { own.rolledBack = true; return answer; });
      }
      const first = toOpen(whole, own);
      if (first) return first.open().then(() => client[method](connection, query, ...rest));
      if (whole.innermost !== own) return held(connection, query, ...rest);
      const sent = send(connection, query, ...rest);
      return own || calledIn.getStore() ? counted(insideOf(own), noted(sent)) : sent;
    };
  }

  // The handle forwards to its context, which is where knex puts the nested form too.
  const context = (trx as unknown as { context: { transaction: Nest } }).context;
  const nest = context.transaction.bind(context);
  if (own) own.nest = nest;
  context.transaction = savepointsOn(whole, own, nest);
  Object.assign(trx, { [SAVEPOINT_ON_FIRST_STATEMENT]: () => lateSavepoint(whole, own, nest) });
}

/** The savepoint in the line that code `inside` those is not inside: a new one starts when it has ended. */
function lineTakenBy(whole: Whole, inside: ReadonlySet<Savepoint>): Savepoint | undefined {
  if (!whole.innermost) return undefined;
  return [...outwards(whole.innermost)].find((at) => !inside.has(at));
}

/** Put a savepoint on the handle `own` is the savepoint of into the line. */
function takePlace(whole: Whole, own: Savepoint | undefined): Savepoint {
  const mine: Savepoint = {
    outer: own, ended: new Signal(), letIn: new Signal(), shared: false, tookIn: false, running: 0, quietSince: 0,
    rolledBack: false,
  };
  whole.innermost = mine;
  return mine;
}

/** The nested form of the handle `own` is the savepoint of; `nest` is knex's own. */
function savepointsOn(whole: Whole, own: Savepoint | undefined, nest: Nest): Nest {
  return async (body, config) => {
    // Without a body the caller ends the savepoint by hand, and nothing says what runs in it.
    if (typeof body !== 'function') return nest(body, config);
    const inside = insideOf(own);
    const first = () => lineTakenBy(whole, inside)?.ended.given ?? statementsGone(whole.trx);
    for (let wait = first(); wait; wait = first()) await wait;
    // Asked for on a handle from inside a savepoint of that handle: knex runs it after that one.
    if (whole.innermost !== own) {
      await toOpen(whole, own)?.open();
      return nest(body, config);
    }
    const mine = takePlace(whole, own);
    return runSavepoint(whole, mine, nest, (nested) => calledIn.run(new Set([...inside, mine]), () => body(nested)), config);
  };
}

/** What {@link SAVEPOINT_ON_FIRST_STATEMENT} answers on the handle `own` is the savepoint of. */
function lateSavepoint(whole: Whole, own: Savepoint | undefined, nest: Nest): LateSavepoint | Promise<void> | undefined {
  const inside = insideOf(own);
  const taken = lineTakenBy(whole, inside);
  if (taken) return taken.ended.given;
  return whole.innermost === own ? new SavepointInLine(whole, takePlace(whole, own), inside, nest) : undefined;
}

/** A savepoint that has its place in the line and is opened by its first statement. */
class SavepointInLine implements LateSavepoint {
  private readonly inside: ReadonlySet<Savepoint>;
  private made: Knex.Transaction | undefined;
  private opening: Promise<Knex.Transaction> | undefined;
  /** How the savepoint ends, once it is being opened. */
  private ending: Promise<unknown> | undefined;
  private settle: ((failed: { readonly error: unknown } | undefined) => void) | undefined;
  private over = false;

  constructor(private readonly whole: Whole, private readonly mine: Savepoint, around: Iterable<Savepoint>, private readonly nest: Nest) {
    this.inside = new Set(around).add(mine);
    mine.unopened = true;
    mine.opens = this;
  }

  get handle(): Knex.Transaction {
    const nest: Nest = async (body, config) => { await this.open(); return this.mine.nest!(body, config); };
    return (this.made ??= handleBeforeSavepoint(
      this.whole.trx, () => this.open(), savepointsOn(this.whole, this.mine, nest),
      () => lateSavepoint(this.whole, this.mine, nest), () => this.over,
    ));
  }

  run<T>(body: () => T): T {
    return calledIn.run(this.inside, body);
  }

  open(): Promise<Knex.Transaction> {
    if (!this.opening && this.over) return Promise.reject(new Error('This savepoint has ended, so nothing more runs in it.'));
    return (this.opening ??= new Promise((given, refused) => {
      this.mine.unopened = false;
      const settled = new Promise<{ readonly error: unknown } | undefined>((resolve) => { this.settle = resolve; });
      this.ending = runSavepoint(this.whole, this.mine, this.nest, async (nested) => {
        this.mine.opens = undefined;
        given(nested);
        const failed = await settled;
        if (failed) throw failed.error;
      });
      this.ending.catch(refused);
    }));
  }

  end(failed: { readonly error: unknown } | undefined): Promise<unknown> | undefined {
    this.over = true;
    if (this.ending) this.settle!(failed);
    else {
      this.mine.unopened = false;
      this.mine.opens = undefined;
      end(this.whole, this.mine);
    }
    return this.ending;
  }
}

/** Open the savepoint `mine`, run `body` in it, and end it. */
async function runSavepoint(whole: Whole, mine: Savepoint, nest: Nest, body: (nested: Knex.Transaction) => Promise<unknown>, config?: unknown): Promise<unknown> {
  // Opening and ending it are its own statements too: they may queue behind one already on its way.
  const line = [...outwards(mine)];
  begun(line);
  /** The refusal the body caught before it returned. */
  let caught: Savepoint['refused'];
  try {
    for (let gone = statementsGone(whole.trx); gone; gone = statementsGone(whole.trx)) await gone;
    return await nest(async (nested) => {
      answered(line);
      try {
        guard(nested, whole, mine);
        const value = await body(nested);
        caught = mine.refused;
        if (caught) throw caught.error;
        return value;
      } finally {
        if (statementsGone(nested)) await statementsGone(nested);
        begun(line);
      }
    }, config);
  } catch (error) {
    if (mine.tookIn) whole.lost = true;
    if (caught && mine.rolledBack) throw undone(caught.error);
    throw error;
  } finally {
    answered(line);
    end(whole, mine);
  }
}

/**
 * Did the server refuse the statement? Its answer has an SQLSTATE and a severity.
 * A failed socket has a code too, `EPIPE`, and no severity.
 */
function isServerRefusal(error: unknown): boolean {
  const { code, severity } = (error ?? {}) as { code?: unknown; severity?: unknown };
  return typeof severity === 'string' && /^[0-9A-Z]{5}$/.test(String(code));
}

/** Mark `error` with {@link SAVEPOINT_UNDONE}. */
function undone(error: unknown): unknown {
  Object.defineProperty(error, SAVEPOINT_UNDONE, { value: true, enumerable: false, configurable: true });
  return error;
}

/** `savepoint` has ended, and with it any that was left open inside it. */
function end(whole: Whole, savepoint: Savepoint): void {
  const open = [...outwards(whole.innermost)];
  const depth = open.indexOf(savepoint);
  if (depth >= 0) whole.innermost = savepoint.outer;
  for (const at of depth >= 0 ? open.slice(0, depth + 1) : [savepoint]) {
    clearTimeout(at.timer);
    at.letIn.give();
    at.ended.give();
  }
}

function begun(savepoints: Iterable<Savepoint>): void {
  for (const at of savepoints) at.running += 1;
}

function answered(savepoints: Iterable<Savepoint>): void {
  for (const at of savepoints) {
    at.running -= 1;
    at.quietSince = performance.now();
  }
}

/** Count a statement as one of `savepoints` until it is answered. */
async function counted<T>(savepoints: Iterable<Savepoint>, statement: Promise<T>): Promise<T> {
  begun(savepoints);
  try {
    return await statement;
  } finally {
    answered(savepoints);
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
