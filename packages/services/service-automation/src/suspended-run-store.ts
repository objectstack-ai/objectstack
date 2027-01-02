// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { randomUUID } from 'node:crypto';
import type { Logger } from '@objectstack/spec/contracts';
// [#10101] The SHARED platform-row organization resolver — the cloud#1395
// ruling ("A platform row's organization is the SUBJECT record's organization;
// actor context is the fallback, never the primary"), implemented once in
// `@objectstack/metadata-core` and consumed by all three sanctioned writers
// (audit stamping, the approval-row writer, this automation-run recorder). A
// recorder-local re-derivation here was rejected by name (Option B): it would
// be a third answer to a question the codebase already answered two ways.
import { createRecordOrganizationResolver, type RecordOrganizationResolver } from '@objectstack/metadata-core';
import { keysetWalk } from '@objectstack/types';
import { TERMINAL_RUN_STATUSES, isTerminalRunStatus } from './engine.js';
import {
  currentInboundRequest,
  openTransactionOf,
  servedOrganizationsWhere,
  servesOrganization,
  type InboundRequest,
  type ServedOrganizations,
} from '@objectstack/core';
import { runOrganizationOf } from './run-organization-scope.js';
import { runOriginOf } from './runtime-identity.js';
import { bindCalledRunMarks, type CalledRunMarks } from './called-run-mark.js';
import {
  holdsConsumedSuspension,
  parkRowIfAbsent,
  sameTerminalRecord,
  takeConsumedRow,
  type ConsumedSuspensionTakeOutcome,
  type ParksSuspensionIfAbsent,
  type SuspensionParkOutcome,
  type TakesConsumedSuspension,
} from './suspension-park-if-absent.js';
import type {
  ConsumedSuspensionDropNotice,
  RunRecord,
  SuspendedRun,
  SuspendedRunStore,
  SuspensionClaimOutcome,
  SuspensionParkedAt,
  TerminalRunStatus,
} from './engine.js';

/**
 * Durable persistence for suspended flow runs (ADR-0019).
 *
 * The engine keeps an in-memory map of paused runs; that map is lost on a
 * process restart (e.g. a hibernating Cloudflare Worker), so a run that paused
 * at an `approval` / `wait` / `screen` node can never be resumed afterwards.
 * A {@link SuspendedRunStore} backs the in-memory map with durable storage so a
 * cold-booted kernel can rehydrate and continue.
 *
 * Two implementations ship here:
 *   - {@link InMemorySuspendedRunStore} — a Map (the default behaviour, for
 *     tests / dev). It JSON round-trips on save/load so it faithfully exercises
 *     the serialization boundary a DB store imposes.
 *   - {@link ObjectStoreSuspendedRunStore} — persists to the `sys_automation_run`
 *     object via the ObjectQL engine, for production / serverless hosts.
 */

const TABLE = 'sys_automation_run';
/** Prefix for terminal run-history row ids, keeping them disjoint from live
 *  suspended runs (which use the raw `runId`). */
const HISTORY_PREFIX = 'run_';
/** Prefix for the ids of the marks of called runs going on (./called-run-mark.ts), disjoint from both kinds above. */
const ADVANCE_MARK_ID_PREFIX = 'adv_';
/** `correlation` of such a mark: this, then the id of the run it marks. */
const ADVANCE_MARK_CORRELATION_PREFIX = 'advancing:';
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/**
 * [#15832] The sentinel the counted-multi-delete capability probe addresses —
 * see {@link ObjectStoreSuspendedRunStore.probeCountedMultiDelete}.
 *
 * It is written into `id`, `node_id` AND `correlation` at once, so a row would
 * have to carry this exact string in all three columns to match. No producer
 * writes it into any of them: `id` is the engine's minted `runId` (or a
 * {@link HISTORY_PREFIX}-prefixed terminal id), `node_id` is an authored flow
 * node id, and `correlation` is minted by the pausing executor.
 *
 * ⛔ The zero-match property is NOT bought with an empty `$in` or any other
 * "matches nothing by construction" operator. `{ id: { $in: [] } }` reads as
 * the safer spelling and is the more dangerous one: it is a driver-by-driver
 * question whether an empty `IN` compiles at all, and the failure direction of
 * a builder that drops an empty clause is a `DELETE` over the whole table.
 * Three ANDed equalities compile the same way everywhere and fail closed.
 */
const CLAIM_CAPABILITY_PROBE_SENTINEL = '__objectstack_suspended_run_claim_capability_probe__';

/**
 * [#15832] What the one-time probe learned about this engine's counted
 * multi-delete route — `ObjectQL.delete` declares `Promise<any>`, so this is
 * the only place the answer exists.
 */
type CountedMultiDeleteCapability =
  /** The route resolved a number: the compare-and-set verdict is readable. */
  | { readonly counted: true }
  /** It resolved something else; `observed` is that value's `typeof`. */
  | { readonly counted: false; readonly observed: string };

/**
 * Default per-flow cap on terminal run-history rows (#2585). A busy
 * per-record-change flow otherwise persists one row per execution forever —
 * exactly the unbounded self-telemetry growth ADR-0057 exists to prevent.
 * 100 newest terminal runs per flow keeps the Runs surface useful while
 * bounding the table. `0` disables the cap.
 *
 * This write-time COUNT bound is the only retention this store enforces.
 * AGE retention is declarative (#2834): `sys_automation_run` declares
 * `retention: { maxAge, onlyWhen: { status: { $in: [...] } } }` and the
 * platform Reaper sweeps it — suspended (`paused`) rows are live resumable
 * state and never match the predicate.
 */
export const DEFAULT_MAX_TERMINAL_RUNS_PER_FLOW = 100;

/** [#20725] Rows per page of {@link ObjectStoreSuspendedRunStore.listByFlow}'s
 *  seek walk. A page size, ⛔ not a cap: the walk reads every page. */
const LIST_BY_FLOW_PAGE_SIZE = 500;

/** [#43126] How many ids one statement of {@link ObjectStoreSuspendedRunStore.loadMany}
 *  names. A chunk size, ⛔ not a cap: every id is asked for. */
const LOAD_MANY_CHUNK_SIZE = 500;

/** Max deletes one write-time overflow prune may issue — bounds the write
 *  amplification a single `recordTerminal` can incur on a legacy oversized
 *  table (the periodic age sweep handles bulk convergence). */
const OVERFLOW_PRUNE_BATCH = 50;

/** Byte cap for a terminal row's persisted `steps_json`. When over, the step
 *  tail is halved until it fits — the newest steps carry the failure. */
const MAX_STEPS_JSON_BYTES = 64 * 1024;

/**
 * [#13909] Byte cap for the consumed-suspension snapshot a terminal row
 * carries (`variables_json` + `context_json` + `screen_json` together).
 *
 * ⛔ Over budget the snapshot is DROPPED, never truncated — and that asymmetry
 * with `steps_json` above is the whole point. A halved step tail is still an
 * honest, smaller observation; half a variable map is a run that would resume
 * from state it was never in. The drop is RECORDED in the row (#13937,
 * {@link CONSUMED_SUSPENSION_DROPPED_KEY}): `restoreConsumedSuspension` then
 * restores from the hot copy in the process that stranded the run, and from
 * any other replica answers `NO_CONSUMED_SUSPENSION` naming this budget —
 * both true — instead of restoring a corrupt pause that looks perfectly
 * healthy, or reading the missing snapshot as a run that moved on.
 */
const MAX_CONSUMED_SUSPENSION_JSON_BYTES = 256 * 1024;

/**
 * [#13937] The ONE key a terminal row's `variables_json` holds when the
 * consumed-suspension snapshot was dropped over
 * {@link MAX_CONSUMED_SUSPENSION_JSON_BYTES}. It rides the discriminator
 * column on purpose — "this failed run had a pause and no longer has one"
 * stays true of the row — and it can never collide with a real variable map:
 * `$`-prefixed names are the engine's own, and a map holding exactly this one
 * key is not a state any flow was ever in.
 */
const CONSUMED_SUSPENSION_DROPPED_KEY = '$consumedSuspensionDropped';

/** Byte cap for a terminal row's persisted `summary_json` (#4354). Generous
 *  relative to the shape it holds — one entry per node that ran, one per gate
 *  that closed — so only a pathological flow ever trips it. */
const MAX_SUMMARY_JSON_BYTES = 16 * 1024;

/**
 * [#15223] Terminal-row gate, delegating to the ONE vocabulary
 * ({@link isTerminalRunStatus}). It used to spell its own two-member list, and
 * so did `listHistory` a second time — which is why widening the writer alone
 * would have made cancelled runs vanish from the Runs list instead of
 * appearing correctly in it.
 */
function isTerminalStatus(status: unknown): boolean {
  return isTerminalRunStatus(status);
}

/** Deep clone via JSON so a stored snapshot can't alias live engine state. */
function jsonClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Only a paused row is a suspended run: the table's other rows (history, the
 * marks of ./called-run-mark.ts) carry ids of their own.
 */
function isSuspendedRow(row: any): boolean {
  return (row.status ?? 'paused') === 'paused';
}

/** Parse a JSON column that may already be an object (some drivers auto-parse). */
function parseJson<T>(raw: unknown, fallback: T): T {
  if (raw == null || raw === '') return fallback;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return raw as T;
}

/**
 * In-memory {@link SuspendedRunStore}. Snapshots are JSON-cloned on the way in
 * and out, matching the serialize/deserialize boundary of a DB-backed store —
 * so a unit test can share one instance across two engine instances to simulate
 * a process restart (suspend on engine A, resume on engine B).
 */
export class InMemorySuspendedRunStore implements SuspendedRunStore, ParksSuspensionIfAbsent, TakesConsumedSuspension {
  private readonly runs = new Map<string, SuspendedRun>();
  private readonly history = new Map<string, RunRecord>();
  /** [#25235] The configured per-flow cap (`0` = disabled); public for {@link SuspendedRunStore.maxTerminalRunsPerFlow}. */
  readonly maxTerminalRunsPerFlow: number;

  constructor(options?: { maxTerminalRunsPerFlow?: number }) {
    this.maxTerminalRunsPerFlow =
      options?.maxTerminalRunsPerFlow ?? DEFAULT_MAX_TERMINAL_RUNS_PER_FLOW;
    const marks = new Map<string, string>();
    bindCalledRunMarks(this, {
      take: async (run) => {
        const id = randomUUID();
        marks.set(id, run.runId);
        return id;
      },
      drop: async (id) => {
        marks.delete(id);
      },
      clear: async (runId) => {
        for (const [id, marked] of marks) if (marked === runId) marks.delete(id);
      },
      read: async (runId) => ({ parked: this.runs.has(runId), advancing: [...marks.values()].includes(runId) }),
    });
  }

  async save(run: SuspendedRun): Promise<void> {
    this.runs.set(run.runId, jsonClone(run));
  }

  async load(runId: string): Promise<SuspendedRun | null> {
    const run = this.runs.get(runId);
    return run ? jsonClone(run) : null;
  }

