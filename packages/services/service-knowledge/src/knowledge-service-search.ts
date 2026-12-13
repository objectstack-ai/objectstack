// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38660] Search and answer: the bodies of `search`, `searchWithRefusals`,
 * `searchByKey`, `sourcesGroupableBy`, `groupKeyOf`, `affinityOrderFor`,
 * `affinityFactsOf`, `answerByRecord`, `checkFreshness`, `dropUnverifiedHits`,
 * `repairStale`, `planSearches`, `unprovenIndex`, `searchRound`, `sourcesInScope`,
 * `sourcesNarrowedToVisible`, `readVisibleIds`, `checkScope`,
 * `resolveSearchTargets`, moved out of `knowledge-service.ts` whole.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `KnowledgeService` member of the same name as it stood, re-indented one
 * level and otherwise unedited (a line inside a string or template literal
 * keeps its bytes). The member stays on the class as a one-call stub with its
 * signature, so the published declaration, an instance spy and a subclass
 * override are what they were; the class imports this module as
 * `KnowledgeSearchFacet`. A public member keeps its docblock on the class, the
 * contract; a private member's docblock moved here with its body. The state
 * stays on `KnowledgeService`.
 *
 * A body reaches the service through `this`, typed as the part of
 * {@link KnowledgeSearchHost} it reads: the stub hands it the host the class's static
 * block builds once per service (`knowledge-service-host.ts`), whose methods call the
 * service at call time and whose fields are getters (and a setter for a field
 * a body assigns). A body that reads nothing of the service is called without
 * one. The module imports `knowledge-service.ts` for types only, so the two
 * form no evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type {
  AdapterIndexStatus,
  AdapterScopeTerm,
  IDataEngine,
  IKnowledgeAdapter,
  KnowledgeSearchOptions,
} from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { KnowledgeHit, KnowledgeSource, ObjectKnowledgeSource } from '@objectstack/spec/ai';
import type { TenancyPosture } from '@objectstack/spec/security';
import { refusal } from './knowledge-tools.js';
import { noteRefill, noteSearchTargets, timedSearch, timedSegment } from './knowledge-search-timing.js';
import { RETRIEVAL_UNSUPPORTED_CODE, resolveRetrievalMode, retrievalRefusalText } from './knowledge-retrieval-mode.js';
import {
  type AffinityCallerFacts,
  affinityFactNeeds,
  orderByAffinity,
  resolveAffinityFacts,
} from './knowledge-affinity.js';
import { expandAnswer } from './knowledge-expand.js';
import {
  SEARCH_VISIBLE_IDS_MAX,
  type SearchScopeEntry,
  narrowToVisible,
  readSearchScope,
  scopeCheck,
  scopeTermsFor,
} from './knowledge-search-scope.js';
import {
  type AdmittedSource,
  INDEX_NOT_PROVEN_CODE,
  type IndexPlan,
  type KnowledgeSearchRefusal,
  type KnowledgeSearchReport,
  SEARCH_FIRST_ROUND_FACTOR,
  SEARCH_FRESHNESS_ROUNDS,
  SEARCH_REFILL_FACTOR,
  type SearchQuestion,
  type SearchTarget,
  UNMOUNTED_ADAPTER_CODE,
  UNPROVEN_CALLER_TEXT,
  UNPROVEN_OPERATOR_TEXT,
  type UnprovenEnd,
  codedRefusalOf,
  describeValue,
  distinctGroups,
  documentIdFor,
  documentKeyOf,
  errorText,
  freshnessFields,
  heldSourcesError,
  isRecordId,
  objectSourcesFor,
  operatorText,
  quotedName,
  recordKeyOf,
  recordToDocument,
  stableJson,
  systemContext,
  wholeRefusal,
} from './knowledge-service-top-level.js';
import type { KnowledgeService } from './knowledge-service.js';

/**
 * The `KnowledgeService` members the bodies in this module read: every one
 * of them, and no other. Each is typed AS the class member (an indexed
 * access on the class), so a change to a member's type on the class is a change
 * here too, and a name the class does not have does not compile. `readonly`
 * members are methods and fields no body here assigns; the others are fields a
 * body here assigns.
 */
export interface KnowledgeSearchHost {
  readonly adapterIdFor: KnowledgeService['adapterIdFor'];
  readonly admissionDeps: KnowledgeService['admissionDeps'];
  readonly admitSources: KnowledgeService['admitSources'];
  readonly affinityFactsOf: KnowledgeService['affinityFactsOf'];
  readonly affinityOrderFor: KnowledgeService['affinityOrderFor'];
  readonly answerByRecord: KnowledgeService['answerByRecord'];
  readonly applyPermissionFilter: KnowledgeService['applyPermissionFilter'];
  readonly checkFreshness: KnowledgeService['checkFreshness'];
  readonly checkScope: KnowledgeService['checkScope'];
  readonly defaultTopK: KnowledgeService['defaultTopK'];
  readonly dropUnverifiedHits: KnowledgeService['dropUnverifiedHits'];
  readonly faceOfKey: KnowledgeService['faceOfKey'];
  readonly facedRefusals: KnowledgeService['facedRefusals'];
  readonly freshnessRepairs: KnowledgeService['freshnessRepairs'];
  readonly getAdapter: KnowledgeService['getAdapter'];
  readonly groupKeyOf: KnowledgeService['groupKeyOf'];
  readonly handed: KnowledgeService['handed'];
  readonly handedSources: KnowledgeService['handedSources'];
  readonly held: KnowledgeService['held'];
  readonly label: KnowledgeService['label'];
  readonly options: KnowledgeService['options'];
  readonly planIndex: KnowledgeService['planIndex'];
  readonly planSearches: KnowledgeService['planSearches'];
  readonly publishRecordSyncs: KnowledgeService['publishRecordSyncs'];
  readonly readChunkTarget: KnowledgeService['readChunkTarget'];
  readonly readTenancyPosture: KnowledgeService['readTenancyPosture'];
  readonly readVisibleIds: KnowledgeService['readVisibleIds'];
  readonly recordSyncPublisher: KnowledgeService['recordSyncPublisher'];
  readonly registry: KnowledgeService['registry'];
  readonly repairStale: KnowledgeService['repairStale'];
  readonly resolveSearchTargets: KnowledgeService['resolveSearchTargets'];
  readonly schemaFor: KnowledgeService['schemaFor'];
  readonly scopeAmbiguousReported: KnowledgeService['scopeAmbiguousReported'];
  readonly scopeIgnoredReported: KnowledgeService['scopeIgnoredReported'];
  readonly searchByKey: KnowledgeService['searchByKey'];
  readonly searchRound: KnowledgeService['searchRound'];
  readonly searchTerms: KnowledgeService['searchTerms'];
  readonly searchWithRefusals: KnowledgeService['searchWithRefusals'];
  readonly serializeRecordSync: KnowledgeService['serializeRecordSync'];
  readonly sourcesGroupableBy: KnowledgeService['sourcesGroupableBy'];
  readonly sourcesInScope: KnowledgeService['sourcesInScope'];
  readonly sourcesNarrowedToVisible: KnowledgeService['sourcesNarrowedToVisible'];
  readonly syncRecord: KnowledgeService['syncRecord'];
  readonly unprovenIndex: KnowledgeService['unprovenIndex'];
}

