// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39434] A sharing rule whose criteria compares a choice field with one of
 * its option LABELS, where the records hold the option's VALUE, is refused at
 * save — at both doors, with one sentence naming the field, the label written
 * and the value to write.
 *
 * Before: the `sys_sharing_rule` save doors judged the criteria for match-all
 * only. `{"jinji_chengdu":"紧急"}` on a `radio` field whose options are
 * 高 → `gao`, 紧急 → `jinji` saved, showed as active and shared nothing; the
 * negated forms (`$ne` / `$nin` on the label) saved and shared EVERY record,
 * including the ones the author meant to exclude. The first `describe` below
 * measures both on the evaluator itself, from rows stored as such a rule was
 * stored before this guard.
 *
 * Now (maintainer ruling, option A, label comparand only): an insert, and an
 * update that changes the criteria, are refused `VALIDATION_FAILED` (400)
 * under `criteria_json` when a literal on a choice field is an option's label
 * and no option's value. A literal that is neither a value nor a label saves
 * as before (the spec admits stored values outside the options:
 * `createMissingOptions`), and so does a label that is also another option's
 * value. An update that leaves the criteria alone saves, so a rule stored
 * with a label can still be switched off.
 *
 * Real `ObjectQL` + `SqlDriver` (better-sqlite3 `:memory:`), so the hook runs
 * on the engine's own write path, `ctx.previous` is the engine's pre-image,
 * and the options are the registry's.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';

import { SharingService } from './sharing-service.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { bindRuleCriteriaGuard } from './rule-hooks.js';

const OBJECT = 'os39434_repair';
const ORG_A = 'org_a';

type Fields = Record<string, Record<string, unknown>>;
const text = (name: string, extra: Record<string, unknown> = {}) => ({ type: 'text', name, label: name, ...extra });
const fieldsOf = (...names: string[]): Fields => {
  const out: Fields = { id: text('id', { primary: true }) };
  for (const n of names) out[n] = text(n);
  return out;
};

/** The #39418 shape: a radio field whose labels are not its values. */
const URGENCY = {
  type: 'radio', name: 'jinji_chengdu', label: '紧急程度',
  options: [{ label: '高', value: 'gao' }, { label: '紧急', value: 'jinji' }],
};

const REPAIR_FIELDS: Fields = {
  ...fieldsOf('title', 'owner_id', 'organization_id'),
  jinji_chengdu: URGENCY,
  // `open` is the LABEL of one option and the VALUE of another: a literal
  // `open` is a value, never a label-for-value mistake.
  stage: {
    type: 'select', name: 'stage', label: 'Stage',
    options: [{ label: 'open', value: 'opened' }, { label: 'Reopened', value: 'open' }, { label: 'Done', value: 'done' }],
  },
  tags: {
    type: 'multiselect', name: 'tags', label: 'Tags',
    options: [{ label: '重点', value: 'key' }, { label: '普通', value: 'normal' }],
  },
  checks: {
    type: 'checkboxes', name: 'checks', label: 'Checks',
    options: [{ label: '已检查', value: 'checked' }],
  },
  // Judged by shape only on a write (the open-vocabulary ruling), so a stored
  // value may be anything — its labels are not judged.
  legacy_level: {
    type: 'select', name: 'legacy_level', label: 'Legacy level', readonly: true,
    options: [{ label: '一级', value: 'l1' }],
  },
};

const SHARE_FIELDS: Fields = fieldsOf(
  'organization_id', 'object_name', 'record_id', 'recipient_type', 'recipient_id', 'access_level',
  'source', 'source_id', 'grant_key', 'reason', 'granted_by', 'created_at', 'updated_at',
);
const RULE_FIELDS: Fields = {
  ...fieldsOf(
    'organization_id', 'name', 'label', 'description', 'object_name', 'criteria_json',
    'recipient_type', 'recipient_id', 'access_level', 'managed_by', 'created_at', 'updated_at',
  ),
  active: { type: 'boolean', name: 'active', label: 'Active' },
  customized: { type: 'boolean', name: 'customized', label: 'Customized' },
};
const USER_FIELDS = fieldsOf('name');
const MEMBER_FIELDS = fieldsOf('user_id', 'organization_id', 'role');

const MEMBER_A = 'u_member_a';

const ORG_A_ADMIN = {
  userId: 'u_admin',
  tenantId: ORG_A,
  positions: [],
  permissions: [],
  systemPermissions: ['manage_sharing'],
} as unknown as ExecutionContext;

const open: SqlDriver[] = [];
afterEach(async () => {
  for (const d of open.splice(0)) {
    try { await d.disconnect(); } catch { /* noop */ }
  }
});

/**
 * Five repair orders: three `gao`, two `jinji` — so "matches the urgent ones"
 * (2), "matches all but the urgent ones" (3), "matches nothing" (0) and
 * "matches everything" (5) are four different counts.
 */
