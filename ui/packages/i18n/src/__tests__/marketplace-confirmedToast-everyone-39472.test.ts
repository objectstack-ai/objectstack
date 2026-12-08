// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `marketplace.suggestedBindings.confirmedToast` names the Everyone position
 * in words in every pack (objectstack#39472).
 *
 * The Grant toast read 「已授予 everyone」: it interpolated the suggestion's
 * machine anchor. Only a pending Everyone row offers Grant (a Guest row has
 * no accept), so each pack now says the position the way its own prompt
 * does, "all signed-in users (the Everyone position)", and takes no anchor.
 *
 * Literal substrings, no regex, so the non-Latin packs are checked like the
 * rest (ui/AGENTS.md, i18n evidence rule).
 */
import { describe, it, expect } from 'vitest';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { builtInLocales } from '../locales';

function toastOf(catalogue: unknown): string {
  const value = (catalogue as { marketplace?: { suggestedBindings?: { confirmedToast?: unknown } } })
    .marketplace?.suggestedBindings?.confirmedToast;
  expect(typeof value).toBe('string');
  return value as string;
}

describe('marketplace.suggestedBindings.confirmedToast — the Everyone position in words (objectstack#39472)', () => {
  it('covers every pack', () => {
    expect(Object.keys(builtInLocales)).toHaveLength(PLATFORM_LOCALE_TAGS.length);
  });

  it.each(Object.entries(builtInLocales))('%s: names the set and the Everyone position, never the machine anchor', (_code, catalogue) => {
    const toast = toastOf(catalogue);
    expect(toast).toContain('{{set}}');
    expect(toast).toContain('Everyone');
    expect(toast).not.toContain('{{anchor}}');
  });

  it('en and zh-Hans read as the prompt words the position', () => {
    expect(toastOf(builtInLocales.en)).toBe('"{{set}}" is now granted to all signed-in users (the Everyone position).');
    expect(toastOf(builtInLocales['zh-Hans'])).toBe('「{{set}}」已授予所有已登录用户（Everyone 岗位）。');
  });
});
