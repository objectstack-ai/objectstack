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
 *    handed on as that text, at every place that is asked about, so what is
 *    handed on is what was read. Empty text and `null` name no record. Any
 *    other value there fails the step.
 *  - A called flow that runs as the user reads the row as that user itself, so
 *    the run's own user is not asked about its reads; everybody else is.
 *  - A run whose every supplier is nobody, on a positive mark, asks nobody, and
 *    its inputs go on as they are.
 *
 * Where the called flow shows no object for an input, the step goes on: the
 * author declares `objectName` on that input, and `objectstack validate` asks
 * for it. One case stops: a `map` that names no object for its items
 * (`itemObject`) and hands on an item's own `id`, whose flow, or a flow that
 * one calls, runs as the system, and whose object nothing in it shows. A called
 * flow that is not found counts as one that runs as the system.
 */

import { flowRecordReads, mapPlaces, placeOfSlot, type FlowRecordRead, type FlowValuePath } from '@objectstack/metadata-core';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { mergeValueSuppliers, valueSupplierOf, type ValueSupplier } from '@objectstack/core';
import type { ChildFlowStartAdmissionHost } from './child-flow-start-admission.js';
import { runValueSuppliers } from './run-value-suppliers.js';
import { subflowTargets } from './subflow-guards.js';
import { readForSuppliers, rowIdOf, type HandedRecordRefusal, type SupplierReadsHost } from './supplier-record-reads.js';

const notReadable = (object: string) =>
    `an input names a record of '${object}' that a person who supplied values to this run cannot read, or that does not exist.`;
const notAnId = (object: string, input: string) =>
    `the input '${input}' names a record of '${object}' by a value that is neither text nor a whole number. `
    + 'Hand on the id of the row.';
const NEEDS_AN_OBJECT =
    'an item carries an `id`, the step names no object for it, and the flow it starts, or a flow that one calls, runs as the system. '
    + 'Declare `itemObject` with the object of the rows. An item that names no stored row carries no `id`.';

/** The step that calls the flow. */
export interface HandedOnStep {
    /** The step's name in an error. */
    label: string;
    /** The called flow, as the step names it. */
    flowName: string;
    /** For a `map` that names no object for its items: the names it binds, and the inputs as authored. */
    data?: { item: string; index?: string; input: Record<string, unknown> | undefined };
}

/** One start of the called flow. */
export interface HandedOn {
    /** The evaluated inputs. */
    params: Record<string, unknown>;
    /** The item of a `map` step. */
    item?: unknown;
}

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
    let asked: ReadonlyArray<{ read: FlowRecordRead; of: readonly ValueSupplier[] }> | undefined;
    let ownIdStops: boolean | undefined;

    /** The reads of the called flow, each with the suppliers it is asked of. */
    const readsToAsk = () => asked ??= (() => {
        const reads = readsOfCalled(flows, step.flowName, context);
        const ownIds = step.data ? placesOfItemId(step.data) : [];
        const onlyByUser = (read: FlowRecordRead) => ownIds.some((place) => place !== null && isAt(read, place))
            && !reads.some((other) => other.bySystem && sameSpot(other, read)) && reachesSystem(flows, step.flowName, context);
        const others = withoutOwn(suppliers, context);
        return reads
            .map((read) => ({ read, of: read.bySystem || onlyByUser(read) ? suppliers : others }))
            .filter(({ of }) => of.length > 0);
    })();

    /** Whether an item's own `id` may not be handed on by this step. */
    const stopsAnId = () => ownIdStops ??= (() => {
        const places = step.data ? placesOfItemId(step.data) : [];
        if (places.length === 0) return false;
        const reads = readsOfCalled(flows, step.flowName, context);
        return places.some((place) => place === null || !reads.some((read) => isAt(read, place)))
            && reachesSystem(flows, step.flowName, context);
    })();

    return {
        async admit(starts, known) {
            const params = starts.map((start) => start.params);
            if (suppliers.length === 0) return { params };
            if (starts.some(({ item }) => item !== null && typeof item === 'object' && 'id' in item) && stopsAnId()) {
                return { refused: { success: false, error: `${label}: ${NEEDS_AN_OBJECT}` } };
            }
            /** The ids to read, by object and by whom they are read for. */
            const wanted = new Map<string, { object: string; of: readonly ValueSupplier[]; ids: Set<string> }>();
            let bad: FlowRecordRead | undefined;
            for (const { read, of } of readsToAsk()) {
                const key = JSON.stringify([read.object, of === suppliers]);
                const { ids } = wanted.get(key) ?? wanted.set(key, { object: read.object, of, ids: new Set<string>() }).get(key)!;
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
            for (const { object, of, ids } of wanted.values()) {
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

/** A place in the inputs: the input, and where in its value. */
interface Spot { input: string; path: FlowValuePath }

const sameSpot = (a: Spot, b: Spot): boolean => a.input === b.input && a.path.length === b.path.length && a.path.every((part, at) => part === b.path[at]);
/** Whether `read` asks about what stands at `place`. */
const isAt = (read: FlowRecordRead, place: Spot): boolean => sameSpot(read, place)
    || (read.input === place.input && read.path.length === place.path.length && read.path.every((part, at) => part === null || part === place.path[at]));

const escaped = (name: string): string => name.replace(/[$]/g, '\\$&');
/** A text of a CEL source that is no member's key. */
const PLAIN_TEXT = /(?<![\w)\]]\s*\[\s*)(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;

/**
 * Where a `map` step's inputs carry the item's own `id`; `null` for an input
 * that is computed from it, which no read of the called flow can be matched to.
 */
function placesOfItemId({ item, index, input }: NonNullable<HandedOnStep['data']>): Array<Spot | null> {
    // The item by its name, or by its place in a list; then its `id`, or nothing: the item whole.
    const byIndex = index ? `|\\[\\s*(?:vars\\.)?${escaped(index)}\\s*\\]` : '';
    const carriesId = new RegExp(`(?:(?<![\\w.$"'])(?:vars\\.)?${escaped(item)}(?![\\w$])${byIndex})`
        + `\\s*(?:\\.\\s*id(?![\\w$])|\\[\\s*(?:"id"|'id')\\s*\\]|(?![\\s.[]))`);
    return Object.entries(input ?? {}).flatMap(([name, slot]): Array<Spot | null> => {
        const { source } = (slot ?? {}) as { source?: unknown };
        if (typeof source !== 'string' || !carriesId.test(source.replace(PLAIN_TEXT, '""'))) return [];
        const place = placeOfSlot(slot);
        return [place ? { input: name, path: place[place.length - 1] === 'id' ? [] : ['id'] } : null];
    });
}

/**
 * Whether the flow `flowName` means to the run of `context`, or a flow a step of
 * it calls at any depth, runs as the system. Each name is resolved for the flow
 * that calls it, as its own run would: two packages may ship one name.
 */
function reachesSystem(host: CalledFlowsHost, flowName: string, context: AutomationContext | undefined): boolean {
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
