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
 *    asked; everybody else is. They are asked where one of these flows has a
 *    step that a service alone lets go on, as `approval` has: the run goes on
 *    from there as the person that service names.
 *  - Somebody who came after the run's start is asked about an input only where
 *    their values can be in it (`value-reach.ts`), input by input.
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

import { parseCelToAst } from '@objectstack/formula';
import { flowRecordReads, hidesSteps, madeOfItemIds, mapPlaces, type FlowRecordRead } from '@objectstack/metadata-core';
import { collectFlowGraphs } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { mergeValueSuppliers, valueSupplierOf, type ValueSupplier } from '@objectstack/core';
import type { ChildFlowStartAdmissionHost } from './child-flow-start-admission.js';
import type { ExtensionsModule } from './engine-extensions.js';
import { flowRunKey } from './flow-slots.js';
import { runValueSuppliers, suppliersWhoCanReach } from './run-value-suppliers.js';
import { subflowTargets } from './subflow-guards.js';
import { holdsNoId, inputWithAnItemId, type ItemIds, type ItemStart } from './handed-on-item-ids.js';
import { readForSuppliers, rowIdOf, type HandedRecordRefusal, type SupplierReadsHost } from './supplier-record-reads.js';
import { inputReads, listReads } from './value-reach.js';

const notReadable = (object: string) =>
    `an input names a record of '${object}' that a person who supplied values to this run cannot read, or that does not exist.`;
const notAnId = (object: string, input: string) =>
    `the input '${input}' names a record of '${object}' by a value that is neither text nor a whole number. `
    + 'Hand on the id of the row.';
const tooManyPlaces = (flowName: string, input: string) =>
    `the flow '${flowName}' reads the ids of records in its input '${input}' at more places than can be checked. `
    + 'In it, and in the flows it calls, give each loop an item variable of its own, set no variable to a member of itself in a loop, and split a very large flow.';
const tooManyWays = (flowName: string, input: string) =>
    `the flow '${flowName}' comes to the ids of records in its input '${input}' in more ways than can be checked. `
    + 'In it, and in the flows it calls, set a variable from another one in fewer steps.';
const needsAnObject = (input: string, via: string | undefined) =>
    `the input '${input}' hands on an item's own \`id\`, or a value made of it${via === undefined ? '' : `, from the variable '${via}'`}, the step names no object for the item, and the flow it starts, or a flow that one calls, runs as the system. `
    + 'Declare `itemObject` with the object of the rows. An item that names no stored row carries no `id`.';
const ITEM_ID_IS_NONE =
    'an item\'s `id` is neither text nor a whole number. Give the item the id of its row. An item that names no stored row carries no `id`.';

/** The step that calls the flow. */
export interface HandedOnStep {
    /** The step's name in an error. */
    label: string;
    /** The called flow, as the step names it. */
    flowName: string;
    /** The step's config: its `input`, and for a `map` its `collection`. */
    config: Readonly<Record<string, unknown>>;
    /** For a `map` that names no object for its items: their ids, and what it hands on. */
    items?: ItemIds;
}

/** One start of the called flow; `item` is the item of a `map` step it is for. */
export type HandedOn = ItemStart;

/** Rows the step has read already for everybody whose values can be in its list. */
export interface ReadRows { object: string; ids: { has(id: string): boolean } }

/** The question a step asks about the inputs it hands on, for one entry of the step. */
export interface HandedOnRecordIds {
    /** The inputs to start the called flow with, one for each of `starts`, or why none of them may start. */
    admit(starts: readonly HandedOn[], read?: ReadRows): Promise<{ params: Array<Record<string, unknown>> } | { refused: HandedRecordRefusal }>;
}

