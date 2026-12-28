// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44777: whether the console chrome's empty frame
 * (`ConsoleBootShell`) is on screen, for a reader above the routes.
 *
 * The frame is drawn by several gates in a row (the adapter, the organization
 * list, the permission answer, the app list), each inside the route, so nothing
 * above the routes could tell "the route is still booting" from "the route has
 * drawn". The create dialog's host reads it to stay on screen until the new
 * app has (`NewPackageDialogHost`).
 *
 * It says only that a frame is mounted. It carries no reason, and nothing a
 * gate decides may be read from it.
 *
 * @module
 */

import { useLayoutEffect, useSyncExternalStore } from 'react';

let mounted = 0;
const listeners = new Set<() => void>();

function change(by: 1 | -1): void {
  mounted += by;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while a `ConsoleBootShell` is mounted, as of now: for an effect. */
export function isBootShellOnScreen(): boolean {
  return mounted > 0;
}

/**
 * Counts the calling frame in while it is mounted. A layout effect, so the
 * count is right before any passive effect of the same commit reads it: one
 * gate's frame replaced by the next one's never reads as "no frame".
 */
export function useCountedBootShell(): void {
  useLayoutEffect(() => {
    change(1);
    return () => change(-1);
  }, []);
}

/**
 * {@link isBootShellOnScreen}, re-rendering the reader when it changes. A
 * render that commits together with a frame ran before the frame was counted,
 * so an effect that acts on the answer asks {@link isBootShellOnScreen} itself.
 */
export function useBootShellOnScreen(): boolean {
  return useSyncExternalStore(subscribe, isBootShellOnScreen, isBootShellOnScreen);
}
