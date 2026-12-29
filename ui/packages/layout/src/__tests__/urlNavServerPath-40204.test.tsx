/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40204 — a `type: 'url'` nav entry whose `url` is a rooted
 * SERVER path (`/api/…`, `/_auth/…`, `/_account/…`) opens it with a full-page
 * load in the same tab, by the same rule a button's `url` action uses.
 *
 * Before: `resolveHref` answered `{ href: '/api/…', external: false }`, the row
 * drew a router `Link`, and the router resolved the path inside the console:
 * 「页面不存在」. The cloud sidebar's 组织设置 entry
 * (`/api/v1/cloud/environments/production/detail`, a redirecting route) hit it.
 * A button `url` action with the same target already did a full-page load.
 *
 * The pins:
 *
 * 1. `resolveHref` marks a same-tab server path `server: true`; an in-console
 *    path, a path with `/api/` deeper in it, and a `_blank` server path are not
 *    marked (CONTROL: the last stays `external`, a new tab, as before).
 * 2. The sidebar row and the phone bottom bar draw a marked entry as a plain
 *    link (no `target`, and a click is not taken over by the router), and an
 *    in-console entry stays a router link (its click is prevented: the router
 *    handles it).
 * 3. One rule: for every sample target, the url action's full-page decision
 *    equals `resolveHref`'s `server` answer, and both files call
 *    `isServerPath` from `@object-ui/core` with no server-path list of their own.
 */

import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { render, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { NavigationItem } from '@object-ui/types';
import { ActionRunner, isServerPath } from '@object-ui/core';
import { AppSchemaRenderer } from '../AppSchemaRenderer';
import { resolveHref } from '../NavigationRenderer';

const BASE = '/apps/crm';
const SERVER_URL = '/api/v1/cloud/environments/production/detail';

const urlItem = (id: string, label: string, url: string, target?: '_blank' | '_self'): NavigationItem => ({
  id,
  type: 'url',
  label,
  url,
  ...(target ? { target } : {}),
});

const SERVER = urlItem('nav_org_settings', 'Org settings', SERVER_URL);
const IN_CONSOLE = urlItem('nav_home', 'Home', '/apps/crm/page/home');

describe('objectstack#40204 — resolveHref marks a same-tab server path', () => {
  it.each([
    ['/api/…', SERVER_URL],
    ['/_auth/…', '/_auth/sign-in'],
    ['/_account/…', '/_account/profile'],
    ['/api/… with target _self', SERVER_URL, '_self' as const],
  ])('%s → full-page load in the same tab', (_name, url, target?) => {
    expect(resolveHref(urlItem('n', 'N', url, target), BASE)).toEqual({ href: url, external: false, server: true });
  });

  it.each([
    ['an in-console path', '/apps/crm/page/home'],
    ['`/api/` deeper in the path (an app named api)', '/apps/api/page/home'],
    // A `./` path is outside the navigation url rule (`classifyNavItemUrl`):
    // it resolves to no link, pinned in `urlNavAddressRule.test.tsx`.
  ])('%s stays an in-app route', (_name, url) => {
    expect(resolveHref(urlItem('n', 'N', url), BASE)).toEqual({ href: url, external: false });
  });

  it('CONTROL: a `_blank` server path still opens in a new tab, unmarked', () => {
    expect(resolveHref(urlItem('n', 'N', SERVER_URL, '_blank'), BASE)).toEqual({ href: SERVER_URL, external: true });
  });
});

function renderShell(navigation: NavigationItem[]) {
  const { container } = render(
    <MemoryRouter initialEntries={['/']}>
      <AppSchemaRenderer
        schema={{ type: 'app', name: 'crm', title: 'CRM', navigation }}
        basePath={BASE}
        mobileNavMode="bottom_nav"
      >
        <div />
      </AppSchemaRenderer>
    </MemoryRouter>,
  );
  const bar = container.querySelector('[role="navigation"][aria-label="Mobile navigation"]');
  expect(bar).not.toBeNull();
  const links = (label: string, inBar: boolean) => {
    const hit = Array.from(container.querySelectorAll('a')).filter(
      (a) => a.textContent === label && bar!.contains(a) === inBar,
    );
    expect(hit).toHaveLength(1);
    return hit[0];
  };
  return { sidebar: (label: string) => links(label, false), tab: (label: string) => links(label, true) };
}

/** `fireEvent.click` answers false when a handler prevented the default: the router took the click. */
function routerTookClick(a: HTMLAnchorElement): boolean {
  return !fireEvent.click(a);
}

describe('objectstack#40204 — the sidebar row and the bottom bar draw it as a plain link', () => {
  it.each([['sidebar row', 'sidebar'], ['bottom-bar tab', 'tab']] as const)('%s', (_name, where) => {
    // jsdom does not implement navigation; a plain link's click logs that, which is the point.
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const shell = renderShell([SERVER, IN_CONSOLE]);
      const server = shell[where]('Org settings');
      expect(server.getAttribute('href')).toBe(SERVER_URL);
      expect(server.getAttribute('target')).toBeNull();
      expect(routerTookClick(server)).toBe(false);

      // CONTROL: the in-console entry is still a router link.
      const home = shell[where]('Home');
      expect(home.getAttribute('href')).toBe('/apps/crm/page/home');
      expect(routerTookClick(home)).toBe(true);
    } finally {
      err.mockRestore();
    }
  });
});

