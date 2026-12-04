// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The permission-set form's API-name help must say what the create form does.
// The Console fills `name` from the label as it is typed, keeping Latin letters
// and digits and spelling Chinese in pinyin, so the help names the pinyin
// step. A help that says a Chinese label fills nothing sends a zh-CN admin to
// type an identifier the form has already filled in.
//
// Only the source locale is pinned here: `en` is rewritten from the form
// registry on every extract. The translated leaves are hand-written values the
// extract keeps, so each locale joins this table when its leaf is retranslated.

import { describe, it, expect } from 'vitest';
import { enMetadataForms } from './en.metadata-forms.generated.js';

/** Each pinned locale's pack, with the word it uses for pinyin. */
const LOCALES: ReadonlyArray<[string, Record<string, any>, RegExp]> = [
  ['en', enMetadataForms, /pinyin/i],
];

describe('permission-set name help matches the create form', () => {
  it.each(LOCALES)('%s names the pinyin fill', (_locale, forms, pinyin) => {
    const help = forms.permission?.fields?.name?.helpText;
    expect(typeof help).toBe('string');
    expect(help).toMatch(pinyin);
  });
});
