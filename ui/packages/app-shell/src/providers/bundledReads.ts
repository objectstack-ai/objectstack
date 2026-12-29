/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#28645 — what `MetadataProvider` answers from the app bundle, for
 * readers that must answer in render. Its own module, beside the provider, so
 * a test that stands in for the provider module leaves these readers on their
 * no-provider answer (a miss: every read reads its list).
 */

import { createContext, use, useCallback, useContext, useRef, useSyncExternalStore } from 'react';
import { isPointerRelatedListChild, relatedListEntryName } from '@objectstack/spec/browser-safe';
import { MetadataStoreCtx } from '@object-ui/react';

/**
 * One bundle-first read: `pending` while the app bundle that may hold it has
 * not answered yet; `hit` with what the bundle holds; `miss` when no bundle
 * can answer it — none was entered, draft preview, a host adapter without the
 * bundle, or an item outside it. On a miss the reader reads its list exactly
 * as it did before the bundle, so an item the bundle lacks is answered by the
 * same read, prefer-local resolution (ADR-0048) included.
 */
export type BundledRead<T = unknown> =
  | { readonly state: 'pending' }
  | { readonly state: 'hit'; readonly value: T }
  | { readonly state: 'miss' };

export const BUNDLE_PENDING: BundledRead<never> = Object.freeze({ state: 'pending' as const });
export const BUNDLE_MISS: BundledRead<never> = Object.freeze({ state: 'miss' as const });

/** What this provider answers from the app bundle, for readers that must answer in render. */
export interface BundledReads {
  /**
   * The `type` / `name` item the active app bundle holds. With
   * `ownerPackageId`, an item another package owns is a miss: the list's
   * prefer-local pick (`preferLocal`) decides between same-named items.
   */
  item(type: string, name: string, ownerPackageId?: unknown): BundledRead<any>;
  /**
   * The view documents to compose `objectNames` with: the bundle's, when it
   * holds every one of those objects (it holds every view bound to an object
   * it holds); a miss otherwise, and the `/meta/view` list composes them.
   */
  viewsFor(objectNames: readonly string[]): BundledRead<unknown[]>;
  /**
   * objectstack#29552 — the names of the bundle's objects that point at
   * `objectName` (a `lookup` / `master_detail` field whose `reference` names
   * it), when the active bundle is `appName`'s and that app's navigation
   * reaches `objectName`. The server adds to an app's bundle every object that
   * points at an object its navigation reaches (`inboundRelationObjects`,
   * judged over the same object list the registry is read from), so for such
   * an object these are every object that points at it: what a record page
   * synthesized for it derives its related lists from. Pending while
   * `appName`'s bundle is not in.
   *
   * objectstack#42692 — when that bundle cannot say (an object of another app,
   * one no app's navigation reaches, no `appName`), the server's reference
   * read answers (`GET /meta/object/OBJECT/references`, over every registered
   * object), and one `GET /meta/object?names=` reads the objects it names, in
   * the object list's order; pending while those are on the wire. A miss when
   * neither can say: a draft preview, a server or an adapter without that read,
   * a read that failed, or the whole object list already in hand. The reader
   * then reads the whole list.
   */
  objectsReferencing(appName: string | undefined, objectName: string): ReferencingRead;
}

/**
 * What {@link BundledReads.objectsReferencing} answers. `byServer`: the
 * reference read answered, not the app bundle, so what those objects link to
 * may be outside the bundle too.
 */
export type ReferencingRead = BundledRead<readonly string[]> & { readonly byServer?: true };

/**
 * objectstack#40888 — the children an object's own `relatedLists` names (a
 * bare child, or the child of a `child.field` entry; never a built-in tab). A
 * record pointer (a text field declaring `referenceVia`) points at every
 * object, so no read of what points at this one finds it: the declaration is
 * what names it. `deriveRelatedLists` decides whether each draws a list.
 */
export function declaredPointerChildren(definition: unknown, objectName: string): string[] {
  const declared = (definition as { relatedLists?: unknown } | null | undefined)?.relatedLists;
  const out: string[] = [];
  for (const entry of Array.isArray(declared) ? declared : []) {
    const child = relatedListEntryName(entry)?.split('.')[0];
    if (child && child !== objectName && isPointerRelatedListChild(child) && !out.includes(child)) out.push(child);
  }
  return out;
}

