// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The principal a flow run is started AS, stated once for both doors that hand
 * the automation engine their caller's already-resolved envelope: the trigger
 * door (`buildAutomationContext`, `domains/automation.ts`, shared by both
 * trigger routes and a declared `type: 'flow'` endpoint) and the action door
 * (`dispatchFlowAction`, `action-execution.ts`, reached from REST `/actions`
 * and MCP `run_action`).
 *
 * The run carries the caller's grants, so its setup does not re-resolve them;
 * what those grants are travels beside them:
 *
 *  - [ADR-0151 D3] an AI service account (`principalKind: 'agent'`, no
 *    `onBehalfOf`) runs as the agent principal it is: its kind;
 *  - [ADR-0090 D10] an OAuth-delegated agent (`onBehalfOf` naming the person
 *    it acts for) runs as that delegation: its kind, the delegator, and its
 *    scope-derived ceiling as the run's grants, forwarded even when empty and
 *    with no positions, so the security plugin bounds every data operation of
 *    the run by the ceiling AND the delegator's own grants, as it bounds the
 *    agent's direct request. Run setup never resolves the person's grants in
 *    the ceiling's place (`seedRunGrants`, `@objectstack/service-automation`).
 *    The agent's OAuth client (`performedBy.clientId`) rides beside the
 *    delegation, so a resume door admits only that agent acting for that
 *    person to continue the run (`delegated-resume-admission.ts`);
 *  - a person, the guest and a missing envelope: nothing, as before.
 *
 * Read by `runPrincipalKind` and `runOnBehalfOf`
 * (`@objectstack/service-automation`'s `runtime-identity.ts`).
 */

import { isAiServiceAccount } from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';

/** The keys {@link flowRunPrincipal} sets on a run's start context, beside the caller's other facts. */
export interface FlowRunPrincipal {
    principalKind?: 'agent';
    onBehalfOf?: { userId: string; principalKind: 'human' };
    /** The delegated agent's OAuth client: the run is that agent's, and only that agent resumes it. */
    performedBy?: { clientId: string };
    positions?: string[];
    permissions?: string[];
}

/**
 * What the run's start context carries for the caller's principal: see the
 * module note. Spread AFTER the door's own `positions` / `permissions`, which
 * it replaces for a delegated agent.
 */
export function flowRunPrincipal(ec: unknown): FlowRunPrincipal {
    const caller = ec as
        | {
            principalKind?: unknown;
            onBehalfOf?: { userId?: unknown } | null;
            performedBy?: { clientId?: unknown } | null;
            permissions?: unknown;
        }
        | null
        | undefined;
    if (isAiServiceAccount(caller)) return { principalKind: 'agent' };
    const delegator = caller?.onBehalfOf?.userId;
    if (typeof delegator !== 'string' || delegator === '') return {};
    const ceiling = Array.isArray(caller?.permissions)
        ? (caller.permissions as unknown[]).filter((p): p is string => typeof p === 'string')
        : [];
    const clientId = caller?.performedBy?.clientId;
    return {
        principalKind: 'agent',
        onBehalfOf: { userId: delegator, principalKind: 'human' },
        ...(typeof clientId === 'string' && clientId !== '' ? { performedBy: { clientId } } : {}),
        positions: [],
        permissions: ceiling,
    };
}

/**
 * [ADR-0150 D3] The permission-set addresses the run's start context carries
 * beside the caller's `permissions`: the `(package, name)` of each held set and
 * the business units it is held in (`ExecutionContext.permissionSetAddresses`),
 * as the request already resolved them. Forwarded only with the names they
 * address, so a caller holding none, and a delegated agent whose names are its
 * scope ceiling ({@link flowRunPrincipal}), forwards none. The run reads them as
 * `SeededRunContext.permissionSetAddresses` (`@objectstack/service-automation`).
 */
export function flowRunPermissionSetAddresses(
    ec: unknown,
): { permissionSetAddresses?: ExecutionContext['permissionSetAddresses'] } {
    const caller = ec as
        | { onBehalfOf?: unknown; permissions?: unknown; permissionSetAddresses?: ExecutionContext['permissionSetAddresses'] }
        | null
        | undefined;
    if (caller?.onBehalfOf) return {};
    if (!Array.isArray(caller?.permissions) || caller.permissions.length === 0) return {};
    return Array.isArray(caller.permissionSetAddresses) ? { permissionSetAddresses: caller.permissionSetAddresses } : {};
}
