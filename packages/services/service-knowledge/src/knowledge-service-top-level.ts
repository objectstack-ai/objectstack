// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38660] The top-level declarations of `knowledge-service.ts` other than the
 * class: the options, logger and held-reading shapes the service is built with,
 * and the helpers, constants, refusal texts and record-to-document assembly its
 * bodies use. Moved here whole, in their order, not edited, so the facets
 * (`knowledge-service-host.ts` names them) import them without importing the
 * class module.
 * `knowledge-service.ts` re-exports what it exported before, under the same
 * names; a declaration a facet or the facade reads gained `export`, and none of
 * them is exported from the package entry (`index.ts` is unchanged).
 */

import { createHash } from 'node:crypto';
import type {
  AdapterContext,
  AdapterIndexExpectation,
  AdapterScopeTerm,
  IDataEngine,
  IKnowledgeAdapter,
  IQueueService,
  ISegmenterService,
} from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type {
  KnowledgeDocument,
  KnowledgeHit,
  KnowledgeRetrievalMode,
  KnowledgeSource,
  ObjectKnowledgeSource,
} from '@objectstack/spec/ai';
import { collectCredentialWriteResponseFields, collectInternalWriteResponseFields } from '@objectstack/core';
import { type TenancyPosture, postureEnforcesWall } from '@objectstack/spec/security';
import { resolveInjectedSystemColumns } from '@objectstack/spec/data';
import { documentUnitValueOf } from './knowledge-tools.js';
import type { ResolvedSplit } from './split/index.js';
import type { KnowledgeHitExpansion } from './knowledge-expand.js';
import type { KnowledgeSourceEntry } from './knowledge-source-registry.js';
import { type KnowledgeTenancyPostureResolver, documentOrganizationId } from './knowledge-organization-scope.js';
import {
  type KnowledgeAdmissionDeps,
  type KnowledgeFieldSecurity,
  declaredFields,
  documentTitleField,
  selectingFieldsOf,
} from './knowledge-source-admission.js';
import type { KnowledgeBuildLock, KnowledgeBuildRecord } from './knowledge-build.js';
import type { KnowledgeSyncStateStore } from './knowledge-sync-state.js';


/**
 * Minimal logger shape; falls back to no-op when none is provided.
 */
export interface KnowledgeLogger {
  info?(msg: string, ...rest: unknown[]): void;
  /**
   * The GUARANTEED fallback channel (#9754). `error` stays optional — hosts do
   * inject reduced sinks — so `warn` is where a durability report lands when
   * `error` is absent, and a fallback that may itself be missing is not a
   * fallback. Call sites keep the `logger?.warn?.(…)` spelling as the backstop
   * for hosts the TYPE cannot reach; `SweepLogger` in plugin-email's
   * `outbox-sweep.ts` carries the full reasoning and the measurement.
   */
  warn(msg: string, ...rest: unknown[]): void;
  error?(msg: string, ...rest: unknown[]): void;
  debug?(msg: string, ...rest: unknown[]): void;
}

/**
 * Constructor options for `KnowledgeService`.
 */
/**
 * [ADR-0161 K8, the dated note on item 12] Why a knowledge service the
 * runtime composed is not enabled at this boot: each half that is missing.
 * At least one member is set. Read once per boot, at `kernel:bootstrapped`,
 * by `KnowledgeServicePlugin`, and handed to {@link KnowledgeService.settleEnablement}.
 */
export interface KnowledgeHeldReading {
  /**
   * Set when no embedder is available — none registered by a plugin, and the
   * saved `ai.embedder_*` settings build none: why, as operator text (the
   * settings that are missing or do not build one). Never a key.
   */
  readonly embedder?: string;
  /** Set when the deployment's store is not mounted: the id of its adapter, which nothing registered. */
  readonly store?: string;
}

export interface KnowledgeServiceOptions {
  /** Data engine used for RLS re-checks and bulk reindex walks. Optional in tests. */
  dataEngine?: IDataEngine;
  /** Optional structured logger. */
  logger?: KnowledgeLogger;
  /**
   * [ADR-0161 K4 ◆] The deployment's adapter: the id of the store the
   * runtime mounted beside this service for the `knowledge` capability
   * (`pgvector` on PostgreSQL, `turso` otherwise — `resolveCapabilityArgument`
   * in `@objectstack/core` sets it on the plugin it constructs). A source
   * that names no `adapter` binds to it while an adapter of that id is
   * registered. Only the runtime that mounts the store sets it: an adapter
   * application code registers is never the deployment's by registering
   * (`registerAdapter` takes no such mark). A service option, not an
   * adapter-contract member (ADR-0161 K8, "What counts as a member").
   * Omitted (a host that mounts the service itself), a source that names
   * no adapter binds to the only adapter registered.
   */
  deploymentAdapter?: string;
  /**
   * [ADR-0161 K8, the dated note on item 12] The runtime composed this
   * service, so it is enabled by configuration: until the boot's reading
   * settles it ({@link KnowledgeService.settleEnablement}), the service hands
   * out no tool definition and a record sync waits for the reading, calling
   * no store, and once settled it either serves or holds its sources. `KnowledgeServicePlugin` sets it from its `runtimeComposed`
   * option. Omitted (a host that mounts the service itself), the service
   * serves from the start, as it always has.
   */
  enabledByConfiguration?: boolean;
  /**
   * The `security` service, resolved at search time, for the field gate
   * (`knowledge-source-admission.ts`). Answers `undefined` when the host
   * registers none: the contract's fallback then applies (every field
   * declaring a `maskingRule` is not queryable). `KnowledgeServicePlugin`
   * always wires it; omitted, the service reads as a host with no security
   * service.
   */
  resolveSecurity?: () => KnowledgeFieldSecurity | undefined;
  /**
   * The settings page's `knowledge.chunk_target`, read each time the service
   * splits a batch of documents — never once at boot, so a value saved later
   * applies to the next write. Answers `undefined` when nothing is stored or
   * no settings service serves the namespace; the splitter then uses a
   * source's own `split.maxChars`, else 800. A rejection is reported at `warn`
   * and read as `undefined`. `KnowledgeServicePlugin` wires it to the
   * `settings` service.
   */
  resolveChunkTarget?: () => Promise<number | undefined>;
  /**
   * The deployment's effective tenancy posture (ADR-0105 D1), read at each
   * assembly and each search (ADR-0161 K8, item 9): under `group` and
   * `isolated` a document assembled from a record carries the record's
   * organization, and a search hands the adapter the caller's organizations
   * (`knowledge-organization-scope.ts`). Answers `undefined` where no
   * `tenancy` service is composed, and throws where one is registered but
   * cannot be read. `KnowledgeServicePlugin` always wires it; omitted, the
   * service reads as a `single`-posture deployment.
   */
  resolveTenancyPosture?: KnowledgeTenancyPostureResolver;
  /**
   * The kernel's segmenter (`ISegmenterService`, the `segmenter` slot),
   * resolved each time a search cuts its question, never at boot: the slot
   * may be filled later, and its absence is not a verdict to keep. Answers
   * `undefined` where none is composed; the service then hands no keyword
   * terms, and each adapter cuts the question itself. `KnowledgeServicePlugin`
   * wires it; omitted, the service hands none.
   */
  resolveSegmenter?: () => ISegmenterService | undefined;
  /**
   * The cluster lock a build runs under (`knowledge-build.ts`, "One node
   * builds a source"), resolved each time a build starts. Answers `undefined`
   * where no cluster service is composed: the composition is one node and the
   * build runs without a lease. `KnowledgeServicePlugin` wires it to the
   * `cluster` service's `lock`.
   */
  resolveBuildLock?: () => KnowledgeBuildLock | undefined;
  /**
   * Each source's durable sync state (`knowledge-sync-state.ts`,
   * `sys_knowledge_sync_state`): the last build and the record syncs that
   * failed, one row per source, the same on every node. `index_status`
   * answers from it. `KnowledgeServicePlugin` wires it wherever the object is
   * registered and a data engine is bound. Omitted, the service keeps only
   * this node's last build in memory, and `index_status` answers that.
   */
  syncState?: KnowledgeSyncStateStore;
  /**
   * Default top-K when callers don't specify. The adapter may cap
   * further; the service does not enforce an upper bound itself.
   * @default 10
   */
  defaultTopK?: number;
}

