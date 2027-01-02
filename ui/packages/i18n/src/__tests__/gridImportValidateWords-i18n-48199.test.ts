/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the import dialog says about "Validate data" (objectstack#48199). The
 * server's dry run judges the fields and the validation rules, and the app's
 * own code can still refuse a row on the import. So no language calls a row
 * valid: each says that the rows passed this check, and the hint beside the
 * button says that the import can still refuse one.
 */
import { describe, expect, it } from 'vitest';

import { builtInLocales } from '../locales/index';

type LocaleCode = keyof typeof builtInLocales;

/** Per language: the word for "valid" the results used to carry, and the word for "refuse" the hint needs. */
const WORDS: Record<LocaleCode, { valid: RegExp; refuse: RegExp }> = {
  en: { valid: /\bvalid\b/i, refuse: /refuse/ },
  'zh-Hans': { valid: /有效/, refuse: /拒绝/ },
  'zh-Hant': { valid: /有效/, refuse: /拒絕/ },
  ja: { valid: /有効/, refuse: /拒否/ },
  ko: { valid: /유효/, refuse: /거부/ },
  de: { valid: /gültig/i, refuse: /ablehnen/ },
  fr: { valid: /\bvalides?\b/i, refuse: /refuser/ },
  es: { valid: /válid/i, refuse: /rechazar/ },
  'pt-BR': { valid: /válid/i, refuse: /recusar/ },
  ru: { valid: /корректн/i, refuse: /отклонить/ },
  ar: { valid: /صالحة/, refuse: /ترفض/ },
};

const text = (lang: LocaleCode, key: string) =>
  (builtInLocales[lang] as unknown as { grid: { import: Record<string, string> } }).grid.import[key];

describe('the import dialog\'s "Validate data" words (objectstack#48199)', () => {
  it.each(Object.keys(builtInLocales) as LocaleCode[])('%s: calls no row valid, and says the import can still refuse one', (lang) => {
    const { valid, refuse } = WORDS[lang];
    for (const key of ['validatePassed', 'validateFailed']) {
      expect(text(lang, key), key).toContain('{{ok}}');
      expect(text(lang, key), key).not.toMatch(valid);
    }
    expect(text(lang, 'validateFailed')).toContain('{{errors}}');
    expect(text(lang, 'validateHint')).toMatch(refuse);
  });
});
