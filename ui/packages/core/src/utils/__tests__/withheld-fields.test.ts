/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#34901 — the reader of `_withheldFields`, the served object's
 * note of the fields a disabled package withholds from it.
 */
import { describe, it, expect } from 'vitest';
import {
  NO_WITHHELD_FIELDS,
  NO_WITHHELD_NAMES_LEFT_OUT,
  withheldNamesLeftOut,
  omitFilterFieldsNamed,
  readWithheldFieldNames,
  refersToWithheldField,
  viewBindingFieldRefs,
  withheldFieldNamesOfFieldMap,
  withoutWithheldFilterFields,
  withoutWithheldSort,
} from '../withheld-fields';

const marked = () => ({
  name: 'crm_expense',
  fields: { name: { type: 'text' } },
  _withheldFields: { crm_project: { packageId: 'com.example.projects' } },
});

describe('readWithheldFieldNames (objectstack#34901)', () => {
  it('reads the marked names', () => {
    expect([...readWithheldFieldNames(marked())]).toEqual(['crm_project']);
  });

  it('answers the one shared empty set for a definition without the marker, and for non-objects', () => {
    expect(readWithheldFieldNames({ name: 'x', fields: {} })).toBe(NO_WITHHELD_FIELDS);
    expect(readWithheldFieldNames(null)).toBe(NO_WITHHELD_FIELDS);
    expect(readWithheldFieldNames({ name: 'x', _withheldFields: ['crm_project'] })).toBe(NO_WITHHELD_FIELDS);
  });

  it('never withholds a name the definition declares, in either field-map shape', () => {
    const declaredMap = { ...marked(), fields: { crm_project: { type: 'text' } } };
    expect(readWithheldFieldNames(declaredMap)).toBe(NO_WITHHELD_FIELDS);
    const declaredList = { ...marked(), fields: [{ name: 'crm_project', type: 'text' }] };
    expect(readWithheldFieldNames(declaredList)).toBe(NO_WITHHELD_FIELDS);
  });

  it('is answered again beside the field map it was read with', () => {
    const def = marked();
    expect(withheldFieldNamesOfFieldMap(def.fields)).toBe(NO_WITHHELD_FIELDS);
    readWithheldFieldNames(def);
    expect([...withheldFieldNamesOfFieldMap(def.fields)]).toEqual(['crm_project']);
    expect(withheldFieldNamesOfFieldMap({ name: { type: 'text' } }), 'another map knows nothing of it').toBe(NO_WITHHELD_FIELDS);
  });
});

describe('refersToWithheldField (objectstack#34901)', () => {
  const withheld = new Set(['crm_project']);
  it('matches the field and a dotted path that starts at it', () => {
    expect(refersToWithheldField('crm_project', withheld)).toBe(true);
    expect(refersToWithheldField('crm_project.name', withheld)).toBe(true);
  });
  it('does not match another field, a non-string, or anything against the empty set', () => {
    expect(refersToWithheldField('crm_projects', withheld)).toBe(false);
    expect(refersToWithheldField(undefined, withheld)).toBe(false);
    expect(refersToWithheldField('crm_project', NO_WITHHELD_FIELDS)).toBe(false);
  });
});

/**
 * objectstack#34989 — the rules every renderer's own read shares, so a view
 * or page block on a withheld field is not refused `400 INVALID_FIELD` /
 * `INVALID_SORT` while the package that adds the field is off.
 */
describe('withoutWithheldFilterFields (objectstack#34989)', () => {
  const withheld = new Set(['crm_project']);

  it('drops the comparisons on a withheld field, a dotted path included, and names what it dropped', () => {
    const dropped = new Set<string>();
    const out = withoutWithheldFilterFields(
      ['and', ['crm_project', '=', 'p1'], ['amount', '>', 1], ['crm_project.name', 'contains', 'x']],
      withheld,
      dropped,
    );
    expect(out).toEqual(['amount', '>', 1]);
    expect([...dropped]).toEqual(['crm_project']);
  });

  it('lowers an authored rule list or object filter first, then drops', () => {
    expect(JSON.stringify(withoutWithheldFilterFields({ crm_project: 'p1', amount: 3 }, withheld))).not.toContain('crm_project');
    expect(JSON.stringify(withoutWithheldFilterFields({ crm_project: 'p1', amount: 3 }, withheld))).toContain('amount');
    expect(withoutWithheldFilterFields([{ field: 'crm_project', operator: 'equals', value: 'p1' }], withheld)).toBeUndefined();
  });

  it('answers undefined when every comparison was on a withheld field', () => {
    expect(withoutWithheldFilterFields([['crm_project', '=', 'p1']], withheld)).toBeUndefined();
  });

  it('hands the filter back untouched, same identity, when nothing is withheld or nothing names it', () => {
    const filter = { amount: 3 };
    expect(withoutWithheldFilterFields(filter, NO_WITHHELD_FIELDS)).toBe(filter);
    expect(withoutWithheldFilterFields(filter, withheld)).toBe(filter);
    const ast = [['amount', '>', 1]];
    expect(withoutWithheldFilterFields(ast, withheld)).toBe(ast);
    expect(withoutWithheldFilterFields(undefined, withheld)).toBeUndefined();
  });

  it('keeps an or-group whole when its other member survives, and never touches a field that only shares a prefix', () => {
    expect(omitFilterFieldsNamed(['or', ['crm_project', '=', 1], ['crm_projection', '=', 2]], withheld, new Set()))
      .toEqual(['crm_projection', '=', 2]);
  });
});

