// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
/**
 * ADR-0090 D12 — a business unit that is switched off, at the delegated
 * administration gate.
 *
 * A delegate GIVES nothing in a unit that is switched off, nor in one that lies
 * in the delegated subtree only below such a unit. What takes away — removing
 * an assignment or a grant, or moving it to a unit or a person that counts — is
 * judged on every recorded unit, so a delegate can clear up a unit that was
 * switched off. The read of the units names every recorded one for that reason.
 */
import { describe, expect, it } from 'vitest';
import { DelegatedAdminGate } from './delegated-admin-gate';
import { bindCatalogFromTables, bindTestSecurityCatalog, catalogFromTables } from './__tests__/security-catalog.testkit.js';

const NOW = Date.parse('2026-07-15T12:00:00.000Z');
const ORG = 'org_a';
const SCOPE = {
  businessUnit: 'east', includeSubtree: true, manageAssignments: true, assignablePermissionSets: ['sales_user', 'service_user'],
};
/** A scope the `east` scope strictly contains, on the set `east_deputy` carries. */
const DEPUTY_SCOPE = { ...SCOPE, assignablePermissionSets: ['sales_user'] };

/** hq > east > east_sales > east_team > east_desk; east > east_live, east_spare; hq > west. */
const TREE: Array<[id: string, name: string, parent: string | null]> = [
  ['bu_hq', 'hq', null],
  ['bu_east', 'east', 'bu_hq'],
  ['bu_es', 'east_sales', 'bu_east'],
  ['bu_team', 'east_team', 'bu_es'],
  ['bu_desk', 'east_desk', 'bu_team'],
  ['bu_live', 'east_live', 'bu_east'],
  ['bu_spare', 'east_spare', 'bu_east'],
  ['bu_west', 'west', 'bu_hq'],
];
const EAST = ['bu_desk', 'bu_east', 'bu_es', 'bu_live', 'bu_spare', 'bu_team'];

interface Options {
  /** The units' `active`, as stored; a unit left out carries no such column. */
  active?: Record<string, unknown>;
  /** The unit `u_target` is a member of and their assignment is anchored in. */
  unit?: string;
  /** The units `u_target` is a member of, when they differ from `unit`. */
  memberOf?: string[];
  /** The delegate's sets; one scope over `east` by default. */
  sets?: any[];
}

function harness({ active = {}, unit = 'bu_es', memberOf = [unit], sets }: Options = {}) {
  const tables: Record<string, any[]> = {
    sys_business_unit: TREE.map(([id, name, parent]) => ({
      id, name, parent_business_unit_id: parent, organization_id: ORG, ...(id in active ? { active: active[id] } : {}),
    })),
    sys_position: [
      { id: 'pos_sales', name: 'sales_rep', delegatable: true },
      { id: 'pos_service', name: 'service_rep', delegatable: true },
      { id: 'pos_deputy', name: 'deputy' },
    ],
    sys_permission_set: [
      { id: 'ps_sales', name: 'sales_user' },
      { id: 'ps_service', name: 'service_user' },
      { id: 'ps_deputy', name: 'east_deputy', admin_scope: JSON.stringify(DEPUTY_SCOPE) },
    ],
    sys_position_permission_set: [
      { id: 'b1', position_id: 'pos_sales', permission_set_id: 'ps_sales' },
      { id: 'b2', position_id: 'pos_service', permission_set_id: 'ps_service' },
      { id: 'b3', position_id: 'pos_deputy', permission_set_id: 'ps_deputy' },
    ],
    sys_user: ['u_delegate', 'u_live', 'u_target', 'u_stand_in'].map((id) => ({ id })),
    sys_business_unit_member: [
      { id: 'm_live', business_unit_id: 'bu_live', user_id: 'u_live' },
      ...memberOf.map((bu, i) => ({ id: `m_target_${i}`, business_unit_id: bu, user_id: 'u_target' })),
    ],
    sys_user_position: [
      { id: 'a_target', user_id: 'u_target', position: 'sales_rep', business_unit_id: unit, organization_id: ORG },
      { id: 'a_live', user_id: 'u_live', position: 'sales_rep', business_unit_id: 'bu_live', organization_id: ORG },
    ],
    sys_user_permission_set: [
      { id: 'g_target', user_id: 'u_target', permission_set: 'sales_user' },
      { id: 'g_live', user_id: 'u_live', permission_set: 'sales_user' },
    ],
  };
  const matches = (row: any, where: any) => Object.entries(where ?? {}).every(([key, value]) => {
    if (key.startsWith('$')) throw new Error(`fake driver: unsupported operator ${key}`);
    if (value === null || typeof value !== 'object') return row[key] === value;
    const operators = Object.keys(value);
    if (operators.length !== 1 || operators[0] !== '$in') throw new Error(`fake driver: unsupported operator ${operators.join()}`);
    return (value as { $in: unknown[] }).$in.includes(row[key]);
  });
  /** Every read of `sys_business_unit`, by its `where`. */
  const unitReads: any[] = [];
  const ql: any = {
    async find(object: string, opts: any) {
      if (object === 'sys_business_unit') unitReads.push(opts?.where);
      const rows = (tables[object] ?? []).filter((row) => matches(row, opts?.where));
      return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
    },
    async findOne(object: string, opts: any) {
      return (tables[object] ?? []).find((row) => matches(row, opts?.where)) ?? null;
    },
  };
  bindCatalogFromTables(ql, tables);
  const held = sets ?? [{ name: 'east_admin', objects: {}, adminScope: SCOPE }];
  const gate = new DelegatedAdminGate({ ql, now: () => NOW, resolveSets: async (context: any) => (context?.userId === 'u_delegate' ? held : []) });
  const context = { userId: 'u_delegate', positions: [], organizationId: ORG };
  const write = (object: string, operation: string, rest: Record<string, unknown>, options?: { inviteePending?: boolean }) =>
    gate.assert({ object, operation, context, ...rest } as any, options);
  return { tables, ql, gate, held, context, write, unitReads, unit };
}
type Harness = ReturnType<typeof harness>;

