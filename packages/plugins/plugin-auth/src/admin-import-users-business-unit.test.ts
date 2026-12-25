// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44077] import-users places each person in the business unit their row names.
 *
 * The engine here is a fake, so this file pins what the import asks of it and
 * how it reports what cannot be judged. The real lookup, guard, permissions and
 * database answer in
 * `packages/qa/dogfood/test/import-users-business-unit.dogfood.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/objectql';
import { validationFailure } from '@objectstack/types';
import { runAdminImportUsers, type IdentityImportDeps } from './admin-import-users.js';

const ACTOR = { id: 'admin-1', email: 'admin@example.com' };
const ACTOR_CTX = { userId: 'admin-1', positions: [], permissions: [] };
const refusal = (code: string, status: number, message = code) => Object.assign(new Error(message), { code, status });

type Row = Record<string, any>;

/** One field's condition: a bare value, `$in` or `$ne`. Anything else is not implemented. */
function matches(value: unknown, condition: any): boolean {
  if (condition === null || typeof condition !== 'object') return value === condition;
  return Object.entries(condition).every(([op, operand]) => {
    if (op === '$in') return (operand as unknown[]).includes(value);
    if (op === '$ne') return value !== operand;
    throw new Error(`fake engine: unsupported operator ${op}`);
  });
}

function makeDeps(opts: {
  units?: Row[];
  members?: Row[];
  users?: Row[];
  positions?: Row[];
  grant?: 'absent' | 'unresolved';
  /** Thrown by the read of the units / the write of a membership. */
  readFails?: Error;
  writeFails?: Error;
  /** Names of the `sys_user` fields an installed package adds. */
  added?: string[];
} = {}) {
  const tables: Record<string, Row[]> = {
    sys_user: opts.users ?? [],
    sys_business_unit: opts.units ?? [],
    sys_business_unit_member: opts.members ?? [],
    sys_user_position: opts.positions ?? [],
  };
  const find = vi.fn(async (object: string, q: any) => {
    if (object === 'sys_business_unit' && opts.readFails) throw opts.readFails;
    const found = (tables[object] ?? []).filter((r) => Object.entries(q?.where ?? {}).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`fake engine: unsupported operator ${k}`);
      return matches(r[k], v);
    }));
    return typeof q?.limit === 'number' ? found.slice(0, q.limit) : found;
  });
  const insert = vi.fn(async (object: string, data: any, _options?: any) => {
    if (object === 'sys_business_unit_member') {
      if (opts.writeFails) throw opts.writeFails;
      tables[object].push({ id: `m-${tables[object].length + 1}`, ...data });
    }
    return {};
  });
  const update = vi.fn(async (object: string, data: any, options?: any) => {
    assertEngineUpdateDispatch(data, options);
    Object.assign(tables[object]?.find((r) => r.id === data.id) ?? {}, data);
    return {};
  });
  const createUser = vi.fn(async ({ body }: any) => {
    const user = { id: `u-${tables.sys_user.length + 1}`, email: body.email, name: body.name };
    tables.sys_user.push(user);
    return { user };
  });
  const warn = vi.fn();
  const resolveActorContext = vi.fn(async () => (opts.grant === 'unresolved' ? undefined : ACTOR_CTX));
  const deps = {
    getAuthApi: async () => ({ createUser }),
    getAuthContext: async () => ({ password: { config: { minPasswordLength: 8, maxPasswordLength: 128 } } }),
    getDataEngine: () => ({
      find,
      insert,
      update,
      registry: {
        getPackagedObjectOwner: () => ({ definition: { fields: { email: {}, name: {} } } }),
        getPackagedObjectBase: () => ({ fields: Object.fromEntries(['email', 'name', ...(opts.added ?? [])].map((f) => [f, {}])) }),
      },
    }),
    phoneNumberEnabled: () => false,
    emailServiceAvailable: () => true,
    smsInviteAvailable: () => false,
    sendInviteSms: async () => {},
    noteMustChangePasswordIssued: () => {},
    logger: { warn },
    ...(opts.grant === 'absent'
      ? {}
      : { createGrant: { resolveActorContext, runAtomically: async (run: () => Promise<unknown>) => run() } }),
  } as unknown as IdentityImportDeps;
  const run = async (body: Row) => {
    const res = await runAdminImportUsers(deps, new Request('http://localhost/api/v1/auth/admin/import-users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passwordPolicy: 'none', format: 'json', ...body }),
    }), ACTOR);
    expect(res.status).toBe(200);
    return res.body.data as any;
  };
  const positionWrites = () => insert.mock.calls.filter(([object]) => object === 'sys_user_position').map(([, data]) => data);
  const placements = () => insert.mock.calls.filter(([object]) => object === 'sys_business_unit_member');
  return { run, tables, find, insert, update, warn, resolveActorContext, placements, positionWrites };
}

const EAST: Row = { id: 'bu-east', code: 'E-S', name: 'Sales', active: true };
const SOUTH: Row = { id: 'bu-south', code: 'S-S', name: 'Sales', active: true };
const FIN: Row = { id: 'bu-fin', code: null, name: 'Finance', active: true };

describe('import-users: the business unit column', () => {
  it('writes the membership under the importer\'s own access, leaves the primary flag to the table, and takes the column', async () => {
    const m = makeDeps({ units: [EAST, SOUTH, FIN] });
    const data = await m.run({
      rows: [{ email: 'a@x.co', business_unit: ' E-S ' }, { email: 'b@x.co', business_unit: 'Finance' }, { email: 'c@x.co' }],
    });
    expect(m.placements()).toEqual([
      ['sys_business_unit_member', { user_id: 'u-1', business_unit_id: 'bu-east' }, { context: ACTOR_CTX }],
      ['sys_business_unit_member', { user_id: 'u-2', business_unit_id: 'bu-fin' }, { context: ACTOR_CTX }],
    ]);
    expect(data.rows.map((r: any) => r.businessUnit)).toEqual([
      { businessUnit: 'E-S', outcome: 'assigned' }, { businessUnit: 'Finance', outcome: 'assigned' }, undefined,
    ]);
    expect(data.summary.businessUnits).toEqual({ assigned: 2, alreadyAssigned: 0, unresolved: 0, ambiguous: 0, refused: 0 });
    expect(data.summary.ignoredColumns).toEqual([]);
  });

  it('a value that is one unit\'s code names that unit, also where another unit has it as its name', async () => {
    const m = makeDeps({ units: [{ id: 'by-name', code: 'X', name: 'OPS', active: true }, { id: 'by-code', code: 'OPS', name: 'Operations', active: true }] });
    await m.run({ rows: [{ email: 'a@x.co', business_unit: 'OPS' }] });
    expect(m.placements()[0][1]).toMatchObject({ business_unit_id: 'by-code' });
  });

  it('a unit the database matched without case is not the unit the cell names', async () => {
    const m = makeDeps({ units: [EAST] });
    // A case-insensitive collation answers `e-s` with the row whose code is `E-S`.
    m.find.mockImplementation(async (object: string) => (object === 'sys_business_unit' ? [EAST] : []));
    const data = await m.run({ rows: [{ email: 'a@x.co', business_unit: 'e-s' }] });
    expect(data.rows[0].businessUnit).toEqual({ businessUnit: 'e-s', outcome: 'unresolved' });
    expect(m.placements()).toEqual([]);
  });

  it('a numeric code from a workbook is read as its text; a cell that is neither text nor a number is unreadable', async () => {
    const m = makeDeps({ units: [{ id: 'bu-1001', code: '1001', name: 'Plant', active: true }] });
    const data = await m.run({ rows: [{ email: 'a@x.co', business_unit: 1001 }, { email: 'b@x.co', business_unit: ['1001'] }] });
    expect(data.rows.map((r: any) => [r.ok, r.businessUnit])).toEqual([
      [true, { businessUnit: '1001', outcome: 'assigned' }], [true, { outcome: 'unreadable' }],
    ]);
    expect(data.rows[1].error).toContain('business_unit');
    expect(data.summary.businessUnits).toMatchObject({ assigned: 1, unresolved: 1 });
  });

  it('a blank cell, and a declared null value, name no unit and read nothing', async () => {
    const m = makeDeps({ units: [EAST] });
    const data = await m.run({
      nullValues: ['N/A'], rows: [{ email: 'a@x.co', business_unit: '  ' }, { email: 'b@x.co', business_unit: 'N/A' }],
    });
    expect(data.rows.every((r: any) => r.ok && r.businessUnit === undefined)).toBe(true);
    expect(m.resolveActorContext).not.toHaveBeenCalled();
    expect(m.find.mock.calls.filter(([o]) => o === 'sys_business_unit')).toEqual([]);
  });

  it('a dry run reads and writes no placement, and reports zeros', async () => {
    const m = makeDeps({ units: [EAST] });
    const data = await m.run({ dryRun: true, rows: [{ email: 'a@x.co', business_unit: 'E-S' }] });
    expect(m.placements()).toEqual([]);
    expect(data.rows[0].businessUnit).toBeUndefined();
    expect(data.summary.businessUnits).toEqual({ assigned: 0, alreadyAssigned: 0, unresolved: 0, ambiguous: 0, refused: 0 });
    expect(data.summary.ignoredColumns).toEqual([]);
  });

  it('a person already in the unit keeps the membership as it is, primary flag included', async () => {
    const m = makeDeps({
      units: [EAST],
      users: [{ id: 'old', email: 'old@x.co' }],
      members: [{ id: 'm-old', user_id: 'old', business_unit_id: 'bu-east', is_primary: false }],
    });
    const data = await m.run({ mode: 'upsert', rows: [{ email: 'old@x.co', business_unit: 'E-S', positions: 'buyer' }] });
    expect(data.rows[0]).toMatchObject({ action: 'updated', businessUnit: { businessUnit: 'E-S', outcome: 'already_assigned' } });
    expect(m.placements()).toEqual([]);
    expect(m.update.mock.calls.filter(([o]) => o === 'sys_business_unit_member')).toEqual([]);
    expect(m.positionWrites()).toEqual([{ user_id: 'old', position: 'buyer', business_unit_id: 'bu-east' }]);
  });

  it('a membership that has ended is not one: refused with its reason, no position there, and the row it had is left alone', async () => {
    const old = (n: number, effective_to: unknown) => ({ id: `m-${n}`, user_id: `u-${n}`, business_unit_id: 'bu-east', effective_to });
    const m = makeDeps({
      units: [EAST],
      users: [1, 2, 3].map((n) => ({ id: `u-${n}`, email: `${n}@x.co` })),
      // Ended; ended, by a date that cannot be read; still to end.
      members: [old(1, '2020-01-01T00:00:00Z'), old(2, 'no date'), old(3, '2999-01-01T00:00:00Z')],
    });
    const data = await m.run({ mode: 'upsert', rows: [1, 2, 3].map((n) => ({ email: `${n}@x.co`, business_unit: 'E-S', positions: 'buyer' })) });
    const refused = { businessUnit: 'E-S', outcome: 'refused', cause: 'business_unit_membership_ended' };
    expect(data.rows.map((r: any) => r.businessUnit)).toEqual([refused, refused, { businessUnit: 'E-S', outcome: 'already_assigned' }]);
    expect(data.rows[0]).toMatchObject({
      ok: true, action: 'updated', error: expect.stringMatching(/was in this business unit before.*clear its Effective To date or move it/),
      positions: [{ position: 'buyer', outcome: 'refused', cause: 'business_unit_not_assigned' }],
    });
    expect(data.summary).toMatchObject({ errors: 0, businessUnits: { alreadyAssigned: 1, refused: 2 } });
    expect(m.placements()).toEqual([]);
    expect(m.update.mock.calls.filter(([o]) => o === 'sys_business_unit_member')).toEqual([]);
    expect(m.positionWrites()).toEqual([{ user_id: 'u-3', position: 'buyer', business_unit_id: 'bu-east' }]);
  });

  it('a membership that has not begun stands, and the row\'s position is held there', async () => {
    const m = makeDeps({
      units: [EAST],
      users: [{ id: 'new', email: 'new@x.co' }],
      members: [{ id: 'm-new', user_id: 'new', business_unit_id: 'bu-east', effective_from: '2999-01-01T00:00:00Z' }],
    });
    const data = await m.run({ mode: 'upsert', rows: [{ email: 'new@x.co', business_unit: 'E-S', positions: 'buyer' }] });
    expect(data.rows[0].businessUnit).toEqual({ businessUnit: 'E-S', outcome: 'already_assigned' });
    expect(m.positionWrites()).toEqual([{ user_id: 'new', position: 'buyer', business_unit_id: 'bu-east' }]);
  });

  describe('a unit that is switched off', () => {
    const OFF: Row = { id: 'bu-off', code: 'OLD', name: 'Closed', active: false };
    const off = (field: string) => validationFailure('It is switched off.', [{ field, code: 'invalid_value', message: 'It is switched off.' }]);

    it('is written like any other, and the refusal is reported with its reason; the other rows go on', async () => {
      const m = makeDeps({ units: [EAST, OFF] });
      const write = m.insert.getMockImplementation()!;
      m.insert.mockImplementation(async (object, data, options) => {
        if (data.business_unit_id === 'bu-off') throw off('business_unit_id');
        return write(object, data, options);
      });
      const data = await m.run({
        rows: [{ email: 'a@x.co', business_unit: 'OLD', positions: 'buyer' }, { email: 'b@x.co', business_unit: 'Closed' }, { email: 'c@x.co', business_unit: 'E-S' }],
      });
      expect(data.rows.map((r: any) => r.businessUnit)).toEqual([
        { businessUnit: 'OLD', outcome: 'refused', code: 'VALIDATION_FAILED', cause: 'business_unit_switched_off' },
        { businessUnit: 'Closed', outcome: 'refused', code: 'VALIDATION_FAILED', cause: 'business_unit_switched_off' },
        { businessUnit: 'E-S', outcome: 'assigned' },
      ]);
      expect(data.rows[0]).toMatchObject({
        ok: true, action: 'created', error: expect.stringContaining('It is switched off.'),
        positions: [{ position: 'buyer', outcome: 'refused', cause: 'business_unit_not_assigned' }],
      });
      expect(data.summary).toMatchObject({ created: 3, errors: 0, businessUnits: { assigned: 1, refused: 2, unresolved: 0 } });
    });

    it('is not named as the cause of a refusal that is not about the unit', async () => {
      for (const writeFails of [off('user_id'), refusal('PERMISSION_DENIED', 403)]) {
        const data = await makeDeps({ units: [OFF], writeFails }).run({ rows: [{ email: 'a@x.co', business_unit: 'OLD' }] });
        expect(data.rows[0].businessUnit).toMatchObject({ outcome: 'refused' });
        expect(data.rows[0].businessUnit.cause).toBeUndefined();
      }
    });

    it('is named beside a membership of it that has ended, which is the cause', async () => {
      const m = makeDeps({
        units: [OFF],
        users: [{ id: 'old', email: 'old@x.co' }],
        members: [{ id: 'm-old', user_id: 'old', business_unit_id: 'bu-off', effective_to: '2020-01-01T00:00:00Z' }],
      });
      const data = await m.run({ mode: 'upsert', rows: [{ email: 'old@x.co', business_unit: 'OLD' }] });
      expect(data.rows[0]).toMatchObject({
        businessUnit: { outcome: 'refused', cause: 'business_unit_membership_ended' },
        error: expect.stringContaining('The business unit is also switched off now.'),
      });
      expect(m.placements()).toEqual([]);
    });

    it('gives way to an active unit that has the value, as its code or as its name', async () => {
      const m = makeDeps({ units: [OFF, { ...EAST, code: null, name: 'OLD' }] });
      const data = await m.run({ rows: [{ email: 'a@x.co', business_unit: 'OLD' }] });
      expect(data.rows[0].businessUnit).toEqual({ businessUnit: 'OLD', outcome: 'assigned' });
      expect(m.placements()[0][1]).toMatchObject({ business_unit_id: 'bu-east' });
    });

    it('that shares its name with another one switched off is not picked: no active unit has the name', async () => {
      const m = makeDeps({ units: [OFF, { ...OFF, id: 'bu-off-2', code: 'OLD-2' }] });
      const data = await m.run({ rows: [{ email: 'a@x.co', business_unit: 'Closed' }] });
      expect(data.rows[0].businessUnit).toEqual({ businessUnit: 'Closed', outcome: 'unresolved' });
      expect(m.placements()).toEqual([]);
    });
  });

  it('a package field named like the column keeps it: the value is saved there and names no unit', async () => {
    const m = makeDeps({ units: [EAST], added: ['business_unit'] });
    const data = await m.run({ rows: [{ email: 'a@x.co', business_unit: 'E-S', positions: 'buyer' }] });
    expect(data.rows[0]).toMatchObject({
      ok: true, action: 'created', addedFields: [{ field: 'business_unit', outcome: 'saved' }],
      positions: [{ position: 'buyer', outcome: 'assigned' }],
    });
    expect(m.tables.sys_user[0]).toMatchObject({ business_unit: 'E-S' });
    expect(data.rows[0].businessUnit).toBeUndefined();
    expect(data.summary).toMatchObject({ ignoredColumns: [], businessUnits: { assigned: 0, unresolved: 0, refused: 0 } });
    expect(m.placements()).toEqual([]);
    expect(m.positionWrites()).toEqual([{ user_id: 'u-1', position: 'buyer' }]);
  });

  it.each([
    ['names whose codes tell the units apart', [EAST, SOUTH], 'Sales', /named "Sales" \(codes: E-S, S-S\)\. Use the unit's code/],
    ['a name one of whose units has no code', [EAST, { ...SOUTH, code: null }], 'Sales', /\(codes: E-S\)\. Give each its own code/],
    ['names with no code at all', [{ ...EAST, code: null }, { ...SOUTH, code: null }], 'Sales', /named "Sales"\. Give each its own code/],
    ['a name whose units share one code', [EAST, { ...SOUTH, code: 'E-S' }], 'Sales', /\(codes: E-S\)\. Give each its own code/],
    ['one code on two units', [EAST, { ...SOUTH, code: 'E-S' }], 'E-S', /have the code "E-S"\. Give each its own code/],
  ])('an ambiguous value says to use the code only where that helps: %s', async (_what, units, business_unit, says) => {
    const m = makeDeps({ units });
    const data = await m.run({ rows: [{ email: 'a@x.co', business_unit }] });
    expect(data.rows[0]).toMatchObject({ businessUnit: { businessUnit: business_unit, outcome: 'ambiguous' }, error: expect.stringMatching(says) });
    expect(m.placements()).toEqual([]);
  });

  it('reads the memberships of a batch once, and names a unit positions are held in once', async () => {
    const people = ['a', 'b', 'c'].map((n) => ({ id: n, email: `${n}@x.co` }));
    const m = makeDeps({
      units: [EAST, FIN],
      users: people,
      positions: people.map((p) => ({ id: `p-${p.id}`, user_id: p.id, position: 'buyer', business_unit_id: 'bu-fin' })),
    });
    await m.run({ mode: 'upsert', rows: people.map((p) => ({ email: p.email, business_unit: 'E-S', positions: 'buyer' })) });
    const reads = (object: string) => m.find.mock.calls.filter(([o]) => o === object);
    expect(m.placements()).toHaveLength(3);
    expect(reads('sys_business_unit_member')).toHaveLength(1);
    expect(reads('sys_business_unit').filter(([, q]) => q.where.id)).toHaveLength(1);
  });

  it.each([
    ['absent', 'NOT_IMPLEMENTED'],
    ['unresolved', 'PERMISSION_DENIED'],
  ] as const)('a host whose grant seam is %s refuses the unit, never the user', async (grant, code) => {
    const m = makeDeps({ units: [EAST], grant });
    const data = await m.run({ rows: [{ email: 'a@x.co', business_unit: 'E-S' }] });
    expect(data.rows[0]).toMatchObject({ ok: true, action: 'created', businessUnit: { businessUnit: 'E-S', outcome: 'refused', code } });
    expect(data.rows[0].error).toEqual(expect.any(String));
    expect(data.summary).toMatchObject({ created: 1, errors: 0, businessUnits: { refused: 1 } });
    expect(m.placements()).toEqual([]);
  });

  it('a failed read of the units is reported as refused, not as an unknown unit, and its text stays in the log', async () => {
    const m = makeDeps({ units: [EAST], readFails: new Error('connect ECONNREFUSED 10.0.0.7') });
    const data = await m.run({ rows: [{ email: 'a@x.co', business_unit: 'E-S' }] });
    expect(data.rows[0]).toMatchObject({ ok: true, action: 'created', businessUnit: { outcome: 'refused', code: 'INTERNAL_ERROR' } });
    expect(data.rows[0].error).not.toContain('ECONNREFUSED');
    expect(m.warn).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'));
  });

  it('a refused write names its code and its reason, and the next row goes on', async () => {
    const m = makeDeps({ units: [EAST], writeFails: refusal('PERMISSION_DENIED', 403, 'You may not place people.') });
    const data = await m.run({ rows: [{ email: 'a@x.co', business_unit: 'E-S' }, { email: 'b@x.co' }] });
    expect(data.rows[0]).toMatchObject({
      ok: true, businessUnit: { businessUnit: 'E-S', outcome: 'refused', code: 'PERMISSION_DENIED' },
      error: expect.stringContaining('You may not place people.'),
    });
    expect(data.rows[1]).toMatchObject({ ok: true, action: 'created' });
  });

  it('a row\'s positions are held in its unit; a row that names no unit writes them with none', async () => {
    const m = makeDeps({ units: [EAST] });
    const data = await m.run({
      rows: [{ email: 'a@x.co', business_unit: 'E-S', positions: 'sales_manager;buyer' }, { email: 'b@x.co', positions: 'buyer' }],
    });
    expect(m.positionWrites()).toEqual([
      { user_id: 'u-1', position: 'sales_manager', business_unit_id: 'bu-east' },
      { user_id: 'u-1', position: 'buyer', business_unit_id: 'bu-east' },
      { user_id: 'u-2', position: 'buyer' },
    ]);
    const businessUnit = { id: 'bu-east', code: 'E-S', name: 'Sales' };
    expect(data.rows.map((r: any) => r.positions)).toEqual([
      [{ position: 'sales_manager', outcome: 'assigned', businessUnit }, { position: 'buyer', outcome: 'assigned', businessUnit }],
      [{ position: 'buyer', outcome: 'assigned' }],
    ]);
    expect(data.summary.positions).toEqual({ assigned: 3, alreadyAssigned: 0, unresolved: 0, refused: 0 });
  });

  it.each([
    ['is unknown', { units: [EAST] }, 'Nowhere'],
    ['is shared', { units: [EAST, SOUTH] }, 'Sales'],
    ['is unreadable', { units: [EAST] }, ['E-S']],
    ['is refused', { units: [EAST], writeFails: refusal('PERMISSION_DENIED', 403) }, 'E-S'],
  ])('a row whose unit %s gets no position, never one with no unit', async (_what, opts, business_unit) => {
    const m = makeDeps(opts);
    const data = await m.run({ rows: [{ email: 'a@x.co', business_unit, positions: 'buyer' }] });
    expect(m.positionWrites()).toEqual([]);
    expect(data.rows[0]).toMatchObject({
      ok: true, action: 'created',
      positions: [{ position: 'buyer', outcome: 'refused', cause: 'business_unit_not_assigned' }],
      error: expect.stringContaining('none of its positions was added'),
    });
    expect(data.summary.positions).toMatchObject({ assigned: 0, refused: 1 });
  });

  it('a position the person already holds stays as it is, whatever unit the row names', async () => {
    const m = makeDeps({
      units: [EAST, FIN],
      users: [{ id: 'old', email: 'old@x.co' }],
      positions: [
        { id: 'p-1', user_id: 'old', position: 'here', business_unit_id: 'bu-east' },
        { id: 'p-2', user_id: 'old', position: 'there', business_unit_id: 'bu-fin' },
        { id: 'p-3', user_id: 'old', position: 'nowhere', business_unit_id: null },
        { id: 'p-4', user_id: 'old', position: 'unread', business_unit_id: 'bu-hidden' },
      ],
    });
    const [east, fin] = [{ id: 'bu-east', code: 'E-S', name: 'Sales' }, { id: 'bu-fin', name: 'Finance' }];
    const positions = 'here;there;nowhere;unread';
    const run = async (business_unit?: string) =>
      (await m.run({ mode: 'upsert', rows: [{ email: 'old@x.co', business_unit, positions }] }));

    const named = await run('E-S');
    expect(named.rows[0].positions).toEqual([
      { position: 'here', outcome: 'already_assigned', businessUnit: east },
      { position: 'there', outcome: 'held_elsewhere', businessUnit: fin },
      { position: 'nowhere', outcome: 'already_assigned' },
      { position: 'unread', outcome: 'held_elsewhere', businessUnit: { id: 'bu-hidden' } },
    ]);
    expect(named.rows[0].error).toMatch(/^there, nowhere, unread: already held, but not in the business unit/);
    expect(named.summary.positions).toEqual({ assigned: 0, alreadyAssigned: 4, unresolved: 0, refused: 0 });

    // With no unit to compare against, or none that was assigned, each is simply held, and says where.
    for (const business_unit of [undefined, 'Nowhere']) {
      expect((await run(business_unit)).rows[0].positions).toEqual([
        { position: 'here', outcome: 'already_assigned', businessUnit: { ...east } },
        { position: 'there', outcome: 'already_assigned', businessUnit: fin },
        { position: 'nowhere', outcome: 'already_assigned' },
        { position: 'unread', outcome: 'already_assigned', businessUnit: { id: 'bu-hidden' } },
      ]);
    }
    expect(m.positionWrites()).toEqual([]);
    expect(m.update.mock.calls.filter(([o]) => o === 'sys_user_position')).toEqual([]);
  });
});
