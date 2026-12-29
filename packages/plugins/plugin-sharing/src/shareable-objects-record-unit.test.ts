// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D4, D5, D6] What the shareable-objects list tells Setup's form about a
 * rule that takes the business unit from the record: which fields it may name, why
 * there are none, and whether the deployment serves such a rule. Each answer is
 * compared with what a save does with the same rule, at both doors.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createMemoryI18n } from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { recordUnitFields } from '@objectstack/spec/security';

import { SysRecordShare, SysSharingRule, SysSharingRulePass } from './objects/index.js';
import { bindRuleReferenceGuard } from './rule-hooks.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { SharingService } from './sharing-service.js';
import { SharingTranslations } from './translations/index.js';

const ORG = 'org_a';
const ADMIN = {
  userId: 'u_admin', organizationId: ORG, tenantId: ORG, positions: [], permissions: [], systemPermissions: ['manage_sharing'],
} as unknown as ExecutionContext;

const text = { type: 'text' };
const unit = { type: 'lookup', reference: 'sys_business_unit' };
const OBJECTS: Record<string, { fields: Record<string, unknown>; isSystem?: boolean }> = {
  // An application's fields, and one of each kind that is refused.
  contract: {
    fields: {
      stage: text, owning_unit: { ...unit, label: 'Owning unit' }, signing_unit: unit,
      many_units: { ...unit, multiple: true }, reviewer: { type: 'user' },
      owning_company_id: { ...unit, system: true },
    },
  },
  platform_columns: { fields: { stage: text, owning_company_id: { ...unit, system: true } } },
  no_unit: { fields: { stage: text, owner_id: { type: 'user' } } },
  sys_case: { fields: { stage: text, owner_id: { type: 'user' }, unit_id: unit }, isSystem: true },
  // Its records and their grants are not saved in one transaction.
  elsewhere: { fields: { stage: text, unit_id: unit } },
};

const open: SqlDriver[] = [];
afterEach(async () => {
  for (const driver of open.splice(0)) await driver.disconnect().catch(() => undefined);
});

async function boot(storage: 'unit rows' | 'person rows' = 'unit rows') {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  open.push(driver);
  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  for (const [name, { fields, isSystem }] of Object.entries(OBJECTS)) {
    ql.registerObject({ name, label: name, fields, sharingModel: 'private', ...(isSystem ? { isSystem } : {}) } as never);
  }
  for (const object of [SysSharingRule, SysSharingRulePass, SysRecordShare]) ql.registerObject(object as never);
  await driver.initObjects(['sys_sharing_rule', 'sys_sharing_rule_pass', 'sys_record_share', ...Object.keys(OBJECTS)]
    .map((name) => ({ name, fields: (ql as any).getSchema(name).fields })) as never);
  const sharing = new SharingService({ engine: ql as never });
  const rules = new SharingRuleService({ engine: ql as never, sharing });
  if (storage === 'unit rows') {
    // An in-memory database cannot hold two transactions, so no grant is written here: only the verdict is asked.
    (ql as any).canRequireTransaction = (object: string) => object !== 'elsewhere';
    (driver as any).objectLockFor = () => async () => 'not-needed';
    rules.storeUnitRows({ recordUnits: {} as never });
  } else {
    rules.storePersonRows('the test says so');
  }
  bindRuleReferenceGuard(ql as never, sharing, rules);
  let n = 0;
  const rule = (over: Record<string, unknown>) => ({ criteria: { stage: 'won' }, accessLevel: 'read', recipientType: 'field', ...over });
  const saved = (write: Promise<unknown>) => write.then(() => true, (error: Error & { code?: string }) => {
    // Any other failure is this test's own mistake, not a verdict.
    if (!/^VALIDATION_FAILED|business unit|the platform provides/i.test(error.message)) throw error;
    return false;
  });
  return {
    rules,
    list: (language?: string) => {
      const i18n = createMemoryI18n();
      for (const [locale, data] of Object.entries(SharingTranslations)) i18n.loadTranslations(locale, data as never);
      return rules.listShareableObjects(ADMIN, { acceptLanguage: language, i18n: i18n as never });
    },
    /** What `POST /sharing/rules` calls. */
    define: (object: string, recipientId: string, expandAs: string) =>
      saved(rules.defineRule(rule({ name: `r_${++n}`, label: 'r', object, recipientId, expandAs }) as never, ADMIN)),
    /** `POST /data/sys_sharing_rule`, the door the form writes through. */
    insert: (object: string, columns: Record<string, unknown>) =>
      saved(ql.insert('sys_sharing_rule', {
        organization_id: ORG, name: `f_${++n}`, label: 'f', object_name: object, criteria_json: '{"stage":"won"}', access_level: 'read', active: true, ...columns,
      } as never, { context: ADMIN } as never)),
  };
}

