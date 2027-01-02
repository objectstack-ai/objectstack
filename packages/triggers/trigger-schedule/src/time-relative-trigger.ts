// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { AutomationContext, JobSchedule, JobHandler } from '@objectstack/spec/contracts';
import {
    TimeRelativeTriggerSchema,
    TIME_RELATIVE_DEFAULT_CRON,
    TIME_RELATIVE_DEFAULT_MAX_RECORDS,
} from '@objectstack/spec/automation';
import type { TimeRelativeTrigger as TimeRelativeDescriptor } from '@objectstack/spec/automation';
import {
    armJob,
    normalizeSchedule,
    reportBindFailure,
    describeScheduleRunOwnership,
    refuseMissingOrganization,
    refuseScheduledWorkDisabled,
    resolveBindingOrganization,
    readScheduledWorkPolicy,
    type ScheduledWorkPolicySource,
    type ScheduledWorkTriggerOptions,
} from './schedule-trigger.js';
import type { ScheduledRunOwnership } from '@objectstack/types';
import { calendarPartsInTzOrUtc, isFederatedObject, wallClockToUtcMs } from '@objectstack/core';
// [#18378] The ONE resolver for "which organization does this record BELONG
// to" — the WALL question (`tenancy.enabled: false` ⇒ nothing, then a declared
// `tenancy.tenantField`, then the kernel's `organization_id`), shared with the
// platform's own wall reading rather than re-spelled here. ⛔ Never a local
// column read, and ⛔ never the STAMP question: see `organizationOfRecord`.
import {
    createRecordWallOrganizationResolver,
    type RecordOrganizationResolver,
} from '@objectstack/metadata-core';
import type {
    FlowTrigger,
    FlowTriggerBinding,
    FlowTriggerCallback,
    JobServiceSurface,
    ScheduleDispatchClaim,
    ScheduleDispatchOutcome,
    TriggerLogger,
} from './schedule-trigger.js';
import { SweepClaims, leftBehindNote, nothingRunNote, type LeftBehind, type LocalClaim, type RecordKeys, type RecordOutcomes } from './time-relative-claims.js';
import { dispatchKeyPrefixes, pausedRunFailureNote, type PausedRunFailureSource } from './paused-run-failures.js';

/**
 * The slice of the ObjectQL data engine this trigger needs: run a filtered
 * `find` (to discover the records whose date field falls in the window) and,
 * optionally, probe whether an object is registered. Typed structurally — same
 * decoupling pattern the record-change trigger uses for its hook surface — so
 * this plugin does not take a build dependency on the engine package.
 */
export interface TimeRelativeDataEngine {
    find(
        objectName: string,
        query?: {
            where?: Record<string, unknown>;
            fields?: string[];
            limit?: number;
            /**
             * The sweep's execution context. Two INDEPENDENT axes, and this
             * sweep sets both (commit ecdfc9411):
             *
             *  - `isSystem` is AUTHORIZATION — a background sweep must see
             *    every row the organization holds, not the RLS-scoped subset
             *    some absent user would see.
             *  - `tenantId` is TENANCY — which organization those rows belong
             *    to. The engine turns it into `DriverOptions.tenantId` and the
             *    driver scopes the read.
             *
             * The engine's own contract keeps them apart in as many words
             * (`Engine.buildDriverOptions`: *"System / isSystem callers may
             * still cross tenants by clearing `tenantId` themselves"*), so
             * elevating a sweep has never implied unscoping it — the previous
             * shape simply never passed the second one. Both members are
             * `ExecutionContext` keys the engine's `find` already accepts
             * (`EngineQueryOptions.context` is `ExecutionContextSchema.partial()`),
             * so naming `tenantId` here widens no contract; it declares the
             * slice of one this trigger uses. `timezone` is a third such member:
             * the zone the engine reads the window's days in.
             */
            context?: { isSystem?: boolean; tenantId?: string; timezone?: string };
        },
    ): Promise<Array<Record<string, unknown>> | undefined>;
    /**
     * Optional object-existence probe (the ObjectQL engine's `getObject`).
     * When present, {@link TimeRelativeTrigger.start} uses it to call out a
     * descriptor whose `object` matches no registered object at bind time —
     * otherwise the sweep just quietly finds nothing forever.
     */
    getObject?(name: string): unknown;
}

/**
 * The slice of the automation service this trigger needs for dispatch
 * idempotency (#10220): claim a dispatch key against the persisted
 * `sys_flow_dispatch` ledger. `true` = this caller owns the dispatch; `false` =
 * an earlier sweep (possibly in a previous process lifetime) already made it.
 * Typed structurally — like {@link TimeRelativeDataEngine} — so this plugin
 * never learns the ledger's table name and takes no build dependency on
 * `@objectstack/service-automation`.
 */
export interface FlowDispatchClaimSurface extends PausedRunFailureSource {
    claim(key: string): Promise<boolean>;
    /**
     * [ADR-0150 D8 row R10] The dispatch key's coordinates for the flow (the
     * one D3 rule, asked with no caller): `packageId` is the key's package
     * segment, `null` for the bare shape; `claimBare` says whether the bare-
     * shape key is claimed first (one package holds the flow) or not at all
     * (two or more packages hold it). Optional: a surface without it keys by
     * the bare shape, as before. [#31696] `name` is the flow's name where
     * `flowName` is a slot key (`PACKAGE/NAME`): the key spells the name.
     */
    flowDispatchHolder?(flowName: string): { packageId: string | null; claimBare: boolean; name?: string };
    /**
     * Record how the dispatch claimed under `key` ended. Optional: with a
     * surface that has none, a failed record cannot be told from a delivered
     * one, so no replay runs it again.
     */
    settleDispatch?(key: string, outcome: ScheduleDispatchOutcome): Promise<void>;
    /**
     * The claims held for `keys`, each with its outcome; a key with no claim is
     * left out. `null` when they cannot be read. Optional, as above. A run that
     * has paused and not ended reads `waiting`.
     */
    readDispatches?(keys: readonly string[]): Promise<ReadonlyArray<{ key: string; outcome: ScheduleDispatchClaim['outcome'] }> | null>;
}

/**
 * The `(flow, window scope, record)` dispatch key (#10220).
 *
 * [ADR-0150 D8 row R10] A flow one package holds carries that package:
 * `time-relative:PACKAGE:FLOW:SCOPE:RECORD_ID`; any other flow keeps the bare
 * shape `time-relative:FLOW:SCOPE:RECORD_ID`. A scope begins with the window's
 * date, so the two shapes never collide; the automation service's boot re-key
 * reads the same grammar (`bareDispatchKeyFlow`).
 */
export function timeRelativeDispatchKey(flowName: string, scope: string, recordId: string, packageId?: string | null): string {
    return packageId
        ? `time-relative:${packageId}:${flowName}:${scope}:${recordId}`
        : `time-relative:${flowName}:${scope}:${recordId}`;
}

/** Job-name namespace so time-relative sweeps never collide with plain schedule jobs. */
const JOB_PREFIX = 'flow-time-relative';

const MS_PER_DAY = 86_400_000;

