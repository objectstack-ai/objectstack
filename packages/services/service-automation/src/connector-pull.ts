// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The connector sync executor (#20919 — stage ② of the connector-sync ruling
 * on #20281): pull the records a `mapping`'s `connectorSource` names and write
 * them through the bulk-import runner.
 *
 * A sync is defined on its TARGET. The `mapping` already names the object it
 * writes (`targetObject`), the field map (`fieldMapping`) and the write
 * semantics (`mode`, `upsertKey`); `connectorSource` adds only where the rows
 * come from. So a pull is the import door with a different reader:
 *
 *   1. read the mapping by name (ADR-0150 D3): a pull that names its
 *      package (`callerPackageId`) reads through the injected package-scoped
 *      resolver (`mappingByPackage`) from that package; one that names none
 *      reads through the protocol's `getMetaItem`, the read the import door's
 *      `mappingName` makes;
 *   2. resolve `connectorSource.connector` to a DECLARED `rest` / `openapi`
 *      instance (`connectors[]`, materialized by this plugin), and its action;
 *   3. watermark: read the position the latest committed run of this mapping
 *      stored (ADR-0153 D2, `./sync-run-ledger.ts`), and send it, less the
 *      re-read stretch the mapping states, as the action's `query[watermark.param]`;
 *   4. read the source page by page as `connectorSource.paging` declares
 *      (`./connector-page-read.ts`): each call's input, the watermark and the
 *      paging parameter included, is judged against the action's declared
 *      `inputSchema` as the `connector_action` node does (an undeclared key
 *      included), and each page's records are read at `recordsPath`;
 *   5. project each page through the mapping (`applyMappingToRows`) and write
 *      it with `runImport` — the runner, coercion and row verdicts the import
 *      door uses, so a synced row and an uploaded row speak one vocabulary;
 *   6. after the last page, commit ONE position: the highest watermark value
 *      this run wrote, on a date target never past the instant the read began
 *      (`./connector-read-position.ts`).
 *
 * [ADR-0153 D2] The commit is once, at the end, because a connector source
 * does not say in which order it sends its records: a position stored after a
 * page could pass a record on a later one. A pull that is refused or stops on
 * any page commits nothing, so the next one reads again from the last
 * committed position, and the keyed upsert makes the re-read harmless. A
 * mapping with no committed position (its first pull, and the first one after
 * an upgrade from a release that started from the target's highest value)
 * reads from the source's start.
 *
 * [ADR-0153 D6] A mapped source field that is gone refuses the whole pull
 * before its first write (`source_column_missing`, `./source-drift.ts`): judged
 * against the response an `openapi` operation declares, else against the
 * records of a full pull, whose pages are held unwritten until every mapped
 * field has been seen on one of them. At most {@link HELD_RECORDS_MAX} records
 * are held: past them the pull reads on without keeping any, and reads the
 * source again from its start once every field has been seen.
 *
 * With no `paging` a pull reads one response, as before: a paged endpoint then
 * yields its first page only, and an incremental pull over a newest-first one
 * commits past the pages it never read. The limit is stated where authors read
 * it (`mapping.zod.ts`'s `watermark` describe and `SYNC_ARCHITECTURE.md`).
 *
 * [ADR-0153 D3] Deletes (`./sync-delete-mark.ts`): under `deletePolicy`
 * absent or `'mark'` the pull marks through `deletedField` when it declares
 * one, and a FULL pull (no `watermark`) marks every row of the mapping it did
 * not read, only when its read was complete: it declares `paging` (`none`
 * included, which states that one response is the whole set) and read to the
 * last page. With no `paging` it marks nothing by absence (`unjudged, no
 * paging declared`): a paged endpoint read as one response would mark every
 * row past its first page. Nor does it when the first answer holds nothing at
 * all at `paging.nextPath` (`unjudged, next page marker not found`): a misspelt
 * path reads the same. A read from the source's start that ends so is
 * `degraded` and commits no position, so the next pull reads from the start
 * again. An incremental source under `'mark'` with no
 * `deletedField` is refused before the call (`delete_policy_unhonourable`).
 *
 * ⛔ Nothing here schedules a pull. A `job` whose `pull` names the mapping
 * drives it (`JobSchema.pull`): the runtime's job binder calls the `automation`
 * service's `pullConnectorSource` (the `IAutomationService` contract method)
 * on each run, and hands in the execution context the pull reads and writes
 * under — `{ isSystem: true, tenantId }` from the job's declared
 * `organization`, or `{ isSystem: true }` where it declares none.
 *
 * Every refusal is loud and typed ({@link ConnectorPullError}): a pull that
 * cannot honour its binding throws before anything is written, one the source
 * stops on a later page throws with the pages before it written and nothing
 * committed, and the `reason` names which part failed. The `code` is a member of
 * the standard catalog (or the code the import door already answers with for
 * the same condition), so no new wire vocabulary is minted for a door that
 * does not exist yet.
 *
 * [ADR-0153 D7] Every pull, either source, leaves one `sys_sync_run` row
 * through the ledger the caller hands in (`deps.runs`, `./sync-run-ledger.ts`):
 * opened `running` before the mapping is read, closed `completed`, `degraded`
 * (rows the runner refused, or a next-page marker that was not found) or `failed` (the refusal's `reason` and sentence)
 * when the pull ends, and one log line says how it ended, with its counts.
 * A ledger that cannot open the run refuses the pull before anything is read
 * (`run_record_unavailable`): a pull whose read position cannot be stored
 * would read from the start every time.
 */

import {
    PackageScopedNameRefusedError,
    RUNTIME_COMPATIBILITY_PACKAGE_ID,
    applyMappingToRows,
    buildFieldMetaMap,
    refuseUnknownMappingTargets,
    runImport,
    type ImportProtocolLike,
    type ImportRunSummary,
    type MappingArtifactLike,
    type MappingFailure,
    type PackageScopedHolder,
    type PackageScopedResolution,
} from '@objectstack/core';
import type { AutomationContext, IntrospectedSchema, Logger } from '@objectstack/spec/contracts';
import { SystemObjectName } from '@objectstack/spec/system';
import type { ConnectorOrigin } from '@objectstack/spec/integration';
import type { ConnectorActionHandler, ConnectorInstanceResolution } from './engine.js';
import {
    findConnectorActionInputSchema,
    judgeConnectorInput,
    type ConnectorInputSchemaSource,
} from './connector-input-schema.js';
import { connectorPagingOf, isBlankValue, isPlainObject, leftBehind, readConnectorPages, shapeOf, type ConnectorPage } from './connector-page-read.js';
import {
    connectorColumnMissing,
    declaredRecordFields,
    mappedSourceFields,
    UnseenFields,
    type SyncDriftNote,
} from './source-drift.js';
import { positionToCommit, startingPosition, type ConnectorReadStart } from './connector-read-position.js';
import { stretchOf } from './datasource-window-read.js';
import { ConnectorPullError, type ConnectorPullRefusalReason } from './pull-refusal.js';
import { RefusedRows, leftRefusedSentence } from './refused-rows.js';
import type { HeldLease } from '@objectstack/service-cluster';
import { SYNC_WRITE_WAIT_MS, SyncLeaseLostError, SyncWriteBusyError, type SyncLeases } from './sync-lease.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import { pullDatasourceSource, type DatasourcePullResult } from './datasource-pull.js';
import { markSyncPullWrite } from '@objectstack/objectql';
import { carriesSyncProvenanceColumns, mappedSyncProvenanceTarget, stampSyncProvenance } from './sync-provenance-stamp.js';
import { externalPullTargetRefusal, incrementalSourceDeleteRefusal, rereadStretchRefusal } from '@objectstack/spec/data';
import { syncSourceOf, syncSourceRowsOf, type OwnSyncRuns } from './sync-source-identity.js';
import { writesInOrganization } from './sync-organization-wall.js';
import { SyncDeleteMarker, syncDeletePolicyOf, syncDeletePolicyRefusal, type SyncDeletesNote } from './sync-delete-mark.js';
import { addBatch, emptySummary, fieldOf, targetNotSynced, targetWithoutSyncColumns, type SyncPullDeletes } from './datasource-pull.js';
import {
    SYNC_RUN_OBJECT,
    pullDegradedReason,
    type SyncRunCounts,
    type SyncRunDescription,
    type SyncRunLedger,
    type SyncRunOrigin,
    type SyncRunPosition,
    type SyncRunScope,
} from './sync-run-ledger.js';

/** The connector providers a v1 pull reads through (the ruling's "rest / openapi only"). */
export const CONNECTOR_PULL_PROVIDERS: readonly string[] = Object.freeze(['rest', 'openapi']);

// The refusal a pull throws, and its reason union, live in `./pull-refusal.ts`
// so the datasource source's windowed read (`./datasource-window-read.ts`)
// throws the same type without importing this module.
export { ConnectorPullError, type ConnectorPullRefusalReason } from './pull-refusal.js';

/** The protocol surface a pull reads and writes through: the import runner's, plus the metadata read. */
export interface ConnectorPullProtocol extends ImportProtocolLike {
    getMetaItem(request: { type: string; name: string }): Promise<unknown>;
    getObjectSchema?(objectName: string, environmentId?: string): Promise<unknown>;
}

/**
 * The connector registry a pull resolves through — the automation engine's.
 * Its descriptor list is where the action's declared `inputSchema` is read
 * (#28040), the read the `connector_action` node makes, and its `outputSchema`
 * (ADR-0153 D6).
 */
export interface ConnectorPullRegistry extends ConnectorInputSchemaSource {
    /** [#31699] `packageId` addresses one instance; absent, the one instance of the name. */
    resolveConnectorAction(connectorId: string, actionId: string, packageId?: string | null): ConnectorActionHandler | undefined;
    getConnectorOrigin(name: string, packageId?: string | null): ConnectorOrigin | undefined;
    getConnectorDegradedReason(name: string, packageId?: string | null): string | undefined;
    /**
     * [ADR-0150 D9, #31699] Which instance the bare name means for a caller of
     * a package (`null`: none): the engine's
     * (`AutomationEngine.resolveConnectorInstanceFor`). A registry without it
     * is read by the bare name.
     */
    resolveConnectorInstanceFor?(connectorId: string, callerPackageId: string | null): ConnectorInstanceResolution;
}

/**
 * [ADR-0153 D6] The `outputSchema` the action of one instance declares.
 * `packageId` is the instance the pull resolved (`null`: the environment's
 * own); `undefined` names the one instance of the name, or none when several
 * packages declare it.
 */
export function declaredOutputSchema(registry: ConnectorPullRegistry, connector: string, action: string, packageId: string | null | undefined): unknown {
    const instances = registry.getConnectorDescriptors()
        .filter((d) => d.name === connector && (packageId === undefined || (d.packageId ?? null) === packageId));
    return instances.length === 1 ? instances[0].actions.find((a) => a.key === action)?.outputSchema : undefined;
}

export interface ConnectorPullDeps {
    protocol: ConnectorPullProtocol;
    registry: ConnectorPullRegistry;
    /**
     * The provider a declared (`connectors[]`) instance was materialized by —
     * recorded by the automation plugin when it registers the instance. The
     * registered connector definition carries no provider key, so this is the
     * one place the answer lives.
     */
    providerOf(connector: string, packageId?: string | null): string | undefined;
    logger: Logger;
    /**
     * [ADR-0150 D3, #32071] The mapping read for a caller of a package
     * (`mappingNameResolver`, `./connector-package-scope.ts`): own item, else
     * the one holder in the package's closure plus `sys`, else a refusal.
     * Absent, or answering `undefined` (no registry to ask), and the pull
     * reads by no package through `protocol`, as a pull naming no package does.
     */
    mappingByPackage?: (name: string, callerPackageId: string) => PackageScopedResolution | undefined;
    /**
     * [ADR-0153 D7] The `sys_sync_run` ledger: the run record every pull
     * writes, and the read position the next pull starts from. Absent, a pull
     * writes no run record and keeps no position, so every run reads from the
     * start (the plugin says so once).
     */
    runs?: SyncRunLedger;
    /**
     * [ADR-0153 D6] The live introspection of one datasource (the data
     * engine's `introspectDatasource`), which a datasource pull asks about a
     * mapped column its rows leave empty. Absent, such a column can go unjudged.
     */
    introspect?: (datasource: string) => Promise<IntrospectedSchema>;
    /**
     * [ADR-0153 D2] What keeps two pulls apart (`./sync-lease.ts`). The plugin
     * always hands one; absent, nothing does, and two pulls that write one
     * object at the same moment create its new rows twice.
     */
    leases?: SyncLeases;
}

/** The most records a pull holds back, unwritten, for a source field no record has carried. */
const HELD_RECORDS_MAX = 10_000;

/** [ADR-0153 D7, ADR-0150 D3] What a pull resolved its mapping to: the key, beside the name, its read position is kept by. */
export interface SyncRunMappingIdentity {
    /** The package that holds the mapping: the holder, not the caller. Absent for the environment's own mapping. */
    mappingPackage?: string;
    targetObject: string;
}

/**
 * [ADR-0153 D7] The run record of one pull, as the two executors see it. With
 * no ledger, every method answers nothing and stores nothing.
 */
export interface SyncRunHandle {
    /** The `sys_sync_run` id, when a ledger keeps the run. */
    readonly id: string | undefined;
    /** The run's key: the mapping name and organization, and once identified the holder package. */
    readonly scope: SyncRunScope;
    /** The mapping's `targetObject`, once identified. */
    readonly targetObject: string | undefined;
    /**
     * Record what the pull resolved the mapping to (ADR-0150 D3): the package
     * that holds it, and its target. Writes nothing; every later read and
     * write of the run is scoped by it, and {@link describe} stores it.
     */
    identify(identity: SyncRunMappingIdentity): void;
    /** [ADR-0153 D4] Refuse the pull while a purge is removing the identified mapping's rows from its target. */
    refuseWhilePurged(): Promise<void>;
    /**
     * [ADR-0153 D2] Look up and write rows of the target with no other sync run
     * doing the same (`./sync-lease.ts`): every write of the pull goes through
     * here. The lease is given back once `work` has settled, when what it wrote
     * is committed. A run that no longer holds its own lease, or cannot get
     * this one, is refused before `work` starts.
     */
    exclusively<T>(work: () => Promise<T>): Promise<T>;
    /** Say what the run reads, once the mapping's source is known. */
    describe(description: SyncRunDescription): Promise<void>;
    /** The position the latest committed run of this mapping (its package and name) in this organization stored. */
    lastCommitted(): Promise<SyncRunPosition | undefined>;
    /**
     * [ADR-0153 D4] Of `runIds`, the ones this mapping's holder ran: how a row
     * with no `_sync_source_package`, last written before the column existed,
     * is attributed. Absent when no ledger keeps runs, or the ledger cannot say.
     */
    readonly ownRuns?: OwnSyncRuns;
    /** Store the position the run reached: at a window's end (ADR-0153 D2, invariant 8), or a connector source's last page. */
    commit(position: string | number): Promise<void>;
    /** What the run read and wrote so far: the counts a run that stops part-way is closed with. */
    readonly progress: SyncRunCounts;
    /** [ADR-0153 D2] The rows this run refused, and those an earlier one did that are not written since. */
    readonly refused: RefusedRows;
    /**
     * [ADR-0153 D2] Take over the open rows of a run that pulled this mapping
     * at the same time and stored a position since this one began.
     */
    mergeOpenRefused(): Promise<void>;
    /** Whether the run stored a position. */
    readonly committed: boolean;
    /**
     * [ADR-0153 D2, D3] The `paging.nextPath` a read from the source's start
     * found nothing at, on a first page that carried records: the source may
     * hold more, so the run ends `degraded`.
     */
    markerMissingAt?: string;
}

export interface ConnectorPullOptions {
    /** Name of the `mapping` whose source (`connectorSource` or `datasourceSource`) is pulled. */
    mapping: string;
    /** Execution context the target read and the writes run under — the caller's (a `job`'s, built from its `organization`). */
    context?: any;
    environmentId?: string;
    /**
     * [ADR-0150 D3, #32071] The package the caller belongs to
     * (`ConnectorSourcePullRequest.callerPackageId`): for a job's pull, the
     * package that declares the job. The mapping is read from it. Absent,
     * `null` or `''`: read by no package.
     */
    callerPackageId?: string | null;
    /**
     * [ADR-0153 D7] The job run that drove the pull
     * (`ConnectorSourcePullRequest.jobRunId` / `trigger`), kept on the run
     * record. Absent for a pull no job drove.
     */
    jobRunId?: string;
    trigger?: SyncRunOrigin['trigger'];
    /** [ADR-0153 D7] Who asked for a pull no schedule drove: kept on the run record, and grants nothing. */
    requestedBy?: string;
    /**
     * [ADR-0153 D7] Called once, with the run's id, when nothing ahead of the
     * first read of the source can refuse the pull any more
     * (`./sync-pull-start.ts`).
     */
    onReading?: (runId: string | undefined) => void;
    /**
     * Automation context handed to the connector action, as a flow node would
     * hand it. Its `tenantId` is the run's organization, whenever the run has one.
     */
    automation?: AutomationContext;
}

/**
 * What one pull did: the connector arm here, or the datasource arm
 * ({@link DatasourcePullResult}, ADR-0153 D1), told apart by `source` — the
 * contract's `ConnectorSourcePullResult`, with the runner's full report.
 */
export type ConnectorPullResult = ConnectorSourcePullOutcome | DatasourcePullResult;

/** A connector source's pull: the read action, called once per page. */
export interface ConnectorSourcePullOutcome {
    source: 'connector';
    mapping: string;
    targetObject: string;
    connector: string;
    action: string;
    /**
     * The incremental half, when `connectorSource.watermark` is declared:
     * `from` is the starting point sent as `query[param]`, the position the
     * latest committed run of this mapping stored less the re-read stretch
     * (`rereadSeconds` / `rereadAmount`), or `undefined` when none is
     * stored and the pull reads the full set; `committed` is the position this
     * run stored after its last page, absent when it stored none.
     */
    watermark?: { field: string; target: string; param: string; from: string | number | undefined; committed?: string | number };
    /** Records the pages carried. */
    pulled: number;
    /**
     * The import runner's counters for every page, summed. `results` holds a
     * sample of the refused rows, never one result per record read.
     */
    summary: ImportRunSummary;
    /** [ADR-0153 D3] What the run did about deletes; absent for a target that carries no provenance columns. */
    deletes?: SyncPullDeletes;
    /** [ADR-0153 D6] Whether the mapped source fields were judged. */
    drift: SyncDriftNote;
    /** [ADR-0153 D2] Rows an earlier pull refused that are still not written; absent for none. */
    openRefused?: { rows: number; atLeast: boolean };
    /** [ADR-0153 D7] Why the run ended `degraded`; absent when it ended `completed`. */
    degradedReason?: string;
    /** [ADR-0153 D7] The pull's `sys_sync_run` row; absent when no ledger keeps one. */
    syncRunId?: string;
}

/** `connectorSource` as a stored mapping carries it (raw; the spec shape is `MappingSchema.connectorSource`). */
interface ConnectorSourceLike {
    connector?: unknown;
    action?: unknown;
    input?: unknown;
    recordsPath?: unknown;
    watermark?: { field?: unknown; param?: unknown };
    paging?: unknown;
    deletePolicy?: unknown;
    deletedField?: unknown;
}

type PulledMapping = MappingArtifactLike & { connectorSource?: ConnectorSourceLike; datasourceSource?: unknown };

const first = (v: string | string[]): string => (Array.isArray(v) ? v[0] : v);

/**
 * The target field a `fieldMapping` entry copies `field` onto, unchanged —
 * the only entry whose target holds the pulled watermark value as it was
 * pulled. Any other transform (`constant`, `map`, `split`, `join`, `trim`,
 * `uppercase`, `lowercase`, `lookup`) writes something else, and a compound-field part is not a column a single
 * read can order by.
 */
function watermarkTarget(artifact: MappingArtifactLike, field: string): string | undefined {
    for (const entry of artifact.fieldMapping) {
        const transform = entry.transform ?? 'none';
        if (transform !== 'none') continue;
        if (first(entry.source) !== field) continue;
        const target = first(entry.target);
        if (typeof target === 'string' && target.length > 0 && !target.includes('.')) return target;
    }
    return undefined;
}

/**
 * [ADR-0150 D3, #32071] The refusal a by-name read threw, or `undefined` for
 * any other failure. Recognised by class and, as the runtime's `/meta` door
 * recognises it (`isPackageScopedRefusal`), by shape: `code ===
 * 'RESOURCE_CONFLICT'` with a `refusal` whose `status` is `'refused'`, which
 * is what reaches the pull when the error crossed a realm or a second copy of
 * `@objectstack/core` and `instanceof` cannot see it. The answer is the
 * error's own code, status and sentence.
 */
function packageScopedRefusalOf(err: unknown): { code: string; status: number; message: string } | undefined {
    if (err instanceof PackageScopedNameRefusedError) return { code: err.code, status: err.status, message: err.message };
    const thrown = err as {
        code?: unknown; status?: unknown; httpStatus?: unknown; message?: unknown;
        refusal?: { status?: unknown; message?: unknown };
    } | null | undefined;
    if (thrown?.code !== 'RESOURCE_CONFLICT' || thrown.refusal?.status !== 'refused') return undefined;
    const status = typeof thrown.status === 'number' ? thrown.status
        : typeof thrown.httpStatus === 'number' ? thrown.httpStatus : 409;
    const message = typeof thrown.message === 'string' && thrown.message ? thrown.message : String(thrown.refusal.message ?? '');
    return { code: thrown.code, status, message };
}

/**
 * Pull one `mapping`'s source and write what it returns. Throws
 * {@link ConnectorPullError} on every refusal: before anything is written, or
 * part-way through the read, with what was read before it kept.
 *
 * Every failed pull also logs ONE `warn` line naming the mapping and the
 * reason, then rethrows unchanged. A scheduled pull's caller is the job
 * runner, whose only record is the failed job run's `error`; without this
 * line a binding that can never pull failed on every tick and nothing in the
 * process log said so. `warn`, not `error`: nothing claims to be persisted
 * that is not (AGENTS.md, degradation log levels), and the caller still
 * receives the failure.
 */
export async function pullConnectorSource(
    deps: ConnectorPullDeps,
    opts: ConnectorPullOptions,
): Promise<ConnectorPullResult> {
    // The mapping first: the lease is held on the package that holds it.
    let mapping: ResolvedMapping | NotResolved;
    try {
        mapping = await resolveMapping(deps, opts);
    } catch (thrown) {
        mapping = { thrown };
    }
    if ('thrown' in mapping || !deps.leases) return pullHeld(deps, opts, mapping, undefined);
    let lease: HeldLease | ConnectorPullError;
    try {
        lease = await holdRunLease(deps, deps.leases, opts, mapping);
    } catch (err) {
        if (!(err instanceof ConnectorPullError)) throw err;
        lease = err;
    }
    if (lease instanceof ConnectorPullError) {
        // The run in the way keeps the record; a second one would say `failed`
        // about a mapping that is being pulled.
        if (lease.status === 409) {
            deps.logger.warn(`[Automation] ${lease.message}`, { mapping: opts.mapping, reason: lease.reason, ...(lease.runId ? { syncRunId: lease.runId } : {}) });
            throw lease;
        }
        return pullHeld(deps, opts, { thrown: lease }, undefined);
    }
    try {
        return await pullHeld(deps, opts, mapping, lease);
    } finally {
        await lease.release();
    }
}

/** What ended a pull before it had a mapping and its lease; the run's record says it. */
interface NotResolved {
    readonly thrown: unknown;
}

/**
 * [ADR-0153 D2] Hold the mapping's run lease (`./sync-lease.ts`), or refuse:
 * another run holds it (409), or the lock does not answer (503).
 */
async function holdRunLease(
    deps: ConnectorPullDeps,
    leases: SyncLeases,
    opts: ConnectorPullOptions,
    mapping: ResolvedMapping,
): Promise<HeldLease> {
    let scope: SyncRunScope;
    let lease: HeldLease | null;
    try {
        const organizationId = await leases.organizationOf(organizationOf(opts.context));
        scope = {
            mapping: opts.mapping,
            ...(mapping.holderPackage ? { mappingPackage: mapping.holderPackage } : {}),
            ...(organizationId ? { organizationId } : {}),
        };
        lease = await leases.run({ kind: 'mapping', ...scope });
    } catch (err) {
        logLeaseFailure(deps, opts.mapping, err);
        throw leaseUnavailable(opts.mapping, 'did not answer, so the pull did not start. Nothing was read. The next run asks again.');
    }
    if (lease) return lease;
    // The run in the way may not have written its row yet, or the row cannot be read: it is in the way all the same.
    const other = await deps.runs?.openRun?.(scope).catch(() => undefined);
    throw new ConnectorPullError(
        {
            code: 'RESOURCE_CONFLICT', status: 409, reason: other?.purge ? 'sync_purge_running' : 'pull_running',
            mapping: opts.mapping, ...(other ? { runId: other.id } : {}),
        },
        `Mapping "${opts.mapping}": ${other?.purge ? 'a purge of its rows' : 'another pull of it'} is running`
        + `${other ? ` (${SYNC_RUN_OBJECT} ${other.id})` : ''}, so this pull was skipped. Nothing was read.`,
    );
}

/** What a pull stopped by {@link leaseUnavailable} part-way leaves. A purge that ran beside the pull leaves no position held. */
const PULL_STOPPED = 'so the pull stopped there. What it wrote before stays written, and the next run reads again from the last position stored, or from the start where none is held.';

/** The lock of `./sync-lease.ts` failed the pull. */
function leaseUnavailable(mapping: string, what: string): ConnectorPullError {
    return new ConnectorPullError(
        { code: 'SERVICE_UNAVAILABLE', status: 503, reason: 'sync_lease_unavailable', mapping },
        `Mapping "${mapping}": the lock that keeps two pulls from writing the same rows twice ${what}`,
    );
}

/** The lock's own error: the refusal does not repeat it, and only here is it said. */
function logLeaseFailure(deps: ConnectorPullDeps, mapping: string, err: unknown): void {
    deps.logger.warn(`[Automation] mapping "${mapping}": the lock that keeps two pulls apart did not answer`, describeThrownForLog(err));
}

const leaseLost = (mapping: string): ConnectorPullError => leaseUnavailable(mapping, `was lost, ${PULL_STOPPED}`);

/**
 * {@link pullConnectorSource} once the run lease is held; a {@link NotResolved}
 * ends the run with what was thrown, on the run's record.
 */
async function pullHeld(
    deps: ConnectorPullDeps,
    opts: ConnectorPullOptions,
    mapping: ResolvedMapping | NotResolved,
    lease: HeldLease | undefined,
): Promise<ConnectorPullResult> {
    let run: SyncRunHandle;
    let result: ConnectorPullResult;
    try {
        run = await openSyncRun(deps, opts, 'thrown' in mapping ? undefined : mapping, lease);
    } catch (err) {
        logPullFailed(deps.logger, opts.mapping, err, undefined);
        throw err;
    }
    try {
        if ('thrown' in mapping) throw mapping.thrown;
        result = await pullOnce(deps, opts, run, mapping);
    } catch (err) {
        logPullFailed(deps.logger, opts.mapping, err, run);
        await closeFailedRun(deps, run, err);
        throw err;
    }
    await keepOpenRefused(deps, run);
    // [ADR-0153 D2] A refused row the position has passed is not asked for
    // again, so the mapping stays `degraded` until the row is written or a full
    // pull reads to its end without refusing it.
    const left = run.refused.left;
    if (left) result.openRefused = left;
    const degradedReason = pullDegradedReason({ pulled: result.pulled, summary: result.summary, left, markerMissingAt: run.markerMissingAt });
    if (degradedReason !== undefined) result.degradedReason = degradedReason;
    if (run.id) result.syncRunId = run.id;
    const status = degradedReason !== undefined ? 'degraded' : 'completed';
    const counts = countsOf(result);
    const deletes = result.deletes;
    if (deps.runs && run.id) {
        try {
            await deps.runs.close(run.id, {
                status,
                counts,
                drift: result.drift,
                ...(deletes ? { deletes: deletes.note } : {}),
                ...(deletes?.skippedNullWatermark !== undefined ? { skippedNullWatermark: deletes.skippedNullWatermark } : {}),
                refusedRows: run.refused.own,
                openRefusedCount: run.refused.openCount,
                ...(degradedReason !== undefined ? { degradedReason } : {}),
            });
        } catch (closeErr) {
            // The rows and the committed position are right; only the record of
            // how the run ended is not, so the pull still answers.
            deps.logger.error(
                `[Automation] the run record of mapping "${opts.mapping}" (${SYNC_RUN_OBJECT} ${run.id}) could not be closed `
                + `${status}: the row reads running, and the next boot closes it as interrupted although the pull ended. `
                + "Its rows and committed read position are right. Check that the data engine can write the table; the store's "
                + "own failure is in this record's meta.",
                undefined,
                { mapping: opts.mapping, syncRunId: run.id, cause: closeErr instanceof Error ? closeErr.name : typeof closeErr },
            );
        }
    }
    const committed = result.watermark?.committed;
    deps.logger.info(
        `[Automation] pull of mapping "${opts.mapping}" ${status}: read ${counts.read}, created ${counts.created}, `
        + `updated ${counts.updated}, refused ${counts.refused}`
        + (deletes ? `; deletes ${deletes.note}: marked ${deletes.marked}, cleared ${deletes.cleared}` : '')
        + (deletes?.skippedNullWatermark ? `, ${deletes.skippedNullWatermark} source row(s) with a NULL watermark` : '')
        + `; source columns ${result.drift}`
        + (committed !== undefined ? `; read position committed at ${String(committed)}` : '')
        + (run.id ? ` (${SYNC_RUN_OBJECT} ${run.id})` : '')
        + (run.markerMissingAt !== undefined ? `. No next-page marker at paging.nextPath "${run.markerMissingAt}"` : '')
        + (left ? `. ${leftRefusedSentence(left)}` : ''),
        { mapping: opts.mapping, status, ...counts, ...(run.id ? { syncRunId: run.id } : {}) },
    );
    return result;
}

/**
 * [ADR-0153 D2] The open rows as a run leaves them, on the run that holds the
 * position: the run itself once it stored one, else the run it resumed from.
 * Either writes them only when they changed since, and only while that run
 * still holds the position. A run that did neither replaces them: with its own
 * refusals, with what it carried when it is not known to have read everything,
 * and with what a run that stored a position meanwhile left open. A failure is
 * said and the pull still answers: what the run wrote is right, and an entry
 * left behind keeps the mapping `degraded`.
 */
async function keepOpenRefused(deps: ConnectorPullDeps, run: SyncRunHandle): Promise<void> {
    const { refused } = run;
    if (!deps.runs?.keepOpenRefused || !run.id) return;
    const holder = run.committed ? run.id : refused.resumedFrom;
    if (holder !== undefined && !refused.changed) return;
    try {
        if (holder === undefined) await run.mergeOpenRefused();
        await deps.runs.keepOpenRefused(run.scope, refused.stored, holder);
    } catch (err) {
        deps.logger.error(
            `[Automation] the rows pulls of mapping "${run.scope.mapping}" refused could not be stored on ${SYNC_RUN_OBJECT}: the `
            + 'list of rows still not written is the one from before this pull. The rows this pull wrote are right. Check that '
            + "the data engine can write the table; the store's own failure is in this record's meta.",
            undefined,
            { mapping: run.scope.mapping, syncRunId: run.id, cause: err instanceof Error ? err.name : typeof err },
        );
    }
}

/** The run counts of a pull that ended: what it read, and the import runner's tallies. */
function countsOf(result: ConnectorPullResult): SyncRunCounts {
    const s = result.summary;
    return {
        read: Number(result.pulled ?? 0),
        created: Number(s?.created ?? 0),
        updated: Number(s?.updated ?? 0),
        refused: Number(s?.errors ?? 0),
        marked: Number(result.deletes?.marked ?? 0),
        cleared: Number(result.deletes?.cleared ?? 0),
    };
}

/** The one line a refused or stopped pull ends with, counts included. */
function logPullFailed(logger: Logger, mapping: string, err: unknown, run: SyncRunHandle | undefined): void {
    const reason = err instanceof ConnectorPullError ? err.reason : 'failed';
    const message = err instanceof Error ? err.message : String(err);
    const p = run?.progress;
    logger.warn(
        `[Automation] pull of mapping "${mapping}" failed (${reason}): ${message}`
        + (p ? ` — read ${p.read}, created ${p.created}, updated ${p.updated}, refused ${p.refused}` : '')
        + (run?.id ? ` (${SYNC_RUN_OBJECT} ${run.id})` : ''),
        { mapping, reason, ...(run?.id ? { syncRunId: run.id } : {}) },
    );
}

/** The organization a pull runs in: the job's, carried as the context's `tenantId`. */
function organizationOf(context: unknown): string | undefined {
    const tenantId = isPlainObject(context) ? context.tenantId : undefined;
    return typeof tenantId === 'string' && tenantId.length > 0 ? tenantId : undefined;
}

/** [ADR-0153 D7] The package a package-scoped read resolved the mapping to, or none (the environment's own, or the platform's). */
function packageOfHolder(holder: PackageScopedHolder): string | undefined {
    return holder.kind === 'package' ? holder.packageId : undefined;
}

/**
 * [ADR-0153 D7] The package a no-package mapping read served the item from:
 * the answer's `packageId` (the resolved item's `_packageId`), when it names a
 * package. A row rehydrated from `sys_metadata` carries that table's name
 * there, and an item the compatibility API registered carries
 * {@link RUNTIME_COMPATIBILITY_PACKAGE_ID}: neither is a package, as core's
 * package-scoped resolution reads them, so neither keys a read position.
 */
function servedHolderPackage(answer: Record<string, unknown> | undefined): string | undefined {
    const id = answer?.packageId;
    if (typeof id !== 'string' || id === '' || id === SystemObjectName.METADATA || id === RUNTIME_COMPATIBILITY_PACKAGE_ID) {
        return undefined;
    }
    return id;
}

/** The longest `job_run_id` and `requested_by` the run record holds (their `maxLength`). */
const ORIGIN_TEXT_MAX = 255;

/**
 * What drove the pull, a job run or a person, as the request carries it: only what it
 * says, and only what the run record can hold. A `trigger` outside the
 * record's two values, or a `jobRunId` or `requestedBy` longer than its column, is left out
 * rather than failing the run record's open (and so the pull) on the store's
 * validation: the record then reads as a pull no job, or nobody, named.
 */
function originOf(opts: ConnectorPullOptions): SyncRunOrigin {
    const kept = (value: unknown): string | undefined =>
        typeof value === 'string' && value.length > 0 && value.length <= ORIGIN_TEXT_MAX ? value : undefined;
    const jobRunId = kept(opts.jobRunId);
    const requestedBy = kept(opts.requestedBy);
    const trigger = opts.trigger === 'schedule' || opts.trigger === 'manual' ? opts.trigger : undefined;
    return {
        ...(jobRunId ? { jobRunId } : {}),
        ...(requestedBy ? { requestedBy } : {}),
        ...(trigger ? { trigger } : {}),
    };
}

/**
 * Open the pull's run (ADR-0153 D7), with the job run that drove it. A ledger
 * that cannot write the row refuses the pull here, before anything is read.
 */
async function openSyncRun(
    deps: ConnectorPullDeps,
    opts: ConnectorPullOptions,
    mapping: ResolvedMapping | undefined,
    lease: HeldLease | undefined,
): Promise<SyncRunHandle> {
    const requested: SyncRunScope = { mapping: opts.mapping, organizationId: organizationOf(opts.context) };
    const progress: SyncRunCounts = { read: 0, created: 0, updated: 0, refused: 0 };
    const ledger = deps.runs;
    let targetObject: string | undefined;
    let organization: Promise<string | undefined> | undefined;
    const exclusively = async <T>(work: () => Promise<T>): Promise<T> => {
        if (!deps.leases || !lease) return work();
        let started = false;
        try {
            // Asked once a run: a pull that names no organization keeps the one it started with.
            organization ??= deps.leases.organizationOf(organizationOf(opts.context));
            return await deps.leases.write(lease, targetObject!, await organization, () => {
                started = true;
                return work();
            });
        } catch (err) {
            if (err instanceof SyncLeaseLostError) throw leaseLost(opts.mapping);
            if (started) throw err;
            if (err instanceof SyncWriteBusyError) {
                throw leaseUnavailable(opts.mapping,
                    `was held for ${SYNC_WRITE_WAIT_MS / 60_000} minutes by another pull or purge of rows of '${targetObject}', ${PULL_STOPPED}`);
            }
            logLeaseFailure(deps, opts.mapping, err);
            throw leaseUnavailable(opts.mapping, `did not answer, ${PULL_STOPPED}`);
        }
    };
    if (!ledger) {
        return {
            exclusively,
            id: undefined, scope: requested, progress, refused: new RefusedRows(undefined), committed: false,
            get targetObject() { return targetObject; },
            identify: (identity) => {
                if (identity.mappingPackage) requested.mappingPackage = identity.mappingPackage;
                targetObject = identity.targetObject;
            },
            refuseWhilePurged: async () => {},
            describe: async () => {},
            lastCommitted: async () => undefined,
            mergeOpenRefused: async () => {},
            commit: async () => {},
        };
    }
    let id: string;
    let scope: SyncRunScope;
    let committed = false;
    const openedAt = new Date();
    try {
        const opened = await ledger.open(
            { ...requested, ...(mapping?.holderPackage ? { mappingPackage: mapping.holderPackage } : {}) },
            openedAt, originOf(opts), mapping?.artifact.targetObject,
        );
        id = opened.id;
        // The run is scoped by the organization its row holds, not the one asked for.
        scope = { mapping: opts.mapping, ...(opened.organizationId ? { organizationId: opened.organizationId } : {}) };
    } catch {
        // The engine's own message may name the row it was handed.
        throw new ConnectorPullError(
            { code: 'SERVICE_UNAVAILABLE', status: 503, reason: 'run_record_unavailable', mapping: opts.mapping },
            `Mapping "${opts.mapping}": the run record (${SYNC_RUN_OBJECT}) could not be written, so the pull did not start: `
            + 'its read position could not be stored either. Nothing was read. Check that schema sync ran for '
            + `${SYNC_RUN_OBJECT}; the server log has the store's own failure.`,
        );
    }
    // Every later ledger call that fails stops the pull with the same reason,
    // never with the store's own message; the sentence says what was read.
    const unavailable = (what: string, after: string): ConnectorPullError => new ConnectorPullError(
        { code: 'SERVICE_UNAVAILABLE', status: 503, reason: 'run_record_unavailable', mapping: opts.mapping },
        `Mapping "${opts.mapping}": ${what} (${SYNC_RUN_OBJECT} ${id}). ${after} The server log has the store's own failure.`,
    );
    const nothingRead = 'Nothing was read.';
    const refused = new RefusedRows(id);
    const mergeOpenRefused = async (): Promise<void> => {
        for (const other of await ledger.openRefusedSince?.(id, scope, openedAt) ?? []) refused.merge(other);
    };
    return {
        id, scope, progress, refused, mergeOpenRefused, exclusively,
        get committed() { return committed; },
        get targetObject() { return targetObject; },
        identify: (identity) => {
            if (identity.mappingPackage) scope.mappingPackage = identity.mappingPackage;
            targetObject = identity.targetObject;
        },
        refuseWhilePurged: async () => {
            let purge: string | undefined;
            try {
                purge = targetObject === undefined ? undefined : await ledger.runningPurge?.(scope, targetObject);
            } catch {
                throw unavailable('the record of a running purge could not be read, so the pull did not start', nothingRead);
            }
            if (purge === undefined) return;
            throw new ConnectorPullError(
                { code: 'RESOURCE_CONFLICT', status: 409, reason: 'sync_purge_running', mapping: opts.mapping, runId: purge },
                `Mapping "${opts.mapping}": a purge is removing rows from '${targetObject}' (${SYNC_RUN_OBJECT} ${purge}), so the pull did not start. `
                + `${nothingRead} The next pull after the purge ends reads from the start.`,
            );
        },
        describe: async (d) => {
            try {
                await ledger.describe(id, {
                    ...d,
                    ...(scope.mappingPackage ? { mappingPackage: scope.mappingPackage } : {}),
                    ...(targetObject !== undefined ? { targetObject } : {}),
                });
            } catch {
                throw unavailable('the run record could not say what the pull reads, so the pull did not start', nothingRead);
            }
        },
        lastCommitted: async () => {
            try {
                return await ledger.lastCommitted(scope);
            } catch {
                throw unavailable('the read position the last run committed could not be read, so the pull did not start', nothingRead);
            }
        },
        ...(ledger.ownRuns ? {
            ownRuns: async (runIds: readonly string[]) => {
                try {
                    return await ledger.ownRuns!(scope, runIds);
                } catch {
                    throw unavailable(
                        'the records of the runs that wrote its rows could not be read, so the pull stopped while it was marking deletes',
                        'What it wrote before stays written.',
                    );
                }
            },
        } : {}),
        commit: async (position) => {
            if (lease && !lease.isHeld()) throw leaseLost(opts.mapping);
            try {
                // [ADR-0153 D2] A run that pulled this mapping at the same time
                // and committed first hands its open rows over with the position.
                await mergeOpenRefused();
                await ledger.commit(id, scope, position, refused.stored);
                committed = true;
                refused.changed = false;
            } catch {
                throw unavailable(
                    `the read position ${String(position)} the pull reached could not be stored, so the pull stopped there`,
                    'What it wrote before stays written, and the next run reads again from the last position stored, or from the start where none is held.',
                );
            }
        },
    };
}

/**
 * Close a run whose pull threw: `failed`, with the refusal's reason and
 * sentence. Any other error is not the platform's own text (a driver's or an
 * upstream's may name rows or hosts), so the record keeps only its code and
 * points at the log. A close that cannot be written leaves the row `running`
 * until the next boot closes it as interrupted: said once, at `error`.
 */
async function closeFailedRun(deps: ConnectorPullDeps, run: SyncRunHandle, err: unknown): Promise<void> {
    if (!deps.runs || !run.id) return;
    if (run.committed) await keepOpenRefused(deps, run);
    const refusal = err instanceof ConnectorPullError ? err : undefined;
    const code = typeof (err as { code?: unknown } | null)?.code === 'string' ? (err as { code: string }).code : undefined;
    try {
        await deps.runs.close(run.id, {
            status: 'failed',
            counts: run.progress,
            refusedRows: run.refused.own,
            failureReason: refusal ? refusal.reason : 'failed',
            failure: refusal
                ? refusal.message
                : `The pull stopped on an error that is not the platform's own${code && /^[A-Z][A-Z0-9_]*$/.test(code) ? ` (${code})` : ''}; `
                    + 'the server log of this run has it. Rows written before it stay written.',
        });
    } catch (closeErr) {
        deps.logger.error(
            `[Automation] the run record of mapping "${run.scope.mapping}" (${SYNC_RUN_OBJECT} ${run.id}) could not be closed after `
            + 'its pull failed: the row reads running, and stays so until the next boot closes it as interrupted. Its committed '
            + "read position is unaffected. Check that the data engine can write the table; the store's own failure is in this "
            + "record's meta.",
            undefined,
            { mapping: run.scope.mapping, syncRunId: run.id, cause: closeErr instanceof Error ? closeErr.name : typeof closeErr },
        );
    }
}

/** The mapping of one pull, and the package that holds it (ADR-0150 D3); none for the environment's own. */
interface ResolvedMapping {
    artifact: PulledMapping;
    holderPackage?: string;
}

/** Read the pulled mapping as its caller names it, or refuse. */
async function resolveMapping(deps: ConnectorPullDeps, opts: ConnectorPullOptions): Promise<ResolvedMapping> {
    const { protocol } = deps;
    const mappingName = opts.mapping;
    const refuse = (code: string, status: number, reason: ConnectorPullRefusalReason, message: string): never => {
        throw new ConnectorPullError({ code, status, reason, mapping: mappingName }, message);
    };
    // [ADR-0150 D3, #32071] `mapping` is addressed by `(package, name)`.
    //
    // - A caller of a package (`callerPackageId`, which the job binder sets to
    //   the package that declares the job) reads from that package: its own
    //   mapping, else the one holder in its declared closure plus `sys`. A
    //   name held twice in that reach, or held only outside it, is refused
    //   naming every candidate.
    // - A caller with no package reads as the import door reads a
    //   `mappingName`: the environment's own mapping, else the one package
    //   holder; a name two packages hold is refused naming both.
    //
    // A refusal fails the pull with its own code, status and sentence — ⛔
    // never as "no mapping is registered", and never by pulling through
    // whichever package's mapping came first.
    const callerPackageId = typeof opts.callerPackageId === 'string' && opts.callerPackageId !== ''
        ? opts.callerPackageId
        : undefined;
    let artifact: PulledMapping | undefined;
    // [ADR-0153 D7] The package that holds the mapping, as this read resolved
    // it: the run's read position is kept per holder, beside the name.
    let holderPackage: string | undefined;
    const byPackage = callerPackageId !== undefined ? deps.mappingByPackage?.(mappingName, callerPackageId) : undefined;
    if (byPackage !== undefined) {
        if (byPackage.status === 'refused') {
            const refused = new PackageScopedNameRefusedError(byPackage);
            return refuse(refused.code, refused.status, 'mapping_name_refused', `Mapping "${mappingName}": ${refused.message}`);
        }
        if (byPackage.status === 'resolved') {
            artifact = byPackage.item as PulledMapping;
            holderPackage = packageOfHolder(byPackage.holder);
        }
    } else {
        try {
            const res = await protocol.getMetaItem({ type: 'mapping', name: mappingName }) as Record<string, unknown> | undefined;
            artifact = res?.item as PulledMapping | undefined;
            holderPackage = servedHolderPackage(res);
        } catch (err) {
            const refused = packageScopedRefusalOf(err);
            if (refused) {
                return refuse(refused.code, refused.status, 'mapping_name_refused', `Mapping "${mappingName}": ${refused.message}`);
            }
            /* anything else is treated as not found below */
        }
    }
    if (!isPlainObject(artifact) || !Array.isArray(artifact.fieldMapping) || typeof artifact.targetObject !== 'string') {
        return refuse('MAPPING_NOT_FOUND', 404, 'mapping_not_found', `No mapping artifact named "${mappingName}" is registered`);
    }
    return { artifact, ...(holderPackage ? { holderPackage } : {}) };
}

async function pullOnce(
    deps: ConnectorPullDeps,
    opts: ConnectorPullOptions,
    run: SyncRunHandle,
    resolved: ResolvedMapping,
): Promise<ConnectorPullResult> {
    const { protocol, registry, logger } = deps;
    const { context, environmentId } = opts;
    const mappingName = opts.mapping;
    const refuse = (
        code: string,
        status: number,
        reason: ConnectorPullRefusalReason,
        message: string,
    ): never => {
        throw new ConnectorPullError({ code, status, reason, mapping: mappingName }, message);
    };
    const refuseWith = (failure: MappingFailure, reason: ConnectorPullRefusalReason): never =>
        refuse(failure.code, failure.status, reason, `Mapping "${mappingName}": ${failure.error}`);

    const { artifact, holderPackage } = resolved;
    run.identify({ ...(holderPackage ? { mappingPackage: holderPackage } : {}), targetObject: artifact.targetObject });
    await run.refuseWhilePurged();
    // [ADR-0153 D1] A datasource source is the other way in: a federated
    // object read in windows (`./datasource-pull.ts`). The mapping's schema
    // refuses carrying both sources, so whichever it carries is the one read.
    if (isPlainObject(artifact.datasourceSource)) {
        return pullDatasourceSource(deps, opts, artifact as PulledMapping & { datasourceSource: Record<string, unknown> }, run);
    }
    const source = artifact.connectorSource;
    if (!isPlainObject(source) || typeof source.connector !== 'string' || typeof source.action !== 'string') {
        return refuse(
            'VALIDATION_ERROR', 400, 'no_connector_source',
            `Mapping "${mappingName}" declares no source, so there is nothing to pull; add `
            + '`connectorSource: { connector, action }` naming a rest or openapi connector, or '
            + '`datasourceSource: { object, watermark: { field, start } }` naming the federated object it copies',
        );
    }
    const connector = source.connector;
    const action = source.action;
    const objectName = artifact.targetObject;

    // 2. The connector: a DECLARED rest/openapi instance, and its action.
    const { handler, provider, instancePackage } = readableConnectorAction(deps, { connector, action, callerPackageId: holderPackage ?? null }, {
        reads: `Mapping "${mappingName}" pulls from`,
        calls: `Mapping "${mappingName}" calls`,
        act: 'a pull',
        nothing: 'nothing was pulled',
    }, refuse);

    // 3. The write semantics, checked as the import door checks them.
    const writeMode: 'insert' | 'update' | 'upsert' =
        artifact.mode === 'update' || artifact.mode === 'upsert' ? artifact.mode : 'insert';
    const matchFields = Array.isArray(artifact.upsertKey)
        ? artifact.upsertKey.filter((f): f is string => typeof f === 'string' && f.length > 0)
        : [];
    if (writeMode !== 'insert' && matchFields.length === 0) {
        return refuse(
            'VALIDATION_ERROR', 400, 'upsert_key_empty',
            `Mapping "${mappingName}" writes in mode "${writeMode}" but declares no upsertKey; `
            + 'name the field(s) that match a pulled record to a stored one',
        );
    }
    for (const entry of artifact.fieldMapping) {
        if (entry?.transform === 'javascript') {
            return refuse(
                'UNSUPPORTED_TRANSFORM', 400, 'unsupported_transform',
                `Mapping "${mappingName}" uses transform "javascript", which a pull does not execute (no server-side sandbox)`,
            );
        }
    }
    // [ADR-0153 D2] The paging convention, and D4's `upsert`, judged again for a
    // mapping no parse saw: a pull that starts from a committed position, or
    // stops between pages, reads rows again, and `insert` would copy them twice.
    const paging = connectorPagingOf(source.paging);
    if (typeof paging === 'string') {
        return refuse('VALIDATION_ERROR', 400, 'paging_unhonourable', `Mapping "${mappingName}": ${paging}. Nothing was pulled.`);
    }
    const pagedBy = paging && paging.style !== 'none' ? paging.param : undefined;
    if (pagedBy !== undefined && isPlainObject(source.watermark) && source.watermark.param === pagedBy) {
        return refuse('VALIDATION_ERROR', 400, 'paging_unhonourable',
            `Mapping "${mappingName}": connectorSource.watermark.param and connectorSource.paging.param are both '${pagedBy}', so each `
            + 'page would be asked for in place of the starting point. Name the query parameter the read action receives each on. '
            + 'Nothing was pulled.');
    }
    if (writeMode === 'insert' && (source.watermark !== undefined || pagedBy !== undefined)) {
        return refuse(
            'VALIDATION_ERROR', 400, 'write_mode_unhonourable',
            `Mapping "${mappingName}" writes in mode "insert", but its connectorSource declares `
            + `${source.watermark !== undefined ? 'a watermark' : 'paging'}: such a pull reads the same records again, and insert `
            + "would add a second copy of each. Write mode: 'upsert' and name the upsertKey field the source key is copied onto.",
        );
    }
    // [ADR-0153 D3] The incremental-`mark` refusal, judged again for a mapping no parse saw.
    const deletePolicy = syncDeletePolicyOf(source);
    const unhonourable = syncDeletePolicyRefusal(source) ?? incrementalSourceDeleteRefusal('connectorSource', source);
    if (unhonourable) {
        return refuse('VALIDATION_ERROR', 400, 'delete_policy_unhonourable', `Mapping "${mappingName}": ${unhonourable}`);
    }

    // 4. The parameters the pull adds to `input.query`: the watermark, whose
    //    value is copied onto the target field it is committed from, and the page.
    const declaredWatermark = isPlainObject(source.watermark) ? source.watermark : undefined;
    let watermark: ConnectorSourcePullOutcome['watermark'];
    if (declaredWatermark) {
        const field = String(declaredWatermark.field);
        const param = String(declaredWatermark.param);
        const target = watermarkTarget(artifact, field);
        if (!target) {
            return refuse(
                'VALIDATION_ERROR', 400, 'watermark_field_unmapped',
                `Mapping "${mappingName}" declares watermark.field "${field}", but no fieldMapping entry copies `
                + `"${field}" unchanged onto a field of "${objectName}"; the next pull's starting point is the highest `
                + 'value a pull wrote to that target field, so map it (transform `none`)',
            );
        }
        watermark = { field, target, param, from: undefined };
    }
    if (watermark || pagedBy !== undefined) {
        const adds = watermark ? `watermark parameter "${watermark.param}"` : `paging parameter "${pagedBy}"`;
        if (source.input !== undefined && !isPlainObject(source.input)) {
            return refuse(
                'VALIDATION_ERROR', 400, 'input_query_not_object',
                `Mapping "${mappingName}" declares connectorSource.input as ${shapeOf(source.input)}; it must be an object`,
            );
        }
        const query = isPlainObject(source.input) ? source.input.query : undefined;
        if (query !== undefined && !isPlainObject(query)) {
            return refuse(
                'VALIDATION_ERROR', 400, 'input_query_not_object',
                `Mapping "${mappingName}" declares connectorSource.input.query as ${shapeOf(query)}; the ${adds} `
                + 'is added to it, so it must be an object',
            );
        }
    }

    // 5. The object's definition — the door's read, for the target refusal,
    //    compound-part assembly and cell coercion alike.
    let schema: unknown;
    let schemaReadFailed = false;
    try {
        const r = await protocol.getMetaItem({ type: 'object', name: objectName }) as Record<string, unknown> | undefined;
        schema = r?.item;
        if (!schema && typeof protocol.getObjectSchema === 'function') {
            schema = await protocol.getObjectSchema(objectName, environmentId);
        }
    } catch {
        // Judged below: a read that failed is told apart from an object that is not registered.
        schemaReadFailed = true;
    }
    // [ADR-0153 D4] The provenance columns are the pull's to stamp, never a
    // mapping's to write.
    const mappedSync = mappedSyncProvenanceTarget(artifact.fieldMapping);
    if (mappedSync) {
        return refuse('VALIDATION_ERROR', 400, 'mapping_target_refused',
            `Mapping "${mappingName}": fieldMapping writes '${mappedSync}', a sync-in provenance column the pull stamps `
            + 'itself (ADR-0153 D4); remove that entry.');
    }
    // A target whose definition this run cannot read is refused before the
    // call: whether its rows owe the provenance stamps is a question of its
    // definition, and a row written without them could never be marked or
    // repaired by a later run. (The datasource pull refuses the same way.)
    if (!isPlainObject(schema)) {
        // [slice-5 review N9] A failed metadata read is not a mapping defect:
        // the sentence says which of the two happened.
        return refuse('VALIDATION_ERROR', 400, 'mapping_target_refused',
            `Mapping "${mappingName}": the definition of targetObject '${objectName}' could not be read, so the pull `
            + 'cannot tell which provenance columns its rows carry (ADR-0153 D4). '
            + (schemaReadFailed
                ? 'The metadata read failed, which may pass: run the pull again, and if it keeps failing, the server log '
                    + 'has the metadata service\'s own failure.'
                : 'No object of that name is registered: register the object, then run the pull again.'));
    }
    // [ADR-0153 D4] A sourced mapping targets a `synced` object. `defineStack`
    // refuses any other; this judges the mapping no build saw.
    if (schema.managedBy !== 'synced') {
        return refuse('VALIDATION_ERROR', 400, 'mapping_target_refused',
            `Mapping "${mappingName}": ${targetNotSynced(objectName, schema.managedBy)}`);
    }
    const external = externalPullTargetRefusal(objectName, schema);
    if (external) return refuse('VALIDATION_ERROR', 400, 'mapping_target_refused', `Mapping "${mappingName}": ${external}`);
    // A `synced` target carries the provenance columns (the plan injects them)
    // and gets them stamped. One that withholds every injected column
    // (`systemFields: false`) is written unstamped, and cannot carry a delete
    // mark (D3).
    const stampsProvenance = carriesSyncProvenanceColumns(schema);
    if (deletePolicy.policy === 'mark' && !stampsProvenance) {
        return refuse('VALIDATION_ERROR', 400, 'mapping_target_refused', `Mapping "${mappingName}": ${targetWithoutSyncColumns(objectName)}`);
    }
    const refusedTarget = refuseUnknownMappingTargets(artifact, objectName, schema);
    if (refusedTarget) return refuseWith(refusedTarget, 'mapping_target_refused');
    // [ADR-0153 D2] The re-read stretch, judged again for a mapping no build saw.
    const unmoved = rereadStretchRefusal('connectorSource', source, watermark
        ? { field: `target field '${watermark.target}'`, type: String(fieldOf(schema, watermark.target)?.type) } : undefined);
    if (unmoved) return refuse('VALIDATION_ERROR', 400, 'reread_unhonourable', `Mapping "${mappingName}": ${unmoved.message} Nothing was pulled.`);

    // 6. [ADR-0153 D2, D7] Where the pull starts: the position the latest
    //    committed run stored, less the re-read stretch, or the source's start.
    const previous = watermark || paging === undefined ? await run.lastCommitted() : undefined;
    let start: ConnectorReadStart | undefined;
    if (watermark) {
        start = startingPosition(previous, { connector, targetObject: objectName, target: watermark.target }, schema, stretchOf(declaredWatermark));
        watermark.from = start?.from;
        if (previous && watermark.from !== undefined) run.refused.resume(previous.runId, previous.openRefused);
    }
    // [ADR-0153 D2, D3] A full pull with no declared paging may have been
    // answered a first page only: the rows it was not sent stay on the list.
    const keepUnsent = (position: SyncRunPosition | undefined): void => {
        if (position?.openRefused && position.source === connector && position.targetObject === objectName) run.refused.merge(position.openRefused);
    };
    if (paging === undefined && watermark?.from === undefined) keepUnsent(previous);
    const inputSchema = findConnectorActionInputSchema(registry, connector, action, instancePackage);
    // [#34151] A first pull holds no starting point, so the watermark parameter
    // is not sent and the judgment above cannot see whether the action
    // declares it; every later pull sends it and is refused if it does not.
    // Asked here alone, so the author learns it on the green first run, once
    // per first pull, as a warn: this adds no refusal.
    if (watermark && watermark.from === undefined
        && judgeConnectorInput(inputSchema, { query: { [watermark.param]: '' } })?.undeclaredKey === true) {
        logger.warn(
            `[Automation] connector pull: mapping "${mappingName}" pulls the full set this time, but every later `
            + `pull will be refused: it adds the watermark parameter '${watermark.param}' to input.query once a `
            + `pull has stored a read position, and '${connector}.${action}' does not declare it. Declare '${watermark.param}' `
            + 'as an in: query parameter of the operation (for an openapi connector, in its OpenAPI document).',
        );
    }
    // [ADR-0153 D7] The run record says where it reads.
    await run.describe({
        sourceKind: 'connector',
        source: connector,
        ...(watermark ? { watermarkField: watermark.target } : {}),
        ...(watermark?.from !== undefined ? { from: watermark.from } : {}),
    });
    logger.info(
        `[Automation] connector pull: mapping "${mappingName}" ← ${connector}.${action}`
        + (watermark ? ` (watermark ${watermark.target} from ${watermark.from === undefined ? 'the start' : String(watermark.from)}`
            + `${start && start.from !== start.resumed ? `, a re-read stretch below the committed position ${String(start.resumed)}` : ''})` : ''),
    );

    // [ADR-0153 D6] The mapped source fields. A shape the operation declares is
    // judged here, before the call; with none, the records are, below.
    const mapped = mappedSourceFields(artifact);
    const recordsPath = typeof source.recordsPath === 'string' ? source.recordsPath : 'body';
    const declared = provider === 'openapi'
        ? declaredRecordFields(declaredOutputSchema(registry, connector, action, instancePackage), recordsPath)
        : undefined;
    const deletedField = deletePolicy.policy === 'mark' ? deletePolicy.deletedField : undefined;
    const undeclared = declared
        ? [...new Set([...mapped.keys(), ...(deletedField === undefined ? [] : [deletedField])])].filter((field) => !declared.has(field)) : [];
    if (undeclared.length > 0) {
        return refuse('INTEGRATION_ERROR', 502, 'source_column_missing', connectorColumnMissing(
            mappingName, undeclared, mapped,
            `the response '${connector}.${action}' declares in its OpenAPI document gives a record at "${recordsPath}" no field`,
            'If the source still sends it, declare it in the document; if not, restore it',
            deletedField,
        ));
    }

    opts.onReading?.(run.id);

    // 7. Read each page, project it and write it — the import door's pipeline
    //    and runner, with the door's defaults for every knob `connectorSource`
    //    does not declare.
    const trimWhitespace = true;
    const readContext = context ?? { isSystem: true };
    // [ADR-0153 D4] Stamped onto a `synced` target, and written with the
    // pull's mark — the one context the engine admits a `_sync_` column from —
    // as the system when the caller handed no context: the columns are
    // `readonly`, which only a system write keeps.
    const writeContext = stampsProvenance ? markSyncPullWrite(readContext) : context;
    const metaMap = buildFieldMetaMap(schema);
    // [ADR-0153 D8] A row that names another organization than the job's is refused.
    const writes = writesInOrganization(protocol, schema, writeContext, mappingName);
    // [ADR-0153 D2, D3] Taken before the first call: every row the run writes is
    // stamped at or after it, and no date position is committed past it.
    const runStartedAt = new Date().toISOString();
    const marker = stampsProvenance
        ? new SyncDeleteMarker({
            protocol, ...(environmentId ? { environmentId } : {}), rows: syncSourceRowsOf(run), targetObject: objectName,
            policy: deletePolicy, readContext, writeContext, runStartedAt, exclusively: run.exclusively,
        })
        : undefined;
    const summary = emptySummary();
    let blankKeys = 0;
    let pages = 0;
    // [ADR-0153 D6] With no declared shape, a full pull is judged by its
    // records: a mapped field none of them carries is gone. That is known only
    // at the end of the read, so the pages are held, unwritten, until every
    // mapped field has been seen: on a healthy source, usually none at all.
    // Past HELD_RECORDS_MAX nothing is kept: the read goes on for the fields
    // alone, and once it has seen them all the source is read again from its
    // start and written page by page. One page is held whatever its size.
    // A field that fills the match key is left to #31810's row error, which a
    // blank match key stays whatever the pull: each such row is refused.
    const judgesRecords = declared === undefined && watermark?.from === undefined;
    const unseen = new UnseenFields(judgesRecords
        ? [...mapped].filter(([, targets]) => !targets.some((t) => matchFields.includes(t))).map(([field]) => field)
        : []);
    const held: ConnectorPage[] = [];
    let heldRecords = 0;
    let keepsPages = true;
    const land = async (page: ConnectorPage): Promise<void> => {
        const rows = stampsProvenance
            ? stampSyncProvenance(page.rows, matchFields, {
                source: syncSourceOf(mappingName, run.scope.mappingPackage), runId: run.id, pulledAt: new Date().toISOString(),
            })
            : page.rows;
        await run.exclusively(async () => {
            const ran = await runImport({
                p: writes,
                objectName,
                environmentId,
                context: writeContext,
                rows: rows as Array<Record<string, any>>,
                metaMap,
                writeMode,
                matchFields,
                dryRun: false,
                runAutomations: true,
                treatAsHistorical: false,
                trimWhitespace,
                createMissingOptions: false,
                // [#31810] Never create a record whose match key is blank: a source that
                // stopped sending the key field would otherwise re-create every changed
                // record with an empty key on each pull. The runner skips such a row;
                // the pull then counts it as an error (below).
                skipBlankMatchKey: true,
            });
            const refused = refuseBlankMatchKeys(ran, mappingName, matchFields);
            blankKeys += refused.count;
            addBatch(summary, refused.summary);
            run.refused.add(rows, matchFields, refused.summary.results);
            // [ADR-0153 D7] What a run that stops part-way is closed with.
            run.progress.created = summary.created;
            run.progress.updated = summary.updated;
            run.progress.refused = summary.errors;
            // [ADR-0153 D3] `deletedField` marks and clears, row by row.
            if (deletedField !== undefined && (declared || page.records.some((record) => Object.prototype.hasOwnProperty.call(record, deletedField)))) {
                marker?.sawDeletedField();
            }
            try {
                await marker?.afterBatch(page.records, rows, rows.map((_, i) => {
                    const r = refused.summary.results[i];
                    return r?.ok === true && (r.action === 'created' || r.action === 'updated');
                }));
            } finally {
                // Counted also where the marking stopped part-way: those rows stay marked.
                run.progress.marked = marker?.marked ?? 0;
                run.progress.cleared = marker?.cleared ?? 0;
            }
        });
    };
    // [ADR-0143 D4] A connector holds one connection per organization and never
    // chooses one itself: it is told the organization the run is recorded under.
    const automation: AutomationContext = {
        ...opts.automation,
        ...(run.scope.organizationId ? { tenantId: run.scope.organizationId } : {}),
    };
    const readPages = () => readConnectorPages({
        mapping: mappingName,
        at: `${connector}.${action}`,
        input: isPlainObject(source.input) ? source.input : {},
        ...(watermark ? { watermark: { param: watermark.param, from: watermark.from } } : {}),
        paging,
        recordsPath,
        inputSchema,
        matchFields,
        refuse,
        unwritten: () => held.length > 0 || !keepsPages,
        call: (input) => handler(input, { variables: new Map(), automation, logger }),
        project: (records, number) => {
            // [ADR-0153 D6] A record with no watermark value: the source
            // stopped sending the field, and a position committed past the
            // record would claim it was read in order.
            const unmarked = watermark ? records.findIndex((r) => isBlankValue(r[watermark.field])) : -1;
            if (unmarked >= 0) {
                return refuse(
                    'INTEGRATION_ERROR', 502, 'source_watermark_missing',
                    `Mapping "${mappingName}": record ${unmarked} of page ${number} from ${connector}.${action} has no value at `
                    + `watermark.field "${watermark?.field}", so where the next pull starts cannot be told. ${leftBehind(number, held.length > 0 || !keepsPages)} Check that `
                    + 'the source still sends the field on every record, or name the field that holds its last-modified value.',
                );
            }
            const applied = applyMappingToRows(records, artifact, { objectSchema: schema, trimWhitespace });
            return applied.ok ? applied.rows : refuseWith(applied, 'mapping_apply_refused');
        },
    });
    for (let reading = true; reading;) {
        reading = false;
        run.progress.read = 0;
        for await (const page of readPages()) {
            pages = page.number;
            run.progress.read += page.records.length;
            // A read that starts from a stored position is left as it was: only a
            // read whose marker was found stores one, and the changes since then
            // are often one page, on which many sources leave the marker out.
            if (page.markerMissing && watermark?.from === undefined && run.markerMissingAt === undefined && paging && paging.style !== 'none') {
                run.markerMissingAt = paging.nextPath;
                // As with no paging declared: the rows it was not sent stay on the list.
                keepUnsent(previous ?? await run.lastCommitted());
            }
            if (unseen.see(page.records)) {
                if (!keepsPages) {
                    // Every field is there, and the pages before this one were let go: read them again.
                    keepsPages = reading = true;
                    break;
                }
                for (let next = held.shift(); next; next = held.shift()) await land(next);
                await land(page);
                continue;
            }
            if (!keepsPages) continue;
            if (held.length > 0 && heldRecords + page.records.length > HELD_RECORDS_MAX) {
                keepsPages = false;
                held.length = 0;
                logger.warn(
                    `[Automation] connector pull: mapping "${mappingName}" read ${run.progress.read} records and none of them carries `
                    + `${unseen.names.map((f) => `'${f}'`).join(', ')}, which fieldMapping reads. The pull holds at most ${HELD_RECORDS_MAX} `
                    + 'records unwritten, so it now reads on without keeping them, and reads the source a second time if a later record '
                    + 'carries the field. If the source leaves the field out of records that hold no value, have it send null, or remove '
                    + 'the fieldMapping entry.',
                );
                continue;
            }
            held.push(page);
            heldRecords += page.records.length;
        }
    }
    if (held.length > 0 || !keepsPages) {
        return refuse('INTEGRATION_ERROR', 502, 'source_column_missing', connectorColumnMissing(
            mappingName, unseen.names, mapped,
            `none of the ${run.progress.read} record(s) this full pull read from ${connector}.${action} carries`,
            'Restore the field at the source',
        ));
    }
    const drift: SyncDriftNote = declared ? 'judged'
        : !judgesRecords ? 'unjudged, incremental pull' : pages === 0 ? 'unjudged, no rows read' : 'judged';
    const pulled = run.progress.read;
    if (pages > 1) logger.info(`[Automation] connector pull: mapping "${mappingName}" read ${pulled} record(s) in ${pages} pages`);
    if (run.markerMissingAt !== undefined) {
        logger.warn(
            `[Automation] connector pull: mapping "${mappingName}" read ${pulled} record(s) from ${connector}.${action}, and the answer holds `
            + `nothing at paging.nextPath "${run.markerMissingAt}", so the pull could not tell whether the source has more and read no further `
            + `page. The records it read are written; no row was marked deleted for being absent${watermark ? ', and no read position was stored' : ''}. `
            + 'Check the path against the source\'s answer: it starts at the action\'s result, so a key of the response body starts with "body.". '
            + 'If the path is right and the source leaves the key out when everything fits on one page, this ends once an answer holds the key.',
            { mapping: mappingName, nextPath: run.markerMissingAt, ...(run.id ? { syncRunId: run.id } : {}) },
        );
    } else if (paging === undefined && pulled > 0) {
        logger.warn(
            `[Automation] connector pull: mapping "${mappingName}" declares no connectorSource.paging, so the pull read one answer of `
            + `${connector}.${action}, ${pulled} record(s), and cannot tell whether the source has more. Declare how the source pages, or `
            + "paging: { style: 'none' } when one answer is the whole set.",
            { mapping: mappingName, ...(run.id ? { syncRunId: run.id } : {}) },
        );
    }

    // 8. The read reached its end. [ADR-0153 D3] On a full pull of a source
    //    that says when it is complete, mark every row it did not read.
    let deletes: SyncPullDeletes | undefined;
    if (marker) {
        let note: SyncDeletesNote;
        if (deletePolicy.policy === 'ignore') note = 'ignored';
        else if (declaredWatermark) note = 'by deletedField';
        else if (paging === undefined) note = 'unjudged, no paging declared';
        else if (run.markerMissingAt !== undefined) note = 'unjudged, next page marker not found';
        else if (!marker.canMarkAbsent()) note = 'unjudged, rows refused';
        else {
            try {
                await marker.markAbsent();
            } finally {
                // Counted also where the marking stopped part-way: those rows stay marked.
                run.progress.marked = marker.marked;
                run.progress.cleared = marker.cleared;
            }
            note = 'judged';
        }
        note = marker.noteOf(note);
        deletes = { note, marked: marker.marked, cleared: marker.cleared };
    }
    if (blankKeys > 0) {
        logger.warn(
            `[Automation] connector pull: mapping "${mappingName}" — ${blankKeys} pulled record(s) carry no value for `
            + `upsertKey ${matchFields.join(' + ')} and were not written; check that ${connector}.${action} still sends `
            + 'the field fieldMapping copies onto it',
        );
    }
    // 9. [ADR-0153 D2] The one commit, never past the instant the read began on
    //    a date target. A run that wrote no row, or none above the position it
    //    resumed from, leaves that position where it was. Nor does one that found
    //    no next-page marker store one: a position past records on pages it never
    //    read would lose them to every later pull, also once the path is corrected.
    if (watermark && run.id && run.markerMissingAt === undefined && summary.created + summary.updated > 0) {
        const committed = await positionToCommit({
            protocol, context: readContext, environmentId, targetObject: objectName, targetSchema: schema, target: watermark.target,
            resumed: start?.resumed, writtenBy: stampsProvenance ? run.id : undefined, readBegan: runStartedAt,
        });
        if (committed !== undefined) {
            await run.commit(committed);
            watermark.committed = committed;
        }
    }

    return {
        source: 'connector',
        mapping: mappingName,
        targetObject: objectName,
        connector,
        action,
        ...(watermark ? { watermark } : {}),
        pulled,
        summary,
        ...(deletes ? { deletes } : {}),
        drift,
    };
}

/** What {@link readableConnectorAction} answers: the action of the one instance the name means, ready to be called. */
export interface ReadableConnectorAction {
    handler: ConnectorActionHandler;
    provider: string;
    /** The instance's package (`null`: of no package); `undefined` where the registry reads by bare name. */
    instancePackage: string | null | undefined;
}

/**
 * The one instance `connector` means for `callerPackageId`, and its `action`,
 * when a pull can read through it: a DECLARED `rest` / `openapi` instance that
 * is ready. Anything else is refused, in `words`.
 *
 * [ADR-0150 D9, #31699] `connectorSource.connector` is a bare name the mapping
 * writes, so it resolves from the package that holds the mapping (a mapping no
 * package holds: as a caller with no package), as a flow's `connector_action`
 * resolves from the flow's package. Two packages may each declare an instance
 * of one name: the pull reads exactly the instance the name resolves to, and a
 * name that resolves to no single instance is refused naming every candidate,
 * never pulled through one.
 */
export function readableConnectorAction(
    deps: Pick<ConnectorPullDeps, 'registry' | 'providerOf'>,
    read: { connector: string; action: string; callerPackageId: string | null },
    words: { reads: string; calls: string; act: string; nothing: string },
    refuse: (code: string, status: number, reason: ConnectorPullRefusalReason, message: string) => never,
): ReadableConnectorAction {
    const { registry } = deps;
    const { connector, action, callerPackageId } = read;
    const named = `${words.reads} connector "${connector}"`;
    let instancePackage: string | null | undefined;
    let noInstance = false;
    if (typeof registry.resolveConnectorInstanceFor === 'function') {
        const meant = registry.resolveConnectorInstanceFor(connector, callerPackageId);
        if (meant.status === 'refused') {
            const refused = new PackageScopedNameRefusedError(meant.refusal);
            return refuse(refused.code, refused.status, 'connector_name_refused', `${named}: ${refused.message}`);
        }
        // `none` reads as not registered below.
        if (meant.status === 'instance') instancePackage = meant.packageId;
        else noInstance = true;
    }
    const origin = noInstance ? undefined : registry.getConnectorOrigin(connector, instancePackage);
    if (origin === undefined) {
        return refuse(
            'VALIDATION_ERROR', 400, 'connector_not_registered',
            `${named}, which is not registered; declare it as a \`connectors[]\` entry with provider \`rest\` or \`openapi\``,
        );
    }
    if (origin !== 'declarative') {
        return refuse(
            'VALIDATION_ERROR', 400, 'connector_plugin_origin',
            `${named}, which a plugin registered in code, not a \`connectors[]\` entry; ${words.act} reads only a declared rest or openapi instance`,
        );
    }
    const degraded = registry.getConnectorDegradedReason(connector, instancePackage);
    if (degraded !== undefined) {
        return refuse('SERVICE_UNAVAILABLE', 503, 'connector_degraded', `${named}, which is degraded (${degraded}); ${words.nothing}`);
    }
    const provider = deps.providerOf(connector, instancePackage);
    if (provider === undefined || !CONNECTOR_PULL_PROVIDERS.includes(provider)) {
        return refuse(
            'VALIDATION_ERROR', 400, 'connector_provider_unsupported',
            `${named}, whose provider is ${provider === undefined ? 'unknown' : `"${provider}"`}; ${words.act} reads only a rest or openapi connector`,
        );
    }
    const handler = registry.resolveConnectorAction(connector, action, instancePackage);
    if (!handler) {
        return refuse(
            'VALIDATION_ERROR', 400, 'connector_action_unknown',
            `${words.calls} action "${action}", which connector "${connector}" does not declare`,
        );
    }
    return { handler, provider, instancePackage };
}

/**
 * [#31810] A pulled record whose match key is blank is a row ERROR on a pull,
 * not the import door's quiet skip: an uploaded file is read by the person who
 * chose `skipBlankMatchKey`, while a pull runs unattended, and its run outcome
 * is read from `errors` alone (a skip leaves the run `completed`). So each
 * `BLANK_MATCH_KEY` skip the runner reports is rewritten as a failed row, and
 * the tallies move with it. The import door's own blank-key behaviour is
 * untouched — this is the pull's reading of the runner's report.
 */
export function refuseBlankMatchKeys(
    summary: ImportRunSummary,
    mappingName: string,
    matchFields: string[],
): { summary: ImportRunSummary; count: number } {
    let count = 0;
    const results = summary.results.map((r) => {
        if (r.action !== 'skipped' || r.code !== 'BLANK_MATCH_KEY') return r;
        count++;
        // The runner's row, its `row` and its code kept: the verdict is the
        // runner's, only its reading (skip → failure) is the pull's.
        return {
            ...r,
            ok: false,
            action: 'failed' as const,
            error: `Mapping "${mappingName}": the pulled record has no value for upsertKey ${matchFields.join(' + ')}, `
                + 'so it was not written — a pull never creates a record it cannot match again',
        };
    });
    if (count === 0) return { summary, count };
    return {
        summary: { ...summary, results, skipped: summary.skipped - count, errors: summary.errors + count },
        count,
    };
}
