// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D4] The purge: remove one mapping's rows from its `synced` target,
 * in one organization, for good. It is step 2 of deleting an organization that
 * holds synced rows, which no member and no administrator can delete by hand
 * (the engine's write guard refuses every generic delete on the bucket).
 *
 * ## What it removes
 *
 * - `mapping` with `package` (a package id, or `_env`): the rows stamped with
 *   that pair, and the ones with no package whose run record names that holder
 *   ({@link SyncSourceRows}, the reading the delete mark has). It addresses the
 *   stamp, not the mapping's definition, so the rows of a package that was
 *   uninstalled are removed the same way. Rows of the name with no package that
 *   no run record attributes are counted (`left`) and stay.
 * - `mapping` with `withoutPackage`: every row of the name with no package,
 *   whoever wrote it. Its own key, so it is only ever asked for.
 * - `withoutSource`: every row that names no mapping (`_sync_source` empty), so
 *   it belongs to none: pulled before the platform stamped rows, or created by
 *   a system-context write that is no pull (a declared action's script). Nothing
 *   tells the two apart, so both go, and only what a source still sends comes
 *   back. Without it an organization holding one such row could never be
 *   deleted (ADR-0153 D4's note: "the purge's PR leaves a way to remove the
 *   rows of one organization that belong to no mapping").
 *
 * ## How
 *
 * As the system, through the engine's ordinary predicate delete, so
 * `deleteBehavior`, hooks and the per-row audit run and nothing goes to the
 * recycle bin (which no user could restore or empty for a synced object). In
 * batches of {@link PURGE_BATCH}, because one statement over a table with a
 * delete hook is capped by the engine.
 *
 * {@link SyncPurger.start} does everything that can refuse, in this order, and
 * deletes nothing until all of it passed:
 *
 * 1. The target is a registered `synced` object whose rows each belong to an
 *    organization (ADR-0153 D8), and its table is the platform's. The column
 *    is the one the engine files and counts the object's rows by
 *    (`resolveTenantFieldName`: a declared `tenancy.tenantField`, else
 *    `organization_id`), never a name spelled here: on an object with both,
 *    `organization_id` can hold another organization, or nothing. Rows with no
 *    organization are every organization's, so no one organization purges
 *    them, under any tenancy posture; they never block an organization's
 *    delete. An `external` binding means the rows live in the source system,
 *    and a purge deletes only the platform's copy.
 * 2. The run lease of the mapping is taken (`./sync-lease.ts`), the one its pull
 *    holds: a pull of it going on refuses the purge by name, and the purge
 *    refuses the pull (`sync_purge_running`). Each batch then takes the target's
 *    write lease, so it never deletes a row between another mapping's look-up
 *    and its write.
 * 3. The purge's `sys_sync_run` row is opened. A pull does the same before it
 *    looks for a purge, so of the two starting together at least one sees the
 *    other: this is what keeps a purge of the rows with no package or no source,
 *    whose lease no pull holds, and a pull apart. For the rows with no
 *    source it is any pull or purge into the object, since no row says whose
 *    it is.
 * 4. The rows are walked once: counted, and asked for references that would
 *    refuse their delete (`findRestrictingReferences`). One is enough to refuse
 *    `409 DELETE_RESTRICTED`, naming the rows.
 * 5. The read position of every mapping that fills the object, in the
 *    organization, is dropped. Kept, an incremental pull would start past the
 *    removed rows and never bring them back, and that is so for every one of
 *    them, not only for the purged mapping: two mappings with one `upsertKey`
 *    write the same rows, and a row names only the one that wrote it last. It
 *    goes before the first batch, so a purge that stops half-way leaves no such
 *    position, and again when the purge ends, against the pulls of the other
 *    mappings, which run beside it. A pull that is still running then commits
 *    its position later: the commit finds this purge on the record and does not
 *    hold it (`ObjectStoreSyncRunLedger.commit`, `./sync-run-ledger.ts`). The
 *    cost is one read from the source's start per mapping of the object.
 *
 * The batches then run in the background, and the run row carries the count. A
 * purge that stops (the server stopped, a reference written meanwhile or one
 * that restricts a record the rows' delete cascades to, a hook that refused)
 * keeps what it removed and says so on the row; running it again removes the
 * rest.
 *
 * What does not come back: a removed row the source still sends is created
 * again under a new id. A reference with `deleteBehavior: 'set_null'` was
 * emptied by the delete itself and stays empty, so keeping the id would not
 * bring the link back.
 *
 * A job that pulls the mapping is not stopped: its next run fills the table
 * again, from the start. The answer names those jobs, and apart from them the
 * jobs that write the same records through ANOTHER mapping: rows of theirs can
 * be among the removed ones, and their next run brings those back.
 */

import {
    findRestrictingReferences, resolveTenantFieldName, type ObjectQL, type PackageScopedResolution, type RestrictingReference,
} from '@objectstack/objectql';
import { declaringPackageOf, pullJobTargets, writesSameRecords } from '@objectstack/core';
import type { Logger, SyncPurgeRequest, SyncPurgeStarted, SyncPurgeJob, SyncPurgeSharingJob } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { ENVIRONMENT_ADDRESS_SEGMENT } from '@objectstack/spec/kernel';
import { SYNC_PROVENANCE_COLUMNS } from '@objectstack/spec/data';
import { SyncSourceRows, rowsWithoutPackage, rowsWithoutSource, syncSourceOf, type OwnSyncRuns } from './sync-source-identity.js';
import type { HeldLease } from '@objectstack/service-cluster';
import { SYNC_WRITE_WAIT_MS, SyncLeaseLostError, SyncWriteBusyError, type SyncLeases } from './sync-lease.js';
import {
    NO_SOURCE_MAPPING, ObjectStoreSyncRunLedger, PURGE_OPERATIONS, SYNC_RUN_OBJECT, SYSTEM_CONTEXT, affectedRows, nextSyncRunId, organizationWhere, rowsOf,
} from './sync-run-ledger.js';

type Rec = Record<string, unknown>;

const [SYNC_SOURCE, SYNC_EXTERNAL_ID] = SYNC_PROVENANCE_COLUMNS;

/** Rows removed per statement. */
export const PURGE_BATCH = 500;

/** The most blocking references a refusal names. */
export const PURGE_BLOCKERS_NAMED = 20;

/** Why a purge was refused before it removed anything. */
export type SyncPurgeRefusalReason =
    | 'target_refused' | 'source_malformed' | 'organization_missing' | 'pull_running' | 'purge_running' | 'rows_referenced'
    | 'run_record_unavailable' | 'sync_lease_unavailable';

/** A refused purge: an ADR-0112 `code` + `status`, and the reason. Nothing was removed. */
export class SyncPurgeError extends Error {
    readonly code: string;
    readonly status: number;
    readonly reason: SyncPurgeRefusalReason;
    /** `rows_referenced`: the references that hold the rows, at most {@link PURGE_BLOCKERS_NAMED}. */
    readonly details?: { references: Array<RestrictingReference & { externalId: string | null }> };
    /**
     * The sentence the run row keeps, where it is not the message. Every reader
     * of `sys_sync_run` reads `failure`, so it names no row's source key: those
     * are for the person who asked (the row's own key lists ask `setup.access`).
     */
    readonly recorded?: string;

    constructor(
        init: {
            code: string; status: number; reason: SyncPurgeRefusalReason; details?: SyncPurgeError['details']; recorded?: string;
        },
        message: string,
    ) {
        super(message);
        this.name = 'SyncPurgeError';
        this.code = init.code;
        this.status = init.status;
        this.reason = init.reason;
        if (init.details) this.details = init.details;
        if (init.recorded) this.recorded = init.recorded;
    }
}

/** What a purge addresses, read from the request. */
interface PurgeAddress {
    rows: 'mapping' | 'without_package' | 'without_source';
    /** The mapping's name; `null` for the rows with no source. */
    mapping: string | null;
    /** The holder package; absent for the environment's mapping and where no package is addressed. */
    mappingPackage?: string;
    /** The rows, in words, for a message: "Rows of 'x' …". */
    words: string;
}

export interface SyncPurgeDeps {
    engine: ObjectQL;
    logger: Logger;
    /** A `mapping` name as a job of a package reads it (`mappingNameResolver`, `./connector-package-scope.ts`). */
    mappingByPackage: (name: string, callerPackageId: string) => PackageScopedResolution | undefined;
    /** [ADR-0153 D2] What keeps the purge and a pull apart (`./sync-lease.ts`). */
    leases: SyncLeases;
}

/**
 * The jobs whose `pull` reads the addressed mapping, or for the rows with no
 * source any mapping into the object, so the answer can name what fills the
 * object again. Enabled ones of enabled packages. A job whose name resolves to
 * no one holder is named too: better one too many than a table that fills
 * again unannounced.
 */
function jobsPulling(deps: SyncPurgeDeps, address: PurgeAddress, object: string, organizationId: string): SyncPurgeJob[] {
    const jobs: SyncPurgeJob[] = [];
    for (const job of deps.engine.registry.listItems<Rec>('job')) {
        if (typeof job.name !== 'string' || job.enabled === false) continue;
        const mapping = (job.pull as { mapping?: unknown } | undefined)?.mapping;
        if (typeof mapping !== 'string' || (address.mapping !== null && mapping !== address.mapping)) continue;
        if (typeof job.organization === 'string' && job.organization !== organizationId) continue;
        const packageId = typeof job._packageId === 'string' ? job._packageId : undefined;
        const read = address.rows === 'without_package' || packageId === undefined ? undefined : deps.mappingByPackage(mapping, packageId);
        if (address.rows === 'without_source') {
            const named = read?.status === 'resolved' ? [read.item as Rec]
                : deps.engine.registry.listItems<Rec>('mapping').filter((item) => item.name === mapping);
            if (named.length > 0 && !named.some((item) => item.targetObject === object)) continue;
        } else if (read?.status === 'resolved') {
            const holder = read.holder.kind === 'package' ? read.holder.packageId : undefined;
            if (holder !== address.mappingPackage) continue;
        }
        jobs.push({ name: job.name, ...(packageId ? { packageId } : {}) });
    }
    return jobs;
}

/**
 * [ADR-0153 D3] The enabled jobs that write the same records through another
 * mapping, in the purged organization. A row carries the stamp of the last run
 * that wrote it, so rows such a job wrote first can be among the removed ones.
 * Where the purged mapping is no longer served, or fills another object by now,
 * its key is unknown and every other mapping into the object counts.
 */
function jobsSharingRecords(deps: SyncPurgeDeps, address: PurgeAddress, object: string, organizationId: string): SyncPurgeSharingJob[] {
    const { registry } = deps.engine;
    const purged = address.mapping;
    if (purged === null) return [];
    const resolve = (name: string, packageId: string | undefined) => {
        try {
            const item = registry.resolveItem<Rec>('mapping', name, packageId);
            return item && { item, packageId: declaringPackageOf(item) };
        } catch {
            // Refused for that job, so its pull is refused too and writes nothing.
            return undefined;
        }
    };
    const own = address.rows !== 'mapping' ? undefined : pullJobTargets(
        [{ name: purged, pull: { mapping: purged }, _packageId: address.mappingPackage }],
        (name, packageId) => {
            const item = packageId === undefined ? registry.getEnvironmentScopedItem<Rec>('mapping', name) : registry.getPackageScopedItem<Rec>('mapping', name, packageId);
            return item && { item, packageId };
        },
    ).find((target) => target.object === object);
    return pullJobTargets(registry.listItems<Rec>('job'), resolve)
        .filter((job) => job.object === object
            && (job.organization === undefined || job.organization === organizationId)
            && !(job.mapping === purged && (address.rows === 'without_package' || job.mappingPackage === address.mappingPackage))
            && (own === undefined || writesSameRecords(own, job)))
        .map(({ name, packageId, mapping, mappingPackage }) => ({
            name, ...(packageId ? { packageId } : {}), mapping, ...(mappingPackage ? { mappingPackage } : {}),
        }));
}

const invalid = (message: string): never => {
    throw new SyncPurgeError({ code: 'VALIDATION_ERROR', status: 400, reason: 'source_malformed' }, message);
};

function addressOf(request: SyncPurgeRequest): PurgeAddress {
    const { mapping, withoutPackage, withoutSource } = request;
    if (withoutSource) {
        if (mapping !== undefined || request.package !== undefined || withoutPackage !== undefined) {
            return invalid('`withoutSource` removes the rows that name no mapping, so it goes with no `mapping`, `package` or `withoutPackage`.');
        }
        return { rows: 'without_source', mapping: null, words: 'with no source' };
    }
    if (!mapping) return invalid('Name the mapping whose rows are removed (`mapping`), or send `withoutSource: true` for the rows that name none.');
    if ((request.package === undefined) === (withoutPackage === undefined)) {
        return invalid(
            `Say whose mapping '${mapping}' is by one of \`package\` (the id of the package that holds it, or `
            + `'${ENVIRONMENT_ADDRESS_SEGMENT}' for a mapping the environment holds) and \`withoutPackage: true\` (the rows that name no package), not both.`,
        );
    }
    if (withoutPackage) return { rows: 'without_package', mapping, words: `from mapping '${mapping}' with no package` };
    if (!request.package) return invalid('`package` is empty. For the rows that name no package, send `withoutPackage: true`.');
    return request.package === ENVIRONMENT_ADDRESS_SEGMENT
        ? { rows: 'mapping', mapping, words: `from the environment's mapping '${mapping}'` }
        : { rows: 'mapping', mapping, mappingPackage: request.package, words: `from mapping '${mapping}' of ${request.package}` };
}

/** `sys_sync_run.operation` of each purge. */
const OPERATION = {
    mapping: 'purge', without_package: 'purge_without_package', without_source: 'purge_without_source',
} as const satisfies Record<PurgeAddress['rows'], (typeof PURGE_OPERATIONS)[number]>;

/** The purges of one process: starts them, and stops them with the plugin. */
export class SyncPurger {
    private readonly running = new Set<Promise<void>>();
    private stopping = false;

    constructor(private readonly deps: () => SyncPurgeDeps | undefined) {}

    /** End every running purge after the batch it is in, and wait for it. */
    async stop(): Promise<void> {
        this.stopping = true;
        await Promise.all(this.running);
    }

    /** Refuse, or answer the run that now removes the rows. */
    async start(request: SyncPurgeRequest): Promise<SyncPurgeStarted> {
        const deps = this.deps();
        if (!deps || this.stopping) {
            throw new SyncPurgeError(
                { code: 'SERVICE_UNAVAILABLE', status: 503, reason: 'run_record_unavailable' },
                `No purge can start: the data engine or the run record (${SYNC_RUN_OBJECT}) is not served, or the server is stopping. Nothing was removed.`,
            );
        }
        const address = addressOf(request);
        const purge = new Purge(deps, request, address);
        const lease = await purge.hold();
        try {
            await purge.open();
        } catch (error) {
            await lease.release();
            throw error;
        }
        let counted: { rows: number; left: number; withoutSource: number };
        let jobs: SyncPurgeJob[];
        let sharedWith: SyncPurgeSharingJob[];
        try {
            await purge.refuseWhileOpen();
            counted = await purge.walk();
            jobs = jobsPulling(deps, address, request.object, purge.organizationId);
            sharedWith = counted.rows > 0 ? jobsSharingRecords(deps, address, request.object, purge.organizationId) : [];
            await purge.dropPosition();
        } catch (error) {
            await purge.close(error);
            await lease.release();
            throw error;
        }
        const work: Promise<void> = purge.removeAll(() => this.stopping, lease)
            .finally(() => lease.release())
            .finally(() => this.running.delete(work));
        this.running.add(work);
        return {
            runId: purge.id, object: request.object, mapping: address.mapping, package: request.package ?? null,
            ...counted, jobs, ...(sharedWith.length > 0 ? { sharedWith } : {}),
        };
    }
}

/**
 * Refuse a target no purge may delete from; answer the column that holds each
 * row's organization.
 */
function organizationFieldOf(engine: ObjectQL, object: string): string {
    const target = engine.registry.getObject(object) as { managedBy?: string; fields?: Rec; external?: unknown } | undefined;
    if (!target) {
        throw new SyncPurgeError({ code: 'RESOURCE_NOT_FOUND', status: 404, reason: 'target_refused' }, `No object named '${object}' is registered.`);
    }
    if (target.managedBy !== 'synced' || !target.fields || !(SYNC_SOURCE in target.fields)) {
        throw new SyncPurgeError(
            { code: 'VALIDATION_ERROR', status: 400, reason: 'target_refused' },
            `Object '${object}' holds no rows a pull is known to have written (it is not managedBy: 'synced' with the platform's _sync_ columns), so there is nothing to purge by source.`,
        );
    }
    const organizationField = resolveTenantFieldName(target);
    if (organizationField === null) {
        throw new SyncPurgeError(
            { code: 'VALIDATION_ERROR', status: 400, reason: 'target_refused' },
            `Object '${object}' has no organization column, so its rows are every organization's and no one organization may purge them.`,
        );
    }
    if (target.external !== undefined && target.external !== null) {
        throw new SyncPurgeError(
            { code: 'VALIDATION_ERROR', status: 400, reason: 'target_refused' },
            `Object '${object}' is bound to a table of an external system (\`external\`), and a purge removes only rows the platform keeps itself.`,
        );
    }
    return organizationField;
}

/** One purge. */
class Purge {
    readonly id = nextSyncRunId();
    private readonly engine: ObjectQL;
    /** The mapping's own rows; `undefined` when every row {@link where} finds goes, whoever wrote it. */
    private readonly rows: SyncSourceRows | undefined;
    /** Every row that may be purged. */
    private readonly where: Rec;
    private readonly context: ExecutionContext;
    readonly organizationId: string;
    /** The organization conjunct of every read and delete. */
    private readonly organization: Rec;
    private purged = 0;

    constructor(private readonly deps: SyncPurgeDeps, private readonly request: SyncPurgeRequest, private readonly address: PurgeAddress) {
        this.engine = deps.engine;
        if (!request.organizationId) {
            throw new SyncPurgeError(
                { code: 'PERMISSION_DENIED', status: 403, reason: 'organization_missing' },
                'A purge removes the rows of your current organization, and this request has none. Switch to the organization whose rows you mean.',
            );
        }
        this.organizationId = request.organizationId;
        this.organization = { [organizationFieldOf(deps.engine, request.object)]: request.organizationId };
        // The user is attribution only: the per-row audit names who asked.
        this.context = {
            isSystem: true, tenantId: request.organizationId, ...(request.userId ? { userId: request.userId } : {}),
        } as ExecutionContext;
        const ledger = new ObjectStoreSyncRunLedger(deps.engine as never);
        const { mapping, mappingPackage } = address;
        if (mapping !== null && address.rows === 'mapping') {
            const scope = { mapping, organizationId: request.organizationId, ...(mappingPackage ? { mappingPackage } : {}) };
            const ownRuns: OwnSyncRuns = (runIds) => ledger.ownRuns(scope, runIds);
            this.rows = new SyncSourceRows(syncSourceOf(mapping, mappingPackage), ownRuns);
        }
        this.where = this.rows?.where ?? (mapping === null ? rowsWithoutSource() : rowsWithoutPackage(mapping));
    }

    /** Hold the purge's run lease, the one a pull of the mapping holds, or refuse. */
    async hold(): Promise<HeldLease> {
        const { rows, mapping, mappingPackage } = this.address;
        const { organizationId } = this;
        let lease: HeldLease | null;
        try {
            lease = await this.deps.leases.run(mapping === null ? { kind: 'without_source', object: this.request.object, organizationId }
                : { kind: rows === 'mapping' ? 'mapping' : 'without_package', mapping, organizationId, ...(mappingPackage ? { mappingPackage } : {}) });
        } catch (error) {
            this.deps.logger.error('[Automation] sync purge: the lock that keeps it and a pull apart did not answer', error as Error);
            throw new SyncPurgeError(
                { code: 'SERVICE_UNAVAILABLE', status: 503, reason: 'sync_lease_unavailable' },
                'The lock that keeps a purge and a pull apart did not answer, so the purge did not start. Nothing was removed. Try again; the server log has the cause.',
            );
        }
        if (lease) return lease;
        // Its row names it; one not written yet, or not readable, is in the way all the same.
        await this.refuseWhileOpen().catch((error) => { if (error instanceof SyncPurgeError) throw error; });
        throw new SyncPurgeError(
            { code: 'RESOURCE_CONFLICT', status: 409, reason: rows === 'mapping' ? 'pull_running' : 'purge_running' },
            `A ${rows === 'mapping' ? 'pull or purge' : 'purge'} of the rows of '${this.request.object}' ${this.address.words} is starting. `
            + 'Nothing was removed. Wait until it ends, then purge again.',
        );
    }

    /** Write the purge's `running` row. */
    async open(): Promise<void> {
        try {
            await this.engine.insert(SYNC_RUN_OBJECT, {
                id: this.id,
                organization_id: this.organizationId,
                mapping: this.address.mapping ?? NO_SOURCE_MAPPING,
                mapping_package: this.address.mappingPackage ?? null,
                target_object: this.request.object,
                operation: OPERATION[this.address.rows],
                requested_by: this.request.userId ?? null,
                status: 'running',
                started_at: new Date().toISOString(),
                purged_count: 0,
                holds_position: false,
            }, { context: SYSTEM_CONTEXT as never });
        } catch (error) {
            this.deps.logger.error(`[Automation] sync purge: the run record (${SYNC_RUN_OBJECT}) could not be written`, error as Error);
            throw new SyncPurgeError(
                { code: 'SERVICE_UNAVAILABLE', status: 503, reason: 'run_record_unavailable' },
                `The purge's run record (${SYNC_RUN_OBJECT}) could not be written, so the purge did not start. Nothing was removed. The server log has the store's own failure.`,
            );
        }
    }

    /**
     * Refuse while a pull of the mapping, or another purge of its rows, is
     * open; for the rows with no source, any pull or purge into the object. A
     * pull that has not said its holder and target yet may be any mapping of
     * its name, into any object, so it refuses too.
     */
    async refuseWhileOpen(): Promise<void> {
        const open = rowsOf(await this.engine.find(SYNC_RUN_OBJECT, {
            where: { status: 'running', id: { $ne: this.id }, ...organizationWhere(this.organizationId) },
            fields: ['id', 'operation', 'mapping', 'mapping_package', 'target_object'],
            context: SYSTEM_CONTEXT as never,
        }));
        const other = open.find((run) => {
            const ofMapping = this.address.rows === 'without_source' || run.mapping === this.address.mapping;
            if (run.target_object === null || run.target_object === undefined) return ofMapping;
            if (run.target_object !== this.request.object) return false;
            if (run.operation === OPERATION.without_source || this.address.rows === 'without_source') return true;
            return ofMapping && (this.address.rows === 'without_package' || run.operation === OPERATION.without_package || (run.mapping_package ?? undefined) === this.address.mappingPackage);
        });
        if (!other) return;
        const isPurge = (PURGE_OPERATIONS as readonly unknown[]).includes(other.operation);
        const what = other.operation === OPERATION.without_source ? 'the rows with no source' : `mapping "${String(other.mapping)}"`;
        throw new SyncPurgeError(
            { code: 'RESOURCE_CONFLICT', status: 409, reason: isPurge ? 'purge_running' : 'pull_running' },
            `A ${isPurge ? 'purge' : 'pull'} of ${what} is running (${SYNC_RUN_OBJECT} ${String(other.id)}). `
            + 'Nothing was removed. Wait until it ends, then purge again.',
        );
    }

    /** Count the rows and what stays, and refuse when a reference would refuse their delete. */
    async walk(): Promise<{ rows: number; left: number; withoutSource: number }> {
        const references: Array<RestrictingReference & { externalId: string | null }> = [];
        let rows = 0;
        this.left = 0;
        await this.pages(async (page, own) => {
            rows += own.length;
            this.left += page.length - own.length;
            const found = await findRestrictingReferences(
                this.engine, this.request.object, own.map((row) => String(row.id)),
                { context: this.context, limit: PURGE_BLOCKERS_NAMED - references.length },
            );
            const externalIds = new Map(own.map((row) => [String(row.id), row[SYNC_EXTERNAL_ID]]));
            for (const reference of found) {
                const externalId = externalIds.get(reference.id);
                references.push({ ...reference, externalId: typeof externalId === 'string' ? externalId : null });
            }
            return references.length < PURGE_BLOCKERS_NAMED;
        });
        if (references.length > 0) {
            // Synced rows that reference each other: nobody can delete the referencing one by hand either.
            const own = [...new Set(references.filter((r) => r.object === this.request.object).map((r) => r.field))];
            const full = references.length >= PURGE_BLOCKERS_NAMED;
            const said = (which: string) => `Rows of '${this.request.object}' ${this.address.words} are still referenced: ${which}. `
                + 'Nothing was removed. Delete or reassign the referencing records first.'
                + (own.length > 0
                    ? ` Rows of '${this.request.object}' reference each other through ${own.map((field) => `\`${field}\``).join(', ')}: `
                        + `change that field's \`deleteBehavior\` to 'set_null' (to 'cascade' on a required field), then purge again.`
                    : '');
            const named = references.map((r) => `${r.externalId ?? r.id} (by ${r.object}.${r.field})`).join(', ');
            const fields = [...new Set(references.map((r) => `${r.object}.${r.field}`))].join(', ');
            const held = new Set(references.map((r) => r.id)).size;
            throw new SyncPurgeError(
                {
                    code: 'DELETE_RESTRICTED', status: 409, reason: 'rows_referenced', details: { references },
                    recorded: said(`${full ? 'at least ' : ''}${held} row(s), by ${fields}${full ? ' and maybe other fields' : ''}`),
                },
                said(`${named}${full ? ', and maybe more' : ''}`),
            );
        }
        const withoutSource = this.address.rows === 'without_source' ? 0 : await this.engine.count(this.request.object, {
            where: { $and: [rowsWithoutSource(), this.organization] }, context: this.context,
        });
        return { rows, left: this.left, withoutSource };
    }

    private left = 0;

    /**
     * Take the read position away from every mapping on this target in this
     * organization: a removed row does not say which of them had read it too.
     * The open refused rows go with it (ADR-0153 D2): the next pull starts at
     * the source's start, so it reads those rows again and lists the ones it
     * still refuses.
     */
    async dropPosition(): Promise<void> {
        await this.engine.update(SYNC_RUN_OBJECT, { holds_position: false, open_refused_rows: null }, {
            where: {
                target_object: this.request.object,
                holds_position: true,
                ...organizationWhere(this.organizationId),
            },
            multi: true,
            context: SYSTEM_CONTEXT as never,
        });
    }

    /** Remove the rows, batch by batch, and close the run. Never rejects. */
    async removeAll(stopping: () => boolean, lease: HeldLease): Promise<void> {
        let failure: unknown;
        let finished = false;
        try {
            finished = await this.pages(async (_page, own) => {
                if (stopping() || !await this.stillOpen()) return false;
                if (own.length > 0) {
                    // Another mapping's pull may be about to write one of these rows.
                    let started = false;
                    await this.deps.leases.write(lease, this.request.object, this.organizationId, async () => {
                        started = true;
                        this.purged += affectedRows(await this.engine.delete(this.request.object, {
                            where: { $and: [{ id: { $in: own.map((row) => row.id) } }, this.where, this.organization] },
                            multi: true,
                            context: this.context,
                        }));
                    }).catch((error) => {
                        // The batch's own refusal keeps its reason; what the lock did is said as the pull says it.
                        if (started && !(error instanceof SyncLeaseLostError)) throw error;
                        this.deps.logger.error('[Automation] sync purge: the lock that keeps it and a pull apart failed', error as Error);
                        throw new SyncPurgeError(
                            { code: 'SERVICE_UNAVAILABLE', status: 503, reason: 'sync_lease_unavailable' },
                            `The lock that keeps a purge and a pull apart ${error instanceof SyncLeaseLostError ? 'was lost'
                                : error instanceof SyncWriteBusyError ? `was held for ${SYNC_WRITE_WAIT_MS / 60_000} minutes by a pull into '${this.request.object}'`
                                    : 'did not answer'}, so the purge stopped there. ${this.purged} row(s) were removed and stay removed. Run it again to remove the rest.`,
                        );
                    });
                }
                return true;
            });
        } catch (error) {
            failure = error;
        }
        try {
            await this.dropPosition();
        } catch (error) {
            failure ??= error;
        }
        if (failure !== undefined) {
            this.deps.logger.error(
                `[Automation] sync purge ${this.id} of the rows of '${this.request.object}' ${this.address.words} stopped after ${this.purged} row(s)`,
                failure as Error,
            );
        }
        if (failure === undefined && !finished) await this.close(new Error('interrupted'), 'interrupted');
        else await this.close(failure);
    }

    /** Record the progress; false once another replica's boot closed the run, after which a pull may start. */
    private async stillOpen(): Promise<boolean> {
        return affectedRows(await this.engine.update(SYNC_RUN_OBJECT, { purged_count: this.purged }, {
            where: { id: this.id, status: 'running' }, multi: true, context: SYSTEM_CONTEXT as never,
        })) > 0;
    }

    /** Close the run row; a failure to write it is logged, and the next boot closes the row. */
    async close(error?: unknown, reason?: 'interrupted'): Promise<void> {
        const refused = error instanceof SyncPurgeError ? error : undefined;
        const restricted = (error as { code?: unknown } | undefined)?.code === 'DELETE_RESTRICTED';
        const kept = `${this.purged} row(s) were removed and stay removed.`;
        try {
            await this.engine.update(SYNC_RUN_OBJECT, {
                status: error !== undefined ? 'failed' : 'completed',
                ended_at: new Date().toISOString(),
                purged_count: this.purged,
                left_count: this.address.rows === 'mapping' ? this.left : null,
                failure_reason: !error ? null : refused?.reason ?? reason ?? (restricted ? 'rows_referenced' : 'failed'),
                failure: !error ? null : refused?.recorded ?? refused?.message
                    ?? (reason ? `The server stopped this purge. ${kept} Run it again to remove the rest.`
                        : restricted ? `The delete of a batch was refused: ${(error as Error).message} The reference was written after the purge had started, or it holds a record that would be deleted with the rows. ${kept} Clear the references, then run it again to remove the rest.`
                            : `The purge stopped on an error; the server log of this run has it. ${kept} Run it again to remove the rest.`),
            }, { where: { id: this.id }, context: SYSTEM_CONTEXT as never });
        } catch (closeError) {
            this.deps.logger.error(
                `[Automation] the run record of a purge (${SYNC_RUN_OBJECT} ${this.id}) could not be closed: it reads running until the next boot closes it, and no pull of the mapping starts until then`,
                closeError as Error,
            );
        }
    }

    /**
     * Every row {@link where} finds, in id order: `visit` gets the page
     * and the rows of it that are, and answers false to stop. Answers whether
     * the walk reached its end.
     */
    private async pages(visit: (page: Rec[], own: Rec[]) => Promise<boolean>): Promise<boolean> {
        let after: unknown;
        for (;;) {
            const parts: Rec[] = [this.where, this.organization, ...(after === undefined ? [] : [{ id: { $gt: after } }])];
            const page = rowsOf(await this.engine.find(this.request.object, {
                where: { $and: parts },
                fields: ['id', SYNC_EXTERNAL_ID, ...(this.rows?.fields ?? [])],
                orderBy: [{ field: 'id', order: 'asc' }],
                limit: PURGE_BATCH,
                context: this.context,
            }));
            if (page.length === 0) return true;
            if (!await visit(page, this.rows ? await this.rows.own(page) : page)) return false;
            if (page.length < PURGE_BATCH) return true;
            after = page[page.length - 1]!.id;
        }
    }
}
