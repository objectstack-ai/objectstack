// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { Plugin, PluginContext } from '@objectstack/core';
import { declaredDependencyIds, orderHydrationBatch } from '@objectstack/core';
import { createHash } from 'node:crypto';
import { checkProtocolCompat, describePlatformUnmetAtStart, platformReservedMarkerRefusal } from '@objectstack/metadata-core';
import type { ObjectStackManifest } from '@objectstack/spec/kernel';
import { customizationBasePackageId, customizationNamespace } from '@objectstack/spec/kernel';
import type { IDataEngine } from '@objectstack/spec/contracts';
import {
  ensurePackageTable,
  explainPackageTableRefusal,
  PACKAGE_TABLE_COLUMNS,
  PACKAGE_ROW_CREATED_AT_SQL,
  PACKAGE_TABLE_STATEMENTS,
  nextPackageWriteInstant,
  packageRowStamp,
  packageStampToIso,
  packageWriteStamp,
  probePackageTable,
  resolvePackageTableDialect,
} from './package-table.js';

export interface PackageMetadata {
  objects?: any[];
  views?: any[];
  apps?: any[];
  flows?: any[];
  agents?: any[];
  tools?: any[];
  translations?: any[];
}

export interface PackageRecord {
  id: string;
  version: string;
  manifest: ObjectStackManifest;
  metadata: PackageMetadata;
  hash: string;
  /** When this `(id, version)` row was first written (`YYYY-MM-DD HH:MM:SS` UTC); an overwrite keeps it. */
  created_at: string;
  /** When this row was last written (`YYYY-MM-DD HH:MM:SS.mmm` UTC from this release on); `latest` orders by it. */
  updated_at: string;
}

/**
 * [#8131] The caller-facing sentence a driver-fault publish answers with.
 *
 * Deliberately a CONSTANT with no interpolation at all. The whole defect this
 * closes was `(error as Error).message` being handed back as caller-visible
 * data, so the remedy is not "interpolate something safer" — it is that this
 * producer interpolates *nothing* into the message a caller reads. Exported so
 * the door and its pins can assert the POSITIVE shape rather than the absence
 * of a driver line (an absence assertion passes for any rewrite, including a
 * worse one).
 *
 * It says the three things a caller can act on: the write did not land, the
 * detail exists but on the server, and this is not theirs to fix.
 */
export const PACKAGE_PUBLISH_DRIVER_FAULT_MESSAGE =
  'The package registry could not store this package. The failure was logged on the server; '
  + 'no package data was written.';

/**
 * [#8131] A publish that failed because the WRITE broke — a server fault.
 *
 * Its `message` is always safe to hand a caller: the driver's own text went to
 * the log and travels no further.
 */
export interface PackagePublishDriverFault {
  /** A stable sentence. NEVER interpolates driver text. */
  message: string;
}

/**
 * [#8131] The outcome of {@link PackageService.publish}.
 *
 * The discriminant is the CHANNEL, not a field to parse:
 *
 *  - **Returned** `{ success: false, driverFault }` — the write itself broke.
 *    The caller did nothing wrong, so this is a **5xx**, and the driver's text
 *    is not theirs to read.
 *  - **Thrown**, carrying an ADR-0112 envelope — a *refusal*. `publish` does
 *    not swallow those; they leave by the door's `sendThrownError`, where
 *    #8016's mapping answers them with the producer's own status and code
 *    (a `409 DESTRUCTIVE_CHANGE` stays a 409) and #8086's withhold judges
 *    their prose.
 *
 * Replaces `error?: string`, which was that leak's carrier: a bare string
 * cannot say which side is at fault, so the door had no way to answer anything
 * but one status for both, and it picked the wrong one.
 */
export interface PackagePublishResult {
  success: boolean;
  /** Present only when the write broke. Absent on success. */
  driverFault?: PackagePublishDriverFault;
  /**
   * [#31530] On success, the row's `version`, as written.
   */
  version?: string;
  /**
   * [#31530] On success, the `created_at` the `(id, version)` row holds after
   * this write, which is what `get` then answers for it: the stamp the write
   * bound (`YYYY-MM-DD HH:MM:SS` UTC, {@link packageRowStamp}) when it
   * inserted the row, or the row's earlier `created_at`, which the update
   * keeps, when the row already existed. Absent when the read before the write
   * could not say which (it faulted, or the seam answered no result set): the
   * caller then has no stamp to tie to, and must not guess one.
   */
  createdAt?: string;
}

/**
 * [#8275] The outcome of {@link PackageService.delete}.
 *
 * Same CHANNEL discipline as {@link PackagePublishResult}, and for the same
 * reason — a `DELETE FROM sys_packages` that breaks is a server fault, not a
 * caller's mistake:
 *
 *  - **Returned** `{ success: false }` — the delete itself broke. The caller
 *    did nothing wrong, so the door answers a **5xx**.
 *  - **Thrown**, carrying an ADR-0112 envelope — a *refusal*. `delete` does not
 *    swallow those; they leave by the door's `sendThrownError`, where #8016's
 *    mapping answers with the producer's own status and code (a `409
 *    DESTRUCTIVE_CHANGE` stays a 409).
 *
 * ⛔ **It deliberately carries NO message field, and that absence is the
 * design.** `publish` needed `driverFault` because it had a pre-existing
 * `error?: string` limb that was carrying the raw driver line to the wire;
 * this path never had one — the producer returns a bare flag and the door
 * writes its own sentence from the request's own `:id`/`?version=`. Adding a
 * message channel here would CREATE the thing #8131 had to remove there, and
 * it would land on the wire unfiltered: the 5xx withhold (#8086) lives in the
 * door's `sendThrownError`, which a RETURNED failure never reaches at any
 * status (pinned in `package-publish-status-classification.test.ts` §3). No
 * channel, nothing to withhold — see `delete-driver-fault.test.ts` §1, which
 * asserts the returned shape has exactly one key.
 */
export interface PackageDeleteResult {
  success: boolean;
}

export interface PackageService {
  publish(data: { manifest: ObjectStackManifest; metadata: PackageMetadata }): Promise<PackagePublishResult>;
  get(packageId: string, version?: string): Promise<PackageRecord | null>;
  list(): Promise<PackageRecord[]>;
  delete(packageId: string, version?: string): Promise<PackageDeleteResult>;
}

