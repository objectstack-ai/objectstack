/**
 * objectstack#34171 — a cloud-managed runtime refuses the reset-password and
 * set-password doors with 409 `RESOURCE_CONFLICT`, because no local password is
 * set or reset there for anyone. The console's two pages show that refusal in
 * the session's language, pointing at the identity provider's button, through
 * app-shell's `passwordDoorRefusalMessages`. Any other refusal keeps the
 * server's text. Only `useAuth` and the toast are replaced; the pages, the
 * refusal map and the zh pack are real.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales, registerBuiltInLocales } from '@object-ui/i18n/locales';

let authState: Record<string, unknown>;
// The public auth config the pages' password length rule reads
// (objectstack#40443). The rule hook stands in here as the real reader over
// this config; the hook's own read of `getAuthConfig()` is pinned in
// `@object-ui/auth` (`passwordLengthRule-40443.test.tsx`).
let servedConfig: Record<string, unknown> = {};
vi.mock('@object-ui/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/auth')>();
  return {
    ...actual,
    useAuth: () => authState,
    usePasswordLengthRule: () => ({ rule: actual.readPasswordLengthRule(servedConfig), settled: true }),
  };
});

vi.mock('sonner', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, toast: { success: vi.fn(), error: vi.fn() } };
});

const { ResetPasswordPage } = await import('../ResetPasswordPage');
const { SetPasswordPage } = await import('../SetPasswordPage');

registerBuiltInLocales();

const zh = builtInLocales['zh-Hans'].auth;
const SERVER_TEXT = 'This environment is cloud-managed: no local password is set or reset here.';

function coded(code: string, message: string): Error {
  const err = new Error(message) as Error & { code?: string; status?: number };
  err.code = code;
  return err;
}

function renderAt(path: string, page: React.ReactElement) {
  render(
    <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter initialEntries={[path]}>{page}</MemoryRouter>
    </I18nProvider>,
  );
}

async function fillAndSubmit(labels: { newPassword: string; confirmPassword: string; submit: string }) {
  await userEvent.type(await screen.findByLabelText(labels.newPassword), 'new-password-1');
  await userEvent.type(screen.getByLabelText(labels.confirmPassword), 'new-password-1');
  await userEvent.click(screen.getByRole('button', { name: labels.submit }));
}

/** The description of the one error toast the page raised. */
async function toastDescription(): Promise<unknown> {
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
  return (vi.mocked(toast.error).mock.calls[0][1] as { description?: unknown } | undefined)?.description;
}

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(toast.error).mockClear();
  servedConfig = {};
});

afterEach(() => {
  cleanup();
});

describe('ResetPasswordPage — a cloud-managed refusal is localized (objectstack#34171)', () => {
  async function refusedWith(err: Error): Promise<unknown> {
    authState = { resetPassword: vi.fn().mockRejectedValue(err) };
    renderAt('/reset-password?token=tok', <ResetPasswordPage />);
    await fillAndSubmit(zh.resetPassword);
    return toastDescription();
  }

  it('RESOURCE_CONFLICT shows the localized reset sentence, not the server text', async () => {
    expect(await refusedWith(coded('RESOURCE_CONFLICT', SERVER_TEXT))).toBe(zh.login.errors.managedPasswordReset);
  });

  it('CONTROL: another refusal keeps its server message', async () => {
    expect(await refusedWith(coded('INVALID_TOKEN', 'Invalid token'))).toBe('Invalid token');
  });
});

describe('SetPasswordPage — a cloud-managed refusal is localized (objectstack#34171)', () => {
  async function refusedWith(err: Error): Promise<unknown> {
    authState = {
      user: { id: 'u1', name: 'Dana', email: 'dana@example.com' },
      isLoading: false,
      setInitialPassword: vi.fn().mockRejectedValue(err),
    };
    renderAt('/set-password', <SetPasswordPage />);
    await fillAndSubmit(zh.setPassword);
    return toastDescription();
  }

  it('RESOURCE_CONFLICT shows the localized reset sentence, not the server text', async () => {
    expect(await refusedWith(coded('RESOURCE_CONFLICT', SERVER_TEXT))).toBe(zh.login.errors.managedPasswordReset);
  });

  it('CONTROL: another refusal keeps its server message', async () => {
    expect(await refusedWith(coded('CREDENTIAL_ACCOUNT_EXISTS', 'A password is already set'))).toBe(
      'A password is already set',
    );
  });
});