/** The body of {@link KnowledgeService.search}; the member's docblock there is its contract. */
export async function search(
  this: Pick<KnowledgeSearchHost, 'searchWithRefusals'>,
  query: string,
  opts: KnowledgeSearchOptions = {},
): Promise<KnowledgeHit[]> {
  return (await this.searchWithRefusals(query, opts)).hits;
}

/** The body of {@link KnowledgeService.searchWithRefusals}; the member's docblock there is its contract. */
export async function searchWithRefusals(
  this: Pick<KnowledgeSearchHost, 'defaultTopK' | 'faceOfKey' | 'facedRefusals' | 'held' | 'options' | 'searchByKey'>,
  query: string,
  opts: KnowledgeSearchOptions = {},
): Promise<KnowledgeSearchReport> {
  // [ADR-0161 K8, the dated note on item 12] Held: refused, never answered
  // empty (K7 rule 5), naming the half that is missing.
  if (this.held) throw heldSourcesError(this.held);
  // One timing line per search, numbers and source ids only (`knowledge-search-timing.ts`).
  const report = await timedSearch(
    this.options.logger,
    { topK: opts.topK ?? this.defaultTopK, groupBy: opts.groupBy !== undefined },
    (key) => this.faceOfKey(key),
    () => this.searchByKey(query, opts),
  );
  const hits = report.hits.map((hit) => ({ ...hit, sourceId: this.faceOfKey(hit.sourceId) }));
  // [ADR-0161, the dated note of 2026-11-29 under K1] What each hit brings
  // rides beside it, re-keyed to the hit as answered; absent when none does.
  const expansions = report.expansions === undefined
    ? undefined
    : new Map(report.hits.flatMap((hit, i) => {
      const expansion = report.expansions!.get(hit);
      return expansion === undefined ? [] : [[hits[i]!, expansion] as const];
    }));
  return {
    hits,
    refused: this.facedRefusals(report.refused),
    ...(expansions === undefined ? {} : { expansions }),
  };
}

/**
 * {@link searchWithRefusals} with every source named by its index key, as
 * an adapter's hit names it; the public member translates each to its face.
 * A whole refusal thrown from here already names the sources by face.
 */
export async function searchByKey(
  this: Pick<
    KnowledgeSearchHost,
    'admissionDeps' | 'admitSources' | 'affinityOrderFor' | 'answerByRecord' | 'applyPermissionFilter' | 'defaultTopK' |
    'dropUnverifiedHits' | 'faceOfKey' | 'facedRefusals' | 'freshnessRepairs' | 'groupKeyOf' | 'handed' | 'options' |
    'planSearches' | 'readTenancyPosture' | 'repairStale' | 'resolveSearchTargets' | 'schemaFor' | 'searchRound' |
    'sourcesGroupableBy' | 'sourcesInScope' | 'sourcesNarrowedToVisible'
  >,
  query: string,
  opts: KnowledgeSearchOptions,
): Promise<KnowledgeSearchReport> {
  const scope = readSearchScope(opts.scope);
  const topK = opts.topK ?? this.defaultTopK;
  const groupBy = opts.groupBy;
  if (groupBy !== undefined) {
    if (typeof groupBy !== 'string' || groupBy.length === 0) {
      throw refusal('VALIDATION_ERROR', 400, '[knowledge] search groupBy must name a metadata field (a non-empty string).');
    }
    if (opts.granularity === 'chunk') {
      throw refusal(
        'VALIDATION_ERROR',
        400,
        `[knowledge] search groupBy ${quotedName(groupBy)} groups records, so it cannot be combined with granularity 'chunk'. ` +
          "Drop granularity, or pass granularity 'record'.",
      );
    }
  }
  if (opts.granularity !== undefined && opts.granularity !== 'chunk' && opts.granularity !== 'record') {
    throw refusal(
      'VALIDATION_ERROR',
      400,
      `[knowledge] search granularity must be 'chunk' or 'record', got '${String(opts.granularity)}'.`,
    );
  }
  const byRecord = opts.granularity === 'record' || groupBy !== undefined;
  const ctx = opts.executionContext;
  let admitted: Array<AdmittedSource & { scope?: AdapterScopeTerm[] }> =
    await this.admitSources(this.resolveSearchTargets(opts.sourceIds), ctx);
  if (scope !== undefined) admitted = this.sourcesInScope(admitted, scope);
  if (groupBy !== undefined) admitted = this.sourcesGroupableBy(admitted, groupBy);
  const engine = this.options.dataEngine;
  const filtered = ctx !== undefined && ctx.isSystem !== true && engine !== undefined;
  // A caller the re-check can remove hits for: each source ranks only the
  // records they may read, when those are few enough to name.
  if (filtered && admitted.length > 0) {
    admitted = await timedSegment('visible_ids', () => this.sourcesNarrowedToVisible(admitted, ctx, engine));
  }
  if (admitted.length === 0) return { hits: [], refused: [] };
  const refused: KnowledgeSearchRefusal[] = [];
  const sources = await this.planSearches(admitted, refused);
  noteSearchTargets(sources);
  // The sources whose every hit is checked against its live record before
  // it is served: the ones the earlier title rule could serve a field for.
  const verified = new Set(sources.filter((target) => target.verifyHits === true).map((target) => target.source.name));
  const served = async (hits: KnowledgeHit[]): Promise<KnowledgeHit[]> =>
    verified.size === 0 ? hits : this.dropUnverifiedHits(hits, verified);

  const widened = byRecord || filtered;
  const firstAsk = (_source: KnowledgeSource): number =>
    widened ? topK * SEARCH_FIRST_ROUND_FACTOR : topK;
  const groupOf = byRecord
    ? (hit: KnowledgeHit): string | undefined => this.groupKeyOf(hit, groupBy)
    : recordKeyOf;
  const first = await this.searchRound(query, sources, firstAsk, opts.filter, refused);
  if (first.size === 0 && refused.length > 0) throw wholeRefusal(this.facedRefusals(refused));
  const raw = [...first.values()].flatMap((answer) => answer.hits);
  let kept = await served(
    await timedSegment('permission_recheck', () => this.applyPermissionFilter(raw, ctx, byRecord), filtered),
  );
  let removed = raw.length - kept.length;

  if ((filtered || byRecord) && distinctGroups(kept, groupOf) < topK) {
    const saturated = sources.filter(({ source }) => {
      const answer = first.get(source.name);
      return widened && answer !== undefined && answer.answered >= firstAsk(source);
    });
    if (saturated.length > 0) {
      const refusedBefore = refused.length;
      noteRefill();
      const refill = await this.searchRound(query, saturated, () => topK * SEARCH_REFILL_FACTOR, opts.filter, refused);
      // A refilled source's second answer is a superset of its first: its
      // first-round survivors are dropped and the whole answer re-checked.
      const refilledHits = [...refill.values()].flatMap((answer) => answer.hits);
      const refilledKept = await served(
        await timedSegment('permission_recheck', () => this.applyPermissionFilter(refilledHits, ctx, byRecord), filtered),
      );
      const firstRaw = raw.filter((hit) => refill.has(hit.sourceId)).length;
      const firstKept = kept.filter((hit) => refill.has(hit.sourceId)).length;
      kept = [...kept.filter((hit) => !refill.has(hit.sourceId)), ...refilledKept];
      removed += refilledHits.length - refilledKept.length - (firstRaw - firstKept);
      // A source that refused the refill (its index changed between the two
      // rounds) is refused for the whole search: its first-round hits are
      // dropped, so no source is both answered and named as refused.
      const refusedInRefill = new Set(refused.slice(refusedBefore).map((r) => r.sourceId));
      if (refusedInRefill.size > 0) {
        kept = kept.filter((hit) => !refusedInRefill.has(hit.sourceId));
        if ([...first.keys()].every((id) => refusedInRefill.has(id))) throw wholeRefusal(this.facedRefusals(refused));
      }
    }
  }

  if (removed > 0) {
    this.options.logger?.debug?.(
      `[knowledge] the permission re-check and the per-hit record check removed ${removed} hit(s); ` +
        `${Math.min(byRecord ? distinctGroups(kept, groupOf) : kept.length, topK)} of topK=${topK} answered.`,
    );
  }
  kept.sort((a, b) => b.score - a.score);
  // [ADR-0161, the dated note of 2026-11-29 under K1] A source that declares
  // `affinity` re-orders its own units for the caller, by position, before
  // the cut to `topK`; the rounds, the refill and the re-check above are
  // unchanged, and so is every source that declares none.
  const order = await this.affinityOrderFor(kept, ctx);
  let answer: KnowledgeHit[];
  if (!byRecord) answer = order(kept).slice(0, topK);
  else {
    const byRecordAnswer = await this.answerByRecord(kept, topK, groupOf, order);
    answer = byRecordAnswer.hits;
    if (answer.length < topK && !byRecordAnswer.capped) {
      this.options.logger?.debug?.(
        `[knowledge] record-level search answered ${answer.length} of topK=${topK} ` +
          `${groupBy === undefined ? 'records' : `${quotedName(groupBy)} groups`}: no more within the refill cap ` +
          `(topK × ${SEARCH_REFILL_FACTOR} passages per source).`,
      );
    }
  }
  // [ADR-0161, the dated note of 2026-11-29 under K1] A source that declares
  // `expand.window`: each answered hit brings its neighbouring passages, cut
  // again from its record; `expand.follow`: the record each listed lookup
  // points at, read as the caller. They ride beside the hits, never as hits.
  const expansions = await expandAnswer.call(this, answer, sources, ctx);
  return { hits: answer, refused, ...(expansions === undefined ? {} : { expansions }) };
}

