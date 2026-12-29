// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6] A `position` sharing rule that shares only within the record's
 * company (`withinRecordCompany`): whom it reaches, that every road that writes
 * or withdraws its grants gives the same answer, and that its grants follow the
 * record, the posts, the memberships and the units.
 *
 *   grp (top)                chen   post at the top
 *   ├─ co_a (company)        anna   post in its sales department
 *   │  └─ a_sales            ruth   membership tier, belongs to co_a
 *   ├─ co_b (company)        bill   post at the company
 *   │                        mona   post without a unit, belongs to co_b
 *   └─ hq                    hugo   post in a department beside the companies
 *                            nina   post without a unit, belongs to no unit
 *
 * Over a real engine and the SQL driver, with the plugin's own hooks bound.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  bootServer, DEAL, freshModules, IN_ORG, ORG, POSITION, SYSTEM, type Server, type SharingModules,
} from './__tests__/rule-pass.testkit.js';
import {
  canonicalHash, DECLARED_RULE_BACKFILL_OBJECT, declaredRuleVersion, prepareDeclaredRuleBackfill, runDeclaredRuleBackfill,
} from './declared-rule-backfill.js';
import { translateDeclaredSharingRule, type DeclaredSharingRule } from './declared-sharing-rules.js';
import { SysSharingRuleBackfill } from './objects/index.js';
import { PassedDateRecompute } from './passed-date-recompute.js';
import { RECORD_COMPANY_FIELD } from './position-company-holders.js';

// Every case boots a real server, and some then walk two rules over every road: seconds each on a loaded runner.
vi.setConfig({ testTimeout: 60_000 });

const DECLARED = 'within_declared';
const STORED = 'srule_within';
const EVERYONE = ['anna', 'bill', 'chen', 'hugo', 'mona', 'nina', 'ruth'];
const BY_COMPANY = {
  deal_a: ['anna', 'chen', 'ruth'],
  deal_b: ['bill', 'chen', 'mona'],
  deal_none: ['chen'],
};
const EVERYWHERE = { deal_a: EVERYONE, deal_b: EVERYONE, deal_none: EVERYONE };

const declaredRule = (within: boolean, width?: string): DeclaredSharingRule => ({
  name: DECLARED, label: 'Open deals', description: null, object: DEAL, criteria: { stage: 'open' },
  recipientType: 'position', recipientId: POSITION, accessLevel: 'read', active: true,
  ...(within ? { withinRecordCompany: true as const } : {}),
  ...(width ? { expandAs: width } : {}),
});

let modules: SharingModules;
let server: Server | undefined;
beforeAll(async () => { modules = await freshModules(); });
afterEach(async () => { await server?.drained(); await server?.driver.disconnect?.(); server = undefined; });

const insert = (object: string, row: Record<string, unknown>) =>
  server!.ql.insert(object, { organization_id: ORG, ...row }, { context: IN_ORG } as never);
const update = (object: string, row: Record<string, unknown>) =>
  server!.ql.update(object, row, { context: IN_ORG } as never);
const remove = (object: string, id: string) =>
  server!.ql.delete(object, { where: { id }, context: IN_ORG } as never);

const unit = (id: string, kind: string, parent: string | null) =>
  insert('sys_business_unit', { id, name: id, kind, parent_business_unit_id: parent, active: true });
const post = (id: string, user: string, at: string | null) =>
  insert('sys_user_position', { id, user_id: user, position: POSITION, business_unit_id: at });
const belongs = (id: string, user: string, at: string) =>
  insert('sys_business_unit_member', { id, user_id: user, business_unit_id: at });

/** The people each deal is shared with through `rule`, one row each. */
async function grants(rule: string): Promise<Record<string, string[]>> {
  const rows = await server!.driver.find('sys_record_share', { where: { source: 'rule', source_id: rule } } as never) as any[];
  const out: Record<string, string[]> = { deal_a: [], deal_b: [], deal_none: [] };
  for (const row of rows) (out[row.record_id] ??= []).push(row.recipient_id);
  for (const people of Object.values(out)) people.sort();
  return out;
}
const without = (rows: Record<string, string[]>) => Object.fromEntries(Object.entries(rows).filter(([, people]) => people.length > 0));

const allRows = () => server!.driver.find('sys_record_share', { where: {} } as never) as Promise<any[]>;
async function emptyGrants(): Promise<void> {
  for (const row of await allRows()) await server!.driver.delete('sys_record_share', row.id);
}
/** Every person holds every deal through `rule`: what an older state may have left. */
async function overGranted(rule: string): Promise<void> {
  await emptyGrants();
  for (const record of Object.keys(BY_COMPANY)) {
    for (const user of [...EVERYONE, 'gone']) {
      await server!.driver.create('sys_record_share', {
        id: `${record}_${user}`, object_name: DEAL, record_id: record, recipient_type: 'user', recipient_id: user,
        access_level: 'read', source: 'rule', source_id: rule, organization_id: ORG,
      });
    }
  }
}

