/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The object definitions the page around a block was handed, each with its
 * list views merged in (objectstack#46624).
 *
 * A record route and a page route read the objects they bind by name and leave
 * the object registry unread, so a block that asks the registry for its child
 * object finds nothing there, or finds it only once something else on the page
 * has loaded the registry. The page has the definition from the start; this
 * context hands it down.
 */

import { createContext, useContext } from 'react';
import { useMetadataSelector, type MetadataContextValue } from './AppShellContext.js';

/** The page's objects. Null outside a page that hands them down. */
export const HostObjectsContext = createContext<readonly unknown[] | null>(null);

export interface ListedObject<T> {
  /** The object as it is listed, or `undefined` where it is not. */
  object: T | undefined;
  /** The object registry, which may bring it or its list views, is on the wire. */
  pending: boolean;
}

const named = (objects: readonly unknown[] | null | undefined, name: string | undefined) =>
  (name ? objects?.find((object) => (object as { name?: unknown } | null)?.name === name) : undefined);

/**
 * The object `name` as the page lists it, its list views included.
 *
 * Under a page that hands its objects down, that page alone answers: what the
 * registry holds later moves nothing. Elsewhere the registry answers, with what
 * it holds while it is read again. ⛔ Reading `metadata.objects` starts that
 * whole read when nothing has, so it is read only once something has: a block
 * never asks for it.
 */
export function useListedObject<T extends object>(name: string | undefined): ListedObject<T> {
  const host = useContext(HostObjectsContext);
  const statusOf = (metadata: MetadataContextValue) => metadata.getTypeStatus?.('object') ?? 'ready';
  const registered = useMetadataSelector((metadata) =>
    (host === null && ['ready', 'loading'].includes(statusOf(metadata)) ? named(metadata.objects, name) : undefined));
  const loading = useMetadataSelector((metadata) => statusOf(metadata) === 'loading');
  const object = (host === null ? registered : named(host, name)) as T | undefined;
  return { object, pending: loading && (host === null || !object) };
}
