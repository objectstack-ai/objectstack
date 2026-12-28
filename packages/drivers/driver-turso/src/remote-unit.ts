// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44244] One short write transaction on a remote libSQL database, a "unit"
 * (ADR-0119 D4).
 *
 * # The queue
 *
 * A request leaves only after the one before it was answered and the unit is
 * still open. Over HTTP the server names the end of a transaction once, and a
 * statement sent after that would run on its own and be stored.
 *
 * # The head
 *
 * Every request starts by releasing, or rolling back to, the savepoint
 * `os_unit`, which exists only inside this transaction, and sets it again. If
 * the transaction is gone, that first step is refused and the rest of the
 * request does not run. So the server refuses a late statement too, and it
 * costs no round trip. The same step proves what an error means: a unit lives
 * on only if its head passed and the statement after it was refused. ⛔ Never
 * judge that by a code, a text, an error class or `tx.closed`: a key declared
 * `ON CONFLICT ROLLBACK` answers `SQLITE_CONSTRAINT` and ends the transaction.
 *
 * A refused statement may have been the second of two. What is left of it is
 * undone by the next request, whose head is then `ROLLBACK TO os_unit`.
 *
 * # The reads
 *
 * A read whose answer the unit has is not sent again (`remote-unit-reads.ts`).
 * It still waits for its turn, and a unit that is over still refuses it.
 * [#45880] The reads whose answers a write changes are asked again behind it, in
 * its request. They are the unit's own: the database refusing one refuses
 * nothing the caller asked for, so the request is then sent without them.
 *
 * [#46325] Reads that are asked for at the same time do not need each other's
 * answers, so they travel in one request. A read therefore waits until the code
 * running now has asked for all it can ({@link everythingAsked}) and takes along
 * the reads that stand right behind it in the queue. ⛔ Never one from behind a
 * write, a step of a part or a COMMIT: its answer is the one after that. When
 * the database refuses one of them, each is asked again on its own, so every
 * caller gets the answer, or the refusal, of their own read.
 *
 * # Nested parts
 *
 * {@link ShortTransaction.transaction} is the form `runInSavepoint` looks for.
 * A part has a savepoint of its own below `os_unit`. Opening and closing one
 * sends nothing: the steps join the head of the next request. What other code
 * asks for waits until the part has ended (`remote-unit-parts.ts`), so undoing a
 * part undoes its own work only.
 *
 * # The end
 *
 * The lock is held for {@link MAX_HOLD_MS} at most, counted from the first
 * answer. Whatever ends a unit answers everyone who waits at once. Nothing was
 * stored then, for certain, unless a COMMIT was under way. Then the receipt of
 * the unit is asked (`remote-unit-receipt.ts`), and until it has answered no
 * other unit of this process begins. Without an answer the COMMIT is reported
 * as unknown, and never as rolled back.
 */

import type { InStatement, ResultSet, Transaction } from '@libsql/client';
import { StandardErrorCode } from '@objectstack/spec/api';
import { asSingleStatementError, failedStatementIndex } from './remote-batch-error.js';
import { isPlainRead, UnitPart } from './remote-unit-parts.js';
import { MAX_WAITING_UNITS, type RemoteUnitPlace } from './remote-unit-places.js';
import { SCHEMA_QUESTION, UnitReads, type ReadBehind } from './remote-unit-reads.js';
import { rowsOf, SaveAlreadyStoredError, settle, SETTLE_MS, type ReceiptReading, type WriteReceipt } from './remote-unit-receipt.js';

/** How many reads one request carries that were asked for at the same time. */
export const MAX_READS_TOGETHER = 24;

/** How long a unit may hold the write lock. `maxHoldMs` can only lower it. */
export const MAX_HOLD_MS = 5_000;
/** A unit that held the lock longer is named in the log. */
export const WARN_HOLD_MS = 1_000;
/**
 * A unit that has ended keeps its place in the line until it has let go of the
 * lock, and this long at most: a request that never gets an answer must not
 * stop every later unit of the process. The server has ended it by then.
 */
export const KEEP_PLACE_MS = 10_000;

export interface ShortTransactionOptions {
  /** Refuse the caller when the first statement has waited this long for the write lock. No limit when omitted. */
  maxWaitMs?: number;
  /** End the unit when it has held the write lock this long. 5000 at most, and when omitted. */
  maxHoldMs?: number;
}

/** What one short transaction cost the database, for the host's log. No data of the save. */
export interface ShortTransactionReading {
  /** From its first request until the database's first answer, or until it gave up. */
  waitedMs: number;
  /**
   * How long it held the write lock: from the database's first answer until the
   * driver ended it. 0 when it had no answer. Without the ROLLBACK, and without
   * the time a lost answer to COMMIT was looked for.
   */
  heldMs: number;
  /**
   * What was sent for its caller, COMMIT included, and no read that was answered
   * without asking the database. One that ended while it waited for its turn
   * counts 1, though nothing had reached the database.
   */
  requests: number;
  /**
   * `rolled-back`: its caller gave it up, or a statement or its COMMIT was
   * refused or did not run. Any other word but `committed` is the
   * {@link RemoteUnitReason} for which it ended before its caller was done.
   */
  outcome: 'committed' | 'rolled-back' | RemoteUnitReason;
}

/** The handle of a short transaction, or of a part of one. It travels in `options.transaction`. */
export interface ShortTransaction {
  /** Run `body` in a part of its own: kept when `body` succeeds, undone when it throws. */
  transaction<T>(body: (nested: ShortTransaction) => Promise<T>): Promise<T>;
  /**
   * [#44544] Why the whole ended before it was committed or rolled back: the
   * time limit, a busy database, a lost connection. Whatever the caller's own
   * code made of the refused statement, this is the answer to the save.
   */
  readonly endedEarly?: Error;
  /**
   * [#46215] Can a write that was sent in the whole, by whatever path, have
   * reached `table`? True as well where that cannot be told.
   */
  mayHaveWritten(table: string): boolean;
}

/**
 * Why a unit refuses:
 *
 *  - `cap`: it held the lock for the longest time allowed. Nothing was stored.
 *  - `wait`: the lock was not free within `maxWaitMs`, or too many units of this
 *    process waited for it already. Nothing was stored.
 *  - `ended`: it is over, or the database ended it. Nothing was stored, except
 *    where the message says that it was committed.
 *  - `transport`: a request got no answer, or one that does not name the statement
 *    it refused, so nothing shows that the transaction is still open. A server
 *    answers a text it cannot parse that way. Nothing was stored.
 *  - `not-in-a-unit`: this call cannot run in a unit. The unit goes on.
 *  - `commit-unknown`: COMMIT was sent and its answer is missing. It may be stored.
 *  - `key-reused`: another save is stored under the caller's key. Nothing of this one was stored.
 */
export type RemoteUnitReason = 'cap' | 'wait' | 'ended' | 'transport' | 'not-in-a-unit' | 'commit-unknown' | 'key-reused';

/**
 * [#44542] What a caller is told. 409 for a save that was not stored and can be
 * sent again. ⛔ Never 404, 405 or 501: a client reads those as "no
 * transactions here" and saves the records one by one (ADR-0119 D4). ⛔ And an
 * unknown COMMIT never reads as "not stored".
 */
const ENVELOPES: Record<RemoteUnitReason, { code: string; status: number }> = {
  cap: { code: 'ERR_TRANSACTION_TIME_LIMIT', status: 409 },
  wait: { code: 'ERR_TRANSACTION_BUSY', status: 409 },
  ended: { code: 'ERR_TRANSACTION_ENDED', status: 409 },
  transport: { code: 'ERR_TRANSACTION_ENDED', status: 409 },
  'not-in-a-unit': { code: StandardErrorCode.enum.INVALID_QUERY, status: 400 },
  'commit-unknown': { code: 'ERR_TRANSACTION_OUTCOME_UNKNOWN', status: 500 },
  'key-reused': { code: 'ERR_IDEMPOTENCY_KEY_REUSED', status: 422 },
};

export class RemoteUnitError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(readonly reason: RemoteUnitReason, message: string, cause?: unknown) {
    super(message);
    this.name = 'RemoteUnitError';
    this.code = ENVELOPES[reason].code;
    this.status = ENVELOPES[reason].status;
    // Not enumerable, so an answer that spreads the error does not carry the database's text.
    if (cause !== undefined) Object.defineProperty(this, 'cause', { value: cause, enumerable: false });
  }
}

/** What a unit uses of a `@libsql/client` transaction. */
export type RemoteUnitStream = Pick<Transaction, 'batch' | 'rollback' | 'close'>;

export interface RemoteUnitHost {
  /** Open a stream for the unit. Called with the first request, never before. */
  open(): Promise<RemoteUnitStream>;
  /** [#44543] Run statements outside the unit, as one write transaction. For the question after a lost COMMIT. */
  write(statements: InStatement[]): Promise<ReadonlyArray<ReadonlyArray<Record<string, unknown>>>>;
  /** [#44542] Join the line of this process's units, before the first request. `undefined` when it is full. */
  takePlace(): RemoteUnitPlace | undefined;
  warn(message: string): void;
  /** Called with every handle the unit gives out, before anyone holds it. */
  onHandle(handle: ShortTransaction, unit: RemoteUnit): void;
  /** Called once, when the unit has ended. */
  onEnd(): void;
  /** Called once, when it is known how the unit ended. Not for one that sent nothing. */
  onReading?(reading: ShortTransactionReading): void;
}

/** A caller whose request waits in the queue or at the database. */
interface Waiting {
  readonly refuse: (error: unknown) => void;
  readonly commit: boolean;
  sent: boolean;
  /** [#46325] The one plain read it asks for, while that may still go with others. */
  read?: LoneRead;
  /** The answer to {@link read}, when it went with one that was asked before it. */
  answer?: ResultSet;
}

interface LoneRead {
  readonly handle: object;
  readonly statement: InStatement;
}

/**
 * How the stream is given up. `close` sends no ROLLBACK: the database ended the
 * transaction itself, or a COMMIT was sent. `…-when-answered` leaves the request
 * under way alone, one that waits for the lock or a COMMIT, and lets go after it.
 */
type Release = 'rollback' | 'close' | 'rollback-when-answered' | 'close-when-answered';

type PartStep = readonly ['open' | 'keep' | 'undo', string];

/** Whether a statement is one of the steps a unit puts in front of a caller's statement. */
export const isUnitStep = (sql: string): boolean => sql === SCHEMA_QUESTION || /^(?:SAVEPOINT|RELEASE|ROLLBACK TO) os_(?:unit|part_\d+)$/.test(sql);

const NOTHING_STORED = 'Nothing of it was stored.';

const afterThisTurn: (run: () => void) => unknown = globalThis.setImmediate ?? ((run) => setTimeout(run, 0));
/** Settles when the code that runs now has asked for everything it can before an answer comes. */
const everythingAsked = (): Promise<void> => new Promise((resolve) => { afterThisTurn(resolve); });

export class RemoteUnit {
  /** The unit's own handle. */
  readonly handle: ShortTransaction;
  private readonly root = new UnitPart(null);
  private readonly parts = new WeakMap<object, UnitPart>();
  /** The parts open now, from the outside in. Each is opened on the one before it, or inside it. */
  private readonly openParts: UnitPart[] = [];
  /** A part was undone over a write of other code that it had let in. */
  private lost = false;
  private partCount = 0;
  /** What it has read: only its own writes can change that while it holds the lock. */
  private readonly reads = new UnitReads();

  private stream: RemoteUnitStream | undefined;
  private place: RemoteUnitPlace | undefined;
  private placeTimer: ReturnType<typeof setTimeout> | undefined;
  /** The database has the transaction: its first request was answered. */
  private started = false;
  /** The last statement was refused, and the next request undoes what is left of it. */
  private refused = false;
  /** Steps of parts opened or closed since the last request. */
  private steps: PartStep[] = [];

  private queue: Promise<void> = Promise.resolve();
  private readonly waiting = new Set<Waiting>();
  private end: RemoteUnitError | undefined;
  private committed = false;
  /** [#44543] The outcome of a COMMIT without an answer is being asked for. */
  private settling = false;
  private disconnected = false;
  /** Settles when the unit ends. */
  private readonly over: Promise<void>;
  private endNow!: () => void;

  private readonly maxWaitMs: number | undefined;
  private readonly maxHoldMs: number;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private askedAt = 0;
  private heldSince = 0;
  private endedAt = 0;
  private requests = 0;

  constructor(private readonly host: RemoteUnitHost, options: ShortTransactionOptions = {}, private readonly receipt?: WriteReceipt) {
    this.maxWaitMs = positive('maxWaitMs', options.maxWaitMs);
    this.maxHoldMs = Math.min(positive('maxHoldMs', options.maxHoldMs) ?? MAX_HOLD_MS, MAX_HOLD_MS);
    this.over = new Promise((resolve) => { this.endNow = resolve; });
    this.handle = this.handleOf(this.root);
  }

  /**
   * [#44543] Claim the row of the caller's key, before anything else of the
   * save. Throws when a save is stored under it, and the unit is over then.
   */
  async claimKey(): Promise<void> {
    if (!this.receipt?.claimed) return;
    try {
      const reading = this.receipt.read(rowsOf(await this.request(this.handle, this.receipt.claim())));
      if (reading.kind !== 'stored') throw this.storedBefore(reading);
    } catch (error) {
      if (!this.end) this.finish('ended', `This short transaction was rolled back. ${NOTHING_STORED}`);
      throw error;
    }
  }

  /** The answer when the row of this unit's key is another unit's. */
  private storedBefore(reading: ReceiptReading): Error {
    if (reading.kind === 'other' && reading.sameContent) return new SaveAlreadyStoredError(reading.records);
    return new RemoteUnitError('key-reused', `Another save is already stored under this key, and its content is different. ${NOTHING_STORED}`);
  }

  // ── Statements ─────────────────────────────────────────────────────────────

  /** Send one statement for `handle`. A refusal is the error the statement gives on its own. */
  async execute(handle: object, statement: InStatement): Promise<ResultSet> {
    try {
      return (await this.request(handle, [statement]))[0]!;
    } catch (error) {
      throw asSingleStatementError(error);
    }
  }

  /** Send statements for `handle` as one request. A refusal names the statement by its place in `statements`. */
  batch(handle: object, statements: InStatement[]): Promise<ResultSet[]> {
    return this.request(handle, statements);
  }

  private async request(handle: object, statements: InStatement[]): Promise<ResultSet[]> {
    const part = this.parts.get(handle)!;
    const inside = part.inside();
    this.reads.writing(statements);
    const read = statements.length === 1 && isPlainRead(statements[0]!) ? { handle, statement: statements[0]! } : undefined;
    for (;;) {
      const answer = await this.inTurn(false, async (waiting) => {
        if (!part.open) throw new RemoteUnitError('ended', `This part of the short transaction is over, so the statement was not sent.`);
        // Looked at in its turn, so no part can open between the look and the sending.
        const inTheWay = this.openParts.find((at) => !at.shared && !inside.has(at));
        return inTheWay ?? this.sendInside(waiting, inside, statements);
      }, read);
      if (!(answer instanceof UnitPart)) return answer;
      await Promise.race([answer.endedOrQuiet(), this.over]);
    }
  }

  private async sendInside(waiting: Waiting, inside: ReadonlySet<UnitPart>, statements: InStatement[]): Promise<ResultSet[]> {
    const around = [...this.openParts];
    if (!statements.every(isPlainRead)) for (const at of around) if (!inside.has(at)) at.tookIn = true;
    for (const at of around) at.began();
    try {
      if (waiting.answer) return [waiting.answer];
      const known = this.reads.recall(statements);
      if (known) return known;
      const together = waiting.read && await this.sendTogether(waiting, waiting.read);
      if (together) return [together];
      const wide = this.reads.wider(statements);
      if (wide) {
        const [answer] = await this.send(waiting, this.head(), [wide]);
        this.reads.took([wide], [answer!]);
        const own = this.reads.narrowed(statements[0]!, wide, answer!);
        if (own) return [own];
        // Not what its ids promised, so it is asked as it is.
      }
      const behind = this.reads.behind(statements);
      const results = await this.sendWithReads(waiting, statements, behind);
      this.reads.took(statements, results, behind.slice(0, results.length - statements.length));
      return results.slice(0, statements.length);
    } finally {
      for (const at of around) at.answered();
    }
  }

  /**
   * [#46325] Send `read` and the reads asked for together with it as one
   * request. Answers `undefined` when it is to be asked on its own after all.
   */
  private async sendTogether(waiting: Waiting, read: LoneRead): Promise<ResultSet | undefined> {
    await everythingAsked();
    if (this.end) throw this.end;
    const group: { readonly of: Waiting; readonly statement: InStatement; readonly wide: InStatement | undefined }[] = [];
    // In the order they were asked for, this one first.
    for (const of of this.waiting) {
      if (group.length === MAX_READS_TOGETHER || of.read?.handle !== read.handle) break;
      const { statement } = of.read;
      // One that is known by its turn is answered then.
      if (of === waiting || !this.reads.recall([statement])) group.push({ of, statement, wide: this.reads.wider([statement]) });
    }
    if (group.length < 2) return undefined;
    for (const { of } of group) of.read = undefined;
    const asked = group.map(({ statement, wide }) => wide ?? statement);
    let results: ResultSet[];
    try {
      results = await this.send(waiting, this.head(), asked);
    } catch (error) {
      if (this.end || typeof (error as { statementIndex?: unknown } | null | undefined)?.statementIndex !== 'number') throw error;
      this.waiting.add(waiting);
      return undefined;
    }
    group.forEach(({ of, statement, wide }, at) => {
      this.reads.took([asked[at]!], [results[at]!]);
      of.answer = wide ? this.reads.narrowed(statement, wide, results[at]!) : results[at]!;
    });
    return waiting.answer;
  }

  private async sendWithReads(waiting: Waiting, statements: InStatement[], behind: ReadBehind[]): Promise<ResultSet[]> {
    try {
      return await this.send(waiting, this.head(), [...statements, ...behind.map(({ statement }) => statement)]);
    } catch (error) {
      const refused = (error as { statementIndex?: unknown } | null | undefined)?.statementIndex;
      if (this.end || typeof refused !== 'number' || refused < statements.length) throw error;
      // The next head undoes the statements that ran before the refused read, and they run once more.
      this.waiting.add(waiting);
      return this.send(waiting, this.head(), statements);
    }
  }

  /** Run `body` when everything asked for before it has settled. The caller is answered at once when the unit ends. */
  private inTurn<T>(commit: boolean, body: (waiting: Waiting) => Promise<T> | T, read?: LoneRead): Promise<T> {
    if (this.end) return Promise.reject(this.end);
    return new Promise<T>((resolve, reject) => {
      const waiting: Waiting = { refuse: reject, commit, sent: false, read };
      this.waiting.add(waiting);
      this.queue = this.queue.then(async () => {
        try {
          if (!this.end && this.started && Date.now() - this.heldSince >= this.maxHoldMs) this.reachCap();
          if (this.end) throw this.end;
          resolve(await body(waiting));
        } catch (error) {
          reject(error);
        } finally {
          this.waiting.delete(waiting);
        }
      });
    });
  }

  private async send(waiting: Waiting, head: InStatement[], statements: InStatement[]): Promise<ResultSet[]> {
    const waitTimer = !this.started && this.maxWaitMs !== undefined
      ? setTimeout(() => {
        const message = `The database was busy with another write for ${this.maxWaitMs} ms, so this one was given up. ${NOTHING_STORED}`;
        this.finishEarly('wait', message, undefined, 'rollback-when-answered');
      }, this.maxWaitMs)
      : undefined;
    waiting.sent = true;
    if (this.requests === 0) this.askedAt = Date.now();
    this.requests += 1;
    try {
      if (!this.stream) await this.myTurn();
      const stream = (this.stream ??= await this.host.open());
      if (this.end) throw this.end;
      const results = await stream.batch([...head, ...statements]);
      if (!this.started) this.reads.schemaAnswered(results[0]!);
      this.answered(false);
      return results.slice(head.length);
    } catch (error) {
      if (this.end) throw this.end;
      // This caller gets an answer of its own; `finish` answers the others.
      this.waiting.delete(waiting);
      const index = failedStatementIndex(error);
      if (index !== undefined && index >= head.length) {
        this.answered(true);
        this.reads.forgetAll();
        throw withStatementIndex(error, index - head.length);
      }
      if (waiting.commit) throw error;
      if (index !== undefined) {
        throw this.finishEarly('ended', `The database had already ended this short transaction. ${NOTHING_STORED}`, error, 'close');
      }
      const code = (error as { code?: unknown } | null | undefined)?.code;
      if (!this.started && typeof code === 'string' && code.startsWith('SQLITE_BUSY')) {
        // [#44542] A database that refuses to wait instead of making the writer wait.
        throw this.finishEarly('wait', `The database was busy with another write, so this one was given up. ${NOTHING_STORED}`, error);
      }
      const answered = typeof code === 'string' && code.startsWith('SQL');
      const ended = this[answered ? 'finish' : 'finishEarly']('transport', `A request of this short transaction failed, and no answer shows that the transaction is still open, so it was ended. ${NOTHING_STORED}`, error);
      // [#44542] What the database said about the statement is this caller's answer.
      // A lost connection says nothing, so this caller is told what the others are.
      throw answered ? error : ended;
    } finally {
      clearTimeout(waitTimer);
      // Ended while this request waited for the lock or for its stream: let go now.
      if (this.end) void this.letGo();
    }
  }

  /** Wait until no other unit of this process is at the database. `maxWaitMs` counts this wait too. */
  private async myTurn(): Promise<void> {
    this.place ??= this.host.takePlace();
    if (!this.place) {
      throw this.finishEarly('wait', `${MAX_WAITING_UNITS} saves were already waiting for the database, so this one was given up at once. ${NOTHING_STORED}`);
    }
    await Promise.race([this.place.ready, this.over]);
    if (this.end) throw this.end;
  }

  /** A request was answered and its head passed. */
  private answered(refused: boolean): void {
    // A late answer changes nothing.
    if (this.end) return;
    this.refused = refused;
    this.steps = [];
    if (this.started) return;
    this.started = true;
    this.heldSince = Date.now();
    this.timer = setTimeout(() => this.reachCap(), this.maxHoldMs);
  }

  /** The steps before the statement of the next request, or before COMMIT. */
  private head(commit = false): string[] {
    if (this.started && this.refused && this.steps.length === 0 && !commit) return ['ROLLBACK TO os_unit'];
    // [#32500] The first request also asks what a write can reach (`remote-unit-reads.ts`).
    const head: string[] = this.started ? [] : [SCHEMA_QUESTION];
    if (this.started) {
      if (this.refused) head.push('ROLLBACK TO os_unit');
      head.push('RELEASE os_unit');
    }
    for (const [step, name] of this.steps) {
      if (step === 'open') head.push(`SAVEPOINT ${name}`);
      else if (step === 'keep') head.push(`RELEASE ${name}`);
      else head.push(`ROLLBACK TO ${name}`, `RELEASE ${name}`);
    }
    if (!commit) head.push('SAVEPOINT os_unit');
    return head;
  }

  // ── Nested parts ───────────────────────────────────────────────────────────

  private handleOf(part: UnitPart): ShortTransaction {
    const early = (): Error | undefined => this.early;
    const handle: ShortTransaction = { transaction: (body) => this.runPart(part, body), get endedEarly() { return early(); }, mayHaveWritten: (table) => this.reads.mayHaveWritten(table) };
    this.parts.set(handle, part);
    this.host.onHandle(handle, this);
    return handle;
  }

  private async runPart<T>(parent: UnitPart, body: (nested: ShortTransaction) => Promise<T>): Promise<T> {
    const before = Promise.race([parent.tail, this.over]);
    let done!: () => void;
    parent.tail = new Promise<void>((resolve) => { done = resolve; });
    try {
      await before;
      const part = new UnitPart(`os_part_${(this.partCount += 1)}`, parent);
      await this.inTurn(false, () => {
        if (!parent.open) throw new RemoteUnitError('ended', 'The short transaction this part belongs to is over.');
        this.openParts.push(part);
        part.opened();
        this.steps.push(['open', part.name!]);
      });
      let answer: T;
      try {
        answer = await part.call(() => body(this.handleOf(part)));
      } catch (error) {
        // The unit may have ended meanwhile. The body's own error says why it failed.
        await this.closePart(part, 'undo').catch(() => undefined);
        throw error;
      }
      await this.closePart(part, 'keep');
      return answer;
    } finally {
      done();
    }
  }

  private closePart(part: UnitPart, step: 'keep' | 'undo'): Promise<void> {
    // Its statements that still wait in the queue are refused; the one under way is waited for.
    part.open = false;
    return this.inTurn(false, () => {
      // Asked in its turn, not before: the part around it may have closed since, and took it along.
      const depth = this.openParts.indexOf(part);
      if (depth < 0) throw new RemoteUnitError('ended', 'The part around this one is over, so this one could not be kept.');
      // A part still open inside goes with it.
      for (const inner of this.openParts.splice(depth)) {
        inner.open = false;
        inner.over();
      }
      if (step === 'undo') {
        this.reads.forgetAll();
        if (part.tookIn) this.lost = true;
      }
      const at = this.steps.findIndex(([kind, name]) => kind === 'open' && name === part.name);
      // Its opening has not been sent, so nothing was sent in it: the database never hears of it.
      if (at >= 0) this.steps.splice(at);
      else this.steps.push([step, part.name!]);
    });
  }

  // ── The end ────────────────────────────────────────────────────────────────

  /** Resolves only when the database has confirmed the COMMIT. */
  async commit(handle: object): Promise<void> {
    this.assertWhole(handle);
    return this.inTurn(true, async (waiting) => {
      if (this.openParts.length > 0) {
        throw this.finish('ended', `COMMIT was asked for while a part of the short transaction was still open, so it was rolled back. ${NOTHING_STORED}`);
      }
      if (this.lost) {
        throw this.finish('ended', `Two steps of this short transaction wrote at the same time, and undoing one of them undid the other too, so it was rolled back. ${NOTHING_STORED} It can be sent again.`);
      }
      if (this.started) {
        const head = this.head(true);
        const receipt = this.receipt ? [this.receipt.last()] : [];
        const sent = this.send(waiting, [...head, ...receipt, 'COMMIT'], []);
        try {
          // The unit may be over before the answer comes: the receipt is asked then.
          await (this.receipt ? Promise.race([sent, this.over.then(() => { throw this.end; })]) : sent);
        } catch (error) {
          const refused = this.commitRefused(error, head.length, head.length + receipt.length);
          if (!this.settling) throw refused;
          return await this.settleCommit(waiting, sent);
        }
      }
      if (this.end) {
        this.host.warn('[TursoDriver] A short transaction whose outcome had been reported as unknown was committed after all.');
        throw this.end;
      }
      // This caller is answered below; `close` refuses the others.
      this.waiting.delete(waiting);
      this.committed = true;
      this.close(alreadyCommitted());
      this.stream?.close();
      this.leaveLine();
    });
  }

  /**
   * [#44543] Ask the receipt what became of a COMMIT without an answer. The
   * lock is free as soon as it answers, so the next unit begins then.
   */
  private async settleCommit(waiting: Waiting, sent: Promise<unknown>): Promise<void> {
    const receipt = this.receipt!;
    const stored: ReceiptReading = { kind: 'stored' };
    const late = sent.then(() => stored, () => new Promise<never>(() => {}));
    const reading = await Promise.race([
      late,
      settle(async () => receipt.read(await this.host.write(receipt.ask())), () => this.disconnected || this.committed),
    ]);
    this.waiting.delete(waiting);
    this.committed = reading?.kind === 'stored';
    if (this.committed) this.end = alreadyCommitted();
    else if (reading) this.end = new RemoteUnitError('ended', `The answer to COMMIT was lost, and the database had not run it. ${NOTHING_STORED}`);
    this.settling = false;
    this.leaveLine();
    this.tellReading();
    const outcome = this.committed ? 'was stored' : reading ? 'was not stored' : `is not known after ${SETTLE_MS} ms`;
    this.host.warn(`[TursoDriver] The answer to the COMMIT of a short transaction was lost. The receipt was asked: the save ${outcome}.`);
    if (this.committed) return;
    // Never seen, and the promise above rests on it: a COMMIT cannot run once the receipt says `void`.
    if (reading) void late.then(() => this.host.warn('[TursoDriver] A short transaction that had been answered as not stored was committed after all. Switch `shortTransactions` off on this database.'));
    throw reading?.kind === 'other' ? this.storedBefore(reading) : this.end!;
  }

  private commitRefused(error: unknown, headLength: number, commitAt: number): unknown {
    if (this.end) return this.end;
    const index = failedStatementIndex(error);
    if (index !== undefined && index >= headLength && index < commitAt) {
      return this.finish('ended', `The receipt of this short transaction could not be written, so it was rolled back. ${NOTHING_STORED}`, error);
    }
    if (index !== undefined && index < commitAt) {
      return this.finish('ended', `The database had already ended this short transaction, so COMMIT did not run. ${NOTHING_STORED}`, error, 'close');
    }
    const code = (error as { code?: unknown } | null)?.code;
    if (index === commitAt && typeof code === 'string' && code.startsWith('SQLITE_CONSTRAINT')) {
      // A deferred key: the database refuses the COMMIT and keeps the transaction open.
      this.finish('ended', `COMMIT was refused, so this short transaction was rolled back. ${NOTHING_STORED}`, error);
      return asSingleStatementError(error);
    }
    return this.finish('commit-unknown', COMMIT_UNKNOWN, error, 'close');
  }

  /** Done once the unit is over with nothing stored. An unknown COMMIT is thrown again, never answered as rolled back. */
  async rollback(handle: object): Promise<void> {
    this.assertWhole(handle);
    if (this.committed || this.end?.reason === 'commit-unknown') throw this.end!;
    if (this.end) return;
    // Behind a COMMIT under way: only its answer can say what is stored.
    if ([...this.waiting].some((waiting) => waiting.commit && waiting.sent)) {
      await this.queue;
      return this.rollback(handle);
    }
    this.finish('ended', `This short transaction was rolled back. ${NOTHING_STORED}`);
    await within(this.letGo(), this.maxHoldMs);
  }

  /** End the unit from outside, because its driver disconnects. */
  async disconnect(): Promise<void> {
    this.disconnected = true;
    if (this.end) return;
    this.interrupt('ended', `The driver was disconnected while this short transaction was open. ${NOTHING_STORED}`);
    await within(this.letGo(), this.maxHoldMs);
  }

  private assertWhole(handle: object): void {
    if (this.parts.get(handle) === this.root) return;
    throw new RemoteUnitError('not-in-a-unit', 'A part of a short transaction ends with its own body. Only the whole can be committed or rolled back.');
  }

  private reachCap(): void {
    this.interrupt('cap', `This short transaction held the database's write lock for ${this.maxHoldMs} ms, the longest time allowed, so it was ended. ${NOTHING_STORED}`);
  }

  /** End the unit from a timer or from outside. A COMMIT under way makes the outcome unknown. */
  private interrupt(reason: RemoteUnitReason, message: string): void {
    const committing = [...this.waiting].some((waiting) => waiting.commit && waiting.sent);
    if (committing) this.finish('commit-unknown', COMMIT_UNKNOWN, undefined, 'close-when-answered');
    else this.finishEarly(reason, message);
  }

  /**
   * End the unit: answer everyone who waits, and let the lock go without
   * waiting for that. Answers the refusal every later call gets.
   */
  private finish(reason: RemoteUnitReason, message: string, cause?: unknown, how: Release = 'rollback'): RemoteUnitError {
    if (this.end) return this.end;
    this.release = how;
    const end = new RemoteUnitError(reason, message, cause);
    this.close(end);
    if (how === 'rollback' || how === 'close') void this.letGo();
    return end;
  }

  /** {@link finish}, when neither the caller nor a refused statement ended it: see {@link ShortTransaction.endedEarly}. */
  private finishEarly(...how: Parameters<RemoteUnit['finish']>): RemoteUnitError {
    if (!this.end) {
      this.endsEarly = true;
      this.finish(...how);
    }
    return this.end!;
  }

  private endsEarly = false;
  private get early(): RemoteUnitError | undefined {
    return this.endsEarly ? this.end : undefined;
  }

  private close(end: RemoteUnitError): void {
    this.end = end;
    this.endedAt = Date.now();
    clearTimeout(this.timer);
    this.settling = end.reason === 'commit-unknown' && this.receipt !== undefined;
    this.endNow();
    for (const part of this.openParts) part.over();
    if (this.place) {
      this.placeTimer = setTimeout(() => this.leaveLine(), KEEP_PLACE_MS);
      this.placeTimer.unref?.();
    }
    for (const waiting of this.waiting) {
      // [#44543] Whoever asked for this COMMIT is answered by the receipt.
      if (!(this.settling && waiting.commit && waiting.sent)) waiting.refuse(end);
    }
    const held = this.started ? this.endedAt - this.heldSince : 0;
    if (held > WARN_HOLD_MS) {
      this.host.warn(
        `[TursoDriver] A short transaction held the database's write lock for ${held} ms in ${this.requests} request(s) and ended as `
          + `"${this.committed ? 'committed' : end.reason}". Every other write waited for it.`,
      );
    }
    this.host.onEnd();
    if (!this.settling) this.tellReading();
  }

  private tellReading(): void {
    if (this.requests === 0) return;
    this.host.onReading?.({
      waitedMs: (this.started ? this.heldSince : this.endedAt) - this.askedAt,
      heldMs: this.started ? this.endedAt - this.heldSince : 0,
      requests: this.requests,
      outcome: this.committed ? 'committed' : (this.end!.reason === 'commit-unknown' ? this.end : this.early)?.reason ?? 'rolled-back',
    });
  }

  /** The next unit of this process may go to the database. */
  private leaveLine(): void {
    // [#44543] Its COMMIT may still be running. `settleCommit` comes back here.
    if (this.settling) return;
    clearTimeout(this.placeTimer);
    this.place?.giveUp();
  }

  private release: Release = 'rollback';
  private released: Promise<void> | undefined;

  /** Give the stream up, once. A ROLLBACK goes behind a statement under way; a lost answer to it is logged. */
  private letGo(): Promise<void> {
    const stream = this.stream;
    if (!stream) {
      this.leaveLine();
      return Promise.resolve();
    }
    return (this.released ??= (async () => {
      if (this.release === 'close' || this.release === 'close-when-answered') return stream.close();
      try {
        await stream.rollback();
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        this.host.warn(
          '[TursoDriver] The ROLLBACK of a short transaction was not confirmed. Nothing of the transaction was stored; '
            + `other writes may wait until the database ends it. ${text}`,
        );
      }
    })().finally(() => this.leaveLine()));
  }
}

const COMMIT_UNKNOWN =
  'COMMIT was sent and its answer is missing, so it is not known whether this short transaction was stored. '
  + 'Look for its records before you save them again.';

const alreadyCommitted = (): RemoteUnitError => new RemoteUnitError('ended', 'This short transaction is already committed.');

function positive(name: string, value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  throw new RemoteUnitError('not-in-a-unit', `\`${name}\` of a short transaction is a number of milliseconds above 0.`);
}

/** Wait for `work`, and no longer than `ms`. */
async function within(work: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work, new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); })]);
  clearTimeout(timer);
}

/** The refusal of a batch, naming the statement by its place in what the caller sent. */
function withStatementIndex(error: unknown, index: number): unknown {
  (error as { statementIndex: number }).statementIndex = index;
  return error;
}
