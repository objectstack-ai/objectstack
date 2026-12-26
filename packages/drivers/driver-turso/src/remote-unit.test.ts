// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44244] The rules of one short transaction (`remote-unit.ts`), against a
 * stream that answers what a test tells it to: what is sent, in which order,
 * and what each caller is told. What the rows are afterwards is
 * `remote-unit-driver.test.ts` (embedded libSQL) and `remote-unit-sqld.test.ts`
 * (a libSQL server).
 */

import type { ResultSet } from '@libsql/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoteUnitPlaces } from './remote-unit-places.js';
import { SCHEMA_QUESTION } from './remote-unit-reads.js';
import { KEEP_PLACE_MS, RemoteUnit, RemoteUnitError, type RemoteUnitStream, type ShortTransaction, type ShortTransactionOptions } from './remote-unit.js';

const EMPTY = { rows: [], columns: [], columnTypes: [], rowsAffected: 0 } as unknown as ResultSet;

/** The error `Transaction.batch` throws when step `index` is refused. */
function refusedAt(index: number, code = 'SQLITE_CONSTRAINT', message = 'UNIQUE constraint failed: l.id'): Error {
  class LibsqlError extends Error {
    constructor(text: string, readonly code?: string, readonly extendedCode?: string, readonly rawCode?: number, cause?: unknown) {
      super(code ? `${code}: ${text}` : text);
      Object.assign(this, { cause });
      this.name = 'LibsqlError';
    }
  }
  class LibsqlBatchError extends LibsqlError {
    constructor(text: string, readonly statementIndex: number, errorCode: string) {
      super(text, errorCode);
      this.name = 'LibsqlBatchError';
    }
  }
  return new LibsqlBatchError(`${code}: ${message}`, index, code);
}

type Answer = 'ok' | Error | Promise<unknown>;

/** A stream whose requests are answered by `answers`, in order, and with `ok` after them. */
function bench(options?: ShortTransactionOptions, answers: Answer[] = [], places = new RemoteUnitPlaces()) {
  const sent: string[] = [];
  const warnings: string[] = [];
  let ended = 0;
  let opened = 0;
  let rollbackAnswer: Answer = 'ok';
  const stream = {
    async batch(statements: string[]) {
      // The question of `remote-unit-reads.ts`, which the first request asks. Its own test is `remote-unit-reads.test.ts`.
      sent.push(statements.filter((sql) => sql !== SCHEMA_QUESTION).join('; '));
      const answer = await (answers.shift() ?? 'ok');
      if (answer instanceof Error) throw answer;
      return statements.map(() => EMPTY);
    },
    async rollback() {
      sent.push('ROLLBACK');
      const answer = await rollbackAnswer;
      if (answer instanceof Error) throw answer;
    },
    close() {
      sent.push('(close)');
    },
  } as unknown as RemoteUnitStream;
  const unit = new RemoteUnit({
    open: async () => { opened += 1; return stream; },
    write: async () => { throw new Error('A unit without a receipt asks nothing.'); },
    warn: (message) => warnings.push(message),
    takePlace: () => places.take(),
    onHandle: () => undefined,
    onEnd: () => { ended += 1; },
  }, options);
  const { handle } = unit;
  return {
    unit, handle, sent, warnings,
    run: (sql: string, on: ShortTransaction = handle) => unit.execute(on, sql),
    ends: () => ended,
    opened: () => opened,
    answerRollback: (answer: Answer) => { rollbackAnswer = answer; },
  };
}

type Bench = ReturnType<typeof bench>;

function gate<T = 'ok'>() {
  let open!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { open = resolve; });
  return { promise, open };
}

const refusal = (promise: Promise<unknown>) => promise.then(
  () => { throw new Error('was not refused'); },
  (error: RemoteUnitError & { cause?: unknown; statementIndex?: number }) => error,
);
/** Let everything that can go on without a timer go on. */
const settle = async () => { for (let i = 0; i < 40; i += 1) await Promise.resolve(); };

afterEach(() => vi.useRealTimers());