const violation = { code: 'DELEGATION_SCOPE_VIOLATION', status: 403 };
const refusalOf = async (run: Promise<unknown>): Promise<any> => {
  const refusal = await run.then(() => null, (e) => e);
  expect(refusal, 'expected a refusal').not.toBeNull();
  return refusal;
};

/** Where `u_target` is, in a subtree with a unit that is off above or at them. */
const BELOW_A_LIVE_ROOT: Record<string, Options> = {
  'a unit that is switched off': { active: { bu_es: false }, unit: 'bu_es' },
  'a unit SQLite stores as off': { active: { bu_es: 0 }, unit: 'bu_es' },
  'a unit below one that is off': { active: { bu_es: false }, unit: 'bu_team' },
  'a unit two levels below one that is off, itself on': { active: { bu_es: false, bu_team: true, bu_desk: true }, unit: 'bu_desk' },
};
const UNDER_AN_OFF_ROOT: Record<string, Options> = {
  "the scope's own unit, which is off": { active: { bu_east: false }, unit: 'bu_east' },
  "a unit below the scope's own, which is off": { active: { bu_east: 0 }, unit: 'bu_es' },
};
const COUNTING: Record<string, Options> = {
  'a unit that does not say': { unit: 'bu_es' },
  'a unit that is on': { active: { bu_east: true, bu_es: true }, unit: 'bu_es' },
  'a unit SQLite stores as on': { active: { bu_east: 1, bu_es: 1 }, unit: 'bu_es' },
  'a unit with an empty switch': { active: { bu_east: null, bu_es: null }, unit: 'bu_es' },
  'a unit below ones that are on': { active: { bu_east: true, bu_es: true, bu_team: true }, unit: 'bu_desk' },
  'a unit beside one that is off': { active: { bu_spare: false }, unit: 'bu_es' },
  'a scope whose own unit is on under a parent that is off': { active: { bu_hq: false, bu_east: true }, unit: 'bu_es' },
};

