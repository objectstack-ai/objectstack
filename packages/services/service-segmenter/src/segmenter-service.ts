// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { MAX_KEYWORD_TERMS, UNSEGMENTED_RUN, keywordTerms as slidingWindowTerms } from '@objectstack/core';
import { StandardErrorCode } from '@objectstack/spec/api';
import {
  DEFAULT_SEGMENTER_PURPOSE,
  type ISegmenterService,
  type SegmenterEntry,
  type SegmenterPurpose,
  type SegmenterStatus,
  type SegmenterTermsOptions,
} from '@objectstack/spec/contracts';
import type { DictionarySegmenter, SegmenterLoad, SegmenterLoader } from './jieba-loader.js';
import { jiebaLoader } from './jieba-loader.js';
import { PLATFORM_STOP_WORDS, PLATFORM_WORDS } from './platform-words.js';

/** The purposes this provider serves. Record search is reserved and refused. */
export const SERVED_PURPOSES: readonly SegmenterPurpose[] = Object.freeze(['knowledge']);

type Kind = SegmenterEntry['kind'];
/** The layered words of one call: each key (NFKC, lower-cased) and what it is. */
interface Lexicon {
  kinds: ReadonlyMap<string, Kind>;
  /** The longest key, in code points: how far the longest match looks ahead. */
  longest: number;
}

/** A term's comparison key: NFKC, then lower case, as the terms are deduplicated. */
const keyOf = (term: string): string => term.normalize('NFKC').trim().toLowerCase();

/** A run of Han characters only, with the marks 々, 〆 and 〇 a Han word holds. */
const PURE_HAN_RUN = /^[\p{Script=Han}々-〇]+$/u;

/**
 * A run of a script written without spaces that is neither Han, kana nor
 * Hangul: Thai, Lao, Khmer and Myanmar. Cut by `Intl.Segmenter`, the fallback
 * for an unspaced script with no dictionary segmenter here.
 */
const OTHER_UNSPACED_RUN = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]+/gu;
const OTHER_UNSPACED_LOCALE: ReadonlyArray<[RegExp, string]> = [
  [/\p{Script=Thai}/u, 'th'], [/\p{Script=Lao}/u, 'lo'], [/\p{Script=Khmer}/u, 'km'], [/\p{Script=Myanmar}/u, 'my'],
];

function layer(base: Map<string, Kind>, entries: readonly SegmenterEntry[], purpose: SegmenterPurpose): void {
  for (const entry of entries) {
    const applies = (entry.purpose ?? DEFAULT_SEGMENTER_PURPOSE) === purpose || entry.purpose === 'both';
    const key = keyOf(entry.term);
    if (!applies || key === '') continue;
    if (entry.enabled === false) {
      if (base.get(key) === entry.kind) base.delete(key);
      continue;
    }
    base.set(key, entry.kind);
  }
}

function lexiconOf(kinds: Map<string, Kind>): Lexicon {
  let longest = 0;
  for (const key of kinds.keys()) longest = Math.max(longest, [...key].length);
  return { kinds, longest };
}

