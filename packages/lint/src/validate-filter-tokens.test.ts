// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { PageSchema } from '@objectstack/spec/ui';

import { CONTEXT_TOKENS, PERIOD_KEY_TOKENS } from '@objectstack/spec/data';

import { walkAuthoredFilters } from './filter-walk';
import { explainRule } from './rule-explanations';
import {
  validateFilterTokens as validateFilterTokensUnrecorded,
  FILTER_TOKEN_UNKNOWN,
} from './validate-filter-tokens';

// [#22161] Slice 21: every finding this file fires is recorded, and the block at
// the foot of the file holds each recorded `fix:` line to one line of at most
// 200 characters.
const fired: Array<{ rule: string; hint: string }> = [];
const validateFilterTokens: typeof validateFilterTokensUnrecorded = (...args) => {
  const findings = validateFilterTokensUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

describe('validateFilterTokens', () => {
  it('returns nothing for an empty / absent stack', () => {
    expect(validateFilterTokens(undefined)).toEqual([]);
    expect(validateFilterTokens(null)).toEqual([]);
    expect(validateFilterTokens({})).toEqual([]);
  });

  // The exact shape from issue #3574: a metric widget whose owner clause never
  // resolved, so the widget rendered 0 and nobody noticed.
  it('catches {current_user} in a dashboard widget filter and names the widget', () => {
    const findings = validateFilterTokens({
      dashboards: [
        {
          name: 'service_dashboard',
          widgets: [
            {
              id: 'my_open_cases',
              type: 'metric',
              dataset: 'case_metrics',
              filter: { owner: '{current_user}', status: 'open' },
            },
          ],
        },
      ],
    });

    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(FILTER_TOKEN_UNKNOWN);
    expect(findings[0].where).toBe('dashboard "service_dashboard" · widget "my_open_cases"');
    expect(findings[0].path).toBe('dashboards[0].widgets[0].filter.owner');
    expect(findings[0].hint).toContain('{current_user_id}');
  });

  // [#24293] The message states the runtime's answer: the data engine refuses a
  // query carrying the value (`UnknownFilterTokenError` in `@objectstack/core`,
  // `FILTER_TOKEN_UNKNOWN` / 400). Held as that code, the named subject, not as
  // the prose around it.
  it('names the code the data engine refuses the query with, near miss or not', () => {
    const findings = validateFilterTokens({
      dashboards: [{ name: 'd', widgets: [{ id: 'w', filter: { a: '{current_user}', b: '{whoever_is_watching}' } }] }],
    });
    expect(findings.map((f) => f.path)).toEqual(['dashboards[0].widgets[0].filter.a', 'dashboards[0].widgets[0].filter.b']);
    for (const f of findings) expect(f.message, f.path).toContain('`FILTER_TOKEN_UNKNOWN`');
  });

  it('accepts the correct spelling alongside date macros', () => {
    expect(
      validateFilterTokens({
        dashboards: [
          {
            name: 'd',
            widgets: [
              {
                id: 'w',
                filter: {
                  owner_id: '{current_user_id}',
                  org: '{current_org_id}',
                  created_at: { $gte: '{week_start}' },
                  closed_at: { $lte: '${30_days_ago}' },
                  status: 'open',
                },
              },
            ],
          },
        ],
      }),
    ).toEqual([]);
  });

  // Both platform filter shapes must be walked. A resolver that handled only
  // the array shape is what caused #3574 in the first place.
  it('walks the array/triple list-view shape as well as the object shape', () => {
    const findings = validateFilterTokens({
      objects: [
        {
          name: 'crm_lead',
          listViews: {
            my_leads: {
              filter: [{ field: 'owner', operator: 'equals', value: '{current_user}' }],
            },
            my_other: { filter: [['owner', '=', '{user_id}']] },
          },
        },
      ],
    });

    expect(findings).toHaveLength(2);
    expect(findings.map((f) => f.path).sort()).toEqual([
      'objects[0].listViews.my_leads.filter[0].value',
      'objects[0].listViews.my_other.filter[0][2]',
    ]);
    for (const f of findings) expect(f.hint).toContain('{current_user_id}');
  });

  it('reaches nested $and / $or branches', () => {
    const findings = validateFilterTokens({
      dashboards: [
        {
          name: 'd',
          widgets: [
            {
              id: 'w',
              filter: {
                $and: [{ status: 'open' }, { $or: [{ owner: '{me}' }, { owner: '{current_user_id}' }] }],
              },
            },
          ],
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('dashboards[0].widgets[0].filter.$and[1].$or[0].owner');
  });

  it('covers reports, datasets and SDUI page components', () => {
    const findings = validateFilterTokens({
      reports: [{ name: 'r', runtimeFilter: { owner: '{current_user}' } }],
      datasets: [{ name: 'ds', filter: { org: '{org_id}' } }],
      pages: [
        {
          name: 'p',
          regions: [
            {
              components: [
                { type: 'object-grid', properties: { filters: [['owner_id', '=', '{current_user}']] } },
              ],
            },
          ],
        },
      ],
    });
    expect(findings.map((f) => f.where).sort()).toEqual([
      'dataset "ds"',
      'page "p"',
      'report "r"',
    ]);
  });

  // [#25808] The `{ $now: true, addDays }` anchor is an OBJECT comparand, not
  // a placeholder string: the walk reads its values (a boolean, a number, a
  // nested `{ $field }`) and finds no token in them — a dataset filter carrying
  // it is clean, beside the macros it can sit next to.
  it('leaves a now-anchored comparand alone — it is not a placeholder', () => {
    const findings = validateFilterTokens({
      datasets: [{
        name: 'overdue',
        filter: { opened_at: { $lt: { $now: true, addDays: { $field: 'sla_days' } } }, owner: '{current_user_id}' },
        measures: [{ name: 'n', aggregate: 'count', filter: { closed_on: { $gte: { $now: true, addDays: -30 } } } }],
      }],
    });
    expect(findings).toEqual([]);
  });

  // Navigation resolves an extra vocabulary (AppContextSelector ids). Filters
  // do not, so the rule must not wander into `params` / `recordId`.
  it('ignores nav params and recordId, which resolve context-selector ids', () => {
    expect(
      validateFilterTokens({
        apps: [
          {
            name: 'app',
            navigation: [
              { id: 'n1', type: 'object', recordId: '{current_user_id}' },
              { id: 'n2', type: 'component', params: { package: '{active_package}' } },
            ],
          },
        ],
      }),
    ).toEqual([]);
  });

  it('flags an unresolvable token in a nav item filters map', () => {
    const findings = validateFilterTokens({
      apps: [
        {
          name: 'app',
          navigation: [{ id: 'n', type: 'object', filters: { owner_id: '{current_user}' } }],
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('apps[0].navigation[0].filters.owner_id');
  });

  it('leaves ordinary values and partial braces alone', () => {
    expect(
      validateFilterTokens({
        dashboards: [
          {
            name: 'd',
            widgets: [
              {
                id: 'w',
                title: '{not_a_filter}',
                filter: { name: 'Acme {Corp}', count: 3, active: true, tags: ['a', 'b'] },
              },
            ],
          },
        ],
      }),
    ).toEqual([]);
  });

  // [#19791] A list page's `interfaceConfig.filterBy` and a lookup field's
  // `lookupFilters` reach the engine's `where` verbatim, where the same two
  // placeholder vocabularies resolve.
  it('reaches a page filterBy and a lookup field lookupFilters', () => {
    const findings = validateFilterTokens({
      objects: [{
        name: 'invoice',
        fields: {
          account: {
            type: 'lookup',
            reference: 'account',
            lookupFilters: [
              { field: 'owner', operator: 'eq', value: '{current_user}' },
              { field: 'owner', operator: 'ne', value: '{current_user_id}' },
            ],
          },
        },
      }],
      pages: [{
        name: 'deals',
        type: 'list',
        interfaceConfig: {
          source: 'deal',
          filterBy: [
            { field: 'owner', operator: 'equals', value: '{user_id}' },
            { field: 'created_at', operator: 'greater_than', value: '{30_days_ago}' },
          ],
        },
      }],
    });
    expect(findings.map((f) => f.path).sort()).toEqual([
      'objects[0].fields.account.lookupFilters[0].value',
      'pages[0].interfaceConfig.filterBy[0].value',
    ]);
    for (const f of findings) expect(f.rule).toBe(FILTER_TOKEN_UNKNOWN);
  });

  it('survives a cyclic metadata graph', () => {
    const dash: Record<string, unknown> = { name: 'd', widgets: [] };
    dash.self = dash;
    expect(() => validateFilterTokens({ dashboards: [dash] })).not.toThrow();
  });
});

/**
 * `{record_id}` — the record-context token. It resolves only where a record is
 * in context, which on the surfaces this rule walks means a component on a
 * `type: 'record'` page. Everywhere else it is refused by name, with the reason
 * ("no record in context on this surface"), not the unknown-token message.
 */
describe('validateFilterTokens — {record_id}', () => {
  const NO_RECORD = 'no record in context on this surface';

  function recordPage(type: string | undefined, filter: unknown): Record<string, unknown> {
    return {
      name: 'person_page',
      label: 'Person',
      ...(type === undefined ? {} : { type }),
      object: 'person',
      regions: [
        {
          name: 'main',
          components: [
            { type: 'element:number', dataSource: { object: 'task', filter }, properties: { aggregate: 'count' } },
          ],
        },
      ],
    };
  }

  function expectRefusal(
    findings: ReturnType<typeof validateFilterTokens>,
    path: string,
    where: string,
  ): void {
    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f.severity).toBe('error');
    expect(f.rule).toBe(FILTER_TOKEN_UNKNOWN);
    expect(f.path).toBe(path);
    expect(f.where).toBe(where);
    expect(f.message).toContain('{record_id}');
    expect(f.message).toContain(NO_RECORD);
    // The reason, not the unknown-token wording.
    expect(f.message).not.toContain('is not a resolvable placeholder');
  }

  it('accepts it on a component of a record page, in every filter shape', () => {
    expect(validateFilterTokens({ pages: [recordPage('record', { assignee: '{record_id}', status: 'open' })] })).toEqual([]);
    expect(validateFilterTokens({ pages: [recordPage('record', [['assignee', '=', '${record_id}']])] })).toEqual([]);
    expect(
      validateFilterTokens({
        pages: [recordPage('record', [{ field: 'assignee', operator: 'equals', value: '{record_id}' }])],
      }),
    ).toEqual([]);
  });

  it('accepts it beside the session tokens and date macros on the same record page', () => {
    expect(
      validateFilterTokens({
        pages: [recordPage('record', {
          $and: [{ assignee: '{record_id}' }, { owner: '{current_user_id}' }, { due: { $lt: '{today}' } }],
        })],
      }),
    ).toEqual([]);
  });

  it('accepts it in a slot of a slotted record page', () => {
    expect(
      validateFilterTokens({
        pages: [{
          name: 'p', label: 'P', type: 'record', kind: 'slotted', object: 'person',
          slots: { main: { type: 'record:related_list', properties: { filter: { assignee: '{record_id}' } } } },
        }],
      }),
    ).toEqual([]);
  });

  it('an untyped page is judged as the schema default, a record page', () => {
    // The rule runs on the parsed stack, where `PageSchema` has filled `type`.
    // This holds the rule's reading of an absent `type` equal to that default.
    const parsed = PageSchema.parse({
      name: 'person_page', label: 'Person',
      regions: [{ name: 'main', components: [{ type: 'record:details' }] }],
    });
    expect(parsed.type).toBe('record');
    expect(validateFilterTokens({ pages: [recordPage(undefined, { assignee: '{record_id}' })] })).toEqual([]);
  });

  it.each(['home', 'app', 'utility', 'list'])('refuses it on a %s page', (type) => {
    expectRefusal(
      validateFilterTokens({ pages: [recordPage(type, { assignee: '{record_id}' })] }),
      'pages[0].regions[0].components[0].dataSource.filter.assignee',
      'page "person_page"',
    );
  });

  it('refuses it in a list page base filter (interfaceConfig.filterBy)', () => {
    expectRefusal(
      validateFilterTokens({
        pages: [{
          name: 'tasks', type: 'list',
          interfaceConfig: { source: 'task', filterBy: [{ field: 'assignee', operator: 'equals', value: '{record_id}' }] },
        }],
      }),
      'pages[0].interfaceConfig.filterBy[0].value',
      'page "tasks"',
    );
  });

  it('refuses it on a list view (top-level view)', () => {
    expectRefusal(
      validateFilterTokens({ views: [{ name: 'my_tasks', filter: [{ field: 'assignee', operator: 'equals', value: '{record_id}' }] }] }),
      'views[0].filter[0].value',
      'view "my_tasks"',
    );
  });

  it("refuses it on an object's list view", () => {
    expectRefusal(
      validateFilterTokens({
        objects: [{ name: 'task', listViews: { mine: { filter: [['assignee', '=', '{record_id}']] } } }],
      }),
      'objects[0].listViews.mine.filter[0][2]',
      'object "task"',
    );
  });

  it('refuses it on a dashboard widget', () => {
    expectRefusal(
      validateFilterTokens({
        dashboards: [{ name: 'ops', widgets: [{ id: 'open_tasks', type: 'metric', filter: { assignee: '{record_id}' } }] }],
      }),
      'dashboards[0].widgets[0].filter.assignee',
      'dashboard "ops" · widget "open_tasks"',
    );
  });

  it('refuses it on a report', () => {
    expectRefusal(
      validateFilterTokens({ reports: [{ name: 'r', runtimeFilter: { assignee: '{record_id}' } }] }),
      'reports[0].runtimeFilter.assignee',
      'report "r"',
    );
  });

  it('refuses it on a dataset', () => {
    expectRefusal(
      validateFilterTokens({ datasets: [{ name: 'ds', filter: { assignee: '{record_id}' } }] }),
      'datasets[0].filter.assignee',
      'dataset "ds"',
    );
  });

  it('refuses it in an app nav item filter', () => {
    expectRefusal(
      validateFilterTokens({
        apps: [{ name: 'app', navigation: [{ id: 'n', type: 'object', filters: { assignee: '{record_id}' } }] }],
      }),
      'apps[0].navigation[0].filters.assignee',
      'app "app"',
    );
  });

  it('judges each page by its own type — record page accepted, list page refused, same stack', () => {
    const findings = validateFilterTokens({
      pages: [
        recordPage('record', { assignee: '{record_id}' }),
        { ...recordPage('home', { assignee: '{record_id}' }), name: 'home_page' },
      ],
    });
    expect(findings.map((f) => f.where)).toEqual(['page "home_page"']);
  });

  it('near miss {recordId} is still unknown on a record page, with {record_id} suggested', () => {
    const findings = validateFilterTokens({ pages: [recordPage('record', { assignee: '{recordId}' })] });
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FILTER_TOKEN_UNKNOWN);
    expect(findings[0].hint).toContain('"{record_id}"');
  });

  it('lit control — the session tokens stay valid on the surfaces that refuse {record_id}', () => {
    expect(
      validateFilterTokens({
        views: [{ name: 'v', filter: [{ field: 'owner', operator: 'equals', value: '{current_user_id}' }] }],
        dashboards: [{ name: 'd', widgets: [{ id: 'w', filter: { org: '{current_org_id}' } }] }],
        pages: [recordPage('home', { owner: '{current_user_id}' })],
      }),
    ).toEqual([]);
  });

  it('the page loop names paths and locations exactly as the shared walk does', () => {
    // The `pages` collection is walked page by page so each page's `type` is
    // in hand; a page's finding must still read as the shared walk reads it,
    // including a map-shaped collection and an unnamed page.
    const stacks = [
      { pages: [recordPage('record', { a: '{nope}' }), { regions: [{ components: [{ properties: { filter: { b: '{nope}' } } }] }] }] },
      { pages: { first: recordPage('home', { a: '{nope}' }), second: recordPage('list', { b: '{nope}' }) } },
    ];
    for (const stack of stacks) {
      const walked: string[] = [];
      walkAuthoredFilters(stack, [{ key: 'pages', kind: 'page' }], ({ value, path, where }) => {
        for (const [k] of Object.entries(value as Record<string, unknown>)) walked.push(`${where} @ ${path}.${k}`);
      });
      const found = validateFilterTokens(stack).map((f) => `${f.where} @ ${f.path}`);
      expect(walked.length).toBeGreaterThan(0);
      expect(found).toEqual(walked);
    }
  });
});

// A click on an object chart fills `${event.NAME}` in its `drillDown.filter`
// before the query (`computeDrillFilter`), so the five names a chart click
// carries are no finding there. Nothing else is taken there, and they are
// taken nowhere else.
describe("a chart click's values in an object chart's drillDown.filter", () => {
  const NAMES = ['category', 'categoryLabel', 'series', 'seriesLabel', 'value'];
  const chart = (filter: unknown, type = 'object-chart') => ({
    type, properties: { objectName: 'deal', drillDown: { filter } },
  });
  const pageOf = (...components: unknown[]) => ({ pages: [{ name: 'p', type: 'home', regions: [{ components }] }] });
  const AT = 'pages[0].regions[0].components[0].properties.drillDown.filter';
  const found = (stack: Record<string, unknown>) => validateFilterTokens(stack).map((f) => [f.rule, f.path]);

  it.each(NAMES)('${event.%s} raises no finding, compared directly, under an operator or in a list', (name) => {
    const v = `\${event.${name}}`;
    expect(found(pageOf(chart({ a: v, b: { $ne: v }, $or: [{ c: { $in: [v] } }] })))).toEqual([]);
  });

  it('holds for a chart inside a container and in a page slot', () => {
    const filter = { stage: '${event.category}' };
    expect(found(pageOf({ type: 'page:card', properties: { children: [chart(filter)] } }))).toEqual([]);
    expect(found({ pages: [{ name: 'p', type: 'record', kind: 'slotted', object: 'deal', slots: { main: chart(filter) } }] })).toEqual([]);
  });

  it.each(['{event.category}', '${event.rowKey}', '${event.colKey}', '${ event.category }', '${event.Category}', '${category}'])(
    '%s is still refused there, and the fix line lists the five spellings', (value) => {
      const findings = validateFilterTokens(pageOf(chart({ stage: value })));
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([[FILTER_TOKEN_UNKNOWN, 'error', `${AT}.stage`]]);
      for (const name of NAMES) expect(findings[0].hint).toContain(`\${event.${name}}`);
    },
  );

  it('the other vocabularies are judged there as before', () => {
    const findings = validateFilterTokens(pageOf(chart({ a: '{current_user_id}', b: '{today}', c: '{current_user}', d: '{record_id}' })));
    expect(findings.map((f) => f.path)).toEqual([`${AT}.c`, `${AT}.d`]);
    expect(findings[0].hint).toContain('"{current_user_id}"');
  });

  // Text around the placeholder was never a token, in this filter or any other,
  // and the drill fills it: it stays no finding.
  it('a value that only contains the placeholder is left alone, as everywhere', () => {
    expect(found(pageOf(chart({ stage: 'x-${event.category}' })))).toEqual([]);
  });

  it("is refused in the chart's own filter, on another block, and off a page", () => {
    const filter = { stage: '${event.category}' };
    const shared = pageOf({ type: 'object-chart', properties: { filter, drillDown: { filter } } });
    expect(found(shared)).toEqual([[FILTER_TOKEN_UNKNOWN, 'pages[0].regions[0].components[0].properties.filter.stage']]);
    expect(found(pageOf(chart(filter, 'object-pivot')))).toEqual([[FILTER_TOKEN_UNKNOWN, `${AT}.stage`]]);
    expect(found({
      dashboards: [{ name: 'd', widgets: [{ id: 'w', type: 'object-chart', properties: { drillDown: { filter } } }] }],
      views: [{ name: 'v', filter: [['stage', '=', '${event.category}']] }],
    })).toEqual([
      [FILTER_TOKEN_UNKNOWN, 'dashboards[0].widgets[0].properties.drillDown.filter.stage'],
      [FILTER_TOKEN_UNKNOWN, 'views[0].filter[0][2]'],
    ]);
  });

  it('`os explain` names the five', () => {
    const text = explainRule(FILTER_TOKEN_UNKNOWN)!.paragraphs.join('\n');
    for (const name of NAMES) expect(text).toContain(`\`\${event.${name}}\``);
  });
});

// [#22161] Slice 21: a placeholder with no near miss prints one remedy line —
// the three vocabularies, briefly — and the vocabularies in full, why a literal
// shaped like a placeholder cannot be filtered on, and where `{record_id}`
// resolves are the id's `os explain` entry.
describe('[#22161] one-line fix — filter-token-unknown', () => {
  it('a placeholder with no near miss prints the one remedy line', () => {
    const findings = validateFilterTokens({
      dashboards: [{ name: 'd', widgets: [{ id: 'w', filter: { owner: '{whoever_is_watching}' } }] }],
    });
    expect(findings.map((f) => f.hint)).toEqual([
      'Use a context token ({current_user_id}, {current_org_id}), a date macro such as {today} or the week ' +
        'key {current_iso_week}; a literal value that looks like a placeholder must be renamed.',
    ]);
  });

  it('every `fix:` line the cases in this file fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => f.rule === FILTER_TOKEN_UNKNOWN);
    // Coverage control: the no-near-miss line, a "Did you mean" line and the
    // no-record-in-context line all fired.
    expect(converted.some((f) => f.hint.startsWith('Use a context token'))).toBe(true);
    expect(converted.some((f) => f.hint.startsWith('Did you mean'))).toBe(true);
    expect(converted.some((f) => f.hint.startsWith('Move this filter'))).toBe(true);
    for (const f of converted) {
      expect(f.hint).not.toContain('\n');
      expect(f.hint.length, f.hint).toBeLessThanOrEqual(200);
      expect(f.hint).not.toContain('this is not supported');
    }
  });

  it('`os explain filter-token-unknown` carries what the `fix:` line no longer says', () => {
    const text = explainRule(FILTER_TOKEN_UNKNOWN)!.paragraphs.join('\n');
    // Held to the spec's own vocabulary: the module that holds the text imports nothing.
    expect(text).toContain(`The context tokens: ${CONTEXT_TOKENS.map((t) => `\`{${t}}\``).join(', ')}.`);
    expect(text).toContain(`The period keys: ${PERIOD_KEY_TOKENS.map((t) => `\`{${t}}\``).join(', ')},`);
    for (const fact of ['{week_start}', 'rename the value', '`{record_id}`', 'FILTER_TOKEN_UNKNOWN']) {
      expect(text, fact).toContain(fact);
    }
  });
});

// The period key `{current_iso_week}` (`PERIOD_KEY_TOKENS`) is a known filter
// placeholder: the server resolves it to the current ISO week's key. It is no
// finding on any surface this rule walks, and a near spelling of it still is.
describe('the period key {current_iso_week} is a resolvable placeholder', () => {
  it.each(PERIOD_KEY_TOKENS.map((t) => [t]))('{%s} raises no finding in a widget, view, dataset or page filter', (token) => {
    const findings = validateFilterTokens({
      dashboards: [{ name: 'd', widgets: [{ id: 'w', filter: { cost_week: `{${token}}` } }] }],
      views: [{ name: 'v', filter: [['cost_week', '=', `\${${token}}`]] }],
      datasets: [{ name: 'ds', object: 'cost', filter: { cost_week: { $eq: `{${token}}` } } }],
      pages: [{ name: 'p', type: 'app', regions: [{ components: [{ filter: { cost_week: `{${token}}` } }] }] }],
    });
    expect(findings).toEqual([]);
  });

  it('a near spelling is still refused, as an unknown placeholder', () => {
    const findings = validateFilterTokens({
      dashboards: [{ name: 'd', widgets: [{ id: 'w', filter: { a: '{currentIsoWeek}', b: '{current_week}' } }] }],
    });
    expect(findings.map((f) => [f.rule, f.path])).toEqual([
      [FILTER_TOKEN_UNKNOWN, 'dashboards[0].widgets[0].filter.a'],
      [FILTER_TOKEN_UNKNOWN, 'dashboards[0].widgets[0].filter.b'],
    ]);
  });
});

// [#35396] A dashboard's `globalFilters[].defaultValue` is not a filter
// condition, so the shared walk never reaches it; yet a text filter's string
// default reaches the widgets' query as a filter value, where a misspelt
// placeholder is refused (`FILTER_TOKEN_UNKNOWN`, 400). It is judged with the
// same classifier, code and hint as a value inside a filter.
describe('a dashboard global filter default', () => {
  const dashboardWith = (globalFilters: unknown[]) => ({
    dashboards: [{ name: 'costs', widgets: [], globalFilters }],
  });

  it('a misspelt placeholder in a text default is refused, named by the dashboard and the filter', () => {
    const findings = validateFilterTokens(
      dashboardWith([{ name: 'week', field: 'cost_week', type: 'text', defaultValue: '{current_iso_wek}' }]),
    );
    expect(findings.map((f) => [f.rule, f.severity, f.path, f.where])).toEqual([
      [FILTER_TOKEN_UNKNOWN, 'error', 'dashboards[0].globalFilters[0].defaultValue', 'dashboard "costs" · global filter "week"'],
    ]);
    expect(findings[0].hint).toContain('{current_iso_week}');
  });

  it('a filter with no name is named by its field, and one with neither by its index', () => {
    const findings = validateFilterTokens(
      dashboardWith([
        { field: 'owner', type: 'text', defaultValue: '{current_user}' },
        { type: 'text', defaultValue: '{whoever_is_watching}' },
      ]),
    );
    expect(findings.map((f) => f.where)).toEqual([
      'dashboard "costs" · global filter "owner"',
      'dashboard "costs" · global filter "#1"',
    ]);
  });

  it.each([
    ['the period key', '{current_iso_week}'],
    ['a context token', '{current_user_id}'],
    ['a plain literal', '2026-W47'],
    ['a literal that merely contains braces', 'week {47} of the year'],
  ])('%s raises no finding', (_label, defaultValue) => {
    expect(validateFilterTokens(dashboardWith([{ name: 'week', field: 'cost_week', type: 'text', defaultValue }]))).toEqual([]);
  });

  // [#40809] The `${...}` spelling of a context token is accepted in a text
  // default, as it is inside a filter value (whole-string placeholders only).
  it('the ${...} spelling of a context token raises no finding', () => {
    expect(
      validateFilterTokens(
        dashboardWith([{ name: 'owner', field: 'owner_id', type: 'text', defaultValue: '${current_user_id}' }]),
      ),
    ).toEqual([]);
  });

  // [#40809] A date macro is a resolvable placeholder in a text default.
  it('a date macro raises no finding as a text default', () => {
    expect(
      validateFilterTokens(
        dashboardWith([{ name: 'since', field: 'cost_day', type: 'text', defaultValue: '{today}' }]),
      ),
    ).toEqual([]);
  });

  it('a default with no declared type is judged like a text one', () => {
    const findings = validateFilterTokens(dashboardWith([{ name: 'week', field: 'cost_week', defaultValue: '{current_iso_wek}' }]));
    expect(findings.map((f) => f.path)).toEqual(['dashboards[0].globalFilters[0].defaultValue']);
  });

  it('{record_id} is refused by name: a dashboard has no record in context', () => {
    const findings = validateFilterTokens(dashboardWith([{ name: 'rec', field: 'account', type: 'lookup', defaultValue: '{record_id}' }]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FILTER_TOKEN_UNKNOWN);
    expect(findings[0].message).toContain('no record in context on this surface (a dashboard)');
  });

  it('a date default is left to the schema, and a number or boolean default is untouched', () => {
    expect(
      validateFilterTokens(
        dashboardWith([
          { name: 'when', field: 'created_at', type: 'date', defaultValue: '{tomorow}' },
          { name: 'n', field: 'amount', type: 'number', defaultValue: 3 },
          { name: 'b', field: 'active', type: 'select', defaultValue: true },
        ]),
      ),
    ).toEqual([]);
  });

  it('follows the widget findings of the same dashboard', () => {
    const findings = validateFilterTokens({
      dashboards: [
        {
          name: 'costs',
          widgets: [{ id: 'w', filter: { owner: '{current_user}' } }],
          globalFilters: [{ name: 'week', field: 'cost_week', type: 'text', defaultValue: '{current_iso_wek}' }],
        },
      ],
    });
    expect(findings.map((f) => f.path)).toEqual([
      'dashboards[0].widgets[0].filter.owner',
      'dashboards[0].globalFilters[0].defaultValue',
    ]);
  });
});
