// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `HistoryCleanupManager`'s `maxVersions` retention of a type stored per
 * `(package, name)` (`PACKAGE_SLOTTED_STORE_TYPES`, ADR-0150 D3/D4) keeps the
 * latest N versions per `(type, name, package_id)`.
 *
 * Two packages (and the environment) each keep their own row of one name of
 * such a type, and `DatabaseLoader` numbers their snapshots in ONE
 * `(type, name, version)` sequence, recording whose row each one is in
 * `sys_metadata_history.package_id`. Retention counted per `(type, name)`, so
 * package A's saves evicted package B's versions: B lost its rollback targets
 * because A was saved often.
 *
 * Buckets: each package; the environment's `sys_metadata` marker; and NULL —
 * a row attributed to nobody (written before the column existed) — its own
 * bucket, never folded into a package's.
 *
 * [#43375] The other types of `PACKAGE_ADDRESSED_HISTORY_META_TYPES`
 * (`dashboard`, `report`, `app`, `page`, `hook`, `book`, `analytics_cube`)
 * have several holders of a name too, one `sys_metadata` row per package, and
 * `SysMetadataRepository` records whose row each version is of. They count
 * per `package_id` as well, except their NULL rows (saved before the writer
 * was recorded, or by `DatabaseLoader`, which records none for them): such a
 * row stays while it is among the name's latest N, as it always has, so a
 * name one package holds keeps the versions it kept before.
 *
 * CONTROL: a type outside both sets keeps the latest N per `(type, name)`
 * whatever its `package_id` column holds, and a one-holder name keeps exactly
 * the latest N, as before. The `executionPinned` types (ADR-0009) stay exempt.
 *
 * Every pin runs on the real save path (`DatabaseLoader.save` over SQLite),
 * and each fixture asserts its own `(version, package_id)` table first, so a
 * green run cannot come from a fixture that never had two holders.
 *
 * BEFORE (origin/main d4fbb4db): the A-and-B case deleted both of B's
 * versions and `getCleanupStats()` counted 4 past the limit, not 2; the
 * three-bucket case kept only A's latest two. [#43375] The same two readings
 * for the seven types on 306a6cbc.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { PACKAGE_ADDRESSED_HISTORY_META_TYPES } from '@objectstack/spec/api';
import { DatabaseLoader } from '../loaders/database-loader.js';
import { PACKAGE_SLOTTED_STORE_TYPES } from '../package-slotted-store.js';
import { HistoryCleanupManager } from './history-cleanup.js';

const HISTORY = 'sys_metadata_history';
const A = 'com.acme.alpha';
const B = 'com.acme.beta';
const ENV = 'sys_metadata';
const MAX_VERSIONS = 2;

const PINNED: ReadonlySet<string> = new Set(DEFAULT_METADATA_TYPE_REGISTRY.filter((entry) => entry.executionPinned).map((entry) => entry.type));
const RETAINED_SLOTTED = [...PACKAGE_SLOTTED_STORE_TYPES].filter((type) => !PINNED.has(type));
/** [#43375] The types that record a version's package beside the slotted ones. */
const RETAINED_RECORDED = PACKAGE_ADDRESSED_HISTORY_META_TYPES
  .filter((type) => !PACKAGE_SLOTTED_STORE_TYPES.has(type) && !PINNED.has(type));
const PINNED_SLOTTED = [...PACKAGE_SLOTTED_STORE_TYPES].filter((type) => PINNED.has(type));

describe('history retention of a type stored per package keeps the latest N per (type, name, package_id)', () => {
  let driver: SqliteWasmDriver;
  let loader: DatabaseLoader;
  let manager: HistoryCleanupManager;

  const body = (label: string, packageId?: string) =>
    ({ name: 'x', label, locale: 'en-US', ...(packageId ? { _packageId: packageId } : {}) });
  /** `[version, package_id]` of every history row of `(type, x)`, oldest first. */
  const historyOf = async (type: string) =>
    ((await driver.find(HISTORY, { where: { type, name: 'x' } } as never)) as Array<Record<string, unknown>>)
      .map((row) => [Number(row.version), (row.package_id as string | null | undefined) ?? null] as const)
      .sort((l, r) => l[0] - r[0]);
  const saveTimes = async (type: string, times: number, packageId?: string) => {
    for (let i = 1; i <= times; i++) await loader.save(type, 'x', body(`${packageId ?? 'env'}${i}`, packageId));
  };
  /** A row written before `package_id` existed: attributed to nobody (NULL). */
  const legacy = (type: string, version: number) => driver.create(HISTORY, {
    id: `legacy_${type}_${version}`, event_seq: 1000 + version, type, name: 'x', version, operation_type: 'update',
    metadata: JSON.stringify(body(`legacy${version}`)), checksum: `c${version}`,
    recorded_at: '2026-01-01T00:00:00.000Z', source: 'database-loader',
  });

  /**
   * [#43375] One version of `(type, x)` per entry, oldest first from version 1,
   * with the `package_id` `SysMetadataRepository` records: the package,
   * `ENV` for the environment's row, or `null` for a version saved before it
   * recorded one. Written as rows because this package cannot import that
   * repository.
   */
  const recorded = async (type: string, writers: ReadonlyArray<string | null>) => {
    await loader.queryHistory(type, 'x'); // provisions the history table
    for (const [i, packageId] of writers.entries()) {
      await driver.create(HISTORY, {
        id: `recorded_${type}_${i + 1}`, event_seq: 1 + i, type, name: 'x', version: i + 1, operation_type: 'update',
        metadata: JSON.stringify({ name: 'x', label: `v${i + 1}` }), checksum: `c${i + 1}`,
        recorded_at: '2026-01-01T00:00:00.000Z', source: 'sys-metadata-repo', package_id: packageId,
      });
    }
    expect(await historyOf(type)).toEqual(writers.map((packageId, i) => [i + 1, packageId]));
  };
  /** Clean up; the preview must have counted exactly what the delete removed. Answers what is left. */
  const cleaned = async (type: string, deleted: number) => {
    expect(await manager.getCleanupStats()).toMatchObject({ recordsByCount: deleted });
    expect(await manager.runCleanup()).toEqual({ deleted, errors: 0 });
    return historyOf(type);
  };

  beforeEach(async () => {
    driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    loader = new DatabaseLoader({ driver, cache: { enabled: false } });
    manager = new HistoryCleanupManager({ maxVersions: MAX_VERSIONS }, loader);
  });

  it('the set holds a type retention applies to, so the pins below are not vacuous', () => {
    expect(RETAINED_SLOTTED.length).toBeGreaterThan(0);
  });

  for (const type of RETAINED_SLOTTED) {
    describe(type, () => {
      it(`A saved ${MAX_VERSIONS}+2 times after B saved twice: B keeps both versions, A its latest ${MAX_VERSIONS}`, async () => {
        await saveTimes(type, 2, B);
        await saveTimes(type, MAX_VERSIONS + 2, A);
        expect(await historyOf(type)).toEqual([[1, B], [2, B], [3, A], [4, A], [5, A], [6, A]]);

        expect(await manager.getCleanupStats()).toMatchObject({ recordsByCount: 2 });
        expect(await manager.runCleanup()).toEqual({ deleted: 2, errors: 0 });
        expect(await historyOf(type)).toEqual([[1, B], [2, B], [5, A], [6, A]]);
      });

      it('the environment marker and unattributed (NULL) rows are each their own bucket', async () => {
        await saveTimes(type, 3);
        for (const version of [4, 5, 6]) await legacy(type, version);
        await saveTimes(type, 3, A);
        expect(await historyOf(type)).toEqual([
          [1, 'sys_metadata'], [2, 'sys_metadata'], [3, 'sys_metadata'],
          [4, null], [5, null], [6, null],
          [7, A], [8, A], [9, A],
        ]);

        expect(await manager.getCleanupStats()).toMatchObject({ recordsByCount: 3 });
        expect(await manager.runCleanup()).toEqual({ deleted: 3, errors: 0 });
        expect(await historyOf(type)).toEqual([
          [2, 'sys_metadata'], [3, 'sys_metadata'], [5, null], [6, null], [8, A], [9, A],
        ]);
      });

      it(`CONTROL: a one-holder name keeps exactly its latest ${MAX_VERSIONS}`, async () => {
        await saveTimes(type, MAX_VERSIONS + 2, A);
        expect(await historyOf(type)).toEqual([[1, A], [2, A], [3, A], [4, A]]);

        expect(await manager.getCleanupStats()).toMatchObject({ recordsByCount: 2 });
        expect(await manager.runCleanup()).toEqual({ deleted: 2, errors: 0 });
        expect(await historyOf(type)).toEqual([[3, A], [4, A]]);
      });
    });
  }

  for (const type of PINNED_SLOTTED) {
    it(`CONTROL ${type}: executionPinned stays exempt — A and B keep every version`, async () => {
      await saveTimes(type, 2, B);
      await saveTimes(type, MAX_VERSIONS + 2, A);
      const before = await historyOf(type);
      expect(before).toEqual([[1, B], [2, B], [3, A], [4, A], [5, A], [6, A]]);

      expect(await manager.getCleanupStats()).toMatchObject({ recordsByCount: 0 });
      expect(await manager.runCleanup()).toEqual({ deleted: 0, errors: 0 });
      expect(await historyOf(type)).toEqual(before);
    });
  }

  it('[#43375] the list holds such a type beside the slotted ones, so the pins below are not vacuous', () => {
    expect(RETAINED_RECORDED).toContain('dashboard');
  });

  for (const type of RETAINED_RECORDED) {
    describe(`[#43375] ${type}`, () => {
      it(`A saved ${MAX_VERSIONS}+2 times after B saved twice: B keeps both versions, A its latest ${MAX_VERSIONS}`, async () => {
        await recorded(type, [B, B, A, A, A, A]);
        expect(await cleaned(type, 2)).toEqual([[1, B], [2, B], [5, A], [6, A]]);
      });

      it("the environment's own versions are a holder's too", async () => {
        await recorded(type, [ENV, ENV, ENV, A, A, A]);
        expect(await cleaned(type, 2)).toEqual([[2, ENV], [3, ENV], [5, A], [6, A]]);
      });

      it(`CONTROL: a one-holder name keeps exactly its latest ${MAX_VERSIONS}`, async () => {
        await recorded(type, [A, A, A, A]);
        expect(await cleaned(type, 2)).toEqual([[3, A], [4, A]]);
      });

      it(`CONTROL: a name saved through DatabaseLoader alone, which records no package, keeps exactly its latest ${MAX_VERSIONS}`, async () => {
        await saveTimes(type, MAX_VERSIONS + 2, A);
        expect(await historyOf(type)).toEqual([[1, null], [2, null], [3, null], [4, null]]);
        expect(await cleaned(type, 2)).toEqual([[3, null], [4, null]]);
      });

      it(`CONTROL: one holder with older unattributed versions keeps exactly the name's latest ${MAX_VERSIONS}`, async () => {
        await recorded(type, [null, null, null, A]);
        expect(await cleaned(type, 2)).toEqual([[3, null], [4, A]]);
      });

      it(`an unattributed version leaves once ${MAX_VERSIONS} newer versions of the name exist, whoever saved them`, async () => {
        await recorded(type, [null, null, B, A, A]);
        expect(await cleaned(type, 2)).toEqual([[3, B], [4, A], [5, A]]);
      });

      it(`an unattributed version among the name's latest ${MAX_VERSIONS} stays, and takes no place from a package's own`, async () => {
        await recorded(type, [A, A, null, A, null]);
        expect(await cleaned(type, 2)).toEqual([[2, A], [4, A], [5, null]]);
      });
    });
  }

  it.each(['view', 'object'])(`CONTROL %s: a type outside both sets keeps its latest ${MAX_VERSIONS} per (type, name), whatever package_id holds`, async (type) => {
    expect(PACKAGE_ADDRESSED_HISTORY_META_TYPES.includes(type) || PACKAGE_SLOTTED_STORE_TYPES.has(type) || PINNED.has(type)).toBe(false);
    await saveTimes(type, 2);
    // Planted: a non-slotted type's rows never carry a package, so this column
    // can only prove that retention does not read it for such a type.
    for (const version of [1, 2]) {
      const [row] = (await driver.find(HISTORY, { where: { type, version } } as never)) as Array<{ id: string }>;
      await driver.update(HISTORY, row.id, { package_id: B });
    }
    await saveTimes(type, 2);
    expect(await historyOf(type)).toEqual([[1, B], [2, B], [3, null], [4, null]]);

    expect(await manager.getCleanupStats()).toMatchObject({ recordsByCount: 2 });
    expect(await manager.runCleanup()).toEqual({ deleted: 2, errors: 0 });
    expect(await historyOf(type)).toEqual([[3, null], [4, null]]);
  });
});
