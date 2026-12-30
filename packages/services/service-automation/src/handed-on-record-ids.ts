// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record ids a `subflow` or a `map` step hands to the flow it calls.
 *
 * ## The rule
 *
 * A flow works on a row a person sent only if that person may read it. The
 * called flow's own definition says which of its inputs it reads as the id of a
 * row, and of which object (`flow-record-reads.ts`, `@objectstack/metadata-core`:
 * the walk the doors that start a flow by name ask too). Before the called flow
 * starts, each id that stands at such a place is read once for each supplier of
 * the run's values (`supplier-record-reads.ts`).
 *
 *  - An id is text or a whole number. A whole number is read as its text and
 *    handed on as that text where somebody is asked, so what is handed on is
 *    what was read. Empty text and `null` name no record. Any other value
 *    there fails the step.
 *  - Where the called flow and every flow it calls, at any depth, run as the
 *    user, each reads the row as that user itself, so the run's own user is not
 *    asked; everybody else is.
 *  - A run whose every supplier is nobody, on a positive mark, asks nobody.
 *    Where nobody is asked, the inputs go on as they are.
 *  - An input the called flow reads ids in at more places than the walk follows
 *    fails the step, where somebody is to be asked.
 *
 * Where the called flow shows no object for an input, the step goes on: the
 * author declares `objectName` on that input, and `objectstack validate` asks
 * for it. One case stops: a `map` that names no object for its items
 * (`itemObject`) and hands on an item's own `id`, or what is made of one
 * (`handed-on-item-ids.ts`), whose flow, or a flow that one calls, runs as the
 * system, and whose object nothing in it shows. An item of such a step whose
 * `id` is neither text nor a whole number stops it too. A called flow that is
 * not found, or whose steps are nested too deep to be listed, counts as one that
 * runs as the system.
 */

import { flowRecordReads, hidesSteps, mapPlaces, type FlowRecordRead } from '@objectstack/metadata-core';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { mergeValueSuppliers, valueSupplierOf, type ValueSupplier } from '@objectstack/core';
import type { ChildFlowStartAdmissionHost } from './child-flow-start-admission.js';
import { runValueSuppliers } from './run-value-suppliers.js';
import { subflowTargets } from './subflow-guards.js';
import { holdsNoId, inputWithAnItemId, type ItemIds, type ItemStart } from './handed-on-item-ids.js';
import { readForSuppliers, rowIdOf, type HandedRecordRefusal, type SupplierReadsHost } from './supplier-record-reads.js';

const notReadable = (object: string) =>
    `an input names a record of '${object}' that a person who supplied values to this run cannot read, or that does not exist.`;
const notAnId = (object: string, input: string) =>
    `the input '${input}' names a record of '${object}' by a value that is neither text nor a whole number. `
    + 'Hand on the id of the row.';
const tooManyPlaces = (flowName: string, input: string) =>
    `the flow '${flowName}' reads the ids of records in its input '${input}' at more places than can be checked. `
    + 'In it, and in the flows it calls, give each loop an item variable of its own, and set no variable to a member of itself in a loop.';
const needsAnObject = (input: string) =>
    `the input '${input}' hands on an item's own \`id\`, or a value made of it, the step names no object for the item, and the flow it starts, or a flow that one calls, runs as the system. `
    + 'Declare `itemObject` with the object of the rows. An item that names no stored row carries no `id`.';
const ITEM_ID_IS_NONE =
    'an item\'s `id` is neither text nor a whole number. Give the item the id of its row. An item that names no stored row carries no `id`.';

/** The step that calls the flow. */
export interface HandedOnStep {
    /** The step's name in an error. */
    label: string;
    /** The called flow, as the step names it. */
    flowName: string;
    /** For a `map` that names no object for its items: their ids, and what it hands on. */
    items?: ItemIds;
}

/** One start of the called flow; `item` is the item of a `map` step it is for. */
export type HandedOn = ItemStart;

/** Rows the step has read already for every supplier of the run's values. */
export interface ReadRows { object: string; ids: { has(id: string): boolean } }

/** The question a step asks about the inputs it hands on, for one entry of the step. */
export interface HandedOnRecordIds {
    /** The inputs to start the called flow with, one for each of `starts`, or why none of them may start. */
    admit(starts: readonly HandedOn[], read?: ReadRows): Promise<{ params: Array<Record<string, unknown>> } | { refused: HandedRecordRefusal }>;
}

/** The engine's members that say which flow a name means to a run. */
export type CalledFlowsHost = Pick<ChildFlowStartAdmissionHost, 'resolveFlowCallOfRun' | 'flows'>;