/**
 * The sources a `groupBy` search asks: each source that lists `groupBy` in
 * its `metadataFields`. Any other source answers no hits for this search —
 * its hits carry no group value, and a hit is never answered ungrouped.
 */
export function sourcesGroupableBy<T extends { source: KnowledgeSource }>(
  this: Pick<KnowledgeSearchHost, 'label' | 'options'>,
  sources: T[],
  groupBy: string,
): T[] {
  return sources.filter(({ source }) => {
    if ((source.source.metadataFields ?? []).includes(groupBy)) return true;
    this.options.logger?.debug?.(
      `[knowledge] source '${this.label(source)}' not searched for groupBy ${quotedName(groupBy)}: ` +
        'the field is not one of its metadataFields.',
    );
    return false;
  });
}

/**
 * The group a hit falls in under record granularity: with `groupBy`, the
 * hit's `metadata[groupBy]` value (`undefined` — no group, never answered —
 * when the hit carries none); without it, the parent record its source's
 * `documentBy` names, else the hit's record ({@link documentKeyOf}).
 */
export function groupKeyOf(
  this: Pick<KnowledgeSearchHost, 'handed'>,
  hit: KnowledgeHit,
  groupBy: string | undefined,
): string | undefined {
  if (groupBy === undefined) return documentKeyOf(hit, this.handed(hit.sourceId)?.source.documentBy);
  const value = hit.metadata?.[groupBy];
  if (value === undefined || value === null || value === '') return undefined;
  return `value:${stableJson(value)}`;
}

/**
 * [ADR-0161, the dated note of 2026-11-29 under K1] The affinity order of
 * one search ({@link orderByAffinity}): the identity when no hit in the list
 * belongs to a source that declares `affinity`, else a function that
 * re-orders a best-first list of units, each standing as its hit, per source
 * among the places that source's units hold.
 *
 * The caller's facts are resolved here, at most once per search, and only
 * those a declared entry of a source with a hit in the list reads
 * ({@link affinityFactNeeds}): `user` is the search's own `ctx.userId` and
 * costs no read; `business_unit` reads the caller's user row for its primary
 * unit and each unit up the chain, by id AS the caller through the data
 * engine (permissions, row-level security and field masking), so a unit the
 * caller may not read ends their chain below it. No organization row is
 * read. The system identity has no facts. A unit read that fails for a
 * reason other than a refusal leaves the units out, reported once at `warn`,
 * and keeps the `user` fact: the order is a convenience, and every hit it
 * would have moved is still answered. How many units moved goes to the
 * `debug` log, never to the answer.
 */
export async function affinityOrderFor(
  this: Pick<KnowledgeSearchHost, 'affinityFactsOf' | 'handed' | 'options'>,
  kept: readonly KnowledgeHit[],
  ctx: ExecutionContext | undefined,
): Promise<(units: KnowledgeHit[]) => KnowledgeHit[]> {
  const identity = (units: KnowledgeHit[]): KnowledgeHit[] => units;
  if (ctx === undefined) return identity;
  const entriesOf = (sourceId: string) => this.handed(sourceId)?.source.affinity;
  const declaring = new Map<string, KnowledgeSource>();
  for (const hit of kept) {
    if (declaring.has(hit.sourceId) || (entriesOf(hit.sourceId)?.length ?? 0) === 0) continue;
    declaring.set(hit.sourceId, this.handed(hit.sourceId)!);
  }
  if (declaring.size === 0) return identity;
  const facts = await this.affinityFactsOf(ctx, [...declaring.values()]);
  return (units) => {
    const { units: ordered, moved } = orderByAffinity(units, (hit) => hit, entriesOf, facts);
    if (moved > 0) {
      this.options.logger?.debug?.(`[knowledge] affinity re-ordered ${moved} of ${units.length} unit(s) for the caller.`);
    }
    return ordered;
  };
}

/** The caller facts of one search ({@link affinityOrderFor}), only those the declaring sources' entries read. */
export async function affinityFactsOf(
  this: Pick<KnowledgeSearchHost, 'label' | 'options'>,
  ctx: ExecutionContext,
  declaring: readonly KnowledgeSource[],
): Promise<AffinityCallerFacts> {
  const engine = this.options.dataEngine;
  const needs = affinityFactNeeds(declaring.flatMap((source) => source.source.affinity ?? []));
  return resolveAffinityFacts(
    ctx,
    async (object, id, fields) => {
      if (engine === undefined) return undefined;
      const rows = (await engine.find(object, {
        where: { id } as Record<string, unknown>,
        fields: [...fields],
        limit: 1,
        context: ctx,
      } as never)) as Array<Record<string, unknown>> | undefined;
      const row = Array.isArray(rows) ? rows[0] : undefined;
      return row && typeof row === 'object' ? row : undefined;
    },
    needs,
    (err) => {
      this.options.logger?.warn?.(
        `[knowledge] could not resolve the caller's business units for the affinity of ` +
          `${declaring.map((source) => `'${this.label(source)}'`).join(', ')}: ${(err as Error).message}; ` +
          'their business-unit entries match nothing for this search.',
      );
    },
  );
}

