// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `BusinessUnitGraphService.unitsOfUser` answers the units a person is in
 * (`direct`) and those with every unit above them (`reach`), and the two agree
 * with the expansions that answer the other direction:
 *
 *   person ∈ expandUnitMembers(unit)  exactly when  unit ∈ direct(person)
 *   person ∈ expandUsers(unit)        exactly when  unit ∈ reach(person)
 *
 * The agreement is held on drawn trees, not on chosen ones: a sharing rule's
 * grant is stored from the expansions today, and a reader that matches a stored
 * unit against a person's own units must admit the same people.
 *
 * Measured on a REAL engine (ObjectQL + SqlDriver over in-memory SQLite)
 * carrying the shipped `SysBusinessUnit` and `SysBusinessUnitMember`.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { isUnitMembershipActive, UNIT_MEMBERSHIP_DATE_COLUMNS } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysBusinessUnit, SysBusinessUnitMember, SysOrganization } from '@objectstack/platform-objects/identity';
import { BusinessUnitGraphService } from './business-unit-graph.js';
import type { SharingEngine } from './sharing-service.js';
import { readMembershipToCompletion } from './team-graph.js';

const ORG = 'org_a';
const ELSEWHERE = 'org_b';
const DAY = 86_400_000;
const CASES = 200;
/** Move this to draw other trees; a failure prints the seed of its own case. */
const FIRST_SEED = 44_849;

interface Unit { id: string; parent: string | null; org: string; active: boolean | null }
interface Membership { user: string; unit: string; org: string; from?: number; to?: number }
interface Drawn { units: Unit[]; users: string[]; memberships: Membership[]; screen: string | null }

let driver: SqlDriver;
let engine: ObjectQL;

beforeAll(async () => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
  engine = new ObjectQL();
  engine.registerDriver(driver as never, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.business-units-of-user',
    name: 'business units of user',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [SysOrganization, SysBusinessUnit, SysBusinessUnitMember],
  } as never);
  await engine.syncSchemas();
});
afterEach(async () => {
  await driver.execute('DELETE FROM sys_business_unit_member');
  await driver.execute('DELETE FROM sys_business_unit');
});
afterAll(async () => { await engine.destroy(); });

const iso = (ms: number | undefined) => (ms === undefined ? null : new Date(ms).toISOString());

async function store(units: Unit[], memberships: Membership[]): Promise<void> {
  const put = async (object: string, rows: Record<string, unknown>[]) => {
    for (let i = 0; i < rows.length; i += 250) await driver.bulkCreate(object, rows.slice(i, i + 250) as never);
  };
  await put('sys_business_unit', units.map((u) => ({
    id: u.id, name: u.id, kind: 'department', active: u.active, parent_business_unit_id: u.parent, organization_id: u.org,
  })));
  await put('sys_business_unit_member', memberships.map((m, i) => ({
    id: `bum_${String(i).padStart(5, '0')}`, user_id: m.user, business_unit_id: m.unit, organization_id: m.org,
    effective_from: iso(m.from), effective_to: iso(m.to),
  })));
}

/** A small seeded generator (mulberry32): the same seed draws the same case. */
function drawing(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    below: (n: number) => Math.floor(next() * n),
    oneIn: (n: number) => next() * n < 1,
  };
}

function draw(seed: number): Drawn {
  const { below, oneIn } = drawing(seed);
  const count = 6 + below(5);
  // Ids in no relation to the tree, so no answer rests on the order rows are read in.
  const ids = Array.from({ length: count }, (_, i) => `bu_${(i * 7 + seed) % 11}_${i}`);
  const units: Unit[] = ids.map((id, i) => ({
    id,
    // Half the units hang under the one before them, which is what makes trees deep.
    parent: i === 0 || oneIn(10) ? null : ids[oneIn(2) ? i - 1 : below(i)]!,
    org: oneIn(12) ? ELSEWHERE : ORG,
    active: oneIn(9) ? false : oneIn(9) ? null : true,
  }));
  // A loop: a unit whose parent is one drawn after it. The product refuses to
  // store one; a row written before that refusal existed can still hold it.
  if (oneIn(8)) units[0]!.parent = ids[1 + below(count - 1)]!;

  const now = Date.now();
  const users = Array.from({ length: 6 }, (_, i) => `usr_${i}`);
  const memberships: Membership[] = [];
  for (const user of users) {
    const named = new Set(Array.from({ length: below(4) }, () => (oneIn(12) ? 'bu_no_row' : ids[below(count)]!)));
    for (const unit of named) {
      memberships.push({
        user, unit, org: oneIn(12) ? ELSEWHERE : ORG,
        ...[{}, {}, { from: now - DAY, to: now + DAY }, { from: now - 30 * DAY, to: now - DAY }, { from: now + DAY }][below(5)],
      });
    }
  }
  return { units, users, memberships, screen: oneIn(4) ? null : ORG };
}

