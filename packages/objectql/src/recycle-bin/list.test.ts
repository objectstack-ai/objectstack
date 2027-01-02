// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#30237 PR 5, ADR-0148 D5] The recycle bin's listing, through a real
 * `ObjectQL`: one object's entries, newest first, paged, scoped to the
 * caller's organization, for a caller whose effective permissions grant
 * `manageRecycleBin` on the object. Every other caller is refused `403`, and
 * so is every caller when no permission resolver answers: fail closed.
 *
 * Also the `object` option the REST doors pass to `restore` / `purge`: an
 * entry addressed under an object it does not belong to is not found.
 */

import { describe, it, expect, vi } from 'vitest';
import { RECYCLE_BIN_ENTRY_FIELDS } from '@objectstack/spec/data';
import { ObjectQL } from '../engine.js';

type Row = Record<string, unknown>;

/** A driver that keeps rows and honours `tenantId`, equality `where`, `orderBy`, `limit` and `offset`. */
function makeDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  let nextId = 0;
  const matches = (row: Row, where: any, options: any): boolean => {
    if (options?.tenantId !== undefined && 'organization_id' in row && row.organization_id !== options.tenantId) return false;
    for (const [k, v] of Object.entries(where ?? {})) {
      if (k.startsWith('$')) continue;
      if (v !== null && typeof v === 'object' && Array.isArray((v as any).$in)) {
        if (!(v as any).$in.includes(row[k])) return false;
        continue;
      }
      if ((row[k] ?? null) !== (v ?? null)) return false;
    }
    return true;
  };
  const driver: any = {
    name: 'primary',
    version: '0.0.0',
    supports: {},
    finds: [] as Array<{ object: string; ast: any }>,
    rowsOf: (o: string) => Array.from(storeFor(o).values()),
    seed(o: string, row: Row) { storeFor(o).set(String(row.id), { ...row }); },
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async syncSchema() {},
    async find(o: string, ast: any, options: any) {
      driver.finds.push({ object: o, ast });
      const rows = Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where, options));
      const order: Array<{ field: string; order?: string }> = ast?.orderBy ?? [];
      rows.sort((a, b) => {
        for (const { field, order: dir } of order) {
          const x = String(a[field]); const y = String(b[field]);
          if (x !== y) return (x < y ? -1 : 1) * (dir === 'desc' ? -1 : 1);
        }
        return 0;
      });
      const from = typeof ast?.offset === 'number' ? ast.offset : 0;
      const page = typeof ast?.limit === 'number' ? rows.slice(from, from + ast.limit) : rows.slice(from);
      return page.map((r) => ({ ...r }));
    },
    async findOne(o: string, ast: any, options: any) {
      for (const r of storeFor(o).values()) if (matches(r, ast?.where, options)) return { ...r };
      return null;
    },
    async create(o: string, data: Row) {
      nextId += 1;
      const id = (data.id as string) ?? `r_${nextId}`;
      const row = JSON.parse(JSON.stringify({ ...data, id }));
      storeFor(o).set(id, row);
      return { ...row };
    },
    async update(o: string, id: string, data: Row) {
      const s = storeFor(o);
      const up = { ...s.get(String(id)), ...data, id };
      s.set(String(id), up);
      return { ...up };
    },
    async delete(o: string, id: string, options: any) {
      const row = storeFor(o).get(String(id));
      if (!row || !matches(row, undefined, options)) return false;
      return storeFor(o).delete(String(id));
    },
    async count(o: string, ast: any, options: any) {
      driver.counts.push({ object: o, ast });
      return Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where, options)).length;
    },
    counts: [] as Array<{ object: string; ast: any }>,
    aggregates: [] as Array<{ object: string; ast: any }>,
    /** A GROUP BY over equality keys with `count` measures; `delete driver.aggregate` serves the `count` fallback. */
    async aggregate(o: string, ast: any, options: any) {
      driver.aggregates.push({ object: o, ast });
      const groups = new Map<string, Row>();
      for (const r of Array.from(storeFor(o).values()).filter((row) => matches(row, ast?.where, options))) {
        const keyRow: Row = {};
        for (const g of ast?.groupBy ?? []) keyRow[g] = r[g];
        const key = JSON.stringify(keyRow);
        const group = groups.get(key) ?? { ...keyRow };
        for (const a of ast?.aggregations ?? []) group[a.alias] = Number(group[a.alias] ?? 0) + 1;
        groups.set(key, group);
      }
      return Array.from(groups.values());
    },
  };
  return driver;
}