/**
 * objectstack#42692 — the objects a `GET /meta/object/OBJECT/references`
 * answer names as pointing at `objectName` through a field of theirs, or
 * `null` for an answer that is not one. The answer also lists what names the
 * object outside a field (an action, a flow, a view), which draws no related
 * list. It names every such object, those this caller may not read included:
 * the `?names=` read that follows leaves those out.
 */
export function objectsNamedByReferences(answer: unknown, objectName: string): string[] | null {
  const references = (answer as { references?: unknown } | null | undefined)?.references;
  if (!Array.isArray(references)) return null;
  const names = new Set<string>();
  for (const ref of references as Array<{ type?: unknown; name?: unknown; path?: unknown } | null>) {
    if (ref?.type !== 'object' || typeof ref.name !== 'string' || !ref.name || ref.name === objectName) continue;
    if (typeof ref.path === 'string' && ref.path.startsWith('fields')) names.add(ref.name);
  }
  return [...names];
}

export const BundledReadsCtx = createContext<BundledReads | null>(null);

/**
 * objectstack#37903 — the same reads as {@link BundledReadsCtx}, behind ONE
 * object for the provider's lifetime. `useBundledItem` reads it and is woken
 * by the metadata store when the bundle changes, instead of re-rendering with
 * every new {@link BundledReadsCtx} value (one per metadata change).
 */
export const BundledReadsStoreCtx = createContext<BundledReads | null>(null);

/**
 * The store key a change to what the bundle answers is recorded under: a
 * bundle landing, an app it does not hold, no bundle at all. No metadata type
 * is named this.
 */
export const BUNDLE_STORE_KEY = '#bundle';
const BUNDLE_STORE_KEYS: readonly string[] = [BUNDLE_STORE_KEY];
const NO_SUBSCRIBE = (): (() => void) => () => {};

/** The same answer: the same state, and for a hit, the same item. */
function sameBundledRead(a: BundledRead<unknown>, b: BundledRead<unknown>): boolean {
  if (a.state !== b.state) return false;
  return a.state !== 'hit' || (b.state === 'hit' && Object.is(a.value, b.value));
}

/** The provider's {@link BundledReads}, or `null` outside a `MetadataProvider` (every read then reads its list). */
export function useBundledReads(): BundledReads | null {
  return useContext(BundledReadsCtx);
}

/**
 * {@link BundledReads.item} as a hook; a miss outside a `MetadataProvider` or
 * with no name. Under a provider it re-renders when its read's answer changes
 * (objectstack#37903): a bundle landing, an app it does not hold, a world
 * switch, never another metadata type landing.
 */
export function useBundledItem(type: string, name: string | undefined | null, ownerPackageId?: unknown): BundledRead<any> {
  const stable = useContext(BundledReadsStoreCtx);
  const store = useContext(MetadataStoreCtx);
  const subscribed = stable !== null && store !== null;
  // Without the provider's stable reads (a test that stands in for the
  // provider), read the context as before. `use` reads it conditionally, so a
  // reader under the provider never subscribes to its per-change value.
  const legacy = subscribed ? null : use(BundledReadsCtx);
  const subscribe = useCallback(
    (listener: () => void) => (subscribed ? store.subscribe(listener, BUNDLE_STORE_KEYS) : NO_SUBSCRIBE()),
    [subscribed, store],
  );
  const lastRef = useRef<BundledRead<any> | null>(null);
  const getSnapshot = (): BundledRead<any> => {
    const reads = subscribed ? stable : legacy;
    const next = reads && name ? reads.item(type, name, ownerPackageId) : BUNDLE_MISS;
    const last = lastRef.current;
    if (last && sameBundledRead(last, next)) return last;
    lastRef.current = next;
    return next;
  };
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * A by-name read in a reader that answers in render (a label resolver): the
 * item the bundle holds; nothing while the bundle is on the wire; else the
 * first item named `name` in `list()`, which is read only then — exactly the
 * lookup the reader made before the bundle.
 */
export function bundledFirst(
  reads: BundledReads | null,
  type: string,
  name: string,
  list: () => readonly unknown[] | undefined,
): any {
  const bundled = reads ? reads.item(type, name) : BUNDLE_MISS;
  if (bundled.state === 'hit') return bundled.value;
  if (bundled.state === 'pending') return undefined;
  return (list() ?? []).find(
    (item) => !!item && typeof item === 'object' && (item as { name?: unknown }).name === name,
  );
}
