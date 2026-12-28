// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The plugin's handlers on the platform's own tables act on the stored row,
 * whatever an app's hook answers.
 *
 * Real `ObjectQL` over real `SqlDriver`, the plugin's own hooks. Each case runs
 * one write twice, once with a hook that changes nothing and once with one that
 * shapes the write's context ahead of the platform's handler, and compares what
 * the store holds afterwards.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { storedHookRow } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import type { DeclaredSharingRule } from './declared-sharing-rules.js';
import { bindPrimaryBuHooks } from './primary-bu-projection.js';
import { writeCanChangeExpansion } from './bu-tree-recompute.js';
import { canHaveChanged } from './stored-change.js';
import { ruleRegrantQueue } from './rule-hooks.js';
import { bindUnitRuleWriteOrder } from './unit-rule-rows.js';
import { ZoneChangeRecompute } from './zone-change-recompute.js';
import {
  DEAL, IN_ORG, ORG, POSITION, SYSTEM, bootServer, freshModules, type Server, type SharingModules,
} from './__tests__/rule-pass.testkit.js';
import { bootDatedUnits } from './__tests__/unit-membership-dates.testkit.js';

type Hook = (ctx: any) => void;
type Write = (ql: ObjectQL) => Promise<unknown>;
type Seed = [object: string, row: Record<string, unknown>];

const own: SharingModules = await freshModules();
const PAST = '2000-01-01T00:00:00.000Z';
const ASSIGNMENT = 'sys_user_position';
const UNIT = 'sys_business_unit';
const UNIT_MEMBER = 'sys_business_unit_member';
const LEDGER = 'sys_metadata_activation';
const RULE = 'sys_sharing_rule';

const closing: Array<() => Promise<unknown> | undefined> = [];
afterEach(async () => {
  while (closing.length) await closing.pop()!();
});

const rule = (over: Record<string, unknown> = {}): Seed => [RULE, {
  id: 'r1', name: 'won', label: 'Won', object_name: DEAL, criteria_json: JSON.stringify({ stage: 'won' }), recipient_type: 'position',
  recipient_id: POSITION, access_level: 'read', active: true, managed_by: 'admin', customized: false, ...over,
}];
const DECLARED = {
  name: 'declared_won', label: 'Won', description: null, object: DEAL, criteria: { stage: 'won' },
  recipientType: 'position', recipientId: POSITION, accessLevel: 'read', active: true,
} as DeclaredSharingRule;

interface Case {
  /** What the store holds before the write, beside one won deal and `u_ann` in the position. */
  seeds: Seed[];
  object: string;
  event: 'afterInsert' | 'afterUpdate' | 'afterDelete';
  write: Write;
  shapes: Record<string, Hook>;
  declared?: boolean;
}

/** Every rule grant, before the write and after it with `hook` on its event, and what the handlers logged. */
async function run(c: Case, hook: Hook, inTransaction = false) {
  const server: Server = await bootServer(
    { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }, own,
    c.declared ? { declared: [DECLARED] } : {},
  );
  closing.push(() => server.driver.disconnect?.());
  const { ql, driver } = server;
  const seeds: Seed[] = [
    [DEAL, { id: 'd1', stage: 'won', owner_id: 'u_owner' }],
    [ASSIGNMENT, { id: 'a1', user_id: 'u_ann', position: POSITION }],
    ...c.seeds,
  ];
  for (const [object, row] of seeds) await driver.create(object, (object === LEDGER ? row : { organization_id: ORG, ...row }) as never);
  if (c.declared) await server.rules.evaluateRule(DECLARED.name, SYSTEM);
  else for (const r of await server.rules.listRules({}, SYSTEM)) await server.rules.evaluateRule(r.id, SYSTEM);
  const grants = async () => ((await driver.find('sys_record_share', {} as never)) as any[])
    .map((g) => `${g.record_id}:${g.recipient_id}`).sort();

  const before = await grants();
  ql.registerHook(c.event, hook as never, { object: c.object, priority: 100 });
  if (inTransaction) await ql.transaction(async () => { await c.write(ql); }, SYSTEM);
  else await c.write(ql);
  await server.drained();
  return { before, after: await grants(), errors: server.log.filter((l) => l.level === 'error') };
}

