// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D10] A child run ended through a delegation wakes its parent
 * bounded as that delegation.
 *
 * A decision or a continuation an OAuth-delegated agent makes moves the run
 * it resumes to a segment bounded as that delegation
 * (`run-decision-delegation.ts`). When that run is a `subflow` child or a
 * `map` item and the segment ends it, the engine resumes the parent itself,
 * with a signal it builds. That signal carries the same delegation, so the
 * parent's next segment is bounded as it too: the agent principal on its
 * ceiling, intersected with the delegator's own grants, never the parent's
 * stored reach. Recursively up the chain, since the parent's bounded segment
 * ends it the same way.
 *
 * The ending segment's own context decides, whoever resumed it: a child whose
 * ending segment runs as a delegation (a delegated decision's segment that a
 * later system resume carries to its end included) wakes its parent bounded
 * as it; one whose ending segment runs for its own user wakes its parent
 * exactly as before, however it was ended.
 * A parent that already runs as the same delegation (an agent started it,
 * and its children inherit it) keeps its own context, on the narrower of its
 * stored ceiling and the ending act's: never wider than its own.
 *
 * The carried delegation rides under a module-private symbol: no transport
 * produces a symbol key, so a caller's signal cannot name one, and it is
 * honoured in place of the owning service's marker only here.
 */

import type { AutomationContext, ResumeSignal } from '@objectstack/spec/contracts';
import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';
import { decisionDelegationOf } from './run-decision-delegation.js';
import { runOnBehalfOf, type SeededRunContext } from './runtime-identity.js';

/** The decision members a child's ending act carries to its parent. */
type EndingAct = Pick<ResumeSignal, 'resumedBy' | 'onBehalfOf' | 'performedBy' | 'permissions' | 'impersonatedBy'>;

const CHILD_ENDING_DELEGATION = Symbol('objectstack.automation.resume.childEndingDelegation');

function clientOf(context: AutomationContext | undefined): string | undefined {
    const clientId = (context as SeededRunContext | undefined)?.performedBy?.clientId;
    return typeof clientId === 'string' && clientId !== '' ? clientId : undefined;
}

/**
 * The delegation the segment that ended a child ran as, read off that
 * segment's context, in the `ResumeSignal` members a decision names it with;
 * `undefined` when the segment ran for its own user.
 */
function endingActOf(context: AutomationContext | undefined): EndingAct | undefined {
    const onBehalfOf = runOnBehalfOf(context);
    if (!onBehalfOf) return undefined;
    const ctx = context as SeededRunContext;
    const clientId = clientOf(context);
    const impersonatedBy = typeof ctx.impersonatedBy === 'string' && ctx.impersonatedBy.trim() ? ctx.impersonatedBy.trim() : undefined;
    return {
        resumedBy: typeof ctx.userId === 'string' ? ctx.userId : '',
        onBehalfOf: { userId: onBehalfOf.userId },
        ...(clientId ? { performedBy: { clientId } } : {}),
        permissions: Array.isArray(ctx.permissions) ? ctx.permissions.filter((p): p is string => typeof p === 'string') : [],
        ...(impersonatedBy ? { impersonatedBy } : {}),
    };
}

/**
 * Carry onto `signal`, the parent resume the engine built for a child that
 * ended, the delegation the child's ending segment ran as
 * (`endingContext`). Returns `signal`.
 */
export function carryChildEndingDelegation(signal: ResumeSignal, endingContext: AutomationContext | undefined): ResumeSignal {
    const act = endingActOf(endingContext);
    if (act) Object.assign(signal, { [CHILD_ENDING_DELEGATION]: act });
    return signal;
}

/**
 * The same, for a child resumed through its parent's id (the caller's
 * `callerSignal` was carried down to it): the child's segment ran as the
 * delegation that signal's decision names, or, when it names none, as the
 * one the child's stored context (`childContext`) carries and keeps.
 */
export function carryDelegatedChildEnding(signal: ResumeSignal, callerSignal: ResumeSignal, childContext: AutomationContext | undefined): ResumeSignal {
    const decider = callerSignal[RESUME_AUTHORITY_SERVICE] === true ? callerSignal.resumedBy : undefined;
    if (typeof decider !== 'string' || decider === '') return carryChildEndingDelegation(signal, childContext);
    const delegation = decisionDelegationOf(callerSignal);
    if (!delegation) {
        // A decision in person moves the child to its decider, who acts for
        // themselves, unless the decider is the child's own user.
        return childContext?.userId === decider ? carryChildEndingDelegation(signal, childContext) : signal;
    }
    const act: EndingAct = {
        resumedBy: decider,
        onBehalfOf: { userId: delegation.onBehalfOf.userId },
        ...(delegation.clientId ? { performedBy: { clientId: delegation.clientId } } : {}),
        permissions: [...delegation.ceiling],
        ...(typeof callerSignal.impersonatedBy === 'string' ? { impersonatedBy: callerSignal.impersonatedBy } : {}),
    };
    return Object.assign(signal, { [CHILD_ENDING_DELEGATION]: act });
}

/**
 * The signal whose decider a resumed segment honours: `signal` itself when
 * the owning service marked it, the delegation a child's ending act carried
 * to its parent, or `undefined`.
 *
 * A parent that already runs as that same delegation (the same person, the
 * same agent client) keeps its own context, on the narrower of the two
 * ceilings: its own stored ceiling, intersected with the ending act's. An
 * ending act whose ceiling holds every name the parent's does leaves the
 * parent exactly as it is; one that holds fewer bounds the parent's next
 * segment on what both hold. Never wider than the parent's own.
 */
export function decidingSignalOf(signal: ResumeSignal, context: AutomationContext | undefined): ResumeSignal | undefined {
    if (signal[RESUME_AUTHORITY_SERVICE] === true) return signal;
    const act = (signal as Record<symbol, unknown>)[CHILD_ENDING_DELEGATION] as EndingAct | undefined;
    if (!act) return undefined;
    const own = runOnBehalfOf(context);
    if (
        own
        && own.userId === act.onBehalfOf?.userId
        && context?.userId === act.resumedBy
        && clientOf(context) === act.performedBy?.clientId
    ) return narrowedOwnDelegation(context, act);
    return act as ResumeSignal;
}

/**
 * The same-delegation arm of {@link decidingSignalOf}: `undefined` (the
 * parent keeps its context) when the ending act's ceiling holds every name
 * the parent's stored ceiling does, else the parent's own delegation on the
 * intersection of the two.
 */
function narrowedOwnDelegation(context: AutomationContext | undefined, act: EndingAct): ResumeSignal | undefined {
    const stored = (context as SeededRunContext | undefined)?.permissions;
    const ownCeiling = Array.isArray(stored) ? stored.filter((p): p is string => typeof p === 'string') : [];
    const actCeiling = new Set(Array.isArray(act.permissions) ? act.permissions : []);
    const narrowed = ownCeiling.filter((p) => actCeiling.has(p));
    if (narrowed.length === ownCeiling.length) return undefined;
    const impersonatedBy = (context as SeededRunContext | undefined)?.impersonatedBy;
    return {
        resumedBy: act.resumedBy,
        onBehalfOf: { userId: act.onBehalfOf!.userId },
        ...(act.performedBy ? { performedBy: { clientId: act.performedBy.clientId } } : {}),
        permissions: narrowed,
        ...(typeof impersonatedBy === 'string' && impersonatedBy !== '' ? { impersonatedBy } : {}),
    } as ResumeSignal;
}
