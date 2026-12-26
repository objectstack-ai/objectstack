// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0148 D2] `allowDeleteOwn` on an external datasource a driver plugin
// serves. The key names the owner in the statement that removes the row, and
// the engine sends such a driver no delete by a condition, whatever the driver
// itself offers (`external-driver-floor.ts`). So the key has no say there: the
// owner is refused with the ordinary 403, before anything reaches the remote.
// The controls: the same person, by the same key, deletes the same record from
// an ordinary table, and a holder of `allowDelete` deletes from the remote.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Plugin, PluginContext } from '@objectstack/core';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import type { DriverQuery, IDataDriver } from '@objectstack/spec/contracts';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { bootStack, type VerifyStack } from '@objectstack/verify';

type Row = Record<string, any>;

const DATASOURCE = 'odx_remote';
/** Served by the driver plugin. */
const EXTERNAL = 'odx_external_order';
/** The same object in the app's own database. */
const LOCAL = 'odx_local_order';

const tables: Record<string, Row[]> = { [EXTERNAL]: [] };
const writes: Array<{ method: string; object: string }> = [];

const matches = (row: Row, where: unknown): boolean =>
  Object.entries((where ?? {}) as Row).every(([key, cond]) => {
    if (key === '$and') return (cond as unknown[]).every((w) => matches(row, w));
    if (key === '$or') return (cond as unknown[]).some((w) => matches(row, w));
    if (key.startsWith('$')) throw new Error(`dogfood remote: unsupported combinator ${key}`);
    if (cond === null || typeof cond !== 'object') return (row[key] ?? null) === cond;
    return Object.entries(cond as Row).every(([op, value]) => {
      if (op === '$eq') return (row[key] ?? null) === value;
      if (op === '$in') return (value as unknown[]).includes(row[key]);
      throw new Error(`dogfood remote: unsupported operator ${op} on ${key}`);
    });
  });
const refuse = (what: string) => async (): Promise<never> => { throw new Error(`dogfood remote: ${what} is not part of this fixture`); };

/** An in-memory remote. A write that reaches it lands, and is seen. */
const driver = {
  name: DATASOURCE,
  version: '0.0.1',
  supports: { transactionsUnsupported: true },
  async connect() {},
  async disconnect() {},
  async checkHealth() { return true; },
  async find(object: string, query: DriverQuery = {}) {
    const matched = (tables[object] ?? []).filter((r) => matches(r, query.where));
    const from = typeof query.offset === 'number' ? query.offset : 0;
    const page = typeof query.limit === 'number' ? matched.slice(from, from + query.limit) : matched.slice(from);
    return page.map((r) => ({ ...r }));
  },
  async findOne(object: string, query: DriverQuery = {}) {
    const hit = (tables[object] ?? []).find((r) => matches(r, query.where));
    return hit ? { ...hit } : null;
  },
  async count(object: string, query: DriverQuery = {}) {
    return (tables[object] ?? []).filter((r) => matches(r, query.where)).length;
  },
  async delete(object: string, id: string | number) {
    writes.push({ method: 'delete', object });
    const rows = tables[object] ?? [];
    const at = rows.findIndex((r) => r.id === id);
    if (at >= 0) rows.splice(at, 1);
    return at >= 0;
  },
  async deleteMany(object: string, query: DriverQuery) {
    writes.push({ method: 'deleteMany', object });
    const rows = tables[object] ?? [];
    const kept = rows.filter((r) => !matches(r, query.where));
    tables[object] = kept;
    return rows.length - kept.length;
  },
  async syncSchema() {},
  ...Object.fromEntries(['execute', 'create', 'update', 'upsert', 'bulkCreate', 'bulkUpdate', 'bulkDelete', 'beginTransaction', 'commit', 'rollback', 'dropTable'].map((m) => [m, refuse(m)])),
} as unknown as IDataDriver;

const driverPlugin: Plugin = {
  name: 'com.dogfood.driver-own-delete-remote',
  version: '1.0.0',
  init: async (ctx: PluginContext) => { ctx.registerService(`driver.${DATASOURCE}`, driver); },
};

