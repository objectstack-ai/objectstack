// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D11, #32063] The bridge from a stored `job` to the job service.
 *
 * A job a package ships is scheduled by the package binder
 * (`scheduleAppArtifactJobs`). A job saved through the metadata API is a
 * `sys_metadata` row and nothing else, so without this plugin it would parse,
 * save and never run. {@link StoredPullJobsPlugin} makes the scheduled set
 * follow the stored set:
 *
 *  - **a write** (save, publish, rollback, revert, delete) goes through the
 *    protocol's awaited `job` mutation projector, so the write is answered once
 *    the job service holds what the row says. A save, a publish and a delete
 *    carry what did not happen as `projectionApplied`: a `notice` where the
 *    deployment does not run it, an `error` where the job may not run at all. A
 *    package's draft publish carries the same on the job's own `advisories`. A
 *    revert names an item whose job may not run in `failed`, without the
 *    reason, and a rollback answers neither: the server log has both;
 *  - **a write on another node** arrives through `onMetadataMutation`, after
 *    this node converged. Every node holds the timer and the job service elects
 *    the one that runs each fire, as for a package's job;
 *  - **a boot** schedules every stored job on `kernel:ready`.
 *
 * Every path runs the same {@link StoredPullJobsPlugin.sync} on one queue. It
 * re-reads the active row and never trusts the event, so a draft changes
 * nothing, order does not matter, and a second signal for one write finds
 * nothing to do.
 *
 * ## What is refused, and where
 *
 *  - A job that runs code, and any job where this plugin is absent: the save
 *    door itself (`runtimeJobRefusal`, `@objectstack/metadata-protocol`). The
 *    registered projector is how that door knows this plugin is there.
 *  - A pull job with no `organization` under a walled posture, in the one
 *    sentence of `./pull-job-organization.ts`, and one whose organization does
 *    not exist: the authoring gate this plugin registers, before anything is
 *    stored. A draft may name an organization that does not exist yet.
 *  - The same two again when the row is scheduled: a publish does not run the
 *    gate, and a row may predate it.
 *
 * ## Names
 *
 * The job service keys a job by one string and replaces a job of the same
 * string. A stored job is scheduled as `runtime:<packageId>:<name>`, by the
 * package its row is bound to, or as `runtime:<name>` where it is bound to none:
 * two packages may each hold a stored job of one name, and both run. An authored
 * job name is snake_case and a package id has a dot, so no package's own job, by
 * its bare name or its `<packageId>:<name>` key, can equal either.
 */

import {
    resolvePackageScopedName,
    type PackageScopedRegistry,
} from '@objectstack/objectql';
import { bootSeedSettled, storedInEnvironment, type Plugin, type PluginContext } from '@objectstack/core';
import { readLegacyOrganizationRows } from '@objectstack/metadata-core';
import type {
    MetadataAuthoringGateContext,
    MetadataMutationEvent,
    MutationProjectionReport,
} from '@objectstack/metadata-protocol';
import { applyConversionsToStoredItem } from '@objectstack/spec';
import { sourcedMappingFindings } from '@objectstack/spec/data';
import type { IAutomationService, IJobService, IObjectQLEngine } from '@objectstack/spec/contracts';
import { postureEnforcesWall } from '@objectstack/spec/security';
import { isPullOnlyJob, JobSchema, type JobParsed } from '@objectstack/spec/system';
import {
    readScheduledWorkPolicy,
    scheduledWorkDisabledReason,
    type ScheduledWorkPolicy,
    type ScheduledWorkPolicySource,
} from '@objectstack/types';
import { judgeJobPull, pullJobRun, resolveJobOrganization, servesPulls } from './app-artifact-handlers.js';
import { toBoundaryJobSchedule } from './job-schedule.js';
import { judgePullJobOrganization } from './pull-job-organization.js';

const JOB_TYPE = 'job';
const SYS_METADATA = 'sys_metadata';
const SYS_ORGANIZATION = 'sys_organization';
/** The platform reading and following its own store; the door authorized the writer. */
const SYSTEM_CTX = { isSystem: true } as const;
const TAG = '[StoredPullJobs]';

