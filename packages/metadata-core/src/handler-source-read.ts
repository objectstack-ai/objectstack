// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Handler source is served to authors.
 *
 * The code of an action, a hook, a job or a flow's script step (`body.source`) is authoring
 * material: the runtime that runs it reads it from the registry, and nothing a
 * caller does with a served document needs it. So every exit that serves such
 * a document to a caller serves the source to a caller who may author
 * metadata ({@link HANDLER_SOURCE_READ_CAPABILITIES}, the pair a skill's
 * `instructions` are read by), and serves every other caller the document
 * without it: every other key as stored, the rest of `body` (`language`,
 * `capabilities`, `timeoutMs`, `memoryMb`) included. An action's
 * `handlerReads` (#47065) goes with the source: it names the hidden fields the
 * handler was checked for, to whoever reads the handler.
 *
 * ## One home
 *
 * This module is the one description of where a metadata document carries a
 * handler's source ({@link HANDLER_SOURCE_PLACES}) and the one set of document
 * functions over it. It lives here because the `/meta` read gates live in
 * `@objectstack/rest` and the engine's stored-row gate in
 * `@objectstack/objectql`, neither of which depends on the other, and this
 * package is the one both already depend on. ⛔ Never a second copy of the
 * table or of a function at an exit. `handler-source-read.test.ts` walks the
 * schema of every metadata type and fails when a place that accepts a script
 * body is not in the table.
 *
 * Who may read is decided by each exit, from the caller it serves. None of
 * these functions mutates its input, so the store and the runtime keep the
 * whole document.
 */

import { FLOW_REGION_SLOTS_BY_TYPE } from '@objectstack/spec/automation';

type AnyRec = Record<string, unknown>;

function isRec(value: unknown): value is AnyRec {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The capabilities that admit a caller to a handler's source: the authoring
 * pair. `setup.access`, which an organization administrator holds by role, is
 * not one. Every caller the `/meta` save door admits by capability
 * (`manage_metadata`) is, so a document loaded to be edited and saved back is
 * always read whole.
 */
export const HANDLER_SOURCE_READ_CAPABILITIES: readonly string[] = Object.freeze(['manage_metadata', 'studio.access']);

/** The key of a script body that holds its text. */
export const HANDLER_SOURCE_KEY = 'source';

/** [#47065] The key of an action that names the hidden fields its handler was checked for. */
export const HANDLER_READS_KEY = 'handlerReads';

/** A step of a path in {@link HANDLER_SOURCE_PLACES}: each `script` step of a list of flow nodes, nested ones included. */
export const FLOW_SCRIPT_STEPS = '[script]';

/** How deep the walk of {@link FLOW_SCRIPT_STEPS} goes: the depth the flow contract itself reads steps to. */
const MAX_FLOW_REGION_DEPTH = 32;

/**
 * Where a document of each metadata type carries a script body: one path per
 * place, a key per step, `[]` for "each entry of this array", and
 * {@link FLOW_SCRIPT_STEPS} for "each script step of this list of flow nodes".
 * A type that is not a key carries none.
 *
 *  - `action`, `hook`, `job`: the document's own `body`.
 *  - `object`: the `body` of each of its `actions`.
 *  - `flow`: the `config.body` of each `script` step (#47329). Every other node
 *    type means something else by that key: a loop its steps, an `http` step
 *    what it sends.
 */
export const HANDLER_SOURCE_PLACES: Readonly<Record<string, ReadonlyArray<readonly string[]>>> = Object.freeze({
    action: Object.freeze([Object.freeze(['body'])]),
    hook: Object.freeze([Object.freeze(['body'])]),
    job: Object.freeze([Object.freeze(['body'])]),
    object: Object.freeze([Object.freeze(['actions', '[]', 'body'])]),
    flow: Object.freeze([Object.freeze(['nodes', FLOW_SCRIPT_STEPS, 'config', 'body'])]),
});

/** Does a document of this metadata type have a place for a handler's source? */
export function carriesHandlerSources(metaType: unknown): boolean {
    return typeof metaType === 'string' && Object.prototype.hasOwnProperty.call(HANDLER_SOURCE_PLACES, metaType);
}

/**
 * Is this caller served documents WITHOUT handler source? The question a
 * caller-context exit asks of the execution context it serves: true unless the
 * caller's resolved `systemPermissions` hold one of
 * {@link HANDLER_SOURCE_READ_CAPABILITIES}. A caller that carries no
 * capability set at all is withheld from: absence is never a grant. The
 * caller's `isSystem` is not read here: an elevated read is the platform's
 * own, and the exit admits it before asking.
 */
export function handlerSourceWithheldFrom(caller: unknown): boolean {
    const held = isRec(caller) ? caller.systemPermissions : undefined;
    const holds = Array.isArray(held) ? held : [];
    return !HANDLER_SOURCE_READ_CAPABILITIES.some((capability) => holds.includes(capability));
}

/**
 * Does this value hold something the rule withholds at its `body`: a script
 * body with its text, or a `body` that is no script body at all (a text, a
 * list, a number), which cannot be read for one and is withheld whole? An
 * action's {@link HANDLER_READS_KEY} beside it is withheld with it.
 */
function carriesSource(holder: unknown): holder is AnyRec {
    if (!isRec(holder)) return false;
    if (holder[HANDLER_READS_KEY] !== undefined) return true;
    const body = holder.body;
    if (body === null || body === undefined) return false;
    if (!isRec(body)) return true;
    return Object.prototype.hasOwnProperty.call(body, HANDLER_SOURCE_KEY);
}

/**
 * `holder` without the text of its own `body` and without its
 * {@link HANDLER_READS_KEY}; the same object when it carries neither. A `body` that is not a record is left out whole: it cannot be
 * shown to hold no source, and it is never served unjudged.
 */
function withoutOwnSource<T>(holder: T): T {
    if (!carriesSource(holder)) return holder;
    const { [HANDLER_READS_KEY]: _reads, ...kept } = holder as AnyRec;
    if (kept.body === null || kept.body === undefined) return kept as T;
    if (!isRec(kept.body)) {
        const { body: _unjudged, ...rest } = kept;
        return rest as T;
    }
    const { [HANDLER_SOURCE_KEY]: _withheld, ...body } = kept.body;
    return { ...kept, body } as T;
}

/** The keys of `config` that hold steps of their own on a node of this type, by the flow contract's table. */
function stepListsOf(node: AnyRec): ReadonlyArray<{ readonly key: string }> {
    return typeof node.type === 'string' && isRec(node.config) ? FLOW_REGION_SLOTS_BY_TYPE.get(node.type) ?? [] : [];
}

/** `items` through `serve`; the same array when no entry changed. */
function mapped(items: readonly unknown[], serve: (item: unknown) => unknown): readonly unknown[] {
    let changed = false;
    const out = items.map((item) => {
        const served = serve(item);
        if (served !== item) changed = true;
        return served;
    });
    return changed ? out : items;
}

/**
 * A list of flow nodes with the script body at `path` under each `script` step
 * served without its text, the steps inside a loop, a parallel branch or a
 * `try_catch` included. Below the depth the contract reads, a container is
 * served without its `config`: never unjudged.
 */
function withoutStepSources(nodes: unknown, path: readonly string[], depth = 0): unknown {
    if (!Array.isArray(nodes)) return nodes;
    return mapped(nodes, (node) => {
        if (!isRec(node)) return node;
        if (node.type === 'script') return withoutSourceAt(node, path);
        const slots = stepListsOf(node);
        if (slots.length === 0) return node;
        if (depth >= MAX_FLOW_REGION_DEPTH) {
            const { config: _unjudged, ...rest } = node;
            return rest;
        }
        const region = (value: unknown): unknown => {
            if (!isRec(value)) return value;
            const served = withoutStepSources(value.nodes, path, depth + 1);
            return served === value.nodes ? value : { ...value, nodes: served };
        };
        let config = node.config as AnyRec;
        for (const { key } of slots) {
            const held = config[key];
            const served = Array.isArray(held) ? mapped(held, region) : region(held);
            if (served !== held) config = { ...config, [key]: served };
        }
        return config === node.config ? node : { ...node, config };
    });
}

/** The `script` steps of a list of flow nodes, nested ones included, in document order. */
function scriptStepsOf(nodes: unknown, depth = 0): unknown[] {
    if (!Array.isArray(nodes) || depth > MAX_FLOW_REGION_DEPTH) return [];
    return nodes.flatMap((node) => {
        if (!isRec(node)) return [];
        if (node.type === 'script') return [node];
        return stepListsOf(node).flatMap(({ key }) => {
            const held = (node.config as AnyRec)[key];
            return (Array.isArray(held) ? held : [held]).flatMap((region) => (isRec(region) ? scriptStepsOf(region.nodes, depth + 1) : []));
        });
    });
}

/**
 * `value` with the script body at `path` served without its text. The same
 * object when nothing along the path carries one.
 */
function withoutSourceAt<T>(value: T, path: readonly string[]): T {
    const [step, ...rest] = path;
    // The last step names the body itself: its holder is `value`.
    if (rest.length === 0) return step === 'body' ? withoutOwnSource(value) : value;
    if (step === FLOW_SCRIPT_STEPS) return withoutStepSources(value, rest) as T;
    if (step === '[]') return (Array.isArray(value) ? mapped(value, (entry) => withoutSourceAt(entry, rest)) : value) as T;
    if (!isRec(value) || !(step in value)) return value;
    const served = withoutSourceAt(value[step], rest);
    return served === value[step] ? value : ({ ...value, [step]: served } as T);
}

/** The holders of a script body at `path` under `value`, in document order. */
function holdersAt(value: unknown, path: readonly string[]): unknown[] {
    const [step, ...rest] = path;
    if (rest.length === 0) return [value];
    if (step === FLOW_SCRIPT_STEPS) return scriptStepsOf(value).flatMap((node) => holdersAt(node, rest));
    if (step === '[]') return Array.isArray(value) ? value.flatMap((entry) => holdersAt(entry, rest)) : [];
    return isRec(value) && step in value ? holdersAt(value[step], rest) : [];
}

/**
 * An action as a caller who may not read handler source is served it: without
 * `body.source` and {@link HANDLER_READS_KEY}, every other key as stored. The
 * same object when it carries neither.
 */
export function withoutActionHandlerSource<T>(action: T): T {
    return withoutOwnSource(action);
}

/**
 * An object document as that caller is served it: each of its `actions`
 * through {@link withoutActionHandlerSource}. The same object when no action
 * carries its source.
 */
export function withoutObjectHandlerSources<T>(object: T): T {
    return withoutHandlerSources('object', object);
}

/**
 * The document of `metaType` as that caller is served it: every place
 * {@link HANDLER_SOURCE_PLACES} names for the type without its text. A type
 * the table does not name is returned as it came, and so is a document that
 * carries no source.
 */
export function withoutHandlerSources<T>(metaType: string, document: T): T {
    if (!carriesHandlerSources(metaType)) return document;
    let served = document;
    for (const path of HANDLER_SOURCE_PLACES[metaType]) served = withoutSourceAt(served, path);
    return served;
}

/**
 * A document whose metadata type is not known, as that caller is served it:
 * every place of every type in {@link HANDLER_SOURCE_PLACES} without its text.
 * For an exit that holds a stored body and not the type it was stored under.
 */
export function withoutHandlerSourcesOfAnyType<T>(document: T): T {
    let served = document;
    for (const paths of Object.values(HANDLER_SOURCE_PLACES)) {
        for (const path of paths) served = withoutSourceAt(served, path);
    }
    return served;
}

/**
 * What {@link withoutHandlerSources} withheld from `stored` when an exit
 * served `served`: one entry per place whose source `stored` carries and
 * `served` does not, or empty. A cached read folds it into its shared
 * validator, so a caller served the source and one served without it are
 * never answered one `ETag` for two different bodies. The entries are shaped
 * so no list view name or other folded name can equal one.
 */
export function withheldHandlerSources(metaType: string, stored: unknown, served: unknown): string[] {
    if (stored === served || !carriesHandlerSources(metaType)) return [];
    const entry = (holder: unknown, index: number): string =>
        `handler-source:${isRec(holder) && typeof holder.name === 'string' ? holder.name : `#${index}`}`;
    const withheld: string[] = [];
    for (const path of HANDLER_SOURCE_PLACES[metaType]) {
        const kept = new Set<string>();
        holdersAt(served, path).forEach((holder, index) => {
            if (carriesSource(holder)) kept.add(entry(holder, index));
        });
        holdersAt(stored, path).forEach((holder, index) => {
            if (carriesSource(holder) && !kept.has(entry(holder, index))) withheld.push(entry(holder, index));
        });
    }
    return withheld;
}
