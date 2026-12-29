/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40908 — the phase a running local install has reached.
 *
 * `installLocal` (`./marketplaceApi.ts`) sends a `progressId` of the page's
 * making; while that request is open, the runtime answers the phase under it
 * at `GET /api/v1/marketplace/install-local/progress/:progressId`, to the user
 * who started the install only. A module of its own, beside the install call
 * rather than in it: the page reads it on every render of an install, and a
 * read that fails is never an error the page shows.
 */

import { createAuthenticatedFetch } from '@object-ui/auth';

const SERVER_URL = (import.meta.env.VITE_SERVER_URL || '').replace(/\/$/, '');
const PROGRESS_BASE = `${SERVER_URL}/api/v1/marketplace/install-local/progress`;

/** The phases a local install walks, as the runtime names them (closed; objectstack#40908). */
export const INSTALL_LOCAL_PHASES = ['fetch', 'check', 'register', 'copy', 'migrate', 'seed', 'finish'] as const;
export type InstallLocalPhase = (typeof INSTALL_LOCAL_PHASES)[number];

/** The phase a running local install has reached: step `step` of `total`. */
export interface InstallLocalProgress {
  phase: InstallLocalPhase;
  step: number;
  total: number;
}

/**
 * A fresh progress id for `installLocal`: `crypto.randomUUID()` where the
 * page has it (a secure context), sixteen random bytes in hex otherwise.
 */
export function newInstallProgressId(): string {
  const c: Crypto | undefined = typeof globalThis.crypto === 'object' ? globalThis.crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * `GET /api/v1/marketplace/install-local/progress/:progressId` — the phase the
 * install this page started under `progressId` has reached (objectstack#40908).
 * `null` for anything else: a 404 (the install answered, or a runtime that
 * predates the route), a refusal, a failed request, or an answer it cannot
 * read. The page then shows what it showed before: the elapsed time.
 */
export async function getInstallLocalProgress(progressId: string, signal?: AbortSignal): Promise<InstallLocalProgress | null> {
  try {
    // The console's authenticated fetch, as every call to this runtime's own server.
    const res = await createAuthenticatedFetch()(`${PROGRESS_BASE}/${encodeURIComponent(progressId)}`, {
      credentials: 'include',
      headers: { 'Accept': 'application/json' },
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return null;
    const payload: unknown = await res.json().catch(() => ({}));
    const data = (payload as { data?: unknown } | null)?.data as { phase?: unknown; step?: unknown; total?: unknown } | undefined;
    const phase = data?.phase;
    const step = data?.step;
    const total = data?.total;
    if (typeof phase !== 'string' || !(INSTALL_LOCAL_PHASES as readonly string[]).includes(phase)) return null;
    if (typeof step !== 'number' || typeof total !== 'number' || !Number.isInteger(step) || !Number.isInteger(total)) return null;
    if (step < 1 || step > total) return null;
    return { phase: phase as InstallLocalPhase, step, total };
  } catch {
    return null;
  }
}