/** The key a stored job is scheduled under on the job service, and its name in `sys_job`. */
export function storedPullJobKey(name: string, packageId?: string): string {
    return packageId === undefined ? `runtime:${name}` : `runtime:${packageId}:${name}`;
}

/** The slice of the metadata protocol this plugin uses. */
interface JobStoreProtocol {
    registerMutationProjector?(type: string, projector: (evt: MetadataMutationEvent) => Promise<MutationProjectionReport | void>): void;
    registerAuthoringGate?(type: string, gate: (ctx: MetadataAuthoringGateContext) => Promise<void>): void;
    onMetadataMutation?(listener: (evt: MetadataMutationEvent) => void): () => void;
    getMetaItem?(request: { type: string; name: string }): Promise<unknown>;
    declinesStoredRow?(type: string, name: unknown, row?: Record<string, unknown>): boolean;
}

/** One active `job` row: its body, and the package it is bound to, if any. */
interface StoredJob {
    name: string;
    packageId: string | undefined;
    body: unknown;
}

/** Why a stored job is not scheduled. */
type NotScheduled =
    /** Nothing asks for it to run: `enabled: false`. */
    | { why: 'not-wanted' }
    /** The deployment does not run it; the job itself is fine. */
    | { why: 'deployment'; message: string }
    /** The job may not run as it is written. */
    | { why: 'refused'; message: string };

type SyncOutcome = { scheduled: true; job: JobParsed; /** The organization it ran in until now, when this sync moved it. */ movedFrom?: string } | ({ scheduled: false } & NotScheduled);

/** What became of one row. */
interface SyncedJob {
    packageId: string | undefined;
    outcome: SyncOutcome;
}

export interface StoredPullJobsPluginOptions {
    /**
     * This kernel's scheduled-work policy, when its host decides it. Hand the
     * same one to `AppPlugin`, the automation engine and the schedule triggers.
     * Absent: the deployment's own (`OS_AUTOMATION_SCHEDULED_WORK_ENABLED` and
     * the tenancy posture).
     */
    scheduledWorkPolicy?: ScheduledWorkPolicySource;
}

export class StoredPullJobsPlugin implements Plugin {
    readonly name = 'com.objectstack.stored-pull-jobs';
    readonly type = 'standard';
    readonly version = '1.0.0';
    readonly dependencies: string[] = [];

    private ctx: PluginContext | undefined;
    /** What this node has on the job service: its key there → the job's name and the definition it was scheduled from. */
    private readonly held = new Map<string, { name: string; signature: string; organization: string | undefined }>();
    /** One sync at a time, in the order the writes were reported. */
    private queue: Promise<unknown> = Promise.resolve();
    private unsubscribe: (() => void) | undefined;
    private destroyed = false;

    constructor(private readonly options: StoredPullJobsPluginOptions = {}) {}

    async init(_ctx: PluginContext): Promise<void> {
        // Registers no service: the protocol it hooks is there once every plugin has inited.
    }

    async start(ctx: PluginContext): Promise<void> {
        this.ctx = ctx;
        const protocol = this.service<JobStoreProtocol>('protocol');
        // No metadata store: nothing saves a job.
        if (typeof protocol?.registerMutationProjector !== 'function') return;
        protocol.registerAuthoringGate?.(JOB_TYPE, (gate) => this.judgeWrite(gate));
        protocol.registerMutationProjector(JOB_TYPE, (evt) => this.project(evt));
        this.unsubscribe = protocol.onMetadataMutation?.((evt) => {
            if (evt?.type !== JOB_TYPE || evt.state === 'draft' || !evt.name) return;
            void this.enqueue(() => this.syncAndReport(evt.name)).catch(() => undefined);
        });
        ctx.hook('kernel:ready', () => {
            // While the boot's seed is still writing, `judgeStored` schedules nothing; this is when it does.
            void bootSeedSettled(ctx)?.then(() => this.enqueue(() => this.syncAll())).catch(() => undefined);
            return this.enqueue(() => this.syncAll());
        });
        // A package switched off or on changes which stored jobs run, and says so here.
        ctx.hook('metadata:reloaded', () => this.enqueue(() => this.syncAll()));
    }

    async destroy(): Promise<void> {
        this.destroyed = true;
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        await this.queue.catch(() => undefined);
        this.held.clear();
    }

