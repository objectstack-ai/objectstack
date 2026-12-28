// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 P3] How a deployment stores a grant to a business unit: `unit rows` on
 * PostgreSQL, MySQL and SQLite and `person rows` elsewhere, with every reason; it comes
 * from the driver and its database alone, and nothing shipped can turn it over.
 */

import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import { SysRecordShare } from './objects/sys-record-share.object.js';
import { SharingServicePlugin } from './sharing-plugin.js';
import { decideUnitRowStorage, readUnitRowFacts, reportUnitRowStorageAtBoot, type UnitRowEngine, type UnitRowFacts } from './unit-row-storage.js';
import { EVERY_FACT, storingPersonRows, UNIT_ROWS } from './unit-row-storage.testkit.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const unmetOf = (engine: unknown) => decideUnitRowStorage(readUnitRowFacts(engine as UnitRowEngine)).unmet.map((u) => u.condition);

/** An engine whose grants are stored by `driver`, the default one unless `other` is. */
const engineOn = (driver: Record<string, unknown>, other?: Record<string, unknown>) => ({
  getDriverForObject: () => driver,
  getDefaultDriverName: () => 'default',
  getDriverByName: () => other ?? driver,
});
/** A driver that declares all a driver can declare today, on `dialectName`. */
const declaring = (dialectName: string, over: Record<string, unknown> = {}, serverProduct?: string) => ({
  name: 'd', dialectName, serverProduct, beginTransaction: async () => ({}),
  supports: { lockRows: true, skipLockedRows: true, fixedReadLeaves: ['SharedRecordIds', 'UnitSharedRecordIds'], ...over },
});

async function engineWith(driver: unknown): Promise<ObjectQL> {
  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  ql.registerObject(SysRecordShare as never);
  await ql.syncSchemas();
  return ql;
}
const sqlite = (filename = ':memory:') => new SqlDriver({ client: 'better-sqlite3', connection: { filename }, useNullAsDefault: true } as never);

describe('[ADR-0170 P3] the decision', () => {
  it('is unit rows only when every condition holds', () => {
    expect(decideUnitRowStorage(EVERY_FACT)).toEqual({ storage: 'unit rows', unmet: [] });
    expect(UNIT_ROWS.storage).toBe('unit rows');
  });

  for (const condition of Object.keys(EVERY_FACT) as Array<keyof UnitRowFacts>) {
    it(`is person rows without '${condition}' alone, and says so`, () => {
      const { storage, unmet } = decideUnitRowStorage({ ...EVERY_FACT, [condition]: false });
      expect(storage).toBe('person rows');
      expect(unmet).toEqual([{ condition, reason: expect.stringMatching(/\w/) }]);
    });
  }
});

describe('[ADR-0170 P3] the facts, from what the driver declares', () => {
  it.each([
    ['sqlite', declaring('sqlite'), []],
    ['postgres', declaring('postgres'), []],
    ['mysql', declaring('mysql', {}, 'mysql'), []],
    ['mysql before 8.0.1', declaring('mysql', { skipLockedRows: false }, 'mysql'), ['lockWithoutWaiting']],
    ['mariadb', declaring('mysql', {}, 'mariadb'), ['provedDialect']],
    ['tidb', declaring('mysql', { skipLockedRows: false }, 'other'), ['lockWithoutWaiting', 'provedDialect']],
    ['a mysql client that has not said which server it is on', declaring('mysql'), ['provedDialect']],
    ['mssql', declaring('mssql'), ['lockedReadsCurrent', 'provedDialect']],
    ['no transactions', declaring('sqlite', { transactionsUnsupported: true }), ['transactions']],
    ['short transactions only', declaring('sqlite', { transactionsUnsupported: true, shortTransactions: true }), ['transactions']],
    ['no row locks', declaring('sqlite', { lockRows: false }), ['rowLocks']],
    ['no lock that does not wait', declaring('sqlite', { skipLockedRows: false }), ['lockWithoutWaiting']],
    ['a driver that says nothing of it', declaring('sqlite', { skipLockedRows: undefined }), ['lockWithoutWaiting']],
    ['no unit leaf', declaring('sqlite', { fixedReadLeaves: ['SharedRecordIds'] }), ['unitLeaf']],
  ])('%s', (_name, driver, unmet) => {
    expect(unmetOf(engineOn(driver))).toEqual(unmet);
  });

  it('grants stored beside the default datasource are outside its transactions', () => {
    expect(unmetOf(engineOn(declaring('sqlite'), declaring('sqlite')))).toEqual(['onDefaultDatasource']);
  });

  it('a driver that cannot be found holds nothing', () => {
    const all = Object.keys(EVERY_FACT);
    expect(unmetOf({})).toEqual(all);
    expect(unmetOf({ getDriverForObject: () => undefined })).toEqual(all);
    expect(unmetOf({ getDriverForObject: () => { throw new Error('no such datasource'); } })).toEqual(all);
  });
});

