// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { AutomationContext } from '@objectstack/spec/contracts';
import type { HookContext } from '@objectstack/spec/data';
import { recordChangeTriggerHookEvents } from '@objectstack/spec/automation';
import { STARTED_BY_KEY, carryAdmittedSession, isRunCallerGuest, omitInternalFieldsFromWriteResponse, runCallerOf, storedHookRow, valueSupplierOf, valueSuppliersOn, type ValueSupplier } from '@objectstack/core';

import { decoupleFromEngineState } from './decouple-flow-record.js';

/**
 * Structural mirror of the automation engine's `FlowTriggerBinding`
 * (service-automation/src/engine.ts). Declared locally so this trigger plugin
 * stays decoupled from the automation package — same pattern the connector /
 * messaging integrations use to avoid a hard build edge. The engine parses the
 * flow's start node and hands us one of these per activated flow.
 */
export interface FlowTriggerBinding {
    readonly flowName: string;
    readonly object?: string;
    readonly event?: string;
    readonly condition?: string | { dialect?: string; source?: string; ast?: unknown };
    readonly schedule?: unknown;
    readonly config?: Record<string, unknown>;
    /** Asked ahead of a write that would start the flow: a returned reason refuses the write. */
    readonly refuseWrite?: () => string | undefined;
}

/**
 * Structural mirror of the engine's `FlowTrigger` extension point. The engine
 * calls {@link start} with a parsed binding + a callback that runs the flow,
 * and {@link stop} when the flow is unregistered/disabled.
 */
export interface FlowTrigger {
    readonly type: string;
    start(binding: FlowTriggerBinding, callback: (ctx: AutomationContext) => Promise<void>): void;
    stop(flowName: string): void;
}

/** The `accessReads` of a hook that changes no one's access to a record while the write that ran it is open. */
const CHANGES_NO_ACCESS = (): readonly unknown[] => [];

/**
 * The slice of the ObjectQL data engine this trigger needs: subscribe to a
 * lifecycle hook, and (for teardown) drop all hooks owned by a packageId.
 * Typed structurally because `IDataEngine` (the public contract) doesn't model
 * the hook surface, but the concrete engine implements both.
 */
export interface RecordChangeDataEngine {
    registerHook(
        event: string,
        handler: (ctx: HookContext) => unknown | Promise<unknown>,
        options?: { object?: string | string[]; priority?: number; packageId?: string; accessReads?: () => readonly unknown[] },
    ): void;
    unregisterHooksByPackage?(packageId: string): number;
    /**
     * Optional object-schema accessor (the ObjectQL engine's `getObject`,
     * `IObjectQLEngine.getObject` — confirmed WIRED on the concrete engine).
     * Three independent consumers:
     *
     *  1. {@link RecordChangeTrigger.start} probes existence to call out a
     *     flow whose `objectName` matches no registered object — a hook
     *     filtered to a name nobody writes never fires, with zero output at
     *     any layer (2026-07-17 third-party eval).
     *  2. {@link RecordChangeTrigger.buildContext} reads `.fields` off the
     *     result to make the seeded `record` / `previous` CEL roots TOTAL
     *     over the object's DECLARED fields (#4953 services half) — see
     *     {@link materializeDeclaredFields}.
     *  3. {@link RecordChangeTrigger.objectHasFormulaField} reads `.fields`
     *     off the result to SKIP {@link hydrateComputedFields}'s re-read for
     *     objects that declare no `formula` field — the only thing that
     *     re-read adds (#8482). This consumer used to gate on a separate
     *     `getObjectConfig` member the concrete engine never implemented, so
     *     the skip was unreachable in production; retired in favor of this
     *     already-wired accessor.
     *
     * Typed loosely (not `ServiceObject`) so this plugin keeps its zero
     * build-time dependency on objectql; a fixture that returns only what a
     * probe needs (e.g. `{ name }`) is still a valid implementation for
     * consumer (1) and simply contributes no fields to consumers (2)/(3).
     */
    getObject?(name: string): { fields?: Record<string, { type?: unknown } | undefined>; managedBy?: unknown } | undefined;
    /**
     * Optional record re-read (the ObjectQL engine's `findOne`). When present,
     * {@link RecordChangeTrigger} uses it to hydrate the seeded `record` with
     * the read-time computed fields the raw lifecycle-hook row never carries —
     * chiefly `formula` virtual fields, which are evaluated post-fetch on the
     * READ path, not stored on the row. Without this, a flow's start condition
     * and every `{record.<field>}` template that names a formula field resolve
     * empty (#3426). Signature mirrors `IDataEngine.findOne`; typed structurally
     * so this plugin keeps its zero build-time dependency on objectql.
     */
    findOne?(
        object: string,
        options: { where?: Record<string, unknown>; fields?: string[]; context?: unknown },
    ): Promise<Record<string, unknown> | null | undefined>;
    /**
     * [#28117] Optional schema-registry accessor (the ObjectQL engine's
     * `registry`, whose `isObjectPackageDisabled` is the question the data
     * plane's `OBJECT_PACKAGE_DISABLED` refusal asks). When present,
     * {@link RecordChangeTrigger} does not dispatch a flow for a write to an
     * object whose OWNING package is disabled. Typed structurally so this
     * plugin keeps its zero build-time dependency on objectql; an engine
     * without it dispatches as before. `getAllObjects` names the objects a
     * flow without an object may start on, for the roll-up half of the chain limit.
     */
    registry?: {
        isObjectPackageDisabled?(name: string): boolean;
        getAllObjects?(): readonly { readonly name: string }[];
    };
    /** Optional: the roll-ups `parent` holds (the ObjectQL engine's own index), read for the objects they sum up. */
    getOwnedSummaryDescriptors?(parent: string): readonly { readonly childObject: string }[];
    /** Optional: run `fn` around every engine operation, once per call and ahead of its hooks. */
    registerMiddleware?(fn: (op: EngineOperation, next: () => Promise<void>) => Promise<void>): void;
    /**
     * [#42804] Optional: run a flow once the write's unit of work has
     * committed, awaited by whoever opened that unit (the ObjectQL engine's
     * member of that name, `unit-detach.ts`). Typed structurally; an engine
     * without it runs the flow where the hook fires, inside the unit.
     */
    runAwaitedAfterOpenUnitsCommit?(body: () => Promise<void>, dispatch?: HookContext): Promise<void>;
}

/** What {@link RecordChangeTrigger} reads of an engine operation. */
interface EngineOperation {
    readonly object: string;
    readonly operation: string;
    readonly options?: unknown;
    readonly context?: { readonly skipTriggers?: boolean };
}

/** The operations that change no row. Every other one is asked about, so a verb added later is not missed. */
const READS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/**
 * Does `op` change stored rows, after which roll-ups are recomputed? A `purge`
 * does as the permanent delete of a record; as the removal of a recycle-bin
 * entry it changes no row a roll-up reads.
 */
function changesRows(op: EngineOperation): boolean {
    if (op.operation === 'purge') return (op.options as { permanent?: unknown } | undefined)?.permanent === true;
    return !READS.has(op.operation);
}

/** The `managedBy` buckets whose rows the platform writes and no user does (ADR-0103). */
const PLATFORM_WRITTEN: ReadonlySet<string> = new Set(['engine-owned', 'append-only']);

