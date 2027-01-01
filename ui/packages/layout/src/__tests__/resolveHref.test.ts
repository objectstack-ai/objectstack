/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * resolveHref — nav item → URL mapping, focused on the `type: 'object'`
 * target precedence (recordId → filters → viewName) and the #2251
 * parameterized bare data surface (`/:objectName/data?filter[...]=`).
 */

import { describe, it, expect } from 'vitest';
import type { NavigationItem, NavigationEntryItem } from '@object-ui/types';
import { resolveHref } from '../NavigationRenderer';

const BASE = '/apps/crm';

function objectItem(extra: Partial<NavigationEntryItem> = {}): NavigationItem {
  return { id: 'nav_task', type: 'object', label: 'Tasks', objectName: 'task', ...extra };
}

/** Parse the href's query string back into entries for order-free asserts. */
function queryOf(href: string): URLSearchParams {
  const i = href.indexOf('?');
  return new URLSearchParams(i >= 0 ? href.slice(i + 1) : '');
}

describe('resolveHref — object targets', () => {
  it('bare object item → object route (workspace, default view)', () => {
    const { href, external } = resolveHref(objectItem(), BASE);
    expect(href).toBe(`${BASE}/task`);
    expect(external).toBe(false);
  });

  it('viewName → explicit view route', () => {
    const { href } = resolveHref(objectItem({ viewName: 'task.by_status' }), BASE);
    expect(href).toBe(`${BASE}/task/view/task.by_status`);
  });

  it('filters → /data with filter[<field>]=<value> params', () => {
    const { href, external } = resolveHref(
      objectItem({ filters: { status: 'open', priority: 'high' } }),
      BASE,
    );
    expect(href.startsWith(`${BASE}/task/data?`)).toBe(true);
    expect(external).toBe(false);
    const q = queryOf(href);
    expect(q.get('filter[status]')).toBe('open');
    expect(q.get('filter[priority]')).toBe('high');
  });

  it('empty filters object → bare /data surface with no params', () => {
    const { href } = resolveHref(objectItem({ filters: {} }), BASE);
    expect(href).toBe(`${BASE}/task/data`);
  });

  it('filters win over viewName (precedence: recordId → filters → viewName)', () => {
    const { href } = resolveHref(
      objectItem({ filters: { status: 'open' }, viewName: 'task.by_status' }),
      BASE,
    );
    expect(href.startsWith(`${BASE}/task/data?`)).toBe(true);
  });

  it('recordId wins over filters', () => {
    const { href } = resolveHref(
      objectItem({ recordId: 'rec_1', filters: { status: 'open' } }),
      BASE,
    );
    expect(href).toBe(`${BASE}/task/record/rec_1`);
  });

  it('substitutes template variables in filter values', () => {
    const { href } = resolveHref(
      objectItem({ filters: { owner_id: '{current_user_id}' } }),
      BASE,
      { currentUserId: 'u_42' },
    );
    expect(queryOf(href).get('filter[owner_id]')).toBe('u_42');
  });

  it('drops filter entries whose template cannot be resolved', () => {
    const { href } = resolveHref(
      objectItem({ filters: { owner_id: '{current_user_id}', status: 'open' } }),
      BASE,
      {},
    );
    const q = queryOf(href);
    expect(q.get('filter[owner_id]')).toBeNull();
    expect(q.get('filter[status]')).toBe('open');
    expect(href.startsWith(`${BASE}/task/data?`)).toBe(true);
  });

  it('unresolved recordId falls through to filters, not the list view', () => {
    const { href } = resolveHref(
      objectItem({ recordId: '{current_user_id}', filters: { status: 'open' } }),
      BASE,
      {},
    );
    expect(href.startsWith(`${BASE}/task/data?`)).toBe(true);
  });
});

