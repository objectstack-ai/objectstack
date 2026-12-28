// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * RootLandingRedirect — element for `<Route path="/" />` and the `/home`
 * address.
 *
 * Resolves the post-login landing from APP METADATA, so any product built on
 * the framework (cloud's control plane, an ISV's product, a per-project
 * runtime) declares its landing in source rather than forking the Console.
 * One order at every width ({@link resolveLandingPath}, objectstack#39872):
 * the declared default, a held permission set's `default_on` app, the last
 * app, the workbench, the first product app, the workbench even where a
 * permission set hides it — and only a viewer the server serves no workbench
 * is left on `/home`, which then draws the no-apps empty state.
 *
 * Whether the app list is known at all is a separate question, answered
 * before the policy runs — see {@link isAppListConclusive} (objectui#4233).
 *
 * One arrival comes before that order (objectstack#42893): the tab signed out
 * through an identity provider with a page to come back to
 * (`signOut({ returnTo })`, the invitation another account could not accept),
 * and the sign-in that followed landed on `/`. That page is opened, once.
 *
 * NOTE: this gives `isDefault` ROUTING semantics; it was previously a
 * display-only badge. (A deploy-time ops override is intentionally kept
 * server-side, not read here — the metadata declaration is the source of
 * truth.)
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import {
  useMetadata,
  LoadingFallback,
  RedirectWithSplash,
  SETUP_APP_PACKAGE_ID,
  SETUP_APP_NAME,
  isPlatformBuiltinApp,
  useLandingPreference,
  useLastApp,
  useLauncherApps,
  useServedApps,
  usePhoneViewport,
} from '@object-ui/app-shell';
import type { LandingPreference, MetadataTypeStatus } from '@object-ui/app-shell';
import { useAuth } from '@object-ui/auth';
import { usePermissions } from '@object-ui/permissions';

/** Minimal shape this resolver needs off each App metadata record. */
// A type alias, not an interface: `useServedApps` takes records indexable by
// string, which an interface never is.
type LandingApp = {
  name?: string;
  isDefault?: boolean;
  active?: boolean;
  hidden?: boolean;
  /** ADR-0048 owning package — the canonical identity of a shipped app. */
  _packageId?: string;
  /** The served menu: the workbench's home entry is looked up in it (objectstack#40049). */
  navigation?: ReadonlyArray<{ type?: string; componentRef?: string } | null | undefined>;
};

/**
 * Is this the platform's built-in Setup console (objectui#4048)?
 *
 * Package id first, app name as the fallback — the SAME order
 * `resolveSetupAppPath` resolves Setup in, so the `/` landing policy and the
 * `/setup` deep link cannot disagree about which app Setup is. A runtime/DB
 * app carries no `_packageId`, which is why the name alias is kept.
 */
function isPlatformSetupApp(app: LandingApp): boolean {
  return app._packageId === SETUP_APP_PACKAGE_ID || app.name === SETUP_APP_NAME;
}

/**
 * The ONE segment that addresses `app` among `apps` (ADR-0048 option A): its
 * package id whenever that resolves back to this very app, else its name — a
 * package shipping several apps leaves the name as the only address that
 * reaches the later ones. The same answer as app-shell's `appAddressSegment`,
 * spelled out here for the reason rule 1 below gives for not importing the
 * chrome's policy; `landingHomeParity-7256.test.ts` holds the two equal.
 *
 * Landing on the name used to leave the whole session on the name alias while
 * the sidebar built every link on the package id (objectstack-ai/objectstack#26183).
 */
function landingSegment(apps: readonly LandingApp[], app: LandingApp & { name: string }): string {
  const pkg = app._packageId;
  if (!pkg) return app.name;
  const resolved = apps.find((a) => a?._packageId === pkg) ?? apps.find((a) => a?.name === pkg);
  return resolved === app ? pkg : app.name;
}

/**
 * The app a last-app record names (`ui.app.last`): its package id where another
 * app shares its name, else its name (objectstack#43614). Of several apps with
 * that name, the one no package id opens, else the first. The same answer as
 * app-shell's `matchAppBySegment`, spelled out here as {@link landingSegment}
 * is and held equal by the same parity test.
 */
function lastOpenedApp<T extends LandingApp>(apps: readonly T[], key: string): T | undefined {
  const byPackage = apps.find((a) => a._packageId === key);
  if (byPackage) return byPackage;
  const named = apps.filter((a) => a.name === key);
  return named.find((a) => !a._packageId || apps.find((b) => b._packageId === a._packageId) !== a) ?? named[0];
}

/**
 * Is this an app somebody put into the environment, rather than one the
 * platform ships into every deployment (Setup, Studio, Account, the
 * workbench)? Setup by its own two-way test (a runtime/DB Setup carries no
 * package id), the rest by the platform's reserved package namespace
 * (`isPlatformBuiltinApp`, the reading the first-run checklist's "Put your
 * first app in" row takes).
 */
function isProductApp(app: LandingApp): boolean {
  return !isPlatformSetupApp(app) && !isPlatformBuiltinApp(app);
}

/**
 * The workbench's package id, its address. By package id alone, as app-shell's
 * `resolveHomePath` matches it: an app merely NAMED `workbench` is somebody's
 * product app.
 */
const WORKBENCH_PACKAGE_ID = 'com.objectstack.workbench';

/** An app this viewer can see: not switched off (the workbench never is), not hidden. */
function isVisible(app: LandingApp): boolean {
  return (app.active !== false || app._packageId === WORKBENCH_PACKAGE_ID) && app.hidden !== true;
}

/**
 * The path `/` — and the `/home` address — redirect to, at every width
 * (objectstack#39872, the workbench epic's final design, confirmed by the
 * maintainer):
 *
 *   1. the App the product declares `isDefault` — the first one in the list
 *      (cloud's control plane lands this way);
 *   2. else the first visible app a permission set the caller holds marks
 *      `default_on` in `tabPermissions`, in the list's order — the
 *      maintainer's ruling on #39408 item 2, option D: the value is that
 *      set's holders' first-landing app, read off the caller's merged map
 *      (served by `/auth/me/permissions`); absent, the step is skipped;
 *   3. else the app this person last had open, while it is still an active,
 *      visible app — existing users keep landing where they worked;
 *   4. else the workbench (`com.objectstack.workbench`), while the list
 *      carries it visible — a new user's first sign-in;
 *
 *   The person's own choice (`ui.landing`, objectstack#39887 — "after sign-in
 *   open: the workbench / the app I used last", on the Account app's
 *   Preferences page) comes after 1 and 2 and orders 3 and 4: `workbench`
 *   puts the workbench ahead of the last app; `last_app`, or no choice,
 *   keeps them as listed. A workbench the member is not served cannot be
 *   honoured, so the last app still follows it;
 *   5. else the first visible PRODUCT app of the list — where a member whose
 *      permission sets hide the workbench lands, and anyone on a server that
 *      ships no workbench; never a platform built-in: a viewer whose only
 *      apps are Setup or Studio has no product app yet (objectui#4048);
 *   6. else the workbench again, out of `everyApp`: a permission set that hides
 *      it takes entries out of its menu, never the home itself, so a member who
 *      can open no app starts there (objectstack#46560);
 *   7. else, where the server serves no workbench (it ships none, or an override
 *      gives it `requiredPermissions` this member lacks), `/home`, which draws only the
 *      no-apps empty state.
 *
 * A deep link is not part of this order because it never reaches `/`:
 * `LoginRedirect` captures it into `?redirect=` and sign-in returns there.
 *
 * `apps` is the list the member's permission sets show (`/me/apps`, applied
 * by `useServedApps`), so a set-hidden app — the workbench included — is not
 * in it at all; `everyApp` is the list before that narrowing, and only step 6
 * reads it.
 *
 * The console chrome asks the same question for its Home affordances
 * (app-shell's `resolveHomePath`, read by `useHomePath`), and
 * `landingHomeParity-7256.test.ts` holds the two answers equal. It is a
 * behavioural check rather than an import: this module's routing tests replace
 * `@object-ui/app-shell` with a chrome-free hand-rolled mock, so importing the
 * policy from there would make the fixture, not the shipped function, the
 * thing under test.
 */
export function resolveLandingPath(
  apps: readonly LandingApp[] | null | undefined,
  lastApp?: string | null,
  tabPermissions?: Readonly<Record<string, string>> | null,
  landing?: LandingPreference | null,
  everyApp: readonly LandingApp[] | null | undefined = apps,
): string {
  const all = apps ?? [];
  const list = all.filter((a): a is LandingApp & { name: string } => Boolean(a?.name));
  const to = (app: LandingApp & { name: string }) => `/apps/${landingSegment(all, app)}`;

  const declared = list.find((a) => a.isDefault === true);
  if (declared) return to(declared);
  const defaultOn = tabPermissions
    ? list.find((a) => isVisible(a) && tabPermissions[a.name] === 'default_on')
    : undefined;
  if (defaultOn) return to(defaultOn);
  const last = lastApp ? lastOpenedApp(list.filter(isVisible), lastApp) : undefined;
  const workbench = list.find((a) => isVisible(a) && a._packageId === WORKBENCH_PACKAGE_ID);
  if (landing === 'workbench') {
    if (workbench) return to(workbench);
    if (last) return to(last);
  } else {
    if (last) return to(last);
    if (workbench) return to(workbench);
  }
  const first = list.find((a) => isVisible(a) && isProductApp(a));
  if (first) return to(first);
  const served = everyApp ?? [];
  const home = served.find(
    (a): a is LandingApp & { name: string } => a?._packageId === WORKBENCH_PACKAGE_ID && Boolean(a.name),
  );
  return home ? `/apps/${landingSegment(served, home)}` : '/home';
}

/**
 * The workbench home's navigation entry, by its component-registry key
 * (`workbench.app.ts`'s `nav_workbench_home`).
 */
const WORKBENCH_HOME_COMPONENT_REF = 'workbench:home';

/**
 * Where a phone opening the environment goes when the landing is the
 * workbench (objectstack#40049): the workbench home's own address, not the
 * app root. On a phone the root draws the app's menu, so the first screen a
 * new person saw was the workbench's menu list while their desktop opened on
 * its home. The menu stays where it was, one 「‹」 away: the home's back
 * control opens the app root.
 *
 * `null` (the root stands) when `landing` is not the workbench, or when the
 * workbench the member is served carries no home entry, as a customized one
 * may not. The entry's route is the sidebar's (`component/<ns>/<name>`,
 * `NavigationRenderer`). Every other app keeps its menu page.
 */
export function phoneWorkbenchHome(apps: readonly LandingApp[], landing: string): string | null {
  const workbench = apps.find((a) => a?._packageId === WORKBENCH_PACKAGE_ID && Boolean(a?.name));
  if (!workbench || landing !== `/apps/${landingSegment(apps, workbench as LandingApp & { name: string })}`) return null;
  const navigation = Array.isArray(workbench.navigation) ? workbench.navigation : [];
  const home = navigation.find((item) => item?.type === 'component' && item?.componentRef === WORKBENCH_HOME_COMPONENT_REF);
  if (!home) return null;
  const [ns, name] = WORKBENCH_HOME_COMPONENT_REF.split(':');
  return `${landing}/component/${ns}/${name}`;
}

/**
 * How long `/` waits for the person's last app to be read before it resolves
 * without it (objectstack#35881, objectstack#36732, objectstack#39872). The
 * row rides the console's one preference read, which is normally in by the
 * time the app list is.
 */
const LAST_APP_WAIT_MS = 2000;

/**
 * Is the app list this resolver was handed an ANSWER, or an unknown standing
 * in for one? (objectui#4233)
 *
 * `resolveLandingPath` reads a LIST, and an empty list is a perfectly good
 * input to it — rule 3 answers `/home`, which is right when the emptiness is
 * REAL. What it cannot see is *why* the list is empty. A failed
 * `GET /meta/app` also produces `[]` (`MetadataProvider.ensureType` catches and
 * resolves `[]`, so `loading` goes false and nothing rejects), and the resolver
 * then reports "this deployment has no default app" about a deployment it never
 * managed to ask. That conclusion is not merely wrong, it STICKS: `Navigate
 * … replace` rewrites `/` to `/home` in history, so a reload re-enters at
 * `/home` and the `isDefault` branch never gets a second chance — and if the
 * session turns out to be dead, the auth guard captures `/home` into
 * `?redirect=%2Fhome` and honors it after sign-in. An error-state fallthrough
 * must never be fossilized as user intent.
 *
 * The distinguishing fact already exists on the metadata context and is the
 * ONE source of truth for it — `getTypeStatus('app')`, the provider's own
 * per-type load status ('idle' | 'loading' | 'ready' | 'error'). No second
 * dialect of loading/auth state is introduced here, and nothing about the
 * *policy* in `resolveLandingPath` changes: this gates whether the policy gets
 * to run at all.
 *
 * `getTypeStatus` is optional on `MetadataContextValue` and documented as
 * "absent means always ready" (hand-rolled context values in tests omit it), so
 * `undefined` is conclusive. Everything that is not a settled `ready` is not.
 */
export function isAppListConclusive(status: MetadataTypeStatus | undefined): boolean {
  if (status === undefined) return true;
  return status === 'ready';
}

/**
 * How long to wait before the single re-ask below (objectui#4233).
 *
 * Short enough that a transient failure heals before the visitor reads the
 * spinner as a hang, and comfortably past `MetadataProvider`'s
 * `ERROR_RETRY_COOLDOWN_MS` (~1s) — inside that window `ensureType` answers
 * from the failed entry instead of re-requesting, which would spend the one
 * retry on nothing.
 */
const APP_LIST_RETRY_DELAY_MS = 1500;

/**
 * Is `path` an address of the `/` route itself (`/`, `/?x=1`, `/x/..`)? Read
 * as the browser reads it, so every spelling of the root is one.
 */
function isRootAddress(path: string): boolean {
  return new URL(path, window.location.origin).pathname === '/';
}

export interface RootLandingRedirectProps {
  /**
   * What to draw when the landing resolves to `/home` itself. The `/home`
   * route passes its no-apps page here, so the retired address redirects into
   * an app whenever there is one and draws the empty state only when there is
   * none (objectstack#36732). Absent on `/`, which redirects to `/home`.
   */
  home?: ReactNode;
}

export function RootLandingRedirect({ home }: RootLandingRedirectProps = {}) {
  const { apps, loading, getTypeStatus, refresh } = useMetadata();
  const location = useLocation();
  // Taken over at mount and dropped from the provider, so it is followed once;
  // the state keeps it for the renders until this route has been left.
  const { signOutReturnTo, clearSignOutReturnTo } = useAuth();
  const [returnTo] = useState(() => (home === undefined ? signOutReturnTo : null));
  useEffect(() => {
    if (returnTo) clearSignOutReturnTo();
  }, [returnTo, clearSignOutReturnTo]);
  // The landing chooses only among the apps the member's permission sets show
  // (`/me/apps`, the answer every launcher surface reads): a set-hidden app —
  // the workbench included — is never the landing. That answer is held under
  // `/home` and `/apps/*`, not `/`, so `/` hands off to `/home` below.
  const servedApps = useServedApps((apps ?? []) as LandingApp[]);
  const { pending: servedPending } = useLauncherApps(apps as LandingApp[] | undefined);
  const { lastApp, settled: lastAppSettled } = useLastApp();
  // objectstack#39887 — the person's landing choice. It rides the same one
  // preference read as the last app, so the two settle together; the wait
  // below covers both.
  const { landing: landingChoice, settled: landingSettled } = useLandingPreference();
  // #39408 item 2 (option D) — the caller's merged tab map, whose `default_on`
  // app is their first landing. The resolver runs under `/home`,
  // inside `ConsolePermissionsScope`, which renders nothing below it until the
  // `/auth/me/permissions` answer is in; `undefined` (no answer) skips the step.
  const { tabPermissions } = usePermissions();
  // objectstack#40049 — read once per render, like the gates below: a phone
  // opening the environment on the workbench goes on to its home.
  const phone = usePhoneViewport();
  const preferencesSettled = lastAppSettled && landingSettled;
  const [lastAppWaitOver, setLastAppWaitOver] = useState(false);
  useEffect(() => {
    if (preferencesSettled) return;
    const id = setTimeout(() => setLastAppWaitOver(true), LAST_APP_WAIT_MS);
    return () => clearTimeout(id);
  }, [preferencesSettled]);

  // "Not yet" (`loading`) and "asked and failed" (`status === 'error'`) are
  // both "no answer" — they differ only in whether waiting will help.
  const unresolved = !loading && !isAppListConclusive(getTypeStatus?.('app'));

  // Re-ask ONCE, so "produce no conclusion" is a recoverable state rather than
  // a terminal spinner: a transient failure (server restart, a request that
  // raced a session refresh) heals without the visitor doing anything, and a
  // real outage settles into a screen that is at least not a lie about which
  // apps exist. Deliberately bounded by a ref rather than by effect-dep
  // identity — `unresolved` stays true across a failed retry, so relying on the
  // deps to stop the loop would make "exactly once" a property of `refresh`'s
  // memoization instead of a property of this component.
  const retriedRef = useRef(false);
  useEffect(() => {
    if (!unresolved || retriedRef.current) return;
    retriedRef.current = true;
    const id = setTimeout(() => {
      void refresh?.('app');
    }, APP_LIST_RETRY_DELAY_MS);
    return () => clearTimeout(id);
  }, [unresolved, refresh]);

  // `/` (a sign-in, the SSO callback) goes to `/home`, the one resolver, which
  // sits inside the `/me/apps` provider — at every width.
  if (home === undefined) {
    // A page to come back to that is `/` itself is this very route: following
    // it goes nowhere and the splash stays, so the landing answers.
    if (returnTo && !isRootAddress(returnTo)) return <RedirectWithSplash to={returnTo} replace />;
    return <RedirectWithSplash to={`/home${location.search}${location.hash}`} replace state={location.state} />;
  }
  if (loading || unresolved) return <LoadingFallback />;
  if (!preferencesSettled && !lastAppWaitOver) return <LoadingFallback />;
  if (servedPending) return <LoadingFallback />;
  // `RedirectWithSplash`, not a bare `<Navigate>` (objectui#6378). This is the
  // widest measured instance of the boot blank: the line above holds the splash
  // while the app list loads, and handing off to a null-rendering redirect left
  // `#root` empty for 147 ms while `/home` rendered at transition priority. The
  // splash is unchanged across the handoff, so the boot reads as one screen.
  //
  // Search and hash carry over (objectstack-ai/objectstack#27450): the URL
  // overlays (`?palette=1`, `?recordId=`) live in the query, and the landing is
  // a bare `/apps/<segment>` or `/home`, so there is nothing to merge with. The
  // app root it lands on carries them on to the app's own landing in turn.
  const landing = resolveLandingPath(
    servedApps,
    lastApp,
    tabPermissions,
    landingChoice,
    apps as LandingApp[] | undefined,
  );
  if (home !== undefined && landing === '/home') return <>{home}</>;
  // objectstack#40049 — on a phone an app's root draws its menu
  // (objectstack#35881), so opening the environment there goes on to the
  // workbench HOME, where the desktop's app root already ends.
  const target = phone ? phoneWorkbenchHome((apps ?? []) as LandingApp[], landing) ?? landing : landing;
  return <RedirectWithSplash to={`${target}${location.search}${location.hash}`} replace state={location.state} />;
}
