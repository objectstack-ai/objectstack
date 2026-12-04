// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where "home" is — the ONE reader of the product's declared landing.
 *
 * Two different screens have both called themselves the console's home:
 *
 *   - `/home`, the multi-app workspace launcher ("Build an app", "Start from a
 *     template", "Your apps"). Under ObjectUI ADR-0075 that is the ENVIRONMENT layer's
 *     home: its cards act on the environment the SPA is attached to.
 *   - `/apps/<app>`, the landing an App DECLARES with `isDefault: true`. The
 *     landing page WITHIN that app is its first navigation item (spec 17.0.0
 *     retired `app.homePageId`; position in `navigation` is the declaration).
 *
 * `RootLandingRedirect` (apps/console) has honored the declaration on `/` since
 * the hardcoded `PREFERRED_APPS = ['cloud_control']` redirect was retired. The
 * chrome did not: the top-bar logo and every "Home" affordance named `/home`
 * literally, so a deployment that declares a landing showed the customer TWO
 * homes with two different voices — and on cloud's control plane the launcher
 * one is actively wrong (objectui#7256): its "Build an app" / "Start from a
 * template" cards are environment-side actions that cannot work from the
 * control plane, and its "Your apps" tiles are the control plane's own internal
 * management apps.
 *
 * The posture signal is the App metadata the server already sends — NOT a
 * hostname sniff, and NOT a hardcoded product name. `cloud_control` is nowhere
 * in this file on purpose: baking one product's identity into the shared bundle
 * is exactly what the declaration replaced.
 *
 * Two surfaces ask this question, and they must always get the same answer:
 *   - this module, read by `useHomePath()` for the chrome — no heuristic on
 *     top, because a persistent "go home" affordance must not change target
 *     with the number of visible apps;
 *   - `resolveLandingPath` (apps/console, the `/` entry), which layers a
 *     single-visible-app EMPTINESS heuristic on its own reading of the same
 *     declaration (objectui#4048).
 *
 * `/`'s resolver deliberately does NOT import this function: its routing tests
 * replace `@object-ui/app-shell` wholesale with a chrome-free hand-rolled mock,
 * so the import would put that fixture under test instead of the shipped
 * policy. What holds the two together is a behavioural matrix comparing both
 * shipped answers — `apps/console/src/components/landingHomeParity-7256.test.ts`.
 *
 * @module
 */

import { appAddressSegment } from './appRoute.js';
import { isPlatformBuiltinApp } from './platformApp.js';
import { SETUP_APP_NAME, SETUP_APP_PACKAGE_ID } from '../console/setupApp.js';

/**
 * The multi-app workspace launcher — the environment layer's own home
 * (ObjectUI ADR-0075). The fallback whenever no App declares a landing, which is every
 * ordinary environment and therefore the unchanged status quo.
 */
export const HOME_LAUNCHER_PATH = '/home';

/**
 * Minimal shape this resolver needs off each App metadata record. A type alias,
 * not an interface, so it carries the implicit index signature the route
 * helpers in `./appRoute` read apps through.
 */
export type DeclaredHomeApp = {
  name?: string;
  /** ADR-0049: `isDefault` ROUTES (it used to be a display-only badge). */
  isDefault?: boolean;
  /** ADR-0048 owning package — the app's canonical route segment. */
  _packageId?: string;
  active?: boolean;
  hidden?: boolean;
};

/**
 * The path the product DECLARED as its landing, or `null` when it declared
 * none.
 *
 * The app root is the target, never a page inside it: `AppContent
 * .resolveLandingRoute()` already resolves an app root to that app's first
 * reachable navigation item, so naming a page here would fork "where does an
 * app open" into a second place and drift the moment the app's nav is
 * re-ordered.
 *
 * The segment is the app's one address (`appAddressSegment()` — its package
 * id, ADR-0048 option A), byte-identical to what `/` redirects to, so the logo
 * and the post-login landing cannot disagree. It used to be the `name`, which
 * `AppContent` now rewrites to the package id on arrival
 * (objectstack-ai/objectstack#26183): naming the address directly saves that
 * hop.
 */
export function resolveDeclaredHomePath(
  apps: readonly DeclaredHomeApp[] | null | undefined,
): string | null {
  const declared = (apps ?? []).find((a) => a?.isDefault === true && Boolean(a?.name));
  return declared ? `/apps/${appAddressSegment(apps, declared)}` : null;
}

/** An app this viewer can see: not switched off, not hidden. */
export function isVisible(app: DeclaredHomeApp): boolean {
  return app.active !== false && app.hidden !== true;
}

/**
 * Is this an app somebody put into the environment rather than one the
 * platform ships into every deployment (Setup by package id or name, Studio
 * and Account by the platform's reserved package namespace)? A viewer with
 * none has no product app yet: the desktop's Home draws its no-apps empty
 * state (objectstack#36732).
 */
export function isProductApp(app: { name?: unknown; _packageId?: unknown }): boolean {
  if (app._packageId === SETUP_APP_PACKAGE_ID || app.name === SETUP_APP_NAME) return false;
  return !isPlatformBuiltinApp(app);
}

/**
 * The caller's merged per-app tab values, keyed by app name — the
 * `tabPermissions` map `/auth/me/permissions` serves, merged across every
 * permission set the caller holds (`default_on` outranks `visible`).
 */
export type MergedTabPermissions = Readonly<Record<string, string>>;

/**
 * Where "home" is from 768 px up, now the platform home page is retired
 * (objectstack#36732): the app this person last had open while it is still an
 * active, visible app; else the first visible app a permission set they hold
 * marks `default_on` (the maintainer's ruling on #39408 item 2: the value is
 * their first-landing app), in the
 * list's order; else the App the product declares `isDefault`; else the first
 * visible product app; else {@link HOME_LAUNCHER_PATH}, which on a desktop
 * draws only the no-apps empty state.
 *
 * `tabPermissions` absent (no answer held) skips the `default_on` step and
 * leaves the rest of the order as it was.
 *
 * The same answer `/` redirects to on a desktop (`resolveDesktopLandingPath`
 * in apps/console), so a Home affordance and the post-login landing cannot
 * disagree; `landingHomeParity-7256.test.ts` holds the two equal. A phone keeps
 * {@link resolveDeclaredHomePath}: its Home still opens the app list.
 */
export function resolveDesktopHomePath(
  apps: readonly DeclaredHomeApp[] | null | undefined,
  lastApp: string | null | undefined,
  tabPermissions?: MergedTabPermissions | null,
): string {
  const list = (apps ?? []).filter((a): a is DeclaredHomeApp & { name: string } => Boolean(a?.name));
  const last = lastApp ? list.find((a) => a.name === lastApp && isVisible(a)) : undefined;
  if (last) return `/apps/${appAddressSegment(apps, last)}`;
  const defaultOn = tabPermissions
    ? list.find((a) => isVisible(a) && tabPermissions[a.name] === 'default_on')
    : undefined;
  if (defaultOn) return `/apps/${appAddressSegment(apps, defaultOn)}`;
  const declared = resolveDeclaredHomePath(apps);
  if (declared) return declared;
  const first = list.find((a) => isVisible(a) && isProductApp(a));
  return first ? `/apps/${appAddressSegment(apps, first)}` : HOME_LAUNCHER_PATH;
}
