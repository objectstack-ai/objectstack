// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#30237, ADR-0148 D2] The recycle bin's restore, through a real `ObjectQL`:
 * an entry deleted through the engine's own delete is written back under its
 * original ids, master first, with no insert hook run; its cleared references
 * are re-linked while nothing has changed them; roll-ups recompute; one
 * `data.record.restored` is published per row; and the entry goes. The four
 * 409 refusals each write nothing and keep the entry.
 *
 * The driver keeps real rows and honours `options.tenantId` the way the SQL
 * driver does (`organization_id = :tenant`), and declares no transactions, so
 * the restore's own write-by-write undo is what keeps a failed restore from
 * leaving rows behind.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  RECYCLE_BIN_ENTRY_FIELDS,
  RECYCLE_BIN_RESTORE_REFUSAL_CODES,
  RECYCLE_BIN_RESTORE_REFUSAL_STATUS,
  RECORD_RESTORED_EVENT,
} from '@objectstack/spec/data';
import { ObjectQL } from '../engine.js';
import { DatasourceUnavailableError } from '../driver-connect-errors.js';
import { TREE_PARENT_MAX_DEPTH } from '../tree-parent-cycle.js';
import { relinkedValue } from './restore.js';

type Row = Record<string, unknown>;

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
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries(where)) {
      if (k === '$and') {
        if (!(v as unknown[]).every((w) => matches(row, w, undefined))) return false;
        continue;
      }
      if (k.startsWith('$')) continue;
      if (v && typeof v === 'object' && (v as any).$gt !== undefined) {
        if (!(String(row[k]) > String((v as any).$gt))) return false;
        continue;
      }
      if (v && typeof v === 'object' && Array.isArray((v as any).$in)) {
        if (!(v as any).$in.some((x: unknown) => String(x) === String(row[k]))) return false;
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
    /** When set, `create` of this object refuses as a store's unique constraint would. */
    refuseCreateOf: undefined as string | undefined,
    /** The error that refusal throws; unset, SQLite's single-column sentence on `contact.email`. */
    createRefusal: undefined as (() => unknown) | undefined,
    rowsOf: (o: string) => Array.from(storeFor(o).values()),
    rowOf: (o: string, id: string) => storeFor(o).get(id),
    seed(o: string, row: Row) { storeFor(o).set(String(row.id), { ...row }); },
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async syncSchema() {},
    async find(o: string, ast: any, options: any) {
      const rows = Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where, options));
      // The keyset walk's only order: ascending by one key.
      const by = ast?.orderBy?.[0]?.field;
      if (by) rows.sort((a, b) => (String(a[by]) < String(b[by]) ? -1 : String(a[by]) > String(b[by]) ? 1 : 0));
      const page = typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
      return page.map((r) => ({ ...r }));
    },
    async findOne(o: string, ast: any, options: any) {
      for (const r of storeFor(o).values()) if (matches(r, ast?.where, options)) return { ...r };
      return null;
    },
    async create(o: string, data: Row) {
      if (driver.refuseCreateOf === o) {
        if (driver.createRefusal) throw driver.createRefusal();
        const err: any = new Error('UNIQUE constraint failed: contact.email');
        err.code = 'SQLITE_CONSTRAINT_UNIQUE';
        throw err;
      }
      nextId += 1;
      const id = (data.id as string) ?? `r_${nextId}`;
      const row = JSON.parse(JSON.stringify({ ...data, id }));
      storeFor(o).set(id, row);
      return { ...row };
    },
    async update(o: string, id: string, data: Row) {
      const s = storeFor(o);
      const cur = s.get(String(id));
      if (!cur) throw new Error(`not found ${o}/${id}`);
      const up = { ...cur, ...data, id };
      s.set(String(id), up);
      return { ...up };
    },
    async delete(o: string, id: string, options: any) {
      const row = storeFor(o).get(String(id));
      if (!row || !matches(row, undefined, options)) return false;
      return storeFor(o).delete(String(id));
    },
    async count(o: string, ast: any, options: any) { return (await driver.find(o, ast, options)).length; },
  };
  return driver;
}

const text = (name: string) => ({ name, type: 'text' as const });

/** The bin, declared as `@objectstack/platform-objects` declares it. */
const bin = {
  name: 'sys_recycle_bin',
  label: 'Recycle Bin Entry',
  managedBy: 'engine-owned',
  fields: {
    ...RECYCLE_BIN_ENTRY_FIELDS,
    organization_id: { name: 'organization_id', type: 'lookup' as const, reference: 'sys_organization', deleteBehavior: 'cascade' },
  },
};
/** account ← contact (master_detail); account has a unique `code`. */
const account = {
  name: 'account',
  label: 'Account',
  fields: {
    id: text('id'),
    name: text('name'),
    code: { name: 'code', type: 'text' as const, unique: true },
    created_by: text('created_by'),
    created_at: text('created_at'),
    organization_id: text('organization_id'),
  },
};
const contact = {
  name: 'contact',
  label: 'Contact',
  fields: {
    id: text('id'),
    name: text('name'),
    account: { name: 'account', type: 'master_detail' as const, reference: 'account' },
    organization_id: text('organization_id'),
  },
};
/** contact ← task (master_detail): an account's grandchild. */
const task = {
  name: 'task',
  label: 'Task',
  fields: {
    id: text('id'),
    name: text('name'),
    contact: { name: 'contact', type: 'master_detail' as const, reference: 'contact' },
    organization_id: text('organization_id'),
  },
};
/** customer ← order (master_detail); account ← line → order: a line has two masters. */
const customer = { name: 'customer', label: 'Customer', fields: { id: text('id'), name: text('name'), organization_id: text('organization_id') } };
const order = {
  name: 'order',
  label: 'Order',
  fields: {
    id: text('id'),
    customer: { name: 'customer', type: 'master_detail' as const, reference: 'customer' },
    organization_id: text('organization_id'),
  },
};
const line = {
  name: 'line',
  label: 'Line',
  fields: {
    id: text('id'),
    account: { name: 'account', type: 'master_detail' as const, reference: 'account' },
    order: { name: 'order', type: 'master_detail' as const, reference: 'order' },
    organization_id: text('organization_id'),
  },
};
/** A live row pointing at an account by a single-valued and a multi-valued `set_null` lookup. */
const deal = {
  name: 'deal',
  label: 'Deal',
  fields: {
    id: text('id'),
    name: text('name'),
    primary_account: { name: 'primary_account', type: 'lookup' as const, reference: 'account', deleteBehavior: 'set_null' },
    accounts: { name: 'accounts', type: 'lookup' as const, reference: 'account', multiple: true, deleteBehavior: 'set_null' },
    organization_id: text('organization_id'),
  },
};

/** An organization-scoped unique field that declares a label, beside a second authored column. */
const invoice = {
  name: 'invoice',
  label: 'Invoice',
  fields: {
    id: text('id'),
    invoice_no: { name: 'invoice_no', type: 'text' as const, unique: 'organization' as const, label: 'Invoice Number' },
    series: text('series'),
    organization_id: text('organization_id'),
  },
};

/** A number each company's own system issues: unique per company (ADR-0120, note of 2026-12-27). */
const bill = {
  name: 'bill',
  label: 'Bill',
  fields: {
    id: text('id'),
    erp_ref: { name: 'erp_ref', type: 'text' as const, unique: 'company' as const },
    organization_id: text('organization_id'),
  },
};

/** A hierarchy: deleting an area clears the parent of the areas under it. */
const area = {
  name: 'area',
  label: 'Area',
  fields: {
    id: text('id'),
    name: text('name'),
    parent: { name: 'parent', type: 'tree' as const, label: 'Parent', deleteBehavior: 'set_null' },
    organization_id: text('organization_id'),
  },
};

/** A hierarchy whose delete takes the branches below with it. */
const branch = {
  ...area,
  name: 'branch',
  label: 'Branch',
  fields: { ...area.fields, parent: { ...area.fields.parent, deleteBehavior: 'cascade' } },
};
/** A hierarchy of details: a section sits under an account and under another section. */
const section = {
  ...area,
  name: 'section',
  label: 'Section',
  fields: { ...area.fields, account: { name: 'account', type: 'master_detail' as const, reference: 'account' } },
};

interface Dispatch { object: string; operation: string; hasAst: boolean; hasId: boolean }

async function makeEngine(options: { withBin?: boolean } = {}) {
  const engine = new ObjectQL();
  engine.setTenancyPostureProvider(() => 'isolated');
  const driver = makeDriver();
  engine.registerDriver(driver, true);
  await engine.init();
  const objects: any[] = [account, contact, task, customer, order, line, deal, invoice, bill, area, branch, section];
  if (options.withBin !== false) objects.push(bin);
  for (const o of objects) engine.registry.registerObject(o as any, '__test__');
  const dispatches: Dispatch[] = [];
  engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
    const id = opCtx.options?.where?.id;
    dispatches.push({
      object: opCtx.object,
      operation: opCtx.operation,
      hasAst: !!opCtx.ast,
      hasId: typeof id === 'string' || typeof id === 'number',
    });
    await next();
  });
  const published: Array<{ type: string; object: string; recordId: string; organizationId?: string }> = [];
  engine.setRealtimeService({
    publish: async (envelope: any) => {
      published.push({
        type: envelope.type,
        object: envelope.object,
        recordId: envelope.payload?.recordId,
        organizationId: envelope.payload?.organizationId,
      });
    },
  } as any);
  return { engine, driver, dispatches, published };
}

/**
 * A security layer that refuses `restore` for every caller but the system
 * (plugin-security answers it from `allowRestoreOwnDeleted` since #30237
 * PR 4; this stands in for a caller that holds no such grant).
 */
function refuseNonSystemRestore(engine: ObjectQL) {
  engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
    if (opCtx.operation === 'restore' && opCtx.context?.isSystem !== true) {
      const err: any = new Error(`[Security] Access denied: restore on '${opCtx.object}'`);
      err.code = 'PERMISSION_DENIED';
      err.status = 403;
      throw err;
    }
    await next();
  });
}

const ORG1_USER = { context: { userId: 'u_alice', tenantId: 'org_1' } } as const;
const ORG2_USER = { context: { userId: 'u_bob', tenantId: 'org_2' } } as const;
const SYSTEM = { context: { isSystem: true } } as const;
const entriesOf = (driver: any) => driver.rowsOf('sys_recycle_bin') as Row[];
const entryOf = (driver: any, record: string) => entriesOf(driver).find((e) => e.record_id === record)!;

const ACME = { id: 'acc1', name: 'Acme', code: 'ACME', created_by: 'u_carol', created_at: '2026-01-02T03:04:05.000Z', organization_id: 'org_1' };

/** Seed Acme with two contacts and delete it, so one entry holds all three rows. */
async function deleteAcme(engine: ObjectQL, driver: any) {
  driver.seed('account', ACME);
  driver.seed('contact', { id: 'c1', name: 'Ann', account: 'acc1', organization_id: 'org_1' });
  driver.seed('contact', { id: 'c2', name: 'Ben', account: 'acc1', organization_id: 'org_1' });
  await engine.delete('account', { where: { id: 'acc1' }, ...ORG1_USER });
  return entryOf(driver, 'acc1').id as string;
}

describe('restore(entryId)', () => {
  it('writes the entry back under its original ids, master first, as one `restore` dispatch, and removes the entry', async () => {
    const { engine, driver, dispatches } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    expect(driver.rowsOf('account')).toHaveLength(0);
    expect(driver.rowsOf('contact')).toHaveLength(0);
    dispatches.length = 0;

    const result = await engine.restore(entryId, ORG1_USER);

    expect(result).toEqual({
      entryId,
      object: 'account',
      recordId: 'acc1',
      rows: [{ object: 'account', id: 'acc1' }, { object: 'contact', id: 'c1' }, { object: 'contact', id: 'c2' }],
      relinked: 0,
    });
    expect(driver.rowOf('account', 'acc1')).toEqual(ACME);
    expect(driver.rowOf('contact', 'c1')).toMatchObject({ name: 'Ann', account: 'acc1' });
    expect(driver.rowOf('contact', 'c2')).toMatchObject({ name: 'Ben', account: 'acc1' });
    expect(entriesOf(driver)).toHaveLength(0);
    expect(dispatches).toEqual([{ object: 'account', operation: 'restore', hasAst: false, hasId: false }]);
  });

  it('keeps `created_by` / `created_at` as the snapshot holds them', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    await engine.restore(entryId, SYSTEM);
    expect(driver.rowOf('account', 'acc1')).toMatchObject({ created_by: 'u_carol', created_at: '2026-01-02T03:04:05.000Z' });
  });

  it('runs no insert hook: a restore is not a create', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    const fired: string[] = [];
    for (const event of ['beforeInsert', 'afterInsert']) {
      engine.registerHook(event, async (ctx: any) => { fired.push(`${event}:${ctx.object}`); }, { object: ['account', 'contact'] });
    }

    await engine.restore(entryId, ORG1_USER);

    expect(driver.rowsOf('account')).toHaveLength(1);
    expect(fired).toEqual([]);
  });

  it('publishes one `data.record.restored` per row, master first, and no create event', async () => {
    const { engine, driver, published } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    published.length = 0;

    await engine.restore(entryId, ORG1_USER);

    expect(RECORD_RESTORED_EVENT).toBe('data.record.restored');
    expect(published).toEqual([
      { type: RECORD_RESTORED_EVENT, object: 'account', recordId: 'acc1', organizationId: 'org_1' },
      { type: RECORD_RESTORED_EVENT, object: 'contact', recordId: 'c1', organizationId: 'org_1' },
      { type: RECORD_RESTORED_EVENT, object: 'contact', recordId: 'c2', organizationId: 'org_1' },
    ]);
  });

  it('recomputes roll-ups from the rows that are back, one call per object', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    const recompute = vi.spyOn(engine as any, 'recomputeSummaries');

    await engine.restore(entryId, ORG1_USER);

    expect(recompute.mock.calls.map((c) => [c[0], (c[1] as Row[]).map((r) => r.id), c[2]])).toEqual([
      ['account', ['acc1'], null],
      ['contact', ['c1', 'c2'], null],
    ]);
  });

  it("answers null for another organization's entry, and leaves it", async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    await expect(engine.restore(entryId, ORG2_USER)).resolves.toBeNull();
    expect(entriesOf(driver)).toHaveLength(1);
    expect(driver.rowsOf('account')).toHaveLength(0);
  });

  it('answers null for an id no entry has, and when the composition registers no bin', async () => {
    const withBin = await makeEngine();
    await expect(withBin.engine.restore('no_such_entry', ORG1_USER)).resolves.toBeNull();

    const noBin = await makeEngine({ withBin: false });
    await expect(noBin.engine.restore('no_such_entry', ORG1_USER)).resolves.toBeNull();
    expect(noBin.dispatches).toEqual([]);
  });

  it.each([[''], [null], [{ id: 'x' }]])('refuses %j as the entry id, 400', async (entryId) => {
    const { engine, dispatches } = await makeEngine();
    await expect(engine.restore(entryId as any, ORG1_USER)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400, param: 'entryId' });
    expect(dispatches).toEqual([]);
  });

  it('restores nothing where the security layer refuses `restore`; the system restores', async () => {
    const { engine, driver } = await makeEngine();
    refuseNonSystemRestore(engine);
    const entryId = await deleteAcme(engine, driver);

    await expect(engine.restore(entryId, ORG1_USER)).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(driver.rowsOf('account')).toHaveLength(0);
    expect(entriesOf(driver)).toHaveLength(1);

    await expect(engine.restore(entryId, SYSTEM)).resolves.toMatchObject({ recordId: 'acc1' });
    expect(driver.rowsOf('account')).toHaveLength(1);
    expect(entriesOf(driver)).toHaveLength(0);
  });
});

