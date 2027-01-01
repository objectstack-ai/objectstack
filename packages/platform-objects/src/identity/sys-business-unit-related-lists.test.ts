// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #47385: a business unit's record page opens with its members and the units
 * below it, and its two lists of people are told apart by their titles.
 *
 * Any object may look up a unit, so without a declaration the tabs follow
 * registration order and an app's own records stand before the members.
 */

import { describe, expect, it } from 'vitest';
import { SysBusinessUnit } from './sys-business-unit.object.js';
import { SysBusinessUnitMember } from './sys-business-unit-member.object.js';
import { SysUser } from './sys-user.object.js';

type FieldDef = { type?: string; reference?: string; relatedList?: unknown };
type Entry = { list: string; label?: string; columns?: string[] };

const entries = (SysBusinessUnit.relatedLists ?? []) as unknown[];
const fieldsOf = (object: { fields: unknown }) => object.fields as Record<string, FieldDef>;
const unitLookups = (object: { fields: unknown }) =>
  Object.entries(fieldsOf(object)).filter(([, f]) => f.reference === 'sys_business_unit');

describe("sys_business_unit's relatedLists (#47385)", () => {
  it("names the members, the child units and the users of the unit, then every other list ('*')", () => {
    expect(entries.map((e) => (typeof e === 'string' ? e : (e as Entry).list))).toEqual([
      'sys_business_unit_member',
      'sys_business_unit',
      'sys_user',
      '*',
    ]);
  });

  // A bare object name is one list only while the object has one relationship
  // to the unit; a second one would make the entry ambiguous.
  it.each([
    ['sys_business_unit_member', SysBusinessUnitMember, 'business_unit_id'],
    ['sys_business_unit', SysBusinessUnit, 'parent_business_unit_id'],
    // An ordinary member may read users and not memberships, so this list is
    // the only one that shows them the people of a unit: it must stay derived.
    ['sys_user', SysUser, 'primary_business_unit_id'],
  ])('%s reaches the unit through one lookup, and its columns are its own fields', (name, object, key) => {
    expect(unitLookups(object).map(([field]) => field)).toEqual([key]);
    expect(fieldsOf(object)[key]!.relatedList).not.toBe(false);
    const { columns = [] } = entries.find((e) => (e as Entry).list === name) as Entry;
    expect(columns.length).toBeGreaterThan(0);
    expect(columns.filter((column) => !(column in fieldsOf(object)))).toEqual([]);
  });

  it.each([
    ['sys_business_unit', SysBusinessUnit],
    ['sys_user', SysUser],
  ])("titles %s apart from the object's own name", (name, object) => {
    const { label } = entries.find((e) => (e as Entry).list === name) as Entry;
    expect(label).toBeTruthy();
    expect([object.label, object.pluralLabel]).not.toContain(label);
  });
});