const GIVES: Record<string, (h: Harness) => Promise<unknown>> = {
  'a position there': (h) => h.write('sys_user_position', 'insert', {
    data: { user_id: 'u_target', position: 'sales_rep', business_unit_id: h.unit },
  }),
  'a permission set to a person there': (h) => h.write('sys_user_permission_set', 'insert', {
    data: { user_id: 'u_target', permission_set: 'sales_user' },
  }),
  "another person's assignment, moved to a person there": (h) =>
    h.write('sys_user_position', 'update', { data: { id: 'a_live', user_id: 'u_target' } }),
  "another person's grant, moved to a person there": (h) =>
    h.write('sys_user_permission_set', 'update', { data: { id: 'g_live', user_id: 'u_target' } }),
  "a person's assignment, moved into the unit": (h) =>
    h.write('sys_user_position', 'update', { data: { id: 'a_live', business_unit_id: h.unit } }),
  'an edit that leaves the assignment there': (h) =>
    h.write('sys_user_position', 'update', { data: { id: 'a_target', reason: 'renewed' } }),
  'another position for the assignment there': (h) =>
    h.write('sys_user_position', 'update', { data: { id: 'a_target', position: 'service_rep' } }),
  'an edit that leaves the grant with a person there': (h) =>
    h.write('sys_user_permission_set', 'update', { data: { id: 'g_target', reason: 'renewed' } }),
  'another set for the grant of a person there': (h) =>
    h.write('sys_user_permission_set', 'update', { data: { id: 'g_target', permission_set: 'service_user' } }),
  'the assignment there, restored': (h) => h.write('sys_user_position', 'restore', { options: { where: { id: 'a_target' } } }),
  'the grant of a person there, restored': (h) =>
    h.write('sys_user_permission_set', 'restore', { options: { where: { id: 'g_target' } } }),
  'the assignment there, transferred': (h) => h.write('sys_user_position', 'transfer', { options: { where: { id: 'a_target' } } }),
  'the grant of a person there, transferred': (h) =>
    h.write('sys_user_permission_set', 'transfer', { options: { where: { id: 'g_target' } } }),
  'an invitation that places into the unit': (h) => h.write('sys_user_position', 'insert', {
    data: { position: 'sales_rep', business_unit_id: h.unit },
  }, { inviteePending: true }),
};
const REMOVES: Record<string, (h: Harness) => Promise<unknown>> = {};
for (const verb of ['delete', 'purge']) {
  REMOVES[`the assignment there (${verb})`] = (h) => h.write('sys_user_position', verb, { options: { where: { id: 'a_target' } } });
  REMOVES[`the grant of a person there (${verb})`] = (h) => h.write('sys_user_permission_set', verb, { options: { where: { id: 'g_target' } } });
}
/** A move gives as well as takes: its other end is a unit and a person that count. */
const MOVES_OUT: Record<string, (h: Harness) => Promise<unknown>> = {
  'the assignment there, to a person and a unit that count': (h) =>
    h.write('sys_user_position', 'update', { data: { id: 'a_target', user_id: 'u_live', business_unit_id: 'bu_live' } }),
  'the assignment there and its position with it': (h) => h.write('sys_user_position', 'update', {
    data: { id: 'a_target', user_id: 'u_live', business_unit_id: 'bu_live', position: 'service_rep' },
  }),
  'the grant of a person there, to a person in a unit that counts': (h) =>
    h.write('sys_user_permission_set', 'update', { data: { id: 'g_target', user_id: 'u_live' } }),
};

