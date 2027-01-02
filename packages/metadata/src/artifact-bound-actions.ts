// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The bound actions of a package body put back on the objects they name
 * (#47976). Internal to the package; not exported from its entry.
 *
 * `defineStack()` writes an action bound to an object of its own stack into the
 * object's `actions` and keeps it in the top-level `actions`. A body may carry
 * it in the top-level `actions` alone. The engine's registry puts such an
 * action on the object it serves (`attachBoundActions`), and a server that
 * boots one environment copies no object of that registry into the metadata
 * service at boot: there the artifact door is the object's only writer, so it
 * puts the action back itself, by the registry's rule. The object's own
 * actions keep their order, and the missing ones follow, by `order`.
 *
 * An artifact of several packages carries each body under `packages[].manifest`,
 * and each is read by its own actions. An object that lists every
 * action bound to it comes back as the object it was, so an artifact with both
 * copies is registered as before.
 */

type Body = Record<string, unknown>;

const isBody = (value: unknown): value is Body => value !== null && typeof value === 'object' && !Array.isArray(value);
const orderOf = (action: Body): number => (typeof action.order === 'number' ? action.order : 0);

function onTheirObjects(body: Body): Body {
    if (!Array.isArray(body.objects) || !Array.isArray(body.actions)) return body;
    const bound = new Map<string, Body[]>();
    for (const action of body.actions) {
        if (!isBody(action) || typeof action.objectName !== 'string') continue;
        const held = bound.get(action.objectName);
        if (held) held.push(action);
        else bound.set(action.objectName, [action]);
    }
    let changed = false;
    const objects = body.objects.map((object: unknown) => {
        if (!isBody(object) || typeof object.name !== 'string') return object;
        const own: unknown[] = Array.isArray(object.actions) ? object.actions : [];
        const present = new Set(own.map((action) => (isBody(action) ? action.name : undefined)));
        const missing: Body[] = [];
        for (const action of bound.get(object.name) ?? []) {
            if (present.has(action.name)) continue;
            present.add(action.name);
            // A copy: the door stamps the top-level action with its package, and the object's entry carries no stamp.
            missing.push({ ...action });
        }
        if (missing.length === 0) return object;
        changed = true;
        return { ...object, actions: [...own, ...missing.sort((a, b) => orderOf(a) - orderOf(b))] };
    });
    return changed ? { ...body, objects } : body;
}

/** `artifact` with each package body's bound actions on that body's objects. Nothing given is changed. */
export function withBoundActionsOnObjects<T extends Body>(artifact: T): T {
    const own = onTheirObjects(artifact);
    if (!Array.isArray(own.packages)) return own as T;
    let changed = false;
    const packages = own.packages.map((entry: unknown) => {
        if (!isBody(entry) || !isBody(entry.manifest)) return entry;
        const manifest = onTheirObjects(entry.manifest);
        if (manifest === entry.manifest) return entry;
        changed = true;
        return { ...entry, manifest };
    });
    return (changed ? { ...own, packages } : own) as Body as T;
}