  async loadMany(runIds: readonly string[]): Promise<SuspendedRun[]> {
    return runIds.flatMap((runId) => this.runs.get(runId) ?? []).map(jsonClone);
  }

  async delete(runId: string): Promise<void> {
    this.runs.delete(runId);
  }

  /**
   * [#14333] Conditional consume. The test and the removal sit between the
   * same two `await` points — there is none between them — so on a single
   * JavaScript thread they ARE one atomic operation against `this.runs`, which
   * is what lets two engines sharing one instance of this store produce
   * exactly one winner. Spelling it as `load()` then `delete()` would put a
   * microtask boundary in the middle and reopen the window.
   */
  async claimSuspension(runId: string, parkedAt: SuspensionParkedAt): Promise<SuspensionClaimOutcome> {
    const run = this.runs.get(runId);
    if (!run) return 'lost';
    if (run.nodeId !== parkedAt.nodeId) return 'lost';
    // Compared only when the caller has one, per the contract: a row persisted
    // without a correlation has nothing to compare and the node test stands.
    if (parkedAt.correlation !== undefined && run.correlation !== parkedAt.correlation) return 'lost';
    this.runs.delete(runId);
    return 'claimed';
  }

  /**
   * {@link ParksSuspensionIfAbsent}. The test and the write sit between the
   * same two `await` points, as in {@link claimSuspension}, so two engines
   * sharing this instance get one `'parked'` between them.
   */
  async parkIfAbsent(run: SuspendedRun): Promise<SuspensionParkOutcome> {
    if (this.runs.has(run.runId)) return 'present';
    this.runs.set(run.runId, jsonClone(run));
    return 'parked';
  }

  /** {@link TakesConsumedSuspension}. One turn of the thread, as {@link parkIfAbsent} is. */
  async takeConsumed(run: SuspendedRun, from: RunRecord): Promise<ConsumedSuspensionTakeOutcome> {
    if (this.runs.has(run.runId)) return 'present';
    const record = this.history.get(from.runId);
    if (!record || !holdsConsumedSuspension(record) || !sameTerminalRecord(record, from)) return 'superseded';
    const { consumedSuspension: _taken, consumedSuspensionDropped: _notice, ...rest } = record;
    this.history.set(from.runId, rest);
    this.runs.set(run.runId, jsonClone(run));
    return 'parked';
  }

  async list(): Promise<SuspendedRun[]> {
    return [...this.runs.values()].map(jsonClone);
  }

  async recordTerminal(record: RunRecord): Promise<void> {
    this.history.set(record.runId, jsonClone(record));
    // Per-flow cap (#2585 retention): evict the oldest terminal runs beyond
    // the cap, mirroring the DB-backed store's write-time prune.
    if (this.maxTerminalRunsPerFlow > 0) {
      const flowRuns = [...this.history.values()]
        .filter((r) => r.flowName === record.flowName)
        .sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));
      for (const evicted of flowRuns.slice(this.maxTerminalRunsPerFlow)) {
        this.history.delete(evicted.runId);
      }
    }
  }

  async listPausedWithin(flowName: string, limit: number, organizations: ServedOrganizations): Promise<SuspendedRun[]> {
    return [...this.runs.values()]
      .filter((r) => r.flowName === flowName && servesOrganization(organizations, runOrganizationOf(this as SuspendedRunStore, r)))
      .sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))
      .slice(0, limit)
      .map(jsonClone);
  }

  async listHistory(flowName: string, limit: number, organizations?: ServedOrganizations): Promise<RunRecord[]> {
    return [...this.history.values()]
      .filter((r) => r.flowName === flowName && (organizations === undefined || servesOrganization(organizations, r.organizationId)))
      .sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))
      .slice(0, limit)
      .map(jsonClone);
  }

  async loadTerminal(runId: string): Promise<RunRecord | null> {
    const record = this.history.get(runId);
    return record ? jsonClone(record) : null;
  }
}

/**
 * [#46524] What the engine tells a store so that it leaves out a read whose
 * answer is known. Each read is a round trip on a hosted database, and a resume
 * made five of them before it took the run.
 *
 * ⛔ Not members of {@link SuspendedRunStore}: they change no answer, and a store
 * without them reads as before. The engine asks through an optional call.
 *
 * @internal The engine's own door to the store it ships with; not for a host.
 */
export interface StoredRunHints {
  /**
   * The engine has just minted `runId`: no row of the run exists yet, so its
   * first pause and its first history row are inserted without a look.
   */
  noteMinted(runId: string): void;
  /**
   * A door is about to ask several questions of `runId` before it acts on the
   * run: whose organization it is in, who started it, which screen it shows.
   * Until {@link endDoorReads}, and never past the inbound request, they are
   * answered from ONE read of the run's pause and history rows. Outside a
   * request nothing is held. A write of the store, by any request of the
   * process, ends it as well, and so does a write still under way.
   */
  beginDoorReads(runId: string): void;
  /**
   * The run is acted on (resumed, cancelled, put back): from here to the end of
   * this request every read is a fresh one, also when a door asks again. What a
   * resume takes is judged as it is stored at that moment.
   */
  endDoorReads(): void;
}

/** The longest a door's read is served: the bound of the request's grant rows (`request-grant-rows.ts`). */
const DOOR_READS_MAX_MS = 30_000;

/** The most ids {@link ObjectStoreSuspendedRunStore} remembers as absent. Past it the oldest is looked for again. */
const ABSENT_IDS_MAX = 10_000;

/** The rows of one run as a door read them; `rows` is absent until it has. No `runId`: this request holds nothing any more. */
interface DoorReads {
  readonly runId?: string;
  readonly openedAt?: number;
  /** {@link ObjectStoreSuspendedRunStore.changes} when it opened. */
  readonly changes?: number;
  rows?: Promise<{ pause: any; ended: any }>;
}

/**
 * Minimal ObjectQL engine surface the {@link ObjectStoreSuspendedRunStore} uses.
 * Matches the find/insert/update/delete shape exposed by the `objectql` service
 * (and mirrors `ApprovalEngine` in plugin-approvals).
 */
export interface SuspendedRunStoreEngine {
  find(object: string, options?: any): Promise<any[]>;
  insert(object: string, data: any, options?: any): Promise<any>;
  update(object: string, data: any, options?: any): Promise<any>;
  delete?(object: string, options?: any): Promise<any>;
  /**
   * [#10101] Registered object definition for a name — what the shared
   * platform-row organization resolver (`@objectstack/metadata-core`) reads to
   * answer "which column carries the TRIGGERING object's own organization".
   * Optional so an in-memory test double without it degrades to the
   * acting-context fallback rather than failing the write (the same
   * best-effort posture the resolver itself takes).
   */
  getSchema?(objectName: string): unknown;
  /**
   * [#37705] Run `body` outside every unit of work open now — `ObjectQL`'s
   * member of that name. What {@link ObjectStoreSuspendedRunStore.recordTerminal}
   * runs its unawaited write in. Optional so a test double without units
   * degrades to running `body` where it is, which is where it already runs
   * when no unit is open.
   */
  runOutsideOpenUnits?<T>(body: () => T): T;
  /**
   * [#46524] Call `settled` once the unit of work a write just ran in has ended,
   * at once where none is open. Optional: without it a write counts as over when
   * its statement returns.
   */
  runWhenOpenUnitSettles?(settled: () => void): void;
  /**
   * Run `body` in one transaction of the default datasource, or in the one
   * already open, with the context its calls are made under: `ObjectQL`'s
   * member of that name. What {@link ObjectStoreSuspendedRunStore.takeConsumed}
   * makes its two writes in. Optional: without it, and over a driver that
   * cannot roll back, the order of those writes is what holds
   * (./suspension-park-if-absent.ts).
   */
  transaction?<T>(body: (context: any) => Promise<T>, baseContext?: any): Promise<T>;
}

interface MinimalLogger {
  warn?: Logger['warn'];
  debug?: Logger['debug'];
}

/** Tuning knobs for the DB-backed store's run-history retention (#2585). */
export interface ObjectStoreSuspendedRunStoreOptions {
  /**
   * Per-flow cap on terminal history rows, enforced at write time in
   * {@link ObjectStoreSuspendedRunStore.recordTerminal}. Defaults to
   * {@link DEFAULT_MAX_TERMINAL_RUNS_PER_FLOW}; `0` disables the cap.
   */
  maxTerminalRunsPerFlow?: number;
}

/**
 * Durable {@link SuspendedRunStore} backed by the `sys_automation_run` object.
 *
 * Persists the resumable run state (`variables` / `steps` / `context` / `screen`)
 * JSON-serialized, so the engine's `Map`-based variable context round-trips. A
 * live pause is keyed by `runId` and removed on terminal completion; terminal
 * runs are kept as `run_`-prefixed history rows (bounded by the per-flow cap
 * and the age sweep, #2585). All access uses a system context — these are
 * infrastructure rows, not tenant data subject to RLS (the tenant is captured
 * in `organization_id` for scoping/observability).
 */