const inOrg = { context: IN_ORG } as never;
const byName = (where: Record<string, unknown>) => ({ where, multi: true, context: IN_ORG }) as never;
const without = (...columns: string[]): Hook => (c) => { for (const column of columns) delete c.input.data[column]; };
const answers = (said: Record<string, unknown>): Hook => (c) => {
  if (c.event !== 'afterDelete') c.result = { ...c.result, ...said };
  if (c.previous) Object.assign(c.previous, said);
};
const another: Hook = (c) => { c.input.id = 'another'; };

const UNIT_SEEDS: Seed[] = [
  [UNIT, { id: 'bu1', name: 'One', active: true }],
  [UNIT_MEMBER, { id: 'm1', user_id: 'u_bob', business_unit_id: 'bu1' }],
  rule({ recipient_type: 'business_unit', recipient_id: 'bu1' }),
];
const SWITCH: Seed = [LEDGER, { id: 's1', metadata_type: 'position', name: POSITION, active: true }];

const CASES: Record<string, Case> = {
  'an assignment whose window closed': {
    seeds: [rule()], object: ASSIGNMENT, event: 'afterUpdate',
    write: (ql) => ql.update(ASSIGNMENT, { id: 'a1', valid_until: PAST }, inOrg),
    shapes: {
      'the payload loses the column': without('valid_until'),
      'the answer and the pre-image name someone else': answers({ user_id: 'another' }),
      'the answer and the pre-image name another recipient': answers({ position: 'another' }),
      'the payload is empty and the answer is null': (c) => { c.input.data = {}; c.result = null; c.previous = null; },
    },
  },
  'assignments closed by one bulk update': {
    seeds: [rule()], object: ASSIGNMENT, event: 'afterUpdate',
    write: (ql) => ql.update(ASSIGNMENT, { valid_until: PAST }, byName({ user_id: 'u_ann' })),
    shapes: { 'the payload loses the column': without('valid_until'), 'the answer names someone else': answers({ user_id: 'another' }) },
  },
  'an assignment deleted': {
    seeds: [rule()], object: ASSIGNMENT, event: 'afterDelete',
    write: (ql) => ql.delete(ASSIGNMENT, { where: { id: 'a1' }, context: IN_ORG } as never),
    shapes: { 'the pre-image names someone else': answers({ user_id: 'another' }) },
  },
  'an assignment created': {
    seeds: [rule()], object: ASSIGNMENT, event: 'afterInsert',
    write: (ql) => ql.insert(ASSIGNMENT, { id: 'a2', user_id: 'u_new', position: POSITION, organization_id: ORG }, inOrg),
    shapes: { 'the answer names someone else': answers({ user_id: 'another' }), 'the answer is null': (c) => { c.result = null; } },
  },
  'a unit switched off': {
    seeds: UNIT_SEEDS, object: UNIT, event: 'afterUpdate',
    write: (ql) => ql.update(UNIT, { id: 'bu1', active: false }, inOrg),
    shapes: {
      'the payload loses the column': without('active'),
      'the payload names another column only, the pre-image is edited': (c) => { c.input.data = { name: 'x' }; c.previous.active = false; },
    },
  },
  'units switched off by one bulk update': {
    seeds: UNIT_SEEDS, object: UNIT, event: 'afterUpdate',
    write: (ql) => ql.update(UNIT, { active: false }, byName({ name: 'One' })),
    shapes: { 'the payload loses the column': without('active') },
  },
  'a unit membership moved to someone else': {
    seeds: UNIT_SEEDS, object: UNIT_MEMBER, event: 'afterUpdate',
    write: (ql) => ql.update(UNIT_MEMBER, { id: 'm1', user_id: 'u_zed' }, inOrg),
    shapes: { 'the payload loses the column': without('user_id') },
  },
  'a position switched off': {
    seeds: [rule(), SWITCH], object: LEDGER, event: 'afterUpdate',
    write: (ql) => ql.update(LEDGER, { id: 's1', active: false }, { context: SYSTEM } as never),
    shapes: {
      'the payload loses the column': without('active'),
      'the answer has another name': answers({ name: 'another' }),
      'the answer has another type': answers({ metadata_type: 'another' }),
    },
  },
  'a position switched off by its first ledger row': {
    seeds: [rule()], object: LEDGER, event: 'afterInsert',
    write: (ql) => ql.insert(LEDGER, { id: 's1', metadata_type: 'position', name: POSITION, active: false }, { context: SYSTEM } as never),
    shapes: { 'the answer has another name': answers({ name: 'another' }) },
  },
  'a declared rule switched off': {
    declared: true, seeds: [[LEDGER, { id: 's1', metadata_type: 'sharing_rule', name: DECLARED.name, active: true }]],
    object: LEDGER, event: 'afterUpdate',
    write: (ql) => ql.update(LEDGER, { id: 's1', active: false }, { context: SYSTEM } as never),
    shapes: { 'the answer has another name': answers({ name: 'another' }), 'the answer has another type': answers({ metadata_type: 'another' }) },
  },
  'a rule deleted': {
    seeds: [rule()], object: RULE, event: 'afterDelete',
    write: (ql) => ql.delete(RULE, { where: { id: 'r1' }, context: IN_ORG } as never),
    shapes: { 'the input has another id': another },
  },
  'rules deleted by one bulk delete': {
    seeds: [rule()], object: RULE, event: 'afterDelete',
    write: (ql) => ql.delete(RULE, byName({ name: 'won' })),
    shapes: { 'the input has another id': another },
  },
  'a rule switched off': {
    seeds: [rule()], object: RULE, event: 'afterUpdate',
    write: (ql) => ql.update(RULE, { id: 'r1', active: false }, inOrg),
    shapes: { 'the answer has another id': (c) => { c.result = { ...c.result, id: 'another' }; } },
  },
  'a rule created': {
    seeds: [], object: RULE, event: 'afterInsert',
    write: (ql) => ql.insert(RULE, { ...rule()[1], organization_id: ORG }, inOrg),
    shapes: { 'the answer has another id': (c) => { c.result = { ...c.result, id: 'another' }; } },
  },
};

