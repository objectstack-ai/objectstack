/**
 * Copy the server writes in several languages: what is kept, what refuses it,
 * and which text a reader gets (objectstack#45195). The languages come from the
 * platform locale table, never from a list here.
 */
import { describe, expect, it } from 'vitest';
import { PLATFORM_LOCALE_READ_ALIASES, PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { readServerCopy, serverCopyFor, type ServerCopy } from '../index.js';

const text = (tag: string) => `text ${tag}`;
const EVERY: ServerCopy = { ...Object.fromEntries(PLATFORM_LOCALE_TAGS.map((tag) => [tag, text(tag)])), en: text('en') };
const ALIASES = Object.entries(PLATFORM_LOCALE_READ_ALIASES);
const NOT_ENGLISH = PLATFORM_LOCALE_TAGS.filter((tag) => tag !== 'en');

describe('readServerCopy', () => {
  it('keeps every platform language', () => {
    expect(readServerCopy({ ...EVERY })).toEqual(EVERY);
  });

  it.each(ALIASES)('reads the key %s as %s', (alias, tag) => {
    expect(readServerCopy({ en: 'e', [alias]: 'x' })).toEqual({ en: 'e', [tag]: tag === 'en' ? 'e' : 'x' });
  });

  it.each(ALIASES)('sent as both %s and %s, the platform tag wins in either order', (alias) => {
    expect(readServerCopy({ ...EVERY, [alias]: 'alias' })).toEqual(EVERY);
    expect(readServerCopy({ [alias]: 'alias', ...EVERY })).toEqual(EVERY);
  });

  it.each(NOT_ENGLISH)('%s missing or not text is only absent', (tag) => {
    const { [tag]: _left, ...rest } = EVERY;
    expect(readServerCopy(rest)).toEqual(rest);
    expect(readServerCopy({ ...EVERY, [tag]: 7 })).toEqual(rest);
  });

  it('is refused without English, and for a value that is not a map', () => {
    const { en: _en, ...rest } = EVERY;
    for (const bad of [rest, { ...EVERY, en: 7 }, null, undefined, 'text', ['text']]) expect(readServerCopy(bad)).toBeNull();
  });

  it('drops a key that names no platform language', () => {
    expect(readServerCopy({ en: 'e', xx: 'x' })).toEqual({ en: 'e' });
  });
});

describe('serverCopyFor', () => {
  it.each(PLATFORM_LOCALE_TAGS)('%s reads its own text', (tag) => {
    expect(serverCopyFor(EVERY, tag)).toBe(text(tag));
  });

  it.each(ALIASES)('the reader language %s reads %s', (alias, tag) => {
    expect(serverCopyFor(EVERY, alias)).toBe(text(tag));
  });

  it.each(NOT_ENGLISH)('%s left out reads English (Traditional Chinese: the Simplified text)', (tag) => {
    expect(serverCopyFor({ ...EVERY, [tag]: undefined }, tag)).toBe(text(tag === 'zh-Hant' ? 'zh-Hans' : 'en'));
  });

  it('reads English for no or an unknown language, and when neither Chinese script was sent', () => {
    expect(serverCopyFor(EVERY, undefined)).toBe(text('en'));
    expect(serverCopyFor(EVERY, 'xx')).toBe(text('en'));
    expect(serverCopyFor({ en: 'x' }, 'zh-Hant')).toBe('x');
  });
});
