// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { PublicOriginService } from '@objectstack/core';

/**
 * [#40836] The template context's `baseUrl` key — the deployment's address,
 * so a template can render an absolute link (`{{baseUrl}}/<object>/<id>`) —
 * is the DEPLOYMENT's public origin: what the kernel's `public-origin`
 * resolver answers (`publicOriginService`, `@objectstack/core`; ADR-0043, URL
 * clause as amended 2026-12-11), the same origin the auth e-mails, the
 * approval e-mails and the Slack DM build their links under. This package
 * keeps no chain of its own any more.
 *
 * Order: the resolver's origin (a registered one, else `OS_AUTH_URL`, legacy
 * `BETTER_AUTH_URL`, `OS_BASE_URL`), else the context's own `baseUrl`
 * (`config.email.defaultTemplateContext.baseUrl`, or the plugin option),
 * trailing slashes trimmed, else none. ⛔ Never a guessed
 * `http://localhost:<port>`: with nothing configured a template's
 * `{{baseUrl}}` renders empty, and a variable that declares it `required`
 * refuses the send rather than mailing an address nobody configured.
 *
 * Read at each send, never at boot: the key is an enumerable getter, so the
 * spread `EmailService` lays a send's `data` over evaluates it then, and a
 * send's own `data.baseUrl` still wins.
 */
export function withDeploymentBaseUrl(
  context: Record<string, unknown> | undefined,
  origins: PublicOriginService,
): Record<string, unknown> {
  const own = typeof context?.baseUrl === 'string' ? context.baseUrl.replace(/\/+$/, '') || undefined : undefined;
  const withBase: Record<string, unknown> = { ...(context ?? {}) };
  Object.defineProperty(withBase, 'baseUrl', {
    enumerable: true,
    configurable: true,
    get: () => origins.resolve().origin ?? own,
  });
  return withBase;
}