// The same code has two self-hosted producers on these doors (plugin-auth
// `sso-only-local-password.ts`, `pending-sso-marker.ts`). The sentence is true
// for their reader too, so the mapping stands for them: an SSO-only refusal of
// an IdP-provisioned account shows the same localized sentence.
describe('Reset and set-password pages — a self-hosted SSO-only refusal shows the same sentence (objectstack#34171)', () => {
  const SSO_ONLY_RESET =
    'This environment is in SSO-only mode and your account is provisioned by your identity provider, so you sign in '
    + 'through single sign-on and your local password cannot be reset here. Sign in with SSO. No password was set.';
  const SSO_ONLY_SET =
    'This environment is in SSO-only mode and your account is provisioned by your identity provider, so you sign in '
    + 'through single sign-on and a local password cannot be set for you here. Sign in with SSO. No password was set.';

  it('reset-password: the SSO-only 409 RESOURCE_CONFLICT shows the localized reset sentence', async () => {
    authState = { resetPassword: vi.fn().mockRejectedValue(coded('RESOURCE_CONFLICT', SSO_ONLY_RESET)) };
    renderAt('/reset-password?token=tok', <ResetPasswordPage />);
    await fillAndSubmit(zh.resetPassword);
    expect(await toastDescription()).toBe(zh.login.errors.managedPasswordReset);
  });

  it('set-password: the SSO-only 409 RESOURCE_CONFLICT shows the localized reset sentence', async () => {
    authState = {
      user: { id: 'u1', name: 'Dana', email: 'dana@example.com' },
      isLoading: false,
      setInitialPassword: vi.fn().mockRejectedValue(coded('RESOURCE_CONFLICT', SSO_ONLY_SET)),
    };
    renderAt('/set-password', <SetPasswordPage />);
    await fillAndSubmit(zh.setPassword);
    expect(await toastDescription()).toBe(zh.login.errors.managedPasswordReset);
  });
});

// objectstack#40443 — the reset and set-password pages state the password
// length rule the server serves under the new-password field and refuse a
// password outside it before any request, in the session's language. A server
// that serves no rule keeps today's page: no line, and the field's minimum of 8.
describe('Reset and set-password pages — the served password length rule (objectstack#40443)', () => {
  const rule = builtInLocales['zh-Hans'].auth.passwordRule;
  const zhLine = (min: number) => rule.atLeast.replace('{{min}}', String(min));

  async function typePair(labels: { newPassword: string; confirmPassword: string; submit: string }, password: string) {
    await userEvent.type(await screen.findByLabelText(labels.newPassword), password);
    await userEvent.type(screen.getByLabelText(labels.confirmPassword), password);
    await userEvent.click(screen.getByRole('button', { name: labels.submit }));
  }

  /** Submit without the browser's own constraint check, as `noValidate` would. */
  async function submitPair(labels: { newPassword: string; confirmPassword: string; submit: string }, password: string) {
    const field = await screen.findByLabelText(labels.newPassword);
    await userEvent.type(field, password);
    await userEvent.type(screen.getByLabelText(labels.confirmPassword), password);
    fireEvent.submit(field.closest('form')!);
  }

  it('reset: states a served minimum of 12 under the field and refuses 11 characters before any request', async () => {
    servedConfig = { emailPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 } };
    const resetPassword = vi.fn().mockResolvedValue(undefined);
    authState = { resetPassword };
    renderAt('/reset-password?token=tok', <ResetPasswordPage />);

    const field = await screen.findByLabelText(zh.resetPassword.newPassword);
    expect(screen.getByText(zhLine(12))).toBeInTheDocument();
    expect(field).toHaveAttribute('minlength', '12');
    expect(field).toHaveAccessibleDescription(zhLine(12));

    await submitPair(zh.resetPassword, 'a'.repeat(11));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe(rule.tooShort.replace('{{min}}', '12'));
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it('reset: CONTROL: 12 characters under a served minimum of 12 are sent', async () => {
    servedConfig = { emailPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 } };
    const resetPassword = vi.fn().mockResolvedValue(undefined);
    authState = { resetPassword };
    renderAt('/reset-password?token=tok', <ResetPasswordPage />);
    await typePair(zh.resetPassword, 'a'.repeat(12));
    await waitFor(() => expect(resetPassword).toHaveBeenCalledWith('tok', 'a'.repeat(12)));
  });

  it('reset: refuses a password over a served maximum before any request', async () => {
    servedConfig = { emailPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 20 } };
    const resetPassword = vi.fn().mockResolvedValue(undefined);
    authState = { resetPassword };
    renderAt('/reset-password?token=tok', <ResetPasswordPage />);
    await submitPair(zh.resetPassword, 'a'.repeat(21));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe(rule.tooLong.replace('{{max}}', '20'));
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it('reset: a server that serves no rule keeps today\'s page (no line, minimum 8)', async () => {
    authState = { resetPassword: vi.fn().mockResolvedValue(undefined) };
    renderAt('/reset-password?token=tok', <ResetPasswordPage />);
    const field = await screen.findByLabelText(zh.resetPassword.newPassword);
    expect(field).toHaveAttribute('minlength', '8');
    expect(field).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByText(zhLine(8))).toBeNull();
  });

  it('set-password: states a served minimum of 12 and refuses 11 characters before any request', async () => {
    servedConfig = { emailPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 } };
    const setInitialPassword = vi.fn().mockResolvedValue(undefined);
    authState = { user: { id: 'u1', name: 'Dana', email: 'dana@example.com' }, isLoading: false, setInitialPassword };
    renderAt('/set-password', <SetPasswordPage />);

    const field = await screen.findByLabelText(zh.setPassword.newPassword);
    expect(field).toHaveAccessibleDescription(zhLine(12));
    expect(field).toHaveAttribute('minlength', '12');
    await submitPair(zh.setPassword, 'a'.repeat(11));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe(rule.tooShort.replace('{{min}}', '12'));
    expect(setInitialPassword).not.toHaveBeenCalled();
  });

  it('set-password: a server that serves no rule keeps today\'s page (no line, minimum 8)', async () => {
    authState = {
      user: { id: 'u1', name: 'Dana', email: 'dana@example.com' },
      isLoading: false,
      setInitialPassword: vi.fn().mockResolvedValue(undefined),
    };
    renderAt('/set-password', <SetPasswordPage />);
    const field = await screen.findByLabelText(zh.setPassword.newPassword);
    expect(field).toHaveAttribute('minlength', '8');
    expect(field).not.toHaveAttribute('aria-describedby');
  });
});

