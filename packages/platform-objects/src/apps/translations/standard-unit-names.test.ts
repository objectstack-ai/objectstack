// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { STANDARD_UNITS, STANDARD_UNIT_NAMES } from '@objectstack/spec/data';
import {
  STANDARD_UNIT_NAME_TRANSLATIONS,
  STANDARD_UNIT_NAMES_TRANSLATED_FROM,
  staleStandardUnitNames,
  standardUnitMessageKey,
  standardUnitMessages,
} from './standard-unit-names';
import { hashSource } from './source-hash';
import { en, zhCN, jaJP, esES, zhHant, ar, fr, ptBR, ru, de, ko } from './index';

/**
 * ADR-0158 L2 (2A): the platform serves a name for every standard unit code in
 * every bundle locale (objectstack#35490), as `messages.standardUnit<CODE>`.
 */
const BUNDLES = { en, 'zh-CN': zhCN, 'ja-JP': jaJP, 'es-ES': esES, 'zh-Hant': zhHant, ar, fr, 'pt-BR': ptBR, ru, de, ko };
const codes = Object.keys(STANDARD_UNITS);

describe('standard unit names in the platform bundles (ADR-0158 L2, objectstack#35490)', () => {
  it('translates exactly the codes of STANDARD_UNITS in every non-English locale', () => {
    for (const [locale, names] of Object.entries(STANDARD_UNIT_NAME_TRANSLATIONS)) {
      expect(Object.keys(names), locale).toEqual(codes);
      for (const [code, name] of Object.entries(names)) expect(name.trim(), `${locale} ${code}`).not.toBe('');
    }
    expect(Object.keys(STANDARD_UNIT_NAME_TRANSLATIONS).sort()).toEqual(Object.keys(BUNDLES).filter((l) => l !== 'en').sort());
  });

  it('serves every code in every bundle, under a single-segment message key', () => {
    for (const [locale, bundle] of Object.entries(BUNDLES)) {
      const messages = bundle.messages ?? {};
      for (const code of codes) {
        const key = standardUnitMessageKey(code);
        expect(key).not.toContain('.');
        expect(messages[key], `${locale} ${code}`).toBeTruthy();
      }
    }
  });

  it('copies the English bundle from the spec base, never re-typed', () => {
    for (const code of codes) expect(en.messages?.[standardUnitMessageKey(code)]).toBe(STANDARD_UNIT_NAMES[code]);
    expect(standardUnitMessages('zh-CN')[standardUnitMessageKey('KGM')]).toBe('千克');
  });
});

describe('standard unit names fall back to the English base when it moves (objectstack#37472 N5)', () => {
  it('records the digest of the current English base for every code, so nothing is stale today', () => {
    expect(Object.keys(STANDARD_UNIT_NAMES_TRANSLATED_FROM)).toEqual(codes);
    for (const locale of Object.keys(STANDARD_UNIT_NAME_TRANSLATIONS)) expect(staleStandardUnitNames(locale), locale).toEqual([]);
  });

  it('serves the English base for a name whose base moved, and only there', () => {
    const moved = { ...STANDARD_UNIT_NAMES, KGM: 'Kilogram (mass)' };
    expect(staleStandardUnitNames('zh-CN', moved)).toEqual(['KGM']);
    const messages = standardUnitMessages('zh-CN', moved);
    expect(messages[standardUnitMessageKey('KGM')]).toBe('Kilogram (mass)');
    expect(messages[standardUnitMessageKey('GRM')]).toBe('克');
    expect(standardUnitMessages('en', moved)[standardUnitMessageKey('KGM')]).toBe('Kilogram (mass)');
  });

  it('recovers per locale: a re-translation recorded for one locale clears it alone', () => {
    const moved = { ...STANDARD_UNIT_NAMES, KGM: 'Kilogram (mass)' };
    const retranslated = { 'zh-CN': { KGM: hashSource('Kilogram (mass)') } };
    expect(staleStandardUnitNames('zh-CN', moved, STANDARD_UNIT_NAMES_TRANSLATED_FROM, retranslated)).toEqual([]);
    expect(staleStandardUnitNames('ja-JP', moved, STANDARD_UNIT_NAMES_TRANSLATED_FROM, retranslated)).toEqual(['KGM']);
  });

  it('CONTROL: a code with no recorded digest is legacy-trusted', () => {
    const moved = { ...STANDARD_UNIT_NAMES, KGM: 'Kilogram (mass)' };
    const { KGM: _dropped, ...withoutKgm } = STANDARD_UNIT_NAMES_TRANSLATED_FROM;
    expect(staleStandardUnitNames('zh-CN', moved, withoutKgm, {})).toEqual([]);
  });
});