async function world(options: { within?: boolean; companies?: 0 | 1 | 2; width?: string } = {}): Promise<void> {
  const { within = true, companies = 2, width } = options;
  server = await bootServer(
    { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }, modules,
    { declared: [declaredRule(within, width)] },
  );
  await unit('grp', 'division', null);
  await unit('co_a', companies >= 1 ? 'company' : 'division', 'grp');
  await unit('a_sales', 'department', 'co_a');
  await unit('co_b', companies >= 2 ? 'company' : 'division', 'grp');
  await unit('hq', 'department', 'grp');
  await post('p_chen', 'chen', 'grp');
  await post('p_anna', 'anna', 'a_sales');
  await post('p_bill', 'bill', 'co_b');
  await post('p_hugo', 'hugo', 'hq');
  await post('p_mona', 'mona', null);
  await post('p_nina', 'nina', null);
  await insert('sys_member', { id: 'm_ruth', user_id: 'ruth', role: `member,${POSITION}` });
  await belongs('b_mona', 'mona', 'co_b');
  await belongs('b_ruth', 'ruth', 'co_a');
  await insert('sys_sharing_rule', {
    id: STORED, name: 'within_stored', label: 'Open deals', object_name: DEAL, criteria_json: '{"stage":"open"}',
    recipient_type: 'position', recipient_id: POSITION, within_record_company: within, access_level: 'read', active: true,
    ...(width ? { recipient_expand_as: width } : {}),
  });
  await insert(DEAL, { id: 'deal_a', stage: 'open', [RECORD_COMPANY_FIELD]: companies >= 1 ? 'co_a' : null });
  await insert(DEAL, { id: 'deal_b', stage: 'open', [RECORD_COMPANY_FIELD]: companies >= 2 ? 'co_b' : null });
  await insert(DEAL, { id: 'deal_none', stage: 'open', [RECORD_COMPANY_FIELD]: null });
  await server.drained();
}

const RULES = [['a rule the app declares', DECLARED], ['an organization\'s own rule', STORED]] as const;

describe('whom a rule within the record\'s company reaches', () => {
  it.each(RULES)('%s shares each record with the holders whose post covers its company, and one without a company with the top alone', async (_, rule) => {
    await world();
    expect(await grants(rule)).toEqual(BY_COMPANY);
  });

  it.each([0, 1] as const)('with %i companies it reaches every holder, as a rule without the option', async (companies) => {
    await world({ companies });
    expect(await grants(DECLARED)).toEqual(EVERYWHERE);
    expect(await grants(STORED)).toEqual(EVERYWHERE);
  });

  it('a rule without the option reaches every holder beside two companies', async () => {
    await world({ within: false });
    expect(await grants(DECLARED)).toEqual(EVERYWHERE);
    expect(await grants(STORED)).toEqual(EVERYWHERE);
  });

  it('a post at a unit that is switched off covers nothing, and a company that is switched off keeps its records', async () => {
    await world();
    await update('sys_business_unit', { id: 'a_sales', active: false });
    expect((await grants(STORED)).deal_a).toEqual(['chen', 'ruth']);
    await update('sys_business_unit', { id: 'co_a', active: false });
    await server!.drained();
    expect((await grants(STORED)).deal_a).toEqual(['chen']);
  });

  it('a queue that holds the position keeps answering with every holder', async () => {
    await world();
    await insert('sys_queue', { id: 'q1', name: 'closers', label: 'Closers' });
    await insert('sys_queue_member', { id: 'qm1', queue: 'closers', recipient_type: 'position', recipient_id: POSITION });
    await insert('sys_sharing_rule', {
      id: 'srule_queue', name: 'to_queue', label: 'To the queue', object_name: DEAL, criteria_json: '{"stage":"open"}',
      recipient_type: 'queue', recipient_id: 'closers', access_level: 'read', active: true,
    });
    await server!.drained();
    expect(await grants('srule_queue')).toEqual(EVERYWHERE);
  });
});

