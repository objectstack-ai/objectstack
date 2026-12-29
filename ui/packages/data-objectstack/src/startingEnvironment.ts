/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43217 — a read answered "the environment is still starting".
 *
 * The server declares that answer (objectstack#43216): status 503 with
 * `retryable: true` and a positive `retryAfterSeconds` in the body, at the top
 * level of the flat envelope or under `error` in the nested one. It says the
 * request was NOT executed and may be sent again after that many seconds. A 503
 * without those fields says neither, and is an answer like any other.
 *
 * This module reads the answer and says which requests may be resent. The loop
 * that resends them is the adapter's (`ObjectStackAdapter.sendRequest`).
 */

import { readErrorEnvelope } from './error-envelope';

/**
 * How long a request is kept trying while the environment starts, counted from
 * its first attempt. The console's boot reads discovery with the same budget.
 */
export const ENVIRONMENT_START_BUDGET_MS = 60_000;

/** What a declared "still starting" answer tells the client. */
export interface StartingAnswer {
  /** How long the server asks to wait before the request is sent again. */
  retryAfterMs: number;
  /** The error code the server named, for the reader who opens the details. */
  code?: string;
}

/**
 * The declared "still starting" answer in `response`, else `undefined`. Reads a
 * copy, so the caller still gets a response with an unread body.
 */
export async function startingAnswerOf(response: Response): Promise<StartingAnswer | undefined> {
  if (response.status !== 503) return undefined;
  let body: unknown;
  try {
    body = await response.clone().json();
  } catch {
    // A 503 with no JSON body (a proxy's page) declares nothing.
    return undefined;
  }
  const { code, retry } = readErrorEnvelope(body);
  return retry && { retryAfterMs: retry.retryAfterSeconds * 1000, ...(code ? { code } : {}) };
}

/**
 * The POST routes that only read: their question is too long for an address, so
 * it travels in the body. A record page opens through the first, grouped lists
 * and totals read through the second, dashboards and reports through the third.
 * The last two are Studio's: why a person has access, and the preview of an
 * email template. The list is closed: a POST that is not on it is a write.
 */
const READ_ONLY_POST_ROUTES = [
  /\/api\/v\d+\/data\/[^/]+\/[^/]+\/page$/,
  /\/api\/v\d+\/data\/[^/]+\/query$/,
  /\/api\/v\d+\/analytics\/dataset\/query(?:\/batch)?$/,
  /\/api\/v\d+\/security\/explain$/,
  /\/api\/v\d+\/email\/render$/,
];

/** Whether a request only reads, so the adapter may send it again by itself. */
export function isResendableRead(input: RequestInfo | URL, init?: RequestInit): boolean {
  const request = typeof input === 'object' && 'method' in input ? input : undefined;
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return true;
  // Text can be sent twice; a stream, or a `Request`'s own body, is spent by the first try.
  if (method !== 'POST' || typeof init?.body !== 'string') return false;
  const path = (request?.url ?? String(input)).split(/[?#]/, 1)[0];
  return READ_ONLY_POST_ROUTES.some((route) => route.test(path));
}

/** The signal that aborts a request: its `init`'s, else the one a `Request` carries, as `fetch` reads them. */
export function signalOf(input: RequestInfo | URL, init?: RequestInit): AbortSignal | null | undefined {
  if (init?.signal !== undefined) return init.signal;
  return typeof input === 'object' && 'signal' in input ? input.signal : undefined;
}

/** Resolves after `ms`; rejects with the abort's reason as soon as `signal` aborts. */
export function waitFor(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
  });
}
