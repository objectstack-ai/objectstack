// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ISegmenterService` — the keyword terms of a question, cut into real words.
 *
 * Implemented by `@objectstack/service-segmenter`, which registers it under
 * {@link SEGMENTER_SERVICE}. A consumer depends on this contract only, never on
 * the package, and resolves the slot where it cuts a question, not at boot: a
 * kernel may compose no segmenter, and the slot's absence is not a verdict to
 * keep. With the slot empty, the consumer answers with `keywordTerms` from
 * `@objectstack/core`, the sliding-window rule the knowledge adapters use today.
 *
 * The answer has the shape that rule's answer has: an ordered list of distinct
 * terms (compared case-insensitively), at most `MAX_KEYWORD_TERMS` of them, so
 * a keyword leg built on that list takes this one unchanged.
 *
 * Words come in two layers, and the later one wins for a term: the
 * provider's platform defaults (a supplementary dictionary and a stop-word
 * list), then the entries the caller supplies ({@link SegmenterTermsOptions.entries}).
 * The contract carries the entries, never where they are stored.
 */

/**
 * What a question is cut for. `knowledge` (knowledge retrieval) keeps only
 * the words that identify a passage: stop words are dropped. `record_search`
 * is reserved for record search, which needs a more conservative rule; no
 * provider implements it yet, and a call for it is refused with
 * `NOT_IMPLEMENTED` (read {@link SegmenterStatus.purposes} for what a
 * provider serves).
 */
export type SegmenterPurpose = 'knowledge' | 'record_search';

/** The purpose a call takes when it names none. */
export const DEFAULT_SEGMENTER_PURPOSE: SegmenterPurpose = 'knowledge';

/** Which calls an entry applies to: one purpose, or `both`. */
export type SegmenterEntryPurpose = SegmenterPurpose | 'both';

/**
 * What an entry makes of its term. `word`: the term is kept whole, never cut.
 * `stop_word`: the term is dropped from every answer.
 */
export type SegmenterEntryKind = 'word' | 'stop_word';

/** One word a caller supplies, layered over the provider's platform defaults. */
export interface SegmenterEntry {
  /** The word itself, compared after NFKC normalisation and case-insensitively. */
  term: string;
  kind: SegmenterEntryKind;
  /** The calls it applies to. Absent: {@link DEFAULT_SEGMENTER_PURPOSE}. */
  purpose?: SegmenterEntryPurpose;
  /**
   * `false` withdraws the term from every layer below: a disabled `stop_word`
   * entry keeps a platform stop word as a term, a disabled `word` entry stops
   * protecting a platform word. Absent: `true`.
   */
  enabled?: boolean;
}

export interface SegmenterTermsOptions {
  /** Absent: {@link DEFAULT_SEGMENTER_PURPOSE}. */
  purpose?: SegmenterPurpose;
  /**
   * The caller's layer, over the platform defaults. Within it a later entry
   * for the same term wins over an earlier one.
   */
  entries?: readonly SegmenterEntry[];
}

/**
 * How a provider cuts a Han run. `dictionary`: by its dictionary segmenter.
 * `sliding_window`: by the sliding-window rule of `keywordTerms`, because the
 * dictionary segmenter is not available; supplied and platform words are still
 * kept whole.
 */
export type SegmenterEngine = 'dictionary' | 'sliding_window';

/**
 * Why a provider answers by sliding windows. `not_installed`: the segmenter's
 * package is not installed. `load_failed`: it is installed and could not be
 * loaded (a missing native binary for this platform, a broken dictionary).
 */
export type SegmenterFallbackReason = 'not_installed' | 'load_failed';

/** What a provider is doing right now, for diagnostics. */
export interface SegmenterStatus {
  engine: SegmenterEngine;
  /** Present exactly when `engine` is `sliding_window`. */
  fallbackReason?: SegmenterFallbackReason;
  /** The load error's message, when `fallbackReason` is `load_failed`. */
  error?: string;
  /** The dictionary segmenter's name, when `engine` is `dictionary` (e.g. `'jieba'`). */
  segmenter?: string;
  /** The purposes this provider serves; a call for any other is refused. */
  purposes: readonly SegmenterPurpose[];
}

export interface ISegmenterService {
  /**
   * The keyword terms of `query`. Throws an error with `code`
   * `NOT_IMPLEMENTED` and `status` 501 for a purpose the provider does not
   * serve.
   */
  keywordTerms(query: string, options?: SegmenterTermsOptions): string[];
  status(): SegmenterStatus;
}

/** DI service token for the kernel-registered {@link ISegmenterService}. */
export const SEGMENTER_SERVICE = 'segmenter' as const;
