/**
 * objectstack#41786 — the console keeps, per route segment, the app name it
 * asked the bundle under, for the next load's parse-time read (`index.html`).
 * The console's `earlyBootReads-39929.test.ts` executes the shipped script
 * against what this writer keeps.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { EARLY_BOOT_APP_BUNDLE_KEY, keepEarlyBootAppBundle } from '../earlyBootAppBundle';

const kept = () => JSON.parse(localStorage.getItem(EARLY_BOOT_APP_BUNDLE_KEY) ?? 'null');

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('keepEarlyBootAppBundle', () => {
  it('keeps the name a package-id segment was entered under', () => {
    keepEarlyBootAppBundle('app.objectstack.hotcrm', 'crm_enterprise');
    expect(kept()).toEqual({ 'app.objectstack.hotcrm': 'crm_enterprise' });
  });

  it('keeps nothing for a segment that is the name, and drops an entry it held', () => {
    keepEarlyBootAppBundle('crm', 'crm');
    expect(localStorage.getItem(EARLY_BOOT_APP_BUNDLE_KEY)).toBeNull();
    keepEarlyBootAppBundle('crm', 'crm_app');
    keepEarlyBootAppBundle('crm', 'crm');
    expect(localStorage.getItem(EARLY_BOOT_APP_BUNDLE_KEY)).toBeNull();
  });

  it('ignores a route with no segment or no app', () => {
    keepEarlyBootAppBundle(undefined, 'crm');
    keepEarlyBootAppBundle('crm', undefined);
    expect(localStorage.getItem(EARLY_BOOT_APP_BUNDLE_KEY)).toBeNull();
  });

  it('keeps at most 20 segments, dropping the one written longest ago', () => {
    for (let i = 0; i < 21; i++) keepEarlyBootAppBundle(`pkg.${i}`, `app_${i}`);
    const entries = kept();
    expect(Object.keys(entries)).toHaveLength(20);
    expect(entries['pkg.0']).toBeUndefined();
    expect(entries['pkg.20']).toBe('app_20');
  });

  it('replaces an unreadable value instead of throwing', () => {
    localStorage.setItem(EARLY_BOOT_APP_BUNDLE_KEY, '[1,2');
    expect(() => keepEarlyBootAppBundle('pkg', 'app')).not.toThrow();
    expect(kept()).toEqual({ pkg: 'app' });
  });

  it('storage that refuses writes keeps nothing and never throws', () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    expect(() => keepEarlyBootAppBundle('pkg', 'app')).not.toThrow();
  });
});