/**
 * The mark ObjectQL puts on the options of a roll-up recompute's own write
 * (`SUMMARY_RECOMPUTE_WRITE`), by its registered key: this package has no
 * build-time dependency on objectql.
 */
const SUMMARY_RECOMPUTE_WRITE: unique symbol = Symbol.for('objectstack.objectql.summaryRecomputeWrite') as never;

/** Minimal logger surface (matches core's `ctx.logger`). */
export interface TriggerLogger {
    info(msg: string, ...args: unknown[]): void;
    warn(msg: string, ...args: unknown[]): void;
    debug?(msg: string, ...args: unknown[]): void;
    /**
     * Execution failures log here when available (falling back to `warn`).
     * ERROR matters operationally: the CLI's boot-quiet window swallows
     * stdout (debug/info/warn) but stderr (error/fatal) always lands.
     */
    error?(msg: string, ...args: unknown[]): void;
}

/**
 * Make a record TOTAL over an object's DECLARED fields — a structural mirror
 * of `@objectstack/objectql`'s `materializeDeclaredFields`
 * (`packages/objectql/src/declared-fields.ts`), duplicated here for the same
 * reason {@link FlowTriggerBinding} / {@link FlowTrigger} above are: this
 * package stays free of a build-time dependency on objectql (`@objectstack/
 * objectql` is a devDependency only — tests wire the real engine, production
 * gets it structurally via {@link RecordChangeDataEngine}). SAME algorithm,
 * SAME contract as the canonical copy — this is not a second materialisation
 * pattern, it is the one #4953 (readonlyWhen, PR #6454) established, applied
 * at the one seam objectql itself cannot reach (a server package one hop
 * further out). See the canonical doc comment for the full rationale
 * (why `undefined` counts as absent, why scope is declared-fields-only, why
 * `has()` becomes uniformly true afterwards).
 *
 * Mutates `record` in place (matching the canonical copy's contract) and
 * returns it. Callers that must not mutate a shared object — this file's own
 * `ctx.previous`, observed by every OTHER binding sharing the same
 * HookContext — pass a copy in. ⚠️ A SHALLOW copy is enough for THIS function
 * (it only ever assigns top-level keys), and it is NOT enough for the object
 * that reaches a flow: see {@link decoupleFromEngineState} and commit 4f85e4d11.
 *
 * Exported (module-scope only — NOT re-exported from `index.ts`, so this
 * stays off the package's published API) so
 * `materialize-declared-fields-parity.test.ts` can run it head-to-head
 * against the canonical copy in `@objectstack/objectql`'s
 * `declared-fields.ts` and fail the moment the two disagree — a duplicated
 * algorithm with nothing checking it stays duplicated is exactly the
 * declared-vs-enforced gap this platform treats as a bug.
 */
export function materializeDeclaredFields(
    record: Record<string, unknown>,
    fields: Record<string, unknown> | undefined | null,
): Record<string, unknown> {
    if (!fields || typeof fields !== 'object') return record;
    for (const name of Object.keys(fields)) {
        if (record[name] === undefined) record[name] = null;
    }
    return record;
}

const TRIGGER_PREFIX = 'com.objectstack.trigger.record-change';

/** The `close` of each open save-notice channel, keyed by the channel itself. */
const saveNoticeClosers = new WeakMap<object, () => void>();

/**
 * The `saveNotice` member of a record-change run's context (#28251): the
 * triggering write's `ctx.notice` and the writer's locale, or nothing when the
 * dispatch bound no `ctx.notice` (a delete). Spread into the context, so an
 * absent channel is an absent key, never `undefined`.
 *
 * The channel is OPEN only while the hook handler awaits the run: the handler
 * closes it ({@link closeSaveNoticeChannel}) once the run returns, which is
 * when the write goes on to answer. A `set` after that — a leg an approval or
 * a wait resumed, while the suspended run is still held in memory — throws,
 * naming why, so the `save_notice` node refuses instead of handing a message
 * to an answer that was already sent. (A run restored from storage carries no
 * function at all, which the node refuses the same way.)
 */
export function saveNoticeChannelOf(
    notice: HookContext['notice'],
    locale: string | undefined,
): Pick<AutomationContext, 'saveNotice'> {
    if (typeof notice !== 'function') return {};
    let open = true;
    const channel = {
        set: (message: string) => {
            if (!open) {
                throw new Error(
                    'the write that started this run has already answered — a save notice can only be set while '
                        + 'the run is still inside that write, before any node suspended it (an approval or a wait). '
                        + 'Move the save_notice node ahead of the node that suspends the run.',
                );
            }
            notice(message);
        },
        ...(typeof locale === 'string' && locale.length > 0 ? { locale } : {}),
    };
    saveNoticeClosers.set(channel, () => {
        open = false;
    });
    return { saveNotice: channel };
}

/** Close the save-notice channel `context` carries, if it carries one this module opened. */
export function closeSaveNoticeChannel(context: AutomationContext): void {
    const channel = context.saveNotice;
    if (channel) saveNoticeClosers.get(channel)?.();
}

/**
 * Map a flow start node's `triggerType` (e.g. `record-after-update`) to the
 * ObjectQL `HookEvent`(s) it binds — `['afterUpdate']`, or for the
 * create-OR-update union `record-after-write` `['afterInsert', 'afterUpdate']`;
 * `[]` for any other token.
 *
 * [#35928] The grammar is the spec's `recordChangeTriggerHookEvents`, the one
 * reading the automation engine's record-update preview asks too, so what
 * this trigger binds and what the preview lists cannot disagree.
 */
export function triggerTypeToHookEvents(triggerType: string | undefined): string[] {
    return recordChangeTriggerHookEvents(triggerType);
}

/**
 * Back-compat single-event mapper for a `triggerType` token. Returns the ONE
 * hook event a single-lifecycle token binds, or `null` for an unknown token OR a
 * multi-event token (`record-*-write` maps to two events — use
 * {@link triggerTypeToHookEvents}, which the trigger itself calls).
 */
export function triggerTypeToHookEvent(triggerType: string | undefined): string | null {
    const events = triggerTypeToHookEvents(triggerType);
    return events.length === 1 ? events[0] : null;
}

/**
 * RecordChangeTrigger
 *
 * Bridges the automation engine's {@link FlowTrigger} extension point to
 * ObjectQL lifecycle hooks. For each flow the engine activates, it subscribes
 * to the matching hook event (filtered to the flow's target object) and, when
 * the hook fires, builds an {@link AutomationContext} from the new/old record
 * and invokes the engine-supplied callback (which runs the flow — the engine
 * owns the start-node condition gate, so we don't re-evaluate it here).
 *
 * Each flow's hooks are registered under a per-flow packageId so {@link stop}
 * can tear exactly that flow's subscription down via
 * `unregisterHooksByPackage`, without touching other flows or audit hooks.
 */
export class RecordChangeTrigger implements FlowTrigger {
    readonly type = 'record_change';

