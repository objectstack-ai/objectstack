// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { Cron } from 'croner';
import type { AutomationContext } from '@objectstack/spec/contracts';
import type { JobSchedule, JobHandler, JobRunOutcome } from '@objectstack/spec/contracts';
import {
    SCHEDULE_ORGANIZATION_KEY,
    ScheduleOrganizationSchema,
    describeMissingScheduleOrganization,
} from '@objectstack/spec/automation';
import {
    readScheduledWorkPolicy,
    scheduledWorkDisabledReason,
    type ScheduledWorkPolicy,
    type ScheduledWorkPolicySource,
} from '@objectstack/types';
import { dueTimesInSilence } from './missed-due-times.js';
import { dispatchKeyRest, pausedRunFailureNote, type PausedRunFailureSource } from './paused-run-failures.js';

/**
 * Structural mirror of the automation engine's `FlowTriggerBinding`
 * (service-automation/src/engine.ts). Declared locally so this trigger plugin
 * stays decoupled from the automation package — same pattern the record-change
 * trigger and the connector / messaging integrations use. The engine parses the
 * flow's start node and hands us a binding whose `schedule` carries the
 * cron/interval/once descriptor.
 */
export interface FlowTriggerBinding {
    readonly flowName: string;
    readonly object?: string;
    readonly event?: string;
    readonly condition?: string | { dialect?: string; source?: string; ast?: unknown };
    readonly schedule?: unknown;
    /**
     * [commit ecdfc9411] The ACTING ORGANIZATION a time-triggered flow declares on its
     * start node (`config.organization`), lifted onto the binding by the
     * engine's `resolveTriggerBinding` the same way `schedule` is.
     *
     * Optional on this interface and REQUIRED by the two time triggers — the
     * split is deliberate. The interface is the structural mirror of the
     * engine's binding, which is shared with `record_change` and `api` flows
     * that legitimately carry none (their trigger threads the firing session's
     * own tenant). "Absent" is therefore a real state the type must be able to
     * express; what must not exist is a time-triggered run that PROCEEDS
     * without it, and that verdict is {@link resolveBindingOrganization}'s,
     * one layer down.
     */
    readonly organization?: string;
    readonly config?: Record<string, unknown>;
}

/**
 * Structural mirror of the engine's `FlowTriggerRunFailure`: what the callback
 * answers when the run it fired failed. An engine that predates it answers
 * nothing, and the run then reads as one that did not fail, as before.
 */
export interface FlowTriggerRunFailure {
    readonly outcome: 'failed';
    readonly error: string;
}

/** Structural mirror of the engine's `FlowTriggerDispatch`: the keys claimed for the run, which the engine then follows past a pause. */
export interface FlowTriggerDispatch {
    readonly claimKeys: readonly string[];
}

/**
 * Structural mirror of the engine's `FlowTriggerRunPause`: the run paused, and
 * the engine keeps its claims until it ends. An engine that predates it answers
 * nothing, and the run then counts as done, as before.
 */
export interface FlowTriggerRunPause {
    readonly outcome: 'waiting';
    readonly runId: string;
}

/** What the engine hands a trigger to start a run with. */
export type FlowTriggerCallback = (
    ctx: AutomationContext,
    dispatch?: FlowTriggerDispatch,
) => Promise<void | FlowTriggerRunFailure | FlowTriggerRunPause>;

/**
 * Structural mirror of the engine's `FlowTrigger` extension point. The engine
 * calls {@link start} with a parsed binding + a callback that runs the flow,
 * and {@link stop} when the flow is unregistered/disabled.
 */
export interface FlowTrigger {
    readonly type: string;
    start(binding: FlowTriggerBinding, callback: FlowTriggerCallback): void;
    stop(flowName: string): void;
    /** Whether the flow is armed; asked before the engine leaves an unchanged flow as it is. */
    isArmed?(flowName: string): boolean;
}

/**
 * What a {@link ReplayGuard} answers when a job service is about to replay a
 * job it does not itself understand. Structural mirror of the job adapter's
 * own type — see the note on {@link JobServiceSurface}.
 */
export type ReplayGuardDecision =
    | {
          readonly allow: true;
          /** Take back what the guard armed; called when the run did not start after all. */
          abandon?(): void;
      }
    | {
          readonly allow: false;
          /** Human-readable identity of the window that was already delivered. */
          readonly window: string;
          /** When that window's claim was taken (ISO-8601), if the ledger knows. */
          readonly claimedAt: string | null;
      };

/**
 * A per-job pre-flight the job service runs before `replay()` (#14501).
 *
 * It is asked, and it also PREPARES: a guard that answers `{ allow: true }`
 * has already armed whatever its owner needs to let the replayed run through
 * its own idempotency gate. So a job service must call it exactly once per
 * replay, and when that replay does not start after all, it calls the answer's
 * `abandon()`.
 */
export type ReplayGuard = (options: { readonly force: boolean }) => Promise<ReplayGuardDecision>;

/**
 * The slice of `IJobService` this trigger needs: schedule a named job and
 * cancel it. Typed structurally so the plugin depends on the spec contract
 * shape, not a concrete adapter.
 *
 * `setReplayGuard` is OPTIONAL and is NOT part of the `IJobService` spec
 * contract — it is the adapter-local registration `DbJobAdapter` grew for
 * #14501, and a job service without it (the bootstrap `IntervalJobAdapter`,
 * any third-party adapter) simply never installs the guard. That degradation
 * is declared, not silent: see {@link ScheduleTrigger} for what is lost.
 */
export interface JobServiceSurface {
    schedule(name: string, schedule: JobSchedule, handler: JobHandler): Promise<void>;
    cancel(name: string): Promise<void>;
    setReplayGuard?(name: string, guard: ReplayGuard | null): void;
    /**
     * [#25235] How the job's previous holder left it — OPTIONAL and adapter-local
     * like {@link setReplayGuard} (`DbJobAdapter.readArming`). A job service
     * without it gives no reading, and a silence across a restart then goes
     * unrecorded, exactly as before.
     */
    readArming?(name: string): Promise<JobArmingReading | null>;
    /**
     * Leave the job out on this server and leave its shared record to the other
     * servers — OPTIONAL and adapter-local (`DbJobAdapter.standDown`). A job
     * service without it is asked to {@link cancel} instead.
     */
    standDown?(name: string): Promise<void>;
}

/**
 * [#25235] Structural mirror of `DbJobAdapter`'s `JobArming`: the job's
 * `sys_job` row as the previous kernel left it.
 */
export interface JobArmingReading {
    /** Scheduled, and since then neither cancelled nor stood down: a kernel that stops ticking does neither. */
    readonly active: boolean;
    /** The schedule the previous kernel armed. */
    readonly schedule: JobSchedule | null;
    /** The last instant the previous kernel is known to have been alive for this job (ISO-8601). */
    readonly lastAliveAt: string | null;
    /** The start an interval's due times count from (ISO-8601); absent from a job service that keeps none. */
    readonly countsFrom?: string | null;
}

/** Switch the job off for every server, or leave it out on this one ({@link JobServiceSurface.standDown}). */
type Disarming = 'cancel' | 'standDown';

/** What a claimed dispatch turned into — mirror of the ledger's own type. */
export type ScheduleDispatchOutcome = 'succeeded' | 'failed';

/** One dispatch-claim row, as this trigger reads it back. */
export interface ScheduleDispatchClaim {
    /** `waiting` while the run it started is paused. */
    readonly outcome: ScheduleDispatchOutcome | 'waiting' | null;
    readonly claimedAt: string | null;
    /** The paused run, where there is one. */
    readonly runId?: string | null;
}

/**
 * The slice of the automation service this trigger needs for once-per-window
 * delivery (#14501): the same `sys_flow_dispatch` claim ledger the
 * time-relative trigger uses for its per-record keys (#10220), plus the
 * outcome half the #14501 ruling added.
 *
 * Typed structurally — like {@link JobServiceSurface} — so this plugin never
 * learns the ledger's table name and takes no build dependency on
 * `@objectstack/service-automation`. `settleDispatch` / `readDispatch` are
 * optional for the same reason `claim` is resolved defensively: an automation
 * service predating either one resolves to a partial surface, and the trigger
 * degrades honestly rather than throwing at bind time.
 */