const text = (name: string) => ({ name, type: 'text' as const });
const bin = {
  name: 'sys_recycle_bin',
  label: 'Recycle Bin Entry',
  managedBy: 'engine-owned',
  fields: {
    ...RECYCLE_BIN_ENTRY_FIELDS,
    organization_id: { name: 'organization_id', type: 'lookup' as const, reference: 'sys_organization', deleteBehavior: 'cascade' },
  },
};
const account = { name: 'account', label: 'Account', fields: { id: text('id'), name: text('name'), organization_id: text('organization_id') } };
const contact = { name: 'contact', label: 'Contact', fields: { id: text('id'), name: text('name'), organization_id: text('organization_id') } };

async function makeEngine(options: { withBin?: boolean } = {}) {
  const engine = new ObjectQL();
  engine.setTenancyPostureProvider(() => 'isolated');
  const driver = makeDriver();
  engine.registerDriver(driver, true);
  await engine.init();
  const objects: any[] = [account, contact];
  if (options.withBin !== false) objects.push(bin);
  for (const o of objects) engine.registry.registerObject(o as any, '__test__');
  const dispatches: string[] = [];
  engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
    dispatches.push(`${opCtx.operation}:${opCtx.object}`);
    await next();
  });
  return { engine, driver, dispatches };
}

const ORG1 = { context: { userId: 'u_alice', tenantId: 'org_1' } } as const;
const SYSTEM = { context: { isSystem: true } } as const;
const MANAGER = { account: { allowRead: true, manageRecycleBin: true } };

function entry(id: string, object: string, recordId: string, deletedAt: string, organization = 'org_1'): Row {
  return {
    id,
    object_name: object,
    record_id: recordId,
    record_count: 1,
    snapshot: { rows: [{ object, id: recordId, values: { id: recordId, name: `n_${recordId}` } }], clearedReferences: [] },
    deleted_by: 'u_bob',
    deleted_at: deletedAt,
    retention_days: 30,
    purge_after: '2026-12-31T00:00:00.000Z',
    organization_id: organization,
  };
}

/** Three account entries and one contact entry in org_1, one account entry in org_2. */
function seed(driver: any) {
  driver.seed('sys_recycle_bin', entry('e1', 'account', 'a1', '2026-11-01T00:00:00.000Z'));
  driver.seed('sys_recycle_bin', entry('e2', 'account', 'a2', '2026-11-03T00:00:00.000Z'));
  driver.seed('sys_recycle_bin', entry('e3', 'account', 'a3', '2026-11-02T00:00:00.000Z'));
  driver.seed('sys_recycle_bin', entry('e4', 'contact', 'c1', '2026-11-04T00:00:00.000Z'));
  driver.seed('sys_recycle_bin', entry('e5', 'account', 'a5', '2026-11-05T00:00:00.000Z', 'org_2'));
}

