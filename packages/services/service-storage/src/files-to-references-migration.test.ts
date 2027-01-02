// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
import { isDataMigrationVerified } from '@objectstack/platform-objects/system';
import { assertEngineFindOnePredicate } from '@objectstack/objectql';
import {
  runFilesToReferencesMigration,
  type FilesToReferencesEngine,
} from './files-to-references-migration.js';

const silentLogger = () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn() });

const MIGRATION = 'adr-0104-file-references';

const REGISTRY: Record<string, any> = {
  sys_file: { fields: { id: { type: 'text' } } },
  sys_migration: { fields: { id: { type: 'text' } } },
  product: {
    fields: {
      id: { type: 'text' },
      name: { type: 'text' },
      image: { type: 'image' },
    },
  },
};

function fakeEngine(tables: Record<string, Array<Record<string, unknown>>>) {
  tables.sys_migration ??= [];
  const engine: FilesToReferencesEngine & { tables: typeof tables } = {
    getObject: (name) => REGISTRY[name],
    getConfigs: () => REGISTRY,
    async find(object, options: any) {
      let rows = tables[object] ?? [];
      const id = options?.where?.id;
      if (typeof id === 'string') rows = rows.filter((r) => r.id === id);
      const start = typeof options?.offset === 'number' ? options.offset : 0;
      const end = typeof options?.limit === 'number' ? start + options.limit : undefined;
      return rows.slice(start, end);
    },
    // The flag reader's single-row route (#20648), held to the real engine's
    // refusal of a query that selects no particular record.
    async findOne(object, options: any) {
      assertEngineFindOnePredicate(object, options);
      return (tables[object] ?? []).find((r) => r.id === options.where.id) ?? null;
    },
    async insert(object, data: any) {
      (tables[object] ??= []).push({ ...data });
      return data;
    },
    async update(object, data: any) {
      const row = (tables[object] ?? []).find((r) => String(r.id) === String(data.id));
      if (row) Object.assign(row, data);
      return row;
    },
    tables,
  };
  return engine;
}

const run = (engine: any, opts: any = {}) =>
  runFilesToReferencesMigration(engine, () => null, silentLogger(), opts);