// The form already refuses anything outside the served rule, so a server
// length refusal means the rule moved since the client read its config (an
// administrator raised the minimum from 8 to 12 while the page was open). The
// cached number is then wrong, so the server's refusal names no number.
describe('Reset and set-password pages — a server length refusal names no number', () => {
  const tooShort = coded('PASSWORD_TOO_SHORT', 'Password too short');

  it('reset: a served minimum of 12 and a server PASSWORD_TOO_SHORT refusal read the no-number sentence', async () => {
    servedConfig = { emailPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 } };
    authState = { resetPassword: vi.fn().mockRejectedValue(tooShort) };
    renderAt('/reset-password?token=tok', <ResetPasswordPage />);
    await fillAndSubmit(zh.resetPassword);
    const description = await toastDescription();
    expect(description).toBe(zh.login.errors.passwordTooShort);
    expect(String(description)).not.toMatch(/\d/);
    // The cached minimum is stale now: the field states no number.
    expect(screen.queryByText(zh.passwordRule.atLeast.replace('{{min}}', '12'))).toBeNull();
  });

  it('set-password: a served minimum of 12 and a server PASSWORD_TOO_SHORT refusal read the no-number sentence', async () => {
    servedConfig = { emailPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 } };
    authState = {
      user: { id: 'u1', name: 'Dana', email: 'dana@example.com' },
      isLoading: false,
      setInitialPassword: vi.fn().mockRejectedValue(tooShort),
    };
    renderAt('/set-password', <SetPasswordPage />);
    await typeSetPair('a'.repeat(12));
    const description = await toastDescription();
    expect(description).toBe(zh.login.errors.passwordTooShort);
    expect(String(description)).not.toMatch(/\d/);
    // The cached minimum is stale now: the field states no number.
    expect(screen.queryByText(zh.passwordRule.atLeast.replace('{{min}}', '12'))).toBeNull();
  });

  async function typeSetPair(password: string) {
    await userEvent.type(await screen.findByLabelText(zh.setPassword.newPassword), password);
    await userEvent.type(screen.getByLabelText(zh.setPassword.confirmPassword), password);
    await userEvent.click(screen.getByRole('button', { name: zh.setPassword.submit }));
  }
});

// objectstack#43177 — a default password shares its code with the
// password-class rule; only `details.cause` picks the localized sentence.
describe('Reset and set-password pages — a default password is refused in the reader\'s language (objectstack#43177)', () => {
  const byDefaultPassword = Object.assign(coded('PASSWORD_POLICY_VIOLATION', 'server text'), {
    details: { cause: 'dev_seed_password' },
  });

  it.each([
    ['the cause', byDefaultPassword, zh.login.errors.defaultPasswordChoice],
    ['CONTROL: no cause', coded('PASSWORD_POLICY_VIOLATION', 'use three classes'), 'use three classes'],
  ])('reset, with %s', async (_label, err, shown) => {
    authState = { resetPassword: vi.fn().mockRejectedValue(err) };
    renderAt('/reset-password?token=tok', <ResetPasswordPage />);
    await fillAndSubmit(zh.resetPassword);
    expect(await toastDescription()).toBe(shown);
  });

  it('set-password', async () => {
    authState = {
      user: { id: 'u1', name: 'Dana', email: 'dana@example.com' },
      isLoading: false,
      setInitialPassword: vi.fn().mockRejectedValue(byDefaultPassword),
    };
    renderAt('/set-password', <SetPasswordPage />);
    await fillAndSubmit(zh.setPassword);
    expect(await toastDescription()).toBe(zh.login.errors.defaultPasswordChoice);
  });
});
