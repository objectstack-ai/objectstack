// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A business unit membership counts within its dates, for every reader of
 * `sys_business_unit_member` in this package: one that ended or has not begun
 * contributes nobody, as if its row did not exist. The rule itself is core's
 * (`isUnitMembershipActive`); these cases hold each reader to it.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { BusinessUnitGraphService } from './business-unit-graph.js';
import { bindBusinessUnitTreeRecompute, writeCanChangeExpansion } from './bu-tree-recompute.js';
import { backfillPrimaryBu, bindPrimaryBuHooks, reprojectPrimaryBu } from './primary-bu-projection.js';
import { ruleRegrantQueue } from './rule-hooks.js';
import { bootDatedUnits, DAY, ORG, SYSTEM, type DatedUnits } from './__tests__/unit-membership-dates.testkit.js';

const at = (delta: number) => new Date(Date.now() + delta).toISOString();
const ENDED = () => ({ effective_from: at(-30 * DAY), effective_to: at(-DAY) });
const NOT_BEGUN = () => ({ effective_from: at(DAY) });
const CURRENT = () => ({ effective_from: at(-DAY), effective_to: at(DAY) });

let t: DatedUnits;
afterEach(async () => {
  await ruleRegrantQueue.whenIdle(); // the grant half a write queued still reads the store
  await t?.close();
});

/** The four kinds of row, in the unit `bu_mid`, and nobody else. */
async function people() {
  t = await bootDatedUnits();
  await t.member('m1', 'u_open', 'bu_mid');
  await t.member('m2', 'u_current', 'bu_mid', CURRENT());
  await t.member('m3', 'u_ended', 'bu_mid', ENDED());
  await t.member('m4', 'u_future', 'bu_mid', NOT_BEGUN());
  // A date a person cleared, stored as the empty text.
  await t.member('m5', 'u_cleared', 'bu_mid');
  await t.driver.execute("UPDATE sys_business_unit_member SET effective_from = '', effective_to = '' WHERE id = 'm5'");
}
const COUNTED = ['u_cleared', 'u_current', 'u_open'];

describe('sharing to a unit', () => {
  it('expands a unit, and a unit with those under it, to the memberships within their dates', async () => {
    await people();
    const graph = new BusinessUnitGraphService({ engine: t.ql as never, organizationId: ORG });
    expect((await graph.expandUnitMembers('bu_mid')).sort()).toEqual(COUNTED);
    expect((await graph.expandUsers('bu_top')).sort()).toEqual(COUNTED);
  });

  it('grants a unit rule, a subtree rule and a queue rule to them alone', async () => {
    await people();
    await t.evaluateAll();
    for (const user of COUNTED) expect(await t.sharedWith(user), user).toEqual(['queue', 'tree', 'unit']);
    for (const user of ['u_ended', 'u_future']) expect(await t.sharedWith(user), user).toEqual([]);
  });

  it('a person outside the dates in one unit and within them in another keeps the other', async () => {
    t = await bootDatedUnits();
    await t.member('m1', 'u1', 'bu_mid', ENDED());
    await t.member('m2', 'u1', 'bu_side');
    await t.evaluateAll();
    expect(await t.sharedWith('u1')).toEqual(['side']);
  });
});

