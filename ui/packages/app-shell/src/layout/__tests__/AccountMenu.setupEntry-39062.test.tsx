// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The account menu's 「Setup」 entry (objectstack#39062, epic #39050 row 8,
 * ruling 「不改落地,只加头像入口」): a member who holds `setup.access` reaches
 * the Setup app from the avatar menu; a member without it sees no entry. The
 * landing rule (the console's `RootLandingRedirect`) is not this menu's and
 * stays pinned in its own tests.
 */

import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider, en } from '@object-ui/i18n';
import { SidebarProvider } from '@object-ui/components';

const perms = vi.hoisted(() => ({ systemPermissions: undefined as string[] | undefined }));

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

vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ isLoaded: true, systemPermissions: perms.systemPermissions }),
}));

vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ apps: [] }),
}));

import { AccountMenu } from '../AccountMenu';

function mount(trigger: 'avatar' | 'sidebar', language = 'en') {
  const menu = <AccountMenu trigger={trigger} />;
  const tree = trigger === 'sidebar' ? <SidebarProvider>{menu}</SidebarProvider> : menu;
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter initialEntries={['/home']}>
        <Routes>
          <Route path="/home" element={tree} />
          <Route path="/apps/setup" element={<div data-testid="setup-app">Setup app</div>} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

function openAccountMenu(): HTMLElement {
  const trigger = screen.getAllByRole('button')[0];
  fireEvent.keyDown(trigger, { key: 'Enter' });
  return screen.getAllByRole('menu')[0];
}

beforeEach(() => {
  perms.systemPermissions = undefined;
});

describe('the account menu opens Setup for a member who may (objectstack#39062)', () => {
  it.each(['avatar', 'sidebar'] as const)(
    '%s: a holder of setup.access sees Setup, and choosing it opens /apps/setup',
    (trigger) => {
      perms.systemPermissions = ['setup.access'];
      mount(trigger);
      const menu = openAccountMenu();
      const entry = within(menu).getByTestId('account-menu-setup');
      expect(entry).toHaveAttribute('role', 'menuitem');
      expect(entry).toHaveTextContent('Setup');
      fireEvent.click(entry);
      expect(screen.getByTestId('setup-app')).toBeInTheDocument();
    },
  );

  it.each([
    ['holds other capabilities only', ['studio.access']],
    ['holds none', []],
    ['has no answer reported', undefined],
  ] as const)('a member who %s sees no Setup entry', (_case, held) => {
    perms.systemPermissions = held as string[] | undefined;
    mount('avatar');
    const menu = openAccountMenu();
    expect(within(menu).queryByTestId('account-menu-setup')).toBeNull();
    // CONTROL: the menu itself drew.
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent?.trim())).toContain('Profile');
  });

  it('the en label comes from the catalogue, not the call site default', () => {
    expect(en.user.setup).toBe('Setup');
  });

  it('the label reads 系统设置 in zh-Hans', async () => {
    perms.systemPermissions = ['setup.access'];
    mount('avatar', 'zh-Hans');
    const menu = openAccountMenu();
    expect(await within(menu).findByText('系统设置')).toBeInTheDocument();
  });
});
