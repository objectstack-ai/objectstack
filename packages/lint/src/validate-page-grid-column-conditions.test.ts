// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46579] A line grid column written in a page gets the verdict the same
 * column gets on an object's field group.
 */

import { describe, expect, it } from 'vitest';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { validateStackExpressions } from './validate-expressions.js';
import { PAGE_GRID_COLUMN_CONDITION_INVALID, validatePageGridColumnConditions } from './validate-page-grid-column-conditions.js';

type Rec = Record<string, unknown>;

const RECEIPT = {
  name: 'wms_receipt',
  label: 'Receipt',
  fields: {
    has_shelves: { type: 'boolean', label: 'Has shelves' },
    warehouse: { type: 'lookup', label: 'Warehouse', reference: 'wms_warehouse' },
  },
};
const LINE = {
  name: 'wms_receipt_line',
  label: 'Receipt line',
  fields: {
    receipt: { type: 'master_detail', label: 'Receipt', reference: 'wms_receipt', required: true },
    shelf: { type: 'text', label: 'Shelf' },
    flags: { type: 'tags', label: 'Flags' },
  },
};
const OBJECTS = [RECEIPT, LINE];
const AT = 'pages[0].regions[0].components[0].properties';

const pageWith = (component: Rec, object: string | undefined = 'wms_receipt') => ({
  name: 'receipt_page', label: 'Receipt', type: 'record', object, regions: [{ name: 'main', components: [component] }],
});
const lineItems = (rules: Rec, more: Rec = {}) => ({
  type: 'record:line_items',
  properties: { childObject: 'wms_receipt_line', relationshipField: 'receipt', columns: [{ name: 'shelf', ...rules }], ...more },
});
const masterDetail = (rules: Rec) => ({
  type: 'object-master-detail-form',
  properties: { objectName: 'wms_receipt', details: [{ childObject: 'wms_receipt_line', columns: [{ name: 'shelf', ...rules }] }] },
});
const objectForm = (rules: Rec) => ({
  type: 'object-form',
  properties: { objectName: 'wms_receipt', customFields: [{ name: 'lines', type: 'grid', columns: [{ name: 'shelf', ...rules }] }] },
});
const judge = (component: Rec, object?: string, objects: Rec[] = OBJECTS) =>
  validatePageGridColumnConditions({ objects, pages: [pageWith(component, object)] });

const WRONG = [
  ['visibleWhen', 'record.item != null'],
  ['readonlyWhen', "data.shelf != ''"],
  ['requiredWhen', "current_user.id != ''"],
] as const;
const RIGHT = [
  ['visibleWhen', 'parent.has_shelves == true'],
  ['readonlyWhen', "parent.has_shelves == true && record.shelf != ''"],
  ['requiredWhen', "record.shelf == ''"],
  // A name the condition binds itself is not a read.
  ['visibleWhen', 'cel.bind(record, parent.has_shelves, record == true)'],
  ['readonlyWhen', "record.flags.exists(item, item == 'fragile')"],
  ['requiredWhen', "cel.bind(data, record.shelf, data == 'A')"],
] as const;
const BLOCKS = [
  ['record:line_items', lineItems, `${AT}.columns[0]`, 'record:line_items'],
  ['object-master-detail-form', masterDetail, `${AT}.details[0].columns[0]`, "object-master-detail-form · detail 'wms_receipt_line'"],
] as const;

describe.each(BLOCKS)('#46579 — a column of %s', (_type, block, at, where) => {
  it.each(WRONG)('refuses %s: %s', (slot, source) => {
    expect(judge(block({ [slot]: source }))).toMatchObject([{
      severity: 'error',
      rule: PAGE_GRID_COLUMN_CONDITION_INVALID,
      where: `page "receipt_page" · ${where} · column 'shelf' ${slot}`,
      path: `${at}.${slot}`,
    }]);
  });

  it.each(RIGHT)('accepts %s: %s, as a string and as an envelope', (slot, source) => {
    expect(judge(block({ [slot]: source }))).toEqual([]);
    expect(judge(block({ [slot]: { dialect: 'cel', source } }))).toEqual([]);
  });

  it.each([
    ...WRONG,
    ['visibleWhen', 'parent.has_shelve == true'],
    ['visibleWhen', 'parent.warehouse.code != null'],
    ['visibleWhen', 'parent.has_shelves =='],
    ['readonlyWhen', 'noSuchFunction(record.shelf)'],
    // [#47896] A name the line, or the header, does not have.
    ['readonlyWhen', "record.shelff == 'A'"],
    ['readonlyWhen', 'parent.has_shelve == true'],
    ['requiredWhen', "record.shelff == 'A'"],
    ['requiredWhen', 'parent.has_shelve == true'],
  ] as const)('says of %s: %s what the field group says', (slot, source) => {
    const onGroup = validateStackExpressions({
      objects: [{
        ...RECEIPT,
        fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'wms_receipt_line', formColumns: [{ name: 'shelf', [slot]: source }] }],
      }, LINE],
    }).map((f) => f.message);
    expect(onGroup).toHaveLength(1);
    expect(judge(block({ [slot]: source })).map((f) => f.message)).toEqual(onGroup);
  });
});

