// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D1–D3] An agent's record trigger: the reader of `AgentSchema`'s
 * `trigger` key.
 *
 * A published, active agent with `trigger: { on, condition? }` and a
 * `writeBack: { object, fields }` (or the older `{ object, field }`, read
 * through `agentWriteBackTargets`) is bound here to the data engine's `after*`
 * hooks on its write-back object. When a save of a record of that object
 * passes the checks of ADR-0165 D2, the hook hands the host's agent-run
 * dispatcher (`IAgentRunDispatcher`, `@objectstack/spec/contracts`) a small
 * message — the agent, the object, the record id, the event, the
 * organization and the agent chain the write carried — once the save's unit
 * of work commits, and returns. A save the chain's bounds stop (D6) hands over
 * a refusal in its place. The save
 * never waits for the model, and nothing a dispatcher does fails the save.
 *
 * ## Where it binds at all (D2 line 1, D3)
 *
 * Only where a host registered a dispatcher under
 * `AGENT_RUN_DISPATCHER_SERVICE`. With none — the open edition — the plugin
 * builds no {@link AgentRecordTrigger}, binds no hook for any agent, and says
 * so once in its log (`RecordChangeTriggerPlugin`). Saves made while no
 * dispatcher was registered are never replayed.
 *
 * ## The checks, in the order D2 asks them
 *
 *  1. a dispatcher is registered — settled at bind time;
 *  2. the agent is published, active and not disabled. Published and active
 *     are settled at bind time: the plugin reads the protocol's execution view
 *     (published bodies; a draft binds nothing) and
 *     {@link agentTriggerBindingOf} skips `active: false`. Not disabled is
 *     slice 1's disable switch, a row in the activation ledger
 *     (`agentSwitchedOff`, `@objectstack/core`), which no definition carries.
 *     ADR-0165 D2 leaves it to this reader to settle whether turning it off
 *     unbinds the trigger or is asked per save: it is asked per hand-over,
 *     AFTER the commit and before the dispatcher is called, so the read
 *     never sits on the save's own path, a switch turned off takes effect on
 *     the next save with nothing to re-bind, and a ledger that cannot be read
 *     hands nothing over (fails closed). The host asks again at the start of
 *     the run (D3), for the time that passes after the hand-over. The switch
 *     asked is the agent's own holder's: a package-held agent is asked by its
 *     package (see "A name two packages hold" below);
 *  3. the write does not ask for suppression (`skipTriggers`,
 *     `skipAutomations`);
 *  4. the written object's package is not disabled — the question the
 *     record-change flow trigger asks, through the same registry accessor;
 *  5. for an update, something other than the write-back fields changed
 *     ({@link changedBeyondWriteBack}): only the fields the write named are
 *     compared with the pre-image, so a value the engine computes on read
 *     (a `formula` it hydrates onto the after-row, never onto the pre-image)
 *     is never mistaken for a change; a server-computed field
 *     (`COMPUTED_VALUE_TYPES`) and a field the platform stamps (`readonly` and
 *     `system` together, which covers the audit stamps) are not counted
 *     either, so an edit that touched only write-back fields — the agent's
 *     own answer, or a person correcting it — starts no run;
 *  6. the condition holds, when there is one: evaluated by the automation
 *     engine's `evaluateCondition`, the evaluator a record-change flow's start
 *     condition goes through, over the same `record` / `previous` roots
 *     (`RecordChangeTrigger.conditionRoots`) and on the same calendar:
 *     `today()` is the day in the save's organization ({@link conditionTimezone}).
 *     A condition that cannot be evaluated is a fault, never a pass: nothing is dispatched, and the fault
 *     is logged with its source;
 *  7. the bounds of D6 — asked last, on the chain the write carried
 *     (`provenance.agentChain`, {@link agentChainBoundOf}): not the agent
 *     the chain names as its nearest run (bound 1, the nearest run only), and
 *     not past {@link AGENT_CHAIN_MAX_RUNS} runs (bound 2). A save a bound
 *     stops is not dropped: a refusal naming the bound is handed over in
 *     place of the message, after the commit, so the host records it. A
 *     write with no chain is bounded by neither; a chain that is there and
 *     malformed hands over nothing and is logged (failing closed: reading it
 *     as no chain would restart the count). The third bound, the rate, is
 *     the host's, asked at the start of the run.
 *
 * A message a chained write starts carries that chain (`chain`), which the
 * host continues for the run it starts.
 *
 * ## A name two packages hold (ADR-0150 D4)
 *
 * Two packages may each ship an agent of one name; the activation ledger
 * keeps one switch per holder, addressed by `(package, name)`. Each holder's
 * trigger is bound on its own ({@link AgentTriggerBinding}'s `packageId`, the
 * published body's `_packageId`, passed through unchanged), and each asks the
 * switch of its own package (`agentSwitchedOff(engine, name, packageId)`), so
 * one package's agent switched off never stops another package's agent of
 * the same name. An agent whose body names no package is asked by its name
 * alone, as before: off when any row of the name is off.
 *
 * ## After the commit, at most once (D3)
 *
 * The hand-over is sent through the engine's `runAfterOpenUnitsCommit`, the
 * arrangement `async: true` hooks and the knowledge record sync use: once the
 * unit of work open at the hook commits, outside every unit, and never when it
 * rolls back; at once when no unit is open (the write already committed). One
 * hook fires once per committed save of a record, so one save hands over at
 * most one message per agent. An engine that cannot defer to the commit is not
 * bound at all: the plugin refuses to bind rather than hand over a save that
 * may yet roll back.
 */

import type { HookContext } from '@objectstack/spec/data';
import { AUDIT_FIELD_DEFS, COMPUTED_VALUE_TYPES } from '@objectstack/spec/data';
import { AGENT_TRIGGER_EVENTS, agentWriteBackTargets } from '@objectstack/spec/ai';
import {
    AGENT_CHAIN_MAX_RUNS,
    type AgentRunChain,
    type AgentRunDispatch,
    type AgentRunRefusal,
    type AgentRunRefusalBound,
    type IAgentRunDispatcher,
} from '@objectstack/spec/contracts';
import { agentSwitchedOff, readAgentChain, storedHookRow } from '@objectstack/core';
import type { StoredHookRow } from '@objectstack/core';

import type { RecordChangeDataEngine, TriggerLogger } from './record-change-trigger.js';

/** The packageId prefix an agent's hooks are registered under, one id per agent. */
const AGENT_TRIGGER_PREFIX = 'com.objectstack.trigger.agent-record';

/** An agent trigger's `on` word ({@link AGENT_TRIGGER_EVENTS}). */
export type AgentTriggerOn = (typeof AGENT_TRIGGER_EVENTS)[number];

/** What one bound agent trigger watches and asks. */
export interface AgentTriggerBinding {
    /** The agent definition's `name`. */
    readonly agent: string;
    /**
     * The package holding the agent: the published body's `_packageId`, the
     * registry's holder tag, which the activation door also addresses the
     * agent's ledger row by. Absent for a body that names no package.
     */
    readonly packageId?: string;
    readonly on: AgentTriggerOn;
    /**
     * The condition's CEL source, over `record` and `previous`: the bare
     * string, or the `source` of a `{ dialect: 'cel', source }` envelope.
     * Absent when the trigger has none.
     */
    readonly condition?: string;
    /** `writeBack.object`: the object the trigger watches. */
    readonly object: string;
    /** The first write-back field: `writeBack.field`, or the first entry of `writeBack.fields`. */
    readonly field: string;
    /**
     * Every write-back field, in the order the definition names them
     * (`agentWriteBackTargets`), present when there is more than one: an
     * update that changed only these starts no run (#41535). Absent, the set
     * is `[field]` ({@link agentTriggerBindingFields}).
     */
    readonly fields?: readonly string[];
}

/** The write-back fields a binding watches: `fields` when present, else `[field]`. */
export function agentTriggerBindingFields(binding: Pick<AgentTriggerBinding, 'field' | 'fields'>): readonly string[] {
    return binding.fields !== undefined && binding.fields.length > 0 ? binding.fields : [binding.field];
}

/**
 * The data engine surface the agent trigger needs: the hook surface the
 * record-change trigger already types, and the engine's after-commit deferral
 * (`ObjectQL.runAfterOpenUnitsCommit`, `unit-detach.ts`).
 */
export interface AgentTriggerDataEngine extends RecordChangeDataEngine {
    runAfterOpenUnitsCommit(body: () => void): void;
}

/**
 * The automation engine's condition evaluator (`AutomationEngine.evaluateCondition`),
 * typed structurally so this package keeps no build edge onto
 * `@objectstack/service-automation`. It answers `true` / `false`, or throws
 * when the condition cannot be evaluated.
 */
export interface AgentConditionEvaluator {
    evaluateCondition(
        expression: string | { dialect?: string; source?: string },
        variables: Map<string, unknown>,
        /** The IANA time zone whose calendar `today()` reads; absent is UTC. */
        context?: { timezone?: string },
    ): boolean;
}

/** How the condition's `record` / `previous` roots are built (`RecordChangeTrigger.conditionRoots`). */
export type AgentConditionRoots = (
    object: string,
    ctx: HookContext,
    subject: string,
) => Promise<{ record: Record<string, unknown>; previous: Record<string, unknown> | null }>;

/** Options for {@link AgentRecordTrigger}. */
export interface AgentRecordTriggerOptions {
    /**
     * The condition evaluator, read at each save so an automation service
     * composed late is seen. Absent, a trigger with a `condition` dispatches
     * nothing and logs the fault.
     */
    readonly evaluator?: () => AgentConditionEvaluator | undefined;
    /** The roots builder; absent, a trigger with a `condition` dispatches nothing and logs the fault. */
    readonly conditionRoots?: AgentConditionRoots;
}

/**
 * The slot `@objectstack/objectql`'s `context-timezone.ts` declares
 * (`CONTEXT_TIMEZONE_SLOT`), named by its `Symbol.for` key: a runtime import of
 * that package is not one this plugin has.
 */
const CONTEXT_TIMEZONE_SLOT = Symbol.for('objectstack.objectql.contextTimezone');

type AnyRec = Record<string, unknown>;

function isRec(v: unknown): v is AnyRec {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function nonEmpty(v: unknown): string | undefined {
    return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * The CEL source of a trigger's `condition`, in either shape the evaluated
 * slot (`EvaluatedExpressionInputSchema`) accepts: a bare string, or a
 * `{ dialect: 'cel', source }` envelope. `undefined` for anything else — a
 * blank source, another dialect, an `ast`-only envelope — each refused at
 * publish, build and install, so only residue answers `undefined`.
 */
export function agentTriggerConditionSource(condition: unknown): string | undefined {
    if (typeof condition === 'string') return condition.trim() === '' ? undefined : condition;
    if (!isRec(condition) || condition.dialect !== 'cel') return undefined;
    const source = condition.source;
    return typeof source === 'string' && source.trim() !== '' ? source : undefined;
}

/**
 * The binding an agent body asks for, read off the published body:
 *
 *  - `{ binding }` — a trigger to bind;
 *  - `{ skip }` — a trigger this body carries that cannot be bound, with the
 *    reason (a malformed trigger, or one with no `writeBack`: both are refused
 *    at publish, build and install, so only residue reaches here);
 *  - `{}` — nothing to bind: no trigger, or the agent is not active.
 */
export function agentTriggerBindingOf(item: unknown): { binding?: AgentTriggerBinding; skip?: string } {
    if (!isRec(item)) return {};
    const agent = nonEmpty(item.name);
    const trigger = item.trigger;
    if (agent === undefined || trigger === undefined || trigger === null) return {};
    // D2 line 2: `active: false` unbinds the trigger.
    if (item.active === false) return {};
    if (!isRec(trigger) || !(AGENT_TRIGGER_EVENTS as readonly unknown[]).includes(trigger.on)) {
        return { skip: `agent '${agent}' has a trigger whose \`on\` is not one of ${AGENT_TRIGGER_EVENTS.join(', ')}` };
    }
    const condition = trigger.condition === undefined ? undefined : agentTriggerConditionSource(trigger.condition);
    if (trigger.condition !== undefined && condition === undefined) {
        return {
            skip: `agent '${agent}' has a trigger whose \`condition\` is neither a non-blank CEL string nor a `
                + "`{ dialect: 'cel', source }` envelope with a non-blank source",
        };
    }
    const writeBack = item.writeBack;
    const object = isRec(writeBack) ? nonEmpty(writeBack.object) : undefined;
    const fields = agentWriteBackTargets(writeBack).map((t) => t.field);
    if (object === undefined || fields.length === 0) {
        return { skip: `agent '${agent}' has a trigger and no writeBack target, so there is no object to watch` };
    }
    const packageId = nonEmpty(item._packageId);
    return {
        binding: {
            agent,
            ...(packageId !== undefined ? { packageId } : {}),
            on: trigger.on as AgentTriggerOn,
            ...(condition !== undefined ? { condition } : {}),
            object,
            field: fields[0]!,
            ...(fields.length > 1 ? { fields } : {}),
        },
    };
}

/**
 * [ADR-0165 D6] The bound that stops `agent` from starting off a write whose
 * chain is `chain`, asked in order: `'same_agent'` when the chain's nearest
 * run ran this agent (bound 1, the nearest run only, so A then B then A is a
 * hand-over back), `'chain_cap'` when the chain already holds
 * {@link AGENT_CHAIN_MAX_RUNS} runs (bound 2); `undefined` when neither holds.
 */
export function agentChainBoundOf(chain: AgentRunChain, agent: string): AgentRunRefusalBound | undefined {
    if (chain.agentId === agent) return 'same_agent';
    if (chain.length >= AGENT_CHAIN_MAX_RUNS) return 'chain_cap';
    return undefined;
}

/** One bound holder's key: the agent's name, under its package when one holds it. */
function holderKey(agent: string, packageId: string | undefined): string {
    return JSON.stringify([packageId ?? null, agent]);
}

/** An agent as the log names it: `'name'`, and its package when one holds it. */
function agentLabel(binding: Pick<AgentTriggerBinding, 'agent' | 'packageId'>): string {
    return binding.packageId === undefined ? `'${binding.agent}'` : `'${binding.agent}' of package '${binding.packageId}'`;
}

/** What the hook hands over after the commit: a message, or a refusal in its place. */
type HandOver = { readonly dispatch: AgentRunDispatch } | { readonly refuse: AgentRunRefusal };

/** The data-engine hook events an `on` word binds. */
export function agentTriggerHookEvents(on: AgentTriggerOn): string[] {
    if (on === 'create') return ['afterInsert'];
    if (on === 'update') return ['afterUpdate'];
    return ['afterInsert', 'afterUpdate'];
}

/** A value as it compares for "changed": a date by its instant, `undefined` as `null`. */
function comparable(v: unknown): unknown {
    if (v === undefined) return null;
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? String(v) : v.toISOString();
    return v;
}

/** Key-order-insensitive JSON of a value, for comparing objects and arrays. */
function stableJson(v: unknown): string {
    return JSON.stringify(v, (_key, value: unknown) => {
        if (value instanceof Date) return comparable(value);
        if (isRec(value)) {
            const sorted: AnyRec = {};
            for (const k of Object.keys(value).sort()) sorted[k] = value[k];
            return sorted;
        }
        return value;
    });
}

function sameValue(a: unknown, b: unknown): boolean {
    const x = comparable(a);
    const y = comparable(b);
    if (x === y) return true;
    if (x === null || y === null) return false;
    if (typeof x === 'object' || typeof y === 'object') return stableJson(x) === stableJson(y);
    return false;
}

const AUDIT_FIELD_NAMES: ReadonlySet<string> = new Set(Object.keys(AUDIT_FIELD_DEFS));

/**
 * [ADR-0165 D2 line 5] Did this update change a field other than `fields`, the
 * agent's write-back fields (one name, or several since #41535)? A field changed when its value in the written
 * record differs from its value in the pre-image. `stored` is the pair as the
 * engine kept it (`storedHookRow`), whatever an app's hook did to `ctx.result`
 * or `ctx.previous`.
 *
 * Only the fields the write NAMED are compared (the keys of its payload,
 * `ctx.input.data`), each by its value on the engine's after-row where the
 * after-row carries it (the stored, normalised value), else by the payload's.
 * The after-row alone is not the written record: the engine hydrates the
 * values it computes on read onto it — every `formula` field — and never onto
 * the pre-image (a raw read), so comparing the whole after-row would see a
 * non-null formula as changed on every update, the agent's own write-back
 * included, and hand that write back to it.
 *
 * Not counted: the write-back fields themselves, `id`, the audit stamps (`AUDIT_FIELD_DEFS`), a
 * server-computed field (`COMPUTED_VALUE_TYPES`: `formula`, `summary`,
 * `autonumber`, which no writer writes) and any field the object declares
 * `readonly` and `system` together — what the platform computes or stamps,
 * not what a writer changed.
 *
 * With no pre-image (the engine binds one ahead of every by-id and per-row
 * update, so this is a write it could not read), a write that NAMES any
 * counted field is taken as a change.
 */
export function changedBeyondWriteBack(
    ctx: Pick<HookContext, 'input' | 'result' | 'previous'>,
    fields: string | readonly string[],
    declared?: Record<string, unknown> | null,
    stored: StoredHookRow = storedHookRow(ctx as HookContext),
): boolean {
    const writeBack: ReadonlySet<string> = new Set(typeof fields === 'string' ? [fields] : fields);
    const input = isRec(ctx.input) ? ctx.input : {};
    const data = isRec(input.data) ? input.data : {};
    const after = isRec(stored.result) ? stored.result : {};
    const counted = (name: string): boolean => {
        if (writeBack.has(name) || name === 'id' || AUDIT_FIELD_NAMES.has(name)) return false;
        const def = declared?.[name];
        if (!isRec(def)) return true;
        if (typeof def.type === 'string' && COMPUTED_VALUE_TYPES.has(def.type)) return false;
        return !(def.readonly === true && def.system === true);
    };
    const previous = isRec(stored.previous) ? stored.previous : undefined;
    for (const name of Object.keys(data)) {
        if (!counted(name)) continue;
        if (previous === undefined) return true;
        const written = Object.prototype.hasOwnProperty.call(after, name) ? after[name] : data[name];
        if (!sameValue(written, previous[name])) return true;
    }
    return false;
}

/**
 * The agent record trigger: binds each published, active agent's `trigger`
 * to the data engine and hands the host's dispatcher a message for each save
 * that passes ADR-0165 D2's checks, after the save commits. See the module
 * docblock for the checks and the promises.
 */
export class AgentRecordTrigger {
    private readonly engine: AgentTriggerDataEngine;
    private readonly dispatcher: IAgentRunDispatcher;
    private readonly logger: TriggerLogger;
    private readonly options: AgentRecordTriggerOptions;
    /**
     * Holder ({@link holderKey}: the agent's name, under its package when one
     * holds it) → its binding and the hook owner id its hooks carry.
     */
    private readonly bound = new Map<string, { binding: AgentTriggerBinding; hookOwner: string; signature: string }>();
    /** Skip reasons already logged, so a residue body is reported once per reason, not once per sync. */
    private readonly skipLogged = new Set<string>();

    constructor(
        engine: AgentTriggerDataEngine,
        dispatcher: IAgentRunDispatcher,
        logger: TriggerLogger,
        options: AgentRecordTriggerOptions = {},
    ) {
        this.engine = engine;
        this.dispatcher = dispatcher;
        this.logger = logger;
        this.options = options;
    }

    /** The agents whose triggers are bound now, by name: one entry per bound holder. */
    boundAgents(): string[] {
        return [...this.bound.values()].map((held) => held.binding.agent).sort();
    }

    /**
     * Make the bound set follow `items`, the published agent bodies: bind each
     * bindable trigger, re-bind one whose trigger or write-back changed, and
     * unbind every agent no longer in the set (deleted, made inactive, its
     * trigger removed). Idempotent: an unchanged binding is left as it is.
     */
    sync(items: readonly unknown[]): void {
        const wanted = new Map<string, AgentTriggerBinding>();
        for (const item of items) {
            const { binding, skip } = agentTriggerBindingOf(item);
            if (skip !== undefined) {
                if (!this.skipLogged.has(skip)) {
                    this.skipLogged.add(skip);
                    this.logger.warn(`[agent-trigger] ${skip} — not bound. Publish refuses this shape; fix and republish the agent.`);
                }
                continue;
            }
            if (binding !== undefined) wanted.set(holderKey(binding.agent, binding.packageId), binding);
        }
        for (const key of [...this.bound.keys()]) {
            if (!wanted.has(key)) this.release(key);
        }
        // Each holder exactly: a body naming no package never stands in for a packaged one here.
        for (const binding of wanted.values()) this.place(binding);
    }

    /**
     * Bind one agent's trigger, replacing any binding its holder had unless
     * that one is identical. A holder is the agent's name under its package
     * ({@link AgentTriggerBinding}'s `packageId`), so two packages' agents of
     * one name are bound side by side.
     *
     * A binding that names no package reaches as before, when the bound set
     * was keyed by name: if no holder naming no package is bound but exactly
     * one holder of the name is, this binding replaces that one rather than
     * binding a second beside it. {@link sync} binds each holder exactly and
     * never takes this path.
     */
    bind(binding: AgentTriggerBinding): void {
        const reached = this.reach(binding.agent, binding.packageId);
        if (reached !== holderKey(binding.agent, binding.packageId)) this.release(reached);
        this.place(binding);
    }

    /**
     * Unbind one agent's trigger, if it is bound: the holder `packageId`'s, or,
     * with the package left out, the holder naming no package, and when none
     * is bound, the name's sole bound holder (the reach this call had when the
     * bound set was keyed by name). With two or more packaged holders and none
     * naming no package, a call naming no package unbinds nothing.
     */
    unbind(agent: string, packageId?: string): void {
        this.release(this.reach(agent, packageId));
    }

    /** Unbind every agent's trigger. */
    stopAll(): void {
        for (const key of [...this.bound.keys()]) this.release(key);
    }

    /**
     * The holder key a public call reaches: the exact holder, except that a
     * call naming no package with no package-less holder bound falls back to
     * the name's sole bound holder, if there is exactly one.
     */
    private reach(agent: string, packageId: string | undefined): string {
        const exact = holderKey(agent, packageId);
        if (packageId !== undefined || this.bound.has(exact)) return exact;
        const holders = [...this.bound.entries()].filter(([, held]) => held.binding.agent === agent);
        return holders.length === 1 ? holders[0][0] : exact;
    }

    /** Bind `binding` under its own holder key exactly, replacing that holder's binding unless identical. */
    private place(binding: AgentTriggerBinding): void {
        const key = holderKey(binding.agent, binding.packageId);
        const signature = JSON.stringify([binding.on, binding.condition ?? null, binding.object, binding.fields ?? binding.field]);
        if (this.bound.get(key)?.signature === signature) return;
        this.release(key);
        const hookOwner = binding.packageId === undefined
            ? `${AGENT_TRIGGER_PREFIX}:${binding.agent}`
            : `${AGENT_TRIGGER_PREFIX}:${binding.packageId}:${binding.agent}`;
        const handler = (ctx: HookContext): Promise<void> => this.onSave(binding, ctx);
        const events = agentTriggerHookEvents(binding.on);
        for (const event of events) {
            this.engine.registerHook(event, handler, { object: binding.object, packageId: hookOwner });
        }
        this.bound.set(key, { binding, hookOwner, signature });
        this.logger.info(`[agent-trigger] bound agent ${agentLabel(binding)} → ${events.join(' + ')} on '${binding.object}'`);
    }

    /** Unbind the holder under `key` exactly, if it is bound. */
    private release(key: string): void {
        const held = this.bound.get(key);
        if (!held) return;
        try {
            this.engine.unregisterHooksByPackage?.(held.hookOwner);
        } catch (err) {
            this.logger.warn(`[agent-trigger] failed to unbind agent ${agentLabel(held.binding)}: ${(err as Error)?.message ?? String(err)}`);
        }
        this.bound.delete(key);
        this.logger.debug?.(`[agent-trigger] unbound agent ${agentLabel(held.binding)}`);
    }

    /**
     * The hook body for one bound trigger: the per-save checks of D2 (lines 3
     * to 7), then the hand-over after the commit. Never throws: a failure here
     * is logged and the save goes on.
     */
    private async onSave(binding: AgentTriggerBinding, ctx: HookContext): Promise<void> {
        try {
            const session = (ctx.session ?? {}) as { skipTriggers?: boolean; skipAutomations?: boolean; organizationId?: string };
            // Line 3: a seed replay, or an import with automations off, starts no agent.
            if (session.skipTriggers === true || session.skipAutomations === true) return;
            // Line 4: the written object's package is disabled.
            if (this.engine.registry?.isObjectPackageDisabled?.(binding.object) === true) return;
            // Line 2, third half (not disabled) is asked after the commit, in
            // `handOver`, so its ledger read never sits on the save's path.
            const event: AgentRunDispatch['event'] = ctx.event === 'afterInsert' ? 'create' : 'update';
            const stored = storedHookRow(ctx);
            // Line 5: an edit of write-back fields alone starts no run.
            if (event === 'update' && !changedBeyondWriteBack(ctx, agentTriggerBindingFields(binding), this.declaredFields(binding.object), stored)) return;
            // Line 6: the condition holds.
            if (binding.condition !== undefined && !(await this.conditionHolds(binding, ctx))) return;
            // Line 7 (ADR-0165 D6): the chain's bounds, asked last.
            const reading = readAgentChain(ctx.provenance?.agentChain);
            if (reading.kind === 'malformed') {
                this.logError(
                    `[agent-trigger] agent '${binding.agent}': the ${event} of '${binding.object}' carried an agent chain that is `
                        + 'not one (rootRunId, runId and agentId non-blank, length a whole number of at least 1), so its bounds '
                        + 'cannot be asked and nothing was handed over',
                );
                return;
            }
            const chain = reading.kind === 'chain' ? reading.chain : undefined;
            const recordId = this.recordIdOf(ctx, stored);
            if (recordId === undefined) {
                this.logger.warn(
                    `[agent-trigger] agent '${binding.agent}': a ${event} of '${binding.object}' named no record id, so nothing was handed over`,
                );
                return;
            }
            const message: AgentRunDispatch = {
                agent: binding.agent,
                // The holder, so the host asks this holder's switch and tells
                // two holders' messages for one save apart.
                ...(binding.packageId !== undefined ? { packageId: binding.packageId } : {}),
                object: binding.object,
                recordId,
                event,
                ...(nonEmpty(session.organizationId) !== undefined ? { organizationId: session.organizationId } : {}),
                ...(chain !== undefined ? { chain } : {}),
            };
            // A bound hands over a refusal in place of the message: the same
            // ids, the chain, and the bound that refused.
            const bound = chain !== undefined ? agentChainBoundOf(chain, binding.agent) : undefined;
            const handOver: HandOver = bound !== undefined && chain !== undefined
                ? { refuse: { ...message, chain, bound } }
                : { dispatch: message };
            this.engine.runAfterOpenUnitsCommit(() => this.handOver(binding, handOver));
        } catch (err) {
            this.logError(`[agent-trigger] agent '${binding.agent}' was not handed over: ${(err as Error)?.message ?? String(err)}`);
        }
    }

    /**
     * After the commit: ask the disable switch (D2 line 2), then hand the
     * message — or, when a bound of D6 stopped the save, the refusal in its
     * place — to the dispatcher. A switched-off agent hands nothing over, not
     * even a refusal (its save failed line 2, so no run was stopped by a
     * bound); a ledger that cannot be read hands nothing over either, and
     * says so. A dispatcher's throw or rejection is logged, never raised.
     *
     * The switch asked is `binding`'s holder's: by its package when one holds
     * the agent, so another package's switch of the same name never decides;
     * by the name alone when none does.
     */
    private handOver(binding: AgentTriggerBinding, handOver: HandOver): void {
        const message = 'refuse' in handOver ? handOver.refuse : handOver.dispatch;
        void Promise.resolve()
            .then(async () => {
                let off: boolean;
                try {
                    // Left out (no package), the name's answer, as before.
                    off = await agentSwitchedOff(this.engine, message.agent, binding.packageId);
                } catch (err) {
                    this.logError(
                        `[agent-trigger] agent '${message.agent}': its disable switch could not be read, so the ${message.event} of `
                            + `'${message.object}' ${message.recordId} was not handed over: ${(err as Error)?.message ?? String(err)}`,
                    );
                    return;
                }
                if (off) {
                    this.logger.debug?.(`[agent-trigger] agent ${agentLabel(binding)} is switched off — nothing handed over`);
                    return;
                }
                if ('refuse' in handOver) {
                    this.logger.debug?.(
                        `[agent-trigger] agent '${message.agent}' refused by the agent chain's ${handOver.refuse.bound} bound — refusal handed over`,
                    );
                    if (typeof this.dispatcher.refuse !== 'function') {
                        throw new TypeError('the registered dispatcher has no `refuse` member, so the refusal cannot be recorded');
                    }
                    await this.dispatcher.refuse(handOver.refuse);
                    return;
                }
                await this.dispatcher.dispatch(handOver.dispatch);
            })
            .catch((err: unknown) => {
                const what = 'refuse' in handOver
                    ? `refusal (${handOver.refuse.bound}) was not recorded`
                    : 'run is not retried';
                this.logError(
                    `[agent-trigger] the agent-run dispatcher failed for agent '${message.agent}' on '${message.object}' ${message.recordId}: `
                        + `${(err as Error)?.message ?? String(err)} — the save stands; this ${what}`,
                );
            });
    }

    /**
     * Line 6. `true` only when the condition evaluated and held. A condition
     * that cannot be evaluated — no evaluator, a malformed predicate, a fault
     * while building the roots — answers `false` and is logged with its source.
     */
    private async conditionHolds(binding: AgentTriggerBinding, ctx: HookContext): Promise<boolean> {
        const source = binding.condition!;
        const evaluator = this.options.evaluator?.();
        const rootsOf = this.options.conditionRoots;
        if (!evaluator || typeof evaluator.evaluateCondition !== 'function' || !rootsOf) {
            this.logError(
                `[agent-trigger] agent '${binding.agent}': its condition cannot be evaluated here (no automation engine) — `
                    + `nothing was handed over — source: \`${source}\``,
            );
            return false;
        }
        try {
            const { record, previous } = await rootsOf(binding.object, ctx, `agent:${binding.agent}`);
            const variables = new Map<string, unknown>([
                ['record', record],
                ['$record', record],
                ['previous', previous],
            ]);
            const timezone = await this.conditionTimezone(binding, ctx);
            return evaluator.evaluateCondition({ dialect: 'cel', source }, variables, { timezone }) === true;
        } catch (err) {
            const msg = (err as Error)?.message ?? String(err);
            this.logError(
                `[agent-trigger] agent '${binding.agent}': its condition faulted, so nothing was handed over — `
                    + (msg.includes('source:') ? msg : `${msg} — source: \`${source}\``),
            );
            return false;
        }
    }

    /**
     * [ADR-0053 D-D1 item 16] The zone `today()` reads in the condition: the
     * one a record-change flow this save starts reads its own start condition
     * in. It is asked of the data engine's own step, as the system, for the
     * save's organization and user; `undefined` is UTC. A read that throws is
     * UTC too, as it is for a flow's run, and the log says so.
     */
    private async conditionTimezone(binding: AgentTriggerBinding, ctx: HookContext): Promise<string | undefined> {
        const complete = (this.engine as unknown as Record<symbol, unknown>)[CONTEXT_TIMEZONE_SLOT];
        if (typeof complete !== 'function') return undefined;
        const tenantId = nonEmpty(ctx.session?.organizationId);
        const userId = nonEmpty(ctx.session?.userId);
        const context = { isSystem: true, ...(tenantId ? { tenantId } : {}), ...(userId ? { userId } : {}) };
        try {
            return (await (complete as (c: object) => Promise<{ timezone?: string }>)(context)).timezone;
        } catch (err) {
            this.logger.warn(
                `[agent-trigger] agent '${binding.agent}': its organization's time zone could not be read — `
                    + `today() names the UTC day in its condition for this save: ${(err as Error)?.message ?? String(err)}`,
            );
            return undefined;
        }
    }

    /** The written record's id: the stored row's, else the pre-image's, else the by-id write's. */
    private recordIdOf(ctx: HookContext, stored: StoredHookRow): string | undefined {
        const fromRow = (row: unknown): string | undefined => {
            if (!isRec(row)) return undefined;
            const id = row.id;
            return typeof id === 'string' && id !== '' ? id : typeof id === 'number' ? String(id) : undefined;
        };
        return fromRow(stored.result) ?? fromRow(stored.previous) ?? fromRow(ctx.input);
    }

    /** The object's declared fields, for the stamped-field rule of line 5; `undefined` when unresolved. */
    private declaredFields(object: string): Record<string, unknown> | undefined {
        try {
            const fields = this.engine.getObject?.(object)?.fields;
            return isRec(fields) ? fields : undefined;
        } catch {
            return undefined;
        }
    }

    private logError(msg: string): void {
        const log = this.logger.error?.bind(this.logger) ?? this.logger.warn.bind(this.logger);
        log(msg);
    }
}