/**
 * [#8131] Does this throw DECLARE an HTTP answer of its own (ADR-0112)?
 *
 * The channel is the **status**, in both spellings `resolveThrownHttpError`
 * (`@objectstack/types`, the ONE rule both package doors call since #8016)
 * reads, and for the reason that function documents: both are produced in this
 * repo (`metadata-protocol` throws `status`, `plugin-approvals` throws
 * `statusCode`), and reading only one is how a deliberate refusal became a
 * 500.
 *
 * ⛔ **`.code` is deliberately NOT a declaration here, and that is a measured
 * decision, not an omission.** Every SQL driver populates a string `code` on
 * its errors — `node:sqlite` throws `ERR_SQLITE_ERROR`, better-sqlite3
 * `SQLITE_ERROR`, Postgres the SQLSTATE `42P01`, MySQL `ER_NO_SUCH_TABLE`.
 * An earlier draft of this predicate accepted any non-empty string `code`, and
 * the real-driver cases in `publish-driver-fault.test.ts` went red at once:
 * every genuine driver fault was re-thrown as if it were a refusal, resolved
 * to `500 INTERNAL_ERROR` with the driver's own message, and — because
 * `looksLikeInternalErrorLeak` is false for `no such table: sys_packages` —
 * that message reached the wire. The exact leak this card closes, re-opened by
 * the classifier. A producer that wants a specific answer declares a
 * **status**; a bare string `code` is a channel it shares with every driver we
 * ship, so it cannot carry intent at this seam.
 *
 * The predicate is asked HERE rather than imported because
 * `@objectstack/types` resolves through `exports` to `dist/`, so
 * value-importing it would make this package's unit pins a verdict about a
 * build artifact (`check:test-source-alias`). Its agreement with the shared
 * rule is pinned at the door, where `@objectstack/types` is already a value
 * dependency — see `package-publish-status-classification.test.ts` §5.
 *
 * Note this is a test of DECLARATION, not of the status's band. A declared
 * 5xx is re-thrown too: the producer said what it was, so the door's shared
 * mapping — not this catch — is what should answer for it.
 *
 * [#8275] Now consumed by BOTH swallowing catches in this service — `publish`
 * and `delete`. It stays ONE predicate rather than a second copy next to
 * `delete`: the two catches ask the same question, and the `.code` regression
 * above is exactly the kind a second implementation re-introduces on its own
 * schedule. Each caller's per-dialect pin is in its own suite.
 */
function declaresHttpAnswer(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
  return typeof status === 'number' || typeof statusCode === 'number';
}

/**
 * Normalize the result of `objectql.execute()` into a row array.
 *
 * `ObjectQLEngine.execute()` returns what the driver returned, VERBATIM, and
 * `SqlDriver.execute()` in turn returns `knex.raw()` verbatim — so the shape
 * that arrives here is the underlying client's own, and there are THREE:
 *
 *   1. **bare row array** — better-sqlite3 through knex, and Turso's remote
 *      transport (which returns `@libsql/client`'s `result.rows`).
 *   2. **`{ rows, rowCount, … }`** — PostgreSQL (knex/pg).
 *   3. **`[rows, fields]` tuple** — mysql2. The first element is itself the
 *      row array; the second is column metadata.
 *
 * ⚠️ [#11062] Shape 3 used to fall through the `Array.isArray` branch
 * UNFLATTENED, and that was not a shape this file merely failed to support — it
 * was a shape it MISREAD. The tuple is an array, so it satisfied both the
 * branch below and {@link isResultSet}; `get()` then read `rows[0]`, which is
 * the row ARRAY rather than a row, so `row.manifest` was `undefined` and
 * `JSON.parse(undefined)` threw into `get()`'s own catch — which answers
 * `null`, i.e. **"this package is not installed"** over a driver that had just
 * returned the row. `list()` failed the same way into `[]`. The defect is
 * reachable in a supported composition: `OS_DATABASE_URL=mysql://…` builds a
 * `SqlDriver` on the `mysql2` client as the DEFAULT driver, which is the one
 * this service's raw SELECTs land on.
 *
 * The tuple test is `Array.isArray(result[0])`, and it cannot misfire on shape
 * 1: a bare row array holds row OBJECTS. Measured on `@libsql/client` 0.17.4,
 * `result.rows` is a real array whose elements are plain objects
 * (`Array.isArray(rows[0]) === false`), and knex/better-sqlite3 likewise maps
 * rows to objects. Only mysql2 nests an array at index 0.
 *
 * ⛔ A LOCAL copy, deliberately — the same call this file's {@link isResultSet}
 * already makes and for the same reason: `@objectstack/metadata-protocol`
 * (whose exported `normalizeRows` is the sibling this arm is aligned with) is
 * not a dependency of this package at all, and it resolves through `exports` to
 * `dist/`, so value-importing it would make this package's unit pins a verdict
 * about a build artifact (`check:test-source-alias`). Unifying the copies is
 * its own decision, not a rider on this fix. What holds them together
 * meanwhile is a pin: `mysql2-tuple.test.ts` asserts all three shapes recover
 * the SAME row, so the next divergence is a red test rather than prose someone
 * has to re-read.
 *
 * ⚠️ [commit ab47f6974] It returns `[]` for EVERYTHING else too, and that is the whole
 * defect this file's seam guard exists for — see {@link isResultSet}. Flatten
 * with this only AFTER the result has been established as an answer.
 */
function normalizeRows(result: any): any[] {
  if (Array.isArray(result)) {
    // mysql2's `[rows, fields]`: the first element is itself the row array.
    if (result.length > 0 && Array.isArray(result[0])) return result[0];
    return result;
  }
  if (result && Array.isArray(result.rows)) return result.rows;
  return [];
}

