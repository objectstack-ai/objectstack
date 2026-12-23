// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42699 — a write made on a route that mounts no first-run
 * checklist still has its row read again.
 *
 * The checklist's provider covers `/home` and the app routes. Colleagues are
 * invited and removed on `/organizations/:slug`, and an assistant is
 * authorized on `/oauth/consent`, so `App` itself listens for those writes and
 * forgets the kept answer. What each page announces, and what the next load
 * then draws, is pinned in `firstRunChecklistKeptAnswers-42699.test.tsx`; this
 * file pins that `App`'s own tree is listening on both routes.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const { passthrough, stub } = vi.hoisted(() => ({
  passthrough: ({ children }: { children?: ReactNode }) => <>{children}</>,
  stub: (testid: string) => () => <div data-testid={testid} />,
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  AuthProvider: passthrough,
  AuthGuard: passthrough,
  useAuth: () => ({ user: { id: 'u1' } }),
}));
vi.mock('@object-ui/app-shell', async (importOriginal) => {
  const { Outlet } = await import('react-router-dom');
  const { Suspense } = await import('react');
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    // With the real shell's boundary: the consent page is lazy, and without one the
    // whole of `App`, the listener included, would wait for it to load.
    ConsoleShell: ({ children }: { children?: ReactNode }) => <Suspense fallback={null}>{children}</Suspense>,
    ConnectedShell: passthrough,
    RequireOrganization: passthrough,
    ConsoleToaster: () => null,
    DefaultOrganizationsLayout: passthrough,
    DefaultOrganizationLayout: () => <Outlet />,
    DefaultMembersPage: stub('members-page'),
  };
});
vi.mock('../components/ProtectedRoute', () => ({ ProtectedRoute: passthrough }));
vi.mock('../components/MetadataHmrReloader', () => ({ MetadataHmrReloader: () => null }));
vi.mock('../components/FaviconSync', () => ({ FaviconSync: () => null }));
vi.mock('../components/LinkRefusalNotice', () => ({ LinkRefusalNotice: () => null }));
vi.mock('../pages/auth/OAuthConsentPage', () => ({ OAuthConsentPage: stub('consent-page') }));

import { notifyDataChanged } from '@object-ui/react';
import { App } from '../App';
import { answersRecordKey, keepAnswer, keptAnswers } from '../pages/settings/firstRunChecklistLogic';

const KEY = answersRecordKey('org_1', 'u1');
const HELD = 'setup.write';
const COLLEAGUES = { invited: false, actions: [] };
const ASSISTANT = { connected: false };

beforeEach(() => {
  // Nothing here is about an answer: whatever the shell asks is refused.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, headers: new Headers(), json: async () => ({}), text: async () => '' })));
  localStorage.clear();
  keepAnswer(localStorage, KEY, HELD, 'colleagues', COLLEAGUES);
  keepAnswer(localStorage, KEY, HELD, 'assistant', ASSISTANT);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
});

describe('App listens for the checklist on the routes that mount none', () => {
  it.each([
    ['/organizations/acme/members', 'members-page', 'sys_invitation', { assistant: ASSISTANT }],
    ['/oauth/consent', 'consent-page', 'sys_oauth_consent', { colleagues: COLLEAGUES }],
  ])('%s', async (path, page, objectName, left) => {
    window.history.pushState({}, '', path);
    render(<App />);
    expect(await screen.findByTestId(page)).toBeTruthy();
    // CONTROL: opening the page forgets nothing.
    expect(keptAnswers(localStorage, KEY, HELD)).toEqual({ colleagues: COLLEAGUES, assistant: ASSISTANT });
    act(() => notifyDataChanged({ objectName }));
    expect(keptAnswers(localStorage, KEY, HELD)).toEqual(left);
  });
});