export interface ScheduleDispatchLedger extends PausedRunFailureSource {
    claim(key: string): Promise<boolean>;
    /**
     * [ADR-0150 D8 row R10] The dispatch key's coordinates for the flow
     * `flowName` names (`AutomationEngine.flowDispatchHolder`: the one D3
     * rule, asked with no caller). `packageId` is the key's package segment
     * ({@link scheduleDispatchKey}), `null` for the bare shape; `claimBare`
     * says whether the window's bare-shape key is claimed first (one package
     * holds the flow) or neither claimed nor read (two or more packages hold
     * it, so the bare key would be one row for all of them). Optional for the
     * reason the members below are: a ledger without it keys every flow by
     * the bare shape, as before.
     *
     * [#31696] `name` is the flow's name where `flowName` is a slot key
     * (`PACKAGE/NAME`, the binding of one package's flow of a name two
     * packages hold): the key spells the name, never the slot key.
     */
    flowDispatchHolder?(flowName: string): { packageId: string | null; claimBare: boolean; name?: string };
    settleDispatch?(key: string, outcome: ScheduleDispatchOutcome): Promise<void>;
    readDispatch?(key: string): Promise<ScheduleDispatchClaim | null>;
    /**
     * [#25235] Record one due time that passed while the kernel was not
     * ticking as a `missed` run-history entry, unless the ledger shows its
     * window was dispatched. Mirror of `AutomationEngine.recordMissedRun`;
     * optional for the same reason the two above are.
     */
    recordMissedRun?(missed: MissedScheduledRunInput): Promise<'recorded' | 'dispatched' | 'unverifiable'>;
    /**
     * [#25235] How many missed due times one detection may record per flow —
     * the run history's own per-flow cap — or `null` when the ledger is not
     * persisted and none may be. Mirror of `AutomationEngine.missedRunLimit`;
     * a ledger without it records none, as with `null`.
     */
    missedRunLimit?(): number | null;
}

/** [#25235] What {@link ScheduleDispatchLedger.recordMissedRun} takes. */
export interface MissedScheduledRunInput {
    readonly flowName: string;
    readonly dueAt: string;
    readonly detectedAt: string;
    readonly dispatchKey: string;
    /** [ADR-0150 D8 row R10] The window's bare-shape key, read as the same claim (the transition read). */
    readonly legacyDispatchKey?: string;
    readonly organization?: string | null;
}

/**
 * One tick window — the unit a scheduled flow is delivered once per, and the
 * `(flow, tick-window)` half of the #14501 claim key.
 */
export interface TickWindow {
    /**
     * The window's start instant as an ISO-8601 string, seconds precision.
     * This IS the window's identity: two fires share a window exactly when
     * they share this value.
     */
    readonly startedAt: string;
    /** How the window reads in a log line or a replay refusal. */
    readonly label: string;
}

/**
 * The most recent tick window of `schedule` at or before `now`, or `null` when
 * the descriptor admits no window.
 *
 * ⚠️ There is exactly ONE notion of "window" here and it is derived from the
 * schedule descriptor itself, so the tick that takes a claim and the replay
 * that reads it back cannot disagree — which is the whole reason the key is
 * computed here rather than read off the fire:
 *
 *  - **cron** — the previous occurrence of the very same expression in the
 *    very same timezone, computed by the very same library the job adapter
 *    schedules with (`croner`). A DST or leap-second boundary therefore moves
 *    the fire and the window key together, by construction; there is no second
 *    calendar to disagree with. `croner` resolves patterns to whole seconds,
 *    so the reference is advanced to the start of the next second to turn its
 *    strictly-before answer into the at-or-before one this needs.
 *    ⚠️ That "one calendar" property rests on an assumption worth naming: an
 *    absent `schedule.timezone` falls back to `'UTC'` here, which is the same
 *    default `CronJobAdapter` applies to the fire (`options.timezone ?? 'UTC'`).
 *    A host that constructed its adapter with a different default timezone
 *    would fire on its calendar while this keys on UTC, and the two would part
 *    company at a DST boundary.
 *  - **interval** — the epoch-anchored bucket `floor(now / intervalMs)`.
 *    Anchored to the epoch and not to the timer's start on purpose: a job
 *    service that keeps no first registration counts from each restart anew,
 *    and a window that moved with it would forget every claim across exactly
 *    the restart this ledger exists to survive. Consecutive fires are `intervalMs` apart and buckets are
 *    `intervalMs` wide, so two fires never share one.
 *  - **once** — the single instant the job is due. One window, forever.
 */
export function computeTickWindow(schedule: JobSchedule, now: Date): TickWindow | null {
    const nowMs = now.getTime();
    if (!Number.isFinite(nowMs)) return null;

    if (schedule.type === 'cron') {
        const expression = schedule.expression;
        if (!expression) return null;
        // croner strips milliseconds and answers strictly BEFORE the reference
        // second; advancing to the start of the next second makes that the
        // at-or-before answer, including when `now` IS the fire instant.
        const reference = new Date(Math.floor(nowMs / 1000) * 1000 + 1000);
        let previous: Date | undefined;
        try {
            const pattern = new Cron(expression, { timezone: schedule.timezone ?? 'UTC' });
            previous = pattern.previousRuns(1, reference)[0];
            pattern.stop();
        } catch {
            return null; // unparseable expression — the job will not bind either
        }
        if (!previous) return null;
        const startedAt = previous.toISOString();
        return {
            startedAt,
            label: `cron '${expression}' window starting ${startedAt}`,
        };
    }

    if (schedule.type === 'interval') {
        const intervalMs = schedule.intervalMs;
        if (!intervalMs || intervalMs <= 0) return null;
        const startedAt = new Date(Math.floor(nowMs / intervalMs) * intervalMs).toISOString();
        return {
            startedAt,
            label: `interval ${intervalMs}ms window starting ${startedAt}`,
        };
    }

    if (schedule.type === 'once') {
        if (!schedule.at) return null;
        const at = new Date(schedule.at);
        if (!Number.isFinite(at.getTime())) return null;
        const startedAt = at.toISOString();
        return { startedAt, label: `one-shot window at ${startedAt}` };
    }

    return null;
}

/**
 * The `(flow, tick-window)` dispatch key (#14501).
 *
 * Namespaced `schedule:` so it can never collide with the time-relative
 * trigger's `time-relative:` keys in the one shared ledger.
 *
 * [ADR-0150 D8 row R10] The key names WHICH flow it was claimed for, so a
 * flow one package holds carries that package: `schedule:PACKAGE:FLOW:WINDOW`.
 * Any other flow (`packageId` null or absent) keeps the bare shape,
 * `schedule:FLOW:WINDOW`. A flow name is snake_case and a window start begins
 * with a digit or a sign, so the two shapes never collide; the automation
 * service's boot re-key reads the same grammar (`bareDispatchKeyFlow`).
 */
export function scheduleDispatchKey(flowName: string, window: TickWindow, packageId?: string | null): string {
    return packageId ? `schedule:${packageId}:${flowName}:${window.startedAt}` : `schedule:${flowName}:${window.startedAt}`;
}

/** Minimal logger surface (matches core's `ctx.logger`). */
export interface TriggerLogger {
    info(msg: string, ...args: unknown[]): void;
    warn(msg: string, ...args: unknown[]): void;
    debug?(msg: string, ...args: unknown[]): void;
    /**
     * Execution failures log here when available (falling back to `warn`).
     * ERROR matters operationally: the CLI's boot-quiet window swallows
     * stdout (debug/info/warn) but stderr (error/fatal) always lands — so a
     * per-record sweep failure stays visible. Mirrors the record-change
     * trigger's logger surface.
     */
    error?(msg: string, ...args: unknown[]): void;
}

const JOB_PREFIX = 'flow-schedule';

/** What a replay of a window answers while the run it started is paused. */
function runWaitsNote(window: TickWindow, runId?: string | null): string {
    return (
        `Nothing was run: the run due at ${window.startedAt}${runId ? ` ('${runId}')` : ''} has paused and is still waiting. It ` +
        `goes on from there, and no replay starts a second one beside it, not even with force.`
    );
}

/**
 * Resolve the acting organization of a time-triggered binding (commit ecdfc9411), or
 * `null` when the flow declared none.
 *
 * Reads the binding's lifted `organization` first and the raw start-node
 * `config` second. The second read is not redundancy for its own sake: the
 * binding is a STRUCTURAL mirror of the engine's type, so a host running an
 * engine that predates the lift hands this trigger a binding with no
 * `organization` field and a `config` that still carries the author's
 * declaration. Reading only the lifted field there would report a correctly
 * declared flow as organization-less and refuse it — turning an engine-version
 * skew into an authoring error, which is the wrong diagnosis pointed at the
 * wrong person.
 *
 * A present-but-unusable value (empty string, a number) resolves to `null` and
 * takes the refusal path, exactly as {@link resolveScheduleOrganization} does
 * at validation: this trigger and the validator must agree about what counts
 * as declared, or a flow refused by one and admitted by the other is the
 * silent hole again.
 */
export function resolveBindingOrganization(binding: FlowTriggerBinding): string | null {
    const lifted = ScheduleOrganizationSchema.safeParse(binding.organization);
    if (lifted.success) return lifted.data;
    const raw = binding.config?.[SCHEDULE_ORGANIZATION_KEY];
    const declared = ScheduleOrganizationSchema.safeParse(raw);
    return declared.success ? declared.data : null;
}