/**
 * ── The seam that ACCEPTS a query but never ANSWERS one (commit ab47f6974) ──
 *
 * {@link normalizeRows} flattens the result-set shapes a raw SELECT comes back
 * as. A seam can hand back one more thing, and it means something else
 * entirely: `null` — "I did not run your query". `InMemoryDriver.execute()` is
 * the measured case; it logs `Raw execution not supported in InMemory driver`
 * and returns `null`. It neither throws nor is absent, so `start()`'s
 * `objectql.execute` shape test is satisfied, and `normalizeRows(null)` is `[]`
 * — which is also what a real driver returns for a SELECT that matched nothing.
 *
 * Both read paths in this service then reported that emptiness as a fact about
 * the data, and unlike its two siblings (#10677 / commit 3a7ec2d3b for
 * `os migrate duplicates`, commit 38bc74ed1 for `backfillSeedTenancy`) what
 * they hand back is a PRODUCT ANSWER a caller acts on:
 *
 *   - `get()` returned `null` ⇒ "this package is not installed".
 *   - `list()` returned `[]`  ⇒ "no packages are installed".
 *
 * Measured on a real booted stack (LiteKernel + ObjectQLPlugin +
 * `InMemoryDriver`), `start()`'s own rehydration reaches `list()`: the three
 * statements it issues (CREATE TABLE, CREATE INDEX, the latest-per-id SELECT)
 * each return `null`, `list()` answers `[]`, and the hydration loop iterates
 * zero times — a SILENT skip, because its only log is behind `hydrated > 0`.
 * Nothing downstream WRITES on that reading (the loop's only write is
 * per-row; `installPackage`/`updatePackage`/`deletePackage` in
 * `metadata-protocol` call `publish`/`delete` unconditionally, never gated on
 * this read), so the blast radius is a silent hydration skip plus two false
 * answers on the HTTP read doors — not a re-install.
 *
 * ⭐ **A seam that cannot ANSWER is absent, not empty.** The separation keys on
 * the only thing that distinguishes them: a driver that answers returns a
 * RESULT SET. Nothing here names a driver, so any host with the same no-op
 * shape is covered without an allowlist to maintain.
 */

/**
 * [#31530] The `created_at` the `(id, version)` row of `sys_packages` holds,
 * read before `publish`'s upsert: the text, `null` when no such row is stored,
 * or `undefined` when this read cannot say (a fault, logged at `warn`, or a
 * seam that answered no result set). Never throws: the write that follows is
 * the publish, and its own failure is the one `publish` answers.
 */
async function storedRowCreatedAt(
  engine: IDataEngine,
  id: string,
  version: string,
  logger: Pick<PluginContext['logger'], 'warn'>,
): Promise<string | null | undefined> {
  try {
    const result = await engine.execute!({ sql: PACKAGE_ROW_CREATED_AT_SQL, args: [id, version] });
    if (!isResultSet(result)) return undefined;
    const rows = normalizeRows(result);
    if (rows.length === 0) return null;
    const value = rows[0]?.created_at;
    return typeof value === 'string' && value !== '' ? value : undefined;
  } catch (error) {
    logger.warn(
      `Could not read the stored created_at of package '${id}@${version}' before publishing it; `
        + 'the publish answers no created_at',
      { cause: (error as Error)?.message ?? String(error) },
    );
    return undefined;
  }
}

/**
 * Is `result` one of the result-set shapes a raw SELECT can come back as?
 *
 * The shapes {@link normalizeRows} accepts, asked as a yes/no: a bare row array
 * (better-sqlite3 through knex, and the mysql2 `[rows, fields]` tuple, which is
 * an array too) and `{ rows }` (pg). An empty result set in any of those
 * spellings is still a result set, and still `true` — that is what keeps a
 * legitimately-empty install answering "not installed" / "nothing installed",
 * and it is the half of this change that stops it being a rename.
 *
 * This cannot lose a row {@link normalizeRows} would have found: every shape it
 * rejects is one that flattener already maps to `[]`, so the only change is
 * "refused as unreadable" replacing "reported as zero rows".
 *
 * ⛔ A LOCAL copy, deliberately. `metadata-protocol` does not publish its own
 * from the package index, the CLI keeps a third for its probes, and
 * `@objectstack/metadata-protocol` is not a dependency of this package at all.
 * Unifying the three is its own decision, not a rider on this fix.
 */
function isResultSet(result: unknown): boolean {
  if (Array.isArray(result)) return true;
  if (typeof result === 'object' && result !== null) {
    return Array.isArray((result as { rows?: unknown }).rows);
  }
  return false;
}

/**
 * [commit ab47f6974] The caller-facing sentence a read over a non-answering seam gets.
 *
 * Like {@link PACKAGE_PUBLISH_DRIVER_FAULT_MESSAGE}, a CONSTANT that
 * interpolates nothing: no driver text, no statement, no table name. It says
 * the one thing a caller can act on — the answer is UNKNOWN, not "no".
 *
 * Exported so the doors and their pins assert the POSITIVE shape rather than
 * the absence of the old empty answer (an absence assertion passes for any
 * rewrite, including a worse one).
 */
export const PACKAGE_SEAM_UNREADABLE_MESSAGE =
  'The package registry could not be read: the storage seam accepted the query but returned no '
  + 'result set. Whether this package is installed is UNKNOWN — this is not an answer of "no".';

/**
 * [#46620] The key a record carries its load refusal under: why this process's
 * boot refused to load the row. By the global symbol registry and never
 * declared on {@link PackageRecord}, so the published shape does not move and no
 * JSON answer carries it; the `/packages` doors read it to serve such a package
 * as `error` rather than as one waiting for the next boot.
 */
const LOAD_REFUSAL = Symbol.for('objectstack.service-package.load-refusal');

/** [#46620] The load refusal of a row whose stored JSON does not parse. Quotes nothing from the row. */
const UNREADABLE_ROW_REASON =
  'The stored JSON of this version cannot be read, so the server does not load it. Publish the same version again to '
  + 'replace it, or delete the package.';

/** What a stored JSON column holds, or `undefined` (never a JSON value) when its text does not parse. */
function parseStoredJson(text: unknown): unknown {
  try {
    return JSON.parse(text as string);
  } catch {
    return undefined;
  }
}

/** Brand for the refusal below, so only IT is re-thrown out of the read catches. */
const SEAM_UNREADABLE = Symbol.for('objectstack.service-package.seam-unreadable');

/**
 * [commit ab47f6974] The refusal a read raises when the seam did not answer.
 *
 * ADR-0112 envelope: a `status` AND a `code`, both declared, so it leaves by
 * the door's shared `errorFromThrown` mapping as the producer's own answer
 * rather than a 500 catch-all. `SERVICE_UNAVAILABLE` / 503 is the standard
 * catalog's own pairing and the spelling `metadata-protocol` already uses for
 * exactly this condition (`metadataStoreUnavailableError`: the store is
 * unreachable, so existence is unknown) — no new code is registered, and
 * nothing in `packages/spec` is touched.
 */
function packageSeamUnreadableError(): Error {
  const err = new Error(PACKAGE_SEAM_UNREADABLE_MESSAGE) as Error & {
    code?: string;
    status?: number;
    [SEAM_UNREADABLE]?: true;
  };
  err.code = 'SERVICE_UNAVAILABLE';
  err.status = 503;
  err[SEAM_UNREADABLE] = true;
  return err;
}