async function boot() {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  open.push(driver);
  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  ql.setTenancyPostureProvider(() => 'isolated');
  ql.registerObject({ name: OBJECT, label: 'Repair order', sharingModel: 'private', fields: REPAIR_FIELDS } as never);
  ql.registerObject({ name: 'sys_record_share', label: 'Record Share', isSystem: true, fields: SHARE_FIELDS } as never);
  ql.registerObject({ name: 'sys_sharing_rule', label: 'Sharing Rule', isSystem: true, fields: RULE_FIELDS } as never);
  ql.registerObject({ name: 'sys_user', label: 'User', isSystem: true, systemFields: { tenant: false }, fields: USER_FIELDS } as never);
  ql.registerObject({ name: 'sys_member', label: 'Member', isSystem: true, fields: MEMBER_FIELDS } as never);
  await driver.initObjects([
    { name: OBJECT, fields: REPAIR_FIELDS },
    { name: 'sys_record_share', fields: SHARE_FIELDS },
    { name: 'sys_sharing_rule', fields: RULE_FIELDS },
    { name: 'sys_user', fields: USER_FIELDS },
    { name: 'sys_member', fields: MEMBER_FIELDS },
  ] as never);

  // Seeded through the driver: the fixture is the DATA at rest.
  for (const id of [MEMBER_A, 'u_admin']) await driver.create('sys_user', { id, name: id } as never);
  await driver.create('sys_member', { id: 'm_a', user_id: MEMBER_A, organization_id: ORG_A, role: 'member' } as never);
  const levels = ['gao', 'gao', 'gao', 'jinji', 'jinji'];
  for (const [i, level] of levels.entries()) {
    await driver.create(OBJECT, {
      id: `ro_${i + 1}_${level}`, title: `order ${i + 1}`, owner_id: 'u_owner', organization_id: ORG_A, jinji_chengdu: level,
    } as never);
  }

  const sharing = new SharingService({ engine: ql as never, tenancy: () => ({ posture: 'isolated' }) });
  const rules = new SharingRuleService({ engine: ql as never, sharing, logger: { warn: () => {}, error: () => {} } as never });
  bindRuleCriteriaGuard(ql as never);
  return {
    ql,
    rules,
    storedCriteria: async () =>
      ((await driver.find('sys_sharing_rule', {} as never)) as unknown as Array<{ name: string; criteria_json: string; active: unknown }>)
        .map((r) => [r.name, r.criteria_json] as const),
    /** A rule row written straight to the driver: a rule saved before this guard. */
    seedRule: (name: string, criteria: unknown) =>
      driver.create('sys_sharing_rule', ruleRow(name, criteria) as never),
    /** The records the rule's evaluation granted, read off `sys_record_share`. */
    sharedRecords: async () =>
      ((await driver.find('sys_record_share', {} as never)) as unknown as Array<{ record_id: string }>)
        .map((r) => r.record_id)
        .sort(),
  };
}

const ruleRow = (name: string, criteria: unknown) => ({
  id: `srule_${name}`,
  organization_id: ORG_A,
  name,
  label: name,
  object_name: OBJECT,
  criteria_json: typeof criteria === 'string' ? criteria : JSON.stringify(criteria),
  recipient_type: 'user',
  recipient_id: MEMBER_A,
  access_level: 'read',
  active: true,
  managed_by: 'admin',
});

const defineInput = (name: string, criteria: unknown) => ({
  name, label: name, object: OBJECT, criteria, recipientType: 'user', recipientId: MEMBER_A, accessLevel: 'read',
});

/** The refusal a write answers, or `null` when it was admitted. */
async function refusalOf(call: Promise<unknown>): Promise<{ code: string; message: string; fields: any } | null> {
  return call.then(
    () => null,
    (e: any) => ({ code: String(e?.code ?? '(no code)'), message: String(e?.message ?? e), fields: e?.fields }),
  );
}

const ALL = ['ro_1_gao', 'ro_2_gao', 'ro_3_gao', 'ro_4_jinji', 'ro_5_jinji'];
const URGENT = ['ro_4_jinji', 'ro_5_jinji'];
const NOT_URGENT = ['ro_1_gao', 'ro_2_gao', 'ro_3_gao'];

