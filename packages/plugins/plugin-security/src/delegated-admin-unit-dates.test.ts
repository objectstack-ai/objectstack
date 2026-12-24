// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
/**
 * ADR-0090 D12 — a business unit membership counts within its dates, at the
 * delegated administration gate.
 *
 * A delegate GIVES a position or a permission set to the people whose membership
 * in the delegated subtree counts today. What takes away — removing an
 * assignment or a grant, or moving it to somebody else — is judged on the
 * recorded memberships, ended ones included, so a leaver's assignments and
 * grants never lose the delegate who may remove them.
 */
import { describe, expect, it } from 'vitest';
import { DelegatedAdminGate } from './delegated-admin-gate';
import { bindCatalogFromTables } from './__tests__/security-catalog.testkit.js';

const NOW = Date.parse('2026-07-15T12:00:00.000Z');
const DAY = 86_400_000;
const iso = (days: number) => new Date(NOW + days * DAY).toISOString();
const ORG = 'org_a';
const SCOPE = {
  businessUnit: 'east', includeSubtree: true, manageAssignments: true, assignablePermissionSets: ['sales_user'],
};

type Dates = { effective_from?: string | null; effective_to?: string | null };

/** The membership of `u_target` in `east_sales`, as each case records it. */
const MEMBERSHIPS = {
  'one that ended': { effective_to: iso(-1) },
  'one that ends now': { effective_to: new Date(NOW).toISOString() },
  'one that has not begun': { effective_from: iso(1) },
} satisfies Record<string, Dates>;
const COUNTING = {
  'one with no dates': {},
  'one with cleared dates': { effective_from: '', effective_to: '' },
  'one that began and ends later': { effective_from: iso(-1), effective_to: iso(1) },
  'one that begins now': { effective_from: new Date(NOW).toISOString() },
} satisfies Record<string, Dates>;

/** `hq` over `east` (over `east_sales`) and `west`; a delegate over `east`. */
function harness(target: Dates | null, primary: string | null = null) {
  const tables: Record<string, any[]> = {
    sys_business_unit: [
      { id: 'bu_hq', name: 'hq', parent_business_unit_id: null, organization_id: ORG },
      { id: 'bu_east', name: 'east', parent_business_unit_id: 'bu_hq', organization_id: ORG },
      { id: 'bu_es', name: 'east_sales', parent_business_unit_id: 'bu_east', organization_id: ORG },
      { id: 'bu_west', name: 'west', parent_business_unit_id: 'bu_hq', organization_id: ORG },
    ],
    sys_position: [{ id: 'pos_sales', name: 'sales_rep', delegatable: true }],
    sys_permission_set: [{ id: 'ps_sales', name: 'sales_user' }],
    sys_position_permission_set: [{ id: 'b1', position_id: 'pos_sales', permission_set_id: 'ps_sales' }],
    sys_user: [{ id: 'u_delegate' }, { id: 'u_inside' }, { id: 'u_target', primary_business_unit_id: primary }],
    sys_business_unit_member: [
      { id: 'm_inside', business_unit_id: 'bu_es', user_id: 'u_inside' },
      ...(target ? [{ id: 'm_target', business_unit_id: 'bu_es', user_id: 'u_target', ...target }] : []),
    ],
    sys_user_position: [
      { id: 'a_target', user_id: 'u_target', position: 'sales_rep', business_unit_id: 'bu_es', organization_id: ORG },
    ],
    sys_user_permission_set: [{ id: 'g_target', user_id: 'u_target', permission_set: 'sales_user' }],
  };
  const matches = (row: any, where: any) => Object.entries(where ?? {}).every(([key, value]) => {
    if (key.startsWith('$')) throw new Error(`fake driver: unsupported operator ${key}`);
    return Array.isArray((value as any)?.$in) ? (value as any).$in.includes(row[key]) : row[key] === value;
  });
  const ql: any = {
    async find(object: string, opts: any) {
      const rows = (tables[object] ?? []).filter((row) => matches(row, opts?.where));
      return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
    },
    async findOne(object: string, opts: any) {
      return (tables[object] ?? []).find((row) => matches(row, opts?.where)) ?? null;
    },
  };
  bindCatalogFromTables(ql, tables);
  const sets = [{ name: 'east_admin', objects: {}, adminScope: SCOPE }] as any[];
  const gate = new DelegatedAdminGate({ ql, now: () => NOW, resolveSets: async (context: any) => (context?.userId === 'u_delegate' ? sets : []) });
  const context = { userId: 'u_delegate', positions: [], organizationId: ORG };
  const write = (object: string, operation: string, rest: Record<string, unknown>) =>
    gate.assert({ object, operation, context, ...rest } as any);
  return { tables, gate, sets, context, write };
}
type Harness = ReturnType<typeof harness>;

