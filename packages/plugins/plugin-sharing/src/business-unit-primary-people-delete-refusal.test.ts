// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A person's delete of a unit that is still somebody's primary unit: refused
 * with the reason, and who is told how many people and which.
 *
 * Measured on a REAL engine (ObjectQL + SqlDriver over in-memory SQLite)
 * carrying the SHIPPED objects. What the caller may read is played by a
 * `beforeFind` hook here; the whole path, plugin-auth's identity write guard
 * included, is pinned over HTTP in
 * `packages/qa/dogfood/test/business-unit-member-write-rules.dogfood.test.ts`.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysBusinessUnit, SysBusinessUnitMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import {
  bindBusinessUnitPrimaryPeopleDeleteRefusal,
  type PrimaryPeopleRefusalOptions,
} from './business-unit-primary-people-delete-refusal.js';

const SYS = { isSystem: true, userId: 'usr_admin' } as any;
const ORG = 'org_qa';
const BU = 'sys_business_unit';
const caller = (extra: Record<string, unknown> = {}) => ({ userId: 'usr_admin', tenantId: ORG, ...extra }) as any;

const openEngines: ObjectQL[] = [];
afterEach(async () => {
  while (openEngines.length) {
    try { await openEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

/** Units `plant` and `other`; `people` have `plant` as their primary unit, with no membership row left. */
async function boot(people: readonly string[], options: PrimaryPeopleRefusalOptions | false = {}): Promise<ObjectQL> {
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  await driver.connect();
  const engine = new ObjectQL();
  openEngines.push(engine);
  engine.registerDriver(driver as never, true);
  await engine.init();
  for (const def of [SysOrganization, SysUser, SysBusinessUnit, SysBusinessUnitMember]) {
    engine.registry.registerObject(def as never, 'platform-objects', 'sys');
  }
  await engine.syncSchemas();
  if (options !== false) {
    bindBusinessUnitPrimaryPeopleDeleteRefusal(engine as never, options);
    bindBusinessUnitPrimaryPeopleDeleteRefusal(engine as never, options); // a rebind replaces
  }
  await engine.insert('sys_organization', { id: ORG, name: ORG, slug: ORG }, { context: SYS });
  for (const id of ['plant', 'other']) {
    await engine.insert(BU, { id, name: id, kind: 'department', organization_id: ORG }, { context: SYS });
  }
  for (const name of people) {
    await engine.insert(
      'sys_user',
      { id: `u_${name}`, name, email: `${name}@example.com`, primary_business_unit_id: 'plant' },
      { context: SYS },
    );
  }
  return engine;
}

/** What a person's read of users returns, where it is not everything. */
function narrowUserReads(engine: ObjectQL, narrow: (rows: any[]) => any[]): void {
  engine.registerHook('afterFind', (ctx: any) => {
    if (ctx?.session?.isSystem !== true) ctx.result = narrow(ctx.result);
  }, { object: 'sys_user' });
}

const del = (engine: ObjectQL, context: any) => engine.delete(BU, { where: { id: 'plant' }, context });
const primaryOf = async (engine: ObjectQL, name: string): Promise<unknown> =>
  ((await engine.findOne('sys_user', { where: { id: `u_${name}` }, context: SYS })) as any)?.primary_business_unit_id ?? null;
const unitStands = async (engine: ObjectQL): Promise<boolean> =>
  ((await engine.find(BU, { where: { id: 'plant' }, context: SYS })) as any[]).length === 1;

function expectRestricted(err: any): void {
  expect(err).toBeInstanceOf(Error);
  expect(err.code).toBe('DELETE_RESTRICTED');
  expect(err.status).toBe(409);
  expect(err.dependentObject).toBe('sys_user');
}

describe("a person deletes a unit that is still somebody's primary unit (real engine, shipped objects)", () => {
  it('refuses with 409 DELETE_RESTRICTED, the number and the names, and leaves everything in place', async () => {
    const engine = await boot(['Bo', 'Ann']);
    const err: any = await del(engine, caller()).catch((e) => e);
    expectRestricted(err);
    expect(err.dependentCount).toBe(2);
    expect(err.message).toContain('Ann, Bo');
    expect(await unitStands(engine)).toBe(true);
    expect(await primaryOf(engine, 'Ann')).toBe('plant');
  });

  it("speaks the caller's language, and a deployment's own sentence wins", async () => {
    const engine = await boot(['Ann', 'Bo']);
    const err: any = await del(engine, caller({ locale: 'zh-CN' })).catch((e) => e);
    expect(err.message).toContain('主属业务单元');
    expect(err.message).toContain('Ann、Bo');

    const own = await boot(['Ann'], {
      translator: () => (key) => (key === 'errors.unit_delete_primary_people_named' ? 'OWN {{names}}' : key),
    });
    expect((await del(own, caller()).catch((e) => e)).message).toBe('OWN Ann');
  });

  it('names at most five people, and still counts them all', async () => {
    const engine = await boot(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7']);
    const err: any = await del(engine, caller()).catch((e) => e);
    expect(err.dependentCount).toBe(7);
    expect(err.message).toContain('A5…');
    expect(err.message).not.toContain('A6');
  });

  it('a caller who reads only some of the people is told neither the number nor a name', async () => {
    const engine = await boot(['Ann', 'Bo']);
    narrowUserReads(engine, (rows) => rows.filter((r) => r.name === 'Ann'));
    const err: any = await del(engine, caller()).catch((e) => e);
    expectRestricted(err);
    expect(err).not.toHaveProperty('dependentCount');
    for (const text of [err.message, err.developerMessage]) expect(text).not.toMatch(/Ann|Bo|\b[12]\b/);
  });

  it('a caller who cannot read the names is told the number alone', async () => {
    const engine = await boot(['Ann', 'Bo']);
    narrowUserReads(engine, (rows) => rows.map(({ name: _name, ...rest }) => rest));
    const err: any = await del(engine, caller()).catch((e) => e);
    expectRestricted(err);
    expect(err.dependentCount).toBe(2);
    expect(err.message).toContain('2');
    expect(err.message).not.toMatch(/Ann|Bo/);
  });

  it('a caller whose read of users is refused still gets the refusal, and the log says what was withheld', async () => {
    const warn = vi.fn();
    const engine = await boot(['Ann'], { logger: { warn } });
    engine.registerHook('beforeFind', (ctx: any) => {
      if (ctx?.session?.isSystem !== true) throw Object.assign(new Error('no read'), { code: 'PERMISSION_DENIED', status: 403 });
    }, { object: 'sys_user' });
    const err: any = await del(engine, caller()).catch((e) => e);
    expectRestricted(err);
    expect(err).not.toHaveProperty('dependentCount');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('a banned person counts like any other', async () => {
    const engine = await boot(['Ann', 'Bo']);
    await engine.update('sys_user', { id: 'u_Bo', banned: true }, { context: SYS } as any);
    const err: any = await del(engine, caller()).catch((e) => e);
    expectRestricted(err);
    expect(err.dependentCount).toBe(2);
    expect(err.message).toContain('Ann, Bo');
  });

  it('a bulk delete that reaches the unit is refused too, and removes nothing', async () => {
    const engine = await boot(['Ann']);
    const err: any = await engine
      .delete(BU, { where: { kind: 'department' }, multi: true, context: caller() } as any)
      .catch((e) => e);
    expectRestricted(err);
    expect(((await engine.find(BU, { where: {}, context: SYS })) as any[]).length).toBe(2);
  });

  it('deletes once nobody has it as their primary unit', async () => {
    const engine = await boot(['Ann']);
    await engine.update('sys_user', { id: 'u_Ann', primary_business_unit_id: 'other' }, { context: SYS } as any);
    await expect(del(engine, caller())).resolves.toBe(true);
    expect(await primaryOf(engine, 'Ann')).toBe('other');
  });
});

describe('what the refusal leaves as it was', () => {
  it('a system delete clears the primary unit of each person', async () => {
    const engine = await boot(['Ann']);
    await expect(del(engine, SYS)).resolves.toBe(true);
    expect(await primaryOf(engine, 'Ann')).toBeNull();
  });

  it('CONTROL: without it, and without the identity guard, a person clears them too', async () => {
    const engine = await boot(['Ann'], false);
    await expect(del(engine, caller())).resolves.toBe(true);
    expect(await primaryOf(engine, 'Ann')).toBeNull();
  });
});
