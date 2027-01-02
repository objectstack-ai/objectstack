// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38254] A sharing rule written through the `/data` door (the Setup
 * sharing-rule form) is refused when its `user` recipient names no user the
 * rule could share with — the refusal `defineRule` already made (#33912).
 *
 * Before: the `sys_sharing_rule` guards judged `object_name` and the criteria
 * only, so `POST /api/v1/data/sys_sharing_rule` stored a rule whose recipient
 * resolved to no user (or, behind a wall, to no member of the rule's
 * organization). The rule granted no one access, and the author was told it
 * saved.
 *
 * Now: `bindRuleRecipientGuard` refuses that insert, and an update that moves
 * a rule onto such a recipient, with `VALIDATION_FAILED` under `recipient_id`
 * and `defineRule`'s own sentence (`SharingService.userRecipientRefusal`,
 * subject `rule`). An unknown id and a user of another organization get the
 * same answer. The system context, and an update that keeps both the stored
 * recipient and organization, are not judged.
 *
 * Real `ObjectQL` + `SqlDriver` (better-sqlite3 `:memory:`), so the hook runs
 * on the engine's own write path and `ctx.previous` is the engine's pre-image.
 * Each refusal sits beside a control that changes one value.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';

import { SharingService } from './sharing-service.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { bindRuleRecipientGuard } from './rule-hooks.js';

const OBJECT = 'os38254_deal';

type Fields = Record<string, Record<string, unknown>>;
const text = (name: string, extra: Record<string, unknown> = {}) => ({ type: 'text', name, label: name, ...extra });
const fieldsOf = (...names: string[]): Fields => {
  const out: Fields = { id: text('id', { primary: true }) };
  for (const n of names) out[n] = text(n);
  return out;
};

const DEAL_FIELDS = fieldsOf('stage', 'owner_id', 'organization_id');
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

const ORG_A = 'org_a';
const ORG_B = 'org_b';
/** A member of ORG_A: the control recipient. */
const MEMBER_A = 'u_member_a';
/** An existing user who is a member of ORG_B only. */
const MEMBER_B = 'u_member_b';
/** No `sys_user`, no `sys_member`. */
const UNKNOWN = 'nobody_xyz';

const ORG_A_ADMIN = {
  userId: 'u_admin',
  tenantId: ORG_A,
  positions: [],
  permissions: [],
  systemPermissions: ['manage_sharing'],
} as unknown as ExecutionContext;
/** A caller with no active organization (a platform operator's shape): the session supplies none. */
const NO_ORG_ADMIN = {
  userId: 'u_admin', positions: [], permissions: [], systemPermissions: ['manage_sharing'],
} as unknown as ExecutionContext;
const SYSTEM_A = { isSystem: true, tenantId: ORG_A, positions: [], permissions: [] } as unknown as ExecutionContext;

const RULE_REFUSAL = (id: string) =>
  `recipientId ${JSON.stringify(id)} does not name a user this rule can share with, `
  + 'so the rule would grant no one access. Name an existing user '
  + "(on a multi-organization deployment, a member of the rule's organization).";

const open: SqlDriver[] = [];
afterEach(async () => {
  for (const d of open.splice(0)) {
    try { await d.disconnect(); } catch { /* noop */ }
  }
});

async function boot(posture: 'single' | 'isolated') {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  open.push(driver);
  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  ql.setTenancyPostureProvider(() => posture);
  ql.registerObject({ name: OBJECT, label: 'Deal', sharingModel: 'private', fields: DEAL_FIELDS } as never);
  ql.registerObject({ name: 'sys_sharing_rule', label: 'Sharing Rule', isSystem: true, fields: RULE_FIELDS } as never);
  ql.registerObject({ name: 'sys_user', label: 'User', isSystem: true, systemFields: { tenant: false }, fields: USER_FIELDS } as never);
  ql.registerObject({ name: 'sys_member', label: 'Member', isSystem: true, fields: MEMBER_FIELDS } as never);
  await driver.initObjects([
    { name: OBJECT, fields: DEAL_FIELDS },
    { name: 'sys_sharing_rule', fields: RULE_FIELDS },
    { name: 'sys_user', fields: USER_FIELDS },
    { name: 'sys_member', fields: MEMBER_FIELDS },
  ] as never);

  // Seeded through the driver: the fixture is the DATA at rest.
  for (const id of [MEMBER_A, MEMBER_B, 'u_admin']) await driver.create('sys_user', { id, name: id } as never);
  await driver.create('sys_member', { id: 'm_a', user_id: MEMBER_A, organization_id: ORG_A, role: 'member' } as never);
  await driver.create('sys_member', { id: 'm_b', user_id: MEMBER_B, organization_id: ORG_B, role: 'member' } as never);

  const sharing = new SharingService({ engine: ql as never, tenancy: () => ({ posture }) });
  const rules = new SharingRuleService({ engine: ql as never, sharing });
  bindRuleRecipientGuard(ql as never, sharing);
  return {
    ql,
    rules,
    storedRules: async () =>
      (await driver.find('sys_sharing_rule', {} as never)) as unknown as Array<{ id: string; recipient_id: string; organization_id: string; active: unknown }>,
    /** A stored rule written straight to the driver: a row saved before this guard. */
    seedRule: (id: string, recipientId: string, recipientType = 'user') =>
      driver.create('sys_sharing_rule', { ...ruleRow(id, recipientId), recipient_type: recipientType } as never),
  };
}

