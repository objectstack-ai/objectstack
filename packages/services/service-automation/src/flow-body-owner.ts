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

import { withAppAutomationOwner, type AppAutomationOwner } from '@objectstack/core';

/** By parsed body, so a replaced or withdrawn body takes its reader with it. */
const OWNERS = new WeakMap<object, () => AppAutomationOwner | undefined>();

/**
 * File `read` as the answer to whose flow `flow` is. A reader, not an answer:
 * a stored flow's package is asked of the registry when the run starts.
 */
export function noteFlowBodyOwner(flow: object, read: () => AppAutomationOwner | undefined): void {
    OWNERS.set(flow, read);
}

/** `context` owned by the owner of `flow`, or by none where it is not established. A fresh copy when that changes it. */
export function stampFlowBodyOwner<T extends object>(context: T, flow: object): T {
    return withAppAutomationOwner(context, OWNERS.get(flow)?.());
}
