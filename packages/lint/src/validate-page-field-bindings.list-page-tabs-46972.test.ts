// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#46972] A list page draws `userFilters.tabs` only for `element: 'tabs'`. A
// wrong field in the filter of a tab it does not draw is never sent to the
// server, so it warns; in a drawn tab it stays the error it was.

import { describe, expect, it } from 'vitest';
import { PAGE_FIELD_UNKNOWN, validatePageFieldBindings } from './validate-page-field-bindings.js';

const TAB_FIELD = 'pages[0].interfaceConfig.userFilters.tabs[0].filter[0]';

/** The findings of a list page whose one tab filters by `rule`. */
const judge = (control: Record<string, unknown>, rule: Record<string, unknown>) => validatePageFieldBindings({
  objects: [{ name: 'crm_lead', fields: { name: { type: 'text' }, status: { type: 'text' } } }],
  pages: [{
    name: 'leads', type: 'list', object: 'crm_lead',
    interfaceConfig: {
      source: 'crm_lead',
      columns: ['name'],
      userFilters: { ...control, tabs: [{ name: 'open', label: 'Open', filter: [rule] }] },
    },
  }],
}).map((f) => [f.rule, f.severity, f.path]);

const is = (field: string) => ({ field, operator: 'equals', value: 'x' });

describe('validatePageFieldBindings — the tab filter of a list page', () => {
  it.each([
    ['tabs', { element: 'tabs' }, 'error'],
    ['dropdown', { element: 'dropdown' }, 'warning'],
    ['toggle', { element: 'toggle' }, 'warning'],
    ['left out', {}, 'warning'],
  ] as const)('grades a missing field by whether the tabs are drawn: element %s', (_label, control, severity) => {
    expect(judge(control, is('ghost'))).toEqual([[PAGE_FIELD_UNKNOWN, severity, `${TAB_FIELD}.field`]]);
    expect(judge(control, { or: [is('status'), is('ghost')] }))
      .toEqual([[PAGE_FIELD_UNKNOWN, severity, `${TAB_FIELD}.or[1].field`]]);
    expect(judge(control, is('status'))).toEqual([]);
  });
});
