// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#43834] A key of a list view's own filter may be `<lookup>.<field>` where a
// related column may, except in a view whose filter another reader sends as it
// is stored: the audit log page, and a page that names it.

import { describe, expect, it } from 'vitest';
import { LIST_VIEW_FIELD_DOTTED, validateListViewFieldRefs } from './validate-list-view-field-refs.js';

const OBJECTS = [
  {
    name: 'crm_deal',
    fields: {
      title: { type: 'text' },
      account: { type: 'lookup', reference: 'crm_account' },
      partners: { type: 'lookup', reference: 'crm_account', multiple: true },
      seller: { type: 'user' },
      closer: { type: 'lookup', reference: 'sys_user' },
      foreign: { type: 'lookup', reference: 'other_package_object' },
    },
  },
  {
    name: 'crm_account',
    fields: {
      industry: { type: 'select' },
      score: { type: 'formula' },
      region: { type: 'lookup', reference: 'crm_region' },
    },
  },
  { name: 'crm_region', fields: { name: { type: 'text' } } },
  { name: 'sys_audit_log', fields: { account: { type: 'lookup', reference: 'crm_account' } } },
];
const INDUSTRY = [{ field: 'account.industry', operator: 'equals', value: 'x' }];
const judge = (patch: Record<string, unknown>, pages: unknown[] = [], object = 'crm_deal', objects: unknown[] = OBJECTS) => validateListViewFieldRefs({
  objects,
  pages,
  views: [{ name: object, object, list: { name: 'all', type: 'grid', data: { provider: 'object', object }, ...patch } }],
});
const onField = (field: string) => judge({ filter: [{ field, operator: 'equals', value: 'x' }] });
const DOTTED_ERROR = expect.objectContaining({ rule: LIST_VIEW_FIELD_DOTTED, severity: 'error', path: 'views[0].list.filter[0].field' });

describe('a filter key on a field of the related record (#43834)', () => {
  it('accepts one single-valued relationship, in this stack or another', () => {
    expect(onField('account.industry')).toEqual([]);
    expect(onField('foreign.industry')).toEqual([]);
  });

  it('refuses every other path once, at the key', () => {
    for (const field of [
      'title.x', 'partners.industry', 'seller.name', 'closer.name',
      'account.region', 'account.region.name', 'account.industri', 'account.', 'account.score',
    ]) {
      expect(onField(field), field).toEqual([DOTTED_ERROR]);
    }
  });

  it('tells the author of a wrong tail what the related object holds, not that no path is served', () => {
    const [wrong] = onField('account.industri');
    expect(wrong.message).toContain('names no field of "crm_account"');
    expect(wrong.message).toContain('Did you mean "industry"');
    expect(wrong.hint).toContain('drop the condition');
    expect(onField('account.score')[0].message).toContain('`formula` field of "crm_account"');
    expect(onField('account.region.name')[0].message).toContain('a list filter follows one');
    expect(onField('partners.industry')[0].hint).toContain('Filter on a column of "crm_deal"');
  });

  it('refuses a related object the data API does not list, naming it and the setting, and leaves the column alone', () => {
    const under = (enable: unknown, patch: Record<string, unknown> = { filter: INDUSTRY }) =>
      judge(patch, [], 'crm_deal', OBJECTS.map((o) => (o.name === 'crm_account' ? { ...o, enable } : o)));
    for (const [enable, setting] of [
      [{ apiEnabled: false, apiMethods: ['list'] }, '`enable.apiEnabled` is false'],
      [{ apiMethods: ['get', 'create'] }, '`enable.apiMethods` lacks `list`'],
      [{ apiMethods: [] }, '`enable.apiMethods` lacks `list`'],
    ] as const) {
      const findings = under(enable);
      expect(findings, setting).toEqual([DOTTED_ERROR]);
      expect(findings[0].message).toContain('"crm_account"');
      expect(findings[0].message).toContain(setting);
      expect(findings[0].hint).toContain('Filter on a column of "crm_deal"');
      expect(under(enable, { columns: ['title', 'account.industry'] })).toEqual([]);
    }
    for (const open of [undefined, {}, { apiEnabled: true }, { apiMethods: ['list'] }]) expect(under(open), JSON.stringify(open)).toEqual([]);
  });

  it('keeps refusing the path in `userFilters`, which the list sends as it is written', () => {
    expect(judge({ userFilters: { element: 'dropdown', fields: [{ field: 'account.industry' }] } }).map((f) => f.rule))
      .toEqual([LIST_VIEW_FIELD_DOTTED]);
    expect(judge({ userFilters: { element: 'tabs', tabs: [{ name: 'tech', filter: INDUSTRY }] } }).map((f) => f.path))
      .toEqual(['views[0].list.userFilters.tabs[0].filter[0].field']);
  });
});