describe('[ADR-0090 D12] a delegate gives nothing in a business unit that is switched off, nor below one', () => {
  for (const [give, run] of Object.entries(GIVES)) {
    for (const [where, options] of Object.entries(BELOW_A_LIVE_ROOT)) {
      it(`refuses ${give}: ${where}`, async () => {
        const refusal = await refusalOf(run(harness(options)));
        expect(refusal).toMatchObject(violation);
        expect(refusal.message).toMatch(/outside the delegated subtree/);
      });
    }
    for (const [where, options] of Object.entries(UNDER_AN_OFF_ROOT)) {
      it(`refuses ${give}, naming the scope's unit and that it is off: ${where}`, async () => {
        const refusal = await refusalOf(run(harness(options)));
        expect(refusal).toMatchObject(violation);
        expect(refusal.message).toMatch(/business unit 'east' is switched off/);
        expect(refusal.message).not.toMatch(/does not resolve/);
      });
    }
    for (const [where, options] of Object.entries(COUNTING)) {
      it(`CONTROL: admits ${give}: ${where}`, async () => {
        await expect(run(harness(options))).resolves.toBeUndefined();
      });
    }
  }

  it('answers a person whose unit is off as a person whose units lie elsewhere', async () => {
    for (const give of ['a permission set to a person there', "another person's grant, moved to a person there"]) {
      const off = await refusalOf(GIVES[give](harness({ active: { bu_es: false }, memberOf: ['bu_es'] })));
      const elsewhere = await refusalOf(GIVES[give](harness({ active: { bu_es: false }, memberOf: ['bu_west'] })));
      expect({ message: off.message, details: off.details }).toEqual({ message: elsewhere.message, details: elsewhere.details });
    }
  });

  it('a person in a unit that is off and in one that counts is given to through the one that counts', async () => {
    const options = { active: { bu_es: false }, memberOf: ['bu_es', 'bu_live'] };
    await expect(GIVES['a permission set to a person there'](harness(options))).resolves.toBeUndefined();
    await expect(GIVES['a position there'](harness({ ...options, unit: 'bu_live' }))).resolves.toBeUndefined();
    await expect(GIVES['a position there'](harness({ ...options, unit: 'bu_es' }))).rejects.toMatchObject(violation);
  });

  it('an assignment anchored in a unit that is off is refused, wherever else its holder belongs', async () => {
    const options = { active: { bu_es: false }, unit: 'bu_es', memberOf: ['bu_live'] };
    for (const give of ['a position there', 'an edit that leaves the assignment there', 'another position for the assignment there', 'the assignment there, restored']) {
      const refusal = await refusalOf(GIVES[give](harness(options)));
      expect(refusal, give).toMatchObject(violation);
      expect(refusal.message, give).toMatch(/business unit 'bu_es' is outside the delegated subtree/);
      await expect(GIVES[give](harness({ ...options, active: {} })), give).resolves.toBeUndefined();
    }
  });

  it('a scope over one unit alone gives in it while it is on, and only then', async () => {
    const sets = [{ name: 'east_admin', objects: {}, adminScope: { ...SCOPE, includeSubtree: false } }];
    await expect(GIVES['a position there'](harness({ sets, unit: 'bu_east' }))).resolves.toBeUndefined();
    const off = harness({ sets, unit: 'bu_east', active: { bu_east: false } });
    expect((await refusalOf(GIVES['a position there'](off))).message).toMatch(/business unit 'east' is switched off/);
    expect(await off.gate.scopesCoverUser(off.held, 'u_target', off.context)).toBe(false);
    expect((await off.gate.describeDelegableScope(off.held, off.context)).placeableBusinessUnitIds).toEqual([]);
    for (const [take, run] of Object.entries(REMOVES)) await expect(run(off), take).resolves.toBeUndefined();
  });

  it('switching the unit on again gives as before', async () => {
    const h = harness({ active: { bu_es: false } });
    await expect(GIVES['a position there'](h)).rejects.toMatchObject(violation);
    h.tables.sys_business_unit.find((u) => u.id === 'bu_es').active = true;
    await expect(GIVES['a position there'](h)).resolves.toBeUndefined();
  });

  it('a second scope over a unit that is on still gives there', async () => {
    const h = harness({
      active: { bu_east: false }, unit: 'bu_west',
      sets: [
        { name: 'west_admin', objects: {}, adminScope: { ...SCOPE, businessUnit: 'west' } },
        { name: 'east_admin', objects: {}, adminScope: SCOPE },
      ],
    });
    await expect(GIVES['a position there'](h)).resolves.toBeUndefined();
  });
});

describe('[ADR-0090 D12] a delegate still takes away in a business unit that is switched off', () => {
  for (const [take, run] of Object.entries(REMOVES)) {
    for (const [where, options] of Object.entries({ ...BELOW_A_LIVE_ROOT, ...UNDER_AN_OFF_ROOT })) {
      it(`admits the removal of ${take}: ${where}`, async () => {
        await expect(run(harness(options))).resolves.toBeUndefined();
      });
    }
    it(`CONTROL: refuses the removal of ${take} beyond the subtree`, async () => {
      await expect(run(harness({ unit: 'bu_west' }))).rejects.toThrow(/outside the delegated subtree/);
    });
  }
  for (const [take, run] of Object.entries(MOVES_OUT)) {
    for (const [where, options] of Object.entries(BELOW_A_LIVE_ROOT)) {
      it(`admits a move of ${take}: ${where}`, async () => {
        await expect(run(harness(options))).resolves.toBeUndefined();
      });
    }
    for (const [where, options] of Object.entries(UNDER_AN_OFF_ROOT)) {
      it(`refuses a move of ${take} through a scope that gives nowhere: ${where}`, async () => {
        const refusal = await refusalOf(run(harness(options)));
        expect(refusal).toMatchObject(violation);
        expect(refusal.message).toMatch(/business unit 'east' is switched off/);
      });
    }
  }
});