const GIVES: Record<string, (h: Harness) => Promise<unknown>> = {
  'a position anchored in the subtree': (h) => h.write('sys_user_position', 'insert', {
    data: { user_id: 'u_target', position: 'sales_rep', business_unit_id: 'bu_es' },
  }),
  'a permission set': (h) => h.write('sys_user_permission_set', 'insert', {
    data: { user_id: 'u_target', permission_set: 'sales_user' },
  }),
  "another person's grant, moved to them": (h) => {
    h.tables.sys_user_permission_set.push({ id: 'g_inside', user_id: 'u_inside', permission_set: 'sales_user' });
    return h.write('sys_user_permission_set', 'update', { data: { id: 'g_inside', user_id: 'u_target' } });
  },
};
const TAKES: Record<string, (h: Harness) => Promise<unknown>> = {
  'their assignment removed': (h) => h.write('sys_user_position', 'delete', { options: { where: { id: 'a_target' } } }),
  'their grant removed': (h) => h.write('sys_user_permission_set', 'delete', { options: { where: { id: 'g_target' } } }),
  'their assignment moved to a person in the subtree': (h) =>
    h.write('sys_user_position', 'update', { data: { id: 'a_target', user_id: 'u_inside' } }),
  'their grant moved to a person in the subtree': (h) =>
    h.write('sys_user_permission_set', 'update', { data: { id: 'g_target', user_id: 'u_inside' } }),
};

/** The gate's scope refusal, by its envelope. */
const violation = { code: 'DELEGATION_SCOPE_VIOLATION', status: 403 };

describe('[ADR-0090 D12] a delegate gives only to people whose unit membership counts today', () => {
  for (const [give, run] of Object.entries(GIVES)) {
    for (const [state, dates] of Object.entries(MEMBERSHIPS)) {
      it(`refuses ${give}, for a person whose membership is ${state}, also with the unit still their primary one`, async () => {
        await expect(run(harness(dates))).rejects.toThrow(/outside the delegated subtree/);
        await expect(run(harness(dates))).rejects.toMatchObject(violation);
        await expect(run(harness(dates, 'bu_es'))).rejects.toThrow(/outside the delegated subtree/);
      });
    }
    for (const [state, dates] of Object.entries(COUNTING)) {
      it(`CONTROL: admits ${give}, for a person whose membership is ${state}`, async () => {
        await expect(run(harness(dates))).resolves.toBeUndefined();
      });
    }
    it(`answers ${give} for a deleted membership as for an ended one`, async () => {
      await expect(run(harness(null))).rejects.toThrow(/outside the delegated subtree/);
    });
  }

  it('CONTROL: a person with no membership row at all is still read by their primary unit', async () => {
    await expect(GIVES['a permission set'](harness(null, 'bu_es'))).resolves.toBeUndefined();
  });

  it('explains the range as the write gate judges it', async () => {
    const covers = (h: Harness) => h.gate.scopesCoverUser(h.sets, 'u_target', h.context);
    for (const dates of Object.values(MEMBERSHIPS)) expect(await covers(harness(dates, 'bu_es'))).toBe(false);
    for (const dates of Object.values(COUNTING)) expect(await covers(harness(dates))).toBe(true);
  });
});

describe('[ADR-0090 D12] a delegate still takes away from a person whose unit membership ended', () => {
  for (const [take, run] of Object.entries(TAKES)) {
    for (const [state, dates] of Object.entries(MEMBERSHIPS)) {
      it(`admits ${take}, with a membership that is ${state}`, async () => {
        await expect(run(harness(dates))).resolves.toBeUndefined();
      });
    }
  }

  it('CONTROL: a person whose only membership is outside the subtree keeps their grant', async () => {
    const h = harness({ effective_to: iso(-1) });
    h.tables.sys_business_unit_member[1].business_unit_id = 'bu_west';
    await expect(TAKES['their grant removed'](h)).rejects.toThrow(/outside the delegated subtree/);
  });
});

describe('[ADR-0091 D3] a person who holds a position without a unit delegates it where they are a member today', () => {
  const delegate = (dates: Dates) => {
    const h = harness(dates);
    h.tables.sys_user_position[0].business_unit_id = null;
    h.tables.sys_user.push({ id: 'u_stand_in' });
    return h.gate.assert({
      object: 'sys_user_position', operation: 'insert',
      data: {
        user_id: 'u_stand_in', position: 'sales_rep', delegated_from: 'u_target', business_unit_id: 'bu_es',
        valid_until: iso(5), reason: 'cover',
      },
      context: { userId: 'u_target', positions: ['sales_rep'], organizationId: ORG },
    } as any);
  };

  for (const [state, dates] of Object.entries(MEMBERSHIPS)) {
    it(`a membership that is ${state} gives no range`, async () => {
      await expect(delegate(dates)).rejects.toThrow(/cannot be validated/);
    });
  }
  for (const [state, dates] of Object.entries(COUNTING)) {
    it(`CONTROL: a membership that is ${state} gives its unit`, async () => {
      await expect(delegate(dates)).resolves.toBeUndefined();
    });
  }
});
