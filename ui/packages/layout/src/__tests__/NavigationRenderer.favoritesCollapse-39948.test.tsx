// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * NavigationRenderer — the Favorites section's header is a disclosure only for
 * a host that keeps its state (objectstack#39948).
 *
 *  - with `onFavoritesCollapsedChange`, the header is a button carrying
 *    `aria-expanded`; a click or Enter asks the host for the other state, and
 *    `favoritesCollapsed` draws the header alone;
 *  - without it (CONTROL), the header is the plain label it was, no button, and
 *    the section is open whatever `favoritesCollapsed` says, so every other
 *    host is unchanged;
 *  - in the collapsed icon sidebar the header hides as every group label does
 *    (the call-site pin, `sidebarGroupLabel.callSites-12795.test.ts`).
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { NavigationItem } from '@object-ui/types';
import { SidebarMenuButton, SidebarMenuItem, SidebarProvider } from '@object-ui/components';
import { NavigationRenderer, type NavigationRendererProps } from '../NavigationRenderer';

const BASE = '/apps/crm';

const ITEMS: NavigationItem[] = [
  { id: 'nav_leads', type: 'object', objectName: 'crm_lead', label: 'Leads', pinned: true },
  { id: 'nav_accounts', type: 'object', objectName: 'account', label: 'Accounts' },
] as NavigationItem[];

const hostRow = (
  <SidebarMenuItem key="starred">
    <SidebarMenuButton asChild>
      <a href="/x/starred">Starred record</a>
    </SidebarMenuButton>
  </SidebarMenuItem>
);

function renderNav(props: Partial<NavigationRendererProps> = {}) {
  return render(
    <MemoryRouter initialEntries={[BASE]}>
      <SidebarProvider defaultOpen>
        <NavigationRenderer items={ITEMS} basePath={BASE} enablePinning extraFavorites={[hostRow]} {...props} />
      </SidebarProvider>
    </MemoryRouter>,
  );
}

const favoritesGroup = () => screen.getByTestId('nav-favorites-section');

afterEach(cleanup);

describe('NavigationRenderer: a collapsible Favorites section (objectstack#39948)', () => {
  it('a host that keeps the state gets a disclosure button; a click asks for the other state', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderNav({ favoritesCollapsed: false, onFavoritesCollapsedChange: onChange });
    const header = within(favoritesGroup()).getByRole('button', { name: 'Favorites' });
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(header).toHaveAttribute('aria-controls');
    expect(within(favoritesGroup()).getByRole('link', { name: 'Starred record' })).toBeInTheDocument();
    expect(within(favoritesGroup()).getByRole('link', { name: /Leads/ })).toBeInTheDocument();

    await user.click(header);
    expect(onChange).toHaveBeenLastCalledWith(true);
    header.focus();
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('collapsed: the header alone, saying so; the menu below is untouched', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderNav({ favoritesCollapsed: true, onFavoritesCollapsedChange: onChange });
    const header = within(favoritesGroup()).getByRole('button', { name: 'Favorites' });
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(header).not.toHaveAttribute('aria-controls');
    expect(within(favoritesGroup()).queryByRole('link')).not.toBeInTheDocument();
    // The pinned entry is still a row of the menu itself.
    expect(screen.getByRole('link', { name: /Leads/ })).toBeInTheDocument();
    await user.click(header);
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('CONTROL: without the handler the header is the plain label and the section stays open', () => {
    renderNav({ favoritesCollapsed: true });
    expect(within(favoritesGroup()).queryByRole('button', { name: 'Favorites' })).not.toBeInTheDocument();
    expect(within(favoritesGroup()).getByText('Favorites')).toBeInTheDocument();
    expect(within(favoritesGroup()).getByRole('link', { name: 'Starred record' })).toBeInTheDocument();
  });
});

describe('NavigationRenderer: the Favorites section above the menu or after it (objectstack#39946)', () => {
  /** Whether `a` comes before `b` in document order. */
  const precedes = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const menuEntry = () => screen.getAllByRole('link', { name: /Accounts/ })[0];

  it('`end`: the section follows the menu, its rows and header unchanged', () => {
    renderNav({ favoritesPlacement: 'end', favoritesCollapsed: false, onFavoritesCollapsedChange: vi.fn() });
    expect(precedes(menuEntry(), favoritesGroup())).toBe(true);
    expect(within(favoritesGroup()).getByRole('button', { name: 'Favorites' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(favoritesGroup()).getByRole('link', { name: 'Starred record' })).toBeInTheDocument();
    expect(within(favoritesGroup()).getByRole('link', { name: /Leads/ })).toBeInTheDocument();
  });

  it('`end` with groups in the menu: the section follows the last group', () => {
    const grouped = [
      { id: 'grp_sales', type: 'group', label: 'Sales', children: ITEMS },
    ] as NavigationItem[];
    renderNav({ items: grouped, favoritesPlacement: 'end' });
    expect(precedes(menuEntry(), favoritesGroup())).toBe(true);
  });

  it('CONTROL: by default the section sits above the menu, as before', () => {
    renderNav();
    expect(precedes(favoritesGroup(), menuEntry())).toBe(true);
  });
});
