// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42847] A sharing rule that names an unknown object, position, team,
 * business unit, queue, recipient field or criteria field is refused at both
 * save doors.
 *
 * Before: `defineRule` (`POST /sharing/rules`, 201) and the `/data` door both
 * stored it as active, and it shared nothing.
 *
 * Now: both answer `VALIDATION_FAILED` with one sentence
 * (`ruleReferenceRefusal`), the `/data` door under the column it is about.
 *
 * Real `ObjectQL` + `SqlDriver` (better-sqlite3 `:memory:`). Each refusal sits
 * beside a control that is stored.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SharingRuleExpandAs } from '@objectstack/spec/security';

import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';
import { bindRuleReferenceGuard } from './rule-hooks.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { SharingService } from './sharing-service.js';
import { UNIT_WORDS } from './unit-rule-pass.js';

const DEAL = 'os42847_deal';
const TASK = 'os42847_task';
const ORG_A = 'org_a';
const ORG_B = 'org_b';

type Fields = Record<string, Record<string, unknown>>;
const fieldsOf = (...names: string[]): Fields =>
  Object.fromEntries(['id', ...names].map((name) => [name, { type: 'text', name, label: name, ...(name === 'id' ? { primary: true } : {}) }]));
const lookup = (name: string, reference: string) => ({ [name]: { type: 'lookup', name, label: name, reference } });

const TABLES: Record<string, Fields> = {
  [DEAL]: {
    ...fieldsOf('stage', 'owner_id', 'organization_id'),
    reviewer: { type: 'user', name: 'reviewer', label: 'Reviewer' },
    ...lookup('approver', 'sys_user'),
    ...lookup('account', TASK),
    ...lookup('owning_unit', 'sys_business_unit'),
    owning_business_unit_id: { ...lookup('owning_business_unit_id', 'sys_business_unit').owning_business_unit_id, system: true },
    partner_units: { type: 'lookup', name: 'partner_units', label: 'Partner units', reference: 'sys_business_unit', multiple: true },
  },
  [TASK]: fieldsOf('status', 'owner_id', 'organization_id'),
  sys_sharing_rule: {
    ...fieldsOf(
      'organization_id', 'name', 'label', 'description', 'object_name', 'criteria_json',
      'recipient_type', 'recipient_id', 'recipient_expand_as', 'access_level', 'managed_by', 'created_at', 'updated_at',
    ),
    active: { type: 'boolean', name: 'active', label: 'Active' },
    customized: { type: 'boolean', name: 'customized', label: 'Customized' },
    within_record_company: { type: 'boolean', name: 'within_record_company', label: 'Within the company' },
  },
  sys_record_share: fieldsOf(
    'organization_id', 'object_name', 'record_id', 'recipient_type', 'recipient_id', 'access_level',
    'source', 'source_id', 'grant_key', 'granted_by', 'reason', 'expires_at', 'created_at', 'updated_at',
  ),
  sys_sharing_rule_pass: {
    ...fieldsOf('rule', 'pass', 'version', 'settled_through', 'records_changed', 'finished_at'),
    owed: { type: 'boolean', name: 'owed', label: 'Owed' },
  },
  sys_member: fieldsOf('user_id', 'organization_id', 'role'),
  sys_team: fieldsOf('name', 'organization_id'),
  sys_team_member: fieldsOf('team_id', 'user_id'),
  sys_business_unit: { ...fieldsOf('name', 'organization_id'), active: { type: 'boolean', name: 'active', label: 'Active' } },
  sys_queue: fieldsOf('name', 'label', 'organization_id'),
  sys_user_position: fieldsOf('user_id', 'position', 'organization_id', 'valid_from', 'valid_until'),
};

