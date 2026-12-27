// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `/studio/*` — the ENTRY gate for the Studio builder.
 *
 * The policy, and why its fail direction is inverted from every other capability
 * gate in this app, live in `./studioEntry`. This file is only the mapping from
 * verdict to element, and the place the gate is MOUNTED.
 *
 * ## Mounted once, above the whole subtree — on purpose
 *
 * `App.tsx` declares the Studio routes as CHILDREN of this element rather than
 * gating each leaf, so:
 *
 *  - the permission answer is fetched once per Studio session, not once per
 *    route, and client-side transitions inside Studio keep the gate mounted;
 *  - a route added under `/studio` later cannot forget to gate itself. That is
 *    the property worth having: the previous shape had every `/studio` leaf
 *    carrying its own (auth-only) wrapper, which is exactly how an entry gate
 *    drifts leaf by leaf.
 *
 * Ordering is `ProtectedRoute` → gate: an unauthenticated visitor gets this
 * host's ONE auth-redirect contract (`/login?redirect=%2Fstudio…`, built by
 * `LoginRedirect` from the ROUTER's location), not a capability bounce — and the
 * permissions endpoint has a session to answer about by the time it is called.
 *
 * ## ⛔ The server is NOT the seam
 *
 * `createConsoleStaticPlugin` is a static-file plugin: it has no per-route
 * knowledge (one `/_console/*` catch-all, one `index.html`), it sees only HARD
 * navigations — so a server 404 would close the deep link and leave client-side
 * route transitions wide open — and it has no session, so it could only
 * blanket-block the path for EVERY principal, including the platform operators
 * Studio exists for. The gate belongs here, in this app's router.
 */

import { lazy, Suspense, useEffect, useLayoutEffect, type ReactNode } from 'react';
import { Link, Navigate, Outlet, Route, useLocation, useParams } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { Button, Empty, EmptyTitle } from '@object-ui/components';
import {
  ACCESS_DIRECTORY_PATH,
  LoadingFallback,
  LoadingScreen,
  RETIRED_ORG_SCOPE_SEGMENT,
  STUDIO_ALL_PACKAGES_SEGMENT,
  STUDIO_METADATA_AREA,
  StudioEntryPermissionsProvider,
  getProductName,
  holdsSetupAccess,
  retiredOrgScopeTarget,
  studioMetadataAreaPath,
  studioPackagePath,
  useHomePath,
  usePhoneViewport,
  useRecentItems,
  useStudioEntryPermissions,
} from '@object-ui/app-shell';
import { setSeveralCompanies } from '@object-ui/core';
import { useObjectTranslation } from '@object-ui/i18n';

import { ProtectedRoute } from './ProtectedRoute';
import { holdsStudioAccess, useStudioEntry } from './studioEntry';
import { StudioChunkRecovery, clearsReloadsOnMount, loadStudioBuilder } from './studioChunkRecovery';

/*
 * The builder screens load WITH THEIR ROUTE, not with the console
 * (objectui#11798). Imported statically, `StudioDesignSurface` (and the modules
 * only it reaches, such as the designers and the form designer) sat in the
 * eager closure of every console page, for every user, on deployments where
 * most principals can never enter Studio. Studio's entry
 * (`StudioEntryRedirect`) and the retired pillar addresses' redirect
 * (`StudioPillarRedirect`) ride in the same chunk.
 *
 * Only the builder is deferred. The gate above it (`StudioRoute` →
 * `RequireStudioAccess`) stays in this eager module on purpose: it decides
 * BEFORE the builder's chunk is even requested, so a non-holder never downloads
 * the builder, and the pending / failed / denied states render exactly as they
 * did. `./studioBuilder` says why the specifier is a console-local module and
 * not the `@object-ui/app-shell` barrel.
 */
// A rejected load (an aborted chunk request) is recovered by the boundary
// around the `/studio` element; `./studioChunkRecovery` says how, and why the
// counter it keeps is cleared when one of these mounts.
const StudioDesignSurface = lazy(() =>
  loadStudioBuilder(() => import('./studioBuilder').then((m) => ({ default: clearsReloadsOnMount(m.StudioDesignSurface) }))),
);
const StudioEntryRedirect = lazy(() =>
  loadStudioBuilder(() => import('./studioBuilder').then((m) => ({ default: clearsReloadsOnMount(m.StudioEntryRedirect) }))),
);
const StudioPillarRedirect = lazy(() =>
  loadStudioBuilder(() => import('./studioBuilder').then((m) => ({ default: clearsReloadsOnMount(m.StudioPillarRedirect) }))),
);

