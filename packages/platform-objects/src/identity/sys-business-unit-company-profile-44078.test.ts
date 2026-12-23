// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44078] The company profile on `sys_business_unit`: what a document prints
 * about the company that issues it. Pinned: the six fields, all optional, drawn
 * for a unit of kind `company` only, and none of them masked or behind a
 * capability (ruled for the bank account: every internal member reads, only
 * administrators edit, which is the object's own answer).
 *
 * Who reads and who edits, and the first reader (the showcase invoice print
 * page), are pinned over HTTP in
 * `packages/qa/dogfood/test/company-profile-44078.dogfood.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { ExpressionEngine } from '@objectstack/formula';
import { SetupAppTranslations } from '../apps/translations/setup.translation.js';
import { SysBusinessUnit } from './sys-business-unit.object.js';

const PROFILE = {
  legal_name: 'text',
  tax_id: 'text',
  registered_address: 'textarea',
  bank_name: 'text',
  bank_account: 'text',
  logo: 'image',
} as const;

const fields = SysBusinessUnit.fields as Record<string, any>;
const KINDS: string[] = fields.kind.options.map((o: { value: string }) => o.value);

describe('[#44078] sys_business_unit company profile', () => {
  it.each(Object.entries(PROFILE))('%s is an optional %s field with no default', (name, type) => {
    expect(fields[name]?.type).toBe(type);
    expect(fields[name].required).toBe(false);
    expect(fields[name].defaultValue).toBeUndefined();
  });

  it.each(Object.keys(PROFILE))('%s is drawn for a company and for no other kind', (name) => {
    const shown = KINDS.filter((kind) => {
      const answer = ExpressionEngine.evaluate(fields[name].visibleWhen, { record: { kind } });
      expect(answer.ok, `${name} on ${kind}`).toBe(true);
      return answer.ok && answer.value === true;
    });
    expect(shown).toEqual(['company']);
  });

  it.each(Object.keys(PROFILE))('%s is neither masked nor behind a capability', (name) => {
    expect(fields[name].maskingRule).toBeUndefined();
    expect(fields[name].requiredPermissions).toBeUndefined();
    expect(fields[name].hidden).not.toBe(true);
  });

  it('every shipped locale names each field in its own words', () => {
    const labelsOf = (locale: string) => {
      const served = (SetupAppTranslations as any)[locale].objects.sys_business_unit.fields;
      return Object.keys(PROFILE).map((name) => served[name]?.label);
    };
    expect(labelsOf('zh-CN')).toEqual(['公司全称', '税号', '注册地址', '开户银行', '银行账号', 'Logo']);
    const help = (locale: string) => (SetupAppTranslations as any)[locale].objects.sys_business_unit.fields.bank_account.help;
    for (const locale of Object.keys(SetupAppTranslations)) {
      expect(labelsOf(locale).every((l) => typeof l === 'string' && l.length > 0), locale).toBe(true);
      if (locale !== 'en') expect(help(locale), locale).not.toBe(fields.bank_account.description);
    }
  });
});
