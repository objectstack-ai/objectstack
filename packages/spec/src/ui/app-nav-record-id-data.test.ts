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
 *    published JSON Schema, and no neighbouring id is.
 */
import { describe, it, expect } from 'vitest';
import { z } from 'zod';

import { AppContextSelectorSchema, AppSchema, NavigationContributionSchema, NavigationItemSchema } from './app.zod';
import { navItemRecordIdDataNeedsDataSource } from './app-nav-record-id-data';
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
    ['a literal id', entry({ recordId: 'acc_1' })],
    ['no `recordId`', entry({ recordId: undefined })],
  ])('%s', (_name, value) => {
    const r = NavigationItemSchema.safeParse(value);
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });
});

describe('the id `data` is refused for a context selector', () => {
  const selector = (id: string) => ({ id, label: 'Scope', optionsSource: { endpoint: '/api/v1/packages' } });

  it('refuses it at the selector\'s `id`, whatever the navigation reads', () => {
    const r = AppSchema.safeParse(app({ contextSelectors: [selector('data')], navigation: [entry({ dataSource: API_BINDING })] }));
    expect(issuesOf(r)).toEqual([{ code: 'invalid_format', path: ['contextSelectors', 0, 'id'] }]);
  });

  it.each(['active_package', 'data_center', 'metadata', 'my_data'])('accepts `%s`', (id) => {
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
    expect(admits('data')).toBe(false);
  });
});

it('is exported from the ui barrel, so a mirror chains this function', () => {
  expect(ui.navItemRecordIdDataNeedsDataSource).toBe(navItemRecordIdDataNeedsDataSource);
});
