// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D2] `CallerUnits`: a person's units per organization, read once for
 * one operation and kept nowhere else.
 *
 * On a REAL engine (ObjectQL + SqlDriver over in-memory SQLite) carrying the
 * shipped organization, unit and membership objects. What a unit's sets ARE is
 * `unitsOfUser`'s, held against both expansions in
 * `business-units-of-user-44849.test.ts`; here each answer is held to it, and
 * to the ids written out.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withRequestGrantRows } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysBusinessUnit, SysBusinessUnitMember, SysOrganization } from '@objectstack/platform-objects/identity';
import { BusinessUnitGraphService } from './business-unit-graph.js';
import { CallerUnits, type UnitsInOrganization } from './caller-units.js';
import type { SharingEngine } from './sharing-service.js';
import { bootDatedUnits } from './__tests__/unit-membership-dates.testkit.js';

const A = 'org_a';
const B = 'org_b';
const DAY = 86_400_000;
const at = (delta: number) => new Date(Date.now() + delta).toISOString();

let driver: SqlDriver;
let ql: ObjectQL;

beforeAll(async () => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
  ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  ql.registerApp({
    id: 'com.objectstack.qa.caller-units', name: 'caller units', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [
      SysOrganization, SysBusinessUnit, SysBusinessUnitMember,
      { name: 'sys_position', label: 'Position', tenancy: { enabled: false }, fields: { name: { name: 'name', type: 'text' } } },
    ],
  } as never);
  await ql.syncSchemas();
});
afterAll(async () => { await ql.destroy(); });

const unit = (id: string, organization_id: string, parent: string | null = null, active = true) =>
  driver.create('sys_business_unit', { id, name: id, kind: 'department', active, parent_business_unit_id: parent, organization_id } as never);
const member = (user: string, unitId: string, organization_id: string, dates: Record<string, unknown> = {}) =>
  driver.create('sys_business_unit_member', { id: `${user}-${unitId}`, user_id: user, business_unit_id: unitId, organization_id, ...dates } as never);

/** The engine, with every read listed, and each `find` handed to `answer` first. */
function watched(answer?: (object: string, read: number) => unknown): { engine: SharingEngine; reads: string[] } {
  const reads: string[] = [];
  const find = async (object: string, query: unknown) => {
    reads.push(object);
    const given = answer?.(object, reads.length);
    return given === undefined ? ql.find(object, query as never) : given;
  };
  return { reads, engine: new Proxy(ql, { get: (target, key) => (key === 'find' ? find : Reflect.get(target, key, target)) }) as never };
}

const sorted = (units: readonly UnitsInOrganization[]) =>
  units.map((u) => ({ organization: u.organization, direct: [...u.direct].sort(), reach: [...u.reach].sort() }));

beforeEach(async () => {
  // org_a: a_top > a_mid > a_low; a_top > a_off (off) > a_under. org_b: b_top > b_low, and a loop b_x <> b_y.
  await unit('a_top', A);
  await unit('a_mid', A, 'a_top');
  await unit('a_low', A, 'a_mid');
  await unit('a_off', A, 'a_top', false);
  await unit('a_under', A, 'a_off');
  await unit('b_top', B);
  await unit('b_low', B, 'b_top');
  await unit('b_x', B, 'b_y');
  await unit('b_y', B, 'b_x');
});
afterEach(async () => {
  await driver.execute('DELETE FROM sys_business_unit_member');
  await driver.execute('DELETE FROM sys_business_unit');
});

