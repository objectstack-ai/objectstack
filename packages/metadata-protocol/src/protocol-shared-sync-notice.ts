// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D3] What a metadata write says about two pull jobs that write the
 * same records: two mappings that fill one object by one `upsertKey`. They are
 * not refused, and nothing here refuses one; the person who switches a job on
 * or off is told which other job shares its records and what that means.
 *
 * | rule | said when |
 * |---|---|
 * | `sync-records-shared` | a job starts to share its records: it is switched on, first saved, or its mapping is pointed at the object |
 * | `sync-records-overwritten` | the same, or one mapping's source is changed, where the two sources are not set up alike |
 * | `sync-records-left-shared` | a job that shared its records stops writing them: switched off, repointed, or uninstalled with its package |
 *
 * Only a change is said: a save that leaves what a job shares as it was says
 * nothing. A door captures the jobs BEFORE its write goes live
 * ({@link captureSharedSyncs}) and asks for the notices AFTER, so what is
 * compared is what the registry serves. The doors are `saveMetaItem` in
 * publish mode, `publishMetaItem`, `publishPackageDrafts` and
 * `deletePackage`. Deleting one job, the history doors (rollback, revert,
 * undo), enabling, disabling or installing a package, and the uninstall door of
 * a package installed from a file or the marketplace say nothing. Nor does a
 * pair that ends because an `upsertKey` changed or a job moved to another
 * organization: that job still writes to the object.
 *
 * Which jobs share records is `writesSameRecords` (`@objectstack/core`), which
 * the purge asks too. Two jobs on one mapping share its read position and are
 * never told about each other.
 *
 * A notice names the other job to whoever made the write. It may: no read gate
 * covers `job`, so everyone signed in is served every job whole
 * (`shared-sync-target-notice.dogfood.test.ts` holds that). A gate added for
 * jobs has to be asked here, and by the purge answer's `sharedWith`, too.
 */

import { declaringPackageOf, pullJobTargets, writesSameRecords, type PullJobTarget } from '@objectstack/core';
import { resolveI18nLabel, type I18nLabel } from '@objectstack/spec/ui';
import type { RuntimeAuthoringIssue } from '@objectstack/spec/api';
import {
    SYNC_RECORDS_LEFT_SHARED, SYNC_RECORDS_OVERWRITTEN, SYNC_RECORDS_SHARED,
    sharedSyncJobList, sharedSyncUserMessage, sharedSyncUserTextLocale, type SharedSyncRule,
} from './protocol-shared-sync-notice.user-text.js';

/** The registry reads the notices ask. A registry without them (a test double, a metadata-only store) says nothing. */
interface SharedSyncRegistry {
    listItems(type: string): unknown[];
    /** The by-name read a pull resolves its mapping by (ADR-0150 D3); it throws when the name is refused. */
    resolveItem(type: string, name: string, callerPackageId?: string | null): unknown;
    getObject(name: string): unknown;
    getPackage?(id: string): { manifest?: { name?: unknown } } | undefined;
}

/** One notice, and the write it belongs to: the job it is about, and the mapping that job pulls. */
export interface SharedSyncNotice {
    readonly job: string;
    readonly jobPackage?: string;
    readonly mapping: string;
    readonly mappingPackage?: string;
    readonly issue: RuntimeAuthoringIssue;
}

export interface SharedSyncCapture {
    /** What the write changed, once it is live. Never throws. */
    notices(locales: readonly (string | null | undefined)[]): SharedSyncNotice[];
}

const NO_NOTICE: SharedSyncCapture = { notices: () => [] };

function sharedSyncRegistryOf(engine: unknown): SharedSyncRegistry | undefined {
    const registry = (engine as { registry?: Partial<SharedSyncRegistry> } | undefined)?.registry;
    return typeof registry?.listItems === 'function' && typeof registry.resolveItem === 'function' && typeof registry.getObject === 'function'
        ? registry as SharedSyncRegistry
        : undefined;
}

function targetsOf(registry: SharedSyncRegistry, jobs: readonly unknown[] = registry.listItems('job')): PullJobTarget[] {
    return pullJobTargets(jobs, (name, packageId) => {
        let item: unknown;
        try {
            item = registry.resolveItem('mapping', name, packageId);
        } catch {
            // The name is refused for this job, so its pull is refused too and writes nothing.
            return undefined;
        }
        if (item === undefined) return undefined;
        const holder = declaringPackageOf(item);
        return { item, packageId: holder, connectorPackage: connectorPackageOf(registry, item, holder) };
    });
}