describe('[ADR-0090 D12] a membership read that fails gives nothing, and leaves what takes away as it is', () => {
  /** `u_target`'s primary unit counts; whether their memberships can be read is the difference. */
  const rig = (reads: boolean) => {
    const h = harness({ unit: 'bu_live', memberOf: [] });
    h.tables.sys_user.find((u) => u.id === 'u_target').primary_business_unit_id = 'bu_live';
    const find = h.ql.find;
    h.ql.find = async (object: string, opts: any) => {
      if (!reads && object === 'sys_business_unit_member' && opts?.where?.user_id === 'u_target') throw new Error('store unavailable');
      return find(object, opts);
    };
    return h;
  };
  for (const give of ['a position there', 'a permission set to a person there', "another person's grant, moved to a person there"]) {
    it(`refuses ${give}, and admits it to a person read as having no membership`, async () => {
      const refusal = await refusalOf(GIVES[give](rig(false)));
      expect(refusal).toMatchObject(violation);
      expect(refusal.message).toMatch(/outside the delegated subtree/);
      await expect(GIVES[give](rig(true))).resolves.toBeUndefined();
    });
  }
  it('explains nobody on it', async () => {
    for (const reads of [true, false]) {
      const h = rig(reads);
      expect(await h.gate.scopesCoverUser(h.held, 'u_target', h.context)).toBe(reads);
    }
  });
  for (const [take, run] of Object.entries({ ...REMOVES, ...MOVES_OUT })) {
    it(`admits ${take}`, async () => {
      for (const reads of [true, false]) await expect(run(rig(reads))).resolves.toBeUndefined();
    });
  }
});

describe('[ADR-0090 D12] strict containment asks a unit that is on of a set being given, and a recorded one of a set taken away', () => {
  // The `west` scope covers the person and allowlists the set; only the `east` scope contains it.
  // The last scope tried is the one whose reason a refusal carries.
  const sets = [
    { name: 'east_admin', objects: {}, adminScope: SCOPE },
    { name: 'west_admin', objects: {}, adminScope: { ...SCOPE, businessUnit: 'west', assignablePermissionSets: ['sales_user', 'east_deputy'] } },
  ];
  const rig = (eastActive: unknown) => {
    const h = harness({ active: { bu_east: eastActive }, unit: 'bu_west', sets });
    h.tables.sys_user_position.push({ id: 'a_deputy', user_id: 'u_target', position: 'deputy', business_unit_id: 'bu_west', organization_id: ORG });
    h.tables.sys_user_permission_set.push({ id: 'g_deputy', user_id: 'u_target', permission_set: 'east_deputy' });
    return h;
  };
  const gives: Record<string, (h: Harness) => Promise<unknown>> = {
    'the set': (h) => h.write('sys_user_permission_set', 'insert', { data: { user_id: 'u_target', permission_set: 'east_deputy' } }),
    'a position that distributes it': (h) =>
      h.write('sys_user_position', 'insert', { data: { user_id: 'u_target', position: 'deputy', business_unit_id: 'bu_west' } }),
    'the set, by an edit that leaves it': (h) => h.write('sys_user_permission_set', 'update', { data: { id: 'g_deputy', reason: 'renewed' } }),
  };
  const takes: Record<string, (h: Harness) => Promise<unknown>> = {
    'the set, removed': (h) => h.write('sys_user_permission_set', 'delete', { options: { where: { id: 'g_deputy' } } }),
    'a position that distributes it, removed': (h) => h.write('sys_user_position', 'delete', { options: { where: { id: 'a_deputy' } } }),
    'the set, replaced by another': (h) => h.write('sys_user_permission_set', 'update', { data: { id: 'g_deputy', permission_set: 'sales_user' } }),
    'a position that distributes it, replaced by another': (h) =>
      h.write('sys_user_position', 'update', { data: { id: 'a_deputy', position: 'sales_rep' } }),
  };
  for (const [give, run] of Object.entries(gives)) {
    it(`gives ${give}, while the containing scope's unit is on`, async () => {
      await expect(run(rig(true))).resolves.toBeUndefined();
      const refusal = await refusalOf(run(rig(false)));
      expect(refusal).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect(refusal.message).toMatch(/not strictly contained/);
    });
  }
  for (const [take, run] of Object.entries(takes)) {
    it(`takes away ${take}, whether the containing scope's unit is on or off`, async () => {
      for (const active of [true, false]) await expect(run(rig(active))).resolves.toBeUndefined();
    });
  }
  it('lists a position that distributes the set while that unit is on', async () => {
    const offered = async (active: unknown) => {
      const h = rig(active);
      return (await h.gate.describeDelegableScope(h.held, h.context)).assignablePositions;
    };
    expect(await offered(true)).toContain('deputy');
    expect(await offered(false)).toEqual(['sales_rep']);
  });
});

