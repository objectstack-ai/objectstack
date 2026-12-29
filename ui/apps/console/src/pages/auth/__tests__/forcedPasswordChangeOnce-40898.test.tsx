/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40898 — on the console's own sign-in page, an employee whose
 * administrator issued a temporary password types it once: the page continues
 * into the new password instead of leaving for the full-screen form.
 *
 * Pinned here, on the page as shipped (real `AuthProvider`, real `LoginForm`,
 * a stub client whose session read answers the posture as plugin-auth's
 * `customSession` does):
 *  - after a typed sign-in that reads `PASSWORD_RESET_REQUIRED`, the card asks
 *    for the new password, nothing asks for the temporary one again, and the
 *    page does not leave; the change sends the password typed at sign-in, and
 *    only then does the page land where a sign-in lands;
 *  - "Sign out instead" ends the session and the page stays on its form;
 *  - CONTROL: a person who comes back later already holding a session (the
 *    posture read on arrival) is not shown the step: the page hands over as it
 *    always did, and the full-screen form meets them in the console.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '@object-ui/auth';
import type { AuthClient } from '@object-ui/auth';
import { LoginPage } from '../LoginPage';
import { withConsoleBase } from '../../../utils/consoleBase';
import { serveDeploymentWithOwner } from '../../../__tests__/helpers/ownerProbeDouble';

// objectstack#32021 — the page asks whether this deployment has an owner; this one has.
serveDeploymentWithOwner();

const EMAIL = 'issued@example.com';
const TEMPORARY = 'Temp0rary!Issued-Pass';
const CHOSEN = 'Ch0sen!ByThe-User-2026';
const USER = { id: 'u1', name: 'Issued User', email: EMAIL };
const HELD_USER = { ...USER, authGate: { code: 'PASSWORD_RESET_REQUIRED', message: 'Change your password.' } };

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/**
 * `arrival` is the session held when the page opens (`null` = signed out);
 * a sign-in opens a held one, whose read reports the forced change until the
 * password is changed.
 */
function createMockClient(arrival: unknown = null) {
  let current: unknown = arrival;
  const client = {
    getSession: vi.fn(async () => current),
    getConfig: vi.fn().mockResolvedValue({ emailPassword: { enabled: true } }),
    signIn: vi.fn(async () => {
      current = { user: HELD_USER, session: { token: 'held-token' } };
      return { user: USER, session: { token: 'held-token' } };
    }),
    changePassword: vi.fn(async () => {
      current = { user: USER, session: { token: 'held-token' } };
    }),
    signOut: vi.fn(async () => {
      current = null;
    }),
  };
  return client as typeof client & AuthClient;
}

function renderLogin(client: AuthClient) {
  window.history.replaceState({}, '', '/login');
  return render(
    <AuthProvider authUrl="/api/v1/auth" client={client}>
      <MemoryRouter initialEntries={['/login']}>
        <LoginPage />
      </MemoryRouter>
    </AuthProvider>,
  );
}

async function signInWithTemporaryPassword() {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Email'), EMAIL);
  await user.type(screen.getByLabelText('Password'), TEMPORARY);
  await user.click(screen.getByRole('button', { name: 'Sign In' }));
  return user;
}

describe('console sign-in page — the temporary password is typed once (objectstack#40898)', () => {
  it('continues into the new password, and lands only once the password is changed', async () => {
    const client = createMockClient();
    renderLogin(client);

    const user = await signInWithTemporaryPassword();
    await screen.findByTestId('forced-password-change');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('You must change your password');
    // Nothing asks for the temporary password again, and the page has not left.
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.queryByLabelText(/temporary|current/i)).toBeNull();
    expect(window.location.assign).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('New password'), CHOSEN);
    await user.type(screen.getByLabelText('Confirm new password'), CHOSEN);
    await user.click(screen.getByRole('button', { name: 'Change password & continue' }));

    await waitFor(() => expect(window.location.assign).toHaveBeenCalledWith(withConsoleBase('/')));
    expect(client.changePassword).toHaveBeenCalledWith(TEMPORARY, CHOSEN, { revokeOtherSessions: true });
    expect(client.signIn).toHaveBeenCalledTimes(1);
  });

  it('“Sign out instead” ends the session; the page stays on its form and never lands', async () => {
    const client = createMockClient();
    renderLogin(client);

    const user = await signInWithTemporaryPassword();
    await user.click(await screen.findByTestId('forced-password-change-sign-out'));

    await screen.findByLabelText('Password');
    expect(client.signOut).toHaveBeenCalledTimes(1);
    expect(client.changePassword).not.toHaveBeenCalled();
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  it('CONTROL: someone coming back later with a held session hands over as before, with no step', async () => {
    const client = createMockClient({ user: HELD_USER, session: { token: 'held-token' } });
    renderLogin(client);

    await waitFor(() => expect(window.location.assign).toHaveBeenCalledWith(withConsoleBase('/')));
    expect(screen.queryByTestId('forced-password-change')).toBeNull();
    expect(client.signIn).not.toHaveBeenCalled();
    expect(client.changePassword).not.toHaveBeenCalled();
  });
});