describe('listRecycleBin(object) (#30237 PR 5)', () => {
  it("answers the object's entries in the caller's organization, newest first, each with its snapshot, and dispatches nothing", async () => {
    const { engine, driver, dispatches } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => MANAGER);

    const page = await engine.listRecycleBin('account', ORG1);

    expect(page.object).toBe('account');
    expect(page.hasMore).toBe(false);
    expect(page.entries.map((e) => e.id)).toEqual(['e2', 'e3', 'e1']);
    expect(page.entries[0]).toEqual({
      id: 'e2',
      object: 'account',
      recordId: 'a2',
      recordCount: 1,
      snapshot: { rows: [{ object: 'account', id: 'a2', values: { id: 'a2', name: 'n_a2' } }], clearedReferences: [] },
      deletedBy: 'u_bob',
      deletedAt: '2026-11-03T00:00:00.000Z',
      retentionDays: 30,
      purgeAfter: '2026-12-31T00:00:00.000Z',
    });
    expect(dispatches).toEqual([]);
  });

  it('pages by `limit` and `offset`, and says when more follow', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => MANAGER);

    const first = await engine.listRecycleBin('account', { ...ORG1, limit: 2 });
    expect(first.entries.map((e) => e.id)).toEqual(['e2', 'e3']);
    expect(first.hasMore).toBe(true);
    const second = await engine.listRecycleBin('account', { ...ORG1, limit: 2, offset: 2 });
    expect(second.entries.map((e) => e.id)).toEqual(['e1']);
    expect(second.hasMore).toBe(false);
  });

  it('lists for `modifyAllRecords`, which implies the manager bit', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => ({ account: { allowRead: true, modifyAllRecords: true } }));
    await expect(engine.listRecycleBin('account', ORG1)).resolves.toMatchObject({ entries: [{ id: 'e2' }, { id: 'e3' }, { id: 'e1' }] });
  });

  it('refuses, 403, when no permission resolver answers: it fails closed, and reads nothing', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);

    await expect(engine.listRecycleBin('account', ORG1)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED', status: 403, httpStatus: 403, object: 'account',
    });
    expect(driver.finds).toEqual([]);
  });

  it.each([
    ['allowRestoreOwnDeleted only', { account: { allowRead: true, allowRestoreOwnDeleted: true } }],
    ['allowDelete only', { account: { allowRead: true, allowDelete: true } }],
    ['manageRecycleBin without read', { account: { allowRead: false, manageRecycleBin: true } }],
    ['manageRecycleBin on another object only', { contact: { allowRead: true, manageRecycleBin: true } }],
  ])('refuses, 403, for %s', async (_label, permissions) => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => permissions);

    await expect(engine.listRecycleBin('account', ORG1)).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(driver.finds).toEqual([]);
  });

  it('refuses, 403, when the resolver throws: it fails closed', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => { throw new Error('grants store down'); });
    await expect(engine.listRecycleBin('account', ORG1)).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  });

  it('lists for a caller whose effective permissions manage the bin, the object\'s `requiredPermissions` applied', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    // The sets grant the bin; the object's own requiredPermissions refuse the read.
    engine.registerEffectiveObjectPermissionsResolver(async (_context, options) => (options?.grantsOnly ? MANAGER : { account: { allowRead: false } }));
    await expect(engine.listRecycleBin('account', ORG1)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED', status: 403, httpStatus: 403, object: 'account',
      message: 'Listing the recycle bin of this object needs the recycle-bin manager permission on it.',
    });
    expect(driver.finds).toEqual([]);

    // CONTROL: the same sets, and nothing refuses the read.
    engine.registerEffectiveObjectPermissionsResolver(async () => MANAGER);
    expect((await engine.listRecycleBin('account', ORG1)).entries.length).toBeGreaterThan(0);
  });

  it('lists for the system with no resolver asked', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    const resolver = vi.fn(async () => ({}));
    engine.registerEffectiveObjectPermissionsResolver(resolver);

    await expect(engine.listRecycleBin('account', SYSTEM)).resolves.toMatchObject({ object: 'account' });
    expect(resolver).not.toHaveBeenCalled();
  });

  it('answers no entry for a caller the tenant wall denies (no active organization)', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => MANAGER);

    await expect(engine.listRecycleBin('account', { context: { userId: 'u_alice' } }))
      .resolves.toEqual({ object: 'account', entries: [], hasMore: false });
    expect(driver.finds).toEqual([]);
  });

  it('answers no entry when the composition registers no bin', async () => {
    const { engine } = await makeEngine({ withBin: false });
    engine.registerEffectiveObjectPermissionsResolver(async () => MANAGER);
    await expect(engine.listRecycleBin('account', ORG1)).resolves.toEqual({ object: 'account', entries: [], hasMore: false });
  });

  it('refuses a platform object, 400, before any permission is asked', async () => {
    const { engine } = await makeEngine();
    const resolver = vi.fn(async () => MANAGER);
    engine.registerEffectiveObjectPermissionsResolver(resolver);
    await expect(engine.listRecycleBin('sys_user', ORG1)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400, param: 'object' });
    expect(resolver).not.toHaveBeenCalled();
  });

  it.each([
    ['limit', 0], ['limit', 201], ['limit', 1.5], ['limit', '10'], ['offset', -1], ['offset', 'x'],
  ])('refuses %s = %j, 400', async (param, value) => {
    const { engine } = await makeEngine();
    engine.registerEffectiveObjectPermissionsResolver(async () => MANAGER);
    await expect(engine.listRecycleBin('account', { ...ORG1, [param]: value } as any))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400, param });
  });
});

describe("restore / purge under an addressed object (the REST doors' `object` option)", () => {
  it('restore answers null, and dispatches nothing, for an entry of another object', async () => {
    const { engine, driver, dispatches } = await makeEngine();
    driver.seed('account', { id: 'a1', name: 'Acme', organization_id: 'org_1' });
    await engine.delete('account', { where: { id: 'a1' }, ...ORG1 });
    const entryId = String(driver.rowsOf('sys_recycle_bin')[0].id);
    dispatches.length = 0;

    await expect(engine.restore(entryId, { ...ORG1, object: 'contact' })).resolves.toBeNull();
    expect(dispatches).toEqual([]);
    expect(driver.rowsOf('sys_recycle_bin')).toHaveLength(1);

    await expect(engine.restore(entryId, { ...ORG1, object: 'account' })).resolves.toMatchObject({ entryId, recordId: 'a1' });
  });

  it('purge answers false, and dispatches nothing, for an entry of another object', async () => {
    const { engine, driver, dispatches } = await makeEngine();
    seed(driver);

    await expect(engine.purge('e1', { ...ORG1, object: 'contact' })).resolves.toBe(false);
    expect(dispatches).toEqual([]);
    expect(driver.rowsOf('sys_recycle_bin').map((e: Row) => e.id)).toContain('e1');

    await expect(engine.purge('e1', { ...ORG1, object: 'account' })).resolves.toBe(true);
    expect(dispatches).toEqual(['purge:account']);
  });
});

