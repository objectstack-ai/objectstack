// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44244] The bound on plain writes that wait at the remote database
 * (`remote-write-gate.ts`), and what counts as a write
 * (`remote-statement-kind.ts`).
 */

import type { Client } from '@libsql/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firstKeyword, isReadStatement, runsInUnit } from './remote-statement-kind.js';
import { RemoteTransport } from './remote-transport.js';
import type { RemoteUnit } from './remote-unit.js';
import { RemoteWriteGate, waitingWriteLimit } from './remote-write-gate.js';

const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };

describe('[#44244] what a raw statement is', () => {
  it.each([
    // statement, first keyword, a read, may run in a short transaction
    ['SELECT 1', 'SELECT', true, true],
    ['  ;; -- INSERT\n /* DROP */ select 1', 'SELECT', true, true],
    ['VALUES (1)', 'VALUES', true, true],
    ['EXPLAIN QUERY PLAN DELETE FROM t', 'EXPLAIN', true, false],
    ['PRAGMA table_info("t")', 'PRAGMA', true, false],
    ['PRAGMA table_info_other', 'PRAGMA', false, false],
    ['PRAGMA journal_mode = WAL', 'PRAGMA', false, false],
    ['WITH a AS (SELECT 1) SELECT * FROM a', 'WITH', true, true],
    ['WITH a AS (SELECT 1) insert INTO t SELECT * FROM a', 'WITH', false, true],
    // Taken for a write: it only waits in the wrong line.
    [`WITH a AS (SELECT 1) SELECT 'delete me'`, 'WITH', false, true],
    ['INSERT INTO t VALUES (1)', 'INSERT', false, true],
    ['UPDATE t SET a = 1', 'UPDATE', false, true],
    ['DELETE FROM t', 'DELETE', false, true],
    ['REPLACE INTO t VALUES (1)', 'REPLACE', false, true],
    ['CREATE TABLE t (id)', 'CREATE', false, false],
    ['BEGIN IMMEDIATE', 'BEGIN', false, false],
    ['VACUUM', 'VACUUM', false, false],
    ['/* never closed SELECT 1', '', false, false],
    ['SELECT 1 -- never closed', 'SELECT', true, true],
    ['-- never closed SELECT 1', '', false, false],
    ['/*/ SELECT 1', '', false, false],
    ['', '', false, false],
  ])('%j', (sql, keyword, read, inUnit) => {
    expect([firstKeyword(sql), isReadStatement(sql), runsInUnit(sql)]).toEqual([keyword, read, inUnit]);
  });
});

describe('[#44244] the bound on waiting writes', () => {
  it.each([[undefined, 15], [0, 15], [20, 15], [4, 3], [2, 1], [1, 1]])('concurrency %s leaves room for %s writes', (concurrency, limit) => {
    expect(waitingWriteLimit(concurrency)).toBe(limit);
  });

  it('refuses a limit that would let nothing through', () => {
    for (const limit of [0, -1, 1.5, Number.NaN]) expect(() => new RemoteWriteGate(limit)).toThrow(RangeError);
  });

  it('first come, first served, and a refused write gives its place on', async () => {
    const gate = new RemoteWriteGate(1);
    const log: number[] = [];
    const run = (n: number) => gate.run(async () => { log.push(n); if (n === 1) throw new Error('refused'); });
    await Promise.allSettled([run(0), run(1), run(2), run(3)]);
    await run(4);
    expect(log).toEqual([0, 1, 2, 3, 4]);
  });

  let sent: string[];
  let answer: Array<() => void>;
  let transport: RemoteTransport;
  beforeEach(() => {
    sent = [];
    answer = [];
    const result = { rows: [], columns: [], columnTypes: [], rowsAffected: 0 };
    const send = <T>(sql: string, value: T) => {
      sent.push(sql);
      return new Promise<T>((resolve) => answer.push(() => resolve(value)));
    };
    transport = new RemoteTransport();
    transport.setClient({
      execute: (statement: string | { sql: string }) => send(typeof statement === 'string' ? statement : statement.sql, result),
      batch: (statements: unknown[], mode: string) => send(`batch ${mode}`, statements.map(() => result)),
      transaction: () => send('open a stream', { batch: () => send('in the unit', [result]) }),
    } as unknown as Client);
  });

  it('is off unless it is asked for', async () => {
    void Array.from({ length: 40 }, () => transport.execute('DELETE FROM t'));
    await settle();
    expect(sent).toHaveLength(40);
  });

  it('holds back writes over the limit, and no read and no short transaction', async () => {
    transport.boundWaitingWrites(15);
    const writes = Promise.all(Array.from({ length: 40 }, (_, n) => transport.execute(`DELETE FROM t WHERE n = ${n}`)));
    await settle();
    expect(sent).toHaveLength(15);
    void transport.execute('SELECT 1');
    void transport.openStream();
    await settle();
    expect(sent.slice(15)).toEqual(['SELECT 1', 'open a stream']);
    // Every answer lets one more go, in order.
    for (let next = answer.shift(); next; next = answer.shift()) {
      next();
      await settle();
    }
    await writes;
    expect(sent.filter((sql) => sql.startsWith('DELETE'))).toEqual(Array.from({ length: 40 }, (_, n) => `DELETE FROM t WHERE n = ${n}`));
  });

  it('a write of a short transaction goes out while the place is taken', async () => {
    transport.boundWaitingWrites(1);
    void transport.create('t', { id: 'a' });
    await settle();
    const batch = vi.fn(async () => [{ rows: [], columns: [], columnTypes: [], rowsAffected: 0 }, { rows: [], columns: [], columnTypes: [], rowsAffected: 0 }]);
    await transport.forUnit({ batch } as unknown as RemoteUnit, {}).create('t', { id: 'b' });
    expect([batch.mock.calls.length, sent]).toEqual([1, ['batch write']]);
  });

  it('counts a write batch too', async () => {
    transport.boundWaitingWrites(1);
    void transport.create('t', { id: 'a' });
    void transport.create('t', { id: 'b' });
    await settle();
    expect(sent).toEqual(['batch write']);
    answer.shift()!();
    await settle();
    expect(sent).toEqual(['batch write', 'batch write']);
  });
});
