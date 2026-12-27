// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Profile — the password card draws a refusal's localized sentence, not the
 * server's English one.
 *
 * A cloud-managed runtime, an SSO-only account and a pending SSO person are
 * refused a local password with 409 `RESOURCE_CONFLICT`. The set-password and
 * reset-password pages map that code through `passwordDoorRefusalMessages`
 * (app-shell); the profile page's password card set the server's `message`
 * instead, which is English in every language. These cases render the REAL
 * page and the REAL map; only the page's data hooks are stubbed, as in the
 * sibling profile suites. The translator echoes each call site's
 * `defaultValue` and is a spy, so a case can name the pack key it read.
 *
 * CONTROL: another code (a wrong current password) and a rejection with no
 * code keep the server's own message.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { ADAPTER, translate, auth, consoleLanguage } = vi.hoisted(() => ({
  consoleLanguage: { tag: 'en' },
  ADAPTER: { findOne: async () => ({ id: 'usr_1' }), update: async () => ({}) },
  translate: vi.fn((key: string, options?: Record<string, unknown>) =>
    String(options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_hole, name: string) =>
      String(options?.[name] ?? ''),
    ),
  ),
  auth: {
    hasPassword: true,
    changePassword: async (_current: string, _next: string, _options?: { revokeOtherSessions?: boolean }): Promise<void> => {},
    setInitialPassword: async (_next: string): Promise<void> => {},
    // The public auth config the password length rule reads (objectstack#40443).
    servedConfig: {} as Record<string, unknown>,
  },
}));

vi.mock('@object-ui/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/auth')>();
  return {
    ...actual,
    // The hook stands in as the real reader over `auth.servedConfig`; its own read
    // of `getAuthConfig()` is pinned in `@object-ui/auth`.
    usePasswordLengthRule: () => ({
      rule: actual.readPasswordLengthRule(auth.servedConfig),
      settled: true,
    }),
    useAuth: () => ({
      user: { id: 'usr_1', name: 'Ada', email: 'ada@example.com' },
      updateUser: async () => {},
      isLoading: false,
      changePassword: (current: string, next: string, options?: { revokeOtherSessions?: boolean }) =>
        auth.changePassword(current, next, options),
      setInitialPassword: (next: string) => auth.setInitialPassword(next),
      hasLocalPassword: async () => auth.hasPassword,
    }),
  };
});

vi.mock('@object-ui/fields', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useUpload: () => ({ upload: async () => ({ url: '' }) }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: translate, language: consoleLanguage.tag, offerableLanguages: ['en'] }),
}));

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ADAPTER,
}));

vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ isLoaded: true, checkField: () => true }),
}));

// Imported after the mocks so the page picks them up.
const { ProfilePage } = await import('../ProfilePage');

const SERVER_TEXT = 'This environment is cloud-managed: no local password is set or reset here.';
const LOCALIZED =
  "This deployment signs you in through its identity provider, so no password is set or reset here. Sign in with the identity provider's button on the sign-in page.";

function refusal(message: string, code?: string): Error {
  const err = new Error(message) as Error & { code?: string; status?: number };
  if (code) err.code = code;
  err.status = 409;
  return err;
}

afterEach(() => {
  cleanup();
  translate.mockClear();
  auth.hasPassword = true;
  auth.changePassword = async () => {};
  auth.setInitialPassword = async () => {};
  auth.servedConfig = {};
  consoleLanguage.tag = 'en';
});

async function submit(kind: 'change' | 'set'): Promise<HTMLElement> {
  render(<ProfilePage />);
  const action = kind === 'change' ? 'Change password' : 'Set password';
  const button = await screen.findByRole('button', { name: action });
  await waitFor(() => expect(button).toBeEnabled());
  if (kind === 'change') {
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-password-1' } });
  }
  fireEvent.change(document.getElementById('new-password')!, { target: { value: 'new-password-1' } });
  fireEvent.change(document.getElementById('confirm-password')!, { target: { value: 'new-password-1' } });
  fireEvent.click(button);
  return button;
}

