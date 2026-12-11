/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #40877 — the invitation page paints its own shell, outside the console's
 * AuthLayout. It takes the served brand colour as its primary by the same rule
 * (`servedAuthBrandPrimaryProps`), so the invite flow keeps one colour from
 * this page to set-password. jsdom computes no cascade: the pin holds the
 * custom properties and the utilities on the page root.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';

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
  resetRuntimeConfigForTesting();
  vi.unstubAllGlobals();
});

async function bootWithBranding(branding: Record<string, unknown>) {
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ branding }) })) as unknown as typeof fetch);
  await initRuntimeConfig();
  vi.stubGlobal('fetch', realFetch);
}

function renderPage(): void {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <AcceptInvitationPage />
    </I18nProvider>,
  );
}

function pageRoot(): HTMLElement {
  return screen.getByTestId('accept-invitation-page').parentElement as HTMLElement;
}

describe('AcceptInvitationPage — takes the served brand colour (#40877)', () => {
  it('a served colour sets the shell primary on the page root', async () => {
    await bootWithBranding({ brandColor: '#0EA5E9' });
    renderPage();
    await screen.findByTestId('accept-invitation-role');
    const root = pageRoot();
    expect(root).toHaveAttribute('data-brand-primary');
    expect(root.style.getPropertyValue('--os-auth-primary')).toBe('199 89% 48%');
    expect(root.className).toContain('[--color-primary:hsl(var(--os-auth-primary))]');
    expect(root.className).toContain('min-h-svh');
  });

  it('CONTROL: no served colour leaves the theme primary alone', async () => {
    await bootWithBranding({ productName: 'Acme' });
    renderPage();
    await screen.findByTestId('accept-invitation-role');
    const root = pageRoot();
    expect(root).not.toHaveAttribute('data-brand-primary');
    expect(root.style.getPropertyValue('--os-auth-primary')).toBe('');
    expect(root.className).not.toContain('--primary:');
  });
});