describe('[#44244] what a short transaction sends', () => {
  it('nothing before the first statement, and nothing at all when it never had one', async () => {
    const { unit, handle, sent, opened, ends } = bench();
    await unit.commit(handle);
    expect([sent, opened(), ends()]).toEqual([[], 0, 1]);
    const other = bench();
    await other.unit.rollback(other.handle);
    expect([other.sent, other.opened()]).toEqual([[], 0]);
  });

  it('a savepoint in front of every statement, and COMMIT behind the last', async () => {
    const { unit, handle, run, sent } = bench();
    await run('a');
    await unit.batch(handle, ['b', 'read b']);
    await unit.commit(handle);
    expect(sent).toEqual([
      'SAVEPOINT os_unit; a',
      'RELEASE os_unit; SAVEPOINT os_unit; b; read b',
      'RELEASE os_unit; COMMIT',
      '(close)',
    ]);
  });

  it('undoes what is left of a refused statement with the next request', async () => {
    const { unit, handle, run, sent } = bench({}, ['ok', refusedAt(3)]);
    await run('a');
    await refusal(unit.batch(handle, ['half', 'taken']));
    await run('b');
    await unit.commit(handle);
    expect(sent.slice(2)).toEqual(['ROLLBACK TO os_unit; b', 'RELEASE os_unit; COMMIT', '(close)']);
  });

  it('the same as the first request, and right before COMMIT', async () => {
    // In front of the first statement: the question about the schema, and the savepoint.
    const first = bench({}, [refusedAt(2)]);
    await refusal(first.run('taken'));
    await first.run('b');
    expect(first.sent).toEqual(['SAVEPOINT os_unit; taken', 'ROLLBACK TO os_unit; b']);
    const last = bench({}, ['ok', refusedAt(2)]);
    await last.run('a');
    await refusal(last.run('taken'));
    await last.unit.commit(last.handle);
    expect(last.sent[2]).toBe('ROLLBACK TO os_unit; RELEASE os_unit; COMMIT');
  });

  it('one request at a time, in the order they were asked for', async () => {
    const [one, two] = [gate(), gate()];
    const { run, sent } = bench({}, [one.promise, two.promise]);
    const all = Promise.all([run('a'), run('b'), run('c')]);
    await settle();
    expect(sent).toHaveLength(1);
    one.open('ok');
    await settle();
    expect(sent).toHaveLength(2);
    two.open('ok');
    await all;
    expect(sent.map((request) => request.slice(-1))).toEqual(['a', 'b', 'c']);
  });
});

class Oops extends Error {}
const part = (on: ShortTransaction, body: (nested: ShortTransaction) => Promise<unknown>) =>
  on.transaction(body).catch((error: unknown) => { if (!(error instanceof Oops)) throw error; });

