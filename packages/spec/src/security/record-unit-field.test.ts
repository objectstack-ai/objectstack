// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [ADR-0172 D4] The verdict clause by clause, over each document a door hands it. */

import { describe, expect, it } from 'vitest';

import { OWNING_COMPANY_FIELD_DEF, isWithdrawnOwningBusinessUnitColumn } from '../data/injected-system-column-provenance';
import { SystemFieldName } from '../system/constants/system-names';
import { judgeRecordUnitField, recordUnitFields } from './record-unit-field';

const UNIT = { type: 'lookup', reference: 'sys_business_unit', label: 'Region' };

const invoice = (fields: Record<string, unknown>, rest: Record<string, unknown> = {}) =>
  ({ name: 'invoice', label: 'Invoice', fields: { title: { type: 'text' }, ...fields }, ...rest });

const reasonOf = (object: unknown, field: string): string => {
  const verdict = judgeRecordUnitField(object, field);
  return verdict.accepted ? 'accepted' : verdict.reason;
};

/** `owning_business_unit_id` as releases 17.0.0 to 19.0.0 added and stored it. */
const WITHDRAWN_UNIT_COLUMN = {
  type: 'lookup',
  reference: 'sys_business_unit',
  label: 'Owning Business Unit',
  required: false,
  hidden: true,
  readonly: true,
  system: true,
  description: 'Record-level business-unit ownership (ADR-0117 D1). Server-stamped scope anchor; '
    + 'NULL until the stamping middleware lands.',
};

/** `owning_company_id` as a release before the delete rule and the present text stored it. */
const { deleteBehavior: _rule, description: _text, ...companyRest } = OWNING_COMPANY_FIELD_DEF;
const EARLIER_COMPANY_COLUMN = { ...companyRest, label: '所属公司', description: 'An earlier text.' };

describe('a field the application declares', () => {
  it.each([
    ['a lookup', UNIT],
    ['a master-detail', { ...UNIT, type: 'master_detail' }],
    ['a stored expression', { ...UNIT, expression: 'record.region' }],
    ['`multiple: false`', { ...UNIT, multiple: false }],
    ['the mark `system`, under a name of its own', { ...UNIT, system: true }],
  ])('is accepted: %s', (_name, def) => {
    expect(judgeRecordUnitField(invoice({ region: def }), 'region')).toEqual({ accepted: true });
  });

  it.each([
    ['a text', { type: 'text' }],
    ['a user', { type: 'user' }],
    ['a lookup to another object', { ...UNIT, reference: 'sys_user' }],
    ['more than one unit', { ...UNIT, multiple: true }],
  ])('is refused where it does not hold one unit: %s', (_name, def) => {
    expect(reasonOf(invoice({ region: def }), 'region')).toBe('not-one-unit');
  });

  it('is read off the array shape as off the record shape', () => {
    const listed = { name: 'invoice', fields: [{ name: 'title', type: 'text' }, { name: 'region', ...UNIT }] };
    expect(judgeRecordUnitField(listed, 'region')).toEqual({ accepted: true });
    expect(recordUnitFields(listed)).toEqual(['region']);
  });

  it.each([
    ['no such field', invoice({}), 'region', 'no-such-field'],
    ['a prototype name', invoice({}), 'constructor', 'unreadable'],
    ['a field with no definition', invoice({ region: 'lookup' }), 'region', 'unreadable'],
    ['no object', undefined, 'region', 'unreadable'],
    ['an object with no fields', { name: 'invoice' }, 'region', 'no-such-field'],
  ])('is refused where nothing can be read: %s', (_name, object, field, reason) => {
    expect(reasonOf(object, field)).toBe(reason);
  });
});

describe('a platform object', () => {
  it.each([
    ['one named `sys_`', { name: 'sys_user', fields: { primary_business_unit_id: UNIT } }, 'primary_business_unit_id'],
    ['the parent link of the units', { name: 'sys_business_unit', fields: { parent_business_unit_id: UNIT } }, 'parent_business_unit_id'],
    ['a field an application adds to one', { name: 'sys_user', fields: { region__c: UNIT } }, 'region__c'],
    ["an application's object marked `isSystem`", invoice({ region: UNIT }, { isSystem: true }), 'region'],
  ])('takes no rule of this kind: %s', (_name, object, field) => {
    expect(reasonOf(object, field)).toBe('platform-object');
    expect(recordUnitFields(object)).toEqual([]);
  });

  it('is not told by `managedBy`, which an application sets on objects of its own', () => {
    expect(reasonOf(invoice({ region: UNIT }, { managedBy: 'synced' }), 'region')).toBe('accepted');
  });
});

