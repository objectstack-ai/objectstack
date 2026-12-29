/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40511 — the forgot-password header states the branch that is
 * shown. The email branch keeps the `description` prop (the reset link); the
 * SMS code branch states `labels.phoneDescription` instead, because that form
 * asks for a phone number and a code, not an address to mail a link to.
 */

import '@testing-library/jest-dom/vitest';
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { ForgotPasswordForm } from '../ForgotPasswordForm';
import type { AuthClient, AuthPublicConfig } from '../types';

const EMAIL_SUBTITLE = "Enter your email address and we'll send you a link to reset your password";
const PHONE_SUBTITLE = "Enter your phone number and we'll text you a verification code.";

function renderForm(props: React.ComponentProps<typeof ForgotPasswordForm> = {}) {
  const client = {
    signIn: vi.fn(),
    signUp: vi.fn(),
    signOut: vi.fn(),
    getSession: vi.fn().mockResolvedValue(null),
    forgotPassword: vi.fn().mockResolvedValue(undefined),
    resetPassword: vi.fn().mockResolvedValue(undefined),
    getConfig: vi.fn().mockResolvedValue({ features: { phoneNumberOtp: true } } as AuthPublicConfig),
  } as unknown as AuthClient;
  return render(
    <AuthProvider authUrl="/api/auth" client={client}>
      <ForgotPasswordForm {...props} />
    </AuthProvider>,
  );
}

describe('ForgotPasswordForm — each branch states its own subtitle (objectstack#40511)', () => {
  it('defaults: the email branch states the link, the SMS branch states the code, and back again', async () => {
    renderForm();
    const toPhone = await screen.findByRole('button', { name: 'Reset via SMS code' });
    expect(screen.getByText(EMAIL_SUBTITLE)).toBeInTheDocument();
    expect(screen.queryByText(PHONE_SUBTITLE)).toBeNull();

    fireEvent.click(toPhone);
    expect(screen.getByLabelText('Phone number')).toBeInTheDocument();
    expect(screen.getByText(PHONE_SUBTITLE)).toBeInTheDocument();
    expect(screen.queryByText(EMAIL_SUBTITLE)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reset via email instead' }));
    expect(screen.getByText(EMAIL_SUBTITLE)).toBeInTheDocument();
    expect(screen.queryByText(PHONE_SUBTITLE)).toBeNull();
  });

  it("a caller's description and phoneDescription each show on their own branch only", async () => {
    renderForm({
      description: 'Host email subtitle',
      labels: { phoneDescription: 'Host phone subtitle' },
    });
    const toPhone = await screen.findByRole('button', { name: 'Reset via SMS code' });
    expect(screen.getByText('Host email subtitle')).toBeInTheDocument();
    expect(screen.queryByText('Host phone subtitle')).toBeNull();

    fireEvent.click(toPhone);
    expect(screen.getByText('Host phone subtitle')).toBeInTheDocument();
    expect(screen.queryByText('Host email subtitle')).toBeNull();
  });
});
