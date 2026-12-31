// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The administrator's term preview (objectstack#38710, step 3; the card
 * body's item 5): Setup → Integrations & Developer → Search Terms → Preview Terms. An
 * administrator types a question, optionally names one knowledge source, and reads:
 *
 * - its keyword terms, cut by the ONE cut search makes
 *   (`KnowledgeSearchTerms.cutFor`, the function `termsFor` answers from),
 *   with the unscoped search words and, when a source is named, its own;
 * - the words dropped as stop words, when the segmenter reports them
 *   (`ISegmenterService.cut`);
 * - when a source is named, how many of its passages each term matches, and
 *   how many it holds, counted by its store with the operator its keyword leg
 *   matches with (`IKnowledgeAdapter.countKeywordMatches`, ADR-0161, the
 *   second dated note of 2026-12-05 under K8).
 *
 * - when a source is named and its passages are counted, the terms more than
 *   half of them hold, offered as stop words (`stopWordCandidates`; the ruling
 *   on objectstack#38710, step 3: a hint while a question is tried, no
 *   whole-source list). The bar is the card's "most passages", strictly more
 *   than half, and no setting. Nothing is written here: the administrator
 *   adds one with the sibling action, `knowledge-stop-word-add.ts`.
 *
 * What cannot be answered is said in `note`, never answered as empty or 0:
 * no segmenter (each store then cuts the question itself, by `keywordTerms`
 * of `@objectstack/core`), a segmenter that does not report its stop words,
 * no source named, a held service, a store that does not count or refuses.
 *
 * It reads; it writes nothing. The action that serves it is declared on
 * `sys_search_term` (`@objectstack/platform-objects`) with
 * `requiredPermissions: ['manage_platform_settings']`, which the platform
 * action door enforces (ADR-0066 D4); the knowledge plugin registers its
 * handler ({@link registerTermPreviewAction}).
 *
 * The passage counts are NOT filtered by record permissions: a store counts
 * every passage of the source, whoever may read the record behind it. So the
 * service itself answers only a system context or a caller holding
 * `manage_platform_settings`, and refuses every other caller, an absent one
 * included, before it reads the question or the source; it does not lean on
 * the door alone. No end-user door reaches it: search, `search_knowledge`
 * and the knowledge settings actions call neither this nor
 * `countKeywordMatches`.
 */

import { keywordTerms, missingCapabilities } from '@objectstack/core';
import type { AdapterKeywordCounts } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SEARCH_TERM_OBJECT, termKeyOf } from './knowledge-search-terms.js';
import type { KnowledgeServiceHost } from './knowledge-service-host.js';
import type { KnowledgeService } from './knowledge-service.js';
import { codedRefusalOf, heldSourcesText, operatorText } from './knowledge-service-top-level.js';
import { resolveRetrievalMode } from './knowledge-retrieval-mode.js';
import type { KnowledgeSourceEntry } from './knowledge-source-registry.js';

/** The action on `sys_search_term`, and the handler key its declaration's `target` names. */
export const SEARCH_TERM_PREVIEW_ACTION = 'preview_terms';

/** The longest question previewed, in characters. */
export const TERM_PREVIEW_MAX_QUESTION_CHARS = 2000;

/** The capability a caller of the preview holds, unless it is a system context. */
export const TERM_PREVIEW_CAPABILITY = 'manage_platform_settings';

export interface KnowledgeTermPreviewOptions {
  /** One knowledge source, as callers name it; absent or blank: none. */
  source?: string;
  /**
   * The caller. Answered only when `isSystem` or holding
   * {@link TERM_PREVIEW_CAPABILITY}; absent or any other caller: refused
   * `403 PERMISSION_DENIED`, as the counts read every passage unfiltered.
   */
  executionContext?: Partial<Pick<ExecutionContext, 'isSystem' | 'systemPermissions'>>;
}

/** One term of a preview. */
export interface KnowledgeTermPreviewTerm {
  term: string;
  /** The passages of the named source it matches; absent: not counted (`note` says why). */
  passages?: number;
}