// ── Helpers ─────────────────────────────────────────────────────────

/** A registered source with how a caller names it (`KnowledgeService.describeSources`). */
export interface KnowledgeSourceDescription {
  /** The source's face: `NAMESPACE-NAME` for a package's source, the bare name otherwise. */
  id: string;
  /** The source as its author wrote it. */
  source: KnowledgeSource;
  /** The package that holds it; absent for a source no package holds. */
  packageId?: string;
  /** Which door it arrived through: a registration in code, or a `knowledge_source` metadata item. */
  door: KnowledgeSourceEntry['door'];
}

export function describeEntry(entry: KnowledgeSourceEntry): KnowledgeSourceDescription {
  return {
    id: entry.face,
    source: entry.authored,
    ...(entry.packageId === undefined ? {} : { packageId: entry.packageId }),
    door: entry.door,
  };
}

/** ` 'NAME'` for a refusal about an input that carries a usable name (or its retired `id`), else nothing. */
/**
 * The door that asks {@link KnowledgeService.admitAuthoredSource}: `save` for
 * a door that saves one item, `duplicate` for the package duplicate.
 */
type AuthoredSourceDoor = 'save' | 'duplicate';

/**
 * What each door's caller is told: the source not done, the act that carries
 * the identity, the retry after a verdict that could not be judged, the redo
 * after a fix, and the act someone who may query the field performs. The
 * `save` row is the save door's wording, unchanged.
 */
export const AUTHORED_SOURCE_DOOR_WORDING: Readonly<
  Record<AuthoredSourceDoor, { notDone: string; act: string; tryAgain: string; again: string; thenAgain: string; byWhoMay: string }>
> = {
  save: {
    notDone: 'was not saved',
    act: 'the save',
    tryAgain: ' Nothing was written; try again.',
    again: 'save it again',
    thenAgain: '',
    byWhoMay: 'save the source',
  },
  duplicate: {
    notDone: 'cannot be copied',
    act: 'the duplicate',
    tryAgain: ' Duplicate the package again.',
    again: 'duplicate the package again',
    thenAgain: ', then duplicate the package again',
    byWhoMay: 'duplicate the package',
  },
};

/** The `os validate` rule ids the save door's "does not exist" arm reports (`@objectstack/lint`, `validate-knowledge-source.ts`). */
export const KNOWLEDGE_SOURCE_OBJECT_UNKNOWN = 'knowledge-source-object-unknown';
export const KNOWLEDGE_SOURCE_FIELD_UNKNOWN = 'knowledge-source-field-unknown';
export const KNOWLEDGE_SOURCE_WHERE_FIELD_UNKNOWN = 'knowledge-source-where-field-unknown';

/** A saved source's reference to nothing: its object, a member naming no field of it, or a field its `where` reads. */
export type AbsentSourceReference =
  | { kind: 'object' }
  | { kind: 'field'; field: string; key: 'content' | 'contentFields' | 'metadataFields' }
  | { kind: 'where-field'; field: string };

/**
 * [ADR-0161 K4, row 4] What a saved source names that does not exist, judged
 * as `os validate` judges it (`knowledge-source-object-unknown`,
 * `knowledge-source-field-unknown`, `knowledge-source-where-field-unknown`):
 * its `source.object` is no object the registry defines, a `content` /
 * `contentFields` / `metadataFields` member, or a field its `where` reads
 * ({@link selectingFieldsOf}: a condition key or a `{ $field }` comparand, by
 * its first segment), is neither a field the object declares nor `id` or a
 * system column the registry injects on it (`resolveInjectedSystemColumns`).
 * A `where` key that is no logical key and no field is reported the same
 * way: an operator the filter grammar does not know is not a pass.
 *
 * Decided from the object's registered DEFINITION alone, never from a
 * permission answer: every door that asks this verdict admits only a
 * `manage_metadata` holder, who is served every object definition whole on
 * the metadata plane (ADR-0106 D4), so the verdict tells the author nothing
 * they could not read. An object or a field that exists is never reported
 * here, so every permission answer about it is the one it was.
 *
 * No verdict where none can be drawn: an engine with no schema registry (no
 * registry is not no object), an object of a disabled package (that gate
 * answers it, its definition may be withheld), and an object whose fields
 * cannot be enumerated. Throws when a lookup throws; the caller refuses `503`.
 */