/**
 * The record-level answer: one hit per group, the group's best passage,
 * best group first, at most `topK`, after `order` re-orders the groups for
 * the caller (a source's `affinity`, {@link affinityOrderFor}) ahead of the
 * cut. `hits` is sorted best first.
 *
 * ## The freshness check
 *
 * The index is a copy, and a record may have changed since it was indexed.
 * So each `object`-source hit about to be answered is checked against its
 * record as it reads now — one system-context read per source, of the hits'
 * records only (at most `topK`), `{ $and: [where, { id: { $in } }] }`
 * projected to the fields assembly reads. A record that no longer exists or
 * no longer matches `where`, or whose recomputed `docHash` differs from the
 * hit's (the stored hash), is dropped — all of its passages — and its
 * document repaired in the background ({@link repairStale}) unless the source
 * opted out of the event sync (`refresh.onRecordChange: false`: an external
 * indexer owns that index, so the service writes nothing to it and the hit
 * is only dropped). A group whose
 * lead was dropped falls back to its next passage, and the next groups move
 * up; that is checked again, at most `SEARCH_FRESHNESS_ROUNDS` times, after
 * which a hit still unchecked is not answered (`capped`, logged at `debug`
 * by its own line). A hit whose adapter stores no
 * hash is checked for membership only. A read that fails drops that
 * source's checked hits (fail-closed), reported at `warn`.
 *
 * Not checked: a hit without a record id, and every hit when no data engine
 * is bound.
 */
export async function answerByRecord(
  this: Pick<KnowledgeSearchHost, 'checkFreshness' | 'handed' | 'options'>,
  hits: KnowledgeHit[],
  topK: number,
  groupOf: (hit: KnowledgeHit) => string | undefined,
  order: (units: KnowledgeHit[]) => KnowledgeHit[] = (units) => units,
): Promise<{ hits: KnowledgeHit[]; capped: boolean }> {
  const groups = new Map<string, KnowledgeHit[]>();
  for (const hit of hits) {
    const key = groupOf(hit);
    if (key === undefined) continue;
    const members = groups.get(key);
    if (members) members.push(hit);
    else groups.set(key, [hit]);
  }
  const engine = this.options.dataEngine;
  const checkKey = (hit: KnowledgeHit): string | undefined =>
    engine !== undefined && hit.sourceRecordId !== undefined && this.handed(hit.sourceId) !== undefined
      ? `${hit.sourceId}#${hit.sourceRecordId}`
      : undefined;
  const fresh = new Set<string>();
  const stale = new Set<string>();
  const leads = (): KnowledgeHit[] => {
    const out: KnowledgeHit[] = [];
    for (const members of groups.values()) {
      const lead = members.find((hit) => {
        const key = checkKey(hit);
        return key === undefined || !stale.has(key);
      });
      if (lead) out.push(lead);
    }
    // Each group stands as one unit, judged on its lead (the affinity order).
    return order(out.sort((a, b) => b.score - a.score)).slice(0, topK);
  };
  for (let round = 0; ; round++) {
    const top = leads();
    const unchecked = top.filter((hit) => {
      const key = checkKey(hit);
      return key !== undefined && !fresh.has(key);
    });
    if (unchecked.length === 0) return { hits: top, capped: false };
    if (round === SEARCH_FRESHNESS_ROUNDS) {
      this.options.logger?.debug?.(
        `[knowledge] record-level search stopped checking freshness after ${SEARCH_FRESHNESS_ROUNDS} rounds; ` +
          `${unchecked.length} unchecked hit(s) not answered.`,
      );
      return { hits: top.filter((hit) => !unchecked.includes(hit)), capped: true };
    }
    await this.checkFreshness(unchecked, fresh, stale);
  }
}

/**
 * One round of the freshness check ({@link answerByRecord}): read the
 * records `hits` name, one system-context read per source, and sort each
 * record into `fresh` or `stale` (`sourceId#recordId`).
 */
export async function checkFreshness(
  this: Pick<
    KnowledgeSearchHost,
    'freshnessRepairs' | 'handed' | 'options' | 'readTenancyPosture' | 'repairStale' | 'schemaFor'
  >,
  hits: KnowledgeHit[],
  fresh: Set<string>,
  stale: Set<string>,
): Promise<void> {
  const engine = this.options.dataEngine;
  if (!engine) return;
  const bySource = new Map<string, Map<string, KnowledgeHit>>();
  for (const hit of hits) {
    const records = bySource.get(hit.sourceId) ?? new Map<string, KnowledgeHit>();
    if (!records.has(hit.sourceRecordId!)) records.set(hit.sourceRecordId!, hit);
    bySource.set(hit.sourceId, records);
  }
  let posture: { value: TenancyPosture | undefined } | null | undefined;
  for (const [sourceId, records] of bySource) {
    const source = this.handed(sourceId)!;
    const objSource = source.source;
    const ids = [...records.keys()];
    const byId = { id: { $in: ids } };
    const schema = this.schemaFor(objSource.object);
    let rows: unknown;
    try {
      if (posture === undefined) {
        try {
          posture = { value: await this.readTenancyPosture() };
        } catch (err) {
          posture = null;
          this.options.logger?.warn?.(
            `[knowledge] the tenancy posture could not be read (${errorText(err)}); the freshness check of this ` +
              'search compares no document hash, only whether each record still belongs to its source.',
          );
        }
      }
      const fields = freshnessFields(objSource, schema, posture?.value);
      rows = await engine.find(
        objSource.object,
        {
          where: objSource.where !== undefined ? { $and: [objSource.where, byId] } : byId,
          ...(fields === undefined ? {} : { fields }),
        },
        { context: systemContext() },
      );
      if (!Array.isArray(rows)) {
        throw new Error(`the read answered ${describeValue(rows)} instead of a list of rows`);
      }
    } catch (err) {
      this.options.logger?.warn?.(
        `[knowledge] the freshness check of source '${sourceId}' could not read its records ` +
          `(${errorText(err)}); its hits are not answered.`,
      );
      for (const id of ids) stale.add(`${sourceId}#${id}`);
      continue;
    }
    const byRow = new Map<string, Record<string, unknown>>();
    for (const row of rows as Array<Record<string, unknown> | null | undefined>) {
      if (row && isRecordId(row.id)) byRow.set(String(row.id), row);
    }
    for (const [recordId, hit] of records) {
      const key = `${sourceId}#${recordId}`;
      const docId = documentIdFor(sourceId, recordId);
      const row = byRow.get(recordId);
      const changed =
        row !== undefined &&
        hit.docHash !== undefined &&
        posture !== null &&
        recordToDocument(source, objSource, row, schema, posture?.value).docHash !== hit.docHash;
      if (row === undefined || changed) {
        stale.add(key);
        this.repairStale(source, objSource, recordId);
      } else {
        fresh.add(key);
        if (hit.docHash !== undefined && posture !== null) this.freshnessRepairs.delete(docId);
      }
    }
  }
}

/**
 * The hits of `verified` sources whose stored document is the one the
 * current recipe assembles from the record as it reads now; every other hit
 * of those sources is dropped. A hit of any other source passes untouched.
 *
 * Why: a source the earlier title rule could serve a field for
 * (`mayServeEarlierRuleTitle`) is searched without the field gate's former
 * `title` arm, and its index may still hold a document assembled under
 * another recipe: one a build walked past and did not purge (a store with
 * no `listDocuments`, `refresh.onRecordChange: false`, a purge candidate
 * kept or listed under a foreign id), or one written between two builds
 * while the object's display field was another field. The recipe hash
 * cannot see either; this check reads the record. A hit survives only when
 * its record still belongs to the source (one system read per source,
 * `{ $and: [where, { id: { $in } }] }`, projected to the fields assembly
 * reads), its document id is the one the source derives from that record,
 * and the `docHash` the store holds equals the one {@link recordToDocument}
 * computes from the row under the current object definition (the title is
 * part of it). Strict, unlike {@link checkFreshness}: a hit with no record
 * id or no stored hash, a read that fails or answers no list, a posture
 * that cannot be read and a hash that cannot be computed each drop the hit.
 *
 * The read decides only whether a hit survives: a surviving hit is returned
 * as the store answered it, and nothing the read returned is put on it. A
 * stale record's document is repaired in the background ({@link
 * repairStale}), as the record-level check repairs it.
 */