describe('a view whose stored filter another reader sends', () => {
  const BOUND = { object: 'crm_deal', view: 'all' };
  const page = (...components: unknown[]) => [{ name: 'p', type: 'app', regions: [{ name: 'main', components }] }];
  const refusedBy = (reader: string, findings: ReturnType<typeof judge>) => {
    expect(findings).toEqual([DOTTED_ERROR]);
    expect(findings[0].message).toContain(reader);
  };

  it('CONTROL: is no kind of list, a calendar with its subscription link included (#45440)', () => {
    for (const type of ['calendar', 'kanban', 'gallery', 'timeline', 'gantt', 'map', 'tree', 'timesheet']) expect(judge({ filter: INDUSTRY, type }), type).toEqual([]);
  });

  it('judges a calendar as a list: what a grid refuses, and what a page that names it refuses, stays refused (#45440)', () => {
    const calendar = { type: 'calendar', calendar: { startDateField: 'title', titleField: 'title' } };
    const closed = OBJECTS.map((o) => (o.name === 'crm_account' ? { ...o, enable: { apiEnabled: false } } : o));
    for (const [filter, objects] of [[INDUSTRY, closed], [[{ field: 'account.score', operator: 'equals', value: 'x' }], OBJECTS]] as const) {
      const asCalendar = judge({ ...calendar, filter }, [], 'crm_deal', objects);
      expect(asCalendar).toEqual([DOTTED_ERROR]);
      expect(asCalendar).toEqual(judge({ filter }, [], 'crm_deal', objects));
    }
    refusedBy('page "p"', judge({ ...calendar, filter: INDUSTRY }, page({ type: 'object-calendar', dataSource: BOUND })));
    refusedBy('audit log', judge({ type: 'calendar', filter: INDUSTRY }, [], 'sys_audit_log'));
  });

  it('is refused on the audit log, whose page reads the views itself', () => {
    refusedBy('audit log', judge({ filter: INDUSTRY }, [], 'sys_audit_log'));
  });

  it.each([
    ['a block, by the short name', page({ type: 'object-kanban', dataSource: BOUND })],
    ['a block, by the qualified name', page({ type: 'object-kanban', dataSource: { object: 'crm_deal', view: 'crm_deal.all' } })],
    ['the parent of a related list', page({ type: 'record:related_list', properties: { parentDataSource: BOUND } })],
    ['the record of an app page', [{ name: 'p', type: 'app', record: BOUND }]],
    ['a page written as source', [{ name: 'p', kind: 'react', source: '<ObjectKanban dataSource={{ object: "crm_deal", view: \'all\' }} />' }]],
  ])('is refused where a page names it: %s', (_how, pages) => {
    refusedBy('page "p"', judge({ filter: INDUSTRY }, pages));
  });

  it('CONTROL: a `list-view` block serves it, and a page that names another view or object leaves it alone', () => {
    for (const pages of [
      page({ type: 'list-view', dataSource: BOUND }),
      page({ type: 'object-kanban', dataSource: { object: 'crm_deal', view: 'mine' } }),
      page({ type: 'object-kanban', dataSource: { object: 'crm_account', view: 'all' } }),
      [{ name: 'p', kind: 'react', source: '<ListView dataSource={{ object: "crm_deal", view: "all" }} />' }],
    ]) {
      expect(judge({ filter: INDUSTRY }, pages), JSON.stringify(pages)).toEqual([]);
    }
  });
});