describe('every road gives one answer', () => {
  it.each(RULES)('%s: the whole pass, one record, one person, the withdrawal and the check at start', async (_, rule) => {
    await world();
    const rules = server!.rules;
    const row = async () => (await rules.listEveryRule({}, SYSTEM)).find((r) => r.id === rule)!;

    await emptyGrants();
    await rules.evaluateRule(rule, SYSTEM);
    expect(await grants(rule), 'the whole pass grants').toEqual(BY_COMPANY);
    await overGranted(rule);
    await rules.evaluateRule(rule, SYSTEM);
    expect(await grants(rule), 'the whole pass withdraws').toEqual(BY_COMPANY);

    for (const start of [emptyGrants, () => overGranted(rule)]) {
      await start();
      for (const record of Object.keys(BY_COMPANY)) await rules.evaluateAllForRecord(DEAL, record, SYSTEM);
      expect(await grants(rule), 'record by record').toEqual(BY_COMPANY);

      await start();
      for (const user of [...EVERYONE, 'gone']) await rules.reconcileRuleForUser(await row(), user);
      expect(await grants(rule), 'person by person').toEqual(BY_COMPANY);
    }

    await overGranted(rule);
    expect(await rules.revokeRuleGrantsForRetiredRecipients(await row())).toBe(3 * 8 - 7);
    expect(await grants(rule), 'the withdrawal after a unit moved').toEqual(BY_COMPANY);

    if (rule === DECLARED) {
      await overGranted(rule);
      await rules.withdrawDeclaredRuleGrantsFromRetiredRecipients(rule);
      expect(await grants(rule), 'the check at start').toEqual(BY_COMPANY);
      await overGranted(rule);
      await (await rules.declaredRuleRecipientChecks(new Set([rule])))(rule);
      expect(await grants(rule), 'the check at start, rules read together').toEqual(BY_COMPANY);
    }
  });

  it.each(RULES)('%s: a switched-off position reaches nobody on any road', async (_, rule) => {
    await world();
    await server!.ql.insert('sys_metadata_activation', { metadata_type: 'position', name: POSITION, active: false }, { context: SYSTEM } as never);
    expect(without(await grants(rule)), 'the switch').toEqual({});
    await server!.rules.evaluateRule(rule, SYSTEM);
    for (const user of EVERYONE) {
      await server!.rules.reconcileRuleForUser((await server!.rules.listEveryRule({}, SYSTEM)).find((r) => r.id === rule)!, user);
    }
    expect(without(await grants(rule))).toEqual({});
  });

  it.each(RULES)('%s: a read of the units that fails withdraws nothing', async (_, rule) => {
    await world();
    await overGranted(rule);
    const before = await grants(rule);
    const row = (await server!.rules.listEveryRule({}, SYSTEM)).find((r) => r.id === rule)!;
    server!.faults.read = (object) => object === 'sys_business_unit';
    await expect(server!.rules.evaluateRule(rule, SYSTEM)).rejects.toThrow('sys_business_unit is unreadable');
    await expect(server!.rules.reconcileRuleForUser(row, 'bill')).rejects.toThrow('sys_business_unit is unreadable');
    await expect(server!.rules.revokeRuleGrantsForRetiredRecipients(row)).rejects.toThrow('sys_business_unit is unreadable');
    await server!.rules.evaluateAllForRecord(DEAL, 'deal_a', SYSTEM);
    server!.faults.read = undefined;
    expect(await grants(rule)).toEqual(before);
  });
});

describe('the start of a server that declares the rule', () => {
  // Under `single` a declared rule is served deployment-wide, by one whole pass.
  it.each([
    ['isolated', true, BY_COMPANY], ['single', true, BY_COMPANY], ['isolated', false, EVERYWHERE], ['single', false, EVERYWHERE],
  ] as const)('%s, the option %s: the first one grants after it listens, a later one has withdrawn before it does', async (posture, within, wanted) => {
    await world({ within });
    const { ql, rules } = server!;
    ql.setTenancyPostureProvider(() => posture);
    if (posture === 'single') rules.setDeclaredRuleScopes([null]);
    ql.registerObject(SysSharingRuleBackfill as never);
    await ql.syncObjectSchema(SysSharingRuleBackfill.name);
    const deps = { engine: ql as never, rules };
    const start = async () => {
      const plan = await prepareDeclaredRuleBackfill(deps);
      const listening = without(await grants(DECLARED));
      const { completed, current } = await runDeclaredRuleBackfill({ ...deps, plan });
      return { listening, completed, current };
    };

    await emptyGrants();
    expect(await start(), 'the app was just switched on').toEqual({ listening: {}, completed: [DECLARED], current: [] });
    expect(await grants(DECLARED)).toEqual(wanted);

    await overGranted(DECLARED);
    expect(await start(), 'the start after').toEqual({ listening: wanted, completed: [], current: [DECLARED] });
    expect(await grants(DECLARED)).toEqual(wanted);

    // A rule that holds grants and is owed a pass, as one whose declaration changed.
    await ql.delete(DECLARED_RULE_BACKFILL_OBJECT, { where: { rule: DECLARED }, multi: true, context: SYSTEM } as never);
    await overGranted(DECLARED);
    expect(await start(), 'a pass is owed').toEqual({ listening: wanted, completed: [DECLARED], current: [] });
    expect(await grants(DECLARED)).toEqual(wanted);
  });
});