describe('delete(…, { onRecycleBinEntry }) tells the entry the delete wrote (#30237 PR 5)', () => {
  it('calls back with the entry id once the row is removed', async () => {
    const { engine, driver } = await makeEngine();
    driver.seed('account', { id: 'a1', name: 'Acme', organization_id: 'org_1' });
    const told: string[] = [];
    await engine.delete('account', { where: { id: 'a1' }, ...ORG1, onRecycleBinEntry: (id: string) => told.push(id) });
    const entries = driver.rowsOf('sys_recycle_bin');
    expect(entries).toHaveLength(1);
    expect(told).toEqual([String(entries[0].id)]);
  });

  it('does not call back when the delete writes no entry: permanent, no bin, or a platform object', async () => {
    const told: string[] = [];
    const onRecycleBinEntry = (id: string) => told.push(id);

    const permanent = await makeEngine();
    permanent.driver.seed('account', { id: 'a1', name: 'Acme', organization_id: 'org_1' });
    await permanent.engine.delete('account', { where: { id: 'a1' }, ...SYSTEM, permanent: true, onRecycleBinEntry });

    const noBin = await makeEngine({ withBin: false });
    noBin.driver.seed('account', { id: 'a1', name: 'Acme', organization_id: 'org_1' });
    await noBin.engine.delete('account', { where: { id: 'a1' }, ...ORG1, onRecycleBinEntry });

    expect(told).toEqual([]);
  });

  it.each<[boolean | number, string]>([
    [false, 'not found'],
    [0, 'kept'],
  ])('does not call back when the driver answers %j (%s): no deletion an undo could reverse', async (answer) => {
    const { engine, driver } = await makeEngine();
    driver.seed('account', { id: 'a1', name: 'Acme', organization_id: 'org_1' });
    const realDelete = driver.delete;
    driver.delete = async (o: string, id: string, options: any) => {
      if (o === 'account') return answer as any;
      return realDelete(o, id, options);
    };
    const told: string[] = [];
    await engine.delete('account', { where: { id: 'a1' }, ...ORG1, onRecycleBinEntry: (id: string) => told.push(id) })
      .catch(() => undefined);
    expect(told).toEqual([]);
  });

  it('does not call back when the removal fails, and the entry goes with it', async () => {
    const { engine, driver } = await makeEngine();
    driver.seed('account', { id: 'a1', name: 'Acme', organization_id: 'org_1' });
    const realDelete = driver.delete;
    driver.delete = async (o: string, id: string, options: any) => {
      if (o === 'account') throw new Error('store down');
      return realDelete(o, id, options);
    };
    const told: string[] = [];
    await expect(engine.delete('account', { where: { id: 'a1' }, ...ORG1, onRecycleBinEntry: (id: string) => told.push(id) }))
      .rejects.toThrow('store down');
    expect(told).toEqual([]);
    expect(driver.rowsOf('sys_recycle_bin')).toHaveLength(0);
  });
});

/**
 * [#39474] The overview across objects, within the ruling on #39409 item 1
 * (option A of analysis 7397866372): "only objects whose bin the admin
 * manages, unreadable objects omitted, field-level masking applied, no
 * purge-all". Masking is the REST door's (`recycle-bin-routes.test.ts`); the
 * absence of a purge-all door is pinned there too. Here: the object set is
 * built from the grant before any read, and every read names only that set.
 */
