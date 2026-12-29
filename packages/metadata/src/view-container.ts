// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `@objectstack/metadata/view-container` — the one spelling of "which object
 * does an aggregated `defineView` container bind to", as its own entry point.
 *
 * ## Why this subpath exists
 *
 * This is the `/errors` pattern taken a second time, for the same reason
 * (`src/errors.ts` carries the first telling). `@objectstack/metadata`'s ROOT
 * entry pulls `MetadataPlugin` → `NodeMetadataManager` → `chokidar`, plus
 * `glob` and `js-yaml`; a cross-package consumer that wants a six-line pure
 * function should not have to load any of that.
 *
 * The consumer that forced it is `packages/objectql`'s ADR-0076 lean entry.
 * `@objectstack/objectql/core` re-exports `engine.ts`, whose boot-loop
 * registrar has to mint the same registry key as this package's registrars
 * (commit 3c1bbd2a8), so it imports {@link deriveViewContainerObject} rather than
 * hand-copying the chain — and reaching it through the root entry made that
 * lean closure load the manager and the filesystem machinery for a function
 * that touches neither (commit 3bd9b3498 measured six extra modules,
 * 499,162 B, about 22 ms of init).
 *
 * ## Why the function now LIVES in `@objectstack/spec` (#22934)
 *
 * The stack contract asks the registrars' question too: `defineStack` refuses
 * two `views` containers that bind one object, because they occupy one
 * registry slot (`collectDuplicateEntryErrors` in the spec's `stack.zod.ts`).
 * The spec cannot import this package, so the declaration moved to
 * `packages/spec/src/ui/view-container-object.ts`, and this entry re-exports
 * it under the same name — one copy, so a registrar and the contract that
 * judges its slots cannot part in silence. The root export
 * (`index.ts` → `view-container-expansion.ts`) keeps its spelling too.
 *
 * What the move costs, stated rather than implied. This entry used to import
 * nothing (one module, 469 B, commit 3bd9b3498); it now loads the
 * `@objectstack/spec` ROOT entry. Every in-repo importer of this subpath
 * already loads that entry on its own: objectql's `engine.ts` and the CLI's
 * scaffold wiring import `isAggregatedViewContainer` from it, and
 * `@objectstack/metadata-protocol` and `@objectstack/rest` reach it through
 * their own imports and `@objectstack/core`'s. For them the edge adds no
 * module, and `check:lean-entry-closure`'s admitted package set for
 * `@objectstack/objectql/core` is unchanged. A consumer that loads ONLY this
 * subpath now pays for the spec entry. What the subpath still promises is the
 * part it was made for: none of the manager, the loaders or their filesystem
 * dependencies.
 */
import { expandViewContainer, type ExpandedViewItem } from '@objectstack/spec';

export { deriveViewContainerObject } from '@objectstack/spec';

/**
 * Whether a package body declares `object` itself: in its `objects` (a list,
 * or a map keyed by name), or in those of a nested plugin, whose objects
 * register under the body's own id. An `objectExtensions` entry adds to
 * another package's object and declares none.
 *
 * Read from the body, never from what has registered so far: a package may
 * load before the one that owns the object, and the answer must not depend on
 * which came first.
 */
export function packageBodyDeclaresObject(body: unknown, object: string): boolean {
  if (!body || typeof body !== 'object') return false;
  const { objects, plugins } = body as { objects?: unknown; plugins?: unknown };
  const declared = Array.isArray(objects)
    ? objects.some((o) => (o as { name?: unknown } | null | undefined)?.name === object)
    : !!objects && typeof objects === 'object' && Object.prototype.hasOwnProperty.call(objects, object);
  return declared || (Array.isArray(plugins) && plugins.some((plugin) => packageBodyDeclaresObject(plugin, object)));
}

/**
 * Expand a view container a package ships, the way every source loader files
 * it: the spec's `expandViewContainer`, less the default list the package did
 * not declare.
 *
 * With no `list`, the spec flags the container's first named list as the
 * object's default. That reads the author's intent only on the package's own
 * object. On another package's object the container adds lists and names no
 * default, so no list carries `isDefault` and the object keeps its own. A
 * `list` names a default wherever it is written, and is left as expanded.
 *
 * The runtime door (`expandRuntimeViewContainer` in
 * `@objectstack/metadata-protocol`) drops the flag from a stored container on
 * an object another package ships, with or without a `list`; the two differ on `list`
 * on purpose.
 */
export function expandPackagedViewContainer(
  object: string,
  container: { list?: unknown },
  ownsObject: boolean,
): ExpandedViewItem[] {
  const items = expandViewContainer(object, container);
  if (ownsObject || (container.list && typeof container.list === 'object')) return items;
  for (const item of items) if (item.viewKind === 'list') delete item.isDefault;
  return items;
}