/** A second member of org_1, who did not delete Acme. */
const ORG1_OTHER = { context: { userId: 'u_dave', tenantId: 'org_1' } } as const;

describe("restoring another caller's entry (#30237 PR 4, Q5 = A)", () => {
  it("refuses another member's entry, 403, when no permission resolver answers: it fails closed", async () => {
    const { engine, driver, dispatches } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    dispatches.length = 0;

    await expect(engine.restore(entryId, ORG1_OTHER)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED', status: 403, httpStatus: 403, object: 'account', entryId,
    });
    expect(driver.rowsOf('account')).toHaveLength(0);
    expect(entriesOf(driver)).toHaveLength(1);
  });

  it("restores another member's entry for a caller holding `manageRecycleBin` on the object", async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => ({ account: { allowRead: true, manageRecycleBin: true } }));

    await expect(engine.restore(entryId, ORG1_OTHER)).resolves.toMatchObject({ recordId: 'acc1' });
    expect(driver.rowsOf('account')).toHaveLength(1);
    expect(entriesOf(driver)).toHaveLength(0);
  });

  it('restores it for `modifyAllRecords`, which implies the manager bit', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => ({ account: { allowRead: true, modifyAllRecords: true } }));
    await expect(engine.restore(entryId, ORG1_OTHER)).resolves.toMatchObject({ recordId: 'acc1' });
  });

  it.each([
    ['allowRestoreOwnDeleted only', { allowRead: true, allowRestoreOwnDeleted: true }],
    ['allowDelete only', { allowRead: true, allowDelete: true }],
    ['manageRecycleBin without read', { allowRead: false, manageRecycleBin: true }],
  ])("refuses another member's entry for %s, 403", async (_label, permission) => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => ({ account: permission }));

    await expect(engine.restore(entryId, ORG1_OTHER)).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(entriesOf(driver)).toHaveLength(1);
  });

  it("refuses when the manager bit is held on another object only", async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => ({ contact: { allowRead: true, manageRecycleBin: true } }));
    await expect(engine.restore(entryId, ORG1_OTHER)).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  });

  it('refuses, 403, when the resolver throws: it fails closed', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    engine.registerEffectiveObjectPermissionsResolver(async () => { throw new Error('grants store down'); });

    await expect(engine.restore(entryId, ORG1_OTHER)).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(entriesOf(driver)).toHaveLength(1);
  });

  it('reads what the permission sets grant for an entry someone else deleted: the object gate asks `requiredPermissions`', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    const resolver = vi.fn(async (_context: unknown, options?: { readonly grantsOnly?: boolean }) =>
      ({ account: { allowRead: options?.grantsOnly === true, manageRecycleBin: true } }));
    engine.registerEffectiveObjectPermissionsResolver(resolver);

    await expect(engine.restore(entryId, ORG1_OTHER)).resolves.toMatchObject({ recordId: 'acc1' });
    expect(resolver.mock.calls.map(([, options]) => options)).toEqual([{ grantsOnly: true }]);
  });

  it('restores the deleter\'s own entry with no resolver and no grant asked', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    const resolver = vi.fn(async () => ({}));
    engine.registerEffectiveObjectPermissionsResolver(resolver);

    await expect(engine.restore(entryId, ORG1_USER)).resolves.toMatchObject({ recordId: 'acc1' });
    expect(resolver).not.toHaveBeenCalled();
  });

  it('answers null for a caller the tenant wall denies (no active organization), and leaves the entry', async () => {
    const { engine, driver, dispatches } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    dispatches.length = 0;

    await expect(engine.restore(entryId, { context: { userId: 'u_alice' } })).resolves.toBeNull();
    expect(dispatches).toEqual([]);
    expect(entriesOf(driver)).toHaveLength(1);
    expect(driver.rowsOf('account')).toHaveLength(0);
  });

  it('answers null when the security layer recorded a deny verdict on the dispatch', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      if (opCtx.operation === 'restore') opCtx.tenantLayer0Verdict = { kind: 'deny' };
      await next();
    });

    await expect(engine.restore(entryId, ORG1_USER)).resolves.toBeNull();
    expect(entriesOf(driver)).toHaveLength(1);
    expect(driver.rowsOf('account')).toHaveLength(0);
  });
});

describe('re-linking the references the delete cleared (ADR-0148 D2)', () => {
  /**
   * Acme deleted while a deal points at it. The single-valued clear is the
   * engine's own; the multi-valued one is written into the entry and the row
   * by hand, the shape the cascade records (`remainderAfterMemberRemoval`), so
   * this suite does not depend on how this double answers a multi-valued probe.
   */
  async function deleteReferencedAcme() {
    const made = await makeEngine();
    const { engine, driver } = made;
    driver.seed('account', ACME);
    driver.seed('account', { id: 'acc2', name: 'Beta', code: 'BETA', organization_id: 'org_1' });
    driver.seed('deal', { id: 'd1', name: 'One', primary_account: 'acc1', accounts: ['acc2'], organization_id: 'org_1' });
    await engine.delete('account', { where: { id: 'acc1' }, ...ORG1_USER });
    expect(driver.rowOf('deal', 'd1')).toMatchObject({ primary_account: null, accounts: ['acc2'] });
    const entry = entryOf(driver, 'acc1');
    const snapshot = entry.snapshot as { clearedReferences: unknown[] };
    expect(snapshot.clearedReferences).toEqual([{ object: 'deal', id: 'd1', field: 'primary_account', value: 'acc1' }]);
    snapshot.clearedReferences.push({ object: 'deal', id: 'd1', field: 'accounts', value: 'acc1' });
    return { ...made, entryId: entry.id as string };
  }

  it('re-links both arities while nothing has changed them since', async () => {
    const { engine, driver, entryId } = await deleteReferencedAcme();
    const result = await engine.restore(entryId, ORG1_USER);
    expect(result?.relinked).toBe(2);
    expect(driver.rowOf('deal', 'd1')).toMatchObject({ primary_account: 'acc1', accounts: ['acc2', 'acc1'] });
  });

  it('leaves a single-valued reference somebody pointed elsewhere since where they put it', async () => {
    const { engine, driver, entryId } = await deleteReferencedAcme();
    await engine.update('deal', { id: 'd1', primary_account: 'acc2' }, ORG1_USER as any);

    const result = await engine.restore(entryId, ORG1_USER);

    // The multi-valued field no longer holds the member, so it is re-linked;
    // the single-valued one holds another value, so it stays.
    expect(result?.relinked).toBe(1);
    expect(driver.rowOf('deal', 'd1')).toMatchObject({ primary_account: 'acc2', accounts: ['acc2', 'acc1'] });
  });

  it('skips a referencing row that is gone', async () => {
    const { engine, driver, entryId } = await deleteReferencedAcme();
    await engine.delete('deal', { where: { id: 'd1' }, permanent: true, ...ORG1_USER });
    await expect(engine.restore(entryId, ORG1_USER)).resolves.toMatchObject({ relinked: 0 });
    expect(driver.rowOf('account', 'acc1')).toBeDefined();
  });

  it.each([
    ['single, empty', { type: 'lookup' }, null, 'a', 'a'],
    ['single, held', { type: 'lookup' }, 'b', 'a', undefined],
    ['multi, member gone', { type: 'lookup', multiple: true }, ['b'], 'a', ['b', 'a']],
    ['multi, empty', { type: 'lookup', multiple: true }, null, 'a', ['a']],
    ['multi, member held', { type: 'lookup', multiple: true }, ['a', 'b'], 'a', undefined],
  ])('relinkedValue: %s', (_label, field, current, value, expected) => {
    expect(relinkedValue(field, current, value)).toEqual(expected);
  });
});

/** A link a restore puts back on another record follows the rule every write of a reference follows. */
describe('re-linking a reference to a record the restorer can, or cannot, read', () => {
  /** One object that points at itself both ways, so the two answers differ in nothing but the field. */
  const zone = {
    name: 'zone',
    label: 'Zone',
    fields: {
      id: text('id'),
      name: text('name'),
      parent: { name: 'parent', type: 'tree' as const, deleteBehavior: 'set_null' },
      related: { name: 'related', type: 'lookup' as const, reference: 'zone', deleteBehavior: 'set_null' },
      organization_id: text('organization_id'),
    },
  };

  /** `z1` sits under `top` and is deleted while `child` points at it by `field`; the restorer reads all but `hidden`. */
  async function deleteReferenced(field: 'parent' | 'related', hidden: string[]) {
    const made = await makeEngine();
    const { engine, driver } = made;
    engine.registry.registerObject(zone as any, '__test__');
    driver.seed('zone', { id: 'top', name: 'Top', parent: null, related: null, organization_id: 'org_1' });
    driver.seed('zone', { id: 'z1', name: 'One', parent: 'top', related: null, organization_id: 'org_1' });
    driver.seed('zone', { id: 'child', name: 'Child', parent: null, related: null, [field]: 'z1', organization_id: 'org_1' });
    await engine.delete('zone', { where: { id: 'z1' }, ...ORG1_USER });
    expect(driver.rowOf('zone', 'child')[field]).toBeNull();
    engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      await next();
      if (opCtx.object === 'zone' && opCtx.operation === 'find' && opCtx.context?.isSystem !== true) {
        opCtx.result = opCtx.result.filter((r: Row) => !hidden.includes(String(r.id)));
      }
    });
    return { ...made, entryId: entryOf(driver, 'z1').id as string };
  }

  it('a restorer who cannot read it: a `tree` and a `lookup` answer alike, the entry stays whole and nothing is written', async () => {
    const answers: unknown[] = [];
    for (const field of ['parent', 'related'] as const) {
      const { engine, driver, published, entryId } = await deleteReferenced(field, ['z1']);
      const before = structuredClone([driver.rowsOf('zone'), entriesOf(driver)]);
      published.length = 0;

      const error: any = await engine.restore(entryId, ORG1_USER).then(() => undefined, (e: unknown) => e);

      expect(error).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field, code: 'reference_not_found' }] });
      expect([driver.rowsOf('zone'), entriesOf(driver)]).toEqual(before);
      expect(published.filter((e) => e.type === RECORD_RESTORED_EVENT)).toEqual([]);
      answers.push(JSON.parse(JSON.stringify({ name: error.name, status: error.status, code: error.code, message: error.message, fields: error.fields })
        .replaceAll(`"${field}"`, '"<field>"').replaceAll(`${field}:`, '<field>:')));
    }
    expect(answers[0]).toEqual(answers[1]);
  });

  it.each(['parent', 'related'] as const)('a restorer who can read it: `%s` is re-linked', async (field) => {
    const { engine, driver, entryId } = await deleteReferenced(field, []);
    await expect(engine.restore(entryId, ORG1_USER)).resolves.toMatchObject({ relinked: 1 });
    expect(driver.rowOf('zone', 'child')).toMatchObject({ [field]: 'z1' });
    expect(entriesOf(driver)).toEqual([]);
  });

  it('a restored record keeps the parent it had, whether the restorer can read that parent or not', async () => {
    for (const hidden of [[], ['top']]) {
      const { engine, driver, entryId } = await deleteReferenced('parent', hidden);
      await engine.restore(entryId, ORG1_USER);
      expect(driver.rowOf('zone', 'z1')).toMatchObject({ parent: 'top' });
    }
  });
});

