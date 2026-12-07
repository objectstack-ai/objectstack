/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The boot's data reads started at parse time (objectstack#39929).
 *
 * On a hosted tenant the console's shell waited on three reads that only left
 * once the session had answered AND the bundle had downloaded, evaluated and
 * rendered far enough to ask: `GET /auth/me/permissions`, the app list
 * `GET /meta/app` and the app's metadata bundle
 * `GET /meta/app/APP/bundle`. None of them needs anything from the bundle.
 * The console's `index.html` (`startEarlyBootReads`) asks them during parse,
 * beside `get-session`, and leaves each pending response here under
 * `Symbol.for('objectui.earlyBootReads')`.
 *
 * {@link takeEarlyBootRead} is the ONE adoption seam: `createAuthenticatedFetch`
 * calls it with the request it is about to send, after every header is on it,
 * and sends nothing when a read matches. Every reader that goes through that
 * wrapper (the data adapter's metadata reads, the permissions provider) adopts
 * without knowing a slot exists.
 *
 * ## The rules, each of them a reason the answer could differ
 *
 * A read is taken only when the request would have been the same question:
 *
 * - a `GET` with no body, no `cache` mode and no `If-None-Match` of its own
 *   (a conditional read wants a `304`, the slot holds a full answer);
 * - the same absolute URL;
 * - the same value for every header either side sends, except `Accept` and
 *   `Content-Type`, which shape no answer of a JSON `GET`. `Authorization`
 *   (whose session it is), `Accept-Language` (which language the labels are
 *   in), `X-Tenant-ID` and `X-Environment-Id` (where the edge routes it) all
 *   take part;
 * - cookies sent on both sides: a same-origin request sends them unless it
 *   says `omit`, a cross-origin one only with `include`, which the slot uses;
 * - the session user the slot was asked for is the one the console holds now
 *   (`auth-session-user-id`), when the slot names one;
 * - taken at most once, and within {@link EARLY_READ_TTL_MS} of being asked: a
 *   slot is this page load's boot answer, never a cache for later reads.
 *
 * While the script still waits on discovery for the metadata reads, a request
 * for a URL it holds no read for is recorded in the slot's `asked` list, and
 * the script then never asks it: whoever asks first asks alone.
 *
 * Anything else answers `null` and the caller asks the server itself, exactly
 * as before; a mismatch costs a request, never a wrong answer. The script
 * aborts and drops every read once the session answers signed out or fails,
 * so a signed-out load adopts nothing.
 *
 * ⛔ The slot is spelled by hand on both sides — a classic inline script
 * cannot import. `apps/console/src/__tests__/earlyBootReads-39929.test.ts`
 * executes the shipped script against this module, so a drift between the two
 * spellings fails a test instead of silently restoring the second request.
 */

/** Where `index.html`'s `startEarlyBootReads` leaves the reads it asked. */
export const EARLY_BOOT_READS_SLOT = Symbol.for('objectui.earlyBootReads');

/**
 * How long after it was asked a read may still be taken. The boot asks for
 * these within a few seconds of parse; a read nobody took by then belongs to a
 * route that did not need it, and a later reader must ask the server.
 */
export const EARLY_READ_TTL_MS = 60_000;

/** The `localStorage` key the console's session user scope is kept under. */
const SESSION_USER_KEY = 'auth-session-user-id';

/** Headers that shape no answer of a JSON `GET` and may differ between the two sides. */
const NEUTRAL_HEADERS = new Set(['accept', 'content-type']);

/** One read `index.html` asked, as the script spells it. */
export interface EarlyBootRead {
  /** The absolute URL it asked. */
  url: string;
  /** Every header it sent, by the name it used. */
  headers: Record<string, string>;
  /** The pending response; rejects when the request failed or was aborted. */
  response: Promise<Response>;
  /** The session user it was asked for, when the session had answered. */
  userId?: string;
  /** `performance.now()` when it was asked. */
  startedAt: number;
  /** Set once it has been handed to a reader. */
  taken?: boolean;
}

/** The slot object the script leaves on `globalThis`. */
export interface EarlyBootReadsSlot {
  reads: EarlyBootRead[];
  /**
   * True while the script still has reads to ask (they wait on discovery).
   * Only then is a request it holds no read for recorded in {@link asked}.
   */
  waiting?: boolean;
  /** The URLs the console asked while the script was {@link waiting}: it asks none of them. */
  asked?: string[];
}

function readSlot(): EarlyBootReadsSlot | undefined {
  const slot = (globalThis as Record<symbol, unknown>)[EARLY_BOOT_READS_SLOT] as EarlyBootReadsSlot | undefined;
  return slot && Array.isArray(slot.reads) ? slot : undefined;
}

function pageHref(): string | undefined {
  return typeof window !== 'undefined' && window.location ? window.location.href : undefined;
}

function absolute(url: string): string | undefined {
  const base = pageHref();
  try {
    return base ? new URL(url, base).href : new URL(url).href;
  } catch {
    return undefined;
  }
}

function sameOriginAsPage(url: string): boolean {
  const base = pageHref();
  if (!base) return false;
  try {
    return new URL(url).origin === new URL(base).origin;
  } catch {
    return false;
  }
}

/** Every header as `lower-case name → value`, the neutral ones left out. */
function shapingHeaders(headers: Headers | Record<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  const add = (name: string, value: string) => {
    const lower = name.toLowerCase();
    if (!NEUTRAL_HEADERS.has(lower)) out.set(lower, value);
  };
  if (headers instanceof Headers) headers.forEach((value, name) => add(name, value));
  else Object.keys(headers).forEach((name) => add(name, String(headers[name])));
  return out;
}

function sameHeaders(a: Map<string, string>, b: Map<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [name, value] of a) if (b.get(name) !== value) return false;
  return true;
}

