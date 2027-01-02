// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D7] The companies behind the answer for one record: which way is
 * credited when several admit it, what is left out, and that the coverage a
 * record depth was judged by is not read again. The answers of a real boot are
 * in `explain-names-company-44101.dogfood.test.ts` (`@objectstack/dogfood`).
 */

import { describe, expect, it, vi } from 'vitest';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import type { ExplainMatchedRule, PermissionSet } from '@objectstack/spec/security';
import { CompanyDepth } from './company-depth.js';
import { explainStory, openingShares, type RecordStory } from './explain-company.js';
import { PermissionEvaluator } from './permission-evaluator.js';
import { resolveRecordDepth } from './record-depth.js';

type Row = Record<string, any>;
const DEAL = 'deal';
const ORG = 'org_a';
const evaluator = new PermissionEvaluator();
const set = (name: string, bits: Row): PermissionSet =>
  ({ name, label: name, objects: { [DEAL]: { allowRead: true, allowEdit: true, ...bits } } }) as unknown as PermissionSet;
const depth = (scope: string, name = scope) => set(name, { readScope: scope, writeScope: scope });
const unit = (id: string, kind: string, parent: string | null) =>
  ({ id, name: id.toUpperCase(), kind, parent_business_unit_id: parent, organization_id: ORG, active: true });
const UNITS = [unit('group', 'division', null), unit('east', 'company', 'group'), unit('sales', 'department', 'east'), unit('south', 'company', 'group')];
const EAST = { id: 'east', name: 'EAST' };
const SOUTH = { id: 'south', name: 'SOUTH' };

function world({ units = UNITS, memberOf = ['sales'], rule = null as Row | null, ruleHidden = false, hidden = [] as string[], schema = { name: DEAL, fields: {} } as unknown } = {}) {
  const tables: Record<string, Row[]> = {
    sys_business_unit: units,
    sys_business_unit_member: memberOf.map((id) => ({ user_id: 'li', business_unit_id: id, organization_id: ORG })),
  };
  const find = vi.fn(async (object: string, query: Row) => (tables[object] ?? [])
    .filter((row) => !(query.context?.asker && hidden.includes(row.id)))
    .filter((row) => Object.entries<any>(query.where).every(([key, want]) => {
      if (key.startsWith('$')) throw new Error('this double reads no combinator');
      return Array.isArray(want?.$in) ? want.$in.includes(row[key]) : row[key] === want;
    })));
  const findOne = vi.fn(async (object: string, query: Row) => {
    assertEngineFindOnePredicate(object, query);
    return ruleHidden && query.context?.asker ? null : rule;
  });
  const ql = { find, findOne, getSchema: () => schema };
  const companyDepth = new CompanyDepth({ ql, epoch: { current: 1 }, tenancyPosture: 'group', resolveKernelService: null });
  return { find, ql, companyDepth };
}

/** Li of East, and a record of South that nothing lets Li read, unless `more` says otherwise. */
function storyOf(held: Array<[PermissionSet, string | null]>, more: Partial<RecordStory> = {}): RecordStory {
  return {
    object: DEAL, opClass: 'read', sets: held.map(([one]) => one), isPrivate: false,
    context: {
      userId: 'li', tenantId: ORG,
      permissionSetAddresses: held.map(([{ name }, at]) => ({ packageId: null, name, posts: [{ position: at && `at_${at}`, unit: at }] })),
    },
    record: { id: 'd1', owner_id: 'chen', owning_company_id: 'south', organization_id: ORG },
    decided: 'row', visible: true, followsParent: false, owns: false, byDefault: null, rowRule: false, shares: [], bypassSets: [], depthReached: false,
    ...more,
  };
}
const tell = (w: ReturnType<typeof world>, story: RecordStory, askerRow: Row | null = story.record) =>
  explainStory({ ql: w.ql, permissionEvaluator: evaluator, companyDepth: w.companyDepth, askerContext: { asker: true }, askerRow }, story);
/** The companies. Their reason is the decision's own, wherever there are any. */
const ask = async (...args: Parameters<typeof tell>) => {
  const { reason, companies } = await tell(...args);
  if (companies) expect(companies.reason).toEqual(reason);
  return companies;
};
const plain: [PermissionSet, string | null] = [set('plain', {}), null];
const reasonFor = async (more: Partial<RecordStory>, held = [plain]) => (await ask(world(), storyOf(held, more)))?.reason;

