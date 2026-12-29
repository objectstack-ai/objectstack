/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42701 — an invitation opened while signed in as another account
 * is refused with `YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION`. The error
 * state then offers, as its primary action, to sign out and continue as the
 * invited address: signed out, the page sends the visitor to sign-in with this
 * invitation as the return path. "Go to organizations" stays as the secondary
 * action, and every other refusal keeps the error state as it was.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';

const refusal: { current: unknown } = { current: null };
const preview: { current: unknown } = {
  current: { organizationName: 'Acme', inviterName: 'Grace Hopper', email: 'a***@example.com' },
};
const navigated: string[] = [];
const signOutCalls: unknown[] = [];
const routerLocation = { pathname: '/accept-invitation/inv-1', search: '' };

function coded(code: string | undefined, status: number, message: string): Error {
  return Object.assign(new Error(message), code ? { code, status } : { status });
}

// A tiny session store, so a sign-out re-renders the page signed out, as the
// real provider does.
const session = {
  signedIn: true,
  listeners: new Set<() => void>(),
  subscribe(listener: () => void) {
    session.listeners.add(listener);
    return () => session.listeners.delete(listener);
  },
};

// ⚠️ STABLE identities: the page keys its effects on these functions.
const authFns = {
  getInvitation: async () => {
    throw refusal.current;
  },
  getInvitationPreview: async () => {
    if (preview.current instanceof Error) throw preview.current;
    return preview.current;
  },
  acceptInvitation: async () => undefined,
  acceptInvitationOneStep: async () => ({ outcome: 'sign_in' as const }),
  rejectInvitation: async () => undefined,
  switchOrganization: async () => undefined,
  signOut: async (options?: unknown) => {
    signOutCalls.push(options);
    session.signedIn = false;
    session.listeners.forEach((listener) => listener());
  },
};
const signedInAuth = {
  ...authFns,
  user: { id: 'u-b', email: 'bob@example.com', name: 'Bob' },
  isAuthenticated: true,
  isLoading: false,
};
const signedOutAuth = { ...authFns, user: null, isAuthenticated: false, isLoading: false };

vi.mock('@object-ui/auth', async (importActual) => ({
  ...(await importActual<typeof import('@object-ui/auth')>()),
  useAuth: () =>
    React.useSyncExternalStore(session.subscribe, () => (session.signedIn ? signedInAuth : signedOutAuth)),
}));

vi.mock('react-router-dom', async (importActual) => {
  const navigate = (to: string) => {
    navigated.push(to);
  };
  const params = { invitationId: 'inv-1' };
  return {
    ...(await importActual<typeof import('react-router-dom')>()),
    useNavigate: () => navigate,
    useLocation: () => routerLocation,
    useParams: () => params,
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { AcceptInvitationPage } from '../manage/AcceptInvitationPage';

afterEach(() => {
  cleanup();
  session.signedIn = true;
  navigated.length = 0;
  signOutCalls.length = 0;
  routerLocation.search = '';
  preview.current = { organizationName: 'Acme', inviterName: 'Grace Hopper', email: 'a***@example.com' };
});

function renderPage(): void {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <AcceptInvitationPage />
    </I18nProvider>,
  );
}

const NOT_RECIPIENT = () =>
  coded('YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION', 403, 'You are not the recipient of the invitation');

describe('AcceptInvitationPage — the not-the-recipient refusal offers a way to switch account (objectstack#42701)', () => {
  it('names both addresses and offers sign-out as the primary action, organizations as the secondary', async () => {
    refusal.current = NOT_RECIPIENT();
    renderPage();
    const signOut = await screen.findByTestId('accept-invitation-sign-out');
    expect(signOut).toHaveTextContent('Sign out and switch account');
    await waitFor(() =>
      expect(screen.getByTestId('accept-invitation-wrong-account')).toHaveTextContent(
        'This invitation was sent to a***@example.com, and you are signed in as bob@example.com.',
      ),
    );
    const goToOrgs = screen.getByRole('button', { name: 'Go to organizations' });
    // The sign-out comes first in the state; the organizations way stays.
    expect(signOut.compareDocumentPosition(goToOrgs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('names the signed-in address alone when the preview does not answer', async () => {
    refusal.current = NOT_RECIPIENT();
    preview.current = new Error('offline');
    renderPage();
    const hint = await screen.findByTestId('accept-invitation-wrong-account');
    expect(hint).toHaveTextContent('You are signed in as bob@example.com.');
    expect(hint).not.toHaveTextContent('***');
  });

  it('signs out, then sends the visitor to sign-in with this invitation as the return path', async () => {
    refusal.current = NOT_RECIPIENT();
    renderPage();
    fireEvent.click(await screen.findByTestId('accept-invitation-sign-out'));
    await waitFor(() => expect(navigated).toContain('/login?redirect=%2Faccept-invitation%2Finv-1'));
    // Where the sign-out leaves through an identity provider the page is gone:
    // the sign-out is asked to bring the next sign-in back here (objectstack#42893).
    expect(signOutCalls).toEqual([{ returnTo: '/accept-invitation/inv-1' }]);
  });

  // The router keeps the provider-return marker after the page has taken it out
  // of the address bar. Kept in the path, it would redeem the invitation for
  // whoever signs in next, before they answer it.
  it('leaves the provider-return marker out of the page to come back to', async () => {
    refusal.current = NOT_RECIPIENT();
    routerLocation.search = '?via=provider';
    renderPage();
    fireEvent.click(await screen.findByTestId('accept-invitation-sign-out'));
    await waitFor(() => expect(signOutCalls).toEqual([{ returnTo: '/accept-invitation/inv-1' }]));
  });

  // Read by code, not by text: the recipient refusal's message under another
  // code offers no sign-out, and the code under unrelated text still does.
  it('the not-the-recipient message under another code shows no sign-out action', async () => {
    refusal.current = coded('INVITATION_NOT_FOUND', 403, 'You are not the recipient of the invitation');
    renderPage();
    expect(await screen.findByRole('button', { name: 'Go to organizations' })).toBeInTheDocument();
    expect(screen.queryByTestId('accept-invitation-sign-out')).toBeNull();
  });

  it('the not-the-recipient code under unrelated text still shows the sign-out action', async () => {
    refusal.current = coded('YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION', 403, 'Something else went wrong');
    renderPage();
    expect(await screen.findByTestId('accept-invitation-sign-out')).toHaveTextContent('Sign out and switch account');
  });

  it.each([
    ['the coded not-found', coded('INVITATION_NOT_FOUND', 400, 'Invitation not found')],
    ['the code-less lookup not-found', coded(undefined, 400, 'Invitation not found!')],
    ['an organization that is gone', coded('ORGANIZATION_NOT_FOUND', 400, 'Organization not found')],
  ])('%s keeps the error state without the sign-out action', async (_label, err) => {
    refusal.current = err;
    renderPage();
    expect(await screen.findByRole('button', { name: 'Go to organizations' })).toBeInTheDocument();
    expect(screen.queryByTestId('accept-invitation-sign-out')).toBeNull();
    expect(screen.queryByTestId('accept-invitation-wrong-account')).toBeNull();
  });
});