describe('beside the width of a rule that takes its unit from the record', () => {
  it.each(RULES)('%s that names a position and carries both shares with nobody, on any road', async (_, rule) => {
    await world({ width: 'business_unit' });
    const { rules } = server!;
    const row = (await rules.listEveryRule({}, SYSTEM)).find((r) => r.id === rule)!;
    expect(row).toMatchObject({ within_record_company: true, recipient_expand_as: 'business_unit' });
    expect(without(await grants(rule)), 'as the records were saved').toEqual({});
    const roads: Record<string, () => Promise<unknown>> = {
      'the whole pass': () => rules.evaluateRule(rule, SYSTEM),
      'record by record': async () => { for (const record of Object.keys(BY_COMPANY)) await rules.evaluateAllForRecord(DEAL, record, SYSTEM); },
      'person by person': async () => { for (const user of [...EVERYONE, 'gone']) await rules.reconcileRuleForUser(row, user); },
      'the withdrawal': () => rules.revokeRuleGrantsForRetiredRecipients(row),
      ...(rule === DECLARED ? { 'the check at start': () => rules.withdrawDeclaredRuleGrantsFromRetiredRecipients(rule) } : {}),
    };
    for (const [road, run] of Object.entries(roads)) {
      await overGranted(rule);
      await run();
      expect(without(await grants(rule)), road).toEqual({});
    }
  });
});

describe('two groups in one organization', () => {
  /** A second group beside `grp`: dora at its top, carl at its company. */
  const secondGroup = async () => {
    await world();
    await unit('grp_2', 'company', null);
    // Marked while the top was a company with none below it: the one way a record gets such a mark.
    await insert(DEAL, { id: 'deal_g2', stage: 'open', [RECORD_COMPANY_FIELD]: 'grp_2' });
    await unit('co_c', 'company', 'grp_2');
    await post('p_dora', 'dora', 'grp_2');
    await post('p_carl', 'carl', 'co_c');
    await insert(DEAL, { id: 'deal_c', stage: 'open', [RECORD_COMPANY_FIELD]: 'co_c' });
    await server!.drained();
  };
  const TWO_GROUPS = { ...BY_COMPANY, deal_none: ['chen', 'dora'], deal_g2: ['dora'], deal_c: ['carl', 'dora'] };
  const people = [...EVERYONE, 'carl', 'dora', 'gone'];

  /** Both rules, by their stored rows and by every road from none and from too many. */
  const everyRoad = async (expected: Record<string, string[]>, why: string) => {
    const { rules } = server!;
    const wanted = without(expected);
    const both = async (road: string) => {
      for (const [, rule] of RULES) expect(without(await grants(rule)), `${why}: ${road} (${rule})`).toEqual(wanted);
    };
    const start = async (full: boolean) => {
      await emptyGrants();
      if (!full) return;
      for (const [, rule] of RULES) {
        await server!.driver.bulkCreate('sys_record_share', Object.keys(expected).flatMap((record) => people.map((user) => ({
          id: `${rule}_${record}_${user}`, object_name: DEAL, record_id: record, recipient_type: 'user', recipient_id: user,
          access_level: 'read', source: 'rule', source_id: rule, organization_id: ORG,
        }))));
      }
    };
    const pass = async () => { for (const [, rule] of RULES) await rules.evaluateRule(rule, SYSTEM); };

    await both('stored');
    const every = await rules.listEveryRule({}, SYSTEM);
    const rows = RULES.map(([, rule]) => every.find((row) => row.id === rule)!);
    for (const full of [false, true]) {
      await start(full);
      // One call judges the record by both rules.
      for (const record of Object.keys(expected)) await rules.evaluateAllForRecord(DEAL, record, SYSTEM);
      await both('record by record');
      await start(full);
      for (const row of rows) for (const user of people) await rules.reconcileRuleForUser(row, user);
      await both('person by person');
    }
    await start(true);
    for (const row of rows) await rules.revokeRuleGrantsForRetiredRecipients(row);
    await both('the withdrawal');
    await pass();
    await both('the whole pass, over what is right');
    await start(false);
    await pass();
    await both('the whole pass, from none');
  };

  it('a record marked with the top of one group goes to the holders at that top alone, whatever kind it is, and to nobody when there is none', async () => {
    await secondGroup();
    await everyRoad(TWO_GROUPS, 'a company');
    await update('sys_business_unit', { id: 'grp_2', kind: 'division' });
    await server!.drained();
    await everyRoad(TWO_GROUPS, 'a division');
    await remove('sys_user_position', 'p_dora');
    await everyRoad({ ...BY_COMPANY, deal_g2: [], deal_c: ['carl'] }, 'nobody at that top');
  });

  it('a mark on a top unit with no company left below it counts as none', async () => {
    await secondGroup();
    await update('sys_business_unit', { id: 'grp_2', kind: 'division' });
    await update('sys_business_unit', { id: 'co_c', parent_business_unit_id: 'grp' });
    await server!.drained();
    // It is the top of no group any more: its mark names nobody's company, and its people are at no company.
    await everyRoad({ ...BY_COMPANY, deal_g2: ['chen'], deal_c: ['carl', 'chen'] }, 'a top without companies');
  });

  it('the head of the group keeps the records of a company that became a department with nothing above it, when a second company is added', async () => {
    await world();
    await update('sys_business_unit', { id: 'co_a', kind: 'department', parent_business_unit_id: null });
    await server!.drained();
    await everyRoad(EVERYWHERE, 'one company left');
    await unit('co_c', 'company', 'grp');
    await server!.drained();
    await everyRoad({ ...BY_COMPANY, deal_a: ['chen'] }, 'a second company');
  });

  it('a mark that names no unit of the organization, or a unit that is neither a company nor the top of a group, counts as none', async () => {
    await secondGroup();
    await server!.ql.insert('sys_business_unit', {
      id: 'elsewhere', name: 'elsewhere', kind: 'division', parent_business_unit_id: null, active: true, organization_id: 'org_2',
    }, { context: SYSTEM } as never);
    const marks = { deal_other: 'elsewhere', deal_gone: 'no_such_unit', deal_dept: 'hq' };
    for (const [id, mark] of Object.entries(marks)) {
      await server!.driver.create(DEAL, { id, stage: 'open', organization_id: ORG, [RECORD_COMPANY_FIELD]: mark });
    }
    for (const [, rule] of RULES) await server!.rules.evaluateRule(rule, SYSTEM);
    const tops = ['chen', 'dora'];
    await everyRoad({ ...TWO_GROUPS, deal_other: tops, deal_gone: tops, deal_dept: tops }, 'counts as none');
  });

  it('many different marks cost no read of their own, and neither do tops with no company below them', async () => {
    await secondGroup();
    const unitReads = async () => {
      // Settled first: a pass that writes grants reads again to confirm them.
      await server!.rules.evaluateRule(STORED, SYSTEM);
      server!.reads.length = 0;
      await server!.rules.evaluateRule(STORED, SYSTEM);
      return server!.reads.filter((read) => read.includes('sys_business_unit'));
    };
    const before = await unitReads();
    for (let i = 0; i < 20; i += 1) {
      await server!.driver.create('sys_business_unit', { id: `top_${i}`, name: `top_${i}`, kind: 'division', active: true, organization_id: ORG });
      await server!.driver.create(DEAL, { id: `deal_t${i}`, stage: 'open', organization_id: ORG, [RECORD_COMPANY_FIELD]: `top_${i}` });
    }
    expect(await unitReads()).toEqual(before);
    expect((await grants(STORED)).deal_t7, 'counts as none').toEqual(['chen', 'dora']);
  });
});

