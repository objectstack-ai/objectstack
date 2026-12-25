// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * How each record of a time-relative sweep ended in its window, and which of
 * them a later run may repeat.
 *
 * | The record's claim | scheduled sweep, `trigger()` | `replay()` | `replay({ force: true })` |
 * |:---|:---|:---|:---|
 * | none | runs | runs | runs |
 * | `succeeded` | skipped | skipped | skipped |
 * | `failed` | left behind | runs | runs |
 * | no outcome | left behind | left behind | runs |
 *
 * A failed run may have sent something before it failed, so only a person's
 * replay repeats it, never a timer. A claim with no outcome is a run that was
 * cut off, or a claim of a release that recorded none: the record may well have
 * been done, so a plain replay leaves it out where a cron flow's would run it.
 * A cron flow risks one repeat there; a sweep risks one for every record.
 */

import type { FlowDispatchClaimSurface } from './time-relative-trigger.js';
import type { ScheduleDispatchOutcome, TriggerLogger } from './schedule-trigger.js';

/** The two keys one record is claimed under; `legacyKey` is null where there is none. */
export interface RecordKeys {
    readonly claimKey: string;
    readonly legacyKey: string | null;
}

/** An in-process claim, kept where no claim surface resolves. */
export interface LocalClaim {
    readonly at: number;
    outcome: ScheduleDispatchOutcome | null;
}

/** The outcomes of a sweep's records: `null` is a claim with none, an absent key is no claim. */
export type RecordOutcomes = ReadonlyMap<string, ScheduleDispatchOutcome | null>;

const errMessage = (err: unknown): string => (err as Error)?.message ?? String(err);

/** The claims of one trigger's sweeps, read and settled where {@link FlowDispatchClaimSurface} keeps them. */
export class SweepClaims {
    constructor(
        private readonly getSurface: () => FlowDispatchClaimSurface | null,
        private readonly local: Map<string, LocalClaim>,
        private readonly logger: TriggerLogger,
    ) {}

    /**
     * How each record ended, by its `claimKey`, in one read. Delivered under
     * either of a record's keys is delivered. A ledger that cannot answer
     * answers no claim at all; `claim()` then still refuses a claimed record.
     */
    async read(flowName: string, records: readonly RecordKeys[]): Promise<RecordOutcomes> {
        const keys = records.flatMap((r) => (r.legacyKey ? [r.claimKey, r.legacyKey] : [r.claimKey]));
        const held = await this.outcomesOf(flowName, keys);
        const byRecord = new Map<string, ScheduleDispatchOutcome | null>();
        for (const { claimKey, legacyKey } of records) {
            const found = [claimKey, legacyKey].filter((k): k is string => k !== null && held.has(k)).map((k) => held.get(k));
            if (found.length === 0) continue;
            byRecord.set(claimKey, found.includes('succeeded') ? 'succeeded' : found.includes('failed') ? 'failed' : null);
        }
        return byRecord;
    }

    private async outcomesOf(flowName: string, keys: string[]): Promise<RecordOutcomes> {
        const surface = this.getSurface();
        if (typeof surface?.claim !== 'function') return new Map([...this.local].map(([key, claim]) => [key, claim.outcome]));
        if (keys.length === 0 || typeof surface.readDispatches !== 'function') return new Map();
        try {
            return new Map((await surface.readDispatches(keys)).map((claim) => [claim.key, claim.outcome]));
        } catch (err) {
            this.logger.warn(
                `[time-relative] flow '${flowName}' could not read how its records ended today, so none of them is ` +
                    `run again: ${errMessage(err)}`,
            );
            return new Map();
        }
    }

    /** Record how one record's run ended, under both of its keys. Never fails the sweep. */
    async settle(flowName: string, { claimKey, legacyKey }: RecordKeys, outcome: ScheduleDispatchOutcome): Promise<void> {
        const surface = this.getSurface();
        if (typeof surface?.claim !== 'function') {
            const claim = this.local.get(claimKey);
            if (claim && claim.outcome !== 'succeeded') claim.outcome = outcome;
            return;
        }
        if (typeof surface.settleDispatch !== 'function') return;
        try {
            await surface.settleDispatch(claimKey, outcome);
            if (legacyKey) await surface.settleDispatch(legacyKey, outcome);
        } catch (err) {
            this.logger.warn(
                `[time-relative] flow '${flowName}' could not record the outcome '${outcome}' for key '${claimKey}'. ` +
                    `The claim keeps no outcome, so a plain replay leaves the record out: ${errMessage(err)}`,
            );
        }
    }
}

/** The records a sweep found claimed today, not delivered, and did not run. */
export interface LeftBehind {
    readonly failed: string[];
    readonly unsettled: string[];
}

/** The most records a note names. */
const NAMED = 5;

function named(ids: readonly string[]): string {
    const more = ids.length - NAMED;
    return ids.slice(0, NAMED).map((id) => `'${id}'`).join(', ') + (more > 0 ? ` and ${more} more` : '');
}

/**
 * The note an administrator reads on the job run, or `undefined` when nothing
 * was left behind. No screen replays a job, so it says who can.
 */
export function leftBehindNote({ failed, unsettled }: LeftBehind): string | undefined {
    const parts: string[] = [];
    if (failed.length > 0) {
        const one = failed.length === 1;
        parts.push(
            `${one ? '1 record' : `${failed.length} records`} failed earlier today and ${one ? 'was' : 'were'} not ` +
                `tried again: ${named(failed)}. The runs of the flow in Studio say why; a developer can replay this job ` +
                `to run ${one ? 'it' : 'them'} again.`,
        );
    }
    if (unsettled.length > 0) {
        const one = unsettled.length === 1;
        parts.push(
            `${one ? '1 record was' : `${unsettled.length} records were`} started earlier today with no result on ` +
                `record, so ${one ? 'it' : 'they'} may have been done: ${named(unsettled)}. Check ${one ? 'it' : 'them'} ` +
                `by hand; a developer can replay this job with force to run ${one ? 'it' : 'them'} again.`,
        );
    }
    return parts.length > 0 ? parts.join(' ') : undefined;
}

/** The note on a replay that ran nothing and left nothing behind. */
export function nothingRunNote(matched: number): string {
    return matched === 0
        ? 'Nothing was run: no record matches today.'
        : `Nothing was run: ${matched === 1 ? 'the 1 matching record was' : `all ${matched} matching records were`} already run today.`;
}
