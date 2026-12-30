// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The items of a `map` step that names no object for them (`itemObject`): data,
 * so no row is loaded for them (`map-item-records.ts`, "The rule").
 *
 * One list is refused. An item's `id` reaches its flow through `input`, so where
 * somebody supplied values to the run and that flow, or a flow it calls, runs as
 * the system, a list with an `id` in it, whatever its value, fails the step
 * before an item starts: rows need `itemObject`, and an item that names no
 * stored row carries no `id`.
 * Nothing is asked of the store. A called flow that is not found counts as one
 * that runs as the system. A run nobody supplied values to goes on.
 */

import type { AutomationContext } from '@objectstack/spec/contracts';
import type { ChildFlowStartAdmissionHost } from './child-flow-start-admission.js';
import type { MapItemRecords, MapItemRecordsStep } from './map-item-records.js';
import { runValueSuppliers } from './run-value-suppliers.js';
import { subflowTargets } from './subflow-guards.js';

const NEEDS_AN_OBJECT =
    'an item carries an `id`, the step names no object for it, and the flow it starts, or a flow that one calls, runs as the system. '
    + 'Declare `itemObject` with the object of the rows. An item that names no stored row carries no `id`.';

/** The engine's members this module reads. */
export type MapDataItemsHost = Pick<ChildFlowStartAdmissionHost, 'resolveFlowCallOfRun' | 'flows'>;

/**
 * Whether the flow `flowName` means to the run of `context`, or a flow a step of
 * it calls at any depth, runs as the system. Each name is resolved for the flow
 * that calls it, as its own run would: two packages may ship one name.
 */
function reachesSystem(host: MapDataItemsHost, flowName: string, context: AutomationContext | undefined): boolean {
    const read = new Set<string>();
    const pending: Array<{ name: string; by: AutomationContext | undefined }> = [{ name: flowName, by: context }];
    for (let call = pending.pop(); call; call = pending.pop()) {
        const resolved = host.resolveFlowCallOfRun(call.name, call.by);
        const flow = 'key' in resolved ? host.flows.get(resolved.key) : undefined;
        if (!('key' in resolved) || !flow || flow.runAs === 'system') return true;
        if (read.has(resolved.key)) continue;
        read.add(resolved.key);
        const by = { flowName: resolved.key } as AutomationContext;
        pending.push(...subflowTargets(flow).map((name) => ({ name, by })));
    }
    return false;
}

/** What `mapItemRecords` is for records, for a step whose items are data. */
export function mapDataItems(
    host: MapDataItemsHost,
    step: Pick<MapItemRecordsStep, 'label' | 'flowName'>,
    context: AutomationContext | undefined,
): MapItemRecords {
    return {
        async load(ids) {
            const supplied = runValueSuppliers(context).some((supplier) => supplier.kind !== 'system');
            return ids.length > 0 && supplied && reachesSystem(host, step.flowName, context)
                ? { refused: { success: false, error: `${step.label}: ${NEEDS_AN_OBJECT}` } }
                : { rows: new Map() };
        },
    };
}