describe('the grants follow', () => {
  const both = async (expected: Record<string, string[]>, why: string) => {
    for (const [, rule] of RULES) expect(await grants(rule), `${why} (${rule})`).toEqual(expected);
  };

  it('the company of the record', async () => {
    await world();
    await update(DEAL, { id: 'deal_a', [RECORD_COMPANY_FIELD]: 'co_b' });
    await both({ ...BY_COMPANY, deal_a: BY_COMPANY.deal_b }, 'moved to the other company');
    await update(DEAL, { id: 'deal_a', [RECORD_COMPANY_FIELD]: null });
    await both({ ...BY_COMPANY, deal_a: ['chen'] }, 'without a company');
  });

  it('a post that is given, moved to another unit, or ended', async () => {
    await world();
    await post('p_new', 'nora', 'co_a');
    await both({ ...BY_COMPANY, deal_a: ['anna', 'chen', 'nora', 'ruth'] }, 'given');
    await update('sys_user_position', { id: 'p_new', business_unit_id: 'co_b' });
    await both({ ...BY_COMPANY, deal_b: ['bill', 'chen', 'mona', 'nora'] }, 'moved');
    await update('sys_user_position', { id: 'p_new', business_unit_id: 'grp' });
    await both({
      deal_a: ['anna', 'chen', 'nora', 'ruth'], deal_b: ['bill', 'chen', 'mona', 'nora'], deal_none: ['chen', 'nora'],
    }, 'moved to the top');
    await update('sys_user_position', { id: 'p_new', valid_until: '2020-01-01T00:00:00.000Z' });
    await both(BY_COMPANY, 'ended');
  });

  it('a second post in the other company, until it is taken away', async () => {
    await world();
    await post('p_second', 'anna', 'co_b');
    await both({ ...BY_COMPANY, deal_b: ['anna', 'bill', 'chen', 'mona'] }, 'both companies');
    await remove('sys_user_position', 'p_second');
    await both(BY_COMPANY, 'one company');
  });

  it('a unit membership, for a post without a unit, and for no other', async () => {
    await world();
    await belongs('b_nina', 'nina', 'co_a');
    await belongs('b_hugo', 'hugo', 'co_a');
    await both({ ...BY_COMPANY, deal_a: ['anna', 'chen', 'nina', 'ruth'] }, 'joined');
    await update('sys_business_unit_member', { id: 'b_nina', business_unit_id: 'co_b' });
    await both({ ...BY_COMPANY, deal_b: ['bill', 'chen', 'mona', 'nina'] }, 'changed unit');
    await update('sys_business_unit_member', { id: 'b_nina', effective_to: '2020-01-01T00:00:00.000Z' });
    await both(BY_COMPANY, 'ended');
    await remove('sys_business_unit_member', 'b_ruth');
    await both({ ...BY_COMPANY, deal_a: ['anna', 'chen'] }, 'left');
  });

  it('a date of a post or a membership that passes with no write', async () => {
    const hour = 3_600_000;
    const later = new Date(Date.now() + hour).toISOString();
    await world();
    await insert('sys_user_position', { id: 'p_later', user_id: 'nora', position: POSITION, business_unit_id: 'co_b', valid_from: later });
    await update('sys_user_position', { id: 'p_anna', valid_until: later });
    await insert('sys_business_unit_member', { id: 'b_later', user_id: 'nina', business_unit_id: 'co_a', effective_from: later });
    await update('sys_business_unit_member', { id: 'b_mona', effective_to: later });
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    try {
      const pass = new PassedDateRecompute({ engine: server!.ql as never, rules: server!.rules });
      await pass.run();
      await both(BY_COMPANY, 'before the dates');
      vi.setSystemTime(Date.now() + 2 * hour);
      expect(await pass.run()).toMatchObject({ failed: 0, people: 4 });
      await both({ deal_a: ['chen', 'nina', 'ruth'], deal_b: ['bill', 'chen', 'nora'], deal_none: ['chen'] }, 'after them');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a unit that moves below another: who loses, in the write; who gains, in the queued pass', async () => {
    await world();
    await update('sys_business_unit', { id: 'a_sales', parent_business_unit_id: 'co_b' });
    await both({ ...BY_COMPANY, deal_a: ['chen', 'ruth'] }, 'in the write');
    await server!.drained();
    await both({ ...BY_COMPANY, deal_a: ['chen', 'ruth'], deal_b: ['anna', 'bill', 'chen', 'mona'] }, 'after the queue');
  });

  it('a unit that changes its kind, and the second company that goes and comes back', async () => {
    await world();
    await update(DEAL, { id: 'deal_b', [RECORD_COMPANY_FIELD]: 'co_b' });
    await update('sys_business_unit', { id: 'a_sales', kind: 'company' });
    // Its people's own company is the new one: the company above it is not covered any more.
    await both({ ...BY_COMPANY, deal_a: ['chen', 'ruth'] }, 'a company of its own');
    await update('sys_business_unit', { id: 'a_sales', kind: 'department' });
    await server!.drained();
    await both(BY_COMPANY, 'a department again');

    await update('sys_business_unit', { id: 'co_b', kind: 'division' });
    await server!.drained();
    await both(EVERYWHERE, 'one company left');
    await update('sys_business_unit', { id: 'co_b', kind: 'company' });
    await both(BY_COMPANY, 'the second company is back, in the write');
  });

  it('a second company that is new, in the write, in a transaction too', async () => {
    await world({ companies: 1 });
    await server!.ql.transaction(async (context: unknown) => {
      await server!.ql.insert('sys_business_unit', {
        id: 'co_c', name: 'co_c', kind: 'company', parent_business_unit_id: 'grp', active: true, organization_id: ORG,
      }, { context } as never);
    }, IN_ORG);
    await both({ deal_a: ['anna', 'chen', 'ruth'], deal_b: ['chen'], deal_none: ['chen'] }, 'two companies');
  });

  it('a second company that is new takes away, after its commit, what was given while the write was open', async () => {
    await world({ companies: 1 });
    // The queued pass is out of the way, so the run after the commit has to do it.
    const pass = vi.spyOn(server!.rules, 'evaluateRule').mockRejectedValue(new Error('no pass in this test'));
    await server!.ql.transaction(async (context: unknown) => {
      await server!.ql.insert('sys_business_unit', {
        id: 'co_c', name: 'co_c', kind: 'company', parent_business_unit_id: 'grp', active: true, organization_id: ORG,
      }, { context } as never);
      // Written by somebody who still read one company.
      for (const [, rule] of RULES) {
        await server!.ql.insert('sys_record_share', {
          id: `late_${rule}`, object_name: DEAL, record_id: 'deal_a', recipient_type: 'user', recipient_id: 'bill',
          access_level: 'read', source: 'rule', source_id: rule, organization_id: ORG,
        }, { context } as never);
      }
    }, IN_ORG);
    await both({ deal_a: ['anna', 'chen', 'ruth'], deal_b: ['chen'], deal_none: ['chen'] }, 'two companies');
    await server!.drained();
    pass.mockRestore();
  });

  it('the option itself, switched on and off', async () => {
    await world({ within: false });
    await update('sys_sharing_rule', { id: STORED, within_record_company: true });
    expect(await grants(STORED)).toEqual(BY_COMPANY);
    await update('sys_sharing_rule', { id: STORED, within_record_company: false });
    expect(await grants(STORED)).toEqual(EVERYWHERE);
  });
});

describe('beside any recipient but a position the option is refused', () => {
  const ADMIN = { userId: 'admin', tenantId: ORG, positions: [], permissions: [] } as never;
  const stored = async (name: string) => (await server!.driver.find('sys_sharing_rule', { where: { name } } as never) as any[])[0];
  const define = (over: Record<string, unknown>) => server!.rules.defineRule({
    name: 'made', label: 'Made', object: DEAL, criteria: { stage: 'open' }, recipientType: 'position', recipientId: POSITION, ...over,
  } as never, IN_ORG);

  it.each([
    ['user', 'anna'], ['team', 'team_1'], ['business_unit', 'co_a'], ['unit_and_subordinates', 'co_a'], ['queue', 'closers'], ['field', 'helper'],
  ])('`%s` at both save doors', async (recipientType, recipientId) => {
    await world();
    await expect(define({ recipientType, recipientId, withinRecordCompany: true })).rejects.toThrow(/^VALIDATION_FAILED: /);
    expect(await stored('made')).toBeUndefined();

    modules.bindRuleReferenceGuard(server!.ql as never, { organizationScopeRequired: () => true }, server!.rules);
    const refused = await server!.ql.insert('sys_sharing_rule', {
      id: 'srule_made', name: 'made', label: 'Made', object_name: DEAL, criteria_json: '{"stage":"open"}', organization_id: ORG,
      recipient_type: recipientType, recipient_id: recipientId, within_record_company: true, access_level: 'read', active: true,
    }, { context: ADMIN } as never).then(() => null, (error: any) => error);
    expect(refused).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'within_record_company', code: 'invalid_value' }] });
    expect(await stored('made')).toBeUndefined();
  });

  it('a stored rule cannot be turned to it, and one turned to another recipient loses the option', async () => {
    await world();
    modules.bindRuleReferenceGuard(server!.ql as never, { organizationScopeRequired: () => true }, server!.rules);
    const change = (row: Record<string, unknown>) => server!.ql.update('sys_sharing_rule', { id: STORED, ...row }, { context: ADMIN } as never);
    await expect(change({ recipient_type: 'business_unit', recipient_id: 'co_a', within_record_company: true }))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await change({ recipient_type: 'business_unit', recipient_id: 'co_a' });
    expect(await stored('within_stored')).toMatchObject({ recipient_type: 'business_unit', within_record_company: false });
  });

  it('a rule saved again without the option keeps it, and one saved with `false` drops it', async () => {
    await world();
    expect(await define({ withinRecordCompany: true })).toMatchObject({ within_record_company: true });
    expect(await define({ label: 'Renamed' })).toMatchObject({ within_record_company: true, label: 'Renamed' });
    expect(await stored('made')).toMatchObject({ within_record_company: true });
    expect(await define({ withinRecordCompany: false })).toMatchObject({ within_record_company: false });
    expect(await stored('made')).toMatchObject({ within_record_company: false });
  });

  it('a value that is not a boolean is refused, on a new rule and on one that has the option', async () => {
    await world();
    const wrong = ['true', 'false', 'yes', 1, 0, null, {}];
    for (const withinRecordCompany of wrong) {
      await expect(define({ withinRecordCompany }), JSON.stringify(withinRecordCompany)).rejects.toThrow(/^VALIDATION_FAILED: /);
    }
    expect(await stored('made')).toBeUndefined();
    await define({ withinRecordCompany: true });
    const before = await stored('made');
    for (const withinRecordCompany of wrong) {
      await expect(define({ label: 'Renamed', withinRecordCompany })).rejects.toThrow(/^VALIDATION_FAILED: /);
    }
    expect(await stored('made')).toEqual(before);
  });

  it('a package that carries it all the same is not served, and one that says it for a position is', () => {
    const declared = (sharedWith: Record<string, unknown>) => translateDeclaredSharingRule({
      name: 'shipped', object: DEAL, type: 'criteria', condition: "record.stage == 'open'", sharedWith,
    });
    expect(declared({ type: 'team', value: 't', withinRecordCompany: true })).toEqual({ skip: { kind: 'company-without-position', sharedWith: 'team' } });
    for (const withinRecordCompany of ['true', 'false', 1, 0, null, {}]) {
      expect(declared({ type: 'position', value: POSITION, withinRecordCompany }).skip, JSON.stringify(withinRecordCompany)).toBeDefined();
    }
    expect(declared({ type: 'position', value: POSITION, withinRecordCompany: true }).rule).toMatchObject({ withinRecordCompany: true });
    expect(declared({ type: 'position', value: POSITION, withinRecordCompany: false }).rule).not.toHaveProperty('withinRecordCompany');
  });

  it('the option is part of a declared rule\'s version, and a rule without it keeps the version it had', () => {
    const { withinRecordCompany: _, ...plain } = declaredRule(true);
    expect(declaredRuleVersion(declaredRule(true))).not.toBe(declaredRuleVersion(plain));
    expect(declaredRuleVersion(declaredRule(false))).toBe(canonicalHash({
      object: plain.object, criteria: plain.criteria, recipientType: 'position', recipientId: POSITION, accessLevel: 'read', active: true,
    }));
  });
});

