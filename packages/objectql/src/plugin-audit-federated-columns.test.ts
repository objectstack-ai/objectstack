// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42787] The audit stamps write only the columns a federated object has.
 *
 * The registry injects `created_at` / `updated_at` / `created_by` /
 * `updated_by` into every object, ADR-0015 `external` ones included, and the
 * platform provisions no storage for those. The stamps wrote all four onto
 * every row, so a create or an update of a writable imported table named
 * columns the remote does not have and the database refused the statement.
 *
 * The rig boots the real `ObjectQLPlugin`, because the stamps under test are
 * its `sys_stamp_audit_insert` / `sys_stamp_audit_update` hooks. What reaches
 * the driver is the statement's column list, so the payload is the verdict.
 * The same writes against real tables are
 * `packages/qa/dogfood/test/federated-writes-stamp-only-real-columns.dogfood.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from './plugin.js';
import { ObjectQL } from './engine.js';

const REMOTE = 'audit-federated';
const ACTOR = 'u_actor';
const PAST = '1999-01-01T00:00:00.000Z';
const AUDIT = ['created_at', 'created_by', 'updated_at', 'updated_by'];

const title = { name: 'title', label: 'Title', type: 'text' };
const objects = {
  /** Imported, no audit column on the remote. */
  plain: { external: { remoteName: 'plain', writable: true }, fields: { title } },
  /** Imported, two audit columns on the remote: the author's own declarations. */
  declared: {
    external: { remoteName: 'declared', writable: true },
    fields: {
      title,
      created_at: { name: 'created_at', label: 'Remote created', type: 'datetime' },
      updated_by: { name: 'updated_by', label: 'Remote editor', type: 'text' },
    },
  },
  /** Imported, the remote's `LAST_CHANGE` named as the backing of the injected `updated_at`. */
  mapped: { external: { remoteName: 'mapped', writable: true, columnMap: { LAST_CHANGE: 'updated_at' } }, fields: { title } },
  /** The control: the platform makes this table. */
  local: { fields: { title } },
};

describe('[#42787] audit stamps on a federated object', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  const rows = new Map<string, Record<string, unknown>>();
  let written: Array<{ object: string; data: Record<string, unknown> }> = [];

  beforeAll(async () => {
    const where = (row: Record<string, unknown>, w: Record<string, unknown> = {}) =>
      Object.entries(w).every(([k, v]) => {
        if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
        return row[k] === v;
      });
    const of = (object: string, ast: any) =>
      [...rows.entries()].filter(([k, r]) => k.startsWith(`${object}/`) && where(r, ast?.where)).map(([, r]) => ({ ...r }));
    let seq = 0;
    const driver: any = {
      name: REMOTE, version: '1.0.0', supports: {},
      connect: async () => {}, disconnect: async () => {}, syncSchema: async () => {},
      find: async (o: string, ast: any) => of(o, ast),
      findOne: async (o: string, ast: any) => of(o, ast)[0] ?? null,
      count: async (o: string, ast: any) => of(o, ast).length,
      create: async (object: string, data: Record<string, unknown>) => {
        written.push({ object, data: { ...data } });
        const row = { ...data, id: data.id ?? `r_${++seq}` };
        rows.set(`${object}/${row.id}`, row);
        return { ...row };
      },
      update: async (object: string, id: string, data: Record<string, unknown>) => {
        written.push({ object, data: { ...data } });
        const row = { ...rows.get(`${object}/${id}`), ...data, id };
        rows.set(`${object}/${id}`, row);
        return { ...row };
      },
      delete: async () => true,
    };
    kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use({
      name: 'audit-federated-driver', type: 'driver', version: '1.0.0',
      init: async (ctx: any) => { ctx.registerService(`driver.${REMOTE}`, driver); },
    } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    for (const [name, def] of Object.entries(objects)) {
      ql.registry.registerObject({ name, label: name, datasource: REMOTE, tenancy: { enabled: false }, ...def } as any, 'test', 'test');
    }
    // A federated parent with a roll-up column, and the platform's own child of it.
    ql.registry.registerObject({
      name: 'parent', label: 'Parent', datasource: REMOTE, external: { remoteName: 'parent', writable: true },
      fields: {
        title,
        lines: { name: 'lines', label: 'Lines', type: 'summary', summaryOperations: { object: 'line', function: 'count' } },
      },
    } as any, 'test', 'test');
    ql.registry.registerObject({
      name: 'line', label: 'Line', datasource: REMOTE,
      fields: { title, parent: { name: 'parent', label: 'Parent', type: 'lookup', reference: 'parent' } },
    } as any, 'test', 'test');
  });

  afterAll(async () => {
    if (kernel?.getState() === 'running') await kernel.shutdown();
  });

  beforeEach(() => { written = []; });

  const auditOf = (data: Record<string, unknown>) => AUDIT.filter((c) => c in data);
  const as = (extra: Record<string, unknown> = {}) => ({ context: { userId: ACTOR, ...extra } }) as never;

  it('the registry does inject the audit columns into the federated object (the premise)', () => {
    expect(Object.keys((ql.getSchema('plain') as any).fields)).toEqual(expect.arrayContaining(AUDIT));
  });

  it.each([
    ['plain', [], []],
    ['declared', ['created_at', 'updated_by'], ['updated_by']],
    ['mapped', ['updated_at'], ['updated_at']],
    ['local', AUDIT, ['updated_at', 'updated_by']],
  ])('%s: a create stamps %j and an update stamps %j', async (object, onCreate, onUpdate) => {
    const row = (await ql.insert(object, { title: 'a' }, as())) as { id: string };
    await ql.update(object, { id: row.id, title: 'b' }, as());

    expect(written.map((w) => auditOf(w.data))).toEqual([onCreate, onUpdate]);
    for (const { data } of written) {
      if ('updated_by' in data) expect(data.updated_by).toBe(ACTOR);
      if ('updated_at' in data) expect(Date.parse(String(data.updated_at))).toBeGreaterThan(Date.parse(PAST));
    }
  });

  it('a batch create stamps no row of the imported table', async () => {
    await ql.insert('plain', [{ title: 'a' }, { title: 'b' }], as());
    expect(written.map((w) => auditOf(w.data))).toEqual([[], []]);
  });

  it("a historical import invents no timestamp the table cannot hold, and keeps the declared column's own", async () => {
    await ql.insert('plain', { title: 'a' }, as({ preserveAudit: true }));
    await ql.insert('declared', { title: 'a', created_at: PAST }, as({ preserveAudit: true }));
    expect(auditOf(written[0]!.data)).toEqual([]);
    expect(written[1]!.data.created_at).toBe(PAST);
  });

  it("a roll-up recompute writes the imported parent's column and no audit stamp", async () => {
    const parent = (await ql.insert('parent', { title: 'p' }, as())) as { id: string };
    written = [];
    await ql.insert('line', { title: 'l', parent: parent.id }, as());
    const recompute = written.filter((w) => w.object === 'parent');
    expect(recompute.map((w) => w.data.lines)).toEqual([1]);
    expect(auditOf(recompute[0]!.data)).toEqual([]);
  });
});