describe('[ADR-0117 D7] the reason of one record', () => {
  it('credits one way: the owner, the default, a share, View All, then a scope', async () => {
    const every = {
      owns: true, byDefault: 'own_company', shares: [{ kind: 'share' }], bypassSets: ['all'], depthReached: true,
    } as const;
    const held: Array<[PermissionSet, string | null]> = [[depth('org'), null]];
    expect(await reasonFor(every, held)).toEqual({ kind: 'owner' });
    expect(await reasonFor({ ...every, owns: false }, held)).toEqual({ kind: 'default_own_company' });
    expect(await reasonFor({ ...every, owns: false, byDefault: 'everyone' }, held)).toEqual({ kind: 'default_everyone' });
    expect(await reasonFor({ ...every, owns: false, byDefault: null }, held)).toEqual({ kind: 'share' });
    expect(await reasonFor({ bypassSets: ['all'], depthReached: true }, held)).toEqual({ kind: 'view_all', permissionSets: ['all'] });
    expect(await reasonFor({ depthReached: true }, held)).toEqual({ kind: 'scope', scope: 'org', permissionSets: ['org'] });
    for (const kind of ['approval', 'queue'] as const) expect(await reasonFor({ shares: [{ kind }] })).toEqual({ kind });
  });

  it('a scope is the one that reaches the record, and is not guessed between two', async () => {
    const reached = { depthReached: true };
    const company = depth('company');
    expect(await reasonFor(reached, [[company, 'south'], [depth('unit'), 'sales']])).toEqual({ kind: 'scope', scope: 'company', permissionSets: ['company'] });
    expect(await reasonFor(reached, [[company, 'sales'], [depth('unit'), 'sales']])).toEqual({ kind: 'scope', scope: 'unit', permissionSets: ['unit'] });
    expect(await reasonFor(reached, [[depth('own_and_reports'), null], [depth('unit'), 'sales']]))
      .toEqual({ kind: 'scope', permissionSets: ['own_and_reports', 'unit'], oneOf: true });
    // A write by company needs an owner.
    const unowned = { ...storyOf([]).record, owner_id: null };
    expect(await reasonFor({ ...reached, opClass: 'write', record: unowned }, [[company, 'south']])).toBeUndefined();
    expect(await reasonFor({ ...reached, opClass: 'write' }, [[company, 'south']])).toMatchObject({ kind: 'scope', scope: 'company' });
  });

  it('of depths by unit, only a set that is sure to reach the record is named without `oneOf`', async () => {
    const why = (held: Array<[PermissionSet, string | null]>) => reasonFor({ depthReached: true }, held);
    const [a, b, wide] = [depth('unit', 'a'), depth('unit', 'b'), depth('unit_and_below', 'wide')];
    // At two units: the pass has not read which of them the owner is in.
    expect(await why([[a, 'sales'], [b, 'south']])).toEqual({ kind: 'scope', scope: 'unit', permissionSets: ['a', 'b'], oneOf: true });
    expect(await why([[wide, 'sales'], [b, 'south']])).toEqual({ kind: 'scope', permissionSets: ['wide', 'b'], oneOf: true });
    // At one unit both reach it, and the wider one does where they differ, in one post as in two.
    expect(await why([[a, 'sales'], [b, 'sales']])).toEqual({ kind: 'scope', scope: 'unit', permissionSets: ['a', 'b'] });
    expect(await why([[a, 'sales'], [wide, 'sales']])).toEqual({ kind: 'scope', scope: 'unit_and_below', permissionSets: ['wide'] });
    expect(await why([[depth('own_and_reports', 'down'), 'sales'], [a, 'sales']])).toEqual({ kind: 'scope', scope: 'unit', permissionSets: ['a'] });
    // One set held at both units is the one, whichever unit it was.
    const story = storyOf([[a, 'sales'], [b, 'sales']], { depthReached: true });
    story.context.permissionSetAddresses[0].posts.push({ position: 'at_south', unit: 'south' });
    expect((await ask(world(), story))!.reason).toEqual({ kind: 'scope', scope: 'unit', permissionSets: ['a'] });
  });

  it('a write that stops at the read says that the read is missing, where a way to write covers the record', async () => {
    const wrote = { opClass: 'write', depthReached: true, unread: 'row' } as const;
    const held: Array<[PermissionSet, string | null]> = [[depth('company'), 'south']];
    expect(await reasonFor(wrote, held)).toEqual({ kind: 'read_missing', scope: 'company', permissionSets: ['company'] });
    expect(await reasonFor(wrote, [[depth('unit', 'a'), 'sales'], [depth('unit', 'b'), 'south']]))
      .toEqual({ kind: 'read_missing', scope: 'unit', permissionSets: ['a', 'b'], oneOf: true });
    // No way to write: the refusal is the write's own. The record it follows still decides.
    expect(await reasonFor({ ...wrote, depthReached: false, visible: false })).toEqual({ kind: 'none' });
    expect(await reasonFor({ ...wrote, followsParent: true }, held)).toEqual({ kind: 'parent' });
    // Something else withholds the read: this report does not say what.
    expect(await reasonFor({ ...wrote, unread: 'other' }, held)).toBeUndefined();
    expect(await reasonFor({ ...wrote, unread: 'other', depthReached: false, visible: false })).toEqual({ kind: 'none' });
  });

  it('a record that follows another one, a refusal, and what another layer decided', async () => {
    expect(await reasonFor({ followsParent: true, owns: true })).toEqual({ kind: 'parent' });
    expect(await reasonFor({ followsParent: true, shares: [{ kind: 'share' }, { kind: 'approval' }] })).toEqual({ kind: 'approval' });
    expect(await reasonFor({ decided: 'parent', visible: false, followsParent: true })).toEqual({ kind: 'parent' });
    expect(await reasonFor({ decided: 'parent', visible: false })).toEqual({ kind: 'none' });
    expect(await reasonFor({ visible: false })).toEqual({ kind: 'none' });
    expect(await reasonFor({ decided: 'other', visible: false })).toBeUndefined();
    expect(await reasonFor({})).toBeUndefined();
  });

  it('a sharing rule is named by its label, and says when it stays within the record\'s company', async () => {
    const story = storyOf([plain], { shares: [{ kind: 'sharing_rule', rule: 'r1', ruleId: 'rule_1' }] });
    for (const stored of [true, 1]) {
      expect((await ask(world({ rule: { label: 'Managers', recipient_type: 'position', within_record_company: stored } }), story))!.reason)
        .toEqual({ kind: 'sharing_rule', rule: { name: 'r1', label: 'Managers', withinRecordCompany: true } });
    }
    for (const other of [{ recipient_type: 'position', within_record_company: false }, { recipient_type: 'user', within_record_company: true }]) {
      expect((await ask(world({ rule: { label: 'Managers', ...other } }), story))!.reason).toEqual({ kind: 'sharing_rule', rule: { name: 'r1', label: 'Managers' } });
    }
    expect((await ask(world(), story))!.reason).toEqual({ kind: 'sharing_rule', rule: { name: 'r1' } });
    // Read as the person asking may read it: the report carries the name all the same.
    const unreadable = world({ rule: { label: 'Managers', recipient_type: 'position', within_record_company: true }, ruleHidden: true });
    expect((await ask(unreadable, story))!.reason).toEqual({ kind: 'sharing_rule', rule: { name: 'r1' } });
  });

  it('a rule with no row the asker reads is named as the list of rules shows it to them', async () => {
    const asker = { asker: true, locale: 'zh-CN' };
    const declared = { id: 'r1', name: 'r1', label: 'Managers', managed_by: 'package', recipient_type: 'position', within_record_company: true };
    const i18n = {
      getLocales: () => ['en', 'zh-CN'], getDefaultLocale: () => 'en',
      getTranslations: (locale: string) => (locale === 'zh-CN' ? { sharingRules: { r1: { label: '经理' } } } : {}),
    };
    const ruleSaid = async (answer: () => Promise<unknown>, more: Row = {}, ruleId = 'r1') => {
      const w = world();
      const getRule = vi.fn(answer);
      const host = { ql: w.ql, permissionEvaluator: evaluator, companyDepth: w.companyDepth, askerContext: asker, askerRow: null, sharingRules: { getRule }, ...more };
      const { reason } = await explainStory(host as never, storyOf([plain], { shares: [{ kind: 'sharing_rule', rule: 'r1', ruleId }] }));
      expect(getRule).toHaveBeenCalledExactlyOnceWith(ruleId, asker);
      return reason!.rule;
    };
    expect(await ruleSaid(async () => declared)).toEqual({ name: 'r1', label: 'Managers', withinRecordCompany: true });
    expect(await ruleSaid(async () => declared, { i18n })).toMatchObject({ label: '经理' });
    expect(await ruleSaid(async () => declared, { i18n: { ...i18n, getTranslations: () => { throw new Error('down'); } } })).toMatchObject({ label: 'Managers' });
    // The rule service answers the name for a rule that declares no label: none, unless a translation gives one.
    const unlabelled = async () => ({ ...declared, label: 'r1' });
    expect(await ruleSaid(unlabelled)).toEqual({ name: 'r1', withinRecordCompany: true });
    expect(await ruleSaid(unlabelled, { i18n: { ...i18n, getTranslations: () => ({}) } })).toEqual({ name: 'r1', withinRecordCompany: true });
    expect(await ruleSaid(unlabelled, { i18n })).toMatchObject({ label: '经理' });
    // An organization's own rule carries a minted id, and its label is data.
    expect(await ruleSaid(async () => ({ ...declared, id: 'srule_1' }), { i18n }, 'srule_1')).toMatchObject({ label: 'Managers' });
    // The list refuses the asker, has no such rule, or answers another rule of that name.
    expect(await ruleSaid(async () => { throw new Error('PERMISSION_DENIED'); })).toEqual({ name: 'r1' });
    expect(await ruleSaid(async () => null)).toEqual({ name: 'r1' });
    expect(await ruleSaid(async () => ({ ...declared, id: 'srule_1' }))).toEqual({ name: 'r1' });
  });

  it('a share counts where it opens the operation', () => {
    const rule = (kind: ExplainMatchedRule['kind'], more: Partial<ExplainMatchedRule> = {}): ExplainMatchedRule => ({ kind, name: 'n', effect: 'admits', ...more });
    const rules = [rule('record_share', { grants: 'read' }), rule('sharing_rule', { grants: 'edit' }), rule('record_share', { effect: 'neutral' }), rule('record_share', { grants: 'read' }), rule('queue_membership'), rule('queue_claim')];
    const rows = [{ source_id: null }, { source_id: 'rule_1' }, { source_id: null }];
    expect(openingShares(rules, rows, 'read')).toEqual([{ kind: 'share' }, { kind: 'sharing_rule', rule: 'n', ruleId: 'rule_1' }, { kind: 'approval' }, { kind: 'queue' }]);
    expect(openingShares(rules, rows, 'update')).toEqual([{ kind: 'sharing_rule', rule: 'n', ruleId: 'rule_1' }, { kind: 'queue' }]);
    expect(openingShares(rules, rows, 'delete')).toEqual([]);
  });
});

