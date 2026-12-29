/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46258 — of two entries that open one page, the one this person
 * sees is marked, and its group opens. The hidden one is listed first, so it
 * wins the tie wherever the election does not ask the guards.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { NavigationItem } from '@object-ui/types';
import { SidebarProvider } from '@object-ui/components';
import { NavigationRenderer, resolveActiveNavItem } from '../NavigationRenderer';

const BASE = '/apps/erp';
const PAGE = `${BASE}/inspection/view/to_inspect`;

const entry = (id: string, extra: Partial<NavigationItem> = {}): NavigationItem =>
  ({ id, type: 'object', objectName: 'inspection', viewName: 'to_inspect', label: id, ...extra }) as NavigationItem;
const group = (id: string, child: NavigationItem, extra: Partial<NavigationItem> = {}): NavigationItem =>
  ({ id, type: 'group', label: id, expanded: false, children: [child], ...extra }) as NavigationItem;

const guards = {
  evaluateVisibility: (expr: unknown) => expr !== 'hide',
  checkPermission: (permissions: string[]) => !permissions.includes('stock'),
  checkCapability: (_kind: 'object' | 'service', name: string) => name !== 'absent',
};

const HIDDEN: Array<[string, NavigationItem]> = [
  ['its `visible`', group('Stock', entry('first', { visible: 'hide' } as Partial<NavigationItem>))],
  ['its `requiredPermissions`', group('Stock', entry('first', { requiredPermissions: ['stock'] }))],
  ['its `requiresObject`', group('Stock', entry('first', { requiresObject: 'absent' } as Partial<NavigationItem>))],
  ['a gate of its group', group('Stock', entry('first'), { requiredPermissions: ['stock'] })],
];

const renderNav = (items: NavigationItem[], searchQuery?: string) =>
  render(
    <MemoryRouter initialEntries={[PAGE]}>
      <SidebarProvider defaultOpen>
        <NavigationRenderer items={items} basePath={BASE} searchQuery={searchQuery} {...guards} />
      </SidebarProvider>
    </MemoryRouter>,
  );
const row = (label: string) => screen.getByText(label).closest('[data-sidebar="menu-button"]');

afterEach(cleanup);

describe('NavigationRenderer — the current entry is one this person sees (objectstack#46258)', () => {
  it.each(HIDDEN)('the first entry hidden by %s: the second is marked and its group opens', (_gate, first) => {
    renderNav([first, group('Quality', entry('second'))]);
    expect(screen.getByRole('button', { name: 'Quality' })).toHaveAttribute('aria-expanded', 'true');
    expect(row('second')).toHaveAttribute('data-active', 'true');
  });

  it('both visible: the first is marked, and only it', () => {
    renderNav([group('Stock', entry('first')), group('Quality', entry('second'))]);
    expect(row('first')).toHaveAttribute('data-active', 'true');
    expect(screen.getByRole('button', { name: 'Quality' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('the only entry hidden: nothing is marked', () => {
    renderNav([HIDDEN[0][1], group('Quality', entry('other', { viewName: 'all' } as Partial<NavigationItem>))]);
    expect(document.querySelector('[data-active="true"]')).toBeNull();
  });

  it('the search does not move the mark: with the current entry filtered out, no other row takes it', () => {
    renderNav([entry('first'), entry('second')], 'second');
    expect(screen.queryByText('first')).toBeNull();
    expect(row('second')).toHaveAttribute('data-active', 'false');
  });

  it('without guards every entry counts', () => {
    expect(resolveActiveNavItem([HIDDEN[0][1], entry('second')], PAGE, '', BASE)?.id).toBe('first');
    expect(resolveActiveNavItem([HIDDEN[0][1], entry('second')], PAGE, '', BASE, undefined, guards)?.id).toBe('second');
  });
});
