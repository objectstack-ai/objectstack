// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47351 — the first-run checklist has one name per language.
 *
 * Whoever hides the sidebar's pill looks for the same name in the account
 * menu, and expects it again on the panel that opens. The account menu item is
 * the bare noun; the pill repeats it, and the pill's accessible name and the
 * panel's heading carry it.
 */
import { describe, expect, it } from 'vitest';
import { builtInLocales } from '../locales';

type Tag = keyof typeof builtInLocales;

describe('the first-run checklist is called one thing wherever it is named', () => {
  it.each(Object.keys(builtInLocales) as Tag[])('%s', (tag) => {
    const { accountMenuItem, pill, title } = builtInLocales[tag].console.firstRunChecklist;
    const noun = accountMenuItem.toLocaleLowerCase(tag);
    expect(noun).not.toBe('');
    expect(pill.label).toBe(accountMenuItem);
    expect(pill.aria.startsWith(accountMenuItem)).toBe(true);
    expect(title.toLocaleLowerCase(tag)).toContain(noun);
  });

  it('en: the noun is "Initial setup"', () => {
    expect(builtInLocales.en.console.firstRunChecklist.accountMenuItem).toBe('Initial setup');
  });
});
