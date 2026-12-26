// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { resolveInjectedColumnProvenance, type Lifecycle } from '@objectstack/spec/data';
import type { DriverQuery } from '@objectstack/spec/contracts';
import { isMissingTableError } from '@objectstack/metadata/errors';
import { redactPropagatedDriverFault } from '@objectstack/types';
import { parseLifecycleDuration } from './duration.js';
import { takesSignedExpiry, type SignedExpiryRegistryLike } from './signed-expiry-scope.js';
import { isFederatedUnprovisionedInjectedColumn } from '../federated-object.js';
import { expiredRowDelete } from '../hook-stored-row.js';
import type {
  DanglingReferenceAuditOptions,
  DanglingReferenceReport,
} from '../integrity/dangling-reference-audit.js';

/**
 * LifecycleService — the single platform-owned enforcer of ADR-0057
 * `lifecycle` declarations. Scans every registered object carrying a
 * `lifecycle` block and applies its policy:
 *
 *   - **Reaper** (P1): batch-deletes rows past `retention.maxAge` (by
 *     `created_at`) or past `ttl.field + ttl.expireAfter`, then asks each
 *     touched driver to reclaim free space (SQLite `incremental_vacuum`).
 *   - **Rotator** (P2): time-shards high-frequency telemetry and DROPs the
 *     oldest shard. Until a driver advertises rotation support, declared
 *     rotation falls back to an age-based reap bounded by `shards × unit`.
 *   - **Archiver** (P3): copies audit-class cold rows to the declared archive
 *     datasource, then deletes them from the hot store. Cold is `created_at`
 *     past `archive.after`, or [commit 530c1df65] `ttl.field` past `ttl.expireAfter`
 *     when the object declares a `ttl` beside its `archive`. **Safety rule:** an
 *     object that declares `archive` is never hot-deleted unless the archive
 *     copy succeeded — a compliance ledger must not be dropped unarchived.
 *
 * Design constraints (ADR-0057 §3.3):
 *   - One implementation, owned here — not N per-plugin sweepers.
 *   - Sweeps run under a system context (cross-tenant operator policy).
 *   - [#5194] Every reap is BOUNDED. Candidates are read a page at a time and
 *     deleted by id — at most {@link REAP_BATCH_SIZE} ×
 *     {@link REAP_MAX_BATCHES_PER_SWEEP} rows per object per sweep, with the
 *     remainder draining across later sweeps. Unguarded objects used to issue
 *     one `multi: true` DELETE with no limit instead: invisible in the steady
 *     state (hourly sweeps delete a small increment), and a table-scanning long
 *     write transaction exactly once per table — the first sweep after a
 *     retention is declared on an already-large table. SQLite holds the whole
 *     database's write lock for the duration of that one statement; Postgres
 *     takes it as autovacuum debt.
 *
 *     Stated plainly because it is the cost of that bound: a reap now fires one
 *     afterDelete hook PER REAPED ROW, not one per object per sweep.
 *   - [§3.3] The sweep's own deletes are neither audited nor activity-logged,
 *     whoever declared the object: every delete here carries
 *     {@link expiredRowDelete}, and the audit writer leaves such a row out. A
 *     new delete on this path carries it too. What the engine removes or clears
 *     WITH an expired record (a cascade, a lookup set to null) did not expire
 *     itself, and stays audited.
 *   - A sweep failure is logged and isolated; it never throws into the
 *     scheduler and never blocks other objects' policies. [#12853] One
 *     deliberate exception to the second half: a governance snapshot that
 *     could not be READ aborts the whole sweep before any policy is applied,
 *     because every object's window would otherwise be decided from evidence
 *     nobody gathered. It is still not THROWN — `sweep()` reports it through
 *     `report.errors` and logs it, like every other failure here.
 */

/** Cross-tenant operator context — lifecycle is a system policy, not a user
 * action (mirrors the existing retention sweepers). */
const SYSTEM_CTX: LifecycleSweepContext = { isSystem: true, positions: [], permissions: [] };

export interface LifecycleSweepContext {
  isSystem: boolean;
  positions: string[];
  permissions: string[];
}

/** Width of one rotation shard. Months are the operational 30d, matching the
 * coarse-bound posture of {@link parseLifecycleDuration}. */
const SHARD_UNIT_MS: Record<'day' | 'week' | 'month', number> = {
  day: 86_400_000,
  week: 7 * 86_400_000,
  month: 30 * 86_400_000,
};

/** Default cadence between sweeps. Lifecycle windows are hours-to-years, so
 * hourly enforcement is ample and keeps the sweep invisible in profiles. */
export const DEFAULT_LIFECYCLE_SWEEP_MS = 3_600_000;

/** Delay before the first sweep after boot — lets seeding/migrations finish
 * and keeps short-lived test kernels from ever sweeping. */
export const DEFAULT_LIFECYCLE_INITIAL_DELAY_MS = 60_000;

/**
 * [#29918] The engine-owned object that holds the sweep's clock state:
 * one row per datastore, carrying when the scheduled sweep last completed
 * (`last_swept_at`). Declared by `@objectstack/platform-objects`
 * (`sys-lifecycle-state.object.ts`); a kernel that does not register it is
 * one that cannot say, and sweeps exactly as before.
 *
 * Internal state, not a setting: no settings key, no env override, no audit
 * row per sweep, no data API. See {@link LifecycleService.start} for the read
 * and {@link LifecycleService.sweep} for the write.
 */
export const LIFECYCLE_STATE_OBJECT = 'sys_lifecycle_state';

/** [#29918] The row id of this service's clock in {@link LIFECYCLE_STATE_OBJECT}. */
export const LIFECYCLE_STATE_ROW_ID = 'lifecycle';