describe('re-linking a READ-ONLY reference the delete cleared (ADR-0148 D2)', () => {
  /**
   * A stamp a system writes: a `readonly` `set_null` lookup. The delete's
   * clear and the restore's re-link both run under the CALLER's context, so
   * both reach the static read-only strip; both are the engine's referential
   * write and ride its module-private channel, never `isSystem` and never the
   * `__referentialFieldClear` context marker.
   */
  const stampedDeal = {
    name: 'stamped_deal',
    label: 'Stamped deal',
    fields: {
      id: text('id'),
      stamped_account: { name: 'stamped_account', type: 'lookup' as const, reference: 'account', deleteBehavior: 'set_null', readonly: true },
      organization_id: text('organization_id'),
    },
  };
  const isDropLine = (args: unknown[]) => /DROPPED|read-only \(readonlyWhen\)/.test(String(args[0]));

  async function deleteStampedAcme() {
    const made = await makeEngine();
    const { engine, driver } = made;
    engine.registry.registerObject(stampedDeal as any, '__test__');
    const warn = vi.spyOn((engine as any).logger, 'warn');
    driver.seed('account', ACME);
    driver.seed('stamped_deal', { id: 'sd1', stamped_account: 'acc1', organization_id: 'org_1' });
    await engine.delete('account', { where: { id: 'acc1' }, ...ORG1_USER });
    expect(driver.rowOf('stamped_deal', 'sd1')?.stamped_account, 'the delete cleared the read-only stamp').toBeNull();
    return { ...made, warn, entryId: entryOf(driver, 'acc1').id as string };
  }

  it('the reference holds the restored id again, counted once, with no drop line', async () => {
    const { engine, driver, warn, entryId } = await deleteStampedAcme();

    const result = await engine.restore(entryId, ORG1_USER);

    expect(result?.relinked).toBe(1);
    expect(driver.rowOf('stamped_deal', 'sd1')?.stamped_account).toBe('acc1');
    expect(warn.mock.calls.filter(isDropLine), 'neither the clear nor the re-link is a forged caller write').toEqual([]);
  });

  it('a re-link that does not land is not counted', async () => {
    const { engine, driver, entryId } = await deleteStampedAcme();
    // A holder hook that keeps the stamp empty: the re-link's update answers
    // success, and the row does not hold the id.
    engine.on('beforeUpdate', 'stamped_deal', async (ctx: any) => { ctx.input.data.stamped_account = null; });

    const result = await engine.restore(entryId, ORG1_USER);

    expect(driver.rowOf('stamped_deal', 'sd1')?.stamped_account).toBeNull();
    expect(result?.relinked, 'relinked counts what the row holds, not what was asked').toBe(0);
  });

  it("a caller update carrying the option's shape through the normal door is still stripped", async () => {
    const { engine, driver, warn } = await deleteStampedAcme();
    driver.seed('account', { id: 'acc9', name: 'Other', code: 'OTHER', organization_id: 'org_1' });
    warn.mockClear();
    const shape = { object: 'stamped_deal', id: 'sd1', field: 'stamped_account' };

    await engine.update('stamped_deal', { id: 'sd1', stamped_account: 'acc9' }, {
      context: { ...ORG1_USER.context, __referentialFieldClear: true },
      [Symbol('objectql.referentialClear')]: shape,
      [Symbol.for('objectql.referentialClear')]: shape,
    } as any);

    expect(driver.rowOf('stamped_deal', 'sd1')?.stamped_account, 'no look-alike key opens the channel').toBeNull();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("'stamped_account'") && String(c[0]).includes('DROPPED'))).toHaveLength(1);
  });
});

/**
 * [#48491] The holder's hooks are told that a write is the restore putting a
 * reference back, by the declared `HookContext.referentialFieldRestore`: the
 * re-link runs as the restorer, so nothing else separates it from a hand edit.
 */
describe('a re-link is marked for the hooks of the record that holds the reference (`referentialFieldRestore`)', () => {
  const markOf = (ctx: any) => ({
    event: ctx.event, id: ctx.input.id, user: ctx.session?.userId,
    clear: 'referentialFieldClear' in ctx ? ctx.referentialFieldClear : 'absent',
    restore: 'referentialFieldRestore' in ctx ? ctx.referentialFieldRestore : 'absent',
  });
  const both = (id: string, clear: unknown, restore: unknown) =>
    ['beforeUpdate', 'afterUpdate'].map((event) => ({ event, id, user: 'u_alice', clear, restore }));

  /** Acme deleted while deals name it, and every update dispatch on `deal` recorded from there on. */
  async function deleteNamedAcme(deals: Row[]) {
    const made = await makeEngine();
    const { engine, driver } = made;
    driver.seed('account', ACME);
    for (const d of deals) driver.seed('deal', { name: 'Deal', primary_account: null, accounts: null, organization_id: 'org_1', ...d });
    const seen: ReturnType<typeof markOf>[] = [];
    for (const event of ['beforeUpdate', 'afterUpdate'] as const) {
      engine.on(event, 'deal', async (ctx: any) => { seen.push(markOf(ctx)); });
    }
    await engine.delete('account', { where: { id: 'acc1' }, ...ORG1_USER });
    return { ...made, seen, entryId: entryOf(driver, 'acc1').id as string };
  }

  it.each([
    ['single-valued', { primary_account: 'acc1' }],
    ['multi-valued', { accounts: ['acc1', 'acc2'] }],
  ])('a %s lookup: the clear and the re-link each carry their own key, in both phases', async (_kind, link) => {
    const { engine, driver, seen, entryId } = await deleteNamedAcme([{ id: 'd1', ...link }]);
    expect(seen.splice(0)).toEqual(both('d1', true, 'absent'));

    await expect(engine.restore(entryId, ORG1_USER)).resolves.toMatchObject({ relinked: 1 });

    expect(seen).toEqual(both('d1', 'absent', true));
    expect(driver.rowOf('deal', 'd1')).not.toMatchObject({ primary_account: null, accounts: null });
  });

  it('a freeze that yields to both keys lets the restore through and still refuses the same edit by hand', async () => {
    const { engine, driver, entryId } = await deleteNamedAcme([{ id: 'd1', primary_account: 'acc1' }]);
    engine.on('beforeUpdate', 'deal', async (ctx: any) => {
      if (ctx.referentialFieldClear === true || ctx.referentialFieldRestore === true) return;
      throw Object.assign(new Error('The deal is settled.'), { code: 'RECORD_LOCKED', status: 409 });
    });
    const byHand = () => engine.update('deal', { id: 'd1', primary_account: 'acc1' }, ORG1_USER);

    await expect(byHand()).rejects.toMatchObject({ code: 'RECORD_LOCKED', status: 409 });
    await engine.restore(entryId, ORG1_USER);

    expect(driver.rowOf('account', 'acc1')).toBeDefined();
    expect(driver.rowOf('deal', 'd1')?.primary_account).toBe('acc1');
    await expect(byHand()).rejects.toMatchObject({ code: 'RECORD_LOCKED', status: 409 });
  });

  it('the undo of a re-link carries it too', async () => {
    const { engine, driver, seen, entryId } = await deleteNamedAcme([
      { id: 'd1', primary_account: 'acc1' }, { id: 'd2', primary_account: 'acc1' },
    ]);
    seen.length = 0;
    engine.on('beforeUpdate', 'deal', async (ctx: any) => {
      if (ctx.input.id === 'd2') throw Object.assign(new Error('no'), { code: 'RECORD_LOCKED', status: 409 });
    });

    await expect(engine.restore(entryId, ORG1_USER)).rejects.toMatchObject({ code: 'RECORD_LOCKED', status: 409 });

    expect(seen.filter((s) => s.id === 'd1')).toEqual([...both('d1', 'absent', true), ...both('d1', 'absent', true)]);
    expect(driver.rowOf('deal', 'd1')?.primary_account).toBeNull();
  });

  it('neither a write a hook makes through ctx.api during the re-link, nor a caller naming the key, carries it', async () => {
    const { engine, seen, entryId } = await deleteNamedAcme([{ id: 'd1', primary_account: 'acc1' }, { id: 'd2' }]);
    seen.length = 0;
    engine.on('afterUpdate', 'deal', async (ctx: any) => {
      if (ctx.input.id === 'd1') await ctx.api.object('deal').update({ id: 'd2', name: 'Touched' });
    });

    await engine.restore(entryId, ORG1_USER);
    expect(seen.filter((s) => s.id === 'd2')).toEqual(both('d2', 'absent', 'absent'));

    seen.length = 0;
    const named = { referentialFieldRestore: true, kind: 'relink', object: 'deal', id: 'd2', field: 'primary_account' };
    await engine.update('deal', { id: 'd2', primary_account: 'acc1' }, {
      context: { ...ORG1_USER.context, referentialFieldRestore: true },
      [Symbol.for('objectql.referentialClear')]: named,
    } as any);
    expect(seen).toEqual(both('d2', 'absent', 'absent'));
  });
});

