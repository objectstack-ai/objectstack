// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `@objectstack/types/slug-han` — a human name as a machine name:
 * {@link slugify}, with Chinese romanised first by {@link romanizeHan}.
 *
 * ## Why it lives here
 *
 * Three kinds of door derive an identifier from a name a person wrote. Studio's
 * create doors and the record create forms that honour `suggestFrom` do it in
 * the browser, through `@object-ui/react`; an external table's draft and import
 * do it on the server, in `@objectstack/service-datasource`. Both sides can
 * reach this package and neither can reach the other. ⛔ No second copy
 * anywhere: two slugs would derive two names from one label.
 *
 * It has its own entry, off the root, so a browser bundle takes these functions
 * and nothing else of the package.
 *
 * ## The dictionary is the caller's
 *
 * `pinyin-pro` carries several hundred kilobytes of dictionary, and each side
 * has its own moment to load it (the Console on the first Chinese character
 * typed, the server on the first Chinese table). So this module takes the
 * library's `pinyin` function as an argument and imports nothing. How it is
 * called, and what is done with its answer, is decided here.
 *
 * ## slugify
 *
 * NFKD-normalise, drop accents, lowercase, replace runs of non-alphanumerics
 * with `_`, trim, prefix a leading digit with `n_`, clamp to
 * {@link SLUG_MAX_LENGTH} characters. Text in a script with no romanisation
 * (Japanese, Arabic, …) slugs to `''` rather than to garbage.
 *
 * ## romanizeHan
 *
 * Turns each Chinese WORD of the text into its toneless pinyin, as its own
 * space-separated word, and leaves every other character where it was; the
 * door's own sanitizer then does what it does to any other text. So `维修中心`
 * reaches a field-name sanitizer as ` weixiu  zhongxin ` and leaves it as
 * `weixiu_zhongxin`.
 *
 * Word boundaries come from `Intl.Segmenter`'s word granularity (the runtime's
 * own dictionary), so `客户等级` is `kehu dengji`, not `ke hu deng ji`. A
 * runtime without `Intl.Segmenter` has no word boundaries to offer, so each
 * character's reading is its own word: longer, still readable, still valid.
 * Either way the readings are taken over the whole run, so a polyphone reads by
 * its neighbours (`银行` → `yinhang`, `行动` → `xingdong`). `ü` is written `v`
 * (`绿` → `lv`), the usual keyboard spelling, so no sanitizer splits a syllable
 * on it.
 *
 * Text that carries kana is Japanese, and Chinese pinyin of its kanji is not a
 * name a Japanese administrator would recognise; it is returned unchanged.
 */

/** `pinyin-pro`'s `pinyin`, in the one shape {@link romanizeHan} calls it. */
export type PinyinFn = (text: string, options: { toneType: 'none'; type: 'array'; v: true }) => string[];

/** The most characters {@link slugify} answers. */
export const SLUG_MAX_LENGTH = 64;

/** A Chinese (Han) character, anywhere in the text. */
const HAN = /\p{Script=Han}/u;
/** Kana: the text is Japanese, which this module does not romanise. */
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;

/**
 * The language whose word boundaries are wanted. This is the language of the
 * TEXT being romanised (Chinese, which is what pinyin spells), not the
 * viewer's display locale, so it is fixed rather than read from the session.
 */
const CHINESE_WORDS = 'zh';

interface WordSegmenter {
  segment(text: string): Iterable<{ segment: string }>;
}
type SegmenterCtor = new (locale: string, options: { granularity: 'word' }) => WordSegmenter;

let segmenter: WordSegmenter | undefined;

function wordSegmenter(): WordSegmenter | null {
  const Ctor = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter;
  if (!Ctor) return null;
  segmenter ??= new Ctor(CHINESE_WORDS, { granularity: 'word' });
  return segmenter;
}

/** Does deriving an identifier from `text` need the pinyin dictionary? */
export function needsRomanizer(text: string): boolean {
  return HAN.test(text) && !KANA.test(text);
}

/**
 * `text` with each Chinese word replaced by ` <pinyin> ` (toneless, the word's
 * syllables joined). Text with no Chinese, and Japanese text, come back
 * unchanged.
 */
export function romanizeHan(text: string, pinyin: PinyinFn): string {
  if (!needsRomanizer(text)) return text;
  const seg = wordSegmenter();
  if (!seg) return romanizeHanByCharacter(text, pinyin);
  let out = '';
  for (const { segment } of seg.segment(text)) {
    out += HAN.test(segment) ? ` ${readings(segment, pinyin).join('')} ` : segment;
  }
  return out;
}

/**
 * `text` with each Chinese CHARACTER replaced by its toneless pinyin as a word
 * of its own, for a door that takes initials (`维保复测` → ` wei bao fu ce `).
 * The readings are {@link romanizeHan}'s own, taken word by word, so a
 * polyphone still reads by its neighbours (`银行` → ` yin hang `). Text with no
 * Chinese, and Japanese text, come back unchanged.
 */
export function romanizeHanByCharacter(text: string, pinyin: PinyinFn): string {
  if (!needsRomanizer(text)) return text;
  const spell = (part: string): string =>
    part.replace(/\p{Script=Han}+/gu, (run) => ` ${readings(run, pinyin).join(' ')} `);
  const seg = wordSegmenter();
  return seg ? Array.from(seg.segment(text), ({ segment }) => spell(segment)).join('') : spell(text);
}

/** One toneless reading per character of `run`, `ü` as `v`. */
function readings(run: string, pinyin: PinyinFn): string[] {
  return pinyin(run, { toneType: 'none', type: 'array', v: true });
}

/**
 * Convert a human label into a snake_case identifier.
 *
 * Non-Latin scripts (CJK, Arabic, …) leave the result empty rather than
 * silently writing garbage. A door that derives a name from a label romanises
 * Chinese first (`slugify(romanizeHan(label, pinyin))`), so only a script with
 * no romanisation comes out empty.
 */
export function slugify(input: string): string {
  if (typeof input !== 'string') return '';
  const normalised = input.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  let out = normalised
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (/^\d/.test(out)) out = `n_${out}`;
  if (out.length > SLUG_MAX_LENGTH) out = out.slice(0, SLUG_MAX_LENGTH).replace(/_+$/g, '');
  return out;
}
