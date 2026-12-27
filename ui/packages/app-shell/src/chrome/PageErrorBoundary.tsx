// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The error boundary of a whole page (objectstack#45816).
 *
 * A server serves the one console build it has. After an upgrade, a tab that
 * was already open asks for its own build's chunks, and the ones it has not
 * loaded yet answer 404. By the time that failure reaches a page's boundary the
 * page is gone, so the one thing left to do is what Refresh does: load the
 * address again, with the new build. This boundary does it by itself, once.
 *
 *  - ONE reload for a chunk at an address, kept in sessionStorage. The new
 *    build names its chunks differently, so the same chunk failing again means
 *    that the reload did not help: the `ErrorBoundary` fallback is drawn, with
 *    its Refresh. Nothing clears an entry, so no order of successes and
 *    failures can loop.
 *  - Only when the server answers. A chunk also fails while the server is down
 *    or restarting, and a reload then trades the console for the browser's own
 *    error page.
 *  - Any other error, and a storage that keeps nothing, draws the fallback.
 *
 * A part of a page with a boundary of its own (`SchemaErrorBoundary`) never
 * reaches this one: the page around it stands, so its Refresh waits for a click.
 */

import { Component, type ReactNode } from 'react';
import { isChunkFetchError } from '@object-ui/react';
import { ErrorBoundary } from './ErrorBoundary.js';

/** The sessionStorage key of the chunk failures already reloaded for. */
export const PAGE_CHUNK_RELOADS_KEY = 'os-page-chunk-reloads';

/** How long the server may take to answer before the fallback is drawn instead. */
const SERVER_ANSWER_TIMEOUT_MS = 10_000;

/**
 * One failure's identity: the message, which names the chunk in Chromium and
 * Firefox, and the address, since Safari's message names nothing.
 */
function failureId(error: Error): string {
  return `${window.location.pathname} ${error.message}`;
}

/** The failures already reloaded for, or `null` when sessionStorage is unavailable. */
function readReloads(): string[] | null {
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(PAGE_CHUNK_RELOADS_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return null;
  }
}

/** Records the failure; `false` when it could not be kept, which must not reload. */
function recordReload(id: string): boolean {
  try {
    window.sessionStorage.setItem(PAGE_CHUNK_RELOADS_KEY, JSON.stringify([...(readReloads() ?? []), id]));
    return true;
  } catch {
    return false;
  }
}

function canReloadFor(error: unknown): boolean {
  if (!(error instanceof Error) || !isChunkFetchError(error)) return false;
  const reloads = readReloads();
  return reloads !== null && !reloads.includes(failureId(error));
}

/** Whether the server answers this address now. */
async function serverAnswers(): Promise<boolean> {
  try {
    const answer = await fetch(window.location.href, {
      cache: 'no-store',
      signal: AbortSignal.timeout(SERVER_ANSWER_TIMEOUT_MS),
    });
    return answer.ok;
  } catch {
    return false;
  }
}

interface ChunkReloadState {
  error: Error | null;
  reloading: boolean;
}

/**
 * Reloads for a failed chunk, drawing `loading` meanwhile. Everything else is
 * thrown again from `render`, so the `ErrorBoundary` above draws its fallback;
 * that unmounts this one, and Try Again mounts a fresh one.
 */
class ChunkReloadBoundary extends Component<{ children: ReactNode; loading: ReactNode }, ChunkReloadState> {
  state: ChunkReloadState = { error: null, reloading: false };

  static getDerivedStateFromError(error: Error): ChunkReloadState {
    return { error, reloading: canReloadFor(error) };
  }

  componentDidCatch(error: Error) {
    if (this.state.reloading) void this.reload(error);
  }

  private async reload(error: Error) {
    const id = failureId(error);
    if ((await serverAnswers()) && recordReload(id)) window.location.reload();
    else this.setState({ reloading: false });
  }

  render() {
    const { error, reloading } = this.state;
    if (!error) return this.props.children;
    if (!reloading) throw error;
    return this.props.loading;
  }
}

/** Wraps a whole page; `loading` is what it draws until the reload takes over. */
export function PageErrorBoundary({ children, loading }: { children: ReactNode; loading: ReactNode }) {
  return (
    <ErrorBoundary>
      <ChunkReloadBoundary loading={loading}>{children}</ChunkReloadBoundary>
    </ErrorBoundary>
  );
}