/** The package whose connector instance a mapping's `connector` names, by the rule a pull resolves it by (ADR-0150 D9): from the mapping's holder. */
function connectorPackageOf(registry: SharedSyncRegistry, mapping: unknown, holder: string | undefined): string | undefined {
    const name = (mapping as { connectorSource?: { connector?: unknown } }).connectorSource?.connector;
    if (typeof name !== 'string') return undefined;
    try {
        return declaringPackageOf(registry.resolveItem('connector', name, holder));
    } catch {
        // The name is refused for this holder: it names no one instance.
        return undefined;
    }
}

const keyOf = (job: PullJobTarget): string => JSON.stringify([job.packageId ?? null, job.name]);

/** Whether `after` writes other records than `before` did, or reads them from another source. */
const changed = (before: PullJobTarget | undefined, after: PullJobTarget): boolean => before === undefined
    || before.mapping !== after.mapping || before.mappingPackage !== after.mappingPackage || before.organization !== after.organization
    || before.object !== after.object || before.source !== after.source || before.upsertKey.join() !== after.upsertKey.join();

/**
 * Capture which jobs write which records before a write of `type` goes live.
 * Only a `job` or a `mapping` can change it; `'package'` is an uninstall,
 * which can take both. Never throws: a read that fails leaves the notices out
 * and is logged, because the write it would have described is not at fault.
 */
export function captureSharedSyncs(engine: unknown, type: string): SharedSyncCapture {
    if (type !== 'job' && type !== 'mapping' && type !== 'package') return NO_NOTICE;
    const registry = sharedSyncRegistryOf(engine);
    if (!registry) return NO_NOTICE;
    const read = <T>(what: () => T, otherwise: T): T => {
        try {
            return what();
        } catch (error) {
            console.warn(`[Protocol] the jobs that write the same records could not be read, so no notice names them: ${(error as Error)?.message ?? String(error)}`);
            return otherwise;
        }
    };
    const before = read(() => targetsOf(registry), undefined);
    if (!before) return NO_NOTICE;
    // Read now: an uninstall takes its package's name with it.
    const names = read(() => new Map(before.map((job) => [job.packageId, packageNameOf(registry, job.packageId)])), new Map());
    return {
        notices: (locales) => read(() => noticesOf(registry, before, targetsOf(registry), names, locales), []),
    };
}

/** One job of a package, as {@link sharedObjectOfCopiedJob} is handed it. */
interface PackagedJob { readonly packageId: string; readonly name: string; readonly body: unknown }

/**
 * The object a copied job would fill together with its original once it is
 * switched on; `undefined` when it writes other records, as it does when its
 * object was copied with it. Asked after the copy's items are live. Never
 * throws, as {@link captureSharedSyncs}.
 */
export function sharedObjectOfCopiedJob(engine: unknown, original: PackagedJob, copy: PackagedJob): { name: string; label?: I18nLabel } | undefined {
    const registry = sharedSyncRegistryOf(engine);
    if (!registry) return undefined;
    try {
        const [a, b] = [original, copy].map(({ packageId, name, body }) =>
            targetsOf(registry, [{ ...(body as Record<string, unknown>), name, enabled: true, _packageId: packageId }])[0]);
        if (!a || !b || !writesSameRecords(a, b)) return undefined;
        const label = (registry.getObject(a.object) as { label?: I18nLabel } | undefined)?.label;
        return { name: a.object, ...(label ? { label } : {}) };
    } catch (error) {
        console.warn(`[Protocol] whether the copied job '${copy.name}' writes its original's records could not be read, so its note does not say: ${(error as Error)?.message ?? String(error)}`);
        return undefined;
    }
}

function packageNameOf(registry: SharedSyncRegistry, packageId: string | undefined): string | undefined {
    if (packageId === undefined) return undefined;
    const name = registry.getPackage?.(packageId)?.manifest?.name;
    return typeof name === 'string' && name.trim() !== '' ? name : packageId;
}

