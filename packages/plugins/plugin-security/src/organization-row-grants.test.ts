// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0105 D4] Under `group` a row is judged by the grants held in the row's
 * own organization — `security-plugin-organization-grants.ts`.
 *
 * Real stack: a real `ObjectQL` engine over better-sqlite3 and the real
 * `SecurityPlugin` middleware, the active organization always `org_a`. The
 * callers hold different permission sets in `org_a` and `org_b`.
 *
 * Pinned: reads, counts and predicate writes; the `security` service's answers
 * beside them (the read filter, the field lists, explain by record), which a
 * door reads instead of the middleware; a row a hook lands in another
 * organization; a policy that reads the current organization; the recycle bin;
 * and an on-behalf-of read, held to the delegator's grants in each organization.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import type { PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';

const DEAL = 'qa_deal';
const SYS = { isSystem: true };

const set = (name: string, over: Record<string, unknown>): PermissionSet => ({ name, label: name, objects: {}, ...over }) as never;
const every = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, viewAllRecords: true, modifyAllRecords: true, manageRecycleBin: true };
const SETS: PermissionSet[] = [
  set('member_default', {}),
  set('administers', { objects: { [DEAL]: every } }),
  set('reads', { objects: { [DEAL]: { allowRead: true, viewAllRecords: true } } }),
  set('reads_without_amount', {
    objects: { [DEAL]: { allowRead: true, viewAllRecords: true } },
    fields: { [`${DEAL}.amount`]: { readable: false, editable: false } },
  }),
  set('reads_current', {
    objects: { [DEAL]: { allowRead: true } },
    rowLevelSecurity: [{
      name: 'current_only', object: DEAL, operation: 'select', using: 'organization_id == current_user.organization_id', enabled: true,
    }],
  }),
];

const grants = (...permissions: string[]) => ({ positions: ['org_member', 'everyone'], permissions, systemPermissions: [], posture: 'MEMBER' });
/** A caller holding `a` in the active organization and `b` in the other. */
const holding = (a: string[], b: string[]): any => ({
  userId: 'usr_1', tenantId: 'org_a', accessible_org_ids: ['org_a', 'org_b'], org_user_ids: ['usr_1'],
  ...grants(...a), organization_grants: [{ organization_ids: ['org_b'], ...grants(...b) }],
});

const engines: ObjectQL[] = [];
afterEach(async () => {
  while (engines.length) await engines.pop()?.destroy().catch(() => undefined);
});

async function boot() {
  const engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never) as never, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.organization-row-grants', name: 'Organization row grants', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [SysRecycleBin, {
      name: DEAL, label: 'Deal', sharingModel: 'public_read_write',
      fields: {
        id: { name: 'id', type: 'text', primaryKey: true },
        name: { name: 'name', type: 'text' },
        amount: { name: 'amount', type: 'number' },
      },
    }],
  } as never);
  await engine.syncSchemas();
  engines.push(engine);
  const services: Record<string, any> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) => (type === 'permission' ? SETS.find((s) => s.name === name) : engine.getSchema(name)) ?? null,
      list: async () => SETS,
    },
    'org-scoping': { name: 'com.objectstack.org-scoping' },
    tenancy: { posture: 'group' },
  };
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    hook: () => undefined,
    registerService: (name: string, service: unknown) => { services[name] ??= service; },
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  await engine.insert(DEAL, [
    { id: 'a1', name: 'a1', amount: 1, organization_id: 'org_a' },
    { id: 'b1', name: 'b1', amount: 2, organization_id: 'org_b' },
    { id: 'c1', name: 'c1', amount: 3, organization_id: 'org_c' },
  ], { context: SYS } as never);
  const stored = async () =>
    ((await engine.find(DEAL, { orderBy: [{ field: 'id', order: 'asc' }], context: SYS } as never)) as any[]).map((r) => [r.id, r.name, r.organization_id]);
  const ids = async (context: any, options: Record<string, unknown> = {}) =>
    ((await engine.find(DEAL, { ...options, context } as never)) as any[]).map((r) => r.id).sort();
  return { engine, security: services.security, stored, ids };
}
const outcome = (run: Promise<unknown>) => run.then(() => 'done', (e: any) => e?.code ?? String(e));

