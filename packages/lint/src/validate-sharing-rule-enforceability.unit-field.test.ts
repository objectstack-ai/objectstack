// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D4, D5] The field a sharing rule takes its business unit from
 * (`sharedWith.expandAs`), judged before anything is published.
 */

import { describe, expect, it } from 'vitest';
import { SharingRuleSchema } from '@objectstack/spec/security';
import { explainRule } from './rule-explanations.js';
import { validateFieldConsumers } from './validate-field-consumers.js';
import { SHARING_RULE_UNIT_FIELD_INVALID, validateSharingRuleEnforceability } from './validate-sharing-rule-enforceability.js';

const unit = (extra: Record<string, unknown> = {}) => ({ type: 'lookup', reference: 'sys_business_unit', ...extra });
const POLICY = {
  name: 'policy', sharingModel: 'private',
  fields: {
    status: { type: 'text' },
    owning_unit: unit(),
    branch: unit({ type: 'master_detail' }),
    partner_units: unit({ multiple: true }),
    agent: { type: 'user' },
    account: { type: 'lookup', reference: 'account' },
    owning_business_unit_id: unit({ system: true }),
    marked: 'not a definition',
  },
};
const rule = (value: string, extra: Record<string, unknown> = {}, sharedWith: Record<string, unknown> = {}) => ({
  name: 'policy_by_unit', type: 'criteria', object: 'policy', condition: "record.status == 'in_force'", accessLevel: 'read',
  sharedWith: { type: 'field', value, expandAs: 'unit_and_subordinates', ...sharedWith }, ...extra,
});
const findings = (sharingRule: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  validateSharingRuleEnforceability({ objects: [POLICY], sharingRules: [sharingRule], ...extra });

describe('[ADR-0172] the field a sharing rule takes its business unit from', () => {
  it.each(['owning_unit', 'branch'])('a single reference to a unit is accepted: %s', (field) => {
    expect(SharingRuleSchema.safeParse(rule(field)).success).toBe(true);
    expect(findings(rule(field))).toEqual([]);
  });

  it.each([
    ['partner_units', 'does not hold one business unit'], ['agent', 'does not hold one business unit'], ['account', 'does not hold one business unit'],
    ['no_such_field', 'does not exist on the object'],
    ['owning_business_unit_id', 'a column the platform provides'], ['owning_company_id', 'a column the platform provides'],
  ])('%s: %s', (field, why) => {
    const [finding, ...more] = findings(rule(field));
    expect(more).toEqual([]);
    expect(finding).toMatchObject({
      severity: 'error', rule: SHARING_RULE_UNIT_FIELD_INVALID, path: 'sharingRules[0].sharedWith.value',
      where: 'sharing rule "policy_by_unit" on object "policy"', message: expect.stringContaining(why),
    });
    for (const line of [finding!.message, finding!.hint]) {
      expect(line).not.toContain('\n');
      expect(line.length, line).toBeLessThanOrEqual(200);
    }
    // It is half of the answer, and says which half.
    expect(finding!.hint).toContain('which this check cannot know');
  });

  it('a field of a platform object is refused by the name of the object, whether the stack declares it or not', () => {
    const named = rule('primary_business_unit_id', { object: 'sys_user' });
    expect(findings(named).map(({ message }) => message)).toEqual([expect.stringContaining('is on a platform object')]);
    expect(findings(rule('owning_unit', { object: 'internal' }), { objects: [{ ...POLICY, name: 'internal', isSystem: true, sharingModel: 'private' }] })
      .map(({ message }) => message)).toEqual([expect.stringContaining('is on a platform object')]);
  });

  it('says nothing about an object the stack does not declare, a rule without the width, or a field two packages disagree on', () => {
    expect(findings(rule('no_such_field', { object: 'object_of_another_package' }))).toEqual([]);
    expect(findings({ ...rule('agent'), sharedWith: { type: 'field', value: 'agent' } })).toEqual([]);
    const extend = (reference: string) => ({ extend: 'policy', fields: { region: { type: 'lookup', reference } } });
    expect(findings(rule('region'), { objectExtensions: [extend('account')] })).toHaveLength(1);
    expect(findings(rule('region'), { objectExtensions: [extend('sys_business_unit')] })).toEqual([]);
  });

  it('a rule that names the field is what reads it', () => {
    const stack = {
      objects: [{ ...POLICY, fields: { status: { type: 'text' }, owning_unit: unit(), agent: { type: 'user' } } }],
      reports: [{ name: 'by_status', object: 'policy', columns: ['status'] }],
    };
    const unread = (...sharingRules: unknown[]) => validateFieldConsumers({ ...stack, sharingRules }).map(({ field }) => field);
    expect(unread()).toEqual(['owning_unit', 'agent']);
    expect(unread(rule('owning_unit'))).toEqual(['agent']);
    // A user a rule reads from the record, likewise.
    expect(unread(rule('owning_unit'), { ...rule('agent'), sharedWith: { type: 'field', value: 'agent' } })).toEqual([]);
  });

  it('`os explain` names the three parts of the verdict, the databases, and who chooses who sees the record', () => {
    const text = explainRule(SHARING_RULE_UNIT_FIELD_INVALID)!.paragraphs.join('\n');
    for (const fact of ['`sys_business_unit`', '`isSystem: true`', '`system: true`', 'MySQL 8.0.1', 'chooses who sees the record']) expect(text).toContain(fact);
  });
});
