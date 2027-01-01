// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * How each record of a time-relative sweep ended in its window, and which of
 * them a later run may repeat.
 *
 * | The record's claim | scheduled sweep, `trigger()` | `replay()` | `replay({ force: true })` |
 * |:---|:---|:---|:---|
 * | none | runs | runs | runs |
 * | `waiting` | skipped | skipped, and named | skipped, and named |
 * | `succeeded` | skipped | skipped | skipped |
 * | `failed` | left behind | runs | runs |
 * | no outcome | left behind | left behind | runs |
 *
 * `waiting` is a run that has paused, for a person, a timer or an event. It may
 * wait for days, so a sweep passes it without a word, and no replay starts a
 * second run beside it. The engine settles the claim when the run ends; from
 * then on the record is delivered or failed like any other. A run that fails
 * after its pause is also named once on the next job run
 * (`paused-run-failures.ts`), whose window need not reach the record any more.
 *
 * A failed run may have sent something before it failed, so only a person's
 * replay repeats it, never a timer. A claim with no outcome is a run that is
 * still going on another server, one that was cut off, or a claim of a release
 * that recorded none: the record may well have been done, so a plain replay
 * leaves it out where a cron flow's would run it. A cron flow risks one repeat
 * there; a sweep risks one for every record.
 */

import type { FlowDispatchClaimSurface } from './time-relative-trigger.js';
import type { FlowTriggerDispatch, ScheduleDispatchClaim, ScheduleDispatchOutcome, TriggerLogger } from './schedule-trigger.js';

/** What a record's claim says: how its run ended, that it waits, or nothing. */
export type RecordOutcome = ScheduleDispatchClaim['outcome'];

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
export type RecordOutcomes = ReadonlyMap<string, RecordOutcome>;

const errMessage = (err: unknown): string => (err as Error)?.message ?? String(err);

/** The claims of one trigger's sweeps, read and settled where {@link FlowDispatchClaimSurface} keeps them. */
export class SweepClaims {
    constructor(
        private readonly getSurface: () => FlowDispatchClaimSurface | null,
        private readonly local: Map<string, LocalClaim>,
        private readonly logger: TriggerLogger,
    ) {}

    /**
     * How each record ended, by its `claimKey`, in one read. Waiting under
     * either of a record's keys is waiting, and then delivered is delivered. `null` when the claims cannot be
     * read; `claim()` then still refuses a claimed record.
     */
    async read(flowName: string, records: readonly RecordKeys[]): Promise<RecordOutcomes | null> {
        const keys = records.flatMap((r) => (r.legacyKey ? [r.claimKey, r.legacyKey] : [r.claimKey]));
        const held = await this.outcomesOf(flowName, keys);
        if (!held) return null;
        const byRecord = new Map<string, RecordOutcome>();
        for (const { claimKey, legacyKey } of records) {
            const found = [claimKey, legacyKey].filter((k): k is string => k !== null && held.has(k)).map((k) => held.get(k));
            if (found.length === 0) continue;
            byRecord.set(claimKey, (['waiting', 'succeeded', 'failed'] as const).find((outcome) => found.includes(outcome)) ?? null);
        }
        return byRecord;
    }

    /**
     * Whether the attached surface keeps how a run ended. With one that does
     * not, a replay is a plain sweep, as it was before outcomes were recorded.
     */
    keepsOutcomes(): boolean {
        const surface = this.getSurface();
        if (typeof surface?.claim !== 'function') return true;
        return typeof surface.settleDispatch === 'function' && typeof surface.readDispatches === 'function';
    }

    /**
     * What the engine is told of a record's claims, so that it follows them past
     * a pause. Nothing where the claims are this trigger's own: nobody would
     * settle those later.
     */
    dispatchOf(keys: RecordKeys | null): FlowTriggerDispatch | undefined {
        if (!keys || typeof this.getSurface()?.claim !== 'function') return undefined;
        return { claimKeys: keys.legacyKey ? [keys.claimKey, keys.legacyKey] : [keys.claimKey] };
    }