describe('a comparison of two fields of the record (objectstack#45477)', () => {
  const withheld = new Set(['crm_project_budget']);
  const over = { field: 'amount', operator: 'greater_than', value: { $field: 'crm_project_budget' } };
  const open = { field: 'status', operator: 'equals', value: 'open' };

  it('goes when the field its value names is withheld, and names that field', () => {
    const dropped = new Set<string>();
    expect(withoutWithheldFilterFields([over, open], withheld, dropped)).toEqual([['status', 'equals', 'open']]);
    expect([...dropped]).toEqual(['crm_project_budget']);
  });

  it('stays, with the same identity, while both fields are served', () => {
    const filter = [{ ...over, value: { $field: 'budget' } }, open];
    expect(withoutWithheldFilterFields(filter, withheld)).toBe(filter);
  });
});

describe('withoutWithheldSort (objectstack#34989)', () => {
  const withheld = new Set(['crm_project']);

  it('drops a sort entry on a withheld field and keeps the rest in order', () => {
    expect(withoutWithheldSort([{ field: 'crm_project', order: 'asc' }, { field: 'name', order: 'desc' }], withheld))
      .toEqual([{ field: 'name', order: 'desc' }]);
  });

  it('hands the sort back untouched when nothing is left out, or when it is not an entry list', () => {
    const sort = [{ field: 'name', order: 'asc' as const }];
    expect(withoutWithheldSort(sort, withheld)).toBe(sort);
    expect(withoutWithheldSort(sort, NO_WITHHELD_FIELDS)).toBe(sort);
    expect(withoutWithheldSort(undefined, withheld)).toBeUndefined();
  });
});

describe('viewBindingFieldRefs (objectstack#34989)', () => {
  it('reads every …Field value and every …Fields / columns list entry, across blocks', () => {
    expect(viewBindingFieldRefs(
      { groupByField: 'crm_project', summarizeField: 'amount', hideEmptyFields: true, columns: ['name'] },
      { startDateField: 'spent_on', tooltipFields: ['crm_project', 3], scale: 'week' },
      undefined,
      ['not', 'a', 'block'],
    )).toEqual(['crm_project', 'amount', 'name', 'spent_on', 'crm_project']);
  });
});

describe('withheldNamesLeftOut (objectstack#40991)', () => {
  const withheld = new Set(['crm_project', 'crm_phase']);

  it('names the roots of the dropped comparisons, sort entries and refs, once each, in first-seen order', () => {
    expect(withheldNamesLeftOut(withheld, {
      filter: ['and', ['crm_phase.name', '=', 'x'], ['amount', '>', 1], ['crm_project', '=', 'p1']],
      sort: [{ field: 'crm_project', order: 'asc' }, { field: 'name', order: 'desc' }],
      refs: ['crm_phase', 'status', undefined],
    })).toEqual(['crm_phase', 'crm_project']);
  });

  it('agrees with what withoutWithheldFilterFields and withoutWithheldSort leave out', () => {
    expect(withheldNamesLeftOut(withheld, { sort: [{ field: 'crm_phase', order: 'asc' }] })).toEqual(['crm_phase']);
    expect(withheldNamesLeftOut(withheld, { filter: [['crm_project', '=', 'p1'], ['amount', '>', 1]] })).toEqual(['crm_project']);
  });

  it('is the one shared empty list when nothing is withheld or nothing names a withheld field', () => {
    expect(withheldNamesLeftOut(NO_WITHHELD_FIELDS, { filter: [['crm_project', '=', 'p1']] })).toBe(NO_WITHHELD_NAMES_LEFT_OUT);
    expect(withheldNamesLeftOut(withheld, { filter: [['amount', '>', 1]], sort: [{ field: 'name' }], refs: ['status'] })).toBe(NO_WITHHELD_NAMES_LEFT_OUT);
    expect(withheldNamesLeftOut(withheld, {})).toBe(NO_WITHHELD_NAMES_LEFT_OUT);
  });
});
