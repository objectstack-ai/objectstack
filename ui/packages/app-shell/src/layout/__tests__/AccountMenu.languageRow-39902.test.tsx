// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The account menu's 「Language」 row (objectstack#39902): one row after
 * Connect an AI Assistant, icon and label only, opening the language dialog;
 * theme, the inbox announcement switches and the platform stage are no longer
 * in the menu. Row counts: an administrator of a multi-organization
 * deployment sees at most seven, a single-organization member at most four
 * (host entries and hidden apps aside).
 */

import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { SidebarProvider } from '@object-ui/components';

const state = vi.hoisted(() => ({
  systemPermissions: [] as string[],
  features: {} as Record<string, unknown>,
  apps: [] as Array<Record<string, unknown>>,
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'u1', name: 'Lin Yue', email: 'linyue@example.com' },
    signOut: vi.fn(),
    isAuthEnabled: true,
    organizations: [],
    activeOrganization: null,
    isOrganizationsLoading: false,
    getAuthConfig: GET_AUTH_CONFIG,
  }),
  getUserInitials: () => 'LY',
}));
const GET_AUTH_CONFIG = vi.hoisted(() => async () => ({ features: state.features }));

vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({
    isLoaded: true,
    systemPermissions: state.systemPermissions,
    can: () => false,
    hasCapabilities: (names: string[]) => names.every((n) => state.systemPermissions.includes(n)),
  }),
}));

vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ apps: state.apps }),
}));

import { AccountMenu } from '../AccountMenu';
import { menuRow, servedAccountApp } from './accountMenu.harness';

function mount(trigger: 'avatar' | 'sidebar') {
  const menu = <AccountMenu trigger={trigger} />;
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter>{trigger === 'sidebar' ? <SidebarProvider>{menu}</SidebarProvider> : menu}</MemoryRouter>
    </I18nProvider>,
  );
}

async function openAccountMenu(): Promise<HTMLElement> {
  const trigger = screen.getAllByRole('button', { name: 'Account menu' })[0];
  fireEvent.keyDown(trigger, { key: 'Enter' });
  const menu = screen.getAllByRole('menu')[0];
  // The declared rows draw once the served features are in.
  await waitFor(() => expect(within(menu).getByText('Account Settings')).toBeInTheDocument());
  return menu;
}

const rowNames = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map((item) => item.textContent?.trim());

beforeEach(() => {
  state.systemPermissions = [];
  state.features = {};
  state.apps = [servedAccountApp()];
});

describe('the account menu rows (objectstack#39902)', () => {
  it.each(['avatar', 'sidebar'] as const)(
    '%s: an administrator of a multi-organization deployment sees seven rows, Language after Connect an AI Assistant',
    async (trigger) => {
      state.systemPermissions = ['setup.access'];
      state.features = { multiOrgEnabled: true, tenancyPosture: 'isolated', cloudManaged: false, hostOrganizationMenu: false };
      mount(trigger);
      const names = rowNames(await openAccountMenu());
      expect(names).toEqual([
        'My Organizations',
        'Create Organization',
        'Account Settings',
        'Connect an AI Assistant',
        'Language',
        'Setup',
        'Log out',
      ]);
    },
  );

  it.each(['avatar', 'sidebar'] as const)('%s: a single-organization member sees four rows', async (trigger) => {
    state.features = { multiOrgEnabled: false, tenancyPosture: 'single', cloudManaged: false, hostOrganizationMenu: false };
    mount(trigger);
    const menu = await openAccountMenu();
    expect(rowNames(menu)).toEqual(['Account Settings', 'Connect an AI Assistant', 'Language', 'Log out']);
  });

  it('the Language row is an icon and its label, with no current value', async () => {
    mount('avatar');
    const row = within(await openAccountMenu()).getByTestId('account-menu-language');
    expect(row).toHaveTextContent(/^Language$/);
    expect(row.querySelector('.lucide-globe')).not.toBeNull();
    expect(within(row).queryByText('English')).toBeNull();
  });

  it('no theme, no announcement switches, no stage in the menu', async () => {
    mount('sidebar');
    const menu = await openAccountMenu();
    expect(within(menu).queryByText('Theme')).toBeNull();
    expect(within(menu).queryByTestId('notification-toast-toggle')).toBeNull();
    expect(within(menu).queryByTestId('notification-desktop-toggle')).toBeNull();
    expect(within(menu).queryByTestId('account-menu-stage')).toBeNull();
    expect(menu.querySelector('[role="switch"]')).toBeNull();
  });

  it('choosing Language closes the menu and opens the dialog; Esc closes it and focus returns to the trigger', async () => {
    mount('avatar');
    const menu = await openAccountMenu();
    await act(async () => {
      fireEvent.click(within(menu).getByTestId('account-menu-language'));
    });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    const dialog = await screen.findByTestId('language-dialog');
    expect(within(dialog).getByTestId('language-dialog-option-en')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('language-dialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getAllByRole('button', { name: 'Account menu' })[0]),
    );
  });

  it('CONTROL: a row a package contributes still draws, beside the Language row', async () => {
    state.apps = [servedAccountApp({ menu: [{ id: 'nav_pkg_row', type: 'url', label: 'Billing', url: '/billing' }] })];
    mount('avatar');
    const menu = await openAccountMenu();
    expect(within(menu).getByTestId(menuRow('nav_pkg_row'))).toBeInTheDocument();
    expect(rowNames(menu)).toContain('Language');
  });
});