/**
 * [commit ab47f6974] Is this the seam refusal above?
 *
 * ⛔ Deliberately NOT {@link declaresHttpAnswer}. That predicate asks the much
 * broader "did this throw declare an envelope?", and widening the two READ
 * catches to re-throw every such error would change how this service answers
 * driver faults it has always swallowed — a behaviour change this card did not
 * measure and does not need. Only the refusal this file raises escapes.
 */
function isSeamUnreadable(error: unknown): boolean {
  return (
    typeof error === 'object'
    && error !== null
    && (error as Record<symbol, unknown>)[SEAM_UNREADABLE] === true
  );
}

/**
 * [#46620] The caller-facing sentence of a `sys_packages` read that FAILED. A
 * constant, as {@link PACKAGE_SEAM_UNREADABLE_MESSAGE} is, and for the same
 * reason: no driver text, and an answer of "unknown", never of "no".
 */
const PACKAGE_READ_FAULT_MESSAGE =
  'The package registry could not be read, so whether this package is stored is UNKNOWN — this is not an answer '
  + 'of "no". The failure was logged on the server; try again.';

/**
 * [#46620] What `get()` and `list()` throw when the read itself broke. They used
 * to log the fault and answer `null` / `[]`, so a caller read a database outage
 * as "no such package". `503 SERVICE_UNAVAILABLE`, the answer
 * {@link packageSeamUnreadableError} gives the sibling condition, with the
 * driver's error on `cause`: a reader for whom a table that was never created
 * means "nothing stored" asks that error's type.
 */
function packageReadFaultError(cause: unknown): Error {
  return Object.assign(new Error(PACKAGE_READ_FAULT_MESSAGE), { code: 'SERVICE_UNAVAILABLE', status: 503, cause });
}

/**
 * [#23022] Whether the engine's `ObjectQLPlugin` resolved `skipSchemaSync` (the
 * option, else `OS_SKIP_SCHEMA_SYNC=1`). `ObjectQLPlugin.init()` publishes that
 * value on the engine instance as an undeclared property (#22984), so it is
 * probed here: an engine nothing published it on (a test double, a foreign
 * engine) reads as not set. ⛔ Never a second read of the environment: the
 * option and the env var must not disagree between the engine's boot and this
 * plugin's.
 */
function bootSchemaSyncSkipped(engine: IDataEngine): boolean {
  return (engine as unknown as { skipSchemaSync?: unknown }).skipSchemaSync === true;
}

/**
 * [#23022] The ONE line `start()` prints when that flag is set, at `info`: the
 * operator declared this, so nothing is degraded. If the table is in fact
 * missing, a publish reports the missing-table failure on the write that needs
 * it.
 */
const PACKAGE_TABLE_SKIPPED_LINE =
  'PackageServicePlugin: sys_packages NOT provisioned at boot — the boot\'s schema sync is skipped '
  + '(`skipSchemaSync` / OS_SKIP_SCHEMA_SYNC=1), declaring this deployment\'s DDL managed out-of-band, so this '
  + 'plugin issues none either. `os migrate apply` creates it when it is missing (`os migrate plan` lists it as '
  + '`create_table`).';

/**
 * [#23022] The kernel service under which `init()` declares the storage this
 * plugin owns outside the object model, for `os migrate plan` / `apply`
 * (`packages/cli/src/utils/schema-migrate.ts` reads it by this name).
 *
 * Why a service, and why from `init()`: a migrate boot composes this plugin for
 * its declarations only — `init()` runs, `start()` and every lifecycle hook do
 * not — and `sys_packages` is not an object, so the driver's deferred sync that
 * plans and creates every object's table never sees it (`package-table.ts`
 * says why it cannot be one). Deliberately a service name rather than an
 * export, so it adds no name to this package's declared surface; the CLI's
 * integration test boots this real plugin through the migrate funnel, which is
 * what holds the two ends together.
 */
const PACKAGE_STORAGE_SERVICE = 'package.storage';

/** [#23022] What {@link PACKAGE_STORAGE_SERVICE} answers with. */
interface PackageStorageDeclaration {
  /** The table, as a `create_table` line names it. */
  readonly table: 'sys_packages';
  /** Its columns, in DDL order. */
  readonly columns: readonly string[];
  /** Read-only: `true` present, `false` absent, `undefined` could not tell (`probePackageTable`). */
  present(): Promise<boolean | undefined>;
  /** Create the table and its index when absent — the boot's own `ensurePackageTable`. */
  ensure(): Promise<void>;
}

/**
 * [ADR-0146 D3, maintainer ruling 7350104973] The base a stored package is the
 * PLATFORM-CREATED customization pair of, or `undefined` when it is not one.
 *
 * The ensure door (`ensurePairOnce`, `@objectstack/metadata-protocol`) writes
 * the pair with no `engines`, so its boot `no-range` line is about the
 * platform's own manifest, not the user's: such a pair is reported at `info`,
 * naming the platform; every other package keeps the warning. The marker is
 * the App relation the door writes and judges an existing pair by
 * (`customizationPairEnsureRefusal`) — the base is installed, the package
 * declares the base's pair namespace and a dependency on the base — ⛔ never
 * the `.custom` id alone. Existing pairs already carry it: nothing is stamped
 * and nothing is migrated.
 */
function platformCreatedPairBase(
  manifest: { id?: unknown; namespace?: unknown; dependencies?: unknown } | undefined,
  getInstalled: (id: string) => { manifest?: { namespace?: unknown } } | undefined,
): string | undefined {
  const baseId = customizationBasePackageId(manifest?.id);
  if (baseId === null) return undefined;
  const base = getInstalled(baseId);
  if (!base) return undefined;
  const namespace = customizationNamespace(base.manifest?.namespace);
  if (!namespace.ok || manifest?.namespace !== namespace.value) return undefined;
  const dependencies = manifest?.dependencies;
  const range = typeof dependencies === 'object' && dependencies !== null && !Array.isArray(dependencies)
    ? (dependencies as Record<string, unknown>)[baseId]
    : undefined;
  return typeof range === 'string' && range !== '' ? baseId : undefined;
}

