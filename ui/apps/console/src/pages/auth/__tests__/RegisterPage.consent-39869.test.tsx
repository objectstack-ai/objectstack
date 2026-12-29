/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39869 item 1 — the sign-up says, next to its button, what
 * creating the account agrees to.
 *
 * The terms and privacy links stood only in the footer under the card, so the
 * button that creates the account said nothing about them. The register page
 * now draws one sentence under its submit button naming both, linked to the
 * URLs the server's auth config serves (the footer's reader), one sentence per
 * set of links served, and nothing when none is served.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, within, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '@object-ui/auth';
import type { AuthClient } from '@object-ui/auth';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales, registerBuiltInLocales } from '@object-ui/i18n/locales';
import { RegisterPage } from '../RegisterPage';
import { serveDeploymentWithOwner } from '../../../__tests__/helpers/ownerProbeDouble';

// objectstack#32021 — the page asks whether this deployment has an owner; this one has.
serveDeploymentWithOwner();
registerBuiltInLocales();

afterEach(cleanup);

function renderRegister(config: Record<string, unknown>) {
  window.history.replaceState({}, '', '/register');
  const client = {
    getSession: vi.fn().mockResolvedValue(null),
    getConfig: vi.fn().mockResolvedValue(config),
  } as unknown as AuthClient;
  return render(
    <AuthProvider authUrl="/api/v1/auth" client={client}>
      <MemoryRouter initialEntries={['/register']}>
        <RegisterPage />
      </MemoryRouter>
    </AuthProvider>,
  );
}

const PRIVACY = 'https://legal.example.com/privacy';
const TERMS = '/legal/terms';

describe('RegisterPage — the consent line under the submit button (objectstack#39869)', () => {
  it('both links served: one sentence under the button, naming and linking both', async () => {
    renderRegister({ features: { privacyUrl: PRIVACY, termsUrl: TERMS } });

    await screen.findByLabelText('Confirm Password');
    const line = screen.getByTestId('register-consent');
    expect(line.textContent).toBe('By creating an account, you agree to the Terms of Service and the Privacy Policy.');
    // Inside the form, right after the button that creates the account.
    const submit = screen.getByRole('button', { name: 'Create Account' });
    expect(submit.nextElementSibling).toBe(line);
    expect(within(line).getByRole('link', { name: 'Terms of Service' }).getAttribute('href')).toBe(TERMS);
    const privacy = within(line).getByRole('link', { name: 'Privacy Policy' });
    expect(privacy.getAttribute('href')).toBe(PRIVACY);
    expect(privacy.getAttribute('rel')).toContain('noopener');
    // The footer keeps its own links.
    expect(within(screen.getByTestId('auth-footer')).getByRole('link', { name: 'Terms' })).toBeTruthy();
  });

  it('only the terms served: the sentence names the terms alone', async () => {
    renderRegister({ features: { termsUrl: TERMS } });

    await screen.findByLabelText('Confirm Password');
    const line = screen.getByTestId('register-consent');
    expect(line.textContent).toBe('By creating an account, you agree to the Terms of Service.');
    expect(within(line).queryByRole('link', { name: 'Privacy Policy' })).toBeNull();
  });

  it('only the privacy policy served: the sentence names it alone', async () => {
    renderRegister({ features: { privacyUrl: PRIVACY } });

    await screen.findByLabelText('Confirm Password');
    const line = screen.getByTestId('register-consent');
    expect(line.textContent).toBe('By creating an account, you acknowledge the Privacy Policy.');
    expect(within(line).queryByRole('link', { name: 'Terms of Service' })).toBeNull();
  });

  it('CONTROL: no link served, or none that is http(s) or same-origin: no line at all', async () => {
    renderRegister({ features: { privacyUrl: 'javascript:alert(1)', termsUrl: '//evil.example.com/terms' } });

    await screen.findByLabelText('Confirm Password');
    expect(screen.queryByTestId('register-consent')).toBeNull();
  });
});

// objectstack#40443 — the routed sign-up page states the password length rule
// the server serves, in the session's language: the pack's placeholder and
// too-short sentence carry a `{min}` hole that RegisterForm fills with the
// served minimum. A deployment that raises it to 12 shows 12 and refuses 11
// before any request; a server that serves no rule keeps 8.
describe('RegisterPage — the served password length rule, in zh (objectstack#40443)', () => {
  const zhRegister = builtInLocales['zh-Hans'].auth.register;

  function renderZh(config: Record<string, unknown>) {
    window.history.replaceState({}, '', '/register');
    const signUp = vi.fn().mockResolvedValue({ user: { id: 'u1' } });
    const client = {
      getSession: vi.fn().mockResolvedValue(null),
      getConfig: vi.fn().mockResolvedValue(config),
      signUp,
    } as unknown as AuthClient;
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }} persistLanguage={false}>
        <AuthProvider authUrl="/api/v1/auth" client={client}>
          <MemoryRouter initialEntries={['/register']}>
            <RegisterPage />
          </MemoryRouter>
        </AuthProvider>
      </I18nProvider>,
    );
    return signUp;
  }

  it('states a served minimum of 12 and refuses 11 characters before any request', async () => {
    const signUp = renderZh({ emailPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 } });
    const password = await screen.findByLabelText(zhRegister.passwordLabel);
    await waitFor(() =>
      expect(password.getAttribute('placeholder')).toBe(zhRegister.passwordPlaceholder.replace('{min}', '12')),
    );
    expect(password.getAttribute('placeholder')).toContain('12');

    fireEvent.change(screen.getByLabelText(zhRegister.nameLabel), { target: { value: 'Ada' } });
    fireEvent.change(screen.getByLabelText(zhRegister.emailLabel), { target: { value: 'ada@example.com' } });
    fireEvent.change(password, { target: { value: 'a'.repeat(11) } });
    fireEvent.change(screen.getByLabelText(zhRegister.confirmPasswordLabel), { target: { value: 'a'.repeat(11) } });
    fireEvent.click(screen.getByRole('button', { name: zhRegister.submitButton }));

    await waitFor(() => expect(password.getAttribute('aria-invalid')).toBe('true'));
    expect(document.getElementById(password.getAttribute('aria-describedby')!)?.textContent).toBe(
      zhRegister.passwordTooShortError.replace('{min}', '12'),
    );
    expect(signUp).not.toHaveBeenCalled();
  });

  it('a server that serves no rule keeps the minimum of 8', async () => {
    renderZh({ emailPassword: { enabled: true } });
    const password = await screen.findByLabelText(zhRegister.passwordLabel);
    expect(password.getAttribute('placeholder')).toBe(zhRegister.passwordPlaceholder.replace('{min}', '8'));
  });
});
