// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { normalizePublicOrigin, type PublicOriginService } from '@objectstack/core';

/**
 * [#30509] The public origin approval links are built under
 * (`ApprovalServiceOptions.publicBaseUrl`): the approval e-mail's link to the
 * request page, and the inbox link on ADR-0043's action pages.
 *
 * It is the DEPLOYMENT's public origin, read from the one resolver every link
 * that leaves the Console reads (`publicOriginService`, `@objectstack/core`;
 * ADR-0043, URL clause as amended 2026-12-11) — the Slack DM's link reads the
 * same one at send time, so a host that configures only this plugin's
 * `publicBaseUrl` option gets the same absolute destination in the e-mail and
 * the DM. This plugin is one REGISTRANT of that origin, never a second source
 * of it: its option is registered in `init()` ({@link registerPublicBaseUrlOption})
 * and its links are built, from `start()` on, under whatever the resolver
 * answers — the registered origin, else the deployment's address in the order
 * `os serve` reads it (`PUBLIC_ORIGIN_ENV_NAMES`, `@objectstack/core`).
 *
 * ⛔ Never the `http://localhost:<port>` tail plugin-email ends that chain
 * with: an address nobody configured is a guess, and a guessed origin in an
 * e-mail sends the reader somewhere that is not this deployment. With nothing
 * registered and nothing configured, or a value that is not an absolute
 * `http(s)` URL, the resolver answers no origin — links stay relative, as
 * before — and says why. The plugin warns once: at boot for a value that is
 * set but unusable, naming the variable; with nothing configured, at the
 * first approval e-mail that carries a relative link (#40628,
 * `ApprovalNotifier`), so a stack that sends none is not warned.
 */

/** The name this plugin's `publicBaseUrl` option registers the origin under. */
export const PUBLIC_BASE_URL_REGISTRANT = '@objectstack/plugin-approvals publicBaseUrl option';

/**
 * What `start()` warns when a host still passes the option. It keeps working
 * until the next major version, so a host that sets only this option gets the
 * same links as before, and is told what to set instead.
 */
export const PUBLIC_BASE_URL_OPTION_DEPRECATED =
  'ApprovalsServicePlugin: the publicBaseUrl option is deprecated and is removed in the next major version. '
  + 'Set OS_BASE_URL to this deployment\'s address and remove the option. A host that builds several kernels in one '
  + 'process passes each kernel\'s address to plugin-auth\'s baseUrl instead.';

/**
 * Register the plugin's `publicBaseUrl` option as the deployment's public
 * origin. Called from the plugin's `init()`, before any plugin's `start()`
 * builds a link.
 *
 * Answers what is wrong with the option when it could not be registered — a
 * value that is not an absolute `http(s)` URL registers nothing, so the
 * resolver's answer is the deployment's configured address, or none — and
 * `undefined` otherwise (no option, or registered). The value itself is never
 * repeated: the answer goes to a boot log.
 *
 * A second registrant naming a different origin is the resolver's refusal to
 * raise (`PublicOriginRegistrationError`), not something to settle here: it
 * propagates and fails the boot, naming both settings.
 */
export function registerPublicBaseUrlOption(origins: PublicOriginService, option: string | undefined): string | undefined {
  const value = option?.trim();
  if (!value) return undefined;
  if (!normalizePublicOrigin(value)) {
    return 'the publicBaseUrl option is not an absolute http(s) URL such as https://app.example.com, so it registers no origin';
  }
  origins.register(PUBLIC_BASE_URL_REGISTRANT, value);
  return undefined;
}

/**
 * The auth service's Console page composer (`AuthManager.getConsoleUrl`):
 * `${origin}${uiBasePath}${path}`, where `AuthConfig.uiBasePath` (default
 * `/_console`) is the one setting that says where this deployment mounts the
 * Console. Absent, or answering nothing, when the kernel has no auth service.
 */
export type ConsolePageComposer = (path: string) => string | undefined;

/**
 * [#34862] The link to a Console page under the approval links' base:
 * `${publicBaseUrl}${mount}${pagePath}`.
 *
 * The Console routes on its own paths (`/system/approvals`), and a server
 * mounts it under a path of its own: `os serve` serves it at `/_console/` and
 * nothing at `/system/*`, so a link without the mount opens nothing. The mount
 * is read from the auth service's composer, never written here, so the
 * approval links follow `uiBasePath` exactly as the auth e-mails (and the
 * mention e-mail) do: `/_console` by default, nothing for a deployment that
 * sets it to `/`.
 *
 * The origin stays `publicBaseUrl` (the deployment's public origin, never a
 * guessed one): only the composer's PATH is taken, less any base path the two share,
 * so a deployment under a sub-path is not prefixed twice. No composer, or one
 * that throws or answers something that is not a URL: no mount, the link the
 * plugin built before.
 */
export function consolePageLink(
  publicBaseUrl: string,
  composer: ConsolePageComposer | undefined,
  pagePath: string,
): string {
  return `${publicBaseUrl}${consoleMountPath(publicBaseUrl, composer)}${pagePath}`;
}

function consoleMountPath(publicBaseUrl: string, composer: ConsolePageComposer | undefined): string {
  let composed: string | undefined;
  try {
    composed = composer?.('/');
  } catch {
    return '';
  }
  if (!composed) return '';
  let mount: string;
  try {
    mount = new URL(composed).pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
  let basePath = '';
  try {
    basePath = publicBaseUrl ? new URL(publicBaseUrl).pathname.replace(/\/+$/, '') : '';
  } catch {
    basePath = '';
  }
  if (basePath && (mount === basePath || mount.startsWith(`${basePath}/`))) return mount.slice(basePath.length);
  return mount;
}