/** The engine's members that say which flow a name means to a run, and what a step of a type may do. */
export type CalledFlowsHost = Pick<ChildFlowStartAdmissionHost, 'resolveFlowCallOfRun' | 'flows'> & {
    readonly steps: Pick<ExtensionsModule, 'resolveCanonicalDescriptor' | 'readNodeExecutors'>;
};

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
    let actor: CalledFlowsActor | undefined;
    const actsAs = () => actor ??= whoTheyActAs(flows, step.flowName, context);
    const runsAsSystem = () => actsAs() === 'system';

    /** The reads of the called flow, and whom they are asked of; none where that is nobody. */
    const readsToAsk = () => asked ??= (() => {
        const reads = readsOfCalled(flows, step.flowName, context);
        const of = reads.length === 0 ? [] : actsAs() === 'user' ? withoutOwn(suppliers, context) : suppliers;
        return { of, reads: of.length === 0 ? [] : reads };
    })();

    const isAmong = (all: readonly ValueSupplier[]) => (supplier: ValueSupplier): boolean => mergeValueSuppliers(all, [supplier]).length === all.length;
    /** Those asked whose values can be in the input `input`. */
    const askedOf = (input: string): readonly ValueSupplier[] => askedBy.get(input) ?? askedBy
        .set(input, readsToAsk().of.filter(isAmong(suppliersWhoCanReach(context, inputReads(step.config, input))))).get(input)!;
    const askedBy = new Map<string, readonly ValueSupplier[]>();

    /** What the definition of the flow the step is in makes of its items' ids. */
    let slots: ReturnType<typeof madeOfItemIds> | undefined;
    const madeOf = (input: string) => {
        const { config } = step.items!;
        const own = flowRunKey(context);
        slots ??= madeOfItemIds(own === undefined ? undefined : flows.flows.get(own), config, parseCelToAst);
        return slots((config.input as Record<string, unknown>)[input]);
    };

    return {
        async admit(starts, known) {
            const params = starts.map((start) => start.params);
            if (suppliers.length === 0) return { params };
            /** The ids to read, by object and by whom they are asked of. */
            const wanted = new Map<string, { object: string; ids: Set<string>; of: readonly ValueSupplier[] }>();
            let bad: FlowRecordRead | undefined;
            const { reads } = readsToAsk();
            const knownBy = known && isAmong(suppliersWhoCanReach(context, listReads(step.config)));
            for (const read of reads) {
                if (read.unfollowed) {
                    if (params.every((bag) => bag[read.input] === undefined || bag[read.input] === null || bag[read.input] === '')) continue;
                    return { refused: { success: false, error: `${label}: ${(read.ways ? tooManyWays : tooManyPlaces)(step.flowName, read.input)}` } };
                }
                const asks = askedOf(read.input);
                const key = JSON.stringify([read.object, asks]);
                const { ids } = wanted.get(key) ?? wanted.set(key, { object: read.object, ids: new Set<string>(), of: asks }).get(key)!;
                // Somebody whose values are in this input, and not in the list, was not asked yet.
                const isRead = known?.object === read.object && asks.every(knownBy!) ? known.ids : undefined;
                const visit = (value: unknown): unknown => {
                    if (value === undefined || value === null || value === '') return value;
                    // A lookup field of a screen may hold several.
                    if (read.screenField && Array.isArray(value)) return value.map(visit);
                    const id = rowIdOf(value);
                    if (id === undefined) bad ??= read;
                    else if (!isRead?.has(id)) ids.add(id);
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
                const found = inputWithAnItemId(starts, step.items, reads, madeOf);
                if (found) return { refused: { success: false, error: `${label}: ${needsAnObject(found.input, found.via)}` } };
            }
            for (const { object, ids, of } of wanted.values()) {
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

/** Whom called flows act as: the system, or may; the run's own user, and from some step on another person, or may; that user alone. */
type CalledFlowsActor = 'system' | 'another' | 'user';

/**
 * Whom the flow `flowName` means to the run of `context`, and the flows its
 * steps call at any depth, act as. One that is not found, or whose steps are
 * not all listed, may be the system's. Each name is resolved for the flow
 * that calls it, as its own run would: two packages may ship one name.
 */
function whoTheyActAs(host: CalledFlowsHost, flowName: string, context: AutomationContext | undefined): CalledFlowsActor {
    let actor: CalledFlowsActor = 'user';
    const read = new Set<string>();
    const pending: Array<{ name: string; by: AutomationContext | undefined }> = [{ name: flowName, by: context }];
    for (let call = pending.pop(); call; call = pending.pop()) {
        const resolved = host.resolveFlowCallOfRun(call.name, call.by);
        const flow = 'key' in resolved ? host.flows.get(resolved.key) : undefined;
        if (!('key' in resolved) || !flow || flow.runAs === 'system' || hidesSteps(flow)) return 'system';
        if (read.has(resolved.key)) continue;
        read.add(resolved.key);
        if (collectFlowGraphs(flow).some(({ nodes }) => nodes.some(({ type }) => goesOnAsAnother(host, type)))) actor = 'another';
        const by = { flowName: resolved.key } as AutomationContext;
        pending.push(...subflowTargets(flow).map((name) => ({ name, by })));
    }
    return actor;
}

/**
 * Whether a run may go on from a step of `type` as another person: only the
 * service that owns a pause names one (`resolveDecisionSegmentContext`), so not
 * where the type declares that anybody may resume it, or that it never pauses.
 */
function goesOnAsAnother({ steps }: CalledFlowsHost, type: string): boolean {
    const descriptor = steps.resolveCanonicalDescriptor(type);
    return descriptor ? descriptor.supportsPause === true && descriptor.resumeAuthority !== 'any' : steps.readNodeExecutors().has(type);
}
