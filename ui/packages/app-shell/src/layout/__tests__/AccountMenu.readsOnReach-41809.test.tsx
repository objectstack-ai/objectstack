// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41809 — the account menu reads its rows' objects once reached.
 *
 * Measured on the dev CRM: every list and record route asked the Account
 * app's package list and a `?names=` read of the four platform objects its
 * rows name (46 KB), for a menu the person had not opened. The menu now hands
 * the sidebar's gate the Account app with no entries until its trigger is
 * reached for (hover, focus, open), and the whole app from then on.
 *
 * Pinned through the real `useNavMemberGates`, with a `readObjectScope` that
 * records what it is asked:
 *  - mounted and never reached: no object read at all;
 *  - pointer over the trigger: the row's required object is asked, by name,
 *    and no package list;
 *  - opened: the row is drawn.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';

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

const reads = vi.hoisted(() => ({ scopes: [] as Array<{ packageId?: string; names?: readonly string[] }> }));

vi.mock('../../providers/MetadataProvider', async () => {
  const { servedAccountApp } = await import('./accountMenu.harness');
  const app = {
    ...servedAccountApp({
      menu: [{ id: 'nav_account_menu_sessions', type: 'url', label: 'Sessions', url: '/account/sessions', icon: 'key', requiresObject: 'sys_session' }],
    }),
    _packageId: 'com.objectstack.account',
  };
  const apps = [app];
  const SESSION = { name: 'sys_session', fields: {} };
  const readObjectScope = (scope: { packageId?: string; names?: readonly string[] }) => {
    reads.scopes.push(scope);
    const objects = scope.names?.includes('sys_session') ? [SESSION] : [];
    return { objects, served: objects, missing: (scope.names ?? []).filter((n) => n !== 'sys_session'), settled: true };
  };
  // `idle`: nothing has read the whole registry, so the gate reads the scope.
  const value = { apps, readObjectScope, getTypeStatus: () => 'idle' };
  return { useMetadata: () => value };
});

// Pay the source's dynamic imports at collection, never inside a case's
// clocked window (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { AccountMenu } from '../AccountMenu';

function mount() {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter>
        <AccountMenu trigger="avatar" />
      </MemoryRouter>
    </I18nProvider>,
  );
}

const trigger = () => screen.getAllByRole('button', { name: 'Account menu' })[0];
const askedNames = () => reads.scopes.flatMap((scope) => scope.names ?? []);

beforeEach(() => {
  reads.scopes = [];
});

describe('objectstack#41809 — the account menu reads its rows’ objects once reached', () => {
  it('mounted and never reached: no object is read', async () => {
    mount();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(askedNames()).not.toContain('sys_session');
    expect(reads.scopes.filter((scope) => scope.packageId)).toEqual([]);
  });

  it('reached for: the row’s object is asked by name, no package list, and the opened menu draws the row', async () => {
    mount();
    fireEvent.pointerEnter(trigger());
    await waitFor(() => expect(askedNames()).toContain('sys_session'));
    expect(reads.scopes.filter((scope) => scope.packageId)).toEqual([]);

    fireEvent.keyDown(trigger(), { key: 'Enter' });
    const menu = screen.getAllByRole('menu')[0];
    await waitFor(() => expect(within(menu).getByText('Sessions')).toBeInTheDocument());
  });
});