export function absentSourceReference(
  objSource: ObjectKnowledgeSource,
  listed: { content?: unknown; contentFields?: unknown; metadataFields?: unknown },
  engine: IDataEngine,
  deps: KnowledgeAdmissionDeps,
): AbsentSourceReference | undefined {
  if (typeof (engine as { getSchema?: unknown }).getSchema !== 'function') return undefined;
  const schema = deps.readSchema(objSource.object);
  if (deps.isObjectPackageDisabled(objSource.object) === true) return undefined;
  if (schema === undefined || schema === null) return { kind: 'object' };
  const declared = declaredFields(schema);
  if (!declared) return undefined;
  const known = new Set<string>([...declared.map(([name]) => name), ...resolveInjectedSystemColumns(schema).names]);
  for (const key of ['content', 'contentFields', 'metadataFields'] as const) {
    const members = listed[key];
    if (!Array.isArray(members)) continue;
    for (const member of members) {
      if (typeof member === 'string' && member !== '' && !known.has(member)) return { kind: 'field', field: member, key };
    }
  }
  for (const field of selectingFieldsOf(objSource)) {
    if (!known.has(field)) return { kind: 'where-field', field };
  }
  return undefined;
}

export function describeName(input: unknown): string {
  const { name, id } = (input ?? {}) as { name?: unknown; id?: unknown };
  const shown = typeof name === 'string' && name !== '' ? name : typeof id === 'string' && id !== '' ? id : undefined;
  return shown === undefined ? '' : ` ${quotedName(shown)}`;
}

/**
 * A source that refused a search (ADR-0161 K7, rule 5): its adapter answered
 * an ADR-0112 coded error — `KNOWLEDGE_REBUILD_REQUIRED` when its index holds
 * another fingerprint than the one the search carried — or threw without both
 * an ADR-0112 `code` and `status`. For such an uncoded throw, `code`, `status`
 * and `message` are the platform's (`SERVICE_UNAVAILABLE`, 503, a sentence
 * naming the source), and the message is deliberately not the adapter's text,
 * which goes to the operator's `error` line only.
 */
export interface KnowledgeSearchRefusal {
  sourceId: string;
  /** The adapter's error code; `SERVICE_UNAVAILABLE` for an uncoded throw. */
  code: string;
  /** The adapter's HTTP-shaped status; 503 for an uncoded throw. */
  status: number;
  /**
   * The adapter's message, which says what to do; for an uncoded throw, the
   * platform's sentence naming the source, never the adapter's text.
   */
  message: string;
}

/** What {@link KnowledgeService.searchWithRefusals} answers. */
export interface KnowledgeSearchReport {
  /** The hits of the sources that answered, as {@link KnowledgeService.search} returns them. */
  hits: KnowledgeHit[];
  /** The sources that refused, each with its code; empty when none did. */
  refused: KnowledgeSearchRefusal[];
  /**
   * What each hit of {@link hits} brings with it, keyed by the hit object
   * itself: present only when at least one hit brings something, so a search
   * whose sources declare no `expand` answers exactly the two members above.
   */
  expansions?: ReadonlyMap<KnowledgeHit, KnowledgeHitExpansion>;
}

/**
 * One source a search round asks: its organizations scope, the fingerprint its
 * search carries, and the record scope's terms for it (ADR-0161 K8, item 17).
 */
/** A source {@link KnowledgeService.admitSources} admitted for a caller. */
export interface AdmittedSource {
  source: KnowledgeSource;
  organizationIds?: string[];
  /** Searched only once its index is proven built under the current recipe (`mayServeEarlierRuleTitle`). */
  proveIndex?: true;
}

/** What ends a refusal for want of a proof ({@link KnowledgeService.unprovenIndex}). */
export type UnprovenEnd = 'rebuild' | 'never' | 'unreadable';

/** The second sentence of the caller's refusal, by what ends it. */
export const UNPROVEN_CALLER_TEXT: Readonly<Record<UnprovenEnd, string>> = {
  rebuild: 'It answers again once a complete rebuild of the source has completed.',
  never: 'No rebuild changes that for this source; an administrator can say why.',
  unreadable: 'What its index holds could not be read; it is asked again on the next search.',
};

/** The last sentence of the operator's `warn` line, by what ends the refusal. */
export const UNPROVEN_OPERATOR_TEXT: Readonly<Record<UnprovenEnd, string>> = {
  rebuild:
    'The boot pass, a source reload or the reconcile builds it where they run; os knowledge rebuild builds it now.',
  never:
    'No rebuild can prove it for this source as it is configured, so nothing is rebuilt for it; it stays refused to ' +
    'every caller but the system context.',
  unreadable: 'It is asked again on the next search.',
};

/**
 * The code of a source refused because its index is not proven built under
 * the current recipe: the one a generation-keeping adapter answers for an
 * index built under another fingerprint, as the remedy is the same rebuild.
 */
export const INDEX_NOT_PROVEN_CODE = 'KNOWLEDGE_REBUILD_REQUIRED';

/**
 * What one search hands one adapter instance that has `embedQuery`
 * (ADR-0161, the dated note of 2026-12-01 under K8): `queryVector` is the
 * function handed as `AdapterSearchOptions.queryVector` on every `search`
 * call to that instance in the search, made by the round's first call to it
 * ({@link KnowledgeService.searchRound}).
 */
export interface SearchQuestion {
  queryVector?: () => Promise<readonly number[]>;
}

