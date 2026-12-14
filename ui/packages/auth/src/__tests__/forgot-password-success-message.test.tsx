/**
 * objectui#4135 — the maintainer's 2026-08-11 ruling converged
 * `auth.forgotPassword.successDescription`'s downstream-filled hole on
 * SINGLE braces (`{email}`), matching the repo-wide convention that `{{x}}`
 * is reserved for i18next and any hole a component fills itself (after
 * `t()` has already returned) is spelled `{x}` — outside i18next's syntax,
 * safe by construction.
 *
 * This pins `ForgotPasswordForm`'s two-stage substitution itself: the
 * `{email}` marker is filled exactly once, on both label paths the
 * component can reach (its own built-in default, and a caller-supplied
 * translated label), and a label with no marker at all falls back to the
 * append branch — also exactly once. The regression this guards against is
 * the one the issue named: a call site that mistakenly passes `email` as
 * an i18next interpolation argument would (with the old `{{email}}`
 * spelling) let i18next consume the hole, so `includes('{{email}}')` would
 * then miss and the fallback branch would append the address a SECOND
 * time — `...link to a@b.com. Please check your inbox. a@b.com`. With the
 * single-brace spelling this is no longer reachable: `{email}` is not
 * i18next syntax, so i18next never touches it regardless of what argument
 * a call site passes, and the marker always survives to the component.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { ForgotPasswordForm } from '../ForgotPasswordForm';
import type { AuthClient, AuthPublicConfig } from '../types';

function createMockClient(overrides: Partial<AuthClient> = {}): AuthClient {
  return {
    signIn: vi.fn(),
    signUp: vi.fn(),
    signOut: vi.fn(),
    getSession: vi.fn().mockResolvedValue(null),
    forgotPassword: vi.fn().mockResolvedValue(undefined),
    resetPassword: vi.fn().mockResolvedValue(undefined),
    getConfig: vi.fn().mockResolvedValue({} as AuthPublicConfig),
    ...overrides,
  } as unknown as AuthClient;
}

function renderForgotPassword(props: React.ComponentProps<typeof ForgotPasswordForm> = {}) {
  return render(
    <AuthProvider authUrl="/api/auth" client={createMockClient()}>
      <ForgotPasswordForm {...props} />
    </AuthProvider>,
  );
}

async function submit(email: string) {
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: email } });
  fireEvent.click(screen.getByRole('button', { name: 'Send Reset Link' }));
}

/** Every occurrence of `needle` in `haystack` — a double-append shows up as 2. */
function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe('ForgotPasswordForm — success message substitution (objectui#4135)', () => {
  it("fills the component's own built-in {email} marker exactly once (no labels prop)", async () => {
    renderForgotPassword();
    await submit('user@example.com');

    const description = await screen.findByText(/password reset link/i);
    expect(occurrences(description.textContent ?? '', 'user@example.com')).toBe(1);
    // No leftover marker in either spelling.
    expect(description.textContent).not.toMatch(/\{email\}|\{\{email\}\}/);
  });

  it('fills a caller-supplied translated {email} marker exactly once', async () => {
    renderForgotPassword({
      labels: {
        successDescription: 'We mailed a reset link to {email} — check your inbox.',
      },
    });
    await submit('translated@example.com');

    const description = await screen.findByText(/we mailed a reset link/i);
    expect(occurrences(description.textContent ?? '', 'translated@example.com')).toBe(1);
    expect(description.textContent).not.toMatch(/\{email\}/);
  });

  it('appends the address exactly once when the label carries no marker at all', async () => {
    renderForgotPassword({
      labels: { successDescription: 'Check your inbox for the reset link.' },
    });
    await submit('noholes@example.com');

    const description = await screen.findByText(/check your inbox/i);
    expect(occurrences(description.textContent ?? '', 'noholes@example.com')).toBe(1);
  });

  it('positive control: never pastes the address twice, the double-append shape the issue described', async () => {
    // The failure mode objectui#4135 named: a label whose hole i18next has
    // already consumed carries no marker of any kind by the time it reaches
    // the component (exactly what "passing `email` to `t()`" would produce
    // under the OLD `{{email}}` spelling). That falls to the append branch —
    // which must still paste the address only once, not zero and not twice.
    renderForgotPassword({
      labels: {
        successDescription: "We've already sent a link — no marker left to fill here.",
      },
    });
    await submit('control@example.com');

    const description = await screen.findByText(/no marker left to fill/i);
    expect(occurrences(description.textContent ?? '', 'control@example.com')).toBe(1);
  });
});

/**
 * objectstack#30366 — on a deployment that sends no mail the success screen
 * must not say a reset link was sent. The server reports this as
 * `features.emailDelivery` on `/auth/config`; only an explicit `false` swaps
 * the text, and the swap depends on the deployment alone, so a known and an
 * unknown address read the same (no account-existence oracle).
 */
