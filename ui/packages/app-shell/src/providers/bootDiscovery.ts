// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42717 — the boot's discovery read, retried quietly while the
 * environment wakes. The ONE retry loop of the console's boot: the adapter's
 * first connection (`AdapterProvider`) and `ConditionalAuthWrapper` both read
 * through it, and nothing else retries discovery before the boot has an answer.
 *
 * - One try is bounded at {@link DISCOVERY_TRY_TIMEOUT_MS}. It goes through
 *   `getSharedDiscovery`, so a read already on the wire (the console starts one
 *   at module evaluation) is joined and not asked twice.
 * - A try with no answer (a timeout, a network error) or any answer that is not
 *   a 4xx is tried again after {@link RETRY_DELAYS_MS}, the last delay repeating.
 *   The adapter's own window retries every failure too; the 4xx is the one
 *   difference, because the server has then decided.
 * - No try starts past {@link BOOT_DISCOVERY_BUDGET_MS}. A try that started
 *   inside it keeps its whole bound, so the wait can end a few seconds later;
 *   the error states the wait as it was.
 */

import { ENVIRONMENT_START_BUDGET_MS, getSharedDiscovery } from '@object-ui/data-objectstack';
import type { BootFailure } from './bootConnection.js';

/** How long one try waits for the server. */
export const DISCOVERY_TRY_TIMEOUT_MS = 10_000;

/**
 * How long the boot keeps starting new tries: as long as the adapter keeps
 * sending a read of an open page again (objectstack#43217).
 */
export const BOOT_DISCOVERY_BUDGET_MS = ENVIRONMENT_START_BUDGET_MS;

/** The wait before each retry; the last one repeats. */
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000] as const;

/** The boot's discovery read is over without an answer the console can use. */
export class BootDiscoveryError extends Error {
  constructor(
    /** For the developer console. */
    message: string,
    /** What the error block writes, in the reader's language (`bootFailureText`). */
    readonly failure: BootFailure,
  ) {
    super(message);
    this.name = 'BootDiscoveryError';
  }
}

export interface BootDiscoveryOptions {
  /** The server's base URL; empty for the page's own origin. */
  baseUrl: string;
  /** Sends one try. It must honour `init.signal`, which carries the try's bound. */
  fetch: (url: string, init: { method: 'GET'; signal: AbortSignal }) => Promise<Response>;
  /** Aborted once the caller no longer waits: no further try starts. */
  signal: AbortSignal;
  /** Called when a try failed and another one follows. */
  onRetry?: () => void;
}

/**
 * The server a base URL names, spelled as `ObjectStackAdapter` spells it (no
 * trailing slash, no `/api/vN`): the shared discovery cache is keyed on it.
 */
function serverBaseOf(baseUrl: string): string {
  return baseUrl.replace(/\/$/, '').replace(/\/api\/v\d+$/i, '');
}

/** One try: the document out of its `{ success, data }` envelope, or a throw. */
async function askOnce(url: string, send: BootDiscoveryOptions['fetch']): Promise<unknown> {
  const bound = new AbortController();
  const timer = setTimeout(() => bound.abort(), DISCOVERY_TRY_TIMEOUT_MS);
  try {
    const res = await send(url, { method: 'GET', signal: bound.signal });
    if (!res.ok) throw Object.assign(new Error(`discovery ${res.status}`), { status: res.status });
    const body = await res.json();
    return body && typeof body.success === 'boolean' && 'data' in body ? body.data : body;
  } catch (err) {
    throw bound.signal.aborted ? new Error('discovery timeout') : err;
  } finally {
    clearTimeout(timer);
  }
}

function statusOf(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null | undefined)?.status;
  return typeof status === 'number' ? status : undefined;
}

/** Resolves after `ms`, or at once when `signal` aborts, with no timer left. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
}

/**
 * The discovery document, once the server answers with one. Rejects with a
 * {@link BootDiscoveryError} on a 4xx answer, or once the budget is spent.
 *
 * An abort ends the retries, never the try in flight: that request is shared,
 * and whoever mounts next joins it. The promise then rejects with the abort's
 * reason, which the caller that aborted ignores.
 */
export async function readBootDiscovery({
  baseUrl,
  fetch: send,
  signal,
  onRetry,
}: BootDiscoveryOptions): Promise<unknown> {
  const base = serverBaseOf(baseUrl);
  const url = `${base}/api/v1/discovery`;
  const startedAt = Date.now();

  for (let tries = 0; ; tries++) {
    try {
      return await getSharedDiscovery(base, () => askOnce(url, send));
    } catch (err) {
      signal.throwIfAborted();
      const status = statusOf(err);
      if (status !== undefined && status >= 400 && status < 500) {
        throw new BootDiscoveryError(`discovery refused: HTTP ${status}`, { kind: 'refused', status });
      }
      const waitedMs = Date.now() - startedAt;
      const delay = RETRY_DELAYS_MS[Math.min(tries, RETRY_DELAYS_MS.length - 1)];
      if (waitedMs + delay >= BOOT_DISCOVERY_BUDGET_MS) {
        const seconds = Math.round(waitedMs / 1000);
        throw new BootDiscoveryError(
          `discovery not answered in ${seconds} s${status === undefined ? '' : `: HTTP ${status}`}`,
          { kind: 'notAnswering', seconds, status },
        );
      }
      onRetry?.();
      await pause(delay, signal);
      signal.throwIfAborted();
    }
  }
}