    private async outcomesOf(flowName: string, keys: string[]): Promise<RecordOutcomes | null> {
        const surface = this.getSurface();
        if (typeof surface?.claim !== 'function') return new Map([...this.local].map(([key, claim]) => [key, claim.outcome]));
        if (keys.length === 0) return new Map();
        if (typeof surface.readDispatches !== 'function') return null;
        try {
            const claims = await surface.readDispatches(keys);
            return claims && new Map(claims.map((claim) => [claim.key, claim.outcome]));
        } catch (err) {
            this.logger.warn(
                `[time-relative] flow '${flowName}' could not read how its records ended today, so none of them is ` +
                    `run again: ${errMessage(err)}`,
            );
            return null;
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
                    `The ledger keeps what it held before, so a further replay may run the record again: ${errMessage(err)}`,
            );
        }
    }
}

/** The records a sweep found claimed today, not delivered, and did not run. */
export interface LeftBehind {
    readonly failed: string[];
    /** Its run has paused and not ended: only a replay names these. */
    readonly waiting: string[];
    readonly unsettled: string[];
    /** Claimed, and how the run ended cannot be read: only a replay names these. */
    readonly unread: string[];
    /** Run now and succeeded, but the claim does not say so. */
    readonly unrecorded: string[];
    /** Run now and succeeded, but the claim could not be read again to see whether it says so. */
    readonly unchecked: string[];
}

/** The most records a note names. */
const NAMED = 5;

function named(ids: readonly string[]): string {
    const more = ids.length - NAMED;
    return ids.slice(0, NAMED).map((id) => `'${id}'`).join(', ') + (more > 0 ? ` and ${more} more` : '');
}

/**
 * The note an administrator reads on the job run, or `undefined` when nothing
 * was left behind. "Run Again" on that run (#45722) is a plain replay, so it is
 * named where one helps; only a developer can replay with `force`.
 */
export function leftBehindNote({ failed, waiting, unsettled, unread, unrecorded, unchecked }: LeftBehind): string | undefined {
    const parts: string[] = [];
    if (failed.length > 0) {
        const one = failed.length === 1;
        parts.push(
            `${one ? '1 record' : `${failed.length} records`} failed earlier today and ${one ? 'was' : 'were'} not ` +
                `tried again: ${named(failed)}. The runs of the flow in Studio say why. Run Again on this job run runs ` +
                `${one ? 'it' : 'them'} again, if it is pressed today.`,
        );
    }
    if (waiting.length > 0) {
        const one = waiting.length === 1;
        parts.push(
            `${one ? '1 record was' : `${waiting.length} records were`} not run again, because the run started for ` +
                `${one ? 'it' : 'each'} earlier has paused and is still waiting: ${named(waiting)}. It goes on from there, and ` +
                `no replay starts a second one beside it, not even with force.`,
        );
    }
    if (unsettled.length > 0) {
        const one = unsettled.length === 1;
        parts.push(
            `${one ? '1 record was' : `${unsettled.length} records were`} started earlier today with no result on ` +
                `record: ${named(unsettled)}. ${one ? 'It' : 'They'} may still be running, or have been done. Check ` +
                `${one ? 'it' : 'them'} by hand. While no sweep of this job is running, a developer can replay it with ` +
                `force to run ${one ? 'it' : 'them'} again.`,
        );
    }
    if (unread.length > 0) {
        const one = unread.length === 1;
        parts.push(
            `${one ? '1 record was' : `${unread.length} records were`} started earlier today, but how ` +
                `${one ? 'its run' : 'their runs'} ended could not be read, so nothing was ` +
                `repeated: ${named(unread)}. Try again later; if it stays like this, ask a developer whether the ledger of ` +
                `these claims can be read.`,
        );
    }
    // A repaired record still reads as failed; one that ran for the first time has no result.
    const again = (it: 'it' | 'them') =>
        `further replay runs ${it} again: a plain one if ${it === 'it' ? 'it' : 'they'} had failed before, otherwise only one with force.`;
    if (unrecorded.length > 0) {
        const one = unrecorded.length === 1;
        parts.push(
            `${one ? '1 record was' : `${unrecorded.length} records were`} run now without a failure, but the result ` +
                `could not be put on record: ${named(unrecorded)}. A ${again(one ? 'it' : 'them')}`,
        );
    }
    if (unchecked.length > 0) {
        const one = unchecked.length === 1;
        parts.push(
            `${one ? '1 record was' : `${unchecked.length} records were`} run now without a failure, but it could not be ` +
                `checked that the result is on record: ${named(unchecked)}. If it is not, a ${again(one ? 'it' : 'them')}`,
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
