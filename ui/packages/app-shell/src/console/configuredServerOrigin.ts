// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The origin of the API server this console is built against, for the
 * `trustedOrigin` option of `createAuthenticatedFetch` (`@object-ui/auth`).
 *
 * Every `sameOriginOnly` builder in app-shell passes it, so a deployment whose
 * server is configured on another origin than the page keeps the session on
 * that server's requests, and only on that server's.
 *
 * Read once, at module load, from the build-time `VITE_SERVER_URL`. Only an
 * absolute http(s) URL names an origin; an empty, relative or unparsable value
 * names none, and the builders then behave exactly as `sameOriginOnly` alone.
 * The AI base URL is not read here.
 */

/**
 * The origin (`URL.origin`: scheme, host and port) of an absolute http(s)
 * URL, or `undefined` for anything else.
 */
export function serverOriginOf(value: unknown): string | undefined {
  if (typeof value !== 'string' || value === '') return undefined;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
  return parsed.origin;
}

/** The configured server's origin, or `undefined` when none is configured. */
export const CONFIGURED_SERVER_ORIGIN: string | undefined = serverOriginOf(
  (import.meta as { env?: Record<string, unknown> }).env?.VITE_SERVER_URL,
);