describe('objectstack#40204 — one rule for a url nav entry and a url action', () => {
  const samples = [
    SERVER_URL,
    '/_auth/sign-in',
    '/_account/profile',
    '/apps/crm/page/home',
    '/apps/api/page/home',
    // A console route whose query names a server path: a console route (the
    // runner's old unanchored test read it as a server path).
    '/apps/crm/page/home?next=/api/v1/x',
    '/api',
    './api/x',
  ];

  it.each(samples)('%s: the action does a full-page load exactly when the nav entry does', async (url) => {
    const nav = vi.fn();
    const runner = new ActionRunner({});
    runner.setNavigationHandler(nav as never);
    runner.setToastHandler(vi.fn() as never);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const result = await runner.execute({ type: 'url', target: url });
      expect(result.success).toBe(true);
    } finally {
      err.mockRestore();
    }
    // The runner hands every in-app target to the host's router; a full-page
    // load bypasses it.
    const actionFullPage = nav.mock.calls.length === 0;
    const navFullPage = resolveHref(urlItem('n', 'N', url), BASE).server === true;
    expect(actionFullPage).toBe(navFullPage);
    expect(navFullPage).toBe(isServerPath(url));
  });

  it.each([
    [SERVER_URL, true],
    ['/apps/crm/page/home', false],
    ['/apps/crm/page/home?next=/api/v1/x', false],
  ])('with `apiBase` set, %s: the action loads the document exactly when the nav entry does', async (url, server) => {
    // `apiBase` (a split SPA + backend host) prefixes the action's server path;
    // the decision is read on the target before the prefix, so it is the nav rule.
    const nav = vi.fn();
    const runner = new ActionRunner({ apiBase: 'http://api.example.test' } as never);
    runner.setNavigationHandler(nav as never);
    runner.setToastHandler(vi.fn() as never);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await runner.execute({ type: 'url', target: url })).success).toBe(true);
    } finally {
      err.mockRestore();
    }
    expect(nav.mock.calls.length === 0).toBe(server);
    expect(resolveHref(urlItem('n', 'N', url), BASE).server === true).toBe(server);
  });

  it('both navigators call `isServerPath`; neither keeps a rooted server-path list of its own', () => {
    const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
    const renderer = read('../NavigationRenderer.tsx');
    const runner = read('../../../core/src/actions/ActionRunner.ts');
    for (const src of [renderer, runner]) {
      expect(src).toMatch(/import \{[^}]*\bisServerPath\b[^}]*\} from '(@object-ui\/core|\.\/navigationTarget\.js)'/);
      expect(src).toMatch(/\bisServerPath\(/);
      expect(src).not.toMatch(/\^\\\/\(api\|_auth\|_account\)/);
    }
  });
});