describe('profile password card — RESOURCE_CONFLICT draws the password-door sentence', () => {
  it('set-password: the localized sentence, read from the password-door pack key', async () => {
    auth.hasPassword = false;
    auth.setInitialPassword = async () => { throw refusal(SERVER_TEXT, 'RESOURCE_CONFLICT'); };
    await submit('set');
    expect(await screen.findByText(LOCALIZED)).toBeInTheDocument();
    expect(screen.queryByText(SERVER_TEXT)).not.toBeInTheDocument();
    expect(translate).toHaveBeenCalledWith('auth.login.errors.managedPasswordReset', expect.anything());
  });

  it('change-password: the localized sentence too', async () => {
    auth.changePassword = async () => { throw refusal(SERVER_TEXT, 'RESOURCE_CONFLICT'); };
    await submit('change');
    expect(await screen.findByText(LOCALIZED)).toBeInTheDocument();
    expect(screen.queryByText(SERVER_TEXT)).not.toBeInTheDocument();
  });

  it('CONTROL: another code (a wrong current password) keeps the server message', async () => {
    auth.changePassword = async () => { throw refusal('Invalid password', 'INVALID_PASSWORD'); };
    await submit('change');
    expect(await screen.findByText('Invalid password')).toBeInTheDocument();
    expect(screen.queryByText(LOCALIZED)).not.toBeInTheDocument();
  });

  it('CONTROL: a rejection without a code keeps its message', async () => {
    auth.hasPassword = false;
    auth.setInitialPassword = async () => { throw new Error('Set password failed with status 500'); };
    await submit('set');
    expect(await screen.findByText('Set password failed with status 500')).toBeInTheDocument();
    expect(screen.queryByText(LOCALIZED)).not.toBeInTheDocument();
  });
});

// The change-password request states the browser's language, not the console's
// (`createAuthClient`), so the console's own sentence wins where it has one and
// the server's `userMessage` covers the codes it does not map.
describe('profile password card — a refusal in a console that is not in English', () => {
  const WRONG = 'The password you entered is incorrect. Check it and try again.';
  it.each([
    ['ja', 'INVALID_PASSWORD', 'server sentence', WRONG],
    ['ja', 'RESOURCE_CONFLICT', 'server sentence', LOCALIZED],
    ['ja', 'PASSWORD_REUSE', 'server sentence', 'server sentence'],
    ['ja', 'PASSWORD_REUSE', undefined, 'server text'],
    // English reads as before, whatever language the browser asked in.
    ['en', 'INVALID_PASSWORD', 'server sentence', 'server text'],
    ['en', 'PASSWORD_REUSE', 'server sentence', 'server text'],
  ])('%s console, %s, userMessage %s', async (language, code, userMessage, shown) => {
    consoleLanguage.tag = language;
    auth.changePassword = async () => { throw Object.assign(refusal('server text', code), { userMessage }); };
    await submit('change');
    expect(await screen.findByText(shown)).toBeInTheDocument();
  });
});

// objectstack#40443 — the password card states the length rule the server
// serves under the new-password field and refuses a password outside it before
// any request. A server that serves no rule keeps today's card: no line, and
// the old "at least 8" sentence for a short password.
describe('profile password card — the served password length rule (objectstack#40443)', () => {
  async function submitWith(password: string) {
    render(<ProfilePage />);
    const button = await screen.findByRole('button', { name: 'Change password' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-password-1' } });
    fireEvent.change(document.getElementById('new-password')!, { target: { value: password } });
    fireEvent.change(document.getElementById('confirm-password')!, { target: { value: password } });
    fireEvent.submit(button.closest('form')!);
  }

  it('states a served minimum of 12 and refuses 11 characters before any request', async () => {
    auth.servedConfig = { emailPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 } };
    const changePassword = vi.fn(async () => {});
    auth.changePassword = changePassword;
    await submitWith('a'.repeat(11));
    expect(document.getElementById('new-password')).toHaveAccessibleDescription('Use at least 12 characters.');
    expect(await screen.findByText('This password is too short. Use at least 12 characters.')).toBeInTheDocument();
    expect(changePassword).not.toHaveBeenCalled();
  });

  it('refuses a password over a served maximum before any request', async () => {
    auth.servedConfig = { emailPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 20 } };
    const changePassword = vi.fn(async () => {});
    auth.changePassword = changePassword;
    await submitWith('a'.repeat(21));
    expect(await screen.findByText('This password is too long. Use at most 20 characters.')).toBeInTheDocument();
    expect(changePassword).not.toHaveBeenCalled();
  });

  it('a server that serves no rule keeps today\'s card (no line, the old minimum-8 sentence)', async () => {
    const changePassword = vi.fn(async () => {});
    auth.changePassword = changePassword;
    await submitWith('a'.repeat(7));
    expect(document.getElementById('new-password')).not.toHaveAttribute('aria-describedby');
    expect(await screen.findByText('Password must be at least 8 characters')).toBeInTheDocument();
    expect(changePassword).not.toHaveBeenCalled();
  });
});