describe('[ADR-0090 D12] what a delegate is told of a business unit that is switched off', () => {
  const describeScope = async (options: Options) => {
    const h = harness(options);
    const report = await h.gate.describeDelegableScope(h.held, h.context);
    return {
      units: [...report.scopes[0].businessUnitIds].sort(),
      placeable: [...report.placeableBusinessUnitIds].sort(),
      positions: [...report.assignablePositions].sort(),
    };
  };
  const POSITIONS = ['sales_rep', 'service_rep'];

  it('the delegable scope lists the units the delegate gives in', async () => {
    expect(await describeScope({})).toEqual({ units: EAST, placeable: EAST, positions: POSITIONS });
    const live = ['bu_east', 'bu_live', 'bu_spare'];
    for (const off of [false, 0]) {
      expect(await describeScope({ active: { bu_es: off } })).toEqual({ units: live, placeable: live, positions: POSITIONS });
    }
    expect(await describeScope({ active: { bu_hq: false } })).toEqual({ units: EAST, placeable: EAST, positions: POSITIONS });
  });

  it('a scope whose own unit is off is listed with no unit, and offers no position', async () => {
    expect(await describeScope({ active: { bu_east: false } })).toEqual({ units: [], placeable: [], positions: [] });
  });

  it('explains the range as the write gate gives in it', async () => {
    const covers = async (options: Options) => {
      const h = harness(options);
      return h.gate.scopesCoverUser(h.held, 'u_target', h.context);
    };
    for (const [where, options] of Object.entries({ ...BELOW_A_LIVE_ROOT, ...UNDER_AN_OFF_ROOT })) expect(await covers(options), where).toBe(false);
    for (const [where, options] of Object.entries(COUNTING)) expect(await covers(options), where).toBe(true);
    expect(await covers({ active: { bu_es: false }, memberOf: ['bu_es', 'bu_live'] })).toBe(true);
  });

  it('the read of the units names every recorded one, by the same reads whatever is off', async () => {
    const read = async (active: Record<string, unknown>) => {
      const h = harness({ active });
      return { ids: [...await h.gate.scopedBusinessUnitIds(h.held, h.context)].sort(), reads: h.unitReads };
    };
    const on = await read({});
    expect(on.ids).toEqual(EAST);
    for (const active of [{ bu_es: false }, { bu_east: false }, { bu_east: 0, bu_live: 0 }]) expect(await read(active)).toEqual(on);
  });

  it("a second unit of the scope's name leaves the scope without a unit, on or off", async () => {
    for (const active of [true, false]) {
      const h = harness({ unit: 'bu_live' });
      h.tables.sys_business_unit.push({ id: 'bu_east_2', name: 'east', parent_business_unit_id: null, organization_id: ORG, active });
      for (const run of [GIVES['a position there'], ...Object.values(REMOVES)]) {
        const refusal = await refusalOf(run(h));
        expect(refusal).toMatchObject(violation);
        expect(refusal.message).toMatch(/does not resolve to exactly one business unit/);
      }
      expect([...await h.gate.scopedBusinessUnitIds(h.held, h.context)]).toEqual([]);
    }
  });
});