/**
 * [#19834] A per-kernel scheduled-work policy, and its one read. Both live in
 * `@objectstack/types` beside `ScheduledWorkPolicy` (#31382: the package-jobs
 * binder in `@objectstack/runtime` takes the same source), re-exported here
 * under the names this package always exported.
 */
export { readScheduledWorkPolicy, type ScheduledWorkPolicySource };

/**
 * [#19834] Construction options shared by {@link ScheduleTrigger}, the
 * time-relative trigger and both of their plugins.
 */
export interface ScheduledWorkTriggerOptions {
    /**
     * THIS kernel's scheduled-work policy. Absent (the default), the trigger
     * reads the zero-argument deployment resolver — `OS_AUTOMATION_SCHEDULED_WORK_ENABLED`
     * keeps its meaning. Give the automation engine of the same kernel the
     * same policy (`AutomationServicePlugin` / `AutomationEngineOptions`
     * `scheduledWorkPolicy`): the engine gates first and reports a refusal by
     * its policy; this gate refusing what the engine let through reads as a
     * binding failure.
     *
     * ⚠️ A hand-built value owes the resolver's invariant:
     * `requiresActingOrganization === enabled && runOwnership === 'declared'`.
     */
    scheduledWorkPolicy?: ScheduledWorkPolicySource;
    /**
     * What a bind waits for before its job starts ticking: the boot's own seed
     * (`bootSeedSettled` in `@objectstack/core`, which both plugins hand in).
     * Read at each bind; `undefined` means nothing is loading. The flow counts
     * as bound meanwhile. Absent, nothing is waited for.
     */
    bootSeedSettled?: () => Promise<void> | undefined;
}

/**
 * Put a bound flow's job on the job service: at once, or, while the boot's seed
 * is still writing, once it has settled, so no tick runs on half-loaded data.
 * Answers whether it was scheduled: `false` when the flow was unbound or bound
 * again during the wait (`current`), and what replaced it owns the job.
 */
export async function armJob(
    logger: TriggerLogger,
    tag: 'schedule' | 'time-relative',
    flowName: string,
    seeded: Promise<void> | undefined,
    current: () => boolean,
    schedule: () => Promise<void> | void,
): Promise<boolean> {
    if (seeded) {
        logger.info(`[${tag}] flow '${flowName}' waits for the boot's seed data; it starts ticking once that has finished loading`);
        await seeded;
        if (!current()) return false;
    }
    await schedule();
    return true;
}

/**
 * Refuse to bind ANY time-triggered flow because package-authored scheduled
 * work is switched off on this deployment (#17396): say so once, then THROW so
 * the flow is never recorded as bound.
 *
 * ## Why this is a distinct refusal and not a variant of the one below
 *
 * The two refusals answer to different people. An undeclared acting
 * organization is an AUTHORING defect with an authoring remedy — write the key.
 * A deployment that switched scheduled work off has no defect at all:
 * it is running the configuration it asked for, and the flow it ships is
 * perfectly well-formed. Reporting the second as "binding failed" sends an
 * operator to look for a broken flow, and sends an author to look for a key
 * they may already have written. So the sentence is the policy's own reason —
 * `scheduledWorkDisabledReason(policy)` from `@objectstack/types`, the one
 * answer the engine's bind log, binding audit and `/_status` row read too —
 * and the automation engine's binding audit reports it under its own branch —
 * ⛔ never as "binding failed — see earlier warnings", which is ruled item 6.
 *
 * [#21110] That answer is the HOST's `hostDisabledReason` when the per-kernel
 * policy that refused carries one, and otherwise the deployment sentence,
 * `SCHEDULED_WORK_DISABLED_REASON`, which names the switch and its remedy.
 * `policy` is the very reading the caller's gate refused on, never a second
 * read: a resolver re-asked here could answer a different reason than the one
 * that decided.
 *
 * ## Why `info` and not `warn` or `error`
 *
 * The repo's degradation-log-level rule asks whether the system still looks
 * normal from the outside while something it claims is in place has not
 * landed. Nothing here is claimed: the deployment declared this state, and
 * every structured surface reports it. It is the rule's own functional class —
 * "a trigger is not armed" — and it is DELIBERATE, so it sits one step below
 * even that. A switch holding a value nobody recognizes is not deliberate; the
 * engine's bootstrap audit says it at `warn`, as it does every unbound flow.
 *
 * ## Why it still throws
 *
 * `FlowTrigger.start` returns `void`, so a trigger that logs and returns is
 * indistinguishable to its host from one that armed. Throwing is the engine's
 * designed path for "not bound" — see {@link refuseMissingOrganization}'s
 * header for the full mechanism. In the engine's own composition this is
 * belt-and-braces rather than the primary gate: `activateFlowTrigger` reads the
 * same policy and does not call `start()` at all when it is off, which is what
 * keeps the audit's reason precise. This gate is what makes the guarantee hold
 * for a host that drives the trigger directly.
 */
export function refuseScheduledWorkDisabled(
    logger: TriggerLogger,
    tag: 'schedule' | 'time-relative',
    flowName: string,
    policy: ScheduledWorkPolicy,
): never {
    const sentence = `${tag} flow '${flowName}' is not armed: ${scheduledWorkDisabledReason(policy)}`;
    logger.info(`[${tag}] NOT ARMED — ${sentence}`);
    throw new Error(sentence);
}

/**
 * Refuse to bind a time-triggered flow that declares no acting organization
 * (commit ecdfc9411): say why at `error`, then THROW so the engine records the refusal.
 *
 * ## When this fires, after #17396 and #18378
 *
 * ⚠️ Under posture `isolated` with scheduled work switched on, and nowhere
 * else. The 2026-09-08 ruling this implements is unchanged where it applies — a
 * flow declares its organization or it is not armed, no fan-out, no
 * organization is ever chosen for it — but [#18378, ruling A′] narrowed WHERE
 * it applies from "any walled posture" to `isolated` alone. ⛔ `group` is not a
 * near-miss of `isolated`: it enforces a wall AND reads group-wide, so an
 * undeclared flow there binds and each run it launches acts as its own swept
 * record's organization; a record-less one carries nothing and is refused at
 * its first tenant-scoped write instead, loudly and by name. The single
 * predicate is {@link ScheduledWorkPolicy.requiresActingOrganization}, which
 * this function's caller gates on — ⛔ never `postureEnforcesWall`, which
 * answers `true` for `group` and would re-arm this refusal there.
 *
 * On a `single` deployment with the
 * switch on there is exactly one organization — plugin-auth's ORG-CREATE
 * POSTURE GATE refuses a second: `auth-manager.ts`'s `beforeCreateOrganization`
 * answers 403 "Creating additional organizations is disabled on this
 * deployment." whenever `multiOrgPostureEffective()` is false, pinned in
 * `org-create-posture-gate.test.ts`. So the run carries none, every
 * tenant-scoped insert beneath it resolves that one organization through the
 * #8844 guard, there is no cross-organization task to forbid and nothing for
 * an author to declare. With the switch OFF this refusal is not
 * reached at all: {@link refuseScheduledWorkDisabled} answers first, because a
 * deployment that runs no scheduled work owes no authoring remedy.
 *
 * ## Why it throws, and does not merely log and return
 *
 * `FlowTrigger.start` returns `void`, so a trigger that logs and returns is
 * indistinguishable — to the engine — from one that armed successfully. The
 * engine's `activateFlowTrigger` then runs `boundFlowTriggers.set(flowName, …)`
 * and logs `Flow '<name>' bound to trigger 'schedule'` one line after this
 * function said NOT BOUND, and every structured surface built for exactly this
 * state reports the opposite of it: `getFlowRuntimeStates()` (Studio's status
 * badge) answers `bound: true`, and `getTriggerBindingAudit()` — the silent-miss
 * audit the automation plugin warns from at `kernel:bootstrapped` and the CLI
 * prints in its startup summary — skips the flow because it is in
 * `boundFlowTriggers`. A refusal only an operator reading stderr can see, in a
 * repo that built three machine-readable channels to say "declared but not
 * armed", is the same silent-miss shape this card exists to close.
 *
 * Throwing is the engine's DESIGNED path for this: `activateFlowTrigger` wraps
 * `trigger.start(...)` in a `try/catch` whose `catch` logs the plugin-supplied
 * thrown text and — because the `set` is inside the `try`, after the call — never
 * marks the flow bound. The audit then lists it with `binding failed — see
 * earlier warnings`, which points at the `error` line this function already
 * emitted. The message is the same sentence both times, so the loud channel and
 * the structured channel cannot drift.
 *
 * ## Why this REFUSES rather than binding and degrading
 *
 * The whole defect this closes is a run that looked healthy while delivering
 * nothing: the tick selected its rows, landed its `update_record` steps,
 * reported `unmeasured=0`, and every tenant-scoped write beneath it — the
 * inbox rows and the `sys_automation_run` history row — was refused one layer
 * down where nothing summarised it. Binding such a flow and warning once at
 * boot would reproduce exactly that shape: a flow that is armed, listed, and
 * inert. So the flow is NOT bound, and the reason names it.
 *
 * ## Why `error` and not `warn`
 *
 * The repo's degradation-log-level rule asks one question: after the
 * degradation, does the system still look normal from the outside while
 * something it claims is in place has not landed? It does, completely — the
 * flow stays published and active in `sys_metadata`, Studio lists it, the
 * metadata API serves it and `verify_build` passes — which is the same
 * reasoning {@link reportBindFailure} records for its own branch, and the same
 * `error` class.
 *
 * ⛔ There is deliberately no limb here that picks an organization. Not the
 * install's only one, not the platform organization, not the first row of
 * `sys_organization`. A wrong `organization_id` is worse than a refusal: a
 * refusal is visible at boot and names its flow, while a wrong value is
 * silently authoritative to every report, export and cleanup script that
 * filters by organization.
 */
