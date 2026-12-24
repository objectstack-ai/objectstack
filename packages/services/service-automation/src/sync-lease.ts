// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D2, D4] What keeps two sync runs apart, on the cluster lock
 * (`holdLease`, `@objectstack/service-cluster`).
 *
 * A pull looks each row up by the `upsertKey` and creates it when it finds
 * none. Two pulls that look at the same moment both find none and both create,
 * and from then on the copy exists twice and is refused as ambiguous. No
 * constraint of the target forbids it. Two leases do:
 *
 * - **The run lease**, one per mapping (its holder package and name) in one
 *   organization, held from before the run's row is written until it is closed.
 *   A second pull of the mapping, or a purge of its rows, finds it busy and does
 *   not start. It also gives each run the read position to itself.
 * - **The write lease**, one per target object in one organization, held for one
 *   batch's look-up and write. Two mappings may fill one object (an hourly
 *   incremental one and a nightly `full` one, say); each run waits for the
 *   other's batch, then finds the rows it wrote.
 *
 * A server that dies stops renewing, and its leases lapse {@link SYNC_LEASE_MS}
 * later. With no cluster service the lock is this kernel's own, which is
 * enough for one server and for no more. The lease is judged between batches:
 * a batch already being written when the store stays unreachable for the
 * lease's whole life is not stopped, and another server may then write too.
 *
 * Every key starts with the server's environment (`OS_ENVIRONMENT_ID`), since one
 * Redis serves every environment of a deployment under one prefix. A process
 * that serves several has one such variable for all of them; there the
 * organization in the key tells their runs apart.
 */

import { holdLease, type HeldLease, type HoldLeaseOptions } from '@objectstack/service-cluster';
import type { ILock, Logger } from '@objectstack/spec/contracts';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';

/** How long a lease outlives a server that stopped renewing it; renewed at a third of it. */
export const SYNC_LEASE_MS = 45_000;

/** How long a batch waits for another mapping's batch into the same object. */
export const SYNC_WRITE_WAIT_MS = 300_000;

/** What a run lease is held on. */
export type SyncRunLeaseScope = { organizationId?: string } & (
    /** One mapping's rows: a pull, or a purge of them. */
    | { kind: 'mapping'; mapping: string; mappingPackage?: string }
    /** A purge of the rows of every mapping of a name that say no package. */
    | { kind: 'without_package'; mapping: string }
    /** A purge of an object's rows that name no mapping. */
    | { kind: 'without_source'; object: string }
);

/**
 * The lock key of a run. Every part is encoded, so no name or id holds the
 * separator; an absent organization or package is the empty part, which no
 * present one spells.
 */
export function syncRunLeaseKey(scope: SyncRunLeaseScope, environment = syncEnvironment()): string {
    const what = scope.kind === 'mapping' ? [scope.mappingPackage ?? '', scope.mapping]
        : [scope.kind === 'without_package' ? scope.mapping : scope.object];
    return ['automation:sync', scope.kind, ...[environment, scope.organizationId ?? '', ...what].map(encodeURIComponent), 'run'].join(':');
}

/** The lock key of a batch into `object`; no organization where its rows belong to none. */
export function syncWriteLeaseKey(object: string, organizationId: string | undefined, environment = syncEnvironment()): string {
    return ['automation:sync', 'write', ...[environment, organizationId ?? '', object].map(encodeURIComponent), 'batch'].join(':');
}

/** The environment this server says it runs; empty when it says none. */
function syncEnvironment(): string {
    return process.env.OS_ENVIRONMENT_ID?.trim() ?? '';
}

export interface SyncLeasesInit {
    /** The deployment's lock, resolved at each use: the cluster service's, else this process's. */
    lock: () => ILock;
    warn: Logger['warn'];
    /** Default {@link SYNC_LEASE_MS}. */
    ttlMs?: number;
    /**
     * The organization the engine files a write under that names none (under
     * `single`, the one there is), so that a run that names it and one that does
     * not meet on one key.
     */
    unstatedOrganization?: () => Promise<string | undefined>;
    /**
     * Do the rows of `object` each belong to an organization? Where they do not,
     * every organization's pull looks for and writes the same rows, so they
     * share one write lease. Absent: yes.
     */
    rowsHaveOrganization?: (object: string) => boolean;
}

