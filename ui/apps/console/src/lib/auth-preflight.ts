// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Auth preflight — validate any stale Bearer token sitting in localStorage
 * BEFORE `<AuthProvider>` mounts.
 *
 * # Why this exists
 *
 * `@object-ui/auth`'s `createAuthClient` wraps fetch in `createBearerFetch`,
 * which injects `Authorization: Bearer <token>` from
 * `localStorage['auth-session-token']` on every `/api/*` request.
 *
 * Cookie-based sign-in (better-auth sets a session cookie) does NOT touch
 * this localStorage key. So a stale Bearer can linger: a user signs out,
 * signs back in as a different user (new cookie), but localStorage still
 * holds the old token from a previous visit. The Console's AuthProvider
 * then sends that **stale Bearer** to `get-session`; the server prefers
 * Bearer over cookie and returns null, so AuthProvider wrongly treats the
 * user as unauthenticated and bounces them to the login page even though
 * the cookie session is valid.
 *
 * # What this does
 *
 * Run BEFORE React renders. If `auth-session-token` is present, probe
 * `/api/v1/auth/get-session` with that Bearer. If the server refuses the
 * token, or answers 200 and names no user, delete the stale token + every stale
 * active-organization id (the bare pre-objectui#5664 key and each
 * `auth-active-organization-id:u:` scope) so AuthProvider's first
 * `getSession()` falls back to cookie auth cleanly.
 *
 * # A server that has not judged the token keeps it (objectstack#43338)
 *
 * A 5xx, a 408, a 429, a network error and no answer within
 * {@link SESSION_CHECK_TIMEOUT_MS} say nothing about the token: a sleeping
 * environment answers that way while it starts. The token and the active
 * organization stay, nothing is handed on, and `AuthProvider` asks again after
 * mount, behind the loading frame, until the server answers
 * (`readBootSession` in `@object-ui/auth`).
 *
 * # Why the cookie rides along (objectui#12892)
 *
 * The probe sends `credentials: 'include'`. Adding the cookie does not blunt
 * the stale-token check: better-auth's `bearer()` plugin writes the Bearer's
 * token over the request's session cookie, so a stale Bearer still answers
 * null with a live cookie beside it. What the cookie buys is the renewal. Past
 * better-auth's `updateAge` this read extends the session row and re-issues the
 * cookie in `Set-Cookie`, and a fetch with `credentials: 'omit'` never stores a
 * response cookie, so the row outlived the cookie the browser kept. Since
 * objectui#12808 this is the boot's only session read, so it must be the
 * cookie-storing one: the framework's rule is that a browser session renews
 * only on the `get-session` route, which re-issues the cookie, so cookie expiry
 * and session expiry cannot split (objectstack's `auth-service.ts` contract,
 * objectstack-ai/objectstack#22384).
 *
 * Idempotent, runs once per page load, < 50 ms when the token is valid
 * (single round-trip), no UI flicker (happens before render).
 *
 * # The answer is handed on (objectui#12808)
 *
 * When the token is valid this request already IS the session `AuthProvider`
 * would ask for next, with the same Bearer and the same cookie. The body is
 * left on `globalThis` under `Symbol.for('objectui.authPreflightSession')`,
 * with the auth URL and the
 * token it was asked with, and `AuthProvider` takes it, once, for its first
 * state (`takePreflightSession` in `@object-ui/auth`'s `createAuthClient.ts`)
 * instead of issuing a second `get-session`. A stale or unanswered token leaves
 * nothing behind, and every later session read asks the server as before.
 *
 * # The request starts at parse time (objectstack#29118)
 *
 * Asked from here, the check waited for the main bundle to download and
 * evaluate, though it needs nothing from it. `index.html`'s inline
 * `startEarlySessionCheck` script now sends this exact request during parse,
 * beside the `runtime/config` prefetch, and leaves its pending answer under
 * `Symbol.for('objectui.earlySessionCheck')` with the auth URL and the token it
 * sent. The preflight takes it once, when both match what it would send
 * itself, and reads that answer instead of asking again. A failed or non-OK
 * early request is not reused: the preflight then fetches as it always did.
 *
 * # With no stored token, the cookie session's answer (objectstack#35455)
 *
 * Without a Bearer there is nothing stale to purge, but there is still the
 * session `AuthProvider` asks for on mount — and React mounts only after
 * `main.tsx`'s pre-render gate, which on a device's first visit includes the
 * language seed's bounded race. Asked from the provider, `get-session` waited
 * on that race though it needs nothing from it. So the same parse-time script
 * asks the cookie session's question (no `Authorization` header), and this
 * preflight hands the answer on with a null token: the session when it names
 * a user, and a signed-out answer when it names none or the server answers
 * 401 UNAUTHENTICATED, so a signed-out visitor still costs one request.
 * `AuthProvider` takes it only while no token is stored.
 */

const TOKEN_KEY = 'auth-session-token';
/**
 * Base name of the active-organization key. Since objectui#5664 the live key
 * is per-user (`auth-active-organization-id:u:<userId>`) and the bare name is
 * the retired pre-#5664 spelling, so the purge below matches BOTH by prefix.
 *
 * Spelled out rather than imported from `@object-ui/auth`: this module runs
 * BEFORE React renders, and pulling the auth barrel in here would drag its
 * component closure into the eager entry chunk.
 */
const ACTIVE_ORG_KEY_BASE = 'auth-active-organization-id';
/** Where the valid answer is handed to `AuthProvider` — see the header. */
const PREFLIGHT_SESSION_KEY = Symbol.for('objectui.authPreflightSession');
/** Where `index.html`'s parse-time request leaves its answer — see the header. */
const EARLY_SESSION_KEY = Symbol.for('objectui.earlySessionCheck');

/**
 * The slot `index.html`'s `startEarlySessionCheck` script fills. `body` is the
 * parsed answer of an OK response, and rejects for a failed or non-OK one.
 * Spelled by hand on both sides: a classic inline script cannot import.
 */
interface EarlySessionSlot {
  authUrl: string;
  /** The Bearer it sent, or `null` for the cookie session's question. */
  token: string | null;
  body: Promise<unknown>;
  taken?: boolean;
}

/**
 * How long the check, the parse-time request included, holds the first render.
 * The same 10 s one discovery try waits. A sleeping environment can take longer
 * than that to start, so this limit ends in `AuthProvider`'s retries, never in
 * a removed token.
 */
export const SESSION_CHECK_TIMEOUT_MS = 10_000;

/**
 * One `get-session` answer: the parsed body of an OK response, or not OK.
 * `serverFault` marks a status that does not judge the session.
 */
type SessionAnswer = { ok: true; body: unknown } | { ok: false; serverFault: boolean };

/**
 * A status by which the server says it could not answer now. Spelled again in
 * `@object-ui/auth`'s `createAuthClient.ts`, which this module must not import
 * (see {@link ACTIVE_ORG_KEY_BASE}).
 */
function isServerFault(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

/**
 * Take the parse-time answer, once per page load, when it was asked exactly
 * as this preflight would ask: the same auth URL and the same Bearer. Anything
 * else — no slot, a second call, a mismatch, a failed or non-OK request —
 * answers `null`, and the caller asks the server itself.
 */
async function takeEarlySessionAnswer(
  authBaseUrl: string,
  token: string | null,
): Promise<SessionAnswer | null> {
  const holder = globalThis as unknown as Record<symbol, EarlySessionSlot | undefined>;
  const slot = holder[EARLY_SESSION_KEY];
  if (!slot || slot.taken) return null;
  slot.taken = true;
  if (slot.authUrl !== authBaseUrl || slot.token !== token) return null;
  try {
    return { ok: true, body: await slot.body };
  } catch {
    return null;
  }
}

/** Ask the server — the request `index.html` sends early, byte for byte. */
async function askSession(
  authBaseUrl: string,
  token: string | null,
  signal: AbortSignal,
): Promise<SessionAnswer> {
  const res = await fetch(`${authBaseUrl}/get-session`, {
    method: 'GET',
    // The cookie rides along so a renewed `Set-Cookie` is stored; the
    // server reads the Bearer over it, so a stale token still answers null
    // (header, objectui#12892).
    credentials: 'include',
    headers: token
      ? { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      : { Accept: 'application/json' },
    signal,
  });
  // The cookie question's 401 is the server's "no session" (ADR-0112
  // UNAUTHENTICATED), as `getSession()` reads it: a signed-out answer.
  if (!token && res.status === 401) return { ok: true, body: null };
  if (!res.ok) return { ok: false, serverFault: isServerFault(res.status) };
  try {
    return { ok: true, body: await res.json() };
  } catch (err) {
    // Not JSON: an answer that names no user. Anything else is a body cut off
    // on the way, a network error, and says nothing about the token.
    if ((err as Error).name === 'SyntaxError') return { ok: true, body: null };
    throw err;
  }
}

/**
 * The session's answer: the parse-time one when it can be used, else asked
 * here. Rejects when nothing answered within {@link SESSION_CHECK_TIMEOUT_MS}.
 */
async function readSession(authBaseUrl: string, token: string | null): Promise<SessionAnswer> {
  const bound = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const noAnswer = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      bound.abort();
      reject(new Error('get-session timeout'));
    }, SESSION_CHECK_TIMEOUT_MS);
  });
  const read = async () =>
    (await takeEarlySessionAnswer(authBaseUrl, token)) ?? (await askSession(authBaseUrl, token, bound.signal));
  try {
    return await Promise.race([read(), noAnswer]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Remove the stale active-organization id under every spelling — the bare
 * pre-#5664 key and each `:u:<userId>` scope.
 *
 * Every scope goes, not just the current user's: a dead Bearer means this
 * browser cannot say whose ids these are, and the value is a client-side cache
 * of a SERVER-owned fact (`AuthProvider.refreshOrganizations` re-asks on the
 * next boot), so deleting one that turns out to still be wanted costs a
 * re-fetch and nothing else.
 *
 * `auth-session-user-id` is deliberately NOT removed. It is the pointer that
 * lets the next sign-in notice it belongs to a DIFFERENT user and drop the
 * previous user's state wholesale (objectui#5664); clearing it here would make
 * that transition look like a first-ever sign-in and skip the purge.
 */
function purgeActiveOrgKeys(): void {
  // Snapshot first — removing during a live index walk skips entries.
  for (const key of Object.keys(localStorage)) {
    if (key === ACTIVE_ORG_KEY_BASE || key.startsWith(`${ACTIVE_ORG_KEY_BASE}:u:`)) {
      localStorage.removeItem(key);
    }
  }
}

export async function preflightAuth(authBaseUrl: string): Promise<void> {
  if (typeof window === 'undefined') return;
  // No initializer: every path out of the try/catch below either assigns
  // `token` or returns, so a `= null` seed would be dead (no-useless-assignment).
  let token: string | null;
  try {
    token = localStorage.getItem(TOKEN_KEY);
  } catch {
    // Storage blocked (Safari private mode / partitioned iframe) — nothing to
    // validate, and nothing we could purge either.
    return;
  }
  if (!token) {
    await handOnCookieSession(authBaseUrl);
    return;
  }

  try {
    const answer = await readSession(authBaseUrl, token);

    if (answer.ok) {
      const body = answer.body as { user?: unknown; data?: { user?: unknown } } | null;
      const user = body?.user ?? body?.data?.user ?? null;
      if (user) {
        // Token valid — leave localStorage alone, and hand the answer on, as
        // JSON text so the taker parses it exactly as it parses the wire body.
        (globalThis as unknown as Record<symbol, unknown>)[PREFLIGHT_SESSION_KEY] = {
          authUrl: authBaseUrl,
          token,
          body: JSON.stringify(body),
        };
        return;
      }
    } else if (answer.serverFault) {
      // 5xx, 408 or 429: the server has not judged the token. Keep it;
      // `AuthProvider` asks again after mount.
      return;
    }

    // 401, any other refusal, or a 200 that names no user: the token is stale.
    // Purge.
    localStorage.removeItem(TOKEN_KEY);
    purgeActiveOrgKeys();
  } catch {
    // Network error, or no answer in time: the token might still be good, so
    // it is kept, and `AuthProvider` asks again after mount.
  }
}

/**
 * No stored token: hand the cookie session's answer on to `AuthProvider`
 * (header, objectstack#35455). An answer is handed on whether it names a user
 * or not — a signed-out answer (a body naming no user, or 401) is the server
 * saying so, and asking again after mount would only spend a second request.
 * A failed answer, or any other non-OK status, hands nothing on, and
 * `AuthProvider` asks as it always did.
 */
async function handOnCookieSession(authBaseUrl: string): Promise<void> {
  try {
    const answer = await readSession(authBaseUrl, null);
    if (!answer.ok) return;
    (globalThis as unknown as Record<symbol, unknown>)[PREFLIGHT_SESSION_KEY] = {
      authUrl: authBaseUrl,
      token: null,
      body: JSON.stringify(answer.body),
    };
  } catch {
    // Network error, or no answer in time: nothing handed on; `AuthProvider`
    // asks itself.
  }
}
