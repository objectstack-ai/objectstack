// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44077] An administrator's bulk user import places each person in the
 * department their row names, over HTTP, on a real database with the real
 * guards, and names every column it did not use.
 *
 * Three boots. The first is one organization with two companies whose
 * departments share names. The second is a walled deployment, where two
 * organizations use the same department codes and one administrator works in
 * both. The third has administrators who may assign in one department or in one
 * company only, and a database that still has the old key of position
 * assignments (#45334).
 *
 * The import route answers 501 unless better-auth's `admin` plugin is on;
 * `OS_SCIM_ENABLED` is the env knob that reaches it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crmStack from '@objectstack/example-crm';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { definePermissionSet } from '@objectstack/spec/security';

const SYS = { isSystem: true } as const;
const mail = (name: string) => `${name}@import-units.test`;

let priorScim: string | undefined;
beforeAll(() => {
  priorScim = process.env.OS_SCIM_ENABLED;
  process.env.OS_SCIM_ENABLED = 'true';
});
afterAll(() => {
  if (priorScim === undefined) delete process.env.OS_SCIM_ENABLED;
  else process.env.OS_SCIM_ENABLED = priorScim;
});

function harness(boot: () => Promise<VerifyStack>) {
  const h = {
    stack: undefined as unknown as VerifyStack,
    ql: undefined as any,
    admin: '',
    async start() {
      h.stack = await boot();
      h.ql = await h.stack.kernel.getServiceAsync('objectql');
      h.admin = await h.stack.signIn();
    },
    async post(path: string, body: unknown) {
      const res = await h.stack.apiAs(h.admin, 'POST', path, body);
      const json = (await res.json().catch(() => null)) as any;
      expect([200, 201], `${path}: ${JSON.stringify(json)}`).toContain(res.status);
      return json;
    },
    async unit(data: Record<string, unknown>): Promise<string> {
      return (await h.post('/data/sys_business_unit', data)).id;
    },
    async importUsers(body: Record<string, unknown>) {
      return (await h.post('/auth/admin/import-users', { passwordPolicy: 'none', format: 'json', ...body }))
        .data as { summary: any; rows: any[] };
    },
    find: (object: string, where: Record<string, unknown>): Promise<any[]> => h.ql.find(object, { where, context: SYS }),
    /** A person's memberships as `[unit, primary]`. */
    async placed(userId: string) {
      const rows = await h.find('sys_business_unit_member', { user_id: userId });
      return rows.map((m) => [m.business_unit_id, m.is_primary]);
    },
    /** A person's positions as `[position, unit]`. */
    async held(userId: string) {
      const rows = await h.find('sys_user_position', { user_id: userId });
      return rows.map((p) => [p.position, p.business_unit_id ?? null]);
    },
    primaryOf: async (userId: string) => (await h.find('sys_user', { id: userId }))[0].primary_business_unit_id ?? null,
  };
  return h;
}

describe('#44077: a bulk user import and the department column', () => {
  const h = harness(() => bootStack(crmStack as never, { companies: 'any-number' }));
  const units: Record<string, string> = {};

  beforeAll(async () => {
    await h.start();
    units.east = await h.unit({ name: 'East', code: 'EAST', kind: 'company' });
    units.south = await h.unit({ name: 'South', code: 'SOUTH', kind: 'company' });
    units.eastSales = await h.unit({ name: 'Sales', code: 'EAST-SALES', parent_business_unit_id: units.east });
    units.southSales = await h.unit({ name: 'Sales', code: 'SOUTH-SALES', parent_business_unit_id: units.south });
    units.finance = await h.unit({ name: '财务部' });
    units.oldPlant = await h.unit({ name: 'Plant', code: 'PLANT-OLD', active: false });
    units.plant = await h.unit({ name: 'Plant', code: 'PLANT' });
    await h.unit({ name: 'Closed', code: 'CLOSED', active: false });
  }, 300_000);
  afterAll(() => h.stack?.stop?.());

  it('200 people in one CSV file each land in the department their row names; the unknown column is named', async () => {
    const cells: Array<[string, string]> = [
      ['EAST-SALES', units.eastSales], ['SOUTH-SALES', units.southSales], ['财务部', units.finance], ['Plant', units.plant], ['East', units.east],
    ];
    const people = Array.from({ length: 200 }, (_, i) => ({ email: mail(`p${i}`), cell: cells[i % cells.length]! }));
    const csv = ['email,name,business_unit,desk', ...people.map((p, i) => `${p.email},Person ${i},${p.cell[0]},D${i}`)].join('\r\n');
    const { summary, rows } = await h.importUsers({ format: 'csv', csv });

    expect(summary).toMatchObject({
      total: 200, created: 200, errors: 0,
      businessUnits: { assigned: 200, alreadyAssigned: 0, unresolved: 0, ambiguous: 0, refused: 0 },
      ignoredColumns: [{ column: 'desk', rows: 200 }],
    });
    const landed: Record<string, unknown> = {};
    const expected: Record<string, unknown> = {};
    for (const [i, person] of people.entries()) {
      const id = rows[i].id;
      landed[person.email] = [await h.placed(id), await h.primaryOf(id)];
      expected[person.email] = [[[person.cell[1], true]], person.cell[1]];
    }
    expect(landed).toEqual(expected);
  }, 120_000);

  it('a shared name, an unknown name and a switched-off unit cost the row its department, not its user; the next row goes on', async () => {
    const { summary, rows } = await h.importUsers({
      rows: ['Sales', 'Nowhere', 'CLOSED', 'EAST'].map((business_unit, i) => ({ email: mail(`bad${i}`), business_unit })),
    });
    expect(summary).toMatchObject({ created: 4, errors: 0, businessUnits: { assigned: 1, unresolved: 1, ambiguous: 1, refused: 1 } });
    expect(rows.map((r) => r.businessUnit)).toEqual([
      { businessUnit: 'Sales', outcome: 'ambiguous' },
      { businessUnit: 'Nowhere', outcome: 'unresolved' },
      // Refused by the table's own write rule (#44073), whose sentence the row carries.
      { businessUnit: 'CLOSED', outcome: 'refused', code: 'VALIDATION_FAILED', cause: 'business_unit_switched_off' },
      { businessUnit: 'EAST', outcome: 'assigned' },
    ]);
    expect(rows[0].error).toContain('EAST-SALES, SOUTH-SALES');
    expect(rows[2].error).toContain("'Closed' is switched off");
    for (const row of rows.slice(0, 3)) {
      expect(row).toMatchObject({ ok: true, action: 'created', error: expect.any(String) });
      expect(await h.placed(row.id)).toEqual([]);
    }
    expect(await h.placed(rows[3].id)).toEqual([[units.east, true]]);
  });

  it('a position is held in the department its row names: 销售经理 in 华东 and then in a second one too, and nowhere when the department is not found', async () => {
    const huadong = await h.unit({ name: '华东' });
    // The example app's position 「销售经理」.
    const positions = 'crm_sales_manager';
    const { summary, rows } = await h.importUsers({
      rows: [
        { email: mail('hd'), business_unit: '华东', positions },
        { email: mail('hd-none'), positions },
        { email: mail('hd-unknown'), business_unit: '华北', positions },
        { email: mail('hd-shared'), business_unit: 'Sales', positions },
      ],
    });
    expect(await Promise.all(rows.map((r) => h.held(r.id)))).toEqual([[[positions, huadong]], [[positions, null]], [], []]);
    expect(summary).toMatchObject({ created: 4, errors: 0, positions: { assigned: 2, refused: 2 } });
    for (const row of rows.slice(2)) {
      expect(row.positions).toEqual([{ position: positions, outcome: 'refused', cause: 'business_unit_not_assigned' }]);
    }
    const inHuadong = { id: huadong, name: '华东' };
    expect(rows[0].positions).toEqual([{ position: positions, outcome: 'assigned', businessUnit: inHuadong }]);
    expect(rows[1].positions).toEqual([{ position: positions, outcome: 'assigned' }]);

    // [#45334] The second import names another department: the person holds the position in both.
    const id = rows[0].id;
    const second = { email: mail('hd'), business_unit: 'PLANT', positions };
    const inPlant = { id: units.plant, code: 'PLANT', name: 'Plant' };
    const [first] = await h.find('sys_user_position', { user_id: id });
    const again = await h.importUsers({ mode: 'upsert', rows: [second] });
    expect(again.rows[0]).toMatchObject({
      businessUnit: { outcome: 'assigned' }, positions: [{ position: positions, outcome: 'assigned', businessUnit: inPlant }],
    });
    expect(again.rows[0].error).toBeUndefined();
    const both = [[positions, huadong], [positions, units.plant]].sort();
    expect((await h.held(id)).sort()).toEqual(both);
    expect(await h.find('sys_user_position', { id: first.id })).toEqual([first]);

    // The same file once more, and each department by itself, add nothing.
    for (const [row, businessUnit] of [[second, inPlant], [{ ...second, business_unit: '华东' }, inHuadong]] as const) {
      const repeat = await h.importUsers({ mode: 'upsert', rows: [row] });
      expect(repeat.rows[0].positions).toEqual([{ position: positions, outcome: 'already_assigned', businessUnit }]);
      expect(repeat.summary.positions).toEqual({ assigned: 0, alreadyAssigned: 1, unresolved: 0, refused: 0 });
    }
    // Nor does a row that names no department: one without a department would widen the person's access.
    const nowhere = await h.importUsers({ mode: 'upsert', rows: [{ email: mail('hd'), positions }] });
    const lowest = (await h.find('sys_user_position', { user_id: id })).sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    expect(nowhere.rows[0].positions).toEqual([
      { position: positions, outcome: 'already_assigned', businessUnit: lowest.business_unit_id === huadong ? inHuadong : inPlant },
    ]);
    expect((await h.held(id)).sort()).toEqual(both);

    // One held with no department stays the only one, and the row says so.
    const unanchored = await h.importUsers({ mode: 'upsert', rows: [{ email: mail('hd-none'), business_unit: 'PLANT', positions }] });
    expect(unanchored.rows[0]).toMatchObject({
      businessUnit: { outcome: 'assigned' }, positions: [{ position: positions, outcome: 'already_assigned' }],
      error: expect.stringContaining('already held, with no business unit'),
    });
    expect(await h.held(rows[1].id)).toEqual([[positions, null]]);
  });

  it('importing again adds a second department without a second primary, and repeats nothing', async () => {
    const row = { email: mail('twice'), business_unit: 'EAST-SALES' };
    const id = (await h.importUsers({ rows: [row] })).rows[0].id;
    const again = await h.importUsers({ mode: 'upsert', rows: [row] });
    expect(again.rows[0]).toMatchObject({ action: 'updated', businessUnit: { outcome: 'already_assigned' } });
    await h.importUsers({ mode: 'upsert', rows: [{ ...row, business_unit: 'PLANT' }] });
    expect((await h.placed(id)).sort()).toEqual([[units.eastSales, true], [units.plant, false]].sort());
    expect(await h.primaryOf(id)).toBe(units.eastSales);

    // An administrator took the flag off: a repeated import does not put it back.
    const [main] = await h.find('sys_business_unit_member', { user_id: id, is_primary: true });
    await h.ql.update('sys_business_unit_member', { id: main.id, is_primary: false }, { context: SYS });
    await h.importUsers({ mode: 'upsert', rows: [row] });
    expect((await h.placed(id)).sort()).toEqual([[units.eastSales, false], [units.plant, false]].sort());
  });

  it('a person whose membership has ended is not reported as in the unit, and gets no position there until its end date is cleared', async () => {
    const row = { email: mail('back'), business_unit: 'EAST', positions: 'crm_sales_manager' };
    const id = (await h.importUsers({ rows: [{ ...row, positions: undefined }] })).rows[0].id;
    const [membership] = await h.find('sys_business_unit_member', { user_id: id });
    const setEnd = (effective_to: string | null) =>
      h.ql.update('sys_business_unit_member', { id: membership.id, effective_to }, { context: SYS });

    await setEnd('2020-01-01T00:00:00.000Z');
    const { rows, summary } = await h.importUsers({ mode: 'upsert', rows: [row, { email: mail('next'), business_unit: 'EAST' }] });
    expect(summary).toMatchObject({ updated: 1, created: 1, errors: 0, businessUnits: { assigned: 1, alreadyAssigned: 0, refused: 1 } });
    expect(rows[0]).toMatchObject({
      ok: true, error: expect.stringContaining('was in this business unit before'),
      businessUnit: { businessUnit: 'EAST', outcome: 'refused', cause: 'business_unit_membership_ended' },
      positions: [{ position: 'crm_sales_manager', outcome: 'refused', cause: 'business_unit_not_assigned' }],
    });
    expect(await h.held(id)).toEqual([]);

    await setEnd(null);
    const again = await h.importUsers({ mode: 'upsert', rows: [row] });
    expect(again.rows[0].businessUnit).toEqual({ businessUnit: 'EAST', outcome: 'already_assigned' });
    expect(await h.held(id)).toEqual([['crm_sales_manager', units.east]]);
  });

  it('an external member is not placed, and the row says so', async () => {
    const email = mail('external');
    const id = (await h.importUsers({ rows: [{ email }] })).rows[0].id;
    const [membership] = await h.find('sys_member', { user_id: id });
    await h.ql.update('sys_member', { id: membership.id, role: 'external' }, { context: SYS });
    const { rows } = await h.importUsers({ mode: 'upsert', rows: [{ email, business_unit: 'EAST-SALES' }] });
    expect(rows[0]).toMatchObject({
      ok: true, action: 'updated', businessUnit: { businessUnit: 'EAST-SALES', outcome: 'refused', code: 'VALIDATION_FAILED' },
      error: expect.stringContaining('external member'),
    });
    expect(await h.placed(id)).toEqual([]);
  });
});

describe('#44077: in a walled deployment the department is one of the current organization', () => {
  const h = harness(() => bootStack(crmStack as never, { multiTenant: 'posture-only' }));
  const orgs: string[] = [];
  const sales: string[] = [];
  const workIn = (organizationId: string) => h.post('/auth/organization/set-active', { organizationId });

  beforeAll(async () => {
    await h.start();
    for (const slug of ['units-one', 'units-two']) {
      const { id } = await h.post('/auth/organization/create', { name: slug, slug });
      orgs.push(id);
      await workIn(id);
      sales.push(await h.unit({ name: 'Sales', code: 'SALES' }));
    }
  }, 300_000);
  afterAll(() => h.stack?.stop?.());

  it('the same code in two organizations names the one the administrator works in, with one primary in each', async () => {
    const row = { email: mail('both'), business_unit: 'SALES', positions: 'crm_sales_manager' };
    await workIn(orgs[0]!);
    const first = await h.importUsers({ rows: [row] });
    expect(first.rows[0].businessUnit).toEqual({ businessUnit: 'SALES', outcome: 'assigned' });
    await workIn(orgs[1]!);
    const second = await h.importUsers({ mode: 'upsert', rows: [row] });
    expect(second.rows[0].businessUnit).toEqual({ businessUnit: 'SALES', outcome: 'assigned' });

    const members = await h.find('sys_business_unit_member', { user_id: first.rows[0].id });
    expect(members.map((m) => [m.organization_id, m.business_unit_id, m.is_primary]).sort())
      .toEqual([[orgs[0], sales[0], true], [orgs[1], sales[1], true]].sort());
    const positions = await h.find('sys_user_position', { user_id: first.rows[0].id });
    expect(positions.map((p) => [p.organization_id, p.business_unit_id]).sort())
      .toEqual([[orgs[0], sales[0]], [orgs[1], sales[1]]].sort());
  });

  it('[#45334] a position held with no department in one organization does not count in the other', async () => {
    const row = { email: mail('unanchored'), positions: 'crm_sales_manager' };
    await workIn(orgs[0]!);
    const { id } = (await h.importUsers({ rows: [row] })).rows[0];
    await workIn(orgs[1]!);
    const { rows } = await h.importUsers({ mode: 'upsert', rows: [{ ...row, business_unit: 'SALES' }] });
    expect(rows[0].positions).toEqual([
      { position: row.positions, outcome: 'assigned', businessUnit: { id: sales[1], code: 'SALES', name: 'Sales' } },
    ]);
    const positions = await h.find('sys_user_position', { user_id: id });
    expect(positions.map((p) => [p.organization_id, p.business_unit_id ?? null]).sort())
      .toEqual([[orgs[0], null], [orgs[1], sales[1]]].sort());
  });
});

/** A delegated administrator of one unit: they assign positions there and nowhere else. */
const delegateOf = (businessUnit: string, name: string) => definePermissionSet({
  name, label: `${businessUnit} delegate`,
  objects: {
    sys_user_position: { allowRead: true, allowCreate: true }, sys_business_unit: { allowRead: true },
    sys_business_unit_member: { allowRead: true, allowCreate: true }, sys_user: { allowRead: true },
  },
  adminScope: { businessUnit, includeSubtree: true, manageAssignments: true, assignablePermissionSets: ['crm_sales_user'] },
});

const northDelegate = delegateOf('North', 'crm_north_delegate');
const harborDelegate = delegateOf('Harbor Ltd', 'crm_harbor_delegate');

describe('#45334: a position in a second department, where the administrator or the database does not allow it', () => {
  const app = crmStack as unknown as { permissions: unknown[] };
  const h = harness(() => bootStack({ ...app, permissions: [...app.permissions, northDelegate, harborDelegate] } as never, { companies: 'any-number' }));
  const position = 'crm_sales_manager';
  const units: Record<string, string> = {};

  beforeAll(async () => {
    await h.start();
    for (const name of ['North', 'West']) units[name] = await h.unit({ name });
  }, 300_000);
  afterAll(() => h.stack?.stop?.());

  /**
   * An administrator who may assign in `own` only: a position the person holds in
   * the other unit is added in `own`, and never the other way round, by import
   * and by hand.
   */
  async function assignsOnlyIn(own: string, other: string, permissionSet: string) {
    const tag = own.toLowerCase().replace(/\W+/g, '-');
    const [delegate, inOther, inOwn, byHand] = ['delegate', 'in-other', 'in-own', 'by-hand'].map((n) => mail(`${tag}-${n}`));
    const admin = h.admin;
    await h.stack.signUp(delegate!, 'Member!Pass123', 'Delegate');
    const [{ id: delegateId }] = await h.find('sys_user', { email: delegate });
    await h.ql.insert('sys_user_permission_set', { user_id: delegateId, permission_set: permissionSet }, { context: SYS });
    // The import door also takes the stored `admin` role, which grants no permission set.
    await h.ql.update('sys_user', { id: delegateId, role: 'admin' }, { context: SYS });

    const { rows: people } = await h.importUsers({
      rows: [[inOther, other], [inOwn, own], [byHand, other]].map(([email, business_unit]) => ({ email, business_unit, positions: position })),
    });
    const [otherId, ownId, handId] = people.map((r) => r.id as string);
    h.admin = await h.stack.signIn(delegate!, 'Member!Pass123');
    try {
      const { rows, summary } = await h.importUsers({
        mode: 'upsert',
        rows: [
          { email: inOther, business_unit: own, positions: position },
          { email: inOwn, business_unit: other, positions: position },
        ],
      });
      expect(rows.map((r) => [r.businessUnit.outcome, r.positions])).toEqual([
        ['assigned', [{ position, outcome: 'assigned', businessUnit: { id: units[own], name: own } }]],
        ['assigned', [{ position, outcome: 'refused', code: 'DELEGATION_SCOPE_VIOLATION' }]],
      ]);
      expect(summary.positions).toEqual({ assigned: 1, alreadyAssigned: 0, unresolved: 0, refused: 1 });

      const write = async (object: string, data: Record<string, unknown>) => {
        const res = await h.stack.apiAs(h.admin, 'POST', `/data/${object}`, data);
        const body = (await res.json()) as any;
        return [res.status, body?.error?.code ?? body?.code];
      };
      const assign = (user_id: string | undefined, unit: string) =>
        write('sys_user_position', { user_id, position, business_unit_id: units[unit] });
      // By hand the person is put in the unit first, as the import does. The other one is in both by now.
      expect(await write('sys_business_unit_member', { user_id: handId, business_unit_id: units[own] })).toEqual([201, undefined]);
      expect(await assign(handId, own)).toEqual([201, undefined]);
      expect(await assign(ownId, other)).toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
    } finally {
      h.admin = admin;
    }
    const both = [[position, units[own]], [position, units[other]]].sort();
    expect((await h.held(otherId!)).sort()).toEqual(both);
    expect((await h.held(handId!)).sort()).toEqual(both);
    expect(await h.held(ownId!)).toEqual([[position, units[own]]]);
  }

  it('an administrator who may assign in North only is refused in West, and nothing is written there', () =>
    assignsOnlyIn('North', 'West', northDelegate.name));

  it('a database that still has the old key refuses the second department on the row, and takes it once the key is gone', async () => {
    const id = (await h.importUsers({ rows: [{ email: mail('old-key'), business_unit: 'North', positions: position }] })).rows[0].id;
    // The people of the test before this one hold two, which the old key does not allow.
    for (const row of await h.find('sys_user_position', { position })) {
      if (row.user_id !== id) await h.ql.delete('sys_user_position', { where: { id: row.id }, context: SYS });
    }
    // As an earlier release built it: `USER_POSITION_OLD_KEY_INDEX_NAME` in metadata-protocol.
    const oldKey = 'uniq_sys_user_position_user_id_position_organization_id';
    const driver = h.ql.getDriver('sys_user_position');
    await driver.execute(`CREATE UNIQUE INDEX ${oldKey} ON sys_user_position (user_id, position, organization_id)`);

    const row = { email: mail('old-key'), business_unit: 'West', positions: position };
    const refused = await h.importUsers({ mode: 'upsert', rows: [row] });
    expect(refused.rows[0]).toMatchObject({
      ok: true, businessUnit: { outcome: 'assigned' },
      positions: [{ position, outcome: 'held_elsewhere', businessUnit: { id: units.North, name: 'North' } }],
      error: expect.stringContaining('os migrate apply'),
    });
    expect(refused.summary.positions).toEqual({ assigned: 0, alreadyAssigned: 0, unresolved: 0, refused: 1 });
    expect(await h.held(id)).toEqual([[position, units.North]]);

    await driver.execute(`DROP INDEX ${oldKey}`);
    const taken = await h.importUsers({ mode: 'upsert', rows: [row] });
    expect(taken.rows[0].positions).toEqual([{ position, outcome: 'assigned', businessUnit: { id: units.West, name: 'West' } }]);
    expect((await h.held(id)).sort()).toEqual([[position, units.North], [position, units.West]].sort());
  });

  // Last: the tests before it run in an organization with no company.
  it('an administrator of one company is refused in the other one, and nothing is written there', async () => {
    for (const name of ['Harbor Ltd', 'Summit Ltd']) units[name] = await h.unit({ name, kind: 'company' });
    await assignsOnlyIn('Harbor Ltd', 'Summit Ltd', harborDelegate.name);
  });
});
