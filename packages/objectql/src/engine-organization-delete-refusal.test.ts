// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24948] The engine never clears a tenant column: deleting a
 * `sys_organization` row that rows still name in their tenant column is
 * refused, whole, before the cascade writes anything.
 *
 * Before, the tenant column's `set_null` default ran on every such row. On a
 * store whose column is NOT NULL that was a constraint failure in the middle
 * of the delete; on a store born nullable it orphaned the rows to NULL. Here
 * the same delete answers 409 `DELETE_RESTRICTED` naming every table with its
 * count, and every row is as it was. The door half (plugin-auth's refusal
 * before better-auth deletes the members) is pinned in
 * `packages/qa/dogfood/test/organization-delete-refuse-nonempty.dogfood.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { ObjectQL } from './engine.js';

type Row = Record<string, unknown>;

const PACKAGE_ID = 'test-24948';
const ORG_ID = 'org_24948';
const OTHER_ORG = 'org_other';

/** An in-memory driver that records every write, so "nothing changed" is observable. */
function makeDriver() {
  const tables: Record<string, Row[]> = {};
  const writes: string[] = [];
  const reads: string[] = [];
  const missing = new Set<string>();
  const rowsOf = (o: string): Row[] => (tables[o] ??= []);
  const matches = (row: Row, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries(where)) {
      if (k === '$and' && !(v as any[]).every((part) => matches(row, part))) return false;
      if (k.startsWith('$')) continue;
      if (v && typeof v === 'object' && '$null' in (v as any)) {
        if (((row[k] ?? null) === null) !== (v as any).$null) return false;
        continue;
      }
      const exp = v && typeof v === 'object' && '$eq' in (v as any) ? (v as any).$eq : v;
      if ((row[k] ?? null) !== (exp ?? null)) return false;
    }
    return true;
  };
  const missingTable = (o: string) =>
    Object.assign(new Error(`SQLITE_ERROR: no such table: ${o}`), { code: 'SQLITE_ERROR' });
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async syncSchema() {},
    async find(o: string, ast: any) {
      reads.push(o);
      if (missing.has(o)) throw missingTable(o);
      const hit = rowsOf(o).filter((r) => matches(r, ast?.where));
      return typeof ast?.limit === 'number' ? hit.slice(0, ast.limit) : hit;
    },
    async findOne(o: string, ast: any) {
      const [first] = await this.find(o, { ...ast, limit: 1 });
      return first ?? null;
    },
    async count(o: string, ast: any) {
      if (missing.has(o)) throw missingTable(o);
      return rowsOf(o).filter((r) => matches(r, ast?.where)).length;
    },
    async create(o: string, data: Row) {
      const row = { ...data, id: String(data.id) };
      rowsOf(o).push(row);
      writes.push(`create ${o}`);
      return row;
    },
    async update(o: string, id: string, data: Row) {
      const rows = rowsOf(o);
      const at = rows.findIndex((r) => r.id === String(id));
      if (at < 0) throw new Error(`not found ${o}/${id}`);
      rows[at] = { ...rows[at], ...data, id: String(id) };
      writes.push(`update ${o}/${id}`);
      return rows[at];
    },
    async upsert(o: string, data: Row) { return this.create(o, data); },
    async delete(o: string, id: string) {
      const rows = rowsOf(o);
      const at = rows.findIndex((r) => r.id === String(id));
      if (at < 0) return false;
      rows.splice(at, 1);
      writes.push(`delete ${o}/${id}`);
      return true;
    },
    async bulkCreate() { return []; }, async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { id: 'trx' }; },
    async commit() {}, async rollback() {},
  };
  return {
    driver,
    writes,
    reads,
    missing,
    rows: (o: string) => rowsOf(o).map((r) => ({ ...r })),
    seed: (o: string, row: Row) => void rowsOf(o).push(row),
  };
}

const ORGANIZATION = {
  name: 'sys_organization',
  label: 'Organization',
  fields: { name: { name: 'name', label: 'Name', type: 'text' as const } },
};

/** Business objects: the registry injects the tenant column `organization_id`. */
const ACCOUNT = {
  name: 'acct',
  label: 'Account',
  fields: { name: { name: 'name', label: 'Name', type: 'text' as const } },
};
const CONTACT = {
  name: 'contact',
  label: 'Contact',
  fields: { name: { name: 'name', label: 'Name', type: 'text' as const } },
};

/** The identity tables' shape: the object DECLARES its own tenant column, `set_null` written out. */
const TEAM = {
  name: 'team',
  label: 'Team',
  fields: {
    name: { name: 'name', label: 'Name', type: 'text' as const },
    organization_id: {
      name: 'organization_id', label: 'Organization', type: 'lookup' as const,
      reference: 'sys_organization', deleteBehavior: 'set_null' as const,
    },
  },
};

/** A cascading child of the organization: it would delete rows if the walk reached it first. */
const ORG_NOTE = {
  name: 'org_note',
  label: 'Organization Note',
  fields: {
    body: { name: 'body', label: 'Body', type: 'text' as const },
    org: { name: 'org', label: 'Organization', type: 'master_detail' as const, reference: 'sys_organization' },
  },
};

/** A lookup to the organization that is NOT a tenant column: its `set_null` is untouched. */
const SESSION = {
  name: 'session_like',
  label: 'Session',
  tenancy: { enabled: false },
  fields: {
    active_organization_id: {
      name: 'active_organization_id', label: 'Active Organization', type: 'lookup' as const,
      reference: 'sys_organization',
    },
  },
};

/** An append-only ledger (the audit bucket): its rows outlive the organization they name. */
const LEDGER = {
  name: 'activity_like',
  label: 'Activity',
  managedBy: 'append-only' as const,
  fields: { summary: { name: 'summary', label: 'Summary', type: 'text' as const } },
};

/** An append-only ledger whose organization lookup is its ATTRIBUTION, not a tenant column (`sys_audit_log.tenant_id`). */
const AUDIT_LIKE = {
  name: 'audit_like',
  label: 'Audit',
  managedBy: 'append-only' as const,
  systemFields: { tenant: false },
  fields: {
    action: { name: 'action', label: 'Action', type: 'text' as const },
    tenant_id: { name: 'tenant_id', label: 'Tenant', type: 'lookup' as const, reference: 'sys_organization', readonly: true },
  },
};

/** Tenancy disabled, with an `organization_id` attribution column (the closed rule of seat decision 6305996369, B5). */
const REQUEST_LIKE = {
  name: 'request_like',
  label: 'Request',
  tenancy: { enabled: false },
  fields: {
    subject: { name: 'subject', label: 'Subject', type: 'text' as const },
    organization_id: { name: 'organization_id', label: 'Organization', type: 'lookup' as const, reference: 'sys_organization' },
  },
};

/**
 * An engine-owned object with a tenant column (`sys_approval_request`): the
 * platform writes its rows, an administrator cannot delete them, and they
 * outlive the organization (seat decision 6307135388).
 */
const APPROVAL_LIKE = {
  name: 'approval_like',
  label: 'Approval request',
  managedBy: 'engine-owned' as const,
  fields: { status: { name: 'status', label: 'Status', type: 'text' as const } },
};
/** Its actions: an append-only ledger (`sys_approval_action`). */
const APPROVAL_ACTION_LIKE = {
  name: 'approval_action_like',
  label: 'Approval action',
  managedBy: 'append-only' as const,
  fields: {
    request_id: { name: 'request_id', label: 'Request', type: 'lookup' as const, reference: 'approval_like' },
    action: { name: 'action', label: 'Action', type: 'text' as const },
  },
};

async function makeEngine(objects: any[]) {
  const engine = new ObjectQL({ logger: { debug() {}, info() {}, warn() {}, error() {} } } as any);
  const store = makeDriver();
  engine.registerDriver(store.driver, true);
  await engine.init();
  for (const o of objects) engine.registry.registerObject(o, PACKAGE_ID);
  store.seed('sys_organization', { id: ORG_ID, name: 'Doomed Org' });
  store.seed('sys_organization', { id: OTHER_ORG, name: 'Other Org' });
  return { engine, store };
}

const deleteOrg = (engine: ObjectQL) =>
  engine.delete('sys_organization', { where: { id: ORG_ID } } as any).then(() => null, (e: any) => e);

describe('[#24948] deleting an organization that rows still name in their tenant column is refused', () => {
  it('refuses with 409 DELETE_RESTRICTED, naming every table with its count', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT, CONTACT]);
    store.seed('acct', { id: 'a1', name: 'A1', organization_id: ORG_ID });
    store.seed('acct', { id: 'a2', name: 'A2', organization_id: ORG_ID });
    store.seed('acct', { id: 'a3', name: 'Elsewhere', organization_id: OTHER_ORG });
    store.seed('contact', { id: 'c1', name: 'C1', organization_id: ORG_ID });

    const err = await deleteOrg(engine);

    expect(err?.code).toBe('DELETE_RESTRICTED');
    expect(err?.status).toBe(409);
    expect(err?.object).toBe('sys_organization');
    expect(err?.dependents).toEqual([
      { object: 'acct', count: 2 },
      { object: 'contact', count: 1 },
    ]);
    // The envelope's own two keys carry the first table.
    expect(err?.dependentObject).toBe('acct');
    expect(err?.dependentCount).toBe(2);
  });

  it('[ADR-0153 D4] names the purge for a synced object, whose rows no delete by hand reaches', async () => {
    const COPY = { ...CONTACT, name: 'order_copy', label: 'Order', managedBy: 'synced' as const };
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT, COPY]);
    store.seed('acct', { id: 'a1', name: 'A1', organization_id: ORG_ID });
    expect((await deleteOrg(engine))?.message).not.toContain('purge');
    const kinds = {
      mapping: ['Rows synced from an external source (order_copy) cannot be deleted by hand: a purge of that sync removes them.', '{ object, mapping, package }'],
      withoutPackage: ['Synced rows that name a mapping but no package (order_copy) cannot be deleted by hand: a purge of that mapping\'s rows with no package removes them.', '{ object, mapping, withoutPackage: true }'],
      withoutSource: ['Synced rows that name no mapping (order_copy) cannot be deleted by hand: a purge of the rows with no source removes them.', '{ object, withoutSource: true }'],
    };
    const said: string[] = [];
    // One more kind of row at a time: each is named once it is there, and none before.
    for (const [kind, row] of Object.entries({
      withoutSource: { _sync_source: null, _sync_source_package: null },
      withoutPackage: { _sync_source: 'orders_pull', _sync_source_package: null },
      mapping: { _sync_source: 'orders_pull', _sync_source_package: 'com.example.erp' },
    })) {
      store.seed('order_copy', { id: `o_${kind}`, name: kind, organization_id: ORG_ID, ...row });
      said.push(kind);
      const err = await deleteOrg(engine);
      for (const [name, [message, body]] of Object.entries(kinds)) {
        expect(err?.message.includes(message), `${name} in the message with ${said}`).toBe(said.includes(name));
        expect(err?.developerMessage.includes(`POST /api/v1/automation/_sync-purge ${body}`), `${name} for the developer with ${said}`).toBe(said.includes(name));
      }
      // An administrator reads the message in the console; the route is the developer's.
      expect(err?.message).not.toContain('/api/');
    }
    expect(await engine.organizationOwnedRowCounts(ORG_ID)).toEqual([
      { object: 'acct', count: 1 }, { object: 'order_copy', count: 3, synced: ['mapping', 'withoutPackage', 'withoutSource'] },
    ]);
  });

  it('[ADR-0153 D4] names no purge for a synced object bound to an external table, which a purge refuses', async () => {
    const fields = { name: { name: 'name', type: 'text' } };
    const external = { managedBy: 'synced' as const, external: { remoteName: 'orders' } };
    // Counted only where the author declares the organization column: the injected one is in no remote table.
    const OWN = { ...CONTACT, ...external, name: 'order_copy', label: 'Order', fields: { ...fields, organization_id: { name: 'organization_id', type: 'lookup', reference: 'sys_organization' } } };
    const INJECTED = { ...CONTACT, ...external, name: 'invoice_copy', label: 'Invoice', fields };
    const { engine, store } = await makeEngine([ORGANIZATION, OWN, INJECTED]);
    store.seed('order_copy', { id: 'o1', name: 'O1', organization_id: ORG_ID });
    store.seed('invoice_copy', { id: 'i1', name: 'I1', organization_id: ORG_ID });
    const err = await deleteOrg(engine);
    expect(err?.code).toBe('DELETE_RESTRICTED');
    expect(err?.dependents).toEqual([{ object: 'order_copy', count: 1 }]);
    expect(`${err?.message} ${err?.developerMessage}`).not.toContain('purge');
    expect(await engine.organizationOwnedRowCounts(ORG_ID)).toEqual([{ object: 'order_copy', count: 1 }]);
  });

  it('changes nothing: the organization, every row and its tenant column are as they were', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT, ORG_NOTE]);
    store.seed('acct', { id: 'a1', name: 'A1', organization_id: ORG_ID });
    // A cascading child the walk would delete if it ran before the refusal.
    store.seed('org_note', { id: 'n1', body: 'keep me', org: ORG_ID, organization_id: ORG_ID });
    const before = {
      org: store.rows('sys_organization'), acct: store.rows('acct'), note: store.rows('org_note'),
    };

    const err = await deleteOrg(engine);

    expect(err?.code).toBe('DELETE_RESTRICTED');
    expect(store.writes).toEqual([]);
    expect(store.rows('sys_organization')).toEqual(before.org);
    expect(store.rows('acct')).toEqual(before.acct);
    expect(store.rows('acct')[0].organization_id).toBe(ORG_ID);
    expect(store.rows('org_note')).toEqual(before.note);
  });

  it('refuses a declared tenant column that writes `set_null` out, as the identity tables do', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, TEAM]);
    store.seed('team', { id: 't1', name: 'Default Team', organization_id: ORG_ID });

    const err = await deleteOrg(engine);

    expect(err?.code).toBe('DELETE_RESTRICTED');
    expect(err?.dependents).toEqual([{ object: 'team', count: 1 }]);
    expect(store.rows('team')[0].organization_id).toBe(ORG_ID);
  });

  it('CONTROL: an empty organization deletes, and a lookup that is not a tenant column is still cleared', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT, TEAM, SESSION]);
    store.seed('acct', { id: 'a3', name: 'Elsewhere', organization_id: OTHER_ORG });
    store.seed('session_like', { id: 's1', active_organization_id: ORG_ID });

    expect(await deleteOrg(engine)).toBeNull();

    expect(store.rows('sys_organization').map((r) => r.id)).toEqual([OTHER_ORG]);
    expect(store.rows('session_like')[0].active_organization_id).toBeNull();
    expect(store.rows('acct')[0].organization_id).toBe(OTHER_ORG);
  });

  it('CONTROL: a table never provisioned holds no row, so it refuses nothing', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT]);
    store.missing.add('acct');

    expect(await deleteOrg(engine)).toBeNull();
    expect(store.rows('sys_organization').map((r) => r.id)).toEqual([OTHER_ORG]);
  });
});

describe('[#24948] an append-only ledger neither refuses the delete nor is cleared by it (seat decision 6305179819)', () => {
  it('deletes an organization only a ledger still names, and keeps the ledger rows naming it', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT, LEDGER]);
    store.seed('activity_like', { id: 'l1', summary: 'organization created', organization_id: ORG_ID });
    store.seed('activity_like', { id: 'l2', summary: 'team created', organization_id: ORG_ID });

    expect(await deleteOrg(engine)).toBeNull();

    expect(store.rows('sys_organization').map((r) => r.id)).toEqual([OTHER_ORG]);
    // Kept, and still naming the deleted organization: never NULL, never deleted.
    expect(store.rows('activity_like').map((r) => [r.id, r.organization_id])).toEqual([
      ['l1', ORG_ID],
      ['l2', ORG_ID],
    ]);
    expect(store.writes.filter((w) => w.includes('activity_like'))).toEqual([]);
  });

  it('CONTROL: beside a ledger, a record still refuses, and only the record is named', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT, LEDGER]);
    store.seed('activity_like', { id: 'l1', organization_id: ORG_ID });
    store.seed('acct', { id: 'a1', organization_id: ORG_ID });

    const err = await deleteOrg(engine);

    expect(err?.code).toBe('DELETE_RESTRICTED');
    expect(err?.dependents).toEqual([{ object: 'acct', count: 1 }]);
    expect(store.writes).toEqual([]);
  });

  it('organizationOwnedRowCounts never counts a ledger', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT, LEDGER]);
    store.seed('activity_like', { id: 'l1', organization_id: ORG_ID });
    expect(await engine.organizationOwnedRowCounts(ORG_ID)).toEqual([]);
  });
});

describe('[#24948] an engine-owned object neither refuses the delete nor is cleared by it (seat decision 6307135388)', () => {
  const seedApproval = (store: ReturnType<typeof makeDriver>) => {
    store.seed('approval_like', { id: 'ar1', status: 'approved', organization_id: ORG_ID });
    store.seed('approval_action_like', { id: 'aa1', request_id: 'ar1', action: 'submit', organization_id: ORG_ID });
    store.seed('approval_action_like', { id: 'aa2', request_id: 'ar1', action: 'approve', organization_id: ORG_ID });
  };

  it('deletes an organization whose only rows are an approval request and its actions, and keeps them naming it', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT, APPROVAL_LIKE, APPROVAL_ACTION_LIKE]);
    seedApproval(store);
    expect(await engine.organizationOwnedRowCounts(ORG_ID)).toEqual([]);

    expect(await deleteOrg(engine)).toBeNull();

    expect(store.rows('sys_organization').map((r) => r.id)).toEqual([OTHER_ORG]);
    // Kept, and still naming the deleted organization: never NULL, never deleted.
    expect(store.rows('approval_like').map((r) => [r.id, r.organization_id])).toEqual([['ar1', ORG_ID]]);
    expect(store.rows('approval_action_like').map((r) => [r.id, r.request_id, r.organization_id])).toEqual([
      ['aa1', 'ar1', ORG_ID],
      ['aa2', 'ar1', ORG_ID],
    ]);
    expect(store.writes.filter((w) => w.includes('approval_'))).toEqual([]);
  });

  it('CONTROL: beside them, a record still refuses, and only the record is named', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT, APPROVAL_LIKE, APPROVAL_ACTION_LIKE]);
    seedApproval(store);
    store.seed('acct', { id: 'a1', organization_id: ORG_ID });

    const err = await deleteOrg(engine);

    expect(err?.code).toBe('DELETE_RESTRICTED');
    expect(err?.dependents).toEqual([{ object: 'acct', count: 1 }]);
    expect(store.writes).toEqual([]);
  });
});

describe('[#24948] references the delete keeps as they are (seat decision 6305996369)', () => {
  it("an append-only ledger's non-tenant lookup keeps naming the deleted organization", async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, AUDIT_LIKE]);
    store.seed('audit_like', { id: 'au1', action: 'org.created', tenant_id: ORG_ID });

    expect(await deleteOrg(engine)).toBeNull();

    expect(store.rows('audit_like')).toEqual([{ id: 'au1', action: 'org.created', tenant_id: ORG_ID }]);
    expect(store.writes.filter((w) => w.includes('audit_like'))).toEqual([]);
  });

  it('an organization_id on a tenancy-disabled object is kept, naming it, and is not counted', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, REQUEST_LIKE, SESSION]);
    store.seed('request_like', { id: 'r1', subject: 'Expense', organization_id: ORG_ID });
    store.seed('session_like', { id: 's1', active_organization_id: ORG_ID });
    expect(await engine.organizationOwnedRowCounts(ORG_ID)).toEqual([]);

    expect(await deleteOrg(engine)).toBeNull();

    expect(store.rows('request_like')[0].organization_id).toBe(ORG_ID);
    // CONTROL: a pointer is still cleared.
    expect(store.rows('session_like')[0].active_organization_id).toBeNull();
  });
});

describe('[#24948] the organization counts carry none of the caller\'s tenant scope (delta review R2)', () => {
  /**
   * A tenant layer: scopes every `acct` read whose context carries a
   * `tenantId` to that organization, as a tenant-scoping middleware does. A caller acting in
   * OTHER_ORG must not read 0 rows for ORG_ID and pass the refusal.
   */
  const scopeByTenant = (engine: ObjectQL) =>
    engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      const tenantId = opCtx.context?.tenantId;
      if (tenantId && opCtx.object === 'acct' && opCtx.ast) {
        opCtx.ast.where = { ...(opCtx.ast.where ?? {}), organization_id: tenantId };
      }
      await next();
    });
  const foreign = { userId: 'u1', tenantId: OTHER_ORG } as any;

  it('organizationOwnedRowCounts counts the organization\'s rows under a foreign tenant scope', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT]);
    scopeByTenant(engine);
    store.seed('acct', { id: 'a1', organization_id: ORG_ID });
    store.seed('acct', { id: 'a2', organization_id: ORG_ID });
    // CONTROL: the tenant layer is live, and scopes this caller's own count away.
    expect(await engine.count('acct', { where: { organization_id: ORG_ID }, context: foreign })).toBe(0);

    expect(await engine.organizationOwnedRowCounts(ORG_ID, { context: foreign })).toEqual([{ object: 'acct', count: 2 }]);
  });

  it('the engine refusal still refuses a caller scoped to another organization', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT]);
    scopeByTenant(engine);
    store.seed('acct', { id: 'a1', organization_id: ORG_ID });

    const err: any = await engine
      .delete('sys_organization', { where: { id: ORG_ID }, context: { ...foreign, isSystem: true } } as any)
      .then(() => null, (e: any) => e);

    expect(err?.code).toBe('DELETE_RESTRICTED');
    expect(err?.dependents?.map((d: { object: string }) => d.object)).toEqual(['acct']);
    expect(store.writes).toEqual([]);
  });
});

describe('[#24948] the predicate path is refused for an organization', () => {
  it('a multi delete of sys_organization is refused, by id only, before anything is written', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT]);
    const err: any = await engine
      .delete('sys_organization', { where: { name: 'Doomed Org' }, multi: true } as any)
      .then(() => null, (e: any) => e);

    expect(err?.code).toBe('DELETE_RESTRICTED');
    expect(err?.status).toBe(409);
    expect(err?.message).toContain('by id');
    expect(store.writes).toEqual([]);
    expect(store.rows('sys_organization').map((r) => r.id)).toEqual([ORG_ID, OTHER_ORG]);
  });

  it('CONTROL: a multi delete of another object is not refused by this rule', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT]);
    store.seed('acct', { id: 'a1', name: 'gone', organization_id: OTHER_ORG });
    const err = await engine
      .delete('acct', { where: { name: 'gone' }, multi: true } as any)
      .then(() => null, (e: any) => e);
    expect(err?.code).not.toBe('DELETE_RESTRICTED');
  });
});

describe('[#24948] the engine refusal counts, it does not read rows', () => {
  it('refusing an organization that owns rows issues no row read of the owning table', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT]);
    for (let i = 0; i < 5; i++) store.seed('acct', { id: `a${i}`, organization_id: ORG_ID });
    store.reads.length = 0;

    const err = await deleteOrg(engine);

    expect(err?.dependents).toEqual([{ object: 'acct', count: 5 }]);
    expect(store.reads.filter((o) => o === 'acct')).toEqual([]);
  });
});

describe('[#24948] organizationOwnedRowCounts: the question plugin-auth asks before anything is deleted', () => {
  it('counts each table holding rows for the organization, and skips excluded and empty ones', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT, CONTACT, TEAM, SESSION]);
    store.seed('acct', { id: 'a1', organization_id: ORG_ID });
    store.seed('acct', { id: 'a2', organization_id: ORG_ID });
    store.seed('acct', { id: 'a3', organization_id: OTHER_ORG });
    store.seed('team', { id: 't1', organization_id: ORG_ID });
    store.seed('session_like', { id: 's1', active_organization_id: ORG_ID });

    expect(await engine.organizationOwnedRowCounts(ORG_ID)).toEqual([
      { object: 'acct', count: 2 },
      { object: 'team', count: 1 },
    ]);
    expect(await engine.organizationOwnedRowCounts(ORG_ID, { exclude: ['team'] })).toEqual([
      { object: 'acct', count: 2 },
    ]);
    expect(await engine.organizationOwnedRowCounts(OTHER_ORG)).toEqual([{ object: 'acct', count: 1 }]);
    // Reads only: the count wrote nothing.
    expect(store.writes).toEqual([]);
  });

  it('reads a table never provisioned as holding no row', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT]);
    store.missing.add('acct');
    expect(await engine.organizationOwnedRowCounts(ORG_ID)).toEqual([]);
  });
});

/** An organization's units of measure (`sys_unit`, platform-objects'): the registry injects the tenant column. */
const UNIT = {
  name: 'sys_unit',
  label: 'Unit of Measure',
  fields: {
    code: { name: 'code', label: 'Code', type: 'text' as const },
    retired: { name: 'retired', label: 'Retired', type: 'boolean' as const },
  },
};

describe('[ruling 7035627429, option B] an organization delete removes its units, the one exemption from the sys_unit delete refusal', () => {
  type Thrown = { code?: string; status?: number } | null;
  const envelope = (e: Thrown) => e && { code: e.code, status: e.status };
  const refusalOf = (p: Promise<unknown>): Promise<Thrown> => p.then(() => null, (e) => e as Thrown);
  const REFUSED = { code: 'ERR_UNIT_DELETE_REFUSED', status: 405 };
  const seedUnits = (store: ReturnType<typeof makeDriver>) => {
    store.seed('sys_unit', { id: 'u1', code: 'JIN1', retired: false, organization_id: ORG_ID });
    store.seed('sys_unit', { id: 'u2', code: 'SACK_50', retired: true, organization_id: ORG_ID });
    store.seed('sys_unit', { id: 'u3', code: 'TAEL_1', retired: false, organization_id: OTHER_ORG });
  };
  /** The callers a direct delete is refused for: a user, a system writer and a system automation run. */
  const CALLERS: Array<[string, Record<string, unknown>]> = [
    ['a user', { userId: 'u_admin', tenantId: ORG_ID }],
    ['a system writer', { isSystem: true, tenantId: ORG_ID }],
    ['a system automation run', { isSystem: true, actor: 'svc:flow:units_cleanup', tenantId: ORG_ID }],
  ];

  it('deletes an organization whose only rows are its units, removing every one, retired included; another organization\'s unit stays', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT, UNIT]);
    seedUnits(store);
    const marked: unknown[] = [];
    engine.registerHook('beforeDelete', async (ctx: any) => { marked.push(ctx.referentialCascadeDelete); }, { object: 'sys_unit' });

    expect(await deleteOrg(engine)).toBeNull();

    expect(store.rows('sys_organization').map((r) => r.id)).toEqual([OTHER_ORG]);
    expect(store.rows('sys_unit').map((r) => [r.id, r.organization_id])).toEqual([['u3', OTHER_ORG]]);
    // Each unit through the engine's delete, as a cascade child: its hooks carry the marker.
    expect(store.writes).toEqual(['delete sys_unit/u1', 'delete sys_unit/u2', `delete sys_organization/${ORG_ID}`]);
    expect(marked).toEqual([true, true]);
  });

  it('still refuses an organization that owns another record: 409 DELETE_RESTRICTED naming only that record, every unit kept', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT, UNIT]);
    seedUnits(store);
    store.seed('acct', { id: 'a1', organization_id: ORG_ID });

    const err: any = await deleteOrg(engine);

    expect(envelope(err)).toEqual({ code: 'DELETE_RESTRICTED', status: 409 });
    expect(err?.dependents).toEqual([{ object: 'acct', count: 1 }]);
    expect(store.writes).toEqual([]);
    expect(store.rows('sys_unit').map((r) => r.id)).toEqual(['u1', 'u2', 'u3']);
    expect(store.rows('sys_organization').map((r) => r.id)).toEqual([ORG_ID, OTHER_ORG]);
  });

  it('organizationOwnedRowCounts does not count units, and counts the record beside them', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, ACCOUNT, UNIT]);
    seedUnits(store);
    expect(await engine.organizationOwnedRowCounts(ORG_ID)).toEqual([]);
    store.seed('acct', { id: 'a1', organization_id: ORG_ID });
    expect(await engine.organizationOwnedRowCounts(ORG_ID)).toEqual([{ object: 'acct', count: 1 }]);
  });

  it.each(CALLERS)('refuses a direct delete of a unit by %s, by id and batched, nothing removed', async (_who, context) => {
    const { engine, store } = await makeEngine([ORGANIZATION, UNIT]);
    seedUnits(store);
    expect(envelope(await refusalOf(engine.delete('sys_unit', { where: { id: 'u1' }, context } as any)))).toEqual(REFUSED);
    expect(envelope(await refusalOf(engine.delete('sys_unit', { where: { id: { $in: ['u1', 'u2'] } }, multi: true, context } as any)))).toEqual(REFUSED);
    expect(store.writes).toEqual([]);
  });

  it('refuses a delete inside a cascade token the organization delete did not issue', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, UNIT]);
    seedUnits(store);
    // The engine's own token store, reached around its `private`: a generic
    // cascade token for exactly this unit is not the organization's removal.
    const issued = (engine as any).cascadeIssuedDeletes;
    const forged = await refusalOf(issued.run(
      { object: 'sys_unit', id: 'u1', claimed: false },
      () => engine.delete('sys_unit', { where: { id: 'u1' }, context: { isSystem: true, tenantId: ORG_ID } } as any),
    ));
    expect(envelope(forged)).toEqual(REFUSED);
    expect(store.rows('sys_unit').map((r) => r.id)).toEqual(['u1', 'u2', 'u3']);
  });

  it('refuses every direct delete of a unit while its organization\'s delete is in flight, and the delete still removes them all', async () => {
    const { engine, store } = await makeEngine([ORGANIZATION, UNIT]);
    seedUnits(store);
    const seen: Array<[string, Thrown]> = [];
    const attempt = async (label: string, run: () => Promise<unknown>) => { seen.push([label, await refusalOf(run())]); };
    // Before the walk: the organization's own hook, under each caller.
    engine.registerHook('beforeDelete', async () => {
      for (const [who, context] of CALLERS) {
        await attempt(`org hook, ${who}, by id`, () => engine.delete('sys_unit', { where: { id: 'u1' }, context } as any));
        await attempt(`org hook, ${who}, batched`, () => engine.delete('sys_unit', { where: { id: { $in: ['u1', 'u2'] } }, multi: true, context } as any));
      }
    }, { object: 'sys_organization' });
    // Inside the removal of a unit: that unit's own hook, on its sibling and on itself (once: a
    // delete the refusal let through would re-enter this hook).
    let entered = false;
    engine.registerHook('beforeDelete', async (ctx: any) => {
      if (ctx.input?.id !== 'u1' || entered) return;
      entered = true;
      const context = { isSystem: true, tenantId: ORG_ID };
      await attempt('unit hook, sibling by id', () => engine.delete('sys_unit', { where: { id: 'u2' }, context } as any));
      await attempt('unit hook, itself by id', () => engine.delete('sys_unit', { where: { id: 'u1' }, context } as any));
      await attempt('unit hook, batched', () => engine.delete('sys_unit', { where: { id: { $in: ['u2'] } }, multi: true, context } as any));
    }, { object: 'sys_unit' });

    expect(await deleteOrg(engine)).toBeNull();

    expect(seen).toHaveLength(9);
    for (const [label, thrown] of seen) expect(envelope(thrown), label).toEqual(REFUSED);
    expect(store.writes).toEqual(['delete sys_unit/u1', 'delete sys_unit/u2', `delete sys_organization/${ORG_ID}`]);
    expect(store.rows('sys_unit').map((r) => r.id)).toEqual(['u3']);
  });
});