const ruleRow = (name: string, recipientId: string) => ({
  id: `srule_${name}`,
  organization_id: ORG_A,
  name,
  label: name,
  object_name: OBJECT,
  criteria_json: '{"stage":"won"}',
  recipient_type: 'user',
  recipient_id: recipientId,
  access_level: 'read',
  active: true,
  managed_by: 'admin',
});

/** The refusal a write answers, or `null` when it was admitted. */
async function refusalOf(call: Promise<unknown>): Promise<{ code: string; message: string; fields: unknown } | null> {
  return call.then(
    () => null,
    (e: any) => ({ code: String(e?.code ?? '(no code)'), message: String(e?.message ?? e), fields: e?.fields }),
  );
}

describe('[#38254] the /data door refuses a sharing rule whose user recipient does not resolve — walled posture', () => {
  it('an insert naming no user is refused VALIDATION_FAILED under recipient_id, and nothing is stored', async () => {
    const { ql, storedRules } = await boot('isolated');
    const refusal = await refusalOf(ql.insert('sys_sharing_rule', ruleRow('r_unknown', UNKNOWN), { context: ORG_A_ADMIN } as never));
    expect(refusal, 'the unknown recipient was stored').not.toBeNull();
    expect(refusal!.code).toBe('VALIDATION_FAILED');
    expect(refusal!.message).toBe(RULE_REFUSAL(UNKNOWN));
    expect(refusal!.fields).toEqual([{ field: 'recipient_id', code: 'invalid_value', message: RULE_REFUSAL(UNKNOWN) }]);
    expect(await storedRules()).toEqual([]);
  });

  it('control: an insert naming a member of the rule\'s organization is stored', async () => {
    const { ql, storedRules } = await boot('isolated');
    await ql.insert('sys_sharing_rule', ruleRow('r_member', MEMBER_A), { context: ORG_A_ADMIN } as never);
    expect((await storedRules()).map((r) => r.recipient_id)).toEqual([MEMBER_A]);
  });

  it('a user of ANOTHER organization is answered exactly as an id that does not exist', async () => {
    const { ql, storedRules } = await boot('isolated');
    const foreign = await refusalOf(ql.insert('sys_sharing_rule', ruleRow('r_foreign', MEMBER_B), { context: ORG_A_ADMIN } as never));
    const unknown = await refusalOf(ql.insert('sys_sharing_rule', ruleRow('r_unknown', UNKNOWN), { context: ORG_A_ADMIN } as never));
    expect(foreign, 'the other-organization user was stored').not.toBeNull();
    expect(foreign!.code).toBe(unknown!.code);
    // The same sentence, the id aside: nothing tells the caller MEMBER_B exists.
    expect(foreign!.message.replace(MEMBER_B, '<id>')).toBe(unknown!.message.replace(UNKNOWN, '<id>'));
    expect(await storedRules()).toEqual([]);
  });

  it('the answer is defineRule\'s own: same code and sentence at both doors', async () => {
    const { ql, rules } = await boot('isolated');
    const viaData = await refusalOf(ql.insert('sys_sharing_rule', ruleRow('r_data', UNKNOWN), { context: ORG_A_ADMIN } as never));
    const viaService = await refusalOf(rules.defineRule({
      name: 'r_service', label: 'r_service', object: OBJECT, criteria: { stage: 'won' }, recipientType: 'user', recipientId: UNKNOWN, accessLevel: 'read',
    } as never, ORG_A_ADMIN));
    expect(viaService!.message).toBe(`VALIDATION_FAILED: ${viaData!.message}`);
  });

  it('a non-user recipient is not judged by this guard', async () => {
    const { ql, storedRules } = await boot('isolated');
    await ql.insert('sys_sharing_rule', { ...ruleRow('r_position', 'sales_rep'), recipient_type: 'position' }, { context: ORG_A_ADMIN } as never);
    expect((await storedRules()).map((r) => r.recipient_id)).toEqual(['sales_rep']);
  });

  it('the system context is not judged', async () => {
    const { ql, storedRules } = await boot('isolated');
    await ql.insert('sys_sharing_rule', ruleRow('r_system', UNKNOWN), { context: SYSTEM_A } as never);
    expect((await storedRules()).map((r) => r.recipient_id)).toEqual([UNKNOWN]);
  });

  it('an update that moves a stored rule onto a user that does not resolve is refused, and the row keeps its recipient', async () => {
    const { ql, storedRules, seedRule } = await boot('isolated');
    await seedRule('r_moved', MEMBER_A);
    const refusal = await refusalOf(ql.update('sys_sharing_rule', { id: 'srule_r_moved', recipient_id: MEMBER_B }, { context: ORG_A_ADMIN } as never));
    expect(refusal?.code).toBe('VALIDATION_FAILED');
    expect(refusal?.message).toBe(RULE_REFUSAL(MEMBER_B));
    expect((await storedRules()).map((r) => r.recipient_id)).toEqual([MEMBER_A]);
  });

  it('an update that switches a stored rule from a position to an unresolved user is refused', async () => {
    const { ql, seedRule } = await boot('isolated');
    await seedRule('r_retype', UNKNOWN, 'position');
    const refusal = await refusalOf(ql.update('sys_sharing_rule', { id: 'srule_r_retype', recipient_type: 'user' }, { context: ORG_A_ADMIN } as never));
    expect(refusal?.message).toBe(RULE_REFUSAL(UNKNOWN));
  });

  it('a recipient_type key carrying undefined leaves the stored type in force: the new id is judged', async () => {
    const { ql, storedRules, seedRule } = await boot('isolated');
    await seedRule('r_undef', MEMBER_A);
    const refusal = await refusalOf(ql.update(
      'sys_sharing_rule', { id: 'srule_r_undef', recipient_type: undefined, recipient_id: UNKNOWN }, { context: ORG_A_ADMIN } as never,
    ));
    expect(refusal?.message).toBe(RULE_REFUSAL(UNKNOWN));
    expect((await storedRules()).map((r) => r.recipient_id)).toEqual([MEMBER_A]);
  });

  it('a multi-row update that sends recipient_id alone is judged on each stored rule it matches', async () => {
    const { ql, storedRules, seedRule } = await boot('isolated');
    await seedRule('r_multi_1', MEMBER_A);
    await seedRule('r_multi_2', MEMBER_A);
    const updateAll = (recipient_id: string) => refusalOf(ql.update(
      'sys_sharing_rule', { recipient_id }, { where: { object_name: OBJECT }, multi: true, context: ORG_A_ADMIN } as never,
    ));
    expect((await updateAll(UNKNOWN))?.message).toBe(RULE_REFUSAL(UNKNOWN));
    expect((await storedRules()).map((r) => r.recipient_id)).toEqual([MEMBER_A, MEMBER_A]);
    expect(await updateAll('u_admin')).not.toBeNull();
    expect(await updateAll(MEMBER_A)).toBeNull();
  });

  it('control: an update that moves a stored rule onto a member is stored', async () => {
    const { ql, storedRules, seedRule } = await boot('isolated');
    await seedRule('r_ok', UNKNOWN);
    await ql.update('sys_sharing_rule', { id: 'srule_r_ok', recipient_id: MEMBER_A }, { context: ORG_A_ADMIN } as never);
    expect((await storedRules()).map((r) => r.recipient_id)).toEqual([MEMBER_A]);
  });

  it('an update that keeps the stored recipient is not re-judged: a rule whose user has gone can still be switched off', async () => {
    const { ql, storedRules, seedRule } = await boot('isolated');
    await seedRule('r_stale', UNKNOWN);
    await ql.update('sys_sharing_rule', { id: 'srule_r_stale', active: false }, { context: ORG_A_ADMIN } as never);
    await ql.update('sys_sharing_rule', { id: 'srule_r_stale', recipient_type: 'user', recipient_id: UNKNOWN }, { context: ORG_A_ADMIN } as never);
    expect((await storedRules()).map((r) => r.recipient_id)).toEqual([UNKNOWN]);
  });
});