export class ObjectStoreSuspendedRunStore
  implements SuspendedRunStore, ParksSuspensionIfAbsent, TakesConsumedSuspension, StoredRunHints {
  /** [#25235] The configured per-flow cap (`0` = disabled); public for {@link SuspendedRunStore.maxTerminalRunsPerFlow}. */
  readonly maxTerminalRunsPerFlow: number;
  /**
   * [#14333] Whether this store has already said it cannot express the
   * conditional advance — see {@link claimSuspension}'s docblock.
   */
  private claimUnsupportedWarned = false;
  /**
   * [#15832] The in-flight or settled one-time capability probe — memoized as
   * the PROMISE, not as its value, so two resumes arriving in the same tick
   * take one probe between them rather than one each.
   *
   * ⛔ A REJECTED probe is deliberately un-memoized (see
   * {@link probeCountedMultiDelete}): a store that was unreachable for one
   * second must not answer for the life of the process.
   */
  private countedMultiDelete?: Promise<CountedMultiDeleteCapability>;
  /**
   * [#10101] Memoized shared platform-row organization resolver over the same
   * engine the rows are written through — answers "which column carries the
   * TRIGGERING object's own organization, and what does the trigger record
   * hold there". One instance for the store's lifetime: object schemas are
   * static after registration, and the audit and approval writers memoize the
   * same way.
   */
  private readonly recordOrgResolver: RecordOrganizationResolver;
  /**
   * [#46524] The ids no row carries, as far as this process can know: a run it
   * has just minted ({@link noteMinted}), a pause it has just consumed
   * ({@link claimSuspension}). A write to the id takes the entry.
   *
   * An insert that meets a row after all (an operator put the run back from
   * another process) is refused by the primary key, and {@link write} then
   * looks. ⛔ Never "insert first, look on a refusal" without an entry here:
   * `driver-memory` has no primary key and would keep two rows.
   */
  private readonly absent = new Set<string>();
  /** [#46524] {@link beginDoorReads}, by inbound request. Gone with the request. */
  private readonly doorReads = new WeakMap<InboundRequest, DoorReads>();
  /** [#46524] Counts every start and every end of a write of this store; {@link writing} is how many have not ended. */
  private changes = 0;
  private writing = 0;

  constructor(
    private readonly engine: SuspendedRunStoreEngine,
    private readonly logger?: MinimalLogger,
    options?: ObjectStoreSuspendedRunStoreOptions,
  ) {
    this.maxTerminalRunsPerFlow =
      options?.maxTerminalRunsPerFlow ?? DEFAULT_MAX_TERMINAL_RUNS_PER_FLOW;
    this.recordOrgResolver = createRecordOrganizationResolver(engine);
    // Without a delete() a mark could never be removed, so none is kept.
    if (typeof engine.delete === 'function') bindCalledRunMarks(this, this.calledRunMarks());
  }

  /** The marks of called runs going on, kept beside the pauses: ./called-run-mark.ts is their contract. */
  private calledRunMarks(): CalledRunMarks {
    return {
      take: async (run) => {
        const now = new Date().toISOString();
        const paused = this.serialize(run);
        const id = `${ADVANCE_MARK_ID_PREFIX}${randomUUID()}`;
        await this.engine.insert(
          TABLE,
          {
            id,
            organization_id: paused.organization_id,
            flow_name: run.flowName,
            ...(run.flowPackage ? { flow_package: run.flowPackage } : {}),
            flow_version: run.flowVersion ?? null,
            node_id: run.nodeId,
            node_type: run.nodeType ?? null,
            status: 'running',
            correlation: ADVANCE_MARK_CORRELATION_PREFIX + run.runId,
            started_at: run.startedAt,
            created_at: now,
            updated_at: now,
          },
          { context: SYSTEM_CTX },
        );
        return id;
      },
      drop: async (id) => {
        await this.engine.delete!(TABLE, { where: { id }, context: SYSTEM_CTX });
      },
      clear: async (runId) => {
        const correlation = ADVANCE_MARK_CORRELATION_PREFIX + runId;
        const rows = await this.engine.find(TABLE, { where: { correlation }, context: SYSTEM_CTX });
        for (const row of Array.isArray(rows) ? rows : []) {
          if (row?.correlation !== correlation) continue;
          await this.engine.delete!(TABLE, { where: { id: row.id }, context: SYSTEM_CTX });
        }
      },
      read: async (runId) => {
        const correlation = ADVANCE_MARK_CORRELATION_PREFIX + runId;
        const rows = await this.engine.find(TABLE, {
          where: { $or: [{ id: runId }, { correlation }] }, context: SYSTEM_CTX,
        });
        const found = Array.isArray(rows) ? rows : [];
        return {
          parked: found.some((row) => row?.id === runId),
          advancing: found.some((row) => row?.correlation === correlation),
        };
      },
    };
  }

  async save(run: SuspendedRun): Promise<void> {
    // Once it waits, another process can end it: its history row is looked for.
    this.absent.delete(HISTORY_PREFIX + run.runId);
    const row = this.serialize(run);
    // Upsert: a re-suspend (the run paused again at a downstream node) updates
    // the existing row rather than inserting a duplicate.
    await this.write(run.runId, row, () => row);
  }

  /**
   * Insert `row` under `id`, or update the row that is there with what `patch`
   * answers. Whether one is there is read, except for an id known to be
   * {@link absent}. Answers which of the two it did.
   */
  private async write(
    id: string,
    row: Record<string, unknown>,
    patch: () => Record<string, unknown>,
  ): Promise<'inserted' | 'updated'> {
    return this.changing(() => this.upsert(id, row, patch));
  }

  /** The body of {@link write}. */
  private async upsert(
    id: string,
    row: Record<string, unknown>,
    patch: () => Record<string, unknown>,
  ): Promise<'inserted' | 'updated'> {
    const now = new Date().toISOString();
    const insert = () => this.engine.insert(TABLE, { ...row, created_at: now, updated_at: now }, { context: SYSTEM_CTX });
    const present = async (): Promise<boolean> => {
      const rows = await this.engine.find(TABLE, { where: { id }, limit: 1, context: SYSTEM_CTX });
      return Array.isArray(rows) && Boolean(rows[0]);
    };
    if (this.absent.delete(id)) {
      try {
        await insert();
        return 'inserted';
      } catch (err) {
        // No row there, or no answer: the insert failed for a reason of its own.
        if (!(await present().catch(() => false))) throw err;
      }
    } else if (!(await present())) {
      await insert();
      return 'inserted';
    }
    await this.engine.update(TABLE, { ...patch(), updated_at: now }, { where: { id }, context: SYSTEM_CTX });
    return 'updated';
  }

  /** Run `write` between {@link beginWrite} and its end. */
  private async changing<T>(write: () => Promise<T>): Promise<T> {
    const ended = this.beginWrite();
    try {
      return await write();
    } finally {
      ended();
    }
  }

  /**
   * A write of run rows starts: end what every door of the process holds, whoever's request it is: another one may be taking the run on right
   * now. ⛔ Not the writing request's alone: a door answered the old pause after
   * that would read as "the store holds it", and the engine would then drop a
   * run whose next pause it could only keep in memory (`loadSuspendedRunStrict`).
   *
   * A write counts from its start until the unit of work it ran in has ended:
   * a read beside it may still be answered the row from before. Call the answer
   * when its statement has returned, whichever way.
   */
  private beginWrite(): () => void {
    this.changes += 1;
    this.writing += 1;
    const settled = () => { this.changes += 1; this.writing -= 1; };
    return () => {
      if (typeof this.engine.runWhenOpenUnitSettles === 'function') this.engine.runWhenOpenUnitSettles(settled);
      else settled();
    };
  }

  /** Rows of `runId` are about to be written past {@link write}: nothing known of them stands. */
  private writtenElsewhere(runId: string): void {
    this.absent.delete(runId);
    this.absent.delete(HISTORY_PREFIX + runId);
  }

  private noteAbsent(id: string): void {
    if (this.absent.size >= ABSENT_IDS_MAX) this.absent.delete(this.absent.values().next().value as string);
    this.absent.add(id);
  }

  /** {@link StoredRunHints.noteMinted}. @internal */
  noteMinted(runId: string): void {
    this.noteAbsent(runId);
    this.noteAbsent(HISTORY_PREFIX + runId);
  }

  /** {@link StoredRunHints.beginDoorReads}. @internal */
  beginDoorReads(runId: string): void {
    const request = currentInboundRequest();
    if (request && !this.doorReads.has(request)) {
      this.doorReads.set(request, { runId, openedAt: performance.now(), changes: this.changes });
    }
  }

  /** {@link StoredRunHints.endDoorReads}. A write of this store ends every door's by itself ({@link beginWrite}). @internal */
  endDoorReads(): void {
    const request = currentInboundRequest();
    if (request) this.doorReads.set(request, {});
  }

  /**
   * The pause and history rows of `runId` as the door of this request read
   * them, or `undefined` where no door asks about that run or a write has been
   * under way since it did. Read once; a read that fails is not kept.
   */
  private doorRows(runId: string): DoorReads['rows'] {
    const request = currentInboundRequest();
    const door = request && this.doorReads.get(request);
    if (door?.runId !== runId || this.writing > 0 || door.changes !== this.changes) return undefined;
    if (performance.now() - (door.openedAt ?? 0) >= DOOR_READS_MAX_MS) return undefined;
    if (!door.rows) {
      const ended = HISTORY_PREFIX + runId;
      const rows = this.engine
        .find(TABLE, { where: { id: { $in: [runId, ended] } }, limit: 2, context: SYSTEM_CTX })
        .then((found) => {
          const byId = (id: string) => (Array.isArray(found) ? found : []).find((row) => row?.id === id) ?? null;
          return { pause: byId(runId), ended: byId(ended) };
        });
      door.rows = rows;
      rows.catch(() => { if (door.rows === rows) door.rows = undefined; });
    }
    return door.rows;
  }

  /**
   * Read the backing table once so a misconfiguration surfaces at BOOT rather
   * than as a per-suspend write failure nobody reads. Throws the driver error
   * verbatim — `no such table: sys_automation_run` means the object was never
   * registered (or its schema never synced), which is #4420: a durable store
   * that silently persists nothing and zombifies every pause on restart.
   */
  async probe(): Promise<void> {
    await this.engine.find(TABLE, { where: {}, limit: 1, context: SYSTEM_CTX });
  }

  async load(runId: string): Promise<SuspendedRun | null> {
    const atDoor = await this.doorRows(runId);
    const rows = atDoor ? [atDoor.pause] : await this.engine.find(TABLE, {
      where: { id: runId }, limit: 1, context: SYSTEM_CTX,
    });
    const row = Array.isArray(rows) ? rows[0] : null;
    return row && isSuspendedRow(row) ? this.deserialize(row) : null;
  }

  async loadMany(runIds: readonly string[]): Promise<SuspendedRun[]> {
    const runs: SuspendedRun[] = [];
    for (let at = 0; at < runIds.length; at += LOAD_MANY_CHUNK_SIZE) {
      const ids = runIds.slice(at, at + LOAD_MANY_CHUNK_SIZE);
      const rows = await this.engine.find(TABLE, {
        where: { id: { $in: ids } }, limit: ids.length, context: SYSTEM_CTX,
      });
      for (const row of Array.isArray(rows) ? rows : []) if (isSuspendedRow(row)) runs.push(this.deserialize(row));
    }
    return runs;
  }

  async parkedIds(runIds: readonly string[]): Promise<string[]> {
    const parked: string[] = [];
    for (let at = 0; at < runIds.length; at += LOAD_MANY_CHUNK_SIZE) {
      const ids = runIds.slice(at, at + LOAD_MANY_CHUNK_SIZE);
      const rows = await this.engine.find(TABLE, {
        where: { id: { $in: ids } }, fields: ['id', 'status'], limit: ids.length, context: SYSTEM_CTX,
      });
      for (const row of Array.isArray(rows) ? rows : []) if (isSuspendedRow(row)) parked.push(String(row.id));
    }
    return parked;
  }

  async delete(runId: string): Promise<void> {
    if (typeof this.engine.delete !== 'function') {
      this.logger?.warn?.(
        `[automation] ObjectStoreSuspendedRunStore: engine has no delete(); suspended run '${runId}' row not removed`,
      );
      return;
    }
    const ended = this.beginWrite();
    try {
      await this.engine.delete(TABLE, { where: { id: runId }, context: SYSTEM_CTX });
    } finally {
      ended();
    }
  }

  /**
   * [#14333] Conditional consume against `sys_automation_run`, as ONE
   * statement: `DELETE ... WHERE id = ? AND node_id = ?` (plus `correlation`
   * when the caller has one), whose affected-row count names the winner.
   *
   * ⛔ No schema change, and none is needed: `node_id` and `correlation` are
   * columns {@link serialize} has always written, so the condition is
   * expressible against the row exactly as it stands. (A version column on
   * `sys_automation_run` was the other candidate remedy and is deliberately
   * NOT taken — a platform-object schema change is the maintainer's floor.)
   *
   * The spelling is `multi: true` with a full `where`: `ObjectQL.delete`
   * dispatches a `where` carrying keys BESIDES `id` to `driver.deleteMany`
   * with the composed AST — the engine's own compare-and-set route, documented
   * as such in `engine-delete-dispatch.ts` — and `IDataDriver.deleteMany` is
   * contracted to resolve an affected COUNT. A pure-`id` `where` would take
   * the by-id route instead and silently discard the condition, which is the
   * one shape that must never happen here. ⛔ Dropping `multi: true` does not
   * degrade to the by-id route either: with unhonoured keys in the `where` and
   * no `multi`, the dispatch verdict is `reject` and `ObjectQL.delete` THROWS
   * `ENGINE_DELETE_REJECT_MESSAGE`. That is pinned in
   * `suspended-run-store.test.ts` through the producer's own predicate rather
   * than by asserting the token, so a double can never be looser than the
   * engine here.
   *
   * THREE ways a composition can leave this store unable to offer the
   * guarantee, and only the first two are an `'unsupported'` ANSWER:
   *
   *  1. an engine with no `delete()` at all — the same composition
   *     {@link delete} already degrades on;
   *  2. a multi-row result that is not a count, where "did I win?" has no
   *     answer to read — settled BEFORE the compare-and-set since #15832, by
   *     {@link probeCountedMultiDelete}; see the section below;
   *  3. ⚠️ a DRIVER with no `deleteMany` — which this method never sees as an
   *     answer at all. `ObjectQL.delete` resolves the predicate route and then
   *     finds no `deleteMany` to call, so it throws
   *     `ENGINE_DELETE_REJECT_MESSAGE` rather than returning anything; the
   *     engine's `claimAdvance` maps that throw to `STORE_UNAVAILABLE`, so such
   *     a composition REFUSES every resume instead of degrading to an
   *     unguarded one. All five shipped drivers implement `deleteMany` (memory,
   *     sql, mongodb, turso; sqlite-wasm inherits it from `SqlDriver`), so this
   *     is third-party exposure only — recorded here because a host wiring its
   *     own driver is the one reader who can hit it, and the symptom (every
   *     resume 503) does not name its cause.
   *
   * The two answers it CAN give are said once per store instance, not once per
   * call: a composition that cannot express the condition cannot express it for
   * the rest of the process, so a line per resume would be pure repetition of a
   * permanent fact — the same call {@link AutomationEngine.claim}'s
   * missing-ledger branch makes, and what the engine's own degradation line
   * already promises. ⛔ Deliberately NOT extended to {@link delete}'s warn one
   * screen up: that line predates this card, fires once per CONSUMPTION rather
   * than once per resume attempt, and is not this change's to re-shape.
   *
   * ## [#15832] Reason 2 is settled BEFORE the row is touched, and `'unsupported'`
   * is no longer an answer this method can give AFTER it
   *
   * Until #15832 the shape test lived where the count arrives — i.e. one line
   * after the compare-and-set had gone out. On an engine whose multi-delete
   * does not resolve a count that made the refusal a LIE about its own effect:
   * the conditional delete had been performed against the shared row and its
   * verdict discarded, so a replica that ACTUALLY LOST (0 rows affected) was
   * told `'unsupported'`, which `SuspensionModule#claimAdvance` reads as
   * `unguarded`, and it resumed. That is the doubled side effect #14333 exists
   * to prevent, occurring on the one composition that declares itself unable
   * to prevent it. (The extra round-trip `forgetSuspendedRun` then issues is
   * real too, and ⛔ it is not why this changed.)
   *
   * So the question is asked of a call that touches no suspension:
   * {@link probeCountedMultiDelete}, once per store instance, down the very
   * route the claim takes, against a predicate that matches no row.
   *
   * ⚠️ **What that probe cannot do, stated plainly.** It cannot promise what
   * the NEXT call resolves to. `ObjectQL.delete` declares `Promise<any>`
   * (`packages/objectql/src/engine.ts`) and what surfaces is `opCtx.result`,
   * which any middleware may rewrite per call — so "the engine returns a
   * count" is not a fact the probe can establish, only a fact it can OBSERVE
   * once. There is no read-only way to establish it either: the shape is
   * undeclared at this boundary, and the only instrument that answers is a
   * call down the same route. Closing THAT gap is #16033's — the count is
   * contracted one layer down (`IDataDriver.deleteMany`,
   * `packages/spec/src/contracts/data-driver.ts`, `Promise<number>`) and
   * erased to `any` at the engine boundary this store talks to.
   *
   * ⇒ The probe alone would therefore be exactly the "looks like it decides in
   * advance" change it must not be. It is half of the fix, and the half it
   * buys is the DECLARATION: an engine that cannot count is refused with
   * nothing consumed, which is what makes `claimAdvance`'s `unguarded`
   * reading true when it is taken. The other half is the residual, below.
   *
   * ⭐ **The residual is closed by RETIRING `'unsupported'` after the write.**
   * If a probed-counting engine still resolves a non-count for a real claim,
   * the compare-and-set is committed and its verdict is unrecoverable — a
   * winner and a loser both see the row gone, so no follow-up read can tell
   * them apart. That is not "no guarantee was offered"; it is UNKNOWN, which
   * this store says the way every other unknown is said here: it THROWS.
   * `SuspensionModule#claimAdvance` already catches exactly that and
   * answers `STORE_UNAVAILABLE`, whose text is already written for this fact
   * ("a failure can arrive after a committed delete"), and the resume is
   * REFUSED rather than continued. ⇒ A replica that lost is never told it is
   * unguarded once the row has been touched, whatever the probe concluded.
   *
   * ⛔ Refusing is not free and is not pretended to be: a claim that in fact
   * WON is then stranded (the row is gone and this resume does not continue
   * it) until an operator retries. That is the deliberate direction — #14333's
   * whole premise is that a doubled side effect is the worse outcome — and it
   * is reachable only on an engine that answers inconsistently between the
   * probe and the claim, which no shipped composition does.
   */
  async claimSuspension(runId: string, parkedAt: SuspensionParkedAt): Promise<SuspensionClaimOutcome> {
    if (typeof this.engine.delete !== 'function') {
      this.warnClaimUnsupported(
        `engine has no delete(); the conditional advance for suspended run '${runId}' cannot be expressed`,
      );
      return 'unsupported';
    }
    // [#15832] BEFORE the row is touched. A rejection propagates: it means the
    // question could not be asked at all, which `claimAdvance` already maps to
    // STORE_UNAVAILABLE — the same answer the claim itself produced when it
    // was the call that threw, and the same one a driver with no `deleteMany`
    // produces (reason 3 above).
    const capability = await this.countedMultiDeleteCapability();
    if (!capability.counted) {
      this.warnClaimUnsupported(
        `the data engine's multi-row delete resolved ${capability.observed}, not an affected-row count, so the ` +
          `conditional advance for suspended run '${runId}' cannot be decided — NO delete was issued, so no ` +
          `suspension was consumed and no claim verdict was discarded`,
      );
      return 'unsupported';
    }
    const where: Record<string, unknown> = { id: runId, node_id: parkedAt.nodeId };
    if (parkedAt.correlation !== undefined) where.correlation = parkedAt.correlation;
    const ended = this.beginWrite();
    let affected: unknown;
    try {
      affected = await this.engine.delete(TABLE, { where, multi: true, context: SYSTEM_CTX });
    } finally {
      ended();
    }
    if (typeof affected !== 'number') {
      // ⛔ NOT `'unsupported'`, and this is the whole of #15832. The
      // compare-and-set is COMMITTED; its verdict is unreadable and
      // unrecoverable. Answering "no guarantee is offered" here would hand a
      // losing replica an `unguarded` resume having just consumed — or failed
      // to consume — the row it is racing for.
      throw new Error(
        `the data engine's multi-row delete resolved ${typeof affected}, not an affected-row count, AFTER the ` +
          `compare-and-set for suspended run '${runId}' had already been issued. This engine answered a count ` +
          `for the capability probe, so the shape is inconsistent between calls and this claim's verdict is ` +
          `UNRECOVERABLE — a winner and a loser both find the row gone. Refusing the resume rather than ` +
          `guessing: retry once the engine answers consistently.`,
      );
    }
    if (affected <= 0) return 'lost';
    // A delete inside an open transaction may still be undone.
    if (openTransactionOf(this.engine) == null) this.noteAbsent(runId);
    return 'claimed';
  }

  /** {@link ParksSuspensionIfAbsent}: ./suspension-park-if-absent.ts is its contract and its body. */
  parkIfAbsent(run: SuspendedRun): Promise<SuspensionParkOutcome> {
    this.writtenElsewhere(run.runId);
    return this.changing(() => parkRowIfAbsent(this.engine, run.runId, this.serialize(run)));
  }

  /** {@link TakesConsumedSuspension}: ./suspension-park-if-absent.ts is its contract and its body. */
  takeConsumed(run: SuspendedRun, from: RunRecord): Promise<ConsumedSuspensionTakeOutcome> {
    this.writtenElsewhere(run.runId);
    return this.changing(() => takeConsumedRow(this.engine, {
      runId: run.runId,
      pause: this.serialize(run),
      historyId: HISTORY_PREFIX + run.runId,
      cleared: serializeConsumedSuspension(undefined),
      isRead: (row) => isTerminalRunStatus(row.status) && sameTerminalRecord(this.deserializeTerminal(row, row.status), from),
      onUncounted: (observed) => this.logger?.warn?.(
        `[automation] ObjectStoreSuspendedRunStore: the data engine's multi-row update resolved ${observed}, not an ` +
          `affected-row count, so a restore cannot take the consumed suspension off the run's history row — for the ` +
          `life of this process a restored run keeps it until its next terminal write, and a restore issued before ` +
          `that write lands can put the same pause back again.`,
      ),
    }));
  }

  /**
   * [#15832] Ask, ONCE per store instance, whether this engine's counted
   * multi-delete route resolves a count — before anything is claimed on it.
   *
   * See {@link claimSuspension}'s docblock for why the question is asked at
   * all, and for the boundary of what an answer here is worth.
   *
   * ## The probe is a mutation-SHAPED call that mutates nothing
   *
   * The route is the decision, not the statement: `ObjectQL.delete` sends a
   * `where` carrying keys besides `id` together with `multi: true` to
   * `driver.deleteMany`, and that is the only route whose result is a count.
   * So the probe must be a delete — a `find` would answer about a different
   * method. What it must NOT be is a delete that can consume anything, and it
   * is not: the predicate is {@link CLAIM_CAPABILITY_PROBE_SENTINEL} in all
   * three condition columns at once.
   *
   * What a zero-match multi-delete costs on the real engine, read off
   * `ObjectQL.delete` rather than assumed:
   *
   *  - **no row changes** — the predicate matches none;
   *  - **no hook dispatch** — the caller's `where` is present, so the
   *    unscoped-multi-write dispatch does not fire; the per-row before phase
   *    is explicitly "zero matched rows is zero dispatches"; and the per-row
   *    after phase iterates the same empty set;
   *  - **no realtime event** — `publishBulkDataEvent` returns at `matched === 0`
   *    with a `debug` line, precisely so an idle sweep is not a webhook
   *    delivery saying "0 records";
   *  - **no summary recompute** — that is the by-id arm's, keyed on a pre-image
   *    this path never reads.
   *
   * ⇒ one `DELETE … WHERE` that matches nothing, once per process. It also
   * happens to remove the redundant round-trip the old shape bought on every
   * resume of an uncounted engine, but ⛔ that is a side benefit, not the
   * reason.
   *
   * ⛔ A THROWN probe is not memoized. "The store was unreachable" is a
   * transient fact and must not become this store's permanent answer; the
   * rejection reaches {@link claimSuspension}'s caller, and the next resume
   * asks again. A SETTLED probe — counted or not — is memoized either way,
   * because that one is a property of the composition.
   *
   * ⛔ And a throwaway ROW is deliberately not inserted to make the probe
   * match something. It would answer a strictly stronger question (that the
   * count counts, not merely that it is a number), and `typeof affected !==
   * 'number'` is the whole of the condition this store branches on — while
   * buying an INSERT on a platform object and a stranded row whenever a
   * process dies between the two statements.
   */
  private countedMultiDeleteCapability(): Promise<CountedMultiDeleteCapability> {
    return this.countedMultiDelete ?? this.probeCountedMultiDelete();
  }

  private probeCountedMultiDelete(): Promise<CountedMultiDeleteCapability> {
    const pending = (async (): Promise<CountedMultiDeleteCapability> => {
      const affected = await this.engine.delete!(TABLE, {
        where: {
          id: CLAIM_CAPABILITY_PROBE_SENTINEL,
          node_id: CLAIM_CAPABILITY_PROBE_SENTINEL,
          correlation: CLAIM_CAPABILITY_PROBE_SENTINEL,
        },
        multi: true,
        context: SYSTEM_CTX,
      });
      return typeof affected === 'number' ? { counted: true } : { counted: false, observed: typeof affected };
    })();
    // Memoized BEFORE it settles, so concurrent resumes share one probe.
    this.countedMultiDelete = pending;
    // Forget a REJECTED probe so the next resume re-asks. The `catch` is on a
    // derived promise purely to keep the memoized rejection from surfacing as
    // an unhandled one; `pending` itself is what callers await, so they still
    // see the failure.
    pending.catch(() => {
      if (this.countedMultiDelete === pending) this.countedMultiDelete = undefined;
    });
    return pending;
  }

  /**
   * [#14333] Say ONCE, per store instance, that this composition cannot
   * express the conditional advance. See {@link claimSuspension}'s docblock
   * for why once and not per call.
   */
  private warnClaimUnsupported(cause: string): void {
    if (this.claimUnsupportedWarned) return;
    this.claimUnsupportedWarned = true;
    this.logger?.warn?.(
      `[automation] ObjectStoreSuspendedRunStore: ${cause} — no cross-replica advance guarantee is offered ` +
        `by this store for the life of this process.`,
    );
  }

  async list(): Promise<SuspendedRun[]> {
    const rows = await this.engine.find(TABLE, {
      where: { status: 'paused' }, limit: 1000, context: SYSTEM_CTX,
    });
    return (Array.isArray(rows) ? rows : []).map(r => this.deserialize(r));
  }

  /**
   * [#20725] The named flows' `paused` rows — ALL of them, never a page.
   *
   * {@link list} is the deployment-wide listing and reads one capped page of
   * `paused` rows in whatever order the driver returns them, so past 1000 live
   * suspensions a given flow's run may simply not be on it. That is tolerable
   * for an operability listing and fatal for the ADR-0126 §7.3 disable guard,
   * which accepts a disable on a caller's ABSENCE from the answer. So this
   * asks the narrower question the guard actually has, per flow, on the
   * `(flow_name, status)` index `sys_automation_run` declares for it — and
   * reads it to its end with a seek walk ({@link keysetWalk}: `id` order, no
   * `offset`, so a row that moves while the walk runs cannot be skipped).
   *
   * ⛔ Not the listing's cap raised: a bigger page is still a page. A walk that
   * cannot seek (a row without an `id`, a reader that drops the predicate)
   * stops and reports truncation, and that THROWS here — an answer this method
   * cannot vouch for is refused, never returned short.
   */
  async listByFlow(flowNames: readonly string[]): Promise<SuspendedRun[]> {
    const runs: SuspendedRun[] = [];
    for (const flowName of new Set(flowNames)) {
      const walk = keysetWalk<Record<string, unknown>>(
        (query) => this.engine.find(TABLE, { ...query, context: SYSTEM_CTX }),
        { where: { flow_name: flowName, status: 'paused' }, pageSize: LIST_BY_FLOW_PAGE_SIZE },
      );
      for await (const page of walk.pages()) {
        for (const row of page) runs.push(this.deserialize(row));
      }
      if (walk.truncated) {
        throw new Error(
          `[automation] the suspended runs of flow '${flowName}' could not be read to their end ` +
            `(${walk.scanned} row(s) read before the walk could not advance past the last one) — ` +
            `refused rather than answered short.`,
        );
      }
    }
    return runs;
  }

  /** The newest paused rows of one flow that `organizations` hold, as one bounded query. */
  async listPausedWithin(flowName: string, limit: number, organizations: ServedOrganizations): Promise<SuspendedRun[]> {
    const rows = await this.engine.find(TABLE, {
      where: { flow_name: flowName, status: 'paused', ...servedOrganizationsWhere(organizations) },
      orderBy: [{ field: 'started_at', order: 'desc' }], limit, context: SYSTEM_CTX,
    });
    return (Array.isArray(rows) ? rows : []).map((r) => this.deserialize(r));
  }

  /**
   * Persist a TERMINAL run as durable history — whichever member of the one
   * terminal vocabulary the run reached ({@link isTerminalStatus}); ⛔ not
   * completed/failed only, which is the two-member fold #15223 removed from
   * both ends of this write. Keyed by a `run_`-prefixed id so it NEVER collides
   * with a live suspended run's row (id = raw `runId`, status `paused`) — the
   * suspend save/load/delete/list path (which only touches raw ids and
   * `status:'paused'` rows) is untouched. Upsert so a re-emitted terminal
   * (e.g. a resumed run) updates in place.
   *
   * ⭐ [#15336] The other end of this write lives in `engine.ts`: the row is
   * what `AutomationEngine.restoreConsumedSuspension` reads — through
   * {@link ObjectStoreSuspendedRunStore.loadTerminal} and
   * {@link deserializeConsumedSuspension} — when an operator asks for a
   * stranded run to be put back on its pause, and it is the only witness any
   * OTHER replica (or this one after a restart) has. Three things below are
   * that verb's inputs rather than local detail, so ⛔ do not change one
   * without reading it:
   *
   *  - the consumed-suspension columns are ALWAYS written, `null` included. A
   *    restore clears them itself ({@link takeConsumed}), with the same empty
   *    set, but a run can also end without one, and a row may hold what an
   *    earlier version left. An absent snapshot therefore never means that the
   *    run never had one (`sys-automation-run.object.ts` states that direction
   *    at `variables_json`);
   *  - `node_id` carries the PAUSE node on a stranded row, because the
   *    snapshot's node is rebuilt from that one column;
   *  - an over-budget snapshot is recorded as a drop notice rather than
   *    dropped silently, because a bare NULL reads as "the run moved on".
   *
   * [#37705] The write runs outside every unit of work open when it is asked
   * for ({@link SuspendedRunStoreEngine.runOutsideOpenUnits}). Its one caller
   * (`run-history.ts`, the terminal arm of `recordLog`) does not await it, and
   * a run can be inside a unit when it finishes: a before-event record-change
   * flow runs inside the unit its write is in (an after-event one runs once that
   * unit has committed, #42804). Enrolled there, the write's first read took that
   * unit's handle, the unit committed under it, and the statement failed with
   * "Transaction query already complete", so the history row never landed. It
   * is history beside the run, not part of the run's own work, so it neither
   * waits for nor rolls back with that unit.
   */
  recordTerminal(record: RunRecord): Promise<void> {
    return typeof this.engine.runOutsideOpenUnits === 'function'
      ? this.engine.runOutsideOpenUnits(() => this.writeTerminal(record))
      : this.writeTerminal(record);
  }

  /** The body of {@link recordTerminal}, run outside the open units; that method's docblock is its contract. */
  private async writeTerminal(record: RunRecord): Promise<void> {
    const now = new Date().toISOString();
    const id = HISTORY_PREFIX + record.runId;
    const snapshot = serializeConsumedSuspension(record.consumedSuspension, this.logger);
    const row = {
      id,
      // [#10101, the cloud#1395 Option A ruling] SUBJECT first, actor second:
      // the organization of the record this run is ABOUT (resolved from the
      // trigger-record snapshot through the shared platform-row resolver —
      // `sys_api_key`'s divergent `active_organization_id` included), falling
      // back to the acting context's tenant (`record.organizationId`) when the
      // trigger carries no record or the object has no organization of its
      // own. Fabricating an acting organization stays vetoed (Option C). Same
      // inputs and same precedence as `serialize()` below, so a run's paused
      // row and its terminal row agree by construction.
      //
      // [commit ecdfc9411] This used to end "a plain scheduled sweep has neither and
      // keeps NULL", and that stopped being true when a time-triggered flow
      // began declaring the organization it runs as: such a sweep now arrives
      // with `record.organizationId` set, so the second limb answers and the
      // row is stamped. What has NOT changed is the precedence — the SUBJECT's
      // organization still wins over the acting one where both exist, which is
      // deliberate (a history row belongs with the record it is about).
      organization_id:
        this.recordOrgResolver.organizationOf(record.triggerObject ?? '', record.triggerRecord) ??
        record.organizationId ??
        null,
      flow_name: record.flowName,
      // [ADR-0150 D8 row R8, #31696] The flow's package, beside its name.
      ...(record.flowPackage ? { flow_package: record.flowPackage } : {}),
      flow_version: record.flowVersion ?? null,
      node_id: record.nodeId ?? null,
      status: record.status,
      user_id: record.userId ?? null,
      // #7533 — trigger attribution. Terminal rows never carried any: the
      // in-memory run knew its kind and this mapping dropped it, so a restart
      // turned every history row into "a run happened" with no "why".
      trigger_type: record.triggerType ?? null,
      trigger_object: record.triggerObject ?? null,
      trigger_record_id: record.triggerRecordId ?? null,
      // [ADR-0138] The run's origin. `?? null`: an upsert must clear it.
      trigger_origin: record.triggerOrigin ?? null,
      started_at: record.startedAt,
      start_time: record.startTime ?? null,
      finished_at: record.finishedAt ?? now,
      duration_ms: record.durationMs ?? null,
      // [#32284] The part of `duration_ms` the run spent suspended. `?? null`
      // because this is an upsert: a rewrite must not inherit a stale wait.
      wait_ms: record.waitMs ?? null,
      error: record.error ?? null,
      // [#15788] The rendered refusal, in its OWN column beside `status:
      // 'refused'` — ⛔ never folded into `error`, which would tell every
      // reader the run broke. `?? null` for the same reason the four
      // consumed-suspension keys are always written: this is an UPSERT, so a
      // row rewritten by a later terminal write must CLEAR a refusal it no
      // longer carries rather than inherit a stale one.
      refusal_message: record.refusalMessage ?? null,
      steps_json: serializeStepsBounded(record.steps),
      // #4354 — the totals land in COLUMNS so an operator can alert on
      // `selected_count > 0 AND acted_count = 0`; the per-node / per-gate detail
      // rides in the JSON blob. Null (not 0) when the engine computed no
      // summary: "not measured" and "measured zero" are different answers, and
      // only one of them should trip an alarm.
      //
      // [#15606] Four counters, not five: `summary.failed` stays in the blob
      // on purpose and has no column to write it to. ⛔ Do not add
      // `failed_count: record.summary?.failed ?? null` here as a tidy-up — the
      // verdict, and the one condition that re-opens it, are written above
      // `selected_count` in `sys-automation-run.object.ts`. Read that first.
      selected_count: record.summary?.selected ?? null,
      acted_count: record.summary?.acted ?? null,
      skipped_count: record.summary?.skipped ?? null,
      unmeasured_count: record.summary?.unmeasured ?? null,
      summary_json: record.summary ? serializeSummaryBounded(record.summary) : null,
      // [#13909] The suspension this run's resume consumed before the
      // downstream node threw, in the columns that already exist for exactly
      // this state and were simply never written on terminal rows.
      //
      // ALWAYS every key, `null` when there is no snapshot: this is an UPSERT,
      // and a later terminal record must CLEAR what an earlier one left. A
      // restore takes the snapshot off the row it restores from
      // (`takeConsumed`), but not over an engine that cannot count, nor did an
      // earlier version. Omitting the keys would leave a stale snapshot there,
      // and the run would go back to a pause it has already left.
      //
      // `node_type` rides along because the resume authority gate (#3801) keys
      // on it: a suspension restored without it is one a `resumeAuthority`
      // check can only fall back on the live flow for.
      ...snapshot,
      // The body the run ran, by content (`RunRecord.flowChecksum`), on every
      // terminal row, so a finished run still says which body it ran. A
      // strand's row carries its snapshot's pin instead, the body a restore
      // re-arms the pause on (#28405); it is never read back as the run's
      // identity (`readTerminalFlowChecksum`).
      flow_checksum: snapshot.flow_checksum ?? record.flowChecksum ?? null,
    };
    // The run is over: it parks no more, so nothing is left to know of its pause.
    this.absent.delete(record.runId);
    const wrote = await this.write(id, row, () => {
      // A run about no organization's record, started without one, resolves
      // none here, and its row was given one when it was inserted. That one
      // stays: a store that requires it refuses the whole update otherwise,
      // and the row would go on telling the run's earlier end.
      const { organization_id, ...rest } = row;
      return { ...rest, ...(organization_id != null ? { organization_id } : {}) };
    });
    if (wrote === 'updated') return;
    // Write-time retention (#2585): keep only the newest N terminal rows per
    // flow. Best-effort — a prune failure never fails the history write.
    try {
      await this.pruneFlowOverflow(record.flowName);
    } catch (err) {
      this.logger?.warn?.(
        `[automation] run-history overflow prune failed for '${record.flowName}': ${(err as Error)?.message}`,
      );
    }
  }

  /**
   * Enforce the per-flow terminal-history cap: fetch the flow's rows, keep the
   * newest {@link ObjectStoreSuspendedRunStoreOptions.maxTerminalRunsPerFlow}
   * terminal ones, delete the overflow (bounded per call by
   * {@link OVERFLOW_PRUNE_BATCH}). Paused rows are live resumable state and are
   * never touched. Steady state deletes at most one row per terminal write.
   */
  private async pruneFlowOverflow(flowName: string): Promise<void> {
    const max = this.maxTerminalRunsPerFlow;
    if (!(max > 0)) return;
    // [#38303] One prune in flight per flow. Terminal writes that finish
    // together (a bulk import firing a flow per row) each used to read the
    // same overflow and repeat each other's deletes: 202 writes ran 6888
    // deletes, 6785 of them answering not-found. A write that arrives while a
    // prune of its flow runs adds one pass to it and returns. A pass that
    // drained the overflow folds the passes still owed into one, which reads
    // again and so counts the rows written meanwhile; a pass stopped by
    // OVERFLOW_PRUNE_BATCH spends one owed pass on the rest, so a burst still
    // converges within the same per-write bound. Failures reach the one
    // caller that runs the prune, so a failing delete warns once, not once
    // per write.
    let prune = this.pruneInFlight.get(flowName);
    if (prune?.running) {
      prune.owed += 1;
      return;
    }
    // One entry per flow name, kept between prunes (a flow's count, never a
    // row's), so the census of write call sites sees no map removal here.
    if (!prune) {
      prune = { running: false, owed: 0 };
      this.pruneInFlight.set(flowName, prune);
    }
    prune.running = true;
    prune.owed = 1;
    try {
      while (prune.owed > 0) {
        prune.owed -= 1;
        const deleted = await this.pruneFlowOverflowPass(flowName, max);
        if (deleted < OVERFLOW_PRUNE_BATCH) prune.owed = Math.min(prune.owed, 1);
      }
    } finally {
      prune.running = false;
      prune.owed = 0;
    }
  }

  /** Per flow: whether a {@link pruneFlowOverflow} runs, and the passes writes asked of it since. */
  private readonly pruneInFlight = new Map<string, { running: boolean; owed: number }>();

  /** One read-and-delete pass of {@link pruneFlowOverflow}; answers how many rows it set out to delete. */
  private async pruneFlowOverflowPass(flowName: string, max: number): Promise<number> {
    // No delete door: nothing to prune (and 0 ends the caller's loop).
    if (typeof this.engine.delete !== 'function') return 0;
    const rows = await this.engine.find(TABLE, {
      where: { flow_name: flowName },
      limit: max * 2 + OVERFLOW_PRUNE_BATCH,
      context: SYSTEM_CTX,
    });
    const overflow = (Array.isArray(rows) ? rows : [])
      .filter((r) => isTerminalStatus(r?.status))
      .sort((a, b) => String(b.started_at ?? '').localeCompare(String(a.started_at ?? '')))
      .slice(max, max + OVERFLOW_PRUNE_BATCH);
    for (const row of overflow) {
      const ended = this.beginWrite();
      try {
        await this.engine.delete(TABLE, { where: { id: row.id }, context: SYSTEM_CTX });
      } catch (err) {
        // [#38303] A prune elsewhere (another process over the same table;
        // within this store the prunes of a flow are serialised above) can
        // delete a row between this read and this delete. The by-id delete
        // then answers `RECORD_NOT_FOUND` for a row whose removal is exactly
        // what this prune wanted: skip it and keep pruning. Any other failure
        // is real and propagates to the caller's warn.
        if ((err as { code?: unknown } | null)?.code === 'RECORD_NOT_FOUND') continue;
        throw err;
      } finally {
        ended();
      }
    }
    if (overflow.length > 0) {
      this.logger?.debug?.(
        `[automation] run-history cap: pruned ${overflow.length} terminal run(s) of '${flowName}' beyond newest ${max}`,
      );
    }
    return overflow.length;
  }

  /** Load one terminal history row by raw `runId` (durable `getRun` fallback). */
  async loadTerminal(runId: string): Promise<RunRecord | null> {
    const atDoor = await this.doorRows(runId);
    const rows = atDoor ? [atDoor.ended] : await this.engine.find(TABLE, {
      where: { id: HISTORY_PREFIX + runId }, limit: 1, context: SYSTEM_CTX,
    });
    const row = Array.isArray(rows) ? rows[0] : null;
    // [#15223] Resolved ONCE, and handed on. The gate and the value are the
    // same reading, so `deserializeTerminal` is given the member rather than
    // re-deciding it — there is no arm left in which a row can be deserialized
    // with a status the gate did not admit.
    const status: unknown = row?.status;
    if (!row || !isTerminalRunStatus(status)) return null;
    return this.deserializeTerminal(row, status);
  }

  /** Newest terminal run-history rows for one flow — all four
   *  {@link TERMINAL_RUN_STATUSES} members. With `organizations`, only the
   *  rows those hold, and then the window is the query's
   *  own: newest first, exactly `limit` of them where that many exist. */
  async listHistory(flowName: string, limit: number, organizations?: ServedOrganizations): Promise<RunRecord[]> {
    // Fetch the flow's rows and filter terminal in memory — avoids depending on
    // IN-clause support in the driver's `where`. Paused rows are excluded.
    const rows = await this.engine.find(TABLE, organizations === undefined ? {
      where: { flow_name: flowName }, limit: Math.max(limit * 4, 200), context: SYSTEM_CTX,
    } : {
      where: { flow_name: flowName, status: { $in: [...TERMINAL_RUN_STATUSES] }, ...servedOrganizationsWhere(organizations) },
      orderBy: [{ field: 'started_at', order: 'desc' }], limit, context: SYSTEM_CTX,
    });
    // [#15223] The filter used to spell `'completed' || 'failed'` inline — a
    // SECOND copy of the vocabulary, and the one that would have silently
    // dropped every widened row from the Runs list. It asks the shared
    // predicate now, in the same read that produces the value.
    const history: RunRecord[] = [];
    for (const r of Array.isArray(rows) ? rows : []) {
      const status: unknown = r?.status;
      if (!isTerminalRunStatus(status)) continue;
      history.push(this.deserializeTerminal(r, status));
    }
    return history
      .sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))
      .slice(0, limit);
  }

  /**
   * Rebuild a {@link RunRecord} from a terminal `sys_automation_run` row.
   *
   * [#15223] `status` is a PARAMETER, not something this method re-reads. It
   * used to fold the column (`row.status === 'failed' ? 'failed' : 'completed'`),
   * the read-side half of a distinction the write side had already destroyed;
   * taking the member the caller's gate already resolved leaves no arm in which
   * a fold could come back, and no unreachable fallback pretending to guard one.
   */
  private deserializeTerminal(row: any, status: TerminalRunStatus): RunRecord {
    const rawId = String(row.id ?? '');
    return {
      runId: rawId.startsWith(HISTORY_PREFIX) ? rawId.slice(HISTORY_PREFIX.length) : rawId,
      flowName: String(row.flow_name ?? ''),
      ...readFlowPackage(row),
      flowVersion: typeof row.flow_version === 'number' ? row.flow_version : undefined,
      status,
      startedAt: row.started_at ?? row.created_at ?? '',
      startTime: typeof row.start_time === 'number' ? row.start_time : undefined,
      finishedAt: row.finished_at ?? undefined,
      durationMs: typeof row.duration_ms === 'number' ? row.duration_ms : undefined,
      // [#32284] A row written before the column existed reads "not recorded".
      waitMs: typeof row.wait_ms === 'number' ? row.wait_ms : undefined,
      error: row.error ?? undefined,
      // [#15788] `?? undefined` (never `?? ''`): a row written before this
      // column existed, and every non-refused row, genuinely carries no
      // refusal — and an empty string would read as "refused, with nothing to
      // say", which is a different and false statement.
      refusalMessage: row.refusal_message ?? undefined,
      nodeId: row.node_id ?? undefined,
      // The body the run ran, by content (`RunRecord.flowChecksum`); none on
      // a row written before terminal rows carried it, and none on a strand's
      // row, whose column is the consumed pause's pin for a restore.
      flowChecksum: readTerminalFlowChecksum(row),
      organizationId: row.organization_id ?? null,
      userId: row.user_id ?? undefined,
      // #7533 — read the trigger columns back. `?? undefined` (not `?? ''`):
      // a pre-#7533 row genuinely has no recorded trigger, and the engine's
      // `runRecordToLogEntry` is the single place that decides how an absent
      // one renders.
      triggerType: row.trigger_type ?? undefined,
      triggerObject: row.trigger_object ?? undefined,
      triggerRecordId: row.trigger_record_id ?? undefined,
      // [ADR-0138] Only the one origin the column holds; anything else reads "not recorded".
      ...(row.trigger_origin === 'guest' ? { triggerOrigin: 'guest' as const } : {}),
      steps: parseJson<RunRecord['steps']>(row.steps_json, undefined),
      // #4354 — rehydrate from `summary_json`, never re-fold `steps_json`: those
      // steps are compacted (200 max), so recomputing would report a
      // 5000-iteration sweep as having acted a couple of hundred times.
      summary: parseJson<RunRecord['summary']>(row.summary_json, undefined),
      // [#13909] Rebuilt only when the row actually carries the resumable
      // state. `variables_json` is the discriminator: it is written on a
      // terminal row by nothing but the consumed-suspension path, so its
      // presence IS the statement "this failed run had a pause and no longer
      // has one". A pre-#13909 row has none and rebuilds to `undefined`, which
      // `restoreConsumedSuspension` reports honestly rather than as a run that
      // never suspended.
      consumedSuspension: deserializeConsumedSuspension(row),
      // [#13937] …and when the column holds the drop notice instead of the
      // snapshot, the pause existed and was too large to keep: said as such,
      // so the engine does not read this row as the run having moved on.
      consumedSuspensionDropped: readConsumedSuspensionDropNotice(row),
    };
  }

  /**
   * The organization a paused run's row is stamped with; {@link serialize}
   * writes this very answer. A run read off a row that names one answers the
   * row's ({@link SuspendedRun.organizationId}); its terminal row is stamped by
   * {@link writeTerminal} from the same inputs, in the same precedence.
   */
  organizationOf(run: Pick<SuspendedRun, 'context' | 'organizationId'>): string | null {
    if (run.organizationId) return run.organizationId;
    const ctx = (run.context ?? {}) as Record<string, unknown>;
    // [cloud#1395] `tenantId` is the ONLY spelling — it is the field
    // `AutomationContext` declares for the triggering identity's organization,
    // and the only one any producer writes: `RecordChangeTrigger.buildContext`
    // maps the hook session's `organizationId` onto it, and the runtime's
    // automation domain sets it directly. A `ctx.organizationId` limb used to
    // sit ahead of this read with ZERO producers behind it (PD #12 — the
    // consumer-side alias that fossilizes a second de-facto contract), and it
    // was not harmless: the ONE test asserting this column fed the phantom key,
    // so the only coverage `organization_id` had proved the dead limb worked
    // and said nothing about the live one. Removed rather than kept "for
    // safety"; a producer that wants this row attributed sets the declared
    // `tenantId`.
    //
    // [#10101, the cloud#1395 Option A ruling] SUBJECT first, actor second:
    // the paused row's organization is the organization of the record this run
    // is ABOUT — resolved from the trigger-record snapshot through the SHARED
    // platform-row resolver (`resolveRecordOrganizationField`,
    // `@objectstack/metadata-core`; `sys_api_key`'s divergent
    // `active_organization_id` included, via `tenancy.organizationField`) —
    // and the acting tenant above is the ruled FALLBACK, never the primary.
    //
    // This closes the measured half of cloud#1395: the schedule, time-relative
    // and api triggers carry no acting tenant at all, by construction, so
    // before this every run they produced persisted `organization_id = NULL`
    // while `trigger_object` / `trigger_record_id` on the very same row named
    // a record that DOES belong to a customer. It is the same subject-first
    // precedence `sys_audit_log`'s writer already stamped with (commit 1408fe385
    // honouring #8287's ruling) — three platform side tables, one answer now.
    //
    // The fallback still stands, and still matters: an object with no
    // organization of its own (single-tenant stacks, ADR-0066 platform-global
    // objects), a trigger with no record (a plain scheduled sweep has no ONE
    // subject — fabricating an acting organization stays vetoed, Option C),
    // and an engine double with no `getSchema` all resolve `null` here and
    // keep the acting context's answer.
    return this.recordOrgResolver.organizationOf(String(ctx.object ?? ''), ctx.record)
      ?? (ctx.tenantId as string | undefined) ?? null;
  }

  /** Flatten a run into a `sys_automation_run` row (state columns JSON-encoded). */
  private serialize(run: SuspendedRun): Record<string, unknown> {
    const ctx = (run.context ?? {}) as Record<string, unknown>;
    // #7533 — the same three trigger columns the terminal path writes. A paused
    // row is a `sys_automation_run` row too, and leaving them null here would
    // make "which runs did this record provoke?" answer for finished runs while
    // silently omitting the ones still in flight — the worst shape for that
    // query, because a partial answer reads as a complete one. `context_json`
    // does carry this for paused rows, but a JSON blob is not a filter.
    const rawRecordId = (ctx.record as Record<string, unknown> | undefined)?.id;
    return {
      id: run.runId,
      organization_id: this.organizationOf(run),
      flow_name: run.flowName,
      // [ADR-0150 D8 row R8, #31696] The flow's package, beside its name.
      ...(run.flowPackage ? { flow_package: run.flowPackage } : {}),
      flow_version: run.flowVersion ?? null,
      // [#28405] The identity of the body the run is executing — what its
      // resume continues on. NULL for a run that recorded none.
      flow_checksum: run.flowChecksum ?? null,
      node_id: run.nodeId,
      // Node TYPE, not just id — the resume gate (#3801) keys on what produced
      // the pause, and it has to survive the restart the pause itself survives.
      node_type: run.nodeType ?? null,
      status: 'paused',
      correlation: run.correlation ?? null,
      user_id: ctx.userId ?? null,
      trigger_type: ctx.event ?? null,
      trigger_object: ctx.object ?? null,
      trigger_record_id:
        typeof rawRecordId === 'string'
          ? rawRecordId || null
          : typeof rawRecordId === 'number'
            ? String(rawRecordId)
            : null,
      // [ADR-0138] The run's origin, read off its context as its log entry reads it.
      trigger_origin: runOriginOf(run.context) ?? null,
      variables_json: storedVariables(run),
      steps_json: JSON.stringify(run.steps ?? []),
      context_json: JSON.stringify(run.context ?? {}),
      screen_json: run.screen ? JSON.stringify(run.screen) : null,
      started_at: run.startedAt,
      start_time: run.startTime ?? null,
      // [#32284] The wait clock, so a run resumed after a restart or on
      // another replica still sums every pause into its `waitMs`.
      active_ms: run.activeMs ?? null,
    };
  }

  /** Rebuild a run from a `sys_automation_run` row. */
  private deserialize(row: any): SuspendedRun {
    const startedAt = row.started_at ?? new Date().toISOString();
    return {
      runId: String(row.id),
      flowName: String(row.flow_name ?? ''),
      ...readFlowPackage(row),
      flowVersion: row.flow_version ?? undefined,
      // [#28405] A row written before the column existed reads "no identity".
      flowChecksum: readFlowChecksum(row),
      nodeId: String(row.node_id ?? ''),
      nodeType: row.node_type ?? undefined,
      ...readStoredVariables(row),
      steps: parseJson<SuspendedRun['steps']>(row.steps_json, []),
      context: parseJson<SuspendedRun['context']>(row.context_json, {}),
      startedAt,
      startTime: typeof row.start_time === 'number' ? row.start_time : (Date.parse(startedAt) || Date.now()),
      ...readActiveMs(row),
      // The organization the row is filed under; a row that names none answers off the run ({@link organizationOf}).
      ...(row.organization_id ? { organizationId: String(row.organization_id) } : {}),
      correlation: row.correlation ?? undefined,
      screen: parseJson<SuspendedRun['screen']>(row.screen_json, undefined as any),
    };
  }
}

