/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * Tells who holds data read earlier that an action has run on the server
 * (objectstack#43826).
 *
 * A server action, an `api` action and a flow write past the data source, and
 * the client cannot know which records they wrote. `refreshAfter` says whether
 * the page reads again, which is another question: an action that asks for no
 * refresh has written all the same. So a holder drops what it holds on every
 * one of them, and nobody is asked to read anything.
 */

const listeners = new Set<() => void>();

/** Hear of every action that ran on the server. Answers the unsubscribe. */
export function subscribeActionWrites(hear: () => void): () => void {
  listeners.add(hear);
  return () => {
    listeners.delete(hear);
  };
}

/**
 * An action, or one step of a flow, has run on the server. Said whatever it
 * answered: a run that failed or lost its answer may have written first.
 */
export function announceActionWrite(): void {
  for (const hear of Array.from(listeners)) hear();
}