describe('[#44244] nested parts of a short transaction', () => {
  /** Each case: what is done before COMMIT, and the heads of every request, COMMIT included. */
  const CASES: Record<string, { answers?: Answer[]; body: (b: Bench) => Promise<unknown>; sent: string[] }> = {
    'kept': {
      body: async (b) => {
        await b.run('a');
        await b.handle.transaction(async (n) => { await b.run('n1', n); await b.run('n2', n); });
        await b.run('b');
      },
      sent: [
        'SAVEPOINT os_unit; a', 'RELEASE os_unit; SAVEPOINT os_part_1; SAVEPOINT os_unit; n1', 'RELEASE os_unit; SAVEPOINT os_unit; n2',
        'RELEASE os_unit; RELEASE os_part_1; SAVEPOINT os_unit; b', 'RELEASE os_unit; COMMIT',
      ],
    },
    'undone': {
      body: async (b) => {
        await b.run('a');
        await part(b.handle, async (n) => { await b.run('n1', n); throw new Oops(); });
        await b.run('b');
      },
      sent: [
        'SAVEPOINT os_unit; a', 'RELEASE os_unit; SAVEPOINT os_part_1; SAVEPOINT os_unit; n1',
        'RELEASE os_unit; ROLLBACK TO os_part_1; RELEASE os_part_1; SAVEPOINT os_unit; b', 'RELEASE os_unit; COMMIT',
      ],
    },
    'undone on a refused statement, then COMMIT': {
      answers: ['ok', refusedAt(3)],
      body: async (b) => {
        await b.run('a');
        await b.handle.transaction((n) => b.run('taken', n)).catch(() => undefined);
      },
      sent: [
        'SAVEPOINT os_unit; a', 'RELEASE os_unit; SAVEPOINT os_part_1; SAVEPOINT os_unit; taken',
        'ROLLBACK TO os_unit; RELEASE os_unit; ROLLBACK TO os_part_1; RELEASE os_part_1; COMMIT',
      ],
    },
    'kept, then COMMIT': {
      body: async (b) => { await b.run('a'); await b.handle.transaction((n) => b.run('n1', n)); },
      sent: ['SAVEPOINT os_unit; a', 'RELEASE os_unit; SAVEPOINT os_part_1; SAVEPOINT os_unit; n1', 'RELEASE os_unit; RELEASE os_part_1; COMMIT'],
    },
    'opened after a refused statement': {
      answers: ['ok', refusedAt(2)],
      body: async (b) => { await b.run('a'); await refusal(b.run('taken')); await b.handle.transaction((n) => b.run('n1', n)); },
      sent: [
        'SAVEPOINT os_unit; a', 'RELEASE os_unit; SAVEPOINT os_unit; taken',
        'ROLLBACK TO os_unit; RELEASE os_unit; SAVEPOINT os_part_1; SAVEPOINT os_unit; n1', 'RELEASE os_unit; RELEASE os_part_1; COMMIT',
      ],
    },
    'a part kept in a part undone': {
      body: async (b) => {
        await part(b.handle, async (n) => {
          await b.run('o1', n);
          await n.transaction((m) => b.run('i1', m));
          throw new Oops();
        });
        await b.run('b');
      },
      sent: [
        'SAVEPOINT os_part_1; SAVEPOINT os_unit; o1', 'RELEASE os_unit; SAVEPOINT os_part_2; SAVEPOINT os_unit; i1',
        'RELEASE os_unit; RELEASE os_part_2; ROLLBACK TO os_part_1; RELEASE os_part_1; SAVEPOINT os_unit; b', 'RELEASE os_unit; COMMIT',
      ],
    },
    'a part undone in a part kept': {
      body: async (b) => {
        await b.handle.transaction(async (n) => {
          await part(n, async (m) => { await b.run('i1', m); throw new Oops(); });
          await b.run('o2', n);
        });
      },
      sent: [
        'SAVEPOINT os_part_1; SAVEPOINT os_part_2; SAVEPOINT os_unit; i1',
        'RELEASE os_unit; ROLLBACK TO os_part_2; RELEASE os_part_2; SAVEPOINT os_unit; o2', 'RELEASE os_unit; RELEASE os_part_1; COMMIT',
      ],
    },
    'that send nothing, kept or undone': {
      body: async (b) => {
        await b.run('a');
        await b.handle.transaction(async (n) => { await n.transaction(async () => undefined); });
        await part(b.handle, async (n) => { await n.transaction(async () => undefined); throw new Oops(); });
      },
      sent: ['SAVEPOINT os_unit; a', 'RELEASE os_unit; COMMIT'],
    },
  };
  it.each(Object.keys(CASES))('%s', async (name) => {
    const { answers, body, sent } = CASES[name]!;
    const b = bench({}, [...(answers ?? [])]);
    await body(b);
    await b.unit.commit(b.handle);
    expect(b.sent).toEqual([...sent, '(close)']);
  });

  it('of one handle run one after another, and a refused body passes its own error on', async () => {
    const { handle, run } = bench();
    const log: string[] = [];
    const wait = gate();
    const one = handle.transaction(async (n) => { log.push('one'); await wait.promise; await run('1', n); log.push('one ends'); });
    const two = handle.transaction(async () => { log.push('two'); throw new Oops('mine'); });
    await settle();
    expect(log).toEqual(['one']);
    wait.open('ok');
    await one;
    await expect(two).rejects.toThrow('mine');
    expect(log).toEqual(['one', 'one ends', 'two']);
  });

  it('what other code asks for meanwhile waits until the part has ended, and is not undone with it', async () => {
    const { unit, handle, run, sent } = bench();
    const wait = gate();
    await run('a');
    const undone = part(handle, async (n) => { await run('n1', n); await wait.promise; await run('n2', n); throw new Oops(); });
    await settle();
    const beside = Promise.all([run('b'), run('select c')]);
    await settle();
    expect(sent[sent.length - 1]).toBe('RELEASE os_unit; SAVEPOINT os_part_1; SAVEPOINT os_unit; n1');
    wait.open('ok');
    await Promise.all([undone, beside]);
    await unit.commit(handle);
    expect(sent.slice(2)).toEqual([
      'RELEASE os_unit; SAVEPOINT os_unit; n2',
      'RELEASE os_unit; ROLLBACK TO os_part_1; RELEASE os_part_1; SAVEPOINT os_unit; b',
      'RELEASE os_unit; SAVEPOINT os_unit; select c',
      'RELEASE os_unit; COMMIT',
      '(close)',
    ]);
  });

  it('code called in a part goes on with the handle around it, and other code waits for an inner part too', async () => {
    const { unit, handle, run, sent } = bench();
    const wait = gate();
    let outer!: ShortTransaction;
    const all = handle.transaction(async (n) => {
      outer = n;
      await run('by the unit handle');
      await n.transaction(async (m) => { await run('m1', m); await run('by the part handle', n); await wait.promise; });
    });
    await settle();
    expect(sent[sent.length - 1]).toBe('RELEASE os_unit; SAVEPOINT os_unit; by the part handle');
    const beside = run('beside', outer);
    await settle();
    expect(sent.join()).not.toContain('beside');
    wait.open('ok');
    await Promise.all([all, beside]);
    await unit.commit(handle);
    expect(sent.slice(-3)).toEqual([
      'RELEASE os_unit; RELEASE os_part_2; SAVEPOINT os_unit; beside', 'RELEASE os_unit; RELEASE os_part_1; COMMIT', '(close)',
    ]);
  });

  it('a statement of a part that is over is refused, and the unit goes on', async () => {
    const { handle, run, sent } = bench();
    let late!: ShortTransaction;
    await handle.transaction(async (n) => { late = n; await run('n1', n); });
    expect(await refusal(run('late', late))).toMatchObject({ reason: 'ended' });
    await run('b');
    expect(sent.join()).not.toContain('late');
  });

  it('a part left open inside goes with the one around it, and cannot be kept after that', async () => {
    const { unit, handle, run, sent } = bench();
    const wait = gate();
    let inner!: Promise<unknown>;
    await part(handle, async (n) => {
      inner = n.transaction(async (m) => { await run('i1', m); await wait.promise; });
      await settle();
      throw new Oops();
    });
    wait.open('ok');
    expect(await refusal(inner)).toMatchObject({ reason: 'ended' });
    await unit.commit(handle);
    expect(sent.slice(1)).toEqual(['RELEASE os_unit; ROLLBACK TO os_part_1; RELEASE os_part_1; COMMIT', '(close)']);
  });

  it('a part that ends in the same tick as the one around it leaves the part around both open', async () => {
    const { unit, handle, run, sent } = bench();
    const wait = gate();
    let inner!: Promise<unknown>;
    await handle.transaction(async (p0) => {
      await p0.transaction(async (p1) => {
        inner = refusal(p1.transaction(async (p2) => { await run('i1', p2); await wait.promise; }));
        await settle();
        wait.open('ok');
      });
      await run('o1', p0);
    });
    expect(await inner).toMatchObject({ reason: 'ended', message: expect.stringContaining('could not be kept') });
    await unit.commit(handle);
    expect(sent.slice(1)).toEqual([
      'RELEASE os_unit; RELEASE os_part_2; SAVEPOINT os_unit; o1',
      'RELEASE os_unit; RELEASE os_part_1; COMMIT',
      '(close)',
    ]);
  });

  it('COMMIT while one is open is refused, and the unit is rolled back', async () => {
    const { unit, handle, run, sent } = bench();
    const wait = gate();
    const open = handle.transaction(async (n) => { await run('n1', n); await wait.promise; });
    await settle();
    expect(await refusal(unit.commit(handle))).toMatchObject({ reason: 'ended' });
    expect(sent[sent.length - 1]).toBe('ROLLBACK');
    wait.open('ok');
    expect(await refusal(open)).toMatchObject({ reason: 'ended' });
  });

  it('only the whole can be committed or rolled back', async () => {
    const { unit, handle } = bench();
    await handle.transaction(async (n) => {
      expect(await refusal(unit.commit(n))).toMatchObject({ reason: 'not-in-a-unit', status: 400 });
      expect(await refusal(unit.rollback(n))).toMatchObject({ reason: 'not-in-a-unit' });
    });
  });
});

