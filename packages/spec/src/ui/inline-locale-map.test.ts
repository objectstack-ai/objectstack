// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';

import { InlineLocaleMapSchema, I18nLabelSchema } from './i18n.zod';
import { INLINE_LOCALE_KEY, matchesInlineLocaleMap } from './inline-locale-map';

// The zod-free test answers what the schema answers (#40029): one corpus, every
// arm of the schema's verdict, both verdicts read and compared member by member.
// A case the two disagree on fails here before a renderer can draw it.

class Box {
  en = 'Members';
}
const nullProto = Object.assign(Object.create(null) as Record<string, string>, { en: 'Members' });
const hidden = Object.defineProperty({ en: 'Members' }, 'secret', { value: 1, enumerable: false });
const withSymbol = { en: 'Members', [Symbol('tag')]: 'x' };
const parsedProto = JSON.parse('{"en":"Members","__proto__":"x"}') as unknown;

const CORPUS: ReadonlyArray<readonly [string, unknown]> = [
  ['a two-locale map', { en: 'Members', 'zh-CN': '成员' }],
  ['a three-subtag tag', { 'zh-Hans-CN': '成员' }],
  ['a three-letter subtag', { deu: 'Mitglieder', fra: 'Membres' }],
  ['the `default` entry', { default: 'Members' }],
  ['an empty map', {}],
  ['the retired `key`', { key: 'common.save' }],
  ['the retired pair', { key: 'views.x.label', defaultValue: 'Task List' }],
  ['a lone `defaultValue`', { defaultValue: 'Task List' }],
  ['a dotted key', { 'views.x': 'Task List' }],
  ['a one-letter tag', { e: 'Members' }],
  ['a four-letter language', { engl: 'Members' }],
  ['an over-long subtag', { 'en-abcdefghi': 'Members' }],
  ['a numeric key', { 12: 'Members' }],
  ['a non-string member', { en: 'Members', zh: 3 }],
  ['a nested member', { en: { text: 'Members' } }],
  ['an undefined member', { en: undefined }],
  ['a string', 'Members'],
  ['null', null],
  ['undefined', undefined],
  ['an array', ['Members']],
  ['a Date', new Date(0)],
  ['a Map', new Map([['en', 'Members']])],
  ['a class instance', new Box()],
  ['a null-prototype map', nullProto],
  ['a non-enumerable extra key', hidden],
  ['a symbol key', withSymbol],
  ['a parsed `__proto__` own key', parsedProto],
];

describe('matchesInlineLocaleMap — the schema-free verdict of InlineLocaleMapSchema', () => {
  it.each(CORPUS)('%s: same verdict as the schema', (_label, value) => {
    expect(matchesInlineLocaleMap(value)).toBe(InlineLocaleMapSchema.safeParse(value).success);
  });

  it('the corpus exercises both verdicts (positive and negative control)', () => {
    const verdicts = CORPUS.map(([, value]) => matchesInlineLocaleMap(value));
    expect(verdicts).toContain(true);
    expect(verdicts).toContain(false);
  });

  it('the schema is built from the same grammar: a key the regex refuses is the key the schema names', () => {
    expect(INLINE_LOCALE_KEY.test('zh-CN')).toBe(true);
    expect(INLINE_LOCALE_KEY.test('key')).toBe(false);
    const refused = InlineLocaleMapSchema.safeParse({ key: 'common.save' });
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.path).toEqual(['key']);
    // The label union still routes a map through the same schema.
    expect(I18nLabelSchema.safeParse({ en: 'Members' }).success).toBe(true);
    expect(I18nLabelSchema.safeParse({ key: 'common.save' }).success).toBe(false);
  });
});