/**
 * Carry a `sys_packages` row's stored times onto the registry record its boot
 * hydration just installed: `created_at` as `installedAt`, `updated_at` as
 * `updatedAt`. The registry keeps and hands out that record object, so it is
 * set in place, and only for a stamp the row holds in a readable form
 * ({@link packageStampToIso}). The lifecycle state the install carried
 * (`status` / `enabled` / `statusChangedAt`) is left as the registry decided
 * it: `sys_packages` stores no such stamp to carry.
 */
function carryStoredLifecycleStamps(installed: unknown, row: Pick<PackageRecord, 'created_at' | 'updated_at'>): void {
  if (typeof installed !== 'object' || installed === null) return;
  const record = installed as { installedAt?: string; updatedAt?: string };
  const installedAt = packageStampToIso(row.created_at);
  const updatedAt = packageStampToIso(row.updated_at);
  if (installedAt !== undefined) record.installedAt = installedAt;
  if (updatedAt !== undefined) record.updatedAt = updatedAt;
}

/**
 * Package Management Service Plugin
 *
 * Provides package publishing, retrieval, and management capabilities.
 * Stores package metadata in the sys.packages table for dynamic loading.
 */
export class PackageServicePlugin implements Plugin {
  name = 'package-service';

  async init(ctx: PluginContext): Promise<void> {
    // [#23022] Declare `sys_packages` where a migrate boot can see it. The
    // engine is resolved when the declaration is USED, never here: `init()`
    // may run before the engine's plugin has registered it.
    const engine = (): IDataEngine => {
      const objectql = ctx.getService<IDataEngine>('objectql');
      if (!objectql || !objectql.execute) {
        throw new Error('ObjectQL service with execute() support is required for the sys_packages table');
      }
      return objectql;
    };
    const storage: PackageStorageDeclaration = {
      table: 'sys_packages',
      columns: PACKAGE_TABLE_COLUMNS,
      present: () => probePackageTable(engine()),
      ensure: async () => { await ensurePackageTable(engine()); },
    };
    ctx.registerService(PACKAGE_STORAGE_SERVICE, storage);
    // Service will be registered in start() after ObjectQL is available
    ctx.logger.debug('Package service plugin initialized');
  }