/** The key `variables_json` keeps a pause's {@link SuspendedRun.handedOver} under, beside the run's variables. */
const HANDED_OVER_KEY = '$handedOver';

/** `variables_json` of `run`: its variables, and the result kept with its pause. */
function storedVariables(run: SuspendedRun): string {
  return JSON.stringify(run.handedOver ? { ...run.variables, [HANDED_OVER_KEY]: run.handedOver } : run.variables ?? {});
}

/** What {@link storedVariables} wrote, taken apart again: the result is never one of the run's variables. */
function readStoredVariables(row: any): Pick<SuspendedRun, 'variables' | 'handedOver'> {
  const { [HANDED_OVER_KEY]: handedOver, ...variables } = parseJson<Record<string, unknown>>(row.variables_json, {});
  return handedOver ? { variables, handedOver: handedOver as SuspendedRun['handedOver'] } : { variables };
}

/**
 * [#13909] The `sys_automation_run` columns that carry a terminal row's
 * consumed-suspension snapshot — or explicit `null`s for all of them.
 *
 * Refuses rather than truncates when the snapshot is over
 * {@link MAX_CONSUMED_SUSPENSION_JSON_BYTES}: a partial variable map would
 * restore a run into a state it was never in, and would do it silently. The
 * drop is logged with the size so an operator who finds the run unrestorable
 * learns WHY instead of concluding it never suspended.
 */