describe('[ADR-0170 D2] a person\'s units, per organization', () => {
  it('answers one pair of sets for each organization, each what the graph answers under that screen', async () => {
    await member('ann', 'a_low', A);
    await member('ann', 'a_off', A); // switched off: no unit, and nothing above it through it
    await member('ann', 'a_under', A); // on, under a unit that is off: itself alone
    await member('ann', 'b_low', B);
    await member('ann', 'b_x', B); // a parent cycle: the read ends
    await member('ann', 'b_top', A); // a unit of another organization than the membership's
    await member('ann', 'a_mid', A, { effective_from: at(-9 * DAY), effective_to: at(-DAY) }); // ended

    const units = sorted(await new CallerUnits(ql as never).of('ann'));
    expect(units).toEqual([
      { organization: A, direct: ['a_low', 'a_under'], reach: ['a_low', 'a_mid', 'a_top', 'a_under'] },
      { organization: B, direct: ['b_low', 'b_x'], reach: ['b_low', 'b_top', 'b_x', 'b_y'] },
    ]);
    for (const { organization, ...sets } of units) {
      const graph = await new BusinessUnitGraphService({ engine: ql as never, organizationId: organization }).unitsOfUser('ann');
      expect(sets).toEqual({ direct: graph.direct.sort(), reach: graph.reach.sort() });
    }
  });

  it('does not list an organization in which the person has no unit now', async () => {
    await member('ann', 'a_low', A);
    await member('ann', 'b_low', B, { effective_from: at(DAY) }); // not begun
    expect((await new CallerUnits(ql as never).of('ann')).map((u) => u.organization)).toEqual([A]);
    await driver.execute("UPDATE sys_business_unit SET active = 0 WHERE id = 'a_low'");
    expect(await new CallerUnits(ql as never).of('ann')).toEqual([]);
  });

  it('a membership that carries no organization gives no unit, and is never read without a screen', async () => {
    await member('ann', 'a_low', A);
    const { engine } = watched((object, read) => (object === 'sys_business_unit_member' && read === 1
      ? [{ id: 'm', organization_id: null }, { id: 'n', organization_id: '' }] : undefined));
    expect(await new CallerUnits(engine).of('ann')).toEqual([]);
  });

  it('a composition with no organization object gives one pair, read without a screen', async () => {
    const t = await bootDatedUnits();
    try {
      await t.member('m1', 'ann', 'bu_low');
      await t.member('m2', 'ann', 'bu_side', {}, { organization_id: 'org_elsewhere' });
      expect(sorted(await new CallerUnits(t.ql as never).of('ann'))).toEqual([
        { organization: null, direct: ['bu_low', 'bu_side'], reach: ['bu_low', 'bu_mid', 'bu_side', 'bu_top'] },
      ]);
    } finally {
      await t.close();
    }
  });

  it('an engine that cannot say whether it has organizations is screened', async () => {
    await member('ann', 'a_low', A);
    const engine = { find: (object: string, query: unknown) => ql.find(object, query as never) } as never;
    expect((await new CallerUnits(engine).of('ann')).map((u) => u.organization)).toEqual([A]);
  });

  it('no person has no units, and costs no read', async () => {
    const { engine, reads } = watched();
    for (const nobody of [undefined, null, '']) expect(await new CallerUnits(engine).of(nobody)).toEqual([]);
    expect(reads).toEqual([]);
  });
});

describe('[ADR-0170 D2] read once per operation, and kept nowhere else', () => {
  it('one operation reads once however often it asks; the next one reads again and sees a membership that ended', async () => {
    await member('ann', 'a_low', A);
    await member('ann', 'b_low', B);
    const { engine, reads } = watched();

    const first = new CallerUnits(engine);
    const [once, again] = await Promise.all([first.of('ann'), first.of('ann')]);
    expect(again).toBe(once);
    expect(await first.of('ann')).toBe(once);
    const cost = reads.length;
    // Her organizations; then per organization her memberships and one read a level: three up in A, two in B.
    expect(cost).toBe(1 + (1 + 3) + (1 + 2));

    await driver.execute("DELETE FROM sys_business_unit_member WHERE business_unit_id = 'b_low'");
    expect((await new CallerUnits(engine).of('ann')).map((u) => u.organization)).toEqual([A]);
    expect(reads.length).toBe(cost + 1 + (1 + 3));
  });

  it('a request made for another person gets each identity\'s own units', async () => {
    await member('ann', 'a_low', A);
    await member('agent', 'b_low', B);
    const units = new CallerUnits(ql as never);
    expect((await units.of('agent')).flatMap((u) => u.direct)).toEqual(['b_low']);
    expect((await units.of('ann')).flatMap((u) => u.direct)).toEqual(['a_low']);
    expect((await units.of('agent')).flatMap((u) => u.direct)).toEqual(['b_low']);
  });
});

describe('[ADR-0170 D2] a read that fails', () => {
  it('whichever read it is: no unit in any organization for that operation, said once at warn', async () => {
    await member('ann', 'a_low', A);
    await member('ann', 'b_low', B);
    const whole = watched();
    await new CallerUnits(whole.engine).of('ann');
    expect(whole.reads.length).toBe(8);

    for (let failing = 1; failing <= whole.reads.length; failing++) {
      const { engine } = watched((_object, read) => {
        if (read === failing) throw new Error('the database went away');
        return undefined;
      });
      const warn = vi.fn();
      const units = new CallerUnits(engine, { warn });
      expect(await units.of('ann'), `read ${failing}`).toEqual([]);
      expect(await units.of('ann'), `read ${failing}, asked again`).toEqual([]);
      expect(warn, `read ${failing}`).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![1]).toMatchObject({ userId: 'ann', error: expect.stringContaining('the database went away') });
    }
    // The next operation reads again.
    expect(await new CallerUnits(ql as never).of('ann')).toHaveLength(2);
  });
});

