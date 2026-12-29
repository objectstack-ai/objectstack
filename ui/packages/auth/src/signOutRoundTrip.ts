/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The tab's note that its explicit sign-out left through the identity
 * provider's logout (objectstack#33183, the maintainer's ruling 6879236460:
 * after an explicit sign-out the sign-in page stays, with a button to sign in
 * again).
 *
 * `AuthProvider` remembers an explicit sign-out in React state
 * (`sessionEndedBySignOut`). When the sign-out answers a provider-logout URL,
 * `createAuthClient.signOut` sends the browser to the provider, and the
 * provider sends it back to this SPA's sign-in page as a full page load: the
 * state is gone. This note carries that one fact across the round trip, in the
 * TAB's `sessionStorage` (the provider brings the browser back to the same
 * tab), and `AuthProvider` reads it once when it mounts.
 *
 * It holds a time and the path the provider returns the browser to (the
 * sign-out's `callbackURL`, the sign-in page), and it is
 * honoured only on THAT return: a load of the same path within
 * {@link SIGN_OUT_ROUND_TRIP_MAX_AGE_MS}. A provider that never sends the
 * browser back leaves the note behind, and the next load of the app in the tab
 * is some other page (a deep link, say): that load drops the note unread, so
 * it is a fresh visit and `LoginRedirect` keeps the deep link's `?redirect=`.
 * A tab reused after the window is a fresh visit too. Never throws: storage
 * that is absent or blocked, or a note that does not parse, reads as "no
 * note", which is today's behaviour.
 *
 * ## The return path (objectstack#42893)
 *
 * `signOut({ returnTo })` asks for the person who signs in next to land on a
 * page of this app (the invitation another account could not accept). The
 * provider cannot carry it: it redirects only to an exact registered address,
 * and an address that differs per invitation is never registered. So the
 * address sent to the provider stays the same, and the note carries the path:
 *
 *  - returning to the sign-in page, that page opens with it as `?redirect=`;
 *  - returning through the direct sign-in door, the next page this app loads
 *    is the Console root, signed in, or the sign-in page when the sign-in
 *    failed. The note then names no sign-in page to hold on (`path`), only
 *    the pages the return path is read on (`returnAt`).
 *
 * The path is an in-app one ({@link inAppPath}), judged when it is written and
 * again when it is read. Without `returnTo` the note is what it was.
 */

/** The `sessionStorage` key. Kept across the sign-out purge (`ActiveOrganizationStorage`). */
export const SIGN_OUT_ROUND_TRIP_KEY = 'objectui:auth:signed-out-via-provider';

/** How long the note is honoured: a provider logout round trip, not a later visit. */
export const SIGN_OUT_ROUND_TRIP_MAX_AGE_MS = 10 * 60 * 1000;

function tabStore(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : undefined;
  } catch {
    return undefined;
  }
}

/** The longest return path kept; a longer one is dropped. */
const RETURN_TO_MAX = 2048;

// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

/**
 * Whether `value` is a path inside this app: one leading `/`, on this origin
 * however a URL parser reads it. Anything else is not: an absolute or
 * protocol-relative URL, another scheme, a backslash (a browser reads it as
 * `/`), a control character (a browser drops a tab or a newline). The path is
 * the router's, without the SPA basename.
 *
 * The one rule for a page address read from outside the app (`?redirect=`,
 * `?next=`, the sign-out note): every sign-in page asks this, none keeps a
 * check of its own.
 */
export function isInAppPath(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (!value.startsWith('/') || value.startsWith('//')) return false;
  if (value.includes('\\') || CONTROL_CHARACTER.test(value)) return false;
  const probe = 'https://return-path.invalid';
  try {
    const url = new URL(value, probe);
    // The path the parser resolved too: `/..//host` resolves to `//host`.
    return url.origin === probe && !url.pathname.startsWith('//');
  } catch {
    return false;
  }
}

/** `value` when it is an in-app path ({@link isInAppPath}) short enough to keep in the note. */
export function inAppPath(value: unknown): string | undefined {
  return isInAppPath(value) && value.length <= RETURN_TO_MAX ? value : undefined;
}