function serializeConsumedSuspension(
  run: SuspendedRun | undefined,
  logger?: MinimalLogger,
): Record<string, unknown> {
  const empty = {
    variables_json: null,
    context_json: null,
    screen_json: null,
    node_type: null,
    correlation: null,
    // [#28405] The identity a restore re-arms the pause pinned to.
    flow_checksum: null,
    // [#32284] The wait clock a restore re-arms the pause with.
    active_ms: null,
  };
  if (!run) return empty;
  const variables_json = storedVariables(run);
  const context_json = JSON.stringify(run.context ?? {});
  const screen_json = run.screen ? JSON.stringify(run.screen) : null;
  const bytes = variables_json.length + context_json.length + (screen_json?.length ?? 0);
  if (bytes > MAX_CONSUMED_SUSPENSION_JSON_BYTES) {
    logger?.warn?.(
      `[automation] run '${run.runId}': the suspension its resume consumed is ${bytes} bytes, over the ` +
        `${MAX_CONSUMED_SUSPENSION_JSON_BYTES}-byte row budget, so it was NOT persisted — this run can be ` +
        `restored only by the process that stranded it, while that process is running, never after a restart ` +
        `or from another replica. It was dropped rather than truncated on purpose — half a variable map would ` +
        `restore the run into a state it was never in. The row records the drop.`,
    );
    // [#13937] Say so IN THE ROW, with the pause the snapshot belonged to:
    // a bare NULL here is indistinguishable from a run that completed or was
    // cancelled after a restore, and the engine — rightly — reads that as
    // "moved on" and discards its own hot copy. This notice is what keeps
    // the hot copy honoured on the replica that has it, and the refusal
    // honest everywhere else.
    return {
      ...empty,
      variables_json: JSON.stringify({
        [CONSUMED_SUSPENSION_DROPPED_KEY]: {
          bytes,
          budget: MAX_CONSUMED_SUSPENSION_JSON_BYTES,
          nodeId: run.nodeId,
          correlation: run.correlation,
        },
      }),
    };
  }
  // `correlation` is part of the resumable state, not decoration: a run parked
  // at a `subflow:`/`map:` node resumes down a DIFFERENT path on it, and a
  // pausing plugin finds its external row through it. A snapshot restored
  // without it is a different pause.
  return {
    variables_json,
    context_json,
    screen_json,
    node_type: run.nodeType ?? null,
    correlation: run.correlation ?? null,
    flow_checksum: run.flowChecksum ?? null,
    // [#32284] The consumed pause's wait clock, in the column the paused row
    // keeps it in — so a restore from this row re-arms the pause with it and
    // the run's eventual `waitMs` still sums every pause. `wait_ms` on this
    // row is the FAILED record's own wait; the two never share a column.
    active_ms: run.activeMs ?? null,
  };
}