describe('the refusals (409, ADR-0148 D2): nothing is written and the entry stays', () => {
  it('RESTORE_PACKAGE_UNINSTALLED: an object of the entry is no longer registered', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    engine.registry.unregisterObject('contact', { force: true });

    await expect(engine.restore(entryId, ORG1_USER)).rejects.toMatchObject({
      code: 'RESTORE_PACKAGE_UNINSTALLED', status: 409, object: 'contact', entryId,
    });
    expect(driver.rowsOf('account')).toHaveLength(0);
    expect(entriesOf(driver)).toHaveLength(1);
  });

  it('RESTORE_PARENT_PURGED: a detail whose master was deleted for good', async () => {
    const { engine, driver } = await makeEngine();
    driver.seed('account', ACME);
    driver.seed('contact', { id: 'c1', name: 'Ann', account: 'acc1', organization_id: 'org_1' });
    await engine.delete('contact', { where: { id: 'c1' }, ...ORG1_USER });
    await engine.delete('account', { where: { id: 'acc1' }, permanent: true, ...ORG1_USER });
    const entryId = entryOf(driver, 'c1').id as string;

    await expect(engine.restore(entryId, ORG1_USER)).rejects.toMatchObject({
      code: 'RESTORE_PARENT_PURGED', status: 409, object: 'contact', recordId: 'c1', field: 'account',
      parentObject: 'account', parentId: 'acc1',
    });
    await expect(engine.restore(entryId, ORG1_USER)).rejects.not.toHaveProperty('parentEntryId');
    expect(driver.rowsOf('contact')).toHaveLength(0);
    expect(entriesOf(driver)).toHaveLength(1);
  });

  it('RESTORE_PARENT_IN_RECYCLE_BIN: a detail whose master is the record of another entry; restoring that one first succeeds', async () => {
    const { engine, driver } = await makeEngine();
    driver.seed('account', ACME);
    driver.seed('contact', { id: 'c1', name: 'Ann', account: 'acc1', organization_id: 'org_1' });
    await engine.delete('contact', { where: { id: 'c1' }, ...ORG1_USER });
    await engine.delete('account', { where: { id: 'acc1' }, ...ORG1_USER });
    const contactEntry = entryOf(driver, 'c1').id as string;
    const accountEntry = entryOf(driver, 'acc1').id as string;

    await expect(engine.restore(contactEntry, ORG1_USER)).rejects.toMatchObject({
      code: 'RESTORE_PARENT_IN_RECYCLE_BIN', status: 409, httpStatus: 409, object: 'contact', recordId: 'c1', field: 'account',
      entryId: contactEntry, parentObject: 'account', parentId: 'acc1', parentEntryId: accountEntry,
    });
    expect(RECYCLE_BIN_RESTORE_REFUSAL_CODES.parentInRecycleBin).toBe('RESTORE_PARENT_IN_RECYCLE_BIN');
    expect(driver.rowsOf('contact')).toHaveLength(0);
    expect(entriesOf(driver)).toHaveLength(2);

    await engine.restore(accountEntry, ORG1_USER);
    await expect(engine.restore(contactEntry, ORG1_USER)).resolves.toMatchObject({ recordId: 'c1' });
    expect(driver.rowOf('contact', 'c1')).toMatchObject({ account: 'acc1' });
  });

  it('RESTORE_PARENT_IN_RECYCLE_BIN: a grandchild whose parent went as a DETAIL of another entry names that entry', async () => {
    // account a1 ← contact c1 ← task t1: t1 deleted alone (E1 = {t1}), then
    // acc1 (E2 = {acc1, c1}). c1 is no entry's master; E2 holds it as a row.
    const { engine, driver } = await makeEngine();
    driver.seed('account', ACME);
    driver.seed('contact', { id: 'c1', name: 'Ann', account: 'acc1', organization_id: 'org_1' });
    driver.seed('task', { id: 't1', name: 'Call', contact: 'c1', organization_id: 'org_1' });
    await engine.delete('task', { where: { id: 't1' }, ...ORG1_USER });
    await engine.delete('account', { where: { id: 'acc1' }, ...ORG1_USER });
    const taskEntry = entryOf(driver, 't1').id as string;
    const accountEntry = entryOf(driver, 'acc1').id as string;
    expect(entriesOf(driver).map((e) => e.record_id)).not.toContain('c1');

    await expect(engine.restore(taskEntry, ORG1_USER)).rejects.toMatchObject({
      code: 'RESTORE_PARENT_IN_RECYCLE_BIN', status: 409, object: 'task', recordId: 't1', field: 'contact',
      parentObject: 'contact', parentId: 'c1', parentEntryId: accountEntry,
    });
    expect(driver.rowsOf('task')).toHaveLength(0);

    await engine.restore(accountEntry, ORG1_USER);
    await expect(engine.restore(taskEntry, ORG1_USER)).resolves.toMatchObject({ recordId: 't1' });
    expect(driver.rowOf('task', 't1')).toMatchObject({ contact: 'c1' });
  });

  it('asks the bin about every missing parent at once: many rows under one parent held as a cascade row read it a fixed number of times', async () => {
    // customer cu1 ← order o1; account acc1 ← lines l1..l5 → o1. The account
    // goes first (E1 = {acc1, l1..l5}), then the customer (E2 = {cu1, o1}):
    // o1 is no entry's master, E2 holds it as a row.
    const { engine, driver } = await makeEngine();
    driver.seed('customer', { id: 'cu1', name: 'Cu', organization_id: 'org_1' });
    driver.seed('order', { id: 'o1', customer: 'cu1', organization_id: 'org_1' });
    driver.seed('account', ACME);
    const lines = ['l1', 'l2', 'l3', 'l4', 'l5'];
    for (const id of lines) driver.seed('line', { id, account: 'acc1', order: 'o1', organization_id: 'org_1' });
    await engine.delete('account', { where: { id: 'acc1' }, ...ORG1_USER });
    await engine.delete('customer', { where: { id: 'cu1' }, ...ORG1_USER });
    const accountEntry = entryOf(driver, 'acc1').id as string;
    const customerEntry = entryOf(driver, 'cu1').id as string;
    expect((entryOf(driver, 'acc1').snapshot as any).rows).toHaveLength(1 + lines.length);
    expect((entryOf(driver, 'cu1').snapshot as any).rows.map((r: any) => r.id)).toEqual(['cu1', 'o1']);

    const find = driver.find;
    let binReads = 0;
    driver.find = async (o: string, ast: any, options: any) => {
      if (o === 'sys_recycle_bin') binReads += 1;
      return find(o, ast, options);
    };
    await expect(engine.restore(accountEntry, ORG1_USER)).rejects.toMatchObject({
      code: 'RESTORE_PARENT_IN_RECYCLE_BIN', object: 'line', recordId: 'l1', field: 'order',
      parentObject: 'order', parentId: 'o1', parentEntryId: customerEntry,
    });
    // The entry itself, one master lookup for `order`, one page of the walk.
    expect(binReads).toBe(3);
    driver.find = find;
  });

  it('a permanent refusal wins over RESTORE_PARENT_IN_RECYCLE_BIN: the parent in the bin is answered only when nothing else stands', async () => {
    const { engine, driver } = await makeEngine();
    driver.seed('account', ACME);
    driver.seed('contact', { id: 'c1', name: 'Ann', account: 'acc1', organization_id: 'org_1' });
    await engine.delete('contact', { where: { id: 'c1' }, ...ORG1_USER });
    await engine.delete('account', { where: { id: 'acc1' }, ...ORG1_USER });
    const contactEntry = entryOf(driver, 'c1').id as string;
    // A live row now holds c1's id: restoring the account first would not help.
    driver.seed('contact', { id: 'c1', name: 'Someone else', account: 'acc9', organization_id: 'org_1' });

    await expect(engine.restore(contactEntry, ORG1_USER)).rejects.toMatchObject({
      code: 'RESTORE_UNIQUE_VALUE_TAKEN', status: 409, object: 'contact', recordId: 'c1', field: 'id',
    });
  });

  it('RESTORE_PARENT_PURGED: a parent whose object is no longer registered, whatever the bin holds', async () => {
    const { engine, driver } = await makeEngine();
    driver.seed('account', ACME);
    driver.seed('contact', { id: 'c1', name: 'Ann', account: 'acc1', organization_id: 'org_1' });
    await engine.delete('contact', { where: { id: 'c1' }, ...ORG1_USER });
    await engine.delete('account', { where: { id: 'acc1' }, ...ORG1_USER });
    const contactEntry = entryOf(driver, 'c1').id as string;
    engine.registry.unregisterObject('account', { force: true });

    await expect(engine.restore(contactEntry, ORG1_USER)).rejects.toMatchObject({
      code: 'RESTORE_PARENT_PURGED', status: 409, parentObject: 'account', parentId: 'acc1',
    });
  });

  it('answers with exactly the codes the spec spells', () => {
    expect(Object.values(RECYCLE_BIN_RESTORE_REFUSAL_CODES)).toEqual([
      'RESTORE_UNIQUE_VALUE_TAKEN',
      'RESTORE_PARENT_PURGED',
      'RESTORE_PACKAGE_UNINSTALLED',
      'RESTORE_PARENT_IN_RECYCLE_BIN',
      'RESTORE_APPROVAL_CANCELLED',
    ]);
    expect(RECYCLE_BIN_RESTORE_REFUSAL_STATUS).toBe(409);
  });

  it('RESTORE_UNIQUE_VALUE_TAKEN: a live row holds a unique value of a snapshotted row', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    driver.seed('account', { id: 'acc9', name: 'Acme Two', code: 'ACME', organization_id: 'org_1' });

    await expect(engine.restore(entryId, ORG1_USER)).rejects.toMatchObject({
      code: 'RESTORE_UNIQUE_VALUE_TAKEN', status: 409, object: 'account', recordId: 'acc1', field: 'code', entryId,
    });
    expect(driver.rowOf('account', 'acc1')).toBeUndefined();
    expect(driver.rowsOf('contact')).toHaveLength(0);
    expect(entriesOf(driver)).toHaveLength(1);
  });

  it("RESTORE_UNIQUE_VALUE_TAKEN: a per-organization unique value held in another organization does not refuse", async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    driver.seed('account', { id: 'acc9', name: 'Elsewhere', code: 'ACME', organization_id: 'org_2' });
    await expect(engine.restore(entryId, SYSTEM)).resolves.toMatchObject({ recordId: 'acc1' });
  });

  it.each([
    ['the same company', 'bu_a', 'bu_a', true],
    ['another company', 'bu_a', 'bu_b', false],
    ['no company, as the deleted one', null, null, true],
    ['no company, the deleted one having one', 'bu_a', null, false],
    ['a company, the deleted one having none', null, 'bu_a', false],
  ])('RESTORE_UNIQUE_VALUE_TAKEN: a value unique per company, held in %s', async (_where, deleted, live, refused) => {
    const { engine, driver } = await makeEngine();
    driver.seed('bill', { id: 'b1', erp_ref: 'INV-001', owning_company_id: deleted, organization_id: 'org_1' });
    await engine.delete('bill', { where: { id: 'b1' }, ...ORG1_USER });
    const entryId = entryOf(driver, 'b1').id as string;
    driver.seed('bill', { id: 'b2', erp_ref: 'INV-001', owning_company_id: live, organization_id: 'org_1' });
    const restored = engine.restore(entryId, ORG1_USER);
    if (refused) await expect(restored).rejects.toMatchObject({ code: 'RESTORE_UNIQUE_VALUE_TAKEN', object: 'bill', recordId: 'b1', field: 'erp_ref' });
    else await expect(restored).resolves.toMatchObject({ recordId: 'b1' });
  });

  it('RESTORE_UNIQUE_VALUE_TAKEN: a live row holds the id', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    driver.seed('contact', { id: 'c2', name: 'Someone else', organization_id: 'org_1' });

    await expect(engine.restore(entryId, ORG1_USER)).rejects.toMatchObject({
      code: 'RESTORE_UNIQUE_VALUE_TAKEN', status: 409, object: 'contact', recordId: 'c2', field: 'id',
    });
    expect(driver.rowsOf('account')).toHaveLength(0);
    expect(entriesOf(driver)).toHaveLength(1);
  });

  it("RESTORE_UNIQUE_VALUE_TAKEN: the store's own unique violation at the write, with every earlier write undone", async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    driver.refuseCreateOf = 'contact';

    await expect(engine.restore(entryId, ORG1_USER)).rejects.toMatchObject({
      code: 'RESTORE_UNIQUE_VALUE_TAKEN', status: 409, object: 'contact', recordId: 'c1', entryId,
    });
    // The master was written first and is undone: no transaction covers it here.
    expect(driver.rowsOf('account')).toHaveLength(0);
    expect(entriesOf(driver)).toHaveLength(1);
  });
});

/**
 * The store's own unique violation at the write names the field it is about
 * when the dialect determinably does, and by its label too, as the engine's
 * unique envelope does (`duplicate-record-error.ts`). A field declared
 * `unique: 'organization'` is keyed `(organization_id, FIELD)`: the
 * organization part is the implied scope, so the refusal asks
 * `uniqueViolationField`, which sets it aside, never the routing question
 * `uniqueViolationColumn`, whose answer for that composite is no column.
 */
describe('RESTORE_UNIQUE_VALUE_TAKEN names an organization-scoped unique field and its label', () => {
  const INVOICE = { id: 'inv1', invoice_no: 'INV-0001', series: 'A', organization_id: 'org_1' };
  const ZH: Record<string, string> = { 'objects.invoice.fields.invoice_no.label': '发票号' };
  // [#34030] The label is read off `getTranslations`, as the metadata route reads it.
  const i18n = {
    t: (key: string, locale: string) => (locale === 'zh-CN' && ZH[key]) || key,
    getLocales: () => ['en', 'zh-CN'],
    getTranslations: (locale: string) => (locale === 'zh-CN'
      ? { objects: { invoice: { fields: { invoice_no: { label: '发票号' } } } } }
      : {}),
  };

  async function deleteInvoice(engine: ObjectQL, driver: any) {
    driver.seed('invoice', INVOICE);
    await engine.delete('invoice', { where: { id: 'inv1' }, ...ORG1_USER });
    return entryOf(driver, 'inv1').id as string;
  }

  async function refusalOf(run: () => Promise<unknown>): Promise<any> {
    try {
      await run();
    } catch (error) {
      return error;
    }
    throw new Error('expected the restore to be refused');
  }

  const sqlite = () =>
    Object.assign(new Error('UNIQUE constraint failed: invoice.organization_id, invoice.invoice_no'), { code: 'SQLITE_CONSTRAINT_UNIQUE' });
  const postgres = () =>
    Object.assign(new Error('duplicate key value violates unique constraint "uniq_invoice_invoice_no"'), {
      code: '23505',
      detail: 'Key (organization_id, invoice_no)=(org_1, INV-0001) already exists.',
    });

  it.each([
    ['SQLite', sqlite],
    ['Postgres', postgres],
  ])("%s: the store's refusal at the write names the field and its label", async (_dialect, refusal) => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteInvoice(engine, driver);
    driver.refuseCreateOf = 'invoice';
    driver.createRefusal = refusal;

    const failure = await refusalOf(() => engine.restore(entryId, ORG1_USER));

    expect(failure).toMatchObject({
      code: 'RESTORE_UNIQUE_VALUE_TAKEN', status: 409, object: 'invoice', recordId: 'inv1', entryId,
      field: 'invoice_no', fieldLabel: 'Invoice Number',
    });
    expect(failure.message).toContain("'Invoice Number'");
    expect(entriesOf(driver)).toHaveLength(1);
  });

  it.each([
    ['SQLite', () => Object.assign(
      new Error('UNIQUE constraint failed: invoice.organization_id, invoice.series, invoice.invoice_no'),
      { code: 'SQLITE_CONSTRAINT_UNIQUE' },
    )],
    ['Postgres', () => Object.assign(new Error('duplicate key value violates unique constraint "uniq_invoice_series_invoice_no"'), {
      code: '23505',
      detail: 'Key (organization_id, series, invoice_no)=(org_1, A, INV-0001) already exists.',
    })],
  ])('%s control: two authored columns beside the organization part still name no field', async (_dialect, refusal) => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteInvoice(engine, driver);
    driver.refuseCreateOf = 'invoice';
    driver.createRefusal = refusal;

    const failure = await refusalOf(() => engine.restore(entryId, ORG1_USER));

    expect(failure).toMatchObject({ code: 'RESTORE_UNIQUE_VALUE_TAKEN', status: 409, object: 'invoice', recordId: 'inv1', entryId });
    expect(failure).not.toHaveProperty('field');
    expect(failure).not.toHaveProperty('fieldLabel');
  });

  it('the probe before the write names the label too', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteInvoice(engine, driver);
    driver.seed('invoice', { id: 'inv9', invoice_no: 'INV-0001', series: 'B', organization_id: 'org_1' });

    const failure = await refusalOf(() => engine.restore(entryId, ORG1_USER));

    expect(failure).toMatchObject({
      code: 'RESTORE_UNIQUE_VALUE_TAKEN', status: 409, object: 'invoice', recordId: 'inv1', entryId,
      field: 'invoice_no', fieldLabel: 'Invoice Number',
    });
  });

  it("in the restorer's locale: the translated label", async () => {
    const { engine, driver } = await makeEngine();
    engine.setI18nService(i18n);
    const entryId = await deleteInvoice(engine, driver);
    driver.refuseCreateOf = 'invoice';
    driver.createRefusal = sqlite;

    const failure = await refusalOf(() => engine.restore(entryId, { context: { ...ORG1_USER.context, locale: 'zh-CN' } }));

    expect(failure).toMatchObject({ code: 'RESTORE_UNIQUE_VALUE_TAKEN', status: 409, field: 'invoice_no', fieldLabel: '发票号' });
  });

  it('a field that declares no label carries no `fieldLabel`: the API name is never repeated there', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    driver.seed('account', { id: 'acc9', name: 'Acme Two', code: 'ACME', organization_id: 'org_1' });

    const failure = await refusalOf(() => engine.restore(entryId, ORG1_USER));

    expect(failure).toMatchObject({ code: 'RESTORE_UNIQUE_VALUE_TAKEN', status: 409, field: 'code' });
    expect(failure).not.toHaveProperty('fieldLabel');
  });
});

