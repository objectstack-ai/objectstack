// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The retired `providers` array of the auth configuration.
 *
 * `AuthConfig.providers` listed social sign-in providers and no code read it, so
 * it is a `retiredKey()` tombstone on `AuthConfigSchema` (`@objectstack/spec`,
 * ADR-0049). A typed configuration that writes it fails `tsc`. The auth manager
 * takes its configuration unparsed, so it answers the key itself, and it does
 * NOT refuse it: a deployment that carries the array has been running without it
 * all along, so stopping its boot would take away a working sign-in page over a
 * key that did nothing. It is named once, at `warn`, when the manager is
 * built (through `console.warn` when the manager was given no logger, so the
 * notice is never silent), and every other setting applies as written.
 *
 * The line never carries the array's value: an entry holds a client secret.
 */

import { AUTH_PROVIDERS_RETIRED } from '@objectstack/spec/system';

/** Name the retired `providers` key once when `config` still carries it. `undefined` reads as absent. */
export function warnRetiredProvidersArray(
  config: object,
  logger: { warn: (msg: string) => void } | undefined,
): void {
  if ((config as { providers?: unknown }).providers === undefined) return;
  const line = `[auth] ${AUTH_PROVIDERS_RETIRED} The server starts without it, and every other sign-in setting applies as written.`;
  if (logger) logger.warn(line);
  else console.warn(line);
}