describe('listRecycleBinOverview() (#39474)', () => {
  /** Every `object_name` a bin read (find, aggregate or count) of this engine named. */
  const namedObjects = (driver: any): string[] => {
    const names = new Set<string>();
    for (const { ast } of [...driver.finds, ...driver.aggregates, ...driver.counts]) {
      const where = ast?.where?.object_name;
      for (const n of Array.isArray(where?.$in) ? where.$in : [where]) names.add(String(n));
    }
    return [...names].sort();
  };

  it("answers the managed objects' entries newest first with per-object counts, in the caller's organization, dispatching nothing", async () => {
    const { engine, driver, dispatches } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => ({
      account: { allowRead: true, manageRecycleBin: true },
      contact: { allowRead: true, modifyAllRecords: true },
    }));

    const page = await engine.listRecycleBinOverview(ORG1);

    expect(page.entries.map((e) => [e.id, e.object])).toEqual([['e4', 'contact'], ['e2', 'account'], ['e3', 'account'], ['e1', 'account']]);
    expect(page.counts).toEqual([{ object: 'account', count: 3 }, { object: 'contact', count: 1 }]);
    expect(page.hasMore).toBe(false);
    expect(page.entries[1]).toEqual({
      id: 'e2',
      object: 'account',
      recordId: 'a2',
      recordCount: 1,
      snapshot: { rows: [{ object: 'account', id: 'a2', values: { id: 'a2', name: 'n_a2' } }], clearedReferences: [] },
      deletedBy: 'u_bob',
      deletedAt: '2026-11-03T00:00:00.000Z',
      retentionDays: 30,
      purgeAfter: '2026-12-31T00:00:00.000Z',
    });
    expect(dispatches).toEqual([]);
    // One GROUP BY for the counts, one page read for the entries.
    expect(driver.aggregates).toHaveLength(1);
    expect(driver.finds).toHaveLength(1);
  });

  it('omits an object whose bin the caller does not manage: no entry, no count, and no read names it', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => ({
      account: { allowRead: true, manageRecycleBin: true },
      contact: { allowRead: true, allowDelete: true, allowRestoreOwnDeleted: true },
    }));

    const page = await engine.listRecycleBinOverview(ORG1);

    expect(page.entries.map((e) => e.object)).toEqual(['account', 'account', 'account']);
    expect(page.counts).toEqual([{ object: 'account', count: 3 }]);
    expect(namedObjects(driver)).toEqual(['account']);
  });

  it('omits an object the caller cannot read, though its manageRecycleBin bit is set', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => ({
      account: { allowRead: true, manageRecycleBin: true },
      contact: { allowRead: false, manageRecycleBin: true },
    }));

    const page = await engine.listRecycleBinOverview(ORG1);

    expect(page.counts).toEqual([{ object: 'account', count: 3 }]);
    expect(page.entries.some((e) => e.object === 'contact')).toBe(false);
    expect(namedObjects(driver)).toEqual(['account']);
  });

  it('omits an object whose `requiredPermissions` refuse the caller the read: no entry, no count, and no read names it', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    const granted = { account: { allowRead: true, manageRecycleBin: true }, contact: { allowRead: true, manageRecycleBin: true } };
    engine.registerEffectiveObjectPermissionsResolver(async (_context, options) => (options?.grantsOnly ? granted : { ...granted, contact: { allowRead: false } }));

    const page = await engine.listRecycleBinOverview(ORG1);

    expect(page.counts).toEqual([{ object: 'account', count: 3 }]);
    expect(page.entries.some((e) => e.object === 'contact')).toBe(false);
    const named = await engine.listRecycleBinOverview({ ...ORG1, object: 'contact' });
    expect(named).toEqual({ counts: [{ object: 'account', count: 3 }], entries: [], hasMore: false });
    expect(namedObjects(driver)).toEqual(['account']);
  });

  it("never reads another organization's entries: the counts and the page are both the caller's organization's", async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => MANAGER);

    const page = await engine.listRecycleBinOverview(ORG1);

    expect(page.entries.map((e) => e.id)).toEqual(['e2', 'e3', 'e1']);
    expect(page.counts).toEqual([{ object: 'account', count: 3 }]);
  });

  it('refuses, 403, when no permission resolver answers, and reads nothing: never everything', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);

    await expect(engine.listRecycleBinOverview(ORG1)).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403, httpStatus: 403 });
    expect([...driver.finds, ...driver.aggregates, ...driver.counts]).toEqual([]);
  });

  it('refuses, 403, when the resolver throws, and reads nothing', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => { throw new Error('grants store down'); });

    await expect(engine.listRecycleBinOverview(ORG1)).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect([...driver.finds, ...driver.aggregates, ...driver.counts]).toEqual([]);
  });

  it.each([
    ['an empty map', {}],
    ['grants without the manager bit', { account: { allowRead: true, allowDelete: true }, contact: { allowRead: true } }],
    ["a '*' wildcard entry, which the per-object listing does not read either", { '*': { allowRead: true, modifyAllRecords: true } }],
    ['a platform object', { sys_user: { allowRead: true, modifyAllRecords: true } }],
    ['a map that is not an object', null],
  ])('answers an empty overview, reading nothing, for %s', async (_label, permissions) => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => permissions);

    await expect(engine.listRecycleBinOverview(ORG1)).resolves.toEqual({ counts: [], entries: [], hasMore: false });
    expect([...driver.finds, ...driver.aggregates, ...driver.counts]).toEqual([]);
  });

  it('narrows by `admit`, which never widens: an object it refuses or throws on is left out of entries and counts', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => ({
      account: { allowRead: true, manageRecycleBin: true },
      contact: { allowRead: true, manageRecycleBin: true },
    }));

    const refused = await engine.listRecycleBinOverview({ ...ORG1, admit: (o) => o !== 'contact' });
    expect(refused.counts).toEqual([{ object: 'account', count: 3 }]);
    expect(refused.entries.every((e) => e.object === 'account')).toBe(true);

    const thrown = await engine.listRecycleBinOverview({ ...ORG1, admit: (o) => { if (o === 'account') throw new Error('x'); return true; } });
    expect(thrown.counts).toEqual([{ object: 'contact', count: 1 }]);
    expect(thrown.entries.map((e) => e.id)).toEqual(['e4']);

    const widened = await engine.listRecycleBinOverview({ ...ORG1, admit: () => true });
    expect(widened.counts.map((c) => c.object)).toEqual(['account', 'contact']);
    const admitted: string[] = [];
    engine.registerEffectiveObjectPermissionsResolver(async () => MANAGER);
    await engine.listRecycleBinOverview({ ...ORG1, admit: (o) => { admitted.push(o); return true; } });
    expect(admitted).toEqual(['account']);
  });

  it('answers an empty bin from the one count: `admit` is asked about nothing and no entries are read', async () => {
    const { engine, driver } = await makeEngine();
    // Another organization's entry: the caller's own bin is still empty.
    driver.seed('sys_recycle_bin', entry('e5', 'account', 'a5', '2026-11-05T00:00:00.000Z', 'org_2'));
    engine.registerEffectiveObjectPermissionsResolver(async () => ({
      account: { allowRead: true, manageRecycleBin: true },
      contact: { allowRead: true, manageRecycleBin: true },
    }));
    const admit = vi.fn(async () => true);

    for (const filter of [{}, { object: 'account' }]) {
      driver.aggregates.length = 0;
      await expect(engine.listRecycleBinOverview({ ...ORG1, ...filter, admit })).resolves.toEqual({ counts: [], entries: [], hasMore: false });
      expect(driver.aggregates).toHaveLength(1);
    }
    expect(admit).not.toHaveBeenCalled();
    expect(driver.finds).toEqual([]);
  });

  it('asks `admit` only about objects with entries, and never reads the entries of one it refuses', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => ({
      account: { allowRead: true, manageRecycleBin: true },
      contact: { allowRead: true, manageRecycleBin: true },
      invoice: { allowRead: true, manageRecycleBin: true },
    }));
    const admit = vi.fn(async (o: string) => o !== 'contact');

    const page = await engine.listRecycleBinOverview({ ...ORG1, admit });

    expect(admit.mock.calls).toEqual([['account'], ['contact']]);
    expect(page.counts).toEqual([{ object: 'account', count: 3 }]);
    expect(page.entries.map((e) => e.id)).toEqual(['e2', 'e3', 'e1']);
    expect(page.hasMore).toBe(false);
    expect(driver.finds.map((f: any) => f.ast.where)).toEqual([{ object_name: { $in: ['account'] } }]);

    // Naming the refused object answers its absence, not its entries.
    const named = await engine.listRecycleBinOverview({ ...ORG1, object: 'contact', admit });
    expect(named).toEqual({ counts: [{ object: 'account', count: 3 }], entries: [], hasMore: false });
    expect(driver.finds).toHaveLength(1);
  });

  it('narrows the entries, never the counts, by `object`; an object outside the set answers no entry', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => ({
      account: { allowRead: true, manageRecycleBin: true },
      contact: { allowRead: true, manageRecycleBin: true },
    }));

    const contact = await engine.listRecycleBinOverview({ ...ORG1, object: 'contact' });
    expect(contact.entries.map((e) => e.id)).toEqual(['e4']);
    expect(contact.counts).toEqual([{ object: 'account', count: 3 }, { object: 'contact', count: 1 }]);

    engine.registerEffectiveObjectPermissionsResolver(async () => MANAGER);
    driver.finds.length = 0;
    driver.aggregates.length = 0;
    const outside = await engine.listRecycleBinOverview({ ...ORG1, object: 'contact' });
    expect(outside).toEqual({ counts: [{ object: 'account', count: 3 }], entries: [], hasMore: false });
    expect(driver.finds).toEqual([]);
    expect(namedObjects(driver)).toEqual(['account']);
  });

  it('pages by `limit` and `offset` across objects, and says when more follow', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => ({
      account: { allowRead: true, manageRecycleBin: true },
      contact: { allowRead: true, manageRecycleBin: true },
    }));

    const first = await engine.listRecycleBinOverview({ ...ORG1, limit: 3 });
    expect(first.entries.map((e) => e.id)).toEqual(['e4', 'e2', 'e3']);
    expect(first.hasMore).toBe(true);
    const second = await engine.listRecycleBinOverview({ ...ORG1, limit: 3, offset: 3 });
    expect(second.entries.map((e) => e.id)).toEqual(['e1']);
    expect(second.hasMore).toBe(false);
  });

  it('counts with one `count` per object when the driver has no `aggregate`, naming only the set', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    delete driver.aggregate;
    engine.registerEffectiveObjectPermissionsResolver(async () => MANAGER);

    const page = await engine.listRecycleBinOverview(ORG1);

    expect(page.counts).toEqual([{ object: 'account', count: 3 }]);
    expect(driver.counts.map((c: any) => c.ast.where)).toEqual([{ object_name: 'account' }]);
  });

  it('serves the system every registered object the bin takes, with no resolver asked', async () => {
    const { engine, driver } = await makeEngine();
    seed(driver);
    const resolver = vi.fn(async () => ({}));
    engine.registerEffectiveObjectPermissionsResolver(resolver);

    const page = await engine.listRecycleBinOverview(SYSTEM);

    expect(resolver).not.toHaveBeenCalled();
    expect(namedObjects(driver)).toEqual(['account', 'contact']);
    expect(page.counts.map((c) => c.object)).toEqual(['account', 'contact']);
  });

  it('answers an empty overview for a caller the tenant wall denies, and when no bin is registered', async () => {
    const walled = await makeEngine();
    seed(walled.driver);
    walled.engine.registerEffectiveObjectPermissionsResolver(async () => MANAGER);
    await expect(walled.engine.listRecycleBinOverview({ context: { userId: 'u_alice' } }))
      .resolves.toEqual({ counts: [], entries: [], hasMore: false });
    expect([...walled.driver.finds, ...walled.driver.aggregates]).toEqual([]);

    const noBin = await makeEngine({ withBin: false });
    noBin.engine.registerEffectiveObjectPermissionsResolver(async () => MANAGER);
    await expect(noBin.engine.listRecycleBinOverview(ORG1)).resolves.toEqual({ counts: [], entries: [], hasMore: false });
  });

  it.each([
    ['limit', 0], ['limit', 201], ['offset', -1], ['object', ''], ['object', 7],
  ])('refuses %s = %j, 400, before any permission is asked', async (param, value) => {
    const { engine } = await makeEngine();
    const resolver = vi.fn(async () => MANAGER);
    engine.registerEffectiveObjectPermissionsResolver(resolver);
    await expect(engine.listRecycleBinOverview({ ...ORG1, [param]: value } as any))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400, param });
    expect(resolver).not.toHaveBeenCalled();
  });
});