describe('[#46525] inside one inbound request the rows are read once', () => {
  const sys = { context: { isSystem: true } };
  const ask = (engine: SharingEngine, user = 'ann') => new CallerUnits(engine).of(user).then(sorted);
  const LOW = [{ organization: A, direct: ['a_low'], reach: ['a_low', 'a_mid', 'a_top'] }];
  let engine: SharingEngine;
  let reads: string[];
  beforeEach(async () => {
    await member('ann', 'a_low', A);
    ({ engine, reads } = watched());
    // The first question sets the write watch: a request older than it holds nothing.
    await withRequestGrantRows(() => ask(engine));
    reads.length = 0;
  });

  it('for one person, however many operations ask; outside a request each operation reads', async () => {
    await withRequestGrantRows(async () => {
      expect(await ask(engine)).toEqual(LOW);
      const once = reads.length;
      for (let i = 0; i < 4; i++) expect(await ask(engine)).toEqual(LOW);
      expect(reads).toHaveLength(once);
      expect(await ask(engine, 'bob'), 'another person is another answer').toEqual([]);
      expect(await ask(engine)).toEqual(LOW);
    });
    reads.length = 0;
    await ask(engine);
    const alone = reads.length;
    await ask(engine);
    expect(reads).toHaveLength(2 * alone);
  });

  it.each<[string, () => Promise<unknown>, unknown]>([
    ['the membership is deleted', () => ql.delete('sys_business_unit_member', { where: { id: 'ann-a_low' }, ...sys } as never), []],
    ['the membership ends', () => ql.update('sys_business_unit_member', { effective_to: at(-DAY) }, { where: { id: 'ann-a_low' }, ...sys } as never), []],
    ['the unit is switched off', () => ql.update('sys_business_unit', { active: false }, { where: { id: 'a_low' }, ...sys } as never), []],
    ['the unit is moved to the top', () => ql.update('sys_business_unit', { parent_business_unit_id: null }, { where: { id: 'a_low' }, ...sys } as never), [{ organization: A, direct: ['a_low'], reach: ['a_low'] }]],
    ['the unit and its memberships are deleted', async () => {
      await ql.delete('sys_business_unit_member', { where: { id: 'ann-a_low' }, ...sys } as never);
      await ql.delete('sys_business_unit', { where: { id: 'a_low' }, ...sys } as never);
    }, []],
    ['a second membership begins', () => ql.insert('sys_business_unit_member', { id: 'ann-b_low', user_id: 'ann', business_unit_id: 'b_low', organization_id: B }, sys as never),
      [...LOW, { organization: B, direct: ['b_low'], reach: ['b_low', 'b_top'] }]],
  ])('%s in the same request: the next operation answers it', async (_what, change, after) => {
    await withRequestGrantRows(async () => {
      expect(await ask(engine)).toEqual(LOW);
      await change();
      expect(await ask(engine)).toEqual(after);
    });
  });

  it('a write to a position ends the hold', async () => {
    await withRequestGrantRows(async () => {
      await ask(engine);
      const once = reads.length;
      await ql.insert('sys_position', { id: 'p1', name: 'clerk' }, sys as never);
      // What a write that names no unit cannot change is read again all the same.
      await driver.execute("UPDATE sys_business_unit SET active = 0 WHERE id = 'a_low'");
      expect(await ask(engine)).toEqual([]);
      expect(reads.length).toBeGreaterThan(once);
    });
  });

  it('a membership whose last day passes within the request is judged from the same rows', async () => {
    await driver.execute(`UPDATE sys_business_unit_member SET effective_to = '${at(DAY)}' WHERE id = 'ann-a_low'`);
    await withRequestGrantRows(async () => {
      expect(await ask(engine)).toEqual(LOW);
      const once = reads.length;
      vi.useFakeTimers({ now: Date.now() + 3 * DAY, toFake: ['Date'] });
      try {
        expect(await ask(engine)).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
      expect(reads).toHaveLength(once);
    });
  });

  it('a unit switched off and rolled back is on again afterwards', async () => {
    await withRequestGrantRows(async () => {
      expect(await ask(engine)).toEqual(LOW);
      await expect(ql.transaction(async () => {
        await ql.update('sys_business_unit', { active: false }, { where: { id: 'a_low' }, ...sys } as never);
        expect(await ask(engine)).toEqual([]);
        throw new Error('undo');
      }, sys.context as never)).rejects.toThrow('undo');
      expect(await ask(engine)).toEqual(LOW);
    });
  });
});
