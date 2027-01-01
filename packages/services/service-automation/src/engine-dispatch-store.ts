// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// [#38667] The dispatch claim and activation stores: `FlowDispatchStore`,
// `MissedScheduledRun`, `FlowActivationStore` and the in-process claim TTL:
// top-level declarations of `engine.ts`, moved out of it whole.
//
// A MOVE, not a redesign: each declaration below is the text it had in
// `engine.ts`, in the same order, comments and docblocks included, unedited
// but for an `export` on a declaration another module now reads. `engine.ts`
// re-exports every name it exported before, so `index.ts` and every module
// that imports `./engine.js` read what they read.

import type { MetadataActivationWriteOptions } from '@objectstack/core';

/** What a claimed dispatch turned into (#14501). */
export type FlowDispatchOutcome = 'succeeded' | 'failed';

/** Where a run that paused stands: it still waits, or it ended as {@link FlowDispatchOutcome} says. */
export type PausedRunState = 'waiting' | FlowDispatchOutcome;

/** One run that failed after it had paused, and the key it was dispatched under ({@link AutomationEngine.takePausedRunFailures}). */
export interface PausedDispatchFailure {
    readonly key: string;
    readonly runId: string;
}

/**
 * One row of the dispatch-claim ledger, as a reader sees it (#14501).
 *
 * `outcome: null` is the honest third state, not a missing value: the claim
 * was taken and never settled — either the dispatch is in flight right now, or
 * the process that took it died mid-launch, or the row predates #14501. Every
 * consumer reads all three of those as **not delivered**, which is the safe
 * direction: an unforced `replay()` re-runs them rather than refusing on a
 * claim nobody ever settled.
 */
export interface FlowDispatchClaim {
    /** The dispatch key — the ledger row's primary id. */
    key: string;
    /** When the key was claimed (ISO-8601), or `null` if the store cannot say. */
    claimedAt: string | null;
    /** `waiting` while the run is paused, the outcome once it ended, or `null` while the claim is unsettled. */
    outcome: PausedRunState | null;
    /** When the outcome was recorded (ISO-8601), or `null` while unsettled. */
    settledAt: string | null;
    /**
     * The paused run the claim stands for: the one that waits, or one that
     * failed after its pause and that no job run has named yet. Absent or
     * `null` when there is none.
     */
    runId?: string | null;
}

/**
 * One scheduled due time that passed while the kernel was not ticking, as the
 * schedule trigger hands it to {@link AutomationEngine.recordMissedRun}.
 */
export interface MissedScheduledRun {
    readonly flowName: string;
    /** The due time that passed (ISO-8601). */
    readonly dueAt: string;
    /** When the next kernel found it undelivered (ISO-8601). */
    readonly detectedAt: string;
    /**
     * The `(flow, tick-window)` dispatch key a fire at {@link dueAt} would
     * have claimed — the trigger computes it, the engine never learns how.
     */
    readonly dispatchKey: string;
    /**
     * [ADR-0150 D8 row R10] The bare-shape key the same window had before the
     * key gained the flow's package, when it differs from {@link dispatchKey}.
     * A claim an older node wrote under it during a rolling upgrade is the
     * same window's claim (the transition read; retired once retention has
     * passed).
     */
    readonly legacyDispatchKey?: string;
    /** The acting organization the flow declares, when it declares one. */
    readonly organization?: string | null;
}

/**
 * What {@link AutomationEngine.recordMissedRun} did with one due time:
 * `recorded` — a `missed` entry is in the run history; `dispatched` — the
 * ledger holds a claim for its window, so it was not missed; `unverifiable` —
 * no ledger reading could be made, so nothing was recorded.
 */
export type MissedRunOutcome = 'recorded' | 'dispatched' | 'unverifiable';

/**
 * Persisted claim ledger for trigger dispatch idempotency (#10220), extended
 * by #14501 to record what each claim turned into.
 *
 * `claim(key)` is check-and-record: `true` means the caller now owns this
 * dispatch key and should launch the flow; `false` means some earlier sweep —
 * possibly in a previous process lifetime — already dispatched it. Backed by
 * `sys_flow_dispatch` in production (see `ObjectStoreFlowDispatchStore`), so
 * dedup survives kernel rebuild.
 *
 * `settle` and `read` are OPTIONAL, and their absence is a DECLARED
 * degradation rather than a silent one — the same posture
 * {@link SuspendedRunStore.claimSuspension} takes. A store that predates
 * #14501 implements neither: every claim then reads as unsettled, and the
 * `replay()` refusal the #14501 ruling adds simply never fires. Dedup is
 * unchanged; only the refusal is lost, and the engine says so once.
 */
