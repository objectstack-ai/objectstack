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
 * The ending segment's own context decides, whoever resumed it and at any
 * depth: a child whose ending segment runs as a delegation (a delegated
 * decision's segment that a later system resume carries to its end included)
 * wakes its parent bounded as it; one whose ending segment runs for its own
 * user wakes its parent exactly as before, however it was ended. A child
 * resumed through its parent's id hands that context back on its result, and
 * the parent is bounded by what the child's ending segment ran as. A result
 * that hands back no context wakes the parent as a delegation for the child's
 * person on an empty ceiling.
 * A parent that already runs as a delegation for the same person keeps its
 * own context, on the narrower of its stored ceiling and the ending act's,
 * whichever agent client ended the child: never wider than its own.
 * An ending act for another person than the parent's (its delegator, else
 * its user) never moves the parent as that act: the parent continues as its
 * own person on an empty ceiling. Rule: an agent never moves another
 * person's run.
 * A parent woken bounded whose segment then strands is journalled on the
 * context that segment ran on, so a restore re-parks it bounded.
 *
 * The carried delegation rides under a module-private symbol: no transport
 * produces a symbol key, so a caller's signal cannot name one, and it is
 * honoured in place of the owning service's marker only here.
 */

import type { AutomationContext, AutomationResult, ResumeSignal } from '@objectstack/spec/contracts';
import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';
import { carryAdmittedSession } from '@objectstack/core';
import { answerLanguageOf, asTheRunKeeps } from './answer-language.js';
import { handUpPassedSteps } from './resume-judges.js';
import { handUpSuppliers, runValueSuppliers } from './run-value-suppliers.js';
import { runOnBehalfOf, type SeededRunContext } from './runtime-identity.js';
import type { SuspendedRun } from './engine.js';

/** The decision members a child's ending act carries to its parent. */
type EndingAct = Pick<ResumeSignal, 'resumedBy' | 'onBehalfOf' | 'performedBy' | 'permissions' | 'impersonatedBy'>;

const CHILD_ENDING_DELEGATION = Symbol('objectstack.automation.resume.childEndingDelegation');
/** The context a child's ending segment ran on, on the result its frame hands back. */
const CHILD_ENDING_CONTEXT = Symbol('objectstack.automation.resume.childEndingContext');

function clientOf(context: AutomationContext | undefined): string | undefined {
    const clientId = (context as SeededRunContext | undefined)?.performedBy?.clientId;
    return typeof clientId === 'string' && clientId !== '' ? clientId : undefined;
}

/**
 * The delegation the segment that ended a child ran as, read off that
 * segment's context, in the `ResumeSignal` members a decision names it with;
 * `undefined` when the segment ran for its own user. A delegation whose
 * acting user cannot be read is carried for its delegator on an empty
 * ceiling, never dropped.
 */
function endingActOf(context: AutomationContext | undefined): EndingAct | undefined {
    const onBehalfOf = runOnBehalfOf(context);
    if (!onBehalfOf) return undefined;
    const ctx = context as SeededRunContext;
    const clientId = clientOf(context);
    const impersonatedBy = typeof ctx.impersonatedBy === 'string' && ctx.impersonatedBy.trim() ? ctx.impersonatedBy.trim() : undefined;
    const readable = typeof ctx.userId === 'string' && ctx.userId !== '';
    return {
        resumedBy: readable ? ctx.userId as string : onBehalfOf.userId,
        onBehalfOf: { userId: onBehalfOf.userId },
        ...(clientId ? { performedBy: { clientId } } : {}),
        permissions: readable && Array.isArray(ctx.permissions) ? ctx.permissions.filter((p): p is string => typeof p === 'string') : [],
        ...(impersonatedBy ? { impersonatedBy } : {}),
    };
}

/**
 * Carry onto `signal`, the parent resume the engine built for a child that
 * ended, the delegation the child's ending segment ran as
 * (`endingContext`), the session that admitted it (`admitted-session.ts`,
 * `@objectstack/core`), the language it answered in (./answer-language.ts),
 * and the steps passed under it (./resume-judges.ts).
 * Returns `signal`.
 */
