// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `errorHandling.strategy: 'continue_on_error'`: a flow that goes on after a
 * failed step.
 *
 * The rule: a step that fails for a runtime reason, has no `fault` edge and
 * does not decide the way is recorded as failed, and the run goes on down the
 * step's ordinary out-edges, as after a success. `executeNode`
 * (./dag-traversal.ts) applies it in its failure arms, after the `fault` edge
 * has been tried; everything the rule has to know is here.
 *
 * ## What is never passed over
 *
 * - **A guard refusal** (`guard-refusal.ts`), a pause refused in a region or a
 *   fork, a refusing `end` in a region and the runaway-loop stop: none of them
 *   is the world not cooperating.
 * - **A step that decides the way.** A `decision`, or an edge condition, that
 *   cannot be computed says nothing about which branch holds, and "otherwise"
 *   means that every condition was false. A step that waits for an answer (an
 *   approval, a screen, a wait) picks its out-edge by the answer's label: with
 *   no answer every out-edge would be taken, the approve AND the reject path.
 *   So does a step whose out-edges carry a label, whatever its type: nothing
 *   else tells the run that a plugin's step answers one.
 *   A type no installed plugin provides is in the same class, because nothing
 *   says what it would have decided.
 * - **A step in an open transaction.** PostgreSQL accepts nothing more in a
 *   transaction after a refused statement.
 *
 * Such a failure carries {@link RUN_STOP}, so that a container the error
 * travels out through (a `loop`, a `parallel`) is not passed over in its place.
 * A `fault` edge is not affected: where the author drew one, it is followed.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { FlowParsed, FlowNodeParsed } from '@objectstack/spec/automation';
import { flowNodeTextSlotSources } from '@objectstack/spec/automation';
import { collectCelRootIdentifiers, templateEngine } from '@objectstack/formula';
import { isGuardRefusal } from './guard-refusal.js';

/** Does a failed step of `flow` let the run go on? `flow` may be a region's view. */
export function continuesOnError(flow: Pick<FlowParsed, 'errorHandling'>): boolean {
    return flow.errorHandling?.strategy === 'continue_on_error';
}

// ─── What stops the run ────────────────────────────────────────────────

/** Brands a failure no container may be passed over for. */
const RUN_STOP: unique symbol = Symbol.for('objectstack.automation.runStop') as never;

/**
 * Brand `err` as a failure that ends the run under this strategy too. A value
 * that takes no brand (a thrown string, a frozen error) is wrapped, with its text.
 */
export function markRunStop(err: unknown): unknown {
    if (err !== null && typeof err === 'object' && Object.isExtensible(err)) {
        Object.defineProperty(err, RUN_STOP, { value: true, enumerable: false, configurable: true });
        return err;
    }
    return markRunStop(new Error(err instanceof Error ? err.message : String(err)));
}

/** Was `failure` (a thrown value or a node result) branded, or raised by a guard? */
export function isRunStop(failure: unknown): boolean {
    return (
        isGuardRefusal(failure)
        || (failure !== null && typeof failure === 'object' && (failure as Record<PropertyKey, unknown>)[RUN_STOP] === true)
    );
}

/** The brand of `err` for a node result that re-words it (`try_catch`), or nothing. */
export function carriedRunStop(err: unknown): object {
    return isRunStop(err) ? { [RUN_STOP]: true } : {};
}

/** The types that hand their work to another run: their pause is that run's, so they decide nothing. */
const CALLING_TYPES: ReadonlySet<string> = new Set(['subflow', 'map']);

/**
 * Does `node` pick the way on, by its type or by a label on an out-edge, so that
 * a failed one leaves it unknown? Asked after the node's `fault` edge.
 */
export function decidesTheWay(node: Pick<FlowNodeParsed, 'id' | 'type'>, flow: Pick<FlowParsed, 'edges'>, supportsPause: boolean): boolean {
    return node.type === 'decision'
        || (supportsPause && !CALLING_TYPES.has(node.type))
        || flow.edges.some((edge) => edge.source === node.id && !!edge.label);
}

// ─── The strategy inside a region ──────────────────────────────────────

/** What a region's view takes over from the flow around it. */
type StrategyView = Pick<FlowParsed, 'errorHandling'>;

interface StrategyFrame {
    /** The run's variables. A called flow has its own, so it never reads its caller's strategy. */
    readonly scope: Map<string, unknown>;
    readonly view: StrategyView | undefined;
    /** Does the run stand in an open transaction, where nothing is passed over? */
    readonly inOpenTransaction: () => boolean;
}