/** What {@link previewTerms} answers. */
export interface KnowledgeTermPreview {
  /** The question, trimmed. */
  question: string;
  /** The source named, as callers name it; absent: none. */
  source?: string;
  /**
   * Who cut the question: `segmenter` (the kernel's segmenter with the search
   * words, as search hands each store), or `store` (no segmenter: each store
   * cuts it by `keywordTerms` of `@objectstack/core`, the terms shown).
   */
  cutBy: 'segmenter' | 'store';
  /** The keyword terms, in the order search hands them. */
  terms: KnowledgeTermPreviewTerm[];
  /** The words dropped as stop words; absent: not reported. */
  stopWords?: string[];
  /** The passages the named source holds; absent: not counted. */
  passages?: number;
  /**
   * The terms more than half of the named source's passages hold
   * ({@link holdsMostPassages}), offered as stop words of that source, in the
   * order of `terms`, less those the source already has an entry of (Add as
   * Stop Word answers `exists` for them; `note` names them). Absent: none is
   * offered, and `note` says why (none over the bar, not counted, no source
   * named, no segmenter, or a source searched by vectors alone, where a stop
   * word changes no search).
   */
  stopWordCandidates?: string[];
  /** Why something above is absent, in sentences; absent when nothing is. */
  note?: string;
}

/**
 * The bar a term is offered as a stop word at: strictly more than half of the
 * source's passages hold it (`matches * 2 > passages`), so exactly half is not
 * offered, and a source of no passages offers none.
 */
export function holdsMostPassages(matches: number, passages: number): boolean {
  return Number.isFinite(matches) && Number.isFinite(passages) && passages > 0 && matches * 2 > passages;
}

type PreviewHost = Pick<KnowledgeServiceHost, 'adapterFor' | 'held' | 'options' | 'planIndex' | 'registry' | 'searchTerms'>;

/** `403 PERMISSION_DENIED` for a caller that is neither the system nor holds {@link TERM_PREVIEW_CAPABILITY}; `null` otherwise. */
function callerRefusal(caller: KnowledgeTermPreviewOptions['executionContext']): Error | null {
  if (caller?.isSystem === true) return null;
  const missing = missingCapabilities([TERM_PREVIEW_CAPABILITY], caller ?? undefined);
  if (missing.length === 0) return null;
  return Object.assign(
    new Error(
      `Previewing search terms requires capability [${TERM_PREVIEW_CAPABILITY}]: its passage counts are not filtered by record permissions.`,
    ),
    { code: 'PERMISSION_DENIED', status: 403 },
  );
}

function invalid(field: string, message: string): Error {
  return Object.assign(new Error(message), {
    code: 'VALIDATION_ERROR',
    status: 400,
    fields: [{ field, code: 'invalid', message }],
  });
}

