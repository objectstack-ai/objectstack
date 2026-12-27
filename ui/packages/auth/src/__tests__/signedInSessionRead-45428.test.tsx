/**
 * objectstack#45428 — a sign-in's answer holds a token and the user, and not
 * what the server puts on the session. The provider reads the session once
 * after it, so the screen watermark is there without a reload.
 */
import { useEffect } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { useAuth } from '../useAuth';
import type { AuthClient, AuthClientSession } from '../types';

const USER = { id: 'u1', name: 'Ada', email: 'ada@example.com' };
const SERVED: AuthClientSession = { token: 't1', activeOrganizationId: 'org_a', screenWatermark: { name: 'Ada', account: USER.email } };

let auth: ReturnType<typeof useAuth>;
function Probe() {
  const current = useAuth();
  useEffect(() => { auth = current; });
  return (
    <>
      <output data-testid="user">{current.user?.id ?? ''}</output>
      <output data-testid="mark">{current.session?.screenWatermark?.account ?? ''}</output>
    </>
  );
}

async function mountSignedOut(getSession: AuthClient['getSession']) {
  const client = {
    getSession: vi.fn<AuthClient['getSession']>().mockResolvedValueOnce(null).mockImplementation(getSession),
    signIn: vi.fn().mockResolvedValue({ user: USER, session: { token: 't1' } }),
    signOut: vi.fn().mockResolvedValue(undefined),
    getConfig: vi.fn().mockResolvedValue({}),
    listOrganizations: vi.fn().mockResolvedValue([]),
    getActiveOrganization: vi.fn().mockResolvedValue(null),
    getActiveMember: vi.fn().mockResolvedValue(null),
  } as unknown as AuthClient;
  render(<AuthProvider authUrl="/api/v1/auth" client={client}><Probe /></AuthProvider>);
  await waitFor(() => expect(auth.isLoading).toBe(false));
  return client;
}

describe('AuthProvider — the session after a sign-in', () => {
  it('holds what the server serves on it, without a reload', async () => {
    await mountSignedOut(async () => ({ user: USER, session: SERVED }));
    await act(async () => { await auth.signIn(USER.email, 'pw'); });
    await waitFor(() => expect(screen.getByTestId('mark').textContent).toBe(USER.email));
  });

  it('stays signed in when that read fails or answers nobody', async () => {
    for (const read of [async () => null, async () => { throw new Error('offline'); }]) {
      await mountSignedOut(read);
      await act(async () => { await auth.signIn(USER.email, 'pw'); });
      expect(auth.user?.id).toBe('u1');
      cleanup();
    }
  });

  it('drops an answer that arrives after the person signed out', async () => {
    let answer!: (value: { user: typeof USER; session: AuthClientSession }) => void;
    await mountSignedOut(() => new Promise((resolve) => { answer = resolve; }));
    await act(async () => { await auth.signIn(USER.email, 'pw'); });
    await act(async () => { await auth.signOut(); });
    await act(async () => { answer({ user: USER, session: SERVED }); });
    expect(auth.session).toBeNull();
    expect(auth.user).toBeNull();
  });
});