/**
 * The strategy of the step that is executing, for a region it runs. Executors
 * hand `runRegion` a region and the variables, not the flow, and two branches
 * run at once over one engine, so it travels with the async work.
 */
const frames = new AsyncLocalStorage<StrategyFrame>();

function currentFrame(scope: Map<string, unknown>): StrategyFrame | undefined {
    const frame = frames.getStore();
    return frame?.scope === scope ? frame : undefined;
}

/**
 * Run a node's executor with its flow's strategy published to the regions it
 * runs. A flow without the strategy publishes nothing, except inside a region
 * that switched it off, where the frame around must not be read.
 */
export function runWithStrategy<T>(
    flow: FlowParsed,
    scope: Map<string, unknown>,
    inOpenTransaction: () => boolean,
    body: () => Promise<T>,
): Promise<T> {
    const continues = continuesOnError(flow);
    if (!continues && currentFrame(scope) === undefined) return body();
    const view = continues ? { errorHandling: flow.errorHandling } : undefined;
    return frames.run({ scope, view, inOpenTransaction }, body);
}

/**
 * What a region's view of the flow takes from the flow around it. Nothing in a
 * `try` region: its failure belongs to the `catch` the author wrote.
 */
export function regionStrategy(scope: Map<string, unknown>, regionKind: string | undefined): Partial<StrategyView> {
    return regionKind === 'try' ? {} : currentFrame(scope)?.view ?? {};
}

/** May the step that is executing over `scope` go on after one of its own items failed (`map`)? */
export function stepContinuesOnError(scope: Map<string, unknown>): boolean {
    const frame = currentFrame(scope);
    return frame?.view !== undefined && !frame.inOpenTransaction();
}

// ─── What a passed-over step leaves for the steps after it ─────────────

/**
 * What passed-over steps still owe, kept among the run's variables so that it
 * outlives a pause: each variable such a step binds, by name, and the step's
 * own outputs as `<nodeId>.`. A variable entry says nothing once another step
 * has set the variable.
 */
export const WITHHELD_VARIABLE = '$withheld';