function notImplemented(purpose: string): Error {
  const err = new Error(
    `The segmenter does not serve the purpose "${purpose}": it serves ${SERVED_PURPOSES.map((p) => `"${p}"`).join(', ')}. ` +
      'Record search keeps its own terms until a rule for it is written; call with purpose "knowledge", or with none.',
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.NOT_IMPLEMENTED;
  err.status = 501;
  return err;
}

/** One piece of a Han run after the longest match: a kept word, a dropped stop word, or text left to cut. */
type Piece = { word: string } | { stop: true } | { span: string };

/**
 * The service. Built once per process around one load of its dictionary
 * segmenter, which it never retries: what `status()` answers at boot is what
 * it answers for the life of the process.
 *
 * ## The rule, for purpose `knowledge`
 *
 * 1. The query is NFKC-normalised: fullwidth letters and digits fold to their
 *    ASCII forms, halfwidth kana to their usual forms.
 * 2. A run of Han characters (an unspaced Chinese question is one, or a few)
 *    is matched against the layered words by longest match, left to right: a
 *    word is kept whole, a stop word of two or more characters is dropped. What
 *    is left is cut by the dictionary segmenter (jieba, HMM off); its words that
 *    are stop words are dropped, and the single characters that remain, where
 *    two or more stand side by side, are joined into overlapping words of two
 *    characters (年|假 → 年假). A single character alone is dropped, as a run of
 *    one always was. Without the dictionary segmenter, what is left is cut by
 *    the sliding windows of `keywordTerms` instead.
 * 3. A run of Thai, Lao, Khmer or Myanmar is cut by `Intl.Segmenter`.
 * 4. Everything else — English words, figures, document numbers, codes, and
 *    runs that hold kana or Hangul — is cut by `keywordTerms` from
 *    `@objectstack/core`, exactly as the knowledge adapters cut it today.
 * 5. Stop words are dropped from the whole answer; the terms are deduplicated
 *    case-insensitively and capped at `MAX_KEYWORD_TERMS`, the words of steps
 *    2 and 3 first, in query order, then those of step 4 in its own order.
 */
export class SegmenterService implements ISegmenterService {
  private readonly segmenter: DictionarySegmenter | undefined;
  private readonly load: SegmenterLoad;
  private readonly platform: Map<string, Kind>;
  private readonly platformLexicon: Lexicon;
  /** The layered lexicon of a supplied entries array, by identity: a caller that holds its entries gets them built once. */
  private readonly layered = new WeakMap<readonly SegmenterEntry[], Lexicon>();
  private readonly wordSegmenters = new Map<string, Intl.Segmenter | undefined>();

  constructor(load: SegmenterLoad) {
    this.load = load;
    this.segmenter = load.ok ? load.segmenter : undefined;
    this.platform = new Map<string, Kind>();
    for (const word of PLATFORM_WORDS) this.platform.set(keyOf(word), 'word');
    for (const word of PLATFORM_STOP_WORDS) this.platform.set(keyOf(word), 'stop_word');
    this.platformLexicon = lexiconOf(this.platform);
  }

  status(): SegmenterStatus {
    if (this.load.ok) return { engine: 'dictionary', segmenter: this.load.segmenter.name, purposes: SERVED_PURPOSES };
    return {
      engine: 'sliding_window',
      fallbackReason: this.load.reason,
      ...(this.load.reason === 'load_failed' ? { error: this.load.error } : {}),
      purposes: SERVED_PURPOSES,
    };
  }

  keywordTerms(query: string, options: SegmenterTermsOptions = {}): string[] {
    const purpose = options.purpose ?? DEFAULT_SEGMENTER_PURPOSE;
    if (!SERVED_PURPOSES.includes(purpose)) throw notImplemented(purpose);
    const lexicon = this.lexiconFor(purpose, options.entries);
    const text = query.normalize('NFKC');

    const segmented: string[] = [];
    let residual = '';
    let at = 0;
    // The two classes share no character, so their runs never overlap.
    const runs = [
      ...[...text.matchAll(UNSEGMENTED_RUN)].map((m) => ({ at: m.index, chars: m[0], other: false })),
      ...[...text.matchAll(OTHER_UNSPACED_RUN)].map((m) => ({ at: m.index, chars: m[0], other: true })),
    ].sort((a, b) => a.at - b.at);
    for (const run of runs) {
      if (run.other) {
        if (!this.otherScript(run.chars, segmented)) continue; // no Intl.Segmenter: one word, as today
        residual += `${text.slice(at, run.at)} `;
      } else {
        if (!PURE_HAN_RUN.test(run.chars)) continue; // it holds kana or Hangul: the sliding windows, as today
        residual += text.slice(at, run.at) + this.hanRun(run.chars, lexicon, segmented);
      }
      at = run.at + run.chars.length;
    }
    residual += text.slice(at);

    const stop = (term: string): boolean => lexicon.kinds.get(term.toLowerCase()) === 'stop_word';
    const seen = new Set<string>();
    const terms: string[] = [];
    for (const term of [...segmented, ...slidingWindowTerms(residual)]) {
      const key = term.toLowerCase();
      if (seen.has(key) || stop(term)) continue;
      seen.add(key);
      terms.push(term);
      if (terms.length === MAX_KEYWORD_TERMS) break;
    }
    return terms;
  }

  private lexiconFor(purpose: SegmenterPurpose, entries: readonly SegmenterEntry[] | undefined): Lexicon {
    if (!entries || entries.length === 0) return this.platformLexicon;
    const cached = this.layered.get(entries);
    if (cached && purpose === DEFAULT_SEGMENTER_PURPOSE) return cached;
    const kinds = new Map(this.platform);
    layer(kinds, entries, purpose);
    const lexicon = lexiconOf(kinds);
    if (purpose === DEFAULT_SEGMENTER_PURPOSE) this.layered.set(entries, lexicon);
    return lexicon;
  }

  /**
   * Cut one pure Han run into `out`; answer what of it the sliding windows still
   * cut (with the dictionary segmenter, nothing: a separator keeps the run's
   * neighbours apart).
   */
  private hanRun(run: string, lexicon: Lexicon, out: string[]): string {
    const pieces = longestMatch(run, lexicon);
    if (!this.segmenter) {
      // The sliding-window fallback: kept words whole, stop words out, the rest windowed as today.
      let rest = ' ';
      for (const piece of pieces) {
        if ('word' in piece) out.push(piece.word);
        rest += 'span' in piece ? piece.span : ' ';
      }
      return `${rest} `;
    }
    let singles: string[] = [];
    const flush = (): void => {
      for (let i = 0; i + 1 < singles.length; i++) out.push(singles[i] + singles[i + 1]);
      singles = [];
    };
    for (const piece of pieces) {
      if ('word' in piece) {
        flush();
        out.push(piece.word);
      } else if ('stop' in piece) {
        flush();
      } else {
        for (const token of this.segmenter.cut(piece.span)) {
          if (lexicon.kinds.get(token.toLowerCase()) === 'stop_word') flush();
          else if ([...token].length === 1) singles.push(token);
          else {
            flush();
            out.push(token);
          }
        }
      }
    }
    flush();
    return ' ';
  }

  /** Cut a run of an unspaced script with no dictionary segmenter here; `false` when the host has no `Intl.Segmenter`. */
  private otherScript(run: string, out: string[]): boolean {
    const locale = OTHER_UNSPACED_LOCALE.find(([script]) => script.test(run))?.[1] ?? 'th';
    if (!this.wordSegmenters.has(locale)) {
      this.wordSegmenters.set(
        locale,
        typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(locale, { granularity: 'word' }) : undefined,
      );
    }
    const segmenter = this.wordSegmenters.get(locale);
    if (!segmenter) return false;
    for (const { segment, isWordLike } of segmenter.segment(run)) {
      if (isWordLike && [...segment].length > 1) out.push(segment);
    }
    return true;
  }
}

/**
 * A Han run as the layered words see it, by longest match from the left: a
 * word of any length, or a stop word of two characters or more (a stop word of
 * one is left to the segmenter's words, where it would otherwise cut into a
 * word holding it, as 有 into 有效期).
 */
function longestMatch(run: string, lexicon: Lexicon): Piece[] {
  const chars = [...run];
  const pieces: Piece[] = [];
  let span = '';
  for (let i = 0; i < chars.length; ) {
    let matched = 0;
    let kind: Kind | undefined;
    for (let len = Math.min(lexicon.longest, chars.length - i); len >= 1; len--) {
      const found = lexicon.kinds.get(chars.slice(i, i + len).join('').toLowerCase());
      if (found === 'word' || (found === 'stop_word' && len >= 2)) {
        matched = len;
        kind = found;
        break;
      }
    }
    if (matched === 0) {
      span += chars[i];
      i += 1;
      continue;
    }
    if (span !== '') pieces.push({ span });
    span = '';
    pieces.push(kind === 'word' ? { word: chars.slice(i, i + matched).join('') } : { stop: true });
    i += matched;
  }
  if (span !== '') pieces.push({ span });
  return pieces;
}

/**
 * Build the service around one load of its dictionary segmenter (by default
 * `@node-rs/jieba`; a test hands in its own loader).
 */
export async function createSegmenterService(options: { loader?: SegmenterLoader } = {}): Promise<SegmenterService> {
  return new SegmenterService(await (options.loader ?? jiebaLoader())());
}
