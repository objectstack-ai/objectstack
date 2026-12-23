/**
 * The forced or expired password change states the served minimum under the
 * new-password field and refuses a password outside the served rule before
 * any request. A server length refusal names no number: the form already
 * refused anything outside the rule it read, so the server's rule has moved.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';

let served: Record<string, unknown> = {};
const changePassword = vi.fn(async (_current: string, _next: string, _options?: unknown) => {});
// The rule hook stands in as the real reader over `served`; its own read of
// `getAuthConfig()` is pinned in `@object-ui/auth`.
vi.mock('@object-ui/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/auth')>();
  return {
    ...actual,
    usePasswordLengthRule: () => ({ rule: actual.readPasswordLengthRule(served), settled: true }),
    useAuth: () => ({
      remediationRequired: { code: 'PASSWORD_EXPIRED', message: '' },
      setRemediationRequired: vi.fn(),
      changePassword,
      signOut: vi.fn(),
    }),
  };
});

import { RemediationOverlay } from '../RemediationOverlay';

async function submitWith(password: string, stated: string | null = 'Use at least 12 characters.') {
  render(<I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}><RemediationOverlay /></I18nProvider>);
  if (stated) await screen.findByText(stated);
  else await screen.findByLabelText('New password');
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-password-1' } });
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: password } });
  fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: password } });
  fireEvent.submit(screen.getByLabelText('New password').closest('form') as HTMLFormElement);
}

afterEach(() => { cleanup(); changePassword.mockReset(); });

describe('RemediationOverlay — the served password length rule', () => {
  it('states a served minimum of 12 and refuses 11 characters before any request', async () => {
    served = { emailPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 } };
    await submitWith('a'.repeat(11));
    expect(await screen.findByText('This password is too short. Use at least 12 characters.')).toBeTruthy();
    expect(screen.getByLabelText('New password').getAttribute('aria-describedby')).toBe('rem-new-rule');
    expect(changePassword).not.toHaveBeenCalled();
  });

  it('a server PASSWORD_TOO_SHORT refusal reads the no-number sentence', async () => {
    served = { emailPassword: { enabled: true, minPasswordLength: 12 } };
    changePassword.mockRejectedValueOnce(Object.assign(new Error('Password too short'), { code: 'PASSWORD_TOO_SHORT' }));
    await submitWith('a'.repeat(12));
    expect(await screen.findByText(/shorter than this system's minimum length/)).toBeTruthy();
    expect(screen.queryByText('Password too short')).toBeNull();
    // The cached minimum is stale now: the field states no number.
    expect(screen.queryByText('Use at least 12 characters.')).toBeNull();
    expect(changePassword).toHaveBeenCalledWith('old-password-1', 'a'.repeat(12), { revokeOtherSessions: true });
  });

  it('a default password reads its own sentence, and the stated rule stays (objectstack#43177)', async () => {
    served = { emailPassword: { enabled: true, minPasswordLength: 12 } };
    changePassword.mockRejectedValueOnce(
      Object.assign(new Error('server text'), { code: 'PASSWORD_POLICY_VIOLATION', details: { cause: 'dev_seed_password' } }),
    );
    await submitWith('a'.repeat(12));
    expect(await screen.findByText(/^This is a default password meant for development only/)).toBeTruthy();
    expect(screen.queryByText('server text')).toBeNull();
    expect(screen.getByText('Use at least 12 characters.')).toBeTruthy();
  });

  it('a server that serves no rule states nothing and sends the password as today', async () => {
    served = { emailPassword: { enabled: true } };
    await submitWith('abc', null);
    expect(screen.queryByText(/Use at least/)).toBeNull();
    expect(screen.getByLabelText('New password').hasAttribute('aria-describedby')).toBe(false);
    await waitFor(() => expect(changePassword).toHaveBeenCalledWith('old-password-1', 'abc', { revokeOtherSessions: true }));
  });
});
