/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The one recogniser of a failed code-split chunk (objectstack#43262).
 *
 * A `lazy()` component whose chunk the browser could not fetch keeps that
 * rejection for the page's life: remounting the subtree throws the same error
 * at once, so an error boundary's Retry cannot clear it. Only a page reload
 * fetches the chunk again. Every boundary that offers recovery asks this
 * function which of the two to offer, so they agree on what a chunk failure is.
 */

/**
 * The messages a failed dynamic import rejects with: Chromium, Firefox, Safari,
 * and Vite's preload helper for a chunk's CSS.
 */
const CHUNK_FETCH_FAILURE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

/** True when `error` is the rejection of a dynamic import whose chunk could not be fetched. */
export function isChunkFetchError(error: unknown): boolean {
  return error instanceof Error && CHUNK_FETCH_FAILURE.test(error.message);
}