/**
 * [ADR-0150 D8 row R8, #31696] A row's `flow_package`, as the record's
 * `flowPackage` — nothing for a row that names no package (an
 * environment-authored flow, a row written before the column was stamped).
 */
function readFlowPackage(row: any): { flowPackage?: string } {
  return typeof row.flow_package === 'string' && row.flow_package !== '' ? { flowPackage: row.flow_package } : {};
}

/**
 * [#28405] A row's `flow_checksum`, or `undefined` for one that carries none —
 * a row written before the column existed, or by a run that recorded no
 * identity. Both resume as every run did before (see `resolveResumeTarget`).
 */
function readFlowChecksum(row: any): string | undefined {
  return typeof row.flow_checksum === 'string' && row.flow_checksum !== '' ? row.flow_checksum : undefined;
}

/**
 * A terminal row's `RunRecord.flowChecksum`: its `flow_checksum`, except on a
 * row that carries a consumed suspension or its drop notice (`variables_json`,
 * which nothing but that path writes on a terminal row — the discriminator
 * {@link deserializeConsumedSuspension} keys on). There the column is the
 * pause's pin, which a restore re-arms, not the body the run ran: a run that
 * lost its pinned body and parked again on another is pinned to the other.
 * A strand records no identity, as the engine's record of it carries none
 * (`runRecordFlowChecksum`), so both stores answer alike.
 */
