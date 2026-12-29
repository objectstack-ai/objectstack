// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46632 — a session found expired while a page is still opening.
 *
 * A click moves the browser's address at once, and the router keeps the page
 * before it until the next one can be drawn. A dashboard reads before it is
 * drawn, so its read found the session expired in that window, and the sign-in
 * page brought the person back to the page they had left. The return link names
 * the page they asked for.
 *
 * The real `ProtectedRoute` over the real browser router, under a mount as an
 * embedded Console has one. The page on its way is one that never arrives.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { lazy, type ReactNode } from 'react';
import { AuthProvider, useAuth } from '@object-ui/auth';
import type { AuthClient } from '@object-ui/auth';

vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ConnectedShell: ({ children }: { children?: ReactNode }) => <>{children}</>,
  RequireOrganization: ({ children }: { children?: ReactNode }) => <>{children}</>,
  LoadingFallback: () => <div data-testid="loading" />,
}));

import { ProtectedRoute } from './ProtectedRoute';

const ADA = { id: 'user_a', name: 'Ada', email: 'ada@example.com' };
let signedIn: boolean;

function client(): AuthClient {
  return {
    getSession: vi.fn(async () => (signedIn ? { user: ADA, session: { token: 'tok' } } : null)),
    getConfig: vi.fn().mockResolvedValue({ emailPassword: { enabled: true } }),
    signOut: vi.fn(async () => undefined),
  } as unknown as AuthClient;
}

const OnItsWay = lazy(() => new Promise<never>(() => {}));

function ListPage() {
  const { refreshSession } = useAuth();
  return (
    <>
      <Link to="/apps/crm/dashboard/ops?range=week">Operations</Link>
      <button type="button" onClick={() => void refreshSession()}>Re-check session</button>
    </>
  );
}

function SignIn() {
  return <div data-testid="sign-in">{new URLSearchParams(useLocation().search).get('redirect')}</div>;
}

function mountAt(address: string, basename: string, signIn: ReactNode = <SignIn />) {
  window.history.replaceState(null, '', address);
  const auth = client();
  const tree = () => (
    <AuthProvider authUrl="/api/v1/auth" client={auth}>
      <BrowserRouter basename={basename}>
        <Routes>
          <Route path="/login" element={signIn} />
          <Route path="/apps/crm/account" element={<ProtectedRoute><ListPage /></ProtectedRoute>} />
          <Route path="/apps/crm/dashboard/:name" element={<ProtectedRoute><OnItsWay /></ProtectedRoute>} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
  const { rerender } = render(tree());
  return { renderAgain: () => rerender(tree()) };
}

beforeEach(() => {
  signedIn = true;
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('a session found expired returns to the page asked for (objectstack#46632)', () => {
  it.each(['/_console', '/'])('the click has moved the address, the page is not drawn yet (mount %s)', async (basename) => {
    const mount = basename === '/' ? '' : basename;
    mountAt(`${mount}/apps/crm/account`, basename);
    const recheck = await screen.findByRole('button', { name: 'Re-check session' });

    fireEvent.click(screen.getByRole('link', { name: 'Operations' }));
    // The window under test: the new address over the page before it.
    await waitFor(() => expect(window.location.pathname).toBe(`${mount}/apps/crm/dashboard/ops`));
    expect(screen.getByRole('button', { name: 'Re-check session' })).toBe(recheck);

    signedIn = false;
    await act(async () => { fireEvent.click(recheck); });

    await waitFor(() => expect(screen.getByTestId('sign-in')).toHaveTextContent(/^\/apps\/crm\/dashboard\/ops\?range=week$/));
  });

  it('with no navigation under way it returns to the page in view', async () => {
    mountAt('/_console/apps/crm/account?tab=open', '/_console');
    const recheck = await screen.findByRole('button', { name: 'Re-check session' });
    signedIn = false;
    await act(async () => { fireEvent.click(recheck); });
    await waitFor(() => expect(screen.getByTestId('sign-in')).toHaveTextContent(/^\/apps\/crm\/account\?tab=open$/));
  });

  it('keeps the return link when the page is drawn again while the sign-in page loads', async () => {
    // Made here: a lazy page that is loaded once draws at once in the next case.
    let arrive: (page: { default: typeof SignIn }) => void = () => {};
    const LazySignIn = lazy(() => new Promise<{ default: typeof SignIn }>((resolve) => { arrive = resolve; }));
    const { renderAgain } = mountAt('/_console/apps/crm/account?tab=open', '/_console', <LazySignIn />);
    const recheck = await screen.findByRole('button', { name: 'Re-check session' });
    signedIn = false;
    await act(async () => { fireEvent.click(recheck); });
    await waitFor(() => expect(window.location.pathname).toBe('/_console/login'));

    await act(async () => { renderAgain(); });
    await act(async () => { arrive({ default: SignIn }); });
    await waitFor(() => expect(screen.getByTestId('sign-in')).toHaveTextContent(/^\/apps\/crm\/account\?tab=open$/));
  });
});
