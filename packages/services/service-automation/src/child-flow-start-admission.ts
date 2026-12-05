// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who may START a child flow from a running flow's `subflow` or `map` step —
 * the flow's own `requiredPermissions`, asked of the acting user, with the
 * check every door that starts a flow by name asks.
 *
 * ## The rule
 *
 * A child flow started from a parent's `subflow` step, or from a `map` step
 * for one of its items, admits the acting user against the child's
 * `requiredPermissions` (ruling record 6377848497, letter A; `FlowSchema`'s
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
 * judgement: `flowStartRefusal` admits the system principal alone
 * (`executionContext.isSystem`, set by an in-process caller such as a job and
 * never on inbound HTTP), and asks every other caller rule 3 whether or not
 * the flow it starts runs as the system. A step asks the same question of the
 * run it belongs to:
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
 *  - **A run that names no user and carries no caller's grants is the
 *    system's own start** — a schedule, a write that carried no user, an
 *    in-process call with no user — and starts its child as the system
 *    principal starts a flow at a door: admitted, nothing read.
 *  - **A run that names no user but carries a caller's grants** — the
 *    positions or permission sets a door forwards for its caller, the guest
 *    principal's included — was started by a caller who is not the system
 *    principal, and holds no capability here: a door judges such a caller,
 *    so a step does too.
 *
 * Fail closed: grants that could not be read (no resolver wired, a resolver
 * that throws or answers nothing) admit no declared capability, as a dry run's
 * admission reads them.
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

import { requiredPermissionsStartRefusal, type FlowStartPermissionRefusal } from '@objectstack/core';
import type { FlowParsed } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import type { FlowInnerRefusal } from '@objectstack/spec/api';
import type { AutomationEngine } from './engine.js';
import { isSlotKeySpelling } from './flow-slots.js';

/**
 * The `AutomationEngine` members {@link childFlowStartRefusal} reads, each
 * typed as the class member itself. `userGrantsResolver` is reassigned by a
 * method, so the engine passes it through a getter.
 */
export interface ChildFlowStartAdmissionHost {
    readonly resolveFlowKey: AutomationEngine['resolveFlowKey'];
    readonly flowCallerPackage: AutomationEngine['flowCallerPackage'];
    readonly flows: AutomationEngine['flows'];
    readonly userGrantsResolver: AutomationEngine['userGrantsResolver'];
}

/** The body of `AutomationEngine#childFlowStartRefusal`; this module's header is its contract. */
export async function childFlowStartRefusal(
    this: ChildFlowStartAdmissionHost,
    flowName: string,
    context: AutomationContext | undefined,
): Promise<FlowStartPermissionRefusal | null> {
    const child = runnableChild(this, flowName, context);
    if (!child) return null;
    const required = child.requiredPermissions;
    // A child that names no capability is admitted with nothing read.
    if (!Array.isArray(required) || required.length === 0) return null;

    const userId = typeof context?.userId === 'string' && context.userId !== '' ? context.userId : undefined;
    if (userId === undefined) {
        // The system's own start: no user, and no caller's grants handed over.
        if (!carriesCallerGrants(context)) return null;
        // A caller who is not the system principal and names no user holds
        // no capability here.
        return requiredPermissionsStartRefusal(child, { systemPermissions: [] });
    }

    let systemPermissions: readonly string[] = [];
    const resolver = this.userGrantsResolver;
    if (resolver) {
        try {
            const grants = await resolver(userId, context?.tenantId);
            if (Array.isArray(grants?.systemPermissions)) systemPermissions = grants.systemPermissions;
        } catch {
            // Unread grants admit nothing: refused, never admitted on a guess.
            systemPermissions = [];
        }
    }
    return requiredPermissionsStartRefusal(child, { systemPermissions });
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

/**
 * Whether the run carries the grants a door forwards for its caller: a door
 * forwards its caller's positions and permission sets when it holds any
 * (`buildAutomationContext`, `@objectstack/runtime`), and the guest principal
 * always holds the `guest` position. A start no caller made forwards none.
 */
function carriesCallerGrants(context: AutomationContext | undefined): boolean {
    const held = (value: unknown): boolean => Array.isArray(value) && value.length > 0;
    return held(context?.positions) || held(context?.permissions);
}