export function carryChildEndingDelegation(signal: ResumeSignal, endingContext: AutomationContext | undefined): ResumeSignal {
    const act = endingActOf(endingContext);
    if (act) Object.assign(signal, { [CHILD_ENDING_DELEGATION]: act });
    // The parent goes on in the same request: the session that admitted it goes with it.
    Object.assign(signal, carryAdmittedSession(endingContext, {}));
    // And so does the language of whoever waits for the answer.
    const locale = answerLanguageOf(endingContext);
    if (locale !== undefined) signal.locale = locale;
    handUpPassedSteps(signal, endingContext);
    // Its values came from the child's suppliers too (./run-value-suppliers.ts).
    return handUpSuppliers(signal, endingContext && runValueSuppliers(endingContext));
}

/**
 * Hand back, on a child's terminal `result`, the context its ending segment
 * ran on (`endingContext`). Returns `result`.
 */
export function withChildEndingContext<R extends AutomationResult>(result: R, endingContext: AutomationContext | undefined): R {
    return Object.assign(result, { [CHILD_ENDING_CONTEXT]: endingContext ?? null });
}

/** The context {@link withChildEndingContext} handed back on `childResult`; `undefined` when it handed back none. */
export function childEndingContextOf(childResult: AutomationResult): AutomationContext | undefined {
    return ((childResult as unknown as Record<symbol, unknown>)[CHILD_ENDING_CONTEXT] as AutomationContext | null | undefined) ?? undefined;
}

/**
 * The same as {@link carryChildEndingDelegation}, for a child resumed through
 * its parent's id: the delegation its ending segment ran as, read off the
 * result its frame handed back ({@link withChildEndingContext}), at any
 * depth. A result that hands back nothing carries a delegation for the
 * person the child's stored context (`childContext`) names, on an empty
 * ceiling: closed, never that stored context's own reach.
 */
export function carryResumedChildEnding(signal: ResumeSignal, childResult: AutomationResult, childContext: AutomationContext | undefined): ResumeSignal {
    const handed = (childResult as unknown as Record<symbol, unknown>)[CHILD_ENDING_CONTEXT];
    if (handed !== undefined) return carryChildEndingDelegation(signal, (handed as AutomationContext | null) ?? undefined);
    const act = closedActOf(childContext);
    if (act) Object.assign(signal, { [CHILD_ENDING_DELEGATION]: act });
    // Who answered the child since it parked is not known.
    return handUpSuppliers(signal, undefined);
}

/**
 * The ending act a child result that hands back no context carries: a
 * delegation for the person `childContext` names (its delegator, else its
 * user) on an empty ceiling; `undefined` when it names no person.
 */
function closedActOf(childContext: AutomationContext | undefined): EndingAct | undefined {
    const ctx = childContext as SeededRunContext | undefined;
    const person = runOnBehalfOf(childContext)?.userId ?? (typeof ctx?.userId === 'string' && ctx.userId !== '' ? ctx.userId : undefined);
    if (!person) return undefined;
    const clientId = clientOf(childContext);
    return { resumedBy: person, onBehalfOf: { userId: person }, ...(clientId ? { performedBy: { clientId } } : {}), permissions: [] };
}

/**
 * The run a stranded resume journals: a parent woken bounded as a child's
 * ending delegation is journalled on the context its segment ran on
 * (`segmentContext`), so a restore re-parks it bounded and a re-sent resume
 * runs bounded; any other run is journalled as it was stored.
 */
export function journalledRunOf(run: SuspendedRun, signal: ResumeSignal, segmentContext: AutomationContext): SuspendedRun {
    if (!(CHILD_ENDING_DELEGATION in signal) || segmentContext === run.context) return run;
    return { ...run, context: asTheRunKeeps(segmentContext) };
}

/**
 * The signal whose decider a resumed segment honours: `signal` itself when
 * the owning service marked it, the delegation a child's ending act carried
 * to its parent, or `undefined`.
 *
 * A parent that already runs as a delegation for the same person (whichever
 * agent client ended the child) keeps its own context, on the narrower of
 * the two ceilings: its own stored ceiling, intersected with the ending
 * act's. An ending act whose ceiling holds every name the parent's does
 * leaves the parent exactly as it is; one that holds fewer bounds the
 * parent's next segment on what both hold. Never wider than the parent's own.
 */
