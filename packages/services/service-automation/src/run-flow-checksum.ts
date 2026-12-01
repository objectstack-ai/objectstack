// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The content identity of the flow body a run ran, kept for the whole life of
 * the run and after it ends.
 *
 * [#28405] A run records the checksum of the body it executes
 * (`flowContentChecksum`, `./flow-identity.ts`) on its suspension, so a resume
 * continues on that body. Before this module the identity ended there: a run
 * that resumed and finished wrote a terminal `sys_automation_run` row with an
 * empty `flow_checksum`, and nothing outside the engine could ask which body a
 * finished run had run. A reader that must not judge a run by a body it did
 * not run (the approvals plugin, deciding whether the record's approval has
 * ended) could only compare in-process registration times, which every
 * restart and every re-registration of the flow defeats.
 *
 * So the engine stamps the checksum on the run's own context
 * ({@link RUN_FLOW_CHECKSUM_CONTEXT_KEY}) where the run starts, beside its slot
 * and its root run. The stamp rides every suspension of the run (the context
 * crosses JSON to the durable store and back, so it is plain data) and every
 * resume, and the terminal record carries it to the row
 * (`RunRecord.flowChecksum`).
 *
 * The stamp names the run it belongs to. A child run (a `subflow` body, a
 * `map` item) builds its context from its parent's, and a caller's context
 * can be a parent run's; a stamp read for any other run id is not this run's
 * and reads as none. A child is stamped again at its own start with its own
 * body's checksum.
 *
 * Two reads answer from it (`AutomationEngine.getRunFlowChecksum` and
 * `AutomationEngine.getFlowBodyChecksum`); the bodies live here, the engine
 * only calls them.
 */

import type { ExecutionLogEntry, RunRecord, SuspendedRun } from './engine.js';

/** The context key the run's body checksum rides on. Engine-owned, like `$rootRun`. */
export const RUN_FLOW_CHECKSUM_CONTEXT_KEY = '$flowChecksum';

/**
 * The stamp: the run it belongs to, and its body's checksum, or `null` when
 * the run ran no body known by content (a body that could not be hashed, a
 * run that resumed on another body than the one it started on, a run parked
 * before identities were recorded).
 */
interface RunFlowChecksumStamp {
    runId: string;
    checksum: string | null;
}

function isChecksum(value: unknown): value is string {
    return typeof value === 'string' && value !== '';
}

/** The stamp `context` carries for `runId`, or `undefined` when it carries none for that run. */
function stampOf(context: unknown, runId: string): RunFlowChecksumStamp | undefined {
    if (context === null || typeof context !== 'object') return undefined;
    const raw = (context as Record<string, unknown>)[RUN_FLOW_CHECKSUM_CONTEXT_KEY] as Record<string, unknown> | null | undefined;
    if (!raw || typeof raw !== 'object' || raw.runId !== runId) return undefined;
    return { runId, checksum: isChecksum(raw.checksum) ? raw.checksum : null };
}

/**
 * Stamp a starting run's own context (the run context the engine built for
 * it, never the caller's) with the checksum of the body it runs. Always
 * written, never inherited: whatever a parent's copy carried is replaced.
 */
export function stampRunFlowChecksum(runContext: object, runId: string, checksum: string | undefined): void {
    const stamp: RunFlowChecksumStamp = { runId, checksum: isChecksum(checksum) ? checksum : null };
    (runContext as Record<string, unknown>)[RUN_FLOW_CHECKSUM_CONTEXT_KEY] = stamp;
}

/**
 * A resumed run's context, as the segment about to run carries it: a copy
 * where it changes, so the persisted context is left as it parked.
 *
 *  - A run whose pinned body could not be recovered resumes on another body
 *    (`resolveResumeTarget`'s `unrecovered`): from here it has run no single
 *    body, so it is stamped `null`, whatever it carried.
 *  - A run that carries its own stamp keeps it: the resume runs that body.
 *  - A run parked before the stamp existed carries none: it gets the identity
 *    its suspension pinned (#28405), the body it resumes on, or `null` when
 *    the suspension pinned none.
 */
export function resumeRunFlowChecksum<T extends object>(
    context: T,
    runId: string,
    pinned: string | undefined,
    unrecovered: boolean,
): T {
    const own = stampOf(context, runId);
    if (unrecovered) {
        return own && own.checksum === null
            ? context
            : { ...context, [RUN_FLOW_CHECKSUM_CONTEXT_KEY]: { runId, checksum: null } satisfies RunFlowChecksumStamp };
    }
    if (own) return context;
    const stamp: RunFlowChecksumStamp = { runId, checksum: isChecksum(pinned) ? pinned : null };
    return { ...context, [RUN_FLOW_CHECKSUM_CONTEXT_KEY]: stamp };
}

/**
 * The checksum the record of run `runId` carries: the run's own stamp on
 * `context` (`null` reads as none, on purpose); for a context with no stamp of
 * this run's (a run parked before the stamp), the identity the suspension a
 * resume consumed pinned, when the record carries one; else none.
 */
export function runRecordFlowChecksum(
    context: unknown,
    runId: string,
    consumedSuspension?: SuspendedRun,
): string | undefined {
    const own = stampOf(context, runId);
    if (own) return own.checksum ?? undefined;
    return consumedSuspension?.runId === runId ? consumedSuspension.flowChecksum : undefined;
}

/** What {@link getRunFlowChecksum} reads. */
export interface RunFlowChecksumHost {
    /** The in-memory run ring, newest last. */
    readonly executionLogs: readonly ExecutionLogEntry[];
    /** The checksum each ring entry's record carried, keyed by the entry object. */
    readonly entryFlowChecksums: WeakMap<ExecutionLogEntry, string>;
    /** The durable store, when one is attached. */
    readonly store?: {
        loadTerminal?(runId: string): Promise<RunRecord | null>;
        load(runId: string): Promise<SuspendedRun | null>;
    };
}

/**
 * The body of `AutomationEngine.getRunFlowChecksum`: the checksum of the body
 * the run `runId` ran, read in the order `getRun` reads the run itself — the
 * newest ring entry, then the terminal row, then the paused row — so the
 * identity and the status a caller reads beside it describe the same record.
 * `undefined` when the run recorded none (a run that finished before terminal
 * records carried it, a body that could not be hashed) or is not found.
 *
 * Throws when the store throws: unlike `getRun`, which degrades an outage to
 * "no such run", this answers a question a caller must not read as "no
 * identity" — a caller that cannot afford a throw catches it and reads it as
 * "not known".
 */
export async function getRunFlowChecksum(this: RunFlowChecksumHost, runId: string): Promise<string | undefined> {
    for (let i = this.executionLogs.length - 1; i >= 0; i--) {
        const entry = this.executionLogs[i];
        if (entry.id === runId) return this.entryFlowChecksums.get(entry);
    }
    if (!this.store) return undefined;
    if (this.store.loadTerminal) {
        const record = await this.store.loadTerminal(runId);
        if (record) return record.flowChecksum;
    }
    return (await this.store.load(runId))?.flowChecksum;
}