describe('RESTORE_APPROVAL_CANCELLED: the approvals judge, read off the engine slot (ADR-0148 D2 risk list)', () => {
  /** The key `@objectstack/plugin-approvals` fills; spelled by value, as the plugin spells it. */
  const SLOT = Symbol.for('objectstack.objectql.approvalCancelledRestoreJudge');
  type Asked = { rows: Array<{ object: string; id: string; values: Record<string, unknown> }>; deletedAt: string | undefined };

  function bindJudge(engine: ObjectQL, answer: (asked: Asked) => Array<{ object: string; id: string; field: string }>) {
    const asked: Asked[] = [];
    Object.defineProperty(engine, SLOT, {
      configurable: true,
      value: async (rows: Asked['rows'], deletedAt: string | undefined) => {
        asked.push({ rows, deletedAt });
        return answer({ rows, deletedAt });
      },
    });
    return asked;
  }

  it('refuses 409 with the code, naming the first refused row in snapshot order; nothing is written and the entry stays', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    const asked = bindJudge(engine, () => [
      { object: 'contact', id: 'c2', field: 'approval_status' },
      { object: 'contact', id: 'c1', field: 'approval_status' },
    ]);

    await expect(engine.restore(entryId, ORG1_USER)).rejects.toMatchObject({
      code: 'RESTORE_APPROVAL_CANCELLED', status: 409, httpStatus: 409,
      object: 'contact', recordId: 'c1', field: 'approval_status', entryId,
    });
    expect(RECYCLE_BIN_RESTORE_REFUSAL_CODES.approvalCancelled).toBe('RESTORE_APPROVAL_CANCELLED');
    expect(driver.rowsOf('account')).toHaveLength(0);
    expect(driver.rowsOf('contact')).toHaveLength(0);
    expect(entriesOf(driver)).toHaveLength(1);
    // Every row of the entry is judged, with the entry's own delete instant.
    expect(asked).toHaveLength(1);
    expect(asked[0].rows.map((r) => `${r.object}/${r.id}`)).toEqual(['account/acc1', 'contact/c1', 'contact/c2']);
    expect(asked[0].deletedAt).toBe(entryOf(driver, 'acc1').deleted_at);
    expect(asked[0].rows[0].values).toMatchObject({ name: 'Acme', code: 'ACME' });
  });

  it('control: a judge that refuses no row lets the entry back', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    bindJudge(engine, () => []);

    await expect(engine.restore(entryId, ORG1_USER)).resolves.toMatchObject({ recordId: 'acc1' });
    expect(driver.rowsOf('contact')).toHaveLength(2);
    expect(entriesOf(driver)).toHaveLength(0);
  });

  it('control: with no judge bound (no approvals plugin) there is no such refusal', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);

    await expect(engine.restore(entryId, ORG1_USER)).resolves.toMatchObject({ recordId: 'acc1' });
    expect(entriesOf(driver)).toHaveLength(0);
  });

  it('a judge that cannot answer fails the restore: nothing is written, the entry stays, no refusal is invented', async () => {
    const { engine, driver } = await makeEngine();
    const entryId = await deleteAcme(engine, driver);
    bindJudge(engine, () => { throw new Error('bookkeeping read failed'); });

    await expect(engine.restore(entryId, ORG1_USER)).rejects.toThrow('bookkeeping read failed');
    expect(driver.rowsOf('account')).toHaveLength(0);
    expect(entriesOf(driver)).toHaveLength(1);
  });

  it('is permanent, so it wins over RESTORE_PARENT_IN_RECYCLE_BIN', async () => {
    const { engine, driver } = await makeEngine();
    driver.seed('account', ACME);
    driver.seed('contact', { id: 'c1', name: 'Ann', account: 'acc1', organization_id: 'org_1' });
    await engine.delete('contact', { where: { id: 'c1' }, ...ORG1_USER });
    await engine.delete('account', { where: { id: 'acc1' }, ...ORG1_USER });
    const contactEntry = entryOf(driver, 'c1').id as string;
    bindJudge(engine, ({ rows }) => rows.filter((r) => r.id === 'c1').map((r) => ({ object: r.object, id: r.id, field: 'stage' })));

    await expect(engine.restore(contactEntry, ORG1_USER)).rejects.toMatchObject({
      code: 'RESTORE_APPROVAL_CANCELLED', status: 409, object: 'contact', recordId: 'c1', field: 'stage',
    });
  });
});

/**
 * [#43730, #44008] A restore is judged by the tree as it would leave it, its
 * rows and its re-links together, before its first write. A driver without
 * transactions would show a write that was made and undone, so each refusal
 * also pins that none was made.
 */
describe('a restore that would close a parent loop', () => {
  type Made = Awaited<ReturnType<typeof makeEngine>>;
  const parentOf = (made: Made, id: string) => made.driver.rowOf('area', id)?.parent ?? null;
  const move = (made: Made, id: string, parent: string | null) =>
    made.engine.update('area', { id, parent } as any, { where: { id }, ...ORG1_USER } as any);
  async function drop(made: Made, id: string, object = 'area') {
    await made.engine.delete(object, { where: { id }, ...ORG1_USER });
    return entryOf(made.driver, id).id as string;
  }
  async function grow(parents: Record<string, string | null>, object = 'area') {
    const made = await makeEngine();
    for (const [id, parent] of Object.entries(parents)) {
      made.driver.seed(object, { id, name: id, parent, organization_id: 'org_1' });
    }
    return made;
  }
  /** Restores, and answers the refusal's sentence, having pinned its envelope and that nothing was written. */
  async function refusal(made: Made, entryId: string, options: any = ORG1_USER) {
    const writes = ['create', 'update', 'delete'].map((verb) => vi.spyOn(made.driver, verb));
    const entries = entriesOf(made.driver).length;
    made.published.length = 0;
    const error: any = await made.engine.restore(entryId, options).then(() => undefined, (e: unknown) => e);
    expect(error).toMatchObject({
      code: 'VALIDATION_FAILED',
      fields: [expect.objectContaining({ field: 'parent', code: 'invalid_value', label: 'Parent' })],
    });
    expect(writes.map((spy) => spy.mock.calls)).toEqual([[], [], []]);
    expect(entriesOf(made.driver)).toHaveLength(entries);
    expect(made.published.filter((e) => e.type === RECORD_RESTORED_EVENT)).toEqual([]);
    for (const spy of writes) spy.mockRestore();
    return error.message as string;
  }

  /** What a security layer does to a read of `object` by anyone but the system: withholds records or a field, or refuses the read. */
  function limitReads(made: Made, change: (rows: Row[], ast: any) => Row[], object = 'area') {
    made.engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      await next();
      if (opCtx.object === object && opCtx.operation === 'find' && opCtx.context?.isSystem !== true) opCtx.result = change(opCtx.result, opCtx.ast);
    });
  }
  const withoutRecord = (id: string) => (rows: Row[]) => rows.filter((r) => r.id !== id);
  const withoutParent = (rows: Row[]) => rows.map(({ parent: _parent, ...row }) => row);
  /**
   * The caller may not query the parent field: a read that sorts by it is refused, whatever it would find,
   * with what plugin-security's `assertReadableQueryFields` throws (`PermissionDeniedError`).
   */
  const parentNotQueryable = (rows: Row[], ast: any) => {
    if (ast.orderBy?.some((by: any) => by.field === 'parent')) {
      throw Object.assign(new Error(`[Security] Access denied: query on '${ast.object}' references field(s) not readable by the caller: parent.`), {
        name: 'PermissionDeniedError',
        code: 'PERMISSION_DENIED',
        status: 403,
        statusCode: 403,
        details: { object: ast.object, fields: ['parent'], reason: 'field_predicate_denied' },
      });
    }
    return rows;
  };
  const valueOf = (made: Made, entryId: string, options: any = ORG1_USER) =>
    made.engine.restore(entryId, options).then(() => undefined, (e: any) => e.fields[0]);

  /** b sits under a, a under x. a is deleted, which leaves b on top. */
  async function deleteMiddle() {
    const made = await grow({ x: null, a: 'x', b: 'a' });
    const entryId = await drop(made, 'a');
    expect(parentOf(made, 'b')).toBeNull();
    return { made, entryId };
  }

  it('through a re-link: refused as a restore, naming the record, its parent, the loop and what to do', async () => {
    const { made, entryId } = await deleteMiddle();
    await move(made, 'x', 'b');

    expect(await refusal(made, entryId)).toBe(
      "This record cannot be restored: 'a' would come back with 'x' as its Parent, and 'x' would then sit below 'a', "
      + "which makes a loop ('a' → 'x' → 'b' → 'a'). Change the Parent of 'x' so that it no longer sits below 'a', then restore again.",
    );
    await move(made, 'x', null);
    await made.engine.restore(entryId, ORG1_USER);
    expect([parentOf(made, 'x'), parentOf(made, 'a'), parentOf(made, 'b')]).toEqual([null, 'x', 'a']);
  });

  it('through a row alone, with no reference to re-link', async () => {
    // p sits under r and is deleted. a names p all the same, as a row an
    // earlier version restored does, and r moves under a.
    const made = await grow({ r: null, p: 'r' });
    const entryP = await drop(made, 'p');
    made.driver.seed('area', { id: 'a', name: 'a', parent: 'p', organization_id: 'org_1' });
    await move(made, 'r', 'a');

    expect(await refusal(made, entryP)).toContain("'p' would come back with 'r' as its Parent, and 'r' would then sit below 'p'");
    expect([parentOf(made, 'r'), parentOf(made, 'a'), made.driver.rowOf('area', 'p')]).toEqual(['a', 'p', undefined]);
    await move(made, 'r', null);
    await made.engine.restore(entryP, ORG1_USER);
    expect([parentOf(made, 'r'), parentOf(made, 'p'), parentOf(made, 'a')]).toEqual([null, 'r', 'p']);
  });

  it('through a loop stored before the check, between a row and a live record', async () => {
    const made = await grow({ a: 'b', b: 'a', x: null });
    const entryId = await drop(made, 'a');
    // b's parent was cleared with a, so there is nothing to move it out of.
    expect(await refusal(made, entryId)).toBe(
      "This record cannot be restored: 'a' would come back with 'b' as its Parent, and 'b' has no Parent now, "
      + "so the restore would also put it back below 'a', which makes a loop ('a' → 'b' → 'a'). Choose another Parent for 'b' first, then restore again.",
    );
    // Any other parent for b keeps the restore from re-linking it.
    await move(made, 'b', 'x');
    await made.engine.restore(entryId, ORG1_USER);
    expect([parentOf(made, 'a'), parentOf(made, 'b')]).toEqual(['b', 'x']);
  });

  it('through a loop stored before the check, wholly in the entry: no change to a live record lets it back', async () => {
    const made = await grow({ m: 'n', n: 'm' }, 'branch');
    const entryId = await drop(made, 'm', 'branch');
    expect(made.driver.rowsOf('branch')).toEqual([]);
    expect(await refusal(made, entryId)).toBe(
      "This record cannot be restored: what it would bring back was already in a loop by its Parent when it was deleted ('m' → 'n' → 'm'), "
      + 'and a restore brings records back as they were. Create them again instead.',
    );

    const self = await grow({ s: 's' }, 'branch');
    expect(await refusal(self, await drop(self, 's', 'branch'))).toContain("('s' → 's')");
  });

  it('is found through a record the restorer may not read, which the refusal does not name', async () => {
    const { made, entryId } = await deleteMiddle();
    made.driver.seed('area', { id: 'secret', name: 'secret', parent: 'b', organization_id: 'org_1' });
    made.driver.seed('area', { id: 'x', name: 'x', parent: 'secret', organization_id: 'org_1' });
    limitReads(made, withoutRecord('secret'));
    const message = await refusal(made, entryId);
    expect(message).toContain("('a' → 'x' → … → 'b' → 'a')");
    expect(message).not.toContain('secret');
  });

  it('names a re-linked record and the parent when the caller, or the system, reads them, in one read', async () => {
    const { made, entryId } = await deleteMiddle();
    await move(made, 'x', 'b');
    for (const options of [ORG1_USER, SYSTEM]) {
      made.dispatches.length = 0;
      expect(await refusal(made, entryId, options)).toContain("'a' would come back with 'x' as its Parent, and 'x' would then sit below 'a', which makes a loop ('a' → 'x' → 'b' → 'a')");
      expect(made.dispatches.filter((d) => d.operation !== 'restore').map((d) => d.operation)).toEqual(['find']);
      expect(await valueOf(made, entryId, options)).toMatchObject({ value: 'x' });
    }
  });

  it('does not name a re-linked record the caller cannot read', async () => {
    const { made, entryId } = await deleteMiddle();
    await move(made, 'x', 'b');
    limitReads(made, withoutRecord('b'));
    const message = await refusal(made, entryId);
    expect(message).toContain("'x' would then sit below 'a', which makes a loop ('a' → 'x' → … → 'a')");
    expect(message).not.toContain("'b'");
  });

  it('does not name the parent when the caller cannot read it, or its field, or may not sort by the field', async () => {
    for (const [change, path] of [
      [withoutRecord('x'), "'a' → … → 'b' → 'a'"],
      [withoutParent, "'a' → … → 'a'"],
      [parentNotQueryable, "'a' → … → 'a'"],
    ] as const) {
      const { made, entryId } = await deleteMiddle();
      await move(made, 'x', 'b');
      limitReads(made, change);
      expect(await refusal(made, entryId)).toBe(
        "This record cannot be restored: 'a' would come back with a record you cannot see as its Parent, and that record would then sit below 'a', "
        + `which makes a loop (${path}). Ask someone who can see it to choose a Parent for it that is not below 'a', then restore again.`,
      );
      expect(await valueOf(made, entryId)).not.toHaveProperty('value');
    }
  });

  it('tells a caller who may not query the field no parent of a restored record: a loop wholly in the entry', async () => {
    const loops: Record<string, string>[] = [{ m: 'n', n: 'm' }, { m: 'm' }];
    for (const parents of loops) {
      const made = await grow(parents, 'branch');
      const entryId = await drop(made, 'm', 'branch');
      expect(await valueOf(made, entryId)).toMatchObject({ value: parents.m });
      limitReads(made, parentNotQueryable, 'branch');
      made.dispatches.length = 0;
      expect(await refusal(made, entryId)).toBe(
        "This record cannot be restored: what it would bring back was already in a loop by its Parent when it was deleted ('m' → … → 'm'), "
        + 'and a restore brings records back as they were. Create them again instead.',
      );
      expect(made.dispatches.filter((d) => d.operation !== 'restore').map((d) => d.operation)).toEqual(['find']);
      expect(await valueOf(made, entryId)).not.toHaveProperty('value');
      // The system may query every field.
      expect(await valueOf(made, entryId, SYSTEM)).toMatchObject({ value: parents.m });
    }
  });

  it('tells a caller who may not query the field no parent of a restored record: two of them side by side under a live one', async () => {
    for (const change of [parentNotQueryable, withoutParent]) {
      const made = await grow({ x: null, m: 'x', n: 'm' }, 'branch');
      const entryId = await drop(made, 'm', 'branch');
      made.driver.seed('branch', { id: 'x', name: 'x', parent: 'n', organization_id: 'org_1' });
      expect(await refusal(made, entryId)).toContain("('m' → 'x' → 'n' → 'm')");
      limitReads(made, change, 'branch');
      const message = await refusal(made, entryId);
      expect(message).toBe(
        "This record cannot be restored: 'm' would come back with a record you cannot see as its Parent, and that record would then sit below 'm', "
        + "which makes a loop ('m' → … → 'm'). Ask someone who can see it to choose a Parent for it that is not below 'm', then restore again.",
      );
      expect(await valueOf(made, entryId)).not.toHaveProperty('value');
    }
  });

  it('ends with the error of a read as the caller that fails for another reason, and writes nothing', async () => {
    const { made, entryId } = await deleteMiddle();
    await move(made, 'x', 'b');
    const failure = Object.assign(new Error('connection lost'), { code: 'ECONNRESET' });
    const find = made.driver.find;
    vi.spyOn(made.driver, 'find').mockImplementation(async (...args: unknown[]) => {
      const [object, ast] = args as [string, any];
      if (object === 'area' && ast.orderBy) throw failure;
      return find.apply(made.driver, args);
    });
    const writes = ['create', 'update', 'delete'].map((verb) => vi.spyOn(made.driver, verb));
    made.published.length = 0;

    await expect(made.engine.restore(entryId, ORG1_USER)).rejects.toBe(failure);
    expect(writes.map((spy) => spy.mock.calls)).toEqual([[], [], []]);
    expect(entryOf(made.driver, 'a').id).toBe(entryId);
    expect(made.published.filter((e) => e.type === RECORD_RESTORED_EVENT)).toEqual([]);
  });

  it('reads nothing as the caller when nothing is refused: the re-link comes after the check and the system\'s looks for the parent and for the row to re-link', async () => {
    const { made, entryId } = await deleteMiddle();
    const seen: string[] = [];
    made.engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      seen.push(`${opCtx.context?.isSystem === true ? 'system' : 'caller'} ${opCtx.operation}`);
      await next();
    });
    await made.engine.restore(entryId, ORG1_USER);
    expect(seen.slice(0, 4)).toEqual(['caller restore', 'system find', 'system find', 'caller update']);
  });

  it('is answered before a parent in the recycle bin: restoring that one first would not let this one through', async () => {
    const made = await makeEngine();
    made.driver.seed('account', ACME);
    for (const [id, parent] of [['x', null], ['a', 'x'], ['b', 'a']]) {
      made.driver.seed('section', { id, account: 'acc1', parent, organization_id: 'org_1' });
    }
    const entryId = await drop(made, 'a', 'section');
    await made.engine.update('section', { id: 'x', parent: 'b' } as any, { where: { id: 'x' }, ...ORG1_USER } as any);
    for (const id of ['x', 'b']) made.driver.seed('section', { ...made.driver.rowOf('section', id), account: null });
    await drop(made, 'acc1', 'account');
    expect(await refusal(made, entryId)).toContain("('a' → 'x' → 'b' → 'a')");
  });

  it('goes through where the tree leaves room: a parent below nothing, a child moved since, a loop above that it does not join', async () => {
    const plain = await deleteMiddle();
    await plain.made.engine.restore(plain.entryId, ORG1_USER);
    expect([parentOf(plain.made, 'a'), parentOf(plain.made, 'b')]).toEqual(['x', 'a']);

    // b was moved to y since, so it is not re-linked and x may sit below it.
    const moved = await deleteMiddle();
    moved.made.driver.seed('area', { id: 'y', name: 'y', parent: null, organization_id: 'org_1' });
    await move(moved.made, 'b', 'y');
    await move(moved.made, 'x', 'b');
    await moved.made.engine.restore(moved.entryId, ORG1_USER);
    expect([parentOf(moved.made, 'a'), parentOf(moved.made, 'b'), parentOf(moved.made, 'x')]).toEqual(['x', 'y', 'b']);

    const above = await grow({ p: 'q', q: 'p', a: 'p' });
    await above.engine.restore(await drop(above, 'a'), ORG1_USER);
    expect(parentOf(above, 'a')).toBe('p');
  });

  it('brings a whole subtree back, each row under the one above it', async () => {
    const made = await grow({ top: null, m: 'top', n: 'm', o: 'n' }, 'branch');
    const result = await made.engine.restore(await drop(made, 'm', 'branch'), ORG1_USER);
    expect(result!.rows.map((r) => r.id)).toEqual(['m', 'n', 'o']);
    expect(['m', 'n', 'o'].map((id) => made.driver.rowOf('branch', id).parent)).toEqual(['top', 'm', 'n']);
  });

  it('refuses a chain it cannot check within the bound', async () => {
    const chain = Array.from({ length: TREE_PARENT_MAX_DEPTH + 1 }, (_, i) => [`n${i}`, `n${i + 1}`]);
    const made = await grow({ ...Object.fromEntries(chain), a: 'n0' });
    const entryId = await drop(made, 'a');
    expect(await refusal(made, entryId)).toContain("it would come back with 'n0' as its Parent, and the records above that one go more than");
    limitReads(made, withoutRecord('n0'));
    const message = await refusal(made, entryId);
    expect(message).toContain(`it would come back with a record you cannot see as its Parent, and the records above that one go more than ${TREE_PARENT_MAX_DEPTH} levels deep`);
    expect(message).not.toContain('n0');

    // m comes back within the bound, and c, one below it, does not.
    const above = Array.from({ length: TREE_PARENT_MAX_DEPTH }, (_, i) => [`n${i}`, i + 1 < TREE_PARENT_MAX_DEPTH ? `n${i + 1}` : null]);
    const branch = await grow({ ...Object.fromEntries(above), m: 'n0', c: 'm' }, 'branch');
    const branchEntry = await drop(branch, 'm', 'branch');
    expect(await refusal(branch, branchEntry)).toContain("it would come back with 'm' as its Parent");
    limitReads(branch, parentNotQueryable, 'branch');
    expect(await refusal(branch, branchEntry)).toContain('it would come back with a record you cannot see as its Parent');
    expect(await valueOf(branch, branchEntry)).not.toHaveProperty('value');
    // Walks chains of the greatest depth several times: 0.4 s idle, up to 5.1 s on a busy CI runner.
  }, 30_000);
});

