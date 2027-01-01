// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43544] `{data}` in a navigation entry's `recordId` has one meaning: the
 * value the entry's OWN `dataSource` selects. What is pinned:
 *
 * 1. the refusal: one `custom` issue at `recordId`, at the entry's own path
 *    through every navigation door;
 * 2. what stays accepted: the entry with its `dataSource`, and a `recordId`
 *    that reads no `{data}`;
 * 3. the id `data` is refused for a context selector, in the parse and in the
 *    published JSON Schema, and no neighbouring id is;
 * 4. [#46060] `{data}` is refused in an object entry's `filters` and a page
 *    entry's `params`, whether or not the entry declares a `dataSource`, and the
 *    two session variable names are refused as a selector's id.
 */
import { describe, it, expect } from 'vitest';
import { z } from 'zod';

import { AppContextSelectorSchema, AppSchema, NavigationContributionSchema, NavigationItemSchema } from './app.zod';
import { navItemFiltersParamsReadNoData, navItemRecordIdDataNeedsDataSource } from './app-nav-record-id-data';
import * as ui from './index';

const API_BINDING = { provider: 'api', read: { url: '/api/v1/data/account' }, path: 'records.0.id' } as const;
const entry = (extra: Record<string, unknown> = {}) =>
  ({ id: 'nav_our_company', type: 'object', objectName: 'account', recordId: '{data}', ...extra });
const app = (extra: Record<string, unknown>) => ({ name: 'crm', label: 'CRM', ...extra });

type Parsed = { success: boolean; error?: { issues: Array<{ code: string; path: PropertyKey[]; message: string }> } };
const issuesOf = (r: Parsed) => (r.error?.issues ?? []).map((i) => ({ code: i.code, path: i.path }));

describe('a `recordId` that reads `{data}` on an entry with no `dataSource` is refused at parse', () => {
  it.each<[string, () => Parsed, PropertyKey[]]>([
    ['the entry itself', () => NavigationItemSchema.safeParse(entry()), ['recordId']],
    ['`{data}` inside a longer text', () => NavigationItemSchema.safeParse(entry({ recordId: 'acc_{data}' })), ['recordId']],
    ['app navigation', () => AppSchema.safeParse(app({ navigation: [entry()] })), ['navigation', 0, 'recordId']],
    ['an area', () => AppSchema.safeParse(app({ areas: [{ id: 'area_sales', label: 'Sales', navigation: [entry()] }] })), ['areas', 0, 'navigation', 0, 'recordId']],
    ['a child of a group that binds its own source', () => AppSchema.safeParse(app({
      navigation: [{ id: 'grp_sales', type: 'group', label: 'Sales', dataSource: API_BINDING, children: [entry()] }],
    })), ['navigation', 0, 'children', 0, 'recordId']],
    ['a child of an object entry', () => NavigationItemSchema.safeParse(
      { id: 'nav_accounts', type: 'object', objectName: 'account', children: [entry()] },
    ), ['children', 0, 'recordId']],
    ['a navigation contribution', () => NavigationContributionSchema.safeParse({ app: 'setup', items: [entry()] }), ['items', 0, 'recordId']],
  ])('%s', (_name, parse, path) => {
    expect(issuesOf(parse())).toEqual([{ code: 'custom', path }]);
  });

  it('names the key to declare', () => {
    const r = NavigationItemSchema.safeParse(entry());
    expect(r.error!.issues[0].message).toContain('`dataSource`');
  });
});

describe('what stays accepted', () => {
  it.each<[string, Record<string, unknown>]>([
    ['the entry with its own `dataSource`', entry({ dataSource: API_BINDING })],
    ['`{current_user_id}`', entry({ recordId: '{current_user_id}' })],
    ['another context selector', entry({ recordId: '{active_account}' })],
    ['a name that only starts with data', entry({ recordId: '{data_id}' })],
    ['`{data.id}`, which is no template variable', entry({ recordId: '{data.id}' })],
    ['a literal id', entry({ recordId: 'acc_1' })],
    ['no `recordId`', entry({ recordId: undefined })],
  ])('%s', (_name, value) => {
    const r = NavigationItemSchema.safeParse(value);
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });
});

describe('[#46060] `{data}` is refused where nothing fills it', () => {
  const slice = (extra: Record<string, unknown> = {}) =>
    ({ id: 'nav_slice', type: 'object', objectName: 'account', filters: { status: 'open', owner: '{data}' }, ...extra });
  const page = (params: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    ({ id: 'nav_page', type: 'page', label: 'Home', pageName: 'home', params, ...extra });

  it.each<[string, () => Parsed, PropertyKey[]]>([
    ['an object entry\'s `filters`', () => NavigationItemSchema.safeParse(slice()), ['filters', 'owner']],
    ['the same with its own `dataSource`', () => NavigationItemSchema.safeParse(slice({ dataSource: API_BINDING })), ['filters', 'owner']],
    ['`{data}` inside a longer text', () => NavigationItemSchema.safeParse(slice({ filters: { owner: 'u_{data}' } })), ['filters', 'owner']],
    ['a page entry\'s `params`', () => NavigationItemSchema.safeParse(page({ tab: 'a', account: '{data}' })), ['params', 'account']],
    ['the same with its own `dataSource`', () => NavigationItemSchema.safeParse(page({ account: '{data}' }, { dataSource: API_BINDING })), ['params', 'account']],
    ['app navigation', () => AppSchema.safeParse(app({ navigation: [slice()] })), ['navigation', 0, 'filters', 'owner']],
    ['a child in an area', () => AppSchema.safeParse(app({ areas: [{ id: 'area_sales', label: 'Sales', navigation: [
      { id: 'grp_sales', type: 'group', label: 'Sales', children: [page({ account: '{data}' })] },
    ] }] })), ['areas', 0, 'navigation', 0, 'children', 0, 'params', 'account']],
    ['a navigation contribution', () => NavigationContributionSchema.safeParse({ app: 'setup', items: [slice()] }), ['items', 0, 'filters', 'owner']],
  ])('%s', (_name, parse, path) => {
    expect(issuesOf(parse())).toEqual([{ code: 'custom', path }]);
  });

  it('reports each value at its own key', () => {
    const r = NavigationItemSchema.safeParse(slice({ filters: { a: '{data}', b: 'x', c: '{data}' } }));
    expect(issuesOf(r).map((i) => i.path)).toEqual([['filters', 'a'], ['filters', 'c']]);
  });

  it('does not advise a `dataSource`, which would not help', () => {
    for (const value of [slice(), page({ account: '{data}' })]) {
      expect(NavigationItemSchema.safeParse(value).error!.issues[0].message).not.toContain('dataSource');
    }
  });

  it.each<[string, Record<string, unknown>]>([
    ['the variables that resolve in `filters`', slice({ filters: { owner: '{current_user_id}', org: '{current_org_id}', scope: '{active_package}' } })],
    ['a literal value that says data', slice({ filters: { kind: 'data' } })],
    ['a page param nested in an object, passed on as written', page({ query: { text: '{data}' } })],
    ['a component entry\'s params', { id: 'nav_cmp', type: 'component', label: 'C', componentRef: 'acme:panel', params: { text: '{data}' } }],
    ['an action entry\'s params', { id: 'nav_act', type: 'action', label: 'A', actionDef: { actionName: 'run_it', params: { text: '{data}' } } }],
  ])('accepts %s', (_name, value) => {
    const r = NavigationItemSchema.safeParse(value);
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });
});

describe('the ids `data`, `current_user_id` and `current_org_id` are refused for a context selector', () => {
  const selector = (id: string) => ({ id, label: 'Scope', optionsSource: { endpoint: '/api/v1/packages' } });

  it('refuses it at the selector\'s `id`, whatever the navigation reads', () => {
    const r = AppSchema.safeParse(app({ contextSelectors: [selector('data')], navigation: [entry({ dataSource: API_BINDING })] }));
    expect(issuesOf(r)).toEqual([{ code: 'invalid_format', path: ['contextSelectors', 0, 'id'] }]);
  });

  it.each(['current_user_id', 'current_org_id'])('refuses `%s`, which the session fills', (id) => {
    const r = AppSchema.safeParse(app({ contextSelectors: [selector(id)] }));
    expect(issuesOf(r)).toEqual([{ code: 'invalid_format', path: ['contextSelectors', 0, 'id'] }]);
  });

  it.each(['active_package', 'data_center', 'metadata', 'my_data', 'current_user', 'current_org_id_2'])('accepts `%s`', (id) => {
    const r = AppContextSelectorSchema.safeParse(selector(id));
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });

  it('is carried by the JSON Schema of the selector', () => {
    const json = z.toJSONSchema(AppContextSelectorSchema, { io: 'input' }) as unknown as
      { properties: { id: { pattern?: string; allOf?: Array<{ pattern?: string }> } } };
    const { pattern, allOf = [] } = json.properties.id;
    const patterns = [pattern, ...allOf.map((s) => s.pattern)].filter((p): p is string => p !== undefined);
    const admits = (id: string) => patterns.every((p) => new RegExp(p).test(id));
    expect(admits('active_package')).toBe(true);
    for (const id of ['data', 'current_user_id', 'current_org_id']) expect(admits(id), id).toBe(false);
  });
});

it('both entry rules are exported from the ui barrel, so a mirror chains them', () => {
  expect(ui.navItemFiltersParamsReadNoData).toBe(navItemFiltersParamsReadNoData);
  expect(ui.navItemRecordIdDataNeedsDataSource).toBe(navItemRecordIdDataNeedsDataSource);
});