describe('[#44244] which errors end a short transaction', () => {
  it.each([
    ['SQLITE_CONSTRAINT', 'UNIQUE constraint failed: l.id'],
    ['SQL_INPUT_ERROR', 'no such column: x'],
    ['SQLITE_UNKNOWN', 'no such table: x'],
    ['SQLITE_UNKNOWN', 'no such savepoint: os_unit'],
    ['WHATEVER', 'Input error: stored sql reference is invalid: 2'],
  ])('a refused statement does not, whatever it says: %s %s', async (code, message) => {
    const { run, sent, ends } = bench({}, ['ok', refusedAt(2, code, message)]);
    await run('a');
    const error = await refusal(run('b'));
    // The error of the statement on its own: no batch, the code once.
    expect([error.name, error.message]).toEqual(['LibsqlError', `${code}: ${message}`]);
    await run('c');
    expect([sent.length, ends()]).toEqual([3, 0]);
  });

  it('names a refused statement of several by its place in what was asked', async () => {
    const { unit, handle } = bench({}, ['ok', refusedAt(3)]);
    await unit.batch(handle, ['a']);
    expect((await refusal(unit.batch(handle, ['b', 'c']))).statementIndex).toBe(1);
  });

  it.each([
    ['SQLITE_UNKNOWN', 'no such savepoint: os_unit'],
    ['WHATEVER', 'Input error: stored sql reference is invalid: 2'],
    ['SQLITE_CONSTRAINT', 'an invented text'],
  ])('an error of the head does, whatever it says: %s %s', async (code, message) => {
    const { unit, handle, run, sent, ends } = bench({}, ['ok', refusedAt(0, code, message)]);
    await run('a');
    const [error, waiting] = await Promise.all([refusal(run('b')), refusal(run('c'))]);
    expect(error).toMatchObject({ reason: 'ended', code: 'ERR_TRANSACTION_ENDED', status: 409 });
    expect(error.cause).toMatchObject({ code });
    expect(waiting).toBe(error);
    // Nothing more is sent, not even to ask again.
    expect(await refusal(run('d'))).toBe(error);
    expect(await refusal(unit.commit(handle))).toBe(error);
    await unit.rollback(handle);
    expect([sent.slice(2), ends()]).toEqual([['(close)'], 1]);
  });

  it('a lost connection does: its caller and everyone after that is told, and the cause is kept', async () => {
    const lost = new TypeError('fetch failed');
    const { run, sent } = bench({}, ['ok', lost]);
    await run('a');
    const [error, waiting] = await Promise.all([refusal(run('b')), refusal(run('c'))]);
    expect(waiting).toBe(error);
    expect(error).toMatchObject({ reason: 'transport', code: 'ERR_TRANSACTION_ENDED', status: 409, cause: lost });
    expect(sent.slice(2)).toEqual(['ROLLBACK']);
  });

  it('does not show the text of the database in an answer built from the error', async () => {
    const { run } = bench({}, ['ok', refusedAt(0)]);
    await run('a');
    expect(Object.keys(await refusal(run('b')))).not.toContain('cause');
  });
});