export async function dropUnverifiedHits(
  this: Pick<
    KnowledgeSearchHost,
    'faceOfKey' | 'freshnessRepairs' | 'handed' | 'options' | 'readTenancyPosture' | 'repairStale' | 'schemaFor'
  >,
  hits: KnowledgeHit[],
  verified: ReadonlySet<string>,
): Promise<KnowledgeHit[]> {
  const engine = this.options.dataEngine;
  const checked = hits.filter((hit) => verified.has(hit.sourceId));
  if (checked.length === 0) return hits;
  const passed = new Set<KnowledgeHit>();
  const dropped = (sourceId: string, count: number, why: string): void => {
    if (count > 0) {
      this.options.logger?.debug?.(
        `[knowledge] ${count} hit(s) of source '${this.faceOfKey(sourceId)}' not served: ${why}`,
      );
    }
  };
  let posture: TenancyPosture | undefined;
  let postureRead = true;
  try {
    posture = await this.readTenancyPosture();
  } catch (err) {
    postureRead = false;
    this.options.logger?.warn?.(
      `[knowledge] the tenancy posture could not be read (${errorText(err)}); no hit of a source checked against its ` +
        'record is served this search (fail-closed).',
    );
  }
  const bySource = new Map<string, KnowledgeHit[]>();
  for (const hit of checked) bySource.set(hit.sourceId, [...(bySource.get(hit.sourceId) ?? []), hit]);
  for (const [sourceId, sourceHits] of bySource) {
    const source = this.handed(sourceId);
    if (!engine || !postureRead || !source || source.source.kind !== 'object') {
      dropped(sourceId, sourceHits.length, 'their records cannot be read to check them.');
      continue;
    }
    const objSource = source.source;
    const usable = sourceHits.filter(
      (hit) => isRecordId(hit.sourceRecordId) && typeof hit.docHash === 'string' && hit.docHash !== '',
    );
    dropped(sourceId, sourceHits.length - usable.length, 'a hit names no record or carries no stored hash.');
    if (usable.length === 0) continue;
    const ids = [...new Set(usable.map((hit) => String(hit.sourceRecordId)))];
    const byId = { id: { $in: ids } };
    const schema = this.schemaFor(objSource.object);
    let rows: unknown;
    try {
      const fields = freshnessFields(objSource, schema, posture);
      rows = await engine.find(
        objSource.object,
        {
          where: objSource.where !== undefined ? { $and: [objSource.where, byId] } : byId,
          ...(fields === undefined ? {} : { fields }),
        },
        { context: systemContext() },
      );
      if (!Array.isArray(rows)) throw new Error(`the read answered ${describeValue(rows)} instead of a list of rows`);
    } catch (err) {
      this.options.logger?.warn?.(
        `[knowledge] the records of source '${this.faceOfKey(sourceId)}' could not be read to check its hits ` +
          `(${errorText(err)}); none is served (fail-closed).`,
      );
      continue;
    }
    const byRow = new Map<string, Record<string, unknown>>();
    for (const row of rows as Array<Record<string, unknown> | null | undefined>) {
      if (row && isRecordId(row.id)) byRow.set(String(row.id), row);
    }
    const current = new Map<string, string | undefined>();
    for (const hit of usable) {
      const recordId = String(hit.sourceRecordId);
      if (hit.documentId !== documentIdFor(sourceId, recordId)) continue;
      if (!current.has(recordId)) {
        const row = byRow.get(recordId);
        let hash: string | undefined;
        if (row !== undefined) {
          try {
            hash = recordToDocument(source, objSource, row, schema, posture).docHash;
          } catch {
            hash = undefined;
          }
        }
        current.set(recordId, hash);
        if (row === undefined || (hash !== undefined && hash !== hit.docHash)) this.repairStale(source, objSource, recordId);
      }
      const hash = current.get(recordId);
      if (hash !== undefined && hash === hit.docHash) {
        passed.add(hit);
        this.freshnessRepairs.delete(documentIdFor(sourceId, recordId));
      }
    }
    dropped(
      sourceId,
      usable.filter((hit) => !passed.has(hit)).length,
      'the record no longer belongs to the source, or the stored document is not the one the current recipe assembles from it.',
    );
  }
  return hits.filter((hit) => !verified.has(hit.sourceId) || passed.has(hit));
}

/**
 * Repair the document of a record the freshness check found stale: the
 * event sync's own path ({@link syncRecord}, serialized per document), run
 * in system context, in this process and NOT awaited — the search that found
 * it answers without it. Single-flight per document, and at most once per
 * document until a later search finds its hash matching. Never throws into
 * the search. The scheduled reconcile does not take it over: the reconcile
 * walks whole sources, and this repairs one document now. That is the
 * inline path.
 *
 * While record syncs run through the queue ({@link routeRecordSyncs}) the
 * repair is a record-sync message with reason `freshness`, for this source
 * alone: it survives a restart of the process that searched and is retried
 * like any other sync. A message that could not be published is reported
 * at `error` and the document is left to the next search that finds it
 * stale.
 *
 * A source with `refresh.onRecordChange: false` is never repaired: it is
 * asked through {@link objectSourcesFor}, the one predicate that keeps the
 * service's writes out of a source an external indexer owns, so the stale
 * hit is dropped from the answer and its index entry left to that indexer.
 */
export function repairStale(
  this: Pick<
    KnowledgeSearchHost,
    'freshnessRepairs' | 'publishRecordSyncs' | 'recordSyncPublisher' | 'serializeRecordSync' | 'syncRecord'
  >,
  source: KnowledgeSource,
  objSource: ObjectKnowledgeSource,
  recordId: string,
): void {
  if (objectSourcesFor([source], objSource.object).length === 0) return;
  const docId = documentIdFor(source.name, recordId);
  if (this.freshnessRepairs.has(docId)) return;
  this.freshnessRepairs.add(docId);
  if (this.recordSyncPublisher) {
    this.publishRecordSyncs([source], objSource.object, recordId, 'freshness', () => this.freshnessRepairs.delete(docId));
    return;
  }
  void this.serializeRecordSync(docId, () => this.syncRecord(source, objSource.object, recordId, { id: recordId }));
}

/**
 * Each admitted source paired with the adapter it binds to, resolved here
 * once for the whole search, and the fingerprint its search carries
 * ({@link planIndex}); a source whose adapter does not resolve carries the
 * coded refusal instead and is refused by the round, never searched.
 *
 * A source admitted with `proveIndex` ({@link admitSources}) is searched
 * only when its index is proven built under the current recipe
 * ({@link unprovenIndex}); otherwise it is not searched and is added to
 * `refused` as `KNOWLEDGE_REBUILD_REQUIRED` (409), the operator told why at
 * `warn`. Each says whether a rebuild ends the refusal: for a source no
 * build can prove, neither promises one. The boot's build pass, a reload,
 * the reconcile and the operator's rebuild are what build a source; a
 * search never starts a build.
 */