type Listed = ReturnType<Awaited<ReturnType<typeof boot>>['list']>;
const of = (list: Listed, name: string) => list.objects.find((object) => object.name === name)!;

describe('the fields a rule may take the business unit from', () => {
  it('are the verdict\'s on each kind of object, with the reason where there is none', async () => {
    const list = (await boot()).list('en');
    expect(list.recordUnits).toEqual({ served: true });
    expect(of(list, 'contract').unitFields).toEqual(['owning_unit', 'signing_unit']);
    expect(of(list, 'contract')).not.toHaveProperty('unitFieldsMissing');
    expect(of(list, 'contract').unitFields).toEqual(recordUnitFields({ name: 'contract', fields: OBJECTS.contract!.fields }));
    for (const [object, sentence] of [
      ['platform_columns', /no field that holds a business unit/],
      ['no_unit', /no field that holds a business unit/],
      ['sys_case', /belongs to the platform/],
      ['elsewhere', /records are stored/],
    ] as const) {
      expect(of(list, object).unitFields, object).toEqual([]);
      expect(of(list, object).unitFieldsMissing!.message, object).toMatch(sentence);
    }
    expect(of(list, 'no_unit').unitFieldsMissing!.remedy).toMatch(/cannot be saved until then/);
    expect(of(list, 'sys_case').unitFieldsMissing).not.toHaveProperty('remedy');
  });

  it('are exactly those a save admits, for each width, at both doors', async () => {
    const t = await boot();
    const list = t.list();
    for (const [object, { fields }] of Object.entries(OBJECTS)) {
      for (const field of Object.keys(fields)) {
        const listed = of(list, object).unitFields!.includes(field);
        for (const width of ['business_unit', 'unit_and_subordinates']) {
          const at = `${object}.${field} ${width}`;
          expect(await t.define(object, field, width), `defineRule ${at}`).toBe(listed);
          expect(await t.insert(object, { recipient_type: 'field', recipient_id: field, recipient_expand_as: width }), `/data ${at}`).toBe(listed);
        }
      }
    }
  });

  it('a rule for a user on the record saves with the width column empty, as the form leaves it', async () => {
    const t = await boot();
    expect(await t.insert('contract', { recipient_type: 'field', recipient_id: 'reviewer', recipient_expand_as: null, within_record_company: false })).toBe(true);
  });
});

describe('where the deployment stores a grant for each person', () => {
  it('no field is listed, the reason is one sentence in the reader\'s language, and both doors refuse', async () => {
    const t = await boot('person rows');
    expect(t.list('en').recordUnits).toEqual({ served: false, because: expect.stringContaining('cannot share with a "Business unit on the record" yet') });
    expect(t.list('zh-CN').recordUnits).toEqual({
      served: false,
      because: '这个环境暂时不能按「记录上的业务单元」共享，因为它的数据库按人保存共享，不按业务单元保存。可以先选一个固定的业务单元。',
    });
    for (const object of t.list().objects) {
      expect(object).not.toHaveProperty('unitFields');
      expect(object).not.toHaveProperty('unitFieldsMissing');
    }
    expect(await t.define('contract', 'owning_unit', 'business_unit')).toBe(false);
    expect(await t.insert('contract', { recipient_type: 'field', recipient_id: 'owning_unit', recipient_expand_as: 'business_unit' })).toBe(false);
  });
});

describe('the language of the reasons', () => {
  it('is the request\'s, in every language the plugin ships', async () => {
    const t = await boot();
    const said = Object.keys(SharingTranslations).map((locale) => of(t.list(locale), 'no_unit').unitFieldsMissing!.message);
    expect(of(t.list('zh-CN'), 'no_unit').unitFieldsMissing).toEqual({
      message: '这个对象没有填业务单元的字段，请先添加一个。', remedy: '添加字段以后，回到这里就能选到它。现在保存不了。',
    });
    expect(new Set(said).size).toBe(said.length);
  });

  it('is English with no i18n service, and with one that throws', async () => {
    const { rules } = await boot();
    const broken = { t: () => { throw new Error('i18n exploded'); }, getDefaultLocale: () => 'zh-CN' };
    for (const i18n of [undefined, broken]) {
      const listed = rules.listShareableObjects(ADMIN, { acceptLanguage: 'zh-CN', i18n: i18n as never });
      expect(of(listed, 'no_unit').unitFieldsMissing!.message).toBe('This object has no field that holds a business unit. Add one first.');
    }
  });
});