describe('#46579 — the header', () => {
  const reads = (field: string) => ({ visibleWhen: `parent.${field} == true` });

  it('is the block\'s `parentObject` before the page\'s object', () => {
    expect(judge(lineItems(reads('has_shelves')), 'wms_receipt_line')).toHaveLength(1);
    expect(judge(lineItems(reads('has_shelves'), { parentObject: 'wms_receipt' }), 'wms_receipt_line')).toEqual([]);
  });

  it('carries the columns the platform adds', () => {
    expect(judge(lineItems({ visibleWhen: 'parent.created_at > daysAgo(3)' }))).toEqual([]);
  });

  it('unknown to the stack: its fields are not judged, the root is', () => {
    expect(judge(lineItems(reads('anything')), 'crm_account')).toEqual([]);
    expect(judge(lineItems({ visibleWhen: 'record.anything == true' }), 'crm_account')).toHaveLength(1);
  });
});

describe.each(BLOCKS)('#47896 — the line of %s', (type, block) => {
  const reads = { readonlyWhen: 'record.anything == true' };

  it('unknown to the stack: its fields are not judged, the header\'s and the roots are', () => {
    const without = (rules: Rec) => judge(block(rules), undefined, [RECEIPT]);
    expect(without(reads)).toEqual([]);
    expect(without({ readonlyWhen: 'parent.anything == true' })).toHaveLength(1);
    expect(without({ readonlyWhen: 'data.anything == true' })).toHaveLength(1);
  });

  it('holds the value of a computed column, for `requiredWhen` alone', () => {
    const withComputed = (rules: Rec) => {
      const page = block(rules) as { properties: Rec & { columns?: Rec[]; details?: { columns: Rec[] }[] } };
      (type === 'record:line_items' ? page.properties.columns! : page.properties.details![0]!.columns).push({ name: 'anything', computed: true, expr: 'record.shelf' });
      return judge(page);
    };
    const required = { requiredWhen: 'record.anything == true' };
    expect(judge(block(required))).toHaveLength(1);
    expect(withComputed(required)).toEqual([]);
    expect(withComputed(reads)).toHaveLength(1);
  });
});

describe('#46579 — where it runs', () => {
  it.each(['validate', 'build', 'lint'] as const)('`os %s` refuses it', (command) => {
    const stack = { objects: OBJECTS, pages: [pageWith(lineItems({ visibleWhen: 'record.item != null' }))] };
    const found = runAuthoringRules(command, { normalized: stack, parsed: stack }).filter((f) => f.rule === PAGE_GRID_COLUMN_CONDITION_INVALID);
    expect(found.map((f) => [f.severity, f.path])).toEqual([['error', `${AT}.columns[0].visibleWhen`]]);
  });

  it('a page save refuses it, and accepts a right one', () => {
    const saved = (rules: Rec) => runRuntimeAuthoringRules({ type: 'page', item: pageWith(lineItems(rules)), context: { objects: OBJECTS } })
      .errors.filter((f) => f.rule === PAGE_GRID_COLUMN_CONDITION_INVALID).length;
    expect(saved({ visibleWhen: 'record.item != null' })).toBe(1);
    expect(saved({ visibleWhen: 'parent.has_shelve == true' })).toBe(1);
    expect(saved({ visibleWhen: 'parent.has_shelves == true' })).toBe(0);
    expect(saved({ readonlyWhen: "record.shelff == 'A'" })).toBe(1);
    expect(saved({ readonlyWhen: "record.shelf == 'A'" })).toBe(0);
  });

  it('a condition over the size limit stays the bounds rule\'s', () => {
    const source = Array.from({ length: 98 }, (_, i) => `parent.has_shelves == ${i % 2 === 0}`).join(' || ');
    expect(judge(lineItems({ visibleWhen: source }))).toEqual([]);
  });

  // The form hands this grid no header, so the sentence would name a spelling that does nothing.
  it.each(WRONG)('a `grid` field of an `object-form` is not judged: %s', (slot, source) => {
    expect(judge(objectForm({ [slot]: source }))).toEqual([]);
  });
});
