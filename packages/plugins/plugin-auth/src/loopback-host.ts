// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ipMatchesRange } from './ip-range.js';

/**
 * Is this URL on a LOOPBACK host (#22073)? The plain-HTTP issuer notice asks
 * it of an issuer the transport rule has already accepted
 * (`isOAuthEligibleBaseUrl`), to pick the notice's level: loopback ⇒ `info`,
 * private / link-local ⇒ `warn`. The OAuth provider's development-only
 * insecure-redirect allowance (#39366) asks it of an `http:` redirect URI.
 *
 * The loopback half of the transport rule's own allow-list, in its own terms:
 * the `localhost` / `*.localhost` names it accepts, its `127.0.0.0/8` block
 * judged by the same ADR-0069 D5 matcher (`ipMatchesRange`), and `::1`. The
 * hostname is WHATWG-canonical, as the rule reads it — `127.1`, `0x7f.1` and
 * `[0:0:0:0:0:0:0:1]` arrive here as `127.0.0.1` and `[::1]`. Every other
 * host — RFC 1918, link-local, unique-local, and names that merely start with
 * a loopback label (`localhost.evil.example`, `127.0.0.1.nip.io`) — is not
 * loopback. `mcp-oauth-plaintext-notice.test.ts` and
 * `oauth-insecure-redirect-allowance.test.ts` pin both sides.
 */
export function isLoopbackIssuer(issuer: string): boolean {
  let host: string;
  try {
    host = new URL(issuer).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '[::1]') return true;
  return ipMatchesRange(host, '127.0.0.0/8');
}
