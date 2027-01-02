// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47863] `SeedLoaderService` over an organization that purged a package's
 * samples: what the mark keeps out, what it says nothing about, and what ends
 * it. The engine is an in-memory double; the install door's own cases are in
 * `@objectstack/cloud-connection`'s `marketplace-install-local-landed-keys.test.ts`.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { SEED_LANDED_KEY_OBJECT, SeedLoaderService } from './seed-loader.js';
import { neededSeeds } from './seed-needed-sets.js';

type Row = Record<string, any>;

const RECORD = SEED_LANDED_KEY_OBJECT;
const ORG = 'org_1';
const SAMPLES = 'com.example.samples';

const OBJECTS: Record<string, any> = {
  pm_order: { name: 'pm_order', fields: { name: { type: 'text' }, code: { type: 'text' } } },
  pm_line: {
    name: 'pm_line',
    fields: { name: { type: 'text' }, order: { type: 'master_detail', reference: 'pm_order', required: true } },
  },
  pm_tag: { name: 'pm_tag', fields: { name: { type: 'text' }, order: { type: 'lookup', reference: 'pm_order' } } },
  [RECORD]: { name: RECORD, fields: { object_name: { type: 'text' }, seed_key: { type: 'textarea' }, record_id: { type: 'text' } } },
};

let store: Record<string, Row[]>;
let offline: string | undefined;
let refuse: string | undefined;
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
beforeEach(() => {
  store = { sys_organization: [{ id: ORG }] };
  offline = refuse = undefined;
  vi.clearAllMocks();
});

let ids = 0;
const engine = {
  async find(object: string, query?: any) {
    if (object === offline) throw new Error(`${object} is offline`);
    return (store[object] ?? [])
      .filter((row) => Object.entries(query?.where ?? {}).every(([field, value]) => {
        if (field.startsWith('$') || (value !== null && typeof value === 'object')) throw new Error(`engine double: unsupported filter on ${field}`);
        return row[field] === value;
      }))
      .slice(0, query?.limit);
  },
  async findOne(object: string, query?: any) {
    assertEngineFindOnePredicate(object, query);
    return (await engine.find(object, { ...query, limit: 1 }))[0] ?? null;
  },
  async insert(object: string, data: any) {
    if (object === refuse) throw Object.assign(new Error('refused'), { code: 'VALIDATION_FAILED', status: 400 });
    const rows = (Array.isArray(data) ? data : [data]).map((row: Row) => ({ id: `r${++ids}`, created_at: '2026-01-01T00:00:00.000Z', ...row }));
    (store[object] ??= []).push(...rows);
    return Array.isArray(data) ? rows : rows[0];
  },
  async update(object: string, data: any) {
    assertEngineUpdateDispatch(data, undefined);
    return Object.assign(store[object].find((row) => row.id === data.id)!, data);
  },
  async delete(object: string, options?: any) {
    const dispatch = assertEngineDeleteDispatch(options);
    if (dispatch.kind !== 'by-id') throw new Error('engine double: deletes by primary key only');
    store[object] = store[object].filter((row) => row.id !== dispatch.id);
    return { deleted: 1 };
  },
  async count(object: string) { return (store[object] ?? []).length; },
  async aggregate() { return []; },
};
const metadata = {
  getObject: async (name: string) => OBJECTS[name],
  listObjects: async () => Object.values(OBJECTS),
  get: async (_type: string, name: string) => OBJECTS[name],
  list: async () => [],
} as unknown as IMetadataService;

const loader = (landedKeys: 'honour' | 'reseed' = 'honour') =>
  new SeedLoaderService(engine as unknown as IDataEngine, metadata, logger, { landedKeys });
const names = (object: string) => (store[object] ?? []).map((row) => row.name);
const marks = () => (store[RECORD] ?? []).filter((row) => row.object_name === RECORD);

const ORDERS = { object: 'pm_order', externalId: 'name', records: [{ name: 'SO-1' }] };
/** Lines under the order, one of them keyed on it. */
const LINES = { object: 'pm_line', externalId: 'name', records: [{ name: 'L-1', order: 'SO-1' }] };
const KEYED_LINES = { object: 'pm_line', externalId: ['order', 'name'], records: [{ name: 'L-2', order: 'SO-1' }] };