const ROWS: Array<[string, Record<string, unknown>]> = [
  ['sys_member', { id: 'm_a', user_id: 'u_a', organization_id: ORG_A, role: 'member,legacy_role' }],
  ['sys_member', { id: 'm_b', user_id: 'u_b', organization_id: ORG_B, role: 'member,foreign_role' }],
  ['sys_team', { id: 'team_a', name: 'A', organization_id: ORG_A }],
  ['sys_team', { id: 'team_b', name: 'B', organization_id: ORG_B }],
  ['sys_team_member', { id: 'tm_b', team_id: 'team_b', user_id: 'u_b' }],
  ['sys_team', { id: 'team_b_shared', name: 'B with a member of A', organization_id: ORG_B }],
  ['sys_team_member', { id: 'tm_ab', team_id: 'team_b_shared', user_id: 'u_a' }],
  ['sys_business_unit', { id: 'bu_a', name: 'A', organization_id: ORG_A, active: true }],
  ['sys_business_unit', { id: 'bu_a_off', name: 'A, off', organization_id: ORG_A, active: false }],
  ['sys_business_unit', { id: 'bu_b', name: 'B', organization_id: ORG_B, active: true }],
  ['sys_queue', { id: 'q_a', name: 'queue_a', label: 'A', organization_id: ORG_A }],
  ['sys_queue', { id: 'q_b', name: 'queue_b', label: 'B', organization_id: ORG_B }],
  ['sys_user_position', { id: 'up_a', user_id: 'u_a', position: 'assigned_only', organization_id: ORG_A, valid_from: '2999-01-01T00:00:00.000Z' }],
  ['sys_user_position', { id: 'up_b', user_id: 'u_b', position: 'assigned_in_b', organization_id: ORG_B }],
];

const ADMIN_A = {
  userId: 'u_admin', tenantId: ORG_A, positions: [], permissions: [], systemPermissions: ['manage_sharing'],
} as unknown as ExecutionContext;
const OPERATOR = {
  userId: 'u_op', positions: [], permissions: [], systemPermissions: ['manage_platform_settings', 'manage_sharing'],
} as unknown as ExecutionContext;
const SYSTEM_A = { isSystem: true, tenantId: ORG_A, positions: [], permissions: [] } as unknown as ExecutionContext;

interface Rule { object: string; recipientType: string; recipientId: string; expandAs?: string; withinRecordCompany?: boolean; criteria: Record<string, unknown> }
const GOOD: Rule = { object: DEAL, recipientType: 'position', recipientId: 'sales_rep', criteria: { stage: 'won' } };

const open: SqlDriver[] = [];
afterEach(async () => {
  for (const d of open.splice(0)) await d.disconnect().catch(() => undefined);
});

async function boot(posture: 'single' | 'isolated' | 'group' = 'isolated', storage?: 'unit rows' | 'person rows') {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  open.push(driver);
  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  ql.setTenancyPostureProvider(() => posture);
  for (const [name, fields] of Object.entries(TABLES)) {
    const system = name.startsWith('sys_');
    ql.registerObject({ name, label: name, fields, ...(name === 'sys_sharing_rule_pass' ? { systemFields: { tenant: false } } : {}), ...(system ? { isSystem: true } : { sharingModel: 'private' }) } as never);
  }
  await driver.initObjects(Object.entries(TABLES).map(([name, fields]) => ({ name, fields })) as never);
  for (const [table, row] of ROWS) await driver.create(table, row as never);
  ql.registry.registerItem('queue', { name: 'declared_queue', label: 'Declared', members: [] }, 'name', 'com.example.app');
  bindTestSecurityCatalog(ql, { positions: [{ name: 'sales_rep', label: 'Sales Rep' }] });

  const sharing = new SharingService({ engine: ql as never, tenancy: () => ({ posture }) });
  const rules = new SharingRuleService({ engine: ql as never, sharing });
  if (storage === 'unit rows') {
    // An in-memory database cannot hold two transactions, so nothing here writes a grant: only the verdict is asked.
    (ql as any).canRequireTransaction = () => true;
    (driver as any).objectLockFor = () => async () => 'not-needed';
    rules.storeUnitRows({ recordUnits: {} });
  } else if (storage === 'person rows') rules.storePersonRows('the test says so');
  bindRuleReferenceGuard(ql as never, sharing, rules);
  let n = 0;
  const row = (rule: Rule, id = `srule_${++n}`) => ({
    id, organization_id: ORG_A, name: id, label: id, object_name: rule.object, criteria_json: JSON.stringify(rule.criteria),
    recipient_type: rule.recipientType, recipient_id: rule.recipientId, access_level: 'read', active: true, managed_by: 'admin',
  });
  return {
    ql,
    /** `POST /sharing/rules`: `null` when the rule is stored, else the refusal. */
    define: (rule: Partial<Rule>, context = ADMIN_A, name = `r_${++n}`) =>
      refusalOf(rules.defineRule({ name, label: name, accessLevel: 'read', ...GOOD, ...rule } as never, context)),
    /** `POST /data/sys_sharing_rule`, as the Setup form writes it. */
    insert: (rule: Partial<Rule>, context = ADMIN_A) =>
      refusalOf(ql.insert('sys_sharing_rule', row({ ...GOOD, ...rule }), { context } as never)),
    /** {@link insert} with columns of its own. */
    insertRow: (columns: Record<string, unknown>) => refusalOf(ql.insert('sys_sharing_rule', { ...row(GOOD), ...columns }, { context: ADMIN_A } as never)),
    update: (id: string, patch: Record<string, unknown>, context = ADMIN_A) =>
      refusalOf(ql.update('sys_sharing_rule', { id, ...patch }, { context } as never)),
    /** A predicate write: one patch over every rule `where` matches. */
    updateAll: (where: Record<string, unknown>, patch: Record<string, unknown>) =>
      refusalOf(ql.update('sys_sharing_rule', patch, { where, multi: true, context: ADMIN_A } as never)),
    /** A rule stored before the check, written straight to the driver. */
    seed: (id: string, rule: Partial<Rule>, columns: Record<string, unknown> = {}) =>
      driver.create('sys_sharing_rule', { ...row({ ...GOOD, ...rule }, id), ...columns } as never),
    stored: async () => (await driver.find('sys_sharing_rule', {} as never)) as unknown as Array<Record<string, unknown>>,
  };
}

