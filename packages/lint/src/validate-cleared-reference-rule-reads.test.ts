// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { ObjectSchema } from '@objectstack/spec/data';

import { CLEARED_REFERENCE_RULE_READS, validateClearedReferenceRuleReads } from './validate-cleared-reference-rule-reads.js';
import { AUTHORING_RULES, runAuthoringRules } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';

type AnyRec = Record<string, unknown>;

/** A read through `region`, the reference that is NOT cleared in these cases. */
const R = "record.region.kind == 'secret'";
/** A read through `account`, the reference that is. */
const A = "record.account.status == 'closed'";

const script = (condition: unknown, over: AnyRec = {}): AnyRec =>
  ({ name: 'r', type: 'script', message: 'No.', condition, ...over });
const when = (test: string, then: AnyRec, over: AnyRec = {}): AnyRec =>
  ({ name: 'c', type: 'conditional', message: 'No.', when: test, then, ...over });

/** A guard on a transition, which no clean-up makes: the two reads of `stage` are one stored value there. */
const WON = "record.stage == 'won' && previous.stage != 'won'";

/** `account` is judged; `region` is a `master_detail`, which no delete clears, so it adds no finding of its own. */
const deal = (validations: AnyRec[], account: AnyRec = {}): AnyRec => ({
  name: 'crm_deal',
  label: 'Deal',
  sharingModel: 'private',
  ownership: 'org',
  fields: {
    name: { type: 'text', label: 'Name' },
    amount: { type: 'number', label: 'Amount' },
    stage: { type: 'text', label: 'Stage' },
    link_state: { type: 'text', label: 'Link state', expression: "record.account == null ? 'free' : 'linked'" },
    account: { type: 'lookup', label: 'Account', reference: 'crm_account', ...account },
    region: { type: 'master_detail', label: 'Region', reference: 'crm_region' },
  },
  validations,
});

const judge = (validations: AnyRec[], account?: AnyRec) =>
  validateClearedReferenceRuleReads({ objects: [deal(validations, account)] });