    // ── The write ───────────────────────────────────────────────────────

    /** The gate ahead of the store: throws what the writer must change. */
    private async judgeWrite({ name, state, body }: MetadataAuthoringGateContext): Promise<void> {
        if (!isPullOnlyJob(body) || (body as { enabled?: unknown }).enabled === false) return;
        const job = { ...(body as Record<string, unknown>), name };
        const refusal = await this.organizationRefusal(job, this.policy(), { mustExist: state === 'active' });
        if (refusal === undefined) return;
        throw Object.assign(new Error(`Invalid job: ${refusal}`), {
            code: 'VALIDATION_ERROR',
            status: 422,
            issues: [{ path: 'organization', message: refusal, code: 'custom' }],
        });
    }

    /**
     * The awaited half of a write: what the rows now say is what the job service
     * holds. Every row of the name is brought up to date, and the answer is
     * about the written one alone: another package's job that may not run is not
     * this writer's, so it goes to the log. A write whose row is not among them
     * is answered for all of them, each sentence naming its package.
     */
    private async project(evt: MetadataMutationEvent): Promise<MutationProjectionReport | void> {
        if (evt.state === 'draft') return;
        const refused: string[] = [];
        const notices: string[] = [];
        const synced = await this.enqueue(() => this.sync(evt.name));
        const isWritten = (packageId: string | undefined) => evt.packageId !== undefined && packageId === (evt.packageId ?? undefined);
        const answersOne = evt.packageId !== undefined && (evt.state === 'deleted' || synced.some((job) => isWritten(job.packageId)));
        for (const { packageId, outcome } of synced) {
            if (answersOne && !isWritten(packageId)) {
                this.report(evt.name, outcome);
                continue;
            }
            const job = `job '${evt.name}'${packageId === undefined ? '' : ` of package '${packageId}'`}`;
            if (outcome.scheduled) {
                if (outcome.movedFrom !== undefined) {
                    notices.push(`${job} now runs in organization '${outcome.job.organization}' and no longer in '${outcome.movedFrom}': `
                        + 'one job runs in one organization. To pull into both, save a second job under another name.');
                }
                const notice = await this.mappingNotice(outcome.job, packageId);
                if (notice !== undefined) notices.push(`${job} is scheduled, and ${notice}`);
            } else if (outcome.why === 'refused') {
                refused.push(`${job} is stored and NOT scheduled: ${outcome.message}`);
            } else if (outcome.why === 'deployment') {
                notices.push(`${job} is stored and not scheduled: ${outcome.message}`);
            }
        }
        if (refused.length > 0) throw new Error(refused.join(' '));
        if (notices.length === 0) return undefined;
        const notice = notices.join(' ');
        // Not every door carries it to the writer (a rollback does not).
        this.ctx!.logger.info(`${TAG} ${notice}`, { job: evt.name });
        return { notice };
    }

    /**
     * What stands between a scheduled job and its rows: no such mapping, one
     * with no source, one that could not be saved today (stored before the
     * door judged it, or its target changed since), or a connector nothing
     * registers. Said and not refused, because each can change after the job is
     * saved, and a package copy writes its jobs before its mappings; the run
     * itself is refused by name until then.
     */
    private async mappingNotice(job: JobParsed, packageId: string | undefined): Promise<string | undefined> {
        const mapping = job.pull?.mapping;
        if (mapping === undefined) return undefined;
        const found = await this.readMapping(mapping, packageId);
        if (found === undefined) {
            return `each run is refused until mapping '${mapping}' exists where the job reads it: `
                + 'publish that mapping, or correct `pull.mapping`.';
        }
        const judged = judgeJobPull(job, { mappings: [found] });
        if (!judged.binds) return `each run is refused: ${judged.refusal}`;
        // The door's own judgement, over every object this host serves.
        const objects = await this.readObjects(found);
        const wrong = sourcedMappingFindings(found, (name) => objects.get(name)).map((finding) => finding.message);
        const { connector } = (found.connectorSource ?? {}) as { connector?: unknown };
        const registered = this.service<IAutomationService>('automation')?.getConnectorDescriptors?.();
        if (typeof connector === 'string' && registered !== undefined && !registered.some((known) => known.name === connector)) {
            wrong.push(`Mapping '${mapping}' pulls from connector '${connector}', which is not registered, so each run is refused: `
                + 'declare it as a `connectors[]` entry with provider `rest` or `openapi`, or correct the name.');
        }
        return wrong.length === 0 ? undefined : `its mapping needs a look before it runs: ${wrong.join(' ')}`;
    }