    private readonly engine: RecordChangeDataEngine;
    private readonly logger: TriggerLogger;
    /** flowName → packageId used for its hook(s), so stop() can unregister it. */
    private readonly bound = new Map<string, string>();
    /** flowName → binding of each flow an update starts, read by the one middleware {@link guardRollUp} registers. */
    private readonly rollUpGuards = new Map<string, FlowTriggerBinding>();
    private rollUpGuarded = false;
    /**
     * Per-write re-read cache for computed-field hydration (#3426 follow-up).
     * The engine passes ONE HookContext reference to every binding's handler for
     * a single write, so keying on it lets N flows bound to the same written
     * record share a SINGLE re-read instead of issuing N. A WeakMap, so a context
     * GC'd after its write drops the entry automatically — no manual eviction,
     * no unbounded growth.
     */
    private readonly hydrationCache = new WeakMap<object, Map<string, Promise<Record<string, unknown> | undefined>>>();
    /**
     * Objects whose definition {@link readObjectDefinition} already reported as
     * unresolved — the `error` is said once per object, not once per write.
     */
    private readonly unresolvedDefinitionLogged = new Set<string>();

    constructor(engine: RecordChangeDataEngine, logger: TriggerLogger) {
        this.engine = engine;
        this.logger = logger;
    }

    start(binding: FlowTriggerBinding, callback: (ctx: AutomationContext) => Promise<void>): void {
        // One token may bind more than one lifecycle event (`record-after-write`
        // → afterInsert + afterUpdate). Exactly one of a `write` flow's two hooks
        // fires per mutation (a write is an insert XOR an update), so this is not
        // a double-dispatch.
        const hookEvents = triggerTypeToHookEvents(binding.event);
        if (hookEvents.length === 0) {
            // Array-form triggerType (`['record-after-create', 'record-after-delete']`)
            // reaches here via the engine, which forwards the raw array in `config`
            // and a joined `event` string that maps to no hook. Multi-event arrays are
            // unsupported (#3457); give a targeted message steering to the supported
            // shapes rather than the generic unknown-token line (#3481).
            const rawTriggerType = (binding.config as { triggerType?: unknown } | undefined)?.triggerType;
            if (Array.isArray(rawTriggerType)) {
                this.logger.warn(
                    `[record-change] flow '${binding.flowName}' has an ARRAY trigger event ${JSON.stringify(rawTriggerType)} — ` +
                        `multi-event arrays are not supported, so the flow is NOT bound and will never fire. ` +
                        `For "created or updated" use a single 'record-after-write'; for any other combination author one flow per event — ` +
                        `multi-event arrays are deferred until two independent projects need a combination other than created-or-updated.`,
                );
            } else {
                this.logger.warn(
                    `[record-change] flow '${binding.flowName}' has unsupported trigger event '${binding.event ?? '(none)'}' — not bound`,
                );
            }
            return;
        }

        // Idempotent: drop any prior subscription for this flow before re-binding
        // (covers disable→enable cycles and hot reload).
        this.stop(binding.flowName);

        // Silent-miss guard (2026-07-17 third-party eval): a hook filtered to an
        // object name nobody writes never fires — and nothing anywhere says so.
        // When the engine can be probed, call the mismatch out at bind time.
        // Still bind (the object may be registered later by a metadata reload);
        // this is a diagnosis, not a refusal.
        if (binding.object && typeof this.engine.getObject === 'function') {
            let known: unknown;
            try {
                known = this.engine.getObject(binding.object);
            } catch {
                known = undefined;
            }
            if (!known) {
                this.logger.warn(
                    `[record-change] flow '${binding.flowName}' targets unknown object '${binding.object}' — the trigger is bound but will never fire. ` +
                        `Object names match exactly; check the flow start node's config.objectName against the object's registered name.`,
                );
            }
        }

        const packageId = `${TRIGGER_PREFIX}:${binding.flowName}`;

        // Error isolation: a flow failure must NEVER break the CRUD write
        // that triggered it. Log (loudly — ERROR reaches stderr, which
        // survives the CLI's boot-quiet stdout window) and swallow.
        const logFailure = (err: unknown): void => {
            const log = this.logger.error?.bind(this.logger) ?? this.logger.warn.bind(this.logger);
            log(
                `[record-change] flow '${binding.flowName}' execution failed: ${(err as Error)?.message ?? String(err)}`,
            );
        };

        const handler = async (ctx: HookContext): Promise<void> => {
            try {
                if (this.startsNoRun(binding, ctx)) return;
                const automationCtx = await this.buildContext(binding, ctx);
                const run = async (): Promise<void> => {
                    try {
                        await callback(automationCtx);
                    } catch (err) {
                        logFailure(err);
                    } finally {
                        // [#28251] The write answers once this run returns, so
                        // a notice set after this point (a resumed leg) refuses.
                        closeSaveNoticeChannel(automationCtx);
                    }
                };
                // [#42804, ADR-0077] The flow is no part of the triggering
                // write's transaction. An after-event flow runs once the unit
                // the write is in commits, never when it rolls back, and the
                // write still answers only when the run has returned. Run
                // inside the unit, it held the unit's connection for as long
                // as an outside call took (on SQLite the only one), and a
                // statement of it that failed on PostgreSQL aborted the write.
                // The roots above are read at the dispatch, as they were. A
                // before-event flow must run before the row is stored.
                if (ctx.event?.startsWith('after') && typeof this.engine.runAwaitedAfterOpenUnitsCommit === 'function') {
                    // [#46621] `ctx` places the run: of one bulk write's rows, the next
                    // flow goes on while this one waits for an outside service.
                    await this.engine.runAwaitedAfterOpenUnitsCommit(run, ctx);
                } else {
                    await run();
                }
            } catch (err) {
                logFailure(err);
            }
        };

        // The write that would start a run past the chain limit is refused here,
        // ahead of every other before-save hook, so nothing is stored that the
        // flow should have run for. Unlike `handler`, what this throws stops the write.
        if (binding.refuseWrite) {
            const guard = (ctx: HookContext): void => {
                if (this.startsNoRun(binding, ctx)) return;
                if (this.standsAtLimit(binding.object ?? ctx.object, ctx.input?.options)) return;
                this.assertMayStart(binding);
            };
            for (const beforeEvent of new Set(hookEvents.map((event) => event.replace(/^after/, 'before')))) {
                this.engine.registerHook(beforeEvent, guard, {
                    object: binding.object,
                    priority: Number.MIN_SAFE_INTEGER,
                    packageId,
                    accessReads: CHANGES_NO_ACCESS,
                });
            }
            if (hookEvents.some((event) => event.endsWith('Update'))) this.guardRollUp(binding);
        }

        // Bind every mapped hook event under the SAME packageId so stop()'s single
        // unregisterHooksByPackage tears all of them down together.
        const awaitsCommit = typeof this.engine.runAwaitedAfterOpenUnitsCommit === 'function';
        for (const hookEvent of hookEvents) {
            this.engine.registerHook(hookEvent, handler, {
                object: binding.object,
                packageId,
                // [#44353] An after-event flow runs once the unit has committed, so
                // it changes no access inside it. A before-event flow says nothing:
                // it may set any field of the row.
                ...(awaitsCommit && hookEvent.startsWith('after') ? { accessReads: CHANGES_NO_ACCESS } : {}),
            });
        }
        this.bound.set(binding.flowName, packageId);
        this.logger.info(
            `[record-change] bound flow '${binding.flowName}' → ${hookEvents.join(' + ')}${binding.object ? ` on '${binding.object}'` : ''}`,
        );
    }