const people = {
  // Declared, so the remote vouches for both columns.
  owner_id: Field.lookup('sys_user', { label: 'Order owner' }),
  created_by: Field.lookup('sys_user', { label: 'Order creator' }),
};
const objects = [
  ObjectSchema.create({
    name: EXTERNAL, label: 'External order', sharingModel: 'public_read_write',
    datasource: DATASOURCE, external: { remoteName: EXTERNAL, writable: true },
    fields: { name: Field.text({ label: 'Name' }), ...people },
  }),
  ObjectSchema.create({
    name: LOCAL, label: 'Local order', sharingModel: 'public_read_write',
    fields: { name: Field.text({ label: 'Name' }) },
  }),
];

const grants = (more: Row) => ({ [EXTERNAL]: { allowRead: true, ...more }, [LOCAL]: { allowRead: true, ...more } });
const EVERYONE = PermissionSetSchema.parse({ name: 'odx_everyone', label: 'Everyone', objects: grants({ allowDeleteOwn: true }) });
const DELETES = PermissionSetSchema.parse({ name: 'odx_deletes', label: 'Deletes', objects: grants({ allowDelete: true }) });

const SYS = { context: { isSystem: true } };

describe('allowDeleteOwn on an external datasource of a driver plugin', () => {
  let stack: VerifyStack;
  let ql: any;
  const token: Record<string, string> = {};
  const user: Record<string, string> = {};

  const remove = async (who: string, object: string, id: string) => {
    const mark = writes.length;
    const res = await stack.apiAs(token[who], 'DELETE', `/data/${object}/${id}`);
    const answer: any = await res.json().catch(() => ({}));
    return { status: res.status, code: answer.code ?? answer.error?.code ?? null, reached: writes.slice(mark).map((w) => w.method), answer };
  };
  const held = () => tables[EXTERNAL].map((r) => r.id);

  beforeAll(async () => {
    const app = defineStack({
      manifest: { id: 'com.dogfood.own-record-delete-external', namespace: 'odx', version: '0.0.0', type: 'app', name: 'Own record delete, external' },
      datasources: [{
        name: DATASOURCE, label: 'Remote', driver: DATASOURCE, schemaMode: 'external', config: {},
        external: { allowWrites: true, validation: { onMismatch: 'fail', checkOnBoot: false } },
      }],
      objects,
    });
    stack = await bootStack(app, {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, EVERYONE, DELETES],
        fallbackPermissionSet: EVERYONE.name,
      }),
      extraPlugins: [driverPlugin, new AuditPlugin()],
    });
    ql = await stack.kernel.getServiceAsync<any>('objectql');
    await stack.signIn();
    for (const who of ['member', 'manager']) {
      token[who] = await stack.signUp(`${who}@verify.test`);
      user[who] = String((await ql.find('sys_user', { where: { email: `${who}@verify.test` }, limit: 1, ...SYS }))[0].id);
    }
    await ql.insert('sys_user_permission_set', { user_id: user.manager, permission_set: DELETES.name }, SYS);
    tables[EXTERNAL] = [
      { id: '1', name: 'Order 1', owner_id: user.member, created_by: user.member },
      { id: '2', name: 'Order 2', owner_id: user.manager, created_by: user.manager },
    ];
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  it('refuses the owner, and the remote sees no write', async () => {
    const refused = await remove('member', EXTERNAL, '1');
    expect([refused.status, refused.code], JSON.stringify(refused.answer)).toEqual([403, 'PERMISSION_DENIED']);
    expect(refused.reached).toEqual([]);
    expect(held()).toEqual(['1', '2']);
  });

  it('CONTROL: the same key admits the same owner on an ordinary table', async () => {
    const { id } = await ql.insert(LOCAL, { name: 'Order 1', owner_id: user.member, created_by: user.member }, SYS);
    const deleted = await remove('member', LOCAL, String(id));
    expect(deleted.status, JSON.stringify(deleted.answer)).toBe(200);
    expect(await ql.findOne(LOCAL, { where: { id }, ...SYS }) ?? null).toBeNull();
  });

  it('CONTROL: a holder of the delete grant is served, by id', async () => {
    const deleted = await remove('manager', EXTERNAL, '2');
    expect(deleted.status, JSON.stringify(deleted.answer)).toBe(200);
    expect(deleted.reached).toEqual(['delete']);
    expect(held()).toEqual(['1']);
  });
});