/** Which of the shapes the agreement must cover one case contains. */
function shapesOf({ units, users, memberships, screen }: Drawn, answers: Map<string, { direct: string[]; reach: string[] }>): string[] {
  const byId = new Map(units.map((u) => [u.id, u]));
  const now = Date.now();
  const inForce = (m: Membership) => (m.from ?? now) <= now && (m.to ?? now + 1) > now;
  const inScreen = (org: string) => !screen || org === screen;
  const counting = memberships.filter((m) => inForce(m) && inScreen(m.org) && byId.has(m.unit));
  /** The units on the way up from `id`, itself first, and whether the way loops. */
  const wayUp = (id: string) => {
    const way: Unit[] = [];
    for (let u = byId.get(id); u; u = u.parent ? byId.get(u.parent) : undefined) {
      if (way.includes(u)) return { way, loops: true };
      way.push(u);
    }
    return { way, loops: false };
  };
  const shapes = new Set<string>();
  for (const m of counting) {
    const { way, loops } = wayUp(m.unit);
    if (loops) shapes.add('a loop above a member');
    if (way[0]!.active === false) shapes.add('a member of a unit switched off');
    const off = way.findIndex((u) => u.active === false);
    if (off > 0 && way.length > off + 1) shapes.add('a unit switched off between a member and a unit above it');
    if (way[0]!.active === null) shapes.add('a unit whose active flag was never set');
    if (way.some((u) => !inScreen(u.org))) shapes.add('a unit of another organization above a member');
  }
  if (memberships.some((m) => m.from !== undefined && m.from > now)) shapes.add('a membership that has not begun');
  if (memberships.some((m) => m.to !== undefined && m.to <= now)) shapes.add('a membership that has ended');
  if (memberships.some((m) => inForce(m) && !byId.has(m.unit))) shapes.add('a membership that names a unit with no row');
  if (memberships.some((m) => inForce(m) && !inScreen(m.org))) shapes.add('a membership of another organization');
  for (const user of users) {
    if (!memberships.some((m) => m.user === user)) shapes.add('a person in no unit');
    const { direct, reach } = answers.get(user)!;
    if (direct.some((a) => direct.some((b) => ![a, b].some((x) => wayUp(x === a ? b : a).way.some((u) => u.id === x))))) {
      shapes.add('a person in units on different branches');
    }
    if (direct.length === 1 && reach.length >= 5) shapes.add('a person reached through five levels');
  }
  if (!screen) shapes.add('no organization screen');
  return [...shapes];
}

const EVERY_SHAPE = [
  'a loop above a member',
  'a member of a unit switched off',
  'a membership of another organization',
  'a membership that has ended',
  'a membership that has not begun',
  'a membership that names a unit with no row',
  'a person in no unit',
  'a person in units on different branches',
  'a person reached through five levels',
  'a unit of another organization above a member',
  'a unit switched off between a member and a unit above it',
  'a unit whose active flag was never set',
  'no organization screen',
];

/**
 * `reachesUser` as it stood before it shared its climb with `unitsOfUser`: the
 * oracle for "answers what it answered before".
 */