// [#47070] A required lookup is refused as a create with the same values is.
describe('a restore whose required lookup names a record that is gone', () => {
  const lookup = (name: string, reference: string, extra: Row = {}) => ({ name, type: 'lookup' as const, reference, ...extra });
  const buyer = { name: 'buyer', label: 'Buyer', fields: { id: text('id'), name: text('name'), organization_id: text('organization_id') } };
  const sale = {
    name: 'sale',
    label: 'Sale',
    fields: {
      id: text('id'),
      buyer: lookup('buyer', 'buyer', { label: 'Customer', required: true, deleteBehavior: 'restrict' }),
      agent: lookup('agent', 'buyer', { deleteBehavior: 'restrict' }),
      viewers: lookup('viewers', 'buyer', { multiple: true, required: true, deleteBehavior: 'restrict' }),
      plugin_record: lookup('plugin_record', 'gone_object', { required: true }),
      organization_id: text('organization_id'),
    },
  };
  const saleLine = {
    name: 'sale_line',
    label: 'Sale Line',
    fields: {
      id: text('id'),
      sale: { name: 'sale', type: 'master_detail' as const, reference: 'sale' },
      buyer: lookup('buyer', 'buyer', { label: 'Ship to', required: true, deleteBehavior: 'restrict' }),
      organization_id: text('organization_id'),
    },
  };
  const refusalOf = (promise: Promise<unknown>): Promise<any> => promise.then(() => undefined, (e: unknown) => e);

  /** `b1`, `b2` and `b3` are live; the sale `s1` names what `values` says and is deleted with its `lines`. */
  async function deleteSale(values: Row, lines: Row[] = []) {
    const made = await makeEngine();
    const { engine, driver } = made;
    for (const o of [buyer, sale, saleLine]) engine.registry.registerObject(o as any, '__test__');
    for (const id of ['b1', 'b2', 'b3']) driver.seed('buyer', { id, name: id, organization_id: 'org_1' });
    driver.seed('sale', { id: 's1', organization_id: 'org_1', ...values });
    for (const l of lines) driver.seed('sale_line', { sale: 's1', organization_id: 'org_1', ...l });
    await engine.delete('sale', { where: { id: 's1' }, ...ORG1_USER });
    const remove = (id: string) => engine.delete('buyer', { where: { id }, ...ORG1_USER });
    /** As the retention does: the entry goes, and nothing holds the record any more. */
    const purge = async (id: string) => { await engine.purge(entryOf(driver, id).id as string, SYSTEM as any); };
    return { ...made, remove, purge, entryId: entryOf(driver, 's1').id as string };
  }

  /** The refusal, with the proof that nothing was written and the entry stays. */
  async function refusedRestore(made: Awaited<ReturnType<typeof deleteSale>>, options: any = ORG1_USER) {
    const { engine, driver, published, entryId } = made;
    const stored = () => structuredClone([driver.rowsOf('sale'), driver.rowsOf('sale_line'), driver.rowsOf('buyer'), entriesOf(driver)]);
    const before = stored();
    const error = await refusalOf(engine.restore(entryId, options));
    expect(error, 'the restore must be refused').toBeDefined();
    expect(stored()).toEqual(before);
    expect(published.filter((e) => e.type === RECORD_RESTORED_EVENT)).toEqual([]);
    return error;
  }

  it('in the recycle bin: names the row, the field and the entry to restore first, which then lets this one through', async () => {
    const made = await deleteSale({ buyer: 'b1' });
    const { engine, driver, remove, entryId } = made;
    await remove('b1');
    const held = entryOf(driver, 'b1').id as string;

    const error = await refusedRestore(made);
    expect(error).toMatchObject({
      code: 'VALIDATION_FAILED',
      fields: [{ field: 'buyer', code: 'reference_not_found', label: 'Customer', value: 'b1', constraint: { target: 'buyer', recycleBinEntryId: held } }],
    });
    expect(error.fields[0].message).toBe(
      "This record cannot be restored yet: the Customer ('b1') of 'sale' 's1' is in the recycle bin. Restore that record first.",
    );

    await engine.restore(held, ORG1_USER);
    await engine.restore(entryId, ORG1_USER);
    expect(driver.rowOf('sale', 's1')).toMatchObject({ buyer: 'b1' });
  });

  it('gone for good: says so, and names no entry', async () => {
    const made = await deleteSale({ buyer: 'b1' });
    await made.remove('b1');
    await made.purge('b1');
    const error = await refusedRestore(made);
    expect(error).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'buyer', code: 'reference_not_found', value: 'b1' }] });
    expect(error.fields[0].constraint).toEqual({ target: 'buyer' });
    expect(error.fields[0].message).toBe(
      "This record cannot be restored: the Customer ('b1') of 'sale' 's1' no longer exists, and Customer is required. Create the record again with another Customer.",
    );
  });

  it('is judged for every row of the entry: a line names it, and one gone for good wins over one in the bin', async () => {
    const made = await deleteSale({ buyer: 'b1' }, [{ id: 'l1', buyer: 'b2' }, { id: 'l2', buyer: 'b3' }]);
    await made.remove('b2');
    expect((await refusedRestore(made)).fields).toMatchObject([{ field: 'buyer', label: 'Ship to', value: 'b2' }]);
    await made.remove('b3');
    await made.purge('b3');
    const error = await refusedRestore(made);
    expect(error.fields).toMatchObject([{ value: 'b3', constraint: { target: 'buyer' } }]);
    expect(error.fields[0].message).toContain("'sale_line' 'l2'");
  });

  it('refuses the system as well: no context makes the record exist', async () => {
    const made = await deleteSale({ buyer: 'b1' });
    await made.remove('b1');
    expect(await refusedRestore(made, SYSTEM)).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('keeps the id from a caller who may not query the field', async () => {
    const made = await deleteSale({ buyer: 'b1' });
    await made.remove('b1');
    made.engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      if (opCtx.object === 'sale' && opCtx.operation === 'find' && opCtx.context?.isSystem !== true) {
        throw Object.assign(new Error('no'), { code: 'PERMISSION_DENIED', status: 403 });
      }
      await next();
    });
    const error = await refusedRestore(made);
    expect(error.fields[0]).toMatchObject({ field: 'buyer', code: 'reference_not_found' });
    expect(error.fields[0]).not.toHaveProperty('value');
    expect(JSON.stringify([error.message, error.fields])).not.toContain('b1');
  });

  it('a multi-valued one is refused when none of its targets is left, and comes back as it stood while one is', async () => {
    const some = await deleteSale({ buyer: 'b1', viewers: ['b2', 'b3'] });
    await some.remove('b2');
    await some.engine.restore(some.entryId, ORG1_USER);
    expect(some.driver.rowOf('sale', 's1')).toMatchObject({ viewers: ['b2', 'b3'] });

    const none = await deleteSale({ buyer: 'b1', viewers: ['b2', 'b3'] });
    await none.remove('b2');
    await none.remove('b3');
    await none.purge('b2');
    expect((await refusedRestore(none)).fields).toMatchObject([{ field: 'viewers', value: 'b3', constraint: { recycleBinEntryId: entryOf(none.driver, 'b3').id } }]);
  });

  it('CONTROL: an empty required one, a target that is live but not readable or in no organization, and an object that is not registered', async () => {
    const made = await deleteSale({ buyer: 'b1', agent: 'b2', viewers: [], plugin_record: 'p1' });
    const { engine, driver, entryId } = made;
    driver.seed('buyer', { id: 'b1', name: 'b1', organization_id: null });
    engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      await next();
      if (opCtx.object === 'buyer' && opCtx.operation === 'find' && opCtx.context?.isSystem !== true) opCtx.result = [];
    });
    await engine.restore(entryId, ORG1_USER);
    expect(driver.rowOf('sale', 's1')).toMatchObject({ buyer: 'b1', agent: 'b2', plugin_record: 'p1' });
  });

  it('an entry that holds both the record and its target comes back', async () => {
    const { engine, driver } = await makeEngine();
    engine.registry.registerObject({
      ...sale, name: 'pair',
      fields: { id: text('id'), sale: { name: 'sale', type: 'master_detail' as const, reference: 'pair' }, first: lookup('first', 'pair', { required: true, deleteBehavior: 'restrict' }), organization_id: text('organization_id') },
    } as any, '__test__');
    driver.seed('sys_recycle_bin', {
      id: 'e1', object_name: 'pair', record_id: 'p1', deleted_by: 'u_alice', organization_id: 'org_1',
      snapshot: { rows: [{ object: 'pair', id: 'p1', values: { first: 'p2', organization_id: 'org_1' } }, { object: 'pair', id: 'p2', values: { sale: 'p1', first: 'p1', organization_id: 'org_1' } }], clearedReferences: [] },
    });
    await engine.restore('e1', ORG1_USER);
    expect(driver.rowsOf('pair')).toHaveLength(2);
  });

  it('asks once for a target that many rows name, and refuses nothing when that read fails without a declared fault', async () => {
    const lines = Array.from({ length: 30 }, (_, i) => ({ id: `l${i}`, buyer: 'b1' }));
    const made = await deleteSale({ buyer: 'b1' }, lines);
    const { engine, driver, entryId } = made;
    const find = driver.find.bind(driver);
    let reads = 0;
    driver.find = async (o: string, ...rest: unknown[]) => {
      if (o === 'buyer') { reads += 1; throw new Error('store down'); }
      return find(o, ...rest);
    };
    const warn = vi.spyOn((engine as any).logger, 'warn');
    await engine.restore(entryId, ORG1_USER);
    expect(reads).toBe(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('did not check that they exist'), expect.objectContaining({ object: 'buyer' }));
    expect(driver.rowsOf('sale_line')).toHaveLength(30);
  });

  it('answers the fault when the store of the target is not available, and writes nothing', async () => {
    const made = await deleteSale({ buyer: 'b1' });
    const { driver } = made;
    const find = driver.find.bind(driver);
    const fault = new DatasourceUnavailableError('crm', 'buyer', 'remote');
    driver.find = async (o: string, ...rest: unknown[]) => {
      if (o === 'buyer') throw fault;
      return find(o, ...rest);
    };
    expect(await refusedRestore(made)).toBe(fault);
  });

  it('a master-detail parent in the bin is answered before a target in the bin', async () => {
    const made = await deleteSale({ buyer: 'b1' });
    const { engine, driver, remove } = made;
    driver.seed('sale', { id: 's2', buyer: 'b1', organization_id: 'org_1' });
    driver.seed('sale_line', { id: 'l9', sale: 's2', buyer: 'b2', organization_id: 'org_1' });
    await engine.delete('sale_line', { where: { id: 'l9' }, ...ORG1_USER });
    const line = { ...made, entryId: entryOf(driver, 'l9').id as string };
    await engine.delete('sale', { where: { id: 's2' }, ...ORG1_USER });
    await remove('b2');
    expect(await refusedRestore(line)).toMatchObject({ code: 'RESTORE_PARENT_IN_RECYCLE_BIN', recordId: 'l9' });
    await engine.restore(entryOf(driver, 's2').id as string, ORG1_USER);
    made.published.length = 0;
    expect(await refusedRestore(line)).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'buyer', value: 'b2' }] });
  });

  it('a parent loop is answered before a target in the bin, and after one gone for good', async () => {
    const made = await deleteSale({ buyer: 'b1' });
    const { engine, driver, remove, purge } = made;
    engine.registry.registerObject({
      name: 'plot', label: 'Plot',
      fields: { id: text('id'), parent: { name: 'parent', type: 'tree' as const, reference: 'plot' }, buyer: lookup('buyer', 'buyer', { required: true, deleteBehavior: 'restrict' }), organization_id: text('organization_id') },
    } as any, '__test__');
    driver.seed('plot', { id: 'p1', parent: 'p1', buyer: 'b2', organization_id: 'org_1' });
    await engine.delete('plot', { where: { id: 'p1' }, ...ORG1_USER });
    const plot = { ...made, entryId: entryOf(driver, 'p1').id as string };
    await remove('b2');
    expect((await refusedRestore(plot)).fields).toMatchObject([{ field: 'parent' }]);
    await purge('b2');
    expect((await refusedRestore(plot)).fields).toMatchObject([{ field: 'buyer', code: 'reference_not_found' }]);
  });
});