export function refuseMissingOrganization(
    logger: TriggerLogger,
    tag: 'schedule' | 'time-relative',
    flowName: string,
    binding: FlowTriggerBinding,
): never {
    const sentence = describeMissingScheduleOrganization(flowName, {
        kind: tag === 'time-relative' ? 'time_relative' : 'schedule',
        // The start node's `config` as the engine handed it over; the near-miss
        // scan is `@objectstack/spec`'s and runs inside the sentence, so a
        // trigger cannot report a spelling the scan would not have found.
        config: binding.config,
    });
    const report = logger.error?.bind(logger) ?? logger.warn.bind(logger);
    report(`[${tag}] NOT BOUND — ${sentence}`);
    throw new Error(sentence);
}

/**
 * [#18378] The clause a BIND line carries about which organization this flow's
 * runs will act as — one vocabulary, so the two triggers cannot describe the
 * same deployment differently.
 *
 * "Which rows can this flow ever see, and who will own what it writes" is
 * answerable from the boot log rather than from the metadata, and after ruling
 * A′ that is three distinct answers rather than two. The third — an undeclared
 * flow under `group` with nothing to derive from — is the one that earns a
 * WARNING rather than a fact: it is legal and armed, and it will nonetheless be
 * refused at its first tenant-scoped write. That refusal is loud and correct,
 * but it arrives at the first tick; boot is where an operator is reading, so it
 * is said here too, with the remedy.
 *
 * ⛔ `hasRecord` is a fact about the TRIGGER KIND, not about a tick: a
 * `time_relative` sweep always has a swept record to derive from by
 * construction, and a plain `schedule` flow never does. It is not "did this
 * tick match anything".
 */
export function describeScheduleRunOwnership(
    policy: ScheduledWorkPolicy,
    organization: string | null,
    opts: { readonly hasRecord: boolean },
): string {
    if (organization !== null) return ` as organization '${organization}'`;
    if (policy.runOwnership === 'per-record') {
        return opts.hasRecord
            ? ` with per-record acting organization (tenancy posture '${policy.posture}') — the sweep reads group-wide and each run acts as its own swept record's organization`
            : ` with NO acting organization (tenancy posture '${policy.posture}') — this flow sweeps no records, so there is nothing to derive one from, and any tenant-scoped row it writes (a notification, an inbox message, its own run history) will be REFUSED at the write. Declare \`organization\` on the start node's config if this flow writes per-organization data`;
    }
    return ` with NO acting organization (tenancy posture '${policy.posture}') — the run carries none and the deployment's single organization is resolved beneath each write`;
}

/**
 * Report a scheduled flow that failed to bind to the job service.
 *
 * **Why this is `error` and not `warn`** — the repo's degradation-log-level
 * rule (AGENTS.md) decides the level with one question: after the degradation,
 * does the system still look normal from the outside while something it claims
 * is in place has not landed? Here it does, completely: the flow stays
 * published and active in `sys_metadata`, Studio lists it, the metadata API
 * serves it and `verify_build` passes — while nothing will ever fire it. That
 * is persisted state and runtime state disagreeing, which the rule puts in the
 * `error` class, not the functional-degradation class.
 *
 * The neighbouring composition branch — "no job service is registered at all" —
 * deliberately stays at `warn`: the system is *visibly* smaller and the rule
 * names that exact message as correctly a `warn`. The distinction is not the
 * severity of the outcome, it is whether the outside can see it.
 *
 * An `error` here owes two things, both in the first line it prints: the
 * concrete consequence (including that everything else keeps looking healthy)
 * and the remedy. Kept in one helper so both triggers say it the same way.
 */
export function reportBindFailure(
    logger: TriggerLogger,
    tag: 'schedule' | 'time-relative',
    flowName: string,
    err: unknown,
): void {
    const report = logger.error?.bind(logger) ?? logger.warn.bind(logger);
    report(
        `[${tag}] flow '${flowName}' FAILED to bind to the job service: ${(err as Error)?.message ?? String(err)}. ` +
            'The flow stays published and active — Studio, the metadata API and verify_build all keep reporting it ' +
            'healthy — but nothing will fire it until it binds. Re-publish the flow (or restart the environment) to retry.',
    );
}

/**
 * Normalize a flow's raw `schedule` descriptor into a {@link JobSchedule}, or
 * `null` if it can't be understood. Accepts the canonical
 * `{ type: 'cron'|'interval'|'once', ... }` shape plus a few ergonomic
 * shorthands (a bare cron string, `{ cron }`, `{ expression }`, `{ every }` /
 * `{ intervalMs }`, `{ at }`).
 */
export function normalizeSchedule(raw: unknown): JobSchedule | null {
    if (raw == null) return null;

    // Bare cron string, e.g. '0 1 * * *'.
    if (typeof raw === 'string') {
        const expr = raw.trim();
        return expr ? { type: 'cron', expression: expr } : null;
    }

    if (typeof raw !== 'object') return null;
    const s = raw as Record<string, unknown>;

    const type = typeof s.type === 'string' ? s.type : undefined;

    if (type === 'cron' || (!type && (typeof s.cron === 'string' || typeof s.expression === 'string'))) {
        const expression =
            (typeof s.expression === 'string' && s.expression) ||
            (typeof s.cron === 'string' && s.cron) ||
            undefined;
        if (!expression) return null;
        const out: JobSchedule = { type: 'cron', expression };
        if (typeof s.timezone === 'string') out.timezone = s.timezone;
        return out;
    }

    if (type === 'interval' || (!type && (typeof s.intervalMs === 'number' || typeof s.every === 'number'))) {
        const intervalMs =
            (typeof s.intervalMs === 'number' && s.intervalMs) ||
            (typeof s.every === 'number' && s.every) ||
            undefined;
        if (!intervalMs || intervalMs <= 0) return null;
        return { type: 'interval', intervalMs };
    }

    if (type === 'once' || (!type && typeof s.at === 'string')) {
        const at = typeof s.at === 'string' ? s.at : undefined;
        if (!at) return null;
        return { type: 'once', at };
    }

    return null;
}

/**
 * ScheduleTrigger
 *
 * Bridges the automation engine's {@link FlowTrigger} extension point to the
 * platform {@link JobServiceSurface}. For each schedule-triggered flow the
 * engine activates, it registers a job whose handler runs the flow; the job
 * service owns the actual cron/interval/once timing (so this trigger stays
 * adapter-agnostic — cron schedules need a cron-capable adapter, which the
 * job service selects).
 *
 * The job service is resolved lazily (per `start()`) via the supplied accessor,
 * so we always pick up the job service's *upgraded* adapter (e.g. the durable
 * DbJobAdapter that replaces the bootstrap interval adapter on `kernel:ready`).
 *
 * ## Once-per-window delivery (#14501)
 *
 * A scheduled flow claims a `(flow, tick-window)` key in the shared
 * `sys_flow_dispatch` ledger before it launches, and settles that claim with
 * the run's outcome afterwards — the same ledger the time-relative trigger
 * claims per `(flow, record, window)` (#10220), with the key shape the
 * maintainer's A + a2 ruling named. Three doors close at once:
 *
 *  - a second tick inside one window finds the claim and does nothing;
 *  - a restart inside a window is that same case, because the key is a pure
 *    function of the schedule descriptor and the clock, not of process state;
 *  - an operator `replay()` of a window that was DELIVERED is refused with an
 *    ADR-0112 `RESOURCE_CONFLICT` / 409 envelope, via the
 *    {@link ReplayGuard} this trigger registers on the job service.
 *
 * ## A failed run is a failed job run
 *
 * A run that failed — the engine's callback answers a
 * {@link FlowTriggerRunFailure}, or rejects — first settles the window's claim
 * `failed`, so a plain `replay()` re-runs the window, and then REJECTS the job
 * handler with the run's error. Rejecting is the one way the `JobHandler`
 * contract has to say `failed` (`degraded` is not a failure and does not
 * count), and recording that rejection without stopping the schedule is the
 * job service's half of the same contract: every shipped adapter does. No
 * retry follows, because this trigger schedules its job with no retry policy.
 *
 * ## A run that pauses
 *
 * It has neither been delivered nor failed. The engine is handed the claimed
 * keys with the run, keeps the claims at `waiting` until the run ends, and
 * settles them then. Meanwhile a tick does nothing and a replay, forced or not,
 * says that the run waits. Where it failed in the end, the next job run names
 * it ({@link pausedRunFailureNote}) and, within the window, a plain `replay()`
 * runs it again.
 */
