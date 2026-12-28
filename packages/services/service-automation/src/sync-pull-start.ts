// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D7] Start a pull and answer its run while it goes on
 * (`IAutomationService.startConnectorSourcePull`): what a person who asks for a
 * sync waits for is whether it could start, not the whole read.
 *
 * It is the pull a job runs (`./connector-pull.ts`), with its leases, its run
 * record and its log lines. Every refusal ahead of the first read of the
 * source reaches the caller; whatever stops the pull after that is on its
 * `sys_sync_run` row, and in the log, as for a scheduled one.
 */

import type { ConnectorSourcePullRequest, Logger, SyncRunStarted } from '@objectstack/spec/contracts';
import { ConnectorPullError } from './pull-refusal.js';
import { SYNC_RUN_OBJECT } from './sync-run-ledger.js';

/** How long a stopping server waits for the pulls started here: what the job service gives a run of its own. */
export const PULL_DRAIN_MS = 10_000;

/** A pull somebody asked for, and who. */
export type SyncPullStartRequest = ConnectorSourcePullRequest & { requestedBy?: string };

export interface SyncPullStarterInit {
    /** Run the pull; it calls `onReading` when nothing ahead of its first read can refuse it any more. */
    pull: (request: SyncPullStartRequest & { onReading: (runId: string | undefined) => void }) => Promise<unknown>;
    /** Whether a run record is kept: the answer is a run's id, so without one there is nothing to answer. */
    keepsRuns: () => boolean;
    logger: () => Pick<Logger, 'warn'> | undefined;
    drainMs?: number;
}

/** The pulls of one process that were started this way. */
export class SyncPullStarter {
    private readonly running = new Set<{ work?: Promise<unknown>; runId?: string }>();
    private stopping = false;

    constructor(private readonly init: SyncPullStarterInit) {}

    async start(request: SyncPullStartRequest): Promise<SyncRunStarted> {
        if (this.stopping || !this.init.keepsRuns()) {
            throw new ConnectorPullError(
                { code: 'SERVICE_UNAVAILABLE', status: 503, reason: 'run_record_unavailable', mapping: request.mapping },
                `Mapping "${request.mapping}": no pull can be started: `
                + (this.stopping ? 'the server is stopping. ' : `the run record (${SYNC_RUN_OBJECT}) is not served, so there would be no run to answer with. `)
                + 'Nothing was read.',
            );
        }
        return new Promise<SyncRunStarted>((resolve, reject) => {
            const pull: { work?: Promise<unknown>; runId?: string } = {};
            this.running.add(pull);
            // Once the caller is answered, `reject` does nothing: the pull has recorded and logged its own failure.
            pull.work = this.init.pull({
                ...request,
                onReading: (runId) => {
                    pull.runId = runId;
                    resolve({ runId: runId! });
                },
            }).then(
                // Answered by now; if a pull ever ends without saying it reads, its caller is not left waiting.
                () => reject(new Error(`[Automation] the pull of mapping "${request.mapping}" ended without a run to answer with.`)),
                reject,
            ).finally(() => this.running.delete(pull));
        });
    }

    /**
     * Start no more, and wait for the ones going on. One that is not done in
     * time ends with the process: the next boot closes its row as interrupted,
     * and what it committed stays.
     */
    async stop(): Promise<void> {
        this.stopping = true;
        if (this.running.size === 0) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<true>((resolve) => { timer = setTimeout(() => resolve(true), this.init.drainMs ?? PULL_DRAIN_MS); });
        const unfinished = await Promise.race([Promise.all([...this.running].map((pull) => pull.work)).then(() => false as const), late]);
        clearTimeout(timer);
        if (!unfinished) return;
        const runs = [...this.running].flatMap((pull) => pull.runId ?? []);
        this.init.logger()?.warn(
            `[Automation] the server stops with ${this.running.size} sync(s) that somebody started still going on: each stops with the `
            + `process, and the next boot closes its ${SYNC_RUN_OBJECT} row as interrupted. What it committed stays, and the next pull goes on from there.`,
            { runs },
        );
    }
}