export interface SearchTarget {
  source: KnowledgeSource;
  /**
   * The adapter the source binds to, resolved once per search
   * ({@link KnowledgeService.planSearches}), or the coded refusal its
   * resolution answered (`undefined`: an uncoded failure, skipped unsearched).
   */
  binding:
    | {
        adapterId: string;
        adapter: IKnowledgeAdapter;
        /**
         * The slot of this adapter instance for this search, shared by every
         * source the search binds to the instance and by both rounds.
         * Absent: the adapter has no `embedQuery`.
         */
        question?: SearchQuestion;
      }
    | { refusal: Omit<KnowledgeSearchRefusal, 'sourceId'> | undefined };
  organizationIds?: string[];
  fingerprint?: string;
  /**
   * The split the documents of this source were cut by for this adapter, the
   * one {@link fingerprint} is computed over; absent for an adapter that does
   * not take chunks. Read to cut a record again for `source.expand.window`.
   */
  split?: ResolvedSplit;
  scope?: AdapterScopeTerm[];
  /** Each hit is checked against its live record before it is served ({@link KnowledgeService.dropUnverifiedHits}). */
  verifyHits?: true;
  /**
   * The effective retrieval mode the adapter is told (`knowledge-retrieval-mode.ts`):
   * absent where the adapter reports no modes and the source declares none.
   */
  retrieval?: { mode: KnowledgeRetrievalMode };
  /**
   * The keyword terms this source's question is cut into, once for the whole
   * search, both rounds ({@link KnowledgeService.searchRound}); `undefined`
   * inside it where no segmenter is composed.
   */
  keywordTerms?: Promise<string[] | undefined>;
}

/** An ADR-0112 coded refusal's code, status and message, or `undefined` for any other thrown value. */
/** The code an index or search of a source whose adapter is not mounted answers. */
export const UNMOUNTED_ADAPTER_CODE = 'SERVICE_UNAVAILABLE';

/**
 * The refusal of a source whose adapter is not mounted: ADR-0112
 * `SERVICE_UNAVAILABLE` (503), naming the adapter and the ones that are.
 */
export function unmountedAdapterError(id: string, mounted: readonly string[]): Error {
  return Object.assign(
    new Error(
      `[knowledge] adapter '${id}' is not mounted (mounted: ${mounted.length === 0 ? 'none' : mounted.join(', ')}). ` +
        `Name one of those as the source's adapter, or mount the '${id}' store.`,
    ),
    { code: UNMOUNTED_ADAPTER_CODE, status: 503 },
  );
}

/**
 * [ADR-0161 K4 ◆] The refusal of a source that names no adapter where no
 * adapter is registered: ADR-0112 `SERVICE_UNAVAILABLE` (503), as for a named
 * adapter that is not mounted. Names the deployment's store when the runtime
 * marked one.
 */
export function noAdapterMountedError(source: string, deployment: string | undefined): Error {
  return Object.assign(
    new Error(
      `[knowledge] source '${source}' names no adapter, and no adapter is mounted` +
        `${deployment === undefined ? '' : ` (the deployment's store '${deployment}' is not mounted)`}. ` +
        "Mount a knowledge store — `requires: ['knowledge']` mounts the deployment's — or name the source's adapter.",
    ),
    { code: UNMOUNTED_ADAPTER_CODE, status: 503 },
  );
}

/**
 * [ADR-0161 K8, the dated note on item 12] The refusal of a search, a build or
 * a reindex while the service is not enabled: ADR-0112 `SERVICE_UNAVAILABLE`
 * (503), naming each half that is missing and its remedy, as the refusal of
 * an author's save names them.
 */
export function heldSourcesError(reading: KnowledgeHeldReading): Error {
  return Object.assign(new Error(heldSourcesText(reading)), { code: UNMOUNTED_ADAPTER_CODE, status: 503 });
}

/** The sentence {@link heldSourcesError} answers, and the boot line names the same halves with. */
export function heldSourcesText(reading: KnowledgeHeldReading): string {
  const missing: string[] = [];
  const remedy: string[] = [];
  if (reading.embedder !== undefined) {
    missing.push(`no embedder is configured (${reading.embedder})`);
    remedy.push('save an embedder provider');
  }
  if (reading.store !== undefined) {
    missing.push(`the deployment's knowledge store '${reading.store}' is not mounted, for the reason the boot's log names`);
    remedy.push("mount the deployment's knowledge store");
  }
  return (
    `[knowledge] the knowledge service is not enabled on this deployment: ${missing.join(', and ')}. ` +
    `Its sources are held: none is built, synced or searched. To enable it, ${remedy.join(' and ')}, then restart.`
  );
}

/**
 * [ADR-0161 K8, the dated note on item 12, point 4] Why an author's save of a
 * `knowledge_source` is refused while the service is not enabled, after the
 * source's subject: each half that is missing, and the ruled remedy for it —
 * "save an embedder provider, restart, then save" with no embedder, "mount the
 * deployment's knowledge store, restart, then save" where the store is not
 * mounted (whose reason the boot's log names), both when both are missing.
 * The embedder half carries its cause (a provider saved without its key, for
 * example) in parentheses, beside the ruled words.
 */
export function heldSourceSaveText(reading: KnowledgeHeldReading): string {
  const missing: string[] = [];
  const remedy: string[] = [];
  if (reading.embedder !== undefined) {
    missing.push(`no embedder is configured (${reading.embedder})`);
    remedy.push('save an embedder provider');
  }
  if (reading.store !== undefined) {
    missing.push(`the deployment's knowledge store '${reading.store}' is not mounted, for the reason the boot's log names`);
    remedy.push("mount the deployment's knowledge store");
  }
  return (
    `the knowledge service is not enabled on this deployment: ${missing.join(', and ')}. A source saved now would be ` +
    `held, never built, synced or searched. To have it served, ${remedy.join(' and ')}, restart, then save the source. ` +
    'Nothing was written.'
  );
}

/**
 * [ADR-0161 K4 ◆] The refusal of a source that names no adapter where several
 * are registered and none is the deployment's: ADR-0112 `VALIDATION_ERROR`
 * (400), naming the choices. The source must say which store holds it.
 */
export function unplacedSourceError(source: string, registered: readonly string[], tail = ''): Error {
  return Object.assign(new Error(`[knowledge] source '${source}' ${unplacedSourceText(registered)}${tail}`), {
    code: 'VALIDATION_ERROR',
    status: 400,
  });
}

/** Why a source that names no adapter cannot be placed among `registered`, and what to write. */
export function unplacedSourceText(registered: readonly string[]): string {
  return (
    `names no adapter, and ${registered.length} adapters are registered (${registered.join(', ')}) with none the ` +
    "deployment's store, so which one holds its index cannot be told. Name one of " +
    `${registered.map((id) => `'${id}'`).join(', ')} as the source's \`adapter\`.`
  );
}

export function codedRefusalOf(err: unknown): Omit<KnowledgeSearchRefusal, 'sourceId'> | undefined {
  if (err === null || typeof err !== 'object') return undefined;
  const { code, status } = err as { code?: unknown; status?: unknown };
  if (typeof code !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(code)) return undefined;
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 400 || status > 599) return undefined;
  return { code, status, message: errorText(err) };
}