/** The body of `KnowledgeService.previewTerms`; the member's docblock there is its contract. */
export async function previewTerms(
  this: PreviewHost,
  question: string,
  options: KnowledgeTermPreviewOptions = {},
): Promise<KnowledgeTermPreview> {
  // First, before the question or the source is read: a refusal names no registered source.
  const refused = callerRefusal(options.executionContext);
  if (refused) throw refused;
  const asked = typeof question === 'string' ? question.trim() : '';
  if (asked === '') throw invalid('question', 'Type a question to preview the terms it is cut into.');
  if ([...asked].length > TERM_PREVIEW_MAX_QUESTION_CHARS) {
    throw invalid('question', `A previewed question holds at most ${TERM_PREVIEW_MAX_QUESTION_CHARS} characters.`);
  }
  const named = typeof options.source === 'string' ? options.source.trim() : '';
  const entry = named === '' ? undefined : this.registry.resolve(named);
  if (named !== '' && entry === undefined) {
    const faces = this.registry.entries().map((e) => e.face);
    throw invalid(
      'knowledge_source',
      `No knowledge source is named '${named}'. Name one of the registered sources` +
        `${faces.length > 0 ? ` (${faces.join(', ')})` : ''}, or leave Knowledge Source empty.`,
    );
  }

  const notes: string[] = [];
  const cut = await this.searchTerms.cutFor(asked, entry?.face ?? '');
  const terms = cut?.terms ?? keywordTerms(asked);
  if (cut === undefined) {
    notes.push(
      'No segmenter cut this question, so each knowledge store cuts it by sliding windows, as shown, and no search word applies.',
    );
  } else if (cut.stopWords === undefined) {
    notes.push('The segmenter does not report the stop words it drops.');
  }
  const preview: KnowledgeTermPreview = {
    question: asked,
    ...(entry === undefined ? {} : { source: entry.face }),
    cutBy: cut === undefined ? 'store' : 'segmenter',
    terms: terms.map((term) => ({ term })),
    ...(cut?.stopWords === undefined ? {} : { stopWords: [...cut.stopWords] }),
  };
  if (entry === undefined) {
    notes.push(
      "Name a knowledge source to count the passages each term matches there, to be offered as stop words the terms most of them hold, and to apply that source's own search terms.",
    );
  } else {
    const { counts: counted, keywordSearched } = await countFor.call(this, entry, terms, notes);
    if (counted !== undefined) {
      preview.passages = counted.passages;
      preview.terms = terms.map((term, i) => ({ term, passages: counted.matches[i] }));
    }
    const entered = cut === undefined ? new Set<string>() : await this.searchTerms.scopedTermKeys(entry.face);
    const offered = offerStopWords(entry.face, cut !== undefined, keywordSearched, counted, terms, entered, notes);
    if (offered.length > 0) preview.stopWordCandidates = offered;
  }
  if (notes.length > 0) preview.note = notes.join(' ');
  return preview;
}

/**
 * The terms offered as stop words of the source `face`, with the reason none
 * is pushed onto `notes`. Offered only where a stop word would change a
 * search: the service's own cut applies the entries (no segmenter, no entry
 * applies), and the source is searched by keyword. A term the source already
 * has an entry of (`entered`, stored keys: a custom word, or a disabled stop
 * word) is left out, and the note names it: Add as Stop Word would answer
 * `exists` for it.
 */
function offerStopWords(
  face: string,
  segmenterCut: boolean,
  keywordSearched: boolean,
  counted: AdapterKeywordCounts | undefined,
  terms: readonly string[],
  entered: ReadonlySet<string>,
  notes: string[],
): string[] {
  if (!segmenterCut || !keywordSearched || counted === undefined) {
    notes.push('No stop word is offered: ' + (
      !segmenterCut
        ? 'with no segmenter, no search term applies.'
        : !keywordSearched
          ? 'a stop word changes no search of this source.'
          : 'the passages were not counted.'
    ));
    return [];
  }
  const overBar = terms.filter((_, i) => holdsMostPassages(counted.matches[i] ?? 0, counted.passages));
  const offered = overBar.filter((term) => !entered.has(termKeyOf(term)));
  const leftOut = overBar.filter((term) => entered.has(termKeyOf(term)));
  notes.push(
    offered.length > 0
      ? offerNote(face)
      : leftOut.length === 0
        ? `No term is held by more than half of the passages of '${face}', so none is offered as a stop word.`
        : `No other term is held by more than half of the passages of '${face}', so none is offered as a stop word.`,
  );
  if (leftOut.length > 0) {
    notes.push(
      `Not offered, as '${face}' already has an entry of ${leftOut.length === 1 ? 'it' : 'each'}: ` +
        `${leftOut.map((t) => `'${t}'`).join(', ')}. Edit that entry in Search Terms instead.`,
    );
  }
  return offered;
}

/** The note's sentence that points at the offer list of the preview's dialog. */
function offerNote(face: string): string {
  return (
    `Offered as stop words: the terms more than half of the passages of '${face}' hold. ` +
    'Add one with Add as Stop Word; this covers only the questions previewed.'
  );
}

/**
 * `preview` with the note's sentence about the offer list taken out: for a
 * dialog that shows no offer list (Add as Stop Word's answer), where that
 * sentence would point at nothing. A note left empty is dropped.
 */