async function refusalOf(call: Promise<unknown>): Promise<{ code?: string; message: string; fields?: unknown } | null> {
  return call.then(() => null, (e: any) => ({ code: e?.code, message: String(e?.message ?? e), fields: e?.fields }));
}

describe('[#42847] a rule naming something that does not exist is refused at both doors', () => {
  const recipient = (recipientType: string, recipientId: string) => ({ recipientType, recipientId });
  it.each<[string, Partial<Rule>, string]>([
    ['object', { object: 'no_such_object' }, 'object_name'],
    ['position', recipient('position', 'no_such'), 'recipient_id'],
    ['position held only in another organization', recipient('position', 'assigned_in_b'), 'recipient_id'],
    ['membership role held only in another organization', recipient('position', 'foreign_role'), 'recipient_id'],
    ['team', recipient('team', 'no_such'), 'recipient_id'],
    ['team of another organization', recipient('team', 'team_b'), 'recipient_id'],
    ['business unit', recipient('business_unit', 'no_such'), 'recipient_id'],
    ['business unit of another organization', recipient('business_unit', 'bu_b'), 'recipient_id'],
    ['business unit with subordinates', recipient('unit_and_subordinates', 'no_such'), 'recipient_id'],
    ['queue', recipient('queue', 'no_such'), 'recipient_id'],
    ['queue of another organization', recipient('queue', 'queue_b'), 'recipient_id'],
    ['recipient field', recipient('field', 'no_such'), 'recipient_id'],
    ['recipient field that holds no users', recipient('field', 'stage'), 'recipient_id'],
    ['criteria field', { criteria: { no_such: 'won' } }, 'criteria_json'],
    ['criteria field beside a real one', { criteria: { stage: 'won', no_such: 1 } }, 'criteria_json'],
    ['criteria field under $or and $not', { criteria: { $or: [{ stage: 'won' }, { $not: { no_such: 1 } }] } }, 'criteria_json'],
    ['criteria field heading a dotted path', { criteria: { 'no_such.status': 'open' } }, 'criteria_json'],
  ])('%s', async (_label, rule, field) => {
    const h = await boot();
    const viaData = await h.insert(rule);
    expect(viaData, 'the /data door stored the rule').not.toBeNull();
    expect(viaData!.code).toBe('VALIDATION_FAILED');
    expect(viaData!.fields).toEqual([{ field, code: 'invalid_value', message: viaData!.message }]);
    const viaService = await h.define(rule);
    expect(viaService?.message).toBe(`VALIDATION_FAILED: ${viaData!.message}`);
    expect(await h.stored()).toEqual([]);
  });

  it.each<[string, Partial<Rule>]>([
    ['a catalog position', {}],
    ['a membership role', recipient('position', 'admin')],
    ['a position no catalog defines, held in the rule\'s organization', recipient('position', 'legacy_role')],
    ['a position no catalog defines, assigned from a future date', recipient('position', 'assigned_only')],
    ['a team nobody has joined yet', recipient('team', 'team_a')],
    ['another organization\'s team with a member of this one', recipient('team', 'team_b_shared')],
    ['a business unit', recipient('business_unit', 'bu_a')],
    ['a business unit switched off', recipient('unit_and_subordinates', 'bu_a_off')],
    ['a queue of the organization', recipient('queue', 'queue_a')],
    ['a declared queue', recipient('queue', 'declared_queue')],
    ['a user field', recipient('field', 'reviewer')],
    ['a lookup to users', recipient('field', 'approver')],
    ['a built-in column in the criteria', { criteria: { created_at: { $gte: '2026-01-01' } } }],
    ['a related object\'s field nested under the relation', { criteria: { account: { status: 'open' } } }],
  ])('control: %s is stored', async (_label, rule) => {
    const h = await boot();
    expect(await h.insert(rule)).toBeNull();
    expect(await h.define(rule)).toBeNull();
    expect(await h.stored()).toHaveLength(2);
  });

  it('a recipient of another organization is answered exactly as one that does not exist', async () => {
    const h = await boot();
    for (const [type, foreign] of [['position', 'assigned_in_b'], ['team', 'team_b'], ['business_unit', 'bu_b'], ['queue', 'queue_b']] as const) {
      const theirs = await h.insert(recipient(type, foreign));
      const nobodys = await h.insert(recipient(type, 'no_such'));
      expect(theirs!.message.replace(foreign, 'X'), type).toBe(nobodys!.message.replace('no_such', 'X'));
    }
  });

  it('with no organization known: judged by name alone without a wall, not at all behind one', async () => {
    const single = await boot('single');
    expect((await single.define(recipient('team', 'no_such'), OPERATOR))?.message).toContain('does not name a team');
    // Past the verdict: this fixture's table has no organization to stamp, so the engine answers next.
    expect((await single.define(recipient('team', 'team_b'), OPERATOR))?.message).not.toContain('does not name');
    const walled = await boot('isolated');
    // The engine refuses this insert for every recipient alike, so nothing tells the two apart.
    const unknown = await walled.define(recipient('team', 'no_such'), OPERATOR, 'r_same');
    const known = await walled.define(recipient('team', 'team_b'), OPERATOR, 'r_same');
    expect(unknown).not.toBeNull();
    expect(unknown).toEqual(known);
  });

  it('a system write is not judged', async () => {
    const h = await boot();
    expect(await h.insert(recipient('team', 'no_such'), SYSTEM_A)).toBeNull();
    expect(await h.stored()).toHaveLength(1);
  });
});