/** The question `step` asks in the run of `context`. */
export function handedOnRecordIds(
    host: SupplierReadsHost,
    flows: CalledFlowsHost,
    step: HandedOnStep,
    context: AutomationContext | undefined,
): HandedOnRecordIds {
    const { label } = step;
    const suppliers = runValueSuppliers(context).filter((supplier) => supplier.kind !== 'system');
    let asked: { reads: readonly FlowRecordRead[]; of: readonly ValueSupplier[] } | undefined;
    let system: boolean | undefined;
    const runsAsSystem = () => system ??= reachesSystem(flows, step.flowName, context);

    /** The reads of the called flow, and whom they are asked of; none where that is nobody. */
    const readsToAsk = () => asked ??= (() => {
        const reads = readsOfCalled(flows, step.flowName, context);
        const of = reads.length === 0 ? [] : runsAsSystem() ? suppliers : withoutOwn(suppliers, context);
        return { of, reads: of.length === 0 ? [] : reads };
    })();

    return {
        async admit(starts, known) {
            const params = starts.map((start) => start.params);
            if (suppliers.length === 0) return { params };
            /** The ids to read, by object. */
            const wanted = new Map<string, Set<string>>();
            let bad: FlowRecordRead | undefined;
            const { reads, of } = readsToAsk();
            for (const read of reads) {
                if (read.unfollowed) {
                    if (params.every((bag) => bag[read.input] === undefined || bag[read.input] === null || bag[read.input] === '')) continue;
                    return { refused: { success: false, error: `${label}: ${tooManyPlaces(step.flowName, read.input)}` } };
                }
                const ids = wanted.get(read.object) ?? wanted.set(read.object, new Set<string>()).get(read.object)!;
                const visit = (value: unknown): unknown => {
                    if (value === undefined || value === null || value === '') return value;
                    // A lookup field of a screen may hold several.
                    if (read.screenField && Array.isArray(value)) return value.map(visit);
                    const id = rowIdOf(value);
                    if (id === undefined) bad ??= read;
                    else if (known?.object !== read.object || !known.ids.has(id)) ids.add(id);
                    return id ?? value;
                };
                for (const [at, bag] of params.entries()) {
                    if (!Object.prototype.hasOwnProperty.call(bag, read.input)) continue;
                    params[at] = { ...bag, [read.input]: mapPlaces(bag[read.input], read.path, visit) };
                }
            }
            if (bad) return { refused: { success: false, error: `${label}: ${notAnId(bad.object, bad.input)}` } };
            if (step.items && step.items.inputs.length > 0 && runsAsSystem()) {
                if (step.items.ids.some(holdsNoId)) return { refused: { success: false, error: `${label}: ${ITEM_ID_IS_NONE}` } };
                const input = inputWithAnItemId(starts, step.items, reads);
                if (input !== undefined) return { refused: { success: false, error: `${label}: ${needsAnObject(input)}` } };
            }
            for (const [object, ids] of wanted) {
                const answer = await readForSuppliers(host, context, { label, object, ids: [...ids], suppliers: of, notReadable: notReadable(object) });
                if ('refused' in answer) return answer;
            }
            return { params };
        },
    };
}

/** `suppliers` without the user the run acts for now. Nobody the run cannot name is ever that user. */
function withoutOwn(suppliers: readonly ValueSupplier[], context: AutomationContext | undefined): readonly ValueSupplier[] {
    const own = valueSupplierOf(context);
    return suppliers.filter((supplier) => supplier.kind === 'unknown' || mergeValueSuppliers([own, supplier]).length > 1);
}

/** What the flow `flowName` means to the run of `context` reads of its inputs. A flow that is not found reads nothing. */
function readsOfCalled(host: CalledFlowsHost, flowName: string, context: AutomationContext | undefined): FlowRecordRead[] {
    const flowOf = (name: string, by: AutomationContext | undefined) => {
        const resolved = host.resolveFlowCallOfRun(name, by);
        const flow = 'key' in resolved ? host.flows.get(resolved.key) : undefined;
        return 'key' in resolved && flow ? { key: resolved.key, flow } : null;
    };
    const root = flowOf(flowName, context);
    return root ? flowRecordReads(root, ({ name, caller }) => flowOf(name, { flowName: caller } as AutomationContext)) : [];
}

/**
 * Whether the flow `flowName` means to the run of `context`, or a flow a step of
 * it calls at any depth, runs as the system, or may: its steps are not all
 * listed. Each name is resolved for the flow
 * that calls it, as its own run would: two packages may ship one name.
 */
function reachesSystem(host: CalledFlowsHost, flowName: string, context: AutomationContext | undefined): boolean {
    const read = new Set<string>();
    const pending: Array<{ name: string; by: AutomationContext | undefined }> = [{ name: flowName, by: context }];
    for (let call = pending.pop(); call; call = pending.pop()) {
        const resolved = host.resolveFlowCallOfRun(call.name, call.by);
        const flow = 'key' in resolved ? host.flows.get(resolved.key) : undefined;
        if (!('key' in resolved) || !flow || flow.runAs === 'system' || hidesSteps(flow)) return true;
        if (read.has(resolved.key)) continue;
        read.add(resolved.key);
        const by = { flowName: resolved.key } as AutomationContext;
        pending.push(...subflowTargets(flow).map((name) => ({ name, by })));
    }
    return false;
}