    /** Is `ctx`'s write one that starts no run of the bound flow, whatever its record holds? */
    private startsNoRun(binding: FlowTriggerBinding, ctx: HookContext): boolean {
        // Seed/bulk suppression: writes made with `context.skipTriggers`
        // (notably package metadata SEED replay) must NOT fire
        // record-change automation — seed rows are pre-existing end-state
        // data, not user events. Firing "on create/update" flows for them
        // is semantically wrong and was the vector for the 2026-07-06
        // self-trigger loop that wedged first-boot. Lifecycle hooks still
        // ran (they are separate); only the flow dispatch is skipped here.
        if ((ctx.session as { skipTriggers?: boolean } | undefined)?.skipTriggers) {
            return true;
        }
        // [ADR-0019 amendment R4 ▲5, #40399] An approval's restore of
        // its record starts no run of that approval's OWN flow, the
        // flow the triggering save started: put back to a value its
        // start condition meets again, the record would open a new
        // approval. Only that flow: every other flow bound here sees
        // an ordinary update. The mark is read off the write's
        // provenance, which the engine surfaces from the approvals
        // plugin's system context alone.
        const ownFlowOfRestore = ctx.provenance?.approvalRestoreFlowName;
        if (ownFlowOfRestore !== undefined && ownFlowOfRestore === binding.flowName) {
            return true;
        }
        // [#28117] A disabled package's object: "disabled" has one
        // meaning (hidden + refused on the data plane + data kept), and
        // a write that reaches the engine in-process (an app hook's
        // `ctx.api.object(...)`, another flow, a service) still fires the
        // object's lifecycle hooks. The write itself is untouched, so the
        // data is kept; only the flow dispatch is withheld, asked per
        // write, so an enable resumes it with nothing to re-bind.
        const written = binding.object ?? ctx.object;
        if (written && this.engine.registry?.isObjectPackageDisabled?.(written) === true) {
            return true;
        }
        return false;
    }

    /** Refuse the write in progress when the run of the bound flow it starts would be past the chain limit. */
    private assertMayStart(binding: FlowTriggerBinding): void {
        const reason = binding.refuseWrite?.();
        if (reason === undefined) return;
        this.logger.warn(`[record-change] write refused: ${reason}`);
        throw new Error(reason);
    }

    /**
     * Does a write on `object` stand although the run it starts is refused? Two do:
     *
     *  - one on a table the platform writes itself ({@link PLATFORM_WRITTEN}):
     *    a run's history, an audit row or a delivery's status must not be lost
     *    because a flow watches the table;
     *  - the roll-up of a parent. The child that caused it is stored by then,
     *    so refusing it would only leave the parent's total wrong. The child's
     *    own write is the one refused, by {@link guardRollUp}.
     */
    private standsAtLimit(object: string | undefined, options: unknown): boolean {
        if ((options as Record<symbol, unknown> | undefined)?.[SUMMARY_RECOMPUTE_WRITE] === true) return true;
        const managedBy = object ? this.engine.getObject?.(object)?.managedBy : undefined;
        return typeof managedBy === 'string' && PLATFORM_WRITTEN.has(managedBy);
    }

    /**
     * Ask before each write of an object that `binding`'s object sums up, too:
     * the roll-up updates the parent, and that update starts the flow.
     *
     * One middleware serves every such flow. It is a middleware and not a hook
     * on each child object, because a hook would turn a bulk write of children
     * into a per-row dispatch, with that dispatch's ceiling. The child objects
     * are read per write, so a roll-up published later is seen. It is asked by
     * object, so a write that changes no summed field is refused as well.
     */
    private guardRollUp(binding: FlowTriggerBinding): void {
        this.rollUpGuards.set(binding.flowName, binding);
        if (this.rollUpGuarded || !this.engine.registerMiddleware) return;
        this.rollUpGuarded = true;
        this.engine.registerMiddleware(async (op, next) => {
            if (changesRows(op)) this.assertRollUpsMayStart(op);
            await next();
        });
    }

    private assertRollUpsMayStart(op: EngineOperation): void {
        if (op.context?.skipTriggers) return;
        // A restore also brings back the rows deleted with the record, and the
        // operation does not say of which objects, so any roll-up may move.
        const child = op.operation === 'restore' ? undefined : op.object;
        for (const binding of this.rollUpGuards.values()) {
            // First, because below the limit it is the only thing read.
            if (binding.refuseWrite?.() === undefined) continue;
            if (!this.sumsUp(binding.object, child) || this.standsAtLimit(op.object, op.options)) continue;
            if (binding.object && this.engine.registry?.isObjectPackageDisabled?.(binding.object) === true) continue;
            this.assertMayStart(binding);
        }
    }

    /**
     * Is a roll-up of `parent` recomputed after a write of `child`, directly or
     * through the objects between them? Without a `parent` (a flow that names
     * no object, so any update starts it): is one of any object's? Without a
     * `child`: is there any roll-up?
     */
    private sumsUp(parent: string | undefined, child: string | undefined): boolean {
        const seen = new Set<string>();
        const queue = parent ? [parent] : (this.engine.registry?.getAllObjects?.() ?? []).map((object) => object.name);
        for (let object = queue.pop(); object !== undefined; object = queue.pop()) {
            if (seen.has(object)) continue;
            seen.add(object);
            for (const { childObject } of this.engine.getOwnedSummaryDescriptors?.(object) ?? []) {
                if (child === undefined || childObject === child) return true;
                queue.push(childObject);
            }
        }
        return false;
    }

    stop(flowName: string): void {
        this.rollUpGuards.delete(flowName);
        const packageId = this.bound.get(flowName);
        if (!packageId) return;
        try {
            this.engine.unregisterHooksByPackage?.(packageId);
        } catch (err) {
            this.logger.warn(
                `[record-change] failed to unbind flow '${flowName}': ${(err as Error)?.message ?? String(err)}`,
            );
        }
        this.bound.delete(flowName);
        this.logger.debug?.(`[record-change] unbound flow '${flowName}'`);
    }

    /**
     * [ADR-0165 D1] The `record` and `previous` roots a record-change flow's
     * start condition reads for this write — built by {@link buildContext},
     * so an agent trigger's `condition` reads the same snapshot, hydrated,
     * total over the declared fields and masked, with the same meaning. The
     * save-notice channel the build opens is closed at once: nothing that
     * reads these roots answers the write. `subject` names the reader in the
     * one log line an unresolved object definition earns.
     */
    async conditionRoots(
        object: string,
        ctx: HookContext,
        subject: string,
    ): Promise<{ record: Record<string, unknown>; previous: Record<string, unknown> | null }> {
        const built = await this.buildContext({ flowName: subject, object }, ctx);
        closeSaveNoticeChannel(built);
        return {
            record: (built.record ?? {}) as Record<string, unknown>,
            previous: (built.previous ?? null) as Record<string, unknown> | null,
        };
    }

