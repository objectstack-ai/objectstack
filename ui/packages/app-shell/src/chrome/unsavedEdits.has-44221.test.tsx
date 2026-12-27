// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44221 — `hasUnsavedEdits` answers whether anything registered
 * edits and has not released them, and asks nobody anything.
 */

import { describe, expect, it, vi } from 'vitest';
import { hasUnsavedEdits, registerUnsavedEdits } from './unsavedEdits';

describe('hasUnsavedEdits', () => {
  it('is true from the first registration until the last release, and never prompts', () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    expect(hasUnsavedEdits()).toBe(false);
    const releaseA = registerUnsavedEdits('Leave A?');
    const releaseB = registerUnsavedEdits('Leave B?');
    expect(hasUnsavedEdits()).toBe(true);
    releaseA();
    expect(hasUnsavedEdits()).toBe(true);
    releaseB();
    expect(hasUnsavedEdits()).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