async function reachesUserBefore(
  reads: SharingEngine, organizationId: string | null, businessUnitId: string, userId: string, width: 'unit' | 'subtree',
): Promise<boolean> {
  const scoped = (where: Record<string, unknown>) => (organizationId ? { ...where, organization_id: organizationId } : where);
  const read = (object: string, where: Record<string, unknown>, fields: readonly string[]) =>
    readMembershipToCompletion(reads, { object, where: scoped(where), fields, subject: 'the oracle', kind: 'check' });
  const usable = async () => {
    const row = (await read('sys_business_unit', { id: businessUnitId }, ['active']))?.[0];
    return !!row && row.active !== false;
  };
  const rows = await read('sys_business_unit_member', { user_id: userId }, ['user_id', 'business_unit_id', ...UNIT_MEMBERSHIP_DATE_COLUMNS]);
  let level = [...new Set((rows ?? []).filter((r) => isUnitMembershipActive(r, Date.now())).map((r) => String(r.business_unit_id)))];
  if (width === 'unit') return level.includes(businessUnitId) && usable();
  const seen = new Set(level);
  while (level.length > 0) {
    if (level.includes(businessUnitId)) return usable();
    const units = await read('sys_business_unit', { id: { $in: level }, active: { $ne: false } }, ['parent_business_unit_id']);
    level = [...new Set((units ?? []).map((u) => String(u.parent_business_unit_id ?? '')).filter((id) => id && !seen.has(id)))];
    for (const id of level) seen.add(id);
  }
  return false;
}

/** The engine with every distinct read put to the store once: nothing is written within a case. */
function readingOnce(): SharingEngine {
  const answers = new Map<string, Promise<unknown>>();
  return { ...engine, find: (object: string, query: unknown) => {
    const read = JSON.stringify([object, query]);
    if (!answers.has(read)) answers.set(read, engine.find(object, query as never));
    return answers.get(read)!;
  } } as never;
}

/** The engine, with `before` run ahead of each read, by its position from 1. */
function watched(before: (nth: number, object: string) => void): SharingEngine {
  let nth = 0;
  return { ...engine, find: async (object: string, query: unknown) => {
    before(nth += 1, object);
    return engine.find(object, query as never);
  } } as never;
}

describe('unitsOfUser is both expansions, asked about one person', () => {
  it(`agrees with them, and reachesUser with what it answered before, on ${CASES} drawn cases`, async () => {
    const met = new Map<string, number>(EVERY_SHAPE.map((shape) => [shape, 0]));
    for (let seed = FIRST_SEED; seed < FIRST_SEED + CASES; seed += 1) {
      const drawn = draw(seed);
      await store(drawn.units, drawn.memberships);
      const reads = readingOnce();
      const graph = new BusinessUnitGraphService({ engine: reads, organizationId: drawn.screen });
      const answers = new Map<string, { direct: string[]; reach: string[] }>();
      for (const user of drawn.users) answers.set(user, await graph.unitsOfUser(user));

      // Every disagreement of the case, so a failure shows the seed and the pattern.
      const wrong: string[] = [];
      for (const { direct, reach } of answers.values()) {
        if (new Set(direct).size !== direct.length || new Set(reach).size !== reach.length) wrong.push('a unit is listed twice');
      }
      for (const unit of [...drawn.units.map((u) => u.id), 'bu_no_row']) {
        const narrow = new Set(await graph.expandUnitMembers(unit));
        const wide = new Set(await graph.expandUsers(unit));
        for (const user of drawn.users) {
          const { direct, reach } = answers.get(user)!;
          if (direct.includes(unit) !== narrow.has(user)) wrong.push(`direct: ${user} ${unit}, expansion says ${narrow.has(user)}`);
          if (reach.includes(unit) !== wide.has(user)) wrong.push(`reach: ${user} ${unit}, expansion says ${wide.has(user)}`);
          for (const width of ['unit', 'subtree'] as const) {
            const before = await reachesUserBefore(reads, drawn.screen, unit, user, width);
            if ((await graph.reachesUser(unit, user, width)) !== before) wrong.push(`reachesUser ${width}: ${user} ${unit}, was ${before}`);
          }
        }
      }
      expect(wrong, `seed ${seed}`).toEqual([]);

      for (const shape of shapesOf(drawn, answers)) met.set(shape, (met.get(shape) ?? 0) + 1);
      await driver.execute('DELETE FROM sys_business_unit_member');
      await driver.execute('DELETE FROM sys_business_unit');
    }
    // The agreement covers a shape only if the shape was drawn.
    expect([...met].filter(([, times]) => times === 0).map(([shape]) => shape)).toEqual([]);
    expect([...met.keys()].sort()).toEqual([...EVERY_SHAPE].sort());
  }, 60_000);
});