describe('the grants after a write are those of the stored row, whatever an app\'s hook answers', () => {
  describe.each(Object.entries(CASES))('%s', (_name, c) => {
    it.each(Object.entries(c.shapes))('%s', async (_shape, hook) => {
      const plain = await run(c, () => {});
      expect(plain.after).not.toEqual(plain.before); // the write moves a grant, or the case says nothing
      expect((await run(c, hook)).after).toEqual(plain.after);
    });
  });
});

describe('the run after a commit is fed by the stored row too', () => {
  // The run inside the transaction is made to read a store that has not moved
  // yet, so what stands afterwards is the work of the run after the commit.
  const REPEATED = [
    'an assignment whose window closed', 'an assignment deleted', 'a unit switched off', 'a position switched off', 'a rule deleted',
  ];
  it.each(REPEATED.flatMap((name) => Object.entries(CASES[name]!.shapes).map(([shape, hook]) => [name, shape, hook] as const)))(
    '%s: %s', async (name, _shape, hook) => {
      const c = CASES[name]!;
      const { after, errors } = await run({
        ...c,
        write: async (ql) => {
          const remove = ql.delete.bind(ql);
          ql.delete = (async (object: string, ...rest: unknown[]) => (
            object === 'sys_record_share' ? 0 : (remove as (...args: unknown[]) => Promise<unknown>)(object, ...rest)
          )) as never;
          try { await c.write(ql); } finally { ql.delete = remove; }
        },
      }, hook, true);
      expect(after).toEqual([]);
      expect(errors).toEqual([]);
    });
});

