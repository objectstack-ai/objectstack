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
 *   - this module, read by `useHomePath()` for the chrome;
 *   - `resolveLandingPath` (apps/console), which `/` and `/home` redirect by.
 *
 * `/`'s resolver deliberately does NOT import this function: its routing tests
 * replace `@object-ui/app-shell` wholesale with a chrome-free hand-rolled mock,
 * so the import would put that fixture under test instead of the shipped
 * policy. What holds the two together is a behavioural matrix comparing both
 * shipped answers — `apps/console/src/components/landingHomeParity-7256.test.ts`.
 *
 * @module
 */

import { appAddressSegment, matchAppBySegment } from './appRoute.js';
import { isPlatformBuiltinApp } from './platformApp.js';
import { SETUP_APP_NAME, SETUP_APP_PACKAGE_ID } from '../console/setupApp.js';
// The workbench is matched by its package id alone (ADR-0048: one app per
// package, and its address): it is code-delivered and always carries one, so an
// app merely NAMED `workbench` is somebody's product app.
import { WORKBENCH_APP_PACKAGE_ID, isSwitchedOn } from '../console/workbenchApp.js';

/**
 * The retired workspace launcher's address. It resolves the landing order like
 * `/` does and draws a page — the no-apps empty state — only when the order
 * names no app at all.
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

/** An app this viewer can see: not switched off (the workbench never is), not hidden. */
export function isVisible(app: DeclaredHomeApp): boolean {
  return isSwitchedOn(app) && app.hidden !== true;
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
 * The person's landing choice (`ui.landing`, objectstack#39887): `workbench`
 * starts at the workbench ahead of the last app; `last_app` keeps the last
 * app first. The one spelling: `LandingPreferenceProvider` re-exports it, and
 * this module stays free of React.
 */
export type LandingPreference = 'workbench' | 'last_app';

/**
 * Where "home" is, at every width — the landing order (objectstack#39872,
 * the workbench epic's final design):
 *
 *   1. the App the product declares `isDefault` ({@link resolveDeclaredHomePath});
 *   2. else the first visible app a permission set the caller holds marks
 *      `default_on` (the maintainer's ruling on #39408 item 2: the value is
 *      that set's holders' first-landing app), in the list's order;
 *   3. else the app this person last had open, while it is still an active,
 *      visible app (existing users keep landing where they worked): the record
 *      holds its name, or its address where another app shares that name
 *      (`appIdentityKey`, objectstack#43614);
 *   4. else the workbench (`com.objectstack.workbench`), while the list
 *      carries it visible — new users, and anyone with no last app;
 *
 *   The person's own choice (`ui.landing`, objectstack#39887) comes after
 *   steps 1 and 2 and orders 3 and 4: `workbench` puts the workbench ahead of
 *   the last app, `last_app` or no choice keeps them as listed. A workbench the
 *   member is not served cannot be honoured, so the last app still follows it.
 *
 *   5. else the first visible PRODUCT app — the landing of a member whose
 *      permission sets hide the workbench, and of a server that ships none;
 *      never a platform built-in such as Setup (objectui#4048);
 *   6. else the workbench again, out of `everyApp`: a permission set that hides
 *      it takes entries out of its menu, never the home itself, so a member who
 *      can open no app starts there (objectstack#46560);
 *   7. else, on a server that ships no workbench, {@link HOME_LAUNCHER_PATH},
 *      which draws only the no-apps empty state.
 *
 * A deep link never reaches this order: sign-in returns to the `?redirect=`
 * it captured.
 *
 * `apps` is the list the member's permission sets show (`/me/apps`, applied
 * by `useServedApps` before this is called), so a set-hidden app — the
 * workbench included — is simply absent; `everyApp` is the list before that
 * narrowing, and only step 6 reads it. `tabPermissions` absent (no answer
 * held) skips step 2. `landing` absent or `null` is "no choice".
 *
 * The same answer `/` and `/home` redirect to (`resolveLandingPath` in
 * apps/console), so a Home affordance and the post-login landing cannot
 * disagree; `landingHomeParity-7256.test.ts` holds the two equal.
 */
export function resolveHomePath(
  apps: readonly DeclaredHomeApp[] | null | undefined,
  lastApp: string | null | undefined,
  tabPermissions?: MergedTabPermissions | null,
  landing?: LandingPreference | null,
  everyApp: readonly DeclaredHomeApp[] | null | undefined = apps,
): string {
  const list = (apps ?? []).filter((a): a is DeclaredHomeApp & { name: string } => Boolean(a?.name));
  const declared = resolveDeclaredHomePath(apps);
  if (declared) return declared;
  const defaultOn = tabPermissions
    ? list.find((a) => isVisible(a) && tabPermissions[a.name] === 'default_on')
    : undefined;
  if (defaultOn) return `/apps/${appAddressSegment(apps, defaultOn)}`;
  const last = lastApp ? matchAppBySegment(list.filter(isVisible), lastApp) : undefined;
  const workbench = list.find((a) => isVisible(a) && a._packageId === WORKBENCH_APP_PACKAGE_ID);
  const ordered = landing === 'workbench' ? [workbench, last] : [last, workbench];
  const next = ordered.find((a): a is DeclaredHomeApp & { name: string } => Boolean(a));
  if (next) return `/apps/${appAddressSegment(apps, next)}`;
  const first = list.find((a) => isVisible(a) && isProductApp(a));
  if (first) return `/apps/${appAddressSegment(apps, first)}`;
  const home = (everyApp ?? []).find((a) => a?._packageId === WORKBENCH_APP_PACKAGE_ID);
  return home ? `/apps/${appAddressSegment(everyApp, home)}` : HOME_LAUNCHER_PATH;
}