/**
 * TTL for the trigger's IN-PROCESS claim fallback (#10220): every dispatch key
 * embeds a calendar day, so no key is producible more than ~48h after it was
 * first claimable — pruning at that age keeps the fallback map bounded without
 * ever forgetting a key a sweep could still produce.
 */
const LOCAL_CLAIM_TTL_MS = 48 * 60 * 60 * 1000;

/**
 * A closed, inclusive window of calendar days, `[gte, lte]`, each a bare
 * `YYYY-MM-DD`. The engine reads a bare day in the sweep's zone: on a
 * `datetime` field the window runs from the first instant of `gte` to the last
 * of `lte` there, and a `date` field is compared as the day itself.
 */
export interface DateWindow {
    /** First day (inclusive), `YYYY-MM-DD`. */
    gte: string;
    /** Last day (inclusive), `YYYY-MM-DD`. */
    lte: string;
}

// ─── Pure window math (whole calendar days) ─────────────────────────

/**
 * The calendar day `now` falls on in `timezone`, as the UTC midnight that
 * spells it (ADR-0053 D1, the form `today()` returns). No zone is UTC.
 * [#20599] Built by core's `wallClockToUtcMs`, never `Date.UTC`, which reads a
 * year from 0 to 99 as 1900 + year: an offset that reaches 0001..0099 keeps
 * its year.
 */
function calendarDay(now: Date, timezone?: string): Date {
    return new Date(wallClockToUtcMs(calendarPartsInTzOrUtc(now, timezone)));
}