export async function planSearches(
  this: Pick<
    KnowledgeSearchHost,
    'adapterIdFor' | 'getAdapter' | 'label' | 'options' | 'planIndex' | 'readChunkTarget' | 'unprovenIndex'
  >,
  admitted: Array<AdmittedSource & { scope?: AdapterScopeTerm[] }>,
  refused: KnowledgeSearchRefusal[],
): Promise<SearchTarget[]> {
  const out: SearchTarget[] = [];
  // The settings page's chunk target, read at most once for the whole search.
  let target: Promise<number | undefined> | undefined;
  const chunkTarget = (): Promise<number | undefined> => (target ??= this.readChunkTarget());
  // One slot per adapter instance that has `embedQuery`, shared by every
  // source the search binds to it and by both rounds: it holds the one
  // function the search hands that instance as `queryVector`
  // ({@link searchRound}; ADR-0161, the dated note of 2026-12-01 under K8).
  const questions = new Map<IKnowledgeAdapter, SearchQuestion>();
  const questionFor = (adapter: IKnowledgeAdapter): SearchQuestion => {
    let slot = questions.get(adapter);
    if (slot === undefined) questions.set(adapter, (slot = {}));
    return slot;
  };
  for (const { proveIndex, ...entry } of admitted) {
    // The adapter is resolved here, once per search: the proof below is read
    // from this instance and both rounds search this instance, so a source
    // cannot change binding between the check and the use.
    let adapterId: string;
    let adapter: IKnowledgeAdapter;
    try {
      adapterId = this.adapterIdFor(entry.source);
      adapter = this.getAdapter(adapterId);
    } catch (err) {
      // Refused like an adapter that cannot serve, as the round refuses it; a
      // source that needs the index proof is never searched without it.
      out.push({ ...entry, binding: { refusal: codedRefusalOf(err) } });
      continue;
    }
    // [#38692 phase 1a] The effective retrieval mode: the source's
    // declaration, else the adapter's default. A declared mode the adapter
    // does not run is refused like an adapter that cannot serve, never
    // searched another way; the boot said so at `error`
    // (`reportUnsupportedRetrieval`). The mode and where it came from are the
    // operator's, at `debug`, never the caller's answer.
    const retrieval = resolveRetrievalMode(entry.source, adapter);
    if (retrieval.refused) {
      out.push({
        ...entry,
        binding: {
          refusal: {
            code: RETRIEVAL_UNSUPPORTED_CODE,
            status: 503,
            message: `Knowledge source '${this.label(entry.source)}' is not searched: ` +
              retrievalRefusalText(adapterId, retrieval.declared, adapter),
          },
        },
      });
      continue;
    }
    if (retrieval.mode !== undefined) {
      this.options.logger?.debug?.(
        `[knowledge] source '${this.label(entry.source)}' searched in '${retrieval.mode}' mode ` +
          `(${retrieval.from === 'source' ? 'declared by the source' : `the default of adapter '${adapterId}'`}).`,
      );
    }
    const plan = await this.planIndex(entry.source, adapter, chunkTarget);
    if (proveIndex === true) {
      const unproven = await this.unprovenIndex(plan);
      if (unproven !== undefined) {
        const label = this.label(entry.source);
        refused.push({
          sourceId: entry.source.name,
          code: INDEX_NOT_PROVEN_CODE,
          status: 409,
          message: `Knowledge source '${label}' is not searched: its index is not proven built under the current recipe. ` +
            UNPROVEN_CALLER_TEXT[unproven.ends],
        });
        this.options.logger?.warn?.(
          `[knowledge] source '${label}' not searched (${INDEX_NOT_PROVEN_CODE}): ${unproven.why} Its object declares ` +
            "a field named 'title' the source does not serve, and a document indexed under the earlier title rule " +
            "carries that field's value, so the source is searched only once its index is proven built under the " +
            `current recipe. ${UNPROVEN_OPERATOR_TEXT[unproven.ends]}`,
        );
        continue;
      }
    }
    out.push({
      ...entry,
      binding: {
        adapterId,
        adapter,
        // Whether a call embeds is the adapter's to decide, never judged here.
        ...(typeof adapter.embedQuery === 'function' ? { question: questionFor(adapter) } : {}),
      },
      fingerprint: plan.index.fingerprint,
      ...(plan.split === undefined ? {} : { split: plan.split }),
      ...(proveIndex === true ? { verifyHits: true as const } : {}),
      ...(retrieval.mode === undefined ? {} : { retrieval: { mode: retrieval.mode } }),
    });
  }
  return out;
}

/**
 * Why `plan`'s source is not proven built under the current recipe, and
 * what ends it, or `undefined` when it is proven: its adapter's
 * `indexStatus` reports the fingerprint AND the recipe hash
 * {@link planIndex} computes now, and the builds that record that hash
 * purge what they did not walk.
 *
 * The recipe hash names the title rule (ADR-0161 K7), and an adapter
 * records it only at `completeBuild`, the end of a complete build. A
 * complete build rewrites every document whose title changed (`docHash`
 * covers the title) and, when it purges, removes every document it did not
 * walk. It does not purge, and still records the hash, for a source with
 * `refresh.onRecordChange: false` and on an adapter with no
 * `listDocuments` ({@link walkObjectSource}): a document it did not walk,
 * such as one whose row left the source's `where`, keeps what it was
 * assembled with. So those two shapes are never proven, before any read,
 * whatever the hash reads; nor is an adapter with no `indexStatus` (nothing
 * to read) or no `completeBuild` (nothing ever records a hash).
 *
 * The proof covers what the last complete build walked and purged. Read on
 * every search that needs it, never cached: another node may rebuild, or
 * drop, the index. Fails closed: a status that throws is not proven.
 */
export async function unprovenIndex(plan: IndexPlan): Promise<{ why: string; ends: UnprovenEnd } | undefined> {
  const { adapter, index, source } = plan;
  if ((source.refresh?.onRecordChange ?? true) === false) {
    return {
      ends: 'never',
      why:
        'refresh.onRecordChange is false, so an external indexer owns its index: a build of it purges nothing, ' +
        'so a recorded recipe hash does not prove the index holds no document assembled under an earlier recipe.',
    };
  }
  if (typeof adapter.indexStatus !== 'function') {
    return {
      ends: 'never',
      why: `the adapter '${adapter.id}' reports no index status (no indexStatus), so what its index was built under cannot be read.`,
    };
  }
  if (typeof adapter.completeBuild !== 'function') {
    return {
      ends: 'never',
      why: `the adapter '${adapter.id}' has no completeBuild, so no build records a recipe hash for its index.`,
    };
  }
  if (typeof adapter.listDocuments !== 'function') {
    return {
      ends: 'never',
      why:
        `the adapter '${adapter.id}' does not list its documents (no listDocuments), so a complete build cannot purge a ` +
        'document it did not walk, and a recorded recipe hash does not prove the index holds none assembled under an ' +
        'earlier recipe.',
    };
  }
  let held: AdapterIndexStatus;
  try {
    held = await adapter.indexStatus(plan.context('search'));
  } catch (err) {
    return { ends: 'unreadable', why: `the adapter's index status could not be read (${operatorText(err)}).` };
  }
  if (held?.fingerprint !== index.fingerprint) {
    return { ends: 'rebuild', why: 'the index holds no complete build under the current fingerprint.' };
  }
  if (held.recipeHash !== index.recipeHash) {
    return {
      ends: 'rebuild',
      why: held.recipeHash === undefined
        ? 'the index records no recipe hash: no complete build of it has completed.'
        : "the index was last completed under another recipe (the source's where, metadataFields, title rule or withheld fields).",
    };
  }
  return undefined;
}