describe('[#44244] COMMIT and ROLLBACK of a short transaction', () => {
  it('COMMIT that did not run, because its head was refused: nothing stored', async () => {
    const { unit, handle, run, sent } = bench({}, ['ok', refusedAt(0)]);
    await run('a');
    expect(await refusal(unit.commit(handle))).toMatchObject({ reason: 'ended' });
    await unit.rollback(handle);
    expect(sent.slice(2)).toEqual(['(close)']);
  });

  it('COMMIT refused by a deferred key: the caller gets the refusal, and the unit is rolled back', async () => {
    const { unit, handle, run, sent } = bench({}, ['ok', refusedAt(1, 'SQLITE_CONSTRAINT_FOREIGNKEY', 'FOREIGN KEY constraint failed')]);
    await run('a');
    expect(await refusal(unit.commit(handle))).toMatchObject({ name: 'LibsqlError', code: 'SQLITE_CONSTRAINT_FOREIGNKEY' });
    await unit.rollback(handle);
    expect(sent.slice(2)).toEqual(['ROLLBACK']);
  });

  it.each([
    ['a lost answer', new TypeError('fetch failed')],
    ['any other error of COMMIT itself', refusedAt(1, 'SQLITE_BUSY', 'database is locked')],
  ])('%s: unknown, and ROLLBACK does not hide it', async (_, answer) => {
    const { unit, handle, run, sent } = bench({}, ['ok', answer]);
    await run('a');
    const error = await refusal(unit.commit(handle));
    expect(error).toMatchObject({ reason: 'commit-unknown', code: 'ERR_TRANSACTION_OUTCOME_UNKNOWN', status: 500 });
    expect(await refusal(unit.rollback(handle))).toBe(error);
    expect(await refusal(run('b'))).toBe(error);
    expect(sent.slice(2)).toEqual(['(close)']);
  });

  it('a unit that is committed takes no more statements, and cannot be rolled back', async () => {
    const { unit, handle, run } = bench();
    await run('a');
    await unit.commit(handle);
    expect((await refusal(run('b'))).message).toContain('already committed');
    expect((await refusal(unit.rollback(handle))).message).toContain('already committed');
  });

  it('ROLLBACK is done when its answer is lost, and that is logged', async () => {
    const { unit, handle, run, warnings, answerRollback } = bench();
    await run('a');
    answerRollback(new TypeError('fetch failed'));
    await unit.rollback(handle);
    await unit.rollback(handle);
    expect(warnings).toEqual([expect.stringContaining('not confirmed')]);
  });

  it('ROLLBACK refuses what waits, and goes behind the statement under way', async () => {
    const under = gate();
    const { unit, handle, run, sent } = bench({}, ['ok', under.promise]);
    await run('a');
    const both = Promise.all([refusal(run('b')), refusal(run('c'))]);
    await settle();
    await unit.rollback(handle);
    expect((await both).map((error) => error.reason)).toEqual(['ended', 'ended']);
    under.open('ok');
    await settle();
    expect(sent.slice(1)).toEqual(['RELEASE os_unit; SAVEPOINT os_unit; b', 'ROLLBACK']);
  });
});

