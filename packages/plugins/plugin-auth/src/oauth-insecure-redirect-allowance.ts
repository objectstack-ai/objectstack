// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { isDevelopmentBoot } from '@objectstack/core';
import { isLoopbackIssuer } from './loopback-host.js';

/**
 * The `allowInsecureRedirectUri` this boot hands `oauthProvider()` (#39366,
 * ruling 7439454729 「非生产环境放行 http 回调」), or `undefined` for none.
 *
 * Since `@better-auth/oauth-provider` 1.7.29 the provider refuses every
 * `http:` redirect for a `web` client, loopback included, unless this callback
 * accepts it (vendor `isRedirectUriTransportAllowed(opts, uri, isWebClient)`:
 * non-`http:` passes, a non-web client on its own narrow loopback set passes,
 * everything else asks the callback, failing closed on a throw and on a URL
 * with credentials). The cloud seeds every platform-SSO client as `web` and
 * builds an `http://` callback only for a local `*.localhost` environment, so
 * local platform-SSO sign-in broke with the upgrade.
 *
 * The allowance holds only when BOTH hold:
 *
 *   - the boot is a development boot — `isDevelopmentBoot` (`@objectstack/core`):
 *     `NODE_ENV` exactly `development`, which `os serve --dev`, `objectstack
 *     dev` and the cloud's local run-stack set. Anything else counts as a real
 *     deployment: `production` (every hosted runtime image and Worker sets
 *     it), `test`, an unset, misspelled or custom value. There no callback is
 *     passed at all, so the provider's own refusal stands exactly as shipped;
 *   - the redirect host is loopback by the same matcher the plain-HTTP issuer
 *     notice uses (`isLoopbackIssuer`): `localhost`, `*.localhost`,
 *     `127.0.0.0/8`, `[::1]`. `http://evil.example`,
 *     `http://localhost.evil.example` and `http://127.0.0.1.nip.io` stay
 *     refused on every boot.
 *
 * Read once, when the provider is built: the boot's posture, not a
 * per-request switch. The vendor applies the callback at client registration
 * and update, at `/oauth2/authorize`, and at the end-session endpoint, and
 * still requires a web client's loopback redirect to match its registered port.
 */
export function insecureRedirectAllowanceForBoot(): ((url: URL) => boolean) | undefined {
  if (!isDevelopmentBoot(undefined)) return undefined;
  return (url: URL) => isLoopbackIssuer(url.href);
}