describe('[#42847] an update is judged on what it changes', () => {
  const STALE: Partial<Rule> = { recipientType: 'team', recipientId: 'gone', criteria: { gone_field: 1 } };

  it('a rule whose references have since gone can still be switched off and renamed, at both doors', async () => {
    const h = await boot();
    await h.seed('srule_stale', STALE);
    expect(await h.update('srule_stale', { active: false })).toBeNull();
    // The full form re-sends every column as stored.
    const [row] = await h.stored();
    expect(await h.update('srule_stale', { ...row, label: 'Renamed' })).toBeNull();
    expect(await h.define(STALE, ADMIN_A, 'srule_stale')).toBeNull();
    expect((await h.stored()).map((r) => r.recipient_id)).toEqual(['gone']);
  });

  it('a rule stored on an object that has since gone can still be switched off', async () => {
    const h = await boot();
    await h.seed('srule_gone', { object: 'gone_object' });
    expect(await h.update('srule_gone', { active: false })).toBeNull();
  });

  it('a rule stored with no organization is not moved by the organization of the administrator who edits it', async () => {
    const h = await boot('single');
    // The column is NOT NULL on a table created today, so the empty value stands for a row stored before that.
    await h.seed('srule_no_org', STALE, { organization_id: '' });
    expect(await h.update('srule_no_org', { active: false })).toBeNull();
    const [row] = await h.stored();
    expect(row!.organization_id).toBe('');
    expect(await h.update('srule_no_org', { ...row, label: 'Renamed' })).toBeNull();
    // A new recipient is judged in the administrator's organization, and an organization the write names is a move.
    expect((await h.update('srule_no_org', { recipient_id: 'team_b' }))?.message).toContain('does not name a team');
    expect((await h.update('srule_no_org', { organization_id: ORG_A }))?.message).toContain('does not name a team');
    expect(await h.update('srule_no_org', { recipient_id: 'team_a' })).toBeNull();
  });

  it('a new recipient or criteria is judged, and the row keeps the stored one', async () => {
    const h = await boot();
    await h.seed('srule_live', {});
    const before = await h.stored();
    expect((await h.update('srule_live', { recipient_id: 'no_such' }))?.message).toContain('does not name a position');
    // The id stays; the type it is read as changes.
    expect((await h.update('srule_live', { recipient_type: 'team' }))?.message).toContain('does not name a team');
    expect((await h.update('srule_live', { criteria_json: '{"no_such":1}' }))?.message).toContain('"no_such"');
    expect((await h.define({ recipientId: 'no_such' }, ADMIN_A, 'srule_live'))?.message).toContain('does not name a position');
    expect(await h.stored()).toEqual(before);
  });

  it('a multi-row update is judged on each stored rule it matches, and a refusal writes none of them', async () => {
    const h = await boot();
    await h.seed('srule_1', {});
    await h.seed('srule_2', { recipientType: 'team', recipientId: 'team_a' });
    const before = await h.stored();
    // The patch names no recipient type and no object: each row's own is read.
    expect((await h.updateAll({ id: 'srule_1' }, { recipient_id: 'no_such' }))?.message).toContain('does not name a position');
    expect((await h.updateAll({ id: 'srule_2' }, { recipient_id: 'no_such' }))?.message).toContain('does not name a team');
    expect((await h.updateAll({ object_name: DEAL }, { recipient_id: 'sales_rep' }))?.message).toContain('does not name a team');
    expect((await h.updateAll({ object_name: DEAL }, { criteria_json: '{"no_such":1}' }))?.message).toContain('"no_such"');
    expect(await h.stored()).toEqual(before);
    expect(await h.updateAll({ object_name: DEAL }, { criteria_json: '{"stage":"lost"}' })).toBeNull();
    expect((await h.stored()).map((r) => r.criteria_json)).toEqual(['{"stage":"lost"}', '{"stage":"lost"}']);
  });

  it('a multi-row update still switches off rules whose references have gone', async () => {
    const h = await boot();
    await h.seed('srule_stale', STALE);
    await h.seed('srule_gone', { object: 'gone_object' });
    expect(await h.updateAll({ organization_id: ORG_A }, { active: false })).toBeNull();
    expect((await h.stored()).map((r) => Boolean(r.active))).toEqual([false, false]);
  });

  it('a move to another object judges the stored criteria and recipient field there', async () => {
    const h = await boot();
    await h.seed('srule_criteria', {});
    await h.seed('srule_field', { recipientType: 'field', recipientId: 'reviewer' });
    expect((await h.update('srule_criteria', { object_name: TASK }))?.message).toContain('"stage"');
    expect((await h.update('srule_field', { object_name: TASK, criteria_json: '{"status":"open"}' }))?.message).toContain('"reviewer"');
    expect(await h.update('srule_criteria', { object_name: TASK, criteria_json: '{"status":"open"}' })).toBeNull();
  });

  it('a move to another organization judges the stored recipient there', async () => {
    const h = await boot('group');
    await h.seed('srule_a', { recipientType: 'team', recipientId: 'team_a' });
    await h.seed('srule_b', { recipientType: 'team', recipientId: 'team_b' });
    expect((await h.update('srule_a', { organization_id: ORG_B }))?.message).toContain('does not name a team');
    expect(await h.update('srule_b', { organization_id: ORG_B })).toBeNull();
  });
});

