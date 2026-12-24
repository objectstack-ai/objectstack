// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which sentence of the server's AI usage copy a reader gets (objectstack#44934).
 * The languages come from the platform locale table, never from a list here.
 */
import { describe, it, expect } from 'vitest';
import { PLATFORM_LOCALE_READ_ALIASES, PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import type { AiUsageCopy } from '../../hooks/useAiUsage';
import { aiUsageCopyFor } from '../aiUsageReading';

const text = (tag: string) => `text ${tag}`;
const EVERY: AiUsageCopy = { ...Object.fromEntries(PLATFORM_LOCALE_TAGS.map((tag) => [tag, text(tag)])), en: text('en') };

describe('aiUsageCopyFor', () => {
  it.each(PLATFORM_LOCALE_TAGS)('%s reads its own sentence', (tag) => {
    expect(aiUsageCopyFor(EVERY, tag)).toBe(text(tag));
  });

  it.each(Object.entries(PLATFORM_LOCALE_READ_ALIASES))('the reader language %s reads %s', (alias, tag) => {
    expect(aiUsageCopyFor(EVERY, alias)).toBe(text(tag));
  });

  it.each(PLATFORM_LOCALE_TAGS.filter((tag) => tag !== 'en'))(
    '%s left out reads English (Traditional Chinese: the Simplified sentence)',
    (tag) => {
      expect(aiUsageCopyFor({ ...EVERY, [tag]: undefined }, tag)).toBe(text(tag === 'zh-Hant' ? 'zh-Hans' : 'en'));
    },
  );

  it('reads English for Traditional Chinese when neither script was sent, and for no or an unknown language', () => {
    expect(aiUsageCopyFor({ en: 'x' }, 'zh-Hant')).toBe('x');
    expect(aiUsageCopyFor(EVERY, undefined)).toBe(text('en'));
    expect(aiUsageCopyFor(EVERY, 'xx')).toBe(text('en'));
  });

  // Today's cloud writes these four and nothing else.
  it("a four-language answer reads as it did before for every platform language", () => {
    const four: AiUsageCopy = { en: 'en', 'zh-Hans': 'zh', ja: 'ja', es: 'es' };
    const before = (lang: string) => (['zh', 'ja', 'es'].find((base) => lang.startsWith(base)) ?? 'en');
    for (const tag of PLATFORM_LOCALE_TAGS) expect(aiUsageCopyFor(four, tag), tag).toBe(before(tag));
  });
});