function readTerminalFlowChecksum(row: any): string | undefined {
  if (row.variables_json != null && row.variables_json !== '') return undefined;
  return readFlowChecksum(row);
}

/**
 * [#32284] A paused row's (or a consumed snapshot's) wait clock, as
 * `SuspendedRun.activeMs` — nothing for a row written before the column
 * existed, whose run then records no `waitMs` rather than a guessed one.
 */
function readActiveMs(row: any): { activeMs?: number } {
  return typeof row.active_ms === 'number' ? { activeMs: row.active_ms } : {};
}

/**
 * [#13909] Rebuild a terminal row's consumed-suspension snapshot, or
 * `undefined` when the row carries none.
 *
 * Keyed off `variables_json`, which no other terminal-row writer populates —
 * see the call site. `correlation` and `node_type` come back from their own
 * columns, written by the same helper.
 *
 * ⚠️ [#15336] `steps`, alone among them, do NOT come from the snapshot: they
 * come from the row's own `steps_json`, which is the TERMINAL row's step log
 * and covers the WHOLE run — the steps before the pause and the failed
 * attempt's after it. Only the JOURNAL copy is as of the pause: the engine
 * slices `run.steps` back to the step count at the pause when it journals a
 * strand (`ConsumedSuspensionModule#journalConsumedSuspension`), and that trimmed array
 * never reaches this column — `recordTerminal` writes `record.steps`, the
 * compacted log of the whole run, and compaction keeps every FAILURE on purpose
 * while {@link serializeStepsBounded} trims the HEAD when the row is over
 * budget, so the failed attempt's steps are the ones that survive both bounds.
 * A snapshot rebuilt HERE therefore carries steps the pause did not have. It
 * re-arms the same run regardless — the pause is `nodeId` plus `variables` /
 * `context` / `correlation`, none of which the step log feeds — but ⛔ never
 * read a row-rebuilt snapshot's `steps` as the state at the pause; the
 * process-local journal is the only copy that is.
 */