describe('the primary unit after a member write is that of the stored row, whatever an app\'s hook answers', () => {
  const WRITES: Record<string, [Case['event'], (ql: ObjectQL) => Promise<unknown>]> = {
    'a delete': ['afterDelete', (ql) => ql.delete(UNIT_MEMBER, { where: { id: 'm1' }, context: SYSTEM } as never)],
    'a bulk delete': ['afterDelete', (ql) => ql.delete(UNIT_MEMBER, { where: { user_id: 'u1' }, multi: true, context: SYSTEM } as never)],
    'a move to someone else': ['afterUpdate', (ql) => ql.update(UNIT_MEMBER, { id: 'm1', user_id: 'u2' }, { context: SYSTEM } as never)],
    'a bulk move': ['afterUpdate', (ql) => ql.update(UNIT_MEMBER, { user_id: 'u2' }, { where: { user_id: 'u1' }, multi: true, context: SYSTEM } as never)],
    'a membership ended': ['afterUpdate', (ql) => ql.update(UNIT_MEMBER, { id: 'm1', effective_to: PAST }, { context: SYSTEM } as never)],
    'a create': ['afterInsert', (ql) => ql.insert(UNIT_MEMBER, {
      id: 'm1', user_id: 'u1', business_unit_id: 'bu_mid', is_primary: true, organization_id: ORG }, { context: SYSTEM } as never)],
  };
  it.each(Object.entries(WRITES))('%s', async (name, [event, write]) => {
    const primaries = async (hook: Hook) => {
      const t = await bootDatedUnits();
      closing.push(() => t.close());
      bindPrimaryBuHooks(t.ql as never);
      await t.user('u1', name === 'a create' ? null : 'bu_mid');
      await t.user('u2');
      if (name !== 'a create') await t.member('m1', 'u1', 'bu_mid');
      const before = [await t.primaryUnitOf('u1'), await t.primaryUnitOf('u2')];
      t.ql.registerHook(event, hook as never, { object: UNIT_MEMBER, priority: 100 });
      await write(t.ql);
      return { before, after: [await t.primaryUnitOf('u1'), await t.primaryUnitOf('u2')] };
    };
    const plain = await primaries(() => {});
    expect(plain.after).not.toEqual(plain.before);
    const shaped = await primaries((c) => {
      answers({ user_id: 'another' })(c);
      if (c.input.data) c.input.data = { user_id: 'another' };
    });
    expect(shaped.after).toEqual(plain.after);
  });
});

describe('what a rule write does to its unit rows is judged by the stored rule, whatever an app\'s hook answers', () => {
  const SWITCH_OFF: Write = (ql) => ql.update(RULE, { id: 'r1', active: false }, inOrg);
  const REMOVE: Write = (ql) => ql.delete(RULE, { where: { id: 'r1' }, context: IN_ORG } as never);
  /** What the handler was told: the rule's id, and whether it was active before and after. */
  const told = async (event: 'afterUpdate' | 'afterDelete', write: Write, hook: Hook) => {
    const server = await bootServer({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }, own);
    closing.push(() => server.driver.disconnect?.());
    const [object, row] = rule();
    await server.driver.create(object, { organization_id: ORG, ...row } as never);
    const heard: unknown[] = [];
    bindUnitRuleWriteOrder(server.ql as never, {
      holdRule: async (id) => await server.ql.findOne(object, { where: { id }, context: SYSTEM } as never) as never,
      followRuleWrite: async (previous, current, id) => { heard.push([id, Boolean(previous?.active), current && Boolean(current.active)]); },
      followRuleCreation: async () => {},
    });
    server.ql.registerHook(event, hook as never, { object, priority: 100 });
    await write(server.ql);
    await server.drained();
    return heard;
  };

  it.each<[string, 'afterUpdate' | 'afterDelete', Write, Hook, unknown]>([
    ['a rule switched off', 'afterUpdate', SWITCH_OFF, () => {}, ['r1', true, false]],
    ['a rule switched off: the answer says active', 'afterUpdate', SWITCH_OFF, (c) => { c.result = { ...c.result, active: true }; }, ['r1', true, false]],
    ['a rule switched off: the pre-image says inactive', 'afterUpdate', SWITCH_OFF, (c) => { c.previous.active = false; }, ['r1', true, false]],
    ['a rule switched off: the answer and the pre-image have another id', 'afterUpdate', SWITCH_OFF, answers({ id: 'another' }), ['r1', true, false]],
    ['a rule deleted: the pre-image has another id', 'afterDelete', REMOVE, answers({ id: 'another' }), ['r1', true, null]],
  ])('%s', async (_name, event, write, hook, expected) => {
    expect(await told(event, write, hook)).toEqual([expected]);
  });
});

