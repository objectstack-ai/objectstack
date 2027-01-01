// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46538] A line grid column's `visibleWhen` reads the header as `parent` and
 * nothing else: what `validateStackExpressions` refuses, on the object that
 * declares the column and on an object extension that adds the group.
 */

import { describe, expect, it } from 'vitest';
import { EXPRESSION_INVALID } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { validateStackExpressions } from './validate-expressions.js';

const RECEIPT = {
  name: 'wms_receipt',
  label: 'Receipt',
  fields: {
    has_shelves: { type: 'boolean', label: 'Has shelves' },
    warehouse: { type: 'lookup', label: 'Warehouse', reference: 'wms_warehouse' },
    status: { type: 'select', label: 'Status', options: [{ label: 'Draft', value: 'draft' }] },
    codes: { type: 'tags', label: 'Codes' },
  },
};
const LINE = {
  name: 'wms_receipt_line',
  label: 'Receipt line',
  fields: {
    receipt: { type: 'master_detail', label: 'Receipt', reference: 'wms_receipt', required: true },
    shelf: { type: 'text', label: 'Shelf' },
  },
};
const group = (visibleWhen: unknown) => ({
  key: 'lines', label: 'Lines', relatedList: 'wms_receipt_line',
  formColumns: [{ name: 'shelf', ...(visibleWhen === undefined ? {} : { visibleWhen }) }],
});
const onObject = (visibleWhen: unknown) =>
  validateStackExpressions({ objects: [{ ...RECEIPT, fieldGroups: [group(visibleWhen)] }, LINE] });
const WHERE = "object 'wms_receipt' · field group 'lines' · column 'shelf' visibleWhen";

describe('#46538 — formColumns[].visibleWhen', () => {
  it.each([
    'parent.has_shelves == true',
    'parent.has_shelves',
    "parent.status != 'draft' && parent.warehouse != null",
    "parent.codes.exists(c, c == 'shelf')",
    'parent.created_at > daysAgo(3)',
    undefined,
  ])('accepts %j', (source) => {
    expect(onObject(source)).toEqual([]);
    expect(onObject(source === undefined ? undefined : { dialect: 'cel', source })).toEqual([]);
  });

  it.each([
    ["record.item != ''", 'reads `record`', 'declare `readonlyWhen` or `requiredWhen` on the column'],
    ["record.item != '' && current_user.id == 'u1'", 'reads `record`', '`parent.<field>`'],
    ['previous.qty > 1', 'reads `previous`', 'asked once for the whole table'],
    ["current_user.id == 'u1'", 'reads `current_user`', 'binds only `parent`'],
    ['has_shelves == true', 'the bare name `has_shelves`', '`parent.<field>`'],
    ['parent.has_shelve == true', '`parent.has_shelve`', 'did you mean `has_shelves`?'],
    ['parent.warehouse.has_shelves == true', '`warehouse` is a lookup field', '`lookupAutofill`'],
  ])('refuses %j', (source, names, remedy) => {
    const found = onObject(source);
    expect(found.map((f) => [f.where, f.severity, f.source])).toEqual([[WHERE, 'error', source]]);
    expect(found[0]!.message).toContain(names);
    expect(found[0]!.message).toContain(remedy);
    expect(found[0]!.message).toContain('it never hides the column');
  });

  it('does not read a name the condition binds itself', () => {
    expect(onObject("[true].exists(item, item == parent.has_shelves)")).toEqual([]);
    expect(onObject('cel.bind(record, parent.has_shelves, record == true)')).toEqual([]);
    expect(onObject('[{"qty": 1}].exists(parent, parent.qty == 1)')).toEqual([]);
    // The header's fields are then not judged at all, so a wrong one passes.
    expect(onObject('[{"qty": 1}].exists(parent, parent.qty == 1) && parent.no_such_field')).toEqual([]);
    expect(onObject("['a'].exists(user, user == 'a') && user.id == 'u1'").map((f) => f.message))
      .toEqual([expect.stringContaining('reads `user`')]);
  });

  it('refuses an unbound read beside one the grid answers', () => {
    expect(onObject("parent.has_shelves == true && current_user.id == 'u1'").map((f) => f.message))
      .toEqual([expect.stringContaining('reads `current_user`')]);
  });

  it('leaves a source that does not parse to the syntax check, reported once', () => {
    const found = onObject('parent.has_shelves ==');
    expect(found).toHaveLength(1);
    expect(found[0]!.where).toBe(WHERE);
  });

  it('judges the group an object extension adds against the object it extends', () => {
    const extension = (visibleWhen: string, target = 'wms_receipt') => validateStackExpressions({
      objects: [RECEIPT, LINE],
      objectExtensions: [{ extend: target, fieldGroups: [group(visibleWhen)] }],
    });
    expect(extension('parent.has_shelves')).toEqual([]);
    const [found] = extension("record.item != ''");
    expect(found!.where).toBe("object 'wms_receipt' · objectExtensions[0] · field group 'lines' · column 'shelf' visibleWhen");
    // A target the stack does not declare: its field names are unknown, its root rule is not.
    expect(extension('parent.anything', 'crm_account')).toEqual([]);
    expect(extension('record.anything', 'crm_account')).toHaveLength(1);
  });

  it('is refused where an object is saved, too', () => {
    const saved = (visibleWhen: string) =>
      runRuntimeAuthoringRules({ type: 'object', item: { ...RECEIPT, fieldGroups: [group(visibleWhen)] }, context: { objects: [LINE] } })
        .errors.filter((f) => f.rule === EXPRESSION_INVALID).map((f) => f.where);
    expect(saved("record.item != ''")).toEqual([WHERE]);
    expect(saved('parent.has_shelves == true')).toEqual([]);
  });
});

