// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44126] The owner of a package's sample rows, written with the insert
 * (`seed-owner-fill.ts`): which rows get one, which keep what they had, and
 * that no write but the seed loader's own can ask for it.
 *
 * The rule is `stampSeedOwner`'s (`@objectstack/cloud-connection`), whose cases
 * are pinned there over the second write; the engine half here is judged on the
 * stored rows of a stand-in driver.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SeedLoaderService } from '@objectstack/metadata-protocol';
import { ObjectQL } from './engine.js';
import { OWNERSHIP_QUEUE_SOURCE_SLOT } from './assignment-rules.js';
import { SEED_OWNER_FILL, fillSeedOwner, seedOwnerFillOf } from './seed-owner-fill.js';

type Row = Record<string, any>;

const cel = (source: string) => ({ dialect: 'cel', source });
const FILL = { userId: 'usr_installer' };
/** What the seed loader writes under. */
const SEED = { isSystem: true, skipTriggers: true, seedReplay: true };

/** `unique`: the unique indexes per object, a `null` never equal to another, as a SQL store has it. */
function makeDriver(unique: Record<string, string[][]> = {}) {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => { if (!stores.has(o)) stores.set(o, new Map()); return stores.get(o)!; };
  const equal = (row: Row, where: any) => Object.entries(where ?? {}).every(([k, v]) => {
    if (k.startsWith('$') || (v && typeof v === 'object')) throw new Error(`driver double: ${k} is not implemented`);
    return (row[k] ?? null) === (v ?? null);
  });
  let n = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) {
      const rows = [...storeFor(o).values()].filter((r) => equal(r, ast?.where));
      return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
    },
    async findOne(o: string, ast: any) { return [...storeFor(o).values()].find((r) => equal(r, ast?.where)) ?? null; },
    async create(o: string, data: Row) {
      const taken = (unique[o] ?? []).find((columns) => columns.every((c) => data[c] != null)
        && [...storeFor(o).values()].some((r) => columns.every((c) => r[c] === data[c])));
      // Spelled as knex spells it, statement first: that is what the engine cuts on a copy of the error.
      if (taken) throw Object.assign(new Error(`insert into \`${o}\` (\`name\`) values ('${data.name}') - UNIQUE constraint failed: ${taken.map((c) => `${o}.${c}`).join(', ')}`), { code: 'SQLITE_CONSTRAINT_UNIQUE' });
      const row = { ...data, id: data.id ?? `r_${++n}` }; storeFor(o).set(row.id, row); return { ...row };
    },
    async bulkCreate(o: string, rows: Row[]) { return Promise.all(rows.map((r) => driver.create(o, r))); },
    async update(o: string, id: string, data: Row) { const row = { ...storeFor(o).get(id), ...data, id }; storeFor(o).set(id, row); return { ...row }; },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string, ast: any) { return (await driver.find(o, ast)).length; },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; }, async commit() {}, async rollback() {},
  };
  return { driver, storeFor };
}