    /** The objects a sourced mapping names, as the pull reads them. */
    private async readObjects(mapping: Record<string, unknown>): Promise<Map<string, Record<string, unknown>>> {
        const { object } = (mapping.datasourceSource ?? {}) as { object?: unknown };
        const protocol = this.service<JobStoreProtocol>('protocol');
        const objects = new Map<string, Record<string, unknown>>();
        for (const name of [mapping.targetObject, object]) {
            if (typeof name !== 'string') continue;
            try {
                const item = (await protocol?.getMetaItem?.({ type: 'object', name }) as { item?: unknown } | undefined)?.item;
                if (item && typeof item === 'object') objects.set(name, item as Record<string, unknown>);
            } catch { /* not found: said as an object nobody defines */ }
        }
        return objects;
    }

    /** The mapping a pull of this job reads, by the pull's own rule (`connector-pull.ts`, step 1). */
    private async readMapping(name: string, packageId: string | undefined): Promise<Record<string, unknown> | undefined> {
        const registry = this.service<{ registry?: PackageScopedRegistry }>('objectql')?.registry;
        let item: unknown;
        if (packageId !== undefined && typeof registry?.packageScopedHoldersOf === 'function') {
            const resolved = resolvePackageScopedName(registry, { type: 'mapping', name, callerPackageId: packageId });
            item = resolved.status === 'resolved' ? resolved.item : undefined;
        } else {
            try {
                item = (await this.service<JobStoreProtocol>('protocol')?.getMetaItem?.({ type: 'mapping', name }) as { item?: unknown } | undefined)?.item;
            } catch { /* not found, or a name two packages hold: the run refuses it */ }
        }
        return item && typeof item === 'object' ? { ...(item as Record<string, unknown>), name } : undefined;
    }

    // ── The stored set → the scheduled set ──────────────────────────────

    /**
     * Make the job service hold what the active rows of `name` say, one per
     * package that holds the name, and answer what became of each.
     */
    private async sync(name: string): Promise<SyncedJob[]> {
        const stored = await this.readStoredJobs(name);
        const present = new Set(stored.map((job) => storedPullJobKey(name, job.packageId)));
        for (const [key, held] of [...this.held]) if (held.name === name && !present.has(key)) await this.withdraw(key);
        const synced: SyncedJob[] = [];
        for (const job of stored) synced.push({ packageId: job.packageId, outcome: await this.apply(job) });
        return synced;
    }

    /**
     * One row. A job whose definition did not change is left alone: scheduling it
     * again would restart its interval.
     */
    private async apply(stored: StoredJob): Promise<SyncOutcome> {
        const { name } = stored;
        const key = storedPullJobKey(name, stored.packageId);
        const outcome = await this.judgeStored(stored);
        if (!outcome.scheduled) {
            await this.withdraw(key);
            return outcome;
        }
        const { job } = outcome;
        const { packageId } = stored;
        const signature = JSON.stringify(job);
        const before = this.held.get(key);
        if (before?.signature === signature) return outcome;
        const organization = resolveJobOrganization(job);
        const ctx = this.ctx!;
        const mapping = job.pull!.mapping;
        try {
            await this.service<IJobService>('job')!.schedule(
                key,
                toBoundaryJobSchedule(job.schedule, name, organization),
                pullJobRun({
                    getAutomation: () => ctx.getService<IAutomationService>('automation'),
                    ql: this.service('objectql'),
                    logger: ctx.logger,
                    tag: TAG,
                    appId: packageId ?? 'environment',
                    jobName: name,
                    mapping,
                    organization,
                    ...(packageId !== undefined ? { callerPackageId: packageId } : {}),
                    owner: storedInEnvironment(packageId),
                }),
                job.retryPolicy || job.timeoutMs ? { retryPolicy: job.retryPolicy, timeoutMs: job.timeoutMs } : undefined,
            );
        } catch (err) {
            // The old definition is not what is stored, so it does not keep running either.
            await this.withdraw(key);
            return {
                scheduled: false, why: 'refused',
                message: `the job service did not accept its schedule (${err instanceof Error ? err.message : String(err)})`,
            };
        }
        this.held.set(key, { name, signature, organization });
        ctx.logger.info(`${TAG} scheduled job '${name}'`, { job: name, scheduledAs: key, mapping });
        const movedFrom = before?.organization;
        return movedFrom !== undefined && organization !== undefined && movedFrom !== organization ? { ...outcome, movedFrom } : outcome;
    }