    /**
     * Build the flow execution context from an ObjectQL hook context. The new
     * record is the row the write stored (after-hooks) or falls back to the
     * mutation input payload, layered over the prior row; the old record is the
     * pre-image the engine binds ahead of every dispatch. Both are read through
     * `storedHookRow`: on an after-hook they are the row as stored and the row
     * before the write, whatever an app's hook did to `ctx.result` or
     * `ctx.previous`, and on a before-hook the context's own members.
     *
     * Async because the seeded `record` is hydrated with read-time computed
     * fields (see {@link hydrateComputedFields}) via a data-engine re-read,
     * AND — since #4953 (services half) — made total over the object's
     * declared fields (see the `materializeDeclaredFields` call below).
     *
     * ⭐ Both roots it returns are a SNAPSHOT and are DECOUPLED from the
     * engine's own state (commit 4f85e4d11): a flow can mutate them however it likes and
     * reach nothing outside its own run. Until commit 4f85e4d11 that was true only of the
     * TOP LEVEL — every overlay here is a shallow spread, so each nested value
     * was still the engine's own object, and `inputData` is the batch payload
     * ADR-0058 Addendum II D3 shares across every row of a `multi: true` write.
     * The reading "buildContext materialises a NEW record object by overlay, so
     * a flow cannot reach `ctx.input.data`" was therefore true of the object and
     * FALSE of its contents; #15356 measured a `script` node's registered
     * function reaching the payload through a nested in-place mutation, and the
     * `decoupleFromEngineState` call below is what makes the sentence true as
     * stated. A flow that needs to WRITE uses the `update_record` node.
     */
    private async buildContext(binding: FlowTriggerBinding, ctx: HookContext): Promise<AutomationContext> {
        // objectql lifecycle hooks carry the written row under `input.data` (insert /
        // update payload); `id` is on update. `data` is the ONLY spelling any engine
        // path produces — measured and pinned by objectql's
        // `hook-input-shape-contract.test.ts` ("insert carries `data` — never `doc`",
        // #5273). A `doc` alias limb used to sit below this read for a producer that
        // never existed; removed in #5671 rather than left as a second de-facto
        // contract (PD #12). before/afterDelete carry no payload at all and fall
        // through to `previous` below.
        const input = (ctx.input ?? {}) as { data?: Record<string, unknown>; id?: unknown };
        const stored = storedHookRow(ctx);
        const after = stored.result as Record<string, unknown> | undefined;
        // `ctx.previous` is the ONE key the pre-image arrives under, and the ENGINE
        // is its single producer: it binds `previous` before dispatching the hook on
        // every write shape — by-id update (`engine.ts:7010`, immediately ahead of
        // the `beforeUpdate` dispatch at `:7012`), by-id delete (`bindPreImage`,
        // `engine.ts:7869`, called at `:7897` ahead of the `beforeDelete` dispatch at
        // `:7899`), and each per-row context of a predicate write (`engine.ts:1746`
        // after-phase / `:1825` before-phase) — #5272 / #5574 / #5846.
        //
        // A `ctx.__previous` stash limb used to sit below this read, for the
        // side-channel `plugin-audit`'s `captureBefore` wrote. #6656 retired
        // `captureBefore`, which left the stash with ZERO producers, so the limb was
        // removed here (#6978) instead of being kept "for safety" — ADR-0049
        // enforce-or-remove, and PD #12: an undeclared side-channel key is exactly
        // the second de-facto contract a consumer-side `??` fossilizes. A future
        // producer of `__previous` is therefore ignored by design; the way to hand
        // this consumer a pre-image is to bind the declared `ctx.previous`.
        const previous = stored.previous as Record<string, unknown> | undefined;
        const priorBase = previous && typeof previous === 'object' ? previous : undefined;

        const object = binding.object ?? ctx.object;

        // A delete has no payload: what is there is an app hook's own, not the record's.
        const carriesPayload = !ctx.event?.endsWith('Delete') && input.data && typeof input.data === 'object';
        const inputData = carriesPayload ? input.data : undefined;
        // #4953 (services half) — the prior row is now the BASE layer, not just
        // the before-hook fallback: a field this write's payload/after-row
        // doesn't mention still needs its REAL persisted value (from `previous`)
        // rather than going missing, or #1871/#4649's `materializeDeclaredFields`
        // below would default it to `null` and FABRICATE a value that
        // contradicts the stored row (`declared-fields.ts`'s own warning) —
        // wrong for a field that simply was not touched by this write. `after`
        // (this write's own post-write echo) is trusted last / most, `previous`
        // least, matching `readonlyWhenBindings`' `{ ...previous, ...data }`
        // shape in `rule-validator.ts` (#6454).
        const record: Record<string, unknown> =
            after && typeof after === 'object'
                ? // #1872 — overlay the after-row on the input payload so fields the
                  // driver did not echo back (notably `multiple: true` lookups,
                  // stored as an array column) stay visible to the flow's start
                  // condition and `{record.<field>}` interpolation. The after-row
                  // wins for every field it DOES return (id, DB-computed values).
                  { ...(priorBase ?? {}), ...(inputData ?? {}), ...after }
                : { ...(priorBase ?? {}), ...(inputData ?? {}) };
        // An app's after-hook may have put another `id` into `ctx.input.data`.
        if (ctx.event?.startsWith('after') && priorBase?.id != null) record.id = priorBase.id;

        const session = (ctx.session ?? {}) as { userId?: string; organizationId?: string; locale?: string };

        // Hydrate read-time computed fields (formula virtuals) onto the seeded
        // record so the flow's start condition and every `{record.<field>}`
        // template resolve them — the raw hook row never carries them (#3426).
        // Runs BEFORE materialization below: hydration only fills keys `record`
        // LACKS (`{...full, ...record}`, record wins), so a field materialized
        // to `null` first would shadow the real value hydration's re-read could
        // have supplied.
        const hydrated = await this.hydrateComputedFields(object, ctx.event, record, ctx);

        // #4953 (services half) — make BOTH CEL roots (`record` AND `previous`)
        // TOTAL over the object's DECLARED fields, exactly as the server's other
        // materialised seams already are (`materializeDeclaredFields`,
        // `packages/objectql/src/declared-fields.ts`; `rule-validator.ts`
        // `readonlyWhenBindings`, PR #6454). Without this, `record.x != null` /
        // `previous.x != null` in a flow's start condition, edge condition, or a
        // `{record.x}` template fault with `No such key: x` whenever the driver
        // didn't echo `x` back — while `has(record.x)` silently answers `false`
        // for the exact same reason, which reads as "the field genuinely has no
        // value" when the truth is "this evaluation point never got told".
        //
        // Only once the record's persisted state is actually IN HAND — same
        // `groundTruth` gate `evaluateValidationRules` uses. On insert there is
        // nothing to know yet (absence genuinely means "no value"): every
        // insert-type event materializes unconditionally. On update/delete it is
        // knowable only once the prior row was fetched (`ctx.previous`, `#7867`
        // makes that unconditional for by-id writes) — defaulting a
        // still-missing field to `null` without that would not materialise an
        // absent value, it would FABRICATE one that contradicts the stored row,
        // so a write whose prior row genuinely could not be read is left as-is
        // and the rare unevaluable predicate fails closed (a fault), same policy
        // as the validation seam.
        const isInsertEvent = ctx.event === 'beforeInsert' || ctx.event === 'afterInsert';
        const groundTruth = isInsertEvent || priorBase !== undefined;
        const fields = groundTruth ? this.engine.getObject?.(object)?.fields : undefined;
        if (fields) materializeDeclaredFields(hydrated, fields);
        // COPIED before materialising, never mutated in place: on a before-hook
        // `previous` is the engine's shared `ctx.previous` — the SAME HookContext reference
        // is handed to every OTHER flow binding on this write (see the class doc
        // on `hydrationCache`), so writing into it would leak materialised
        // `null`s into bindings that haven't run yet. Same rule
        // `readonlyWhenBindings` follows for the identical reason. This spread
        // guards the KEY SET only; the `decoupleFromEngineState` call below is
        // what makes the no-write-through rule hold for nested values too.
        const materializedPrevious =
            priorBase && fields ? materializeDeclaredFields({ ...priorBase }, fields) : previous;

        // Commit 4f85e4d11 — DECOUPLE the flow-facing roots from the engine's own objects.
        // Every overlay above is a SHALLOW spread, so until this point each
        // nested value in `record` is still the engine's: `inputData` is
        // `ctx.input.data`, which ADR-0058 Addendum II D3 shares across every
        // per-row context of a `multi: true` write AS the SET clause of the one
        // `driver.updateMany`. A flow function mutating a nested value in place
        // therefore wrote the batch payload while assigning no key at all —
        // invisible to #14099's key-set refusal, and landing every dispatch's
        // contribution on every matched row (measured, #15356 S5; pinned in
        // `before-update-flow-payload-reach.test.ts`). ⛔ Not a widening of
        // #14099: that refusal is untouched, and this closes the ALIASING the
        // refusal was never instrumented to see. A flow that needs to write the
        // record uses the `update_record` node, which issues its own by-id write
        // (S6). ONE `seen` map for both roots, so substructure the two shared
        // with EACH OTHER stays shared inside the flow's own context — the copy
        // changes what a flow can reach outward, not what it observes inward.
        // See `decouple-flow-record.ts` for why a copy and not a freeze.
        const isolation = new WeakMap<object, unknown>();
        const isolatedRecord = decoupleFromEngineState(hydrated, isolation);
        const isolatedPrevious = decoupleFromEngineState(materializedPrevious, isolation);

        // ADR-0100 — the flow's trigger record is served on the GENERIC read
        // path's terms: a credential-class field (`secret`, and `password`
        // outside the exempt `managedBy` buckets) carries `SECRET_MASK` (or
        // `null` when unset) and an `internal: true` field is omitted. The
        // engine's own write result keeps the stored row whole for privileged
        // in-process callers, so this consumer — the one that hands the row to
        // flow authoring — is where the mask belongs, through THE one helper
        // every other external mouth uses (no second statement of the rule).
        // Everything downstream inherits it: the variables map (`record`,
        // `$record`, `previous`), a paused run's persisted state and its read
        // doors, and the run a resume rehydrates, in-process or after a
        // restart. A flow that needs a credential reads it through a
        // privileged binder, never off the trigger record.
        //
        // Applied LAST — after hydration, materialisation and the decoupling
        // copy — so no later layer re-introduces a clear value, and IN PLACE on
        // the decoupled copies only, so the engine's `ctx.result` /
        // `ctx.previous` (shared with every other binding and hook on this
        // write) are never touched. The definition is read here regardless of
        // `groundTruth`: materialisation needs persisted state, the mask does
        // not. No definition ⇒ nothing to mask, and nothing upstream refuses
        // that case: the bind-time existence probe in `start()` only WARNS and
        // still binds, so a write to an object whose definition cannot be
        // resolved here still dispatches. `readObjectDefinition` says so once
        // per object at `error` — the flow then receives the record unmasked.
        const definition = object ? this.readObjectDefinition(object, binding.flowName) : undefined;
        omitInternalFieldsFromWriteResponse(definition, isolatedRecord);
        omitInternalFieldsFromWriteResponse(definition, isolatedPrevious);

        return carryAdmittedSession(ctx.session, {
            record: isolatedRecord,
            previous: isolatedPrevious,
            object,
            event: binding.event,
            userId: session.userId,
            // Forward the writer's identity so a `runAs:'user'` flow enforces RLS
            // exactly as the user who made the change (#1888). We forward the
            // `userId` (+ the active org as `tenantId`) ONLY: the ObjectQL hook
            // session does NOT carry the writer's positions / permission sets, so
            // the automation engine resolves the triggering user's FULL grants
            // from this `userId` at run setup (#3356). Forwarding a half-populated
            // `positions` here (empty in practice, and never `permissions`) was the
            // hollow-credential bug #3356 fixed — an incomplete, misleading
            // duplicate of what the engine now resolves authoritatively. The
            // engine elevates only for `runAs:'system'`. The hook session exposes
            // the active org as `organizationId` (the deprecated `session.tenantId`
            // alias was removed in v16, #3290); it feeds the automation context's
            // driver-layer `tenantId` field unchanged.
            ...(session.organizationId ? { tenantId: session.organizationId } : {}),
            // [ADR-0095 D1] A write of a decided segment of a run that began for
            // no caller starts this run for no caller too. The writer (the
            // decider) stays its user and its trigger user for every reader of
            // that (an approval's submitter, the run-state reader, the run
            // history), as on any run a write starts; the caller-less fact rides
            // its own key, which only the organization wall reads, so a system
            // run is not judged by — nor scoped to — the writer's organizations.
            ...(runCallerOf(ctx.session) === null ? { beganForNoCaller: true } : {}),
            // [ADR-0138] A write the guest principal made (a public form
            // submission, a write through an anonymous door), or a write of a
            // decided segment of a run a guest's write began, starts a run that
            // began for the guest, beside the guest's own organization facts:
            // the run's elevated steps are judged at the organization wall the
            // guest's elevated hook under the same write meets. See
            // `guestOriginOf`.
            ...guestOriginOf(ctx, session.organizationId),
            // Whose values started the run, off the write's own envelope: a
            // step that makes a record of a value of this run asks whether they
            // may read it (`value-suppliers.ts`, `@objectstack/core`).
            [STARTED_BY_KEY]: suppliersOf(ctx),
            // No system-start mark (`AutomationContext.startedBySystem`) here,
            // whatever wrote the record: a record-change run that names no
            // user starts no gated or elevated child from a `subflow` or `map`
            // step. `isSystem` on a write means elevated data access, and an
            // elevated write may spread any caller's context, so no reading of
            // the write's session names the system as the run's starter.

            // The administrator at the keyboard when the triggering write came
            // from an impersonation session, read off the write's PROVENANCE
            // (never its session: the session is the impersonated user's), so
            // the run's own writes name them too. Attribution only — the run
            // still resolves `userId`'s grants, and no gate reads it.
            ...impersonatedByOf(ctx),
            // [ADR-0165 D6] The agent chain the triggering write descended
            // from, copied unchanged off the write's provenance: the run
            // persists it through a pause, hands it to its children and
            // carries it on every data operation, so an agent its writes
            // start is bounded by the chain, not started afresh.
            ...agentChainOf(ctx),
            // [#28251] The write this run was dispatched inside, for its
            // `save_notice` nodes: the hook face of the write's own listener
            // (`ctx.notice`, bound by the engine on every insert / update
            // dispatch), never a second channel, plus the writer's locale the
            // node renders its translated template in. Handed on only where
            // the engine bound it — a delete dispatch carries none.
            ...saveNoticeChannelOf(ctx.notice, session.locale),
            // Expose the record as params too, so flows with named `isInput`
            // variables matching record fields get them seeded. Deliberately the
            // SAME object as `record` (unchanged by commit 4f85e4d11 — `params` was never a
            // second snapshot, and making it one here would be an observable
            // change on top of the aliasing fix).
            params: isolatedRecord,
            // The session that admitted the writer is carried beside these, for the
            // hooks of the run's own writes (`admitted-session.ts`, `@objectstack/core`).
        });
    }

