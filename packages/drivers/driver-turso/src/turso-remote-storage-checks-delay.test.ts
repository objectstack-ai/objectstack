// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46071 — `storageChecksDelayMs`: the three whole-table checks of stored
 * spellings run after a remote schema sync has answered, not before.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TursoDriver, type TursoDriverConfig } from './turso-driver.js';
import { asLibsqlClient, makeLibsqlSqliteStub } from './libsql-sqlite-stub.testkit.js';

const OBJ = { name: 'chk', fields: { at: { type: 'datetime' }, day: { type: 'date' }, j: { type: 'json' }, done: { type: 'boolean' } } };
const LEGACY = '2025-07-28 10:00:00';
const CANONICAL = '2025-07-28T10:00:00.000Z';

/** The driver's own marks, and which check a statement belongs to. */
type Marks = { canonicalDatetimeFields: Record<string, Set<string>>; canonicalBooleanFields: Record<string, Set<string>> };
const CHECKS = /as residual|as c0|as dirty/;

async function boot(options: Partial<TursoDriverConfig> = {}) {
  const stub = makeLibsqlSqliteStub();
  const seeded = new TursoDriver({ url: 'libsql://seed.turso.io', client: asLibsqlClient(stub) });
  await seeded.connect();
  await seeded.syncSchemasBatch([{ object: 'chk', schema: OBJ }]);
  stub.raw.prepare('insert into chk (id, at, done) values (?, ?, ?)').run('a', LEGACY, 1);

  const checks: string[] = [];
  const gate: { hold?: Promise<void>; fail?: boolean } = {};
  const note = (stmt: unknown) => {
    const sql = typeof stmt === 'string' ? stmt : (stmt as { sql: string }).sql;
    if (CHECKS.test(sql)) checks.push(sql);
    return CHECKS.test(sql);
  };
  const pass = async <T>(check: boolean, run: () => Promise<T>): Promise<T> => {
    if (check) await gate.hold;
    if (check && gate.fail) throw new Error('the client is closed');
    return run();
  };
  const client = {
    ...stub,
    execute: (stmt: unknown) => pass(note(stmt), () => stub.execute(stmt)),
    batch: (stmts: unknown[]) => pass(stmts.map(note).some(Boolean), () => stub.batch(stmts)),
    close() { /* the double is shared */ },
  };
  const driver = new TursoDriver({ url: 'libsql://chk.turso.io', client: client as never, ...options });
  const warnings: string[] = [];
  (driver as unknown as { logger: { warn(msg: string): void } }).logger = { warn: (msg) => { warnings.push(msg); } };
  await driver.connect();
  const sync = () => driver.syncSchemasBatch([{ object: 'chk', schema: OBJ }]);
  await sync();
  const marked = () => {
    const { canonicalDatetimeFields: at, canonicalBooleanFields: done } = driver as unknown as Marks;
    return [at.chk?.has('at') ?? false, done.chk?.has('done') ?? false];
  };
  const stored = () => (stub.raw.prepare('select at from chk').all()[0] as { at: string }).at;
  const found = async () => ((await driver.find('chk', { where: { at: { $gte: CANONICAL }, done: true } })) as Array<{ id: string }>).map(({ id }) => id);
  return { driver, checks, gate, warnings, sync, marked, stored, found };
}

describe('#46071 — the storage checks of a remote schema sync', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('hold the sync by default', async () => {
    const t = await boot();
    expect(t.checks.length).toBeGreaterThanOrEqual(3);
    expect(t.marked()).toEqual([true, true]);
    expect(t.stored()).toBe(CANONICAL);
  });

  it('run after the delay, with the same answers before and after', async () => {
    const t = await boot({ storageChecksDelayMs: 1000 });
    expect(t.checks).toEqual([]);
    expect(t.marked()).toEqual([false, false]);
    expect(await t.found()).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.marked()).toEqual([true, true]);
    expect(t.stored()).toBe(CANONICAL);
    expect(await t.found()).toEqual(['a']);
  });

  it('run once for the syncs that came while they waited, and again for one that came while they ran', async () => {
    const t = await boot({ storageChecksDelayMs: 1000 });
    await t.sync();
    let release = () => {};
    t.gate.hold = new Promise((resolve) => { release = resolve; });
    await vi.advanceTimersByTimeAsync(1000);
    const once = t.checks.length;
    expect(once).toBeGreaterThan(0);
    await t.driver.syncSchemasBatch([{ object: 'late', schema: { ...OBJ, name: 'late' } }]);
    release();
    await vi.advanceTimersByTimeAsync(999);
    expect(t.checks.some((sql) => sql.includes('"late"') && sql.includes('residual'))).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.checks.some((sql) => sql.includes('"late"') && sql.includes('residual'))).toBe(true);
  });

  it('never start after a disconnect, and end without a warning when one comes while they run', async () => {
    const waiting = await boot({ storageChecksDelayMs: 1000 });
    await waiting.driver.disconnect();
    await vi.advanceTimersByTimeAsync(5000);
    expect(waiting.checks).toEqual([]);

    const running = await boot({ storageChecksDelayMs: 1000 });
    let release = () => {};
    running.gate.hold = new Promise((resolve) => { release = resolve; });
    await vi.advanceTimersByTimeAsync(1000);
    const started = running.checks.length;
    await running.driver.disconnect();
    running.gate.fail = true;
    release();
    await vi.advanceTimersByTimeAsync(5000);
    expect(running.warnings).toEqual([]);
    // The statement that was running may be asked again column by column; no other check starts.
    expect(running.checks.slice(started).every((sql) => sql.includes('as residual'))).toBe(true);
  });

  it('still warn when they fail while the driver is in use', async () => {
    const t = await boot({ storageChecksDelayMs: 1000 });
    t.gate.fail = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.warnings.length).toBeGreaterThan(0);
    expect(t.marked()).toEqual([false, false]);
    expect(await t.found()).toEqual(['a']);
  });
});