    /** Everything that decides whether a stored job runs here, in the order a reader would fix it. */
    private async judgeStored(stored: StoredJob): Promise<SyncOutcome> {
        const refused = (message: string): SyncOutcome => ({ scheduled: false, why: 'refused', message });
        const deployment = (message: string): SyncOutcome => ({ scheduled: false, why: 'deployment', message });
        if (stored.body === undefined) return refused('its stored definition cannot be read; save it again, or delete it');
        if ((stored.body as { enabled?: unknown } | null)?.enabled === false) return { scheduled: false, why: 'not-wanted' };
        if (!isPullOnlyJob(stored.body)) {
            return refused('a stored job runs only as a `pull`; a `body` or a `handler` runs from a package');
        }
        const parsed = JobSchema.safeParse(stored.body);
        if (!parsed.success) {
            const [issue] = parsed.error.issues;
            return refused(`its definition is not valid (${issue?.path.map(String).join('.') || 'job'}: ${issue?.message})`);
        }
        const job = parsed.data;
        const policy = this.policy();
        const organization = await this.organizationRefusal(job, policy, { mustExist: true });
        if (organization !== undefined) return refused(organization);
        if (!policy.enabled) return deployment(scheduledWorkDisabledReason(policy));
        if (typeof this.service<IJobService>('job')?.schedule !== 'function') {
            return deployment('this deployment registers no job service, so nothing runs on a schedule here');
        }
        if (!servesPulls(this.ctx!)) {
            return deployment('no `automation` service serving `pullConnectorSource` is registered here, so nothing can run a pull');
        }
        if (bootSeedSettled(this.ctx!)) {
            return deployment('the seed data of this start is still loading; the job is scheduled by itself once that has finished');
        }
        return { scheduled: true, job };
    }

    /**
     * [ADR-0153 D8] The organization a pull job runs in, under a walled posture:
     * declared, in the one sentence every door answers, and — where `mustExist`
     * — naming an organization that exists. `undefined` when nothing is wrong.
     */
    private async organizationRefusal(
        job: { name?: unknown; pull?: unknown; organization?: unknown },
        policy: ScheduledWorkPolicy,
        { mustExist }: { mustExist: boolean },
    ): Promise<string | undefined> {
        const undeclared = judgePullJobOrganization(job, policy.posture);
        if (undeclared) return undeclared.message;
        const organization = resolveJobOrganization(job);
        if (!mustExist || organization === undefined || !postureEnforcesWall(policy.posture)) return undefined;
        const engine = this.service<IObjectQLEngine>('objectql');
        if (!engine?.getObject?.(SYS_ORGANIZATION)) return undefined;
        const rows = await engine.find(SYS_ORGANIZATION, { where: { id: organization }, limit: 1, context: SYSTEM_CTX });
        if (rows.length > 0) return undefined;
        return `job '${String(job.name)}' runs in organization '${organization}', and no organization has that id. `
            + 'Set `organization` to the id of an existing organization (`sys_organization.id`).';
    }

    private async withdraw(key: string): Promise<void> {
        const held = this.held.get(key);
        if (held === undefined) return;
        // A cancel that throws leaves the job running, so it stays held for the next sync and the writer is told.
        await this.service<IJobService>('job')?.cancel(key);
        this.held.delete(key);
        this.ctx!.logger.info(`${TAG} stopped job '${held.name}'`, { job: held.name, scheduledAs: key });
    }

    /** {@link sync} where no writer waits for the answer: the log is told instead. */
    private async syncAndReport(name: string): Promise<void> {
        try {
            for (const { outcome } of await this.sync(name)) this.report(name, outcome);
        } catch (err) {
            this.ctx!.logger.error(`${TAG} stored job '${name}' could not be brought up to date`, err as Error, { job: name });
        }
    }