/**
 * The refusal of a search no source could answer (ADR-0161 K7, rule 5): the
 * first refusal's code and status — the one every refusal shares, when they
 * share one — and a message naming each refused source with its code. The
 * thrown error carries `refused`.
 */
export function wholeRefusal(refused: KnowledgeSearchRefusal[]): Error {
  const [first] = refused;
  const message =
    `[knowledge] no source could be searched: ` +
    refused.map((r) => `source '${r.sourceId}' refused (${r.code}): ${r.message}`).join('; ');
  return Object.assign(new Error(message), { code: first.code, status: first.status, refused: [...refused] });
}

/** What {@link KnowledgeService.planIndex} resolves for one call against one source's adapter. */
export interface IndexPlan {
  source: KnowledgeSource;
  adapter: IKnowledgeAdapter;
  /** The split applied for an adapter that takes chunks; absent for one that does not. */
  split?: ResolvedSplit;
  /** The fingerprint and recipe hash every adapter call carries. */
  index: AdapterIndexExpectation;
  /** The adapter context of a call made for `reason`, carrying `index`. */
  context(reason: NonNullable<AdapterContext['reason']>): AdapterContext;
}

/** One build's durable writes ({@link KnowledgeService.rebuildOf}): its id once its start is recorded, and their chain. */
export interface DurableBuild {
  buildId?: string;
  chain: Promise<void>;
}

/**
 * The part of the `queue` service the sync state reads while record syncs
 * run through it: the pending count, and the dead letters a completed
 * reconcile repairs (`IQueueService`).
 */
export type KnowledgeRecordSyncQueueView = Pick<IQueueService, 'getQueueSize' | 'listFailed' | 'purgeFailed'>;

/** The most dead letters a reconcile reads when it clears a source's repaired failures. */
export const DEAD_LETTER_SCAN_MAX = 100_000;

/** A copy of a build record, so a caller never holds the live one. */
export function cloneBuildRecord(record: KnowledgeBuildRecord): KnowledgeBuildRecord {
  return { ...record, progress: { ...record.progress } };
}

/**
 * Rows one reindex page reads, and so the most documents one reindex `upsert`
 * carries. A memory and request-size bound for the walk, not an embedder
 * limit: an embedder that caps inputs per request splits a larger upsert into
 * several requests itself (`OpenAIEmbedder` does).
 */
export const REINDEX_PAGE_SIZE = 100;

/**
 * The most documents one reindex result names in `failures`; `failed` counts
 * them all. A source whose every document fails its split (a `whole` source
 * over a small model's limit) answers a bounded result, not one entry per row.
 */
export const MAX_REINDEX_FAILURES = 20;

/**
 * Run `task` after every earlier task chained on the same `key` has settled —
 * an in-process promise chain per key, dropped from `tails` once idle.
 * Answers `task`'s own outcome (rejection included); the chain itself never
 * rejects, so a failed task does not break the tasks queued behind it.
 */
export function chainAfter<T>(
  tails: Map<string, Promise<void>>,
  key: string,
  task: () => Promise<T>,
): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve();
  const outcome = previous.then(task);
  const tail: Promise<void> = outcome.then(() => undefined, () => undefined).finally(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  tails.set(key, tail);
  return outcome;
}

/**
 * [#38413] {@link chainAfter} over several keys at once: run `task` after
 * every earlier task chained on any of `keys` has settled, and hold each of
 * them until `task` settles. A record-sync batch holds the chain of every
 * document it writes.
 */