// The card already refuses anything outside the served rule, so a server
// length refusal means the rule moved since the client read its config. The
// cached number is then wrong, so the server's refusal names no number.
describe('profile password card — a server length refusal names no number', () => {
  it('a served minimum of 12 and a server PASSWORD_TOO_SHORT refusal read the no-number sentence', async () => {
    auth.servedConfig = { emailPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 } };
    auth.changePassword = async () => { throw refusal('Password too short', 'PASSWORD_TOO_SHORT'); };
    render(<ProfilePage />);
    const button = await screen.findByRole('button', { name: 'Change password' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-password-1' } });
    fireEvent.change(document.getElementById('new-password')!, { target: { value: 'a'.repeat(12) } });
    fireEvent.change(document.getElementById('confirm-password')!, { target: { value: 'a'.repeat(12) } });
    fireEvent.click(button);
    expect(
      await screen.findByText(
        "This password is shorter than this system's minimum length. Choose a longer password, or ask your administrator what the minimum is.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('This password is too short. Use at least 12 characters.')).not.toBeInTheDocument();
    // The cached minimum is stale now: the field states no number.
    expect(document.getElementById('new-password')).not.toHaveAccessibleDescription('Use at least 12 characters.');
  });
});

describe('profile password card — a default password is refused by its cause (objectstack#43177)', () => {
  it.each([
    ['the cause', { details: { cause: 'dev_seed_password' } }, /^This is a default password meant for development only/],
    ['CONTROL: no cause', {}, 'server text'],
  ])('with %s', async (_label, extra, shown) => {
    auth.changePassword = async () => {
      throw Object.assign(refusal('server text', 'PASSWORD_POLICY_VIOLATION'), extra);
    };
    render(<ProfilePage />);
    const button = await screen.findByRole('button', { name: 'Change password' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-password-1' } });
    fireEvent.change(document.getElementById('new-password')!, { target: { value: 'a'.repeat(12) } });
    fireEvent.change(document.getElementById('confirm-password')!, { target: { value: 'a'.repeat(12) } });
    fireEvent.click(button);
    expect(await screen.findByText(shown)).toBeInTheDocument();
  });
});

describe('profile password card — a change ends the other sessions unless the person keeps them', () => {
  const OTHERS = { name: 'Sign out other devices' };

  async function fill() {
    const button = await screen.findByRole('button', { name: 'Change password' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-password-1' } });
    fireEvent.change(document.getElementById('new-password')!, { target: { value: 'new-password-1' } });
    fireEvent.change(document.getElementById('confirm-password')!, { target: { value: 'new-password-1' } });
    return button;
  }

  it('the box is ticked to start with, and the change ends them', async () => {
    const changePassword = vi.fn(async () => {});
    auth.changePassword = changePassword;
    render(<ProfilePage />);
    const button = await fill();
    expect(screen.getByRole('checkbox', OTHERS)).toBeChecked();
    fireEvent.click(button);
    expect(await screen.findByText('Password changed.')).toBeInTheDocument();
    expect(changePassword).toHaveBeenCalledWith('old-password-1', 'new-password-1', { revokeOtherSessions: true });
  });

  it('clearing the box keeps them, for that change only', async () => {
    const changePassword = vi.fn(async () => {});
    auth.changePassword = changePassword;
    render(<ProfilePage />);
    const button = await fill();
    fireEvent.click(screen.getByRole('checkbox', OTHERS));
    fireEvent.click(button);
    expect(await screen.findByText('Password changed.')).toBeInTheDocument();
    expect(changePassword).toHaveBeenCalledWith('old-password-1', 'new-password-1', { revokeOtherSessions: false });
    expect(screen.getByRole('checkbox', OTHERS)).toBeChecked();
  });

  it('setting a first password offers no such choice', async () => {
    auth.hasPassword = false;
    render(<ProfilePage />);
    await screen.findByRole('button', { name: 'Set password' });
    expect(screen.queryByRole('checkbox', OTHERS)).not.toBeInTheDocument();
  });
});
