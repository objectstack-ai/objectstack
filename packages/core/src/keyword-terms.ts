// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The keyword leg's terms of a question, by sliding windows — the one copy.
 *
 * Moved verbatim, with its constants, from `@objectstack/knowledge-turso`'s
 * `sql.ts`; `@objectstack/knowledge-pgvector`'s `sql.ts` holds an identical
 * body. Here because its readers sit in packages that cannot import each
 * other: the two knowledge adapters, and `@objectstack/service-segmenter`,
 * which cuts a Han run into dictionary words and answers with this rule for
 * every other run, and for a Han run as well when its dictionary segmenter is
 * not installed or failed to load. A caller that finds no `segmenter` service
 * registered answers with this function too. The two adapter copies are
 * removed when the adapters read the segmenter service (objectstack#38710,
 * step 2); until then the three bodies are equal, and their tests pin the
 * same cases.
 */

/**
 * The most terms of one query the keyword leg matches; the rest are left to the
 * vector leg. Kept at 16 for pieces, by measurement on a table of about 67,000
 * passages and over 200 unspaced Chinese questions: each piece of two
 * characters is a scan of the rows in scope, so a higher cap bought about one
 * point of recall for each further 40% of latency.
 */
export const MAX_KEYWORD_TERMS = 16;

/**
 * A run of characters written without spaces between words: Han, Hiragana,
 * Katakana (with the prolonged sound mark, which belongs to no script) and
 * Hangul, and the three marks written inside a word in the CJK symbols block,
 * 々 (U+3005), 〆 (U+3006) and 〇 (U+3007), named whatever their script (〆
 * belongs to none).
 */
export const UNSEGMENTED_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3005-\u3007\u30fc\uff70]+/gu;

/**
 * Where the keyword leg splits a query into terms: white space, punctuation
 * that never sits inside a code (see {@link keywordTerms}), the general
 * punctuation quotes and the ellipsis, the punctuation of the fullwidth forms,
 * and the members of the CJK symbols block (U+3000–303F) that are neither a
 * letter nor a number (`\p{L}`, `\p{N}`): 、, 。, the brackets, the tone marks.
 * The block's letters and numbers stay inside a term: 々, 〆, 〇, 〻, the kana
 * repeat marks 〱–〵, 〼 and the Hangzhou numerals 〡–〩 and 〸–〺.
 * The same class as the libSQL and PostgreSQL stores'.
 */
export const KEYWORD_SEPARATORS = /[\s,;:!?()[\]{}<>"'`|\\=*~^$%&\u3000-\u3004\u3008-\u3020\u302a-\u3030\u3036\u3037\u303d-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65\u2018-\u201f\u2026]+/u;

/**
 * The terms of a query for the keyword leg: split at white space and at
 * punctuation that never sits inside a code (a hyphen, a dot, a slash, an
 * underscore, `#`, `@` and `+` stay inside one, so `X-200`, `v1.2` and
 * `a/b` are each one term), stripped of what is not a letter or a digit at
 * either end, compared case-insensitively, at most {@link MAX_KEYWORD_TERMS}.
 *
 * A run of Han, kana or Hangul inside a term (an unspaced question is one
 * such run, or a few) is cut into overlapping pieces of three characters and
 * of two; a run of two characters is one piece, a run of one is dropped (it
 * would match nearly every passage). What surrounds a run in the term, a
 * figure or a code (`2000`, `X-200`), is a term of its own, whole. Under the
 * cap, the terms come in this order, each kind in query order: the figures,
 * codes and words, then the pieces of three characters and the runs of two,
 * then the pieces of two characters, so a long question keeps the pieces an
 * index serves and a short one fills the cap with pieces of two.
 */
export function keywordTerms(query: string): string[] {
  const words: string[] = [];
  const longer: string[] = [];
  const pairs: string[] = [];
  const word = (text: string): void => {
    const stripped = text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    if (stripped !== '') words.push(stripped);
  };
  for (const term of query.split(KEYWORD_SEPARATORS)) {
    let at = 0;
    for (const run of term.matchAll(UNSEGMENTED_RUN)) {
      word(term.slice(at, run.index));
      at = run.index + run[0].length;
      const chars = [...run[0]];
      if (chars.length === 2) longer.push(run[0]);
      if (chars.length < 3) continue;
      for (let i = 0; i + 2 < chars.length; i++) longer.push(chars[i] + chars[i + 1] + chars[i + 2]);
      for (let i = 0; i + 1 < chars.length; i++) pairs.push(chars[i] + chars[i + 1]);
    }
    word(term.slice(at));
  }
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const term of [...words, ...longer, ...pairs]) {
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
    if (terms.length === MAX_KEYWORD_TERMS) break;
  }
  return terms;
}
