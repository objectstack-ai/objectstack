// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The permission-set form's API-name help must say what the create form does.
// The Console fills `name` from the label as it is typed, keeping Latin letters
// and digits and spelling Chinese in pinyin, so the help names the pinyin
// step in every locale. A help that says a Chinese label fills nothing sends a
// zh-CN admin to type an identifier the form has already filled in.

import { describe, it, expect } from 'vitest';
import { enMetadataForms } from './en.metadata-forms.generated.js';
import { zhCNMetadataForms } from './zh-CN.metadata-forms.generated.js';
import { jaJPMetadataForms } from './ja-JP.metadata-forms.generated.js';
import { esESMetadataForms } from './es-ES.metadata-forms.generated.js';
import { zhHantMetadataForms } from './zh-Hant.metadata-forms.generated.js';
import { arMetadataForms } from './ar.metadata-forms.generated.js';
import { frMetadataForms } from './fr.metadata-forms.generated.js';
import { ptBRMetadataForms } from './pt-BR.metadata-forms.generated.js';
import { ruMetadataForms } from './ru.metadata-forms.generated.js';
import { deMetadataForms } from './de.metadata-forms.generated.js';
import { koMetadataForms } from './ko.metadata-forms.generated.js';

/** Each locale's pack, with the word it uses for pinyin. */
const LOCALES: ReadonlyArray<[string, Record<string, any>, RegExp]> = [
  ['en', enMetadataForms, /pinyin/i],
  ['zh-CN', zhCNMetadataForms, /拼音/],
  ['zh-Hant', zhHantMetadataForms, /拼音/],
  ['ja-JP', jaJPMetadataForms, /ピンイン/],
  ['ko', koMetadataForms, /병음/],
  ['es-ES', esESMetadataForms, /pinyin/i],
  ['fr', frMetadataForms, /pinyin/i],
  ['pt-BR', ptBRMetadataForms, /pinyin/i],
  ['de', deMetadataForms, /pinyin/i],
  ['ru', ruMetadataForms, /пиньин/i],
  ['ar', arMetadataForms, /البينيين/],
];

describe('permission-set name help matches the create form', () => {
  it.each(LOCALES)('%s names the pinyin fill', (_locale, forms, pinyin) => {
    const help = forms.permission?.fields?.name?.helpText;
    expect(typeof help).toBe('string');
    expect(help).toMatch(pinyin);
  });
});