function deserializeConsumedSuspension(row: any): SuspendedRun | undefined {
  if (row.variables_json == null || row.variables_json === '') return undefined;
  // [#13937] The column holds the drop notice, not a snapshot: nothing to
  // rebuild — `readConsumedSuspensionDropNotice` reports it separately.
  if (readConsumedSuspensionDropNotice(row)) return undefined;
  const startedAt = row.started_at ?? row.created_at ?? '';
  const rawId = String(row.id ?? '');
  return {
    runId: rawId.startsWith(HISTORY_PREFIX) ? rawId.slice(HISTORY_PREFIX.length) : rawId,
    flowName: String(row.flow_name ?? ''),
    ...readFlowPackage(row),
    flowVersion: typeof row.flow_version === 'number' ? row.flow_version : undefined,
    flowChecksum: readFlowChecksum(row),
    nodeId: String(row.node_id ?? ''),
    nodeType: row.node_type ?? undefined,
    ...readStoredVariables(row),
    steps: parseJson<SuspendedRun['steps']>(row.steps_json, []),
    context: parseJson<SuspendedRun['context']>(row.context_json, {}),
    startedAt,
    startTime: typeof row.start_time === 'number' ? row.start_time : (Date.parse(startedAt) || Date.now()),
    ...readActiveMs(row),
    correlation: row.correlation ?? undefined,
    screen: parseJson<SuspendedRun['screen']>(row.screen_json, undefined as any),
  };
}

/**
 * [#13937] The drop notice a terminal row's `variables_json` carries when the
 * snapshot was over budget, or `undefined` when the column holds a snapshot
 * (or nothing). Strict about the shape — exactly one key, the reserved one —
 * so a real variable map can never be read as a notice.
 */
function readConsumedSuspensionDropNotice(row: any): ConsumedSuspensionDropNotice | undefined {
  const parsed = parseJson<unknown>(row.variables_json, undefined);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const keys = Object.keys(parsed as object);
  if (keys.length !== 1 || keys[0] !== CONSUMED_SUSPENSION_DROPPED_KEY) return undefined;
  const notice = (parsed as Record<string, unknown>)[CONSUMED_SUSPENSION_DROPPED_KEY] as Record<string, unknown> | null;
  if (!notice || typeof notice !== 'object') return undefined;
  return {
    bytes: typeof notice.bytes === 'number' ? notice.bytes : 0,
    budget: typeof notice.budget === 'number' ? notice.budget : MAX_CONSUMED_SUSPENSION_JSON_BYTES,
    nodeId: typeof notice.nodeId === 'string' ? notice.nodeId : undefined,
    correlation: typeof notice.correlation === 'string' ? notice.correlation : undefined,
  };
}

/**
 * JSON-encode a terminal run's step log under the {@link MAX_STEPS_JSON_BYTES}
 * cap. The engine already bounds step COUNT (and strips stacks); this bounds
 * BYTES — a few huge step errors can still blow up a row. When over, the step
 * tail is halved until it fits (the newest steps carry the failure); an empty
 * result stores `null`.
 *
 * [ADR-0162 Execution item 8; seat ruling 7258590209 on #37767] Before any
 * step goes, the links to child runs do ({@link shedChildRunIds}): a log
 * over the cap is stored without every step's `childRunIds`, each step that
 * named child runs marked `childRunIdsTruncated: true`, and only a log still
 * over the cap without them is halved. The links are what the log gained
 * when steps began to name their child runs, so shedding them first keeps
 * the steps a log without them kept; the mark is what keeps a reader from
 * taking a step that names no run for one that started none. A mark costs
 * 28 bytes on each step it lands on, so a log that fits the cap without its
 * links by less than its marks' bytes is halved, where a log that never
 * named a child run was not.
 */
function serializeStepsBounded(steps: RunRecord['steps']): string | null {
  let tail = steps ?? [];
  if (tail.length === 0) return null;
  // A log under the cap is serialized once, and that text is the row's.
  const whole = JSON.stringify(tail);
  if (whole.length <= MAX_STEPS_JSON_BYTES) return whole;
  tail = tail.map(shedChildRunIds);
  while (tail.length > 0) {
    const json = JSON.stringify(tail);
    if (json.length <= MAX_STEPS_JSON_BYTES) return json;
    tail = tail.slice(Math.ceil(tail.length / 2));
  }
  return null;
}

/**
 * [ADR-0162 Execution item 8] One step without its links to child runs, for
 * {@link serializeStepsBounded}: a step that named any carries
 * `childRunIdsTruncated: true` in their place; any other step is returned as
 * it was.
 */
function shedChildRunIds(step: NonNullable<RunRecord['steps']>[number]): NonNullable<RunRecord['steps']>[number] {
  if (!Array.isArray(step?.childRunIds) && step?.childRunIdsTruncated !== true) return step;
  const { childRunIds: _shed, ...rest } = step;
  return { ...rest, childRunIdsTruncated: true };
}

/**
 * JSON-encode a run summary under {@link MAX_SUMMARY_JSON_BYTES} (#4354).
 *
 * The detail arrays are bounded by the flow's STATIC shape — one entry per node
 * that ran, one per gate that closed — not by iteration count, so a 5000-row
 * sweep over a 6-node flow serializes six entries. A pathological flow with
 * thousands of nodes is the only way over the cap; there the detail is dropped
 * and the TOTALS are kept, because the totals are what the broken-sweep alert
 * queries and losing them to a size limit would be the one unacceptable outcome.
 * The dropped detail stays visible as `detailOmitted`, never silently absent.
 */
function serializeSummaryBounded(summary: NonNullable<RunRecord['summary']>): string {
  const json = JSON.stringify(summary);
  if (json.length <= MAX_SUMMARY_JSON_BYTES) return json;
  return JSON.stringify({
    selected: summary.selected,
    acted: summary.acted,
    skipped: summary.skipped,
    unmeasured: summary.unmeasured,
    // #14456 — a TOTAL, so it survives the detail drop with the others. It is
    // also the one this branch would hurt most by losing: the per-node
    // `failures` it folds are exactly what gets dropped here, so a summary
    // over the cap would otherwise go from "two rows failed" to silence.
    // `undefined` (an older summary that never tracked it) stringifies away,
    // which keeps absent meaning "not tracked" on the compacted row too.
    failed: summary.failed,
    nodes: [],
    gates: [],
    detailOmitted: true,
  });
}