describe('[#38254] the /data door refuses a sharing rule whose user recipient does not resolve — single posture', () => {
  it('an id that names no user is refused', async () => {
    const { ql, storedRules } = await boot('single');
    const refusal = await refusalOf(ql.insert('sys_sharing_rule', ruleRow('r_unknown', UNKNOWN), { context: ORG_A_ADMIN } as never));
    expect(refusal?.code).toBe('VALIDATION_FAILED');
    expect(refusal?.message).toBe(RULE_REFUSAL(UNKNOWN));
    expect(await storedRules()).toEqual([]);
  });

  it('control: any existing user is stored, with no membership asked', async () => {
    const { ql, storedRules } = await boot('single');
    await ql.insert('sys_sharing_rule', ruleRow('r_b', MEMBER_B), { context: ORG_A_ADMIN } as never);
    expect((await storedRules()).map((r) => r.recipient_id)).toEqual([MEMBER_B]);
  });
});

describe('[#38254] the organization a write is judged in', () => {
  it('an insert that carries no organization_id (the Setup form\'s shape) is judged in the caller\'s active organization', async () => {
    const { ql, storedRules } = await boot('isolated');
    const { organization_id: _dropped, ...formRow } = ruleRow('r_form', UNKNOWN);
    const unknown = await refusalOf(ql.insert('sys_sharing_rule', formRow, { context: ORG_A_ADMIN } as never));
    const { organization_id: _dropped2, ...foreignRow } = ruleRow('r_form_foreign', MEMBER_B);
    const foreign = await refusalOf(ql.insert('sys_sharing_rule', foreignRow, { context: ORG_A_ADMIN } as never));
    expect(unknown?.message).toBe(RULE_REFUSAL(UNKNOWN));
    expect(foreign?.message).toBe(RULE_REFUSAL(MEMBER_B));
    expect(await storedRules()).toEqual([]);
    // Control: a member of the caller's organization, same shape, is stored.
    const { organization_id: _dropped3, ...memberRow } = ruleRow('r_form_member', MEMBER_A);
    await ql.insert('sys_sharing_rule', memberRow, { context: ORG_A_ADMIN } as never);
    expect((await storedRules()).map((r) => r.recipient_id)).toEqual([MEMBER_A]);
  });

  it('an update by a caller with no active organization is judged in the stored rule\'s organization', async () => {
    const { ql, storedRules, seedRule } = await boot('isolated');
    await seedRule('r_cross', UNKNOWN);
    // The session names no organization, so only the stored row's (org_a) can judge: MEMBER_B is not in it.
    const refusal = await refusalOf(ql.update('sys_sharing_rule', { id: 'srule_r_cross', recipient_id: MEMBER_B }, { context: NO_ORG_ADMIN } as never));
    expect(refusal?.message).toBe(RULE_REFUSAL(MEMBER_B));
    // Control: a member of the rule's organization is stored.
    await ql.update('sys_sharing_rule', { id: 'srule_r_cross', recipient_id: MEMBER_A }, { context: NO_ORG_ADMIN } as never);
    expect((await storedRules()).map((r) => r.recipient_id)).toEqual([MEMBER_A]);
  });

  it('an update that re-points the rule to another organization is judged in the organization it moves to', async () => {
    const { ql, storedRules, seedRule } = await boot('isolated');
    await seedRule('r_repoint', UNKNOWN);
    // MEMBER_A is a member of org_a, the organization the rule is LEAVING, not of org_b: refused.
    const refusal = await refusalOf(ql.update(
      'sys_sharing_rule', { id: 'srule_r_repoint', organization_id: ORG_B, recipient_id: MEMBER_A }, { context: ORG_A_ADMIN } as never,
    ));
    expect(refusal?.message).toBe(RULE_REFUSAL(MEMBER_A));
    expect((await storedRules()).map((r) => r.recipient_id)).toEqual([UNKNOWN]);
    // Control: a member of org_b, the organization the rule moves to, is stored.
    await ql.update(
      'sys_sharing_rule', { id: 'srule_r_repoint', organization_id: ORG_B, recipient_id: MEMBER_B }, { context: ORG_A_ADMIN } as never,
    );
    expect((await storedRules()).map((r) => r.recipient_id)).toEqual([MEMBER_B]);
  });
});