function withheldEntries(variables: Map<string, unknown>): string[] {
    const held = variables.get(WITHHELD_VARIABLE);
    return Array.isArray(held) ? held.filter((entry): entry is string => typeof entry === 'string') : [];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/** Does this value read `name` in CEL, directly or as `vars.<name>`? */
function readsVariable(value: unknown, name: string): boolean {
    if (!isObject(value) || value.dialect !== 'cel' || typeof value.source !== 'string') return false;
    const read = collectCelRootIdentifiers(value.source);
    if (!read.ok) return false;
    return read.roots.includes(name) || (read.roots.includes('vars') && value.source.includes(name));
}

/**
 * The variables a step binds by name: `outputVariable`, and what an
 * `assignment` sets, in its three spellings. One the step computes from itself
 * (`total = total + x`) is left out: it accumulates, and a failed round leaves
 * it as it was.
 */
function boundVariables(node: FlowNodeParsed): string[] {
    const config = (node.config ?? {}) as Record<string, unknown>;
    if (node.type !== 'assignment') {
        const name = typeof config.outputVariable === 'string' ? config.outputVariable.trim() : '';
        return name ? [name] : [];
    }
    const entries: Array<[unknown, unknown]> = Array.isArray(config.assignments)
        ? config.assignments.map((entry) => {
            const e = isObject(entry) ? entry : {};
            return [e.variable ?? e.name ?? e.key, e.value];
        })
        : Object.entries((config.assignments ?? config) as Record<string, unknown>);
    return entries
        .filter((entry): entry is [string, unknown] => typeof entry[0] === 'string' && entry[0] !== '')
        .filter(([name, value]) => !readsVariable(value, name))
        .map(([name]) => name);
}

/** What the variables a step binds, and its own outputs, hold before it runs, by variable key. */
export type StepBindings = ReadonlyMap<string, unknown>;

/** Read {@link StepBindings} before the step runs. */
export function readStepBindings(node: FlowNodeParsed, variables: Map<string, unknown>): StepBindings {
    const before = new Map<string, unknown>();
    for (const [key, value] of variables) if (key === node.id || key.startsWith(`${node.id}.`)) before.set(key, value);
    for (const name of boundVariables(node)) if (variables.has(name)) before.set(name, variables.get(name));
    return before;
}

/**
 * Take back what a failed step did not renew. In a loop its variable still
 * holds the PREVIOUS item's record, and the next step would write to that one.
 * The variable is removed, one the flow declares with a default too: the default
 * is what it holds before any step, and a condition that took it for an answer
 * would pick a way nobody decided. What the failing step wrote itself stays:
 * `create_record` over a list says there how far it came. So does the step's
 * `<nodeId>.error`.
 */
export function withholdStepOutput(
    node: FlowNodeParsed,
    before: StepBindings,
    variables: Map<string, unknown>,
): void {
    const withheld = new Set(withheldEntries(variables)).add(`${node.id}.`);
    for (const [key, value] of before) {
        if (key.startsWith(`${node.id}.`) && variables.get(key) === value) variables.delete(key);
    }
    // The engine writes the error INTO the step's own variable, beside whatever it held.
    const own = variables.get(node.id);
    const was = before.get(node.id);
    if (isObject(own) && isObject(was)) {
        variables.set(node.id, Object.fromEntries(Object.entries(own).filter(([key, value]) => key === 'error' || value !== was[key])));
    }
    for (const name of boundVariables(node)) {
        if (name === node.id || variables.get(name) !== before.get(name)) continue;
        variables.delete(name);
        withheld.add(name);
    }
    variables.set(WITHHELD_VARIABLE, [...withheld]);
}

/** A step that succeeds owes nothing any more: its earlier failure, and its error, are no longer true of it. */
export function settleStepOutput(node: FlowNodeParsed, variables: Map<string, unknown>): void {
    const withheld = withheldEntries(variables);
    if (!withheld.includes(`${node.id}.`)) return;
    const paid = new Set(boundVariables(node)).add(`${node.id}.`);
    variables.set(WITHHELD_VARIABLE, withheld.filter((entry) => !paid.has(entry)));
    const own = variables.get(node.id);
    if (!isObject(own)) return;
    const { error: _stale, ...rest } = own;
    if (Object.keys(rest).length > 0) variables.set(node.id, rest);
    else variables.delete(node.id);
}

/** The first value `source`, a text template, reads that a passed-over step still owes. */
function owedValueIn(source: string, variables: Map<string, unknown>): string | undefined {
    const withheld = withheldEntries(variables);
    if (withheld.length === 0) return undefined;
    const compiled = templateEngine.compile(source);
    if (!compiled.ok) return undefined; // What renders the text refuses the template itself.
    return (compiled.value as ReadonlyArray<{ path: string }>).find(({ path }) => readsWithheld(path, withheld, variables))?.path;
}

/**
 * Why a text that says how the run ended (the flow's `successMessage` or
 * `errorMessage`, a refusing `end`'s message) may not be shown, or `undefined`:
 * it names a value a passed-over step owed, and would show a blank there. The
 * run has ended, so nothing fails; the text is left out.
 */
export function closingTextOwes(authored: string, variables: Map<string, unknown>): string | undefined {
    const path = owedValueIn(authored, variables);
    return path === undefined ? undefined : `'{{ ${path} }}' has no value, because the step it comes from failed in this run`;
}

/** Does the text path read something a passed-over step still owes? */
function readsWithheld(path: string, withheld: readonly string[], variables: Map<string, unknown>): boolean {
    return withheld.some((entry) => {
        if (!entry.endsWith('.')) return (path === entry || path.startsWith(`${entry}.`)) && !variables.has(entry);
        if (!path.startsWith(entry)) return false;
        const output = path.slice(entry.length).split('.')[0]!;
        const own = variables.get(entry.slice(0, -1));
        return !variables.has(`${entry}${output}`) && !(isObject(own) && Object.prototype.hasOwnProperty.call(own, output));
    });
}

/**
 * Refuse a step whose text names what a passed-over step owed. A text renders
 * an absent value as nothing, so a mail would go out with a blank where the
 * invoice number belongs. A formula needs no such check: it fails on an absent
 * name by itself. An `end` is let through: it does nothing but say how the run
 * ended, and passing over a refusing one would turn the refusal into a success.
 * Its message is judged by {@link closingTextOwes}.
 */
export function assertTextNotWithheld(node: FlowNodeParsed, variables: Map<string, unknown>): void {
    if (node.type === 'end' || withheldEntries(variables).length === 0) return;
    for (const slot of flowNodeTextSlotSources(node.type, node.config)) {
        const path = owedValueIn(slot.source, variables);
        if (path === undefined) continue;
        throw new Error(
            `${slot.label}: '{{ ${path} }}' has no value, because the step it comes from failed earlier in this run. `
            + 'Nothing was done, so that the text does not go out with a blank.',
        );
    }
}
