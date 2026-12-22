// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D10] A decision a delegated agent makes moves the run to a segment
 * bounded as that delegation.
 *
 * The owning service names the decider of a decision it authorized
 * (`ResumeSignal.resumedBy`) and, when that decider acted through an
 * OAuth-delegated agent, the delegation it acted through
 * (`ResumeSignal.onBehalfOf`, `performedBy`, `permissions`). The nodes after
 * the decision then run as the agent principal on its scope ceiling,
 * intersected with the delegator's own grants by the security plugin, as the
 * same agent's own request is: never on the person's whole reach. A decision
 * the person makes herself carries no delegation, and her segment keeps her
 * own grants.
 *
 * Read only by `deciderSegmentContext` (`run-resume.ts`), after the signal's
 * service marker and decider are established.
 */

import type { AutomationContext, ResumeSignal } from '@objectstack/spec/contracts';
import type { RunDelegation, SeededRunContext } from './runtime-identity.js';

/** The delegation a decision's resume signal names, as the segment carries it. */
export interface DecisionDelegation {
    onBehalfOf: RunDelegation;
    clientId?: string;
    /** The agent's scope ceiling; empty when the signal named none. */
    ceiling: string[];
}

/**
 * The delegation `signal` names for its decider, or `undefined` when the
 * decider acted for themselves. A delegation with no ceiling, or a ceiling
 * that is not a list of names, is an empty ceiling: narrower, never wider.
 *
 * Fails closed: a delegation is honoured only for the person it decides as,
 * so one whose delegator is not the decider (`resumedBy`), or whose delegator
 * is unreadable, bounds the decider's segment on an empty ceiling with no
 * agent client: never the decider's own reach, never another person's.
 */
export function decisionDelegationOf(signal: ResumeSignal): DecisionDelegation | undefined {
    if (signal.onBehalfOf === undefined || signal.onBehalfOf === null) return undefined;
    const userId = (signal.onBehalfOf as { userId?: unknown }).userId;
    if (typeof userId !== 'string' || userId === '' || userId !== signal.resumedBy) {
        const decider = typeof signal.resumedBy === 'string' ? signal.resumedBy : '';
        return { onBehalfOf: { userId: decider, principalKind: 'human' }, ceiling: [] };
    }
    const clientId = (signal.performedBy as { clientId?: unknown } | undefined)?.clientId;
    const ceiling = Array.isArray(signal.permissions)
        ? (signal.permissions as unknown[]).filter((p): p is string => typeof p === 'string')
        : [];
    return {
        onBehalfOf: { userId, principalKind: 'human' },
        ...(typeof clientId === 'string' && clientId !== '' ? { clientId } : {}),
        ceiling,
    };
}

/**
 * Bound `segment` (a copy the caller owns) as `delegation`: the agent kind,
 * the delegator, the agent's client, and the ceiling as the segment's only
 * grants. Every grant fact resolved for the person is removed, so nothing of
 * her own reach stands beside the ceiling; run setup's grants seeding then
 * keeps the ceiling and fills only the delegator's peers, memberships and
 * email, as the agent's own request carries them.
 */
export function boundAsDecisionDelegation(segment: AutomationContext, delegation: DecisionDelegation): AutomationContext {
    const bounded = segment as SeededRunContext;
    bounded.principalKind = 'agent';
    bounded.onBehalfOf = delegation.onBehalfOf;
    if (delegation.clientId) bounded.performedBy = { clientId: delegation.clientId };
    else delete bounded.performedBy;
    bounded.positions = [];
    bounded.permissions = [...delegation.ceiling];
    delete bounded.permissionSetAddresses;
    delete bounded.organization_grants;
    // A rung is derived from the person's grants; a ceiling never carries one.
    delete bounded.posture;
    return bounded;
}
