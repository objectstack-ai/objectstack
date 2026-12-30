// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The items of a `map` step that names no object for them (`itemObject`): data,
 * so no row is loaded for them (`map-item-records.ts`, "The rule").
 *
 * One list is refused. An item's `id` reaches its flow through `input`, so where
 * somebody supplied values to the run and that flow, or a flow it calls, runs as
 * the system, a list with an `id` in it fails the step before an item starts.
 * Nothing is asked of the store. A called flow that is not found counts as one
 * that runs as the system. A run nobody supplied values to goes on.
 */

import type { FlowParsed } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import type { MapItemRecords } from './map-item-records.js';
import { runValueSuppliers } from './run-value-suppliers.js';
import { subflowTargets } from './subflow-guards.js';

const NEEDS_AN_OBJECT =
    'an item carries an `id`, the step names no object for it, and the flow it starts, or a flow that one calls, runs as the system. '
    + 'Declare `itemObject` with the object of the rows, or hand the rows on without the key `id`.';

/** Whether `flow`, or a flow a step of it calls at any depth, runs as the system. */
function reachesSystem(flows: ReadonlyMap<string, FlowParsed>, flow: FlowParsed | null | undefined): boolean {
    const read = new Set<FlowParsed>();
    const pending: Array<FlowParsed | null | undefined> = [flow];
    while (pending.length > 0) {
        const next = pending.pop();
        if (!next || next.runAs === 'system') return true;
        if (read.has(next)) continue;
        read.add(next);
        pending.push(...subflowTargets(next).map((name) => flows.get(name)));
    }
    return false;
}

/** What `mapItemRecords` is for records, for a step whose items are data: `itemFlow` is the flow each starts. */
export function mapDataItems(
    flows: ReadonlyMap<string, FlowParsed>,
    label: string,
    itemFlow: FlowParsed | null | undefined,
    context: AutomationContext | undefined,
): MapItemRecords {
    return {
        async load(ids) {
            const supplied = runValueSuppliers(context).some((supplier) => supplier.kind !== 'system');
            return ids.length > 0 && supplied && reachesSystem(flows, itemFlow)
                ? { refused: { success: false, error: `${label}: ${NEEDS_AN_OBJECT}` } }
                : { rows: new Map() };
        },
    };
}