export class ScheduleTrigger implements FlowTrigger {
    readonly type = 'schedule';

    private readonly getJobService: () => JobServiceSurface | null;
    private readonly logger: TriggerLogger;
    /** flowName → job name registered for it, so stop() can cancel it. */
    private readonly bound = new Map<string, string>();
    /** flowName → its latest bind, so one that waited for the seed knows whether it still stands. */
    private readonly turns = new Map<string, object>();
    /**
     * flowName → the job service {@link release} already disarmed its job on,
     * so a refusal repeated on every metadata reload asks it once. Dropped when
     * the flow is armed, and when the cancel failed. Kept per service because
     * `JobServicePlugin` replaces its in-memory adapter with the persisted one
     * during the boot: a cancel the first one took reached no `sys_job` row.
     */
    private readonly released = new Map<string, { service: JobServiceSurface; how: Disarming }>();
    /** Dispatch-claim ledger (#14501), resolved lazily per fire. */
    private readonly getLedger: () => ScheduleDispatchLedger | null;
    /** Injectable clock so window math is deterministic under test. */
    private readonly now: () => Date;
    /**
     * flowName → the ONE dispatch key a {@link ReplayGuard} has authorised for
     * re-dispatch (#14501). A replay of a window whose claim is absent or
     * failed must actually re-run it — but the handler's own claim gate would
     * see the existing row and no-op, so the guard leaves a one-shot pass here
     * and the handler consumes it. In-process by construction and correctly
     * so: the pass is written and read inside a single `replay()` call chain.
     *
     * A job service whose replay did not start gives the pass back with the
     * answer's `abandon()`, which takes that one pass and no later one: a pass
     * is told by its object, not by its key.
     *
     * Keyed by FLOW rather than accumulated in a set, so a pass a job service
     * asked for and never gave back is overwritten by the next one instead of
     * outliving its window — at most one outstanding pass per bound flow, and
     * `stop()` takes it with the binding.
     *
     * ⚠️ Under a job service that does not call `abandon()`, residue is therefore
     * bounded but not zero: an abandoned pass survives
     * until this flow's next guard call replaces it, or `stop()` drops it. A
     * later fire does NOT clear it — the handler deletes the entry only when
     * the pass MATCHES the window it just computed — so an abandoned pass
     * outlives every fire in every other window. It stays inert through all of
     * them for the same reason: a pass naming a window that has passed can
     * never match again. Its blast radius is one fire of one flow inside the
     * window the pass names, and only if that window is still current — a fire
     * that would have been a no-op runs instead.
     */
    private readonly replayPasses = new Map<string, { readonly key: string }>();
    /** Whether the in-process-only dedup degradation has been said (once). */
    private claimDegradationWarned = false;
    /** Whether the "no replay guard could be installed" degradation has been said (once). */
    private replayGuardDegradationWarned = false;
    /**
     * [#25235] Flows whose previous arming this trigger has already read — once
     * per flow per kernel, at its first bind: that is the moment a kernel picks
     * up a job another kernel left behind. A later rebind in the same kernel
     * follows its own `cancel()`, so there is no silence to find.
     */
    private readonly armingRead = new Set<string>();
    /** [#19834] Per-kernel policy; absent ⇒ the deployment resolver. */
    private readonly scheduledWorkPolicy: ScheduledWorkPolicySource | undefined;
    private readonly bootSeedSettled: () => Promise<void> | undefined;

    constructor(
        getJobService: () => JobServiceSurface | null,
        logger: TriggerLogger,
        getLedger: () => ScheduleDispatchLedger | null = () => null,
        now: () => Date = () => new Date(),
        options: ScheduledWorkTriggerOptions = {},
    ) {
        this.getJobService = getJobService;
        this.logger = logger;
        this.getLedger = getLedger;
        this.now = now;
        this.scheduledWorkPolicy = options.scheduledWorkPolicy;
        this.bootSeedSettled = options.bootSeedSettled ?? (() => undefined);
    }