describe('[#47971] the reason where no companies are told', () => {
  const ONE = UNITS.filter(({ id }) => id !== 'south');
  const reached = { depthReached: true };
  const why = async (w: ReturnType<typeof world>, held: Array<[PermissionSet, string | null]>, more: Partial<RecordStory> = {}, askerRow?: Row | null) => {
    const { reason, companies } = await tell(w, storyOf(held, more), askerRow);
    expect(companies).toBeUndefined();
    return reason;
  };
  const company: [PermissionSet, string | null] = [depth('company'), 'sales'];
  const byUnit: [PermissionSet, string | null] = [depth('unit'), 'sales'];

  it('with fewer than two companies the scope `company` reaches every record, and is the one named', async () => {
    const said = { kind: 'scope', scope: 'company', permissionSets: ['company'] };
    for (const units of [ONE, []]) {
      for (const opClass of ['read', 'write'] as const) {
        expect(await why(world({ units }), [byUnit, company], { ...reached, opClass })).toEqual(said);
        // Whatever the record's mark, and whether or not somebody owns it.
        expect(await why(world({ units }), [company], { ...reached, opClass, record: { id: 'd1', owner_id: null, organization_id: ORG } })).toEqual(said);
      }
      // No company for the object's records to name, and no row kept of the asker's: a person who explains themselves.
      expect(await why(world({ units, schema: { name: DEAL, fields: {}, ownership: 'org' } }), [company], reached, null)).toEqual(said);
    }
  });

  it('⭐ coverage that could not be read is never told as the scope that reached the record', async () => {
    const unreadable = (object: string) => {
      const w = world({ units: ONE });
      const find = w.find.getMockImplementation()!;
      w.find.mockImplementation(async (of, query) => {
        if (of === object) throw new Error('down');
        return find(of, query);
      });
      return w;
    };
    for (const object of ['sys_business_unit', 'sys_business_unit_member']) {
      // Readable, each gives a reason.
      expect(await why(world({ units: ONE }), [company, byUnit], reached), object).toBeDefined();
      expect(await why(unreadable(object), [company], reached), object).toBeUndefined();
      expect(await why(unreadable(object), [company, byUnit], reached), object).toBeUndefined();
      // What does not go by company is told all the same.
      expect(await why(unreadable(object), [company], { owns: true }), object).toEqual({ kind: 'owner' });
      expect(await why(unreadable(object), [byUnit], reached), object).toEqual({ kind: 'scope', scope: 'unit', permissionSets: ['unit'] });
    }
  });

  it('with two companies a person who explains themselves gets the reason, and no company', async () => {
    const south: [PermissionSet, string | null] = [depth('company'), 'south'];
    expect(await why(world(), [south, byUnit], reached, null)).toEqual({ kind: 'scope', scope: 'company', permissionSets: ['company'] });
    // The post covers East, and the record is South's: the unit scope is what reached it.
    expect(await why(world(), [company, byUnit], reached, null)).toEqual({ kind: 'scope', scope: 'unit', permissionSets: ['unit'] });
    // Records that name no company: the scope adds nothing.
    expect(await why(world({ schema: { name: DEAL, fields: {}, ownership: 'org' } }), [south, byUnit], reached)).toEqual({ kind: 'scope', scope: 'unit', permissionSets: ['unit'] });
  });

  it('a default that a row rule narrows is not the reason, and another way still is', async () => {
    const ruled = { rowRule: true } as const;
    for (const byDefault of ['everyone', 'own_company'] as const) {
      expect(await why(world({ units: ONE }), [plain], { ...ruled, byDefault })).toBeUndefined();
      // The companies keep what they said.
      const { reason, companies } = await tell(world(), storyOf([plain], { ...ruled, byDefault }));
      expect([reason, companies?.reason]).toEqual([undefined, { kind: `default_${byDefault}` }]);
    }
    expect(await why(world({ units: ONE }), [plain], { ...ruled, owns: true, byDefault: 'everyone' })).toEqual({ kind: 'owner' });
  });

  it('says nothing of a principal that is no person, or that acts for one', async () => {
    const { context } = storyOf([plain]);
    for (const other of [{ ...context, userId: undefined }, { ...context, onBehalfOf: { userId: 'chen' } }]) {
      expect(await why(world({ units: ONE }), [plain], { owns: true, context: other })).toBeUndefined();
    }
  });
});

