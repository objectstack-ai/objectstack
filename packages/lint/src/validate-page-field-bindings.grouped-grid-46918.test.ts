// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#46918] A `list-view` grid that groups its rows draws tabs and a search box,
// so the server refuses a missing field in either. An ungrouped grid draws
// neither, yet it still reads by the tab it opens on.

import { describe, expect, it } from 'vitest';
import { PAGE_FIELD_UNKNOWN, validatePageFieldBindings } from './validate-page-field-bindings.js';

const judge = (properties: Record<string, unknown>) => validatePageFieldBindings({
  objects: [{ name: 'crm_lead', fields: { name: { type: 'text' }, status: { type: 'text' } } }],
  pages: [{
    name: 'leads', type: 'app',
    regions: [{ name: 'main', components: [{
      type: 'list-view',
      properties: { data: { provider: 'object', object: 'crm_lead' }, columns: ['name'], ...properties },
    }] }],
  }],
}).map((f) => [f.rule, f.severity, f.path.replace('pages[0].regions[0].components[0].properties.', '')]);

const GROUPED = { grouping: { fields: [{ field: 'status' }] } };
const tab = (name: string, field: string, extra: Record<string, unknown> = {}) =>
  ({ name, label: name, ...extra, filter: [{ field, operator: 'equals', value: 'x' }] });
const tabs = (list: unknown[], extra: Record<string, unknown> = { element: 'tabs' }) => ({ userFilters: { ...extra, tabs: list } });
const miss = (severity: 'error' | 'warning', path: string) => [[PAGE_FIELD_UNKNOWN, severity, path]];
const TAB = (index: number) => `userFilters.tabs[${index}].filter[0].field`;

describe('validatePageFieldBindings — the tabs and search of an embedded grid', () => {
  it.each([['grid', { type: 'grid' }], ['left out', {}]])('refuses both in a grouped grid (type %s)', (_label, type) => {
    const grid = { ...type, ...GROUPED };
    // A drawn tab can be clicked, so its place in the row does not matter.
    expect(judge({ ...grid, ...tabs([tab('good', 'status'), tab('bad', 'ghost')]) })).toEqual(miss('error', TAB(1)));
    expect(judge({ ...grid, searchableFields: ['name', 'ghost'] })).toEqual(miss('error', 'searchableFields[1]'));
    expect(judge({ ...grid, ...tabs([tab('good', 'status')]), searchableFields: ['name'] })).toEqual([]);
  });

  it.each(['dropdown', 'toggle', undefined])('warns where a grouped grid draws no tabs (element %s)', (element) => {
    const control = element ? { element } : {};
    expect(judge({ ...GROUPED, ...tabs([tab('bad', 'ghost', { isDefault: true })], control) })).toEqual(miss('warning', TAB(0)));
  });

  it('warns where a grouped grid has its search box turned off', () => {
    expect(judge({ ...GROUPED, userActions: { search: false }, searchableFields: ['ghost'] })).toEqual(miss('warning', 'searchableFields[0]'));
    expect(judge({ ...GROUPED, userActions: { sort: false }, searchableFields: ['ghost'] })).toEqual(miss('error', 'searchableFields[0]'));
  });

  const ONLY_PRESETS = { element: 'tabs', showAllRecords: false };
  it.each<[string, Record<string, unknown>, number, 'error' | 'warning']>([
    ['the default tab', tabs([tab('good', 'status'), tab('bad', 'ghost', { isDefault: true })]), 1, 'error'],
    ['the first tab, with no "All records" tab', tabs([tab('bad', 'ghost'), tab('good', 'status')], ONLY_PRESETS), 0, 'error'],
    ['the first tab, behind "All records"', tabs([tab('bad', 'ghost')]), 0, 'warning'],
    ['the second tab', tabs([tab('good', 'status'), tab('bad', 'ghost')], ONLY_PRESETS), 1, 'warning'],
    ['the first tab, when another is the default', tabs([tab('bad', 'ghost'), tab('good', 'status', { isDefault: true })], ONLY_PRESETS), 0, 'warning'],
    ['a second default tab', tabs([tab('good', 'status', { isDefault: true }), tab('bad', 'ghost', { isDefault: true })]), 1, 'warning'],
    ['the default tab of a dropdown', tabs([tab('bad', 'ghost', { isDefault: true })], { element: 'dropdown' }), 0, 'warning'],
  ])('grades an ungrouped grid by the tab it opens on: %s', (_label, filters, index, severity) => {
    expect(judge(filters)).toEqual(miss(severity, TAB(index)));
    expect(judge({ type: 'grid', ...filters })).toEqual(miss(severity, TAB(index)));
  });

  it('warns on the search fields of an ungrouped grid', () => {
    expect(judge({ searchableFields: ['ghost'] })).toEqual(miss('warning', 'searchableFields[0]'));
  });
});
