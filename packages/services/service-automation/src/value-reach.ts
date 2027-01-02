// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether values that came into a run at one of its steps can be in what a slot
 * of a later step reads: the list of a `map`, or an input a `map` or a `subflow`
 * hands on. Asked for each supplier who came after the run's start
 * (`run-value-suppliers.ts`): one whose values can reach the slot is asked to be
 * able to read the rows it names.
 *
 * ## The rule
 *
 * They cannot reach it only if both hold; whatever cannot be told counts as
 * "they can".
 *
 *  1. THE SLOT READS NAMES THAT CAN BE TOLD. It is written out, or a CEL source
 *     that parses and reads named variables. The whole of `vars`, a name it
 *     computes, the acting user and an engine name (`$`) cannot be told.
 *  2. NOTHING WROTE ONE OF THOSE NAMES SINCE. The first write is the values
 *     themselves: the output of the step the run waited at, each key of the
 *     answer's `variables`, and the output names of a `subflow` or `map` step
 *     where a called run's end hands its suppliers up. A key that the step's
 *     own definition does not show is no place that can be told, and is not
 *     asked about here at all ({@link landsWhereShown}). After it counts every
 *     step that can still run: each one that is not known to be over. Over is a
 *     step that leads to the one that was answered and that no way leads back
 *     to. So a step on another branch counts, a step on a way back counts, and
 *     with a step count all steps of its regions. A step writes the names its
 *     definition shows (`eachVariableKey`), and a `loop` or `map` that names no
 *     item the one the engine takes (`itemNameOf`); a step of a type that is not
 *     in {@link WRITES_SHOWN}, and a script function of the host, writes every
 *     name: code of the host that is handed the variables may set any of them.
 *     The handler of a `connector_action` is such code. So is the executor a
 *     plugin put in place of a known type's: where the flow has a step of such a
 *     type, everybody is asked ({@link writesAreShown}).
 *
 * What the slot reads is then what it was before the values existed. An
 * assignment counts whatever it assigns: it may be made of the values, or chosen
 * by them, and a value handed over two hops always passes one.
 *
 * A value that only picks the way the run goes, or how often a step runs, is
 * not in what the step reads and keeps nobody in: a `decision` on an answer that
 * leads to one of two steps whose ids are fixed, or `all[1].id` handed on for
 * each item of a list from an answer. Which ways a run may go is for the author
 * of the flow to say. The position of an item is not such a value: it is read
 * from the list.
 *
 * Names are compared by their first part: `ask.note` is written with `ask`, and
 * reading `ask` reads it.
 *
 * The definition is the one the run follows, the one it started on. The answer
 * is kept with it, one for each step values came in at.
 */

import { parseCelToAst } from '@objectstack/formula';
import { hidesSteps, itemNameOf } from '@objectstack/metadata-core';
import { collectFlowGraphs, isExpressionEnvelopeShaped, type FlowNodeParsed, type FlowParsed } from '@objectstack/spec/automation';
import { eachVariableKey } from './flow-registration-checks.js';
import { runsOnOwnExecutors } from './own-executors.js';

/** The step types that write no variable but under their own id and the names their config shows. */
const WRITES_SHOWN: ReadonlySet<string> = new Set([
    'start', 'end', 'decision', 'assignment', 'loop', 'parallel', 'try_catch', 'map', 'subflow',
    'get_record', 'create_record', 'update_record', 'delete_record',
    'http', 'notify', 'save_notice', 'script',
    'screen', 'wait', 'approval', 'approval_revise', 'approval_reassign',
]);

/** Whether the steps of `flow` write what their definition shows: a plugin may have replaced the executor of a type. */
export const writesAreShown = (flow: FlowParsed, executors: Parameters<typeof runsOnOwnExecutors>[1]): boolean =>
    runsOnOwnExecutors(flow, executors, WRITES_SHOWN);

/** Variable names, or `undefined` for "every name, as far as can be told". */
type Names = ReadonlySet<string> | undefined;

const partOne = (name: string): string => name.split('.', 1)[0]!;

/** The names the steps `nodes` write, those of their regions included. */
function writtenBy(nodes: readonly FlowNodeParsed[]): Names {
    const part = { nodes, edges: [] } as unknown as FlowParsed;
    const names = new Set<string>();
    for (const { nodes: own } of collectFlowGraphs(part)) {
        for (const { type, config } of own) {
            // A function of the host is handed the variables themselves; a script the step carries is not.
            if (!WRITES_SHOWN.has(type) || (type === 'script' && !(config as { body?: unknown } | undefined)?.body)) return undefined;
            // The item has a name also where the config, which is kept as it was written, gives none.
            if (type === 'loop' || type === 'map') names.add(itemNameOf((config ?? {}) as Record<string, unknown>));
        }
    }
    eachVariableKey(part, (key, _path, position) => {
        if (typeof key !== 'string') return;
        // A step writes places under its id, not the variable of that name, and they stay where a step sets that anew.
        if (position === 'nodeId') names.add(`${key}.`);
        else names.add(key).add(key.trim());
    });
    return names;
}

/** The steps that `ways` lead to from `from`, over one or more of them. */
function reached(from: string, ways: ReadonlyMap<string, readonly string[]>): ReadonlySet<string> {
    const found = new Set(ways.get(from));
    for (const id of found) for (const next of ways.get(id) ?? []) found.add(next);
    return found;
}