describe('ForgotPasswordForm — success screen on a deployment that sends no mail (objectstack#30366)', () => {
  function renderWithConfig(
    getConfig: AuthClient['getConfig'],
    props: React.ComponentProps<typeof ForgotPasswordForm> = {},
  ) {
    const client = createMockClient({ getConfig });
    const view = render(
      <AuthProvider authUrl="/api/auth" client={client}>
        <ForgotPasswordForm {...props} />
      </AuthProvider>,
    );
    return { client, view };
  }

  const noMail = () => vi.fn().mockResolvedValue({ features: { emailDelivery: false } } as AuthPublicConfig);

  it('says a reset link cannot be emailed and to ask an administrator when emailDelivery is false', async () => {
    const getConfig = noMail();
    renderWithConfig(getConfig);
    await waitFor(() => expect(getConfig).toHaveBeenCalled());
    await submit('someone@example.com');

    expect(await screen.findByText("A reset link can't be emailed here")).toBeTruthy();
    const description = screen.getByText(/doesn't send email/);
    expect(description.textContent).toMatch(/administrator/);
    expect(description.textContent).toContain('Setup → Users & Organization → Users');
    expect(description.textContent).not.toContain('someone@example.com');
    expect(screen.queryByText('Check your email')).toBeNull();
    expect(screen.queryByText(/We've sent a password reset link/)).toBeNull();
  });

  it('reads a known and an unknown address the same: the text follows the deployment, not the address', async () => {
    // The reset request answers both alike (the server's no-oracle rule); the
    // screen must add no difference of its own, address substitution included.
    const screens: string[] = [];
    for (const address of ['known@example.com', 'nobody-here@example.com']) {
      const getConfig = noMail();
      const { client, view } = renderWithConfig(getConfig);
      await waitFor(() => expect(getConfig).toHaveBeenCalled());
      await submit(address);
      await screen.findByText("A reset link can't be emailed here");
      expect(client.forgotPassword).toHaveBeenCalledWith(address);
      screens.push(view.container.textContent ?? '');
      view.unmount();
    }
    expect(screens[0]).toBe(screens[1]);
    expect(screens[0]).not.toContain('@example.com');
  });

  it('gives the administrator, who has no one to ask, the server-side reset command', async () => {
    const getConfig = noMail();
    renderWithConfig(getConfig);
    await waitFor(() => expect(getConfig).toHaveBeenCalled());
    await submit('owner@example.com');

    const recovery = await screen.findByTestId('forgot-password-admin-recovery');
    expect(recovery.textContent).toMatch(/administrator/);
    expect(recovery.querySelector('code')?.textContent).toBe('objectstack user set-password <your email>');
    // The command names a placeholder, never the typed address.
    expect(recovery.textContent).not.toContain('owner@example.com');
  });

  it('uses caller-supplied translated labels for the administrator line', async () => {
    const getConfig = noMail();
    renderWithConfig(getConfig, {
      labels: { noDeliveryAdminHint: 'ADMIN HINT', noDeliveryAdminCommand: 'ADMIN COMMAND' },
    });
    await waitFor(() => expect(getConfig).toHaveBeenCalled());
    await submit('someone@example.com');

    const recovery = await screen.findByTestId('forgot-password-admin-recovery');
    expect(recovery.textContent).toContain('ADMIN HINT');
    expect(recovery.querySelector('code')?.textContent).toBe('ADMIN COMMAND');
  });

  it('uses caller-supplied translated labels for the no-delivery screen', async () => {
    const getConfig = noMail();
    renderWithConfig(getConfig, {
      labels: { noDeliveryTitle: 'NO-MAIL TITLE', noDeliveryDescription: 'NO-MAIL BODY' },
    });
    await waitFor(() => expect(getConfig).toHaveBeenCalled());
    await submit('someone@example.com');

    expect(await screen.findByText('NO-MAIL TITLE')).toBeTruthy();
    expect(screen.getByText('NO-MAIL BODY')).toBeTruthy();
  });

  // #40303 comment 2-2 — before submit the page already says what the success
  // face says; it never promises a link that cannot be sent.
  it('before submit, says no link can be emailed instead of promising one when emailDelivery is false', async () => {
    const getConfig = noMail();
    renderWithConfig(getConfig);
    expect(await screen.findByText(/doesn't send email/)).toBeTruthy();
    expect(screen.queryByText(/we'll send you a link/i)).toBeNull();
    expect(screen.getByLabelText('Email')).toBeTruthy();
  });

  it('CONTROL: before submit, keeps the "we\'ll send you a link" text when emailDelivery is true', async () => {
    const getConfig = vi.fn().mockResolvedValue({ features: { emailDelivery: true } } as AuthPublicConfig);
    renderWithConfig(getConfig);
    await waitFor(() => expect(getConfig).toHaveBeenCalled());
    expect(await screen.findByText(/we'll send you a link/i)).toBeTruthy();
    expect(screen.queryByText(/doesn't send email/)).toBeNull();
  });

  it.each([
    ['emailDelivery is true', () => vi.fn().mockResolvedValue({ features: { emailDelivery: true } } as AuthPublicConfig)],
    ['the server sends no emailDelivery key (older server)', () => vi.fn().mockResolvedValue({ features: {} } as AuthPublicConfig)],
    ['the config fetch fails', () => vi.fn().mockRejectedValue(new Error('offline'))],
  ])('keeps the "check your email" screen when %s', async (_label, makeGetConfig) => {
    const getConfig = makeGetConfig();
    renderWithConfig(getConfig);
    await waitFor(() => expect(getConfig).toHaveBeenCalled());
    await submit('someone@example.com');

    expect(await screen.findByText('Check your email')).toBeTruthy();
    expect(screen.getByText(/We've sent a password reset link to someone@example.com/)).toBeTruthy();
    expect(screen.queryByText("A reset link can't be emailed here")).toBeNull();
    expect(screen.queryByTestId('forgot-password-admin-recovery')).toBeNull();
  });
});

/**
 * objectstack#32645 — one reset request at a time. A fast double click fires
 * the form's submit twice before React re-renders, so a disabled button alone
 * cannot stop the second request; the handler ignores a submit while one is
 * pending, and takes the next one once that request has answered.
 */
describe('ForgotPasswordForm — a submit while a reset request is pending is ignored (objectstack#32645)', () => {
  /** A reset request the case answers by hand. */
  function pendingReset() {
    let settle!: { resolve: () => void; reject: (error: Error) => void };
    const forgotPassword = vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          settle = { resolve, reject };
        }),
    );
    return { forgotPassword, settle: () => settle };
  }

  function renderWith(forgotPassword: AuthClient['forgotPassword']) {
    const client = createMockClient({ forgotPassword });
    const view = render(
      <AuthProvider authUrl="/api/auth" client={client}>
        <ForgotPasswordForm />
      </AuthProvider>,
    );
    return { client, view };
  }

  it('two synchronous submits send one reset request', async () => {
    const reset = pendingReset();
    renderWith(reset.forgotPassword);
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'twice@example.com' } });
    const button = screen.getByRole('button', { name: 'Send Reset Link' });
    const form = button.closest('form') as HTMLFormElement;

    // Both in one synchronous turn: no render happens between them.
    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(reset.forgotPassword).toHaveBeenCalledTimes(1);
    expect(reset.forgotPassword).toHaveBeenCalledWith('twice@example.com');

    // While it is pending the button says so and cannot be pressed.
    const pendingButton = await screen.findByRole('button', { name: 'Sending…' });
    expect((pendingButton as HTMLButtonElement).disabled).toBe(true);

    reset.settle().resolve();
    expect(await screen.findByText('Check your email')).toBeTruthy();
    expect(reset.forgotPassword).toHaveBeenCalledTimes(1);
  });

  it('takes the next submit once the pending request has failed', async () => {
    const reset = pendingReset();
    renderWith(reset.forgotPassword);
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'retry@example.com' } });
    const form = screen.getByRole('button', { name: 'Send Reset Link' }).closest('form') as HTMLFormElement;

    fireEvent.submit(form);
    reset.settle().reject(new Error('Too many requests. Please try again later.'));
    expect(await screen.findByText('Too many requests. Please try again later.')).toBeTruthy();

    const button = screen.getByRole('button', { name: 'Send Reset Link' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.submit(form);
    expect(reset.forgotPassword).toHaveBeenCalledTimes(2);
  });
});

// objectstack#34171 — the form maps a refusal by `code` through its
// `errorMessages` prop, as `LoginForm` does: a cloud-managed runtime refuses the
// reset request with 409 `RESOURCE_CONFLICT`. A code the map lacks keeps the
// server's message.
describe('ForgotPasswordForm — a refusal is mapped by code through errorMessages (objectstack#34171)', () => {
  const MANAGED = 'Host text: sign in with the identity provider button.';

  async function bannerAfter(err: Error, errorMessages?: Record<string, string>): Promise<string> {
    const forgotPassword = vi.fn().mockRejectedValue(err);
    render(
      <AuthProvider authUrl="/api/auth" client={createMockClient({ forgotPassword })}>
        <ForgotPasswordForm errorMessages={errorMessages} />
      </AuthProvider>,
    );
    await submit('user@example.com');
    return (await screen.findByRole('alert')).textContent ?? '';
  }

  function coded(code: string, message: string): Error {
    const err = new Error(message) as Error & { code?: string };
    err.code = code;
    return err;
  }

  it('RESOURCE_CONFLICT shows the mapped sentence, not the server message', async () => {
    const text = await bannerAfter(coded('RESOURCE_CONFLICT', 'Server English sentence.'), { RESOURCE_CONFLICT: MANAGED });
    expect(text).toBe(MANAGED);
  });

  it('CONTROL: a code the map lacks keeps the server message', async () => {
    const text = await bannerAfter(coded('SOMETHING_ELSE', 'Server English sentence.'), { RESOURCE_CONFLICT: MANAGED });
    expect(text).toBe('Server English sentence.');
  });

  it('CONTROL: with no errorMessages the server message is shown as before', async () => {
    const text = await bannerAfter(coded('RESOURCE_CONFLICT', 'Server English sentence.'));
    expect(text).toBe('Server English sentence.');
  });
});