describe('runFilesToReferencesMigration (#3617)', () => {
  it('dry run writes NOTHING — no conversions, no flag — even when the gate would pass', async () => {
    const engine = fakeEngine({
      product: [{ id: 'p1', image: 'f1' }],
      sys_file: [{ id: 'f1', ref_object: 'product', ref_id: 'p1', ref_field: 'image', status: 'committed' }],
    });

    const result = await run(engine);

    expect(result.gatePassed).toBe(true);
    expect(result.flag).toBeNull();
    expect(engine.tables.sys_migration).toHaveLength(0);
    expect(await isDataMigrationVerified(engine, MIGRATION)).toBe(false);
  });

  it('leaveRecords: the record is read and not converted, and the gate stays closed while the rest is', async () => {
    const legacy = '/api/v1/storage/files/f1';
    const engine = fakeEngine({
      product: [{ id: 'p1', image: legacy }, { id: 'p2', image: '/api/v1/storage/files/f2' }],
      sys_file: ['f1', 'f2'].map((id, i) => ({ id, ref_object: 'product', ref_id: `p${i + 1}`, ref_field: 'image', status: 'committed' })),
    });

    const result = await run(engine, { apply: true, leaveRecords: [{ object: 'product', recordId: 'p1' }] });

    expect(engine.tables.product.map((r) => r.image)).toEqual([legacy, 'f2']);
    expect(result.backfill).toMatchObject({ scannedRecords: 2, converted: 1 });
    expect(result.gateFailures).toEqual([expect.stringContaining('1 record(s) hold a file value this run may not convert')]);
    expect(await isDataMigrationVerified(engine, MIGRATION)).toBe(false);
  });

  it('notExamined: a clean run over the rest does not pass, and no verified run is recorded', async () => {
    const engine = fakeEngine({ product: [], sys_file: [] });
    const unseen = 'crm_far is kept in a datasource that could not be connected.';

    const result = await run(engine, { apply: true, notExamined: unseen });
    expect(result).toMatchObject({ gatePassed: false, gateFailures: [unseen], verify: { blocking: 0 } });
    expect(result.flag).toMatchObject({ verified_at: null });
    expect(await isDataMigrationVerified(engine, MIGRATION)).toBe(false);

    expect(await run(engine, { apply: true, notExamined: null })).toMatchObject({ gatePassed: true, gateFailures: [] });
    expect(await isDataMigrationVerified(engine, MIGRATION)).toBe(true);
  });

  it('externalObjects: the run passes, and the stored details name them', async () => {
    const engine = fakeEngine({ product: [], sys_file: [] });
    const result = await run(engine, { apply: true, externalObjects: ['crm_remote'] });
    expect(result.gatePassed).toBe(true);
    expect(JSON.parse(result.flag?.details ?? '{}')).toMatchObject({ external_objects: ['crm_remote'] });
    const plain = await run(engine, { apply: true, externalObjects: [] });
    expect(JSON.parse(plain.flag?.details ?? '{}')).not.toHaveProperty('external_objects');
  });

  it('apply + clean reconciliation records a verified flag — the gate opens', async () => {
    const engine = fakeEngine({
      product: [{ id: 'p1', image: '/api/v1/storage/files/f1' }],
      sys_file: [{ id: 'f1', status: 'committed' }],
    });
    // The live claim hooks are what record ownership after a rewrite; this
    // fake engine has none, so pre-claim the file the way the hook would.
    engine.tables.sys_file[0] = {
      ...engine.tables.sys_file[0],
      ref_object: 'product',
      ref_id: 'p1',
      ref_field: 'image',
    };

    const result = await run(engine, { apply: true });

    expect(engine.tables.product[0].image).toBe('f1'); // converted
    expect(result.backfill.converted).toBe(1);
    expect(result.gatePassed).toBe(true);
    expect(result.flag?.verified_at).toBeTruthy();
    expect(result.flag?.blocking).toBe(0);
    expect(await isDataMigrationVerified(engine, MIGRATION)).toBe(true);
  });

  it('apply with a blocking discrepancy records the failure and the gate stays closed', async () => {
    // p1 holds f1, but no sys_file owner is recorded → unowned_reference.
    const engine = fakeEngine({
      product: [{ id: 'p1', image: 'f1' }],
      sys_file: [{ id: 'f1', status: 'committed' }],
    });

    const result = await run(engine, { apply: true });

    expect(result.gatePassed).toBe(false);
    expect(result.gateFailures.join(' ')).toMatch(/blocking/);
    expect(result.verify.counts.unowned_reference).toBe(1);
    expect(result.flag?.verified_at).toBeNull();
    expect(result.flag?.blocking).toBe(1);
    expect(engine.tables.sys_migration).toHaveLength(1);
    expect(await isDataMigrationVerified(engine, MIGRATION)).toBe(false);
  });

  it('a regression after a verified run closes the gate again', async () => {
    const engine = fakeEngine({
      product: [{ id: 'p1', image: 'f1' }],
      sys_file: [{ id: 'f1', ref_object: 'product', ref_id: 'p1', ref_field: 'image', status: 'committed' }],
    });
    await run(engine, { apply: true });
    expect(await isDataMigrationVerified(engine, MIGRATION)).toBe(true);

    // Something later strips the ownership row — reality and ledger diverge.
    delete engine.tables.sys_file[0].ref_object;
    delete engine.tables.sys_file[0].ref_id;
    await run(engine, { apply: true });

    expect(await isDataMigrationVerified(engine, MIGRATION)).toBe(false);
  });

  it('a truncated scan fails the gate even with zero blocking findings', async () => {
    // The backfill reads 200-row pages and only re-checks its bound between
    // FULL pages, so >200 rows are needed for the bound to actually bite.
    const engine = fakeEngine({
      product: Array.from({ length: 201 }, (_, i) => ({ id: `p${i}`, image: null })),
      sys_file: [],
    });

    const result = await run(engine, { apply: true, maxRecordsPerObject: 100 });

    expect(result.verify.blocking).toBe(0);
    expect(result.gatePassed).toBe(false);
    expect(result.gateFailures.join(' ')).toMatch(/truncated/);
    expect(result.flag?.verified_at).toBeNull();
    expect(await isDataMigrationVerified(engine, MIGRATION)).toBe(false);
  });

  // [#21644] A run narrowed by `objects` read only those objects, so it may
  // not attest the deployment: it converts what it finds and records no flag.
  it('a narrowed apply converts what it finds and records NO flag, even when its gate passes', async () => {
    const engine = fakeEngine({
      product: [{ id: 'p1', image: '/api/v1/storage/files/f1' }],
      sys_file: [{ id: 'f1', status: 'committed', ref_object: 'product', ref_id: 'p1', ref_field: 'image' }],
    });

    const result = await run(engine, { apply: true, objects: ['product'] });

    expect(engine.tables.product[0].image).toBe('f1'); // the fix still lands
    expect(result.backfill.converted).toBe(1);
    expect(result.gatePassed).toBe(true);
    expect(result.flag).toBeNull();
    expect(engine.tables.sys_migration).toHaveLength(0);
    expect(await isDataMigrationVerified(engine, MIGRATION)).toBe(false);
  });

  it('a narrowed apply that finds a blocking discrepancy records nothing either', async () => {
    const engine = fakeEngine({
      product: [{ id: 'p1', image: 'f1' }],
      sys_file: [{ id: 'f1', status: 'committed' }],
    });

    const result = await run(engine, { apply: true, objects: ['product'] });

    expect(result.gatePassed).toBe(false);
    expect(result.flag).toBeNull();
    expect(engine.tables.sys_migration).toHaveLength(0);
  });

  it('a narrowed apply leaves a flag an earlier full-scope run recorded exactly as it was', async () => {
    const engine = fakeEngine({
      product: [{ id: 'p1', image: 'f1' }],
      sys_file: [{ id: 'f1', ref_object: 'product', ref_id: 'p1', ref_field: 'image', status: 'committed' }],
    });
    await run(engine, { apply: true });
    // Dated in the past, so a rewrite by the narrowed run cannot land on the
    // same millisecond and read as "unchanged".
    const EARNED_AT = '2026-01-01T00:00:00.000Z';
    Object.assign(engine.tables.sys_migration[0], {
      last_run_at: EARNED_AT,
      verified_at: EARNED_AT,
      updated_at: EARNED_AT,
    });
    const earned = { ...engine.tables.sys_migration[0] };
    expect(await isDataMigrationVerified(engine, MIGRATION)).toBe(true);

    await run(engine, { apply: true, objects: ['product'] });

    expect(engine.tables.sys_migration).toEqual([earned]);
  });

  it('an empty objects list walks nothing, so it narrows too and records no flag', async () => {
    const engine = fakeEngine({
      product: [{ id: 'p1', image: 'f1' }],
      sys_file: [{ id: 'f1', status: 'committed' }],
    });

    const result = await run(engine, { apply: true, objects: [] });

    expect(result.verify.scannedObjects).toEqual([]);
    expect(result.flag).toBeNull();
    expect(engine.tables.sys_migration).toHaveLength(0);
  });

  it('external URLs are advisory: reported on the flag, never blocking the gate', async () => {
    const engine = fakeEngine({
      product: [{ id: 'p1', image: 'https://cdn.example.com/logo.png' }],
      sys_file: [],
    });

    const result = await run(engine, { apply: true });

    expect(result.backfill.externalUrls).toBe(1);
    expect(engine.tables.product[0].image).toBe('https://cdn.example.com/logo.png'); // untouched
    expect(result.gatePassed).toBe(true);
    expect(result.flag?.advisory).toBe(1);
    expect(await isDataMigrationVerified(engine, MIGRATION)).toBe(true);
  });
});
