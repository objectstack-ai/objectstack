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
    flags: { type: 'tags', label: 'Flags' },
    locked: { type: 'boolean', label: 'Locked' },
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

describe('#47896 — the fields a cell rule reads', () => {
  const judged = (columns: Record<string, unknown>[], relatedList = 'wms_receipt_line', objects: unknown[] = [LINE]) => validateStackExpressions({
    objects: [{ ...RECEIPT, fieldGroups: [{ key: 'lines', label: 'Lines', relatedList, formColumns: columns }] }, ...objects],
  } as never).map((f) => [f.where, f.severity, f.message]);
  const withRule = (slot: string, source: string, ...more: [string?, unknown[]?]) => judged([{ name: 'shelf', [slot]: source }], ...more);
  const CONSEQUENCE = { readonlyWhen: 'so it never locks the cell.', requiredWhen: 'so it never marks the cell as required.' } as const;

  describe.each(['readonlyWhen', 'requiredWhen'] as const)('%s', (slot) => {
    const at = `object 'wms_receipt' · field group 'lines' · column 'shelf' ${slot}`;
    const says = (read: string, holder: string, tail: string) => [[at, 'error',
      `\`${slot}\` of a grid column reads \`${read}\`, but the ${holder} has no field \`${read.split('.')[1]}\`${tail} ` +
      `The grid cannot evaluate that read, ${CONSEQUENCE[slot]}`]];

    it('refuses a name the line does not have, and one the header does not have', () => {
      expect(withRule(slot, "record.shelff == 'A'")).toEqual(says('record.shelff', "line 'wms_receipt_line'", ': did you mean `shelf`?'));
      expect(withRule(slot, 'record.no_such_field == 1')).toEqual(says('record.no_such_field', "line 'wms_receipt_line'", '.'));
      expect(withRule(slot, 'parent.has_shelve == true')).toEqual(says('parent.has_shelve', "header 'wms_receipt'", ': did you mean `has_shelves`?'));
    });

    it('does not take a field of one record for a field of the other', () => {
      expect(withRule(slot, 'record.has_shelves == true')).toHaveLength(1);
      expect(withRule(slot, "parent.shelf == 'A'")).toHaveLength(1);
    });

    it('refuses it beside a read the grid answers, and under a reference', () => {
      expect(withRule(slot, "record.locked == true || record.shelff == 'A'")).toHaveLength(1);
      expect(withRule(slot, 'record.recipt.status == 1')).toHaveLength(1);
    });

    it('accepts the columns the platform adds to either record', () => {
      expect(withRule(slot, 'record.id != null && record.created_at > daysAgo(3) && parent.created_at > daysAgo(3)')).toEqual([]);
    });

    it('is refused in the group an object extension adds, at the save of the extension too', () => {
      const extension = (source: string) => ({
        extend: 'wms_receipt',
        fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'wms_receipt_line', formColumns: [{ name: 'shelf', [slot]: source }] }],
      });
      const built = (source: string) => validateStackExpressions({ objects: [RECEIPT, LINE], objectExtensions: [extension(source)] } as never)
        .map((f) => [f.where, f.message]);
      const saved = (source: string) => runRuntimeAuthoringRules({
        type: 'object_extension', item: extension(source), context: { objects: [RECEIPT, LINE] },
      }).errors.filter((f) => f.rule === EXPRESSION_INVALID).map((f) => [f.where, f.message]);
      const extAt = `object 'wms_receipt' · objectExtensions[0] · field group 'lines' · column 'shelf' ${slot}`;
      for (const [source, read] of [["record.shelff == 'A'", 'record.shelff'], ['parent.has_shelve == true', 'parent.has_shelve']] as const) {
        const refusal = [[extAt, expect.stringContaining(`reads \`${read}\``)]];
        expect(built(source)).toEqual(refusal);
        expect(saved(source)).toEqual(refusal);
      }
      for (const source of ["record.shelf == 'A'", 'parent.has_shelves == true']) {
        expect(built(source)).toEqual([]);
        expect(saved(source)).toEqual([]);
      }
    });

    it('reads the child of a list named with its reference field', () => {
      expect(withRule(slot, "record.shelff == 'A'", 'wms_receipt_line.receipt')).toHaveLength(1);
      expect(withRule(slot, "record.shelf == 'A'", 'wms_receipt_line.receipt')).toEqual([]);
    });

    it('a line object the stack does not declare: its fields are not judged, the header\'s and the roots are', () => {
      expect(withRule(slot, 'record.anything == 1', 'crm_line', [])).toEqual([]);
      expect(withRule(slot, 'record.anything == 1 && parent.has_shelve', 'crm_line', [])).toHaveLength(1);
      expect(withRule(slot, 'data.anything == 1', 'crm_line', [])).toHaveLength(1);
    });

    it('a condition that gives its own variable the name of a record is not judged for that record', () => {
      expect(withRule(slot, '[{"qty": 1}].exists(record, record.qty == 1)')).toEqual([]);
      expect(withRule(slot, '[{"qty": 1}].exists(record, record.qty == 1) && parent.has_shelve')).toHaveLength(1);
    });
  });

  it('a computed column that is no field: fine in `requiredWhen`, refused in `readonlyWhen`, which is asked of saved lines', () => {
    const computed = { name: 'double', computed: true, expr: 'record.qty * 2' };
    const rule = (slot: string, field = 'double') => ({ name: 'shelf', [slot]: `record.${field} != null` });
    expect(judged([computed, rule('requiredWhen')])).toEqual([]);
    const [[, severity, message] = []] = judged([computed, rule('readonlyWhen')]);
    expect(severity).toBe('error');
    for (const part of ['`record.double`', 'a computed column of the grid that is no field', 'only once someone edits the line', "a field of 'wms_receipt_line'"]) {
      expect(message).toContain(part);
    }
    // The grid writes nothing for a column without `expr`, or one that is not computed.
    expect(judged([{ name: 'double', computed: true }, rule('requiredWhen')])).toHaveLength(1);
    expect(judged([{ name: 'double' }, rule('requiredWhen')])).toHaveLength(1);
    // A computed column over a field of the line is a stored value.
    expect(judged([{ name: 'shelf', computed: true, expr: 'record.qty * 2' }, rule('readonlyWhen', 'shelf')])).toEqual([]);
  });

  it('is refused where an object is saved, too', () => {
    const saved = (source: string) => runRuntimeAuthoringRules({
      type: 'object',
      item: { ...RECEIPT, fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'wms_receipt_line', formColumns: [{ name: 'shelf', readonlyWhen: source }] }] },
      context: { objects: [LINE] },
    }).errors.filter((f) => f.rule === EXPRESSION_INVALID).length;
    expect(saved("record.shelff == 'A'")).toBe(1);
    expect(saved("record.shelf == 'A'")).toBe(0);
  });
});
