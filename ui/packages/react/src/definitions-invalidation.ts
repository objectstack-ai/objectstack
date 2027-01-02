/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * definitions-invalidation — the signal that the DEFINITIONS an open view draws
 * from have changed: an object's fields, a list view's columns
 * (objectstack#48074). `data-invalidation.ts` is the same for records.
 *
 * A view reads the definition once, when it opens, so a column published while
 * it was open stayed away until it was opened again. The host knows when the
 * server's definitions moved on, drops what it cached of them, and then calls
 * {@link notifyDefinitionsChanged}. A reader names {@link useDefinitionsRevision}
 * in its read effect and reads again IN PLACE: nothing is remounted, and an
 * answer equal to the one in hand is kept (`useSettledSchema`, or
 * `keepSameDefinition` beside it), so a change to another item redraws nothing.
 */

import { useSyncExternalStore } from 'react';

let revision = 0;
const listeners = new Set<() => void>();

/** Say that definitions changed on the server. Call it after the caches of them are dropped. */
export function notifyDefinitionsChanged(): void {
  revision += 1;
  for (const listener of Array.from(listeners)) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const currentRevision = (): number => revision;

/** A number that moves with every {@link notifyDefinitionsChanged}: name it in the effect that reads a definition. */
export function useDefinitionsRevision(): number {
  return useSyncExternalStore(subscribe, currentRevision, currentRevision);
}