describe("the platform's two columns", () => {
  it.each([
    ['as registered', { ...OWNING_COMPANY_FIELD_DEF }],
    ['as an earlier release stored it', EARLIER_COMPANY_COLUMN],
    ["replaced by an application's own field, which the parse refuses there", UNIT],
  ])('owning_company_id is refused where the platform adds it: %s', (_name, def) => {
    expect(reasonOf(invoice({ owning_company_id: def }), 'owning_company_id')).toBe('platform-column');
  });

  it('owning_company_id is refused where the plan gives it and the document does not declare it', () => {
    const verdict = judgeRecordUnitField(invoice({}), 'owning_company_id');
    expect(verdict).toMatchObject({ accepted: false, reason: 'platform-column' });
  });

  it.each([
    ['an object with no person as owner', { ownership: 'none' }],
    ['a managed table', { managedBy: 'synced' }],
  ])("owning_company_id is the application's own on %s, unless it carries the mark", (_name, rest) => {
    expect(reasonOf(invoice({ owning_company_id: UNIT }, rest), 'owning_company_id')).toBe('accepted');
    expect(reasonOf(invoice({ owning_company_id: EARLIER_COMPANY_COLUMN }, rest), 'owning_company_id')).toBe('platform-column');
    expect(reasonOf(invoice({}, rest), 'owning_company_id')).toBe('no-such-field');
  });

  it('owning_business_unit_id is refused as earlier releases stored it, whatever became of its other keys', () => {
    expect(isWithdrawnOwningBusinessUnitColumn(WITHDRAWN_UNIT_COLUMN)).toBe(true);
    const { description: _description, ...undescribed } = WITHDRAWN_UNIT_COLUMN;
    for (const def of [
      WITHDRAWN_UNIT_COLUMN,
      undescribed,
      { ...WITHDRAWN_UNIT_COLUMN, label: '所属业务单元', deleteBehavior: 'restrict' },
      { ...UNIT, type: 'master_detail', system: true },
      { ...UNIT, system: 'yes' },
    ]) {
      expect(reasonOf(invoice({ owning_business_unit_id: def }), 'owning_business_unit_id')).toBe('platform-column');
      expect(recordUnitFields(invoice({ owning_business_unit_id: def, region: UNIT }))).toEqual(['region']);
    }
  });

  it("owning_business_unit_id is accepted as an application's own field", () => {
    for (const def of [UNIT, { ...UNIT, system: false }]) {
      expect(reasonOf(invoice({ owning_business_unit_id: def }), 'owning_business_unit_id')).toBe('accepted');
    }
  });

  // The verdict is only as good as this list: a name that left it would be read as the application's.
  it('the two names stay in the list of names the platform keeps', () => {
    expect(Object.values(SystemFieldName)).toEqual(expect.arrayContaining(['owning_business_unit_id', 'owning_company_id']));
  });
});

describe('each refusal says in one sentence which column and why', () => {
  it.each([
    [invoice({}), 'owning_company_id', /^Field 'owning_company_id' of object 'invoice' is a column the platform provides/],
    [invoice({ owning_business_unit_id: WITHDRAWN_UNIT_COLUMN }), 'owning_business_unit_id', /is marked `system: true` under a name the platform keeps/],
    [{ name: 'sys_user', fields: { u: UNIT } }, 'u', /because the object is a platform object/],
    [invoice({ region: { type: 'text' } }), 'region', /does not hold one business unit/],
    [invoice({}), 'region', /^Field 'region' of object 'invoice' does not exist\.$/],
  ])('%#', (object, field, sentence) => {
    const verdict = judgeRecordUnitField(object, field);
    expect(verdict.accepted).toBe(false);
    if (!verdict.accepted) expect(verdict.message).toMatch(sentence);
  });
});
