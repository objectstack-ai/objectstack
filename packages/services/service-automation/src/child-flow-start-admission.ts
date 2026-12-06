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
 * of the run it belongs to, and admits the system on a positive mark too:
 *
 *  - **The acting user is the run's user** (`context.userId`): the user the
 *    run's current segment acts for — the trigger's user, or after a human
 *    decision the decider (`FlowSchema.runAs`). The parent's `runAs` does not
 *    change who that is: elevation lifts the run's DATA operations past the
 *    user's grants (`resolveRunDataContext`), and admission is not one of
 *    them, as it is not at a door. Their capabilities are read through the
 *    grants resolver run setup reads them through
 *    (`setUserGrantsResolver`, bridged by the automation plugin to
 *    `resolveUserAuthzGrants`), the read a dry run's admission makes.
 *  - **A run that names no user is a system start only when it carries the
 *    system mark** (`RUN_ORIGIN` with `'system'`, `@objectstack/core`'s
 *    `run-origin.ts`): set by the schedule and time-relative triggers and by
 *    an in-process system caller, carried from a marked run's writes into the
 *    runs they start, and kept through a pause by its stored twin
 *    (`SeededRunContext.startOrigin`). Such a run starts its child as the
 *    system principal starts a flow at a door: admitted, nothing read.
 *  - **Every other run that names no user holds no capability here**: a run
 *    a signed inbound hook started (`'signed_hook'`, its own principal class),
 *    a run that carries the grants a door forwarded for a caller who is not
 *    the system (the guest principal's included), a run a write that carried
 *    no user and no mark started (a public form's submission among them), and
 *    a run any caller started without the mark. A child that names any
 *    capability fails the step.
 *
 * Fail closed: grants that could not be read (no resolver wired, a resolver
 * that throws or answers nothing) admit no declared capability, as a dry run's
 * admission reads them.
 *
 * ## A child that runs as the system (ADR-0138 D2b, its run-time leg)
 *
 * A child declared `runAs: 'system'` runs its data steps past every caller's
 * grants, so the step asks two more questions of such a child, whatever it
 * declares in `requiredPermissions`:
 *
 *  - **An anonymous run starts no elevated child.** A run that names no user
 *    and carries neither the system mark nor the signed-hook mark — a guest's,
 *    a public form submission's, or any run whose origin is not known — is
 *    refused with {@link ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL}. A system run
 *    and a signed hook's run are not judged by it, nor is any run that names
 *    a user.
 *  - **An AI service account faces the door's gates.** A run whose acting
 *    user is an AI service account (ADR-0151 D3: the run context's kind, or the
 *    kind the grants resolver reports for the user) is asked the door's own
 *    rule 2, `aiAccountElevatedStartRefusal` (`@objectstack/core`'s
 *    `flow-start-rules.ts`), with no AI opt-in in hand: a step starts its child
 *    by name with no action, as the trigger routes and a dry run do, so the
 *    account's start of an elevated child is refused, naming the action door
 *    that admits it. The door's confirmation rule (rule 2b) is asked of a start
 *    rule 2 admits, so at a step it is never reached for an elevated child. A
 *    user whose kind could not be read is refused with
 *    {@link UNREAD_PRINCIPAL_ELEVATED_CHILD_REFUSAL}: an elevated start is
 *    never admitted on a guess. A person, a delegated agent and the system are
 *    not judged by it.
 *
 * Signed-in members, system runs and the runs members' writes start are not
 * judged by either question.
 *
 * ## Which child is judged
 *
 * The flow `execute` runs for the same name and context: the name resolves
 * for the calling flow's package (ADR-0150 D3) exactly as `RunFacet.execute`
 * resolves it. A name that resolves to no flow, or that is refused, is not
 * judged here: `execute` answers it as it always did.
 *
 * ## What the step answers
 *
 * A failed step, routable like any other runtime failure, carrying the door's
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
import type { RunHost } from './engine-run-facet.js';
import { isSlotKeySpelling } from './flow-slots.js';
import { runPrincipalKind, runStartOrigin } from './runtime-identity.js';

/** The `AutomationEngine` members {@link childFlowStartRefusal} reads: the run facet's host (`engine-run-facet.ts`). */
export type ChildFlowStartAdmissionHost = Pick<RunHost, 'resolveFlowKey' | 'flowCallerPackage' | 'flows' | 'userGrantsResolver'>;

/**
 * The refusal a run that names no user and carries neither the system mark nor
 * the signed-hook mark meets when it starts a child that runs as the system
 * (ADR-0138 D2b, its run-time leg). The code and status of every other refusal
 * at this step (ADR-0112); ⛔ no new code. The message states the rule and the
 * fixes open to the author, and nothing about this run or this child.
 */
export const ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL: FlowStartPermissionRefusal = Object.freeze({
    code: 'PERMISSION_DENIED',
    status: 403,
    message:
        'A run that no signed-in user, system producer or signed inbound hook started may not start a sub-flow '
        + "that runs as the system. Declare the sub-flow runAs: 'user', or start the elevated work from an entry "
        + 'a signed-in user, a schedule or a signed inbound hook reaches.',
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
        + 'Retry once the identity service answers.',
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

    const userId = typeof context?.userId === 'string' && context.userId !== '' ? context.userId : undefined;
    if (userId === undefined) {
        const origin = runStartOrigin(context);
        // The system's own start: a run carrying the positive system mark.
        if (origin === 'system') return null;
        // [ADR-0138 D2b, run-time leg] An anonymous run starts no elevated child.
        if (elevated && origin !== 'signed_hook') return ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL;
        // Any other run that names no user holds no capability here.
        return gated ? requiredPermissionsStartRefusal(child, { systemPermissions: [] }) : null;
    }

    let systemPermissions: readonly string[] = [];
    let readKind: 'agent' | undefined;
    let unread = false;
    const resolver = this.userGrantsResolver;
    if (resolver) {
        try {
            const grants = await resolver(userId, context?.tenantId);
            if (Array.isArray(grants?.systemPermissions)) systemPermissions = grants.systemPermissions;
            if (grants?.principalKind === 'agent') readKind = 'agent';
        } catch {
            // Unread grants admit nothing: refused, never admitted on a guess.
            systemPermissions = [];
            unread = true;
        }
    }
    if (elevated) {
        const account = runPrincipalKind(context) === 'agent' || readKind === 'agent';
        // [ADR-0151 D3 and Non-goals] The door's rule 2, asked with no AI
        // opt-in in hand: a step starts its child by name, with no action.
        const accountRefusal = aiAccountElevatedStartRefusal(child, account ? { principalKind: 'agent' } : null, false);
        if (accountRefusal) return accountRefusal;
        if (unread) return UNREAD_PRINCIPAL_ELEVATED_CHILD_REFUSAL;
    }
    return gated ? requiredPermissionsStartRefusal(child, { systemPermissions }) : null;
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
function runnableChild(
    host: ChildFlowStartAdmissionHost,
    flowName: string,
    context: AutomationContext | undefined,
): FlowParsed | null {
    if (isSlotKeySpelling(flowName)) return null;
    const resolved = host.resolveFlowKey(flowName, host.flowCallerPackage(context));
    if (!('key' in resolved)) return null;
    return host.flows.get(resolved.key) ?? null;
}
