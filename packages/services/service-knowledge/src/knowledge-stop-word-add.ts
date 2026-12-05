// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Add as Stop Word (objectstack#38710, step 3; the maintainer's ruling: a hint
 * while a question is tried, no whole-source list): Setup → Search Terms →
 * Add as Stop Word. The administrator names a question, a knowledge source and
 * one term the term preview of that question offers as a stop word
 * (`stopWordCandidates`, `knowledge-term-preview.ts`: more than half of the
 * source's passages hold it), and this writes ONE enabled `sys_search_term`
 * entry, `kind: stop_word`, scoped to that source. Nothing is written by the
 * preview itself: only this click writes.
 *
 * - **The offer is read again, here.** The handler previews the question
 *   afresh through `KnowledgeService.previewTerms`, which answers only a
 *   caller holding `manage_platform_settings` (refused `403
 *   PERMISSION_DENIED` before anything is read), and adds the term only when
 *   that preview offers it. A term not offered is refused `400
 *   VALIDATION_ERROR` naming why; any other stop word is the generic New's.
 * - **One entry per term and source.** An entry of the same term (compared as
 *   the stored key, {@link termKeyOf}) for the same source, of either kind and
 *   enabled or not, is answered `outcome: 'exists'` and nothing is written.
 * - **The administrator's own write.** The read and the write run under the
 *   caller's own context, the action door's elevation dropped
 *   (`buildActionExecutionContext`, runtime, elevates every body), so the
 *   object's capability gate, its hooks and its validations judge it as they
 *   judge the Setup grid's New.
 *
 * The answer is the preview cut again after the write, so the administrator
 * sees the term among the dropped stop words at once.
 */

import { withoutAppAutomationElevation } from '@objectstack/core';
import { DEFAULT_SEGMENTER_PURPOSE, type IDataEngine } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SEARCH_TERM_OBJECT } from './knowledge-search-terms.js';
import type { KnowledgeService } from './knowledge-service.js';
import { holdsMostPassages, type KnowledgeTermPreview } from './knowledge-term-preview.js';

/** The action on `sys_search_term`, and the handler key its declaration's `target` names. */
export const SEARCH_TERM_ADD_STOP_WORD_ACTION = 'add_stop_word';

/** What the action answers: the question's preview (cut again after a write) and what was done. */
export interface StopWordAddAnswer extends KnowledgeTermPreview {
  /** `added`: one entry was written; `exists`: the source already has an entry of the term, nothing was written. */
  outcome: 'added' | 'exists';
  /** What was done, in a sentence. */
  message: string;
}

type StopWordEngine = Pick<IDataEngine, 'find' | 'insert'>;

type DoorContext = Partial<ExecutionContext> & Record<PropertyKey, unknown>;

/**
 * A term's stored key: NFKC, trimmed, lower case, character by character. The
 * rule `term_key` is written by (`keyOf`, `@objectstack/service-segmenter`,
 * which this package does not depend on at run time) and the segmenter
 * contract's comparison of an entry (`SegmenterEntry.term`, NFKC and
 * case-insensitive); the two are pinned equal by this package's tests.
 */
export function termKeyOf(term: string): string {
  return [...term.normalize('NFKC').trim()].map((c) => c.toLowerCase()).join('');
}