/**
 * What a principal without `studio.access` sees, at the Studio URL they opened
 * (objectui#12035): one sentence saying Studio access is needed, and the way
 * home.
 *
 * The gate used to redirect home with no word of why, so a missing capability
 * read exactly like a broken link. This is the console's existing refusal
 * screen, the shape `AppContent` renders for an app the session may not open
 * (`empty.appAccessDenied`): said in place, as the permanent decision it is, so
 * no Retry; and the URL stays, so the caller can send it to an administrator
 * and reload once access is granted. No header frames this screen, so the way
 * home is its own button, as there, and it reuses that screen's labels.
 */
function StudioAccessRequired({ home }: { home: string }) {
  const { t } = useObjectTranslation();
  // A phone's Home is its app list; from 768 px up `home` opens an app's start
  // page, so the button says so, as the shell's other way-home buttons do.
  const phone = usePhoneViewport();
  return (
    <div className="flex h-[calc(100vh-var(--os-chrome-banners,0px))] items-center justify-center p-4">
      <Empty data-testid="studio-access-required">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
          <Lock className="h-6 w-6 text-muted-foreground" />
        </div>
        <EmptyTitle>
          {t('console.studio.accessRequired', {
            defaultValue: 'You need App Studio access to open App Studio. An administrator can grant it with a permission set in Setup → Access & Sharing → Permission Sets.',
          })}
        </EmptyTitle>
        <div className="mt-4">
          <Button asChild>
            <Link to={home}>
              {phone
                ? t('empty.appAccessDeniedHome', { defaultValue: 'Back to home' })
                : t('layout.appSwitcher.backToHome', { defaultValue: 'Back to app start page' })}
            </Link>
          </Button>
        </div>
      </Empty>
    </div>
  );
}

/**
 * Renders `children` only for a principal whose LOADED capability set contains
 * `studio.access`; every other state renders something that is not the builder.
 *
 * Exported separately from {@link StudioRoute} so the decision can be exercised
 * against a real router without the auth/shell stack in the way.
 */
export function RequireStudioAccess({
  children,
  homeTo,
}: {
  children: ReactNode;
  /**
   * Where the refusal's way home leads. Home, not a dead end. Defaults to the
   * DECLARED landing (objectui#7373), which is the environment launcher
   * wherever no app declares one; an explicit value still wins.
   *
   * It was `redirectTo` while a non-holder was redirected there. A non-holder
   * here is refused a capability, and is now told so (objectui#12035);
   * `RequireAiSurface` later took the same posture for a runtime that serves
   * no agent (objectstack#26614).
   */
  homeTo?: string;
}) {
  const homePath = useHomePath();
  const entry = useStudioEntry();
  // objectstack#44083 — Studio is outside the provider that hands this answer on
  // for Home and the apps, so its own read of the same endpoint does. A field
  // picker then offers the company of a record under the same rule.
  const answered = entry.status === 'loaded';
  const severalCompanies = answered ? entry.hasSeveralCompanies : undefined;
  useLayoutEffect(() => {
    if (!answered) return;
    setSeveralCompanies(severalCompanies);
    return () => setSeveralCompanies(undefined);
  }, [answered, severalCompanies]);

  // Loading window. The builder must not mount for a single frame while the
  // answer is in flight — "not yet loaded" is not permission.
  if (entry.status === 'pending') return <LoadingFallback />;

  // Fetch failed outright (non-transient status, or the retries exhausted).
  // The console's error splash carries a Retry, so this is recoverable for a
  // genuine operator; what it never does is fall through to the builder.
  if (entry.status === 'failed') {
    return <LoadingScreen error={entry.error.message} onRetry={entry.retry} />;
  }

  // Refused: the builder is never mounted, so its chunk is never requested.
  if (!holdsStudioAccess(entry.systemPermissions)) {
    return <StudioAccessRequired home={homeTo ?? homePath} />;
  }

  return (
    // The capability set this gate read, for the Studio screens below it that
    // choose a destination by it: Studio's entry and the package-not-found
    // state's way out (objectstack#36908). Provided only around a holder.
    <StudioEntryPermissionsProvider value={entry.systemPermissions}>{children}</StudioEntryPermissionsProvider>
  );
}

/**
 * The browser tab's title for the whole `/studio` subtree (objectstack#41095
 * item 6): `App Studio — PRODUCT` (`应用搭建 — ObjectOS` in a zh Console), the
 * console's `APP — PRODUCT` shape with Studio as the app.
 *
 * `/studio/*` mounts outside `ConsoleLayout`, whose `AppShell` is the tab
 * title's writer everywhere else (`useAppShellBranding`), so without this the
 * tab kept the bare product name `main.tsx` wrote at boot on every Studio page.
 * Scoped the same way as that writer: it captures what the tab said, writes
 * over it while Studio is mounted, and puts the captured title back on leave,
 * so the next page's own writer starts from the title it expects.
 */