/** Minimal engine surface the service needs — duck-typed for tests. */
export interface LifecycleEngineLike {
  /**
   * [ADR-0154 D8] The owner and installed-package reads ({@link SignedExpiryRegistryLike}) decide which sealed
   * objects take the signed expiry ({@link takesSignedExpiry}); a registry without them takes none.
   */
  registry: SignedExpiryRegistryLike & {
    getAllObjects(): LifecycleObjectLike[];
    /**
     * [#21597] Registry presence by name: the question the engine's in-process
     * verbs ask before they read (`ObjectQL`'s `SchemaRegistry.getObject`). A
     * name it does not resolve is refused with `OBJECT_NOT_FOUND` before any
     * driver is asked, so the governance tenant scan asks this first and reads
     * `sys_organization` only when it is registered.
     *
     * Optional so that a double modelling only `getAllObjects` stays a legal
     * engine. Such a registry cannot be asked, and the tenant scan then reads
     * exactly as it did before this member existed. Every real engine has it.
     */
    getObject?(name: string): unknown;
    /**
     * The objects as the storage layer sees them: a disabled package's
     * `objectExtensions` folded in (`SchemaRegistry.getAllStorageObjects`).
     * The sweep reads these, so the archive datasource's schema keeps every
     * column the hot rows it copies carry. Optional, as `getObject` is: a
     * double modelling only `getAllObjects` is read through that.
     */
    getAllStorageObjects?(): LifecycleObjectLike[];
  };
  delete(
    object: string,
    options: { where: Record<string, unknown>; multi: true; context: LifecycleSweepContext },
  ): Promise<unknown>;
  getDriverForObject(objectName: string): unknown;
  /** Datasource lookup by name; throws/absent when not registered. */
  datasource?(name: string): unknown;
  /** Row reads for governance (tenant enumeration); optional. */
  find?(object: string, options: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  /**
   * [#4551] Read-only referential-integrity audit. Optional — an engine
   * without it simply contributes no finding (and the report says so by
   * omitting the key, rather than by reporting zero).
   */
  inspectDanglingReferences?(
    options?: DanglingReferenceAuditOptions,
  ): Promise<DanglingReferenceReport>;
  /**
   * [#29918] Did this process create the datastore it talks to, from empty?
   * `ObjectQL.wasDatastoreCreatedFromEmpty()` answers it from every driver's
   * schema-sync stats, in process and without a statement. The scheduler asks
   * it once, at the initial delay, to decide whether the first sweep is due
   * yet. Optional: an engine without it is never treated as fresh, so its
   * first sweep runs at the initial delay exactly as before.
   */
  wasDatastoreCreatedFromEmpty?(): boolean;
  /**
   * [#29918] Single-row read of the sweep's clock state
   * ({@link LIFECYCLE_STATE_OBJECT}), by primary key. `findOne`, not `find`
   * with `limit: 1`: it is the single-row route, and says what the read is.
   * Optional with {@link insert} and {@link update}: an engine missing any of
   * the three keeps no watermark, and its first sweep runs at the initial
   * delay exactly as before.
   */
  findOne?(object: string, options: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  /** [#29918] Writes the clock-state row the first time. See {@link findOne}. */
  insert?(object: string, data: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
  /** [#29918] Advances the clock-state row. See {@link findOne}. */
  update?(object: string, data: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

/** [#29918] The engine surface the watermark needs, once it is known present. */
type WatermarkEngine = LifecycleEngineLike &
  Required<Pick<LifecycleEngineLike, 'findOne' | 'insert' | 'update'>>;

export interface LifecycleObjectLike {
  name: string;
  lifecycle?: Lifecycle;
  fields?: Record<string, unknown>;
  /**
   * [commit 0f38ab084] The object's tenancy posture, DECLARED here because the Archiver
   * hands this very object to a driver that reads the key
   * (`cold.syncSchema(object, obj)` below), and every driver resolves a
   * uniqueness partition from it: `tenancy.enabled: false` means one row per
   * INSTALL, its absence means one row per organization.
   *
   * The registry objects that reach the Archiver at runtime carry the block, so
   * the pass-through already worked — but this type is PUBLISHED, and without
   * the key an author writing a fresh `LifecycleObjectLike` literal (a test
   * double, an embedder's registry) is refused by the type for spelling
   * `tenancy` and therefore omits it. The object then reaches `syncSchema` as
   * the `{ name, fields }` shape, which is exactly the partial re-registration
   * `SqlDriver.computeAndRecordTenantField`'s sticky record exists to survive.
   * Declaring the key is the same correction commit 7862fb711 made where the shard leaf
   * narrowed `indexes` and `tenancy` off the object it was handed: a type must
   * not refuse a key the code below it reads.
   */
  tenancy?: { enabled?: boolean; tenantField?: string } | null;
}

export interface LifecycleLoggerLike {
  info(msg: string, meta?: unknown): void;
  warn(msg: string, meta?: unknown): void;
  /** Optional so a test double stays a two-method object; a real kernel logger
   * always has it. Absent ⇒ {@link LifecycleService} falls back to `warn`. */
  error?(msg: string, meta?: unknown): void;
  debug?(msg: string, meta?: unknown): void;
}

/** Duck-typed SettingsService surface (avoids a package dependency). */
export interface LifecycleSettingsLike {
  get(
    namespace: string,
    key: string,
    ctx?: Record<string, unknown>,
  ): Promise<{ value: unknown; source?: string }>;
}

/** Governance alert (ADR-0057 P4) — quotas/growth never delete data beyond
 * the declared policy; they alert so an operator decides. */
export interface LifecycleGovernanceAlert {
  type: 'quota-exceeded' | 'growth';
  object: string;
  rowCount: number;
  quota?: number;
  delta?: number;
}

export interface LifecycleServiceOptions {
  /** Resolve the data engine; `undefined` ⇒ sweep is a no-op. */
  getEngine(): LifecycleEngineLike | undefined;
  logger: LifecycleLoggerLike;
  /** Master switch. Defaults to true; `OS_LIFECYCLE_DISABLED=1` also wins. */
  enabled?: boolean;
  /** Cadence between sweeps. Default {@link DEFAULT_LIFECYCLE_SWEEP_MS}. */
  sweepIntervalMs?: number;
  /** Delay before the first sweep. Default {@link DEFAULT_LIFECYCLE_INITIAL_DELAY_MS}. */
  initialDelayMs?: number;
  /** Clock injection for deterministic tests. Defaults to `Date.now()`. */
  now?(): number;
  /** Resolve the settings service for governance (P4); absent ⇒ declared
   * policies apply unmodified and quotas/alerts are off. */
  getSettings?(): LifecycleSettingsLike | undefined;
  /** Governance alert sink. Defaults to a logger warning. */
  onAlert?(alert: LifecycleGovernanceAlert): void;
  /**
   * [#4551] Referential-integrity audit tuning. The audit rides this sweep's
   * clock deliberately (see {@link LifecycleService.sweep}); `enabled: false`
   * drops that leg while leaving lifecycle enforcement alone.
   *
   * `signal` is deliberately NOT configurable (#4747): the audit's lifetime is
   * this service's lifetime, so the abort bit comes from {@link
   * LifecycleService.stop} and nowhere else. A second, caller-owned signal
   * would be a second answer to "may this still read?".
   */
  referenceAudit?: Omit<DanglingReferenceAuditOptions, 'signal'> & { enabled?: boolean };
}

/** Per-sweep governance snapshot resolved from the `lifecycle` namespace. */
interface GovernanceSnapshot {
  enabled: boolean;
  /** Global-resolved per-object window overrides. */
  overrides: Record<string, { maxAge?: string; expireAfter?: string }>;
  /** object → tenant-specific windows (only tenants whose override is
   * genuinely tenant-scoped, not inherited). */
  tenantOverrides: Map<string, Array<{ tenantId: string; maxAge?: string; expireAfter?: string }>>;
  quotas: Record<string, number>;
  quotaDefaults: Record<string, number>;
  growthAlertRows: number;
}

const DEFAULT_GOVERNANCE: GovernanceSnapshot = {
  enabled: true,
  overrides: {},
  tenantOverrides: new Map(),
  quotas: {},
  quotaDefaults: {},
  growthAlertRows: 0,
};

/**
 * [#31241] The `lifecycle` settings this service indexes as maps — the `json`
 * specifiers of `lifecycleSettingsManifest` — read through
 * {@link LifecycleService.governanceMap}.
 */
const GOVERNANCE_MAP_KEYS: ReadonlySet<string> = new Set(['retention_overrides', 'quotas', 'quota_defaults']);

/**
 * [#31241] Map settings whose value stored as JSON text is NOT applied by
 * {@link LifecycleService.governanceMap}: they drive deletion (the reaper and
 * the archiver), so an old value waits for an administrator's save instead of
 * taking effect on the first sweep after an upgrade.
 */
const LEGACY_TEXT_NOT_APPLIED_KEYS: ReadonlySet<string> = new Set(['retention_overrides']);

/** A plain object (not an array, not a class instance): the shape a map setting persists. */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Cap on tenants scanned for per-tenant overrides each sweep. */
const TENANT_SCAN_LIMIT = 200;

/**
 * [#15207, ADR-0131 D7] Deployment-level ledgers whose rows name the
 * organization they are ABOUT in a plain attribution field, never the tenancy
 * anchor: the object carries no `organization_id`, so per-tenant retention
 * windows (ADR-0057 §3.2) partition on this field instead. Honoured only where
 * the author really declares the field ({@link LifecycleService} asks its
 * provenance). `sys_audit_log` (plugin-audit) is the one such object: every
 * writer stamps `tenant_id`, and a deployment-level row leaves it NULL.
 */
const ATTRIBUTION_PARTITION_COLUMNS: Readonly<Record<string, string>> = Object.freeze({
  sys_audit_log: 'tenant_id',
});

/** One object's per-tenant windows and the column they partition its rows on. */
interface TenantPartition {
  column: string;
  windows: Array<{ tenantId: string; maxAge?: string; expireAfter?: string }>;
  /**
   * Whether a row with no value in `column` is a live row the global pass must
   * still cover: `true` for an attribution field only (see
   * {@link globalPassSelector}).
   */
  nullIsLive: boolean;
}

/**
 * The global pass's selector over a partitioned object: every row no override
 * claimed. Which reading applies is decided once, by `tenantWindowsFor`, as
 * {@link TenantPartition.nullIsLive}.
 *
 * - On `organization_id`, the rows of every other organization. [ADR-0131 D1,
 *   D14] NULL is not an owner, and after the 18.x upgrade ceremony no row of a
 *   tenant-scoped table carries one: a certified database holds none and a
 *   fresh install never writes one. The v17 `OR organization_id IS NULL` arm is
 *   retired with the driver's, so this is the bare `$nin`.
 * - On an attribution field ({@link ATTRIBUTION_PARTITION_COLUMNS}), also the
 *   rows about no organization. There NULL is a live value, not a pre-ceremony
 *   one: a deployment-level row of the ledger leaves the field NULL by design
 *   (ADR-0131 D7), and a bare `$nin` would skip it, since a value that is not
 *   there satisfies no positive comparison (#5298/#5299). That NULL arm stays.
 */
function globalPassSelector(partition: TenantPartition): Record<string, unknown> {
  const { column, windows, nullIsLive } = partition;
  const others = { [column]: { $nin: windows.map((t) => t.tenantId) } };
  return nullIsLive ? { $or: [others, { [column]: null }] } : others;
}

/**
 * [#5195] A **retention floor**: the shortest window a consumer's own contract
 * can survive on an object it does not own.
 *
 * ADR-0057 P4 lets an operator override any object's window through the
 * `lifecycle` settings namespace, and until #5195 the only validation on that
 * override was "does it parse". That is a side door around exactly the kind of
 * invariant #5179 had just made construction-time: `DbQueueAdapter` dedups
 * `sys_job_queue` publishes by comparing `created_at` against its idempotency
 * window and checks — at construction — that the window is ≤ the **declared**
 * retention. A settings override the constructor cannot see (`maxAge: '1h'`)
 * reaps the very rows the dedup check reads, and duplicate deliveries resume
 * with nothing in any log.
 *
 * The floor is registered at **runtime** (`registerRetentionFloor`), the same
 * shape as {@link LifecycleReapGuard} and for the same reason (ADR-0057 §3.3
 * amendment): the number is not a property of the declaration at all. The
 * queue's floor IS `DbQueueAdapterOptions.idempotencyWindowMs` — a per-kernel
 * construction option — so a static key on the object's `lifecycle` block could
 * only ever be a second, drifting copy of it. Declaration says how long rows
 * are kept; a floor says how short a *consumer* can survive them being kept.
 */
export interface LifecycleRetentionFloor {
  /** Which window is floored: `retention` (`maxAge`, incl. the rotation
   * fallback) or `ttl` (`expireAfter`). */
  policy: 'retention' | 'ttl';
  /** Shortest window, in ms, that keeps the registrar's contract true. */
  minWindowMs: number;
  /** Who depends on it — named in the rejection so an operator knows who to
   * talk to (e.g. `'com.objectstack.service.queue'`). */
  declaredBy: string;
  /** What breaks below the floor, in operator terms. Required: an error line
   * without a consequence is an error line nobody can act on. */
  consequence: string;
  /** The config change that makes the override legal. Also required. */
  remedy: string;
}

/**
 * [#5195] A window that would have been enforced below a registered floor.
 * Always reported per sweep (machine-readable), and logged at `error` once per
 * distinct violation — the failure it prevents is silent duplicate work, which
 * is a durability-class degradation, not a functional one.
 */
export interface LifecycleFloorViolation {
  object: string;
  policy: 'retention' | 'ttl';
  /** `'global'`, or `tenant:<id>` for a tenant-scoped override. */
  scope: string;
  /** The offending settings literal — absent when the **declaration itself**
   * is what sits below the floor (there is no override to blame). */
  override?: string;
  /** The offending window in ms. */
  offendingMs: number;
  /** The floor that rejected it, and who registered it. */
  floorMs: number;
  declaredBy: string;
  /** The window actually enforced this sweep after the violation was handled. */
  appliedMs: number;
}

export interface LifecycleSweepEntry {
  object: string;
  class: string;
  /** `expiry`: [ADR-0154 D8] a sealed object's whole checkpoints, through {@link LifecycleExpiryPrefix}. */
  policy: 'ttl' | 'retention' | 'rotation' | 'rotation-fallback' | 'archive' | 'expiry';
  cutoff: string;
  /** `undefined` when the driver doesn't report a count. */
  deleted?: number;
  /** Rotation only: expired shard tables DROPped this sweep (O(1) reclaim). */
  droppedShards?: number;
  /** Archive only: rows copied to the cold store (then hot-deleted). */
  archived?: number;
}

export interface LifecycleSweepReport {
  at: string;
  /** Policies applied, one entry per (object, policy). */
  swept: LifecycleSweepEntry[];
  /** Objects intentionally not swept, with the reason. */
  skipped: Array<{ object: string; reason: string }>;
  /** Isolated per-object failures — the sweep itself never throws. */
  errors: Array<{ object: string; error: string }>;
  /** Datasources whose driver reclaimed space after this sweep. */
  reclaimed: string[];
  /** Governance alerts raised this sweep (quota breaches, growth spikes). */
  alerts: LifecycleGovernanceAlert[];
  /**
   * [#5195] Windows rejected this sweep for sitting below a registered
   * {@link LifecycleRetentionFloor}. Empty on every healthy sweep; non-empty
   * means an override (or a declaration) is being overruled, and the entry
   * says by whom.
   */
  floorViolations: LifecycleFloorViolation[];
  /**
   * [#4551] Read-only referential-integrity finding for this sweep, when the
   * engine offers the audit. Absent on an engine that does not (older engine,
   * a test double) — which is itself honest: no report is not "clean".
   */
  danglingReferences?: DanglingReferenceReport;
}

interface ReclaimCapableDriver {
  name?: string;
  reclaimSpace?(): Promise<void>;
}

interface RotationCapableDriver extends ReclaimCapableDriver {
  supportsRotation?: boolean;
  rotateShards?(
    objectDef: LifecycleObjectLike,
    nowMs?: number,
  ): Promise<{ object: string; current: string; shards: string[]; dropped: string[] }>;
}

/**
 * Driver surface the governance counter (P4) uses.
 *
 * `query` is the driver contract's {@link DriverQuery}: the object name
 * travels as argument ONE and is deliberately absent from the AST, so a
 * caller cannot state it twice (objectstack#5181, #6231). Typing it as the
 * contract rather than as a loose bag is the point — the previous
 * `Record<string, unknown>` accepted the redundant `object` key, and would
 * equally have accepted a `where` the filter dialect does not have.
 */
interface CountCapableDriver {
  count?(object: string, query?: DriverQuery, options?: unknown): Promise<number>;
}

/** Driver surface the Archiver uses on both the hot and the cold store. */
interface ArchiveCapableDriver {
  name?: string;
  find(object: string, query: Record<string, unknown>, options?: unknown): Promise<Array<Record<string, unknown>>>;
  upsert(object: string, data: Record<string, unknown>, conflictKeys?: string[], options?: unknown): Promise<unknown>;
  bulkDelete(object: string, ids: Array<string | number>, options?: unknown): Promise<void>;
  deleteMany?(object: string, query: Record<string, unknown>, options?: unknown): Promise<number>;
  syncSchema?(object: string, schema: unknown, options?: unknown): Promise<void>;
}

/** Max rows the Archiver moves per object per sweep — bounds sweep latency;
 * the backlog drains across consecutive sweeps. */
const ARCHIVE_BATCH_SIZE = 500;
const ARCHIVE_MAX_BATCHES_PER_SWEEP = 20;

/**
 * Reap batching — same posture as the Archiver: bound one sweep's work, drain
 * the backlog across sweeps.
 *
 * [#5194] These govern EVERY reap, not just guarded ones. The reasoning the
 * Archiver's constants carry ("bound one sweep's work") never depended on a
 * guard being registered; the unguarded path simply had not had it applied.
 */
const REAP_BATCH_SIZE = 500;
const REAP_MAX_BATCHES_PER_SWEEP = 20;

/**
 * Reap guard (ADR-0057 amendment): a domain callback consulted by the Reaper
 * before rows of the guarded object are deleted. The guard receives the
 * candidate rows and returns the ids it CONFIRMS for deletion — performing
 * any external cleanup (e.g. storage-byte reclaim) for those ids before
 * returning. Ids not returned are kept this sweep (vetoed — e.g. the row
 * regained references since it was marked).
 *
 * Guards are registered at runtime (`registerReapGuard`), not declared in the
 * spec: detection and scheduling stay inside the single platform sweep
 * (ADR-0057 §3.3 — a guard is a domain callback, not a second sweeper).
 *
 * [#5535] An object may carry SEVERAL guards, and they compose by
 * intersection: an id is deleted only if every guard confirmed it. See
 * {@link LifecycleService.registerReapGuard}.
 */
export type LifecycleReapGuard = (
  object: string,
  rows: Array<Record<string, unknown>>,
) => Promise<Array<string | number>>;

/**
 * [ADR-0154 D8] What the sweep asks the sealed-object expiry for, once per
 * sweep and policy of an object that declares `lifecycle.seal`.
 */
export interface LifecycleExpiryPrefixRequest {
  readonly object: string;
  /** The policy whose window expires the rows. */
  readonly policy: 'archive.keep' | 'retention.maxAge' | 'ttl.expireAfter';
  /** Its duration literal as this sweep applies it (`'7y'`): what the expiry amendment signs. */
  readonly policyValue: string;
  /** Rows of windows that ended at or before this instant may expire (ISO-8601, UTC). */
  readonly cutoff: string;
  /**
   * The tenant-scoped windows of this policy (`retention_overrides` at tenant
   * scope), each through the same floors, in place of {@link policyValue}
   * and {@link cutoff}. Where {@link tenantColumn} is the object's chain
   * column, an organization's chain expires under its own organization's
   * window (or the global one). Any other chain — the deployment chain, or
   * every chain of an object whose windows sit on another column, which may
   * hold rows of several organizations — expires under the longest of all of
   * them and the global one, so no chain ever expires under a window shorter
   * than one configured for a row in it. Absent when no tenant overrides the
   * window.
   */
  readonly tenants?: ReadonlyArray<{ readonly tenantId: string; readonly policyValue: string; readonly cutoff: string }>;
  /**
   * The column {@link tenants} are configured on — the partition `reap()`
   * uses (`organization_id`, or an attribution column), which need not be
   * the object's chain column. Only where it is does a tenant's own window
   * apply to a chain; elsewhere every chain takes the longest (see
   * {@link tenants}), and a shorter tenant window has no effect on that
   * object's sealed rows. Present exactly when `tenants` is.
   */
  readonly tenantColumn?: string;
}

/** One chain's expiry, planned and signed: the rows the sweep deletes, then {@link complete}. */
export interface LifecycleExpiryPrefixRun {
  /** The chain, for the report. */
  readonly chain: string;
  /** Exactly the rows the removed checkpoints list. The sweep deletes these and no other. */
  readonly rowIds: readonly string[];
  /** Called once every listed row is gone from every store: removes the checkpoints and their seeds. */
  complete(): Promise<void>;
}

/**
 * [ADR-0154 D8] The expiry of a sealed object, the seam beside
 * {@link LifecycleReapGuard}. A sealed object's rows never go by a row-granular
 * cutoff, which would cut a sealed window in half and make an honest expiry
 * read as `missing`. The sealer's owner (`@objectstack/plugin-audit`) answers
 * which whole checkpoints of each chain have expired and writes the signed
 * `expiry` amendment for them before it answers; the sweep then deletes
 * exactly the rows they list and only then calls {@link LifecycleExpiryPrefixRun.complete}.
 * A plan that throws keeps every row for the next sweep, as a vetoing reap
 * guard does.
 */
export interface LifecycleExpiryPrefix {
  plan(request: LifecycleExpiryPrefixRequest): Promise<readonly LifecycleExpiryPrefixRun[]>;
}

export class LifecycleService {
  private readonly now: () => number;
  private timer: ReturnType<typeof setInterval> | undefined;
  private initialTimer: ReturnType<typeof setTimeout> | undefined;
  private sweeping = false;
  /** Row counts from the previous sweep — baseline for growth alerts. */
  private lastCounts = new Map<string, number>();
  /**
   * [#31241] Map-valued settings already said about, `key|organization|text`,
   * so {@link governanceMap} warns once per stored value rather than once per
   * sweep.
   */
  private readonly governanceMapSaid = new Set<string>();
  /** Governance snapshot for the sweep in flight. */
  private governance: GovernanceSnapshot = DEFAULT_GOVERNANCE;
  /**
   * [#5535] Per-object reap guards ({@link LifecycleReapGuard}), in
   * registration order. A LIST, not a single slot: every registrar of an
   * object keeps its say (all must confirm), the same reason
   * {@link registerRetentionFloor} keys by registrar rather than overwriting.
   */
  private readonly reapGuards = new Map<string, LifecycleReapGuard[]>();
  /** [ADR-0154 D8] The one sealed-object expiry, when the sealer's owner registered it. */
  private sealedExpiry: LifecycleExpiryPrefix | undefined;
  /** [ADR-0154 D8] Sealed objects already said about, by cause, so a standing state is said once. */
  private readonly sealedSaid = new Set<string>();
  /**
   * [#5195] Registered retention floors, keyed `object::policy::declaredBy` so
   * a re-registration replaces rather than accumulates, while two independent
   * consumers of one object both keep their say (the strictest wins).
   */
  private readonly retentionFloors = new Map<string, LifecycleRetentionFloor & { object: string }>();
  /** Violations already logged, so a standing misconfiguration says it once
   * (AGENTS.md degradation rule) while a CHANGED one speaks up again. */
  private readonly reportedFloorViolations = new Set<string>();
  /**
   * [#4747] The "the engine is going away" bit, handed to the work in flight.
   *
   * Replaced (never mutated back) by {@link start}, so a sweep that is still
   * running when {@link stop} is called keeps the object it was given and sees
   * the abort even if the service is re-armed afterwards.
   */
  private abort: { aborted: boolean } = { aborted: false };

  /**
   * [#29918] Whether the clock-state row exists in the store: `undefined`
   * until a read or a write has said, so an advance knows whether to insert
   * or update without a second read.
   */
  private watermarkRowExists: boolean | undefined;

  /** [#29918] A watermark write that fails is logged at `warn` once, then at `debug`. */
  private watermarkWriteWarned = false;

  constructor(private readonly opts: LifecycleServiceOptions) {
    this.now = opts.now ?? (() => Date.now());
  }

  get enabled(): boolean {
    if (process.env.OS_LIFECYCLE_DISABLED === '1') return false;
    return this.opts.enabled !== false;
  }

  /**
   * [#4747] `true` between {@link stop} and the next {@link start}: the service
   * has been torn down and will neither begin a sweep nor let one in flight
   * carry on.
   */
  get stopped(): boolean {
    return this.abort.aborted;
  }

  /** Arm the periodic sweep. Idempotent; timers are unref'ed so a kernel
   * shutdown is never held open by the lifecycle schedule.
   *
   * [#29918] On a datastore this process created from empty, the first sweep
   * is due one interval later instead of at the initial delay: see
   * {@link firstSweepDueAtInitialDelay}. On a store that was there before
   * this boot, the sweep's watermark decides: see {@link runFirstScheduledSweep}.
   * The interval is armed either way. */
  start(): void {
    if (!this.enabled || this.timer || this.initialTimer) return;
    // A fresh bit per armed run — the one a previous sweep captured stays
    // aborted forever, which is what makes stop() irreversible for that sweep.
    this.abort = { aborted: false };
    const interval = this.opts.sweepIntervalMs ?? DEFAULT_LIFECYCLE_SWEEP_MS;
    const initial = this.opts.initialDelayMs ?? DEFAULT_LIFECYCLE_INITIAL_DELAY_MS;
    this.initialTimer = setTimeout(() => {
      this.initialTimer = undefined;
      void this.runFirstScheduledSweep(interval);
      this.timer = setInterval(() => void this.sweep(), interval);
      this.timer.unref?.();
    }, initial);
    this.initialTimer.unref?.();
  }

  /**
   * [#29918] The scheduler's first tick, combining the two answers to "is a
   * sweep due yet?".
   *
   *  1. A store this boot created from empty ({@link firstSweepDueAtInitialDelay})
   *     defers one interval, as before, and seeds the watermark at now: no row
   *     there can be older than this boot, so a sweep now would find nothing,
   *     and a kernel that reboots onto the store inside the interval then
   *     skips too.
   *  2. Otherwise the watermark row is read, once ({@link watermarkIsYoung}).
   *     Younger than the interval ⇒ that sweep is already done and the next is
   *     due on the interval; the read is the only statement issued.
   *  3. Otherwise (an old or absent watermark, an engine that cannot say, a
   *     read that failed) the first sweep runs now, as before #29918.
   *
   * Only the scheduler asks: a direct {@link sweep} call always sweeps. Never
   * throws, because the timer enters it as `void`.
   */
  private async runFirstScheduledSweep(intervalMs: number): Promise<void> {
    if (this.stopped) return;
    if (!this.firstSweepDueAtInitialDelay()) {
      const engine = this.watermarkEngine(this.opts.getEngine());
      await this.writeWatermark(engine, new Date(this.now()).toISOString(), false);
      return;
    }
    if (await this.watermarkIsYoung(intervalMs)) return;
    await this.sweep();
  }

  /**
   * [#29918] The engine, when it can keep the watermark: it reads, inserts
   * and updates, and its registry has {@link LIFECYCLE_STATE_OBJECT}. Asked
   * through `registry.getObject` so an unregistered object is never read:
   * the engine would refuse it with `OBJECT_NOT_FOUND` before any driver.
   */
  private watermarkEngine(engine: LifecycleEngineLike | undefined): WatermarkEngine | undefined {
    if (!engine) return undefined;
    if (typeof engine.findOne !== 'function' || typeof engine.insert !== 'function' || typeof engine.update !== 'function') {
      return undefined;
    }
    let registered = false;
    try {
      registered = Boolean(engine.registry?.getObject?.(LIFECYCLE_STATE_OBJECT));
    } catch {
      registered = false;
    }
    return registered ? (engine as WatermarkEngine) : undefined;
  }

  /**
   * [#29918] Whether the last completed sweep is younger than one interval.
   *
   * Every answer but a readable, past, younger-than-the-interval timestamp is
   * `false`, which means "sweep": no engine that can keep a watermark, no row,
   * an unparsable value, a value in the future (the clock moved back), and a
   * read that failed. A failed read is logged at `warn`: it happens once per
   * armed run, so that is once.
   */
  private async watermarkIsYoung(intervalMs: number): Promise<boolean> {
    const engine = this.watermarkEngine(this.opts.getEngine());
    if (!engine) return false;
    let row: Record<string, unknown> | null;
    try {
      row = await engine.findOne(LIFECYCLE_STATE_OBJECT, {
        where: { id: LIFECYCLE_STATE_ROW_ID },
        context: { ...SYSTEM_CTX },
      });
    } catch (err) {
      this.opts.logger.warn(
        `[lifecycle] the sweep watermark could not be read (${(err as Error)?.message ?? err}); ` +
          'sweeping at the initial delay as if none were recorded',
      );
      return false;
    }
    this.watermarkRowExists = Boolean(row);
    if (!row) return false;
    const at = Date.parse(String(row.last_swept_at ?? ''));
    const age = this.now() - at;
    if (!Number.isFinite(at) || age < 0 || age >= intervalMs) return false;
    this.opts.logger.debug?.(
      `[lifecycle] the last sweep completed ${Math.round(age / 1000)}s ago, inside the interval; ` +
        'the first sweep runs on the interval',
    );
    return true;
  }

  /**
   * [#29918] Record `at` as the last completed sweep. `exists` says whether
   * the row is there; `undefined` asks the store once, then remembers.
   *
   * A write that fails is a functional degradation, not a durability one:
   * the rows the sweep reaped are reaped, and the only cost is that the next
   * boot sweeps again because the watermark is older than it should be. So
   * it is logged at `warn` the first time and at `debug` after, never thrown.
   */
  private async writeWatermark(
    engine: WatermarkEngine | undefined,
    at: string,
    exists: boolean | undefined = this.watermarkRowExists,
  ): Promise<void> {
    if (!engine) return;
    try {
      let present = exists;
      if (present === undefined) {
        const row = await engine.findOne(LIFECYCLE_STATE_OBJECT, {
          where: { id: LIFECYCLE_STATE_ROW_ID },
          context: { ...SYSTEM_CTX },
        });
        present = Boolean(row);
      }
      // Only the clock's own columns: the audit family (`created_at`,
      // `updated_at`) is the engine's to stamp on its write path.
      const row = { id: LIFECYCLE_STATE_ROW_ID, last_swept_at: at };
      if (present) {
        await engine.update(LIFECYCLE_STATE_OBJECT, row, { context: { ...SYSTEM_CTX } });
      } else {
        await engine.insert(LIFECYCLE_STATE_OBJECT, row, { context: { ...SYSTEM_CTX } });
      }
      this.watermarkRowExists = true;
    } catch (err) {
      // The row's presence is no longer known: the next write asks again.
      this.watermarkRowExists = undefined;
      const msg =
        `[lifecycle] the sweep watermark could not be written (${(err as Error)?.message ?? err}); ` +
        'nothing was lost, but the next boot sweeps again at the initial delay';
      if (this.watermarkWriteWarned) {
        this.opts.logger.debug?.(msg);
      } else {
        this.watermarkWriteWarned = true;
        this.opts.logger.warn(msg);
      }
    }
  }

  /**
   * [#29918] Whether the scheduled first sweep runs at the initial delay.
   *
   * Not when this process created the datastore from empty
   * ({@link LifecycleEngineLike.wasDatastoreCreatedFromEmpty}). Every row in
   * such a store was written by this process, so none is older than the
   * initial delay, and no declared window is that short: the duration grammar's
   * smallest unit is an hour ({@link parseLifecycleDuration}). The sweep would
   * read every declared object, the governance settings and every lookup the
   * reference audit walks, and find nothing to do. On a hosted tenant kernel
   * that was 130 statements in the first minute of every first boot. The first
   * sweep then runs on the interval, so deferring it costs at most one interval
   * of overstay, which the hourly cadence already allows any row.
   *
   * Asked here, at the initial delay, and nowhere else. Schema sync has run by
   * now, so the answer is final. Only the SCHEDULER asks it: a direct
   * {@link sweep} call (the dogfood growth gate, `db:clean`-style tooling, a
   * test) always sweeps. The reference audit is a leg of that same sweep, so
   * it is deferred with it.
   *
   * An engine that cannot answer, or whose answer throws, is not fresh. That
   * keeps the sweep at the initial delay, as before this method existed.
   */
  private firstSweepDueAtInitialDelay(): boolean {
    let fresh = false;
    try {
      fresh = this.opts.getEngine()?.wasDatastoreCreatedFromEmpty?.() === true;
    } catch {
      fresh = false;
    }
    if (fresh) {
      this.opts.logger.debug?.(
        '[lifecycle] this process created the datastore from empty; the first sweep runs one interval later',
      );
    }
    return !fresh;
  }

  /**
   * Disarm the schedule AND call off the work.
   *
   * [#4747] Clearing the timers is only half of it: the sweep is async, so one
   * already in flight would otherwise keep reading and deleting through an
   * engine whose datasource the host is closing underneath it — the reads fail
   * as `Unable to acquire a connection` and the audit files the objects it
   * could not read as findings, on every single healthy run.
   *
   * So `stop()` raises the abort bit the running sweep captured, and the sweep
   * checks it at each leg boundary. That makes teardown a fact the work can
   * see, rather than a race it loses. Synchronous by contract (the kernel's
   * `destroy()` awaits the caller, not this) — it does not wait for the sweep
   * to unwind, it only guarantees no FURTHER work is issued.
   */
  stop(): void {
    if (this.initialTimer) clearTimeout(this.initialTimer);
    if (this.timer) clearInterval(this.timer);
    this.initialTimer = undefined;
    this.timer = undefined;
    this.abort.aborted = true;
  }

  /**
   * Register a {@link LifecycleReapGuard} for one object. From then on the
   * Reaper never blind-deletes that object's rows: candidates are fetched,
   * each guard confirms (after external cleanup) or vetoes each row, and only
   * confirmed ids are deleted.
   *
   * [#5535] **Several guards may govern one object, and they COMPOSE by
   * intersection** — an id is deleted only if every registered guard confirmed
   * it; a single veto keeps the row for the next sweep to retry. Registering
   * does not replace: the previous registrar keeps its say.
   *
   * The alternative — one slot, last registration wins — was how this started,
   * and it is unsafe for exactly the reason the guard seam exists. A guard's
   * contract is "external cleanup first, then confirm", so `sys_file`'s guard
   * reclaims storage bytes before it confirms, and the row is the only pointer
   * to those bytes. A second registrar (ADR-0057 §3.3 explicitly invites one —
   * a domain callback such as de-indexing a derived index by id) would have
   * displaced that byte reclaim wholesale: rows deleted, bytes leaked, not one
   * line of log to say so, and nothing the newcomer could have read to notice
   * (#5535). Intersection is the composition the "confirm before delete"
   * contract already implies, and it is what {@link registerRetentionFloor}
   * does one policy over (there: the strictest window wins).
   *
   * Two consequences worth knowing when writing a guard:
   *
   * - Guards run in registration order, but a guard is only ever asked about
   *   rows the guards before it have already confirmed. That is deliberate:
   *   being asked implies "everyone so far agrees this row can go", so a guard
   *   never performs irreversible cleanup for a row another guard is about to
   *   keep. The delete set itself does not depend on the order.
   * - A guard that throws aborts the object's reap with nothing deleted
   *   (unchanged: an erroring guard must never fail open into deletion), so
   *   cleanup already done by an earlier guard in that batch is retried next
   *   sweep rather than paid out in a delete.
   *
   * Registering the identical function twice is a no-op — re-run wiring, not a
   * second opinion: intersecting a guard's verdict with itself changes no
   * outcome, while calling it twice would run its external cleanup twice.
   */
  registerReapGuard(object: string, guard: LifecycleReapGuard): void {
    const guards = this.reapGuards.get(object);
    if (!guards) {
      this.reapGuards.set(object, [guard]);
      return;
    }
    if (!guards.includes(guard)) guards.push(guard);
  }

  /**
   * [ADR-0154 D8] Register the expiry every object declaring `lifecycle.seal`
   * in packaged metadata expires through (an object created at runtime keeps
   * the row-cutoff sweep, {@link expiresSealed}). One slot: the sealer's owner registers it, and a later
   * registration replaces it (a re-initialised plugin). Answers the
   * unregistration, which clears the slot only while it still holds this one.
   *
   * Until one is registered, a sealed object's expiring rows are KEPT: the
   * sweep never deletes a sealed row by its own cutoff (see {@link sweepSealed}).
   */
  registerExpiryPrefix(expiry: LifecycleExpiryPrefix): () => void {
    if (!expiry || typeof expiry.plan !== 'function') {
      throw new Error('[lifecycle] registerExpiryPrefix requires an object with a plan(request) method');
    }
    this.sealedExpiry = expiry;
    this.sealedSaid.clear();
    return () => {
      if (this.sealedExpiry === expiry) this.sealedExpiry = undefined;
    };
  }

  /** Say a standing sealed-object state once, at `warn`; a changed one speaks again. */
  private saySealedOnce(cause: string, message: string): void {
    if (this.sealedSaid.has(cause)) return;
    this.sealedSaid.add(cause);
    this.opts.logger.warn(message);
  }

  /** Snapshot of the guards governing `object`, in registration order — a copy,
   * so a registration mid-sweep cannot change the set a reap in flight is
   * consulting. */
  private reapGuardsFor(object: string): LifecycleReapGuard[] {
    return [...(this.reapGuards.get(object) ?? [])];
  }

  /**
   * [#5195] Register a {@link LifecycleRetentionFloor} for one object.
   *
   * From then on a settings override (global **or** tenant-scoped) that would
   * shorten that object's window below the floor is REJECTED — the declared
   * window stands — and the rejection is reported at `error` naming the
   * registrar, the consequence and the fix.
   *
   * Rejected rather than clamped to the floor, deliberately. Clamping would
   * enforce a third number that appears in neither the object's declaration nor
   * the operator's settings, so nobody reading either surface could predict when
   * rows actually disappear — and it would move whenever an unrelated package
   * changed its floor. Rejection has exactly one fallback, the declaration,
   * which is already the contract everywhere else in this file (an unparseable
   * override resolves the same way: "never fail open into no bound at all").
   * The operator's intent is not silently half-honoured; it is refused, loudly,
   * with the two settings that would make it legal.
   *
   * Registering a floor is a wiring act, so a malformed one throws here rather
   * than degrading into an unactionable log line at 3am.
   */
  registerRetentionFloor(object: string, floor: LifecycleRetentionFloor): void {
    if (!object) throw new Error('[lifecycle] registerRetentionFloor requires an object name');
    if (floor?.policy !== 'retention' && floor?.policy !== 'ttl') {
      throw new Error(
        `[lifecycle] retention floor for ${object} must declare policy 'retention' or 'ttl' (got ${JSON.stringify(floor?.policy)})`,
      );
    }
    if (!Number.isFinite(floor.minWindowMs) || floor.minWindowMs <= 0) {
      throw new Error(
        `[lifecycle] retention floor for ${object} needs a positive finite minWindowMs (got ${String(floor.minWindowMs)})`,
      );
    }
    if (!floor.declaredBy || !floor.consequence || !floor.remedy) {
      throw new Error(
        `[lifecycle] retention floor for ${object} must name declaredBy, consequence and remedy — `
        + 'the rejection it produces is read by an operator who knows none of the three.',
      );
    }
    this.retentionFloors.set(`${object}::${floor.policy}::${floor.declaredBy}`, { ...floor, object });
  }

  /** The strictest floor registered for (object, policy) — every registrar's
   * floor has to hold, so the largest one governs. */
  private floorFor(
    object: string,
    policy: 'retention' | 'ttl',
  ): (LifecycleRetentionFloor & { object: string }) | undefined {
    let strictest: (LifecycleRetentionFloor & { object: string }) | undefined;
    for (const floor of this.retentionFloors.values()) {
      if (floor.object !== object || floor.policy !== policy) continue;
      if (!strictest || floor.minWindowMs > strictest.minWindowMs) strictest = floor;
    }
    return strictest;
  }

  /**
   * Apply every declared lifecycle policy once. Safe to call directly (the
   * dogfood growth gate and `db:clean`-style tooling do); re-entrant calls
   * while a sweep is running resolve to an empty report.
   */
  async sweep(): Promise<LifecycleSweepReport> {
    const report: LifecycleSweepReport = {
      at: new Date(this.now()).toISOString(),
      swept: [],
      skipped: [],
      errors: [],
      reclaimed: [],
      alerts: [],
      floorViolations: [],
    };
    if (this.sweeping || !this.enabled) return report;
    // [#4747] Torn down ⇒ there is no engine to sweep through, whatever the
    // timer that woke us thinks. A one-shot host (`os migrate`) disconnects its
    // datasource on the way out; work started after that reads a closed pool.
    if (this.stopped) return report;
    const engine = this.opts.getEngine();
    if (!engine || typeof engine.delete !== 'function' || !engine.registry) {
      this.opts.logger.debug?.('[lifecycle] no data engine available; sweep skipped');
      return report;
    }

    this.sweeping = true;
    try {
      const declared = (typeof engine.registry.getAllStorageObjects === 'function'
        ? engine.registry.getAllStorageObjects()
        : engine.registry.getAllObjects())
        .filter((o) => o?.lifecycle && o.lifecycle.class !== 'record');

      // Governance snapshot (P4): settings-driven overrides / quotas.
      //
      // [#12853] A snapshot that could not be READ aborts the sweep here,
      // before a single policy is applied. `loadGovernance` throws only when
      // the `sys_organization` scan failed for a non-benign reason, and every
      // window this sweep would use is downstream of that scan — so carrying on
      // means reaping every tenant against the global window while believing it
      // was the configured one. Deferring costs a sweep; the rows are still
      // there for the next one.
      //
      // Reported and logged rather than rethrown, deliberately. `sweep()`'s
      // declared contract is that it never throws (`LifecycleSweepReport.errors`
      // is its failure channel) and the scheduler enters it as
      // `void this.sweep()`, where a rejection is unhandled — the same
      // objection #8906 recorded when it declined to rethrow from
      // `checkGovernance` one method below. One `errors` entry per declared
      // object, because that field means "a lifecycle policy did not get
      // applied" and here none of them did.
      try {
        this.governance = await this.loadGovernance(engine, declared);
      } catch (error) {
        const msg = (error as Error)?.message ?? String(error);
        for (const obj of declared) {
          report.errors.push({
            object: obj.name,
            error:
              `governance snapshot could not be loaded (${msg}) — sweep aborted before any policy ` +
              `was applied, so no rows were reaped for this object`,
          });
        }
        this.opts.logger.warn(
          `[lifecycle] governance snapshot could not be loaded (${msg}); sweep aborted before any ` +
            'policy was applied — no rows were reaped, and the next scheduled sweep retries',
        );
        return report;
      }
      if (!this.governance.enabled) {
        this.opts.logger.debug?.('[lifecycle] disabled via settings; sweep skipped');
        return report;
      }

      // Drivers that should reclaim space after this sweep (deduped by
      // instance — several objects usually share one datasource).
      const reclaimable = new Set<ReclaimCapableDriver>();

      for (const obj of declared) {
        // [#4747] Leg boundary: stop() during the sweep ends it here rather
        // than pushing more deletes at a datasource that is being closed.
        if (this.stopped) return report;
        const lc = obj.lifecycle as Lifecycle;
        try {
          const outcomes = await this.reapObject(engine, obj, lc, report);
          const deletedSomething = outcomes.some((n) => n === undefined || n > 0);
          if (deletedSomething && lc.reclaim !== false) {
            const driver = engine.getDriverForObject(obj.name) as ReclaimCapableDriver | undefined;
            if (driver && typeof driver.reclaimSpace === 'function') reclaimable.add(driver);
          }
        } catch (err) {
          // [#21345] A reap leg reaches drivers DIRECTLY, never through an
          // engine door: the Archiver's hot read, cold schema sync, cold
          // upsert of each row, hot bulk delete and cold prune, and the
          // Rotator's shard rotation. A driver fault there never met the
          // boundary cut the engine applies (#21274), and a cold write's
          // fault carries the archived row's values in its statement. So the
          // fault is cut here, by that same helper, before it is reported or
          // logged. Faults from the engine doors this loop also uses arrive
          // already cut, and the helper hands those back unchanged.
          const fault = redactPropagatedDriverFault(err);
          const msg = (fault as Error)?.message ?? String(fault);
          report.errors.push({ object: obj.name, error: msg });
          this.opts.logger.warn(`[lifecycle] sweep of ${obj.name} failed (${msg})`);
        }
      }

      for (const driver of reclaimable) {
        // [#4747] Leg boundary, after the object loop — space reclaim is the
        // last thing `sweep()` issues at the data plane, and the one the
        // per-object check above cannot reach. That check sits at the TOP of the
        // object loop, so a teardown landing inside the LAST declared object's
        // reap never meets it again: `batchedReap` breaks BECAUSE it read
        // `aborted === true`, the object loop then ends normally rather than
        // through the check, and control arrives here. Sending a VACUUM-class
        // operation to a datasource the host is closing is therefore not a race
        // teardown lost — it is work issued by code that had already been told
        // the engine is going away.
        //
        // Deferring costs nothing. Reclaim is pure housekeeping, not half of a
        // pair: it deletes no row, and skipping it leaves nothing inconsistent —
        // only pages unreturned, which the next sweep reclaims after re-deriving
        // the same `reclaimable` set from the same deletes. Checking per driver
        // rather than once before the loop also covers teardown landing inside
        // one driver's reclaim: the datasources still queued are spared instead
        // of being asked in turn.
        if (this.abort.aborted) break;
        try {
          await driver.reclaimSpace!();
          report.reclaimed.push(driver.name ?? 'default');
        } catch (err) {
          this.opts.logger.warn(
            `[lifecycle] space reclaim on datasource '${driver.name ?? 'default'}' failed (${(err as Error)?.message ?? err})`,
          );
        }
      }

      // Governance (P4): quotas + growth alerts — observe-and-alert only,
      // never a delete beyond the declared policy.
      await this.checkGovernance(engine, declared, report);

      // [#4551] Referential-integrity audit — READ-ONLY, and the only leg of
      // this sweep that writes nothing at all.
      //
      // It rides this clock for one reason: an operator must not have to know
      // the finding exists in order to go looking for it (the same argument
      // that put #4469's stranded-request inspection on the approvals SLA
      // clock). Its subject is unrelated to retention, and that is fine — a
      // clock is scheduling, not scope.
      //
      // Failure is isolated like every other leg: an audit that cannot run must
      // never cost a sweep its reaping.
      const audited = await this.auditReferences(engine, report);

      // [#29918] Advance the watermark only for a sweep that COMPLETED: no
      // policy error, the audit leg ran, and no teardown cut it short. A
      // failed or partial sweep leaves the last good time in place, so the
      // next boot sweeps. Stamped with the sweep's start: the cutoffs were
      // taken from it.
      if (audited && report.errors.length === 0 && !this.stopped) {
        await this.writeWatermark(this.watermarkEngine(engine), report.at);
      }

      if (report.swept.length > 0 || report.errors.length > 0 || report.alerts.length > 0) {
        // ADR-0057 §3.3: cleanup must not re-feed the tables it drains — one
        // aggregate log line per sweep is the entire trace it leaves.
        const total = report.swept.reduce((sum, e) => sum + (e.deleted ?? 0), 0);
        this.opts.logger.info(
          `[lifecycle] sweep: ${report.swept.length} policy(ies) applied, ~${total} rows reaped, ` +
            `${report.reclaimed.length} datasource(s) reclaimed, ${report.errors.length} error(s), ` +
            `${report.alerts.length} alert(s)` +
            (report.floorViolations.length > 0
              ? `, ${report.floorViolations.length} window(s) overruled by a registered retention floor`
              : ''),
        );
      }
      return report;
    } finally {
      this.sweeping = false;
    }
  }

  /**
   * [#4551] Run the read-only dangling-reference audit as one leg of the sweep.
   *
   * Deliberately contributes NOTHING to `report.errors` on failure: those
   * entries mean "a lifecycle policy did not get applied", and an audit that
   * could not run has applied no policy either way. It logs instead, and its
   * own report already carries `unreadableObjects` / `undetermined` so a
   * partial run is never mistaken for a clean one.
   *
   * [#29918] Answers whether the leg is complete — `true` when it ran, or was
   * never meant to (switched off, or an engine without the audit) — so a sweep
   * whose audit threw or was cut short does not advance the watermark.
   */
  private async auditReferences(
    engine: LifecycleEngineLike,
    report: LifecycleSweepReport,
  ): Promise<boolean> {
    const cfg = this.opts.referenceAudit;
    if (cfg?.enabled === false) return true;
    if (typeof engine.inspectDanglingReferences !== 'function') return true;
    // [#4747] Not a config switch keyed on "is this a one-shot process" — the
    // audit stays wired on every host, exactly as #4551 intends. What it gets
    // is the teardown bit: it reads while the engine is live and stops when the
    // engine is going away, so `unreadableObjects` keeps meaning "the
    // datasource refused" and nothing else.
    if (this.stopped) return false;
    try {
      const { enabled: _enabled, ...auditOptions } = cfg ?? {};
      report.danglingReferences = await engine.inspectDanglingReferences({
        ...auditOptions,
        signal: this.abort,
      });
      return true;
    } catch (err) {
      this.opts.logger.warn(
        `[lifecycle] reference audit failed (${(err as Error)?.message ?? err})`,
      );
      return false;
    }
  }

  /** Resolve the `lifecycle` settings namespace into a per-sweep snapshot.
   * Every SETTINGS read is best-effort: no settings service / unregistered
   * namespace ⇒ declared policies apply unmodified.
   *
   * [#12853] The tenant scan is not. A `sys_organization` read that FAILED
   * throws out of here, because an empty `tenantOverrides` is the same value
   * as "this deployment has no tenant overrides" and the caller acts on the
   * difference by DELETING rows. See the catch below.
   *
   * [#21597] The scan asks the registry before it reads. An unregistered
   * `sys_organization` is never read, and answers "no tenant overrides". */
  /**
   * [#31241] The value of one map-valued `lifecycle` setting
   * (`retention_overrides`, `quotas`, `quota_defaults`) as the map this service
   * indexes, or `undefined` for "nothing configured".
   *
   * These keys are `map` specifiers (#30208; `json` specifiers before it),
   * which persist an object (ADR-0007). Until #31241, when they were still
   * `json`, the console's `json` field sent the textarea's TEXT and the settings
   * save door stored it, so a deployment that saved this page holds a JSON
   * string where the map belongs; indexing that string reads every override and
   * quota as absent, with nothing logged. The save door refuses a string now,
   * but rows already stored are not re-judged, so this reader repairs them in
   * place rather than through a migration, split by what the key drives:
   *
   *  - `quotas` / `quota_defaults` only ALERT. A string that parses to a plain
   *    object IS the map its author typed, and it is applied, with one `warn`
   *    per stored value naming the key and the one-step fix (save the page
   *    again). The worst an old value does is raise an alert.
   *  - `retention_overrides` drives the reaper and the archiver, which DELETE.
   *    A window nobody has seen enforced, possibly for years, must not start
   *    deleting rows on the first sweep after an upgrade, so its text is NOT
   *    applied: the declared windows stay in force, and one `error` per stored
   *    value names the key and the fix. Saving the Data Lifecycle page is that
   *    fix: the page shows the stored text and sends it as an object, so the
   *    administrator's save is the explicit consent the old value never had
   *    ({@link LEGACY_TEXT_NOT_APPLIED_KEYS}).
   *
   * Anything else that is not a plain object (text that does not parse, a
   * scalar, an array) cannot be applied. That was already the outcome; what
   * changes is that it is now said, once, at `error`: the setting looks saved
   * from the outside while the platform enforces the declared windows instead.
   */
  private governanceMap(key: string, value: unknown, tenantId?: string): unknown {
    if (value === null || typeof value === 'undefined') return undefined;
    if (isPlainRecord(value)) return value;
    const where = tenantId ? `organization ${tenantId}'s ` : '';
    const said = `${key}|${tenantId ?? ''}|${typeof value === 'string' ? value : typeof value}`;
    const first = !this.governanceMapSaid.has(said);
    if (first) this.governanceMapSaid.add(said);
    if (typeof value === 'string') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(value);
      } catch {
        parsed = undefined;
      }
      if (isPlainRecord(parsed) && LEGACY_TEXT_NOT_APPLIED_KEYS.has(key)) {
        if (first) {
          const message =
            `[lifecycle] ${where}lifecycle.${key} is stored as JSON text, not an object ` +
            '(saved by a console that sent the text), so it is NOT applied: the declared retention windows ' +
            'stay in force, and no row is reaped or archived on its windows. To apply it, open ' +
            'Setup → Data Lifecycle, check the value and save the page once; it is then stored as an object.';
          if (this.opts.logger.error) this.opts.logger.error(message);
          else this.opts.logger.warn(message);
        }
        return undefined;
      }
      if (isPlainRecord(parsed)) {
        if (first) {
          this.opts.logger.warn(
            `[lifecycle] ${where}lifecycle.${key} is stored as JSON text, not an object ` +
              '(saved by a console that sent the text). It is read as the object it holds and applied. ' +
              'Save the Data Lifecycle settings page again to store it as an object.',
          );
        }
        return parsed;
      }
    }
    if (first) {
      const shape =
        typeof value === 'string'
          ? `a string of ${value.length} characters that is not a JSON object`
          : Array.isArray(value)
            ? 'an array'
            : `a ${typeof value}`;
      const message =
        `[lifecycle] ${where}lifecycle.${key} is not an object (${shape}), ` +
        'so none of it applies: the declared lifecycle windows and no quotas are enforced instead. ' +
        'Set it again on the Data Lifecycle settings page.';
      if (this.opts.logger.error) this.opts.logger.error(message);
      else this.opts.logger.warn(message);
    }
    return undefined;
  }

  private async loadGovernance(
    engine: LifecycleEngineLike,
    declared: LifecycleObjectLike[],
  ): Promise<GovernanceSnapshot> {
    const settings = this.opts.getSettings?.();
    if (!settings || typeof settings.get !== 'function') return DEFAULT_GOVERNANCE;

    const read = async <T>(key: string, fallback: T, ctx?: Record<string, unknown>): Promise<{ value: T; source?: string }> => {
      try {
        const r = await settings.get('lifecycle', key, ctx);
        const value = GOVERNANCE_MAP_KEYS.has(key)
          ? this.governanceMap(key, r?.value, r?.source === 'tenant' ? (ctx?.tenantId as string | undefined) : undefined)
          : r?.value;
        return { value: (value ?? fallback) as T, source: r?.source };
      } catch {
        return { value: fallback };
      }
    };

    const snapshot: GovernanceSnapshot = {
      enabled: (await read<boolean>('enabled', true)).value !== false,
      overrides: (await read<Record<string, { maxAge?: string; expireAfter?: string }>>('retention_overrides', {})).value ?? {},
      tenantOverrides: new Map(),
      quotas: (await read<Record<string, number>>('quotas', {})).value ?? {},
      quotaDefaults: (await read<Record<string, number>>('quota_defaults', {})).value ?? {},
      growthAlertRows: Number((await read<number>('growth_alert_rows', 0)).value) || 0,
    };

    // Tenant-level windows (ADR-0057 §3.2): only overrides genuinely stored
    // at TENANT scope count — inherited global values would otherwise turn
    // every tenant into a "tenant override" and break the global pass.
    //
    // [#21597] Registry first, the shape `ObjectQL.probeInstallOrganizations`
    // takes on the same question. Since commit eb9ef791bd the engine's
    // in-process verbs refuse a name the registry does not resolve with
    // `OBJECT_NOT_FOUND`, before any driver is asked. So in a composition that
    // registers no `sys_organization` (a lean embedding) the read below cannot
    // reach a table at all, and its refusal is not the missing-table cause the
    // catch accepts: every sweep used to abort on it. That composition has no
    // organization object, so it has no tenant to hold an override, and "no
    // tenant overrides" is the truth: the single-tenant answer, given here
    // without reading. The question is the registry's own `getObject`, the
    // same one the refusal asks, never a list of names. A registry that cannot
    // be asked (a double without `getObject`) reads as before.
    const organizationUnregistered =
      typeof engine.registry.getObject === 'function' && !engine.registry.getObject('sys_organization');
    if (typeof engine.find === 'function' && declared.length > 0 && !organizationUnregistered) {
      try {
        const orgs = await engine.find('sys_organization', {
          limit: TENANT_SCAN_LIMIT,
          context: { ...SYSTEM_CTX },
        });
        for (const org of orgs ?? []) {
          const tenantId = org?.id as string | undefined;
          if (!tenantId) continue;
          const r = await read<Record<string, { maxAge?: string; expireAfter?: string }>>(
            'retention_overrides',
            {},
            { tenantId },
          );
          if (r.source !== 'tenant') continue;
          for (const [objectName, windows] of Object.entries(r.value ?? {})) {
            if (!windows || typeof windows !== 'object') continue;
            const list = snapshot.tenantOverrides.get(objectName) ?? [];
            list.push({ tenantId, maxAge: windows.maxAge, expireAfter: windows.expireAfter });
            snapshot.tenantOverrides.set(objectName, list);
          }
        }
      } catch (error) {
        // [#12853] Discriminate by error TYPE. `snapshot.tenantOverrides` is
        // the ADR-0057 §3.2 per-tenant retention/expiry window set, and an
        // EMPTY map is not a neutral value: `reap()` and `archiveObject()` read
        // it as "this deployment has tuned no tenant", fall every tenant back
        // to the global window, and DELETE on it. That window is wrong in both
        // directions — a tenant configured to retain LONGER has its rows
        // expired early, and one configured to retain shorter keeps them.
        //
        // The bare `catch {}` this replaces answered every cause that way, and
        // nothing reported it: `GovernanceSnapshot` carries no field saying the
        // tenant pass did not complete, and the catch logged nothing. So a
        // connection drop, a timeout, a permission refusal or a driver fault
        // produced a deletion executed on knowingly incomplete evidence, by an
        // executor that did not know it was incomplete. ADR-0110 D3's shape,
        // with a delete on the wrong side of it.
        //
        // Benign, and the only one — precisely the cause the swallowed comment
        // already named: no `sys_organization` at all (a single-tenant kernel),
        // i.e. its TABLE was never provisioned. It can hold no organization, so
        // "no tenant overrides" IS the truth and the global window is the right
        // window for everyone. Asked through the shared `isMissingTableError`
        // predicate (`@objectstack/metadata/errors`) — the same call
        // `checkGovernance` makes below — never a hand-rolled message test.
        //
        // Everything else propagates to `sweep()`, which aborts the sweep
        // before applying any policy. For a DELETION action, "do not act on
        // incomplete evidence" is the correct failure direction: a log cannot
        // bring back a reaped row, and the rows this defers are still there for
        // the next sweep to reap once the read succeeds.
        //
        // [#21597] That includes an `OBJECT_NOT_FOUND`. The unregistered case
        // never reaches this catch (the registry was asked above), so a
        // refusal here names some other object (a hook's nested read, say) or
        // contradicts the registry's own answer. Neither is evidence that no
        // tenant exists, and neither is read as absence.
        if (!isMissingTableError(error, 'sys_organization')) throw error;
      }
    }

    return snapshot;
  }

  /** Quota + growth checks (P4). Alerts only — an operator decides. */
  private async checkGovernance(
    engine: LifecycleEngineLike,
    declared: LifecycleObjectLike[],
    report: LifecycleSweepReport,
  ): Promise<void> {
    const gov = this.governance;
    const nextCounts = new Map<string, number>();
    for (const obj of declared) {
      const driver = engine.getDriverForObject(obj.name) as CountCapableDriver | undefined;
      if (!driver || typeof driver.count !== 'function') continue;
      let rowCount: number;
      try {
        rowCount = await driver.count(obj.name);
      } catch (error) {
        // [#8906] A row-count probe that FAILED is not an object with nothing
        // to say. The bare `catch { continue }` this replaces made the two
        // indistinguishable, and the damage outlived the sweep it happened in:
        // the object is skipped for `quota-exceeded` AND for `growth` alerting
        // this sweep, and — because `nextCounts` is what becomes
        // `this.lastCounts` below — it is also dropped from the BASELINE, so
        // the next sweep has no `last` to diff against and cannot alert on
        // growth either. A driver outage read exactly like a quiet, healthy
        // object, twice over, with nothing logged and nothing in the report.
        //
        // Benign: the object is registered but its TABLE was never provisioned
        // (schema sync not run yet). It holds no rows, so there is no quota to
        // breach and no growth to measure — skipping it IS the truth. Asked
        // through the shared `isMissingTableError` predicate
        // (`@objectstack/metadata/errors`), never a hand-rolled code test, so
        // one vocabulary of "benign driver error" serves every seam that needs
        // one. It stays out of `nextCounts` deliberately: seeding a 0 baseline
        // for a table that does not exist would fire a phantom `growth` alert
        // on the first sweep after the table is provisioned and seeded.
        //
        // Everything else (connection drop, timeout, permission denial, a
        // dialect error) means the rows may well exist and simply were not
        // counted — the maintainer's 2026-08-15 disposition for this family:
        // unprovisioned is truthful emptiness, everything else must surface.
        //
        // It surfaces through the channels that already exist — no new report
        // field and no new error code. `report.errors` is this sweep's declared
        // per-object failure channel (the object loop in `sweep()` fills it the
        // same way) and the sweep's summary line already counts it; the `warn`
        // matches that loop's level, because the consequence is reduced
        // ALERTING, not a write that claimed to persist and did not
        // (AGENTS.md "Degradation log levels"). Both messages name the baseline
        // loss, since that is the half an operator cannot infer from a report
        // that is otherwise identical to a healthy one.
        //
        // Rethrowing — the shape #8895 took at the `cascadeDeleteRelations`
        // probe — is deliberately NOT the shape here, and not for uniformity's
        // sake: there, the caller is a `delete()` that must fail. Here the only
        // caller is `sweep()`, whose scheduler entry point is `void this.sweep()`
        // — a throw would land as an unhandled rejection, abandon governance for
        // every object still queued behind this one, skip `this.lastCounts =
        // nextCounts` entirely (losing EVERY object's baseline, not just this
        // one's), and break the documented invariant that a sweep failure is
        // isolated and never thrown into the scheduler. That is strictly more
        // damage than the defect being repaired.
        if (isMissingTableError(error, obj.name)) continue;
        const msg = (error as Error)?.message ?? String(error);
        report.errors.push({
          object: obj.name,
          error:
            `governance row-count probe failed (${msg}) — quota and growth alerting skipped ` +
            `for this object this sweep, and its growth baseline for the next sweep is lost`,
        });
        this.opts.logger.warn(
          `[lifecycle] governance row-count probe on ${obj.name} failed (${msg}); ` +
            'quota/growth alerting skipped this sweep and the next sweep has no growth baseline for it',
        );
        continue;
      }
      nextCounts.set(obj.name, rowCount);

      const quota = gov.quotas[obj.name] ?? gov.quotaDefaults[obj.lifecycle!.class];
      if (typeof quota === 'number' && quota > 0 && rowCount > quota) {
        this.alert(report, { type: 'quota-exceeded', object: obj.name, rowCount, quota });
      }

      const last = this.lastCounts.get(obj.name);
      if (gov.growthAlertRows > 0 && last !== undefined && rowCount - last > gov.growthAlertRows) {
        this.alert(report, { type: 'growth', object: obj.name, rowCount, delta: rowCount - last });
      }
    }
    this.lastCounts = nextCounts;
  }

  private alert(report: LifecycleSweepReport, alert: LifecycleGovernanceAlert): void {
    report.alerts.push(alert);
    if (this.opts.onAlert) {
      try {
        this.opts.onAlert(alert);
      } catch {
        /* alert sinks must never break the sweep */
      }
    } else {
      this.opts.logger.warn(
        `[lifecycle] governance alert: ${alert.type} on ${alert.object} ` +
          `(rows=${alert.rowCount}${alert.quota != null ? `, quota=${alert.quota}` : ''}${alert.delta != null ? `, delta=+${alert.delta}` : ''})`,
      );
    }
  }

  /** Apply the policies declared on one object (Rotator first, then the
   * Reaper). Returns per-policy outcomes so the caller can decide on
   * reclaim: numbers are deleted-row counts; `undefined` means "work was
   * done but the driver reports no count" (also used for dropped shards). */
  private async reapObject(
    engine: LifecycleEngineLike,
    obj: LifecycleObjectLike,
    lc: Lifecycle,
    report: LifecycleSweepReport,
  ): Promise<Array<number | undefined>> {
    const object = obj.name;

    // Safety rule: declared `archive` means retain → archive → delete. Hot
    // deletion happens ONLY for rows the Archiver has copied to the cold
    // store; when the archive datasource isn't registered, rows are retained
    // (never dropped unarchived) and the object is reported as skipped.
    //
    // [commit 530c1df65] This return is not a policy DROP. A lifecycle may declare `ttl`
    // beside `archive` — that pair parses — and until this card the ttl branch
    // below was simply unreachable for it, so the declared per-row expiry never
    // ran anywhere. {@link archiveObject} now applies that window itself (see
    // its `dueField` note), so the hand-off carries the policy instead of
    // discarding it.
    if (lc.archive) {
      return this.archiveObject(engine, obj, lc, report);
    }
    // [ADR-0154 D8] A sealed object expires by whole checkpoints, never by a row cutoff ({@link expiresSealed}).
    if (expiresSealed(engine, obj, lc)) return this.reapSealed(engine, obj, lc, report);

    const outcomes: Array<number | undefined> = [];
    // Governance overrides (P4): a configured window beats the declared one.
    const ov = this.governance.overrides[object] ?? {};

    if (lc.ttl) {
      const windowMs = this.effectiveWindowMs(
        ov.expireAfter,
        parseLifecycleDuration(lc.ttl.expireAfter),
        object,
        'ttl',
        'global',
        report,
      );
      // [commit 801296050] `ttl.onlyWhen` rides the same argument `retention.onlyWhen`
      // does below — one reap path, one scope spread (see `reap()`'s `scope`).
      outcomes.push(await this.reap(engine, obj, lc, 'ttl', lc.ttl.field, windowMs, report, lc.ttl.onlyWhen));
    }

    // Rotation (P2): physical time-sharding when the driver supports it —
    // the window bound comes from DROPping expired shards (O(1) reclaim).
    // Drivers without rotation fall through to an equivalent age-based reap,
    // so the declared bound holds on every dialect.
    let rotated = false;
    if (lc.storage?.strategy === 'rotation') {
      const driver = engine.getDriverForObject(object) as RotationCapableDriver | undefined;
      // [#4747] Leg boundary. `rotateShards` DROPs expired physical shards — the
      // most destructive single operation this service issues, and the one the
      // guards below it (strategy, driver capability) say nothing about. When
      // the object declares `ttl` as well, the reap above has already run, and
      // `batchedReap` may have broken BECAUSE it read `aborted === true`; it
      // returns straight to here. Dropping shards at a datasource the host is
      // closing is then a decision made with the answer in hand, not an await
      // that merely straddled teardown.
      //
      // Deferring costs nothing. Rotation is an O(1) reclaim of a bound the next
      // sweep re-derives from the same `storage.shards` × `unit` window and
      // applies to the same shards: skipping it drops nothing early and retains
      // nothing past its window by more than one sweep interval.
      //
      // The conjunct cannot divert the rotation-WITHOUT-`ttl` form into the
      // age-based fallback further down. That branch is `!lc.ttl`-gated, and
      // without `ttl` (and without `archive`, which returns earlier) nothing in
      // `reapObject` has awaited before this point — so the bit here is
      // structurally false in that form, not merely unobserved.
      if (
        !this.abort.aborted &&
        driver &&
        typeof driver.rotateShards === 'function' &&
        driver.supportsRotation !== false
      ) {
        const windowMs = lc.storage.shards * SHARD_UNIT_MS[lc.storage.unit];
        const res = await driver.rotateShards(obj, this.now());
        report.swept.push({
          object,
          class: lc.class,
          policy: 'rotation',
          cutoff: new Date(this.now() - windowMs).toISOString(),
          droppedShards: res.dropped.length,
        });
        // Dropped shards freed pages — signal the reclaim pass.
        outcomes.push(res.dropped.length > 0 ? undefined : 0);
        rotated = true;
      }
    }

    if (lc.retention) {
      // Runs even when rotation is active: rotation reclaims at SHARD
      // granularity, an explicit retention.maxAge trims to the day inside the
      // live shards — and immediately bounds a legacy table the Rotator just
      // adopted whole into its first shard.
      const windowMs = this.effectiveWindowMs(
        ov.maxAge,
        parseLifecycleDuration(lc.retention.maxAge),
        object,
        'retention',
        'global',
        report,
      );
      outcomes.push(
        await this.reap(engine, obj, lc, 'retention', 'created_at', windowMs, report, lc.retention.onlyWhen),
      );
    } else if (lc.storage?.strategy === 'rotation' && !rotated && !lc.ttl) {
      // Rotation declared but the driver can't shard physically: the shard
      // window IS the bound — enforce the same window with an age-based reap
      // so the declaration is never inert.
      const windowMs = this.effectiveWindowMs(
        ov.maxAge,
        lc.storage.shards * SHARD_UNIT_MS[lc.storage.unit],
        object,
        'retention',
        'global',
        report,
      );
      outcomes.push(await this.reap(engine, obj, lc, 'rotation-fallback', 'created_at', windowMs, report));
    }

    return outcomes;
  }

  /**
   * [ADR-0154 D8] The reap of a sealed object that declares no archive: each
   * declared window (`ttl` on `created_at`, `retention`) expires whole
   * checkpoints through {@link sweepSealed}. The spec refuses every other
   * policy beside `seal` (`onlyWhen`, a `ttl` on another field, rotation).
   *
   * A settings override of the window applies as on any object, through the
   * same floors, and the value applied is the one the amendment signs. A
   * tenant-scoped override travels as {@link LifecycleExpiryPrefixRequest.tenants},
   * with the column {@link tenantWindowsFor} partitions on: where that is the
   * chain column an organization's chain expires under its own window, any
   * other chain under the longest, and each chain's amendment signs the
   * window it expired under.
   */
  private async reapSealed(
    engine: LifecycleEngineLike,
    obj: LifecycleObjectLike,
    lc: Lifecycle,
    report: LifecycleSweepReport,
  ): Promise<Array<number | undefined>> {
    const object = obj.name;
    const ov = this.governance.overrides[object] ?? {};
    const legs: Array<{
      policy: LifecycleExpiryPrefixRequest['policy'];
      kind: 'ttl' | 'retention';
      key: 'expireAfter' | 'maxAge';
      declared: string;
    }> = [];
    if (lc.ttl) legs.push({ policy: 'ttl.expireAfter', kind: 'ttl', key: 'expireAfter', declared: lc.ttl.expireAfter });
    if (lc.retention) legs.push({ policy: 'retention.maxAge', kind: 'retention', key: 'maxAge', declared: lc.retention.maxAge });
    const outcomes: Array<number | undefined> = [];
    for (const leg of legs) {
      const override = ov[leg.key];
      const windowMs = this.effectiveWindowMs(override, parseLifecycleDuration(leg.declared), object, leg.kind, 'global', report);
      const policyValue = appliedLiteral(override, leg.declared, windowMs);
      // [#21918] The tenants that get a window of their own, as `reap()` decides them; each through the floors,
      // its fallback the resolved global window.
      const partition = this.tenantWindowsFor(obj, leg.key);
      const tenants = (partition?.windows ?? []).map((t) => {
        const tMs = this.effectiveWindowMs(t[leg.key], windowMs, object, leg.kind, `tenant:${t.tenantId}`, report);
        return {
          tenantId: t.tenantId,
          policyValue: appliedLiteral(t[leg.key], policyValue, tMs),
          cutoff: new Date(this.now() - tMs).toISOString(),
        };
      });
      outcomes.push(
        await this.sweepSealed(
          engine,
          obj,
          lc,
          {
            policy: leg.policy,
            policyValue,
            cutoffMs: this.now() - windowMs,
            ...(partition && tenants.length > 0 ? { tenants, tenantColumn: partition.column } : {}),
          },
          report,
          null,
        ),
      );
    }
    return outcomes;
  }

  /**
   * [ADR-0154 D8] One policy's expiry of a sealed object. The registered
   * {@link LifecycleExpiryPrefix} plans it and signs each chain's `expiry`
   * amendment first; then exactly the rows each run lists are deleted — from
   * `stores` (the hot store and the archive, by id) when the object archives,
   * else through the engine like any reap, its guards asked — and only then
   * is the run completed, which removes its checkpoints and seeds. A run whose
   * rows are not all gone (a guard kept one) is not completed: the next sweep
   * resumes it.
   *
   * No expiry registered ⇒ nothing is deleted, and that is said once.
   */
  private async sweepSealed(
    engine: LifecycleEngineLike,
    obj: LifecycleObjectLike,
    lc: Lifecycle,
    leg: {
      policy: LifecycleExpiryPrefixRequest['policy'];
      policyValue: string;
      cutoffMs: number;
      tenants?: LifecycleExpiryPrefixRequest['tenants'];
      tenantColumn?: string;
    },
    report: LifecycleSweepReport,
    stores: readonly ArchiveCapableDriver[] | null,
  ): Promise<number> {
    const object = obj.name;
    const cutoff = new Date(leg.cutoffMs).toISOString();
    const expiry = this.sealedExpiry;
    if (!expiry) {
      if (!report.skipped.some((s) => s.object === object && s.reason === 'seal-expiry-pending')) {
        report.skipped.push({ object, reason: 'seal-expiry-pending' });
      }
      this.saySealedOnce(
        `pending:${object}`,
        `[lifecycle] ${object} declares lifecycle.seal, but no sealed-object expiry is registered — the audit ` +
          `sealer does not run in this process — so its rows past ${leg.policy} ${leg.policyValue} are KEPT: a ` +
          'sealed row is never deleted by a row cutoff, which would read as missing in os audit verify. Fix: ' +
          'compose AuditPlugin with a crypto provider so its sealer runs, or remove lifecycle.seal.',
      );
      return 0;
    }
    // Asked before the plan, so no amendment is signed over rows a store could not then delete.
    if (stores?.some((store) => typeof store.bulkDelete !== 'function')) {
      report.skipped.push({ object, reason: 'seal-delete-unsupported' });
      this.saySealedOnce(
        `bulk-delete:${object}`,
        `[lifecycle] ${object} declares lifecycle.seal and archives, but a store it lives on has no bulkDelete, so ` +
          `its rows past ${leg.policy} ${leg.policyValue} are KEPT: a sealed row leaves only by id, from both stores.`,
      );
      return 0;
    }
    const runs = await expiry.plan({
      object,
      policy: leg.policy,
      policyValue: leg.policyValue,
      cutoff,
      ...(leg.tenants ? { tenants: leg.tenants, tenantColumn: leg.tenantColumn } : {}),
    });
    let deleted = 0;
    for (const run of runs) {
      // [#4747] Leg boundary: a run not yet begun is the next sweep's; its amendment is already signed and it resumes.
      if (this.abort.aborted) break;
      if (!(await this.deleteSealedRows(engine, object, run.rowIds, stores))) continue;
      await run.complete();
      deleted += run.rowIds.length;
    }
    report.swept.push({ object, class: lc.class, policy: 'expiry', cutoff, deleted });
    return deleted;
  }

  /**
   * [ADR-0154 D8] Delete exactly `ids` of a sealed object, in batches of
   * {@link REAP_BATCH_SIZE}. Answers whether every one is gone. With `stores`
   * (an archiving object) each batch is deleted by id on the hot store and on
   * the archive. Without, through the engine one row at a time, as
   * {@link batchedReap} deletes, each registered guard asked first; a batch a
   * guard does not confirm whole answers `false`.
   */
  private async deleteSealedRows(
    engine: LifecycleEngineLike,
    object: string,
    ids: readonly string[],
    stores: readonly ArchiveCapableDriver[] | null,
  ): Promise<boolean> {
    const guards = this.reapGuardsFor(object);
    for (let at = 0; at < ids.length; at += REAP_BATCH_SIZE) {
      const batch = ids.slice(at, at + REAP_BATCH_SIZE);
      if (stores) {
        for (const store of stores) await store.bulkDelete(object, batch);
        continue;
      }
      if (typeof engine.find !== 'function') {
        if (guards.length > 0) return false; // a guarded object is never blind-deleted
        await engine.delete(object, { where: { id: { $in: batch } }, multi: true, context: { ...SYSTEM_CTX }, ...expiredRowDelete(object, batch) });
        continue;
      }
      const rows = await engine.find(object, { where: { id: { $in: batch } }, limit: batch.length, context: { ...SYSTEM_CTX } });
      let confirmed = (rows ?? []).filter((row) => idKey(row?.id) !== undefined);
      for (const guard of guards) {
        const kept = new Set((await guard(object, confirmed)).map(idKey).filter((k): k is string => k !== undefined));
        confirmed = confirmed.filter((row) => kept.has(idKey(row.id)!));
      }
      for (const row of confirmed) {
        await engine.delete(object, { where: { id: row.id }, multi: true, context: { ...SYSTEM_CTX }, ...expiredRowDelete(object, [row.id]) });
      }
      if (confirmed.length < (rows ?? []).length) return false;
    }
    return true;
  }

  /**
   * A governance override window beats the declared one — unless it fails to
   * parse, in which case the declared window stands (never fail open into
   * "no bound at all") — or [#5195] unless it sits below a registered
   * {@link LifecycleRetentionFloor}, in which case it is rejected the same way
   * and for the same reason: an override that breaks a consumer's contract is
   * not a shorter policy, it is an invalid one.
   *
   * `fallbackMs` is what an invalid override falls back to: the declared window
   * at global scope, and the already-resolved global window for a tenant-scoped
   * override (which has itself passed this check).
   */
  private effectiveWindowMs(
    override: string | undefined,
    fallbackMs: number,
    object: string,
    policy: 'retention' | 'ttl',
    scope: string,
    report: LifecycleSweepReport,
  ): number {
    const floor = this.floorFor(object, policy);

    if (!override) {
      // No override: the DECLARATION is what runs. A declaration below the
      // floor is a different defect (the object and its consumer disagree at
      // authoring time, which is where #5179's constructor guard catches the
      // queue case) — reported here too, because a floor registered against an
      // object nobody re-checked would otherwise be silently unmet. The sweep
      // still runs it: refusing to reap would trade a broken consumer contract
      // for an unbounded table, which is the defect #5179 just closed.
      if (floor && fallbackMs < floor.minWindowMs) {
        this.reportFloorViolation(report, {
          object,
          policy,
          scope,
          offendingMs: fallbackMs,
          floorMs: floor.minWindowMs,
          declaredBy: floor.declaredBy,
          appliedMs: fallbackMs,
        }, floor, 'declared');
      }
      return fallbackMs;
    }

    let overrideMs: number;
    try {
      overrideMs = parseLifecycleDuration(override);
    } catch {
      this.opts.logger.warn(`[lifecycle] invalid override window '${override}' for ${object}; keeping the declared window`);
      return fallbackMs;
    }

    if (floor && overrideMs < floor.minWindowMs) {
      this.reportFloorViolation(report, {
        object,
        policy,
        scope,
        override,
        offendingMs: overrideMs,
        floorMs: floor.minWindowMs,
        declaredBy: floor.declaredBy,
        appliedMs: fallbackMs,
      }, floor, 'override');
      return fallbackMs;
    }

    return overrideMs;
  }

  /**
   * Record a floor violation on the sweep report (always) and log it at
   * `error` (once per distinct violation).
   *
   * `error`, not `warn`, by the AGENTS.md test: after this degradation the
   * system looks entirely normal — the sweep reports success, the table shrinks
   * on schedule — while the contract that override silently broke shows up
   * later as duplicate work nobody can trace back to a settings edit. The line
   * owes a consequence and a fix, and both come from the registrar rather than
   * from guesswork here.
   */
  private reportFloorViolation(
    report: LifecycleSweepReport,
    violation: LifecycleFloorViolation,
    floor: LifecycleRetentionFloor,
    kind: 'override' | 'declared',
  ): void {
    report.floorViolations.push(violation);
    const dedupKey = `${violation.object}|${violation.policy}|${violation.scope}|${kind}|${violation.offendingMs}|${violation.floorMs}`;
    if (this.reportedFloorViolations.has(dedupKey)) return;
    this.reportedFloorViolations.add(dedupKey);

    const where = violation.scope === 'global' ? 'global scope' : violation.scope;
    const head =
      kind === 'override'
        ? `[lifecycle] REJECTED the ${violation.policy} override '${violation.override}' (${violation.offendingMs}ms) on `
          + `${violation.object} at ${where}: it is below the ${violation.floorMs}ms floor registered by `
          + `'${floor.declaredBy}'. Enforcing the declared ${violation.appliedMs}ms window instead.`
        : `[lifecycle] ${violation.object}'s declared ${violation.policy} window (${violation.offendingMs}ms) is below `
          + `the ${violation.floorMs}ms floor registered by '${floor.declaredBy}'; it is still being enforced as declared.`;
    this.logError(`${head} Consequence: ${floor.consequence} Fix: ${floor.remedy}`);
  }

  /** `error` where the logger has one; a duck-typed test double may not. */
  private logError(msg: string): void {
    if (typeof this.opts.logger.error === 'function') this.opts.logger.error(msg);
    else this.opts.logger.warn(msg);
  }

  /**
   * Archiver (ADR-0057 §3.3 / P3): copy rows past `archive.after` from the
   * hot store to the archive datasource, then delete the copied rows hot.
   * [commit 530c1df65] When the object ALSO declares `ttl`, the declared per-row expiry
   * is what selects candidates — `ttl.field` past its `expireAfter` window —
   * instead of `created_at` past `archive.after`.
   * Batched (500 × 20 per sweep) so a large backlog drains across sweeps
   * without one long-locking pass. Copies are per-row idempotent upserts, so
   * a sweep interrupted between copy and hot-delete re-converges. When
   * `archive.keep` is set, cold rows past it are pruned from the archive.
   */
  private async archiveObject(
    engine: LifecycleEngineLike,
    obj: LifecycleObjectLike,
    lc: Lifecycle,
    report: LifecycleSweepReport,
  ): Promise<Array<number | undefined>> {
    const object = obj.name;
    const archive = lc.archive!;

    let cold: ArchiveCapableDriver | undefined;
    try {
      cold = engine.datasource?.(archive.to) as ArchiveCapableDriver | undefined;
    } catch {
      cold = undefined;
    }
    const hot = engine.getDriverForObject(object) as ArchiveCapableDriver | undefined;
    if (!cold || !hot || typeof hot.find !== 'function' || typeof cold.upsert !== 'function') {
      // No archive target ⇒ retain everything. A compliance ledger cannot be
      // destroyed by declaring a lifecycle — this is the safe default state
      // for deployments that never provision cold storage.
      report.skipped.push({ object, reason: 'archive-pending' });
      return [];
    }

    // The cold store mirrors the hot schema (idempotent DDL).
    if (typeof cold.syncSchema === 'function') {
      await cold.syncSchema(object, obj);
    }

    // [commit 530c1df65] WHICH ROWS ARE DUE. `archive` alone moves rows by age from
    // `created_at`, bounded by `archive.after` — unchanged. But a lifecycle may
    // also declare `ttl` beside `archive`: ADR-0057 §3.5's refine is satisfied
    // (`ttl` IS a bounding policy) and the `archive.after === retention.maxAge`
    // refine only fires when `retention` is present, so the pair parses. It used
    // to do nothing at all — `reapObject` returns into this method before its
    // ttl branch — leaving the author with a declared expiry that never ran
    // while the Archiver moved rows by `created_at` age alone.
    //
    // Maintainer ruling 2026-08-20: what the author declared is what executes.
    // When `ttl` is declared the Archiver selects candidates by the TTL cutoff
    // on `ttl.field` and hands them to the same copy → hot-delete pair, so the
    // expiry the author wrote decides which rows move. Nothing else about the
    // Archiver changes: `archive`-only objects keep selecting by
    // `created_at`/`archive.after`, and the cold-side `keep` prune below is a
    // bound on the ARCHIVE (how long cold rows survive), not on which hot rows
    // are due — it stays on `created_at` either way.
    //
    // A row whose `ttl.field` is NULL or absent is NOT due, and is retained.
    // `$lt` is a positive comparison, and a value that is not there satisfies
    // none of them — the platform-wide answer settled in #5298/#5299 and
    // spelled out in every backend's `nullValueSatisfiesOperator`
    // (`default: return false`). That is also the answer this method wants: a
    // row with no expiry stamp has not been GIVEN one, so reading "absent" as
    // "expired at the epoch" would archive exactly the rows whose expiry the
    // author has not decided yet — against the retain-first posture that makes
    // this method refuse to hot-delete anything the cold store has not taken.
    //
    // [commit 5649efbf9] `retention` declared beside `ttl` + `archive`: once an open
    // question at this line, since decided by that commit — and decided at parse
    // time rather than here. `LifecycleSchema` (`packages/spec`, the
    // superRefine on the lifecycle block) refuses that triple unless the ttl
    // restates the age bound exactly: `ttl.field` must be `created_at` and
    // `ttl.expireAfter` must equal `retention.maxAge` — which the alignment
    // refine beside it already pins equal to `archive.after`. So every triple
    // that reaches this method arrives narrowed to that one shape, and on it
    // the selection below reads the same column at the same declared instant
    // whichever branch it takes; the hazard the old note raised (the ttl
    // cutoff selects, so the age window no longer separately bounds the hot
    // store) is no longer a shape the spec accepts.
    //
    // Still load-bearing: that equality is enforced in `packages/spec` and
    // re-checked nowhere in this file. Widening the triple accept-set there
    // puts the original question — union the two windows, or keep refusing —
    // straight back on this line, so it is not a spec-local change. Which
    // WINDOW governs is a separate leg either way: with `ttl` declared it is
    // the `expireAfter` override key that applies, not `maxAge` (see the
    // commit 7d483e1e5 block below).
    const dueField = lc.ttl ? lc.ttl.field : 'created_at';

    // [commit 7d483e1e5] WHICH WINDOW IS DUE — resolved through ADR-0057 P4 governance,
    // the same {@link effectiveWindowMs} every window on the reap path goes
    // through. Until this card the cutoff below was read straight off the
    // declaration, and that was not one forgotten call: `reapObject` RETURNS
    // into this method for any object declaring `archive`, so the entire
    // governance leg — settings override, retention floor (#5195), per-tenant
    // windows — sat on a branch archive-declaring objects never reach. An
    // operator's override was silently ignored, and `report.floorViolations`
    // stayed empty however the floors were registered, which is
    // indistinguishable from a healthy sweep.
    //
    // Resolved HERE rather than in `reapObject` before it delegates, because
    // the selection above is what decides WHICH window is governed and that
    // decision lives in this method by the 2026-08-20 ruling (commit 530c1df65).
    // Resolving in the caller would mean either duplicating the selection or
    // splitting one decision across two methods — and the per-tenant leg is a
    // pass over this method's own hot/cold batch loop, which cannot leave it
    // either way.
    //
    // WHICH KEY governs follows which window the selection picked: a
    // ttl-selected archive is governed by `expireAfter`, an age-selected one
    // by `maxAge` — the identical mapping `reap()` makes. Two windows, not
    // two spellings of one.
    const policy: 'retention' | 'ttl' = lc.ttl ? 'ttl' : 'retention';
    const overrideKey = policy === 'ttl' ? 'expireAfter' : 'maxAge';
    const declaredMs = parseLifecycleDuration(lc.ttl ? lc.ttl.expireAfter : archive.after);
    const windowMs = this.effectiveWindowMs(
      this.governance.overrides[object]?.[overrideKey],
      declaredMs,
      object,
      policy,
      'global',
      report,
    );
    const cutoff = new Date(this.now() - windowMs).toISOString();

    /**
     * One archive pass over `where`: copy → hot-delete, batched. Mirrors
     * `reap()`'s `reapWhere` closure — the caller decides which ROWS a pass
     * addresses (all of them, or one tenant's), while the pass itself stays a
     * single algorithm under a single set of bounds.
     */
    const archivePass = async (where: Record<string, unknown>): Promise<number> => {
      let moved = 0;
      for (let batch = 0; batch < ARCHIVE_MAX_BATCHES_PER_SWEEP; batch++) {
        // [#4747] Leg boundary, per batch — the same check the reap loop makes
        // (see {@link batchedReap}). `sweep()` checks the abort bit between
        // OBJECTS, which leaves one archive round as up to 20 pages of reads and
        // writes across TWO datasources (a hot page read, a cold upsert per row,
        // a hot bulk delete), i.e. ~10k operations issued at stores the host may
        // already be closing — precisely what #4747 stopped.
        //
        // Breaking BETWEEN batches keeps the Archiver's safety rule intact
        // ("hot-delete only what the cold store has taken"): a batch already in
        // flight finishes its upsert → bulkDelete pair, and batches not yet begun
        // are simply left for the next sweep, which re-reads them from the hot
        // store unchanged.
        if (this.abort.aborted) break;
        const rows = await hot.find(object, {
          where,
          limit: ARCHIVE_BATCH_SIZE,
        });
        if (!rows.length) break;
        // [#8807] The conflict target stays `['id']`, and that is a measured
        // conclusion rather than an untouched line.
        //
        // #8807 ruled that an upsert must never modify a row whose identity the
        // caller did not supply and whose conflict key it did not name — the
        // MySQL `ON DUPLICATE KEY UPDATE` merge can land on any UNIQUE key,
        // including one nobody named. The enforcement options included refusing
        // this exact call shape on any table carrying a non-primary UNIQUE key,
        // which would have refused archival wholesale, so the ruling required the
        // blast radius on THIS caller be measured before anything shipped.
        //
        // Measured: of the objects in this repo that declare `lifecycle.archive`
        // — `sys_audit_log` and `sys_metadata_audit`, the only two — ZERO declare
        // a non-primary unique field or a `unique` index. The archiver therefore
        // never even reaches the check today.
        //
        // It is also correct by construction for a customer object that DOES
        // carry one, which is why no opt-out is threaded through here: this loop
        // copies a row that already has an `id` and re-copies it idempotently, so
        // the merge lands on the identity it supplied and the check passes. The
        // one case it would refuse is a cold row that collides on a business key
        // while carrying a DIFFERENT id — which is not archival working, it is
        // archival about to overwrite an unrelated archived record. Refusing
        // there is the Archiver's own safety rule ("hot-delete only what the cold
        // store has taken"): the upsert throws, `bulkDelete` below never runs,
        // and the hot rows survive for the next sweep.
        for (const row of rows) {
          await cold.upsert(object, row, ['id']);
        }
        await hot.bulkDelete(object, rows.map((r) => r.id as string));
        moved += rows.length;
        if (rows.length < ARCHIVE_BATCH_SIZE) break;
      }
      return moved;
    };

    // [commit 7d483e1e5] Per-tenant windows (ADR-0057 §3.2), in the shape `reap()` uses:
    // each overriding tenant gets its own cutoff on its own rows, then one
    // global pass covers everyone else ({@link globalPassSelector}).
    //
    // Only genuinely tenant-scoped overrides reach `tenantOverrides` (see
    // `loadGovernance`), so an object nobody has tuned per tenant still runs
    // as exactly one pass over exactly the predicate it ran before.
    //
    // [#4747] The per-batch abort check is the first thing every pass does, so
    // a `stop()` observed mid-sweep ends the passes not yet begun as well as
    // the batches: the leg boundary widens with the loop instead of leaving a
    // new unchecked seam between passes.
    //
    // [#21918] Which tenants get a pass of their own is {@link tenantWindowsFor},
    // the one decision `reap()` asks too.
    const partition = this.tenantWindowsFor(obj, overrideKey);
    let archived = 0;
    if (partition === null) {
      archived += await archivePass({ [dueField]: { $lt: cutoff } });
    } else {
      const { column, windows } = partition;
      for (const t of windows) {
        // [#5195] A tenant-scoped override goes through the same floor — the
        // identical side door, one scope down. Its fallback is the
        // already-resolved global window, which has itself passed the floor.
        const tMs = this.effectiveWindowMs(
          t[overrideKey],
          windowMs,
          object,
          policy,
          `tenant:${t.tenantId}`,
          report,
        );
        const tCutoff = new Date(this.now() - tMs).toISOString();
        archived += await archivePass({ [dueField]: { $lt: tCutoff }, [column]: t.tenantId });
      }
      archived += await archivePass({ [dueField]: { $lt: cutoff }, ...globalPassSelector(partition) });
    }

    // Cold-side retention: `keep` bounds the archive itself.
    //
    // [commit 7d483e1e5] Governance deliberately does NOT reach this line. `keep` bounds
    // the ARCHIVE — how long cold rows survive — not which hot rows are due,
    // and the `lifecycle` settings namespace has no key for it
    // (`retention_overrides` carries `maxAge` / `expireAfter` only). It also
    // stays a single `created_at` prune under a per-tenant sweep above: the
    // tenant windows decide when a row LEAVES the hot store, not how long the
    // archive keeps it.
    //
    // [#4747] Leg boundary, after the passes — the last leg `archiveObject`
    // can issue, and the one the per-batch check above does not reach. The loop
    // may have just broken BECAUSE it read `aborted === true`, so firing a
    // predicate DELETE at the cold datasource here is not a race teardown lost:
    // it is a write issued by code that had already been told the engine is
    // going away. That is what separates this leg from a lone `await` sitting
    // between two checkpoints (the pre-#5194 reap shape) — there, nothing had
    // observed the bit, and carrying on was not a decision.
    //
    // Deferring costs nothing. The cold prune is pure retention reclaim, not
    // half of a pair: unlike the loop's `upsert` → `bulkDelete`, which must
    // finish so the Archiver never hot-deletes a row the cold store has not
    // taken, nothing is left inconsistent by skipping it. The next sweep
    // re-derives the same cutoff from the same `keep` and prunes the same rows.
    //
    // [ADR-0154 D8] On a sealed object `keep` expires whole checkpoints instead,
    // through the sealed-object expiry, on both stores: a row the Archiver has
    // not moved yet is listed by the same checkpoint as its archived siblings.
    if (!this.abort.aborted && archive.keep) {
      const keepCutoffMs = this.now() - parseLifecycleDuration(archive.keep);
      if (expiresSealed(engine, obj, lc)) {
        await this.sweepSealed(
          engine,
          obj,
          lc,
          { policy: 'archive.keep', policyValue: archive.keep, cutoffMs: keepCutoffMs },
          report,
          [hot, cold],
        );
      } else if (typeof cold.deleteMany === 'function') {
        const keepCutoff = new Date(keepCutoffMs).toISOString();
        await cold.deleteMany(object, { where: { created_at: { $lt: keepCutoff } } });
      }
    }

    report.swept.push({ object, class: lc.class, policy: 'archive', cutoff, archived });
    return [archived];
  }

  /**
   * [#21918] The per-tenant windows (ADR-0057 §3.2) that partition `obj`'s
   * rows: each tenant with a genuinely tenant-scoped override for this object
   * and this policy's key. The ONE decision `reap()` and `archiveObject()`
   * both ask, so the two cannot partition the same object differently.
   *
   * A partition is a predicate on the row's `organization_id`, the column the
   * passes name by default. On a federated (ADR-0015 `external`) object that column
   * is the registry's injection and the remote does not provision it
   * ({@link isFederatedUnprovisionedInjectedColumn}, which reads the #7865
   * provenance), so every partitioned pass was refused by the driver as an
   * unknown column (`INVALID_FILTER`) and the object's sweep failed before
   * its global pass ran. No row of such an object carries an organization, so
   * it has no tenant partition: it answers no windows, and the caller runs its
   * one global pass. That is the window a provisioned object's
   * no-organization rows get, by the same `$or` arm the partitioned global
   * pass spells for them. A tenant override naming such an object has no row
   * to select either way. An `organization_id` the author declared on a
   * federated object maps a real remote column and keeps its partition.
   *
   * [#15207] An object that has no `organization_id` at all answers the same
   * way: the registry injected none (`systemFields: { tenant: false }`, the
   * ADR-0131 D7 deployment-level tables, or any other opt-out the injection
   * plan honours) and the author declared none, so the provenance answers
   * `'absent'`. Its table has no such column, so a partitioned pass is the
   * same unknown-column refusal, and no row of it belongs to an organization.
   *
   * [ADR-0131 D7] …unless it is a deployment-level ledger whose rows name the
   * organization they are ABOUT in an attribution field the author declared
   * ({@link ATTRIBUTION_PARTITION_COLUMNS}): that field is then the partition,
   * and a tenant's override selects the rows about that tenant. The global
   * pass's NULL arm, kept for an attribution field only
   * ({@link globalPassSelector}), keeps the rows about no organization in the
   * global window.
   *
   * Answers `null` when there is no partition: no override, or no column.
   */
  private tenantWindowsFor(
    obj: LifecycleObjectLike,
    overrideKey: 'maxAge' | 'expireAfter',
  ): TenantPartition | null {
    const windows = (this.governance.tenantOverrides.get(obj.name) ?? []).filter(
      (t) => typeof t[overrideKey] === 'string',
    );
    if (windows.length === 0) return null;
    if (
      !isFederatedUnprovisionedInjectedColumn(obj, 'organization_id')
      && resolveInjectedColumnProvenance(obj, 'organization_id') !== 'absent'
    ) {
      return { column: 'organization_id', windows, nullIsLive: false };
    }
    const attribution = ATTRIBUTION_PARTITION_COLUMNS[obj.name];
    if (attribution !== undefined && resolveInjectedColumnProvenance(obj, attribution) === 'author') {
      return { column: attribution, windows, nullIsLive: true };
    }
    return null;
  }

  private async reap(
    engine: LifecycleEngineLike,
    obj: LifecycleObjectLike,
    lc: Lifecycle,
    policy: LifecycleSweepEntry['policy'],
    field: string,
    windowMs: number,
    report: LifecycleSweepReport,
    onlyWhen?: Record<string, unknown>,
  ): Promise<number | undefined> {
    const object = obj.name;
    const cutoff = new Date(this.now() - windowMs).toISOString();
    const overrideKey = policy === 'ttl' ? 'expireAfter' : 'maxAge';
    const partition = this.tenantWindowsFor(obj, overrideKey);
    // `retention.onlyWhen` / `ttl.onlyWhen` [commit 801296050] narrow every delete to
    // the declared row filter — rows outside it (live workflow state, audit
    // tombstones) are retained regardless of age/expiry.
    const scope = onlyWhen ?? {};

    // A guarded object is NEVER blind-deleted: without row reads the guard
    // cannot confirm, so the reap is skipped (fail-safe), not degraded.
    const guards = this.reapGuardsFor(object);
    const canReadRows = typeof engine.find === 'function';
    if (guards.length > 0 && !canReadRows) {
      if (!report.skipped.some((s) => s.object === object && s.reason === 'reap-guard-unsupported')) {
        report.skipped.push({ object, reason: 'reap-guard-unsupported' });
      }
      return 0;
    }

    let total: number | undefined = 0;
    const accumulate = (n: number | undefined) => {
      if (n === undefined) total = undefined;
      else if (total !== undefined) total += n;
    };
    // [#5194] One reap path for every object. Zero guards is not a different
    // algorithm — it is the empty intersection, i.e. "every candidate row is
    // confirmed" — so the batching, the per-sweep ceiling and the by-id deletes
    // are identical either way, and there is exactly one place where a reap
    // decides what to delete.
    //
    // The fallback below is NOT the unguarded path; it is the no-`find` path.
    // `LifecycleEngineLike.find` is optional (a two-method test double is a
    // legal engine here), and an engine that cannot read rows cannot page
    // through them — so it keeps the pre-#5194 single unbounded DELETE rather
    // than losing retention enforcement entirely. Every real engine has `find`
    // (`ObjectQL.find`, wired in `plugin.ts`), so production always batches.
    const reapWhere = async (where: Record<string, unknown>): Promise<number | undefined> =>
      canReadRows
        ? this.batchedReap(engine, object, guards, where)
        : countDeleted(await engine.delete(object, { where, multi: true, context: { ...SYSTEM_CTX }, ...expiredRowDelete(object) }));

    if (partition === null) {
      accumulate(await reapWhere({ [field]: { $lt: cutoff }, ...scope }));
    } else {
      // Tenant-level windows (P4): each overriding tenant gets its own
      // cutoff on its own rows…
      const { column, windows } = partition;
      for (const t of windows) {
        // [#5195] Tenant-scoped overrides go through the same floor: a
        // per-tenant `maxAge: '1h'` is the identical side door, one scope down.
        const tMs = this.effectiveWindowMs(
          t[overrideKey],
          windowMs,
          object,
          policy === 'ttl' ? 'ttl' : 'retention',
          `tenant:${t.tenantId}`,
          report,
        );
        const tCutoff = new Date(this.now() - tMs).toISOString();
        accumulate(await reapWhere({ [field]: { $lt: tCutoff }, [column]: t.tenantId, ...scope }));
      }
      // …and the global pass covers everyone else ({@link globalPassSelector}).
      accumulate(await reapWhere({ [field]: { $lt: cutoff }, ...globalPassSelector(partition), ...scope }));
    }

    report.swept.push({ object, class: lc.class, policy, cutoff, deleted: total });
    return total;
  }

  /**
   * Batched reap: fetch candidate rows a page at a time, let every registered
   * guard confirm (after performing external cleanup) or veto each, delete
   * only the ids ALL of them confirmed — by id, page after page, up to
   * {@link REAP_MAX_BATCHES_PER_SWEEP} pages. A guard error propagates to the
   * per-object handler in `sweep()` — an erroring guard must never fail open
   * into deletion. A batch that isn't fully confirmed ends the pass: vetoed
   * rows still match the cutoff filter and would be re-fetched forever; the
   * next sweep retries them.
   *
   * [#5194] `guards` MAY BE EMPTY, and that is the ordinary case — an object
   * with no guard registered is the empty intersection, which confirms every
   * candidate. The guard loop then simply does not execute, and what remains is
   * exactly the bound this method exists to impose: read ≤ {@link
   * REAP_BATCH_SIZE} rows, delete them by id, stop after
   * {@link REAP_MAX_BATCHES_PER_SWEEP} pages and let the next sweep continue.
   * The alternative — a second, guard-free batching routine beside this one —
   * would be two implementations of one policy, drifting apart at the first
   * change to either.
   *
   * [#5535] The intersection is computed as a narrowing pipeline rather than
   * N independent verdicts unioned at the end, because a guard's confirmation
   * is not an opinion — it is the *receipt* for cleanup it has already
   * performed. Handing guard 2 a row guard 1 already vetoed would have it
   * de-index (or otherwise reclaim) a row that then survives the sweep. So a
   * guard is asked only about rows still standing, and one that vetoes
   * everything ends the batch before the rest are called at all. The delete
   * set is the same whatever the registration order.
   */
  private async batchedReap(
    engine: LifecycleEngineLike,
    object: string,
    guards: readonly LifecycleReapGuard[],
    where: Record<string, unknown>,
  ): Promise<number> {
    let total = 0;
    for (let batch = 0; batch < REAP_MAX_BATCHES_PER_SWEEP; batch++) {
      // [#4747] Leg boundary, per page. `sweep()` checks the abort bit between
      // OBJECTS; before #5194 an unguarded reap was a single `await` between
      // two such checks, so that was the whole story. A reap is now up to
      // REAP_MAX_BATCHES_PER_SWEEP pages of reads and deletes, and pushing them
      // at a datasource the host is closing is precisely what #4747 stopped.
      if (this.abort.aborted) break;
      const rows = await engine.find!(object, {
        where,
        limit: REAP_BATCH_SIZE,
        context: { ...SYSTEM_CTX },
      });
      if (!rows?.length) break;
      // [#5194] A row with no usable id is dropped before anything is asked
      // about it or done to it. It cannot be deleted by id, and it must never
      // reach the delete below: `where: { id: undefined }` with `multi: true`
      // is not a by-id delete at all — the engine's dispatch reads no scalar
      // id, routes to `deleteMany`, and the predicate it would run is the
      // batch's whole cutoff filter. The guard intersection used to drop such
      // rows as a side effect of matching ids (see {@link idKey}); with zero
      // guards nothing narrows, so the invariant is stated here instead of
      // being an emergent property of a loop that may not run. Dropping them
      // pre-guard also keeps a guard from reclaiming bytes for a row that was
      // never deletable — the same reason #5535 narrows before it asks.
      let confirmed = rows.filter((row) => idKey(row?.id) !== undefined);
      for (const guard of guards) {
        const ids = new Set(
          (await guard(object, confirmed)).map(idKey).filter((k): k is string => k !== undefined),
        );
        confirmed = confirmed.filter((row) => {
          const k = idKey(row?.id);
          return k !== undefined && ids.has(k);
        });
        if (confirmed.length === 0) break;
      }
      // Per-id deletes (NOT a `{$in}` filter): the engine reads a scalar
      // `where.id` as a by-id target even beside `multi: true`, so each
      // confirmed row is deleted on its own, with its own pre-image read,
      // hooks and referential walk.
      for (const row of confirmed) {
        await engine.delete(object, {
          where: { id: row.id },
          multi: true,
          context: { ...SYSTEM_CTX },
          ...expiredRowDelete(object, [row.id]),
        });
      }
      total += confirmed.length;
      if (confirmed.length < rows.length || rows.length < REAP_BATCH_SIZE) break;
    }
    return total;
  }
}

/**
 * [#5535] Identity key used to intersect one guard's confirmed ids with the
 * rows it was handed. `undefined` for an unusable id (null/undefined), which
 * never matches anything — a row with no id cannot be confirmed, and a guard
 * that returns one is confirming nothing.
 *
 * Stringified because the two sides are typed independently: a guard returns
 * `string | number` while a row's id is whatever the driver stored, so a guard
 * that hands back `String(row.id)` must not silently stop reclaiming. Within
 * one batch the rows' ids are distinct, so the collapse cannot merge two rows.
 */
function idKey(id: unknown): string | undefined {
  return id === null || id === undefined ? undefined : String(id);
}

/**
 * [ADR-0154 D8] Whether `obj` expires through the sealed-object expiry: it
 * declares `lifecycle.seal`, and the registry answers that its lifecycle is
 * declared in packaged metadata ({@link takesSignedExpiry}). Anything else —
 * an object created at runtime, or one the registry cannot place — keeps the
 * row-cutoff retention sweep, as before this expiry existed.
 */
function expiresSealed(engine: LifecycleEngineLike, obj: LifecycleObjectLike, lc: Lifecycle): boolean {
  return Boolean(lc.seal) && takesSignedExpiry(engine.registry, obj);
}

/**
 * [ADR-0154 D8] The duration literal behind the window a sweep applied: the
 * override when it is the one that stood, else the declaration. A sealed
 * object's expiry amendment signs it, and the verifier judges the expiry by it.
 */
function appliedLiteral(override: string | undefined, declared: string, appliedMs: number): string {
  if (typeof override !== 'string') return declared;
  try {
    return parseLifecycleDuration(override) === appliedMs ? override : declared;
  } catch {
    return declared;
  }
}

/** Best-effort row-count extraction from a driver's delete result. */
function countDeleted(res: unknown): number | undefined {
  if (typeof res === 'number') return res;
  if (Array.isArray(res)) return res.length;
  if (res && typeof res === 'object') {
    const r = res as Record<string, unknown>;
    for (const k of ['deletedCount', 'deleted', 'count', 'affected', 'affectedRows']) {
      if (typeof r[k] === 'number') return r[k] as number;
    }
  }
  return undefined;
}
