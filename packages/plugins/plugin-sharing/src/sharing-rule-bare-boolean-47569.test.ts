// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47569] A declared sharing rule may name a yes/no field alone
 * (`record.active`, `!record.active`). It shares exactly the records the
 * comparison written out shares, an empty value included, and a condition on
 * any other field is still not served.
 *
 * Each condition is declared on a real `ObjectQL` registry, evaluated by the
 * real `SharingRuleService` over a real `SqlDriver`, and read back as the grants
 * it wrote.
 *
 * SQLite only: the filter such a condition becomes is the one the row-level rules
 * compile to, and `rls-boolean-comparand-door-bare-47569.test.ts` in
 * plugin-security runs the same conditions on PostgreSQL and MySQL too.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import { createDeclaredSharingRuleSource, translateDeclaredSharingRule } from './declared-sharing-rules.js';
import { SharingService } from './sharing-service.js';
import { SharingRuleService } from './sharing-rule-service.js';

const DEAL = 'os47569_deal';
const ORG = 'org_a';
const PACKAGE = 'com.objectstack.qa.bare-boolean';
const SYSTEM = { isSystem: true, tenantId: ORG, positions: [], permissions: [] } as never;

type Fields = Record<string, Record<string, unknown>>;
const text = (...names: string[]): Fields => Object.fromEntries(names.map((name) => [name, { type: 'text', name, label: name }]));
const DEAL_FIELDS: Fields = {
  ...text('title', 'organization_id', 'owner_id'),
  active: { type: 'boolean', name: 'active', label: 'Active' },
  starred: { type: 'toggle', name: 'starred', label: 'Starred' },
  score: { type: 'number', name: 'score', label: 'Score' },
  account: { type: 'lookup', name: 'account', label: 'Account', reference: 'os47569_account' },
};
const STAMPS: Fields = Object.fromEntries(['created_at', 'updated_at'].map((name) => [name, { type: 'datetime', name, label: name }]));
const SHARE_FIELDS: Fields = {
  ...text(
    'organization_id', 'object_name', 'record_id', 'recipient_type', 'recipient_id', 'access_level',
    'source', 'source_id', 'grant_key', 'reason', 'granted_by',
  ),
  ...STAMPS,
};
const RULE_FIELDS: Fields = {
  ...text(
    'organization_id', 'name', 'label', 'description', 'object_name', 'criteria_json',
    'recipient_type', 'recipient_id', 'access_level', 'managed_by',
  ),
  ...STAMPS,
  active: { type: 'boolean', name: 'active', label: 'Active' },
};

const ruleOf = (name: string, condition: string) => ({
  name, label: name, object: DEAL, type: 'criteria', condition,
  sharedWith: { type: 'user', value: 'u_reader' }, accessLevel: 'read',
});

/** `yes_2` is active with a score of 2; `empty_empty` holds neither value. */
const ACTIVE = { yes: true, no: false, empty: null } as const;
const SCORE = { 1: 1, 2: 2, empty: null } as const;
const ROWS = Object.entries(ACTIVE).flatMap(([a, active]) =>
  Object.entries(SCORE).map(([s, score]) => ({ id: `${a}_${s}`, active, starred: active, score })));
const where = (test: (row: (typeof ROWS)[number]) => boolean) => ROWS.filter(test).map((row) => row.id).sort();

/** condition, the records it shares, and the same test written out. */
const CASES: ReadonlyArray<readonly [condition: string, shared: string[], written: string]> = [
  ['record.active', where((r) => r.active === true), 'record.active == true'],
  ['!record.active', where((r) => r.active === false), 'record.active == false'],
  ['!!record.active', where((r) => r.active === true), 'record.active == true'],
  ['record.starred', where((r) => r.active === true), 'record.starred == true'],
  ['!record.starred', where((r) => r.active === false), 'record.starred == false'],
  ['record.active && record.score > 1', ['yes_2'], 'record.active == true && record.score > 1'],
  ['!record.active && record.score > 1', ['no_2'], 'record.active == false && record.score > 1'],
  ['record.active || record.score > 1', where((r) => r.active === true || r.score === 2), 'record.active == true || record.score > 1'],
  ['!record.active || record.score > 1', where((r) => r.active === false || r.score === 2), 'record.active == false || record.score > 1'],
  ['!(record.active || record.score > 1)', ['no_1'], 'record.active == false && record.score <= 1'],
  // Here the score alone may decide: a score of 1 makes the pair false whatever `active` holds.
  ['!(record.active && record.score > 1)', where((r) => r.active === false || r.score === 1), 'record.active == false || record.score <= 1'],
];

