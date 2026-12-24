// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24332] A navigation entry may declare ONE API data source — the page
 * element's `ElementApiDataSourceSchema` without `face`
 * (`NavItemApiDataSourceSchema`, derived from it) — and its `visible`
 * reads the bound value as `data` (shape 1 of the card, the spec half of the
 * objectstack-ai/cloud#3002 letter A sidebar row).
 *
 * What is pinned here is the SHAPE half:
 *
 * 1. the binding parses on every branch that spreads the shared nav base, and
 *    on a `group`'s child, beside a `visible` that reads `data.*`;
 * 2. it is the page element's binding and not a restatement of it: the nav
 *    door refuses an unknown key, an off-origin `read.url`, a credential key
 *    and the object binding at the nav item's own path, with the very issue
 *    the page element's binding raises for the same value;
 * 3. a separator refuses the key with its own prescription;
 * 4. the key is LIVE (#39904): the console's navigation gates read it, so its
 *    describe carries no planned marker and its liveness row is `live`, cites
 *    that reader and warns no author;
 * 5. `face` is refused (#41811): it says what a page element draws before its
 *    binding answers, and an entry is hidden until then, so nothing reads it.
 *
 * The refusal sentences are the binding's own and are deliberately not pinned
 * as text: each refusal is compared with the page element's answer for the
 * same input, which is the claim (one binding, one set of refusals).
 */
import fs from 'node:fs';

import { describe, it, expect } from 'vitest';
import { z } from 'zod';

import { AppSchema, NavigationContributionSchema, NavigationItemSchema, ObjectNavItemSchema } from './app.zod';
import { ElementApiDataSourceSchema, NavItemApiDataSourceSchema } from './page.zod';

const API_BINDING = { provider: 'api', read: { url: '/api/v1/cloud/home' }, path: 'data.environments' } as const;

/** One entry per branch that spreads the shared nav base — every `type` but `separator`. */
const BRANCHES: ReadonlyArray<[string, Record<string, unknown>]> = [
  ['object', { type: 'object', objectName: 'sys_environment' }],
  ['dashboard', { type: 'dashboard', dashboardName: 'ops' }],
  ['page', { type: 'page', pageName: 'environment_home' }],
  ['url', { type: 'url', url: '/apps/cloud' }],
  ['report', { type: 'report', reportName: 'usage' }],
  ['action', { type: 'action', actionDef: { actionName: 'create_environment' } }],
  ['component', { type: 'component', componentRef: 'metadata:directory' }],
  ['doc', { type: 'doc', book: 'cloud_manual' }],
  ['group', { type: 'group', children: [] }],
];

const withNav = (navigation: unknown[]) => ({ name: 'cloud_console', label: 'Cloud', navigation });

/** The page element binding's own issues for `value`, re-rooted at `prefix`. */
const bindingIssues = (value: unknown, prefix: PropertyKey[]) => {
  const r = ElementApiDataSourceSchema.safeParse(value);
  expect(r.success, 'control: the page element binding must refuse this value too').toBe(false);
  return r.error!.issues.map((i) => ({ code: i.code, path: [...prefix, ...i.path], message: i.message }));
};

const navIssues = (item: Record<string, unknown>) => {
  const r = NavigationItemSchema.safeParse(item);
  expect(r.success).toBe(false);
  return r.error!.issues.map((i) => ({ code: i.code, path: i.path, message: i.message }));
};

describe('navigation item `dataSource` — accepted on every branch that spreads the base', () => {
  it.each(BRANCHES)('a `%s` entry parses with the API binding and a `visible` reading `data`', (_name, target) => {
    const item = { id: 'nav_environments', label: 'Environments', visible: 'data.total == 1', dataSource: API_BINDING, ...target };
    const r = NavigationItemSchema.safeParse(item);
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
    expect((r.data as { dataSource?: unknown }).dataSource).toEqual(API_BINDING);
  });

  it('parses through the app door, on a top-level entry and on a group\'s child', () => {
    const r = AppSchema.safeParse(withNav([
      { id: 'nav_environments', type: 'object', objectName: 'sys_environment', visible: 'data.total != 1', dataSource: API_BINDING },
      {
        id: 'grp_tenancy', type: 'group', label: 'Tenancy',
        children: [{ id: 'nav_environment_home', type: 'page', pageName: 'environment_home', visible: 'data.total == 1', dataSource: API_BINDING }],
      },
    ]));
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });

  it('accepts the bare binding: `path` and `read.method` stay optional, and `GET` is the one method', () => {
    for (const dataSource of [
      { provider: 'api', read: { url: '/api/v1/cloud/home' } },
      { provider: 'api', read: { url: '/api/v1/cloud/home', method: 'GET' } },
    ]) {
      const r = ObjectNavItemSchema.safeParse({ id: 'nav_environments', type: 'object', objectName: 'sys_environment', dataSource });
      expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
    }
  });
});

describe('an `object` entry\'s `recordId` names the bound value `{data}` (#41604)', () => {
  it('parses through the app door with the binding beside it, and keeps the text as authored', () => {
    const r = AppSchema.safeParse(withNav([
      { id: 'nav_system', type: 'object', objectName: 'sys_environment', recordId: '{data}', dataSource: API_BINDING },
    ]));
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
    expect((r.data!.navigation![0] as { recordId?: string }).recordId).toBe('{data}');
  });
});

describe('navigation item `dataSource` — the page element binding\'s refusals, at the nav item\'s path', () => {
  const entry = (dataSource: unknown) => ({ id: 'nav_environments', type: 'object', objectName: 'sys_environment', dataSource });

  it('refuses an unknown key on the binding, not drops it', () => {
    const value = { ...API_BINDING, refresh: 30 };
    const issues = navIssues(entry(value));
    expect(issues).toEqual(bindingIssues(value, ['dataSource']));
    expect(issues[0]).toMatchObject({ code: 'unrecognized_keys', path: ['dataSource'] });
  });

  it('refuses an off-origin `read.url` at `dataSource.read.url`', () => {
    for (const url of ['https://api.example.com/v1/home', '//evil.example/home', 'api/v1/home']) {
      const value = { provider: 'api', read: { url } };
      const issues = navIssues(entry(value));
      expect(issues, url).toEqual(bindingIssues(value, ['dataSource']));
      expect(issues[0], url).toMatchObject({ code: 'invalid_format', path: ['dataSource', 'read', 'url'] });
    }
  });

  it('refuses a credential key inside the read request', () => {
    const value = { provider: 'api', read: { url: '/api/v1/cloud/home', headers: { authorization: 'Bearer x' } } };
    const issues = navIssues(entry(value));
    expect(issues).toEqual(bindingIssues(value, ['dataSource']));
    expect(issues[0]).toMatchObject({ code: 'unrecognized_keys', path: ['dataSource', 'read'] });
  });

  it('refuses a method other than `GET`', () => {
    const value = { provider: 'api', read: { url: '/api/v1/cloud/home', method: 'POST' } };
    const issues = navIssues(entry(value));
    expect(issues).toEqual(bindingIssues(value, ['dataSource']));
    expect(issues[0]).toMatchObject({ code: 'invalid_value', path: ['dataSource', 'read', 'method'] });
  });

  it('does not admit the page element\'s OBJECT binding — a nav entry binds an API answer only', () => {
    const value = { object: 'sys_environment', limit: 1 };
    const issues = navIssues(entry(value));
    expect(issues).toEqual(bindingIssues(value, ['dataSource']));
    expect(issues.every((i) => i.path[0] === 'dataSource'), JSON.stringify(issues)).toBe(true);
  });
});

describe('navigation item `dataSource` — `face` is a page element\'s key, refused here (#41811)', () => {
  const FACES = ['quiet', 'panel'] as const;
  const quiet = { ...API_BINDING, face: 'quiet' };
  const refusedAt = (r: { success: boolean; error?: { issues: ReadonlyArray<{ code: string; path: PropertyKey[] }> } }) =>
    r.success ? [] : r.error!.issues.map((i) => `${i.code} @ ${i.path.join('.')}`);

  it.each(BRANCHES)('a `%s` entry refuses either face at `dataSource`', (_name, target) => {
    for (const face of FACES) {
      const item = { id: 'nav_environments', label: 'Environments', dataSource: { ...API_BINDING, face }, ...target };
      expect(refusedAt(NavigationItemSchema.safeParse(item)), face).toEqual(['unrecognized_keys @ dataSource']);
      // CONTROL: `face` is what is refused; the same entry without it parses.
      expect(refusedAt(NavigationItemSchema.safeParse({ ...item, dataSource: API_BINDING }))).toEqual([]);
      // CONTROL: the page element's binding takes the very same value.
      expect(refusedAt(ElementApiDataSourceSchema.safeParse(item.dataSource)), face).toEqual([]);
    }
  });

  it('refuses it at every door: the app\'s navigation, an area\'s, a group\'s child, a contribution', () => {
    const entry = { id: 'nav_home', type: 'page', pageName: 'environment_home', dataSource: quiet };
    const group = { id: 'grp_tenancy', type: 'group', label: 'Tenancy', children: [entry] };
    expect(refusedAt(AppSchema.safeParse(withNav([entry])))).toEqual(['unrecognized_keys @ navigation.0.dataSource']);
    expect(refusedAt(AppSchema.safeParse(withNav([group])))).toEqual(['unrecognized_keys @ navigation.0.children.0.dataSource']);
    expect(refusedAt(AppSchema.safeParse({ ...withNav([]), areas: [{ id: 'area_ops', label: 'Ops', navigation: [entry] }] })))
      .toEqual(['unrecognized_keys @ areas.0.navigation.0.dataSource']);
    expect(refusedAt(NavigationContributionSchema.safeParse({ app: 'cloud_console', items: [entry] })))
      .toEqual(['unrecognized_keys @ items.0.dataSource']);
  });

  it('says why, and never suggests `face` for a near miss', () => {
    const message = (dataSource: unknown) => NavItemApiDataSourceSchema.safeParse(dataSource).error!.issues[0].message;
    expect(message(quiet)).toContain('Delete `face`');
    expect(message({ ...API_BINDING, faces: 'quiet' })).not.toContain('`face`');
  });

  it('is the page element\'s binding minus `face`, node for node, and publishes no `face`', () => {
    const { face: _face, ...rest } = ElementApiDataSourceSchema.shape;
    const nav = NavItemApiDataSourceSchema.shape as Record<string, unknown>;
    expect(Object.keys(nav).sort()).toEqual(Object.keys(rest).sort());
    for (const [key, node] of Object.entries(rest)) expect(nav[key], key).toBe(node);
    const json = z.toJSONSchema(NavItemApiDataSourceSchema) as { properties: Record<string, unknown>; additionalProperties?: unknown };
    expect(Object.keys(json.properties).sort()).toEqual(['path', 'provider', 'read']);
    expect(json.additionalProperties).toBe(false);
  });
});

describe('a separator refuses `dataSource` with its own prescription', () => {
  it('answers with the separator guidance, not a bare unknown key', () => {
    const r = NavigationItemSchema.safeParse({ type: 'separator', id: 'sep_1', dataSource: API_BINDING });
    expect(r.success).toBe(false);
    const issue = r.error!.issues[0];
    expect(issue).toMatchObject({ code: 'unrecognized_keys', path: [] });
    expect(issue.message).toContain('`dataSource` is not a separator key');
  });
});

describe('navigation item `dataSource` is LIVE — the console reads it (#39904)', () => {
  it('its describe carries no planned marker', () => {
    const shape = (ObjectNavItemSchema as unknown as { shape: Record<string, { description?: string }> }).shape;
    expect(shape.dataSource.description).not.toMatch(/PLANNED|not yet rendered|no console renders/i);
    expect(shape.visible.description).not.toMatch(/planned|no console renders/i);
  });

  it('its liveness row is `live`, cites the console reader, and warns no author', () => {
    const ledger = JSON.parse(fs.readFileSync(new URL('../../liveness/app.json', import.meta.url), 'utf8'));
    const row = ledger.props.navigation.children.dataSource;
    expect(row, 'liveness/app.json navigation.children.dataSource must exist').toBeDefined();
    expect(row.status).toBe('live');
    expect(row.evidence).toContain('ui/packages/app-shell/src/hooks/useNavMemberGates.ts');
    expect(row.authorWarn).toBeUndefined();
    expect(row.authorHint).toBeUndefined();
    // `face` is not a key of this door (#41811), so it carries no row.
    expect(Object.keys(row.children).sort()).toEqual(['path', 'provider', 'read']);
  });
});