    /**
     * The trigger object's registered definition, through the engine's
     * optional `getObject` accessor — `undefined` when the accessor is absent,
     * answers nothing, or throws. Read for the ADR-0100 mask in
     * {@link buildContext}.
     *
     * An unresolved definition does NOT stop the dispatch (behaviour is
     * unchanged: the flow still runs), but it means the mask cannot be
     * applied, so it is logged at `error` — once per object for this trigger,
     * not once per write — naming the object, the consequence and the fix.
     */
    private readObjectDefinition(object: string, flowName: string): unknown {
        const getObj = this.engine.getObject;
        let definition: unknown;
        let reason: string;
        if (typeof getObj !== 'function') {
            reason = 'the data engine exposes no getObject accessor';
        } else {
            try {
                definition = getObj.call(this.engine, object) ?? undefined;
                reason = 'getObject returned no definition';
            } catch (err) {
                reason = `getObject threw: ${(err as Error)?.message ?? String(err)}`;
            }
        }
        if (definition === undefined && !this.unresolvedDefinitionLogged.has(object)) {
            this.unresolvedDefinitionLogged.add(object);
            const log = this.logger.error?.bind(this.logger) ?? this.logger.warn.bind(this.logger);
            log(
                `[record-change] object '${object}' definition could not be resolved (${reason}) — flow '${flowName}' still runs, ` +
                    `but its trigger record and previous values are NOT masked: credential-class fields and internal fields reach the flow, ` +
                    `its variables and any persisted run state as stored, and nothing else will look wrong. ` +
                    `Fix: register the object with the data engine under this exact name so getObject resolves it.`,
            );
        }
        return definition;
    }