function currentSessionUser(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(SESSION_USER_KEY) : null;
  } catch {
    return null;
  }
}

function now(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

/** The taker's own abort still aborts what it waits on. */
function honouringAbort(response: Promise<Response>, signal: AbortSignal | null | undefined): Promise<Response> {
  if (!signal) return response;
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
  return new Promise<Response>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    response.then(
      (res) => {
        signal.removeEventListener('abort', onAbort);
        resolve(res);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/**
 * The parse-time read for this exact request, taken once, or `null` when there
 * is none it may adopt (see the module header for every rule). `headers` are
 * the request's final headers, as the caller is about to send them.
 *
 * A read that rejects is handed back as `null` too: the caller then asks the
 * server itself, so a parse-time failure costs nothing but the request.
 */
export function takeEarlyBootRead(
  url: string,
  init: RequestInit | undefined,
  headers: Headers,
): Promise<Response | null> | null {
  const slot = readSlot();
  if (!slot || (slot.reads.length === 0 && !slot.waiting)) return null;
  const method = (init?.method ?? 'GET').toUpperCase();
  if (method !== 'GET' || init?.body != null || init?.cache !== undefined) return null;
  if (headers.has('If-None-Match')) return null;
  const target = absolute(url);
  if (!target) return null;
  const sendsCookies = init?.credentials === 'include' || (init?.credentials !== 'omit' && sameOriginAsPage(target));
  if (!sendsCookies) return null;

  const index = slot.reads.findIndex((read) => !read.taken && read.url === target);
  if (index < 0) {
    // Asked first by the console: the script must not ask it a second time.
    if (slot.waiting) (slot.asked ??= []).push(target);
    return null;
  }
  const read = slot.reads[index]!;
  // Whatever happens next, this read is spent: a mismatch means the reader
  // asks for itself, and nobody else may take an answer it would not have got.
  read.taken = true;
  slot.reads.splice(index, 1);

  if (now() - read.startedAt > EARLY_READ_TTL_MS) return null;
  if (!sameHeaders(shapingHeaders(read.headers), shapingHeaders(headers))) return null;
  if (read.userId) {
    const holder = currentSessionUser();
    if (holder && holder !== read.userId) return null;
  }
  return honouringAbort(read.response, init?.signal).then(
    (res) => res,
    (err: unknown) => {
      // The taker's own abort is its answer; any other failure asks again.
      if (init?.signal?.aborted) throw err;
      return null;
    },
  );
}
