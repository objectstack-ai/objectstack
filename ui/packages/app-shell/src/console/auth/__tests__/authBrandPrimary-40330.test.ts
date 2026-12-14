// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40330 / #40877 — the one rule that turns the served brand colour
 * into the auth pages' primary. Console's AuthLayout and the invitation page
 * both read it from here, so the two cannot drift.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { AUTH_BRAND_PRIMARY_CLASSES, authBrandPrimary, servedAuthBrandPrimaryProps } from '../authBrandPrimary';

afterEach(() => {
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

describe('authBrandPrimary — the served brand colour as the auth primary (objectstack#40330)', () => {
  it('sets the light colour and the dark lift', () => {
    const style = authBrandPrimary('#0EA5E9') as Record<string, string>;
    expect(style['--os-auth-primary']).toBe('199 89% 48%');
    expect(style['--os-auth-primary-dark']).toBe('199 79% 65%');
    expect(style['--os-auth-primary-fg-dark']).toBe('222 47% 11%');
  });

  it('a light brand colour gets the dark foreground, a dark one the white', () => {
    expect(authBrandPrimary('#fde047')?.['--os-auth-primary-fg' as never]).toBe('222 47% 11%');
    expect(authBrandPrimary('#1e3a8a')?.['--os-auth-primary-fg' as never]).toBe('0 0% 100%');
  });

  it('a value that is not a hex colour is ignored', () => {
    expect(authBrandPrimary('rebeccapurple')).toBeUndefined();
    expect(authBrandPrimary('#12')).toBeUndefined();
    expect(authBrandPrimary(undefined)).toBeUndefined();
  });

  it('the utilities set both the theme triplet and the --color-* tokens, in both themes', () => {
    expect(AUTH_BRAND_PRIMARY_CLASSES).toContain('[--primary:var(--os-auth-primary)]');
    expect(AUTH_BRAND_PRIMARY_CLASSES).toContain('[--color-primary:hsl(var(--os-auth-primary))]');
    expect(AUTH_BRAND_PRIMARY_CLASSES).toContain('dark:[--color-primary:hsl(var(--os-auth-primary-dark))]');
  });
});

describe('servedAuthBrandPrimaryProps — what a page root spreads (objectstack#40877)', () => {
  it('a served colour gives style, the utilities and the marker', async () => {
    await bootWithBranding({ brandColor: '#0EA5E9' });
    const props = servedAuthBrandPrimaryProps();
    expect((props.style as Record<string, string>)['--os-auth-primary']).toBe('199 89% 48%');
    expect(props.className).toBe(AUTH_BRAND_PRIMARY_CLASSES);
    expect(props['data-brand-primary']).toBe('');
  });

  it('CONTROL: no served colour gives nothing', async () => {
    await bootWithBranding({ productName: 'Acme' });
    expect(servedAuthBrandPrimaryProps()).toEqual({});
  });
});
