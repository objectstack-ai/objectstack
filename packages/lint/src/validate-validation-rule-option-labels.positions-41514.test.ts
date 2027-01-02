// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41514] The positions the option-label rules did not read: an object's own
 * `listViews`, a grid bound by its own `data.object`, an object's
 * `uiReadonlyWhen` read as `parent.F`, and the `sections[]` of an `object-form`
 * and an `object-master-detail-form` block.
 */

import { describe, expect, it } from 'vitest';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { validateValidationRuleOptionLabels } from './validate-validation-rule-option-labels.js';

const choice = (...labels: string[]) => ({ type: 'select', label: 'Status', options: labels.map((label) => ({ label, value: label.toLowerCase() })) });
const object = (name: string, status: unknown, extra: Record<string, unknown> = {}) => ({
  name, label: name, sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' }, status }, ...extra,
});
const LINES = { fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'fx_line' }] };
const ORDER = object('fx_order', choice('Confirmed', 'Draft'), LINES);
const TASK = object('fx_task', choice('Open', 'Done'));
const line = (uiReadonlyWhen: string, fields: Record<string, unknown> = {}) => ({
  name: 'fx_line', label: 'Line', sharingModel: 'controlled_by_parent', uiReadonlyWhen,
  fields: { name: { type: 'text', label: 'Name' }, order: { type: 'master_detail', label: 'Order', reference: 'fx_order', required: true }, ...fields },
});
const cf = (condition: string) => [{ condition, style: { color: 'red' } }];
const page = (type: string, properties: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  name: 'fx_page', label: 'Page', type: 'home', regions: [{ name: 'main', components: [{ type, properties, ...extra }] }],
});
const AT = 'pages[0].regions[0].components[0].properties';
const is = (word: string) => `record.status == '${word}'`;

const found = (stack: Record<string, unknown>) => validateValidationRuleOptionLabels({ objects: [ORDER, TASK], ...stack }).map((f) => [f.rule, f.path]);
const FORMAT = 'conditional-formatting-option-label';
const DISPLAY = 'display-rule-option-label';

describe('#41514 — an object\'s own listViews', () => {
  const PATH = 'objects.fx_order.listViews.all.conditionalFormatting[0].condition';
  const withList = (condition: string, extra: Record<string, unknown> = {}) => ({
    ...ORDER, listViews: { all: { label: 'All', type: 'grid', columns: ['name'], conditionalFormatting: cf(condition), ...extra } },
  });
  const objects = (...args: Parameters<typeof withList>) => found({ objects: [withList(...args), TASK] });

  it('refuses the label, and accepts the value and a literal that is neither', () => {
    expect(objects(is('Confirmed'))).toEqual([[FORMAT, PATH]]);
    expect(objects(is('confirmed'))).toEqual([]);
    expect(objects(is('archived'))).toEqual([]);
  });

  it('reads the object a list view\'s own data.object names, and no list handed rows of its own', () => {
    const data = { provider: 'object', object: 'fx_task' };
    expect(objects(is('Open'), { data })).toEqual([[FORMAT, PATH]]);
    expect(objects(is('Confirmed'), { data })).toEqual([]);
    expect(objects(is('Confirmed'), { data: { provider: 'value', items: [] } })).toEqual([]);
  });

  it('is charged at the object door to the object written, never to a page written beside it', () => {
    const stored = withList(is('Confirmed'));
    const labels = (result: ReturnType<typeof runRuntimeAuthoringRules>) => result.errors.filter((f) => f.rule === FORMAT).map((f) => f.path);
    expect(labels(runRuntimeAuthoringRules({ type: 'object', item: stored, context: { objects: [TASK] } }))).toEqual([PATH]);
    const other = page('object-grid', { objectName: 'fx_order', columns: ['name'] });
    expect(labels(runRuntimeAuthoringRules({ type: 'page', item: other, context: { objects: [stored] } }))).toEqual([]);
  });
});

describe('#41514 — an object-grid bound by its own data.object', () => {
  const grid = (condition: string, binding: Record<string, unknown>, extra?: Record<string, unknown>) =>
    found({ pages: [page('object-grid', { ...binding, columns: ['name'], conditionalFormatting: cf(condition) }, extra)] });
  const data = { provider: 'object', object: 'fx_order' };
  const REFUSED = [[FORMAT, `${AT}.conditionalFormatting[0].condition`]];

  it('refuses the label with no objectName, and accepts the value', () => {
    expect(grid(is('Confirmed'), { data })).toEqual(REFUSED);
    expect(grid(is('confirmed'), { data })).toEqual([]);
  });

  it('reads data.object ahead of objectName and dataSource.object, as the grid does', () => {
    expect(grid(is('Confirmed'), { objectName: 'fx_task', data })).toEqual(REFUSED);
    expect(grid(is('Confirmed'), { data }, { dataSource: { object: 'fx_task' } })).toEqual(REFUSED);
  });

  it('no longer refuses the label of an object the grid does not list', () => {
    expect(grid(is('Open'), { objectName: 'fx_task', data })).toEqual([]);
    expect(grid(is('Open'), { data }, { dataSource: { object: 'fx_task' } })).toEqual([]);
    // Control: without the grid's own binding, the same label is refused.
    expect(grid(is('Open'), { objectName: 'fx_task' })).toEqual(REFUSED);
  });
});