describe('[ADR-0091 D3] a holder delegates their own position only in units that are switched on', () => {
  const delegateAt = (options: Options, holding: string | null, anchor: string) => {
    const h = harness(options);
    h.tables.sys_user_position[0].business_unit_id = holding;
    return h.gate.assert({
      object: 'sys_user_position', operation: 'insert',
      data: {
        user_id: 'u_stand_in', position: 'sales_rep', delegated_from: 'u_target', business_unit_id: anchor,
        valid_until: new Date(NOW + 5 * 86_400_000).toISOString(), reason: 'cover',
      },
      context: { userId: 'u_target', positions: ['sales_rep'], organizationId: ORG },
    } as any);
  };
  const refused = { code: 'PERMISSION_DENIED', status: 403 };

  // The same range from a holding in the unit, and from a membership of it.
  for (const [how, holding] of [['held in the unit', true], ['held with no unit, by a member of it', false]] as const) {
    const run = (active: Record<string, unknown>, unit: string, anchor: string) =>
      delegateAt({ active, unit }, holding ? unit : null, anchor);

    it(`${how}: a unit that is off gives no range, in it or below it`, async () => {
      for (const off of [false, 0]) {
        for (const anchor of ['bu_es', 'bu_team']) await expect(run({ bu_es: off }, 'bu_es', anchor)).rejects.toMatchObject(refused);
      }
    });
    it(`${how}: the range stops at a unit that is off`, async () => {
      for (const anchor of ['bu_es', 'bu_team', 'bu_desk']) await expect(run({ bu_es: false }, 'bu_east', anchor)).rejects.toMatchObject(refused);
      for (const anchor of ['bu_east', 'bu_live']) await expect(run({ bu_es: false }, 'bu_east', anchor)).resolves.toBeUndefined();
    });
    it(`CONTROL: ${how}: a unit that is on gives its range, whatever lies above it`, async () => {
      for (const active of [{}, { bu_es: true }, { bu_es: null }, { bu_east: false }]) {
        for (const anchor of ['bu_es', 'bu_team']) await expect(run(active, 'bu_es', anchor)).resolves.toBeUndefined();
      }
    });
  }
});

describe('[ADR-0090 D12] an administrator above the scopes places in a unit that is switched off', () => {
  const ADMINISTRATORS = {
    'a tenant-level administrator': [{ name: 'admin_full_access', objects: { '*': { modifyAllRecords: true } } }],
    'an organization administrator': [{ name: 'organization_admin', objects: { '*': { modifyAllRecords: true } } }],
    'an organization administrator who also holds a scope over it': [
      { name: 'organization_admin', objects: {} }, { name: 'east_admin', objects: {}, adminScope: SCOPE },
    ],
  };
  for (const [who, sets] of Object.entries(ADMINISTRATORS)) {
    it(`${who} assigns there, removes there and is offered the unit`, async () => {
      const h = harness({ active: { bu_east: false, bu_es: false }, sets });
      await expect(GIVES['a position there'](h)).resolves.toBeUndefined();
      await expect(REMOVES['the assignment there (delete)'](h)).resolves.toBeUndefined();
      const report = await h.gate.describeDelegableScope(h.held, h.context);
      expect([...report.placeableBusinessUnitIds].sort()).toEqual(TREE.map(([id]) => id).sort());
      expect(report.assignablePositions).toContain('sales_rep');
    });
  }
});