describe('a package whose samples an organization purged', () => {
  it('adds no row, and a detail row is no error', async () => {
    expect(await loader().recordSamplePurge(SAMPLES)).toBe(true);
    const service = loader();
    const result = await service.loadStored({ seeds: [LINES, KEYED_LINES, ORDERS], packageId: SAMPLES });

    expect(result).toMatchObject({ success: true, errors: [], summary: { totalInserted: 0, totalSkipped: 3 } });
    expect(result.results.map((r) => service.isHeldBackResult(r))).toEqual([true, true, true]);
    expect([...names('pm_order'), ...names('pm_line')]).toEqual([]);
    expect(logger.info.mock.calls.flat().join('\n')).toContain(`3 seed row(s) of '${SAMPLES}' were not loaded`);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('a row that is still there is matched, and refreshed when its dataset says `upsert`', async () => {
    store.pm_tag = [{ id: 'kept', name: 'VIP', color: 'red', organization_id: ORG }];
    await loader().recordSamplePurge(SAMPLES);
    const tags = { object: 'pm_tag', externalId: 'name', mode: 'upsert', records: [{ name: 'VIP', color: 'blue' }, { name: 'New' }] };
    const result = await loader().loadStored({ seeds: [tags], packageId: SAMPLES });

    expect(result.summary).toMatchObject({ totalInserted: 0, totalUpdated: 1, totalSkipped: 1 });
    expect(store.pm_tag).toMatchObject([{ id: 'kept', color: 'blue' }]);
  });

  it('says nothing about another package, or a load that names none', async () => {
    await loader().recordSamplePurge(SAMPLES);
    await loader().loadStored({ seeds: [ORDERS], packageId: 'com.example.other' });
    await loader().loadStored({ seeds: [{ ...ORDERS, records: [{ name: 'SO-2' }] }] });
    expect(names('pm_order')).toEqual(['SO-1', 'SO-2']);
  });

  it('another package\'s row that links to a kept-out one lands without the link', async () => {
    await loader().recordSamplePurge(SAMPLES);
    const tags = { object: 'pm_tag', externalId: 'name', records: [{ name: 'VIP', order: 'SO-1' }] };
    const seeds: any[] = [ORDERS, tags];
    Object.defineProperty(seeds, Symbol.for('objectstack.seed-datasets.owners'), { value: new Map([[SAMPLES, [ORDERS]], ['com.example.other', [tags]]]) });
    const result = await loader().loadStored({ seeds });

    expect(result).toMatchObject({ success: true, errors: [] });
    expect(names('pm_order')).toEqual([]);
    expect(store.pm_tag).toMatchObject([{ name: 'VIP' }]);
    expect(store.pm_tag[0].order ?? null).toBeNull();
  });

  it('a deliberate re-seed loads every row and ends the purge', async () => {
    await loader().recordSamplePurge(SAMPLES);
    expect(await loader().isSamplePurged(SAMPLES)).toBe(true);
    await loader('reseed').loadStored({ seeds: [ORDERS, LINES], packageId: SAMPLES });

    expect([...names('pm_order'), ...names('pm_line')]).toEqual(['SO-1', 'L-1']);
    expect(marks()).toEqual([]);
    expect(await loader().isSamplePurged(SAMPLES)).toBe(false);
  });

  it('a re-seed whose rows were all refused leaves the purge standing', async () => {
    await loader().recordSamplePurge(SAMPLES);
    refuse = 'pm_order';
    expect((await loader('reseed').loadStored({ seeds: [ORDERS], packageId: SAMPLES })).success).toBe(false);
    expect(marks()).toHaveLength(1);
  });

  it('a record that cannot be read stops the load: it never reads as "not purged"', async () => {
    await loader().recordSamplePurge(SAMPLES);
    offline = RECORD;
    await expect(loader().loadStored({ seeds: [ORDERS], packageId: SAMPLES })).rejects.toThrow('offline');
    expect(names('pm_order')).toEqual([]);
  });

  it('records nothing where no load keeps a record: no organization to record it for', async () => {
    store.sys_organization.push({ id: 'org_2' });
    expect(await loader().recordSamplePurge(SAMPLES)).toBe(false);
    expect(await loader().recordSamplePurge(SAMPLES, 'org_2')).toBe(true);
    expect(marks()).toMatchObject([{ organization_id: 'org_2' }]);
  });
});

describe('[#48059] a dataset with `sample: false`, in a package whose samples were purged', () => {
  const NEEDED = { ...ORDERS, sample: false };
  const SETTINGS = { object: 'pm_tag', externalId: 'name', sample: false, records: [{ name: 'default', order: 'SO-1' }] };
  const load = (seeds: object[], mode: 'honour' | 'reseed' = 'honour') => loader(mode).loadStored({ seeds, packageId: SAMPLES });
  /** Every record of a landed key so far is from before the purge. */
  const purgeNow = async () => {
    await loader().recordSamplePurge(SAMPLES);
    for (const row of marks()) row.created_at = '2026-02-01T00:00:00.000Z';
  };

  it('loads, while the samples beside it stay out', async () => {
    await purgeNow();
    const result = await load([NEEDED, LINES]);
    expect(result).toMatchObject({ success: true, summary: { totalInserted: 1, totalSkipped: 1 } });
    expect([names('pm_order'), names('pm_line')]).toEqual([['SO-1'], []]);
    expect(marks()).toHaveLength(1);
  });

  it('brings a row back that the purge deleted before the app declared the key, once', async () => {
    await load([ORDERS]);
    await purgeNow();
    store.pm_order = [];
    // The control: still sample data.
    expect((await load([ORDERS])).summary.totalInserted).toBe(0);

    expect((await load([NEEDED])).summary.totalInserted).toBe(1);
    expect(store[RECORD].find((row) => row.object_name === 'pm_order')).toMatchObject({ record_id: store.pm_order[0].id });
    store.pm_order = [];
    expect((await load([NEEDED])).summary.totalInserted).toBe(0);
    expect(names('pm_order')).toEqual([]);
  });

  it('a row that is there on a load after the purge, and is deleted then, stays away', async () => {
    await load([NEEDED]);
    await purgeNow();
    await load([NEEDED]);
    expect(Date.parse(store[RECORD].find((row) => row.object_name === 'pm_order')!.created_at)).toBeGreaterThan(Date.parse('2026-02-01T00:00:00.000Z'));
    store.pm_order = [];
    expect((await load([NEEDED])).summary.totalInserted).toBe(0);
  });

  it('so does one the purge itself left and a person deleted before the next load', async () => {
    await load([NEEDED]);
    await purgeNow();
    await loader().confirmLandedSeedRows([{ object: 'pm_order', seedKey: '[["name","SO-1"]]' }, { object: 'pm_order', seedKey: 'never recorded' }]);
    store.pm_order = [];
    expect((await load([NEEDED])).summary.totalInserted).toBe(0);
  });

  it('a link to a sample that is kept out lands empty', async () => {
    await purgeNow();
    expect(await load([ORDERS, SETTINGS])).toMatchObject({ success: true, errors: [] });
    expect(store.pm_tag).toMatchObject([{ name: 'default' }]);
    expect(store.pm_tag[0].order ?? null).toBeNull();
  });

  it('a re-seed that only found or wrote needed rows does not end the purge', async () => {
    await purgeNow();
    refuse = 'pm_order';
    await load([ORDERS, { ...SETTINGS, records: [{ name: 'default' }] }], 'reseed');
    expect(names('pm_tag')).toEqual(['default']);
    expect(marks()).toHaveLength(1);
  });

  it('says which results are no sample data', async () => {
    const service = loader();
    const { results } = await service.loadStored({ seeds: [NEEDED, LINES], packageId: SAMPLES });
    expect(results.map((r) => [r.object, service.isNeededResult(r)])).toEqual([['pm_order', true], ['pm_line', false]]);
    expect(results.map((r) => service.isHeldBackResult(r))).toEqual([false, false]);
  });

  it('says which results the purge held back: the samples alone, and none in the load that brings them again (#48121)', async () => {
    await purgeNow();
    for (const [mode, held] of [['honour', [false, true]], ['reseed', [false, false]]] as const) {
      const service = loader(mode);
      const { results } = await service.loadStored({ seeds: [NEEDED, LINES], packageId: SAMPLES });
      expect(results.map((r) => service.isHeldBackResult(r))).toEqual(held);
    }
  });
});

describe('[#48059] a load that leaves the samples out', () => {
  const ORDER_BY_CODE = { object: 'pm_order', externalId: 'code', records: [{ name: 'First', code: 'SO-1' }] };
  const tag = (order: unknown, extra: object = {}) => ({ object: 'pm_tag', externalId: 'name', sample: false, records: [{ name: 'default', order }], ...extra });

  it.each([
    ['in the organization\'s record', () => loader()],
    ['where nothing keeps a record', () => new SeedLoaderService(engine as unknown as IDataEngine, metadata, logger, {})],
  ])('a link to one of their rows stays empty and is no error, on every load: %s', async (_case, make) => {
    for (const inserted of [1, 0]) {
      const result = await make().loadStored({ seeds: neededSeeds([ORDER_BY_CODE, tag('SO-1')]) });
      expect(result).toMatchObject({ success: true, errors: [], summary: { totalInserted: inserted } });
    }
    expect(store.pm_tag).toHaveLength(1);
    expect(store.pm_tag[0].order ?? null).toBeNull();
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.info.mock.calls.flat().join('\n')).toContain("name a row of the sample data this load leaves out, and are not written: order: 'SO-1' (pm_order)");
  });

  it('a row keyed on that link lands without it', async () => {
    const result = await loader().loadStored({ seeds: neededSeeds([ORDER_BY_CODE, tag('SO-1', { externalId: ['name', 'order'] })]) });
    expect(result).toMatchObject({ success: true, errors: [], summary: { totalInserted: 1 } });
  });

  it('a sample that an earlier load left is found by its own key', async () => {
    store.pm_order = [{ id: 'there', name: 'First', code: 'SO-1', organization_id: ORG }];
    await loader().loadStored({ seeds: neededSeeds([ORDER_BY_CODE, tag('SO-1')]) });
    expect(store.pm_tag[0].order).toBe('there');
  });

  it('any other name that finds no row stays an error, and so does this one where the samples were not left out', async () => {
    for (const seeds of [neededSeeds([ORDER_BY_CODE, tag('SO-9')]), [tag('SO-1')]]) {
      store = { sys_organization: [{ id: ORG }] };
      expect((await loader().loadStored({ seeds })).errors).toHaveLength(1);
    }
  });
});

it('a row loaded again gives its key the time of that load', async () => {
  await loader().loadStored({ seeds: [ORDERS] });
  store.pm_order = [];
  const before = Date.now();
  await loader('reseed').loadStored({ seeds: [ORDERS] });

  expect(store[RECORD]).toMatchObject([{ record_id: store.pm_order[0].id }]);
  expect(Date.parse(store[RECORD][0].created_at)).toBeGreaterThanOrEqual(before);
});
