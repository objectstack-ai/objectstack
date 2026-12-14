/**
 * Tests for SocialSignInButtons — the provider buttons ("Continue with …").
 *
 * objectui#2458 item 1: clicking a provider button used to give ZERO feedback
 * while the `/sign-in/oauth2` round-trip was in flight, and a sign-in call
 * that resolved without navigating anywhere failed silently. The button must
 * show a pending state, block double-clicks, and surface failures inline.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { SocialSignInButtons } from '../SocialSignInButtons';
import type { AuthProviderInfo } from '@objectstack/spec/api';
import type { AuthClient, AuthPublicConfig, AuthSocialProvider } from '../types';

const PROVIDER_CONFIG: AuthPublicConfig = {
  socialProviders: [
    { id: 'objectstack-cloud', name: 'ObjectStack', enabled: true, type: 'oidc' },
  ],
};

function createMockClient(overrides: Partial<AuthClient> = {}): AuthClient {
  return {
    getSession: vi.fn().mockResolvedValue(null),
    getConfig: vi.fn().mockResolvedValue(PROVIDER_CONFIG),
    signInWithProvider: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as AuthClient;
}

function renderButtons(client: AuthClient) {
  return render(
    <AuthProvider authUrl="/api/auth" client={client}>
      <SocialSignInButtons mode="sign-in" />
    </AuthProvider>,
  );
}

const BUTTON = { name: /Continue with ObjectStack/ } as const;

describe('SocialSignInButtons — pending state + failure surfacing', () => {
  it('disables the button and marks it busy while sign-in is in flight', async () => {
    let resolveSignIn!: () => void;
    const signInWithProvider = vi.fn().mockImplementation(
      () => new Promise<void>((resolve) => { resolveSignIn = resolve; }),
    );
    renderButtons(createMockClient({ signInWithProvider }));

    const button = await screen.findByRole('button', BUTTON);
    fireEvent.click(button);

    await waitFor(() => {
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('aria-busy', 'true');
    });

    // Success ends in a full-page navigation — the button must NOT re-enable
    // during page teardown.
    resolveSignIn();
    await waitFor(() => expect(signInWithProvider).toHaveBeenCalledTimes(1));
    expect(button).toBeDisabled();
  });

  it('ignores clicks while a sign-in is already in flight (no double-submit)', async () => {
    const signInWithProvider = vi.fn().mockImplementation(() => new Promise<void>(() => {}));
    renderButtons(createMockClient({ signInWithProvider }));

    const button = await screen.findByRole('button', BUTTON);
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() => expect(signInWithProvider).toHaveBeenCalledTimes(1));
  });

  it('surfaces a failed sign-in as an inline alert and re-enables the button', async () => {
    const signInWithProvider = vi.fn().mockRejectedValue(
      new Error('Sign-in with "objectstack-cloud" did not return a redirect URL — please try again or contact your administrator.'),
    );
    renderButtons(createMockClient({ signInWithProvider }));

    const button = await screen.findByRole('button', BUTTON);
    fireEvent.click(button);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/did not return a redirect URL/);
    expect(button).not.toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'false');
  });
});

describe('SocialSignInButtons — per-provider icon (AuthProviderInfo.iconUrl)', () => {
  const ICON_URL = 'https://idp.example.com/mark.svg';

  function configWith(provider: AuthSocialProvider & Pick<AuthProviderInfo, 'iconUrl'>): AuthPublicConfig {
    return { socialProviders: [provider] };
  }

  it('draws the configured image on the button when the provider carries an iconUrl', async () => {
    const provider = { id: 'corp_sso', name: 'Corp SSO', enabled: true, type: 'oidc' as const, iconUrl: ICON_URL };
    const { container } = renderButtons(createMockClient({ getConfig: vi.fn().mockResolvedValue(configWith(provider)) }));

    const button = await screen.findByRole('button', { name: /Continue with Corp SSO/ });
    const img = button.querySelector('img');
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute('src', ICON_URL);
    // Decorative: the button's accessible name stays the provider label.
    expect(img).toHaveAttribute('alt', '');
    // The image host is a third party: no Referer leaves the sign-in page.
    expect(img).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(container.querySelectorAll('img')).toHaveLength(1);
  });

  it('draws today\'s default mark, no image, when the provider carries no iconUrl', async () => {
    const provider = { id: 'corp_sso', name: 'Corp SSO', enabled: true, type: 'oidc' as const };
    renderButtons(createMockClient({ getConfig: vi.fn().mockResolvedValue(configWith(provider)) }));

    const button = await screen.findByRole('button', { name: /Continue with Corp SSO/ });
    expect(button.querySelector('img')).toBeNull();
    // The letter tile an unknown provider id has always drawn.
    expect(button.querySelector('span.uppercase')?.textContent).toBe('c');
  });

  it('falls back to the default mark when the configured image fails to load', async () => {
    const provider = { id: 'corp_sso', name: 'Corp SSO', enabled: true, type: 'oidc' as const, iconUrl: ICON_URL };
    renderButtons(createMockClient({ getConfig: vi.fn().mockResolvedValue(configWith(provider)) }));

    const button = await screen.findByRole('button', { name: /Continue with Corp SSO/ });
    fireEvent.error(button.querySelector('img')!);
    await waitFor(() => expect(button.querySelector('img')).toBeNull());
    expect(button.querySelector('span.uppercase')?.textContent).toBe('c');
  });
});