function noticesOf(
    registry: SharedSyncRegistry,
    before: readonly PullJobTarget[],
    after: readonly PullJobTarget[],
    names: ReadonlyMap<string | undefined, string | undefined>,
    locales: readonly (string | null | undefined)[],
): SharedSyncNotice[] {
    const locale = sharedSyncUserTextLocale(locales);
    const labelIn = (item: unknown, name: string): string => {
        const label = resolveI18nLabel((item as { label?: I18nLabel } | undefined)?.label, locale);
        return typeof label === 'string' && label.trim() ? label : name;
    };
    const notice = (rule: SharedSyncRule, job: PullJobTarget, others: readonly PullJobTarget[]): SharedSyncNotice => {
        const listed = others.map((other) => ({
            label: labelIn(other.job, other.name),
            holder: names.get(other.packageId) ?? packageNameOf(registry, other.packageId),
        }));
        const named = others.map((other) => `'${other.name}'${other.packageId ? ` (${other.packageId})` : ''}`).join(', ');
        return {
            job: job.name,
            ...(job.packageId !== undefined ? { jobPackage: job.packageId } : {}),
            mapping: job.mapping,
            ...(job.mappingPackage !== undefined ? { mappingPackage: job.mappingPackage } : {}),
            issue: {
                rule,
                severity: rule === SYNC_RECORDS_OVERWRITTEN ? 'warning' : 'info',
                where: `job "${job.name}"`,
                path: '',
                ...DEVELOPER_TEXT[rule](job, named),
                userMessage: sharedSyncUserMessage(rule, {
                    job: labelIn(job.job, job.name),
                    object: labelIn(registry.getObject(job.object), job.object),
                    others: sharedSyncJobList(listed, locale),
                }, locales),
            },
        };
    };

    const was = new Map(before.map((job) => [keyOf(job), job]));
    const is = new Map(after.map((job) => [keyOf(job), job]));
    const notices: SharedSyncNotice[] = [];

    // A pair is told once, by the first of its two jobs that changed.
    const told = new Set<string>();
    for (const job of after) {
        const old = was.get(keyOf(job));
        if (!changed(old, job)) continue;
        const shared: PullJobTarget[] = [];
        const overwritten: PullJobTarget[] = [];
        for (const other of after) {
            if (other === job || !writesSameRecords(job, other)) continue;
            const pair = [keyOf(job), keyOf(other)].sort().join();
            const oldOther = was.get(keyOf(other));
            const sharedBefore = old !== undefined && oldOther !== undefined && writesSameRecords(old, oldOther);
            const differs = job.source !== other.source;
            if (told.has(pair) || (sharedBefore && (!differs || old.source !== oldOther.source))) continue;
            told.add(pair);
            (differs ? overwritten : shared).push(other);
        }
        if (shared.length > 0) notices.push(notice(SYNC_RECORDS_SHARED, job, shared));
        if (overwritten.length > 0) notices.push(notice(SYNC_RECORDS_OVERWRITTEN, job, overwritten));
    }

    for (const job of before) {
        const now = is.get(keyOf(job));
        if (now?.object === job.object || registry.getObject(job.object) === undefined) continue;
        // Another job still pulls the same mapping, so its records are still kept up to date.
        if (after.some((other) => other.mapping === job.mapping && other.mappingPackage === job.mappingPackage && other.object === job.object)) continue;
        const left = after.filter((other) => writesSameRecords(job, other));
        if (left.length > 0) notices.push(notice(SYNC_RECORDS_LEFT_SHARED, job, left));
    }
    return notices;
}

const keyText = (job: PullJobTarget): string => job.upsertKey.map((field) => `\`${field}\``).join(', ');

/** What the developer or agent that made the write reads. */
const DEVELOPER_TEXT: Readonly<Record<SharedSyncRule, (job: PullJobTarget, others: string) => { message: string; hint: string }>> = {
    [SYNC_RECORDS_SHARED]: (job, others) => ({
        message: `Job '${job.name}' pulls mapping '${job.mapping}' into '${job.object}' by ${keyText(job)}. Doing the same through another mapping: ${others}. `
            + 'They write the same records: no record is doubled, and each run stamps the records it writes as its own.',
        hint: 'Nothing to change if this is meant. Before one of them is switched off or its records are purged, '
            + 'know that records still in use can be left out of date or be removed.',
    }),
    [SYNC_RECORDS_OVERWRITTEN]: (job, others) => ({
        message: `Job '${job.name}' pulls mapping '${job.mapping}' into '${job.object}' by ${keyText(job)}. Doing the same through a mapping `
            + `whose source is set up differently: ${others}. Where they answer a record with the same key, each run overwrites what was there.`,
        hint: `If the sources do not hold the same records, give one mapping its own \`targetObject\`.`,
    }),
    [SYNC_RECORDS_LEFT_SHARED]: (job, others) => ({
        message: `Job '${job.name}' no longer fills '${job.object}', which is still filled by the same key (${keyText(job)}) by: ${others}. `
            + `The records mapping '${job.mapping}' wrote stay. One it wrote last keeps its value until another job's source sends it again, `
            + 'and is not marked when the source deletes it.',
        hint: `To start clean, purge the records of mapping '${job.mapping}' and of each other mapping, then run the jobs that stay: a purge also makes its mapping read from the start.`,
    }),
};