describe('a listed entry carries the name its record had, though the name field is a formula (#48102)', () => {
  const employee = { name: 'employee', label: 'Employee', fields: { id: text('id'), name: text('name'), organization_id: text('organization_id') } };
  const bankAccount = {
    name: 'bank_account',
    label: 'Bank Account',
    nameField: 'title',
    fields: {
      id: text('id'),
      bank_name: text('bank_name'),
      employee: { name: 'employee', type: 'lookup' as const, reference: 'employee' },
      title: { name: 'title', type: 'formula' as const, returnType: 'text', expression: "record.employee.?name.orValue('')" },
      shout: { name: 'shout', type: 'formula' as const, returnType: 'text', expression: 'record.bank_name + "!"' },
      organization_id: text('organization_id'),
    },
  };
  const MANAGES = {
    bank_account: { allowRead: true, manageRecycleBin: true },
    account: { allowRead: true, manageRecycleBin: true },
  };
  /** An entry as a delete wrote it: stored values alone, so no `title`. */
  const bankEntry = (id: string, recordId: string, employeeId: string | null, deletedAt: string): Row => ({
    ...entry(id, 'bank_account', recordId, deletedAt),
    snapshot: {
      rows: [{ object: 'bank_account', id: recordId, values: { id: recordId, bank_name: 'First Bank', employee: employeeId } }],
      clearedReferences: [],
    },
  });

  async function seeded() {
    const made = await makeEngine();
    for (const o of [employee, bankAccount]) made.engine.registry.registerObject(o as any, '__test__');
    made.driver.seed('employee', { id: 'emp_1', name: 'Ada', organization_id: 'org_1' });
    made.driver.seed('employee', { id: 'emp_2', name: 'Grace', organization_id: 'org_1' });
    made.driver.seed('sys_recycle_bin', bankEntry('b1', 'ba_1', 'emp_1', '2026-11-02T00:00:00.000Z'));
    made.driver.seed('sys_recycle_bin', bankEntry('b2', 'ba_2', 'emp_2', '2026-11-01T00:00:00.000Z'));
    made.engine.registerEffectiveObjectPermissionsResolver(async () => MANAGES);
    return made;
  }
  const titles = (entries: readonly any[]) => entries.map((e) => e.snapshot?.rows[0]?.values.title);

  it('the listing tells two records apart that share every stored text, and leaves the stored entry as it is', async () => {
    const { engine, driver } = await seeded();
    const before = JSON.stringify(driver.rowsOf('sys_recycle_bin'));
    const { entries } = await engine.listRecycleBin('bank_account', ORG1);
    expect(titles(entries)).toEqual(['Ada', 'Grace']);
    // The name field alone: the object's other formulas are not computed.
    expect(entries[0].snapshot?.rows[0].values).not.toHaveProperty('shout');
    expect(JSON.stringify(driver.rowsOf('sys_recycle_bin'))).toBe(before);
  });

  it('the overview does too, and leaves an object named by a stored field as it is', async () => {
    const { engine, driver } = await seeded();
    driver.seed('sys_recycle_bin', entry('e1', 'account', 'a1', '2026-10-01T00:00:00.000Z'));
    const { entries } = await engine.listRecycleBinOverview(ORG1);
    expect(entries.map((e) => e.id)).toEqual(['b1', 'b2', 'e1']);
    expect(titles(entries)).toEqual(['Ada', 'Grace', undefined]);
    expect(entries[2].snapshot?.rows[0].values).toEqual({ id: 'a1', name: 'n_a1' });
  });

  it('reads the related records once however many entries the page holds, as the caller', async () => {
    const { engine, driver } = await seeded();
    for (let i = 3; i <= 42; i += 1) {
      driver.seed('employee', { id: `emp_${i}`, name: `Person ${i}`, organization_id: 'org_1' });
      driver.seed('sys_recycle_bin', bankEntry(`m${i}`, `ba_${i}`, `emp_${i}`, '2026-10-01T00:00:00.000Z'));
    }
    const contexts: unknown[] = [];
    engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      if (opCtx.object === 'employee') contexts.push(opCtx.context?.userId);
      await next();
    });
    /** Every read the store answered for a page of `limit`, and how many names it served. */
    const readsOf = async (limit: number) => {
      driver.finds.length = 0;
      const { entries } = await engine.listRecycleBin('bank_account', { ...ORG1, limit });
      return { reads: driver.finds.map((f: any) => f.object).sort(), names: new Set(titles(entries)).size };
    };
    const reads = ['employee', 'sys_recycle_bin'];
    expect(await readsOf(2)).toEqual({ reads, names: 2 });
    expect(await readsOf(42)).toEqual({ reads, names: 42 });
    expect(contexts).toEqual(['u_alice', 'u_alice']);
  });

  it('carries no name where the related record is gone or the caller may not read it', async () => {
    const { engine, driver } = await seeded();
    driver.seed('sys_recycle_bin', bankEntry('b3', 'ba_3', 'emp_gone', '2026-10-01T00:00:00.000Z'));
    expect(titles((await engine.listRecycleBin('bank_account', ORG1)).entries)).toEqual(['Ada', 'Grace', undefined]);

    engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      if (opCtx.object === 'employee' && !opCtx.context?.isSystem) throw Object.assign(new Error('denied'), { code: 'PERMISSION_DENIED', status: 403 });
      await next();
    });
    const { entries } = await engine.listRecycleBin('bank_account', ORG1);
    expect(titles(entries)).toEqual([undefined, undefined, undefined]);
    expect(JSON.stringify(entries)).not.toMatch(/Ada|Grace/);
  });

  it('lists an entry whose snapshot does not parse, beside the named ones', async () => {
    const { engine, driver } = await seeded();
    driver.seed('sys_recycle_bin', { ...bankEntry('b4', 'ba_4', 'emp_1', '2026-10-01T00:00:00.000Z'), snapshot: '{not json' });
    const { entries } = await engine.listRecycleBin('bank_account', ORG1);
    expect(titles(entries)).toEqual(['Ada', 'Grace', undefined]);
  });
});
