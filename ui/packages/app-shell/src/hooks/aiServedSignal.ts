// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether the agent catalog this session last read lists an agent: AI is on for
 * this viewer (objectstack#43224).
 *
 * `ConsoleShell` draws the "AI has stopped" banner above every route, outside
 * the data layer whose authenticated fetch the catalog read rides. So the shell
 * does not read the catalog. The surfaces that already do report what they
 * learned here, and the shell only listens: a runtime with no AI gets no
 * request it did not get before.
 */
import { useEffect, useSyncExternalStore } from 'react';

let served = false;
const listeners = new Set<() => void>();

function setServed(next: boolean): void {
  if (served === next) return;
  served = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Test seam: forget the last answer. Not public. */
export function __resetAiServed(): void {
  setServed(false);
}

/** Report a catalog read: `undefined` while it has not answered, which changes nothing. */
export function useReportAiServed(answer: boolean | undefined): void {
  useEffect(() => {
    if (answer !== undefined) setServed(answer);
  }, [answer]);
}

/** The last reported answer; false until a catalog read lists an agent. */
export function useAiServed(): boolean {
  return useSyncExternalStore(subscribe, () => served, () => false);
}