describe('[ADR-0090 D12] the report says where a removal is admitted, as the write gate judges it', () => {
  const WEST_SCOPE = { ...SCOPE, businessUnit: 'west', assignablePermissionSets: ['service_user'] };
  const scoped = (name: string, adminScope: unknown) => ({ name, objects: {}, adminScope });
  const ORGANIZATION_ADMIN = { name: 'organization_admin', objects: { '*': { modifyAllRecords: true } } };
  const CALLERS: Record<string, any[]> = {
    'one scope': [scoped('east_admin', SCOPE)],
    'two scopes that allowlist different sets': [
      scoped('east_admin', { ...SCOPE, assignablePermissionSets: ['sales_user'] }), scoped('west_admin', WEST_SCOPE),
    ],
    'a scope over the set another of its scopes contains': [
      scoped('east_admin', SCOPE), scoped('west_admin', { ...SCOPE, businessUnit: 'west', assignablePermissionSets: ['east_deputy'] }),
    ],
    'a scope over one unit alone': [scoped('east_admin', { ...SCOPE, includeSubtree: false })],
    'a scope that does not manage assignments': [scoped('east_admin', { ...SCOPE, manageAssignments: false })],
    'an organization administrator': [ORGANIZATION_ADMIN],
    'an organization administrator who also holds a scope': [ORGANIZATION_ADMIN, scoped('east_admin', { ...SCOPE, assignablePermissionSets: ['east_deputy', 'sales_user'] })],
    'a tenant-level administrator': [{ name: 'admin_full_access', objects: { '*': { modifyAllRecords: true } } }],
    'nobody who administers': [{ name: 'member_default', objects: {} }],
  };
  const SWITCHES: Record<string, Record<string, unknown>> = {
    'every unit on': {},
    'a unit inside off': { bu_es: false },
    "a scope's own unit off": { bu_east: 0 },
    'every unit off': Object.fromEntries(TREE.map(([id]) => [id, false])),
  };
  const UNITS = [...TREE.map(([id]) => id), null];
  const POSITION_NAMES = ['sales_rep', 'service_rep', 'deputy', 'approver'];

  /** Every row's answer, `unit/position` for each one whose removal is admitted: the report's, and the gate's. */
  const answers = async (options: Options) => {
    const h = harness(options);
    // `approver` distributes no permission set, so no scope covers it; an organization's administrator removes its holders.
    const { positions = [], ...catalog } = catalogFromTables(h.tables);
    bindTestSecurityCatalog(h.ql, { ...catalog, positions: [...positions, { name: 'approver', permissionSets: [] }] });
    const rows = UNITS.flatMap((unit) => POSITION_NAMES.map((position) => ({
      id: `r_${unit}_${position}`, user_id: 'u_target', position, business_unit_id: unit, organization_id: ORG,
    })));
    h.tables.sys_user_position.push(...rows);
    const entries = (await h.gate.describeDelegableScope(h.held, h.context)).removableAssignments;
    const reported: string[] = [];
    const admitted: string[] = [];
    for (const row of rows) {
      const name = `${row.business_unit_id}/${row.position}`;
      if (entries.some((e) => e.positions.includes(row.position)
        && (e.businessUnitIds === null || (row.business_unit_id !== null && e.businessUnitIds.includes(row.business_unit_id))))) reported.push(name);
      const refusal = await h.write('sys_user_position', 'delete', { options: { where: { id: row.id } } }).then(() => null, (e: any) => e);
      if (refusal === null) admitted.push(name);
      else expect(refusal, name).toMatchObject({ status: 403 });
    }
    return { reported, admitted };
  };

  for (const [who, sets] of Object.entries(CALLERS)) {
    for (const [where, active] of Object.entries(SWITCHES)) {
      it(`${who}, ${where}: the same rows`, async () => {
        const { reported, admitted } = await answers({ sets, active });
        expect(reported).toEqual(admitted);
      });
    }
  }

  it('names the rows of a unit that is off, and of the units below it', async () => {
    const all = EAST.flatMap((unit) => ['sales_rep', 'service_rep'].map((position) => `${unit}/${position}`)).sort();
    for (const active of Object.values(SWITCHES)) {
      expect([...(await answers({ sets: CALLERS['one scope'], active })).reported].sort()).toEqual(all);
    }
  });

  it('a position that distributes no permission set is the organization administrator’s to clear, not a delegate’s', async () => {
    expect((await answers({ sets: CALLERS['an organization administrator'] })).reported).toContain('bu_es/approver');
    expect((await answers({ sets: CALLERS['one scope'] })).reported).not.toContain('bu_es/approver');
  });

  it('keeps each scope to its own positions', async () => {
    const { reported } = await answers({ sets: CALLERS['two scopes that allowlist different sets'], active: { bu_es: false } });
    expect(reported).toContain('bu_es/sales_rep');
    expect(reported).toContain('bu_west/service_rep');
    expect(reported).not.toContain('bu_es/service_rep');
    expect(reported).not.toContain('bu_west/sales_rep');
  });

  it('an administrator of the organization takes away a row that names no unit; a delegate does not', async () => {
    for (const who of ['an organization administrator', 'a tenant-level administrator']) {
      expect((await answers({ sets: CALLERS[who] })).reported, who).toContain('null/sales_rep');
    }
    expect((await answers({ sets: CALLERS['one scope'] })).reported).not.toContain('null/sales_rep');
  });

  it('a context that names no organization is told of none', async () => {
    for (const [who, sets] of Object.entries(CALLERS)) {
      const h = harness({ sets });
      const report = await h.gate.describeDelegableScope(h.held, { userId: 'u_delegate', positions: [] });
      expect(report.removableAssignments, who).toEqual([]);
    }
  });
});
