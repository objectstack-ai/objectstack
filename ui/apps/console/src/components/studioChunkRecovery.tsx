// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `/studio` subtree's recovery from a builder chunk that failed to load.
 *
 * ## Why the subtree needs its own boundary
 *
 * `/studio/*` mounts outside `ConsoleLayout`, so the app-shell `ErrorBoundary`
 * that `AppContent` puts around every other page never sees it, and `main.tsx`
 * renders no root boundary. The builder arrives through `lazy()`
 * (`StudioRoute.tsx`, objectui#11798), and a dynamic import whose chunk request
 * the browser aborts rejects with "Failed to fetch dynamically imported
 * module". A rejected `lazy()` throws at render; with no boundary above it,
 * React unmounts the whole root and the page stays blank until the user
 * reloads by hand.
 *
 * ## What the boundary does
 *
 *  - The builder chunk failed to load ({@link loadStudioBuilder}'s rejection,
 *    recognised as a dynamic-import fetch error): ONE `location.reload()`,
 *    guarded by a sessionStorage counter, the shape of the boot-entry retry in
 *    `index.html` (`RETRY_KEY`). The reload fetches a fresh document and fresh
 *    chunk requests; a builder that mounts clears the counter.
 *  - A second chunk failure within the guard, a storage that cannot keep the
 *    counter, or any other error: the app-shell `ErrorBoundary`'s own fallback,
 *    whose strings are already translated. Never an empty root.
 *  - That fallback, for any chunk fetch error: Refresh in place of Try Again.
 *    `lazy()` keeps its rejection for the page's life, so Try Again would
 *    remount a subtree that throws the same error at once. Refresh clears the
 *    counter, then reloads ({@link reloadClearingGuard}).
 *
 * ## Why clearing the counter cannot loop
 *
 * Only the click clears it: drawing the fallback, mounting it, or failing again
 * leaves the counter alone. So each click buys at most one automatic reload,
 * after which a failure draws the fallback again and waits for the next click.
 *
 * ## Why only the builder loader's own rejection reloads
 *
 * The counter is cleared when the builder mounts. A chunk the builder loads
 * LATER (a designer, a lazy page) could fail after that clear, on every load:
 * reloading for it would reload forever. So only a rejection of
 * {@link loadStudioBuilder} is recovered by an automatic reload; any later
 * chunk failure renders the fallback, whose Refresh reloads only when clicked.
 */

import { Component, useEffect, type ComponentType, type ReactNode } from 'react';
import { ErrorBoundary, LoadingFallback } from '@object-ui/app-shell';

/** The sessionStorage key of the reload counter. */
export const STUDIO_CHUNK_RELOAD_KEY = 'os-studio-chunk-reloads';
const MAX_RELOADS = 1;

/**
 * The messages a failed dynamic import rejects with: Chromium, Firefox, Safari,
 * and Vite's preload helper for a chunk's CSS.
 */
const CHUNK_FETCH_FAILURE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

/** Rejections of {@link loadStudioBuilder}, so the boundary reloads for them alone. */
const builderLoadFailures = new WeakSet<object>();

/** True when `error` is the rejection of a dynamic import whose chunk could not be fetched. */
export function isChunkFetchError(error: unknown): boolean {
  return error instanceof Error && CHUNK_FETCH_FAILURE.test(error.message);
}

/** The counter, or `null` when sessionStorage is unavailable, which never reloads. */
function readReloads(): number | null {
  try {
    return Number(window.sessionStorage.getItem(STUDIO_CHUNK_RELOAD_KEY)) || 0;
  } catch {
    return null;
  }
}

function writeReloads(count: number): boolean {
  try {
    if (count) window.sessionStorage.setItem(STUDIO_CHUNK_RELOAD_KEY, String(count));
    else window.sessionStorage.removeItem(STUDIO_CHUNK_RELOAD_KEY);
    return true;
  } catch {
    return false;
  }
}

function canReloadFor(error: unknown): boolean {
  if (!(error instanceof Error) || !builderLoadFailures.has(error) || !isChunkFetchError(error)) return false;
  const reloads = readReloads();
  return reloads !== null && reloads < MAX_RELOADS;
}

/**
 * The fallback's Refresh: clears the counter, so the reloaded page may reload
 * once more by itself, then reloads. Runs only on the user's click; a storage
 * that cannot clear still reloads, since the user asked for it.
 */
function reloadClearingGuard(): void {
  writeReloads(0);
  window.location.reload();
}

/** A chunk fetch error's fallback offers Refresh; any other error keeps Try Again. */
function reloadForChunkFailure(error: Error): (() => void) | undefined {
  return isChunkFetchError(error) ? reloadClearingGuard : undefined;
}

/**
 * `loader` (the builder's `import()`), with its rejection marked as the
 * builder's own for the boundary below.
 */
export function loadStudioBuilder<M>(loader: () => Promise<M>): Promise<M> {
  return loader().catch((error: unknown) => {
    if (error && typeof error === 'object') builderLoadFailures.add(error);
    throw error;
  });
}

/**
 * `Inner`, clearing the reload counter once it has mounted: the builder chunk
 * arrived and rendered, so the next failure in this session may reload again.
 */
export function clearsReloadsOnMount<P extends object>(Inner: ComponentType<P>): ComponentType<P> {
  function StudioBuilderMounted(props: P) {
    useEffect(() => {
      writeReloads(0);
    }, []);
    return <Inner {...props} />;
  }
  return StudioBuilderMounted;
}

interface ReloadBoundaryState {
  error: Error | null;
  reloading: boolean;
}

/**
 * Catches the subtree's errors; a recoverable chunk failure reloads, anything
 * else is rethrown from `render` so the app-shell `ErrorBoundary` above draws
 * its fallback. That boundary unmounts this one while it shows the fallback, so
 * its Try again, offered for an error that is not a chunk failure, mounts a
 * fresh one.
 */
class ChunkReloadBoundary extends Component<{ children: ReactNode }, ReloadBoundaryState> {
  state: ReloadBoundaryState = { error: null, reloading: false };

  static getDerivedStateFromError(error: Error): ReloadBoundaryState {
    return { error, reloading: canReloadFor(error) };
  }

  componentDidCatch() {
    if (!this.state.reloading) return;
    const reloads = readReloads();
    if (reloads === null || !writeReloads(reloads + 1)) {
      this.setState({ reloading: false });
      return;
    }
    window.location.reload();
  }

  render() {
    const { error, reloading } = this.state;
    if (!error) return this.props.children;
    if (!reloading) throw error;
    return <LoadingFallback />;
  }
}

/**
 * The `/studio` element's error boundary: one guarded reload for a failed
 * builder chunk, else the fallback, which offers Refresh for a chunk failure.
 */
export function StudioChunkRecovery({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary reloadFor={reloadForChunkFailure}>
      <ChunkReloadBoundary>{children}</ChunkReloadBoundary>
    </ErrorBoundary>
  );
}
