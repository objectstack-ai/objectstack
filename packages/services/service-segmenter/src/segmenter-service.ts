// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { KEYWORD_SEPARATORS, MAX_KEYWORD_TERMS, UNSEGMENTED_RUN, keywordTerms as slidingWindowTerms } from '@objectstack/core';
import { StandardErrorCode } from '@objectstack/spec/api';
import {
  DEFAULT_SEGMENTER_PURPOSE,
  type ISegmenterService,
  type SegmenterCut,
  type SegmenterEntry,
  type SegmenterPurpose,
  type SegmenterStatus,
  type SegmenterTermsOptions,
} from '@objectstack/spec/contracts';
import type { DictionarySegmenter, SegmenterLoad, SegmenterLoader } from './jieba-loader.js';
import { jiebaLoader } from './jieba-loader.js';
import { PLATFORM_STOP_WORDS } from './platform-words.js';

/** The purposes this provider serves. Record search is reserved and refused. */
export const SERVED_PURPOSES: readonly SegmenterPurpose[] = Object.freeze(['knowledge']);

type Kind = SegmenterEntry['kind'];

/** A set of terms matched by longest match, and how far the match looks ahead. */
interface Matcher {
  keys: ReadonlySet<string>;
  /** The longest key, in code points. */
  longest: number;
}

/** The layered words of one call. Built afresh for every call that supplies entries; nothing outlives the call. */
interface Lexicon {
  /** Each layered term (the platform stop words, then the supplied entries) and its kind, by {@link keyOf}. */
  kinds: ReadonlyMap<string, Kind>;
  /** The supplied `word` entries, matched over the whole question before anything is cut. */
  words: Matcher;
  /** The stop words of two characters or more, matched inside a Han run on the sliding-window fallback only. */
  stops: Matcher;
}

/** Lower case, character by character, so a key and the text it is matched in keep one code point per character. */
const lower = (text: string): string => [...text].map((c) => c.toLowerCase()).join('');

/**
 * A term's comparison key: NFKC, trimmed, lower case. Exported so the key
 * `sys_search_term` stores (`term_key`, unique per source) and every pin of it
 * read this one rule.
 */
export const keyOf = (term: string): string => lower(term.normalize('NFKC').trim());

/** A run of Han characters only, with the marks 々, 〆 and 〇 a Han word holds. */
const PURE_HAN_RUN = /^[\p{Script=Han}\u3005-\u3007]+$/u;

/**
 * A run of a script written without spaces that is neither Han, kana nor
 * Hangul: Thai, Lao, Khmer and Myanmar. Cut by `Intl.Segmenter`, the fallback
 * for an unspaced script with no dictionary segmenter here.
 */
const OTHER_UNSPACED_RUN = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]+/gu;
const OTHER_UNSPACED_LOCALE: ReadonlyArray<[RegExp, string]> = [
  [/\p{Script=Thai}/u, 'th'], [/\p{Script=Lao}/u, 'lo'], [/\p{Script=Khmer}/u, 'km'], [/\p{Script=Myanmar}/u, 'my'],
];

/** One character of an unspaced script: the sliding windows' class, or one of the scripts `Intl.Segmenter` cuts. */
const UNSPACED_CHAR = new RegExp(`^(?:${UNSEGMENTED_RUN.source}|${OTHER_UNSPACED_RUN.source})$`, 'u');

/**
 * Is `c` a letter or digit of a script written with spaces (Latin, Cyrillic,
 * Greek, digits …)? A supplied word is not matched where such an edge of it
 * touches another such character: `OA` is not found inside `OAuth`, while
 * `OA审批` is found in `OA审批流程` and 年假 anywhere in a Han run.
 */
const spacedLetter = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c) && !UNSPACED_CHAR.test(c);

function matcherOf(keys: Iterable<string>): Matcher {
  const set = new Set(keys);
  let longest = 0;
  for (const key of set) longest = Math.max(longest, [...key].length);
  return { keys: set, longest };
}