describe('[ADR-0117 D7] the companies that count', () => {
  it('tells the person\'s own company from what each post covers', async () => {
    const held: Array<[PermissionSet, string | null]> = [plain, [depth('company'), 'south'], [depth('unit'), 'sales']];
    expect(await ask(world(), storyOf(held, { visible: false }))).toEqual({
      record: SOUTH,
      counted: [
        { through: 'membership', companies: [EAST], coversRecord: false },
        { through: 'scope', permissionSets: ['company'], position: 'at_south', companies: [SOUTH], coversRecord: true },
      ],
      reason: { kind: 'none' },
    });
  });

  it('a record marked with the group is every company\'s, and one without a company is the top post\'s alone', async () => {
    const covers = async (mark: string | null) => (await ask(world(), storyOf([[depth('company'), 'group']], { record: { ...storyOf([]).record, owning_company_id: mark } })))!
      .counted.map((way) => way.coversRecord);
    expect(await covers('group')).toEqual([true, true]);
    expect(await covers('east')).toEqual([true, true]);
    expect(await covers(null)).toEqual([false, true]);
  });

  it('a company the asker may not read has no name', async () => {
    expect(await ask(world({ hidden: ['south'] }), storyOf([plain], { visible: false }))).toMatchObject({ record: { id: 'south', name: null }, counted: [{ companies: [EAST] }] });
  });

  it('says nothing where nothing is told apart, or where the asker does not read the record\'s company', async () => {
    const story = storyOf([plain]);
    expect(await ask(world({ units: UNITS.filter(({ id }) => id !== 'south') }), story)).toBeUndefined();
    expect(await ask(world({ units: [] }), story)).toBeUndefined();
    expect(await ask(world(), story, null)).toBeUndefined();
    expect(await ask(world(), story, { id: 'd1', owner_id: 'chen' })).toBeUndefined();
    expect(await ask(world({ schema: { name: DEAL, fields: {}, ownership: 'org' } }), story)).toBeUndefined();
    expect(await ask(world(), storyOf([plain], { record: { ...story.record, organization_id: 'org_b' } }))).toBeUndefined();
    expect(await ask(world(), storyOf([plain], { context: { ...story.context, onBehalfOf: { userId: 'chen' } } }))).toBeUndefined();
  });

  it('reads who belongs where once, where the record depth asked already', async () => {
    const w = world();
    const story = storyOf([plain, [depth('company'), 'south']]);
    const members = () => w.find.mock.calls.filter(([object]) => object === 'sys_business_unit_member').length;
    await resolveRecordDepth({ permissionEvaluator: evaluator, ql: w.ql, companyDepth: w.companyDepth }, 'read', DEAL, story.context, story.sets as PermissionSet[]);
    const asked = members();
    expect(asked).toBeGreaterThan(0);
    await ask(w, story);
    expect(members()).toBe(asked);
  });
});
