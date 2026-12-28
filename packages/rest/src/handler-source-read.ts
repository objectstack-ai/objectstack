// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46075] Handler source is served to authors.
 *
 * The code of a script action (`body.source`) is authoring material: the
 * runtime that runs the action reads it from the registry, and nothing a
 * caller does with a served action needs it. So the `/meta` read gates serve
 * it to a caller who may author metadata, by the test a skill's `instructions`
 * use (`mayReadSkillInstructions`, `SKILL_INSTRUCTIONS_READ_CAPABILITIES`),
 * and serve every other caller the action without it: every other key as
 * stored, the rest of `body` (`language`, `capabilities`, `timeoutMs`,
 * `memoryMb`) included.
 *
 * These are the document functions of that rule and nothing else. Who may
 * read is decided by the gates (`createMetaItemReadGate`,
 * `createMetaListReadGate`, `./meta-item-read-gate.ts`), which every `/meta`
 * read door asks on both transports; none of these functions mutates its
 * input, so the store and the action runner keep the whole item.
 */

type AnyRec = Record<string, unknown>;

function isRec(value: unknown): value is AnyRec {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Does this action carry the source of its handler? */
function carriesHandlerSource(action: unknown): action is AnyRec & { body: AnyRec } {
    return isRec(action) && isRec(action.body) && Object.prototype.hasOwnProperty.call(action.body, 'source');
}

/**
 * An action as a caller who may not read handler source is served it: without
 * `body.source`, every other key as stored. The same object when it carries
 * none.
 */
export function withoutActionHandlerSource<T>(action: T): T {
    if (!carriesHandlerSource(action)) return action;
    const { source: _withheld, ...body } = action.body;
    return { ...action, body } as T;
}

/**
 * An object document as that caller is served it: each of its `actions`
 * through {@link withoutActionHandlerSource}. The same object when no action
 * carries its source.
 */
export function withoutObjectHandlerSources<T>(object: T): T {
    if (!isRec(object) || !Array.isArray(object.actions)) return object;
    let changed = false;
    const actions = object.actions.map((action) => {
        const served = withoutActionHandlerSource(action);
        if (served !== action) changed = true;
        return served;
    });
    return changed ? ({ ...object, actions } as T) : object;
}

/**
 * The document of `metaType` as that caller is served it. `action` and
 * `object` are the two types whose documents carry a handler's source; every
 * other type is returned as it came.
 */
export function withoutHandlerSources<T>(metaType: string, document: T): T {
    if (metaType === 'action') return withoutActionHandlerSource(document);
    if (metaType === 'object') return withoutObjectHandlerSources(document);
    return document;
}

/**
 * What {@link withoutHandlerSources} withheld from `stored` when the gate
 * served `served`: one entry per action whose source `stored` carries and
 * `served` does not, or empty. The plain read's cached arm folds it into its
 * shared validator, so a caller served the source and one served without it
 * are never answered one `ETag` for two different bodies. The entries are
 * shaped so no list view name or other folded name can equal one.
 */
export function withheldHandlerSources(metaType: string, stored: unknown, served: unknown): string[] {
    if (stored === served) return [];
    const entry = (action: unknown, index: number): string =>
        `handler-source:${isRec(action) && typeof action.name === 'string' ? action.name : `#${index}`}`;
    if (metaType === 'action') {
        return carriesHandlerSource(stored) && !carriesHandlerSource(served) ? [entry(stored, 0)] : [];
    }
    if (metaType !== 'object' || !isRec(stored) || !Array.isArray(stored.actions)) return [];
    const kept = new Set<string>();
    if (isRec(served) && Array.isArray(served.actions)) {
        served.actions.forEach((action, index) => {
            if (carriesHandlerSource(action)) kept.add(entry(action, index));
        });
    }
    const withheld: string[] = [];
    stored.actions.forEach((action, index) => {
        if (carriesHandlerSource(action) && !kept.has(entry(action, index))) withheld.push(entry(action, index));
    });
    return withheld;
}