describe('[ADR-0170 P3] the shipped drivers', () => {
  it('SQLite, and two instances on one database agree', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'unit-row-storage-'));
    const engines = await Promise.all([1, 2].map(() => engineWith(sqlite(path.join(dir, 'one.db')))));
    try {
      const [one, two] = engines.map((engine) => decideUnitRowStorage(readUnitRowFacts(engine as never)));
      expect(one).toEqual({ storage: 'unit rows', unmet: [] });
      expect(two).toEqual(one);
    } finally {
      for (const engine of engines) await engine.destroy();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the in-memory driver, by what it declares', () => {
    // This package does not depend on `driver-memory`: these are its declarations, copied.
    const memory = {
      name: 'com.objectstack.driver.memory', beginTransaction: async () => ({}),
      supports: { readableIdsLeaf: true, atomicIncrement: true },
    };
    const { storage, unmet } = decideUnitRowStorage(readUnitRowFacts(engineOn(memory) as never));
    expect(storage).toBe('person rows');
    expect(unmet.map((u) => u.condition)).toEqual(['rowLocks', 'lockWithoutWaiting', 'unitLeaf', 'lockedReadsCurrent', 'provedDialect']);
  });
});

describe('[ADR-0170 P3] it says so at boot', () => {
  it.each([
    ['unit rows', sqlite, []],
    ['person rows', () => storingPersonRows(sqlite()), ['lockWithoutWaiting']],
  ] as const)('%s: one line at info, with the storage and every reason', async (storage, driver, unmet) => {
    const ql = await engineWith(driver());
    const kernel = new ObjectKernel({ skipSystemValidation: true, gracefulShutdown: false } as never);
    const hooks: Record<string, Array<() => Promise<void> | void>> = {};
    const info = vi.fn();
    await new SharingServicePlugin().start({
      logger: { debug: vi.fn(), info, warn: vi.fn(), error: vi.fn() },
      hook: (event: string, handler: () => Promise<void> | void) => { (hooks[event] ??= []).push(handler); },
      getService: <T>(name: string): T => (name === 'objectql' ? (ql as unknown as T) : kernel.getService<T>(name)),
      registerService: vi.fn(),
      getKernel: () => kernel,
    } as unknown as PluginContext);
    for (const event of ['kernel:ready', 'kernel:bootstrapped']) for (const handler of hooks[event] ?? []) await handler();

    const lines = info.mock.calls.filter(([, meta]) => meta?.storage !== undefined);
    expect(lines).toHaveLength(1);
    expect(lines[0]![1]).toEqual({ storage, unmet });
    for (const { reason } of decideUnitRowStorage(readUnitRowFacts(ql as never)).unmet) expect(lines[0]![0]).toContain(reason);
    await ql.destroy();
  });

  it('answers what it said', () => {
    expect(reportUnitRowStorageAtBoot(engineOn(declaring('mysql', {}, 'mariadb')) as never).storage).toBe('person rows');
  });
});

describe('[ADR-0170 P3] nothing shipped can turn unit rows on', () => {
  const shipped = readdirSync(HERE, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !/\.(test|testkit|pin)\.ts$/.test(file))
    .map((file) => ({ file, source: readFileSync(path.join(HERE, file), 'utf8') }));

  it('reads the shipped files, the module among them', () => {
    expect(shipped.length).toBeGreaterThan(50);
    expect(shipped.map((s) => s.file)).toContain('unit-row-storage.ts');
  });

  it('no shipped file takes the answer from the testkit, or decides on facts of its own', () => {
    expect(shipped.filter((s) => s.source.includes('unit-row-storage.testkit')).map((s) => s.file)).toEqual([]);
    expect(shipped.filter((s) => /decideUnitRowStorage|'unit rows'/.test(s.source)).map((s) => s.file)).toEqual(['unit-row-storage.ts']);
  });

  it('the module reads no environment variable, setting or option', () => {
    const { source } = shipped.find((s) => s.file === 'unit-row-storage.ts')!;
    expect(source).not.toMatch(/process\.|readEnv|\bOS_[A-Z]|getService|getSetting/);
    // What it imports is all it can ask: the driver's two predicates.
    expect([...source.matchAll(/from '([^']+)'/g)].map((m) => m[1])).toEqual([
      '@objectstack/objectql', '@objectstack/spec/contracts', '@objectstack/spec/data',
    ]);
  });
});
