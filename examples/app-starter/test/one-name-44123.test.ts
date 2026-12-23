// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';

import stack from '../objectstack.config.js';
import { StarterTranslationBundle } from '../src/translations/index.js';

/**
 * The Starter has one name in each language. The marketplace and the install
 * wizard show the PACKAGE's name, the home and the menu show the APP's label,
 * and the permission screens show the two sets': all three are the same app to
 * the person reading them, so they say the same name.
 *
 * English is the source: its package name and its permission-set labels are
 * the authored ones in the config, and no bundle repeats them.
 */

const PACKAGE_ID = 'com.example.starter';
const APP = 'biz_app';
const PERMISSION_SETS = ['biz_member', 'biz_staff'];

const LOCALES = Object.keys(StarterTranslationBundle);
const TRANSLATED = LOCALES.filter((tag) => tag !== 'en');

describe('the Starter has one name per language', () => {
  it('reads every locale the app ships', () => {
    expect(LOCALES).toEqual(stack.i18n?.supportedLocales);
    expect(TRANSLATED.length).toBeGreaterThan(0);
  });

  it('en: the authored package name, the authored app label and the English bundle agree', () => {
    const app = (stack.apps ?? []).find((a) => a.name === APP);
    expect(stack.manifest?.id).toBe(PACKAGE_ID);
    expect(app?.label).toBeTruthy();
    expect(stack.manifest?.name).toBe(app?.label);
    expect(StarterTranslationBundle.en?.apps?.[APP]?.label).toBe(app?.label);
    // An English package name written later must be the same one.
    expect(StarterTranslationBundle.en?.packages?.[PACKAGE_ID]?.name ?? stack.manifest?.name).toBe(app?.label);

    const sets = stack.permissions ?? [];
    expect(sets.map((ps) => ps.name).sort()).toEqual([...PERMISSION_SETS].sort());
    for (const ps of sets) expect(ps.label, ps.name).toContain(app!.label);
  });

  it.each(TRANSLATED)('%s: the package is named as the app is, and both permission sets carry that name', (tag) => {
    const bundle = StarterTranslationBundle[tag];
    const name = bundle?.apps?.[APP]?.label;
    expect(name).toBeTruthy();
    expect(bundle?.packages?.[PACKAGE_ID]?.name).toBe(name);
    for (const set of PERMISSION_SETS) {
      expect(bundle?.permissions?.[set]?.label, set).toContain(name);
    }
  });
});