/**
 * The function one search hands one adapter instance as
 * `AdapterSearchOptions.queryVector` (ADR-0161, the dated note of 2026-12-01
 * under K8): its first call runs `embed`, the instance's `embedQuery` for the
 * search's query; every later call answers the same promise, a rejected one
 * too. A rejection is `embedQuery`'s own error, never wrapped, and reaches the
 * adapter that asked; nothing here reads the vector.
 */
function memoisedQuestion(embed: () => Promise<readonly number[]>): () => Promise<readonly number[]> {
  let vector: Promise<readonly number[]> | undefined;
  // `async` turns a synchronous throw of `embed` into the same rejected promise.
  return () => (vector ??= (async () => embed())());
}

/**
 * One round of {@link search}: ask each source's adapter for `ask(source)`
 * hits. Answers, per source that answered, the hits it serves and how many
 * the adapter returned (`answered`, before a hit naming another source or
 * outside the scope is dropped — what decides whether the adapter may hold
 * more). A source whose adapter is unknown or throws is absent from the
 * answer and named in `refused`, never answered as no hits: a coded refusal
 * (ADR-0112 `code` and `status`) keeps its code and message; any other throw
 * (an embedder that cannot be reached, a timeout outside the store) is
 * refused as ADR-0112 `SERVICE_UNAVAILABLE` (503) under a platform sentence
 * naming the source, and its own message goes to the operator's `error` line
 * only.
 *
 * Under a scope, the adapter is handed the source's terms, and every hit it
 * answers is checked against them ({@link scopeCheck}, fail closed). The first
 * time the check drops a hit of an adapter, that is reported once for the
 * adapter, at `warn`: it does not apply the scope before ranking, or answers
 * hits without the document's metadata, so its scoped searches may answer
 * fewer than `topK` (ADR-0161 K8, rule 2). How many hits were dropped is
 * logged, never returned.
 */
export async function searchRound(
  this: Pick<KnowledgeSearchHost, 'checkScope' | 'faceOfKey' | 'label' | 'options' | 'searchTerms'>,
  query: string,
  sources: SearchTarget[],
  ask: (source: KnowledgeSource) => number,
  filter: Record<string, unknown> | undefined,
  refused: KnowledgeSearchRefusal[],
): Promise<Map<string, { hits: KnowledgeHit[]; answered: number }>> {
  const out = new Map<string, { hits: KnowledgeHit[]; answered: number }>();
  for (const target of sources) {
    const { source, organizationIds, fingerprint, scope, binding, retrieval } = target;
    // Refused like an adapter that cannot serve: the caller is told which
    // source was not searched and why; the boot said so at `error`
    // (`reportUnmountedAdapters`), so no line per search. The adapter was
    // resolved once for the whole search ({@link planSearches}); a round
    // searches that instance and never looks it up again.
    if ('refusal' in binding) {
      if (binding.refusal !== undefined) refused.push({ sourceId: source.name, ...binding.refusal });
      continue;
    }
    const { adapterId, adapter, question } = binding;
    // The one function this search hands this instance, made by its first
    // call: the adapter calls it where it embeds the query, after its own
    // refusals, so a failed embed is the adapter's throw and is refused below
    // as any throw from `search` is (ADR-0161, the dated note of 2026-12-01
    // under K8).
    const embedQuery = adapter.embedQuery;
    const queryVector =
      question === undefined || embedQuery === undefined
        ? undefined
        : (question.queryVector ??= memoisedQuestion(() =>
            timedSegment('embed', () => embedQuery.call(adapter, query))));
    try {
      // The question's keyword terms, cut once for this source and both rounds
      // (ADR-0161, the dated note of 2026-12-05 under K8); none under `vector`,
      // which runs no keyword leg, and none where no segmenter is composed.
      const keywordTerms = retrieval?.mode === 'vector'
        ? undefined
        : await (target.keywordTerms ??= this.searchTerms.termsFor(query, this.faceOfKey(source.name)));
      const hits = await adapter.search(query, {
        source,
        topK: ask(source),
        filter,
        ...(organizationIds === undefined ? {} : { organizationIds }),
        ...(fingerprint === undefined ? {} : { index: { fingerprint } }),
        ...(scope === undefined ? {} : { scope: scope.map((term) => ({ ...term, ids: [...term.ids] })) }),
        ...(retrieval === undefined ? {} : { retrieval: { mode: retrieval.mode } }),
        ...(queryVector === undefined ? {} : { queryVector }),
        ...(keywordTerms === undefined ? {} : { keywordTerms: [...keywordTerms] }),
      });
      // A hit is served as the source it was searched for. One whose
      // `sourceId` names another source (an adapter answering from a store
      // two sources share) is dropped: that source's admission was never
      // asked for this hit, so serving it would skip the gates above.
      const served: KnowledgeHit[] = [];
      for (const hit of hits) if (hit.sourceId === source.name) served.push(hit);
      const foreign = hits.length - served.length;
      if (foreign > 0) {
        this.options.logger?.warn?.(
          `[knowledge] adapter '${adapterId}' answered ${foreign} hit(s) for source '${this.label(source)}' that name ` +
            'another source; dropped — a hit is served only as the source it was searched for.',
        );
      }
      out.set(source.name, {
        hits: scope === undefined ? served : this.checkScope(served, scope, source, adapterId),
        answered: hits.length,
      });
    } catch (err) {
      const coded = codedRefusalOf(err);
      if (coded !== undefined) {
        // The caller reads the code and the adapter's one-sentence message;
        // the operator reads its remedy (the SQL to run, say) here.
        refused.push({ sourceId: source.name, ...coded });
        this.options.logger?.warn?.(
          `[knowledge] source '${this.label(source)}' refused this search and was not searched (${coded.code}): ${operatorText(err)}`,
        );
        continue;
      }
      // Refused like an adapter that cannot serve, never answered as zero
      // hits: the caller is told which source was not searched. The thrown
      // message can carry hosts, SQL or keys, so the caller reads a platform
      // sentence; the operator reads the adapter's own text here.
      refused.push({
        sourceId: source.name,
        code: UNMOUNTED_ADAPTER_CODE,
        status: 503,
        message: `[knowledge] source '${this.label(source)}' could not be searched: its adapter '${adapterId}' failed.`,
      });
      this.options.logger?.error?.(
        `[knowledge] adapter '${adapterId}' search failed for source '${this.label(source)}': ${(err as Error).message}`,
      );
    }
  }
  return out;
}

/**
 * [ADR-0161 K8, item 17] Pair each admitted source with the terms `scope`
 * gives it ({@link scopeTermsFor}): a `record` term for an entry naming the
 * object the source indexes, a `metadata` term for an entry naming a parent
 * object the source reaches through the one parent link it lists in
 * `metadataFields`, read from the object's registered definition. A source
 * no entry reaches is not
 * searched, logged at `debug`. A source that lists two or more parent links
 * to an entry's object is not reached by that entry, reported once per
 * source and object at `warn`, naming the fields.
 */
