// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39928 — the cached "last landing route kind": which skeleton the
 * app root's landing drew the last time this browser landed in an app.
 *
 * The app root's own URL does not say which entry it opens, so its slot drew
 * the grid skeleton until the landing was decided and then the landing's kind
 * (a page, a dashboard): one shape change on every warm load of an app root.
 * The landing redirect records the kind it drew here, and the next load reads
 * it for the app root's `home` slot, and for `/` and `/home`, which land in
 * an app root in turn (`ConsoleBootShell`).
 *
 * ⭐ One word, nothing else: `grid`, `detail`, `page`, `dashboard` or
 * `workbench-home`. No app
 * name, no route, no user id: the value says what SHAPE the last landing had,
 * which no permission or person can be read from, so a different person
 * signing in on this browser sees nothing of the previous one's apps. The
 * pre-React frame in `apps/console/index.html` reads the same key, spelled
 * there again because a classic inline script cannot import.
 */

import type { SkeletonKind } from './skeletonKindForPath.js';

/** The `localStorage` key, spelled again in `apps/console/index.html`. */
export const LAST_LANDING_KIND_KEY = 'os:console:last-landing-kind';

/** The kinds a landing can draw: every kind but the app root's own `home`. */
const LANDING_KINDS: ReadonlySet<string> = new Set<SkeletonKind>(['grid', 'detail', 'page', 'dashboard', 'workbench-home']);

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    // Accessing `localStorage` throws on a blocked origin.
    return null;
  }
}

/** The kind the last landing drew, or `null` when none is kept or the value is not one this module writes. */
export function readLastLandingKind(): Exclude<SkeletonKind, 'home'> | null {
  const store = storage();
  if (!store) return null;
  try {
    const stored = store.getItem(LAST_LANDING_KIND_KEY);
    return stored && LANDING_KINDS.has(stored) ? (stored as Exclude<SkeletonKind, 'home'>) : null;
  } catch {
    return null;
  }
}

/** Keep the kind a landing drew. `home` is not a landing's kind and is not kept. */
export function recordLastLandingKind(kind: SkeletonKind): void {
  if (!LANDING_KINDS.has(kind)) return;
  const store = storage();
  if (!store) return;
  try {
    if (store.getItem(LAST_LANDING_KIND_KEY) !== kind) store.setItem(LAST_LANDING_KIND_KEY, kind);
  } catch {
    // A storage that refuses the write keeps nothing: the next app root draws `home`.
  }
}

/**
 * The kind the route slot draws: `kind` itself, except the app root's `home`,
 * which draws the last landing's kind when one is kept.
 */
export function landingAwareSkeletonKind(kind: SkeletonKind): SkeletonKind {
  if (kind !== 'home') return kind;
  return readLastLandingKind() ?? kind;
}