describe('[#39434] measured: what a label comparand does on the evaluator (rows stored before the guard)', () => {
  it.each([
    ['bare equality on the label shares nothing', { jinji_chengdu: '紧急' }, []],
    ['$eq on the label shares nothing', { jinji_chengdu: { $eq: '紧急' } }, []],
    ['$in on the label shares nothing', { jinji_chengdu: { $in: ['紧急'] } }, []],
    ['$ne on the label shares EVERY record, the urgent ones it meant to exclude included', { jinji_chengdu: { $ne: '紧急' } }, ALL],
    ['$nin on the label shares EVERY record, the urgent ones it meant to exclude included', { jinji_chengdu: { $nin: ['紧急'] } }, ALL],
  ])('%s', async (_name, criteria, expected) => {
    const { rules, seedRule, sharedRecords } = await boot();
    await seedRule('r_label', criteria);
    await rules.evaluateRule('srule_r_label', ORG_A_ADMIN);
    expect(await sharedRecords()).toEqual(expected);
  });

  it.each([
    ['equality on the value shares the urgent records', { jinji_chengdu: 'jinji' }, URGENT],
    ['$ne on the value shares all but the urgent records', { jinji_chengdu: { $ne: 'jinji' } }, NOT_URGENT],
    ['$nin on the value shares all but the urgent records', { jinji_chengdu: { $nin: ['jinji'] } }, NOT_URGENT],
  ])('control: %s', async (_name, criteria, expected) => {
    const { rules, seedRule, sharedRecords } = await boot();
    await seedRule('r_value', criteria);
    await rules.evaluateRule('srule_r_value', ORG_A_ADMIN);
    expect(await sharedRecords()).toEqual(expected);
  });
});

/** What both doors must name for the #39418 shape. */
function expectNamesJinji(message: string): void {
  expect(message).toContain('jinji_chengdu');
  expect(message).toContain('"紧急"');
  expect(message).toContain('"jinji"');
}

describe('[#39434] the /data door refuses an option label written where the field stores the value', () => {
  it.each([
    ['bare equality (the #39418 shape)', { jinji_chengdu: '紧急' }],
    ['$eq', { jinji_chengdu: { $eq: '紧急' } }],
    ['$ne', { jinji_chengdu: { $ne: '紧急' } }],
    ['$in', { jinji_chengdu: { $in: ['jinji', '紧急'] } }],
    ['$nin', { jinji_chengdu: { $nin: ['紧急'] } }],
    ['under $and / $or / $not', { $or: [{ title: 'x' }, { $and: [{ $not: { jinji_chengdu: '紧急' } }] }] }],
  ])('%s is refused VALIDATION_FAILED under criteria_json naming jinji, and nothing is stored', async (_name, criteria) => {
    const { ql, storedCriteria } = await boot();
    const refusal = await refusalOf(ql.insert('sys_sharing_rule', ruleRow('r_label', criteria), { context: ORG_A_ADMIN } as never));
    expect(refusal, 'the label criteria was stored').not.toBeNull();
    expect(refusal!.code).toBe('VALIDATION_FAILED');
    expect(refusal!.fields).toEqual([{ field: 'criteria_json', code: 'invalid_option', message: refusal!.message }]);
    expectNamesJinji(refusal!.message);
    expect(await storedCriteria()).toEqual([]);
  });

  it('a label on a multiselect / checkboxes field, compared by membership ($contains / $notContains), is refused naming its value', async () => {
    const { ql } = await boot();
    const tags = await refusalOf(ql.insert('sys_sharing_rule', ruleRow('r_tags', { tags: { $contains: '重点' } }), { context: ORG_A_ADMIN } as never));
    expect(tags?.code).toBe('VALIDATION_FAILED');
    expect(tags!.message).toContain('"key"');
    const checks = await refusalOf(ql.insert('sys_sharing_rule', ruleRow('r_checks', { checks: { $notContains: '已检查' } }), { context: ORG_A_ADMIN } as never));
    expect(checks?.code).toBe('VALIDATION_FAILED');
    expect(checks!.message).toContain('"checked"');
  });

  it.each([
    ['the value', { jinji_chengdu: 'jinji' }],
    ['the value under $ne / $in', { jinji_chengdu: { $ne: 'gao', $in: ['jinji', 'gao'] } }],
    ['a literal that is neither a value nor a label', { jinji_chengdu: 'urgent' }],
    ['a label that is also another option\'s value', { stage: 'open' }],
    ['a label on a readonly choice field', { legacy_level: '一级' }],
    ['a label-looking literal on a non-choice field', { title: '紧急' }],
    ['a label under a substring operator on a single-value field', { jinji_chengdu: { $contains: '紧急' } }],
  ])('control: %s is stored', async (_name, criteria) => {
    const { ql, storedCriteria } = await boot();
    await ql.insert('sys_sharing_rule', ruleRow('r_ok', criteria), { context: ORG_A_ADMIN } as never);
    expect(await storedCriteria()).toEqual([['r_ok', JSON.stringify(criteria)]]);
  });

  it('an update that changes the criteria to a label is refused, and the row keeps its criteria', async () => {
    const { ql, seedRule, storedCriteria } = await boot();
    await seedRule('r_edit', { jinji_chengdu: 'jinji' });
    const refusal = await refusalOf(ql.update(
      'sys_sharing_rule', { id: 'srule_r_edit', criteria_json: JSON.stringify({ jinji_chengdu: { $ne: '紧急' } }) }, { context: ORG_A_ADMIN } as never,
    ));
    expect(refusal?.code).toBe('VALIDATION_FAILED');
    expectNamesJinji(refusal!.message);
    expect(await storedCriteria()).toEqual([['r_edit', JSON.stringify({ jinji_chengdu: 'jinji' })]]);
  });

  it('an update that leaves the criteria alone saves on a rule stored with a label: it can still be switched off', async () => {
    const { ql, seedRule } = await boot();
    await seedRule('r_legacy', { jinji_chengdu: '紧急' });
    await ql.update('sys_sharing_rule', { id: 'srule_r_legacy', active: false }, { context: ORG_A_ADMIN } as never);
    // Re-sending the stored criteria unchanged (a form that posts every column) is not a change either.
    await ql.update(
      'sys_sharing_rule', { id: 'srule_r_legacy', active: false, criteria_json: JSON.stringify({ jinji_chengdu: '紧急' }) }, { context: ORG_A_ADMIN } as never,
    );
    const row = await ql.findOne('sys_sharing_rule', { where: { id: 'srule_r_legacy' }, context: { isSystem: true } } as never) as any;
    expect(row?.active).toBe(false);
  });
});