describe('what it reads', () => {
  const unitReads = () => server!.reads.filter((read) => read.includes('sys_business_unit'));

  it('a rule without the option reads no unit, whatever moved', async () => {
    await world({ within: false });
    server!.reads.length = 0;
    await server!.rules.evaluateRule(DECLARED, SYSTEM);
    await server!.rules.evaluateAllForRecord(DEAL, 'deal_a', SYSTEM);
    await post('p_new', 'nora', 'co_a');
    expect(unitReads()).toEqual([]);
    expect(await server!.rules.accessReadsOf(DEAL)).toEqual([{ stage: 'open' }, { stage: 'open' }]);
  });

  it('with fewer than two companies it adds the one read of the companies, whatever other units have nothing above them', async () => {
    await world({ companies: 1 });
    // More than one page of them: a read that took them along would need a second.
    const tops = Array.from({ length: 10_001 }, (_, i) => ({ id: `t${i}`, name: `t${i}`, kind: 'division', active: true, organization_id: ORG }));
    for (let i = 0; i < tops.length; i += 100) await server!.driver.bulkCreate('sys_business_unit', tops.slice(i, i + 100));
    server!.reads.length = 0;
    await server!.rules.evaluateRule(STORED, SYSTEM);
    const within = [...server!.reads];
    await update('sys_sharing_rule', { id: STORED, within_record_company: false });
    server!.reads.length = 0;
    await server!.rules.evaluateRule(STORED, SYSTEM);
    expect(within.filter((read) => read.includes('sys_business_unit'))).toHaveLength(1);
    expect(within.filter((read) => !read.includes('sys_business_unit'))).toEqual(server!.reads);
  });

  it('tells the engine that the company of a record decides', async () => {
    await world();
    expect(await server!.rules.accessReadsOf(DEAL)).toEqual([{ stage: 'open' }, RECORD_COMPANY_FIELD, { stage: 'open' }, RECORD_COMPANY_FIELD]);
  });

  it('a pass over 1,000 records and 50 more holders reads the people as often as a small one', async () => {
    await world();
    const peopleReads = async () => {
      server!.reads.length = 0;
      const pass = await server!.rules.evaluateRule(STORED, SYSTEM);
      return { pass, people: server!.reads.filter((read) => /sys_(business_unit|user_position|member)/.test(read)) };
    };
    const small = await peopleReads();
    expect(small.people).toEqual([
      'find sys_business_unit', 'find sys_user_position', 'find sys_member', 'find sys_business_unit_member', 'find sys_business_unit',
    ]);

    const holders = Array.from({ length: 50 }, (_, i) => `holder_${String(i).padStart(2, '0')}`);
    const deals = Array.from({ length: 997 }, (_, i) => `many_${String(i).padStart(4, '0')}`);
    const company = (i: number) => (i % 2 ? 'co_a' : 'co_b');
    const raw = async (object: string, rows: Record<string, unknown>[]) => {
      for (let i = 0; i < rows.length; i += 50) await server!.driver.bulkCreate(object, rows.slice(i, i + 50));
    };
    await raw('sys_user_position', holders.map((user, i) => (
      { id: `p_${user}`, user_id: user, position: POSITION, business_unit_id: company(i), organization_id: ORG })));
    await raw(DEAL, deals.map((id, i) => ({ id, stage: 'open', organization_id: ORG, [RECORD_COMPANY_FIELD]: company(i) })));
    // The grants as a pass leaves them, but for one that no longer holds.
    await raw('sys_record_share', deals.flatMap((record, i) => [
      ...holders.filter((_, h) => company(h) === company(i)), ...(company(i) === 'co_a' ? BY_COMPANY.deal_a : BY_COMPANY.deal_b),
    ].map((user) => ({
      id: `${record}_${user}`, object_name: DEAL, record_id: record, recipient_type: 'user', recipient_id: user,
      access_level: 'read', source: 'rule', source_id: STORED, organization_id: ORG,
    }))));
    await server!.driver.create('sys_record_share', {
      id: 'stale', object_name: DEAL, record_id: 'many_0000', recipient_type: 'user', recipient_id: 'anna',
      access_level: 'read', source: 'rule', source_id: STORED, organization_id: ORG,
    });

    const large = await peopleReads();
    expect(large.pass).toMatchObject({ matchedRecords: 1000, grantsRevoked: 1, grantsCreated: 2 * 25 });
    // Once for the pass, once more for the page that takes a grant away, and as often in the run that confirms what it wrote.
    expect(large.people.length % small.people.length).toBe(0);
    expect(large.people.length / small.people.length).toBeLessThanOrEqual(3);
  }, 120_000);
});