  async start(ctx: PluginContext): Promise<void> {
    const logger = ctx.logger;

    // Get ObjectQL service (available in start() hook after dependencies are initialized)
    const objectql = ctx.getService<IDataEngine>('objectql');
    if (!objectql || !objectql.execute) {
      throw new Error('ObjectQL service with execute() support is required for PackageService');
    }

    // Create sys_packages table if it doesn't exist.
    //
    // [#21243] This catch was unreachable until now: `ensureTable` swallowed
    // every DDL failure at `debug` ("may already exist"), so the table was
    // never created on MySQL and nothing above `debug` said so. "Already
    // exists" is no longer an error at all (see `ensurePackageTable`), so
    // anything arriving here is a real refusal, and the start fails with it.
    //
    // [#23022] FIRST: a deployment that declared its DDL managed out-of-band
    // (`skipSchemaSync` / OS_SKIP_SCHEMA_SYNC=1, "use after running migrations
    // manually") gets none from here either — the value the engine's own boot
    // resolved, as `plugin-audit` and `service-messaging` read it (#22984). No
    // existence probe either: the flag protects a cold-start budget. Safe only
    // because the documented path covers the table: `os migrate plan` lists it
    // and `os migrate apply` creates it, through the declaration `init()`
    // registers above. The service below is still registered.
    if (bootSchemaSyncSkipped(objectql)) {
      logger.info(PACKAGE_TABLE_SKIPPED_LINE);
    } else {
      try {
        await this.ensureTable(objectql, logger);
      } catch (error) {
        logger.error(
          'Failed to create the sys_packages table — the database refused the DDL. This plugin\'s start() fails and '
            + 'no `package` service is registered: under the kernel\'s default rollback the boot fails, and a kernel '
            + 'that continues past a failed plugin installs packages in memory only. The refusal is attached here and '
            + 'in the driver\'s log line; make the database accept it (its permissions, or a dialect the driver '
            + 'names), then restart.',
          error as Error,
        );
        // [#42845] The kernel's closing line prints this error's message, and
        // the refusal's own names no cause. Where the role's rights explain it,
        // they are the message; the refusal stays attached as the cause.
        const explained = await explainPackageTableRefusal(objectql);
        if (explained !== undefined) throw Object.assign(new Error(explained), { cause: error });
        throw error;
      }
    }

    // [#46620] The rows the boot below refuses to load, by id. Kept with the row's
    // hash: a build published over the refused one is a new row to the next boot.
    const loadRefusals = new Map<string, { hash: string; reason: string }>();
    const withLoadRefusal = (record: PackageRecord): PackageRecord => {
      const refused = loadRefusals.get(record.id);
      return refused?.hash === record.hash ? Object.assign(record, { [LOAD_REFUSAL]: refused.reason }) : record;
    };
    // [#46620] One `sys_packages` row as a record. A row whose JSON does not parse
    // is still a stored package: answered as one the boot refuses to load, it can
    // be listed, replaced by publishing the version again, and deleted. Thrown on,
    // it would fail those three, and the packages beside it in the list.
    const storedRecord = (row: any): PackageRecord => {
      const manifest = parseStoredJson(row.manifest);
      // Any JSON value is `metadata` a publish may have stored; the boot never reads it.
      const metadata = parseStoredJson(row.metadata);
      const manifestRead = typeof manifest === 'object' && manifest !== null && !Array.isArray(manifest);
      const record = {
        id: row.id,
        version: row.version,
        manifest: (manifestRead ? manifest : { id: row.id, version: row.version }) as ObjectStackManifest,
        metadata: (metadata === undefined ? {} : metadata) as PackageMetadata,
        hash: row.hash,
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
      return manifestRead && metadata !== undefined
        ? withLoadRefusal(record)
        : Object.assign(record, { [LOAD_REFUSAL]: UNREADABLE_ROW_REASON });
    };

    // Create the package service
    const packageService: PackageService = {
      async publish(data: { manifest: ObjectStackManifest; metadata: PackageMetadata }) {
        try {
          const hash = createHash('sha256')
            .update(JSON.stringify({ manifest: data.manifest, metadata: data.metadata }))
            .digest('hex');
          // [#31530] The row's stamps, bound by this write, so the answer can
          // name the `created_at` it inserted without reading the row back.
          // `updated_at` is this instant to the millisecond, moved on past this
          // process's previous write when the clock has not: it is what
          // `latest` orders by. `created_at` stays the wall clock's second.
          const now = new Date();
          const stamp = packageRowStamp(now);
          const writeStamp = packageWriteStamp(nextPackageWriteInstant(now));
          // [#31530] The row's own `created_at` when `(id, version)` is already
          // stored: the upsert's update arm keeps it, so that is the value to
          // answer. `null` — no row, so the insert arm runs and binds `stamp`.
          // `undefined` — this read could not say; the answer then names no
          // stamp rather than one the row may not hold.
          const held = await storedRowCreatedAt(objectql, data.manifest.id, data.manifest.version, logger);

          // [#21243] The upsert is spelled for the driver's dialect: MySQL has
          // no `ON CONFLICT`, and refused the standard spelling with
          // `ER_PARSE_ERROR` on every publish (`PACKAGE_TABLE_STATEMENTS`).
          await objectql.execute!({
            sql: PACKAGE_TABLE_STATEMENTS[resolvePackageTableDialect(objectql)].upsert,
            args: [
              data.manifest.id,
              data.manifest.version,
              JSON.stringify(data.manifest),
              JSON.stringify(data.metadata),
              hash,
              stamp,
              writeStamp,
            ],
          });

          logger.info(`Published package: ${data.manifest.id}@${data.manifest.version}`);
          const createdAt = held === null ? stamp : held;
          return {
            success: true,
            version: data.manifest.version,
            ...(createdAt !== undefined ? { createdAt } : {}),
          };
        } catch (error) {
          // [#8131] ① The raw driver text goes to the LOG — the one place it
          // belongs, and where it already went. Nothing about the operator's
          // diagnostics changes here; what changes is that this is now the
          // ONLY place it goes.
          logger.error('Failed to publish package', error as Error);

          // ② A throw that DECLARES its own envelope is a REFUSAL, and a
          // refusal is not this method's to swallow. Re-thrown so it leaves by
          // the door's catch-all, where #8016's shared mapping answers it with
          // the producer's own status and code. Swallowing these is what
          // flattened every coded refusal reachable from this call path into
          // one `400 PACKAGE_PUBLISH_FAILED` — the mirror of the defect #8016
          // fixed for the throw path, and the reason a caller error and a
          // server fault were indistinguishable on this route.
          if (declaresHttpAnswer(error)) throw error;

          // ③ Everything else is a DRIVER FAULT: the `INSERT INTO
          // sys_packages` broke, the caller's request was never the problem,
          // and the driver's line — a constraint dump naming physical columns,
          // a `SQLITE_ERROR`, an `SQLSTATE` — is not theirs to read. A stable
          // sentence goes back instead.
          //
          // ⚠️ This is the half that actually closes the disclosure, and it
          // has to be: the 5xx withhold (#8086) lives in the door's
          // `sendThrownError`, which a RETURNED failure never reaches at any
          // status. `sendError` consults no predicate, so correct
          // classification alone leaves the text on the wire — measured
          // against the POST-#8132 predicate, which recognises
          // `no such table: sys_packages` perfectly and is never asked.
          // A smarter heuristic does not make this redundant; nothing on this
          // path calls one.
          return {
            success: false,
            driverFault: { message: PACKAGE_PUBLISH_DRIVER_FAULT_MESSAGE },
          };
        }
      },

      async get(packageId: string, version: string = 'latest') {
        try {
          // "latest" is the row written last, by `updated_at` — never by
          // `created_at`, which an overwrite keeps (`PACKAGE_TABLE_STATEMENTS`).
          const sql = version === 'latest'
            ? `SELECT * FROM sys_packages WHERE id = ? ORDER BY updated_at DESC LIMIT 1`
            : `SELECT * FROM sys_packages WHERE id = ? AND version = ?`;

          const args = version === 'latest' ? [packageId] : [packageId, version];
          const result = await objectql.execute!({ sql, args });

          // [commit ab47f6974] Before reading emptiness as a fact, establish that there
          // was an answer to read. A seam that did not run the SELECT hands
          // back no result set, and `normalizeRows` maps that to `[]` — the
          // same value a real driver returns when the package genuinely is not
          // installed. Refusing here is what makes those two distinguishable;
          // a result set with zero rows still falls through to `null` below.
          if (!isResultSet(result)) throw packageSeamUnreadableError();

          const rows = normalizeRows(result);

          if (rows.length === 0) {
            return null;
          }

          const row = rows[0];
          return storedRecord(row);
        } catch (error) {
          // [commit ab47f6974] The seam refusal is the ONE throw this catch must not
          // swallow: swallowing it would restore the exact `null` the refusal
          // exists to replace, and the caller would be back to reading "not
          // installed" off a query that never ran.
          if (isSeamUnreadable(error)) {
            logger.error(`Cannot answer whether package '${packageId}' is installed`, error as Error);
            throw error;
          }
          // [#46620] A read that broke is not "not installed" either.
          logger.error(`Failed to get package: ${packageId}`, error as Error);
          throw packageReadFaultError(error);
        }
      },

      async list() {
        try {
          // Each package's row written last, by `updated_at`, as in `get()`.
          // The boot hydrates from this, so it is what a restart serves.
          const result = await objectql.execute!({
            sql: `
              SELECT * FROM sys_packages
              WHERE (id, updated_at) IN (
                SELECT id, MAX(updated_at) FROM sys_packages GROUP BY id
              )
              ORDER BY updated_at DESC
            `,
          });

          // [commit ab47f6974] Same separation as `get()`: a seam that never ran this
          // SELECT must not be reported as "no packages are installed". An
          // answering seam with zero rows still returns `[]` below.
          if (!isResultSet(result)) throw packageSeamUnreadableError();

          return normalizeRows(result).map(storedRecord);
        } catch (error) {
          // [commit ab47f6974] As in `get()`: swallowing the seam refusal would
          // answer "nothing installed" over a driver this method never queried.
          if (isSeamUnreadable(error)) {
            logger.error('Cannot answer which packages are installed', error as Error);
            throw error;
          }
          // [#46620] …and so would swallowing a read that broke. The boot
          // hydration below catches it and boots without the stored packages.
          logger.error('Failed to list packages', error as Error);
          throw packageReadFaultError(error);
        }
      },

      async delete(packageId: string, version?: string) {
        try {
          const sql = version
            ? `DELETE FROM sys_packages WHERE id = ? AND version = ?`
            : `DELETE FROM sys_packages WHERE id = ?`;

          const args = version ? [packageId, version] : [packageId];
          await objectql.execute!({ sql, args });

          logger.info(`Deleted package: ${packageId}${version ? `@${version}` : ''}`);
          return { success: true };
        } catch (error) {
          // [#8275] ① The raw driver text goes to the LOG, and only there.
          // Unchanged — it already went here, and nothing about the operator's
          // diagnostics changes.
          logger.error('Failed to delete package', error as Error);

          // ② A throw that DECLARES its own envelope is a REFUSAL, and a
          // refusal is not this method's to swallow. Re-thrown so it leaves by
          // the door's catch-all, where #8016's shared mapping answers it with
          // the producer's own status and code. Swallowing them flattened every
          // coded refusal reachable from this call path into one
          // `400 PACKAGE_DELETE_FAILED`, losing both.
          //
          // ⛔ The discriminant is the **status** channel, never `.code`: every
          // SQL driver populates a string `code` on its errors, so reading it
          // would re-throw genuine driver faults as if they were refusals —
          // straight back into a 500 whose message the leak heuristic does not
          // withhold. `declaresHttpAnswer`'s note carries the full argument and
          // `delete-driver-fault.test.ts` pins it per dialect.
          if (declaresHttpAnswer(error)) throw error;

          // ③ Everything else is a DRIVER FAULT: the `DELETE FROM sys_packages`
          // broke — a missing table, a lock timeout, a foreign-key restriction
          // — and the caller's request was never the problem. The bare flag is
          // all that goes back (see `PackageDeleteResult`: no message channel,
          // deliberately), and the door answers it 5xx.
          return { success: false };
        }
      },
    };

    ctx.registerService('package', packageService);
    logger.info('Package service initialized');

    // Reconcile durable packages back into the in-memory registry (ADR-0033
    // consolidation). Packages persisted to `sys_packages` — AI-authored app
    // packages, or anything HTTP-installed in a previous run — must survive a
    // restart and surface in the registry-backed read paths (the dispatcher's
    // `/api/v1/packages` list/detail and `getMetaItems({type:'package'})`, i.e.
    // Studio's package selector). Never clobber a package already registered
    // from the filesystem. Best-effort and non-fatal.
    try {
      const registry = (objectql as unknown as { registry?: any }).registry;
      // ADR-0087 D2 — a stored record is data at rest, so it replays the
      // versioned forward conversion inside the window its own
      // `engines.protocol` opens, BEFORE the registry judges it. The judge of
      // that window is the engine's ONE registration-door entry point
      // (`ObjectQL.convertPackageBodyForward`), reused here, never re-derived:
      // a record with no declared range comes back by reference and meets the
      // registry's refusals exactly as before, and the conversion's named
      // warning is the engine's own. The stored row is not rewritten, so it
      // converts again at every boot (the ADR-0087 addendum: metadata at rest
      // replays the chain at every load). Reached through the engine this
      // plugin already holds, as `registry` is; an engine with no such door
      // (not ObjectQL) is handed the stored body as before.
      const convertForward = (objectql as unknown as {
        convertPackageBodyForward?: (body: unknown) => unknown;
      }).convertPackageBodyForward?.bind(objectql);
      if (registry?.installPackage && registry?.getPackage) {
        // Counts the records the registry ACCEPTED in this pass — not the ones
        // the handshake below refuses, not the ones already registered, and
        // not the ones the registry refuses (each of those is reported by name).
        let hydrated = 0;
        // [ADR-0141 D5] The batch registers in `manifest.dependencies` order,
        // not list order: a module sharing its parent's namespace that came
        // back before the parent met the gate with that namespace unreadable,
        // and a second such module was refused and absent for the process
        // lifetime. A dependency cycle costs nothing but its own order — its
        // members keep list order and the cycle is reported by name; nothing
        // throws out of the hydrate.
        const rows = (await packageService.list()).filter((rec) => {
          if ((rec as unknown as Record<symbol, unknown>)[LOAD_REFUSAL] === undefined) return true;
          // [#46620] No refusal is recorded before this loop, so the only mark here is an unreadable row's.
          logger.error(`Package '${rec.id}@${rec.version}' from sys_packages was NOT loaded. ${UNREADABLE_ROW_REASON}`);
          return false;
        });
        const { ordered, cycles } = orderHydrationBatch(rows.map((rec) => {
          const id = rec?.manifest?.id;
          return {
            item: rec,
            label: String(id),
            packageIds: typeof id === 'string' ? [id] : [],
            declaredIds: declaredDependencyIds(rec?.manifest),
          };
        }));
        for (const members of cycles) {
          logger.error(
            `Packages ${members.map((m) => `'${m}'`).join(', ')} in sys_packages declare each other in a dependency `
              + `cycle (manifest.dependencies), so no order puts each after the packages it declares. They hydrate `
              + `in stored order for this boot (ADR-0141 D5); a namespace they share may be refused below. Remove `
              + `the declaration that closes the cycle.`,
          );
        }
        for (const rec of ordered) {
          const id = rec?.manifest?.id;
          if (id && !registry.getPackage(id)) {
            // ADR-0087 D1 — protocol handshake on the boot-time rehydration
            // path (the LOAD seam; the install seam already checks in
            // metadata-protocol). A durable package persisted under an older
            // runtime whose declared `engines.protocol` excludes this runtime's
            // major is REFUSED here with the structured diagnostic — skipped,
            // never loaded — instead of resurfacing later as a deep schema or
            // renderer crash. Boot itself continues: one stale package must not
            // brick the environment. Absent/unparsable ranges are admitted
            // (grandfathering; never a false rejection).
            const compat = checkProtocolCompat(rec.manifest);
            if (compat.status === 'incompatible') {
              loadRefusals.set(rec.id, { hash: rec.hash, reason: compat.diagnostic.message });
              logger.error(
                `[protocol] refusing to rehydrate package '${id}' from sys_packages: ` +
                  `${compat.diagnostic.message} ` +
                  JSON.stringify(compat.diagnostic),
              );
              continue;
            }
            const pairBase = compat.status === 'no-range'
              ? platformCreatedPairBase(rec.manifest, (pkg) => registry.getPackage(pkg))
              : undefined;
            if (pairBase !== undefined) {
              logger.info(
                `[protocol] package '${id}' is the customization package the platform created for '${pairBase}' `
                  + `(ADR-0146 D3), which declares no engines.protocol range; rehydrating it without a `
                  + `compatibility check (ADR-0087). Nothing to act on.`,
              );
            } else if (compat.status === 'no-range') {
              logger.warn(
                `[protocol] package '${id}' declares no engines.protocol range; ` +
                  `rehydrating without a compatibility check (ADR-0087).`,
              );
            } else if (compat.status === 'unparsed-range') {
              logger.warn(
                `[protocol] package '${id}' declares an unrecognized ${compat.source} range ` +
                  `'${compat.requiredRange}'; skipping the protocol handshake (ADR-0087).`,
              );
            }
            // `engines.platform` is enforced at an install; a start only says so.
            const platformUnmet = describePlatformUnmetAtStart(rec.manifest, id);
            if (platformUnmet !== undefined) logger.warn(platformUnmet);
            // [#23972] `sys_packages` holds the packages `installPackage`
            // persisted (Studio bases, duplicates, HTTP installs), so every row
            // it rehydrates is authored — the origin the install stamped.
            //
            // One record's refusal is that record's: it is reported by name and
            // the records after it keep hydrating. It used to throw out of the
            // whole loop into the catch below, which logged it at `debug` —
            // and every durable package after the bad one was silently absent.
            //
            // [#24086] ⚠️ STATED TOLERANCE: the row's `type` / `scope` are NOT
            // judged here. `installPackage` now refuses a manifest the install
            // declaration (`PackageInstallManifestSchema`) refuses, but rows it
            // wrote before that — cloud's AI-authored bases and apps carry
            // `type: 'application'`, `scope: 'environment'` — are data at rest
            // and keep hydrating as stored. The tolerance is this READ's only:
            // a new write of the same manifest is refused at the primitive
            // (pinned in `install-primitive-declaration.test.ts`).
            //
            // A rehydrated row is not a fresh install, so it keeps the times
            // the store holds: `installPackage` stamps `installedAt` /
            // `updatedAt` with the moment it runs, and a restart used to serve
            // the boot time as both. The install time is the row's
            // `created_at` (its version's first write) and the last change is
            // its `updated_at`, carried onto the record the registry keeps and
            // serves (`GET /packages/:id` projects it as-is). A stamp the row
            // does not hold in a readable form leaves the registry's own.
            try {
              const installed = registry.installPackage(
                convertForward ? convertForward(rec.manifest) : rec.manifest,
                'authored',
              );
              carryStoredLifecycleStamps(installed, rec);
              hydrated++;
              // [#40601] The install doors refuse a package carrying a
              // platform-reserved marker (namespace `base`/`system`/`sys`,
              // `scope: 'system'`, an id under `com.objectstack.`). A row
              // installed before they did is data at rest and hydrates as
              // stored — refusing it here would drop an installed app — so it
              // is reported, one warning per row, naming its markers. The
              // registry is passed so a platform base's customization pair
              // (ADR-0146 D3), which the doors admit, is not reported; nor is
              // any pair the platform's ensure door created (the App relation
              // `platformCreatedPairBase` reads) — among them a kernel base's
              // pair an earlier version created, which ADR-0146 D3 keeps
              // installed and served, so the author's remedy is not its.
              const platformPair = platformCreatedPairBase(rec.manifest, (pkg) => registry.getPackage(pkg)) !== undefined;
              // [#40333] The organization customization package its ensure
              // door created (id AND namespace, ADR-0146 D3) is admitted, as
              // the doors admit it, so it is not reported either.
              const reserved = platformPair ? undefined : platformReservedMarkerRefusal(rec.manifest, {
                packageId: id,
                installed: (pkg) => registry.getPackage(pkg),
                admitOrganizationCustomization: true,
              });
              if (reserved !== undefined) {
                logger.warn(
                  `Package '${id}' from sys_packages declares a platform-reserved marker (`
                    + `${reserved.details.markers.map((f) => `${f.marker} '${f.value}'`).join(', ')}), which the `
                    + `install doors refuse now; it was installed before that and hydrates as stored. Readers take a `
                    + `package carrying one for a platform package: rebuild it with a namespace, scope and id of its `
                    + `own, uninstall this copy, and install the rebuilt one.`,
                );
              }
            } catch (refusal) {
              loadRefusals.set(rec.id, { hash: rec.hash, reason: (refusal as Error)?.message ?? String(refusal) });
              logger.error(
                `Package '${id}' from sys_packages was NOT hydrated into the registry — the registry refused its `
                  + `stored body: ${(refusal as Error)?.message ?? String(refusal)} It is absent from the registry for `
                  + `this process while its sys_packages row remains; the other packages hydrate as usual. Install a `
                  + `corrected build of '${id}' or uninstall it, then restart.`,
                refusal as Error,
              );
            }
          }
        }
        if (hydrated > 0) {
          logger.info(`Hydrated ${hydrated} package(s) from sys_packages into registry`);
        }
      }
    } catch (error) {
      // [commit ab47f6974] The measured consequence of the conflation, and the half that
      // made it invisible. `list()` used to answer `[]` over a seam that never
      // ran the SELECT, so this loop iterated zero times and said nothing —
      // its only log sits behind `hydrated > 0`. A durable package was then
      // absent from the registry for the whole process lifetime, with no line
      // anywhere distinguishing that from an environment with no packages.
      //
      // Now `list()` refuses, and the refusal is reported at WARN naming what
      // is unknown. Boot still continues: an unreadable seam must not brick the
      // environment, exactly as a stale package does not (above).
      if (isSeamUnreadable(error)) {
        logger.warn(
          'Package hydration from sys_packages SKIPPED — the storage seam accepted the query but '
          + 'returned no result set, so durable packages could NOT be read. Any package persisted in '
          + 'sys_packages is absent from the registry for this process. This is not "no packages installed".',
        );
      } else {
        logger.debug(`Package hydration from sys_packages skipped: ${(error as Error)?.message}`);
      }
    }
  }

  /**
   * [#21243] Create `sys_packages` and its index in the driver's dialect.
   *
   * ⛔ No `catch` here, deliberately. The old body caught EVERY failure and
   * logged it at `debug` as "may already exist", which is how a MySQL
   * `ER_INVALID_DEFAULT` read as a table that was there. An existing table or
   * index is not an error at all any more — `ensurePackageTable` asks the
   * dialect instead of interpreting a refusal — so whatever throws is a refusal
   * and goes to `start()` whole.
   */
  private async ensureTable(objectql: IDataEngine, logger: any): Promise<void> {
    const dialect = await ensurePackageTable(objectql);
    logger.debug(`sys_packages table ensured (${dialect} statements)`);
  }
}

export { PackageServicePlugin as default };
