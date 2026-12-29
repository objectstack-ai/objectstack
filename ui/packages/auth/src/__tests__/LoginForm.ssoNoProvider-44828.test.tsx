/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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

const answer = (status: number, body: object) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })));

describe('LoginForm, an email domain with no SSO provider', () => {
  it.each([
    ['the host\'s words', { ssoNoProviderText: 'Kein SSO-Anbieter.' }, 'Kein SSO-Anbieter.'],
    ['English by default', undefined, 'No SSO provider is configured for this email domain.'],
  ])('%s', async (_name, labels, words) => {
    // The server's own answer for such a domain, as plugin-auth's `objectql-adapter.test.ts` reads it.
    answer(404, { message: 'No provider found for the issuer' });
    render(<AuthProvider authUrl="/api/auth" client={client}><LoginForm labels={labels} /></AuthProvider>);
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ada@example.com' } });
    fireEvent.click(await screen.findByRole('button', { name: /SSO/ }));
    expect(await screen.findByText(words)).toBeInTheDocument();
  });

  it('CONTROL: another refusal keeps the reason the server gives', async () => {
    answer(403, { message: 'This provider is switched off.' });
    render(<AuthProvider authUrl="/api/auth" client={client}><LoginForm /></AuthProvider>);
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ada@example.com' } });
    fireEvent.click(await screen.findByRole('button', { name: /SSO/ }));
    expect(await screen.findByText('This provider is switched off.')).toBeInTheDocument();
  });
});