describe('a time zone setting is judged by its stored row, whatever an app\'s hook answers', () => {
  const SETTING = 'sys_setting';
  const zone = (value: string, over: Record<string, unknown> = {}) =>
    ({ id: 's1', namespace: 'localization', key: 'timezone', organization_id: 'east', value, ...over });
  /** The organizations whose rules were re-evaluated after `write`, with `hook` ahead of the platform's handler. */
  const covered = async (event: 'afterInsert' | 'afterUpdate', row: Record<string, unknown> | undefined, write: Write, hook: Hook) => {
    const ql = new ObjectQL();
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    closing.push(() => driver.disconnect());
    ql.registerDriver(driver, true);
    await ql.init();
    const text = { type: 'text' };
    ql.registry.registerObject({
      name: SETTING, label: 'Setting', fields: { namespace: text, key: text, organization_id: text, value: text, note: text },
    } as never, 'test');
    await ql.syncSchemas();
    if (row) await driver.create(SETTING, row as never);
    const seen: string[] = [];
    let announce = () => {};
    const recompute = new ZoneChangeRecompute({
      engine: ql as never,
      rules: {
        listDeclaredRules: async () => [{ name: 'day', active: true, criteria: { due: { $lt: '2031-03-10' } } }],
        listEveryRule: async () => [],
        evaluateRule: async () => undefined,
        reconcileDeclaredRule: async (_name: string, { half, organization }: { half: string; organization?: string }) => {
          if (half === 'grant') seen.push(organization ?? 'everywhere');
          return { changedDuringPass: 0 };
        },
      } as never,
      settings: () => ({ subscribe: (_namespace, handler) => { announce = handler; return () => {}; } }),
      backfillEnded: async () => undefined,
    });
    recompute.bind();
    ql.registerHook(event, hook as never, { object: SETTING, priority: 100 });
    await write(ql);
    announce();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await ruleRegrantQueue.whenIdle();
    return seen;
  };
  const move: Write = (ql) => ql.update(SETTING, { id: 's1', value: 'America/New_York' }, { context: SYSTEM } as never);
  const bulk: Write = (ql) => ql.update(SETTING, { value: 'America/New_York' }, { where: { organization_id: 'east' }, multi: true, context: SYSTEM } as never);
  const create: Write = (ql) => ql.insert(SETTING, zone('America/New_York'), { context: SYSTEM } as never);
  const note: Write = (ql) => ql.update(SETTING, { id: 's1', note: 'x' }, { context: SYSTEM } as never);

  it.each<[string, 'afterInsert' | 'afterUpdate', Write, Hook]>([
    ['nothing changed by the hook', 'afterUpdate', move, () => {}],
    ['the payload loses the column', 'afterUpdate', move, without('value')],
    ['a bulk update, the payload loses the column', 'afterUpdate', bulk, without('value')],
    ['the pre-image names another key', 'afterUpdate', move, answers({ key: 'locale' })],
    ['the pre-image names another organization', 'afterUpdate', move, answers({ organization_id: 'west' })],
    ['a create, the payload is empty', 'afterInsert', create, (c) => { c.input.data = {}; }],
    ['a create, the payload names another organization', 'afterInsert', create, (c) => { c.input.data.organization_id = 'west'; }],
  ])('%s', async (_name, event, write, hook) => {
    expect(await covered(event, event === 'afterInsert' ? undefined : zone('Asia/Shanghai'), write, hook)).toEqual(['east']);
  });

  it('another column, and another setting, start nothing', async () => {
    expect(await covered('afterUpdate', zone('Asia/Shanghai'), note, () => {})).toEqual([]);
    expect(await covered('afterUpdate', zone('en-US', { key: 'locale' }), move, answers({ key: 'timezone' }))).toEqual([]);
  });
});