export function chainAfterAll<T>(
  tails: Map<string, Promise<void>>,
  keys: readonly string[],
  task: () => Promise<T>,
): Promise<T> {
  const previous = Promise.all(keys.map((key) => tails.get(key) ?? Promise.resolve()));
  const outcome = previous.then(task);
  const settled = outcome.then(() => undefined, () => undefined);
  for (const key of new Set(keys)) {
    const tail: Promise<void> = settled.finally(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    tails.set(key, tail);
  }
  return outcome;
}

/** [#38413] One group of a record-sync batch: the messages of one source over one object. */
export interface RecordSyncGroup {
  source: KnowledgeSource;
  object: string;
  engine: IDataEngine;
  items: Array<{ index: number; recordId: string; publishedAt?: number }>;
}

/**
 * The sources whose per-record projection of `object` is kept in step
 * with row changes — i.e. those the service may upsert into, delete from, or
 * (since #4672) de-index on behalf of, in reaction to a row's lifecycle.
 *
 * One definition, deliberately: the event-sync path
 * (`handleRecordUpsert` / `handleRecordDelete`) and the lifecycle reap guard
 * (`knowledge-reap-guard.ts`) are the two halves of one responsibility, and a
 * second copy of this predicate is exactly how they would drift into disagreeing
 * about which sources a row's disappearance concerns.
 *
 * `refresh.onRecordChange: false` opts a source out of both halves: it declares
 * that an external indexer owns the index, and the reap guard vetoes rows whose
 * de-index fails — so honouring it here is also what keeps an opted-out source
 * from ever holding up another package's retention.
 */
export function objectSourcesFor(sources: KnowledgeSource[], object: string): KnowledgeSource[] {
  return sources.filter(
    (source) =>
      source.source.object === object &&
      (source.refresh?.onRecordChange ?? true) !== false,
  );
}

/**
 * The RLS-bypassing system context of the service's own reads: the reindex
 * walk, the event sync's re-read and the purge's, which decide index
 * MEMBERSHIP (`where`), never what a caller may read — search re-checks every
 * hit as the caller.
 */
export function systemContext(): ExecutionContext {
  return { positions: [], permissions: [], systemPermissions: [], isSystem: true };
}

/**
 * THE membership re-read: the row `recordId` names, read under the system
 * context and the source's `where` — `find(object, { where: where AND id,
 * limit: 1 })` — so the database answers whether the row belongs in the
 * index, never an event payload or an earlier read. `undefined` when no row
 * matches (none exists, or it does not match `where`). Throws what `find`
 * throws, and throws when `find` answers no list: "no row" is a verdict the
 * purge deletes on, so a malformed answer is never read as one.
 *
 * One definition for both of its readers, the event sync
 * ({@link KnowledgeService.handleRecordUpsert}) and the purge
 * ({@link purgeDocuments}): they decide the same question, and a second copy
 * is how they would drift into answering it differently.
 */
export async function rereadRow(
  engine: IDataEngine,
  objSource: ObjectKnowledgeSource,
  recordId: string | number,
): Promise<Record<string, unknown> | undefined> {
  const byId = { id: recordId };
  const rows = await engine.find(
    objSource.object,
    { where: objSource.where !== undefined ? { $and: [objSource.where, byId] } : byId, limit: 1 },
    { context: systemContext() },
  );
  if (!Array.isArray(rows)) {
    throw new Error(`the re-read of record '${String(recordId)}' answered ${describeValue(rows)} instead of a list of rows`);
  }
  return rows[0] as Record<string, unknown> | undefined;
}

/**
 * [#38413] {@link rereadRow} for many records in one read:
 * `find(object, { where: where AND id in ids, limit: ids.length })` under the
 * system context. An id no row came back for does not match (none exists, or
 * it does not match `where`). Throws what `find` throws, and throws when
 * `find` answers no list.
 */
export async function rereadRows(
  engine: IDataEngine,
  objSource: ObjectKnowledgeSource,
  recordIds: readonly string[],
): Promise<Array<Record<string, unknown>>> {
  const byIds = { id: { $in: [...recordIds] } };
  const rows = await engine.find(
    objSource.object,
    { where: objSource.where !== undefined ? { $and: [objSource.where, byIds] } : byIds, limit: recordIds.length },
    { context: systemContext() },
  );
  if (!Array.isArray(rows)) {
    throw new Error(`the re-read of ${recordIds.length} records answered ${describeValue(rows)} instead of a list of rows`);
  }
  return rows as Array<Record<string, unknown>>;
}

/**
 * Entries one `listDocuments` call asks for. A memory bound per call, not a
 * contract limit: the adapter may answer fewer.
 */
export const LIST_DOCUMENTS_PAGE_SIZE = 500;

/**
 * How many times `topK` a search asks each source for in its first
 * round, when the permission re-check can remove hits ({@link
 * KnowledgeService.search}).
 */
export const SEARCH_FIRST_ROUND_FACTOR = 5;

/**
 * How many times `topK` the one refill round asks a source for, when the
 * survivors of the re-check name fewer than `topK` records — the cap on what a
 * search reads: a caller who may read fewer than `topK` of the rows within the
 * cap gets fewer than `topK` hits.
 */
export const SEARCH_REFILL_FACTOR = 20;

/**
 * How many times a record-level search re-runs the freshness check when hits
 * it was about to answer turned out stale and others moved up
 * ({@link KnowledgeService.search}). A hit still unchecked after the last
 * round is not answered.
 */
export const SEARCH_FRESHNESS_ROUNDS = 3;

/** What {@link listAdapterDocuments} learned: every listed id → its stored hash, or why there is no listing. */
type AdapterListing =
  | { ok: true; documents: Map<string, string | undefined> }
  /** `reason` is absent when the adapter has no `listDocuments`; present when the listing failed. */
  | { ok: false; reason?: string };

/**
 * Read every page of the adapter's `listDocuments` for `source`. Never throws:
 * an adapter without the method answers `{ ok: false }` with no reason, and a
 * listing that throws or answers a malformed page or a cursor it already gave
 * (a listing that would never end) answers `{ ok: false, reason }`.
 */
export async function listAdapterDocuments(
  source: KnowledgeSource,
  adapter: IKnowledgeAdapter,
  index: AdapterIndexExpectation,
): Promise<AdapterListing> {
  if (typeof adapter.listDocuments !== 'function') return { ok: false };
  const documents = new Map<string, string | undefined>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  try {
    for (;;) {
      const page = await adapter.listDocuments(
        { source, reason: 'reindex', index },
        cursor === undefined ? { limit: LIST_DOCUMENTS_PAGE_SIZE } : { cursor, limit: LIST_DOCUMENTS_PAGE_SIZE },
      );
      if (!page || !Array.isArray(page.documents)) return { ok: false, reason: 'a page carried no documents list' };
      for (const entry of page.documents) {
        if (typeof entry?.documentId !== 'string') return { ok: false, reason: 'an entry carried no documentId' };
        documents.set(entry.documentId, typeof entry.docHash === 'string' ? entry.docHash : undefined);
      }
      if (page.nextCursor === undefined) return { ok: true, documents };
      if (cursors.has(page.nextCursor)) {
        return { ok: false, reason: `the cursor '${page.nextCursor}' came back twice, so the listing would never end` };
      }
      cursors.add(page.nextCursor);
      cursor = page.nextCursor;
    }
  } catch (err) {
    return { ok: false, reason: operatorText(err) };
  }
}

/** Input of {@link purgeDocuments}. */
export interface PurgeDocumentsInput {
  source: KnowledgeSource;
  objSource: ObjectKnowledgeSource;
  adapter: IKnowledgeAdapter;
  engine: IDataEngine;
  /** Document ids believed stale: listed by the adapter, not produced from a current row. */
  candidates: Iterable<string>;
  /**
   * Runs one candidate's confirm-and-delete after every earlier sync of that
   * document has finished, answering the task's own outcome — the service
   * passes its per-document record-sync chain, so an event sync of the same
   * row can never land between the purge's re-read and its delete.
   */
  serialize: <T>(documentId: string, task: () => Promise<T>) => Promise<T>;
  /** Diagnostics tag on the adapter's `delete`. @default 'reindex' */
  reason?: string;
  /** The fingerprint and recipe hash the adapter's `delete` carries (ADR-0161 K8, item 8 a). */
  index?: AdapterIndexExpectation;
}

/** Outcome of {@link purgeDocuments}. */
export interface PurgeDocumentsOutcome {
  /** Candidates deleted. */
  purged: number;
  /** Candidates whose row the re-read found: kept. */
  kept: number;
  /** Candidates whose id this source does not derive from a record id: kept, nothing can confirm them. */
  foreign: number;
  /** Why the purge stopped early (a re-read or a delete that threw); absent when it went through every candidate. */
  failure?: string;
}

/**
 * The index purge (ADR-0161 K8, item 1): delete the candidates whose row is
 * gone. Each candidate is confirmed by {@link rereadRow} — the event sync's
 * own re-read, `where` AND id under the system context — and deleted only
 * when that finds no row, so a document whose row was created, restored or
 * came back into `where` since the candidates were computed is kept. Stops at
 * the first re-read or delete that throws (a re-read that answers no list
 * included), counting what it did before.
 *
 * Record ids are text. The knowledge service treats a record id as text: the
 * record id is recovered from the document id as text, and the re-read asks
 * for that text. A caller-supplied NUMERIC record id on driver-memory or
 * driver-mongodb, which keep the id as given and do not equate `'5'` with
 * `5`, is not supported. The re-read does not find such a row, so if its
 * document is a candidate while the row exists (it was restored, or came back
 * into `where`, after the walk read past it), the document is deleted; the row
 * is untouched, and its document returns at the row's next event or the next
 * complete reindex. Ids the platform mints are text on every driver. Asking
 * again by the number is not done: on driver-sql the number is bound against
 * the text `id` column, which MySQL compares numerically (`'05'` matches `5`)
 * and SQL Server and Oracle reject outright, and the object schema does not
 * say which ids are numeric.
 *
 * The caller decides when a purge may run at all (a complete reindex walk,
 * which is also what the reconcile runs) and computes the candidates.
 */
export async function purgeDocuments(input: PurgeDocumentsInput): Promise<PurgeDocumentsOutcome> {
  const { source, objSource, adapter, engine } = input;
  const prefix = `${source.name}:`;
  const outcome: PurgeDocumentsOutcome = { purged: 0, kept: 0, foreign: 0 };
  for (const documentId of input.candidates) {
    const recordId = documentId.startsWith(prefix) ? documentId.slice(prefix.length) : '';
    if (recordId === '') {
      outcome.foreign++;
      continue;
    }
    try {
      const deleted = await input.serialize(documentId, async () => {
        if (await rereadRow(engine, objSource, recordId)) return false;
        await adapter.delete([documentId], {
          source,
          reason: input.reason ?? 'reindex',
          ...(input.index === undefined ? {} : { index: input.index }),
        });
        return true;
      });
      if (deleted) outcome.purged++;
      else outcome.kept++;
    } catch (err) {
      outcome.failure = `document '${documentId}': ${operatorText(err)}`;
      return outcome;
    }
  }
  return outcome;
}

/**
 * The version of the {@link computeDocHash} recipe, the hash's prefix. Bump it
 * when what the hash covers or how it serializes changes: every stored hash
 * then reads as changed, and the next complete reindex writes every document
 * once.
 *
 * Not bumped for `organizationId` (ADR-0161 K8, item 9): the organization
 * enters the hashed body only when the document carries one, so a document
 * without one hashes as it did before, and only the documents that gained an
 * organization read as changed — exactly the ones a complete reindex must
 * write again for a walled search to rank them.
 */
export const DOC_HASH_VERSION = 'v1';

/**
 * A document's `docHash` (ADR-0161 K8, item 2): SHA-256 over its content,
 * title and metadata — and its organization, when it carries one (item 9) —
 * serialized with object keys in a stable order, behind
 * the {@link DOC_HASH_VERSION} prefix. The same assembled document gives the
 * same hash on every machine, whatever order its metadata keys were built in.
 */
export function computeDocHash(doc: Pick<KnowledgeDocument, 'content' | 'title' | 'metadata' | 'organizationId'>): string {
  const body = stableJson({
    content: doc.content,
    title: doc.title ?? null,
    metadata: doc.metadata ?? {},
    ...(doc.organizationId === undefined ? {} : { organizationId: doc.organizationId }),
  });
  return `${DOC_HASH_VERSION}:${createHash('sha256').update(body).digest('hex')}`;
}

/** `JSON.stringify` with every plain object's keys sorted, and a bigint as its decimal text. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === 'bigint') return v.toString();
    if (v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype) {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) sorted[k] = (v as Record<string, unknown>)[k];
      return sorted;
    }
    return v;
  });
}

/** How a non-list answer is named in a refusal: `null`, `undefined`, or its `typeof`. */
export function describeValue(value: unknown): string {
  return value === null ? 'null' : value === undefined ? 'undefined' : `a value of type ${typeof value}`;
}

/** A thrown value's text: an `Error`'s message, anything else as a string. */
export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * An adapter error as an operator reads it: its message, then its `remedy`
 * when it carries one — operator text such as the SQL to run, which an adapter
 * keeps out of the message (ADR-0161 K7, rule 5). For a reindex result and the
 * log; a search caller reads the message alone.
 */
export function operatorText(err: unknown): string {
  const remedy = err !== null && typeof err === 'object' ? (err as { remedy?: unknown }).remedy : undefined;
  return typeof remedy === 'string' && remedy !== '' ? `${errorText(err)} ${remedy}` : errorText(err);
}

/** A record id the event sync can re-read by: a non-empty string or a finite number. */
export function isRecordId(value: unknown): value is string | number {
  return (typeof value === 'string' && value !== '') || (typeof value === 'number' && Number.isFinite(value));
}

/**
 * A document's `title` (ADR-0161 K5): the value of the object's display field
 * ({@link documentTitleField}), read from the record when it is non-empty text
 * or a finite number. `undefined` when the field is withheld (credential-class
 * or `internal`), empty, or not one of those values. Not
 * `resolveRecordDisplayName`: its `Record #<id>` floor is a UI label, not
 * index content.
 */
export function documentTitle(
  record: Record<string, unknown>,
  schema: unknown,
  withheld: ReadonlySet<string>,
): string | undefined {
  const field = documentTitleField(schema);
  if (field === undefined || withheld.has(field)) return undefined;
  const value = record[field];
  if (typeof value === 'string') return value.trim().length > 0 ? value : undefined;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

/**
 * How many groups `hits` name, by `groupOf` — what {@link KnowledgeService.search}
 * counts toward `topK` when it decides whether to refill: several passages of
 * one record (or of one `groupBy` value) count once. A hit with no group
 * counts for nothing.
 */
export function distinctGroups(hits: KnowledgeHit[], groupOf: (hit: KnowledgeHit) => string | undefined): number {
  const keys = new Set<string>();
  for (const hit of hits) {
    const key = groupOf(hit);
    if (key !== undefined) keys.add(key);
  }
  return keys.size;
}

/**
 * [`source.documentBy`] A hit's group under record granularity with no
 * `groupBy`: the parent record its source's document unit names, keyed with
 * the hit's source, so two sources never share a group however equal their
 * parent ids. The parent is read from the hit itself, `metadata[documentBy]`,
 * the value assembly stored beside the passage (the parse holds `documentBy`
 * in `metadataFields`), so grouping reads no record: it runs over the hits the
 * adapters already answered. A hit with no parent to group by — its source
 * declares no `documentBy`, or the value is absent, null, empty, or not a
 * string or a number — is its own record ({@link recordKeyOf}), never dropped.
 * Values are compared as strings, as a scope term compares them.
 */
export function documentKeyOf(hit: KnowledgeHit, documentBy: string | undefined): string {
  const parent = documentBy === undefined ? undefined : documentUnitValueOf(hit.metadata, documentBy);
  return parent === undefined ? recordKeyOf(hit) : `parent:${hit.sourceId}#${String(parent)}`;
}

/** A hit's record: its source and record id; a hit that names no record is its document. */
export function recordKeyOf(hit: KnowledgeHit): string {
  return hit.sourceRecordId !== undefined ? `record:${hit.sourceId}#${hit.sourceRecordId}` : `document:${hit.documentId}`;
}

/**
 * The projection of the freshness check's read: every field
 * {@link recordToDocument} reads for `objSource` — `id`, the content and
 * metadata fields, the title field, and `organization_id` under a walled
 * posture. `undefined` (read the whole row, as the walk and the event sync
 * do) when the object's fields cannot be enumerated, or when a field the source names is not one the object declares:
 * assembly reads such a field off the whole row, and a projection that left it
 * out would recompute a different hash and read every record as stale.
 */
export function freshnessFields(
  objSource: ObjectKnowledgeSource,
  schema: unknown,
  posture: TenancyPosture | undefined,
): string[] | undefined {
  const declared = declaredFields(schema);
  if (declared === undefined) return undefined;
  const names = new Set(declared.map(([name]) => name));
  const wanted = new Set<string>(['id', ...objSource.content, ...(objSource.metadataFields ?? [])]);
  const titleField = documentTitleField(schema);
  if (titleField !== undefined) wanted.add(titleField);
  if (posture !== undefined && postureEnforcesWall(posture)) wanted.add('organization_id');
  for (const name of wanted) if (name !== 'id' && !names.has(name)) return undefined;
  return [...wanted];
}

/**
 * A caller-supplied field name as a log line or refusal shows it: JSON-quoted
 * (so a quote or line break in it cannot forge text around it) and cut at 64
 * characters.
 */
export function quotedName(name: string): string {
  return JSON.stringify(name.length > 64 ? `${name.slice(0, 64)}…` : name);
}

/** Deterministic document id derived from the source + record id. */
export function documentIdFor(sourceId: string, recordId: string): string {
  return `${sourceId}:${recordId}`;
}

/**
 * Project an ObjectQL record into a `KnowledgeDocument` per the
 * source's `content` / `metadataFields` config. Pure function.
 *
 * `schema` (the record's registered object definition) names the fields an
 * index never carries: credential-class fields (the set the engine masks on
 * read) and `internal: true` fields (the set it omits), asked through the same
 * collectors the write-response helper uses (`@objectstack/core`). They are
 * SKIPPED when a source names one as content or metadata, rather than
 * indexed masked: an index document is searchable text
 * served to every reader the source admits, and a mask placeholder is no
 * content. Without a schema nothing is withheld here (the engine's event body
 * and read path still apply their own projection upstream).
 *
 * The `title` is the value of the object's display field ({@link
 * documentTitle}); with no schema, of a field named `title`.
 *
 * `posture` (the deployment's effective tenancy posture) decides the
 * document's `organizationId` (ADR-0161 K8, item 9): the record's
 * `organization_id` under `group` and `isolated`, none under `single` or with
 * no posture — `documentOrganizationId`. The organization enters `docHash`
 * only when the document carries one.
 */
export function recordToDocument(
  source: KnowledgeSource,
  objSource: ObjectKnowledgeSource,
  record: Record<string, unknown>,
  schema?: unknown,
  posture?: TenancyPosture,
): KnowledgeDocument {
  const withheld = new Set<string>([
    ...collectCredentialWriteResponseFields(schema),
    ...collectInternalWriteResponseFields(schema),
  ]);
  const recordId = String(record.id ?? (record as any)._id ?? '');
  const contentParts: string[] = [];
  for (const field of objSource.content) {
    if (withheld.has(field)) continue;
    const v = record[field];
    if (v != null) contentParts.push(String(v));
  }
  const metadata: Record<string, unknown> = {};
  for (const field of objSource.metadataFields ?? []) {
    if (withheld.has(field)) continue;
    if (record[field] !== undefined) metadata[field] = record[field];
  }
  const doc: KnowledgeDocument = {
    id: documentIdFor(source.name, recordId || `unknown-${Date.now()}`),
    sourceId: source.name,
    sourceRecordId: recordId || undefined,
    content: contentParts.join('\n\n'),
    title: documentTitle(record, schema, withheld),
    metadata,
  };
  const organizationId = documentOrganizationId(record, posture);
  if (organizationId !== undefined) doc.organizationId = organizationId;
  doc.docHash = computeDocHash(doc);
  return doc;
}