describe('resolveHref — non-object targets unchanged', () => {
  it('dashboard', () => {
    const item: NavigationItem = { id: 'n1', type: 'dashboard', label: 'KPIs', dashboardName: 'kpis' };
    expect(resolveHref(item, BASE).href).toBe(`${BASE}/dashboard/kpis`);
  });

  it('page', () => {
    const item: NavigationItem = { id: 'n2', type: 'page', label: 'Home', pageName: 'home' };
    expect(resolveHref(item, BASE).href).toBe(`${BASE}/page/home`);
  });

  it('url is external when target=_blank', () => {
    const item: NavigationItem = { id: 'n3', type: 'url', label: 'Docs', url: 'https://example.com', target: '_blank' };
    const { href, external } = resolveHref(item, BASE);
    expect(href).toBe('https://example.com');
    expect(external).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// resolveActiveNavItem — the inverse mapping (#2272)
// ---------------------------------------------------------------------------

import { resolveActiveNavItem } from '../NavigationRenderer';

/** Split an href into the (pathname, search) pair resolveActiveNavItem takes. */
function locOf(href: string): { pathname: string; search: string } {
  const i = href.indexOf('?');
  return i >= 0
    ? { pathname: href.slice(0, i), search: href.slice(i) }
    : { pathname: href, search: '' };
}

describe('resolveActiveNavItem — single winner across the tree', () => {
  const NAV: NavigationItem[] = [
    { id: 'nav_task', type: 'object', label: 'Tasks', objectName: 'task' },
    { id: 'nav_board', type: 'object', label: 'Board', objectName: 'task', viewName: 'by_status' },
    {
      id: 'nav_my_open', type: 'object', label: 'My Open', objectName: 'task',
      filters: { owner_id: '{current_user_id}', status: 'open' },
    },
    { id: 'nav_profile', type: 'object', label: 'Me', objectName: 'sys_user', recordId: '{current_user_id}' },
    {
      id: 'grp', type: 'group', label: 'More',
      children: [
        { id: 'nav_kpis', type: 'dashboard', label: 'KPIs', dashboardName: 'kpis' },
        { id: 'nav_home', type: 'page', label: 'Home', pageName: 'home' },
      ],
    },
  ];
  const CTX = { currentUserId: 'u_42' };

  const activeId = (pathname: string, search = '') =>
    resolveActiveNavItem(NAV, pathname, search, BASE, CTX)?.id ?? null;

  it('bare object route → bare object item', () => {
    expect(activeId(`${BASE}/task`)).toBe('nav_task');
  });

  it('named view route → view item, not the bare sibling', () => {
    expect(activeId(`${BASE}/task/view/by_status`)).toBe('nav_board');
  });

  it('qualified view id in the URL still matches a short viewName', () => {
    expect(activeId(`${BASE}/task/view/task.by_status`)).toBe('nav_board');
  });

  it('/data with matching filters → filters item, not the bare sibling (#2255 bug)', () => {
    expect(activeId(`${BASE}/task/data`, '?filter[owner_id]=u_42&filter[status]=open')).toBe('nav_my_open');
  });

  it('/data with different filters → bare object weak claim', () => {
    expect(activeId(`${BASE}/task/data`, '?filter[status]=closed')).toBe('nav_task');
  });

  it('record route of the deep-link item → record item wins over bare object', () => {
    expect(activeId(`${BASE}/sys_user/record/u_42`)).toBe('nav_profile');
  });

  it('record route of another object → its bare item weak-claims', () => {
    expect(activeId(`${BASE}/task/record/rec_9`)).toBe('nav_task');
  });

  it('unregistered view still keeps orientation on the bare item', () => {
    expect(activeId(`${BASE}/task/view/unknown_view`)).toBe('nav_task');
  });

  it('dashboard / page items match inside groups', () => {
    expect(activeId(`${BASE}/dashboard/kpis`)).toBe('nav_kpis');
    expect(activeId(`${BASE}/page/home`)).toBe('nav_home');
  });

  it('unrelated route → no active item', () => {
    expect(activeId(`${BASE}/search`)).toBeNull();
  });

  it('round-trips resolveHref for every leaf item shape', () => {
    const leaves = [
      NAV[0], NAV[1], NAV[2], NAV[3],
      ...(NAV[4] as any).children,
    ] as NavigationItem[];
    for (const item of leaves) {
      const { href } = resolveHref(item, BASE, CTX);
      const { pathname, search } = locOf(href);
      expect(resolveActiveNavItem(NAV, pathname, search, BASE, CTX)?.id).toBe(item.id);
    }
  });
});

// ============================================================================
// objectstack#41604 — a record whose id the entry's own `dataSource` selects.
// ============================================================================

describe('resolveActiveNavItem — `url` entries', () => {
  const settings: NavigationItem = { id: 'nav_auth', type: 'url', label: 'Sign-in', url: `${BASE}/system/settings/auth` };
  const root: NavigationItem = { id: 'nav_root', type: 'url', label: 'Start', url: BASE };
  const elsewhere: NavigationItem = { id: 'nav_else', type: 'url', label: 'Else', url: '/apps/other/system/settings/auth' };

  it('round-trips resolveHref, and claims the pages below its own', () => {
    const { href } = resolveHref(settings, BASE);
    expect(resolveActiveNavItem([elsewhere, settings], href, '', BASE)?.id).toBe('nav_auth');
    expect(resolveActiveNavItem([elsewhere, settings], `${href}/mfa`, '', BASE)?.id).toBe('nav_auth');
  });

  it('an entry into another app is never the active one', () => {
    expect(resolveActiveNavItem([elsewhere], `${BASE}/system/settings/auth`, '', BASE)).toBeNull();
  });

  it("an entry that opens the app's root is marked there alone (objectstack#46233)", () => {
    expect(resolveActiveNavItem([root], BASE, '', BASE)?.id).toBe('nav_root');
    expect(resolveActiveNavItem([root], `${BASE}/page/unlisted`, '', BASE)).toBeNull();
  });

  it('of two entries that differ in their query, the one whose query the page carries is active', () => {
    const tab = (id: string): NavigationItem => ({ id, type: 'url', label: id, url: `${BASE}/page/board?tab=${id}` });
    const nav = [tab('a'), tab('b')];
    expect(resolveActiveNavItem(nav, `${BASE}/page/board`, '?tab=a', BASE)?.id).toBe('a');
    expect(resolveActiveNavItem(nav, `${BASE}/page/board`, '?tab=b', BASE)?.id).toBe('b');
    expect(resolveActiveNavItem(nav, `${BASE}/page/board`, '?sort=name&tab=b', BASE)?.id).toBe('b');
    // An entry without a query is the page itself, whatever the page adds.
    const plain: NavigationItem = { id: 'plain', type: 'url', label: 'Board', url: `${BASE}/page/board` };
    expect(resolveActiveNavItem([...nav, plain], `${BASE}/page/board`, '?tab=c', BASE)?.id).toBe('plain');
    expect(resolveActiveNavItem([plain, ...nav], `${BASE}/page/board`, '?tab=b', BASE)?.id).toBe('b');
  });

  it("an entry whose query the page lacks leaves the mark to the object's own entry, and takes it when nothing else does", () => {
    const lead: NavigationItem = { id: 'lead', type: 'object', label: 'Leads', objectName: 'lead' };
    const hot: NavigationItem = { id: 'hot', type: 'url', label: 'Hot', url: `${BASE}/lead/data?filter[hot]=true` };
    expect(resolveActiveNavItem([hot, lead], `${BASE}/lead/data`, '?filter[status]=open', BASE)?.id).toBe('lead');
    expect(resolveActiveNavItem([lead, hot], `${BASE}/lead/data`, '?filter[hot]=true', BASE)?.id).toBe('hot');
    const positions: NavigationItem = {
      id: 'positions', type: 'url', label: 'Positions', url: `${BASE}/metadata/position?scope=environment`,
    };
    expect(resolveActiveNavItem([positions], `${BASE}/metadata/position`, '', BASE)?.id).toBe('positions');
    expect(resolveActiveNavItem([positions], `${BASE}/metadata/position/clerk`, '', BASE)?.id).toBe('positions');
  });
});

describe('`recordId: \'{data}\'` — the entry\'s own bound value (objectstack#41604)', () => {
  const dataSource = { provider: 'api', read: { url: '/api/v1/env/production' }, path: 'data.id' } as const;
  const SYSTEM: NavigationItem = {
    id: 'nav_system', type: 'object', label: 'System', objectName: 'env', recordId: '{data}', dataSource,
  };
  const LIST: NavigationItem = { id: 'nav_envs', type: 'object', label: 'Environments', objectName: 'env' };
  const NAV = [LIST, SYSTEM];
  const bound = (value: unknown) => ({
    entryData: (item: NavigationItem) => (item.id === 'nav_system' ? value : undefined),
  });
  const activeId = (path: string, value: unknown) =>
    resolveActiveNavItem(NAV, `${BASE}${path}`, '', BASE, bound(value))?.id ?? null;

  it('opens that record as an in-app route, never a document load', () => {
    expect(resolveHref(SYSTEM, BASE, bound('env_1'))).toEqual({ href: `${BASE}/env/record/env_1`, external: false });
    expect(resolveHref({ ...SYSTEM, recordMode: 'edit' }, BASE, bound(7)).href).toBe(`${BASE}/env/record/7/edit`);
    expect(resolveHref(SYSTEM, BASE, bound('a/b')).href).toBe(`${BASE}/env/record/a%2Fb`);
  });

  it('is marked on its own record and on no other page', () => {
    expect(activeId('/env/record/env_1', 'env_1')).toBe('nav_system');
    expect(activeId('/env/record/env_2', 'env_1')).toBe('nav_envs');
    expect(activeId('/env', 'env_1')).toBe('nav_envs');
    expect(resolveActiveNavItem([SYSTEM], `${BASE}/env/record/env_2`, '', BASE, bound('env_1'))).toBeNull();
    expect(resolveActiveNavItem([SYSTEM], `${BASE}/env`, '', BASE, bound('env_1'))).toBeNull();
  });

  it.each([
    ['not answered or failed', undefined],
    ['null', null],
    ['an empty string', ''],
    ['a whole record', { id: 'env_1' }],
    ['a list', ['env_1']],
  ])('has no address and marks nothing when the value is %s — never the object\'s list', (_name, value) => {
    expect(resolveHref(SYSTEM, BASE, bound(value))).toEqual({ href: '#', external: false });
    expect(resolveActiveNavItem([SYSTEM], `${BASE}/env/record/env_1`, '', BASE, bound(value))).toBeNull();
    expect(resolveActiveNavItem([SYSTEM], `${BASE}/env`, '', BASE, bound(value))).toBeNull();
  });

  it('reads only the entry\'s own binding: a context value named `data` never stands in for it', () => {
    const { dataSource: _own, ...plain } = SYSTEM;
    // Refused by the spec (objectstack#43544); stored before the rule, it reads no binding.
    expect(resolveHref(plain, BASE, bound('env_1')).href).toBe(`${BASE}/env`);
    expect(resolveHref(SYSTEM, BASE, { ...bound('env_1'), contextValues: { data: 'ctx_9' } }).href).toBe(`${BASE}/env/record/env_1`);
  });
});

describe('the two session variables are never a context selector\'s value (objectstack#46060)', () => {
  it.each(['current_user_id', 'current_org_id'])('`{%s}` resolves from the session, whatever a selector of that name holds', (name) => {
    const item: NavigationItem = { id: 'nav_mine', type: 'object', label: 'Mine', objectName: 'lead', filters: { owner: `{${name}}` } };
    const contextValues = { [name]: 'picked' };
    const session = { currentUserId: 'session_value', currentOrgId: 'session_value' };
    expect(resolveHref(item, BASE, { ...session, contextValues }).href).toBe(`${BASE}/lead/data?filter%5Bowner%5D=session_value`);
    expect(resolveHref(item, BASE, { contextValues }).href).toBe(`${BASE}/lead/data`);
  });
});

// ============================================================================
// component targets (#2918) — the renderer half predates the vocabulary; these
// items now typecheck as NavigationItem without casts.
// ============================================================================

describe('resolveHref — component targets', () => {
  function componentItem(extra: Partial<NavigationEntryItem> = {}): NavigationItem {
    return { id: 'nav_comp', type: 'component', label: 'Comp', ...extra };
  }

  it('componentRef → /component/<ns>/<name>', () => {
    const { href, external } = resolveHref(
      componentItem({ componentRef: 'setup:permission_matrix' }),
      BASE,
    );
    expect(href).toBe(`${BASE}/component/setup/permission_matrix`);
    expect(external).toBe(false);
  });

  it('params are serialised as querystring (non-strings as JSON)', () => {
    const { href } = resolveHref(
      componentItem({ componentRef: 'foo:bar', params: { mode: 'compact', page: 2 } }),
      BASE,
    );
    expect(href.startsWith(`${BASE}/component/foo/bar?`)).toBe(true);
    const q = queryOf(href);
    expect(q.get('mode')).toBe('compact');
    expect(q.get('page')).toBe('2');
  });

  it('missing componentRef → dead link', () => {
    expect(resolveHref(componentItem(), BASE).href).toBe('#');
  });

  it('metadata:directory → /metadata', () => {
    const { href } = resolveHref(
      componentItem({ componentRef: 'metadata:directory' }),
      BASE,
    );
    expect(href).toBe(`${BASE}/metadata`);
  });

  it('metadata:resource + params.type/name → nested /metadata path', () => {
    expect(
      resolveHref(componentItem({ componentRef: 'metadata:resource', params: { type: 'object' } }), BASE).href,
    ).toBe(`${BASE}/metadata/object`);
    expect(
      resolveHref(
        componentItem({ componentRef: 'metadata:resource', params: { type: 'object', name: 'task' } }),
        BASE,
      ).href,
    ).toBe(`${BASE}/metadata/object/task`);
  });

  it('metadata extra params: templates resolve via context, unresolved are dropped', () => {
    const item = componentItem({
      componentRef: 'metadata:resource',
      params: { type: 'object', package: '{active_package}' },
    });
    const scoped = resolveHref(item, BASE, { contextValues: { active_package: 'crm_core' } });
    expect(scoped.href).toBe(`${BASE}/metadata/object?package=crm_core`);
    const unscoped = resolveHref(item, BASE);
    expect(unscoped.href).toBe(`${BASE}/metadata/object`);
  });
});

// ============================================================================
// `ai:chat` — the AI inquiry home page reads its params off the navigation
// entry (`AiChatNavParamsSchema`), so its href carries no querystring.
// ============================================================================

describe('resolveHref — ai:chat entries carry no querystring', () => {
  const ask: NavigationItem = {
    id: 'nav_ask',
    type: 'component',
    label: 'Ask AI',
    componentRef: 'ai:chat',
    params: { title: 'Ask about our policies', suggestions: ['How many leave days do I get?', 'Who approves travel?'] },
  };
  const other: NavigationItem = {
    id: 'nav_other', type: 'component', label: 'Other', componentRef: 'foo:bar', params: { mode: 'compact' },
  };

  it('builds /component/ai/chat with no `?`, whatever the params', () => {
    const { href, external } = resolveHref(ask, BASE);
    expect(href).toBe(`${BASE}/component/ai/chat`);
    expect(href).not.toContain('?');
    expect(external).toBe(false);
  });

  it('control: another component entry still serialises its params', () => {
    expect(resolveHref(other, BASE).href).toBe(`${BASE}/component/foo/bar?mode=compact`);
  });

  it('the entry stays the active item on its own page, with or without a `?c=` conversation', () => {
    const nav = [other, ask];
    expect(resolveActiveNavItem(nav, `${BASE}/component/ai/chat`, '', BASE)?.id).toBe('nav_ask');
    expect(resolveActiveNavItem(nav, `${BASE}/component/ai/chat`, '?c=conv_1', BASE)?.id).toBe('nav_ask');
  });
});

/**
 * objectstack#47788 — a name nothing answers to (`{today}`, a typo) used to be
 * dropped like one without a value, and the entry opened every record.
 */
describe('resolveHref — a name that does not exist leaves the entry without an address (objectstack#47788)', () => {
  /** What the console hands over for an app that declares one selector. */
  const ctx = { currentUserId: 'u1', currentOrgId: 'o1', contextSelectorIds: ['region'], contextValues: { region: '' } };
  const list = (filters: Record<string, string>) => ({ id: 'n', type: 'object', label: 'N', objectName: 'task', filters }) as NavigationItem;
  const page = (params: Record<string, unknown>) => ({ id: 'n', type: 'page', label: 'N', pageName: 'board', params }) as NavigationItem;
  const nowhere = (unknownName: string) => ({ href: '#', external: false, unknownName });

  it('an unknown name, and `{today}`, in `filters`', () => {
    expect(resolveHref(list({ status: '{nope}' }), BASE, ctx)).toEqual(nowhere('nope'));
    expect(resolveHref(list({ due_date: '{today}' }), BASE, ctx)).toEqual(nowhere('today'));
  });

  it('one unknown name among conditions that hold takes the whole address', () => {
    expect(resolveHref(list({ owner: '{current_user_id}', due_date: '{today}' }), BASE, ctx)).toEqual(nowhere('today'));
  });

  it('a page entry, a record id and a metadata component answer the same', () => {
    expect(resolveHref(page({ scope: '{nope}' }), BASE, ctx)).toEqual(nowhere('nope'));
    expect(resolveHref({ id: 'n', type: 'object', label: 'N', objectName: 'task', recordId: '{nope}' } as NavigationItem, BASE, ctx)).toEqual(nowhere('nope'));
    expect(
      resolveHref({ id: 'n', type: 'component', label: 'N', componentRef: 'metadata:resource', params: { type: 'object', package: '{nope}' } } as NavigationItem, BASE, ctx),
    ).toEqual(nowhere('nope'));
  });

  it('a declared selector without a value is dropped, as before', () => {
    expect(resolveHref(list({ region: '{region}' }), BASE, ctx)).toEqual({ href: `${BASE}/task/data`, external: false });
    expect(resolveHref(page({ region: '{region}' }), BASE, ctx)).toEqual({ href: `${BASE}/page/board`, external: false });
    // A surface that knows the selectors but not their values.
    expect(resolveHref(list({ region: '{region}' }), BASE, { contextSelectorIds: ['region'] }).href).toBe(`${BASE}/task/data`);
    expect(resolveHref(list({ region: '{region}' }), BASE, { ...ctx, contextValues: { region: 'north' } }).href).toBe(
      `${BASE}/task/data?filter%5Bregion%5D=north`,
    );
  });

  it('a session that is not read yet is dropped, as before', () => {
    const early = { ...ctx, currentUserId: null, currentOrgId: null };
    expect(resolveHref(list({ owner: '{current_user_id}', org: '{current_org_id}' }), BASE, early)).toEqual({ href: `${BASE}/task/data`, external: false });
  });

  it('a record id read from the entry\'s own `dataSource` is no unknown name while the read has no answer', () => {
    const bound = {
      id: 'n', type: 'object', label: 'N', objectName: 'task', recordId: '{data}',
      dataSource: { provider: 'api', read: { url: '/api/v1/mine' } },
    } as unknown as NavigationItem;
    expect(resolveHref(bound, BASE, { ...ctx, entryData: () => undefined })).toEqual({ href: '#', external: false });
    expect(resolveHref(bound, BASE, { ...ctx, entryData: () => 't1' }).href).toBe(`${BASE}/task/record/t1`);
  });

  it('a host that does not say which selectors are declared gets what it got', () => {
    for (const host of [undefined, {}, { currentUserId: 'u1', contextValues: {} }]) {
      expect(resolveHref(list({ due_date: '{today}' }), BASE, host)).toEqual({ href: `${BASE}/task/data`, external: false });
    }
  });

  it('the entry is never the active one, the plain list beside it is', () => {
    const plain = { id: 'all', type: 'object', label: 'All', objectName: 'task' } as NavigationItem;
    expect(resolveActiveNavItem([list({ due_date: '{today}' }), plain], `${BASE}/task/data`, '', BASE, ctx)?.id).toBe('all');
  });
});
