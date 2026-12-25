// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which flows no person may start by name, one definition for every reader
 * (objectstack#42846).
 *
 * The runtime refuses such a start at every door that starts a flow by name
 * (rule 1 of `flow-start-admission.ts`, `@objectstack/runtime`), and Studio
 * leaves such a flow out of the list an action's flow is picked from, so an
 * author is not offered a button that fails on every press. It lives here
 * because the two cannot import each other: the runtime never reaches a
 * browser. ⛔ A second copy of the type set, at a door or in a list, is the
 * defect by construction.
 */

import type { FlowParsed } from '@objectstack/spec/automation';

/**
 * The three flow types that start on their OWN trigger — or as a sub-flow
 * called from a parent flow's `subflow` node — and never as an entry: an
 * `autolaunched` flow has no trigger of its own beyond a parent or an engine
 * event, a `record_change` flow starts on a write, and a `schedule` flow on
 * its cadence. Bound to the spec's `Flow.type` enum at compile time, so a
 * member the spec drops reds this line.
 *
 * `screen` and `api` are deliberately NOT here: they are entries the author
 * designed for users and API callers, and an elevated one is the author's
 * explicit choice (ADR-0073 D2), reviewable at publish.
 */
export const SELF_TRIGGERED_FLOW_TYPES: ReadonlySet<FlowParsed['type']> = new Set(
    ['autolaunched', 'record_change', 'schedule'] as const satisfies readonly FlowParsed['type'][],
);

/**
 * Whether a flow definition is elevated AND self-triggered, judged on the
 * declaration alone: no caller but the system itself may start it by name,
 * whatever permissions they hold. The two keys are read as they are served, so
 * a row nobody parsed is judged too: an unknown or absent type is not one of
 * the three.
 */
export function isElevatedSelfTriggered(flow: { type?: unknown; runAs?: unknown }): boolean {
    return flow.runAs === 'system' && (SELF_TRIGGERED_FLOW_TYPES as ReadonlySet<unknown>).has(flow.type);
}
