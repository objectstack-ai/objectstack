// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Handler source is served to authors.
 *
 * The code of an action, a hook or a job (`body.source`) is authoring
 * material: the runtime that runs it reads it from the registry, and nothing a
 * caller does with a served document needs it. So every exit that serves such
 * a document to a caller serves the source to a caller who may author
 * metadata ({@link HANDLER_SOURCE_READ_CAPABILITIES}, the pair a skill's
 * `instructions` are read by), and serves every other caller the document
 * without it: every other key as stored, the rest of `body` (`language`,
 * `capabilities`, `timeoutMs`, `memoryMb`) included.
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

/**
 * Where a document of each metadata type carries a script body: one path per
 * place, a key per step, `[]` for "each entry of this array". A type that is
 * not a key carries none.
 *
 *  - `action`, `hook`, `job`: the document's own `body`.
 *  - `object`: the `body` of each of its `actions`.
 */
export const HANDLER_SOURCE_PLACES: Readonly<Record<string, ReadonlyArray<readonly string[]>>> = Object.freeze({
    action: Object.freeze([Object.freeze(['body'])]),
    hook: Object.freeze([Object.freeze(['body'])]),
    job: Object.freeze([Object.freeze(['body'])]),
    object: Object.freeze([Object.freeze(['actions', '[]', 'body'])]),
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
 * list, a number), which cannot be read for one and is withheld whole?
 */
function carriesSource(holder: unknown): holder is AnyRec {
    if (!isRec(holder)) return false;
    const body = holder.body;
    if (body === null || body === undefined) return false;
    if (!isRec(body)) return true;
    return Object.prototype.hasOwnProperty.call(body, HANDLER_SOURCE_KEY);
}

/**
 * `holder` without the text of its own `body`; the same object when it
 * carries none. A `body` that is not a record is left out whole: it cannot be
 * shown to hold no source, and it is never served unjudged.
 */
function withoutOwnSource<T>(holder: T): T {
    if (!carriesSource(holder)) return holder;
    if (!isRec(holder.body)) {
        const { body: _unjudged, ...rest } = holder;
        return rest as T;
    }
    const { [HANDLER_SOURCE_KEY]: _withheld, ...body } = holder.body;
    return { ...holder, body } as T;
}

/**
 * `value` with the script body at `path` served without its text. The same
 * object when nothing along the path carries one.
 */
function withoutSourceAt<T>(value: T, path: readonly string[]): T {
    const [step, ...rest] = path;
    // The last step names the body itself: its holder is `value`.
    if (rest.length === 0) return step === 'body' ? withoutOwnSource(value) : value;
    if (step === '[]') {
        if (!Array.isArray(value)) return value;
        let changed = false;
        const out = value.map((entry) => {
            const served = withoutSourceAt(entry, rest);
            if (served !== entry) changed = true;
            return served;
        });
        return (changed ? out : value) as T;
    }
    if (!isRec(value) || !(step in value)) return value;
    const served = withoutSourceAt(value[step], rest);
    return served === value[step] ? value : ({ ...value, [step]: served } as T);
}

/** The holders of a script body at `path` under `value`, in document order. */
function holdersAt(value: unknown, path: readonly string[]): unknown[] {
    const [step, ...rest] = path;
    if (rest.length === 0) return [value];
    if (step === '[]') return Array.isArray(value) ? value.flatMap((entry) => holdersAt(entry, rest)) : [];
    return isRec(value) && step in value ? holdersAt(value[step], rest) : [];
}

/**
 * An action as a caller who may not read handler source is served it: without
 * `body.source`, every other key as stored. The same object when it carries
 * none.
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