describe('[#39387] a move to another organization judges the recipient again, re-sent or not', () => {
  /** Where each stored rule now stands, by recipient. */
  const placed = async (storedRules: () => Promise<Array<{ recipient_id: string; organization_id: string }>>) =>
    (await storedRules()).map((r) => `${r.recipient_id}@${r.organization_id}`);

  it('an update that changes only organization_id is judged in the organization it moves to', async () => {
    const { ql, storedRules, seedRule } = await boot('isolated');
    // MEMBER_A resolves in org_a, where the rule stands, and not in org_b: the write names no recipient at all.
    await seedRule('r_org_only', MEMBER_A);
    const refusal = await refusalOf(ql.update(
      'sys_sharing_rule', { id: 'srule_r_org_only', organization_id: ORG_B }, { context: ORG_A_ADMIN } as never,
    ));
    expect(refusal?.code).toBe('VALIDATION_FAILED');
    expect(refusal?.message).toBe(RULE_REFUSAL(MEMBER_A));
    expect(refusal?.fields).toEqual([{ field: 'recipient_id', code: 'invalid_value', message: RULE_REFUSAL(MEMBER_A) }]);
    expect(await placed(storedRules)).toEqual([`${MEMBER_A}@${ORG_A}`]);
  });

  it('control: an organization_id-only move to an organization the stored user is a member of is stored', async () => {
    const { ql, storedRules, seedRule } = await boot('isolated');
    await seedRule('r_org_only_ok', MEMBER_B);
    await ql.update('sys_sharing_rule', { id: 'srule_r_org_only_ok', organization_id: ORG_B }, { context: ORG_A_ADMIN } as never);
    expect(await placed(storedRules)).toEqual([`${MEMBER_B}@${ORG_B}`]);
  });

  it('a full-form save that moves the rule and re-sends the same user is judged in the organization it moves to', async () => {
    const { ql, storedRules, seedRule } = await boot('isolated');
    await seedRule('r_full', MEMBER_A);
    const refusal = await refusalOf(ql.update(
      'sys_sharing_rule', { ...ruleRow('r_full', MEMBER_A), organization_id: ORG_B }, { context: ORG_A_ADMIN } as never,
    ));
    expect(refusal?.code).toBe('VALIDATION_FAILED');
    expect(refusal?.message).toBe(RULE_REFUSAL(MEMBER_A));
    expect(await placed(storedRules)).toEqual([`${MEMBER_A}@${ORG_A}`]);
  });

  it('control: the same full-form move re-sending a member of the organization it moves to is stored', async () => {
    const { ql, storedRules, seedRule } = await boot('isolated');
    await seedRule('r_full_ok', MEMBER_B);
    await ql.update(
      'sys_sharing_rule', { ...ruleRow('r_full_ok', MEMBER_B), organization_id: ORG_B }, { context: ORG_A_ADMIN } as never,
    );
    expect(await placed(storedRules)).toEqual([`${MEMBER_B}@${ORG_B}`]);
  });

  it('control: a full-form save that re-sends the stored organization and a user who has gone is not judged', async () => {
    const { ql, storedRules, seedRule } = await boot('isolated');
    await seedRule('r_full_stay', UNKNOWN);
    await ql.update(
      'sys_sharing_rule', { ...ruleRow('r_full_stay', UNKNOWN), active: false }, { context: ORG_A_ADMIN } as never,
    );
    const rows = await storedRules();
    expect(rows.map((r) => `${r.recipient_id}@${r.organization_id}`)).toEqual([`${UNKNOWN}@${ORG_A}`]);
    expect(Boolean(rows[0]?.active)).toBe(false);
  });

  it('with no wall, moving a rule whose user has gone is refused; a rule whose user exists moves', async () => {
    const { ql, storedRules, seedRule } = await boot('single');
    await seedRule('r_single_gone', UNKNOWN);
    await seedRule('r_single_ok', MEMBER_B);
    const refusal = await refusalOf(ql.update(
      'sys_sharing_rule', { id: 'srule_r_single_gone', organization_id: ORG_B }, { context: ORG_A_ADMIN } as never,
    ));
    expect(refusal?.message).toBe(RULE_REFUSAL(UNKNOWN));
    await ql.update('sys_sharing_rule', { id: 'srule_r_single_ok', organization_id: ORG_B }, { context: ORG_A_ADMIN } as never);
    expect((await placed(storedRules)).sort()).toEqual([`${MEMBER_B}@${ORG_B}`, `${UNKNOWN}@${ORG_A}`].sort());
  });
});