describe('#41514 — an object\'s uiReadonlyWhen read as parent.F', () => {
  const lock = (body: unknown, header: unknown = ORDER) => found({ objects: [header, TASK, body] });

  it('refuses the header\'s label, and accepts its value', () => {
    expect(lock(line("parent.status == 'Confirmed'"))).toEqual([[DISPLAY, 'objects.fx_line.uiReadonlyWhen']]);
    expect(lock(line("parent.status == 'confirmed'"))).toEqual([]);
  });

  it('reads the two roots against their own objects, each once', () => {
    const body = line("record.status == 'Open' || parent.status == 'Open' || parent.status == 'Draft'", { status: choice('Open', 'Done') });
    expect(lock(body)).toHaveLength(2);
  });

  it('is not judged where no line grid binds a header', () => {
    expect(lock(line("parent.status == 'Confirmed'"), object('fx_order', choice('Confirmed')))).toEqual([]);
  });
});

describe.each(['object-form', 'object-master-detail-form'])('#41514 — the sections of an %s block', (type) => {
  const details = type === 'object-form' ? {} : { details: [{ childObject: 'fx_line' }] };
  const form = (sections: unknown[], props: Record<string, unknown> = {}, extra?: Record<string, unknown>) =>
    found({ pages: [page(type, { objectName: 'fx_order', sections, ...details, ...props }, extra)] });
  const at = (...paths: string[]) => paths.map((p) => [DISPLAY, `${AT}.${p}`]);
  const every = (predicate: string) => [{
    label: 'Main', visibleWhen: predicate,
    fields: [
      'name',
      { field: 'name', visibleWhen: predicate },
      { name: 'extra', type: 'text', visibleWhen: predicate, readonlyWhen: predicate, requiredWhen: predicate },
    ],
  }];

  it('refuses the label in a section, a field entry and an inline field, on both roots, and accepts the value', () => {
    const all = at('sections[0].visibleWhen', 'sections[0].fields[1].visibleWhen', 'sections[0].fields[2].visibleWhen', 'sections[0].fields[2].readonlyWhen', 'sections[0].fields[2].requiredWhen');
    expect(form(every(is('Confirmed')))).toEqual(all);
    expect(form(every("previous.status == 'Confirmed'"))).toEqual(all);
    expect(form(every(is('confirmed')))).toEqual([]);
  });

  it('reads dataSource.object ahead of objectName, and nothing with no object', () => {
    const section = [{ visibleWhen: is('Open'), fields: ['name'] }];
    expect(form(section, {}, { dataSource: { object: 'fx_task' } })).toEqual(at('sections[0].visibleWhen'));
    expect(form(section)).toEqual([]);
    expect(form([{ visibleWhen: is('Confirmed'), fields: ['name'] }], { objectName: undefined })).toEqual([]);
  });

  const own = { label: 'Status', type: 'select', options: [{ label: 'Yes', value: 'Confirmed' }] };
  const gated = { field: 'name', visibleWhen: is('Confirmed') };

  it('leaves out a field a section re-declares', () => {
    expect(form([{ fields: [{ name: 'status', ...own }, gated] }])).toEqual([]);
    expect(form([{ fields: [{ field: 'status', options: own.options }, gated] }])).toEqual([]);
    // Control: an entry that only places the field does not re-declare it.
    expect(form([{ fields: [{ field: 'status' }, gated] }])).toEqual(at('sections[0].fields[1].visibleWhen'));
  });

  // The parent half of an `object-master-detail-form` takes no `customFields` and is no wizard.
  if (type !== 'object-form') return;

  it('leaves out a field customFields re-declares, and the other way round', () => {
    expect(form([{ fields: [gated] }], { customFields: [{ name: 'status', ...own }] })).toEqual([]);
    expect(form([{ fields: [{ name: 'status', ...own }] }], { customFields: [{ name: 'extra', type: 'text', visibleWhen: is('Confirmed') }] })).toEqual([]);
  });

  it('leaves out a wizard step\'s own visibleWhen, which the wizard never reads, and keeps its fields\'', () => {
    expect(form(every(is('Confirmed')).slice(0, 1), { formType: 'wizard' })).toHaveLength(4);
    expect(form([{ visibleWhen: is('Confirmed'), fields: ['name'] }], { formType: 'wizard' })).toEqual([]);
  });
});