describe('[#44244] the clock of a short transaction', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('the cap answers everyone at once: the statement under way, the next one and COMMIT', async () => {
    const { unit, handle, run, sent, warnings } = bench({}, ['ok', new Promise(() => undefined)]);
    await run('a');
    const all = Promise.all([refusal(run('b')), refusal(run('c')), refusal(unit.commit(handle))]);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(sent).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect((await all).map((error) => error.reason)).toEqual(['cap', 'cap', 'cap']);
    expect(sent.slice(2)).toEqual(['ROLLBACK']);
    expect(warnings).toEqual([expect.stringMatching(/for 5000 ms in 2 request\(s\) and ended as "cap"/)]);
    expect(await refusal(run('d'))).toMatchObject({ reason: 'cap', code: 'ERR_TRANSACTION_TIME_LIMIT', status: 409 });
  });

  it('it is counted from the first answer, with no second writer and no statement under way', async () => {
    const first = gate();
    const { run, sent } = bench({ maxHoldMs: 100 }, [first.promise]);
    const a = run('a');
    await vi.advanceTimersByTimeAsync(9_000);
    first.open('ok');
    await a;
    await vi.advanceTimersByTimeAsync(99);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent[1]).toBe('ROLLBACK');
  });

  it('maxHoldMs cannot raise it', async () => {
    const { run, sent } = bench({ maxHoldMs: 60_000 });
    await run('a');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent[1]).toBe('ROLLBACK');
  });

  it('a blocked event loop cannot stretch it: the time is read again before each request', async () => {
    const { run, sent } = bench();
    await run('a');
    vi.setSystemTime(Date.now() + 6_000);
    expect(await refusal(run('b'))).toMatchObject({ reason: 'cap' });
    expect(sent.slice(1)).toEqual(['ROLLBACK']);
  });

  it('COMMIT under way at the cap is unknown, nothing more is sent, and a late answer is logged', async () => {
    const answer = gate();
    const { unit, handle, run, sent, warnings } = bench({}, ['ok', answer.promise]);
    await run('a');
    const commit = refusal(unit.commit(handle));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await commit).toMatchObject({ reason: 'commit-unknown' });
    expect(sent).toHaveLength(2);
    answer.open('ok');
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.slice(2)).toEqual(['(close)']);
    expect(warnings[warnings.length - 1]).toContain('committed after all');
    expect(await refusal(unit.rollback(handle))).toMatchObject({ reason: 'commit-unknown' });
  });

  it('maxWaitMs refuses the caller, and lets the lock go when the waiting request gets it', async () => {
    const lock = gate();
    const { run, sent } = bench({ maxWaitMs: 300 }, [lock.promise]);
    const both = Promise.all([refusal(run('a')), refusal(run('b'))]);
    await vi.advanceTimersByTimeAsync(300);
    expect((await both).map(({ reason, code, status }) => [reason, code, status])).toEqual([['wait', 'ERR_TRANSACTION_BUSY', 409], ['wait', 'ERR_TRANSACTION_BUSY', 409]]);
    expect(sent).toHaveLength(1);
    lock.open('ok');
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.slice(1)).toEqual(['ROLLBACK']);
  });

  it('names a unit that held the lock for more than a second, and no shorter one', async () => {
    const long = bench();
    await long.run('a');
    await vi.advanceTimersByTimeAsync(1_001);
    await long.unit.commit(long.handle);
    expect(long.warnings).toEqual([expect.stringContaining('ended as "committed"')]);
    const short = bench();
    await short.run('a');
    await vi.advanceTimersByTimeAsync(1_000);
    await short.unit.commit(short.handle);
    expect(short.warnings).toEqual([]);
  });

  it('a part that waits for a part that waits for it is let go by the cap', async () => {
    const { handle, run } = bench();
    const outer = refusal(handle.transaction(async (n) => { await run('n1', n); await handle.transaction(async () => undefined); }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await outer).toMatchObject({ reason: 'cap' });
  });

  describe('a part that waits for a statement that waits for it lets that one in after a second', () => {
    const start = (b: Bench, sql: string, fails: boolean) => {
      const asked = gate<void>();
      const beside = asked.promise.then(() => b.run(sql));
      const body = async (n: ShortTransaction) => {
        await b.run('n1', n);
        asked.open();
        await beside;
        if (fails) throw new Oops();
      };
      return Promise.all([fails ? part(b.handle, body) : b.handle.transaction(body), beside]);
    };

    it('no sooner, and both are stored when it is kept', async () => {
      const b = bench();
      const all = start(b, 'b', false);
      await vi.advanceTimersByTimeAsync(999);
      expect(b.sent).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      await all;
      await b.unit.commit(b.handle);
      expect(b.sent.slice(1)).toEqual(['RELEASE os_unit; SAVEPOINT os_unit; b', 'RELEASE os_unit; RELEASE os_part_1; COMMIT', '(close)']);
    });

    it('counted from its opening, not from when it was asked for', async () => {
      const first = gate();
      const b = bench({}, [first.promise]);
      const a = b.run('a');
      const inPart = b.handle.transaction(() => new Promise((resolve) => { setTimeout(resolve, 500); }));
      await settle();
      const beside = b.run('b');
      await vi.advanceTimersByTimeAsync(3_000);
      first.open('ok');
      await vi.advanceTimersByTimeAsync(499);
      expect(b.sent).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      await Promise.all([a, inPart, beside]);
      expect(b.sent[1]).toBe('RELEASE os_unit; SAVEPOINT os_unit; b');
    });

    it('undone over a write it let in, nothing is stored and COMMIT says so', async () => {
      const b = bench();
      const all = start(b, 'b', true);
      await vi.advanceTimersByTimeAsync(1_000);
      await all;
      expect(await refusal(b.unit.commit(b.handle))).toMatchObject({ reason: 'ended', status: 409, message: expect.stringContaining('Nothing of it was stored.') });
      expect(b.sent[b.sent.length - 1]).toBe('ROLLBACK');
      expect(b.sent.join()).not.toContain('COMMIT');
    });

    it('undone over a read it let in, the rest is stored', async () => {
      const b = bench();
      const all = start(b, 'select b', true);
      await vi.advanceTimersByTimeAsync(1_000);
      await all;
      await b.unit.commit(b.handle);
      expect(b.sent[b.sent.length - 2]).toBe('RELEASE os_unit; ROLLBACK TO os_part_1; RELEASE os_part_1; COMMIT');
    });

    it('a part whose statement is under way is not quiet, and the end of the unit answers who waits', async () => {
      const b = bench({}, ['ok', new Promise(() => undefined)]);
      await b.run('a');
      const inPart = refusal(b.handle.transaction((n) => b.run('n1', n)));
      const beside = refusal(b.run('b'));
      await vi.advanceTimersByTimeAsync(4_999);
      expect(b.sent).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(await inPart).toMatchObject({ reason: 'cap' });
      expect(await beside).toMatchObject({ reason: 'cap' });
    });
  });

  it('disconnect ends it, and a COMMIT under way is unknown then', async () => {
    const idle = bench();
    await idle.run('a');
    await idle.unit.disconnect();
    expect(idle.sent[1]).toBe('ROLLBACK');
    expect((await refusal(idle.run('b'))).message).toContain('disconnected');
    const busy = bench({}, ['ok', new Promise(() => undefined)]);
    await busy.run('a');
    const commit = refusal(busy.unit.commit(busy.handle));
    await settle();
    void busy.unit.disconnect();
    expect(await commit).toMatchObject({ reason: 'commit-unknown' });
  });

  it('refuses a limit that is no number of milliseconds', () => {
    for (const maxWaitMs of [0, -1, Number.NaN, '5' as never]) expect(() => bench({ maxWaitMs })).toThrow(RemoteUnitError);
  });
});