describe('[ADR-0172 D1, D4, D5] a rule that takes its business unit from the record is judged at both doors', () => {
  const unit = (recipientId = 'owning_unit', expandAs: string = 'business_unit') => ({ recipientType: 'field', recipientId, expandAs });
  const columns = (rule: ReturnType<typeof unit>) => ({ recipient_type: rule.recipientType, recipient_id: rule.recipientId, recipient_expand_as: rule.expandAs });
  const about = (field: string, message: RegExp) => ({ code: 'VALIDATION_FAILED', message: expect.stringMatching(message), fields: [expect.objectContaining({ field })] });

  it.each(['business_unit', 'unit_and_subordinates'])('both doors store one with %s', async (expandAs) => {
    const h = await boot('isolated', 'unit rows');
    expect(await h.define(unit('owning_unit', expandAs))).toBeNull();
    expect(await h.insertRow(columns(unit('owning_unit', expandAs)))).toBeNull();
    expect(await h.stored()).toEqual([1, 2].map(() => expect.objectContaining({ recipient_type: 'field', recipient_id: 'owning_unit', recipient_expand_as: expandAs })));
  });

  it.each<[string, ReturnType<typeof unit>, string, RegExp]>([
    ['another recipient type', { ...unit('bu_a'), recipientType: 'business_unit' }, 'recipient_expand_as', /belongs to a rule whose recipient type is 'field'/],
    ['a word no version has', unit('owning_unit', 'unit_and_superiors'), 'recipient_expand_as', /"unit_and_superiors" is not a reach.*"business_unit", "unit_and_subordinates"/],
    ['a field the object does not have', unit('no_such_field'), 'recipient_id', /no_such_field/],
    ['a field of users', unit('reviewer'), 'recipient_id', /reviewer/],
    ['a field of several units', unit('partner_units'), 'recipient_id', /partner_units/],
    ['the unit the platform fills', unit('owning_business_unit_id'), 'recipient_id', /owning_business_unit_id/],
    ['a path', unit('account.owning_unit'), 'recipient_id', /account\.owning_unit/],
  ])('refuses %s at both doors, on a new rule and by a patch of a stored one', async (_name, rule, field, message) => {
    const h = await boot('isolated', 'unit rows');
    // `POST /sharing/rules` has no columns to name, so its refusal is the sentence alone.
    expect((await h.define(rule))?.message).toMatch(message);
    expect(await h.insertRow(columns(rule))).toMatchObject(about(field, message));
    expect(await h.stored()).toEqual([]);
    await h.seed('srule_plain', { recipientType: 'field', recipientId: 'reviewer' });
    expect((await h.define(rule, ADMIN_A, 'srule_plain'))?.message).toMatch(message);
    expect(await h.update('srule_plain', columns(rule))).toMatchObject(about(field, message));
    expect(await h.updateAll({ id: 'srule_plain' }, columns(rule))).toMatchObject(about(field, message));
    expect((await h.stored())[0]).toMatchObject({ recipient_type: 'field', recipient_id: 'reviewer' });
  });

  it('a patch is judged with what the stored rule already says', async () => {
    const h = await boot('isolated', 'unit rows');
    await h.seed('srule_plain', { recipientType: 'field', recipientId: 'reviewer' });
    expect(await h.update('srule_plain', { recipient_expand_as: 'business_unit' })).toMatchObject(about('recipient_id', /reviewer/));
    expect(await h.update('srule_plain', { recipient_id: 'owning_unit', recipient_expand_as: 'business_unit' })).toBeNull();
    // Without the width the field would have to hold users again.
    expect(await h.update('srule_plain', { recipient_expand_as: null })).toMatchObject(about('recipient_id', /holds users/));
    expect(await h.update('srule_plain', { recipient_expand_as: '' })).toMatchObject(about('recipient_id', /holds users/));
    expect(await h.update('srule_plain', { recipient_type: 'business_unit', recipient_id: 'bu_a' })).toMatchObject(about('recipient_expand_as', /belongs to/));
    expect(await h.update('srule_plain', { object_name: TASK, criteria_json: '{"status":"open"}' })).toMatchObject(about('recipient_id', /owning_unit/));
    expect(await h.update('srule_plain', { recipient_type: 'business_unit', recipient_id: 'bu_a', recipient_expand_as: null })).toBeNull();
  });

  it('the rule service replaces the whole recipient, so a definition without the width takes it away', async () => {
    const h = await boot('isolated', 'unit rows');
    expect(await h.define(unit(), ADMIN_A, 'r')).toBeNull();
    expect((await h.define({ recipientType: 'field', recipientId: 'owning_unit' }, ADMIN_A, 'r'))?.message)
      .toMatch(/holds users, .+ or share with the business unit this field holds: add expandAs, "business_unit" or "unit_and_subordinates"\.$/);
    expect(await h.define({ recipientType: 'field', recipientId: 'reviewer' }, ADMIN_A, 'r')).toBeNull();
    expect(await h.stored()).toEqual([expect.objectContaining({ recipient_id: 'reviewer', recipient_expand_as: null })]);
  });

  it('no door stores the width beside "only within the record\'s company", whichever recipient carries both', async () => {
    const h = await boot('isolated', 'unit rows');
    const within = /within/i;
    // Beside a field the company is refused, beside a position the width is.
    expect((await h.define({ ...unit(), withinRecordCompany: true }))?.message).toMatch(within);
    expect(await h.insertRow({ ...columns(unit()), within_record_company: true })).toMatchObject(about('within_record_company', within));
    const position = { ...unit('sales_rep'), recipientType: 'position' };
    expect((await h.define({ ...position, withinRecordCompany: true }))?.message).toMatch(/belongs to/);
    expect(await h.insertRow({ ...columns(position), within_record_company: true })).toMatchObject(about('recipient_expand_as', /belongs to/));
    expect(await h.stored()).toEqual([]);
    // A stored rule turned from the one to the other takes the first option off, and back again.
    await h.seed('srule_turned', {}, { within_record_company: true });
    expect(await h.update('srule_turned', { recipient_expand_as: 'business_unit' })).toMatchObject(about('recipient_expand_as', /belongs to/));
    expect(await h.update('srule_turned', columns(unit()))).toBeNull();
    expect((await h.stored())[0]).toMatchObject({ recipient_type: 'field', recipient_expand_as: 'business_unit', within_record_company: false });
    expect(await h.update('srule_turned', { within_record_company: true })).toMatchObject(about('within_record_company', within));
    expect(await h.define({ withinRecordCompany: true }, ADMIN_A, 'srule_turned')).toBeNull();
    expect((await h.stored())[0]).toMatchObject({ recipient_type: 'position', recipient_expand_as: null, within_record_company: true });
    expect(await h.define(unit(), ADMIN_A, 'srule_turned')).toBeNull();
    expect((await h.stored())[0]).toMatchObject({ recipient_type: 'field', recipient_expand_as: 'business_unit', within_record_company: false });
  });

  it('with one row for each person every such rule is refused in one sentence that says why and what to do', async () => {
    const h = await boot('isolated', 'person rows');
    const sentence = /one grant row per business unit, and this deployment stores one row per person, because the test says so\. Name the business unit on the rule itself/;
    expect((await h.define(unit()))?.message).toMatch(sentence);
    expect(await h.insertRow(columns(unit()))).toMatchObject(about('recipient_id', sentence));
    await h.seed('srule_plain', { recipientType: 'field', recipientId: 'reviewer' });
    expect(await h.update('srule_plain', columns(unit()))).toMatchObject(about('recipient_id', sentence));
    // One stored before the deployment moved here can still be switched off, renamed and given to a named unit.
    await h.seed('srule_unit', { recipientType: 'field', recipientId: 'owning_unit' }, { recipient_expand_as: 'business_unit' });
    expect(await h.update('srule_unit', { label: 'Renamed', active: false })).toBeNull();
    expect(await h.update('srule_unit', { recipient_expand_as: 'unit_and_subordinates' })).toMatchObject(about('recipient_id', sentence));
    expect(await h.update('srule_unit', { recipient_type: 'business_unit', recipient_id: 'bu_a', recipient_expand_as: null })).toBeNull();
  });
});

describe('the words of `expandAs`', () => {
  it('are the same here and in the authoring schema', () => {
    expect([...UNIT_WORDS].sort()).toEqual([...SharingRuleExpandAs.options].sort());
  });
});