/** A path without its query or fragment, and without a trailing slash (`/` stays `/`). */
function barepath(path: string): string {
  const bare = path.split(/[?#]/)[0] || '/';
  return bare.length > 1 ? bare.replace(/\/+$/, '') || '/' : bare;
}

function loadedPath(): string | undefined {
  try {
    return typeof window !== 'undefined' ? window.location.pathname : undefined;
  } catch {
    return undefined;
  }
}

interface SignOutNote {
  /** When the browser left for the provider. */
  at: number;
  /** The sign-in page the provider returns to, which holds after the sign-out. */
  path?: string;
  /** Where the person who signs in next goes on to. */
  returnTo?: string;
  /** The pages whose load reads `returnTo`. */
  returnAt?: string[];
}

function writeNote(note: SignOutNote): void {
  try {
    tabStore()?.setItem(SIGN_OUT_ROUND_TRIP_KEY, JSON.stringify(note));
  } catch {
    /* storage unavailable: the page starts as for a fresh visit */
  }
}

/** The stored note while it is within its window; its other fields are not judged yet. */
function readNote(now: number): { path?: unknown; returnTo?: unknown; returnAt?: unknown } | undefined {
  let note: { at?: unknown; path?: unknown; returnTo?: unknown; returnAt?: unknown } | null;
  try {
    const raw = tabStore()?.getItem(SIGN_OUT_ROUND_TRIP_KEY);
    if (!raw) return undefined;
    note = JSON.parse(raw) as typeof note;
  } catch {
    return undefined;
  }
  if (!note || typeof note !== 'object') return undefined;
  const at = typeof note.at === 'number' ? note.at : Number.NaN;
  if (!Number.isFinite(at)) return undefined;
  const age = now - at;
  return age < 0 || age > SIGN_OUT_ROUND_TRIP_MAX_AGE_MS ? undefined : note;
}

/**
 * Write the note, just before the browser leaves for the provider's logout.
 * `returnPath` is where the provider sends the browser back: the sign-out's
 * `callbackURL`, the sign-in page. `returnTo` is where the person who signs in
 * there goes on to; anything but an in-app path is dropped.
 */
export function markSignOutRoundTrip(returnPath: string, now: number = Date.now(), returnTo?: string): void {
  const path = barepath(returnPath);
  const kept = inAppPath(returnTo);
  writeNote({ at: now, path, ...(kept !== undefined ? { returnTo: kept, returnAt: [path] } : {}) });
}

/**
 * Write the note for a sign-out that returns through the direct sign-in door:
 * nothing to hold on, only `returnTo`, read on whichever of `landings` (the
 * Console root, or the sign-in page after a failed sign-in) loads first. No
 * note when `returnTo` is not an in-app path.
 */
export function markSignOutReturnTo(
  returnTo: string | undefined,
  landings: readonly string[],
  now: number = Date.now(),
): void {
  const kept = inAppPath(returnTo);
  if (kept !== undefined) writeNote({ at: now, returnTo: kept, returnAt: landings.map(barepath) });
}

/**
 * Whether this load is the tab coming back from its own sign-out's provider
 * logout: a note within the window whose return path is the path loaded now
 * (`pathname`, the current location's by default). Reads, never clears.
 */
export function readSignOutRoundTrip(now: number = Date.now(), pathname: string | undefined = loadedPath()): boolean {
  const note = readNote(now);
  return typeof note?.path === 'string' && pathname !== undefined && barepath(note.path) === barepath(pathname);
}

/**
 * The return path this load takes over from the tab's sign-out, or `null`:
 * a note within the window, read on one of the pages it names, whose path is
 * still an in-app one. Reads, never clears.
 */
export function readSignOutReturnTo(
  now: number = Date.now(),
  pathname: string | undefined = loadedPath(),
): string | null {
  const note = readNote(now);
  if (!note || pathname === undefined || !Array.isArray(note.returnAt)) return null;
  const here = barepath(pathname);
  if (!note.returnAt.some((page) => typeof page === 'string' && barepath(page) === here)) return null;
  return inAppPath(note.returnTo) ?? null;
}

/** Drop the note: it is read once, by the first `AuthProvider` mount after the round trip. */
export function clearSignOutRoundTrip(): void {
  try {
    tabStore()?.removeItem(SIGN_OUT_ROUND_TRIP_KEY);
  } catch {
    /* storage unavailable */
  }
}