describe('[#44542] an answer of the database that names no statement', () => {
  it('ends the unit, and its caller gets that answer', async () => {
    const parse = Object.assign(new Error('SQL_PARSE_ERROR: near "SELEC"'), { code: 'SQL_PARSE_ERROR' });
    const { run, sent } = bench({}, ['ok', parse]);
    await run('a');
    expect(await refusal(run('b'))).toBe(parse);
    expect(await refusal(run('c'))).toMatchObject({ reason: 'transport' });
    expect(sent.slice(2)).toEqual(['ROLLBACK']);
  });
});

describe('[#44542] a database that refuses the lock instead of making the writer wait', () => {
  it('is busy for everyone who waits for the first answer; later the same code is the answer of the database', async () => {
    const busy = Object.assign(new Error('SQLITE_BUSY: database is locked'), { code: 'SQLITE_BUSY' });
    const first = bench({}, [busy]);
    for (const error of await Promise.all([refusal(first.run('a')), refusal(first.run('b'))])) {
      expect(error).toMatchObject({ reason: 'wait', code: 'ERR_TRANSACTION_BUSY', status: 409, cause: busy });
    }
    const later = bench({}, ['ok', busy]);
    await later.run('a');
    expect(await refusal(later.run('b'))).toBe(busy);
  });
});

