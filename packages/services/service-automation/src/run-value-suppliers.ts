// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who supplied the values a run works on (`value-suppliers.ts`,
 * `@objectstack/core`), kept with the run.
 *
 * The list rides on the run's context under an engine-owned key. No node
 * writes the context, no resume reaches it, and no door copies the key from a
 * request, so nothing but this module sets it. It is stored with a parked run.
 *
 *  - A run with no parent begins with its starter: the person, agent or guest
 *    that started it or whose write fired it, or nobody on a positive mark. One
 *    fired by a write of another run begins with that run's whole list, which
 *    rides on the run's data context (`resolveRunDataContext`).
 *  - A `subflow` or `map` child begins with its parent's whole list.
 *  - A resume that carries data adds whoever sent it, as the door said. One
 *    that carries data and whose door said nothing adds `unknown`.
 *  - A child's end hands its list up, with the outputs it hands over.
 */

import {
    STARTED_BY_KEY,
    mergeValueSuppliers,
    readValueSuppliers,
    valueSupplierOf,
    valueSuppliersOn,
    type ValueSupplier,
} from '@objectstack/core';
import type { AutomationContext, ResumeSignal } from '@objectstack/spec/contracts';
import type { StepLogEntry } from './engine-run-log.js';
import { isEngineBuilt } from './engine-resume.js';
import { hasParentRun, isResumed } from './root-run.js';
import { runBeganForGuest, runGuestOrganization } from './runtime-identity.js';
import { VALUE_SUPPLIERS_CONTEXT_KEY, stampedValueSuppliers } from './value-suppliers-key.js';

/** On an engine-built signal: the suppliers of the run whose end it tells. */
const CHILD_SUPPLIERS = Symbol('objectstack.automation.resume.childValueSuppliers');

/** The steps a run can pause at. */
const PAUSING_STEPS: ReadonlySet<string> = new Set(['screen', 'wait', 'approval', 'approval_revise', 'subflow', 'map']);

const UNKNOWN: ValueSupplier = { kind: 'unknown' };

function withSuppliers(context: AutomationContext, suppliers: readonly ValueSupplier[]): AutomationContext {
    return { ...context, [VALUE_SUPPLIERS_CONTEXT_KEY]: suppliers } as AutomationContext;
}

/** Who started the run of `context`, which no decision has moved to another user. */
function starterOf(context: AutomationContext | undefined): ValueSupplier[] {
    const told = (context as Record<string, unknown> | undefined)?.[STARTED_BY_KEY];
    const starters = told === undefined
        ? [valueSupplierOf(context?.startedBySystem === true ? { ...context, isSystem: true } : context)]
        : readValueSuppliers(Array.isArray(told) && told.length > 0 ? told : [told])!;
    // A run a guest's write began is the guest's, whoever else it names.
    return runBeganForGuest(context) && !starters.some(({ kind }) => kind === 'guest')
        ? mergeValueSuppliers([{ kind: 'guest', ...runGuestOrganization(context) }], starters.filter(({ kind }) => kind === 'person' || kind === 'agent'))
        : starters;
}

/** Who supplied the values of the run of `context`. Never empty. */
export function runValueSuppliers(context: AutomationContext | undefined): readonly ValueSupplier[] {
    const list = stampedValueSuppliers(context);
    return list && list.length > 0 ? list : [UNKNOWN];
}

/** Stamp the list a run begins with onto its own context, at run setup. */
export function stampValueSuppliers(runContext: AutomationContext): void {
    const begins = hasParentRun(runContext) ? (stampedValueSuppliers(runContext) ?? [UNKNOWN]) : starterOf(runContext);
    (runContext as Record<string, unknown>)[VALUE_SUPPLIERS_CONTEXT_KEY] = begins;
}

/**
 * The list of a run parked before runs kept one: its starter, where its record
 * shows that nobody has resumed it. Its record names no resumer, so for every
 * other such run, and for a child, whose parents it does not tell of, one more
 * supplier is `unknown`.
 */
function suppliersOfEarlierRun(run: { context: AutomationContext; steps: readonly StepLogEntry[] }): ValueSupplier[] {
    const { context, steps } = run;
    const decided = Object.prototype.hasOwnProperty.call(context ?? {}, 'triggerUserId');
    const pausedBefore = steps.slice(0, -1).some((step) => PAUSING_STEPS.has(step.nodeType));
    if (decided || pausedBefore || isResumed(context) || hasParentRun(context)) return [UNKNOWN];
    return starterOf(context);
}

const hasValues = (bag: Record<string, unknown> | undefined): boolean => Object.keys(bag ?? {}).length > 0;

/** Whom `signal` adds: a called run's suppliers, or whoever sent the data it carries. */
function addedBy(signal: ResumeSignal): readonly ValueSupplier[] {
    const ofChild = (signal as Record<symbol, unknown>)[CHILD_SUPPLIERS];
    if (isEngineBuilt(signal)) return Array.isArray(ofChild) ? (ofChild as ValueSupplier[]) : [];
    if (!hasValues(signal.variables) && !hasValues(signal.output)) return [];
    return valueSuppliersOn(signal) ?? [UNKNOWN];
}

/**
 * `context`, the segment's own copy of what `run` was stored with, with the
 * suppliers `signal` adds.
 */
export function withResumeSuppliers(
    context: AutomationContext,
    run: { context: AutomationContext; steps: readonly StepLogEntry[] },
    signal: ResumeSignal,
): AutomationContext {
    return withSuppliers(context, mergeValueSuppliers(stampedValueSuppliers(run.context) ?? suppliersOfEarlierRun(run), addedBy(signal)));
}

/**
 * Hand `suppliers` up on `signal`, the parent resume the engine built for a
 * run that ended. Returns `signal`.
 */
export function handUpSuppliers(signal: ResumeSignal, suppliers: readonly ValueSupplier[] | undefined): ResumeSignal {
    return Object.assign(signal, { [CHILD_SUPPLIERS]: suppliers ?? [UNKNOWN] });
}

/** The suppliers a called run's end handed up on `signal`, for the result kept with the pause. */
export function handedUpSuppliers(signal: ResumeSignal): ValueSupplier[] | undefined {
    return readValueSuppliers((signal as Record<symbol, unknown>)[CHILD_SUPPLIERS]);
}
