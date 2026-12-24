// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0093 D8.1] Who reads a flow's runs is a member of their organization:
 * the run history's half of that rule.
 *
 * A door hands the engine the organizations its caller is served
 * (`AutomationEngine.runReadsWithin`; `servedOrganizations`,
 * `@objectstack/core`), and {@link listRunsPage} and {@link getRun}
 * (./run-history.ts) serve the runs of those organizations, and with a `null`
 * among them the runs that name none. Asked without organizations, both are
 * unscoped.
 *
 * Which organization a run is of is the one its `sys_automation_run` row is
 * stamped with ({@link runOrganizationOf}), so a run answers the same whether
 * the ring, a stored row or another process's mark tells of it. Whether that
 * organization is served is `servesOrganization` (`@objectstack/core`), the
 * check every service door shares.
 *
 * Two orderings the callers keep:
 *  - The sources are merged first and judged after ({@link servedWithin}), so
 *    the entry that is judged is the one that answers for the run.
 *  - Every source that has a window is narrowed before the window is taken, so
 *    a full page is served, and whether more exist is said of the runs this
 *    reader may be served. A source that cannot narrow itself is read in wider
 *    windows until the page is full or the source ends ({@link newestWithin}).
 *
 * A run whose organization cannot be told (`undefined`) is served to no reader
 * the rule bounds. A run that names none is `null`, which is an answer.
 */

import { servesOrganization, type ServedOrganizations } from '@objectstack/core';
import type { ExecutionLogEntry } from './engine-run-log.js';
import type { RunRecord, SuspendedRun, SuspendedRunStore } from './engine-resume.js';

/** The organizations a bounded read serves; absent, the read is unscoped. */
export interface RunReadScope {
    readonly organizations?: ServedOrganizations;
}

/** A run entry beside the organization of the run, read only when a scope asks. */
export interface ScopedRunEntry {
    readonly entry: ExecutionLogEntry;
    readonly organization: () => string | null | undefined | Promise<string | null | undefined>;
}

/**
 * The organization `run`'s row is stamped with: the store's own answer
 * (`SuspendedRunStore.organizationOf`), else the acting tenant, which is what
 * a store that stamps none records. `null` when it names none.
 */
export function runOrganizationOf(
    store: Pick<SuspendedRunStore, 'organizationOf'> | undefined,
    run: Pick<SuspendedRun, 'context' | 'organizationId'>,
): string | null {
    const named = typeof store?.organizationOf === 'function' ? store.organizationOf(run) : run.context?.tenantId;
    return typeof named === 'string' && named !== '' ? named : null;
}

/** {@link runOrganizationOf}, `undefined` where the store's answer throws: it never fails the run that asks. */
export function readRunOrganization(
    store: Pick<SuspendedRunStore, 'organizationOf'> | undefined,
    run: Pick<SuspendedRun, 'context' | 'organizationId'>,
): string | null | undefined {
    try {
        return runOrganizationOf(store, run);
    } catch {
        return undefined;
    }
}

/**
 * The organization the stored row of `runId` names, for a run whose own
 * context names none: a deployment that keeps one organization files such a
 * row under it (ADR-0131 D9). `null` where the row names none or there is no
 * row, `undefined` where the store cannot be read. `settled` says the answer is
 * the ended run's own row, which does not change; without a row there may be
 * one later, since it is written after the run is logged.
 */
export async function storedRunOrganization(
    store: SuspendedRunStore,
    runId: string,
): Promise<{ readonly organization: string | null | undefined; readonly settled: boolean }> {
    try {
        const ended = await store.loadTerminal?.(runId);
        if (ended) return { organization: ended.organizationId || null, settled: true };
        const parked = await store.load(runId);
        return { organization: parked ? runOrganizationOf(store, parked) : null, settled: false };
    } catch {
        return { organization: undefined, settled: false };
    }
}

/** Whether `scope` serves the run; an unscoped read serves every run and reads no organization. */
export async function servedWithin(scope: RunReadScope | undefined, run: Pick<ScopedRunEntry, 'organization'>): Promise<boolean> {
    const organizations = scope?.organizations;
    if (organizations === undefined) return true;
    const organization = await run.organization();
    return organization !== undefined && servesOrganization(organizations, organization);
}

/** The first `want` of `runs` that `scope` serves, judged in order and no further than that. */
export async function firstServedWithin<T extends ScopedRunEntry>(scope: RunReadScope | undefined, runs: readonly T[], want: number): Promise<T[]> {
    if (scope?.organizations === undefined) return [...runs];
    const kept: T[] = [];
    for (const run of runs) {
        if (kept.length >= want) break;
        if (await servedWithin(scope, run)) kept.push(run);
    }
    return kept;
}

/**
 * The newest `want` rows a newest-first source holds that `admits` keeps,
 * whether or not the source narrowed itself: a window that comes back with too
 * few of them is asked for again, twice as wide, until it is full or the
 * source has no more.
 */
async function newestWithin<T>(want: number, read: (window: number) => Promise<T[]>, admits: (row: T) => boolean): Promise<T[]> {
    for (let window = want; ; window *= 2) {
        const rows = await read(window);
        const kept = rows.filter(admits);
        if (kept.length >= want || rows.length < window || !(window > 0)) return kept.slice(0, want);
    }
}

/**
 * The newest `want` terminal records of `flowName` that `organizations` are
 * served. A record that does not say its organization (`undefined`: a store
 * that keeps none) is left out; `null` says it names none.
 */
export function historyWithin(
    store: SuspendedRunStore,
    flowName: string,
    want: number,
    organizations: ServedOrganizations,
): Promise<RunRecord[]> {
    return newestWithin(
        want,
        (window) => store.listHistory!(flowName, window, organizations),
        (record) => record.organizationId !== undefined && servesOrganization(organizations, record.organizationId),
    );
}

/**
 * The paused runs of `flowName` that `organizations` are served: the newest
 * `want` from a store that answers that question, else every one of them from
 * the store's complete per-flow read (or its listing).
 */
export async function pausedWithin(
    store: SuspendedRunStore,
    flowName: string,
    want: number,
    organizations: ServedOrganizations,
): Promise<SuspendedRun[]> {
    const admits = (run: SuspendedRun): boolean => {
        const organization = readRunOrganization(store, run);
        return organization !== undefined && servesOrganization(organizations, organization);
    };
    if (store.listPausedWithin) {
        return newestWithin(want, (window) => store.listPausedWithin!(flowName, window, organizations), admits);
    }
    const rows = store.listByFlow ? await store.listByFlow([flowName]) : await store.list();
    return rows.filter((run) => run.flowName === flowName && admits(run));
}
