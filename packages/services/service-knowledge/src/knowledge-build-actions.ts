// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The administrator's rebuild entry (ADR-0161 K7, "What starts a rebuild":
 * the operator's rebuild), on the `knowledge` settings namespace beside its
 * `test` action:
 *
 * - `rebuild` — payload `{ "source": "ID" }`, where `ID` names a source the
 *   way `search_knowledge` lists it (`NAMESPACE-NAME` for a package's source,
 *   the bare name otherwise; a bare name one source has is read too). Starts one complete build of
 *   that source (`KnowledgeService.rebuildSource`, trigger `operator`) in the
 *   background and answers once the build has taken the source's lease and
 *   its start is recorded, with the build's record; a build of the source
 *   already running on the node that answers is refused, not doubled. A
 *   build that does not start (another node holds the source's build, or the
 *   cluster lock did not answer) answers `ok`, as this action always has, with
 *   the build's status `not-run` and why.
 * - `index_status` — payload `{}` or `{ "source": "ID" }`. Answers, per
 *   source, what its adapter holds against what the service expects
 *   (`readIndexState`), and the source's sync state (`syncStateOf`): its last
 *   build, with its counts while it runs and once it ended, its record
 *   syncs that failed and are not yet repaired, and [#38489] while it is not
 *   zero its backlog: the record syncs published and not yet settled
 *   (`backlog`; absent at zero). Beside the sources, the
 *   record-sync messages waiting on the queue (`pendingRecordSyncs`, every
 *   source's together). [#38692 phase 1a] Each source's retrieval reading
 *   (`retrieval`: its effective mode and where it came from, the modes its
 *   store runs, a refusal), each mounted store's modes (`adapters`) and the
 *   store a source that names none binds to (`defaultAdapter`).
 *
 * [ADR-0161 K8, the dated note on item 12] While the boot read a service the
 * runtime composed as not enabled (`KnowledgeService.heldReading`), both
 * actions say so. `index_status` answers each source's index as `held`
 * (`heldIndexReading`) without asking its store — a held service calls no
 * store — adds `enablement`: the state, the reason with its remedy, the
 * missing halves and how many sources are held
 * ({@link KnowledgeIndexStatusEnablement}), and leads its `message` with the
 * state. `rebuild` is refused (`ok: false`) with the service's own refusal
 * of the build, which names the remedy: the refusal is
 * `KnowledgeService.rebuildSource`'s, and this action only carries it. A
 * service a host mounts itself, and an enabled one, answer exactly as before.
 *
 * Both run through the settings action door (`POST /api/settings/knowledge/ACTION`),
 * which gates an HTTP caller on the namespace's write permission,
 * `manage_platform_settings`: an administrator's. `os knowledge rebuild` and
 * `os knowledge status` are their command-line callers.
 *
 * A payload key other than `source` is refused, so a misspelt key is never
 * read as "every source". The sync state is one durable record per source
 * (`sys_knowledge_sync_state`, `knowledge-sync-state.ts`), so every node
 * answers the same and a restart forgets nothing. The index state is the
 * store's own: the same on every node when the store is shared, per process
 * on the `memory` adapter.
 */

import type { SettingsActionHandler } from '@objectstack/service-settings';
import type { KnowledgeReindexResult } from '@objectstack/spec/contracts';
import {
  heldIndexReading,
  type KnowledgeBuildProgress,
  type KnowledgeBuildRecord,
  type KnowledgeBuildTrigger,
  type KnowledgeIndexReading,
} from './knowledge-build.js';
import type { KnowledgeHeldReading, KnowledgeService, KnowledgeSourceDescription } from './knowledge-service.js';
import { heldSourcesText } from './knowledge-service-top-level.js';
import type { KnowledgeStoredBuild, KnowledgeSyncBacklog, KnowledgeSyncFailures } from './knowledge-sync-state.js';
import { KNOWLEDGE_RECORD_SYNC_QUEUE } from './knowledge-record-sync-queue.js';
import type { KnowledgeRetrievalReading } from './knowledge-retrieval-mode.js';
import type { KnowledgeRetrievalMode, KnowledgeSource } from '@objectstack/spec/ai';

/** The `knowledge` settings action that starts a rebuild of one source. */
export const KNOWLEDGE_REBUILD_ACTION = 'rebuild';

/** The `knowledge` settings action that reads each source's index state and last build. */
export const KNOWLEDGE_INDEX_STATUS_ACTION = 'index_status';

/**
 * The part of `KnowledgeService` the two actions use. `heldReading` is
 * optional: a service without it reads as one that is never held.
 */
export type KnowledgeBuildActionsService = Pick<
  KnowledgeService,
  | 'describeSources'
  | 'describeSource'
  | 'readIndexState'
  | 'rebuildSource'
  | 'buildRecord'
  | 'boundAdapterId'
  | 'syncStateOf'
  | 'hasDurableSyncState'
  | 'pendingRecordSyncs'
  | 'describeRetrieval'
  | 'listAdapters'
  | 'getAdapter'
> &
  Partial<Pick<KnowledgeService, 'heldReading'>>;

/**
 * [ADR-0161 K8, the dated note on item 12] The `enablement` of an
 * `index_status` answer: present only while the boot read a service the
 * runtime composed as not enabled, absent otherwise (a host-mounted service
 * and an enabled one answer as they always did).
 */
export interface KnowledgeIndexStatusEnablement {
  /** The service is mounted and not enabled: its sources are held. */
  state: 'not-enabled';
  /** Why, naming each missing half and the remedy: the sentence a held search or build is refused with. */
  reason: string;
  /** Set when no embedder is available: why, as operator text (the settings missing). Never a key. */
  embedder?: string;
  /** Set when the deployment's store is not mounted: the id of its adapter. */
  store?: string;
  /** How many sources the service holds: every registered source, whichever the payload named. */
  heldSources: number;
}

/** The service's held reading, or `undefined` while it serves (and on a service with no such member). */
function heldOf(service: KnowledgeBuildActionsService): KnowledgeHeldReading | undefined {
  return typeof service.heldReading === 'function' ? service.heldReading() : undefined;
}

/** One source in an `index_status` answer. */
export interface KnowledgeIndexStatusEntry {
  /** The source, as `search_knowledge` lists it: `NAMESPACE-NAME` for a package's source, the bare name otherwise. */
  id: string;
  label: string;
  /**
   * The adapter the source binds to: the one it names, else the deployment's
   * (ADR-0161 K4). Absent when it names none and none can be placed.
   */
  adapter?: string;
  /** The package that holds the source; absent for a source no package holds. */
  packageId?: string;
  /** What the adapter holds against what the service expects. */
  index: KnowledgeIndexReading;
  /** The source's last build, from its sync state (the same on every node), or `null` when none ran. */
  build: KnowledgeIndexStatusBuild | null;
  /** The source's record syncs that failed and are not yet repaired; `null` when its sync state could not be read. */
  failures: KnowledgeSyncFailures | null;
  /** Why the sync state could not be read; absent when it was. */
  syncStateError?: string;
  /**
   * [#38489] The source's record syncs published and not yet settled, while
   * there are any: how far its search is behind while its worker drains.
   * Absent at zero, and when the sync state could not be read.
   */
  backlog?: KnowledgeSyncBacklog;
  /**
   * The source's retrieval mode (#38692 phase 1a): the mode its searches run
   * and where it came from, the modes its adapter runs, and whether its
   * searches are refused. Absent while its adapter is not placed or mounted.
   */
  retrieval?: KnowledgeRetrievalReading;
}

/** One mounted adapter in an `index_status` answer, and the retrieval modes it reports. */
export interface KnowledgeIndexStatusAdapter {
  id: string;
  /** The modes it runs and its default; absent: it reports none (Studio shows "驱动未声明"). */
  retrieval?: { modes: KnowledgeRetrievalMode[]; default: KnowledgeRetrievalMode };
}

/**
 * A source's last build in an `index_status` answer, read from its sync state.
 * `counts` is the record's own shape; `sourceId`, `progress` and `result` are
 * the members this answer carried when it read the answering node's build
 * record, kept and filled from the same row.
 */
export interface KnowledgeIndexStatusBuild {
  /** The source the build is of: the entry's `id`. */
  sourceId: string;
  trigger: KnowledgeBuildTrigger;
  /**
   * How the build ended, or `running`. `interrupted`: the node running it
   * stopped before it ended. `not-run` stays in the vocabulary and is not
   * answered from the record: a build that did not run leaves the record with
   * the build that ran.
   */
  status: KnowledgeBuildRecord['status'] | 'interrupted';
  /** ISO-8601 time the build was asked for. */
  startedAt: string;
  /** ISO-8601 time it ended; absent while it runs. */
  finishedAt?: string;
  /** Its counts: so far while it runs, the totals once it ended. */
  counts: KnowledgeStoredBuild['counts'];
  /**
   * @deprecated Read `counts`, which holds the same numbers. The build's
   * pages and counts, as the answering node's build record held them.
   */
  progress: KnowledgeBuildProgress;
  /**
   * @deprecated Read `status` and `counts`. Present once a build ended `done`
   * or `failed`; `ok` is whether it was `done`. It never carries the walk's own
   * `message` or `failures`: the record keeps the platform's sentence only
   * (`message` above).
   */
  result?: KnowledgeReindexResult;
  /** The platform's sentence for the build, once it ended. */
  message?: string;
}

/** A stored build as an `index_status` answer carries it ({@link KnowledgeIndexStatusBuild}). */
export function indexStatusBuild(sourceId: string, build: KnowledgeStoredBuild): KnowledgeIndexStatusBuild {
  const { counts } = build;
  const walked = build.status === 'done' || build.status === 'failed';
  return {
    sourceId,
    trigger: build.trigger,
    status: build.status,
    startedAt: build.startedAt,
    ...(build.finishedAt === undefined ? {} : { finishedAt: build.finishedAt }),
    counts: { ...counts },
    progress: {
      pages: counts.pages,
      discovered: counts.discovered,
      indexed: counts.indexed,
      skipped: counts.skipped,
      failed: counts.failed,
    },
    ...(walked
      ? {
        result: {
          ok: build.status === 'done',
          discovered: counts.discovered,
          indexed: counts.indexed,
          skipped: counts.skipped,
          purged: counts.purged,
          failed: counts.failed,
        },
      }
      : {}),
    ...(build.message === undefined ? {} : { message: build.message }),
  };
}

/**
 * This node's build record as an `index_status` answer carries it: the answer
 * of a composition with no durable sync state, as it read before the record
 * existed, with `counts` beside it.
 */
function nodeStatusBuild(record: KnowledgeBuildRecord): KnowledgeIndexStatusBuild {
  return {
    sourceId: record.sourceId,
    trigger: record.trigger,
    status: record.status,
    startedAt: record.startedAt,
    ...(record.finishedAt === undefined ? {} : { finishedAt: record.finishedAt }),
    counts: {
      pages: record.progress.pages,
      discovered: record.progress.discovered,
      indexed: record.progress.indexed,
      skipped: record.progress.skipped,
      purged: record.result?.purged ?? null,
      failed: record.progress.failed,
    },
    progress: { ...record.progress },
    ...(record.result === undefined ? {} : { result: record.result }),
    ...(record.message === undefined ? {} : { message: record.message }),
  };
}

/** The record-sync queue in an `index_status` answer. */
export interface KnowledgeIndexStatusQueue {
  queue: string;
  /** Messages waiting, every source's together (`getQueueSize`); absent when the queue could not count them. */
  pending?: number;
  /** Why the count could not be read; absent when it was. */
  error?: string;
}

/** The payload keys both actions read. */
const PAYLOAD_KEYS: ReadonlySet<string> = new Set(['source']);

/** `{ source? }` from an action payload, or why the payload is refused. */
function readSourcePayload(payload: unknown): { source?: string } | { refused: string } {
  if (payload === undefined || payload === null) return {};
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    return { refused: 'The payload must be an object: { "source": "ID" }.' };
  }
  const unknown = Object.keys(payload).filter((key) => !PAYLOAD_KEYS.has(key));
  if (unknown.length > 0) {
    return { refused: `Unknown payload key(s): ${unknown.join(', ')}. The only key is "source".` };
  }
  const source = (payload as { source?: unknown }).source;
  if (source === undefined) return {};
  if (typeof source !== 'string' || source.trim() === '') {
    return { refused: '"source" must be a source id: a non-empty string.' };
  }
  return { source: source.trim() };
}

function sourceIds(service: KnowledgeBuildActionsService): string {
  const ids = service.describeSources().map((s) => s.id);
  return ids.length === 0 ? 'none is registered' : ids.join(', ');
}

/**
 * The source a payload's `source` names, read by the service's one rule, or
 * why it names none: no source has the name, or several do (the service's
 * `409`, whose sentence lists each by the spelling that names it alone).
 */
function describe(
  service: KnowledgeBuildActionsService,
  ref: string,
): { source: KnowledgeSourceDescription } | { refused: string } {
  let source: KnowledgeSourceDescription | undefined;
  try {
    source = service.describeSource(ref);
  } catch (err) {
    return { refused: err instanceof Error ? err.message : String(err) };
  }
  if (!source) return { refused: `No knowledge source '${ref}' is registered (${sourceIds(service)}).` };
  return { source };
}

/** The `rebuild` action, bound to `service`. */
export function knowledgeRebuildActionHandler(service: KnowledgeBuildActionsService): SettingsActionHandler {
  return async ({ payload }) => {
    const read = readSourcePayload(payload);
    if ('refused' in read) return { ok: false, severity: 'error', message: read.refused };
    if (read.source === undefined) {
      return { ok: false, severity: 'error', message: `Name the source to rebuild: { "source": "ID" } (${sourceIds(service)}).` };
    }
    const named = describe(service, read.source);
    if ('refused' in named) return { ok: false, severity: 'error', message: named.refused };
    const source = named.source;
    const running = service.buildRecord(source.id);
    if (running?.status === 'running') {
      return {
        ok: false,
        severity: 'warning',
        message:
          `A build of source '${source.id}' is already running on this node (started ${running.startedAt}, ` +
          `${running.progress.discovered} row(s) read so far); it was not started again.`,
        details: { source: source.id, build: running },
      };
    }
    // Started, not awaited: a complete build can outlast the request. The
    // answer waits only until the build took the source's lease and its start
    // is recorded (or it ended without walking); the build promise answers a
    // record and never rejects for a registered source.
    const started = await new Promise<{ build: KnowledgeBuildRecord } | { thrown: unknown }>((resolve) => {
      service
        .rebuildSource(source.id, { trigger: 'operator', onStarted: (build) => resolve({ build }) })
        .then((build) => resolve({ build }), (thrown: unknown) => resolve({ thrown }));
    });
    if ('thrown' in started) {
      // Held: the service refused the build (`heldSourcesError`, naming the
      // remedy). A refusal, not a build that did not start: nothing will
      // start it until the deployment is configured and restarted.
      if (heldOf(service) !== undefined) {
        return {
          ok: false,
          severity: 'error',
          message:
            `Rebuild of source '${source.id}' is refused: ` +
            `${started.thrown instanceof Error ? started.thrown.message : String(started.thrown)}`,
          details: { source: source.id, build: null },
        };
      }
      // The source went between the lookup above and the start. Answered as
      // a build that did not start, the way this action has always answered:
      // `ok` says the request was taken, `build.status` says what came of it.
      return {
        ok: true,
        severity: 'info',
        message:
          `Rebuild of source '${source.id}' was not started: ` +
          `${started.thrown instanceof Error ? started.thrown.message : String(started.thrown)}`,
        details: { source: source.id, build: null },
      };
    }
    const build = started.build;
    if (build.status === 'not-run') {
      // `ok` as this action has always answered it; `build.status` is
      // `not-run` and `message` says why (another node holds the build, or
      // the cluster lock did not answer).
      return {
        ok: true,
        severity: 'info',
        message: `Rebuild of source '${source.id}' was not started: ${build.message ?? 'no reason given'}`,
        details: { source: source.id, build },
      };
    }
    return {
      ok: true,
      severity: 'info',
      message:
        `Rebuild of source '${source.id}' started. Every row its where matches is read, and the content fields of ` +
        'each one the index does not already hold unchanged are sent to the embedding provider, which bills for them. ' +
        'Read its progress with os knowledge status.',
      details: { source: source.id, build },
    };
  };
}

/** The `index_status` action, bound to `service`. */
export function knowledgeIndexStatusActionHandler(service: KnowledgeBuildActionsService): SettingsActionHandler {
  return async ({ payload }) => {
    const read = readSourcePayload(payload);
    if ('refused' in read) return { ok: false, severity: 'error', message: read.refused };
    let targets: KnowledgeSourceDescription[];
    if (read.source !== undefined) {
      const named = describe(service, read.source);
      if ('refused' in named) return { ok: false, severity: 'error', message: named.refused };
      targets = [named.source];
    } else {
      targets = service.describeSources();
    }
    // Read once: held, no source's store is asked what it holds.
    const held = heldOf(service);
    const sources: KnowledgeIndexStatusEntry[] = [];
    for (const source of targets) {
      const adapter = service.boundAdapterId(source.source);
      const retrieval = service.describeRetrieval(source.source);
      sources.push({
        id: source.id,
        label: source.source.label,
        ...(adapter === undefined ? {} : { adapter }),
        ...(source.packageId === undefined ? {} : { packageId: source.packageId }),
        index: held === undefined ? await service.readIndexState(source.id) : heldIndexReading(source.id),
        ...(await readSyncState(service, source.id)),
        ...(retrieval === undefined ? {} : { retrieval }),
      });
    }
    // The store a source that names none binds to (ADR-0161 K4), for a form
    // that shows a new source's retrieval modes before it names a store.
    const defaultAdapter = service.boundAdapterId({ name: '', label: '' } as unknown as KnowledgeSource);
    const adapters: KnowledgeIndexStatusAdapter[] = service.listAdapters().map((id) => {
      const report = service.getAdapter(id).capabilities?.retrieval;
      return { id, ...(report === undefined ? {} : { retrieval: { modes: [...report.modes], default: report.default } }) };
    });
    const queue = await readQueue(service);
    const due = sources.filter((s) => s.index.due).length;
    const running = sources.filter((s) => s.build?.status === 'running').length;
    const failing = sources.filter((s) => (s.failures?.count ?? 0) > 0).length;
    const pending = queue?.pending === undefined ? '' : `, ${queue.pending} record sync(s) waiting`;
    const details = {
      sources,
      adapters,
      ...(defaultAdapter === undefined ? {} : { defaultAdapter }),
      ...(queue === undefined ? {} : { queue }),
    };
    if (held === undefined) {
      return {
        ok: true,
        severity: 'info',
        message: `${sources.length} source(s): ${due} need a build, ${running} building, ${failing} with failed syncs${pending}.`,
        details,
      };
    }
    const enablement: KnowledgeIndexStatusEnablement = {
      state: 'not-enabled',
      reason: heldSourcesText(held),
      ...(held.embedder === undefined ? {} : { embedder: held.embedder }),
      ...(held.store === undefined ? {} : { store: held.store }),
      heldSources: service.describeSources().length,
    };
    return {
      ok: true,
      severity: 'info',
      // The state leads; the build counts are left out, since no source is
      // built while held. Each source's own entry is in `details` as ever.
      message: `${enablement.reason} ${enablement.heldSources} source(s) held.`,
      details: { ...details, enablement },
    };
  };
}

/** A source's sync state for an `index_status` entry; a read that fails is named, never thrown. */
async function readSyncState(
  service: KnowledgeBuildActionsService,
  sourceId: string,
): Promise<Pick<KnowledgeIndexStatusEntry, 'build' | 'failures' | 'syncStateError' | 'backlog'>> {
  if (!service.hasDurableSyncState()) {
    // No durable record composed: this node's last build, as before it existed.
    const record = service.buildRecord(sourceId);
    return { build: record === undefined ? null : nodeStatusBuild(record), failures: { count: 0 } };
  }
  try {
    const state = await service.syncStateOf(sourceId);
    return {
      build: state.build === null ? null : indexStatusBuild(sourceId, state.build),
      failures: state.failures,
      ...(state.backlog.count > 0 ? { backlog: state.backlog } : {}),
    };
  } catch (err) {
    return {
      build: null,
      failures: null,
      syncStateError: `the source's sync state could not be read (${err instanceof Error ? err.message : String(err)}).`,
    };
  }
}

/** The record-sync queue for an `index_status` answer; `undefined` while syncs run inline. */
async function readQueue(service: KnowledgeBuildActionsService): Promise<KnowledgeIndexStatusQueue | undefined> {
  try {
    const pending = await service.pendingRecordSyncs();
    return pending === undefined ? undefined : { queue: KNOWLEDGE_RECORD_SYNC_QUEUE, pending };
  } catch (err) {
    return { queue: KNOWLEDGE_RECORD_SYNC_QUEUE, error: err instanceof Error ? err.message : String(err) };
  }
}
