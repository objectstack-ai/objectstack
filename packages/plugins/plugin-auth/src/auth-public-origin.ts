// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { normalizePublicOrigin, type PublicOriginService } from '@objectstack/core';
import { isLoopbackIssuer } from './loopback-host.js';

/**
 * [#40836] The auth service's origin — the base of every Console page link it
 * hands out (invitation, password reset, sign-in, the SMS invite) and
 * better-auth's `baseURL` — is the DEPLOYMENT's public origin: the one the
 * kernel's `public-origin` resolver answers (`publicOriginService`,
 * `@objectstack/core`; ADR-0043, URL clause as amended 2026-12-11), so an
 * invitation e-mail, an approval e-mail and a Slack DM name the same address.
 *
 * Two halves, ruling B′ on #40836:
 *
 *  - **Register.** A CONFIGURED, non-loopback `baseUrl` option is one
 *    registrant of that origin ({@link registerAuthBaseUrl}), in the plugin's
 *    `init()`. A loopback `baseUrl` (`http://localhost:PORT`, whether a host
 *    or the dev tooling filled it) is not a declaration of the deployment's
 *    address and registers nothing (ruling record 7880400551). A registered
 *    `baseUrl` outranks `OS_AUTH_URL` / `BETTER_AUTH_URL` / `OS_BASE_URL`,
 *    which are the fallback. The resolver refuses it when another registrant
 *    (the approvals plugin's `publicBaseUrl`) names another origin, and the
 *    boot fails naming both settings: two addresses for one kernel is a
 *    configuration fault, and silently picking one would move the OAuth
 *    issuer and every reset link.
 *  - **Read.** {@link authCanonicalOrigin} answers the resolver's origin, read
 *    when a link or the better-auth instance is built, never in `init()` (a
 *    read there would turn a later plugin's registration into a `late`
 *    refusal), and
 *    only when it answers none falls back to what this plugin always did with
 *    its own option: a bare host repaired to `https://`, else the loopback
 *    address of this process (whose port `kernel:listening` corrects). That
 *    fallback is kept for the cases the resolver never names an address for —
 *    nothing configured (local development), a variable set empty, or a bare
 *    host — because an auth e-mail needs an absolute link and the resolver
 *    never guesses one.
 */

/** The name a configured `baseUrl` option registers the origin under. */
export const AUTH_BASE_URL_REGISTRANT = '@objectstack/plugin-auth baseUrl option';

/**
 * The plugin's own reading of a `baseUrl` value, unchanged from before the
 * resolver: trimmed, one trailing slash dropped, `http://localhost:3000` when
 * absent, and `https://` put in front of a bare host (`cloud.example.com`), so
 * a link a mail client is handed is always absolute.
 */
export function repairAuthBaseUrl(baseUrl: string | undefined): string {
  const raw = (baseUrl || 'http://localhost:3000').trim().replace(/\/$/, '');
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

/**
 * Register the plugin's `baseUrl` option as the deployment's public origin.
 * Called from the plugin's `init()`, before any `start()` builds a link.
 *
 * Registers nothing for:
 *  - no option, or one the host filled from its own loopback fallback
 *    (`baseUrlDefaulted`): nobody configured an address, and the resolver
 *    never guesses one;
 *  - a value that is not an address even after the bare-host repair.
 *
 *  - a loopback address (`localhost`, `127.0.0.1`, `[::1]`): ruling B′ on
 *    #40836 says a localhost `baseUrl` is not a declaration of the
 *    deployment's address. It stays this plugin's own fallback, so another
 *    registrant or the variables win, and local development links keep the
 *    loopback address only when nothing else answers.
 *
 * A refusal ({@link PublicOriginService.register} throws
 * `PublicOriginRegistrationError`) propagates and fails the boot.
 */
export function registerAuthBaseUrl(
  origins: PublicOriginService,
  baseUrl: string | undefined,
  baseUrlDefaulted: boolean | undefined,
): void {
  if (!baseUrl?.trim() || baseUrlDefaulted === true) return;
  const repaired = repairAuthBaseUrl(baseUrl);
  if (!normalizePublicOrigin(repaired) || isLoopbackIssuer(repaired)) return;
  origins.register(AUTH_BASE_URL_REGISTRANT, repaired);
}

/**
 * The auth service's canonical origin, read now: the deployment's public
 * origin when the resolver answers one, else the plugin's own reading of its
 * `baseUrl` ({@link repairAuthBaseUrl}). With no resolver (an `AuthManager`
 * built outside a kernel) it is that reading alone, as before.
 */
export function authCanonicalOrigin(origins: (() => PublicOriginService) | undefined, baseUrl: string | undefined): string {
  return origins?.().resolve().origin ?? repairAuthBaseUrl(baseUrl);
}