describe('cleared-reference-rule-reads', () => {
  it('names the cleared reference, the rule and what it reads, though the rule reads through another reference', () => {
    const findings = judge([script(R, { name: 'region_check' })]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'warning',
      rule: CLEARED_REFERENCE_RULE_READS,
      where: "object 'crm_deal' · field 'account'",
      path: 'objects.crm_deal.fields.account',
    });
    for (const subject of ['crm_account', '`account`', "'region_check'", "'kind' through `region`"]) {
      expect(findings[0]!.message).toContain(subject);
    }
  });

  it('offers `deleteBehavior` always, and the guard only on a rule that reads through the cleared reference', () => {
    const other = judge([script(R)])[0]!.hint;
    expect(other).toContain('crm_deal.account');
    expect(other).toContain("'cascade'");
    expect(other).toContain("'restrict'");
    expect(other).not.toContain('record.account != null');

    expect(judge([script(A)])[0]!.hint).toContain('`record.account != null`');
    // One guard cannot mend both rules, so it is not offered for the pair.
    expect(judge([script(A), script(R, { name: 'r2' })])[0]!.hint).not.toContain('record.account != null');
    // A list keeps its other members, so a guard on it does not hold the rule back.
    expect(judge([script(A)], { multiple: true })[0]!.hint).not.toContain('record.account != null');
  });

  it('reports one finding for a cleared reference, naming every rule that cannot be evaluated', () => {
    const findings = judge([script(A, { name: 'one' }), script(R, { name: 'two' }), script('record.amount > 1', { name: 'three' })]);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.message).toContain("'one'");
    expect(findings[0]!.message).toContain("'two'");
    expect(findings[0]!.message).not.toContain("'three'");
  });

  // Every row was run on the engine: a delete of the account, with this rule on the deal.
  it.each<[string, AnyRec]>([
    ['a script rule', script(R)],
    ['a cross_field rule', script(R, { type: 'cross_field', fields: ['region'] })],
    ['a CEL envelope', script({ dialect: 'cel', source: R })],
    ['an index read', script("record['region']['kind'] == 'secret'")],
    ['the read in a `when`', when(R, script('record.amount > 1000'))],
    ['the read in an `otherwise`', when('record.account != null', script('false'), { otherwise: script(R) })],
    ['a guard on the reference it reads through, which stays set', when('record.region != null', script(R))],
    ['a guard on the previous row', when('previous.account != null', script(R))],
    ['the absence guard the wrong way round', when('record.account == null', script(R))],
    ['a comparison to an id that an empty reference passes', script(`record.account != 'acc_1' && ${R}`)],
    ['a negated membership test', script(`!(record.account in ['acc_1']) && ${R}`)],
    ['a test of the read itself', script(`record.region.kind != null && ${R}`)],
    ['a side of `&&` that other rows reach', script(`record.amount > 1000 && ${R}`)],
    ['a warning branch of an error rule', when('record.amount > 1', script(R, { severity: 'warning' }))],
    ['a guard on the change of the cleared reference', when('record.account != previous.account', script(R))],
    ['the same test inline, the other way round', script(`previous.account != record.account && ${R}`)],
    ['a guard on another field that did not change', script(`record.amount == previous.amount && ${R}`)],
    ['a guard on there being a previous row', script(`previous != null && ${R}`)],
    ['a change test of a column the platform stamps', script(`record.updated_at != previous.updated_at && ${R}`)],
    ['a transition from any value but another', script(`record.stage == 'won' && previous.stage != 'lost' && ${R}`)],
    ['a transition between lists that share a value', script(`record.stage in ['won', 'open'] && previous.stage in ['open', 'lost'] && ${R}`)],
    ['a field that did not make the transition', script(`!(${WON}) && ${R}`)],
    ['tests of two different fields', script(`record.stage == 'won' && previous.name != 'won' && ${R}`)],
    ['a transition of the cleared reference', script(`previous.account == 'acc_1' && record.account != 'acc_1' && ${R}`)],
    ['a guard that the previous row has the field', script(`has(previous.stage) && ${R}`)],
    ['a platform column that did not change', script(`record.created_at == previous.created_at && ${R}`)],
    ['a change test of a stored computed field', script(`record.link_state != previous.link_state && ${R}`)],
    ['a transition of a stored computed field', script(`record.link_state == 'free' && previous.link_state != 'free' && ${R}`)],
    ['an insert branch of a rule that runs on update', when('record.amount > 1', script(R, { events: ['insert'] }))],
  ])('reports %s', (_label, rule) => {
    expect(judge([rule])).toHaveLength(1);
  });

  it.each<[string, AnyRec]>([
    ['the guard the refusal prescribes', when('record.account != null', script(R))],
    ['the same guard one level down', when('record.amount > 1', when('record.account != null', script(R)))],
    ['the read in the `otherwise` of the opposite test', when('record.account == null', script('false'), { otherwise: script(R) })],
    ['an inline guard', script(`record.account != null && ${R}`)],
    ['an inline guard after the read', script(`${R} && record.account != null`)],
    ['a negated null test', script(`!(record.account == null) && ${R}`)],
    ['a ternary guard', script(`record.account == null ? false : ${R}`)],
    ['an `isBlank` guard', when('!isBlank(record.account)', script(R))],
    ['a comparison to an id', script(`record.account == 'acc_1' && ${R}`)],
    ['a membership test', script(`record.account in ['acc_1'] && ${R}`)],
    ['a guard on the change of another field', script(`record.amount != previous.amount && ${R}`)],
    ['a guard on the change of the reference it reads through', when('record.region != previous.region', script(R))],
    ['a guard on the cleared reference being unchanged', script(`record.account == previous.account && ${R}`)],
    ['a guard on an insert', script(`previous == null && ${R}`)],
    ['an insert or the change of another field', script(`(null == previous || record.amount != previous.amount) && ${R}`)],
    ['a guard on a transition', script(`${WON} && ${R}`)],
    ['a transition in a `when`', when(WON, script(R))],
    ['a transition split between a `when` and its branch', when("record.stage == 'won'", script(`previous.stage != 'won' && ${R}`))],
    ['a transition out of a value', script(`previous.stage == 'closed' && record.stage != 'closed' && ${R}`)],
    ['a transition, negated and the other way round', script(`'won' == record.stage && !(previous.stage == 'won') && ${R}`)],
    ['a transition into a list', script(`record.stage in ['won', 'lost'] && !(previous.stage in ['won', 'lost']) && ${R}`)],
    ['a first value', script(`previous.stage == null && record.stage != null && ${R}`)],
    ['either of two transitions', script(`(${WON} || record.amount == 1 && previous.amount != 1) && ${R}`)],
    ['a missing previous value or a change', script(`(!has(previous.stage) || record.stage != previous.stage) && ${R}`)],
    ['the change of a platform column the clean-up does not write', script(`record.created_at != previous.created_at && ${R}`)],
    ['`has()` of the read', script(`has(record.region.kind) && ${R}`)],
    ['an optional read', script("record.region.?kind.orValue('') == 'secret'")],
    ['no read through a reference', script('record.amount > 1')],
    ['a rule that runs on insert only', script(R, { events: ['insert'] })],
    ['a rule that is switched off', script(R, { active: false })],
    ['a branch that is switched off', when('record.amount > 1', script(R, { active: false }))],
    ['a warning', script(R, { severity: 'warning' })],
    ['an info note', script(R, { severity: 'info' })],
    ['a warning rule with an error branch', when('record.amount > 1', script(R), { severity: 'warning' })],
    ['a predicate another check refuses on every write', script(`record.region != null && ${R}`)],
    ['a predicate that does not parse', script('record.region.kind ==')],
  ])('leaves alone %s', (_label, rule) => {
    expect(judge([rule])).toEqual([]);
  });

  it.each<[string, AnyRec, number]>([
    ['a lookup that declares nothing', {}, 1],
    ['a declared `set_null`', { deleteBehavior: 'set_null' }, 1],
    ['a list-valued lookup', { multiple: true }, 1],
    ['a required list, which can keep other members', { multiple: true, required: true }, 1],
    ['a tree', { type: 'tree', reference: 'crm_deal' }, 1],
    ['a user field that declares `set_null`', { type: 'user', reference: undefined, deleteBehavior: 'set_null' }, 1],
    ['a user field that declares nothing', { type: 'user', reference: undefined }, 0],
    ['`cascade`', { deleteBehavior: 'cascade' }, 0],
    ['`restrict`', { deleteBehavior: 'restrict' }, 0],
    ['a required single lookup', { required: true }, 0],
    ['a master_detail', { type: 'master_detail' }, 0],
  ])('judges the reference: %s', (_label, account, count) => {
    expect(judge([script(R)], account)).toHaveLength(count);
  });

  it('a guard on a list-valued reference does not silence it: a delete leaves the other members', () => {
    expect(judge([when('record.account != null', script(R))], { multiple: true })).toHaveLength(1);
  });

  // The engine keeps the tenant column and what a ledger row says; it clears every other reference to an organization.
  it.each<[string, AnyRec, string[], string[]]>([
    ['the author\'s own reference', {}, ['partner_org'], ['partner_org']],
    ['`organization_id`', {}, ['organization_id'], []],
    ['the declared tenant column', { tenancy: { enabled: true, tenantField: 'workspace' } }, ['workspace', 'partner_org'], ['partner_org']],
    ['a row that outlives the organization', { managedBy: 'append-only' }, ['partner_org'], []],
  ])('a reference to an organization: %s', (_label, over, references, reported) => {
    const base = deal([script(R)], { deleteBehavior: 'restrict' });
    const added = Object.fromEntries(references.map((name) => [name, { type: 'lookup', reference: 'sys_organization' }]));
    const findings = validateClearedReferenceRuleReads({
      objects: [{ ...base, ...over, fields: { ...(base.fields as AnyRec), ...added } }],
    });
    expect(findings.map((f) => f.path)).toEqual(reported.map((name) => `objects.crm_deal.fields.${name}`));
  });

  it('leaves alone a guard on the change of an owner the object does not declare', () => {
    const object = { ...deal([script(`record.owner_id != previous.owner_id && ${R}`)]), ownership: undefined };
    expect(validateClearedReferenceRuleReads({ objects: [object] })).toEqual([]);
  });

  it('reads through a platform column the object does not declare, and does not report that column', () => {
    const findings = validateClearedReferenceRuleReads({
      objects: [{ ...deal([script("record.owner_id.name == 'Z'")]), ownership: undefined }],
    });
    expect(findings.map((f) => f.path)).toEqual(['objects.crm_deal.fields.account']);
  });

  it('counts a reference and a rule that an extension adds, and anchors the reference at its extension', () => {
    const extension = { extend: 'crm_deal', fields: { quote: { type: 'lookup', reference: 'crm_quote' } } };
    const added = validateClearedReferenceRuleReads({ objects: [deal([script(R)])], objectExtensions: [extension] });
    expect(added.map((f) => f.where)).toEqual(["object 'crm_deal' · field 'account'", "object 'crm_deal' · field 'quote'"]);
    expect(added[1]!.path).toBe('objectExtensions[0].fields.quote');

    expect(validateClearedReferenceRuleReads({
      objects: [deal([])],
      objectExtensions: [{ extend: 'crm_deal', validations: [script(R)] }],
    })).toHaveLength(1);
  });

  it('judges an extension\'s rule in place of the rule of the same name it replaces', () => {
    const replaced = (base: AnyRec, over: AnyRec) => validateClearedReferenceRuleReads({
      objects: [deal([base])],
      objectExtensions: [{ extend: 'crm_deal', validations: [over] }],
    });
    expect(replaced(script(R), script('record.amount > 1'))).toEqual([]);
    expect(replaced(script('record.amount > 1'), script(R))).toHaveLength(1);
  });

  it('judges the shape `ObjectSchema` parses to, on an object it accepts', () => {
    const parsed = ObjectSchema.safeParse({ ...deal([script(R)]), ownership: undefined });
    expect(parsed.error?.issues ?? []).toEqual([]);
    expect(validateClearedReferenceRuleReads({ objects: [parsed.data as unknown as AnyRec] })).toHaveLength(1);
  });

  it('leaves a field conditional that reads through a reference to the check that already refuses it', () => {
    const object = deal([]);
    (object.fields as Record<string, AnyRec>).amount!.requiredWhen = "record.region.kind == 'secret'";
    expect(validateClearedReferenceRuleReads({ objects: [object] })).toEqual([]);
    expect(runAuthoringRules('validate', { normalized: { objects: [object] } }))
      .toContainEqual(expect.objectContaining({ rule: 'expression-invalid', severity: 'error' }));
  });

  it('runs on all three commands as an advisory and never gates one', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'validateClearedReferenceRuleReads');
    expect(entry).toMatchObject({ tier: 'advisory', commands: ['validate', 'build', 'lint'], surfaces: ['cli'] });
    for (const command of ['validate', 'build', 'lint'] as const) {
      const found = runAuthoringRules(command, { normalized: { objects: [deal([script(R)])] } })
        .filter((f) => f.rule === CLEARED_REFERENCE_RULE_READS);
      expect(found.map((f) => f.severity), command).toEqual(['warning']);
    }
  });

  it('has a long-form explanation', () => {
    expect(explainRule(CLEARED_REFERENCE_RULE_READS)?.rule).toBe(CLEARED_REFERENCE_RULE_READS);
  });
});