    private report(name: string, outcome: SyncOutcome): void {
        if (outcome.scheduled || outcome.why !== 'refused') return;
        this.ctx!.logger.error(`${TAG} NOT SCHEDULED — stored job '${name}': ${outcome.message}`, undefined, { job: name });
    }

    /** Boot, and every reload: each stored job, then each held job whose row is gone. */
    private async syncAll(): Promise<void> {
        const logger = this.ctx!.logger;
        let stored: StoredJob[];
        try {
            stored = await this.readStoredJobs();
        } catch (err) {
            logger.error(`${TAG} the stored jobs could not be read, so the ones not running yet stay stopped until the next restart`, err as Error);
            return;
        }
        const waiting = new Map<string, string[]>();
        for (const job of stored) {
            try {
                const outcome = await this.apply(job);
                this.report(job.name, outcome);
                if (!outcome.scheduled && outcome.why === 'deployment') {
                    waiting.set(outcome.message, [...(waiting.get(outcome.message) ?? []), job.name]);
                }
            } catch (err) {
                logger.error(`${TAG} stored job '${job.name}' could not be brought up to date`, err as Error, { job: job.name });
            }
        }
        for (const [reason, jobs] of waiting) logger.info(`${TAG} ${jobs.length} stored job(s) not scheduled: ${reason}`, { jobs });
        const present = new Set(stored.map((job) => storedPullJobKey(job.name, job.packageId)));
        for (const [key, { name }] of [...this.held]) if (!present.has(key)) await this.syncAndReport(name);
    }

    /**
     * The environment's active `job` rows, or the one of `name`. A row of a
     * package that is switched off is left out, as every served read leaves its
     * items out, and so is a row of a legacy organization's layer. So is a row
     * the reads decline: one left over beside a packaged job of its name, which
     * the package seals. The packaged job runs, and the protocol's boot census
     * names the row. A row that cannot be read back is answered with no body,
     * which is refused by name.
     */
    private async readStoredJobs(name?: string): Promise<StoredJob[]> {
        const engine = this.service<IObjectQLEngine & { getDriverForObject?(object: string): unknown }>('objectql');
        if (!engine || !engine.getObject?.(SYS_METADATA)) return [];
        const rows: Array<Record<string, unknown>> = await engine.find(SYS_METADATA, {
            where: { type: JOB_TYPE, state: 'active', ...(name === undefined ? {} : { name }) },
            context: SYSTEM_CTX,
        });
        if (rows.length === 0) return [];
        const legacy = await readLegacyOrganizationRows(engine.getDriverForObject?.(SYS_METADATA));
        const registry = this.service<{ registry?: { isPackageDisabled?(id?: string): boolean } }>('objectql')?.registry;
        const protocol = this.service<JobStoreProtocol>('protocol');
        return rows
            .filter((row) => !legacy.has(String(row.id)) && protocol?.declinesStoredRow?.(JOB_TYPE, row.name, row) !== true)
            .map((row): StoredJob => {
                let body: unknown;
                try {
                    const raw = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
                    // A row at rest replays the stored conversions (ADR-0087 D2), as every direct read of one does.
                    body = applyConversionsToStoredItem(JOB_TYPE, raw);
                } catch { body = undefined; }
                const packageId = typeof row.package_id === 'string' && row.package_id !== '' ? row.package_id : undefined;
                return { name: String(row.name), packageId, body };
            })
            .filter((job) => job.packageId === undefined || registry?.isPackageDisabled?.(job.packageId) !== true);
    }

    // ── Plumbing ────────────────────────────────────────────────────────

    private policy(): ScheduledWorkPolicy {
        return readScheduledWorkPolicy(this.options.scheduledWorkPolicy);
    }

    private service<T>(name: string): T | undefined {
        try { return this.ctx?.getService<T>(name); } catch { return undefined; }
    }

    private enqueue<T>(work: () => Promise<T>): Promise<T> {
        const run = this.queue.then(() => {
            if (this.destroyed) throw new Error('the runtime is shutting down');
            return work();
        });
        this.queue = run.catch(() => undefined);
        return run;
    }
}
