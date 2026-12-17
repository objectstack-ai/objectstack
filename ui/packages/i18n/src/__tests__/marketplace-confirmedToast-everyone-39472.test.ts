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
 * The Grant question (`grantConfirmTitle` / `grantConfirmBody` /
 * `grantConfirmAction`, ruled A): every pack carries it, translated, and
 * it names the set, the Everyone position and the package.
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

type GrantConfirm = { grantConfirmTitle?: unknown; grantConfirmBody?: unknown; grantConfirmAction?: unknown };

function grantConfirmOf(catalogue: unknown): { title: string; body: string; action: string } {
  const sb = (catalogue as { marketplace?: { suggestedBindings?: GrantConfirm } }).marketplace?.suggestedBindings;
  for (const key of ['grantConfirmTitle', 'grantConfirmBody', 'grantConfirmAction'] as const) {
    expect(typeof sb?.[key], key).toBe('string');
    expect((sb?.[key] as string).length, key).toBeGreaterThan(0);
  }
  return {
    title: sb!.grantConfirmTitle as string,
    body: sb!.grantConfirmBody as string,
    action: sb!.grantConfirmAction as string,
  };
}

describe('marketplace.suggestedBindings.grantConfirm* — the question before an Everyone grant (objectstack#39472)', () => {
  it.each(Object.entries(builtInLocales))('%s: the title names the set and the Everyone position; the body names the set and the package', (_code, catalogue) => {
    const { title, body } = grantConfirmOf(catalogue);
    expect(title).toContain('{{set}}');
    expect(title).toContain('Everyone');
    expect(body).toContain('{{set}}');
    expect(body).toContain('{{package}}');
    expect(title).not.toContain('{{anchor}}');
    expect(body).not.toContain('{{anchor}}');
  });

  it.each(Object.entries(builtInLocales).filter(([code]) => code !== 'en'))('%s: is translated, not a copy of the English', (_code, catalogue) => {
    const en = grantConfirmOf(builtInLocales.en);
    const here = grantConfirmOf(catalogue);
    expect(here.title).not.toBe(en.title);
    expect(here.body).not.toBe(en.body);
    expect(here.action).not.toBe(en.action);
  });
});
