// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40330 — the sign-in, sign-up and password pages take the
 * deployment's brand colour (Setup › Branding, served as `branding.brandColor`)
 * as their primary colour, through the shared `AuthLayout` every one of them
 * renders in. Only the shell's subtree is re-coloured, in both themes; a
 * runtime that served no brand colour leaves the theme's own `--primary` alone.
 *
 * jsdom computes no cascade, so these pins hold the custom properties and the
 * literal utilities that read them; the rendered pages, light and dark, with
 * and without a colour, are the PR's screenshots. Branding arrives through a
 * stubbed `GET /api/v1/runtime/config`, exactly as it does at boot.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { initRuntimeConfig, getServedBrandColor } from '@object-ui/app-shell';
import { resetRuntimeConfigForTesting } from '../../../../../../packages/app-shell/src/runtime-config';
import { AuthLayout, authBrandPrimary } from '../AuthLayout';

afterEach(() => {
  cleanup();
  resetRuntimeConfigForTesting();
  vi.unstubAllGlobals();
});

async function bootWithBranding(branding: Record<string, unknown> | undefined) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => (branding ? { branding } : {}) })) as unknown as typeof fetch,
  );
  await initRuntimeConfig();
}

function shell() {
  render(
    <AuthLayout>
      <button type="button">Sign in</button>
    </AuthLayout>,
  );
  return screen.getByTestId('auth-layout');
}

describe('the auth shell takes the served brand colour as its primary (objectstack#40330)', () => {
  it('a served colour sets the shell primary for both themes', async () => {
    await bootWithBranding({ productName: 'Acme', brandColor: '#0EA5E9' });
    expect(getServedBrandColor()).toBe('#0EA5E9');
    const root = shell();
    expect(root).toHaveAttribute('data-brand-primary');
    expect(root.style.getPropertyValue('--os-auth-primary')).toBe('199 89% 48%');
    expect(root.style.getPropertyValue('--os-auth-primary-dark')).toBe('199 79% 65%');
    expect(root.className).toContain('[--primary:var(--os-auth-primary)]');
    expect(root.className).toContain('dark:[--primary:var(--os-auth-primary-dark)]');
    // The utilities read the `--color-*` tokens, resolved at the root: set too.
    expect(root.className).toContain('[--color-primary:hsl(var(--os-auth-primary))]');
    expect(root.className).toContain('dark:[--color-primary:hsl(var(--os-auth-primary-dark))]');
  });

  it('a light brand colour gets the dark foreground, a dark one the white', () => {
    expect(authBrandPrimary('#fde047')?.['--os-auth-primary-fg' as never]).toBe('222 47% 11%');
    expect(authBrandPrimary('#1e3a8a')?.['--os-auth-primary-fg' as never]).toBe('0 0% 100%');
  });

  it('CONTROL: no served colour leaves the theme primary alone', async () => {
    await bootWithBranding({ productName: 'Acme' });
    expect(getServedBrandColor()).toBeUndefined();
    const root = shell();
    expect(root).not.toHaveAttribute('data-brand-primary');
    expect(root.style.getPropertyValue('--os-auth-primary')).toBe('');
    expect(root.className).not.toContain('--primary:');
  });

  it('a value that is not a hex colour is ignored', () => {
    expect(authBrandPrimary('rebeccapurple')).toBeUndefined();
    expect(authBrandPrimary('#12')).toBeUndefined();
    expect(authBrandPrimary(undefined)).toBeUndefined();
  });
});
