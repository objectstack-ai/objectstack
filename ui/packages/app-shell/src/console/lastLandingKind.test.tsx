/**
 * objectstack#39928 — the cached last landing kind: one word, read back only
 * when it is one this module writes, and only for the app root's slot (and
 * `/` and `/home`, which land in one).
 *
 * Named `.tsx` so it runs in the DOM project: it reads `localStorage`.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  LAST_LANDING_KIND_KEY,
  readLastLandingKind,
  recordLastLandingKind,
  landingAwareSkeletonKind,
} from './lastLandingKind.js';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('lastLandingKind (objectstack#39928)', () => {
  // `workbench-home`: the workbench app's root lands on its home page (objectstack#39927).
  it.each(['grid', 'detail', 'page', 'dashboard', 'workbench-home'] as const)('keeps and reads back `%s`', (kind) => {
    recordLastLandingKind(kind);
    expect(localStorage.getItem(LAST_LANDING_KIND_KEY)).toBe(kind);
    expect(readLastLandingKind()).toBe(kind);
  });

  it('does not keep `home`: it is the app root itself, not a landing', () => {
    recordLastLandingKind('grid');
    recordLastLandingKind('home');
    expect(localStorage.getItem(LAST_LANDING_KIND_KEY)).toBe('grid');
  });

  it('reads a value it does not write as nothing', () => {
    localStorage.setItem(LAST_LANDING_KIND_KEY, 'crm/accounts');
    expect(readLastLandingKind()).toBeNull();
    expect(landingAwareSkeletonKind('home')).toBe('home');
  });

  it("the app root's `home` draws the kept kind; every other kind is its own URL's", () => {
    expect(landingAwareSkeletonKind('home')).toBe('home');
    recordLastLandingKind('page');
    expect(landingAwareSkeletonKind('home')).toBe('page');
    expect(landingAwareSkeletonKind('grid')).toBe('grid');
    expect(landingAwareSkeletonKind('detail')).toBe('detail');
  });

  it('survives a blocked origin, where reading `localStorage` throws: nothing kept, `home` drawn', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(() => recordLastLandingKind('grid')).not.toThrow();
    expect(readLastLandingKind()).toBeNull();
    expect(landingAwareSkeletonKind('home')).toBe('home');
  });

  it('survives a storage whose calls throw', () => {
    const throwing = {
      getItem: () => {
        throw new Error('quota');
      },
      setItem: () => {
        throw new Error('quota');
      },
    } as unknown as Storage;
    vi.spyOn(window, 'localStorage', 'get').mockReturnValue(throwing);
    expect(() => recordLastLandingKind('grid')).not.toThrow();
    expect(readLastLandingKind()).toBeNull();
  });
});