describe('#46579 — formColumns[].readonlyWhen and .requiredWhen', () => {
  const withRule = (slot: string, source: string) => validateStackExpressions({
    objects: [{
      ...RECEIPT,
      fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'wms_receipt_line', formColumns: [{ name: 'shelf', [slot]: source }] }],
    }, LINE],
  });

  it.each([
    ['readonlyWhen', "data.shelf != ''", 'reads `data`', 'it never locks the cell'],
    ['readonlyWhen', "previous.shelf != ''", 'reads `previous`', 'it never locks the cell'],
    ['requiredWhen', "current_user.id != ''", 'reads `current_user`', 'it never marks the cell as required'],
    ['requiredWhen', "shelf != ''", 'the bare name `shelf`', 'it never marks the cell as required'],
  ])('refuses %s: %s, and names both roots to write', (slot, source, names, consequence) => {
    const found = withRule(slot, source);
    expect(found.map((f) => [f.where, f.severity, f.source]))
      .toEqual([[`object 'wms_receipt' · field group 'lines' · column 'shelf' ${slot}`, 'error', source]]);
    for (const part of [names, consequence, '`record.<field>`', '`parent.<field>`']) expect(found[0]!.message).toContain(part);
  });

  it.each(['readonlyWhen', 'requiredWhen'])('%s reads the line and the header', (slot) => {
    expect(withRule(slot, "record.shelf != '' && parent.has_shelves == true")).toEqual([]);
  });

  it.each(['readonlyWhen', 'requiredWhen'])('%s: a name the condition binds itself is not a read', (slot) => {
    expect(withRule(slot, "record.flags.exists(item, item == 'fragile')")).toEqual([]);
    expect(withRule(slot, "cel.bind(data, record.shelf, data == 'A' || data == 'B')")).toEqual([]);
    // Outside the part that binds it, the same name is a read again.
    expect(withRule(slot, "record.flags.exists(user, user == 'a') && user.id == 'u1'").map((f) => f.message))
      .toEqual([expect.stringContaining('reads `user`')]);
  });

  it.each(['readonlyWhen', 'requiredWhen'])('%s: refuses an unbound read beside one the grid answers', (slot) => {
    expect(withRule(slot, "record.locked == true || current_user.id == 'u1'").map((f) => f.message))
      .toEqual([expect.stringContaining('reads `current_user`')]);
  });

  it.each(['readonlyWhen', 'requiredWhen'])('leaves a %s that does not parse to the syntax check, reported once', (slot) => {
    expect(withRule(slot, 'record.shelf ==')).toHaveLength(1);
  });
});