async function boot() {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  const object = (name: string, fields: Fields, extra: Record<string, unknown> = {}) =>
    ql.registerObject({ name, label: name, systemFields: false, fields, ...extra } as never);
  object(DEAL, DEAL_FIELDS, { sharingModel: 'private' });
  object('os47569_account', { ...text('title'), active: { type: 'boolean', name: 'active', label: 'Active' } });
  object('sys_record_share', SHARE_FIELDS, { isSystem: true });
  object('sys_sharing_rule', RULE_FIELDS, { isSystem: true });
  object('sys_user', text('name'), { isSystem: true });
  await ql.syncSchemas();
  await driver.create('sys_user', { id: 'u_reader', name: 'Reader' } as never);
  for (const row of ROWS) {
    await driver.create(DEAL, { ...row, title: row.id, organization_id: ORG, owner_id: 'u_owner' } as never);
  }
  const warnings: Array<{ rule?: string; detail?: string }> = [];
  const declaredRules = createDeclaredSharingRuleSource({
    engine: ql as never,
    logger: { warn: (_message, meta) => { warnings.push(meta); } },
  });
  const sharing = new SharingService({ engine: ql as never });
  const rules = new SharingRuleService({
    engine: ql as never, sharing, declaredRules, logger: { warn: () => {}, error: () => {} } as never,
  });
  const shares = async (name: string): Promise<string[]> => {
    const rows = (await driver.find('sys_record_share', { where: { source_id: name } } as never)) as Array<{ record_id: string }>;
    return rows.map((row) => row.record_id).sort();
  };
  let seq = 0;
  /** Declares the condition as a rule and answers the records its pass shares. */
  const shared = async (condition: string): Promise<string[]> => {
    const name = `rule_${++seq}`;
    (ql.registry as unknown as { registerItem(type: string, item: unknown, key: string, packageId: string): void })
      .registerItem('sharing_rule', ruleOf(name, condition), 'name', PACKAGE);
    if ((await declaredRules.list()).some((rule) => rule.name === name)) await rules.evaluateRule(name, SYSTEM);
    return shares(name);
  };
  return { ql, driver, warnings, declaredRules, rules, shared, shares };
}

describe('[#47569] a declared sharing rule on a yes/no field alone', () => {
  let t: Awaited<ReturnType<typeof boot>>;
  beforeAll(async () => {
    t = await boot();
  });
  afterAll(async () => {
    await t?.driver.disconnect();
  });

  it.each(CASES)('%s shares the records it is true for, as the comparison written out', async (condition, expected, written) => {
    expect(await t.shared(condition), condition).toEqual(expected);
    expect(await t.shared(written), written).toEqual(expected);
  });

  it('a rule that compares with `true` or `false` shares what it shared', async () => {
    expect(await t.shared('record.active != true')).toEqual(where((r) => r.active !== true));
    expect(await t.shared('!(record.active == true)')).toEqual(where((r) => r.active !== true));
    expect(await t.shared('record.active == null')).toEqual(where((r) => r.active === null));
  });

  it.each([
    ['record.title', '"title" is a "text" field, not a yes/no field'],
    ['!record.score', '"score" is a "number" field, not a yes/no field'],
    ['record.ghost', '"ghost"'],
    ['record.account', '"account" is a "lookup" field, not a yes/no field'],
    ['record.account.active', 'account.active'],
    ['record.active && record.account.active', 'account.active'],
    ['record.active || record.title', '"title" is a "text" field, not a yes/no field'],
  ])('%s shares nothing, and the log says why', async (condition, why) => {
    t.warnings.length = 0;
    expect(await t.shared(condition)).toEqual([]);
    expect(t.warnings.map((warning) => warning.detail)).toEqual([expect.stringContaining(why)]);
  });
});

describe('[#47569] what the field is at the moment the rules are read', () => {
  const declared = [ruleOf('active_deals', 'record.active')];
  const sourceOver = (fields: () => Fields | undefined) => createDeclaredSharingRuleSource({
    engine: {
      registry: {
        listItems: (type: string) => (type === 'sharing_rule' ? declared : []),
        getObject: (name: string) => (name === DEAL && fields() ? { name, fields: fields() } : undefined),
      },
    },
  });
  const served = async (source: ReturnType<typeof sourceOver>) => (await source.list()).map((rule) => rule.criteria);

  it('follows a field that changes its type, is retired, or arrives after the first read', async () => {
    let fields: Fields | undefined;
    const source = sourceOver(() => fields);
    expect(await served(source), 'the object is not registered yet').toEqual([]);
    fields = DEAL_FIELDS;
    expect(await served(source)).toEqual([{ active: true }]);
    fields = { ...DEAL_FIELDS, active: { type: 'text', name: 'active' } };
    expect(await served(source), 'a text field now').toEqual([]);
    const { active: _, ...retired } = DEAL_FIELDS;
    fields = retired;
    expect(await served(source), 'retired').toEqual([]);
  });

  it.each([
    ['became a text field', (fields: Fields): Fields => ({ ...fields, active: { type: 'text', name: 'active', label: 'Active' } })],
    ['was retired', ({ active: _, ...others }: Fields): Fields => others],
  ])('on a running server, a rule whose field %s shares no further record and loses the grants it holds', async (_, change) => {
    const t = await boot();
    try {
      expect(await t.shared('record.active')).toEqual(where((r) => r.active === true));
      const served = t.ql.registry.getObject(DEAL) as unknown as { fields: Fields };
      t.ql.registerObject({ ...served, fields: change(served.fields) } as never);
      expect(await t.declaredRules.list()).toEqual([]);
      await t.rules.evaluateAllForRecord(DEAL, 'no_1', SYSTEM);
      await t.rules.sweepOrphanedRuleGrants();
      expect(await t.shares('rule_1')).toEqual([]);
    } finally {
      await t.driver.disconnect();
    }
  });

  it('a registry that cannot name its objects serves the other rules as before', async () => {
    const source = createDeclaredSharingRuleSource({
      engine: { registry: { listItems: () => [...declared, ruleOf('written_out', 'record.active == true')] } },
    });
    expect((await source.list()).map((rule) => rule.name)).toEqual(['written_out']);
  });

  it('a translation with no fields at hand refuses the bare field', () => {
    expect(translateDeclaredSharingRule(declared[0]).skip).toMatchObject({ kind: 'condition' });
    expect(translateDeclaredSharingRule(declared[0], { active: { type: 'boolean' } }).rule?.criteria).toEqual({ active: true });
  });
});
