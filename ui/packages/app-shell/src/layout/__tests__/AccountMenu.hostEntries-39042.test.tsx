// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The account menu's place for a host's entries (objectstack#39042): the
 * console fills it with the administrator's 「Initial setup」 item, which
 * reopens the first-run checklist once its sidebar entry has stood aside.
 * Who sees that item and what it opens are the console's own rules, pinned in
 * its FirstRunChecklist tests; here the menu gives a host's entry its place,
 * after Account Settings and Connect an AI Assistant (the Account app's
 * declared rows, objectstack#39901), and draws nothing where no host provides
 * one.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { DropdownMenuItem, SidebarProvider } from '@object-ui/components';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'u1', name: 'Lin Yue', email: 'linyue@example.com' },
    signOut: vi.fn(),
    isAuthEnabled: true,
    organizations: [],
    activeOrganization: null,
    isOrganizationsLoading: false,
    getAuthConfig: undefined,
  }),
  getUserInitials: () => 'LY',
}));

vi.mock('../../providers/MetadataProvider', async () => {
  const { servedAccountApp } = await import('./accountMenu.harness');
  const broken = { id: 'nav_today', type: 'object', label: 'Due today', objectName: 'task', filters: { due_date: '{today}' } };
  const apps = [servedAccountApp({ menu: [broken] })];
  return { useMetadata: () => ({ apps }) };
});

// The source under test reaches these on first use: pay their load at collection.
import '@objectstack/formula/eval-permissions';
import { AccountMenu, AccountMenuSlotProvider, type AccountMenuSlot } from '../AccountMenu';

function mount(trigger: 'avatar' | 'sidebar', slot: AccountMenuSlot | null) {
  const menu = <AccountMenu trigger={trigger} />;
  const tree = trigger === 'sidebar' ? <SidebarProvider>{menu}</SidebarProvider> : menu;
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter>{slot === null ? tree : <AccountMenuSlotProvider value={slot}>{tree}</AccountMenuSlotProvider>}</MemoryRouter>
    </I18nProvider>,
  );
}

function openAccountMenu(): HTMLElement {
  const trigger = screen.getAllByRole('button', { name: 'Account menu' })[0];
  fireEvent.keyDown(trigger, { key: 'Enter' });
  return screen.getAllByRole('menu')[0];
}

describe("the account menu draws a host's entries (objectstack#39042)", () => {
  it.each(['avatar', 'sidebar'] as const)('%s: the entry sits after the declared rows, and choosing it runs the host and closes the menu', async (trigger) => {
    const chosen = vi.fn();
    mount(trigger, () => (
      <DropdownMenuItem onSelect={chosen} data-testid="host-entry">
        Initial setup
      </DropdownMenuItem>
    ));
    const menu = openAccountMenu();
    const items = within(menu).getAllByRole('menuitem');
    const names = items.map((item) => item.textContent?.trim());
    expect(names.indexOf('Account Settings')).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('Connect an AI Assistant')).toBeGreaterThan(names.indexOf('Account Settings'));
    // The Language row (objectstack#39902) sits between them.
    expect(names.indexOf('Language')).toBe(names.indexOf('Connect an AI Assistant') + 1);
    expect(names.indexOf('Initial setup')).toBe(names.indexOf('Language') + 1);
    fireEvent.click(within(menu).getByTestId('host-entry'));
    expect(chosen).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('a host that has nothing to add draws nothing', () => {
    mount('avatar', () => null);
    const menu = openAccountMenu();
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent?.trim())).not.toContain('Initial setup');
  });

  it('CONTROL: with no host the menu carries no host entry', () => {
    mount('avatar', null);
    const menu = openAccountMenu();
    expect(within(menu).queryByTestId('host-entry')).toBeNull();
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent?.trim())).toContain('Account Settings');
  });
});

describe('a declared row that names a value which does not exist (objectstack#47788)', () => {
  it('is greyed with its reason, and choosing it opens nothing and keeps the menu', async () => {
    mount('avatar', null);
    const menu = openAccountMenu();
    const row = within(menu).getByTestId('account-menu-item-nav_today');
    expect(row).toHaveAttribute('aria-disabled', 'true');
    await waitFor(() => expect(row).toHaveTextContent("Due todayThis menu item can't be opened: its settings use “today”, which doesn't exist."));
    fireEvent.click(row);
    expect(screen.queryByRole('menu')).not.toBeNull();
  });
});