    start(binding: FlowTriggerBinding, callback: FlowTriggerCallback): void {
        // [#17396] The DEPLOYMENT gate comes first — before the descriptor, the
        // declaration and the job service. All three of those describe the
        // flow; this one describes the deployment, and on a deployment that
        // runs no package-authored scheduled work the other three verdicts are
        // not reached and must not be reported: an operator told that a flow
        // has "no recognizable schedule descriptor" would go and fix a
        // descriptor that was never going to be read.
        const policy = readScheduledWorkPolicy(this.scheduledWorkPolicy);
        if (!policy.enabled) {
            // Same ordering reason as the declaration refusal below: drop any
            // prior binding before throwing, so a rebind under a switch that
            // has since been turned off cannot leave the previous job armed.
            // [#25235] …nor a job an EARLIER kernel left armed: a refusal on
            // purpose is not a silence — see {@link release}.
            this.release(binding.flowName);
            refuseScheduledWorkDisabled(this.logger, 'schedule', binding.flowName, policy);
        }

        const raw = binding.schedule ?? (binding.config as Record<string, unknown> | undefined)?.schedule;
        const schedule = normalizeSchedule(raw);
        if (!schedule) {
            this.logger.warn(
                `[schedule] flow '${binding.flowName}' has no recognizable schedule descriptor — not bound`,
            );
            // [#25235] Not bound on purpose, so not a silence either.
            this.disarm(binding.flowName);
            return;
        }

        // [commit ecdfc9411] The acting organization is part of the BINDING, so it is
        // checked before the job service is even resolved: a flow that cannot
        // legally run must not be reported as "not scheduled because the job
        // service is missing", which is a different defect with a different
        // remedy.
        //
        // [#17396] …and only where the posture makes it answerable. Under
        // `single` the run carries NO organization and the #8844 guard resolves
        // the deployment's one organization beneath it, so a missing key is not
        // a defect there — `policy.requiresActingOrganization` is the whole of
        // that distinction and it is resolved once, centrally, so this trigger,
        // the sweep trigger and the engine's audit cannot disagree about it.
        //
        // [#18378] …nor under `group`, and for a different reason worth keeping
        // apart from `single`'s. There the key is OPTIONAL, not moot: a
        // declared flow acts as its declaration exactly as under `isolated`,
        // while an undeclared one is a legal armed shape whose ownership
        // follows the record. A PLAIN `schedule` flow has no record, so an
        // undeclared one here carries nothing and is refused at its first
        // tenant-scoped write — loudly, by the tenancy guard, with the remedy.
        // ⛔ That is deliberately NOT converted into a bind refusal: a cron flow
        // that only reads, or writes only objects declaring
        // `tenancy: { enabled: false }`, has no write to be refused and must
        // still run. Refusing it at bind would be ruling G again under a new
        // name, which is the thing A′ reopened. The bind line says so instead.
        const organization = resolveBindingOrganization(binding);
        if (policy.requiresActingOrganization && organization === null) {
            // Drop any prior binding for this flow FIRST. A hot re-publish that
            // REMOVES the organization must not leave the previous, still-armed
            // job firing org-less ticks behind an error that says it was
            // refused — and the throw below leaves this method immediately.
            // [#25235] Disarmed, not just stopped: see {@link disarm}.
            this.disarm(binding.flowName);
            refuseMissingOrganization(this.logger, 'schedule', binding.flowName, binding);
        }

        const jobService = this.getJobService();
        if (!jobService || typeof jobService.schedule !== 'function') {
            this.logger.warn(
                `[schedule] job service unavailable — flow '${binding.flowName}' not scheduled`,
            );
            return;
        }

        // Idempotent: drop any prior schedule for this flow before re-binding
        // (covers disable→enable cycles and hot reload).
        this.unbind(binding.flowName, 'cancel');

        const jobName = `${JOB_PREFIX}:${binding.flowName}`;

        // [#25235] How the previous kernel left this job — issued BEFORE
        // `schedule()` below is called, so the read answers the row as it was
        // left, never the one this bind is about to write.
        const priorArming = this.readPriorArming(jobService, jobName, binding.flowName);

        const run: JobHandler = async ({ jobId }) => {
            // #14501 — once-per-(flow, tick-window) delivery. The key is
            // computed from the schedule descriptor, so it is the same value
            // on a re-tick inside the window, after a restart inside the
            // window, and at an operator replay.
            const window = computeTickWindow(schedule, this.now());
            const { key, legacyKey } = window ? this.dispatchKeys(binding.flowName, window) : { key: null, legacyKey: null };
            if (key) {
                // A guard-issued pass means this run IS the re-dispatch of a
                // window whose claim was absent or failed (or a forced replay
                // of a delivered one): claim anyway so the ledger records the
                // dispatch, but do not let a claim miss stop it.
                const replayPass = this.replayPasses.get(binding.flowName)?.key === key;
                if (replayPass) this.replayPasses.delete(binding.flowName);
                const claimed = await this.claimDispatch(binding.flowName, key, legacyKey);
                if (!claimed && !replayPass) {
                    this.logger.debug?.(
                        `[schedule] flow '${binding.flowName}' already dispatched for ${window!.label} — skipping`,
                    );
                    return undefined;
                }
                // Not even a forced replay starts a second run beside one that waits.
                const waiting = claimed ? undefined : (await this.readClaims(binding.flowName, key, legacyKey)).find((c) => c.outcome === 'waiting');
                if (waiting) return { outcome: 'degraded', reason: runWaitsNote(window!, waiting.runId) };
            }
            let waits = false;
            let failure: Error | undefined;
            try {
                const ctx: AutomationContext = {
                    event: 'schedule',
                    // A tick is the system's own start: the positive mark a
                    // subflow or map step admits a user-less run on.
                    startedBySystem: true,
                    // [commit ecdfc9411] When the flow declares one, the run executes AS
                    // that organization: `tenantId` is the acting run's
                    // organization, and every consumer already reads it —
                    // `notify-node.ts` threads it onto the notification it
                    // emits (#11303), and the engine copies it onto the
                    // `sys_automation_run` history row (#10101). The producer
                    // was simply never supplying a value, so both consumers
                    // resolved NULL and the tenancy guard refused the rows
                    // beneath them.
                    //
                    // [#17396] ⚠️ RETIRED PIN, with its reason. This spread
                    // replaces an unconditional `tenantId: organization` whose
                    // comment read "⛔ Never conditional", on the argument
                    // that an org-less run is a silent state. That argument was
                    // sound while EVERY time-triggered run owed a declaration:
                    // conditional there meant "sometimes we forgot". Under
                    // ruling G an absent `tenantId` is a DECLARED state rather
                    // than a forgotten one — the `single` posture with the
                    // switch on, where the deployment holds exactly one
                    // organization (plugin-auth's org-create posture gate
                    // refuses a second) and the #8844 guard resolves it for
                    // every tenant-scoped insert beneath the run. It is reached only through that gate: under a
                    // wall the bind above still refuses an undeclared flow, and
                    // with the switch off nothing binds at all. ⛔ The key is
                    // OMITTED rather than set to `undefined` — the ruling says
                    // the run carries no organization, and a present-but-
                    // undefined `tenantId` is a different thing to every
                    // consumer that asks `in`.
                    ...(organization !== null ? { tenantId: organization } : {}),
                    params: {
                        jobId,
                        flowName: binding.flowName,
                        schedule,
                    },
                    // [#19900] A tick has no caller, so no key above is a
                    // caller's answer — all three are this trigger's own seeds.
                    // Stated rather than left to inference: a `screen` node's
                    // headless verdict reads this list when present (#19846),
                    // and without it inferred `jobId` / `flowName` / `schedule`
                    // as supplied, skipping a screen whose field shared a name.
                    // ⛔ An empty list, never an absent key — absent means
                    // "not stated", and the inference answers that.
                    callerParamKeys: [],
                };
                const ran = await callback(ctx, { claimKeys: key ? [key, ...(legacyKey ? [legacyKey] : [])] : [] });
                // The engine has logged this failure already.
                if (ran && ran.outcome === 'failed') failure = new Error(ran.error);
                // It has recorded this one too, and settles the claims when the run ends.
                waits = ran?.outcome === 'waiting';
            } catch (err) {
                failure = err instanceof Error ? err : new Error(String(err));
                this.logger.warn(
                    `[schedule] flow '${binding.flowName}' execution failed: ${failure.message}`,
                );
            }
            // The claim is settled before the handler rejects, so by the time
            // the job run reads `failed` a plain `replay()` is let through.
            if (key && !waits) await this.settleDispatch(binding.flowName, key, failure ? 'failed' : 'succeeded', legacyKey);
            if (failure) throw failure;
            return undefined;
        };
        // What failed after a pause since the last job run is named on this one, whatever this one does itself.
        const handler: JobHandler = async (jobRun) => {
            let answer: void | JobRunOutcome = undefined;
            let failure: unknown;
            try {
                answer = await run(jobRun);
            } catch (err) {
                failure = err;
            }
            const note = await this.pausedRunFailures(binding.flowName, schedule);
            if (failure !== undefined) throw note ? new Error(`${(failure as Error)?.message ?? String(failure)}. ${note}`) : failure;
            if (!note) return answer;
            return { outcome: 'degraded', reason: answer?.reason ? `${answer.reason} ${note}` : note };
        };

        this.installReplayGuard(jobService, jobName, binding.flowName, schedule);

        if (priorArming) {
            void this.recordSilence(binding.flowName, priorArming, organization).catch((err) => {
                this.logger.warn(
                    `[schedule] flow '${binding.flowName}': checking for runs missed while no kernel was ticking ` +
                        `failed, so none is recorded: ${(err as Error)?.message ?? String(err)}`,
                );
            });
        }

        this.bound.set(binding.flowName, jobName);
        this.released.delete(binding.flowName);
        const turn = {};
        this.turns.set(binding.flowName, turn);
        // FlowTrigger.start is sync; the job service's schedule() is async.
        // Fire-and-forget with error logging.
        void armJob(
            this.logger, 'schedule', binding.flowName, this.bootSeedSettled(),
            () => this.turns.get(binding.flowName) === turn,
            () => jobService.schedule(jobName, schedule, handler),
        )
            .then((armed) => {
                if (!armed) return;
                this.logger.info(
                    `[schedule] bound flow '${binding.flowName}' → ${schedule.type}` +
                        (schedule.expression ? ` '${schedule.expression}'` : '') +
                        (schedule.intervalMs ? ` every ${schedule.intervalMs}ms` : '') +
                        (schedule.at ? ` at ${schedule.at}` : '') +
                        // [#18378] Which organization this flow's runs act as,
                        // on the BIND line. A plain `schedule` flow has no
                        // swept record, so `per-record` ownership has nothing
                        // to derive from and the run carries none — which under
                        // `group` is a legal, armed shape whose first
                        // tenant-scoped write is nonetheless refused
                        // (`walled-posture`). That refusal is correct and
                        // loud, but it arrives at the first TICK, which may be
                        // hours away and unattended; boot is where the operator
                        // is actually reading, so the warning is owed here as
                        // well. ⛔ Not a reason to refuse the bind: a cron flow
                        // that only reads, or only writes objects that declare
                        // `tenancy: { enabled: false }`, is legitimate and must
                        // still run — which is the whole of what ruling A′
                        // reopened.
                        describeScheduleRunOwnership(policy, organization, { hasRecord: false }),
                );
            })
            .catch((err) => {
                this.bound.delete(binding.flowName);
                reportBindFailure(this.logger, 'schedule', binding.flowName, err);
            });
    }

    /**
     * [#25235] Start reading how the previous kernel left `jobName`, at this
     * flow's first bind in this kernel and only when the job service can
     * answer. The read is CALLED here, synchronously, which is what orders it
     * ahead of the `schedule()` call that follows; its failure is said once and
     * answers `null` — no reading, so no silence is claimed. Should a pooled
     * driver still answer the read after that call rewrote the row, the row
     * reads as touched just now and no silence is found: the order can only
     * lose a `missed` entry, never invent one. (`schedule()` is not made to
     * wait for the read: a `stop()` in between would then be overtaken by a
     * late re-arm.)
     */
    private readPriorArming(
        jobService: JobServiceSurface,
        jobName: string,
        flowName: string,
    ): Promise<JobArmingReading | null> | null {
        if (this.armingRead.has(flowName) || typeof jobService.readArming !== 'function') return null;
        this.armingRead.add(flowName);
        let read: Promise<JobArmingReading | null>;
        try {
            read = Promise.resolve(jobService.readArming(jobName));
        } catch (err) {
            read = Promise.reject(err);
        }
        return read.catch((err) => {
            this.logger.warn(
                `[schedule] flow '${flowName}': could not read how the previous kernel left its job, so any ` +
                    `due time it missed while no kernel was ticking is NOT recorded in its run history: ` +
                    `${(err as Error)?.message ?? String(err)}`,
            );
            return null;
        });
    }

