/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #40303 item 8 — the accept page names the inviter by name, as the page
 * before it did. `get-invitation` carries only the inviter's address; the
 * public invitation preview carries `inviterName`, so the page shows that and
 * keeps the address as the fallback (no name, or no preview answer).
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';

const INVITATION = {
  id: 'inv-1',
  organizationId: 'org-42',
  organizationName: 'Acme',
  email: 'ada@example.com',
  role: 'member',
  status: 'pending',
  expiresAt: '2099-03-04T12:00:00.000Z',
  inviterId: 'u0',
  inviterEmail: 'grace@example.com',
};

const preview: { current: unknown } = {
  current: { organizationName: 'Acme', inviterName: 'Grace Hopper', email: 'a***@example.com' },
};
const previewCalls: string[] = [];

// ⚠️ STABLE identities: the page keys its effects on these functions.
vi.mock('@object-ui/auth', async (importActual) => {
  const auth = {
    isAuthenticated: true,
    isLoading: false,
    getInvitation: async () => INVITATION,
    getInvitationPreview: async (id: string) => {
      previewCalls.push(id);
      if (preview.current instanceof Error) throw preview.current;
      return preview.current;
    },
    acceptInvitation: async () => undefined,
    rejectInvitation: async () => undefined,
    switchOrganization: async () => undefined,
  };
  return {
    ...(await importActual<typeof import('@object-ui/auth')>()),
    useAuth: () => auth,
  };
});

vi.mock('react-router-dom', async (importActual) => {
  const navigate = () => {};
  const location = { pathname: '/accept-invitation/inv-1', search: '' };
  const params = { invitationId: 'inv-1' };
  return {
    ...(await importActual<typeof import('react-router-dom')>()),
    useNavigate: () => navigate,
    useLocation: () => location,
    useParams: () => params,
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { AcceptInvitationPage } from '../manage/AcceptInvitationPage';

afterEach(() => {
  cleanup();
  previewCalls.length = 0;
  preview.current = { organizationName: 'Acme', inviterName: 'Grace Hopper', email: 'a***@example.com' };
});

function renderPage(): void {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <AcceptInvitationPage />
    </I18nProvider>,
  );
}

describe('AcceptInvitationPage — names the inviter by name (#40303 item 8)', () => {
  it('shows the inviter name the preview serves, with the address as its title', async () => {
    renderPage();
    const inviter = await screen.findByTestId('accept-invitation-inviter');
    await waitFor(() => expect(inviter).toHaveTextContent('Grace Hopper'));
    expect(inviter).not.toHaveTextContent('grace@example.com');
    expect(inviter.getAttribute('title')).toBe('grace@example.com');
    expect(previewCalls).toContain('inv-1');
  });

  it('falls back to the address when the preview names nobody', async () => {
    preview.current = { organizationName: 'Acme', inviterName: null, email: 'a***@example.com' };
    renderPage();
    const inviter = await screen.findByTestId('accept-invitation-inviter');
    await waitFor(() => expect(previewCalls).toContain('inv-1'));
    expect(inviter).toHaveTextContent('grace@example.com');
  });

  it('falls back to the address when the preview fails or answers nothing', async () => {
    for (const answer of [new Error('offline'), null]) {
      preview.current = answer;
      renderPage();
      const inviter = await screen.findByTestId('accept-invitation-inviter');
      await waitFor(() => expect(previewCalls.length).toBeGreaterThan(0));
      expect(inviter).toHaveTextContent('grace@example.com');
      cleanup();
      previewCalls.length = 0;
    }
  });
});