export function useStudioTabTitle(): void {
  const { t } = useObjectTranslation();
  const title = `${t('console.studio.title', { defaultValue: 'App Studio' })} — ${getProductName()}`;
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
    // Keyed on the composed string, so a language switch re-writes it.
  }, [title]);
}

/**
 * Route element for the `/studio` subtree: auth, then entry capability, then children.
 * The subtree mounts outside every other error boundary, so it carries its own
 * (`StudioChunkRecovery`): a builder chunk that fails to load reloads once, and
 * any other error draws the app-shell fallback instead of an empty root.
 *
 * It also mounts outside the `/home` + `/apps` layout route, so it reads the
 * caller's regional defaults itself (`readsLocalization`): without them every
 * Studio time followed the browser's clock (objectstack#42609).
 */
export function StudioRoute() {
  useStudioTabTitle();
  return (
    <StudioChunkRecovery>
      <ProtectedRoute readsLocalization>
        <RequireStudioAccess>
          <Outlet />
        </RequireStudioAccess>
      </ProtectedRoute>
    </StudioChunkRecovery>
  );
}

/**
 * Bare `/studio` (objectstack#36908, epic #36890 decision 9): Studio's entry,
 * which draws no page. It opens the package the author was last in, else the
 * package list: Setup → Packages for a principal who may open it, the Loose
 * list of flows on the cross-package leg otherwise (`StudioEntryRedirect` in
 * app-shell). The package-card home it used to draw was removed; Studio is
 * entered from an app or from Setup → Packages.
 */
function StudioEntry() {
  const systemPermissions = useStudioEntryPermissions();
  return (
    <Suspense fallback={<LoadingFallback />}>
      <StudioEntryRedirect systemPermissions={systemPermissions} pending={<LoadingFallback />} />
    </Suspense>
  );
}

/**
 * A package's builder, which records the visit as a recent `package`
 * entry (objectui#11863), so Studio's entry (bare `/studio`, objectstack#36908)
 * can open the package an author was last in. `useTrackRouteAsRecent` reads `/apps/APP` routes only, and this
 * module owns the `/studio` subtree, so the record is made here, behind the
 * entry gate: a refused principal never mounts this element.
 *
 * The entry is the package's IDENTITY — its id, and `href` its bare route,
 * which lands on its 概览 Overview (`/studio/PKG/overview`) — and no label: a reader labels it from the
 * package list it loads (objectui#11678's shape). Keyed on the package, not the
 * page, so moving between pages of one package leaves the list as it is,
 * and the provider writes nothing. The cross-package leg (`~all`) is not a
 * package and records nothing; the retired `~org` segment never reaches this
 * element (`StudioOrgScopeRetired`).
 */