function lexiconOf(entries: readonly SegmenterEntry[], purpose: SegmenterPurpose): Lexicon {
  const kinds = new Map<string, Kind>();
  for (const word of PLATFORM_STOP_WORDS) kinds.set(keyOf(word), 'stop_word');
  for (const entry of entries) {
    const applies = (entry.purpose ?? DEFAULT_SEGMENTER_PURPOSE) === purpose || entry.purpose === 'both';
    const key = keyOf(entry.term);
    if (!applies || key === '') continue;
    if (entry.enabled === false) {
      if (kinds.get(key) === entry.kind) kinds.delete(key);
      continue;
    }
    kinds.set(key, entry.kind);
  }
  const words: string[] = [];
  const stops: string[] = [];
  for (const [key, kind] of kinds) {
    if (kind === 'word') words.push(key);
    else if ([...key].length >= 2) stops.push(key);
  }
  return { kinds, words: matcherOf(words), stops: matcherOf(stops) };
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

/** A term and where it starts in the question, for query order. */
interface Placed {
  at: number;
  term: string;
}

/**
 * Take the matcher's terms out of `text` by longest match, left to right: each
 * found term is placed, and its span becomes one separator, so nothing cut
 * later reaches into it.
 */
function takeOut(text: string, matcher: Matcher, found: Placed[], at = 0): string {
  if (matcher.longest === 0) return text;
  const chars = [...text];
  const lowered = chars.map((c) => c.toLowerCase());
  let rest = '';
  for (let i = 0; i < chars.length; ) {
    let hit = 0;
    for (let len = Math.min(matcher.longest, chars.length - i); len >= 1; len--) {
      if (!matcher.keys.has(lowered.slice(i, i + len).join(''))) continue;
      if (spacedLetter(chars[i]) && spacedLetter(chars[i - 1])) continue;
      if (spacedLetter(chars[i + len - 1]) && spacedLetter(chars[i + len])) continue;
      hit = len;
      break;
    }
    if (hit === 0) {
      rest += chars[i];
      i += 1;
      continue;
    }
    found.push({ at: at + rest.length, term: chars.slice(i, i + hit).join('') });
    rest += ' ';
    i += hit;
  }
  return rest;
}

/** Each dropped stop word once (case-insensitively), in the order the question first holds it. */
function inQuestionOrder(dropped: readonly string[], question: string): string[] {
  const lowered = lower(question);
  const firsts = new Map<string, { term: string; at: number }>();
  for (const term of dropped) {
    const key = lower(term);
    if (!firsts.has(key)) firsts.set(key, { term, at: lowered.indexOf(key) });
  }
  return [...firsts.values()].sort((a, b) => a.at - b.at).map((f) => f.term);
}

/**
 * The service. Every instance in a process shares the one load of its
 * dictionary segmenter (`jiebaLoader`), which is never retried: what
 * `status()` answers at boot is what it answers for the life of the process.
 *
 * ## The rule, for purpose `knowledge`
 *
 * 1. The query is NFKC-normalised between its separators (a separator NFKC
 *    would fold into a term character, such as … into ..., still separates):
 *    fullwidth letters and digits fold to their ASCII forms, halfwidth kana to
 *    their usual forms.
 * 2. The supplied `word` entries are taken out of the whole question first, by
 *    longest match, in any script, and kept whole.
 * 3. A run of Han characters (an unspaced Chinese question is one, or a few)
 *    is cut by the dictionary segmenter (jieba, HMM off, the platform words in
 *    its dictionary). Its words that are stop words are dropped, compared whole,
 *    and the single characters that remain, where two or more stand side by
 *    side, are joined into overlapping words of two characters (年|假 → 年假). A
 *    single character alone is dropped, as a run of one always was. Without the
 *    dictionary segmenter, the stop words of two characters or more are taken
 *    out of the run by longest match, and the rest is cut by the sliding windows
 *    of `keywordTerms`.
 * 4. A run of Thai, Lao, Khmer or Myanmar is cut by `Intl.Segmenter`.
 * 5. Everything else — English words, figures, document numbers, codes, and
 *    runs that hold kana or Hangul — is cut by `keywordTerms` from
 *    `@objectstack/core`, as the knowledge adapters cut it today.
 * 6. Stop words are dropped from the whole answer; the terms are deduplicated
 *    case-insensitively and capped at `MAX_KEYWORD_TERMS`, the words of steps
 *    2–4 first, in query order, then those of step 5 in its own order.
 *
 * `cut` is that one rule, with the stop words it dropped at steps 3 and 6
 * (the administrator's term preview); `keywordTerms` answers its terms.
 */
export class SegmenterService implements ISegmenterService {
  private readonly segmenter: DictionarySegmenter | undefined;
  private readonly load: SegmenterLoad;
  private readonly platformLexicon: Lexicon;
  private readonly wordSegmenters = new Map<string, Intl.Segmenter | undefined>();

  constructor(load: SegmenterLoad) {
    this.load = load;
    this.segmenter = load.ok ? load.segmenter : undefined;
    this.platformLexicon = lexiconOf([], DEFAULT_SEGMENTER_PURPOSE);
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
    return this.cut(query, options).terms;
  }

  cut(query: string, options: SegmenterTermsOptions = {}): SegmenterCut {
    const purpose = options.purpose ?? DEFAULT_SEGMENTER_PURPOSE;
    if (!SERVED_PURPOSES.includes(purpose)) throw notImplemented(purpose);
    // Read afresh on every call: the contract promises a changed entry takes effect on the next call.
    const lexicon = options.entries && options.entries.length > 0 ? lexiconOf(options.entries, purpose) : this.platformLexicon;

    const placed: Placed[] = [];
    // Every stop word dropped, wherever the rule drops it (steps 3 and 6).
    const dropped: string[] = [];
    const normalized = query.split(KEYWORD_SEPARATORS).map((piece) => piece.normalize('NFKC')).join(' ');
    const text = takeOut(normalized, lexicon.words, placed);

    let residual = '';
    let at = 0;
    // The two classes share no character, so their runs never overlap.
    const runs = [
      ...[...text.matchAll(UNSEGMENTED_RUN)].map((m) => ({ at: m.index, chars: m[0], other: false })),
      ...[...text.matchAll(OTHER_UNSPACED_RUN)].map((m) => ({ at: m.index, chars: m[0], other: true })),
    ].sort((a, b) => a.at - b.at);
    for (const run of runs) {
      if (run.other) {
        if (!this.otherScript(run.chars, run.at, placed)) continue; // no Intl.Segmenter: one word, as today
        residual += `${text.slice(at, run.at)} `;
      } else {
        if (!PURE_HAN_RUN.test(run.chars)) continue; // it holds kana or Hangul: the sliding windows, as today
        residual += text.slice(at, run.at) + this.hanRun(run.chars, run.at, lexicon, placed, dropped);
      }
      at = run.at + run.chars.length;
    }
    residual += text.slice(at);

    const stop = (term: string): boolean => lexicon.kinds.get(lower(term)) === 'stop_word';
    const seen = new Set<string>();
    const terms: string[] = [];
    const ordered = placed.sort((a, b) => a.at - b.at).map((p) => p.term);
    for (const term of [...ordered, ...slidingWindowTerms(residual)]) {
      const key = term.toLowerCase();
      if (stop(term)) dropped.push(term);
      if (seen.has(key) || stop(term) || terms.length === MAX_KEYWORD_TERMS) continue;
      seen.add(key);
      terms.push(term);
    }
    return { terms, stopWords: inQuestionOrder(dropped, normalized) };
  }

  /**
   * Cut one pure Han run, starting at `at` in the question, into `out`; answer
   * what of it the sliding windows still cut (with the dictionary segmenter,
   * nothing: a separator keeps the run's neighbours apart).
   */
  private hanRun(run: string, at: number, lexicon: Lexicon, out: Placed[], dropped: string[]): string {
    if (!this.segmenter) {
      // The sliding-window fallback: stop words of two characters or more out, the rest windowed as today.
      const stops: Placed[] = [];
      const rest = takeOut(run, lexicon.stops, stops, at);
      for (const stop of stops) dropped.push(stop.term);
      return ` ${rest} `;
    }
    let singles: Placed[] = [];
    const flush = (): void => {
      for (let i = 0; i + 1 < singles.length; i++) out.push({ at: singles[i].at, term: singles[i].term + singles[i + 1].term });
      singles = [];
    };
    let offset = at;
    for (const token of this.segmenter.cut(run)) {
      const here = offset;
      offset += token.length;
      if (lexicon.kinds.get(lower(token)) === 'stop_word') {
        dropped.push(token);
        flush();
      }
      else if ([...token].length === 1) singles.push({ at: here, term: token });
      else {
        flush();
        out.push({ at: here, term: token });
      }
    }
    flush();
    return ' ';
  }

  /** Cut a run of an unspaced script with no dictionary segmenter here; `false` when the host has no `Intl.Segmenter`. */
  private otherScript(run: string, at: number, out: Placed[]): boolean {
    const locale = OTHER_UNSPACED_LOCALE.find(([script]) => script.test(run))?.[1] ?? 'th';
    if (!this.wordSegmenters.has(locale)) {
      this.wordSegmenters.set(
        locale,
        typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(locale, { granularity: 'word' }) : undefined,
      );
    }
    const segmenter = this.wordSegmenters.get(locale);
    if (!segmenter) return false;
    for (const { segment, index, isWordLike } of segmenter.segment(run)) {
      if (isWordLike && [...segment].length > 1) out.push({ at: at + index, term: segment });
    }
    return true;
  }
}

/**
 * Build the service around the process's one load of its dictionary segmenter
 * (by default `@node-rs/jieba`; a test hands in its own loader).
 */
export async function createSegmenterService(options: { loader?: SegmenterLoader } = {}): Promise<SegmenterService> {
  return new SegmenterService(await (options.loader ?? jiebaLoader())());
}