export function withoutOfferNote<T extends KnowledgeTermPreview>(preview: T): T {
  if (preview.note === undefined || preview.source === undefined) return preview;
  const note = preview.note.replace(offerNote(preview.source), '').replace(/\s{2,}/g, ' ').trim();
  const { note: _dropped, ...rest } = preview;
  return (note === '' ? rest : { ...rest, note }) as T;
}

/**
 * The named source's counts (`counts`, absent with the reason pushed onto
 * `notes`), and whether its searches run a keyword leg at all.
 */
async function countFor(
  this: PreviewHost,
  entry: KnowledgeSourceEntry,
  terms: readonly string[],
  notes: string[],
): Promise<{ counts?: AdapterKeywordCounts; keywordSearched: boolean }> {
  // A held service calls no store (ADR-0161 K8, the dated note on item 12).
  if (this.held) {
    notes.push(`Not counted: ${heldSourcesText(this.held)}`);
    return { keywordSearched: true };
  }
  const source = entry.handed;
  let adapter;
  try {
    adapter = this.adapterFor(source);
  } catch (err) {
    notes.push(`Not counted: ${codedRefusalOf(err)?.message ?? `the store of '${entry.face}' could not be resolved.`}`);
    return { keywordSearched: true };
  }
  const retrieval = resolveRetrievalMode(source, adapter);
  const keywordSearched = retrieval.refused || retrieval.mode !== 'vector';
  if (!keywordSearched) {
    notes.push(`'${entry.face}' is searched by vectors alone, so its searches match none of these terms.`);
  }
  if (typeof adapter.countKeywordMatches !== 'function') {
    notes.push(`Not counted: the store '${adapter.id}' does not count keyword matches.`);
    return { keywordSearched };
  }
  try {
    const plan = await this.planIndex(source, adapter);
    const counts = await adapter.countKeywordMatches(plan.context('term-preview'), terms);
    if (counts.matches.length !== terms.length) {
      throw new Error(`answered ${counts.matches.length} counts for ${terms.length} terms`);
    }
    return { counts, keywordSearched };
  } catch (err) {
    const coded = codedRefusalOf(err);
    this.options.logger?.warn?.(
      `[knowledge] the store '${adapter.id}' did not count the terms of a preview of '${entry.face}': ${operatorText(err)}`,
    );
    notes.push(`Not counted: ${coded?.message ?? `the store '${adapter.id}' failed; the server log names why.`}`);
    return { keywordSearched };
  }
}

/**
 * The handler of `sys_search_term.preview_terms`: the dialog's params in, the preview out.
 *
 * The action door hands every body the caller's context elevated, `isSystem: true`
 * (`buildActionExecutionContext`, runtime), so `isSystem` there is the door's and never the
 * caller's: the handler hands the service the caller's capabilities alone, and a caller that
 * reaches it past the door (another engine caller, a body's `execute`) is judged the same.
 */
export function termPreviewActionHandler(service: Pick<KnowledgeService, 'previewTerms'>) {
  return async (
    ctx: { params?: Record<string, unknown>; executionContext?: Partial<Pick<ExecutionContext, 'isSystem' | 'systemPermissions'>> } | undefined,
  ): Promise<KnowledgeTermPreview> => {
    const params = ctx?.params ?? {};
    const question = typeof params.question === 'string' ? params.question : '';
    const source = typeof params.knowledge_source === 'string' ? params.knowledge_source : undefined;
    const executionContext = { isSystem: false, systemPermissions: ctx?.executionContext?.systemPermissions ?? [] };
    return service.previewTerms(question, source === undefined ? { executionContext } : { source, executionContext });
  };
}

/** Register {@link termPreviewActionHandler} on the engine, owned by the knowledge plugin. */
export function registerTermPreviewAction(
  ql: { registerAction(objectName: string, actionName: string, handler: (ctx: never) => unknown, packageName?: string): void },
  service: Pick<KnowledgeService, 'previewTerms'>,
  owner: string,
): void {
  ql.registerAction(SEARCH_TERM_OBJECT, SEARCH_TERM_PREVIEW_ACTION, termPreviewActionHandler(service) as (ctx: never) => unknown, owner);
}
