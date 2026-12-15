// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// objectstack#39802: the Chinese settings packs wrote half-width commas,
// colons, semicolons and brackets inside Chinese sentences. Chinese text takes
// the full-width forms, so both packs are held to them. Only punctuation that
// sits against a Han character is judged, and a bracket pair only when it
// encloses Han text or follows it: examples, codes and option labels such as
// `(UTC+08) 上海` keep their ASCII. A quote pair is judged the same way: an
// English value quoted after Chinese text takes 「」 (`默认为「default」`). The
// country pickers' option labels are not authored in the pack:
// `countryOptionLabels` builds `Name (CODE)` for every language alike, so they
// are left out.
import { describe, it, expect } from 'vitest';
import { zhCN } from './zh-CN.js';
import { zhHant } from './zh-Hant.js';

const HAN = /[㐀-鿿]/u;

/** The option maps `countryOptionLabels` builds rather than the pack's author. */
const GENERATED = /\.(country|default_country)\.options$/u;

/** Every authored string in a pack, with the key path that reaches it. */
function strings(node: unknown, path: string[] = []): Array<[string, string]> {
  if (GENERATED.test(`.${path.join('.')}`)) return [];
  if (typeof node === 'string') return [[path.join('.'), node]];
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([k, v]) => strings(v, [...path, k]));
}

/** The half-width punctuation in `text` that sits inside Chinese prose. */
function halfWidthInChinese(text: string): string[] {
  const found: string[] = [];
  for (const m of text.matchAll(/[,;:]/gu)) {
    const before = text.slice(0, m.index).trimEnd().slice(-1);
    const after = text.slice(m.index + 1).trimStart().slice(0, 1);
    if (HAN.test(before) || (m[0] !== ':' && HAN.test(after))) found.push(text.slice(Math.max(0, m.index - 4), m.index + 5));
  }
  for (const m of text.matchAll(/\(([^()]*)\)/gu)) {
    const before = text.slice(0, m.index).trimEnd().slice(-1);
    if (HAN.test(m[1]) || HAN.test(before)) found.push(m[0]);
  }
  for (const m of text.matchAll(/"([^"]*)"/gu)) {
    const before = text.slice(0, m.index).trimEnd().slice(-1);
    if (HAN.test(m[1]) || HAN.test(before)) found.push(m[0]);
  }
  return found;
}

describe('Chinese settings packs use full-width punctuation in Chinese text (#39802)', () => {
  for (const [locale, pack] of [['zh-CN', zhCN], ['zh-Hant', zhHant]] as const) {
    it(`${locale}: no half-width comma, colon, semicolon, bracket or quote inside Chinese prose`, () => {
      const offenders = strings(pack)
        .map(([key, text]) => [key, halfWidthInChinese(text)] as const)
        .filter(([, hits]) => hits.length > 0);
      expect(offenders).toEqual([]);
    });
  }

  it('CONTROL: the detector flags the shapes it judges and leaves examples alone', () => {
    expect(halfWidthInChinese('组织的注册法定名称,用于合同')).not.toEqual([]);
    expect(halfWidthInChinese('示例:https://example.com')).not.toEqual([]);
    expect(halfWidthInChinese('工商登记号(如 EIN)')).not.toEqual([]);
    expect(halfWidthInChinese('公式中的"今天"')).not.toEqual([]);
    expect(halfWidthInChinese('預設為 "default"。')).not.toEqual([]);
    expect(halfWidthInChinese('(UTC+08) 上海')).toEqual([]);
    expect(halfWidthInChinese('例如 openai/gpt-4o')).toEqual([]);
    expect(halfWidthInChinese('00:00 UTC')).toEqual([]);
  });
});
