/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40330 — `getServedBrandColor()` answers the brand colour the
 * runtime served and `undefined` when it served none, where `getBrandColor()`
 * answers a default. The sign-in pages re-colour only on the former.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { initRuntimeConfig, getBrandColor, getServedBrandColor, resetRuntimeConfigForTesting } from './runtime-config.js';

function serve(body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => body })) as unknown as typeof fetch);
}

afterEach(() => {
  resetRuntimeConfigForTesting();
  vi.unstubAllGlobals();
});

describe('getServedBrandColor (objectstack#40330)', () => {
  it('answers the served colour, trimmed', async () => {
    serve({ branding: { productName: 'Acme', brandColor: ' #0EA5E9 ' } });
    await initRuntimeConfig();
    expect(getServedBrandColor()).toBe('#0EA5E9');
    expect(getBrandColor()).toBe('#0EA5E9');
  });

  it.each([
    ['no branding', {}],
    ['branding without a colour', { branding: { productName: 'Acme' } }],
    ['a blank colour', { branding: { productName: 'Acme', brandColor: '  ' } }],
  ])('%s: undefined, while getBrandColor still answers its default', async (_label, body) => {
    serve(body);
    await initRuntimeConfig();
    expect(getServedBrandColor()).toBeUndefined();
    expect(getBrandColor()).toBe('#4F46E5');
  });

  it('a failed request serves nothing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch);
    await initRuntimeConfig();
    expect(getServedBrandColor()).toBeUndefined();
  });
});
