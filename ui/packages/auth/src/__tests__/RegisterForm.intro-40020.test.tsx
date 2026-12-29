/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40020 — `RegisterForm`'s `intro` slot: a block the host
 * composes, drawn right under the header's description and above the form's
 * fields. The console register page passes the host's sign-up offer there.
 * Unset, nothing is drawn and the header stands where it stood.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { RegisterForm } from '../RegisterForm';
import type { RegisterFormProps } from '../RegisterForm';
import type { AuthClient } from '../types';

afterEach(cleanup);

function renderForm(props: Partial<RegisterFormProps> = {}) {
  const client = {
    getSession: vi.fn().mockResolvedValue(null),
    getConfig: vi.fn().mockResolvedValue({}),
  } as unknown as AuthClient;
  render(
    <AuthProvider authUrl="/api/v1/auth" client={client}>
      <RegisterForm description="Create your account to start building." {...props} />
    </AuthProvider>,
  );
}

describe('RegisterForm — the intro slot under the description (objectstack#40020)', () => {
  it('draws the intro after the header that carries the description, before the fields', async () => {
    renderForm({ intro: <p>Free plan, three members</p> });

    const name = await screen.findByLabelText('Name');
    const intro = screen.getByTestId('register-intro');
    expect(intro.textContent).toBe('Free plan, three members');
    // Its previous sibling is the header: the title and then the description.
    const header = intro.previousElementSibling as HTMLElement;
    expect(header.querySelector('h1')?.textContent).toBe('Create an account');
    expect(header.lastElementChild?.textContent).toBe('Create your account to start building.');
    // Above the form: the first field follows the intro in document order.
    expect(intro.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('CONTROL: unset, nothing is drawn and the header sits directly in the form column', async () => {
    renderForm();

    await screen.findByLabelText('Name');
    expect(screen.queryByTestId('register-intro')).toBeNull();
    const heading = screen.getByRole('heading', { name: 'Create an account' });
    // heading → header → the form's own column (no wrapper in between).
    const column = heading.parentElement?.parentElement as HTMLElement;
    expect(column.className).toContain('sm:w-[400px]');
  });
});