describe('BusinessUnitGraphService.reachesUser is the expansion asked about one person', () => {
  it('agrees with both widths for every person and unit of a drawn tree', async () => {
    t = await bootDatedUnits();
    // A fixed sequence, so a failure names the same tree every time.
    let seed = 5;
    const draw = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
    const units = Array.from({ length: 14 }, (_, i) => `r${i}`);
    for (const [i, id] of units.entries()) {
      await t.driver.create('sys_business_unit', {
        id, name: id, organization_id: draw(8) === 0 ? 'org_b' : ORG, active: draw(6) !== 0,
        // One loop in the tree, which both walks must leave.
        parent_business_unit_id: i === 0 ? 'r3' : units[draw(i)],
      } as never);
    }
    const users = Array.from({ length: 24 }, (_, i) => `p${i}`);
    const dates = [() => ({}), CURRENT, ENDED, NOT_BEGUN, () => ({})];
    let n = 0;
    for (const user of users) {
      for (const unit of new Set([units[draw(14)], units[draw(14)]])) {
        await t.member(`x${n++}`, user, unit, dates[draw(5)](), draw(9) === 0 ? { organization_id: 'org_b' } : {});
      }
    }
    // Nothing is written from here on, so a read asked again is answered from the
    // first one: some 1,400 questions, each distinct read put to the store once.
    const answers = new Map<string, Promise<any[]>>();
    const engine = { ...t.ql, find: (object: string, query: any) => {
      const read = JSON.stringify([object, query]);
      if (!answers.has(read)) answers.set(read, t.ql.find(object, query));
      return answers.get(read)!;
    } };
    let reached = 0;
    for (const organizationId of [ORG, null]) {
      const graph = new BusinessUnitGraphService({ engine: engine as never, organizationId });
      for (const unit of [...units, 'nowhere']) {
        const [narrow, wide] = [await graph.expandUnitMembers(unit), await graph.expandUsers(unit)];
        for (const user of users) {
          expect(await graph.reachesUser(unit, user, 'unit'), `${unit} ${user} unit`).toBe(narrow.includes(user));
          expect(await graph.reachesUser(unit, user, 'subtree'), `${unit} ${user} subtree`).toBe(wide.includes(user));
          if (wide.includes(user) && !narrow.includes(user)) reached += 1;
        }
      }
    }
    expect(reached).toBeGreaterThan(20); // the climb was exercised, not only the unit itself
  });

  it('both stop at a unit that is switched off, and at one of another organization, with units and people under it', async () => {
    t = await bootDatedUnits();
    const unit = (id: string, parent: string | null, rest: Record<string, unknown> = {}) => t.driver.create('sys_business_unit', {
      id, name: id, organization_id: ORG, active: true, parent_business_unit_id: parent, ...rest,
    } as never);
    // top > live > live_below; top > off > off_below > off_deep; top > other > other_below
    await unit('top', null);
    await unit('live', 'top');
    await unit('live_below', 'live');
    await unit('off', 'top', { active: false });
    await unit('off_below', 'off');
    await unit('off_deep', 'off_below');
    await unit('other', 'top', { organization_id: 'org_b' });
    await unit('other_below', 'other');
    const units = ['top', 'live', 'live_below', 'off', 'off_below', 'off_deep', 'other', 'other_below'];
    for (const id of units) await t.member(`m_${id}`, `in_${id}`, id);

    /** Whom each unit reaches: itself alone, and with the units under it. */
    const REACH: Record<string, { unit: string[]; subtree: string[] }> = {
      top: { unit: ['top'], subtree: ['top', 'live', 'live_below'] },
      live: { unit: ['live'], subtree: ['live', 'live_below'] },
      live_below: { unit: ['live_below'], subtree: ['live_below'] },
      off: { unit: [], subtree: [] },
      off_below: { unit: ['off_below'], subtree: ['off_below', 'off_deep'] },
      off_deep: { unit: ['off_deep'], subtree: ['off_deep'] },
      other: { unit: [], subtree: [] },
      other_below: { unit: ['other_below'], subtree: ['other_below'] },
    };
    const graph = new BusinessUnitGraphService({ engine: t.ql as never, organizationId: ORG });
    for (const id of units) {
      const people = (inside: string[]) => inside.map((name) => `in_${name}`).sort();
      expect((await graph.expandUnitMembers(id)).sort(), `${id} unit`).toEqual(people(REACH[id].unit));
      expect((await graph.expandUsers(id)).sort(), `${id} subtree`).toEqual(people(REACH[id].subtree));
      for (const inside of units) for (const width of ['unit', 'subtree'] as const) {
        expect(await graph.reachesUser(id, `in_${inside}`, width), `${id} in_${inside} ${width}`).toBe(REACH[id][width].includes(inside));
      }
    }
  });

  it('refuses when a read fails, rather than answering "not a member"', async () => {
    await people();
    const engine = { ...t.ql, find: async (object: string, query: any) => {
      if (object === 'sys_business_unit_member') throw new Error('connection reset');
      return t.ql.find(object, query);
    } };
    const graph = new BusinessUnitGraphService({ engine: engine as never, organizationId: ORG });
    await expect(graph.reachesUser('bu_mid', 'u_open', 'unit')).rejects.toThrow(/connection reset/);
  });
});

describe('the queue a unit is a member of', () => {
  it('lists, admits and names the queue for memberships within their dates only', async () => {
    await people();
    // The list round-robin and least-loaded assignment choose from.
    expect(await t.queues.expandMembers('q_mid', ORG)).toEqual(COUNTED);
    for (const user of [...COUNTED, 'u_ended', 'u_future']) {
      const counts = COUNTED.includes(user);
      expect(await t.queues.isMember(user, 'q_mid', ORG), user).toBe(counts);
      expect(await t.queues.queuesOf(user, ORG), user).toEqual(counts ? ['q_mid'] : []);
    }
  });
});

