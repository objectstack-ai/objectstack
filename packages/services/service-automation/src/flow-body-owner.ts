// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whose flow a run executes, for what its data nodes write
 * (`app-automation-owner.ts`, `@objectstack/core`).
 *
 * Asked of the exact parsed body the run executes, never of the name it was
 * started by: a run resumed after its flow was edited runs the version it
 * began on. {@link noteFlowBodyOwner} files the reader with the body as it is
 * registered; a body the engine did not register (an old version read back
 * from the stored history, a dry run's copy) has none, and its owner is not
 * established.
 *
 * {@link stampFlowBodyOwner} writes the answer on the run's context at every
 * start and every resume, whatever that context brought: a `subflow` or `map`
 * child inherits its parent's context, a flow an action starts may inherit the
 * action's, and a suspended run's stored context keeps no symbol.
 */

import { shippedByPackage, storedInEnvironment, withAppAutomationOwner, type AppAutomationOwner } from '@objectstack/core';
import type { FlowContender } from './engine-registration.js';
import type { FlowSlotsModule } from './engine-flow-slots.js';

/** The two readings of the registry the owner of a stored flow is checked against. */
type FlowHolders = Pick<FlowSlotsModule, 'durableFlowHolder' | 'packagedFlowSlotOwner'>;

/** By parsed body, so a replaced or withdrawn body takes its reader with it. */
const OWNERS = new WeakMap<object, () => AppAutomationOwner | undefined>();

/**
 * File whose flow the body `flow`, registered under `name` from `arm`, is. A
 * reader, not an answer: a stored flow's package is asked of the registry when
 * the run starts.
 */
export function noteFlowBodyOwner(flow: object, name: string, arm: FlowContender, holders: () => FlowHolders): void {
    OWNERS.set(flow, () => ownerOfArm(name, arm, holders()));
}

/** `context` owned by the owner of `flow`, or by none where it is not established. A fresh copy when that changes it. */
export function stampFlowBodyOwner<T extends object>(context: T, flow: object): T {
    return withAppAutomationOwner(context, OWNERS.get(flow)?.());
}

/**
 * The package that ships the flow, the pair a declared override is stored in,
 * or the stored flow's package or the environment, as the registry holds it.
 * `undefined` for a flow registered in code with no source: its arm looks like
 * a stored one's, and the registry holds no such flow.
 */
function ownerOfArm(name: string, arm: FlowContender, holders: FlowHolders): AppAutomationOwner | undefined {
    if (arm.source === 'package') return shippedByPackage(arm.packageId);
    if (arm.source === 'override') return arm.packageId ? storedInEnvironment(arm.packageId) : undefined;
    const packageId = arm.holder ?? arm.packageId ?? null;
    return holdsStoredFlow(name, packageId, holders) ? storedInEnvironment(packageId) : undefined;
}

/** Does the registry hold a STORED flow `name` of package `packageId` (`null`: of the environment, in no package)? */
function holdsStoredFlow(name: string, packageId: string | null, holders: FlowHolders): boolean {
    if (packageId !== null && holders.packagedFlowSlotOwner(name, packageId) !== undefined) return false;
    const held = holders.durableFlowHolder(name);
    const found = held?.status === 'resolved' ? [held.holder] : held?.status === 'refused' ? held.candidates : [];
    return found.some((holder) =>
        packageId === null ? holder.kind === 'environment' : holder.kind === 'package' && holder.packageId === packageId);
}