export function decidingSignalOf(signal: ResumeSignal, context: AutomationContext | undefined): ResumeSignal | undefined {
    if (signal[RESUME_AUTHORITY_SERVICE] === true) return signal;
    const act = (signal as Record<symbol, unknown>)[CHILD_ENDING_DELEGATION] as EndingAct | undefined;
    if (!act) return undefined;
    const person = act.onBehalfOf?.userId;
    const own = runOnBehalfOf(context);
    if (own && own.userId === person) return narrowedOwnDelegation(context, act);
    // Rule: an agent never moves another person's run. The parent's person is
    // its delegator, else its user ({@link runPersonOf}); an ending act for
    // another person continues the parent as its own person on an empty
    // ceiling, never as the act's delegation.
    const owner = runPersonOf(context);
    if (owner === undefined || owner === person) return act as ResumeSignal;
    return ownerOnEmptyCeiling(context, owner);
}

/**
 * The person a run belongs to: the person it acts for when it runs as a
 * delegation, else its own user; `undefined` when its context names neither
 * (a system run with no user).
 */
export function runPersonOf(context: AutomationContext | undefined): string | undefined {
    const delegator = runOnBehalfOf(context)?.userId;
    if (delegator) return delegator;
    const userId = (context as SeededRunContext | undefined)?.userId;
    return typeof userId === 'string' && userId !== '' ? userId : undefined;
}

/**
 * The agent client a run acts through when it runs as its person's
 * delegation; `undefined` for a run made in person or naming no client.
 */
export function runDelegatedClientOf(context: AutomationContext | undefined): string | undefined {
    return runOnBehalfOf(context) ? clientOf(context) : undefined;
}

/**
 * The other-person arm of {@link decidingSignalOf}: the parent continues as
 * its own person (`owner`) on an empty ceiling. A parent that runs as a
 * delegation keeps its own acting user and agent client; one its person
 * started in person continues as that person, bounded with no agent client.
 */
function ownerOnEmptyCeiling(context: AutomationContext | undefined, owner: string): ResumeSignal | undefined {
    if (runOnBehalfOf(context)) return narrowedOwnDelegation(context, { onBehalfOf: { userId: owner }, permissions: [] });
    const impersonatedBy = (context as SeededRunContext | undefined)?.impersonatedBy;
    return {
        resumedBy: owner,
        onBehalfOf: { userId: owner },
        permissions: [],
        ...(typeof impersonatedBy === 'string' && impersonatedBy !== '' ? { impersonatedBy } : {}),
    } as ResumeSignal;
}

/**
 * The same-person arm of {@link decidingSignalOf}: `undefined` (the parent
 * keeps its context) when the ending act's ceiling holds every name the
 * parent's stored ceiling does, else the parent's own delegation (its own
 * acting user and agent client) on the intersection of the two.
 */
function narrowedOwnDelegation(context: AutomationContext | undefined, act: EndingAct): ResumeSignal | undefined {
    const ctx = context as SeededRunContext | undefined;
    const stored = ctx?.permissions;
    const ownCeiling = Array.isArray(stored) ? stored.filter((p): p is string => typeof p === 'string') : [];
    const actCeiling = new Set(Array.isArray(act.permissions) ? act.permissions : []);
    const narrowed = ownCeiling.filter((p) => actCeiling.has(p));
    if (narrowed.length === ownCeiling.length) return undefined;
    const ownClient = clientOf(context);
    const impersonatedBy = ctx?.impersonatedBy;
    return {
        resumedBy: typeof ctx?.userId === 'string' && ctx.userId !== '' ? ctx.userId : act.onBehalfOf!.userId,
        onBehalfOf: { userId: act.onBehalfOf!.userId },
        ...(ownClient ? { performedBy: { clientId: ownClient } } : {}),
        permissions: narrowed,
        ...(typeof impersonatedBy === 'string' && impersonatedBy !== '' ? { impersonatedBy } : {}),
    } as ResumeSignal;
}