/** `depth` units, each under the one before, and `usr_deep` in the lowest. */
async function chain(depth: number): Promise<string[]> {
  const ids = Array.from({ length: depth }, (_, i) => `bu_l${i}`);
  await store(
    ids.map((id, i) => ({ id, parent: i === 0 ? null : ids[i - 1]!, org: ORG, active: true })),
    [{ user: 'usr_deep', unit: ids[depth - 1]!, org: ORG }],
  );
  return ids;
}

describe('the reads behind it', () => {
  it('are one for the memberships and one per level, on a unit of 1,000 members', async () => {
    const ids = await chain(5);
    await driver.bulkCreate('sys_business_unit_member', Array.from({ length: 999 }, (_, i) => ({
      id: `more_${i}`, user_id: `usr_more_${i}`, business_unit_id: ids[4], organization_id: ORG,
    })) as never);
    const read: string[] = [];
    const graph = new BusinessUnitGraphService({ engine: watched((_, object) => read.push(object)), organizationId: ORG });

    expect(await graph.unitsOfUser('usr_deep')).toEqual({ direct: [ids[4]], reach: [...ids].reverse() });
    expect(read).toEqual(['sys_business_unit_member', ...ids.map(() => 'sys_business_unit')]);

    // One question reads no further than its answer.
    read.length = 0;
    expect(await graph.reachesUser(ids[4]!, 'usr_deep', 'subtree')).toBe(true);
    expect(read).toEqual(['sys_business_unit_member', 'sys_business_unit']);
    read.length = 0;
    expect(await graph.reachesUser(ids[0]!, 'usr_deep', 'unit')).toBe(false);
    expect(read).toEqual(['sys_business_unit_member']);
  });

  it('refuse when any one of them fails, and the next call reads again', async () => {
    const ids = await chain(3);
    for (let failing = 1; failing <= 4; failing += 1) {
      const graph = new BusinessUnitGraphService({
        engine: watched((nth) => { if (nth === failing) throw new Error('connection reset'); }),
        organizationId: ORG,
      });
      await expect(graph.unitsOfUser('usr_deep'), `read ${failing}`).rejects.toThrow(/business units of user 'usr_deep'.*connection reset/);
      expect(await graph.unitsOfUser('usr_deep'), `after read ${failing}`).toEqual({ direct: [ids[2]], reach: [...ids].reverse() });
    }
  });

  it('refuse when a read cannot be vouched complete', async () => {
    await chain(3);
    for (const short of ['sys_business_unit_member', 'sys_business_unit']) {
      // A full page whose rows carry no id: the walk cannot tell what follows it.
      const graph = new BusinessUnitGraphService({
        engine: { ...engine, find: async (object: string, query: unknown) => (object === short
          ? Array.from({ length: 1000 }, () => ({ user_id: 'usr_deep', business_unit_id: 'bu_l2' }))
          : engine.find(object, query as never)) } as never,
        organizationId: ORG,
      });
      await expect(graph.unitsOfUser('usr_deep'), short).rejects.toThrow(/business units of user 'usr_deep'.*could not continue past a page/);
    }
  });

  it('answer the store as it is at each call', async () => {
    await chain(2);
    const graph = new BusinessUnitGraphService({ engine: engine as never, organizationId: ORG });
    expect(await graph.unitsOfUser('usr_deep')).toEqual({ direct: ['bu_l1'], reach: ['bu_l1', 'bu_l0'] });
    await driver.execute('DELETE FROM sys_business_unit_member');
    expect(await graph.unitsOfUser('usr_deep')).toEqual({ direct: [], reach: [] });
  });

  it('are none for no person', async () => {
    const graph = new BusinessUnitGraphService({ engine: watched(() => { throw new Error('read'); }), organizationId: ORG });
    expect(await graph.unitsOfUser('')).toEqual({ direct: [], reach: [] });
  });
});