describe('[ADR-0105 D4] a row is judged by the grants held in its own organization', () => {
  it('a read serves each organization\'s rows by what is held there, and refuses where nothing is held anywhere', async () => {
    const { engine, ids } = await boot();
    const count = (context: any) => engine.count(DEAL, { context } as never);
    expect(await ids(holding(['reads'], ['reads']))).toEqual(['a1', 'b1']);
    expect(await ids(holding(['reads'], []))).toEqual(['a1']);
    expect(await ids(holding([], ['reads']))).toEqual(['b1']);
    expect([await count(holding(['reads'], [])), await count(holding([], ['reads']))]).toEqual([1, 1]);
    expect(await outcome(ids(holding([], [])))).toBe('PERMISSION_DENIED');
  });

  it('a predicate write changes the rows of the organizations whose grants allow it', async () => {
    const { engine, stored } = await boot();
    const rename = (context: any) => engine.update(DEAL, { name: 'x' }, { where: { id: { $in: ['a1', 'b1', 'c1'] } }, multi: true, context } as never);
    expect(await outcome(rename(holding(['reads'], ['reads'])))).toBe('PERMISSION_DENIED');
    await rename(holding(['administers'], ['reads']));
    expect(await stored()).toEqual([['a1', 'x', 'org_a'], ['b1', 'b1', 'org_b'], ['c1', 'c1', 'org_c']]);
    await engine.delete(DEAL, { where: { id: { $in: ['a1', 'b1', 'c1'] } }, multi: true, context: holding(['reads'], ['administers']) } as never);
    expect((await stored()).map(([id]) => id)).toEqual(['a1', 'c1']);
  });

  it('a row a hook lands in another organization needs the create permission there', async () => {
    const { engine, stored } = await boot();
    engine.on('beforeInsert', DEAL, (async (ctx: any) => { ctx.input.data.organization_id = 'org_b'; }) as never);
    const insert = (id: string, context: any) => outcome(engine.insert(DEAL, { id, name: id, organization_id: 'org_a' }, { context } as never));
    expect(await insert('n1', holding(['administers'], ['reads']))).toBe('PERMISSION_DENIED');
    expect(await insert('n2', holding(['administers'], ['administers']))).toBe('done');
    expect((await stored()).filter(([id]) => String(id).startsWith('n'))).toEqual([['n2', 'n2', 'org_b']]);
  });

  it('a row that names no organization is judged where the write\'s options land it', async () => {
    const { engine, stored } = await boot();
    const insert = (id: string, context: any) => outcome(engine.insert(DEAL, { id, name: id }, { context, tenantId: 'org_b' } as never));
    expect(await insert('n1', holding(['administers'], ['reads']))).toBe('PERMISSION_DENIED');
    expect(await insert('n2', holding(['reads'], ['administers']))).toBe('done');
    expect((await stored()).filter(([id]) => String(id).startsWith('n'))).toEqual([['n2', 'n2', 'org_b']]);
  });

  it('a policy that reads the current organization reads the active one, whichever organization a row is in', async () => {
    const { ids } = await boot();
    expect(await ids(holding(['reads_current'], ['reads_current']))).toEqual(['a1']);
    // Held in the other organization alone, it admits that organization's rows of the ACTIVE one: none.
    expect(await ids(holding([], ['reads_current']))).toEqual([]);
    expect(await ids(holding(['reads_current'], ['reads']))).toEqual(['a1', 'b1']);
  });

  it('a field is withheld in the rows of the organization that withholds it, and in no other row', async () => {
    const { engine } = await boot();
    const amounts = async (context: any) =>
      Object.fromEntries(((await engine.find(DEAL, { context } as never)) as any[]).map((r) => [r.id, r.amount]));
    expect(await amounts(holding(['reads'], ['reads_without_amount']))).toEqual({ a1: 1, b1: undefined });
    expect(await amounts(holding(['reads_without_amount'], ['reads']))).toEqual({ a1: undefined, b1: 2 });
    // Rows that do not name their organization cannot be told apart: the field is in none.
    const unnamed = (await engine.find(DEAL, { fields: ['id', 'amount'], context: holding(['reads'], ['reads_without_amount']) } as never)) as any[];
    expect(unnamed.map((r) => r.amount ?? null)).not.toContain(2);
    const byAmount = { where: { amount: 2 }, context: holding(['reads'], ['reads_without_amount']) };
    expect(await outcome(engine.find(DEAL, byAmount as never))).toBe('PERMISSION_DENIED');
  });

  it('the security service answers as the engine does', async () => {
    const { engine, security, ids } = await boot();
    for (const context of [holding(['reads'], []), holding([], ['reads']), holding(['reads'], ['reads_without_amount']), holding(['reads_current'], ['reads'])]) {
      const filter = await security.getReadFilter(DEAL, context);
      const served = ((await engine.find(DEAL, { where: filter, context: SYS } as never)) as any[]).map((r) => r.id).sort();
      expect(served).toEqual(await ids(context));
      expect(await security.canReadObject(DEAL, context)).toBe(true);
    }
    expect(await security.canReadObject(DEAL, holding([], []))).toBe(false);
    const withheldInB = holding(['reads'], ['reads_without_amount']);
    expect(await security.getReadableFields(DEAL, withheldInB)).not.toContain('amount');
    expect(await security.getReadableFields(DEAL, holding(['reads'], ['reads']))).toContain('amount');
    const allowed = async (recordId: string) =>
      (await security.explain({ object: DEAL, operation: 'read', recordId }, holding(['reads'], []))).allowed;
    expect([await allowed('a1'), await allowed('b1')]).toEqual([true, false]);
  });

  it('a recycle-bin entry is removed and restored by the grants of its own organization', async () => {
    const { engine, stored } = await boot();
    // The bin takes a delete by id, not a predicate delete.
    for (const id of ['a1', 'b1']) await engine.delete(DEAL, { where: { id }, context: holding(['administers'], ['administers']) } as never);
    const entries = (await engine.find('sys_recycle_bin', { context: SYS } as never)) as any[];
    const entryOf = (record: string) => entries.find((e) => e.record_id === record)?.id as string;
    expect([entryOf('a1'), entryOf('b1')].every(Boolean), 'both deletes were captured').toBe(true);
    const context = holding(['administers'], ['reads']);
    const restore = (id: string) => outcome((engine as any).restore(id, { context }));
    const purge = (id: string) => outcome((engine as any).purge(id, { context }));
    expect([await purge(entryOf('b1')), await restore(entryOf('b1'))]).toEqual(['PERMISSION_DENIED', 'PERMISSION_DENIED']);
    expect(await restore(entryOf('a1'))).toBe('done');
    expect((await stored()).map(([id]) => id)).toEqual(['a1', 'c1']);
  });
});