describe('[#44126] the rows of an owned seed load', () => {
  let engine: ObjectQL;
  let d: ReturnType<typeof makeDriver>;

  const stored = (object: string, name: string) => [...d.storeFor(object).values()].find((r) => r.name === name)!;
  const owned = (object: string, name: string) => {
    const { owner_id = null, created_by = null } = stored(object, name);
    return { owner_id, created_by };
  };
  const seed = (object: string, rows: Row | Row[], fill: unknown = FILL, context: any = SEED) =>
    engine.insert(object, rows as any, { context, [SEED_OWNER_FILL]: fill } as any);

  beforeEach(async () => {
    engine = new ObjectQL();
    d = makeDriver();
    engine.registerDriver(d.driver, true);
    await engine.init();
    const name = { type: 'text', label: 'Name' };
    engine.registry.registerObject({ name: 'deal', label: 'Deal', fields: { name, kind: { type: 'text', label: 'Kind' },
      owner_label: { type: 'text', label: 'Owner label', expression: cel("record.owner_id == null ? 'nobody' : record.owner_id") } } } as any, 'pkg');
    engine.registry.registerObject({ name: 'preset', label: 'Preset', fields: { name,
      owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner', defaultValue: 'usr_default' } } } as any, 'pkg');
    engine.registry.registerObject({ name: 'ruled', label: 'Ruled', fields: { name },
      validations: [{ name: 'no_owner', type: 'script', severity: 'error', message: 'This record takes no owner.', condition: cel('record.owner_id != null') }] } as any, 'pkg');
    engine.registry.registerObject({ name: 'note', label: 'Note', fields: { name } } as any, 'pkg');
  });

  it('writes the person into owner_id and created_by, for one row and for a batch', async () => {
    await seed('deal', { name: 'A' });
    await seed('deal', [{ name: 'B' }, { name: 'C' }]);
    const partial = await engine.insertMany('deal', [{ name: 'D' }], { context: SEED, [SEED_OWNER_FILL]: FILL } as any);

    expect(partial.map((r: any) => r.ok)).toEqual([true]);
    for (const n of ['A', 'B', 'C', 'D']) expect(owned('deal', n)).toEqual({ owner_id: 'usr_installer', created_by: 'usr_installer' });
    // A stored expression reading the owner is computed after it: the value the second write left.
    expect(stored('deal', 'A').owner_label).toBe('usr_installer');
  });

  it('keeps an owner from the record, a field default and a beforeInsert hook, and writes only the empty column', async () => {
    engine.registerHook('beforeInsert', (ctx: any) => {
      const row = ctx.input.data;
      if (row.name === 'hooked') row.owner_id = 'usr_hook';
      if (row.name === 'maker') row.created_by = 'usr_maker';
    }, { object: 'deal' });

    await seed('deal', [{ name: 'authored', owner_id: 'usr_author' }, { name: 'hooked' }, { name: 'maker' }]);
    await seed('preset', { name: 'defaulted' });

    expect(owned('deal', 'authored')).toEqual({ owner_id: 'usr_author', created_by: 'usr_installer' });
    expect(owned('deal', 'hooked')).toEqual({ owner_id: 'usr_hook', created_by: 'usr_installer' });
    expect(owned('deal', 'maker')).toEqual({ owner_id: 'usr_installer', created_by: 'usr_maker' });
    expect(owned('preset', 'defaulted')).toEqual({ owner_id: 'usr_default', created_by: 'usr_installer' });
  });

  it('keeps the owner an assignment rule gave; a row a rule parked in a queue gets one and stays parked', async () => {
    engine.registry.registerObject({ name: 'sys_member', label: 'Member', fields: { user_id: { type: 'text', label: 'User' } } } as any, 'platform');
    d.storeFor('sys_member').set('m', { id: 'm', user_id: 'usr_lead', organization_id: 'org_a' });
    engine.registerApp({ id: 'com.acme.sales', name: 'sales', queues: [{ name: 'inbox', label: 'Inbox', members: [] }], assignmentRules: [{
      name: 'intake', label: 'Intake', object: 'deal', active: true, entries: [
        { name: 'lead', criteria: cel("record.kind == 'lead'"), assignTo: { type: 'user', value: 'usr_lead' } },
        { name: 'rest', assignTo: { type: 'queue', value: 'inbox' } },
      ],
    }] } as any);
    (engine as any)[OWNERSHIP_QUEUE_SOURCE_SLOT] = () => ({
      resolveQueue: async (name: string) => ({ name, label: name, source: 'declared', organizationId: null, members: [] }),
      expandMembers: async () => [],
    });

    await seed('deal', [{ name: 'routed', kind: 'lead', organization_id: 'org_a' }, { name: 'parked', kind: 'x', organization_id: 'org_a' }]);

    expect(owned('deal', 'routed')).toEqual({ owner_id: 'usr_lead', created_by: 'usr_installer' });
    expect(stored('deal', 'parked')).toMatchObject({ queue: 'inbox', owner_id: 'usr_installer', created_by: 'usr_installer' });
  });

  it('under a wall, only a row of the organization the load writes', async () => {
    const schema = { fields: { owner_id: {}, created_by: {}, organization_id: {} } };
    const rows: Row[] = [{ organization_id: 'org_a' }, { organization_id: 'org_b' }, {}];
    fillSeedOwner('deal', schema, rows, { userId: 'usr_founder', organizationId: 'org_a' });
    expect(rows).toEqual([
      { organization_id: 'org_a', owner_id: 'usr_founder', created_by: 'usr_founder' }, { organization_id: 'org_b' }, {},
    ]);
    // An object with no organization column has no wall to be on one side of.
    const shared: Row[] = [{}];
    fillSeedOwner('deal', { fields: { owner_id: {} } }, shared, { userId: 'usr_founder', organizationId: 'org_a' });
    expect(shared).toEqual([{ owner_id: 'usr_founder' }]);
  });

  it('never a platform, managed or federated object, nor a column the object does not have', () => {
    const fields = { owner_id: {}, created_by: {} };
    for (const [object, schema] of [
      ['sys_thing', { fields }],
      ['managed', { managedBy: 'package', fields }],
      ['synced', { managedBy: 'synced', fields }],
      ['remote', { external: { datasource: 'erp' }, fields }],
      ['bare', { fields: { name: {} } }],
      ['unknown', undefined],
    ] as const) {
      const row: Row = {};
      fillSeedOwner(object, schema, [row], FILL);
      expect(row, object).toEqual({});
    }
  });

  it('never a column the object declares unique, alone or with others; the other column is written', () => {
    const fields = { owner_id: {}, created_by: {}, slot: {} };
    const filled = (schema: Row) => { const row: Row = {}; fillSeedOwner('deal', schema, [row], FILL); return row; };
    for (const unique of [true, 'global', 'organization']) {
      expect(filled({ fields, indexes: [{ fields: ['slot', 'owner_id'], unique }] })).toEqual({ created_by: 'usr_installer' });
      expect(filled({ fields, indexes: [{ fields: ['created_by'], unique }] })).toEqual({ owner_id: 'usr_installer' });
      expect(filled({ fields: { ...fields, owner_id: { unique } } })).toEqual({ created_by: 'usr_installer' });
    }
    // An index that is not unique refuses nothing, and one over other columns is not about the owner.
    expect(filled({ fields, indexes: [{ fields: ['owner_id'] }, { fields: ['owner_id'], unique: false }, { fields: ['slot'], unique: 'global' }] }))
      .toEqual({ owner_id: 'usr_installer', created_by: 'usr_installer' });
  });

  it('a rule that judges the owner refuses the row here: the loader inserts it without one', async () => {
    await expect(seed('ruled', { name: 'R' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(d.storeFor('ruled').size).toBe(0);
    await engine.insert('ruled', { name: 'R' }, { context: SEED } as any);
    expect(owned('ruled', 'R')).toEqual({ owner_id: null, created_by: null });
  });

  describe('only the seed loader can ask', () => {
    it('a write that is not the seed writers\' own ignores it', async () => {
      const contexts: Record<string, any> = {
        person: { userId: 'usr_x', positions: [], permissions: [] },
        personReplaying: { userId: 'usr_x', seedReplay: true, positions: [], permissions: [] },
        system: { isSystem: true },
        none: null,
      };
      for (const [n, context] of Object.entries(contexts)) {
        await seed('deal', { name: n }, FILL, context);
        expect(owned('deal', n), n).toEqual({ owner_id: null, created_by: null });
        expect(seedOwnerFillOf({ [SEED_OWNER_FILL]: FILL }, context), n).toBeUndefined();
      }
    });

    it('text cannot spell it: in the record, the options or the context, it is not the key', async () => {
      const key = SEED_OWNER_FILL.description!;
      const bag = JSON.parse(JSON.stringify({ [SEED_OWNER_FILL]: FILL, [key]: FILL, seedOwnerFill: FILL, ownerUserId: FILL.userId }));
      expect(Object.getOwnPropertySymbols(bag)).toEqual([]);
      expect(seedOwnerFillOf(bag, SEED)).toBeUndefined();

      await engine.insert('deal', { name: 'text' }, { ...bag, context: { ...SEED, ...bag } } as any);
      expect(owned('deal', 'text')).toEqual({ owner_id: null, created_by: null });
      // As a value in a record it is an unknown field like any other.
      await expect(engine.insert('deal', { name: 'field', [key]: FILL }, { context: SEED } as any)).rejects.toMatchObject({ code: expect.any(String) });
    });

    it('an empty or malformed person asks for nothing', () => {
      for (const fill of [undefined, null, {}, { userId: '' }, { userId: '  ' }, { userId: 7 }, 'usr_x']) {
        expect(seedOwnerFillOf({ [SEED_OWNER_FILL]: fill }, SEED)).toBeUndefined();
      }
    });

    it('a row a hook writes while a sample row is inserted does not get it', async () => {
      engine.registerHook('afterInsert', async (ctx: any) => {
        await ctx.api.object('note').insert({ name: 'by-hook' });
      }, { object: 'deal' });
      await seed('deal', { name: 'A' });
      expect(owned('deal', 'A').owner_id).toBe('usr_installer');
      expect(owned('note', 'by-hook')).toEqual({ owner_id: null, created_by: null });
    });
  });
});

/**
 * The two halves together: the loader over the engine, on a driver without
 * transactions (a remote Turso database is one), where nothing takes a stored
 * row back.
 */
describe('[#44126] a sample row refused with its owner', () => {
  let engine: ObjectQL;
  let d: ReturnType<typeof makeDriver>;
  let logger: Record<'info' | 'warn' | 'error' | 'debug', ReturnType<typeof vi.fn>>;

  const rows = (object: string) => [...d.storeFor(object).values()];
  const load = async (seeds: Array<{ object: string; records: Row[]; externalId?: string }>) => {
    const loader = new SeedLoaderService(engine as never, { getObject: async (n: string) => engine.registry.getObject(n) } as never, logger as never, { ownerUserId: 'usr_installer' });
    const result = await loader.load({
      seeds: seeds.map((seed) => ({ externalId: 'name', mode: 'upsert', ...seed })),
      config: { dryRun: false, haltOnError: false, multiPass: true, defaultMode: 'upsert', batchSize: 1000, transaction: false },
    } as never);
    return { result, reported: logger.error!.mock.calls.map((c) => (c[1] as Error | undefined)?.message), withoutOwner: loader.insertsWithoutOwner() };
  };

  beforeEach(async () => {
    engine = new ObjectQL();
    d = makeDriver({ pair: [['name', 'owner_id']], slot: [['name', 'owner_id']], gauge: [['sku']], gauge_tree: [['sku']] });
    delete d.driver.beginTransaction;
    engine.registerDriver(d.driver, true);
    await engine.init();
    logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const text = (label: string) => ({ type: 'text', label });
    // The author's wording reads as a lost connection to a reader of the text.
    const takesNoOwner = [{ name: 'no_owner', type: 'script', severity: 'error', message: 'A network device has no owner.', condition: cel('record.owner_id != null') }];
    const register = (name: string, more: Row = {}, validations?: unknown) => engine.registry.registerObject(
      { name, label: name, fields: { name: text('Name'), sku: text('SKU'), ...more }, ...(validations ? { validations } : {}) } as any, 'pkg');
    register('plain');
    register('plain_tree', { parent: { type: 'lookup', reference: 'plain_tree', label: 'Parent' } });
    register('gauge', {}, takesNoOwner);
    register('gauge_tree', { parent: { type: 'lookup', reference: 'gauge_tree', label: 'Parent' } }, takesNoOwner);
    register('pair');
    engine.registry.registerObject({ name: 'slot', label: 'Slot', fields: { name: text('Name'), sku: text('SKU') },
      indexes: [{ fields: ['name', 'owner_id'], unique: 'organization' }] } as any, 'pkg');
    register('reading', { gauge: { type: 'lookup', reference: 'gauge', label: 'Gauge' }, tree: { type: 'lookup', reference: 'gauge_tree', label: 'Tree' } });
  });

  const PATHS = [['one row', ''], ['an object that refers to itself', '_tree']] as const;

  describe.each(PATHS)('%s', (_n, suffix) => {
    const plain = `plain${suffix}`;
    const gauge = `gauge${suffix}`;

    it.each([
      ['an error of its own', {}, 'The hook failed.'],
      ['a validation refusal of another record', { code: 'VALIDATION_FAILED' }, 'Title is required.'],
      ['a unique violation of another record', { code: 'DUPLICATE_RECORD', cause: { code: 'SQLITE_CONSTRAINT_UNIQUE' } }, 'UNIQUE constraint failed: log.code'],
    ])('an `afterInsert` hook that throws %s: the row is stored once, and the error is the hook\'s', async (_e, props, message) => {
      const hook = vi.fn(() => { throw Object.assign(new Error(message), props); });
      engine.registerHook('afterInsert', hook, { object: plain });

      const { result, reported } = await load([{ object: plain, records: [{ name: 'A' }] }]);

      expect(rows(plain).map((r) => [r.name, r.owner_id])).toEqual([['A', 'usr_installer']]);
      expect(hook).toHaveBeenCalledTimes(1);
      expect(result.errors).toHaveLength(1);
      expect(reported).toEqual([message]);
    });

    it('a rule whose wording reads as a lost connection costs the row its owner, never the row', async () => {
      const { result, withoutOwner } = await load([{ object: gauge, records: [{ name: 'G' }] }]);

      expect(result.summary).toMatchObject({ totalInserted: 1, totalErrored: 0 });
      expect(rows(gauge)).toEqual([expect.objectContaining({ name: 'G' })]);
      expect(rows(gauge)[0]!.owner_id ?? null).toBeNull();
      expect(withoutOwner).toEqual([{ object: gauge, insertedIds: [rows(gauge)[0]!.id] }]);
    });

    it('the insert without the owner that meets an existing row on another unique column is that row', async () => {
      d.storeFor(gauge).set('old', { id: 'old', name: 'Manometer', sku: 'S-1' });
      const field = suffix ? 'tree' : 'gauge';

      const { result } = await load([
        { object: gauge, records: [{ name: 'Gauge', sku: 'S-1' }] },
        { object: 'reading', records: [{ name: 'R', [field]: 'Gauge' }] },
      ]);

      expect(result.errors).toEqual([]);
      expect(result.summary).toMatchObject({ totalInserted: 1, totalSkipped: 1, totalErrored: 0 });
      expect(rows(gauge).map((r) => r.id)).toEqual(['old']);
      expect(rows('reading')[0]![field]).toBe('old');
    });

    it.each([['before', false], ['after', true]])('the insert without the owner loses its connection %s the row is stored: one row, no error', async (_w, stored) => {
      const create = d.driver.create;
      let lost = 0;
      d.driver.create = async (o: string, data: Row) => {
        if (o !== gauge || lost++ > 0) return create(o, data);
        if (stored) await create(o, data);
        throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
      };

      const { result, withoutOwner } = await load([{ object: gauge, records: [{ name: 'G' }] }]);

      expect(rows(gauge).map((r) => r.name)).toEqual(['G']);
      expect(result.summary).toMatchObject({ totalInserted: 1, totalErrored: 0 });
      expect(withoutOwner).toEqual([{ object: gauge, insertedIds: [rows(gauge)[0]!.id] }]);
      expect(lost).toBe(stored ? 1 : 2);
    });
  });

  it('a driver that answers a one-row batch with no row: the row is not inserted again', async () => {
    const bulkCreate = d.driver.bulkCreate;
    d.driver.bulkCreate = async (o: string, batch: Row[]) => { await bulkCreate(o, batch); return []; };

    const { result, reported } = await load([{ object: 'plain', records: [{ name: 'A' }] }]);

    expect(rows('plain')).toHaveLength(1);
    expect(result.errors).toHaveLength(1);
    expect(reported).toEqual([expect.stringContaining('returned 0 record(s) for 1 input row(s)')]);
  });

  it('an object that declares the owner in a unique index: every row lands once, its hooks run, and the owner is left to the second write', async () => {
    // A driver that writes a batch row by row, and keeps the rows before a refused one.
    d.driver.bulkCreate = async (o: string, batch: Row[]) => {
      const stored: Row[] = [];
      for (const row of batch) stored.push(await d.driver.create(o, row));
      return stored;
    };
    const hook = vi.fn();
    engine.registerHook('afterInsert', hook, { object: 'slot' });

    const { result, withoutOwner } = await load([{
      object: 'slot', externalId: 'sku', records: [{ name: 'P', sku: 'S-1' }, { name: 'P', sku: 'S-2' }, { name: 'Q', sku: 'S-3' }],
    }]);

    expect(result.summary).toMatchObject({ totalInserted: 3, totalErrored: 0 });
    expect(rows('slot').map((r) => [r.sku, r.owner_id ?? null, r.created_by])).toEqual(
      ['S-1', 'S-2', 'S-3'].map((sku) => [sku, null, 'usr_installer']));
    expect(hook).toHaveBeenCalledTimes(3);
    expect(withoutOwner).toEqual([{ object: 'slot', insertedIds: rows('slot').map((r) => r.id) }]);
  });

  it('a unique index that only the database has, with the owner in it, costs the row its owner, never the row', async () => {
    d.storeFor('pair').set('old', { id: 'old', name: 'P', sku: 'S-1', owner_id: 'usr_installer' });

    const { result } = await load([{ object: 'pair', externalId: 'sku', records: [{ name: 'P', sku: 'S-2' }] }]);

    expect(result.summary).toMatchObject({ totalInserted: 1, totalErrored: 0 });
    expect(rows('pair').map((r) => [r.sku, r.owner_id ?? null])).toEqual([['S-1', 'usr_installer'], ['S-2', null]]);
  });
});
