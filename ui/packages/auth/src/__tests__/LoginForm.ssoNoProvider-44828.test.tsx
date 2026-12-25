/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
/**
 * objectstack#44828 — the sentence for an email domain with no SSO provider
 * is a label like the form's others: the host's words, the English without.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { LoginForm } from '../LoginForm';
import type { AuthClient } from '../types';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const client = {
  getSession: vi.fn().mockResolvedValue(null),
  getConfig: vi.fn().mockResolvedValue({ features: { sso: true } }),
} as unknown as AuthClient;

describe('LoginForm, an email domain with no SSO provider', () => {
  it.each([
    ['the host\'s words', { ssoNoProviderText: 'Kein SSO-Anbieter.' }, 'Kein SSO-Anbieter.'],
    ['English by default', undefined, 'No SSO provider is configured for this email domain.'],
  ])('%s', async (_name, labels, words) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } })));
    render(<AuthProvider authUrl="/api/auth" client={client}><LoginForm labels={labels} /></AuthProvider>);
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ada@example.com' } });
    fireEvent.click(await screen.findByRole('button', { name: /SSO/ }));
    expect(await screen.findByText(words)).toBeInTheDocument();
  });
});