    /**
     * [#25235] Record the due times this flow missed while no kernel was
     * ticking — the ruling's "record only": each becomes one `missed` entry in
     * the flow's run history (due time, detected time), and ⛔ nothing is run
     * for any of them.
     *
     * A silence exists only when the previous kernel left the job ARMED: its
     * `sys_job` row neither cancelled nor stood down, because a kernel that
     * stops ticking does neither, while a deliberate refusal or unbind does. Its due times are those of the
     * schedule THAT kernel armed — what was owed — strictly after its last-alive
     * instant and up to now; a kernel that ticked through has none. Each one is
     * then judged by the automation service against the dispatch ledger, which
     * leaves out a window that was dispatched (a fire that landed, or one that
     * died in flight and belongs to the replay door).
     *
     * Best-effort, never fails the bind: it runs beside `schedule()`, and every
     * shortfall is said in a log line. `warn`, the functional class: the flow
     * still runs from here on, and what this reports is a run that did not
     * happen, not a write that claimed to land.
     */
    private async recordSilence(
        flowName: string,
        priorArming: Promise<JobArmingReading | null>,
        organization: string | null,
    ): Promise<void> {
        const prior = await priorArming;
        if (!prior || !prior.active || !prior.schedule || !prior.lastAliveAt) return;
        const armed = prior.schedule;

        // [#25235] Without a persisted dispatch ledger "no claim for this
        // window" is not evidence that nothing ran, so nothing is inferred
        // from it: the detection is skipped, said once for the flow.
        const ledger = this.getLedger();
        const limit =
            ledger && typeof ledger.recordMissedRun === 'function' && typeof ledger.missedRunLimit === 'function'
                ? ledger.missedRunLimit()
                : null;
        if (!ledger || limit === null || typeof ledger.recordMissedRun !== 'function') {
            this.logger.warn(
                `[schedule] flow '${flowName}': its job was left armed by an earlier start, but there is no ` +
                    `persisted dispatch ledger to tell a run that happened from one that did not, so due times ` +
                    `that passed while nothing was ticking are NOT checked and none is recorded as missed.`,
            );
            return;
        }

        const detected = this.now();
        const countsFrom = prior.countsFrom ? new Date(prior.countsFrom) : undefined;
        const { dueTimes, dropped } = dueTimesInSilence(armed, new Date(prior.lastAliveAt), detected, limit, countsFrom);
        if (dueTimes.length === 0) return;

        const span =
            `${dueTimes.length === 1 ? 'due' : 'due between'} ${dueTimes[0].toISOString()}` +
            (dueTimes.length > 1 ? ` and ${dueTimes[dueTimes.length - 1].toISOString()}` : '');
        if (dropped) {
            this.logger.warn(
                `[schedule] flow '${flowName}': ${dropped.atLeast ? 'at least ' : ''}${dropped.count} earlier ` +
                    `scheduled run(s), the earliest due ${dropped.earliest.toISOString()}, also passed while nothing ` +
                    `was ticking and are NOT recorded as missed — only the newest ${limit}, the run history's ` +
                    `per-flow cap, are.`,
            );
        }

        const detectedAt = detected.toISOString();
        let recorded = 0;
        let unverifiable = 0;
        for (const due of dueTimes) {
            const window = computeTickWindow(armed, due);
            if (!window) continue;
            const keys = this.dispatchKeys(flowName, window);
            try {
                const outcome = await ledger.recordMissedRun({
                    flowName,
                    dueAt: due.toISOString(),
                    detectedAt,
                    dispatchKey: keys.key,
                    legacyDispatchKey: keys.legacyKey ?? undefined,
                    organization,
                });
                if (outcome === 'recorded') recorded++;
                else if (outcome === 'unverifiable') unverifiable++;
            } catch (err) {
                unverifiable++;
                this.logger.warn(
                    `[schedule] flow '${flowName}': recording the missed run due ${due.toISOString()} failed: ` +
                        `${(err as Error)?.message ?? String(err)}`,
                );
            }
        }
        if (recorded > 0) {
            this.logger.warn(
                `[schedule] flow '${flowName}' MISSED ${recorded} scheduled run(s) ${span} while no kernel was ` +
                    `ticking — recorded as 'missed' in its run history and NOT run: a missed scheduled run is ` +
                    `never replayed.`,
            );
        }
        if (unverifiable > 0) {
            this.logger.warn(
                `[schedule] flow '${flowName}': ${unverifiable} due time(s) ${span} passed while no kernel was ` +
                    `ticking, but the dispatch ledger could not say whether they ran, so they are NOT recorded ` +
                    `as missed.`,
            );
        }
    }

    /**
     * Install the `replay()` pre-flight for this job (#14501), when the job
     * service has somewhere to put one.
     *
     * Degradation contract, declared once: a job service without
     * `setReplayGuard` (the bootstrap `IntervalJobAdapter`, any adapter
     * predating #14501) keeps every other guarantee here — a second tick in a
     * window is still a no-op, a throw is still recorded failed — but an
     * operator replay of a DELIVERED window can no longer be refused loudly.
     * It hits the handler's claim gate and returns having done nothing, which
     * is the silent no-op the ruling exists to prevent, so it is said out loud
     * here instead.
     *
     * ⚠ Said only when a ledger is actually attached. With no ledger nothing is
     * ever RECORDED as delivered, so there is no refusal to lose and the line
     * would be a false alarm — that deployment's real degradation is the
     * "delivery is NOT deduplicated" warning {@link claimDispatch} already
     * emits, and stacking a second, vacuous warning on top of it buries the
     * one that matters.
     */
    private installReplayGuard(
        jobService: JobServiceSurface,
        jobName: string,
        flowName: string,
        schedule: JobSchedule,
    ): void {
        if (typeof jobService.setReplayGuard !== 'function') {
            if (!this.replayGuardDegradationWarned && this.getLedger() !== null) {
                this.replayGuardDegradationWarned = true;
                this.logger.warn(
                    `[schedule] job service has no replay guard registration — a replay of a scheduled flow's ` +
                        `ALREADY-DELIVERED tick window cannot be refused and will quietly do nothing instead of ` +
                        `raising RESOURCE_CONFLICT. Ticks are unaffected.`,
                );
            }
            return;
        }
        jobService.setReplayGuard(jobName, async ({ force }) => {
            const window = computeTickWindow(schedule, this.now());
            if (!window) return { allow: true };
            const { key, legacyKey } = this.dispatchKeys(flowName, window);
            // [ADR-0150 D8 row R10] The transition read: the window's claim
            // under its bare-shape key — the one an older node wrote, or the
            // row the boot re-key copied — is the same window's. Delivered
            // under either key is delivered.
            //
            // A window whose run waits is let through, forced or not: the
            // handler then starts nothing and says that it waits.
            const claims = force ? [] : await this.readClaims(flowName, key, legacyKey);
            const claim = claims.find((c) => c.outcome === 'succeeded');
            if (claim && !claims.some((c) => c.outcome === 'waiting')) {
                return { allow: false, window: window.label, claimedAt: claim.claimedAt };
            }
            // Absent, failed, unsettled, or forced — this replay re-runs the
            // window, so let the handler past its own claim gate exactly once.
            const pass = { key };
            this.replayPasses.set(flowName, pass);
            return {
                allow: true,
                abandon: () => {
                    if (this.replayPasses.get(flowName) === pass) this.replayPasses.delete(flowName);
                },
            };
        });
    }

    /**
     * Claim one `(flow, tick-window)` dispatch key (#14501): `true` = launch,
     * `false` = this window was already dispatched (an earlier tick this
     * process, or a previous process lifetime).
     *
     * Degradation contract, deliberately identical to the time-relative
     * trigger's: a ledger call that THROWS dispatches anyway (availability
     * over strict-once — a broken ledger must never silently swallow a
     * digest), and a missing ledger is warned once because the once-per-window
     * guarantee then no longer survives a kernel rebuild.
     */
    private async claimDispatch(flowName: string, key: string, legacyKey?: string | null): Promise<boolean> {
        const ledger = this.getLedger();
        if (ledger && typeof ledger.claim === 'function') {
            try {
                // [ADR-0150 D8 row R10] The bare claim first: a node of an
                // older release claims only the window's bare-shape key, so
                // whoever inserts that key wins the window, on either release,
                // in either order; the scoped key is claimed second. A bare row
                // an older node wrote, or the boot re-key copied from, loses
                // the window here. `legacyKey` is null when two or more
                // packages hold the flow (the collision guard,
                // {@link dispatchKeys}): their bare key would be one row for
                // all of them.
                if (legacyKey && !(await ledger.claim(legacyKey))) {
                    return false;
                }
                return await ledger.claim(key);
            } catch (err) {
                this.logger.warn(
                    `[schedule] flow '${flowName}' dispatch-claim failed for key '${key}' — dispatching anyway ` +
                        `(availability over strict-once; the same window may re-fire until the claim store recovers): ` +
                        `${(err as Error)?.message ?? String(err)}`,
                );
                return true;
            }
        }
        if (!this.claimDegradationWarned) {
            this.claimDegradationWarned = true;
            this.logger.warn(
                `[schedule] no dispatch-claim surface (automation service missing or without claim()) — ` +
                    `scheduled-flow delivery is NOT deduplicated: a restart inside a tick window, or an operator ` +
                    `replay, can deliver the same window twice.`,
            );
        }
        return true;
    }