/** `day` shifted by `n` whole days, as `YYYY-MM-DD` (exact: a calendar day has no DST). */
function dayText(day: Date, n = 0): string {
    return new Date(day.getTime() + n * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * Compute the inclusive date window(s) a descriptor selects, relative to `now`.
 *
 * - `offsetDays` → one single-day window per offset (`today + offset`), so the
 *   sweep fires exactly on each threshold day (the robust T-minus reminder).
 * - `withinDays` → one range window: `[today, today + N]` when N ≥ 0 (upcoming),
 *   or `[today − |N|, today]` when N < 0 (overdue lookback). Always includes today.
 *
 * Whole calendar days, counted from `now`'s UTC day. A caller with a reference
 * zone passes that zone's day as a UTC midnight, as the sweep does.
 */
export function computeDateWindows(desc: TimeRelativeDescriptor, now: Date): DateWindow[] {
    return computeWindowClaimScopes(desc, now).map((s) => s.window);
}

/**
 * A date window paired with the **claim scope** naming its identity for the
 * dispatch dedup key (#10220, maintainer ruling 2026-08-20).
 */
export interface WindowClaimScope {
    window: DateWindow;
    /**
     * Window-identity fragment of the dispatch key — what makes a re-scan of
     * the SAME window dedup while a genuinely new window fires again:
     *
     * - offset mode → `<windowDay>:offset<n>`: the window day is the date the
     *   record's field must fall on, so editing the field to a new day (or a
     *   different offset matching) yields a new key and legitimately re-fires.
     *   Re-scans of one window all derive the same day → deduped.
     * - range mode → `<sweepDay>:within<n>`: keyed on the SWEEP day, not the
     *   (constant) field value, so the documented `withinDays` semantic —
     *   "fires every day the record stays in range" — remains true: each new
     *   day is a new key, but never twice in one day.
     */
    scope: string;
}

/**
 * {@link computeDateWindows}, with each window's claim scope (#10220). One
 * derivation for both so the matching rule and the dedup key can never drift.
 */
export function computeWindowClaimScopes(desc: TimeRelativeDescriptor, now: Date): WindowClaimScope[] {
    const today = calendarDay(now);

    if (desc.offsetDays && desc.offsetDays.length > 0) {
        return desc.offsetDays.map((offset) => {
            const day = dayText(today, offset);
            return { window: { gte: day, lte: day }, scope: `${day}:offset${offset}` };
        });
    }

    const n = desc.withinDays ?? 0;
    const sweepDay = dayText(today);
    const window: DateWindow =
        n >= 0
            ? { gte: sweepDay, lte: dayText(today, n) }
            // Negative: window extends into the past, still anchored to (and including) today.
            : { gte: dayText(today, n), lte: sweepDay };
    return [{ window, scope: `${sweepDay}:within${n}` }];
}

/**
 * The slot `@objectstack/objectql`'s `context-timezone.ts` declares
 * (`CONTEXT_TIMEZONE_SLOT`), named by its `Symbol.for` key: a runtime import of
 * that package is not one this plugin has.
 */
const CONTEXT_TIMEZONE_SLOT = Symbol.for('objectstack.objectql.contextTimezone');

/**
 * The zone the engine gives system work in `context`'s organization (ADR-0053
 * D-D1 item 16): the organization's own setting, else the deployment's default.
 * Asked through the engine's own step, so a sweep's window and its `filter`
 * name one day. `undefined` is UTC: that zone, or an engine without the step.
 */
async function engineTimezone(
    engine: TimeRelativeDataEngine,
    context: { isSystem: true; tenantId?: string },
): Promise<string | undefined> {
    const complete = (engine as unknown as Record<symbol, unknown>)[CONTEXT_TIMEZONE_SLOT];
    if (typeof complete !== 'function') return undefined;
    const completed = await (complete as (c: typeof context) => Promise<{ timezone?: string }>)(context);
    return completed.timezone;
}

/**
 * Build the ObjectQL `where` map for one date window: the descriptor's static
 * `filter` (if any) ANDed with a `$gte`/`$lte` range on the date field. The map
 * form is the canonical filter shape both drivers evaluate verbatim (the same
 * shape the platform's own retention sweep uses).
 */
export function buildWindowWhere(desc: TimeRelativeDescriptor, window: DateWindow): Record<string, unknown> {
    return {
        ...(desc.filter ?? {}),
        [desc.dateField]: { $gte: window.gte, $lte: window.lte },
    };
}

/**
 * [commit ecdfc9411] Why the engine will DROP this sweep's tenant scope for `schema`, or
 * `null` when it will apply it.
 *
 * `Engine.buildDriverOptions` scopes a read by `context.tenantId` unless the
 * object opts out, and it documents exactly two opt-outs: `tenancy.enabled:
 * false` (ADR-0066 — a platform-global catalog, whose NULL-organization rows
 * would vanish under a scope) and `isFederatedObject` (ADR-0015 — a federated
 * object whose table belongs to a remote database, where the platform has no
 * ground to guess a tenant column onto someone else's schema).
 *
 * ⛔ This is NOT a copy of that predicate for the sweep to act on — the sweep
 * passes `tenantId` either way and lets the engine decide. It exists so the
 * bind line can SAY that a declared organization is inert for this object,
 * which is the one case where the ruling's containment is not achievable and
 * the flow's declaration would otherwise imply it is. Read from the schema the
 * engine's own `getObject` hands back; an unrecognised shape answers `null`
 * (say nothing) rather than guessing.
 *
 * Module-private on purpose: its only consumer is the bind line below, and this
 * package's barrel already states the rule that an export with no consumer
 * outside its own package does not belong in it.
 */
function organizationScopeIsInertFor(schema: unknown): string | null {
    if (!schema || typeof schema !== 'object') return null;
    const s = schema as { tenancy?: { enabled?: unknown } | null; external?: unknown };
    if (s.tenancy?.enabled === false) return 'declares `tenancy: { enabled: false }` (ADR-0066, platform-global)';
    if (isFederatedObject(s)) return 'is a federated object (ADR-0015 `external`), whose table the remote database owns';
    return null;
}

/** The claim keys of the records a sweep matched, and of those its own note names as failed. */
interface SweptKeys {
    readonly matched: ReadonlySet<string | null>;
    readonly named: ReadonlySet<string | null>;
}

function errMessage(err: unknown): string {
    return (err as Error)?.message ?? String(err);
}

/**
 * TimeRelativeTrigger
 *
 * The declarative answer to "act on records whose date field is coming up (or
 * overdue)" (#1874). Instead of the fragile date-equality-on-record-change
 * pattern (which only fires if the record happens to be edited on the threshold
 * day) or a hand-rolled cron + range query per flow, a flow whose start node
 * declares `config.timeRelative` is swept on a schedule (daily by default) and
 * launched **once per matching record**.
 *
 * It composes the schedule trigger's two collaborators:
 *  - the platform {@link JobServiceSurface} owns the sweep cadence (like the
 *    plain schedule trigger), and
 *  - the {@link TimeRelativeDataEngine} runs the date-window query (like the
 *    record-change trigger reaching ObjectQL).
 *
 * Both are resolved lazily (per call) so adapter upgrades — the durable job
 * adapter that replaces the bootstrap ticker on `kernel:ready`, a late-registered
 * data engine — are always picked up. The engine owns the start-node `condition`
 * gate and `runAs` identity, so this trigger only has to put the matched record
 * on the {@link AutomationContext}; `{record.<field>}` interpolation and the
 * condition work exactly as they do for a record-change flow.
 */
export class TimeRelativeTrigger implements FlowTrigger {
    readonly type = 'time_relative';

    private readonly getJobService: () => JobServiceSurface | null;
    private readonly getDataEngine: () => TimeRelativeDataEngine | null;
    private readonly logger: TriggerLogger;
    /** Injectable clock so window math is deterministic under test. */
    private readonly now: () => Date;
    /** flowName → job name registered for it, so stop() can cancel it. */
    private readonly bound = new Map<string, string>();
    /** flowName → its latest bind: as `ScheduleTrigger.turns`. */
    private readonly turns = new Map<string, object>();
    /** Dispatch-idempotency claim surface (#10220), resolved lazily per sweep. */
    private readonly getClaimSurface: () => FlowDispatchClaimSurface | null;
    /**
     * In-process claim fallback when no claim surface resolves (#10220):
     * key → claim time (epoch ms) and outcome, TTL-pruned. Dedups re-scans
     * within THIS process only — which is why falling to it is warned once,
     * below.
     */
    private readonly localClaims = new Map<string, LocalClaim>();
    /** How the swept records ended today: see `time-relative-claims.ts`. */
    private readonly claims: SweepClaims;
    /**
     * flowName → the `replay()` its job service has announced and the handler
     * has not begun. Only a manual run takes it, so a tick never repeats a
     * failed record, not even one that starts in between. A replay that did not
     * start gives it back (`abandon()`), or the next `trigger()` would take it.
     */
    private readonly replayPasses = new Map<string, { readonly force: boolean }>();
    /** The claim keys whose runs are in flight here: a replay beside a running sweep skips them. */
    private readonly inFlight = new Set<string>();
    /** Whether the in-process-only dedup degradation has been said (once). */
    private claimDegradationWarned = false;
    /** Whether the missing replay announcement has been said (once). */
    private replayGuardDegradationWarned = false;
    /**
     * [#18378] The record→organization resolver — the WALL face — paired with
     * the engine it was built over so a kernel rebuild cannot be answered from
     * the previous kernel's object registry. See {@link organizationOfRecord}.
     */
    private recordOrgResolver: { engine: unknown; resolver: RecordOrganizationResolver } | null = null;
    /** [#19834] Per-kernel policy; absent ⇒ the deployment resolver. */
    private readonly scheduledWorkPolicy: ScheduledWorkPolicySource | undefined;
    private readonly bootSeedSettled: () => Promise<void> | undefined;

    constructor(
        getJobService: () => JobServiceSurface | null,
        getDataEngine: () => TimeRelativeDataEngine | null,
        logger: TriggerLogger,
        now: () => Date = () => new Date(),
        getClaimSurface: () => FlowDispatchClaimSurface | null = () => null,
        options: ScheduledWorkTriggerOptions = {},
    ) {
        this.getJobService = getJobService;
        this.getDataEngine = getDataEngine;
        this.logger = logger;
        this.now = now;
        this.getClaimSurface = getClaimSurface;
        this.scheduledWorkPolicy = options.scheduledWorkPolicy;
        this.bootSeedSettled = options.bootSeedSettled ?? (() => undefined);
        this.claims = new SweepClaims(getClaimSurface, this.localClaims, logger);
    }

    start(binding: FlowTriggerBinding, callback: FlowTriggerCallback): void {
        // [#17396] The DEPLOYMENT gate first, for the reason
        // `ScheduleTrigger.start` states: every other verdict in this method
        // describes the flow, and none of them is reached on a deployment that
        // runs no package-authored scheduled work. A sweep is the case where
        // that matters most — its descriptor diagnostics are long and specific,
        // and sending an operator to fix one on a deployment that was never
        // going to run it is the wrong remedy at the wrong door.
        const policy = readScheduledWorkPolicy(this.scheduledWorkPolicy);
        if (!policy.enabled) {
            this.stop(binding.flowName);
            refuseScheduledWorkDisabled(this.logger, 'time-relative', binding.flowName, policy);
        }

        const raw = (binding.config as Record<string, unknown> | undefined)?.timeRelative;
        const parsed = TimeRelativeTriggerSchema.safeParse(raw);
        if (!parsed.success) {
            // A descriptor refusal is a binding failure, so it THROWS rather
            // than logging and returning. `FlowTrigger.start` returns `void`,
            // and a return here reads to the engine as a successful arm: it
            // marks the flow bound, and `GET /automation/_status` answers
            // `bound: true` one line after this said "not bound". Throwing is
            // the engine's designed path (see `refuseMissingOrganization`'s
            // header): its catch never marks the flow bound, so the status row
            // reads `bound: false` with the `binding_failure` cause and the
            // binding audit lists the flow. Any prior sweep is dropped FIRST,
            // for the reason the organization refusal below drops it: a hot
            // re-publish that breaks the descriptor must not leave the previous
            // job armed behind a line saying it was refused. `warn`, not
            // `error`: a trigger that is not armed is a functional degradation,
            // and the status row now says so. One sentence for the log line and
            // the thrown text, so the two channels cannot drift.
            const sentence =
                `flow '${binding.flowName}' has no valid \`timeRelative\` descriptor — not bound. ` +
                `Provide { object, dateField, and exactly one of withinDays | offsetDays }. ` +
                `(${parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')})`;
            this.stop(binding.flowName);
            this.logger.warn(`[time-relative] ${sentence}`);
            throw new Error(sentence);
        }
        const desc = parsed.data;

        // [commit ecdfc9411] A time-relative sweep launches from a clock, exactly as a
        // plain schedule flow does, so it owes the same declaration and takes
        // the same refusal. It is NOT the weaker case for carrying an
        // organization, it is the stronger one: the sweep runs ELEVATED
        // (`isSystem`, deliberately — a background sweep must see all rows
        // rather than RLS-scoped ones), so the declaration is the only thing
        // that keeps its SELECTION inside one organization. Without it the
        // sweep would match rows in every tenant and then launch runs able to
        // write into none of them; with it the same value bounds the query and
        // the run (see `sweep`'s `organization` parameter).
        //
        // [#17396] …under a WALL. With the switch on and posture `single` the
        // sweep runs unscoped and its runs carry no organization — which is not
        // the cross-organization task the ruling forbids, because there is only
        // one organization there to cross to (plugin-auth's org-create posture
        // gate refuses a second). The
        // elevation argument above is why the `single` case is still safe: an
        // unscoped `isSystem` read on a one-organization install selects that
        // organization's rows and the platform's NULL-tenant rows, which is
        // exactly what it selected before commit ecdfc9411 and what the #8844 guard
        // resolves beneath it.
        const organization = resolveBindingOrganization(binding);
        if (policy.requiresActingOrganization && organization === null) {
            // Drop any prior sweep FIRST: a hot re-publish that removes the key
            // must not leave the previous, still-armed job sweeping org-less
            // behind an error saying it was refused. The call below throws, so
            // the engine's catch records the refusal instead of marking this
            // flow bound — see `refuseMissingOrganization`'s header for why a
            // logged-and-returned refusal is invisible to every audit surface.
            this.stop(binding.flowName);
            refuseMissingOrganization(this.logger, 'time-relative', binding.flowName, binding);
        }

        // Cadence: the flow's start-node schedule descriptor, or a daily default.
        // A daily sweep is the whole point (evaluate the window every day so a
        // threshold day is never missed), so an omitted schedule means "daily",
        // not "never".
        const schedule: JobSchedule =
            normalizeSchedule(binding.schedule) ?? { type: 'cron', expression: TIME_RELATIVE_DEFAULT_CRON };

        const jobService = this.getJobService();
        if (!jobService || typeof jobService.schedule !== 'function') {
            this.logger.warn(
                `[time-relative] job service unavailable — flow '${binding.flowName}' not scheduled`,
            );
            return;
        }

        // Best-effort object-existence probe at bind time (the engine may be
        // available now even though the sweep resolves it lazily). A descriptor
        // targeting an unknown object would sweep forever finding nothing.
        const engineNow = this.getDataEngine();
        if (desc.object && engineNow && typeof engineNow.getObject === 'function') {
            let known: unknown;
            try {
                known = engineNow.getObject(desc.object);
            } catch {
                known = undefined;
            }
            if (!known) {
                this.logger.warn(
                    `[time-relative] flow '${binding.flowName}' targets unknown object '${desc.object}' — the sweep is bound but will match nothing until that object is registered. ` +
                        `Object names match exactly; check config.timeRelative.object.`,
                );
            } else {
                // [#17396] Only when the flow declared one. With no
                // declaration the sweep passes no scope at all, so "your
                // declaration cannot narrow this" has no declaration to be
                // about — printing it would invent a containment claim the
                // author never made.
                const inertBecause = organization !== null ? organizationScopeIsInertFor(known) : null;
                if (inertBecause) {
                    // [commit ecdfc9411] ⛔ A DISCLOSURE, never a narrowing. The sweep
                    // passes `context.tenantId` unconditionally and the ENGINE
                    // decides whether it applies; this branch re-reads the two
                    // declarations the engine documents as its exemptions
                    // (`tenancy.enabled: false`, ADR-0066; `external`,
                    // ADR-0015) purely so the operator is told when their
                    // declaration cannot narrow anything. Nothing here changes
                    // which rows come back, so if this predicate ever drifts
                    // from the engine's, the cost is a wrong WARNING — never a
                    // wrong row. That is the only reason a second reading of
                    // tenancy is tolerable in a trigger at all.
                    //
                    // Saying it matters because the quiet direction here is the
                    // dangerous one: the sweep keeps selecting across every
                    // organization, exactly as it did before this card, while
                    // the flow's `organization` line makes it LOOK contained.
                    this.logger.warn(
                        `[time-relative] flow '${binding.flowName}' sweeps '${desc.object}', which ${inertBecause} — the engine applies no tenant scope to such an object, so the declared organization does NOT narrow this sweep: it still selects rows in every organization, while each run it launches acts as the declared one. ` +
                            `If '${desc.object}' really is per-organization data, that declaration on the OBJECT is what to fix.`,
                    );
                }
            }
        }

        // Idempotent: drop any prior schedule for this flow before re-binding
        // (covers disable→enable cycles and hot reload).
        this.stop(binding.flowName);

        const jobName = `${JOB_PREFIX}:${binding.flowName}`;
        const maxRecords = desc.maxRecords ?? TIME_RELATIVE_DEFAULT_MAX_RECORDS;

        const handler: JobHandler = async ({ trigger }) => {
            const pass = trigger === 'manual' ? this.replayPasses.get(binding.flowName) : undefined;
            if (pass) this.replayPasses.delete(binding.flowName);
            const replay = this.claims.keepsOutcomes() ? pass : undefined;
            let failure: Error | undefined;
            let undone: string | undefined;
            let swept: SweptKeys | undefined;
            try {
                const { failed, degraded, swept: keys } = await this.sweep(
                    binding.flowName,
                    desc,
                    maxRecords,
                    organization,
                    policy.runOwnership,
                    callback,
                    replay,
                );
                undone = degraded;
                swept = keys;
                // Each failed record has its own log line already.
                if (failed !== undefined) failure = new Error(failed);
            } catch (err) {
                failure = err instanceof Error ? err : new Error(String(err));
                // [commit ecdfc9411] At `error` when the logger has one, for the reason
                // {@link TriggerLogger.error} already states: the CLI's
                // boot-quiet window swallows stdout, so a `warn` here can be
                // the whole of what a broken sweep says and still be invisible.
                // Since the query became organization-scoped, "this sweep can
                // no longer see anything" is a REACHABLE state — a store that
                // cannot honour the scope refuses the call rather than
                // answering it unscoped — and a sweep that selects nothing for
                // a structural reason must be as loud as one that crashed.
                const log = this.logger.error?.bind(this.logger) ?? this.logger.warn.bind(this.logger);
                log(
                    `[time-relative] flow '${binding.flowName}' sweep failed: ${errMessage(err)}`,
                );
            }
            // What failed after a pause since the last job run is named on this one, whatever this one does itself.
            const late = await this.pausedRunFailures(binding.flowName, swept);
            if (late && failure) failure = new Error(`${failure.message}. ${late}`);
            else if (late) undone = undone === undefined ? late : `${undone} ${late}`;
            // A failed sweep is a failed job run, said the one way the
            // `JobHandler` contract has: by rejecting. As `ScheduleTrigger`
            // does, and for its reasons.
            if (failure) throw failure;
            // Not a failure, and no clean success either: the job service
            // leaves its count of failures in a row as it was.
            return undone === undefined ? undefined : { outcome: 'degraded', reason: undone };
        };

        // Never a refusal, unlike a cron flow's guard: a sweep matches its
        // records when it runs, so only the run knows whether one is left.
        if (typeof jobService.setReplayGuard === 'function') {
            jobService.setReplayGuard(jobName, async ({ force }) => {
                const pass = { force };
                this.replayPasses.set(binding.flowName, pass);
                return {
                    allow: true,
                    abandon: () => {
                        if (this.replayPasses.get(binding.flowName) === pass) this.replayPasses.delete(binding.flowName);
                    },
                };
            });
        } else if (!this.replayGuardDegradationWarned && this.getClaimSurface()?.settleDispatch) {
            this.replayGuardDegradationWarned = true;
            this.logger.warn(
                `[time-relative] job service has no replay guard registration — a replay of a time-relative flow ` +
                    `cannot be told from a sweep, so it will not run a failed record again. Sweeps are unaffected.`,
            );
        }

        this.bound.set(binding.flowName, jobName);
        // FlowTrigger.start is sync; the job service's schedule() is async.
        // Fire-and-forget with error logging (mirrors ScheduleTrigger).
        const turn = {};
        this.turns.set(binding.flowName, turn);
        void armJob(
            this.logger, 'time-relative', binding.flowName, this.bootSeedSettled(),
            () => this.turns.get(binding.flowName) === turn,
            () => jobService.schedule(jobName, schedule, handler),
        )
            .then((armed) => {
                if (!armed) return;
                const mode = desc.offsetDays
                    ? `offsets [${desc.offsetDays.join(', ')}]d`
                    : `within ${desc.withinDays}d`;
                // [commit ecdfc9411] The organization is on the BIND line, not only in
                // the refusal: it is now the sweep's selection scope as well as
                // the run's identity, so "which rows can this flow ever see" is
                // answerable from the boot log instead of from the metadata.
                this.logger.info(
                    `[time-relative] bound flow '${binding.flowName}' → sweep '${desc.object}.${desc.dateField}' ${mode} on ${schedule.type}` +
                        (schedule.expression ? ` '${schedule.expression}'` : '') +
                        (schedule.intervalMs ? ` every ${schedule.intervalMs}ms` : '') +
                        // [#17396] Which of the two legal shapes this bind is,
                        // said on the bind line rather than left to be inferred
                        // from the metadata: an unscoped sweep is a deployment
                        // state (`single` + the switch on), not an omission,
                        // and an operator reading the boot log is owed the
                        // difference between "sees one organization's rows" and
                        // "sees every row this install holds".
                        // [#18378] Three answers now, not two — the third is an
                        // undeclared sweep under `group`, which reads
                        // group-wide and stamps each run from its own record.
                        // One shared vocabulary so this trigger and the plain
                        // schedule trigger cannot describe one deployment
                        // differently.
                        describeScheduleRunOwnership(policy, organization, { hasRecord: true }),
                );
            })
            .catch((err) => {
                this.bound.delete(binding.flowName);
                reportBindFailure(this.logger, 'time-relative', binding.flowName, err);
            });
    }

    /**
     * Run one sweep: query each date window, union the matched records (deduped
     * by id, capped at `maxRecords`), and launch the flow once per record. A
     * per-record failure is isolated so one bad row never aborts the batch.
     *
     * `failed` says how many records failed and why the first one did, when any
     * did. `degraded` says what was not done though nothing failed: records an
     * earlier run today left behind, or a replay that found nothing to run.
     */
    private async sweep(
        flowName: string,
        desc: TimeRelativeDescriptor,
        maxRecords: number,
        /**
         * [commit ecdfc9411] The declared organization, or `null`.
         *
         * When declared it bounds this sweep TWICE, and both halves are
         * load-bearing:
         *
         *  1. SELECTION — it goes onto the `find` context as `tenantId`, so the
         *     rows this sweep can match are the declared organization's. Without
         *     it the sweep is a cross-organization scheduled task whatever the
         *     run is stamped with.
         *  2. IDENTITY — every run launched from a matched row executes as it.
         *
         * [#17396] `null` is now a REACHABLE and legal value, and exactly one
         * gate admits it: the switch on, tenancy posture `single`. There is no
         * second organization to cross to there (plugin-auth's org-create
         * posture gate refuses one), so an
         * unscoped sweep is not the cross-organization task the ruling forbids
         * — it is the shape a single-organization install had before commit ecdfc9411.
         * Under `isolated` `start()` still refuses an undeclared binding, and
         * with the switch off nothing binds, so `null` cannot arrive from
         * either.
         *
         * [#18378] `null` is reachable from a THIRD gate now — the switch on
         * under `group` — and that one is not unscoped. See `ownership`.
         */
        organization: string | null,
        /**
         * [#18378] What a run launched from a matched row acts as when the flow
         * declared nothing. Resolved once per bind from the deployment
         * ({@link ScheduledWorkPolicy.runOwnership}) so this trigger, the plain
         * schedule trigger and the engine's audit cannot disagree.
         *
         * Only `'per-record'` changes behaviour here, and only while
         * `organization === null`: an explicit declaration outranks it, because
         * a declaration bounds SELECTION as well as identity and silently
         * widening a flow the author scoped would be the defect commit ecdfc9411 fixed, again.
         */
        ownership: ScheduledRunOwnership,
        callback: FlowTriggerCallback,
        /** Set on a `replay()`: which claimed records run again is `time-relative-claims.ts`'s table. */
        replay?: { readonly force: boolean },
    ): Promise<{ failed?: string; degraded?: string; swept?: SweptKeys }> {
        const engine = this.getDataEngine();
        if (!engine || typeof engine.find !== 'function') {
            this.logger.warn(
                `[time-relative] data engine unavailable — flow '${flowName}' sweep skipped this tick`,
            );
            return {};
        }

        // The zone goes on every query too, so the engine reads the window's
        // days, and any day the author's `filter` names, in the zone that named
        // them.
        const timezone = await engineTimezone(engine, {
            isSystem: true,
            ...(organization !== null ? { tenantId: organization } : {}),
        });
        const scopes = computeWindowClaimScopes(desc, calendarDay(this.now(), timezone));
        const seenIds = new Set<unknown>();
        const matched: Array<{ record: Record<string, unknown>; claimKey: string | null; legacyKey: string | null }> = [];
        const holder = this.dispatchHolder(flowName);

        for (const { window, scope } of scopes) {
            if (matched.length >= maxRecords) break;
            const where = buildWindowWhere(desc, window);
            const rows =
                (await engine.find(desc.object, {
                    where,
                    limit: maxRecords,
                    // [commit ecdfc9411] SELECTION is scoped to the declared organization,
                    // not just the run that follows it.
                    //
                    // `isSystem` alone was the whole context here, and it made
                    // this sweep a cross-organization scheduled task — the thing
                    // the ruling forbids — with the declaration papering over
                    // it: a sweep declared for A still MATCHED rows in B, then
                    // launched a run stamped A about B's record. Downstream that
                    // is worse than the original defect, not better: the run's
                    // `update_record` matches nothing (silently, because the run
                    // is scoped to A), `notify` posts into A's inbox about B's
                    // record, and the history row is stamped from the SUBJECT,
                    // so it lands under B. One run, three organizations'
                    // opinions about who it belonged to.
                    //
                    // ⛔ Not a hand-built `organization_id` predicate on
                    // `where`. That would be a SECOND implementation of tenancy
                    // living in a trigger: it would hardcode a column name the
                    // object is free to rename (`tenancy.tenantField`), select
                    // NOTHING on a platform-global object that carries no such
                    // column, break a federated object outright, and — worst —
                    // read as a scoped query to a driver that never learned the
                    // caller wanted scoping, so a driver with no isolation would
                    // answer it silently instead of refusing it. The platform
                    // already owns this: `Engine.buildDriverOptions` turns
                    // `context.tenantId` into `DriverOptions.tenantId`, drops it
                    // for the two postures where it must not apply
                    // (`tenancy.enabled: false`, ADR-0066; federated, ADR-0015),
                    // and every driver that CAN isolate then scopes, while
                    // `driver-memory` — which cannot — refuses the call by name
                    // (commit 555a89cbd). Refusal is the correct answer for a sweep that
                    // is required to stay inside one organization and is talking
                    // to a store that cannot keep it there, and it arrives as a
                    // logged sweep failure rather than as silence.
                    //
                    // [#17396] The scope is OMITTED, not nulled, when the flow
                    // declares no organization. `buildDriverOptions` reads
                    // `context.tenantId`; handing it an explicit `undefined` and
                    // handing it nothing are the same to that reader today, but
                    // the ruling's words are that the sweep's own query carries
                    // no scope, and the spelling that cannot be misread as
                    // "scoped to nothing" is the one that omits the key.
                    context: {
                        isSystem: true,
                        ...(organization !== null ? { tenantId: organization } : {}),
                        ...(timezone ? { timezone } : {}),
                    },
                })) ?? [];
            for (const row of rows) {
                const id = (row as { id?: unknown }).id;
                // Dedup across windows (offset mode) by id; rows without an id
                // are always kept (can't dedup, better than dropping).
                if (id != null) {
                    if (seenIds.has(id)) continue;
                    seenIds.add(id);
                }
                // #10220 — dispatch key: the MATCHED WINDOW's identity + the
                // record. A row without an id can't be keyed; it is dispatched
                // unconditionally, exactly as it was never dedupable before.
                const claimKey = id != null ? timeRelativeDispatchKey(holder.name ?? flowName, scope, String(id), holder.packageId) : null;
                const bareKey = id != null ? timeRelativeDispatchKey(holder.name ?? flowName, scope, String(id)) : null;
                // [ADR-0150 D8 row R10] The collision guard: no bare claim when two or more packages hold the flow.
                const legacyKey = holder.claimBare && bareKey !== claimKey ? bareKey : null;
                matched.push({ record: row, claimKey, legacyKey });
                if (matched.length >= maxRecords) break;
            }
        }

        if (matched.length >= maxRecords) {
            this.logger.warn(
                `[time-relative] flow '${flowName}' sweep hit the ${maxRecords}-record cap — some matching records were NOT processed this tick. ` +
                    `Narrow the window/filter, or raise config.timeRelative.maxRecords.`,
            );
        }

        let launched = 0;
        let failed = 0;
        let firstFailure = '';
        let deduped = 0;
        const left: LeftBehind = { failed: [], waiting: [], unsettled: [], unread: [], unrecorded: [], unchecked: [] };
        const named = new Set<string | null>();
        const delivered: Array<RecordKeys & { recordName: string; paused: boolean }> = [];
        const ended = await this.claims.read(
            flowName,
            matched.flatMap(({ claimKey, legacyKey }) => (claimKey != null ? [{ claimKey, legacyKey }] : [])),
        );
        for (const { record, claimKey, legacyKey } of matched) {
            // [#18378] The acting organization for THIS record's run.
            //
            // Order is declaration → record → nothing, and it is the order
            // `ObjectStoreSuspendedRunStore` already resolves `sys_automation_run`
            // with (`organizationOf(record) ?? ctx.tenantId`). Before this card
            // the two disagreed under `group`: the history row was stamped from
            // the record while the inbox and delivery rows followed an acting
            // context that could not exist there, so they were refused and the
            // tick still summarised itself as healthy.
            //
            // ⛔ NOT a hand-rolled `record.organization_id` read. The column is
            // whatever the OBJECT is WALLED by (`tenancy.enabled: false` ⇒ none,
            // then a declared `tenancy.tenantField`, then the kernel's
            // `organization_id`), a platform-global object has none at all, and a
            // second implementation of that precedence living in a trigger is
            // exactly the drift `createRecordWallOrganizationResolver` exists to
            // end.
            //
            // ⛔ And NOT the STAMP question either. `tenancy.organizationField`
            // answers "who is this row ABOUT" for the three sanctioned
            // platform-row writers; it is declared on exactly one shipped object
            // (`sys_api_key`, deliberately unwalled, #8287), and reading it here
            // would turn "the audit trail should follow this row's organization
            // even though nothing walls it" into an ACTING IDENTITY. A sweep over
            // such an object resolves NOTHING and takes the `walled-posture`
            // refusal at its first tenant-scoped write, which is the honest
            // answer.
            const runOrganization =
                organization ??
                (ownership === 'per-record'
                    ? this.organizationOfRecord(engine, desc.object, record)
                    : null);
            const recordName = String((record as { id?: unknown }).id ?? '?');
            let outcome: ScheduleDispatchOutcome = 'succeeded';
            let paused = false;
            const noteFailure = (error: string) => {
                outcome = 'failed';
                if (failed++ === 0) firstFailure = `record '${recordName}': ${error}`;
            };
            // #10220 — idempotency gate: launch only if this (flow, record,
            // window) key has not been dispatched before. A re-scan of the same
            // window (denser schedule, kernel rebuild + persisted ledger,
            // future catch-up sweep) skips instead of re-minting; only a
            // replay runs a claimed record, and never a delivered one.
            if (claimKey != null) {
                if (this.inFlight.has(claimKey)) {
                    deduped++;
                    if (replay) left.unsettled.push(recordName);
                    continue;
                }
                this.inFlight.add(claimKey);
                const admitted = await this.admit(flowName, { claimKey, legacyKey }, ended, replay);
                if (admitted !== 'run') {
                    this.inFlight.delete(claimKey);
                    deduped++;
                    if (admitted !== 'delivered') left[admitted].push(recordName);
                    if (admitted === 'failed') for (const key of [claimKey, legacyKey]) named.add(key);
                    continue;
                }
            }
            try {
                const ctx: AutomationContext = {
                    record,
                    object: desc.object,
                    event: 'time_relative',
                    // A sweep is the system's own start: the positive mark a
                    // subflow or map step admits a user-less run on.
                    startedBySystem: true,
                    // [commit ecdfc9411] The acting organization — the same key a
                    // record-change run inherits from its triggering session,
                    // and the one `notify-node.ts` and the run-history writer
                    // already read.
                    //
                    // [#17396] ⚠️ RETIRED PIN, with its reason — the same one
                    // `ScheduleTrigger`'s handler records. The unconditional
                    // spelling here carried "⛔ Never conditional", which was
                    // correct while every time-triggered run owed a
                    // declaration. Under ruling G the absent key is a declared
                    // deployment state (`single` + the switch on), not a
                    // forgotten one.
                    //
                    // [#18378] ⚠️ SECOND RETIRED PIN, and this one names a
                    // prohibition rather than a spelling. This site carried
                    // "⛔ Never derived from the swept RECORD's own
                    // `organization_id`", whose reason was that the sweep runs
                    // elevated and can match rows in any tenant, so keying on
                    // the row would let one flow write into organizations it
                    // never declared. That reason is POSTURE-SPECIFIC and was
                    // written before `group` was distinguished:
                    //   - under `isolated` it stands unchanged, and the gate
                    //     above means an undeclared flow never reaches here;
                    //   - under `single` there is no second organization to
                    //     cross to, and the key is still omitted — ⛔ the
                    //     `'unscoped'` arm does NOT fill from the row;
                    //   - under `group` "organizations it never declared" is
                    //     not a boundary violation but the posture's own read
                    //     reach (ADR-0105 D1), and the row is the only honest
                    //     owner available. Retired for THAT posture alone.
                    ...(runOrganization !== null ? { tenantId: runOrganization } : {}),
                    // Expose the record as params too, so flows with named `isInput`
                    // variables matching record fields get them seeded (parity with
                    // the record-change trigger).
                    params: record,
                };
                const ran = await callback(ctx, this.claims.dispatchOf(claimKey != null ? { claimKey, legacyKey } : null));
                // The engine has logged this failure already.
                if (ran && ran.outcome === 'failed') noteFailure(ran.error);
                else launched++;
                // The engine keeps the claims of a paused run, and settles them when it ends.
                paused = ran?.outcome === 'waiting';
            } catch (err) {
                noteFailure(errMessage(err));
                // Error isolation per record: one failing flow run must not stop
                // the sweep. ERROR when available (stderr survives the CLI's
                // boot-quiet stdout window), else warn.
                const log = this.logger.error?.bind(this.logger) ?? this.logger.warn.bind(this.logger);
                log(
                    `[time-relative] flow '${flowName}' failed for record '${recordName}': ${errMessage(err)}`,
                );
            }
            if (claimKey != null) {
                if (!paused) await this.claims.settle(flowName, { claimKey, legacyKey }, outcome);
                if (outcome === 'succeeded') delivered.push({ claimKey, legacyKey, recordName, paused });
                this.inFlight.delete(claimKey);
            }
        }

        this.logger.debug?.(
            `[time-relative] flow '${flowName}' swept '${desc.object}' ` +
                (organization !== null
                    ? `as organization '${organization}'`
                    : ownership === 'per-record'
                      ? 'with per-record acting organization'
                      : 'with no acting organization') +
                `: ${matched.length} matched, ${launched} launched, ${deduped} already dispatched, ${failed} failed`,
        );
        // What was run must also be on record: the ledger answers a write that
        // failed with a warning, and the record then reads as not delivered. A
        // ledger whose claims could not be read before the runs either may be one
        // that never gives them: nothing was repeated, and nothing is said.
        if (delivered.length > 0 && ended && this.claims.keepsOutcomes()) {
            const kept = await this.claims.read(flowName, delivered);
            // A run that paused may have ended by now, either way.
            const proven = (d: (typeof delivered)[number]) => {
                const says = kept?.get(d.claimKey);
                return d.paused ? says != null : says === 'succeeded';
            };
            const unproven = delivered.filter((d) => !proven(d)).map((d) => d.recordName);
            (kept ? left.unrecorded : left.unchecked).push(...unproven);
        }
        const note = leftBehindNote(left);
        const swept: SweptKeys = { matched: new Set(matched.flatMap(({ claimKey, legacyKey }) => [claimKey, legacyKey])), named };
        if (failed > 0) {
            const failure = `${failed} of ${launched + failed} records failed; the first was ${firstFailure}`;
            return { failed: note ? `${failure}. ${note}` : failure, swept };
        }
        return { degraded: note ?? (replay && launched === 0 ? nothingRunNote(matched.length) : undefined), swept };
    }

    /**
     * Whether a matched record runs now, and if not, what its claim says: the
     * table of `time-relative-claims.ts`. `ended` is this sweep's one read of
     * the claims; a record about to be repeated is read again first, because
     * another replay may have repaired it since.
     *
     * Not closed, and a cron flow's replay has the same limits: two processes
     * that replay one failed record at the same moment both run it, because the
     * ledger has no conditional write (see `ObjectStoreFlowDispatchStore.settle`);
     * and a repaired record whose outcome could not be written still reads as
     * failed, so a further replay runs it again. That job run is `degraded` and
     * names the record.
     */
    private async admit(
        flowName: string,
        keys: { claimKey: string; legacyKey: string | null },
        ended: RecordOutcomes | null,
        replay: { readonly force: boolean } | undefined,
    ): Promise<'run' | 'delivered' | 'failed' | 'waiting' | 'unsettled' | 'unread'> {
        const outcome = ended?.get(keys.claimKey);
        if (outcome === undefined) {
            if (await this.claimDispatch(flowName, keys.claimKey, keys.legacyKey)) return 'run';
            // The claims could not be read, or it was claimed since the read. A
            // tick says nothing, as before; a replay does not call it done.
            if (!replay) return 'delivered';
            return ended ? 'unsettled' : 'unread';
        }
        if (outcome === 'succeeded') return 'delivered';
        // A run may wait for days: a sweep passes it without a word.
        if (outcome === 'waiting') return replay ? 'waiting' : 'delivered';
        const standing = outcome ?? 'unsettled';
        if (!replay || (standing === 'unsettled' && !replay.force)) return standing;
        const now = (await this.claims.read(flowName, [keys]))?.get(keys.claimKey);
        if (now === 'succeeded') return 'delivered';
        if (now === 'waiting') return now;
        return now === undefined ? standing : 'run';
    }

    /**
     * The note for the runs of this flow that failed after a pause and that no
     * job run has named ({@link pausedRunFailureNote}), but for those that
     * `leftBehindNote` names on this one. A run that this sweep started, or
     * found waiting, can fail before the sweep ends: nothing else names it.
     * `swept` is `undefined` when the sweep did not get that far.
     */
    private pausedRunFailures(flowName: string, swept: SweptKeys | undefined): Promise<string | undefined> {
        const { packageId, name } = this.dispatchHolder(flowName);
        return pausedRunFailureNote(
            this.getClaimSurface(),
            dispatchKeyPrefixes('time-relative', name ?? flowName, packageId),
            (rest, key) => {
                if (swept?.named.has(key)) return undefined;
                // `DAY:RULE:RECORD_ID`: see `WindowClaimScope.scope`.
                const [day, , ...id] = rest.split(':');
                return (
                    `record '${id.join(':')}' of the window of ${day}` +
                    (!swept ? '' : swept.matched.has(key)
                        ? ', which Run Again on this job run runs again, if it is pressed today'
                        : ', which Run Again on this job run does not reach')
                );
            },
        );
    }

    /**
     * [#18378] The swept record's own organization — the WALL question, through
     * the shared resolver (`@objectstack/metadata-core`) rather than a column
     * read of this trigger's own.
     *
     * ⛔ The WALL face, never the stamp one. "Which organization does this row
     * belong to" is what an acting identity may be derived from;
     * `tenancy.organizationField` answers a different question ("who is this row
     * about") for three named platform-row writers, and this sweep is not one of
     * them. On the one shipped object that declares it — `sys_api_key`, unwalled
     * by design (#8287) — the wall face answers `null`, and that refusal is the
     * correct outcome rather than a gap.
     *
     * The resolver memoizes the column per object internally; this memoizes the
     * RESOLVER per engine, because a kernel rebuild hands back a different
     * engine whose object schemas may differ, and a resolver outliving its
     * engine would answer from the previous kernel's registry. Identity compare
     * rather than a cache key: the engine object IS the identity.
     *
     * `null` — no organization column on this object, no value on this row, or
     * an engine double without `getSchema` — is a legitimate answer and NOT an
     * error: the caller omits `tenantId`, and the write that needs one is
     * refused by the tenancy guard with its own remedy. ⛔ Do not substitute a
     * fallback here; that is the arm ruling A′ rejected.
     */
    private organizationOfRecord(engine: unknown, objectName: string, record: unknown): string | null {
        if (this.recordOrgResolver?.engine !== engine) {
            // [#18378] The ONE genuinely invisible way per-record ownership can
            // fail, said once. `TimeRelativeDataEngine` is a TYPE-level
            // narrowing — `TimeRelativeTriggerPlugin` resolves the real
            // `objectql` service and merely types it as this interface, so the
            // runtime object carries `getSchema` — but a host that mounted a
            // genuine adapter object instead would hand us one that does not.
            // The resolver would then answer `null` for every record, every run
            // would carry no organization, and every tenant-scoped write would
            // be refused with a message about the WRITE. That reads as "this
            // flow is broken" and sends the operator to the flow; the cause is
            // the composition. ⛔ Not an `error` and not a throw: the writes
            // that matter are still refused loudly by the tenancy guard, so
            // nothing is silently lost — this is a functional degradation whose
            // only defect is a misleading diagnosis, which AGENTS.md puts at
            // `warn`.
            if (typeof (engine as { getSchema?: unknown } | null)?.getSchema !== 'function') {
                this.logger.warn(
                    `[time-relative] the data engine exposes no \`getSchema\` — per-record acting organizations cannot be resolved, so every run this sweep launches will carry none and each tenant-scoped write it makes will be refused. ` +
                        `Mount the ObjectQL engine itself (service 'objectql' or 'data'), or declare \`organization\` on the flow's start node to bind the sweep to one organization instead.`,
                );
            }
            this.recordOrgResolver = { engine, resolver: createRecordWallOrganizationResolver(engine) };
        }
        // Read through a local: a mutable class property does not stay narrowed
        // across the assignment above, and `!` would assert away the one thing
        // worth keeping honest here.
        const cached = this.recordOrgResolver;
        return cached ? cached.resolver.organizationOf(objectName, record) : null;
    }

    /**
     * [ADR-0150 D8 row R10] The dispatch key's coordinates for `flowName`
     * ({@link FlowDispatchClaimSurface.flowDispatchHolder}). A surface that
     * cannot say, or whose answer throws, keys by the bare shape, as before
     * the package segment existed.
     */
    private dispatchHolder(flowName: string): { packageId: string | null; claimBare: boolean; name?: string } {
        const bare = { packageId: null, claimBare: true };
        const surface = this.getClaimSurface();
        if (!surface || typeof surface.flowDispatchHolder !== 'function') return bare;
        try {
            return surface.flowDispatchHolder(flowName) ?? bare;
        } catch {
            return bare; // no answer is the bare key, as before the segment existed
        }
    }

    /**
     * Claim one dispatch key (#10220): `true` = launch, `false` = an earlier
     * sweep already dispatched this (flow, record, window).
     *
     * Degradation contract:
     *  - Claim surface resolves (the automation service's `claim()`, backed by
     *    the persisted `sys_flow_dispatch` ledger) → its answer is used; if the
     *    CALL throws, the failure is logged and the dispatch proceeds —
     *    availability over strict-once: a broken ledger must never silently
     *    swallow reminders.
     *  - No claim surface (automation service missing, or one predating
     *    `claim()`) → in-process dedup only, warned ONCE: a silent fallback
     *    would hide that the once-per-window guarantee no longer survives a
     *    kernel rebuild.
     */
    private async claimDispatch(flowName: string, key: string, legacyKey?: string | null): Promise<boolean> {
        const surface = this.getClaimSurface();
        if (surface && typeof surface.claim === 'function') {
            try {
                // [ADR-0150 D8 row R10] The bare claim first: a node of an
                // older release claims only the bare-shape key, so whoever
                // inserts that key wins this (flow, window, record), on either
                // release, in either order; the scoped key is claimed second.
                // `legacyKey` is null when two or more packages hold the flow
                // (the collision guard).
                if (legacyKey && !(await surface.claim(legacyKey))) {
                    return false;
                }
                return await surface.claim(key);
            } catch (err) {
                this.logger.warn(
                    `[time-relative] flow '${flowName}' dispatch-claim failed for key '${key}' — dispatching anyway ` +
                        `(availability over strict-once; the same window may re-fire until the claim store recovers): ${errMessage(err)}`,
                );
                return true;
            }
        }
        if (!this.claimDegradationWarned) {
            this.claimDegradationWarned = true;
            this.logger.warn(
                `[time-relative] no dispatch-claim surface (automation service missing or without claim()) — ` +
                    `sweep dedup is IN-PROCESS ONLY and will NOT survive a kernel rebuild: ` +
                    `the same record/window can re-fire after a restart.`,
            );
        }
        const now = this.now().getTime();
        const cutoff = now - LOCAL_CLAIM_TTL_MS;
        for (const [k, t] of this.localClaims) {
            if (t.at < cutoff) this.localClaims.delete(k);
        }
        if (this.localClaims.has(key)) return false;
        this.localClaims.set(key, { at: now, outcome: null });
        return true;
    }

    /** Whether the sweep's job is scheduled, or on its way: as `ScheduleTrigger.isArmed`. */
    isArmed(flowName: string): boolean {
        return this.bound.has(flowName);
    }

    stop(flowName: string): void {
        const jobName = this.bound.get(flowName);
        if (!jobName) return;
        this.bound.delete(flowName);
        this.turns.delete(flowName);
        this.replayPasses.delete(flowName);
        const jobService = this.getJobService();
        if (!jobService || typeof jobService.cancel !== 'function') return;
        if (typeof jobService.setReplayGuard === 'function') {
            try { jobService.setReplayGuard(jobName, null); } catch { /* the cancel below is what matters */ }
        }
        void Promise.resolve(jobService.cancel(jobName))
            .then(() => this.logger.debug?.(`[time-relative] unbound flow '${flowName}'`))
            .catch((err) => {
                this.logger.warn(
                    `[time-relative] failed to unbind flow '${flowName}': ${errMessage(err)}`,
                );
            });
    }
}
