// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who may START a child flow from a running flow's `subflow` or `map` step —
 * the flow's own `requiredPermissions`, asked of the acting user, with the
 * same capability check the by-name start doors use.
 *
 * ## The rule
 *
 * A child flow started from a parent's `subflow` step, or from a `map` step
 * for one of its items, admits the acting user against the child's
 * `requiredPermissions` (#33684 comment 7450613672, which supersedes the
 * subflow pass-through clause of ruling record 6377848497, letter A; the rest
 * of 6377848497 still stands for the entry doors; `FlowSchema`'s
 * `requiredPermissions` text): the acting user must hold EVERY capability the
 * child names, or the step fails and the child never starts. The check is
 * `requiredPermissionsStartRefusal` (`@objectstack/core`'s
 * `flow-start-rules.ts`), the rule `flowStartRefusal`
 * (`@objectstack/runtime`'s `flow-start-admission.ts`) asks at every door that
 * starts a flow by name and a dry run asks of a draft, so the capability
 * arithmetic, the refusal's code and its words are written once. A child
 * that names no capability is started as before, with nothing read.
 *
 * A wrapper is no way around a declaration: a flow the app gated for some
 * members is gated the same way whether a member starts it at a door or a
 * flow the member started reaches it through a step.
 *
 * ## The acting user, and the system principal
 *
 * A door judges the CALLER, and a flow's elevation is no part of that
 * judgement: `flowStartRefusal` admits the system principal alone, on a
 * positive `executionContext.isSystem` (set by an in-process caller such as a
 * job and never on inbound HTTP), and asks every other caller rule 3 whether
 * or not the flow it starts runs as the system. A step asks the same question
 * of the run it belongs to, and admits the system on a positive mark too. The
 * user is judged first:
 *
 *  - **A run that names a user is judged as that user** (`context.userId`):
 *    the user the run's current segment acts for — the trigger's user, or
 *    after a human decision the decider (`FlowSchema.runAs`). No mark stands
 *    in for that user's grants. The parent's `runAs` does not change who that
 *    is: elevation lifts the run's DATA operations past the user's grants
 *    (`resolveRunDataContext`), and admission is not one of them, as it is not
 *    at a door. Their capabilities are read through the grants resolver run
 *    setup reads them through (`setUserGrantsResolver`, bridged by the
 *    automation plugin to `resolveUserAuthzGrants`), the read a dry run's
 *    admission makes.
 *  - **A run that names no user is a system start only when it carries the
 *    positive mark** `AutomationContext.startedBySystem` (server-set: the
 *    schedule and time-relative triggers, a door whose caller is the system
 *    principal, an in-process caller that declares a system start) **and is
 *    not guest-origin**. Such a run starts its child as the system principal
 *    starts a flow at a door: admitted, nothing read. A record-change run
 *    never carries the mark, whatever wrote the record.
 *  - **A run that names no user and carries no mark holds no capability
 *    here**: a signed inbound hook's run, a run that carries the grants a door
 *    forwarded for its caller (the guest principal's included), every
 *    record-change run that names no user, and a run any caller started
 *    without the mark. A child that names any capability fails the step.
 *
 * Fail closed: grants that could not be read (no resolver wired, a resolver
 * that throws or answers nothing) admit no declared capability, as a dry run's
 * admission reads them, and start no child that runs as the system.
 *
 * ## A child that runs as the system (ADR-0138 D2b, its run-time leg)
 *
 * A child declared `runAs: 'system'` runs its data steps past every caller's
 * grants, so the step refuses such a child, whatever it declares in
 * `requiredPermissions`, to:
 *
 *  - **a guest-origin run** — one that carries the `guest` position or the
 *    `guest` principal kind, or that a guest's write began (`beganForGuest`,
 *    in every segment, after a human decision too) — and **a run that names no
 *    user and carries no system mark**, with
 *    {@link ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL};
 *  - **an AI service account** (ADR-0151 D3: the run context's kind, or, for
 *    a run whose setup resolved no kind, the kind the grants resolver reports
 *    for the user), by the door's own rule 2,
 *    `aiAccountElevatedStartRefusal` (`@objectstack/core`'s
 *    `flow-start-rules.ts`), asked with no AI opt-in in hand: a step starts its
 *    child by name with no action, as the trigger routes and a dry run do. The
 *    refusal is this step's own, {@link AI_ACCOUNT_ELEVATED_CHILD_REFUSAL}: the
 *    door's sentence names an action to put before the flow, which no step reads
 *    and which a self-triggered child (`autolaunched`) is refused at. A
 *    user whose kind could not be read (no resolver wired, a resolver that
 *    throws, or one that answers nothing) is refused with
 *    {@link UNREAD_PRINCIPAL_ELEVATED_CHILD_REFUSAL}: an elevated start is
 *    never admitted on a guess.
 *
 * Signed-in members and system runs are not judged by it.
 *
 * ## Which child is judged
 *
 * The flow `execute` runs for the same name and context: the name resolves
 * for the calling flow's package (ADR-0150 D3) exactly as `RunModule#execute`
 * resolves it. A name that resolves to no flow, or that is refused, is not
 * judged here: `execute` answers it as it always did.
 *
 * ## What the step answers
 *
 * A failed step, routable like any other runtime failure, carrying the
 * refusal as the run's `innerRefusal` — its code (`PERMISSION_DENIED`) and
 * its message, which names the declared and the missing capabilities — so a
 * door that answers the parent's failure names the refusal the child start
 * met. The child is not started, so it has no run.
 */

import {
    aiAccountElevatedStartRefusal,
    requiredPermissionsStartRefusal,
    type FlowStartPermissionRefusal,
} from '@objectstack/core';
import type { FlowParsed } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import type { FlowInnerRefusal } from '@objectstack/spec/api';
import type { AutomationEngine } from './engine.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import { isSlotKeySpelling } from './flow-slots.js';
import { runBeganForGuest, runOnBehalfOf, runPrincipalKind } from './runtime-identity.js';
import type { FlowSlotsModule } from './engine-flow-slots.js';

/**
 * The `AutomationEngine` members {@link childFlowStartRefusal} reads, each typed
 * off the engine member it is read from, the user-grants resolver off the
 * engine's collaborators holder (#38905 item 6); the run module
 * (`engine-run.ts`) builds this host over the engine's members.
 */
export interface ChildFlowStartAdmissionHost {
    readonly resolveFlowCallOfRun: FlowSlotsModule['resolveFlowCallOfRun'];
    readonly flows: AutomationEngine['flows'];
    readonly userGrantsResolver: EngineCollaborators['userGrantsResolver'];
}

/**
 * The refusal a guest-origin run, or a run that names no user and carries no
 * system mark, meets when it starts a child that runs as the system (ADR-0138
 * D2b, its run-time leg). The code and status of every other refusal at this
 * step (ADR-0112); ⛔ no new code. The message states the rule and the fixes
 * open to the author, and nothing about this run or this child. It leads with
 * the fixes that hold for every run it covers; a `runAs: 'user'` child holds
 * only after a human decision, since before one the run names no user and
 * `resolveRunDataContext` refuses its data steps (`AUTOMATION_UNSCOPED_RUN_DATA_ACCESS`).
 */
export const ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL: FlowStartPermissionRefusal = Object.freeze({
    code: 'PERMISSION_DENIED',
    status: 403,
    message:
        'A run that no signed-in user or system producer started may not start a sub-flow that runs as the '
        + "system. Put the elevated steps in the entry flow itself (a record-change flow declared runAs: 'system' "
        + 'runs them), or start them from an entry a signed-in user or a schedule reaches. A sub-flow declared '
        + "runAs: 'user' does the work only after a human decision, when it runs as the decider: before one, "
        + 'this run names no user, and its data steps are refused.',
} as const);

/**
 * The refusal a run that acts for an AI service account meets when it starts a
 * child that runs as the system (ADR-0151 Non-goals). Same code and status as
 * the door's (ADR-0112); ⛔ no new code. The message states the rule and the
 * fixes open to the author at a step, and nothing about this run or this
 * child. The entry flow it describes is one the start doors admit an account
 * to: an elevated flow of a self-triggered type is started by name for nobody
 * but the system principal.
 */
export const AI_ACCOUNT_ELEVATED_CHILD_REFUSAL: FlowStartPermissionRefusal = Object.freeze({
    code: 'PERMISSION_DENIED',
    status: 403,
    message:
        'A run that acts for an AI service account may not start a sub-flow that runs as the system, and an AI '
        + "opt-in on an action does not change that. Declare the sub-flow runAs: 'user', so its steps run with the "
        + "account's own permissions, or put the elevated steps in the entry flow itself, declared runAs: 'system'. "
        + "An entry flow the account starts by name is then of type 'screen' or 'api', and the account starts it "
        + 'through an action its author opted into AI (`ai: { exposed: true, description: … }`).',
} as const);

/**
 * The refusal a run whose acting user's kind could not be read meets when it
 * starts a child that runs as the system: the run may be an AI service
 * account's, which such a start never admits on a guess. Same code and status
 * (ADR-0112); ⛔ no new code.
 */
export const UNREAD_PRINCIPAL_ELEVATED_CHILD_REFUSAL: FlowStartPermissionRefusal = Object.freeze({
    code: 'PERMISSION_DENIED',
    status: 403,
    message:
        'The user this run acts for could not be read, so it may not start a sub-flow that runs as the system. '
        + "Retry once the identity service answers, or declare the sub-flow runAs: 'user'.",
} as const);

/** The body of `AutomationEngine#childFlowStartRefusal`; this module's header is its contract. */
export async function childFlowStartRefusal(
    this: ChildFlowStartAdmissionHost,
    flowName: string,
    context: AutomationContext | undefined,
): Promise<FlowStartPermissionRefusal | null> {
    const child = runnableChild(this, flowName, context);
    if (!child) return null;
    const required = child.requiredPermissions;
    const gated = Array.isArray(required) && required.length > 0;
    const elevated = child.runAs === 'system';
    // A child that names no capability and runs as the user is admitted with nothing read.
    if (!gated && !elevated) return null;

    // [ADR-0138 D2b, run-time leg] A guest-origin run starts no elevated
    // child, and the system mark never admits it: read before the mark.
    const guestOrigin = isGuestOrigin(context);
    if (elevated && guestOrigin) return ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL;

    const userId = typeof context?.userId === 'string' && context.userId !== '' ? context.userId : undefined;
    if (userId === undefined) {
        // The system's own start: only a run carrying the positive mark, and
        // never a guest-origin one.
        if (context?.startedBySystem === true && !guestOrigin) return null;
        // Any other run that names no user holds no capability here, and
        // starts no elevated child.
        if (elevated) return ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL;
        return requiredPermissionsStartRefusal(child, { systemPermissions: [] });
    }

    // A run that names a user is judged as that user, whatever it carries.
    let systemPermissions: readonly string[] = [];
    let readKind: 'agent' | undefined;
    // Unread — no resolver wired, a resolver that throws, or one that
    // answers nothing — admits no declared capability, and starts no elevated
    // child: the user's kind is never guessed.
    let unread = true;
    const resolver = this.userGrantsResolver;
    if (resolver) {
        try {
            const grants = await resolver(userId, context?.tenantId);
            if (grants !== undefined && grants !== null) {
                unread = false;
                if (Array.isArray(grants.systemPermissions)) systemPermissions = grants.systemPermissions;
                if (grants.principalKind === 'agent') readKind = 'agent';
            }
        } catch {
            // Unread grants admit nothing: refused, never admitted on a guess.
        }
    }
    if (elevated) {
        // [ADR-0151 D3 and Non-goals] The door's rule 2, asked with no AI
        // opt-in in hand: a step starts its child by name, with no action.
        // A `runAs: 'system'` run's setup seeds no kind, so the resolver's
        // reading of the user counts too. The rule is the AI service
        // account's, as at the doors: an OAuth-delegated agent's run is not
        // an account, and is judged by the delegation it carries.
        const account =
            (runPrincipalKind(context) === 'agent' && runOnBehalfOf(context) === undefined) || readKind === 'agent';
        if (aiAccountElevatedStartRefusal(child, account ? { principalKind: 'agent' } : null, false)) {
            return AI_ACCOUNT_ELEVATED_CHILD_REFUSAL;
        }
        if (unread) return UNREAD_PRINCIPAL_ELEVATED_CHILD_REFUSAL;
    }
    return gated ? requiredPermissionsStartRefusal(child, { systemPermissions }) : null;
}

/**
 * Whether the run is guest-origin: the `guest` position, the `guest` kind, or
 * a run a guest's write began ({@link runBeganForGuest}), whoever its segment
 * names as its user: a run that began for a guest starts no elevated child,
 * after a human decision too.
 */
function isGuestOrigin(context: AutomationContext | undefined): boolean {
    if (runBeganForGuest(context)) return true;
    const positions = context?.positions;
    if (Array.isArray(positions) && positions.includes('guest')) return true;
    return (context as { principalKind?: unknown } | undefined)?.principalKind === 'guest';
}

/**
 * The failed step a `subflow` or `map` step returns when the child start is
 * refused: `error` names the step and carries the refusal's message, and
 * `innerRefusal` carries the refusal's code and message to the run's caller.
 * One spelling for both steps.
 */
export function childStartRefusedResult(
    step: string,
    refusal: FlowStartPermissionRefusal,
): { success: false; error: string; innerRefusal: FlowInnerRefusal } {
    return {
        success: false,
        error: `${step}: ${refusal.message}`,
        innerRefusal: { code: refusal.code, message: refusal.message },
    };
}

/** The flow `execute(flowName, context)` would run, or `null` where it runs none. */
export function runnableChild(
    host: Pick<ChildFlowStartAdmissionHost, 'resolveFlowCallOfRun' | 'flows'>,
    flowName: string,
    context: AutomationContext | undefined,
): FlowParsed | null {
    if (isSlotKeySpelling(flowName)) return null;
    const resolved = host.resolveFlowCallOfRun(flowName, context);
    if (!('key' in resolved)) return null;
    return host.flows.get(resolved.key) ?? null;
}