    /** Record what a dispatch turned into. Best-effort: never fails the run. */
    private async settleDispatch(
        flowName: string,
        key: string,
        outcome: ScheduleDispatchOutcome,
        legacyKey?: string | null,
    ): Promise<void> {
        const ledger = this.getLedger();
        if (!ledger || typeof ledger.settleDispatch !== 'function') return;
        try {
            await ledger.settleDispatch(key, outcome);
            // [ADR-0150 D8 row R10] The bare claim {@link claimDispatch} made
            // beside it settles too, so an older node's replay guard — which
            // reads only the bare key — reads the window as delivered.
            if (legacyKey) await ledger.settleDispatch(legacyKey, outcome);
        } catch (err) {
            this.logger.warn(
                `[schedule] flow '${flowName}' could not record dispatch outcome '${outcome}' for key '${key}' — ` +
                    `the claim stays unsettled and reads as NOT delivered, so a later replay is allowed through: ` +
                    `${(err as Error)?.message ?? String(err)}`,
            );
        }
    }

    /**
     * [ADR-0150 D8 row R10] The window's dispatch key, and the bare-shape key
     * claimed first, settled beside it and read as the same claim — or `null`
     * when there is none: the key is already bare, or two or more packages
     * hold the flow (the collision guard,
     * {@link ScheduleDispatchLedger.flowDispatchHolder}). A ledger that cannot
     * say, or whose answer throws, keys by the bare shape, as before the
     * package segment existed.
     */
    private dispatchKeys(flowName: string, window: TickWindow): { key: string; legacyKey: string | null } {
        const holder = this.dispatchHolder(flowName);
        const name = holder.name ?? flowName;
        const key = scheduleDispatchKey(name, window, holder.packageId);
        const bare = scheduleDispatchKey(name, window);
        return { key, legacyKey: holder.claimBare && bare !== key ? bare : null };
    }

    private dispatchHolder(flowName: string): { packageId: string | null; claimBare: boolean; name?: string } {
        const bare = { packageId: null, claimBare: true };
        const ledger = this.getLedger();
        if (!ledger || typeof ledger.flowDispatchHolder !== 'function') return bare;
        try {
            return ledger.flowDispatchHolder(flowName) ?? bare;
        } catch {
            return bare; // no answer is the bare key, as before the segment existed
        }
    }

    /** The claims of one window, under its key and its bare key. */
    private async readClaims(flowName: string, key: string, legacyKey: string | null): Promise<ScheduleDispatchClaim[]> {
        const claims = [await this.readDispatch(flowName, key), ...(legacyKey ? [await this.readDispatch(flowName, legacyKey)] : [])];
        return claims.filter((claim) => claim !== null);
    }

    /** The note for the runs of this flow that failed after a pause and that no job run has named ({@link pausedRunFailureNote}). */
    private pausedRunFailures(flowName: string, schedule: JobSchedule): Promise<string | undefined> {
        const { packageId, name } = this.dispatchHolder(flowName);
        const current = computeTickWindow(schedule, this.now())?.startedAt;
        return pausedRunFailureNote(
            this.getLedger(),
            (key) => dispatchKeyRest('schedule', name ?? flowName, packageId, key),
            (startedAt) => startedAt === current
                ? `the one due at ${startedAt}, which Run Again on this job run starts again, until the next one is due`
                : `the one due at ${startedAt}, whose time has passed, so Run Again does not start it again`,
        );
    }

    /** Read one dispatch claim. A ledger that cannot answer reports `null`. */
    private async readDispatch(flowName: string, key: string): Promise<ScheduleDispatchClaim | null> {
        const ledger = this.getLedger();
        if (!ledger || typeof ledger.readDispatch !== 'function') return null;
        try {
            return await ledger.readDispatch(key);
        } catch (err) {
            this.logger.warn(
                `[schedule] flow '${flowName}' dispatch-claim read failed for key '${key}' — treating the window as ` +
                    `unclaimed so the replay proceeds: ${(err as Error)?.message ?? String(err)}`,
            );
            return null;
        }
    }

    /**
     * The refusal under a scheduled-work policy that is off: the engine's, made
     * before {@link start} is reached, or {@link start}'s own. That is a fact
     * about THIS server, and the job's record may be shared with one that runs
     * it, so the job stands down here and stays active on record
     * (`JobServiceSurface.standDown`) until {@link stop} says the flow is off.
     */
    release(flowName: string): void {
        this.disarm(flowName, 'standDown');
    }

    /**
     * [#25235] Disarm this flow's job by its deterministic name, whether or not
     * THIS kernel bound it — for a flow refused on purpose (the scheduled-work
     * policy is off, an acting organization is missing, the descriptor is
     * unreadable).
     *
     * Why {@link stop} is not enough: it cancels only a binding this process
     * holds, so a kernel that refuses a flow it never bound left the `sys_job`
     * row an EARLIER kernel armed as it was — and the next kernel to bind
     * the flow reads such a row as "the kernel stopped ticking", recording
     * every due time of the refusal as `missed`. Those due times were refused,
     * not missed; the row says so once it is cancelled or stood down.
     */
    private disarm(flowName: string, how: Disarming = 'cancel'): void {
        const jobService = this.getJobService();
        if (this.bound.has(flowName)) {
            this.unbind(flowName, how); // disarms the job by the same name
            if (jobService) this.released.set(flowName, { service: jobService, how });
            return;
        }
        this.replayPasses.delete(flowName);
        if (!jobService || typeof jobService.cancel !== 'function') {
            this.logger.debug?.(
                `[schedule] flow '${flowName}' refused with no job service to disarm an earlier start's job`,
            );
            return;
        }
        const done = this.released.get(flowName);
        if (done?.service === jobService && done.how === how) return;
        const jobName = `${JOB_PREFIX}:${flowName}`;
        if (typeof jobService.setReplayGuard === 'function') {
            try { jobService.setReplayGuard(jobName, null); } catch { /* the cancel below is what matters */ }
        }
        this.released.set(flowName, { service: jobService, how });
        let cancelled: Promise<void>;
        try {
            cancelled = Promise.resolve(this.disarmJob(jobService, jobName, how));
        } catch (err) {
            cancelled = Promise.reject(err);
        }
        void cancelled.catch((err) => {
            this.released.delete(flowName);
            this.logger.warn(
                `[schedule] flow '${flowName}' is refused, but disarming the job an earlier start left armed for ` +
                    `it failed, so a later start may record its due times as missed: ` +
                    `${(err as Error)?.message ?? String(err)}`,
            );
        });
    }

    /**
     * Whether the flow's job is scheduled, or its `schedule()` call is still on
     * the way. `false` once the job service refused it ({@link reportBindFailure}
     * says a re-publish retries it, and the engine retries what is not armed).
     */
    isArmed(flowName: string): boolean {
        return this.bound.has(flowName);
    }

    /**
     * The flow is unbound: withdrawn, disabled or bound anew. One this server
     * only stood down ({@link release}) has no binding here, and its job is
     * still active on record, so it is cancelled by name.
     */
    stop(flowName: string): void {
        if (this.bound.has(flowName)) this.unbind(flowName, 'cancel');
        else if (this.released.get(flowName)?.how === 'standDown') this.disarm(flowName);
    }

    private unbind(flowName: string, how: Disarming): void {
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
        void Promise.resolve(this.disarmJob(jobService, jobName, how))
            .then(() => this.logger.debug?.(`[schedule] unbound flow '${flowName}'`))
            .catch((err) => {
                this.logger.warn(
                    `[schedule] failed to unbind flow '${flowName}': ${(err as Error)?.message ?? String(err)}`,
                );
            });
    }

    private disarmJob(jobService: JobServiceSurface, jobName: string, how: Disarming): Promise<void> {
        return how === 'standDown' && typeof jobService.standDown === 'function'
            ? jobService.standDown(jobName)
            : jobService.cancel(jobName);
    }
}