    /**
     * Re-read the just-written record through the data engine so the seeded
     * `record` carries the SAME read-time computed fields the data API returns —
     * chiefly `formula` virtual fields, which lifecycle-hook rows never include
     * because they are evaluated on the READ path, not stored on the row
     * (#3426). Without this, `{record.full_name}` (a formula) in a notify
     * template, or a start condition referencing one, silently renders blank.
     *
     * Deliberately conservative:
     *  - Runs only for `afterInsert` / `afterUpdate`, where the row exists in
     *    its post-write state. `before*` rows are not yet persisted and
     *    `afterDelete` rows are gone; both keep the raw hook record untouched.
     *  - Reads as an elevated SYSTEM principal so it can only ADD computed
     *    fields, never let RLS/FLS on the re-read shrink the snapshot the flow
     *    was already going to see from the raw (unmasked) write-path row.
     *  - Raw hook fields WIN over the re-read on merge, preserving trigger-time
     *    scalar values and the #1872 multi-lookup input overlay; the re-read
     *    only fills in keys the raw row lacks (the formula virtuals).
     *  - Lookup TRAVERSAL (`{record.account.name}`) is intentionally NOT
     *    hydrated: a default data-API read does not expand relations either, and
     *    expanding would turn `record.account` from its scalar FK id into an
     *    object, breaking templates/conditions that use the bare id (e.g.
     *    #1872's `{record.target_channels.0}`). Tracked separately on #3426.
     *
     * Two guards keep the re-read off the hot path (#3426 follow-up):
     *  - Schema gate: skip entirely when the object declares no `formula` field —
     *    the only thing the re-read adds. Most objects have none. Uses the
     *    engine's `getObject` accessor (the same one {@link buildContext}'s
     *    materialization step uses, #8482); when unsure, re-reads (see
     *    {@link objectHasFormulaField}).
     *  - Per-write memoization: N flows bound to the same written record share
     *    one re-read, keyed on the shared HookContext (see {@link hydrationCache}
     *    and {@link readFullRecordOnce}).
     *
     * Any failure (no read surface, no id, a throw, an empty read) falls back to
     * the raw record — hydration must never break the flow it feeds.
     */
    private async hydrateComputedFields(
        object: string | undefined,
        hookEvent: string | undefined,
        record: Record<string, unknown>,
        hookCtx?: HookContext,
    ): Promise<Record<string, unknown>> {
        if (typeof this.engine.findOne !== 'function') return record;
        if (hookEvent !== 'afterInsert' && hookEvent !== 'afterUpdate') return record;
        if (!object) return record;
        const id = (record as { id?: unknown }).id;
        if (id == null || id === '') return record;

        // Schema gate: the re-read exists ONLY to add read-time `formula`
        // virtuals. When the object positively declares none it can add nothing
        // the raw hook row lacks, so skip the query. Most objects have no formula
        // field, so this removes the re-read from the common write path.
        if (!this.objectHasFormulaField(object)) return record;

        const full = await this.readFullRecordOnce(object, id, hookCtx);
        if (full) {
            // Raw hook fields win; the re-read only contributes keys the raw
            // row lacks (the formula virtuals + any other read-time field).
            return { ...full, ...record };
        }
        return record;
    }

    /**
     * True unless the engine can POSITIVELY confirm `object` declares no
     * read-time `formula` field — the only thing {@link hydrateComputedFields}'s
     * re-read adds. Uses the engine's synchronous optional `getObject` — the
     * SAME accessor {@link buildContext}'s materialization step already reads
     * (#8482; previously this gated on a separate `getObjectConfig` member the
     * concrete ObjectQL engine never implemented, so on the real engine this
     * always fell through to the `true` fallback below and the re-read ran
     * unconditionally on every afterInsert/afterUpdate dispatch). When
     * `getObject` is absent, returns nothing usable, or throws, returns `true`
     * so hydration still runs (correctness over the optimization). Not cached:
     * `getObject` is an in-memory lookup, and skipping a cache avoids a stale
     * answer if an object's schema is hot-registered with a formula field
     * after first use.
     */
    private objectHasFormulaField(object: string): boolean {
        const getObj = this.engine.getObject;
        if (typeof getObj !== 'function') return true;
        try {
            const cfg = getObj.call(this.engine, object);
            const fields = cfg?.fields;
            if (!fields || typeof fields !== 'object') return true;
            for (const f of Object.values(fields)) {
                if (f && typeof f === 'object' && (f as { type?: unknown }).type === 'formula') return true;
            }
            return false;
        } catch {
            return true;
        }
    }

