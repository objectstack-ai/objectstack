/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41380 — after the control plane's own console installs a
 * package into ANOTHER environment, wait until that environment serves it.
 *
 * The install door answers once, when it has written the desired state; the
 * environment then rebuilds to serve it. Nothing this console renders comes
 * from that environment, so `waitForServedApp` (which reads THIS runtime's app
 * list) has nothing to read there. The control plane's installed-state read in
 * its SDK spelling, `GET /api/v1/cloud/environments/:id/packages/:manifestId`
 * (`environments.packages.get`), carries what the environment last reported
 * as `served` (cloud#3651, the reading `os package publish --install` polls):
 *
 * - `live`    — the environment's kernel was built with the installed version;
 * - `failed`  — it reported a failed build of it, with the redacted reason;
 * - `pending` — neither yet: the rebuild has not run or not reported.
 *
 * ⛔ The console's own probe, `…/installations/:packageId`, keeps its pinned
 * wire shape and carries no `served`, so it is not read here.
 *
 * Read through the SDK, same-origin: the control plane IS this runtime on
 * the path that reaches this wait. A tenant runtime installs into itself and waits on its
 * own app list instead.
 */

/**
 * How often one wait reads the installed state. It bounds the REQUEST RATE,
 * as `SERVED_APP_POLL_INTERVAL_MS` does for the app list.
 */
export const SERVED_INSTALL_POLL_INTERVAL_MS = 5_000;

/**
 * How long one wait lasts before it says the environment is not serving the
 * install yet. It bounds the WAIT, not the rebuild: the caller offers another.
 */
export const SERVED_INSTALL_WAIT_CAP_MS = 5 * 60_000;

/** One reading of `served`, as the control plane answers it. */
export type ServedInstallReading =
  | { state: 'live' | 'pending' }
  | { state: 'failed'; error: string | null }
  /**
   * The answer carries no `served` the console can read: a control plane
   * that predates it, a refusal (404 not installed, 403), or a body of
   * another shape. Nothing then tells the console how the environment is
   * doing, so the caller says only what the install answer said.
   */
  | { state: 'unreadable' };

export type ServedInstallWait =
  | { state: 'live' }
  | { state: 'failed'; error: string | null }
  /** The bound expired while every read answered `pending` (or failed to arrive). */
  | { state: 'pending' }
  | { state: 'unreadable' };

/** The one SDK member this wait calls: `environments.packages.get`. */
export interface ServedInstallationClient {
  environments: { packages: { get: (environmentId: string, packageId: string) => Promise<unknown> } };
}

/**
 * Read `served` once, through the SDK. A refusal in the 4xx band (not
 * installed there, no access) is `unreadable`: asking again changes nothing.
 * Anything else that fails THROWS: a read that never arrived says nothing
 * either way, and the wait goes on to its bound.
 */
export async function readServedInstallation(
  client: ServedInstallationClient,
  environmentId: string,
  manifestId: string,
): Promise<ServedInstallReading> {
  try {
    return servedReadingOf(await client.environments.packages.get(environmentId, manifestId));
  } catch (e) {
    const status = (e as { httpStatus?: unknown } | null)?.httpStatus;
    if (typeof status === 'number' && status >= 400 && status < 500) return { state: 'unreadable' };
    throw e;
  }
}

/** The `served` member of an installed-state answer (`{ success, data }` or bare). */
export function servedReadingOf(payload: unknown): ServedInstallReading {
  const record = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  const body = record(payload);
  const data = record(body?.data) ?? body;
  const served = record(data?.served);
  if (!served) return { state: 'unreadable' };
  if (served.state === 'live' || served.state === 'pending') return { state: served.state };
  if (served.state === 'failed') {
    return { state: 'failed', error: typeof served.error === 'string' && served.error.trim() ? served.error : null };
  }
  return { state: 'unreadable' };
}

export interface ServedInstallWaitOptions {
  /** One read of `served` for the environment and package the install named. */
  read: () => Promise<ServedInstallReading>;
  intervalMs?: number;
  capMs?: number;
  /** Injected by tests; defaults to a `setTimeout` promise. */
  sleep?: (ms: number) => Promise<void>;
  /** Injected by tests; defaults to `Date.now`. */
  now?: () => number;
  /**
   * Stops the wait: no read goes out after it aborts. The answer is then
   * `pending`, which a caller that aborted does not read.
   */
  signal?: AbortSignal;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Read `served` until it settles (`live`, `failed`) or the bound expires. The
 * first read goes out at once. An `unreadable` answer ends the wait at once:
 * asking again would not make it readable.
 */
export async function waitForServedInstallation(options: ServedInstallWaitOptions): Promise<ServedInstallWait> {
  const {
    read,
    intervalMs = SERVED_INSTALL_POLL_INTERVAL_MS,
    capMs = SERVED_INSTALL_WAIT_CAP_MS,
    sleep = defaultSleep,
    now = Date.now,
    signal,
  } = options;
  const deadline = now() + capMs;
  for (;;) {
    if (signal?.aborted) return { state: 'pending' };
    try {
      const reading = await read();
      if (reading.state !== 'pending') return reading;
    } catch {
      // A read that never arrived answers neither way; the bound ends the wait.
    }
    if (now() + intervalMs > deadline) return { state: 'pending' };
    await sleep(intervalMs);
  }
}