function StudioPackageBuilder({ area }: { area?: typeof STUDIO_METADATA_AREA }) {
  const { packageId } = useParams();
  const { addRecentItem } = useRecentItems();
  useEffect(() => {
    if (!packageId || packageId === STUDIO_ALL_PACKAGES_SEGMENT) return;
    addRecentItem({
      id: `package:${packageId}`,
      type: 'package',
      name: packageId,
      href: studioPackagePath(packageId),
    });
    // Driven by the package alone. `addRecentItem` is a `useCallback` result,
    // whose identity is not a dependency (AGENTS.md #10), as in
    // `useTrackRouteAsRecent`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packageId]);
  return <StudioDesignSurface area={area} />;
}

/**
 * A `~all` URL outside the area (objectstack#37565): Setup's environment
 * directory for a principal who may open Setup, else the cross-package leg's
 * root, where the directory still is for them.
 */
function StudioAllLegAddress() {
  const systemPermissions = useStudioEntryPermissions();
  const to = holdsSetupAccess(systemPermissions) ? ACCESS_DIRECTORY_PATH : studioMetadataAreaPath(STUDIO_ALL_PACKAGES_SEGMENT);
  return <Navigate to={to} replace />;
}

/**
 * objectstack#38150 — the retired package-less scope (`/studio/~org/...`):
 * every address of it lands on the Loose list of flows on the cross-package
 * leg, keeping its search and sort (`retiredOrgScopeTarget` in app-shell).
 * Decided here, before the builder's chunk is requested.
 */
function StudioOrgScopeRetired() {
  const { search } = useLocation();
  return <Navigate to={retiredOrgScopeTarget(search)} replace />;
}

/**
 * Every address of one package: the bare address, a section page and the "All
 * metadata" area (`area`). The redirect decides first, in the builder's chunk:
 * a retired pillar address (the bare package address included) goes to the
 * page that replaced it in one hop (objectstack#36909), and any other address
 * draws the builder.
 *
 * objectstack#43258 — ONE element for all three routes, so React keeps the
 * builder when the left menu moves between a section page and the area. While
 * each route had an element tree of its own, every such move mounted a new
 * builder, and every read the surface holds was sent again. The page the
 * address names is a prop and the route's params, never a different tree.
 */
function StudioPackageAddress({ area }: { area?: typeof STUDIO_METADATA_AREA }) {
  return (
    <Suspense fallback={<LoadingFallback />}>
      <StudioPillarRedirect area={area}>
        <StudioPackageBuilder area={area} />
      </StudioPillarRedirect>
    </Suspense>
  );
}

/**
 * The whole `/studio` subtree (ADR-0080/0084), as ONE element `App.tsx` drops
 * into its `<Routes>` — the same shape `AppContent`'s `systemRoutes` uses.
 *
 * Declared here rather than in `App.tsx` so the gate and the routes it guards
 * cannot be separated by an edit to either one, and so a test can drive the
 * REAL tree instead of a transcription of it — a transcription would be free to
 * agree with itself while `App.tsx` quietly mounted the builder ungated.
 *
 *   `/studio`                         Studio's entry: the last package, else the package list
 *   `/studio/~org/*`                  the retired package-less scope: every address of it lands
 *                                     on the Loose list of flows (objectstack#38150)
 *   `/studio/~all/*`                  lands on Setup's environment directory (objectstack#37565),
 *                                     or the cross-package area for one who may not open Setup
 *   `/studio/:packageId`              a package lands on its 概览 Overview (a pair's, its base's)
 *   `/studio/:packageId/metadata/*`   a package's "All metadata" area, in the builder
 *   `/studio/:packageId/:tab`         a retired pillar redirects; any other segment is
 *                                     the builder (the sharing overview, `owd`, or
 *                                     the not-found state)
 *
 * `~org` was the segment of the organization's own, package-less flows
 * (objectui#11553), retired by objectstack#38150; it stays reserved
 * (`studioOrgScopeRetired.ts` in app-shell says why `~` can never name a
 * package). It has two routes on one element, because the router ranks a
 * route by its segments: `~org/*` outranks `:packageId` and `:packageId/:tab`,
 * and only `~org/metadata/*` outranks `:packageId/metadata/*`, which would
 * otherwise hand an old area address to the builder as a package id.
 *
 * objectstack#28561 — the "All metadata" area (ADR-0146 D1) has routes of its
 * own because its pages nest below it (`StudioMetadataArea` declares them), and
 * `:packageId/:tab` matches one segment: an area URL such as
 * `/studio/crm/metadata/flow` would match no route at all. The static
 * `metadata` segment outranks `:tab`. `~all` is the area's reserved
 * cross-package segment (`metadataArea.ts` in app-shell says why it is
 * reserved); every `~all` URL outside the area lands on Setup's environment
 * directory, the leg's root's page since it moved out of Studio
 * (objectstack#37565), so none reaches the builder as a package id.
 *
 * objectstack#36899 — the cross-package leg (`/studio/~all/metadata/*`) is
 * served by the generic area route: the SAME `StudioDesignSurface`, which
 * reads `~all` as "no package" and draws the area alone, under the left menu
 * every Studio page draws. The more specific `:packageId/metadata/*` outranks
 * `~all/*` for an area URL; the area sends its root and the directory's lists
 * to Setup, and keeps the items, which still open in Studio.
 *
 * objectstack#36909 — no pillar draws a page any more. Each retired pillar
 * address (`data`, `automations`, `access`, `interfaces`, and the bare package
 * address, which used to land on `data`) reaches the page that replaced it in
 * ONE redirect (`StudioPillarRedirect`; its table is `studioPillarRedirectModel.ts`
 * in app-shell), where it used to pass through the builder and the area's own
 * `?package=` redirect first.
 *
 * objectstack#43258 — the three `:packageId` routes carry the same element
 * type, so a move between them updates the builder in place
 * (`StudioPackageAddress`). Give one of them a wrapper of its own and the
 * builder remounts on every such move again
 * (`StudioRoute.builderMount-43258.test.tsx`).
 */
export const studioRoutes = (
  <Route path="/studio" element={<StudioRoute />}>
    <Route index element={<StudioEntry />} />
    <Route path={`${RETIRED_ORG_SCOPE_SEGMENT}/*`} element={<StudioOrgScopeRetired />} />
    <Route path={`${RETIRED_ORG_SCOPE_SEGMENT}/${STUDIO_METADATA_AREA}/*`} element={<StudioOrgScopeRetired />} />
    <Route
      path={`${STUDIO_ALL_PACKAGES_SEGMENT}/*`}
      element={<StudioAllLegAddress />}
    />
    <Route path=":packageId" element={<StudioPackageAddress />} />
    <Route
      path={`:packageId/${STUDIO_METADATA_AREA}/*`}
      element={<StudioPackageAddress area={STUDIO_METADATA_AREA} />}
    />
    <Route path=":packageId/:tab" element={<StudioPackageAddress />} />
  </Route>
);