/** What was written since values came in at the step `stepId`, their own places included. */
function writtenSince(flow: FlowParsed, stepId: string): Names {
    if (hidesSteps(flow) || !flow.nodes.some(({ id }) => id === stepId)) return undefined;
    const on = new Map<string, string[]>();
    const back = new Map<string, string[]>();
    const add = (ways: Map<string, string[]>, from: string, to: string): void => {
        (ways.get(from) ?? ways.set(from, []).get(from)!).push(to);
    };
    for (const { source, target } of flow.edges) {
        add(on, source, target);
        add(back, target, source);
    }
    const after = reached(stepId, on);
    const before = reached(stepId, back);
    // The answered step is one of these: it leads to itself only on a way back.
    return writtenBy(flow.nodes.filter(({ id }) => after.has(id) || !before.has(id)));
}

const kept = new WeakMap<FlowParsed, Map<string, Names>>();
function writtenSinceOnce(flow: FlowParsed, stepId: string): Names {
    const steps = kept.get(flow) ?? new Map<string, Names>();
    kept.set(flow, steps);
    if (!steps.has(stepId)) steps.set(stepId, writtenSince(flow, stepId));
    return steps.get(stepId);
}

/** The first parts of the names `node`, a part of a CEL source, reads, added to `names`; `false` where they cannot be told. */
function readsNamed(node: unknown, names: Set<string>): boolean {
    if (Array.isArray(node)) return node.every((each) => readsNamed(each, names));
    if (node === null || typeof node !== 'object' || typeof (node as { op?: unknown }).op !== 'string') return true;
    const { op, args } = node as { op: string; args: unknown };
    if (op === 'value') return true;
    if (op === 'id') {
        const name = String(args);
        names.add(name);
        return name !== 'vars' && name !== 'current_user' && !name.startsWith('$');
    }
    if (['.', '.?', '[]', '[?]'].includes(op)) {
        const [on, key] = args as [{ op?: string; args?: unknown }, unknown];
        if (on.op === 'id' && on.args === 'vars') {
            const written = typeof key === 'string' ? key : (key as { op?: string; args?: unknown }).op === 'value' ? (key as { args: unknown }).args : undefined;
            if (typeof written !== 'string' || written.startsWith('$')) return false;
            names.add(partOne(written));
            return true;
        }
    }
    return readsNamed(args, names);
}

/** The first parts of the names a slot reads: none where it is written out. */
function namesIn(slot: unknown): Names {
    if (!isExpressionEnvelopeShaped(slot)) return new Set();
    const { dialect, source } = slot as { dialect?: unknown; source?: unknown };
    const ast = dialect === 'cel' && typeof source === 'string' ? parseCelToAst(source) : null;
    const names = new Set<string>();
    return ast !== null && readsNamed(ast, names) ? names : undefined;
}

/** What a slot of a step reads. */
export interface SlotReads {
    /** The first parts of the names it reads. */
    readonly names: Names;
    /** Names the step itself sets just before the slot is read, whatever they held. */
    readonly own: ReadonlySet<string>;
    /** The first parts of the names its list reads, where the slot reads an item of it or its position: read before `own` is set. */
    readonly list: ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();

/** What the list of a `map` step with `config` reads. */
export function listReads(config: Readonly<Record<string, unknown>>): SlotReads {
    return { names: namesIn(config.collection), own: NONE, list: NONE };
}

/**
 * What the input `input` of a `map` or `subflow` step with `config` reads. The
 * item of a `map` is one of its list, and so is the item's position one in it:
 * an input that reads either reads what the list does.
 */
export function inputReads(config: Readonly<Record<string, unknown>>, input: string): SlotReads {
    const names = namesIn((config.input as Record<string, unknown> | undefined)?.[input]);
    if (names === undefined || config.collection === undefined) return { names, own: NONE, list: NONE };
    const item = itemNameOf(config);
    const index = config.indexVariable;
    const own = new Set([item, ...(typeof index === 'string' && index ? [index] : [])]);
    // The position too: how long the list is tells which positions there are.
    if (![...own].some((name) => names.has(partOne(name)))) return { names, own, list: NONE };
    const list = namesIn(config.collection);
    return { names: list && names, own, list: list ?? NONE };
}

/** Whether values that came in at the step `stepId` of `flow` can be in what a slot reads. */
export function canReach(flow: FlowParsed, stepId: string, { names, own, list }: SlotReads): boolean {
    if (names === undefined) return true;
    if (names.size === 0) return false;
    const written = writtenSinceOnce(flow, stepId);
    return written === undefined || [...written].some((name) => (!own.has(name) && names.has(partOne(name))) || list.has(partOne(name)));
}

/**
 * Whether each name of `variables`, what an answer to the step `stepId` of
 * `flow` sets beside the step's own output, is one the step's definition shows.
 * Where one is not, what the values can reach is not asked: they can reach all.
 */
export function landsWhereShown(flow: FlowParsed, stepId: string, variables: Readonly<Record<string, unknown>> | undefined): boolean {
    const step = flow.nodes.find(({ id }) => id === stepId);
    const shown = step && writtenBy([step]);
    return shown !== undefined && Object.keys(variables ?? {}).every((name) => shown.has(name) || name.startsWith(`${stepId}.`));
}