describe('[#39434] POST /sharing/rules (defineRule) refuses identically', () => {
  it.each([
    ['bare equality', { jinji_chengdu: '紧急' }],
    ['$ne', { jinji_chengdu: { $ne: '紧急' } }],
    ['$in', { jinji_chengdu: { $in: ['紧急'] } }],
  ])('%s: the same sentence as the /data door, behind the VALIDATION_FAILED prefix the route maps to 400', async (_name, criteria) => {
    const { ql, rules, storedCriteria } = await boot();
    const viaData = await refusalOf(ql.insert('sys_sharing_rule', ruleRow('r_data', criteria), { context: ORG_A_ADMIN } as never));
    const viaService = await refusalOf(rules.defineRule(defineInput('r_service', criteria) as never, ORG_A_ADMIN));
    expect(viaService, 'defineRule stored the label criteria').not.toBeNull();
    expect(viaService!.message).toBe(`VALIDATION_FAILED: ${viaData!.message}`);
    expect(await storedCriteria()).toEqual([]);
  });

  it('control: the value, and a literal outside both values and labels, are stored', async () => {
    const { rules, storedCriteria } = await boot();
    await rules.defineRule(defineInput('r_value', { jinji_chengdu: 'jinji' }) as never, ORG_A_ADMIN);
    await rules.defineRule(defineInput('r_other', { jinji_chengdu: 'urgent' }) as never, ORG_A_ADMIN);
    expect((await storedCriteria()).map(([name]) => name).sort()).toEqual(['r_other', 'r_value']);
  });

  it('the system context is judged at both doors, as the match-all check is: the verdict is the criteria\'s alone', async () => {
    const { ql, rules, storedCriteria } = await boot();
    const SYSTEM_A = { isSystem: true, tenantId: ORG_A, positions: [], permissions: [] } as unknown as ExecutionContext;
    const viaData = await refusalOf(ql.insert('sys_sharing_rule', ruleRow('r_sys_data', { jinji_chengdu: '紧急' }), { context: SYSTEM_A } as never));
    const viaService = await refusalOf(rules.defineRule(defineInput('r_sys_service', { jinji_chengdu: '紧急' }) as never, SYSTEM_A));
    expect(viaData?.code).toBe('VALIDATION_FAILED');
    expect(viaService?.message).toBe(`VALIDATION_FAILED: ${viaData!.message}`);
    expect(await storedCriteria()).toEqual([]);
  });

  it('an upsert that keeps a stored label criteria saves; one that changes it to a label is refused', async () => {
    const { rules, seedRule, storedCriteria } = await boot();
    await seedRule('r_kept', { jinji_chengdu: '紧急' });
    await rules.defineRule({ ...defineInput('r_kept', { jinji_chengdu: '紧急' }), active: false } as never, ORG_A_ADMIN);
    await seedRule('r_moved', { jinji_chengdu: 'jinji' });
    const refusal = await refusalOf(rules.defineRule(defineInput('r_moved', { jinji_chengdu: { $nin: ['紧急'] } }) as never, ORG_A_ADMIN));
    expect(refusal?.message.startsWith('VALIDATION_FAILED: ')).toBe(true);
    expectNamesJinji(refusal!.message);
    expect(Object.fromEntries(await storedCriteria())).toEqual({
      r_kept: JSON.stringify({ jinji_chengdu: '紧急' }),
      r_moved: JSON.stringify({ jinji_chengdu: 'jinji' }),
    });
  });
});