export interface FlowDispatchStore {
    claim(key: string): Promise<boolean>;
    /**
     * Record the outcome of an already-claimed key. A no-op for a key that was
     * never claimed — settling is a transition on an existing row, never a way
     * to create one.
     */
    settle?(key: string, outcome: FlowDispatchOutcome): Promise<void>;
    /** The claim for `key`, or `null` when the key was never claimed. */
    read?(key: string): Promise<FlowDispatchClaim | null>;
    /** {@link read} for many keys at once; a key never claimed is left out. Without it each key is read alone. */
    readMany?(keys: readonly string[]): Promise<FlowDispatchClaim[]>;
    /**
     * Record where the paused run `runId` stands on a claimed key. Optional
     * with the two below: a ledger needs all three and {@link read} to say that
     * a run waits. Without them a run that pauses counts as `succeeded`,
     * whatever becomes of it. The rule, in this order:
     *
     * - `waiting`: the claim reads `waiting` and names `runId`, whatever it
     *   named before. One that is `succeeded` stays so and only names the run.
     * - Any other state changes nothing where the claim names another run.
     * - `succeeded`: the claim is `succeeded` and names no run.
     * - `failed`: a claim that is `waiting` or has no outcome is `failed` and
     *   names `runId`. Any other stays as it is.
     *
     * {@link settle} ends what the claim said of a paused run as well: it must
     * clear {@link FlowDispatchClaim.runId}. {@link read} and {@link readMany}
     * answer `runId` and `waiting` as they are stored.
     */
    settlePausedRun?(key: string, state: PausedRunState, runId: string): Promise<void>;
    /**
     * The claim on `key` stands for the run `runId` no longer: where it names
     * that run it names none, and one that is `waiting` has no outcome then.
     */
    releasePausedRun?(key: string, runId: string): Promise<void>;
    /**
     * Every claim that names a run: those that are `waiting`, or the others.
     * With `keyPrefixes`, only those whose key begins with one of them, letter
     * for letter; one more does no harm, the caller looks at the key again.
     */
    readPausedClaims?(which: 'waiting' | 'ended', keyPrefixes?: readonly string[]): Promise<FlowDispatchClaim[]>;
}

/**
 * [ADR-0126 §4] One packaged flow's deployment-level activation row, as the
 * engine sees it. The ledger's own columns are `metadata_type` / `name` /
 * `package_id` / `active`; `metadata_type` is fixed to `'flow'` by the store,
 * so it never reaches the engine. There is no tenant column on the table —
 * a row records that THIS ENVIRONMENT switched a packaged flow off.
 */
export interface FlowActivationRow {
    /** The packaged flow's machine name. */
    name: string;
    /**
     * The package that ships the flow. Every flow row names one — the toggle
     * refuses a flow no package ships before it writes — but the row type is
     * the shared ledger's (`MetadataActivationRow`, `@objectstack/core`),
     * where an absent package is the spelling of an environment-authored
     * position or permission set, so it is optional here too. Nothing reads
     * it back to decide anything.
     */
    packageId?: string;
    /** Is the packaged flow armed for this installation. */
    active: boolean;
}

/**
 * [ADR-0126 §7.2] The durable off-switch for packaged flows — the mechanism
 * that REPLACES the process-local `flowEnabled` map commit 02b41232d measured leaking
 * across tenants.
 *
 * Backed by `sys_metadata_activation` in production (see
 * `ObjectStoreFlowActivationStore`), so a disabled packaged flow stays
 * disabled across a restart — the property the retired in-process map could
 * not have, and the one that made its "mitigating but not exculpating" cold
 * boot the only thing limiting the leak commit 02b41232d measured.
 *
 * Absence of a row means the packaged default — ACTIVE — so an engine with no
 * store attached, or a store with no rows, behaves exactly as a stock boot
 * always has.
 */
export interface FlowActivationStore {
    /** Every flow activation row — the ledger is deployment-wide. */
    list(): Promise<FlowActivationRow[]>;
    /**
     * Insert or update the row for one packaged flow. `options.context` is the
     * caller the write is made for, already elevated (#26474); absent, the
     * store writes under its own system context and the row names nobody.
     */
    setActive(row: FlowActivationRow, options?: MetadataActivationWriteOptions): Promise<void>;
}

/**
 * TTL for the engine's IN-PROCESS dispatch-claim fallback (#10220). Every
 * dispatch key embeds a calendar day, so a key stops being producible once its
 * sweep day has passed; 48h comfortably outlives any key's claimable lifetime
 * while keeping the fallback map bounded.
 */
export const IN_PROCESS_DISPATCH_CLAIM_TTL_MS = 48 * 60 * 60 * 1000;