describe('a restore whose optional reference names a record that is gone', () => {
  const lookup = (name: string, reference: string, extra: Row = {}) => ({ name, type: 'lookup' as const, reference, ...extra });
  const person = { name: 'person', label: 'Person', fields: { id: text('id'), name: text('name'), organization_id: text('organization_id') } };
  const ticket = {
    name: 'ticket',
    label: 'Ticket',
    fields: {
      id: text('id'),
      agent: lookup('agent', 'person', { label: 'Agent', deleteBehavior: 'restrict' }),
      watchers: lookup('watchers', 'person', { label: 'Watchers', multiple: true, deleteBehavior: 'set_null' }),
      parent: { name: 'parent', type: 'tree' as const, label: 'Parent', deleteBehavior: 'set_null' },
      related: lookup('related', 'ticket', { deleteBehavior: 'set_null' }),
      plugin_record: lookup('plugin_record', 'gone_object'),
      unit: lookup('unit', 'sys_unit_double'),
      reporter: { name: 'reporter', type: 'user' as const },
      owner_id: lookup('owner_id', 'person'),
      filed_by: lookup('filed_by', 'person', { storage: { notNull: true } }),
      // The amount takes over the rate of the ticket it corrects.
      corrects: lookup('corrects', 'ticket', { deleteBehavior: 'restrict' }),
      cost: { name: 'cost', type: 'currency' as const, currencyConfig: { currencyMode: 'record', currencyField: 'code', homeAmount: { field: 'cost_home', rateDate: 'day', rateField: 'cost_rate', rateFrom: 'corrects.cost' } } },
      organization_id: text('organization_id'),
    },
  };
  const ticketNote = {
    name: 'ticket_note',
    label: 'Ticket note',
    fields: {
      id: text('id'),
      ticket: { name: 'ticket', type: 'master_detail' as const, reference: 'ticket' },
      author: lookup('author', 'person', { deleteBehavior: 'set_null' }),
      answers: lookup('answers', 'ticket_note', { deleteBehavior: 'set_null' }),
      organization_id: text('organization_id'),
    },
  };

  /** `p1`, `p2` and `p3` are live; the ticket `t1` holds what `values` says and is deleted with its `notes`. */
  async function deleteTicket(values: Row, notes: Row[] = []) {
    const made = await makeEngine();
    const { engine, driver } = made;
    for (const o of [person, ticket, ticketNote, { ...person, name: 'sys_unit_double' }]) engine.registry.registerObject(o as any, '__test__');
    for (const id of ['p1', 'p2', 'p3']) driver.seed('person', { id, name: id, organization_id: 'org_1' });
    driver.seed('ticket', { id: 't0', organization_id: 'org_1' });
    driver.seed('ticket', { id: 't1', organization_id: 'org_1', ...values });
    for (const n of notes) driver.seed('ticket_note', { ticket: 't1', organization_id: 'org_1', ...n });
    const remove = async (object: string, id: string) => {
      await engine.delete(object, { where: { id }, ...ORG1_USER });
      return entryOf(driver, id).id as string;
    };
    /** As the retention does: the entry goes, and nothing holds the record any more. */
    const erase = async (object: string, id: string) => { await engine.purge(await remove(object, id), SYSTEM as any); };
    return { ...made, remove, erase, entryId: await remove('ticket', 't1'), ticket: () => driver.rowOf('ticket', 't1') };
  }

  it('gone for good: the row comes back with the field empty, whatever the delete rule of the field, and the answer names it', async () => {
    const made = await deleteTicket({ agent: 'p1', parent: 't0', watchers: ['p1', 'p2'] });
    await made.erase('person', 'p1');
    await made.erase('ticket', 't0');

    const result = await made.engine.restore(made.entryId, ORG1_USER);

    expect(made.ticket()).toMatchObject({ agent: null, parent: null, watchers: ['p2'] });
    expect(result?.emptied).toEqual([
      { object: 'ticket', id: 't1', field: 'agent' },
      { object: 'ticket', id: 't1', field: 'watchers' },
      { object: 'ticket', id: 't1', field: 'parent' },
    ]);
  });

  it('a multi-valued one that keeps no member is stored as `null`', async () => {
    const made = await deleteTicket({ watchers: ['p1', 'p2'] });
    await made.erase('person', 'p1');
    await made.erase('person', 'p2');
    await made.engine.restore(made.entryId, ORG1_USER);
    expect(made.ticket()).toMatchObject({ watchers: null });
  });

  it('is judged for every row of the entry', async () => {
    const made = await deleteTicket({}, [{ id: 'n1', author: 'p1' }, { id: 'n2', author: 'p2' }]);
    await made.erase('person', 'p1');
    const result = await made.engine.restore(made.entryId, ORG1_USER);
    expect(result?.emptied).toEqual([{ object: 'ticket_note', id: 'n1', field: 'author' }]);
    expect(made.driver.rowOf('ticket_note', 'n1')).toMatchObject({ author: null });
    expect(made.driver.rowOf('ticket_note', 'n2')).toMatchObject({ author: 'p2' });
  });

  it('CONTROL: rows restored together that name each other keep their links', async () => {
    const made = await deleteTicket({}, [{ id: 'n1', answers: 'n2' }, { id: 'n2', answers: 'n1' }]);
    await expect(made.engine.restore(made.entryId, ORG1_USER)).resolves.not.toHaveProperty('emptied');
    expect(['n1', 'n2'].map((id) => made.driver.rowOf('ticket_note', id)?.answers)).toEqual(['n2', 'n1']);
  });

  it('CONTROL: nothing is emptied and the answer has no such key where every target is there, in the entry, or not to be judged', async () => {
    const made = await deleteTicket({ agent: 'p1', related: 't1', plugin_record: 'x', reporter: 'u_gone', owner_id: 'p3', filed_by: 'p3' });
    await made.erase('person', 'p3');
    // Live, and neither readable to the restorer nor in their organization.
    made.driver.seed('person', { id: 'p1', name: 'p1', organization_id: null });
    const result = await made.engine.restore(made.entryId, ORG1_USER);
    expect(result).not.toHaveProperty('emptied');
    expect(made.ticket()).toMatchObject({ agent: 'p1', related: 't1', plugin_record: 'x', reporter: 'u_gone', owner_id: 'p3', filed_by: 'p3' });
  });

  it('a target in the recycle bin: restoring it afterwards fills the field again', async () => {
    const made = await deleteTicket({ agent: 'p1', watchers: ['p1', 'p2'], parent: 't0' });
    const personEntry = await made.remove('person', 'p1');
    const parentEntry = await made.remove('ticket', 't0');

    const result = await made.engine.restore(made.entryId, ORG1_USER);
    expect(made.ticket()).toMatchObject({ agent: null, watchers: ['p2'], parent: null });
    expect(result?.emptied?.map((e) => e.field)).toEqual(['agent', 'watchers', 'parent']);

    await expect(made.engine.restore(personEntry, ORG1_USER)).resolves.toMatchObject({ relinked: 2 });
    await expect(made.engine.restore(parentEntry, ORG1_USER)).resolves.toMatchObject({ relinked: 1 });
    expect(made.ticket()).toMatchObject({ agent: 'p1', watchers: ['p2', 'p1'], parent: 't0' });
  });

  it('a field somebody filled since is not filled again', async () => {
    const made = await deleteTicket({ agent: 'p1' });
    const personEntry = await made.remove('person', 'p1');
    await made.engine.restore(made.entryId, ORG1_USER);
    await made.engine.update('ticket', { id: 't1', agent: 'p2' } as any, ORG1_USER as any);
    await expect(made.engine.restore(personEntry, ORG1_USER)).resolves.toMatchObject({ relinked: 0 });
    expect(made.ticket()).toMatchObject({ agent: 'p2' });
  });

  it('a restore that fails takes back what it added to the other entry', async () => {
    const made = await deleteTicket({ agent: 'p1' });
    await made.remove('person', 'p1');
    const before = structuredClone([entriesOf(made.driver), made.ticket()]);
    made.engine.on('afterRestore', 'ticket', async () => { throw new Error('no'); });
    await expect(made.engine.restore(made.entryId, ORG1_USER)).rejects.toThrow('no');
    expect([entriesOf(made.driver), made.ticket()]).toEqual(before);
  });

  describe('the other order: the record went while the row was live, and comes back while the row is in the bin', () => {
    /** As the delete of `person` records the multi-valued reference it cleared, which this double's probe does not find. */
    const clearedWatcher = (made: { driver: any }, person: string, id: string) =>
      (entryOf(made.driver, person).snapshot as { clearedReferences: unknown[] }).clearedReferences.push({ object: 'ticket', id, field: 'watchers', value: person });

    /** The ticket `t1`, which names `p1` and `t0`, is live while they are deleted, and is deleted after `between`. */
    async function deleteTargetsFirst(between: (made: Awaited<ReturnType<typeof deleteTicket>>) => Promise<void> = async () => {}) {
      const made = await deleteTicket({});
      await made.engine.restore(made.entryId, ORG1_USER);
      made.driver.seed('ticket', { id: 't1', organization_id: 'org_1', watchers: ['p2'], parent: 't0', related: 't0' });
      const personEntry = await made.remove('person', 'p1');
      clearedWatcher(made, 'p1', 't1');
      const parentEntry = await made.remove('ticket', 't0');
      expect(made.ticket()).toMatchObject({ watchers: ['p2'], parent: null, related: null });
      await between(made);
      return { ...made, personEntry, parentEntry, entryId: await made.remove('ticket', 't1') };
    }

    it('the row is linked again once both are back, in either order, and its answer names no lost link', async () => {
      const first = await deleteTargetsFirst();
      // `relinked` counts live rows, and there is none yet.
      await expect(first.engine.restore(first.personEntry, ORG1_USER)).resolves.toMatchObject({ relinked: 0 });
      await first.engine.restore(first.parentEntry, ORG1_USER);
      await expect(first.engine.restore(first.entryId, ORG1_USER)).resolves.not.toHaveProperty('emptied');
      expect(first.ticket()).toMatchObject({ watchers: ['p2', 'p1'], parent: 't0', related: 't0' });
      expect(entriesOf(first.driver)).toEqual([]);

      const last = await deleteTargetsFirst();
      await last.engine.restore(last.entryId, ORG1_USER);
      await last.engine.restore(last.personEntry, ORG1_USER);
      await last.engine.restore(last.parentEntry, ORG1_USER);
      expect(last.ticket()).toMatchObject({ watchers: ['p2', 'p1'], parent: 't0', related: 't0' });
    });

    it('a field somebody changed before the row was deleted stays as they left it', async () => {
      const made = await deleteTargetsFirst(async ({ engine, driver }) => {
        driver.seed('ticket', { id: 't2', organization_id: 'org_1' });
        await engine.update('ticket', { id: 't1', parent: 't2', watchers: ['p1', 'p3'] } as any, SYSTEM as any);
      });
      await made.engine.restore(made.parentEntry, ORG1_USER);
      await made.engine.restore(made.personEntry, ORG1_USER);
      await made.engine.restore(made.entryId, ORG1_USER);
      expect(made.ticket()).toMatchObject({ parent: 't2', related: 't0', watchers: ['p1', 'p3'] });
    });

    it('a record deleted again before the row is back: the field is empty and named, and filled when that one returns', async () => {
      const made = await deleteTargetsFirst();
      await made.engine.restore(made.parentEntry, ORG1_USER);
      const again = await made.remove('ticket', 't0');
      const result = await made.engine.restore(made.entryId, ORG1_USER);
      expect(result?.emptied).toEqual([{ object: 'ticket', id: 't1', field: 'parent' }, { object: 'ticket', id: 't1', field: 'related' }]);
      await expect(made.engine.restore(again, ORG1_USER)).resolves.toMatchObject({ relinked: 2 });
      expect(made.ticket()).toMatchObject({ parent: 't0', related: 't0' });
    });

    it('several rows that named the record, one of them a line of another entry and one still live', async () => {
      const made = await deleteTicket({});
      const { engine, driver } = made;
      driver.seed('ticket', { id: 't2', organization_id: 'org_1' });
      driver.seed('ticket', { id: 't3', organization_id: 'org_1' });
      for (const id of ['n1', 'n2']) driver.seed('ticket_note', { id, ticket: 't2', author: 'p1', organization_id: 'org_1' });
      const personEntry = await made.remove('person', 'p1');
      for (const id of ['t2', 't3']) clearedWatcher(made, 'p1', id);
      const held = await made.remove('ticket', 't2');
      await expect(engine.restore(personEntry, ORG1_USER)).resolves.toMatchObject({ relinked: 1 });
      await engine.restore(held, ORG1_USER);
      expect(['t2', 't3'].map((id) => driver.rowOf('ticket', id)?.watchers)).toEqual([['p1'], ['p1']]);
      expect(['n1', 'n2'].map((id) => driver.rowOf('ticket_note', id)?.author)).toEqual(['p1', 'p1']);
    });

    it('two records that named each other are linked both ways again, in either order', async () => {
      for (const order of [['a', 'b'], ['b', 'a']]) {
        const made = await deleteTicket({});
        made.driver.seed('ticket', { id: 'a', related: 'b', organization_id: 'org_1' });
        made.driver.seed('ticket', { id: 'b', related: 'a', organization_id: 'org_1' });
        const entry: Record<string, string> = { b: await made.remove('ticket', 'b'), a: await made.remove('ticket', 'a') };
        for (const id of order) await made.engine.restore(entry[id], ORG1_USER);
        expect(['a', 'b'].map((id) => made.driver.rowOf('ticket', id)?.related), order.join()).toEqual(['b', 'a']);
      }
    });

    it('a row that was removed for good is passed over', async () => {
      const made = await deleteTargetsFirst();
      await made.engine.purge(made.entryId, SYSTEM as any);
      await expect(made.engine.restore(made.personEntry, ORG1_USER)).resolves.toMatchObject({ relinked: 0 });
      expect(made.ticket()).toBeUndefined();
    });

    it('a restore that fails takes back what it wrote into the other entry', async () => {
      const made = await deleteTargetsFirst();
      const before = structuredClone(entriesOf(made.driver));
      made.engine.on('afterRestore', 'person', async () => { throw new Error('no'); });
      await expect(made.engine.restore(made.personEntry, ORG1_USER)).rejects.toThrow('no');
      expect(entriesOf(made.driver)).toEqual(before);
    });
  });

  it('the hooks and the event see the row as it is written', async () => {
    const made = await deleteTicket({ agent: 'p1' });
    await made.erase('person', 'p1');
    const seen: unknown[] = [];
    made.engine.on('beforeRestore', 'ticket', async (ctx: any) => { seen.push(ctx.input.data.agent); });
    made.engine.on('afterRestore', 'ticket', async (ctx: any) => { seen.push(ctx.result.agent); });
    const publish = vi.spyOn(made.engine as any, 'publishDataEvent');
    await made.engine.restore(made.entryId, ORG1_USER);
    for (const [action, , input] of publish.mock.calls as any[]) if (action === 'restored') seen.push(input.after.agent);
    expect(seen).toEqual([null, null, null]);
  });

  it('a walk over the recycle bin that is cut off refuses nothing: the field comes back empty, and the log says so', async () => {
    const made = await deleteTicket({ agent: 'p1' });
    await made.erase('person', 'p1');
    // More entries than one page of the walk, from a store that does not apply the walk's key predicate.
    for (let i = 0; i < 250; i++) await made.driver.create('sys_recycle_bin', { id: `x${i}`, object_name: 'other', record_id: `o${i}`, snapshot: { rows: [], clearedReferences: [] } });
    const find = made.driver.find.bind(made.driver);
    made.driver.find = async (o: string, ast: any, ...rest: unknown[]) =>
      find(o, o === 'sys_recycle_bin' && ast?.orderBy ? { ...ast, where: undefined } : ast, ...rest);
    const warn = vi.spyOn((made.engine as any).logger, 'warn');
    const result = await made.engine.restore(made.entryId, ORG1_USER);
    expect(result?.emptied).toEqual([{ object: 'ticket', id: 't1', field: 'agent' }]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('was cut off'), expect.anything());
  });

  it('reads a bounded part of a large recycle bin, and nothing of it for an object the bin never takes', async () => {
    const reads = async (values: Row) => {
      const made = await deleteTicket(values);
      await made.erase('person', 'p1');
      for (let i = 0; i < 2_500; i++) await made.driver.create('sys_recycle_bin', { id: `x${i}`, object_name: 'other', record_id: `o${i}`, snapshot: { rows: [], clearedReferences: [] } });
      const find = vi.spyOn(made.driver, 'find');
      const warn = vi.spyOn((made.engine as any).logger, 'warn');
      const result = await made.engine.restore(made.entryId, ORG1_USER);
      const pages = (find.mock.calls as any[]).filter(([o, ast]) => o === 'sys_recycle_bin' && ast?.orderBy);
      return { emptied: result?.emptied?.map((e) => e.field), pages: pages.length, cutOff: warn.mock.calls.some(([m]) => String(m).includes('was cut off')) };
    };
    expect(await reads({ agent: 'p1' })).toEqual({ emptied: ['agent'], pages: 10, cutOff: true });
    expect(await reads({ unit: 'u_gone' })).toEqual({ emptied: ['unit'], pages: 0, cutOff: false });
  }, 30_000);

  it('the lookup an amount takes its exchange rate through is left as it was', async () => {
    const made = await deleteTicket({ agent: 'p1', corrects: 't0', cost: -10 });
    await made.erase('person', 'p1');
    await made.erase('ticket', 't0');
    const result = await made.engine.restore(made.entryId, ORG1_USER);
    expect(result?.emptied).toEqual([{ object: 'ticket', id: 't1', field: 'agent' }]);
    expect(made.ticket()).toMatchObject({ agent: null, corrects: 't0', cost: -10 });
  });

  describe('a field the restorer may not query is emptied, left out of the answer and counted in the log', () => {
    const refusing = async (error: () => Error) => {
      const made = await deleteTicket({ agent: 'p1', watchers: ['p1'] });
      await made.erase('person', 'p1');
      made.engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
        if (opCtx.object === 'ticket' && opCtx.operation === 'find' && opCtx.context?.isSystem !== true
          && opCtx.ast.orderBy?.some((by: any) => by.field === 'agent')) throw error();
        await next();
      });
      const info = vi.spyOn((made.engine as any).logger, 'info');
      return { ...made, lines: () => info.mock.calls.filter(([m]) => String(m).includes('does not name these fields')).map(([, meta]) => meta) };
    };
    const denied = () => Object.assign(new Error('no'), { code: 'PERMISSION_DENIED', status: 403 });

    it.each([['the read is refused', denied], ['the read fails, which does not end the restore', () => new Error('down')]])('%s', async (_, error) => {
      const made = await refusing(error);
      const result = await made.engine.restore(made.entryId, ORG1_USER);
      expect(result?.emptied).toEqual([{ object: 'ticket', id: 't1', field: 'watchers' }]);
      expect(made.ticket()).toMatchObject({ agent: null, watchers: null });
      expect(made.lines()).toEqual([{ entryId: made.entryId, count: 1, fields: ['ticket.agent'] }]);
    });

    it('a restore that fails logs no such line', async () => {
      const made = await refusing(denied);
      made.engine.on('beforeRestore', 'ticket', async () => { throw new Error('no'); });
      await expect(made.engine.restore(made.entryId, ORG1_USER)).rejects.toThrow('no');
      expect(made.lines()).toEqual([]);
    });
  });

  it('a target that cannot be read refuses nothing: the row comes back as it stood, and the log says so', async () => {
    const made = await deleteTicket({ agent: 'p1' });
    const find = made.driver.find.bind(made.driver);
    made.driver.find = async (o: string, ...rest: unknown[]) => {
      if (o === 'person') throw new DatasourceUnavailableError('crm', 'person', 'remote');
      return find(o, ...rest);
    };
    const warn = vi.spyOn((made.engine as any).logger, 'warn');
    const result = await made.engine.restore(made.entryId, ORG1_USER);
    expect(result).not.toHaveProperty('emptied');
    expect(made.ticket()).toMatchObject({ agent: 'p1' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('did not check that they exist'), expect.objectContaining({ object: 'person' }));
  });
});