describe('canHaveChanged: only the stored row can answer no', () => {
  const at = (iso: string) => new Date(iso);
  const D = '2026-01-01T00:00:00.000Z';
  const cases: Array<[string, unknown, unknown, boolean]> = [
    ['the same text', { c: 'a' }, { c: 'a' }, false],
    ['two dates of one instant', { c: at(D) }, { c: at(D) }, false],
    ['no value, null and undefined', { c: null }, { c: undefined }, false],
    ['neither side has the column', { x: 1 }, { x: 2 }, false],
    ['another text', { c: 'a' }, { c: 'b' }, true],
    ['two dates', { c: at(D) }, { c: at(PAST) }, true],
    ['a value and null', { c: 'a' }, { c: null }, true],
    ['null and the empty text', { c: null }, { c: '' }, true],
    ['a date and its text', { c: at(D) }, { c: D }, true],
    ['a date and its number', { c: at(D) }, { c: at(D).getTime() }, true],
    ['two unreadable dates', { c: at('no') }, { c: at('no') }, true],
    ['true and 1', { c: true }, { c: 1 }, true],
    ['the column before only', { c: null }, {}, true],
    ['the column after only, with a value', {}, { c: 'a' }, true],
    ['the column after only, null: a store that keeps no key for no value', {}, { c: null }, false],
    ['no row after', { c: 'a' }, null, true],
    ['a count after', { c: 'a' }, 1, true],
    ['no row before', undefined, { c: 'a' }, true],
  ];
  it.each(cases)('%s', (_name, previous, result, changed) => {
    expect(canHaveChanged({ previous, result }, { other: 1 }, ['c'])).toBe(changed);
  });

  it('a payload that names the column, or cannot be read, is a doubt', () => {
    const same = { previous: { c: 'a' }, result: { c: 'a' } };
    expect(canHaveChanged(same, { c: 'a' }, ['c'])).toBe(true);
    expect(canHaveChanged(same, undefined, ['c'])).toBe(true);
    expect(canHaveChanged(same, [], ['c'])).toBe(true);
    // No engine dispatched it: the payload is all there is.
    expect(canHaveChanged({ previous: undefined, result: undefined }, { other: 1 }, ['c'])).toBe(false);
  });

  it.each([
    ['a unit renamed', UNIT, 'bu_mid', { name: 'Renamed' }, 'active'],
    ['a member made not primary', UNIT_MEMBER, 'm1', { is_primary: false }, 'user_id'],
  ])('%s through the engine changed no watched column', async (_name, object, id, values, watched) => {
    const t = await bootDatedUnits();
    closing.push(() => t.close());
    await t.user('u1', 'bu_mid');
    await t.member('m1', 'u1', 'bu_mid');
    const seen: boolean[] = [];
    t.ql.registerHook('afterUpdate', async (c) => { seen.push(writeCanChangeExpansion(object, 'afterUpdate', c)); }, { object });
    await t.ql.update(object, { id, ...values }, { context: SYSTEM } as never);
    await t.ql.update(object, { ...values }, { where: { id }, multi: true, context: SYSTEM } as never);
    const [row] = await t.ql.find(object, { where: { id }, context: SYSTEM } as never);
    await t.ql.update(object, { id, [watched]: row![watched] === true ? false : 'u2' }, { context: SYSTEM } as never);
    expect(seen).toEqual([false, false, true]);
  });

  it('on a store that keeps only written keys, a column with no value is no change, and one that lost its value is', async () => {
    const t = await bootDatedUnits();
    closing.push(() => t.close());
    const written = (row: any) => row && typeof row === 'object'
      ? Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)) : row;
    const { find, findOne, update } = t.driver as any;
    Object.assign(t.driver, {
      find: async (...args: unknown[]) => (await find.apply(t.driver, args)).map(written),
      findOne: async (...args: unknown[]) => written(await findOne.apply(t.driver, args)),
      update: async (...args: unknown[]) => written(await update.apply(t.driver, args)),
    });
    await t.member('m1', 'u1', 'bu_mid');
    await t.member('m2', 'u2', 'bu_mid', { effective_to: new Date(Date.now() + 86_400_000).toISOString() });
    const seen: Array<[string, boolean]> = [];
    for (const object of [UNIT, UNIT_MEMBER]) {
      t.ql.registerHook('afterUpdate', async (c) => {
        const stored = storedHookRow(c) as any;
        expect('parent_business_unit_id' in stored.previous || 'effective_to' in stored.previous).toBe(stored.previous.id === 'm2');
        seen.push([stored.previous.id, writeCanChangeExpansion(object, 'afterUpdate', c)]);
      }, { object });
    }
    await t.ql.update(UNIT, { id: 'bu_top', name: 'Renamed' }, { context: SYSTEM } as never);
    await t.ql.update(UNIT_MEMBER, { id: 'm1', is_primary: false }, { context: SYSTEM } as never);
    await t.ql.update(UNIT_MEMBER, { id: 'm2', effective_to: null }, { context: SYSTEM } as never);
    expect(seen).toEqual([['bu_top', false], ['m1', false], ['m2', true]]);
  });

  it('an update another write overtook is recomputed: the row before it is read ahead of its statement', async () => {
    const t = await bootDatedUnits();
    closing.push(() => t.close());
    await t.driver.update(UNIT, 'bu_mid', { active: false } as never);
    const seen: boolean[] = [];
    t.ql.registerHook('beforeUpdate', async () => { await t.driver.update(UNIT, 'bu_mid', { active: true } as never); }, { object: UNIT });
    t.ql.registerHook('afterUpdate', async (c) => { seen.push(writeCanChangeExpansion(UNIT, 'afterUpdate', c)); }, { object: UNIT });
    await t.ql.update(UNIT, { id: 'bu_mid', active: false }, { context: SYSTEM } as never);
    expect(seen).toEqual([true]);
  });
});
