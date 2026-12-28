// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The Business Unit page says what a unit does: a sharing rule naming a unit (or
// a unit and the units under it), whose access follows membership in and out,
// and a permission set whose read access is scoped by unit (`readScope: 'unit'`
// and the other hierarchy scopes). It used to say units are "used to scope data
// and reports" (#30210 row 1), and later that the read scope needs the
// enterprise edition; record sharing applies it on every edition (ADR-0057).
//
// The unit's `timezone` help used to say date boundaries are computed in it.
// Nothing reads the column (the same reading as `sys_organization.timezone`,
// pinned in `sys-organization-name-timezone-help.test.ts`), so the help says
// which setting is in effect instead.
import { describe, expect, it } from 'vitest';
import { SysBusinessUnit } from './sys-business-unit.object.js';
import { zhCNObjects } from '../apps/translations/zh-CN.objects.generated.js';

const zhUnit = () =>
  (zhCNObjects as unknown as Record<string, { description?: string; fields?: Record<string, { help?: string }> }>)
    .sys_business_unit;

describe('sys_business_unit: the page says what a unit does (#30210)', () => {
  it('names sharing rules and the unit read scope as what a unit drives, and no edition', () => {
    const d = SysBusinessUnit.description ?? '';
    expect(d).toMatch(/[Ss]haring rules/);
    expect(d).toMatch(/read scope 'unit'/);
    expect(d).not.toMatch(/enterprise/i);
    expect(d).not.toMatch(/used to scope data and reports/);
  });

  it('the zh-CN page text says the same, not the old scoping claim', () => {
    const d = zhUnit()?.description ?? '';
    expect(d).toMatch(/共享规则/);
    expect(d).toMatch(/读取范围「unit」/);
    expect(d).not.toMatch(/企业版/);
    expect(d).not.toMatch(/划定数据和报表的范围/);
  });

  it('the zh-CN timezone help no longer says date boundaries are computed in it', () => {
    const help = zhUnit()?.fields?.timezone?.help ?? '';
    expect(help).toMatch(/不会改变任何日期计算/);
    expect(help).not.toMatch(/计算日期边界所用/);
  });

  it("the timezone help says it changes no date calculation and that Localization's Default timezone wins", () => {
    const help = (SysBusinessUnit.fields as Record<string, { description?: string }>).timezone.description ?? '';
    expect(help).toMatch(/does not change any date calculation/);
    expect(help).toContain('Setup → Company Settings → Language & Region → Default timezone');
    expect(help).not.toMatch(/are computed in/);
  });
});
