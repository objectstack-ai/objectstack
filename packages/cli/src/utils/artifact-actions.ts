// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A package body with each bound action once (#47976), for the two commands
 * that send one: `os package install FILE` and, behind
 * {@link PUBLISH_SENDS_ACTIONS_ONCE}, `os package publish`.
 *
 * `defineStack()` copies an action bound to an object of its own stack into the
 * object's `actions` and keeps it in the top-level `actions`, so an artifact
 * carries every handler body twice. A runtime that installs a package puts a
 * top-level action on its object itself (`SchemaRegistry.attachBoundActions`;
 * the released 19.0.0 and 19.1.0 do), so the body sent leaves the object's copy
 * out.
 *
 * ⛔ Not the file `os build` writes. A server that boots from the file fills the
 * metadata service from it, and the released ones put nothing back there.
 *
 * All or nothing per object. An object keeps its `actions` unless what a runtime
 * puts back is that very list, and it is not when:
 *
 * - the object carries an action of its own, which a runtime serves before the
 *   ones it puts back, whatever their `order`;
 * - one of the names is also another top-level action's. 19.0.0 keeps one
 *   top-level action of a name per package, and would lose this one.
 */

type Body = Record<string, unknown>;

const isBody = (value: unknown): value is Body => value !== null && typeof value === 'object' && !Array.isArray(value);
const bodiesIn = (value: unknown): Body[] => (Array.isArray(value) ? value.filter(isBody) : []);
const orderOf = (action: Body): number => (typeof action.order === 'number' ? action.order : 0);

function withoutCopies(body: Body, timesNamed: ReadonlyMap<unknown, number>): Body {
  if (!Array.isArray(body.objects)) return body;
  const bound = new Map<unknown, Body[]>();
  for (const action of bodiesIn(body.actions)) {
    const held = bound.get(action.objectName);
    if (held) held.push(action);
    else bound.set(action.objectName, [action]);
  }
  const objects = body.objects.map((object: unknown) => {
    if (!isBody(object) || !Array.isArray(object.actions) || typeof object.name !== 'string') return object;
    const putBack = (bound.get(object.name) ?? []).slice().sort((a, b) => orderOf(a) - orderOf(b));
    if (putBack.length === 0 || putBack.some((action) => timesNamed.get(action.name) !== 1)) return object;
    if (JSON.stringify(putBack) !== JSON.stringify(object.actions)) return object;
    const { actions: _copies, ...rest } = object;
    return rest;
  });
  return { ...body, objects };
}

/** `bundle` with each bound action once, in the top-level `actions` of its package's body. `bundle` is not changed. */
export function withoutRepeatedActions<T>(bundle: T): T;
export function withoutRepeatedActions(bundle: unknown): unknown {
  if (!isBody(bundle)) return bundle;
  const timesNamed = new Map<unknown, number>();
  for (const body of [bundle, ...bodiesIn(bundle.packages)]) {
    for (const action of bodiesIn(body.actions)) timesNamed.set(action.name, (timesNamed.get(action.name) ?? 0) + 1);
  }
  const written = withoutCopies(bundle, timesNamed);
  return Array.isArray(bundle.packages)
    ? { ...written, packages: bundle.packages.map((entry: unknown) => (isBody(entry) ? withoutCopies(entry, timesNamed) : entry)) }
    : written;
}

/**
 * Whether `os package publish` sends the smaller body too. Off: a hosted
 * environment may boot from the published version, and a runtime pinned to a
 * release whose artifact door puts no action back would list its objects
 * without them.
 */
export const PUBLISH_SENDS_ACTIONS_ONCE = false;

/** The bundle `os package publish` sends for `artifact`. */
export function publishedBundle<T>(artifact: T, once: boolean = PUBLISH_SENDS_ACTIONS_ONCE): T {
  return once ? withoutRepeatedActions(artifact) : artifact;
}