/** The write lease a run waited for stayed busy for {@link SYNC_WRITE_WAIT_MS}. */
export class SyncWriteBusyError extends Error {
    constructor(key: string) {
        super(`the cluster lock "${key}" stayed busy for ${SYNC_WRITE_WAIT_MS / 60_000} minutes`);
        this.name = 'SyncWriteBusyError';
    }
}

/** A lease of the run lapsed, or its renewal failed, while the run was going on. */
export class SyncLeaseLostError extends Error {
    constructor(key: string) {
        super(`the cluster lock "${key}" was lost while the run was going on`);
        this.name = 'SyncLeaseLostError';
    }
}

/** The leases of one server's sync runs. A lock that does not answer rejects: no run may start on a guess. */
export class SyncLeases {
    /** How long a lease outlives a server that stopped renewing it. */
    readonly ttlMs: number;

    constructor(private readonly init: SyncLeasesInit) {
        this.ttlMs = init.ttlMs ?? SYNC_LEASE_MS;
    }

    /** Hold the run lease of `scope` until released; `null` when another run holds it. */
    async run(scope: SyncRunLeaseScope): Promise<HeldLease | null> {
        return this.hold(syncRunLeaseKey({ ...scope, organizationId: await this.organizationOf(scope.organizationId) }), 0);
    }

    /**
     * Do one batch's look-up and write of `object` while no other sync run does
     * one there. Waits for the batch in the way, and is next after it unless
     * another run waits already; the lease goes back once
     * `work` has settled, when what it wrote is committed. `run` is the run
     * lease the caller holds, always taken first, so two runs never wait for
     * each other.
     *
     * Rejects before `work` starts with {@link SyncWriteBusyError}, with
     * {@link SyncLeaseLostError} when `run` is gone, or with the lock's own
     * error; and after it, with {@link SyncLeaseLostError}, when either lease
     * went while it ran. What `work` wrote stays written.
     */
    async write<T>(run: HeldLease, object: string, organizationId: string | undefined, work: () => Promise<T>): Promise<T> {
        const organization = this.init.rowsHaveOrganization?.(object) === false ? undefined : await this.organizationOf(organizationId);
        const key = syncWriteLeaseKey(object, organization);
        // The lock has no queue: it is asked again every few milliseconds, so a run
        // that gives it back and asks again at once would win it batch after batch.
        // Who waits therefore holds the turn, and that run waits behind it.
        const since = performance.now();
        const turn = await this.hold(`${key}:turn`, SYNC_WRITE_WAIT_MS, () => {});
        if (!turn) throw new SyncWriteBusyError(key);
        let lease: HeldLease | null;
        try {
            lease = await this.hold(key, Math.max(0, SYNC_WRITE_WAIT_MS - (performance.now() - since)));
        } finally {
            await turn.release();
        }
        if (!lease) throw new SyncWriteBusyError(key);
        const judge = (): void => {
            for (const held of [run, lease]) if (!held.isHeld()) throw new SyncLeaseLostError(held.key);
        };
        try {
            judge();
            const done = await work();
            judge();
            return done;
        } finally {
            await lease.release();
        }
    }

    /** The organization a run is keyed by: the one it names, else the one its writes are filed under. */
    async organizationOf(stated: string | undefined): Promise<string | undefined> {
        return stated ?? this.init.unstatedOrganization?.();
    }

    private hold(key: string, waitMs: number, onLost: HoldLeaseOptions['onLost'] = (lease, cause) => this.init.warn(
        `[Automation] the cluster lock "${lease.key}" was lost while its sync run was going on: the run stops before its next batch. `
        + "The lock's own answer is in this record's meta.",
        describeThrownForLog(cause),
    )): Promise<HeldLease | null> {
        return holdLease(this.init.lock(), key, { ttlMs: this.ttlMs, waitMs, onLost });
    }
}