    /**
     * Re-read the just-written record as an elevated system principal, memoized
     * per write. Keying the cache on the shared HookContext means N flow bindings
     * on the same written record issue ONE query, not N. Any failure resolves to
     * `undefined` (the caller falls back to the raw record) — hydration must
     * never break its flow. Without a HookContext key it reads directly.
     */
    private async readFullRecordOnce(
        object: string,
        id: unknown,
        hookCtx?: HookContext,
    ): Promise<Record<string, unknown> | undefined> {
        const run = async (): Promise<Record<string, unknown> | undefined> => {
            const findOne = this.engine.findOne;
            if (typeof findOne !== 'function') return undefined;
            try {
                const full = await findOne.call(this.engine, object, {
                    where: { id },
                    // Elevated read: adds computed fields without RLS/FLS masking
                    // the ones the raw row already carried.
                    context: { isSystem: true, positions: [], permissions: [] },
                });
                return full && typeof full === 'object' ? (full as Record<string, unknown>) : undefined;
            } catch (err) {
                this.logger.debug?.(
                    `[record-change] computed-field hydration skipped for '${object}': ${(err as Error)?.message ?? String(err)}`,
                );
                return undefined;
            }
        };

        if (!hookCtx) return run();
        const ctxKey = hookCtx as unknown as object;
        let perWrite = this.hydrationCache.get(ctxKey);
        if (!perWrite) {
            perWrite = new Map();
            this.hydrationCache.set(ctxKey, perWrite);
        }
        const cacheKey = `${object}:${String(id)}`;
        const existing = perWrite.get(cacheKey);
        if (existing) return existing;
        const pending = run();
        perWrite.set(cacheKey, pending);
        return pending;
    }
}

/** The caller facts a write's guest origin is read from: its hook session, or its own execution context. */
interface GuestOriginCaller {
  userId?: unknown;
  principalKind?: unknown;
  tenantId?: unknown;
  accessible_org_ids?: unknown;
}

/**
 * [ADR-0138] The guest origin of the write that fired a run: `beganForGuest`
 * with the guest's own organization facts when that write's caller is the
 * guest principal, and nothing otherwise.
 *
 * Read off both faces of the write's caller, because one of them can be
 * absent by contract: the hook session (`session.principalKind`, copied from
 * the write's execution context once a session exists) and the execution
 * context itself, which every engine hook context hands on as its `api`'s
 * context. A public form submission's own write carries the guest kind and
 * nothing a session is built from, so the engine builds it no session (a kind
 * alone never turns "no caller" into one); its execution context still names
 * the guest. Either face naming the guest, with no user on either, is a guest
 * write, and the run it fires is judged at the guest's organization boundary:
 * the rule names who the run began for, not which face said so.
 *
 * The organization facts are the guest's as its execution context carries
 * them: its organization (`tenantId`, which the hook session already forwards
 * as `organizationId` where one exists) and its membership set. They are the
 * facts the organization wall reads for the guest's elevated hook under the
 * same write, so the run is judged as that hook is.
 *
 * Server-set: no request body, query or stored row spells a principal kind on
 * an execution context, which the doors assemble. Kept with the run's context
 * through a pause, and through a decision that moves the run to a decider.
 *
 * A write of a decided segment of a run that began for the guest names its
 * decider as its user and carries the run-caller mark naming the guest
 * (`runCallerOf`, `@objectstack/core`): the run it starts began for the guest
 * as well, with the guest's organization facts the mark carries.
 */
function guestOriginOf(
  ctx: HookContext,
  sessionOrganizationId: string | undefined,
): {
  beganForGuest?: true;
  tenantId?: string;
  accessible_org_ids?: string[];
  guestOrganization?: { tenantId?: string; accessible_org_ids?: string[] };
} {
  // A write of a decided segment of a run a guest's write began: its user is
  // the segment's attribution user (the decider), and the run-caller mark on
  // its hook session names the guest, with the guest's organization facts.
  // The run it starts began for that guest, and keeps those facts under their
  // own key, so the writer's organizations never stand in for them.
  const runCaller = runCallerOf(ctx.session);
  if (isRunCallerGuest(runCaller)) {
    return {
      beganForGuest: true,
      guestOrganization: {
        ...(runCaller.tenantId !== undefined ? { tenantId: runCaller.tenantId } : {}),
        ...(runCaller.accessible_org_ids !== undefined ? { accessible_org_ids: [...runCaller.accessible_org_ids] } : {}),
      },
    };
  }
  const session = ctx.session as GuestOriginCaller | undefined;
  const envelope = (ctx.api as { executionContext?: unknown } | undefined)?.executionContext as GuestOriginCaller | undefined;
  const namesUser = (c: GuestOriginCaller | undefined) => typeof c?.userId === 'string' && c.userId !== '';
  if (namesUser(session) || namesUser(envelope)) return {};
  if (session?.principalKind !== 'guest' && envelope?.principalKind !== 'guest') return {};
  const tenantId = typeof envelope?.tenantId === 'string' && envelope.tenantId !== '' ? envelope.tenantId : undefined;
  const orgIds = envelope?.accessible_org_ids;
  return {
    beganForGuest: true,
    // The session's organization is forwarded as the run's `tenantId` above;
    // a guest write with no session carries its organization here.
    ...(!sessionOrganizationId && tenantId ? { tenantId } : {}),
    ...(Array.isArray(orgIds) && orgIds.every((id) => typeof id === 'string') ? { accessible_org_ids: [...orgIds] } : {}),
  };
}

/**
 * Who supplied the values of the write `ctx` reports. For a write a flow run
 * made, everybody who supplied that run's values, as its data context says; the
 * user the write names may be one who only approved. For any other write, and
 * where that list did not travel with the context, whoever made it: read off
 * its execution context, which names an agent's ceiling and an elevated write
 * with no user, else off its hook session, which names at most a user.
 */
function suppliersOf(ctx: HookContext): ValueSupplier | ValueSupplier[] {
  const envelope = (ctx.api as { executionContext?: object } | undefined)?.executionContext;
  const ofRun = envelope && valueSuppliersOn(envelope);
  return ofRun?.length ? ofRun : valueSupplierOf(envelope ?? { ...ctx.session, tenantId: ctx.session?.organizationId });
}

/**
 * [ADR-0165 D6] The triggering write's agent chain, as a context fragment:
 * `{ agentChain }` when the engine surfaced one on the hook's provenance —
 * copied as it is, so a malformed value still reaches the agent record
 * trigger that fails closed on it — and `{}` otherwise.
 */
function agentChainOf(ctx: { provenance?: { agentChain?: unknown } }): { agentChain?: AutomationContext['agentChain'] } {
  const chain = ctx.provenance?.agentChain;
  if (chain === undefined) return {};
  const carried = chain !== null && typeof chain === 'object' && !Array.isArray(chain) ? { ...chain } : chain;
  return { agentChain: carried as AutomationContext['agentChain'] };
}

/**
 * The triggering write's impersonating administrator, as a context fragment:
 * `{ impersonatedBy }` when the engine stamped `provenance.impersonatedBy` on
 * the hook, `{}` otherwise — so a run started by a user's own write carries no
 * key at all.
 */
function impersonatedByOf(ctx: { provenance?: { impersonatedBy?: unknown } }): { impersonatedBy?: string } {
  const by = ctx.provenance?.impersonatedBy;
  return typeof by === 'string' && by.trim() ? { impersonatedBy: by.trim() } : {};
}