function invalid(field: string, message: string): Error {
  return Object.assign(new Error(message), {
    code: 'VALIDATION_ERROR',
    status: 400,
    fields: [{ field, code: 'invalid', message }],
  });
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Why `term` is not offered as a stop word by `preview`. */
function notOfferedReason(term: string, preview: KnowledgeTermPreview): string {
  const source = preview.source ?? '';
  const held = preview.terms.find((t) => termKeyOf(t.term) === termKeyOf(term));
  if (held === undefined) {
    return `'${term}' is not a term this question is cut into for '${source}', so it is not offered as a stop word. Preview the question and name one of the terms it offers.`;
  }
  if (held.passages !== undefined && preview.passages !== undefined && !holdsMostPassages(held.passages, preview.passages)) {
    return `'${term}' is held by ${held.passages} of the ${preview.passages} passages of '${source}', not more than half, so it is not offered as a stop word.`;
  }
  return `'${term}' is not offered as a stop word for '${source}'.${preview.note ? ` ${preview.note}` : ''}`;
}

/**
 * The handler of `sys_search_term.add_stop_word`: the dialog's params in, the
 * question's preview and the outcome out.
 */
export function stopWordAddActionHandler(service: Pick<KnowledgeService, 'previewTerms'>, engine: StopWordEngine) {
  return async (ctx: { params?: Record<string, unknown>; executionContext?: DoorContext } | undefined): Promise<StopWordAddAnswer> => {
    const params = ctx?.params ?? {};
    const question = typeof params.question === 'string' ? params.question : '';
    const named = text(params.knowledge_source);
    const term = text(params.term);
    // The caller as itself: the door's `isSystem` and its automation mark dropped, for the gate and the write alike.
    const caller = withoutAppAutomationElevation({ ...(ctx?.executionContext ?? {}), isSystem: false }) as DoorContext;
    const gate = { isSystem: false, systemPermissions: caller.systemPermissions ?? [] };
    const previewAgain = (): Promise<KnowledgeTermPreview> =>
      service.previewTerms(question, named === '' ? { executionContext: gate } : { source: named, executionContext: gate });

    // First: the gate (inside the preview), then the question and the source.
    const before = await previewAgain();
    const source = before.source;
    if (source === undefined) {
      throw invalid('knowledge_source', 'Name the knowledge source the stop word applies to: it is added to that source only.');
    }
    if (term === '') throw invalid('term', 'Name the term to add: one the preview of this question offers as a stop word.');

    const key = termKeyOf(term);
    const [existing] = (await engine.find(
      SEARCH_TERM_OBJECT,
      { where: { term_key: key, knowledge_source: source }, limit: 1 } as never,
      { context: caller } as never,
    )) as Array<Record<string, unknown>>;
    if (existing !== undefined) {
      const kind = existing.kind === 'stop_word' ? 'a stop word' : 'a custom word';
      const enabled = existing.enabled === false || existing.enabled === 0 ? 'disabled' : 'enabled';
      return {
        ...before,
        outcome: 'exists',
        message: `'${String(existing.term ?? term)}' already has an entry for '${source}' (${kind}, ${enabled}), so nothing was added. Edit that entry in Search Terms instead.`,
      };
    }

    const offered = before.stopWordCandidates?.find((t) => termKeyOf(t) === key);
    if (offered === undefined) throw invalid('term', notOfferedReason(term, before));
    const counted = before.terms.find((t) => t.term === offered)?.passages;
    await engine.insert(
      SEARCH_TERM_OBJECT,
      {
        term: offered,
        kind: 'stop_word',
        purpose: DEFAULT_SEGMENTER_PURPOSE,
        enabled: true,
        knowledge_source: source,
        note: `Added from Preview Terms: held by ${counted ?? '?'} of the ${before.passages ?? '?'} passages of '${source}'.`,
      },
      { context: caller } as never,
    );
    const after = await previewAgain();
    return {
      ...after,
      outcome: 'added',
      message: `'${offered}' is now an enabled stop word of '${source}'. The terms below are the question cut again.`,
    };
  };
}

/** Register {@link stopWordAddActionHandler} on the engine, owned by the knowledge plugin. */
export function registerStopWordAddAction(
  ql: { registerAction(objectName: string, actionName: string, handler: (ctx: never) => unknown, packageName?: string): void },
  service: Pick<KnowledgeService, 'previewTerms'>,
  engine: StopWordEngine,
  owner: string,
): void {
  ql.registerAction(SEARCH_TERM_OBJECT, SEARCH_TERM_ADD_STOP_WORD_ACTION, stopWordAddActionHandler(service, engine) as (ctx: never) => unknown, owner);
}