export function sourcesInScope<T extends { source: KnowledgeSource }>(
  this: Pick<KnowledgeSearchHost, 'label' | 'options' | 'schemaFor' | 'scopeAmbiguousReported'>,
  sources: T[],
  scope: readonly SearchScopeEntry[],
): Array<T & { scope: AdapterScopeTerm[] }> {
  const out: Array<T & { scope: AdapterScopeTerm[] }> = [];
  for (const entry of sources) {
    const { terms, ambiguous } = scopeTermsFor(entry.source, scope, (object) => this.schemaFor(object));
    for (const { object, fields } of ambiguous) {
      const key = `${entry.source.name}\u0000${object}`;
      if (this.scopeAmbiguousReported.has(key)) continue;
      this.scopeAmbiguousReported.add(key);
      this.options.logger?.warn?.(
        `[knowledge] source '${this.label(entry.source)}' lists ${fields.length} fields pointing at '${object}' ` +
          `(${fields.join(', ')}); a search scoped to '${object}' records does not reach it — ` +
          'it is not told which field the scope means.',
      );
    }
    if (terms.length === 0) {
      this.options.logger?.debug?.(
        `[knowledge] source '${this.label(entry.source)}' not searched: no entry of the search's scope reaches it.`,
      );
      continue;
    }
    out.push({ ...entry, scope: terms });
  }
  return out;
}

/**
 * Narrow each source's search to the records a non-system caller may read
 * ({@link narrowToVisible}). Per source, the ids of the records it indexes
 * that the caller may read are read first — as the caller, under the
 * source's `where`, ids only, at most {@link SEARCH_VISIBLE_IDS_MAX} + 1 —
 * once per object and `where` the search asks. When the caller may read no
 * more than {@link SEARCH_VISIBLE_IDS_MAX}, the source is handed them as a
 * `record` term, intersected with the caller's own scope, so its adapter
 * ranks only those rows and a narrow caller's answers are not crowded out of
 * the refill cap by rows they could never be served.
 *
 * A source is searched as before — on the caller's own scope, its hits
 * re-checked within the refill cap — when the caller may read more than
 * that, when the caller's scope holds a parent (`metadata`) term, when the
 * narrowing names no record (the caller may read none of what the source
 * could answer: answered as before, no hit or the source's refusal, never a
 * new kind of empty), or when the read fails (logged at `warn`). Nothing here decides access: every hit is
 * still re-checked as the caller ({@link applyPermissionFilter}), and the
 * organization filter each source carries is not touched.
 */
export async function sourcesNarrowedToVisible<T extends { source: KnowledgeSource; scope?: AdapterScopeTerm[] }>(
  this: Pick<KnowledgeSearchHost, 'readVisibleIds'>,
  sources: T[],
  ctx: ExecutionContext,
  engine: IDataEngine,
): Promise<T[]> {
  const reads = new Map<string, Promise<string[] | undefined>>();
  const visibleOf = (objSource: ObjectKnowledgeSource): Promise<string[] | undefined> => {
    const key = JSON.stringify([objSource.object, objSource.where ?? null]);
    let read = reads.get(key);
    if (read === undefined) {
      read = this.readVisibleIds(objSource, ctx, engine);
      reads.set(key, read);
    }
    return read;
  };
  const visible = sources.map((entry) =>
    entry.scope?.some((term) => term.kind !== 'record') === true
      ? Promise.resolve(undefined)
      : visibleOf(entry.source.source));
  const out: T[] = [];
  for (const [i, entry] of sources.entries()) {
    const ids = await visible[i];
    const narrowed = ids === undefined ? undefined : narrowToVisible(entry.scope, ids);
    // A narrowing that names no record is not applied: the source is
    // searched as before, so a caller who may read none of its records is
    // answered as before too — no hit, or the source's refusal.
    if (narrowed === undefined || narrowed.every((term) => term.ids.length === 0)) {
      out.push(entry);
      continue;
    }
    out.push({ ...entry, scope: narrowed });
  }
  return out;
}

/**
 * The ids of the records of `objSource` the caller may read, read as the
 * caller under the source's `where`; `undefined` when there are more than
 * {@link SEARCH_VISIBLE_IDS_MAX} or the read fails.
 */
export async function readVisibleIds(
  this: Pick<KnowledgeSearchHost, 'options'>,
  objSource: ObjectKnowledgeSource,
  ctx: ExecutionContext,
  engine: IDataEngine,
): Promise<string[] | undefined> {
  let rows: unknown;
  try {
    // As the caller, in the query, as the permission re-read asks.
    rows = await engine.find(objSource.object, {
      ...(objSource.where === undefined ? {} : { where: objSource.where }),
      fields: ['id'],
      limit: SEARCH_VISIBLE_IDS_MAX + 1,
      context: ctx,
    } as never);
    if (!Array.isArray(rows)) throw new Error(`the read answered ${describeValue(rows)} instead of a list of rows`);
  } catch (err) {
    this.options.logger?.warn?.(
      `[knowledge] the caller's readable records of object='${objSource.object}' could not be read ` +
        `(${errorText(err)}); its sources are searched unnarrowed, every hit re-checked.`,
    );
    return undefined;
  }
  if (rows.length > SEARCH_VISIBLE_IDS_MAX) return undefined;
  const ids: string[] = [];
  for (const row of rows as Array<{ id?: unknown } | null | undefined>) {
    const id = row?.id;
    if ((typeof id === 'string' && id.length > 0) || typeof id === 'number') ids.push(String(id));
  }
  return ids;
}

/**
 * The hits of `source` that some scope term holds for ({@link scopeCheck});
 * the rest are dropped, and the first time an adapter's answer loses a hit
 * here it is reported once, at `warn` ({@link searchRound}).
 */
export function checkScope(
  this: Pick<KnowledgeSearchHost, 'label' | 'options' | 'scopeIgnoredReported'>,
  hits: KnowledgeHit[],
  terms: readonly AdapterScopeTerm[],
  source: KnowledgeSource,
  adapterId: string,
): KnowledgeHit[] {
  const inScope = scopeCheck(terms);
  const kept = hits.filter(inScope);
  const dropped = hits.length - kept.length;
  if (dropped > 0 && !this.scopeIgnoredReported.has(adapterId)) {
    this.scopeIgnoredReported.add(adapterId);
    this.options.logger?.warn?.(
      `[knowledge] adapter '${adapterId}' answered ${dropped} hit(s) for source '${this.label(source)}' outside the ` +
        "search's scope; dropped. The adapter does not apply AdapterSearchOptions.scope before ranking, or answers " +
        "hits without the document's metadata, so its scoped searches may answer fewer than topK. " +
        'Reported once for this adapter.',
    );
  }
  return kept;
}

/**
 * The sources a search asks: every source whose `aiExposed` is not `false`,
 * or the ones `sourceIds` names — each read by the one rule, so a name
 * several sources have refuses the search (`409 RESOURCE_CONFLICT`) and a
 * name none has is skipped, reported at `warn`.
 */
export function resolveSearchTargets(
  this: Pick<KnowledgeSearchHost, 'handedSources' | 'options' | 'registry'>,
  sourceIds?: string[],
): KnowledgeSource[] {
  if (!sourceIds || sourceIds.length === 0) {
    return this.handedSources().filter((s) => s.aiExposed !== false);
  }
  const out = new Map<string, KnowledgeSource>();
  for (const id of sourceIds) {
    const entry = this.registry.resolve(id);
    if (entry) out.set(entry.key, entry.handed);
    else this.options.logger?.warn?.(`[knowledge] search target '${id}' not registered; skipping.`);
  }
  return [...out.values()];
}