describe('a write that sets a date', () => {
  it('is a write that can change who a unit reaches', () => {
    for (const field of ['effective_from', 'effective_to']) {
      expect(writeCanChangeExpansion('sys_business_unit_member', 'afterUpdate', { input: { data: { [field]: null } } }), field).toBe(true);
    }
    expect(writeCanChangeExpansion('sys_business_unit_member', 'afterUpdate', { input: { data: { is_primary: true } } })).toBe(false);
  });

  it('that has passed takes the shared records away before the write returns', async () => {
    t = await bootDatedUnits();
    await t.member('m1', 'u1', 'bu_mid');
    await t.member('m2', 'u2', 'bu_mid');
    await t.evaluateAll();
    bindBusinessUnitTreeRecompute(t.ql as never, t.rules, { warn: vi.fn() }, async () => true);
    expect(await t.sharedWith('u1')).toEqual(['queue', 'tree', 'unit']);

    await t.ql.update('sys_business_unit_member', { id: 'm1', effective_to: at(-60_000) }, { context: SYSTEM } as never);

    expect(await t.sharedWith('u1')).toEqual([]);
    expect(await t.sharedWith('u2')).toEqual(['queue', 'tree', 'unit']);
  });
});

describe('the primary unit', () => {
  it('is cleared, or moves to a membership that counts, when the write ends the primary one', async () => {
    t = await bootDatedUnits();
    bindPrimaryBuHooks(t.ql as never);
    await t.user('u1');
    await t.user('u2');
    const write = (row: Record<string, unknown>) =>
      t.ql.insert('sys_business_unit_member', { organization_id: ORG, is_primary: true, ...row }, { context: SYSTEM } as never);
    await write({ id: 'm1', user_id: 'u1', business_unit_id: 'bu_mid' });
    await write({ id: 'm2', user_id: 'u2', business_unit_id: 'bu_mid' });
    await write({ id: 'm3', user_id: 'u2', business_unit_id: 'bu_side', ...CURRENT() });
    expect(await t.primaryUnitOf('u1')).toBe('bu_mid');

    for (const id of ['m1', 'm2']) {
      await t.ql.update('sys_business_unit_member', { id, effective_to: at(-60_000) }, { context: SYSTEM } as never);
    }

    expect(await t.primaryUnitOf('u1')).toBeNull();
    expect(await t.primaryUnitOf('u2')).toBe('bu_side');
  });

  it('is not one that has not begun', async () => {
    t = await bootDatedUnits();
    bindPrimaryBuHooks(t.ql as never);
    await t.user('u1');
    await t.ql.insert('sys_business_unit_member', {
      id: 'm1', organization_id: ORG, user_id: 'u1', business_unit_id: 'bu_mid', is_primary: true, ...NOT_BEGUN(),
    }, { context: SYSTEM } as never);
    expect(await t.primaryUnitOf('u1')).toBeNull();
  });

  it('a boot clears one left by a membership that has ended, and keeps one that counts', async () => {
    t = await bootDatedUnits();
    await t.user('u_ended', 'bu_mid');
    await t.user('u_moved', 'bu_mid');
    await t.user('u_current');
    await t.member('m1', 'u_ended', 'bu_mid', ENDED());
    await t.member('m2', 'u_moved', 'bu_side');
    await t.member('m3', 'u_moved', 'bu_mid', ENDED());
    await t.member('m4', 'u_current', 'bu_mid', CURRENT());

    expect(await backfillPrimaryBu(t.ql as never)).toEqual({ updated: 3, refused: 0 });

    expect(await t.primaryUnitOf('u_ended')).toBeNull();
    expect(await t.primaryUnitOf('u_moved')).toBe('bu_side');
    expect(await t.primaryUnitOf('u_current')).toBe('bu_mid');
  });

  it('one person\'s recompute writes only a value that changed, and passes a failure on', async () => {
    t = await bootDatedUnits();
    await t.user('u1', 'bu_mid');
    await t.member('m1', 'u1', 'bu_mid', ENDED());
    expect(await reprojectPrimaryBu(t.ql as never, 'u1')).toBe(true);
    expect(await t.primaryUnitOf('u1')).toBeNull();
    expect(await reprojectPrimaryBu(t.ql as never, 'u1')).toBe(false);
    expect(await reprojectPrimaryBu(t.ql as never, 'nobody')).toBe(false);
    const broken = { find: async () => { throw new Error('connection reset'); }, update: async () => undefined };
    await expect(reprojectPrimaryBu(broken as never, 'u1')).rejects.toThrow('connection reset');
  });
});