describe('[#44542] the line of one process', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('one unit at a time is at the database, first come, first served, and one that sends nothing takes no place', async () => {
    const places = new RemoteUnitPlaces();
    const [idle, a, b, c] = Array.from({ length: 4 }, () => bench({}, [], places)) as [Bench, Bench, Bench, Bench];
    await a.run('a');
    const later = [b.run('b'), c.run('c')];
    await settle();
    expect([idle.opened(), a.opened(), b.opened(), c.opened()]).toEqual([0, 1, 0, 0]);
    await a.unit.commit(a.handle);
    await later[0];
    expect([b.opened(), c.opened()]).toEqual([1, 0]);
    await b.unit.rollback(b.handle);
    await later[1];
    expect(c.sent).toEqual(['SAVEPOINT os_unit; c']);
  });

  it('the wait in it counts as waiting: busy after maxWaitMs, nothing sent, and the next one moves up', async () => {
    const places = new RemoteUnitPlaces();
    const a = bench({}, [], places);
    const b = bench({ maxWaitMs: 300 }, [], places);
    const c = bench({}, [], places);
    await a.run('a');
    const refused = refusal(b.run('b'));
    const last = c.run('c');
    await vi.advanceTimersByTimeAsync(300);
    expect(await refused).toMatchObject({ reason: 'wait', code: 'ERR_TRANSACTION_BUSY', status: 409 });
    expect(b.opened()).toBe(0);
    await a.unit.commit(a.handle);
    await last;
    expect(c.opened()).toBe(1);
  });

  it('ten may wait; the next one is told at once', async () => {
    const places = new RemoteUnitPlaces();
    const units = Array.from({ length: 12 }, () => bench({ maxWaitMs: 60_000 }, [], places));
    const runs = units.slice(0, 11).map(({ run }) => run('x'));
    const error = await refusal(units[11]!.run('x'));
    expect(error).toMatchObject({ reason: 'wait', code: 'ERR_TRANSACTION_BUSY', status: 409 });
    expect(error.message).toContain('10 saves were already waiting');
    for (const [i, { unit, handle }] of units.slice(0, 11).entries()) {
      await runs[i];
      await unit.commit(handle);
    }
    expect(units.map(({ opened }) => opened())).toEqual([...Array(11).fill(1), 0]);
  });

  it('a unit past its cap keeps its place until the lock is let go, and for ten seconds when no answer comes', async () => {
    for (const [answered, waitMs] of [[true, 0], [false, KEEP_PLACE_MS]] as const) {
      const places = new RemoteUnitPlaces();
      const a = bench({ maxHoldMs: 100 }, [], places);
      const b = bench({ maxWaitMs: 60_000 }, [], places);
      const rollback = gate();
      a.answerRollback(rollback.promise);
      await a.run('a');
      const next = b.run('b');
      await vi.advanceTimersByTimeAsync(100);
      expect([a.sent[1], b.opened()]).toEqual(['ROLLBACK', 0]);
      if (answered) rollback.open('ok');
      else {
        await vi.advanceTimersByTimeAsync(waitMs - 1);
        expect(b.opened()).toBe(0);
      }
      await vi.advanceTimersByTimeAsync(1);
      await next;
      expect(b.opened()).toBe(1);
    }
  });
});
