/**
 * AppContent — inner SPA rendered under /apps/:appName/*.
 *
 * Owns the per-app shell: ConsoleLayout, CommandPalette, KeyboardShortcutsDialog,
 * route table for object/dashboard/report/page views, and the global ModalForm
 * used by ObjectView edit actions. The outer routing skeleton (BrowserRouter,
 * AuthGuard, AdapterProvider, MetadataProvider, theme/toaster, /home, /login,
 * /organizations) is provided by `createConsole` from @object-ui/app-shell.
 */

import { Routes, Route, Navigate, matchRoutes, useNavigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useState, useEffect, useLayoutEffect, useCallback, useRef, lazy, Suspense, useMemo, createElement, type ComponentType, type ReactNode } from 'react';
import { useAssistant } from '../assistant/assistantBus.js';
import { DesignModeRecordForm } from '../views/designModeRecords.js';
import { RecordFormOpening } from './RecordFormOpening.js';
import { ConsoleFormOwnerLine } from '../views/consoleFormOwnerLine.js';
import { FormCompanyFieldHost } from '../views/consoleFormCompanyField.js';
import { ConsoleFormSaveQuestion } from '../views/consoleFormSaveQuestion.js';
import { UnitCompanyChangeHost } from '../views/UnitCompanyChangeHost.js';
import { Empty, EmptyTitle, EmptyDescription, Button, cn } from '@object-ui/components';
import { toast } from 'sonner';
import { useActionRunner, useGlobalUndo, notifyDataChanged, FilterScopeProvider, resolveApprovalLock, claimAnswerWarnings, toastRecordSave, type AnswerWarningClaim, type RecordSaveFeedback } from '@object-ui/react';
import { useRecordApprovals, openApprovalOf, recordClosedByLock } from '../hooks/useRecordApprovals.js';
import { useObjectTranslation, useObjectLabel, recordSaveMessage as buildRecordSaveMessage } from '@object-ui/i18n';
import type { AppAccessVerdict, ConnectionState } from '@object-ui/data-objectstack';
import { useAuth, useWorkspaceAdminStatus } from '@object-ui/auth';
import { useMetadata } from '../providers/MetadataProvider.js';
import { BUNDLE_MISS, useBundledReads } from '../providers/bundledReads.js';
import { useAdapter } from '../providers/AdapterProvider.js';
import { usePreviewDrafts } from '../preview/PreviewModeContext.js';
import { usePreviewFormDataSource } from '../utils/previewFormDataSource.js';
import { PreviewDraftEmptyState } from '../preview/PreviewDraftEmptyState.js';
import { ExpressionProvider } from '../providers/ExpressionProvider.js';
import { buildExpressionUser } from '../providers/expressionUser.js';
import { useTrackRouteAsRecent } from '../hooks/useTrackRouteAsRecent.js';
import { useHomePath } from '../hooks/useHomePath.js';
import { readItemPreferLocal, useReadItemsByName } from '../hooks/useObjectPresence.js';
import { useLauncherApps } from '../hooks/useLauncherApps.js';
import { useOpenedOnce } from '../hooks/useOpenedOnce.js';
import { recordFormFieldNames } from '../utils/recordFormFields.js';
import { resolveRecordFormTarget, resolveRecordFormModalLayout, resolveRecordFormChrome, resolveNavigateCreateUrl, resolveNavigateEditUrl, resolvePostCreateTarget, recordFormCreateValues, readRecordFormCreateValues, RECORD_FORM_CREATE_VALUES_STATE, readRecordFormFocus, RECORD_FORM_FOCUS_STATE, readRecordFormDuplicate, recordDuplicateState, type RecordFormOpenOptions } from '../utils/recordFormNavigation.js';
import { deriveRecordSurface, deriveRecordFlowSurface } from '@object-ui/plugin-view/core';
import { RecordDuplicateContext, useRecordDuplicateNotice, type OpenRecordDuplicate } from '../views/recordDuplicateHost.js';
import { isPhoneViewportNow, usePhoneViewport } from '../hooks/usePhoneViewport.js';
import { useDesktopHome } from '../hooks/useDesktopHome.js';
import { toastUndoFailure } from '../hooks/undoToast.js';
import { isWorkbenchApp } from './workbenchApp.js';
import { WORKBENCH_HOME_ROUTE } from './workbench/workbenchApp.js';
import { PhoneAppHome } from '../layout/PhoneAppHome.js';
import { servedObjectLabel, servedObjectPluralLabel } from '../hooks/servedObjectLabel.js';
import { RECORD_DRAWER_PARAM, RECORD_FORM_PARAM, RECORD_FORM_OBJECT_PARAM, RECORD_FORM_LINK_PARAM } from '../urlParams.js';
import { appAddressSegment, appIdentityKey, appRouteSegment, canonicalAppPathname, matchAppBySegment } from '../utils/appRoute.js';
import { resolveHref, type NavTemplateContext } from '@object-ui/layout';
import type { FormField, NavigationItem } from '@object-ui/types';

// Components (eagerly loaded — always needed)
import { ConsoleLayout } from '../layout/ConsoleLayout.js';
import { CONSOLE_FULL_HEIGHT } from '../layout/chromeBannerHost.js';
import { CommandPalette } from '../chrome/CommandPalette.js';
import { PageErrorBoundary } from '../chrome/PageErrorBoundary.js';
import { LoadingScreen } from '../chrome/LoadingScreen.js';
import { ConsoleBootShell, RouteMetadataSkeleton } from './ConsoleBootShell.js';
import { BackToHomeButton, NotFoundState } from '../components/NotFoundState.js';
import { RedirectWithRouteSkeleton, RedirectWithSplash } from '../chrome/RedirectWithSplash.js';
// `ObjectNotFoundState` from its own module, not through `ObjectView`: the
// object list is a lazy route element below, and a by-value import of its
// module here would hold the whole list (and the grid it draws) eager.
import { ObjectNotFoundState } from '../views/objectViewChrome.js';
import { KeyboardShortcutsDialog } from '../chrome/KeyboardShortcutsDialog.js';
import { OnboardingWalkthrough } from '../chrome/OnboardingWalkthrough.js';
import { RouteFader } from '../chrome/RouteFader.js';
import { useAskBeforeBack } from '../chrome/unsavedEdits.js';
import { AppNoAccessEmptyState } from './AppNoAccessEmptyState.js';
import { appNamesOnlyUnreadableObjects, appServesNoNavigation } from './appServesNoNavigation.js';
import { resolveDeclaredLandingRoute, type LandingVisibilityEvaluator } from './appDeclaredLanding.js';
import {
  useNavMemberGates,
  navEntriesShownToMember,
  navEntriesShownOncePendingReadsShow,
} from '../hooks/useNavMemberGates.js';
import { resolveSetupAppPath } from './ConsoleShell.js';
import { useSetupAliasApprovalsTarget } from './setupAliasApprovals.js';
import { APP_ROUTE_METADATA_READS, collectHostRoutes, hostRouteReadsNoObjects, metadataReadsForAppRoute, recordPageRouteRecord, routeReadsOwnObjects } from './appRouteMetadataReads.js';
import { RouteObjectReadFailed } from './RouteObjectReadFailed.js';
import { useRecordRouteFirstPaint } from '../views/recordPagePayload.js';
import { enterAppBundle, objectViewRouteObject, prefetchObjectViewRows, readAppObjectScope } from './appObjectScope.js';
import { keepEarlyBootAppBundle } from './earlyBootAppBundle.js';
import { preferLocal } from '../utils/preferLocal.js';
import {
  packagedActionsStudioPath,
  packagedAutomationStudioPath,
  setupMetadataRest,
  setupMetadataStudioPath,
} from '../views/studio-design/setupMetadataRedirect.js';
import { usePermissions } from '@object-ui/permissions';
import { resolveAffordance, type SchemaLike } from '@object-ui/core';
import { holdsSetupAccess } from '../views/setup/accessDirectoryRef.js';
import { AgentRunLinkHost } from '../views/agentRunLinkHost.js';
import { NO_RECORD_DRAWERS_OPENING, NO_RECORD_PAGE_DRAWERS_OPEN, RecordDrawerOpeningProvider, RecordPageDrawerOpenProvider, useRecordFormOpensOverDrawers, type RecordDrawersOpening, type RecordPageDrawersOpen } from '../views/recordDrawerStack.js';
import { skeletonKindForPath, skeletonKindForTarget } from './skeletonKindForPath.js';
import { landingAwareSkeletonKind } from './lastLandingKind.js';
import { declaredSelectorIds } from '../views/navUnknownName.js';

// Route-based code splitting — lazy-load less-frequently-used routes.
//
// objectui#12980 — every route element below is a `preloadableLazy`: its chunk
// import starts as soon as `AppContent` knows the route (`preloadAppRouteChunk`,
// in parallel with the route's metadata reads), not when the route element
// first renders. A plain `React.lazy` element first renders when the console
// chrome commits, so it suspends there even with the chunk cached, and its
// fallback is the boot splash: react-dom then holds that fallback for its
// reveal throttle (`FALLBACK_THROTTLE_MS`, 300 ms in react-dom 19.2) after the
// route's data was already in, about 0.28 s of splash on every console open,
// measured. A route element whose chunk has resolved by its first render
// renders the component itself and never suspends; one still in flight falls
// back to the lazy wrapper and its Suspense fallback, as before.
type RouteElementModule<P> = { default: ComponentType<P> };

interface PreloadableRouteElement<P> {
  (props: P): ReactNode;
  /** Starts the chunk import (once); a failed import may be started again. */
  preload: () => Promise<RouteElementModule<P>>;
}

function preloadableLazy<P extends object>(load: () => Promise<ComponentType<P>>): PreloadableRouteElement<P> {
  let resolved: ComponentType<P> | null = null;
  let pending: Promise<RouteElementModule<P>> | null = null;
  const preload = () => {
    if (!pending) {
      pending = load().then(
        (component) => {
          resolved = component;
          return { default: component };
        },
        (err: unknown) => {
          pending = null;
          throw err;
        },
      );
    }
    return pending;
  };
  const Lazy = lazy(preload);
  function RouteElement(props: P): ReactNode {
    // Chosen once per mount: switching an instance from the lazy wrapper to
    // the component would remount the route's whole subtree.
    const [Component] = useState<ComponentType<P>>(() => resolved ?? Lazy);
    return createElement(Component, props);
  }
  return Object.assign(RouteElement, { preload });
}

// Spelled `routeChunk.lazy(() => import('…'))` at every declaration below:
// `scripts/vite-declared-lazy-views.ts` reads AppContent's lazy route views by
// that text, and these are still exactly that (a dynamic import per view).
const routeChunk = { lazy: preloadableLazy };

const RecordDetailView = routeChunk.lazy(() => import('../views/RecordDetailView.js').then(m => m.RecordDetailView));
const DashboardView = routeChunk.lazy(() => import('../views/DashboardView.js').then(m => m.DashboardView));
const PageView = routeChunk.lazy(() => import('../views/PageView.js').then(m => m.PageView));
const ReportView = routeChunk.lazy(() => import('../views/ReportView.js').then(m => m.ReportView));
const AppReportIndexView = routeChunk.lazy(() => import('../views/AppReportIndexView.js').then(m => m.AppReportIndexView));
const ReportNewPage = routeChunk.lazy(() => import('../views/ReportNewPage.js').then(m => m.ReportNewPage));
const SearchResultsPage = routeChunk.lazy(() => import('../views/SearchResultsPage.js').then(m => m.SearchResultsPage));
// objectstack#36741 — the full-page inbox the sidebar's bell opens from 768 px up.
const InboxPage = routeChunk.lazy(() => import('../views/inbox/InboxPage.js').then(m => m.InboxPage));
const RecordFormPage = routeChunk.lazy(() => import('../views/RecordFormPage.js').then(m => m.RecordFormPage));
const ComponentNavView = routeChunk.lazy(() => import('../views/ComponentNavView.js').then(m => m.ComponentNavView));
const ObjectDataPage = routeChunk.lazy(() => import('../views/ObjectDataPage.js').then(m => m.ObjectDataPage));
// The object list (the default list and a saved list view): a route element
// like the rest, so a first load that opens a dashboard or a page does not
// download the list, its record pane and the grid they draw.
const ObjectView = routeChunk.lazy(() => import('../views/ObjectView.js').then(m => m.ObjectView));

// Metadata admin — mounted under /apps/:app/metadata for the datasource
// alone (objectstack ADR-0146 D1): every other type's URL there opens Studio's
// "All metadata" area (`SetupMetadataRoute`), so these rows are not preloaded
// in `APP_ROUTE_CHUNKS`: most arrivals render a redirect, not the page.
const MetadataResourceListPage = routeChunk.lazy(() => import('../views/metadata-admin/index.js').then(m => m.MetadataResourceListPage));
const MetadataResourceEditPage = routeChunk.lazy(() => import('../views/metadata-admin/index.js').then(m => m.MetadataResourceEditPage));
const MetadataResourceHistoryPage = routeChunk.lazy(() => import('../views/metadata-admin/index.js').then(m => m.MetadataResourceHistoryPage));

// App authoring pages — sourced from @object-ui/plugin-designer so
// third-party hosts can opt out by not registering these routes.
// objectstack#39375 — no `design/dashboard/:dashboardName` route: a dashboard
// is designed in place, under the app's design mode.
// objectstack#38149 — the console's wrapper saves the new app into a package the author picks or creates.
const CreateAppPage = routeChunk.lazy(() => import('./ConsoleCreateAppPage.js').then(m => m.ConsoleCreateAppPage));
const EditAppPage = routeChunk.lazy(() => import('@object-ui/plugin-designer').then(m => m.EditAppPage));

// Marketplace pages — first-class platform feature; mounted at `system/marketplace`
// under any active app so admins can browse + install from inside the runtime.
const MarketplacePage = routeChunk.lazy(() => import('./marketplace/MarketplacePage.js').then(m => m.MarketplacePage));
const MarketplacePackagePage = routeChunk.lazy(() => import('./marketplace/MarketplacePackagePage.js').then(m => m.MarketplacePackagePage));

/**
 * objectui#12980 — the lazy element each `AppContent` route path renders
 * (paths relative to `/apps/:appName`, as `appRouteMetadataReads.ts` spells
 * them). A path not listed renders an eagerly bundled element.
 */
const APP_ROUTE_CHUNKS: ReadonlyArray<{ path: string; chunk: { preload: () => Promise<unknown> } }> = [
  { path: ':objectName', chunk: ObjectView },
  { path: ':objectName/view/:viewId', chunk: ObjectView },
  { path: ':objectName/new', chunk: RecordFormPage },
  { path: ':objectName/data', chunk: ObjectDataPage },
  { path: ':objectName/record/:recordId', chunk: RecordDetailView },
  { path: ':objectName/record/:recordId/edit', chunk: RecordFormPage },
  { path: ':objectName/record/:recordId/page/:pageName', chunk: RecordDetailView },
  { path: 'dashboard/:dashboardName', chunk: DashboardView },
  { path: 'report/:reportName', chunk: ReportView },
  { path: 'reports', chunk: AppReportIndexView },
  { path: 'reports/new', chunk: ReportNewPage },
  { path: 'page/:pageName', chunk: PageView },
  { path: 'component/:ns/:name/*', chunk: ComponentNavView },
  { path: 'search', chunk: SearchResultsPage },
  { path: 'inbox', chunk: InboxPage },
  { path: 'inbox/:inboxTab', chunk: InboxPage },
  { path: 'create-app', chunk: CreateAppPage },
  { path: 'edit-app/:editAppName', chunk: EditAppPage },
  { path: 'system/marketplace', chunk: MarketplacePage },
  { path: 'system/marketplace/:packageId', chunk: MarketplacePackagePage },
];

/**
 * Starts the chunk import of the lazy element the route at `subPath` renders.
 * Matched the way `<Routes>` ranks paths, beside every eagerly rendered path
 * `AppContent` and the host declare, so a path that resolves to an eager
 * element (or to a host route) starts nothing.
 */
function preloadAppRouteChunk(subPath: string, hostPaths: readonly string[] = []): void {
  const routes = [
    ...APP_ROUTE_METADATA_READS.map(({ path }) => ({
      path,
      chunk: APP_ROUTE_CHUNKS.find((row) => row.path === path)?.chunk,
    })),
    ...hostPaths.map((path) => ({ path, chunk: undefined })),
  ];
  const matches = matchRoutes(routes, `/${subPath.replace(/^\/+/, '')}`);
  const chunk = matches?.[matches.length - 1].route.chunk;
  // A failed import rejects here as well as in the route's own render; the
  // render's error boundary is the one that reports it.
  if (chunk) void chunk.preload().catch(() => {});
}

/**
 * Runs `run` once the browser is idle (`requestIdleCallback`, or a short
 * timeout where it is missing), and answers the cancel.
 */
function whenIdle(run: () => void): () => void {
  const host = globalThis as typeof globalThis & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (handle: number) => void;
  };
  if (typeof host.requestIdleCallback === 'function') {
    const handle = host.requestIdleCallback(run, { timeout: 2000 });
    return () => host.cancelIdleCallback?.(handle);
  }
  const handle = setTimeout(run, 200);
  return () => clearTimeout(handle);
}

/**
 * The object-scoped route paths that name no record: the default list, a saved
 * list view, the bare data surface (objectstack#28988) and the create form
 * (objectstack#29102). Record-scoped paths (`:objectName/record/...`, the
 * `:objectName/:maybeRecordId` shorthand) are deliberately absent; see
 * `appSurfaceAwaitsVerdict`.
 */
const OBJECT_COLLECTION_ROUTE_PATHS: ReadonlySet<string> = new Set([
  ':objectName',
  ':objectName/view/:viewId',
  ':objectName/data',
  ':objectName/new',
]);

/**
 * Whether the route at `subPath` (the path below `/apps/:appName`) is one of
 * `OBJECT_COLLECTION_ROUTE_PATHS`. Matched the way `<Routes>` ranks paths,
 * beside every path `AppContent` and the host declare, so a static route or a
 * host route that shadows `:objectName` (`search`, `reports`, `system/...`) is
 * not one.
 */
function isObjectCollectionAppRoute(subPath: string, hostPaths: readonly string[] = []): boolean {
  const routes = [...APP_ROUTE_METADATA_READS.map(({ path }) => ({ path })), ...hostPaths.map((path) => ({ path }))];
  const matches = matchRoutes(routes, `/${subPath.replace(/^\/+/, '')}`);
  const path = matches?.[matches.length - 1].route.path;
  return path !== undefined && OBJECT_COLLECTION_ROUTE_PATHS.has(path);
}

interface AppContentProps {
  /**
   * Extra <Route> elements appended to the inner /apps/:appName/* router.
   * Hosts can use this to mount console-specific routes (e.g. /system, legacy
   * metadata editor) without forking AppContent.
   */
  extraRoutes?: ReactNode;
  /**
   * Extra <Route> elements rendered when there is no active app but the URL
   * matches a special path (create-app, system). Mirrors `extraRoutes` for
   * the no-app branch.
   */
  extraRoutesNoApp?: ReactNode;
}

/**
 * Bridges the global chat's "Review N change(s)" affordance (ADR-0033 Phase B)
 * to the metadata designer. The chat publishes a review target on `assistantBus`;
 * this navigator routes to the item's page in Studio's "All metadata" area with
 * `?review=1` (objectstack ADR-0146 D1: Setup carries no metadata editor),
 * where the designer reloads the pending draft and opens its review/diff. A
 * datasource, which stays in Setup, opens Setup's page the same way.
 */
function DraftReviewNavigator({ appName }: { appName: string | undefined }) {
  const { reviewSeq, reviewTarget } = useAssistant();
  const navigate = useNavigate();
  const lastSeq = useRef(reviewSeq);
  // objectstack#37565 — the environment directory is Setup's page only for whoever may open Setup.
  const setupAccess = holdsSetupAccess(usePermissions().systemPermissions);
  useEffect(() => {
    if (reviewSeq === lastSeq.current || !reviewTarget || !appName) return;
    lastSeq.current = reviewSeq;
    const { type, name } = reviewTarget;
    const item = `${encodeURIComponent(type)}/${encodeURIComponent(name)}`;
    navigate(setupMetadataStudioPath(item, 'review=1', '', setupAccess) ?? `/apps/${appName}/metadata/${item}?review=1`);
  }, [reviewSeq, reviewTarget, appName, navigate, setupAccess]);
  return null;
}

/**
 * The predicate-evaluation identity `ExpressionProvider` binds as
 * `current_user` / `ctx.user` / `os.user`.
 *
 * MOVED to `../providers/expressionUser.js` in objectui#6515 and re-exported
 * here so the published name is unchanged. It moved because `AppContent`
 * `lazy()`-loads `views/RecordFormPage.tsx`, which mounts an
 * `ExpressionProvider` of its own: importing the normaliser from THIS module
 * would put a static edge from that split chunk back into the module it was
 * split out of — the edge `scripts/check-eager-closure-budget.mjs` weighs — so
 * the view hand-rolled a narrower descriptor instead, and the `id` /
 * `isPlatformAdmin` it dropped made every predicate naming them FAULT and fail
 * OPEN. The new home is a leaf module beside the provider it feeds, which every
 * mount site can import without dragging a chunk along.
 *
 * This re-export is the back-compat half of that move; the doc comment that
 * explains the SHAPE lives with the function.
 */
export { buildExpressionUser };

/**
 * The console URL that renders a record on a NAMED record page
 * (objectui#12715): `/apps/APP/OBJECT/record/ID/page/PAGE`.
 *
 * The record route `:objectName/record/:recordId` shows a record on the page
 * its object's page assignment picks (the object's default record page). This
 * sibling names the page in the path instead, so a document that is not the
 * default (a print page, a delivery note) renders for the same record at a URL
 * a browser can load. It is a path segment, the way the record route already
 * spells its `/edit` sub-route, never a query: an optional query would let a
 * stray parameter change which document the default route draws, and `page` is
 * a page-scoped list parameter elsewhere. `RecordDetailView` renders the named
 * page only when it is a record page of OBJECT, and shows a not-found state for
 * any other name; it never falls back to the default page. The server's print
 * service binds to this spelling, so it is exported for the route test to pin.
 */
export const RECORD_NAMED_PAGE_ROUTE = ':objectName/record/:recordId/page/:pageName';

/** The `data` the console's expression scope binds: none, one object for every render (objectstack#37575). */
const NO_EXPRESSION_DATA: Record<string, unknown> = {};
export function AppContent({ extraRoutes, extraRoutesNoApp }: AppContentProps = {}) {
  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const { user, session, getAuthConfig, activeOrganization, isMembershipResolved } = useAuth();
  // objectstack#37575 — built once per signed-in user and active organization, not once per render:
  // `ExpressionProvider` rebuilds its evaluator whenever `user` or `data` is a
  // new object, and every navigation row, action and field predicate under it
  // re-evaluates against the new evaluator. On a list page's first load this
  // component re-renders about ten times as boot reads land.
  const expressionUser = useMemo(
    () => buildExpressionUser(user, session?.activeOrganizationId),
    [user, session?.activeOrganizationId],
  );
  // objectui#4473 — read at the top (hooks are unconditional); consumed by the
  // no-app guard far below, where the comment explains what it decides.
  const { isAdmin: isWorkspaceAdmin, isResolved: isWorkspaceAdminResolved } = useWorkspaceAdminStatus();
  const dataSource = useAdapter();

  // Deployment-level feature flags from `/api/v1/auth/config`. Used by
  // CEL predicates on metadata actions (e.g. `sys_organization`'s
  // create button is hidden when `multiOrgEnabled === false`). We keep
  // it empty until the fetch resolves so predicates default to "visible"
  // and we don't briefly hide UI on slow networks.
  const [features, setFeatures] = useState<Record<string, any>>({});
  // objectstack#35981 — whether that answer (or its failure) is in. The
  // readiness gate below holds the chrome on it: the chrome's navigation
  // gates bind `features`, and a navigation predicate that names a flag not
  // bound yet FAULTS and withholds its entry (objectui#12700), so a chrome
  // mounted before the answer would hide a flag-gated entry and then draw it.
  // Until the chrome stopped waiting for the route's own reads, that answer
  // was in first only by timing.
  const [featuresSettled, setFeaturesSettled] = useState(false);
  useEffect(() => {
    let cancelled = false;
    if (typeof getAuthConfig !== 'function') {
      setFeaturesSettled(true);
      return;
    }
    getAuthConfig()
      .then((cfg) => {
        if (cancelled) return;
        setFeatures((cfg?.features as Record<string, any>) ?? {});
        setFeaturesSettled(true);
      })
      .catch(() => {
        /* leave empty — predicates default to visible */
        if (!cancelled) setFeaturesSettled(true);
      });
    return () => {
      cancelled = true;
    };
  }, [getAuthConfig]);

  const navigate = useNavigate();
  const location = useLocation();
  const { appName } = useParams();
  // ⛔ `objects` is not destructured here: reading it loads the whole registry
  // (objectui#12811). It is read below only on a route that needs all of it.
  const metadata = useMetadata();
  const { apps, loading: metadataLoading, ensureType, getTypeStatus, error: metadataError, refresh: refreshMetadata, readObjectScope, readRecordPages } = metadata;
  // objectstack#28645 — what the app bundle answers in render (null outside a
  // `MetadataProvider`): the page a page route opens is read there first.
  const bundledReads = useBundledReads();
  // objectstack#29416 — a page the bundle does not hold is asked by name.
  const readItemsByName = useReadItemsByName(metadata);
  // objectui#7373 — where this file's two "you cannot be here" exits land. Both
  // sit BELOW the readiness gate further down (`metadataLoading` &c), so the
  // list they resolve against has settled; an app list that failed to load is
  // `[]`, which resolves to the launcher — the unchanged status quo, never a
  // worse answer than the literal it replaced.
  const homePath = useHomePath();
  const previewDrafts = usePreviewDrafts();
  // objectstack#34807 — the global New/Edit modal reads its object definition
  // through the draft overlay under preview (a field only the draft declares is
  // drawn disabled and left out of every write); outside preview this is
  // `dataSource` itself.
  const formDataSource = usePreviewFormDataSource(dataSource);
  const { t, language } = useObjectTranslation();
  const { objectLabel, objectPluralLabel, fieldLabel } = useObjectLabel();


  // Hidden apps (`App.hidden`) are excluded from app-listing surfaces
  // (sidebar switcher, home grid, app switcher). The active app for the
  // current route is still looked up across ALL apps so /apps/account
  // resolves correctly; only the fallback (no appName → first app)
  // skips hidden apps to avoid landing the user on a personal-settings
  // app by default.
  //
  // ⛔ `hidden` only — never `_unpublished` (objectstack#6955 / objectstack-ai/objectstack#4829 A1). The
  // publish gate is enforced server-side; duplicating it here would strand a
  // builder on their own unpublished app.
  //
  // objectstack#26838 — and, like Home's tiles and the switcher, never on an
  // app the user's permission sets hide (`tabPermissions: hidden`, the
  // `/me/apps` answer); the route lookup below still finds such an app.
  const { apps: launcherApps } = useLauncherApps(apps);
  // ADR-0048 (A) — the route segment is the package id; resolve by it,
  // falling back to the app name (legacy/alias URL).
  // Built-in pseudo-routes under /apps/* that are NOT metadata apps (create-app,
  // system/*, metadata/*, setup). They must keep working — and may fall back to
  // a default app — regardless of whether the segment resolves to an app.
  // #3638 — `system` / `metadata` are matched as whole path SEGMENTS, not as
  // substrings. `pathname.includes('/system')` was also true for any segment
  // that merely STARTS with `system` (`system_log`, `system_setting`,
  // `systems`), and likewise for `metadata` (`metadata_import`, …). That made
  // `isSpecialRoute` true for an ordinary `/apps/:app/:objectName` URL whose
  // object name happened to start that way — which suppressed
  // `requestedAppMissing` below and let a MISTYPED app name silently render a
  // DIFFERENT app (the exact failure the comment on the fallback describes).
  // Every real pseudo-route spells them as full segments — `system/marketplace`,
  // `system/metadata/:type`, `metadata/:type`, `component/metadata/resource` —
  // so the segment test keeps all of them true (pinned in
  // `__tests__/AppContent.pseudoRouteSegments.test.tsx`).
  const pathSegments = location.pathname.split('/');
  const isCreateAppRoute = location.pathname.endsWith('/create-app');
  const isSystemRoute = pathSegments.includes('system');
  const isMetadataRoute = pathSegments.includes('metadata');
  const isSetupRoute =
    location.pathname === '/apps/setup' || location.pathname.startsWith('/apps/setup/');
  const isSpecialRoute = isCreateAppRoute || isSystemRoute || isMetadataRoute || isSetupRoute;

  const matchedApp = matchAppBySegment(apps, appName);
  const activeApp =
    matchedApp ||
    // Fall back to a default/first app only when NO specific app was requested
    // (bare /apps, the default redirect) OR for a built-in pseudo-route above.
    // A normal unmatched appName must NOT silently render a DIFFERENT app — the
    // readiness guard below shows loading / not-available instead. (Fixes "the
    // preview / nav renders the WRONG app right after building a new one".)
    ((!appName || isSpecialRoute)
      ? (launcherApps.find((a: any) => a.isDefault === true) || launcherApps[0])
      : undefined);

  // ADR-0048 (A) — the segment every `/apps/…` path this component builds is
  // keyed on: the matched app's one address (`appAddressSegment` — its package
  // id), else the URL's own, else the resolved app's route segment. Never
  // `activeApp.name` raw: on a package-id route that is a second address for
  // the same app, and the recent-items tracker below matches it against the URL
  // (objectui#11818).
  const appSegment = appAddressSegment(apps, matchedApp) ?? appName ?? appRouteSegment(activeApp);
  // objectstack#43614 — the key the shell knows the open app by: its name, or
  // its address where another package's app has the same name.
  const activeAppKey = appIdentityKey(apps, activeApp);

  // objectstack#27627 — entering an app loads its metadata bundle, and
  // re-entering it revalidates the one held (`loadAppBundle`): from then on the
  // by-name metadata reads of everything the app reaches are answered from it.
  // Only the app the URL names: a pseudo-route's fallback app is not entered.
  // A host adapter without the bundle keeps every by-name read.
  const bundleAppName: string | undefined = typeof matchedApp?.name === 'string' ? matchedApp.name : undefined;
  // objectstack#28645 — the console root entered it first (`enterAppBundle`).
  useEffect(() => {
    enterAppBundle(dataSource, bundleAppName);
  }, [dataSource, bundleAppName]);
  // objectstack#41786 — the next full load's parse-time bundle read asks under
  // this name, not the URL's package id, so the console adopts it.
  useEffect(() => {
    keepEarlyBootAppBundle(appName, bundleAppName);
  }, [appName, bundleAppName]);

  // objectstack-ai/objectstack#26183 — a URL that reached the app through its
  // NAME alias moves to the app's one address, path, search, hash and history
  // state kept. The alias still opens (old bookmarks and shared links keep
  // working), but a page left on it built every link on the alias while the
  // sidebar built on the package id: one app, two address families. `replace`,
  // so Back never returns to the alias. An effect rather than a `<Navigate>`
  // return, so a layout already on screen is not unmounted for the swap.
  const canonicalPathname = canonicalAppPathname(apps, appName, location.pathname);
  // objectstack#35505 — the inbox under the `setup` alias names no source app:
  // it moves to the reader's approvals host below instead of onto Setup's
  // address (`setupAliasApprovals.ts`).
  const setupAliasApprovalsTarget = useSetupAliasApprovalsTarget();
  // objectstack#40661 — at the app root the move and the landing are ONE
  // redirect, made by `AppRootLanding` (`canonicalRoot`): this effect moving the
  // root while the landing then redirected from it was two `replace`s, and the
  // second ran from a location the browser had already left.
  const canonicalMovePending = !!canonicalPathname && setupAliasApprovalsTarget === undefined;
  const canonicalRoot =
    canonicalMovePending && location.pathname.split('/').filter(Boolean).length === 2 ? canonicalPathname : null;
  useEffect(() => {
    if (!canonicalMovePending || canonicalRoot) return;
    navigate(`${canonicalPathname}${location.search}${location.hash}`, {
      replace: true,
      state: location.state,
    });
  }, [canonicalMovePending, canonicalRoot, canonicalPathname, location.search, location.hash, location.state, navigate]);

  // objectui#12809 — the lazy metadata buckets the CURRENT route reads at
  // render (`appRouteMetadataReads.ts` declares them per route). This used to
  // be a preload of all four (`object`, `dashboard`, `report`, `page`) that held
  // the splash on every route; now the splash holds only for the current
  // route's, and a later navigation onto a route whose buckets have not landed
  // shows a skeleton in the route slot (below) instead of an empty list or a
  // "not found". The record-form overlay (`?form=`) edits a record of an object,
  // so it reads `object` on any route.
  // objectstack#42692 — a host route declares its reads on the route itself.
  const hostRoutes = useMemo(() => collectHostRoutes(extraRoutes, extraRoutesNoApp), [extraRoutes, extraRoutesNoApp]);
  const hostRoutePaths = useMemo(() => hostRoutes.map(({ path }) => path), [hostRoutes]);
  const appSubPath = location.pathname.split('/').filter(Boolean).slice(2).join('/');
  const routeReads = metadataReadsForAppRoute(appSubPath, hostRoutes);
  // objectui#12980 — the route's element chunk loads beside its metadata reads,
  // so it is in hand when the splash gate below passes (see `preloadableLazy`).
  useEffect(() => {
    preloadAppRouteChunk(appSubPath, hostRoutePaths);
  }, [appSubPath, hostRoutePaths]);
  // objectstack#42428 — a list opens records: the record route's chunk loads
  // while the list's route is idle, so the first record opened from it does
  // not wait for that chunk after the click.
  const onObjectCollection = isObjectCollectionAppRoute(appSubPath, hostRoutePaths);
  useEffect(() => {
    if (!onObjectCollection) return;
    return whenIdle(() => {
      void RecordDetailView.preload().catch(() => {});
    });
  }, [onObjectCollection]);

  // objectui#12811 — which objects this route and the chrome around it read:
  // the app's object scope on the routes `appObjectScope.ts` names, inside an
  // app whose served item carries its package; the whole registry everywhere
  // else, as before (that module says why). A page route reads the objects
  // its page binds (objectui#12980), resolved as `PageView` resolves the page,
  // and a record route those of its declared record page (objectui#13046),
  // on the desktop only: on a phone the view draws the standard page, whose
  // related lists read every object that points at the record's
  // (objectstack#36150), so the scope follows the width as the view does.
  const phoneViewport = usePhoneViewport();
  // objectstack#42692 — on a host route that reads no objects, and on the inbox,
  // whose embedded record reads its own, only the shell reads some here: the
  // scope of the app's root (`''`).
  const shellReadsOnly = hostRouteReadsNoObjects(appSubPath, hostRoutes) || routeReadsOwnObjects(appSubPath, hostRoutePaths);
  const {
    candidate: scopeCandidate,
    scope: objectScope,
    ready: objectScopeReady,
    failedNames: routeObjectReadsFailed,
    failedAnswer: routeObjectReadAnswer,
    routeObjectRefusal,
    routeObject,
  } = readAppObjectScope(
    readObjectScope,
    activeApp,
    shellReadsOnly ? '' : appSubPath,
    // objectstack#44390 — the route's scope is the same with a record form
    // open over it as without one.
    withoutRecordFormParams(location.search),
    hostRoutePaths,
    (pageName) => {
      // objectstack#28645 — the bundle's page when it holds this package's;
      // objectstack#29416 — else the page by name, prefer-local, and the
      // `/meta/page` list only when the by-name answer cannot be the pick.
      const bundled = bundledReads?.item('page', pageName, (activeApp as any)?._packageId);
      if (bundled?.state === 'hit') return { page: bundled.value, settled: true };
      if (bundled?.state === 'pending') return { page: undefined, settled: false };
      const { item, settled } = readItemPreferLocal(
        readItemsByName,
        'page',
        pageName,
        (activeApp as any)?._packageId,
        () => metadata.pages,
        getTypeStatus?.('page'),
      );
      return { page: item, settled };
    },
    // objectui#13046 — a record route reads the objects its declared record
    // page binds, picked from the object's pages as `RecordDetailView` picks
    // it: `readRecordPages` where the provider offers it (objectstack#42128),
    // else the page list.
    (objectName) => {
      if (readRecordPages) return readRecordPages(objectName);
      const status = getTypeStatus?.('page');
      return {
        pages: Array.isArray(metadata.pages) ? (metadata.pages as unknown[]) : [],
        settled: status === undefined || status === 'ready' || status === 'error',
      };
    },
    // objectstack#28784 — a dashboard route reads the objects its widgets
    // require: the bundle's dashboard when it holds this package's; the
    // `/meta/dashboard` list, prefer-local, for one it does not hold.
    (dashboardName) => {
      const bundled = bundledReads?.item('dashboard', dashboardName, (activeApp as any)?._packageId);
      if (bundled?.state === 'hit') return { dashboard: bundled.value, settled: true };
      if (bundled?.state === 'pending') return { dashboard: undefined, settled: false };
      const status = getTypeStatus?.('dashboard');
      return {
        dashboard: preferLocal(metadata.dashboards as any[], dashboardName, (activeApp as any)?._packageId),
        settled: status === undefined || status === 'ready' || status === 'error',
      };
    },
    // objectstack#29552 — a record route with no declared record page, in an
    // app with no package: the objects that point at the record's object,
    // from the app bundle, when it can say.
    (objectName) => {
      const appName = typeof activeApp?.name === 'string' ? activeApp.name : undefined;
      return bundledReads && appName ? bundledReads.objectsReferencing(appName, objectName) : BUNDLE_MISS;
    },
    phoneViewport,
  );
  // Until the app list has loaded, a scope candidate does not know its package
  // yet, and reads nothing (the splash is up). With no app at all, a host route
  // that reads no objects has none to read either (objectstack#42692).
  const readsWholeRegistry = !scopeCandidate || (!metadataLoading && !objectScope && !shellReadsOnly);
  // objectstack#27626 — a record drawer (`?recordId=`) over a scoped route
  // reads the whole registry for its related lists, BESIDE the route's scope:
  // the route slot never waits on it, and once it has landed it joins the
  // scope, whose own documents keep their identity. The list under the drawer
  // reads the same object definition before, during and after it, so opening
  // or closing a record re-reads none of its rows (the skeleton this used to
  // show remounted the list on every first open).
  // objectstack#33112 — and so does a drawer open over a record page, whose
  // levels live in its component state rather than the URL: they report here.
  const [recordPageDrawersOpen, setRecordPageDrawersOpen] = useState<RecordPageDrawersOpen>(NO_RECORD_PAGE_DRAWERS_OPEN);
  // objectstack#44390 — and so does the record form (`?form=`), on every
  // route. It waits for its own object's definition alone (`formObjectDef`,
  // below): a form of an object the scope holds opens at once, one of an
  // object outside it once the registry has brought that object.
  const overlayReadsRegistry =
    searchParamsHasRecordForm(location.search) ||
    (!!objectScope && (searchParamsHasRecordDrawer(location.search) || recordPageDrawersOpen.size > 0));
  const overlayRegistrySettled = useLazyMetadataSettled(overlayReadsRegistry ? 'object' : '', ensureType, getTypeStatus);
  const scopeObjects: any[] | undefined = objectScope?.objects;
  const registryObjects: any[] | undefined = overlayReadsRegistry && overlayRegistrySettled ? metadata.objects : undefined;
  const scopeWithRegistry = useMemo(
    () => (scopeObjects && registryObjects ? joinRegistryToScope(scopeObjects, registryObjects) : undefined),
    [scopeObjects, registryObjects],
  );
  const allObjects: any[] = objectScope
    ? scopeWithRegistry ?? objectScope.objects
    : readsWholeRegistry ? metadata.objects : NO_OBJECTS;
  // objectstack#28645 — a page route reads its page bundle-first (`PageView`,
  // the page scope above), so it does not wait for the `/meta/page` list: a
  // page outside the bundle is read from the list by those readers, which
  // wait for it themselves. objectstack#28784 — a dashboard route reads its
  // dashboard the same way (`DashboardView`, the dashboard scope above).
  const pageRouteReadsBundle = !!bundledReads && /^page\/[^/]+$/.test(appSubPath);
  const dashboardRouteReadsBundle = !!bundledReads && /^dashboard\/[^/]+$/.test(appSubPath);
  // objectstack#42128 — a record route reads its object's pages
  // (`readRecordPages`: the app bundle's for an object it holds, else the
  // page list), and waits for that read rather than for the `page` bucket.
  const recordRoute = recordPageRouteRecord(appSubPath, hostRoutePaths);
  const recordPagesSettled = recordRoute && readRecordPages ? readRecordPages(recordRoute.objectName).settled : undefined;
  const routeReadsKey = routeReads
    .filter(
      (type) =>
        (type !== 'object' || readsWholeRegistry) &&
        !(type === 'page' && (pageRouteReadsBundle || recordPagesSettled !== undefined)) &&
        !(type === 'dashboard' && dashboardRouteReadsBundle),
    )
    .join(',');
  const bucketsSettled = useLazyMetadataSettled(routeReadsKey, ensureType, getTypeStatus);
  // objectstack#39926 — the reads above decide WHETHER the slot waits; what
  // it draws while it waits comes from the URL alone. objectstack#39928 — the
  // app root's URL names no entry, so from 768 px up (where the root lands on
  // one) it draws the kind the last landing drew; a phone's root is its menu.
  const urlSkeletonKind = skeletonKindForPath(appSubPath, location.search);
  const routeSkeletonKind = phoneViewport ? urlSkeletonKind : landingAwareSkeletonKind(urlSkeletonKind);
  const routeReadsSettled = bucketsSettled && (!objectScope || objectScopeReady) && recordPagesSettled !== false;
  // objectstack#35535 — an object's list reads its saved views when
  // `ObjectView` mounts, which waits for the list's lazy modules. Its read
  // starts here instead, in the commit where the route can render: the scope
  // has settled with its views in hand (the app bundle, or the `/meta/view`
  // list it waited for), so the read joins that and asks nothing new, and the
  // route's object is one `ObjectView` draws. Only on an app the URL names, and
  // outside a draft preview, whose list read is another request.
  const viewReadObject = objectViewRouteObject(appSubPath, hostRoutePaths);
  const viewReadReady =
    !!viewReadObject && routeReadsSettled && allObjects.some((o) => o?.name === viewReadObject);
  useEffect(() => {
    if (!viewReadObject || !viewReadReady || !bundleAppName || previewDrafts) return;
    prefetchObjectViewRows(dataSource, viewReadObject);
  }, [dataSource, viewReadObject, viewReadReady, bundleAppName, previewDrafts]);
  // objectstack#35981 — set once this page load's first route has drawn. Until
  // then the route slot's skeleton is the boot wait (`RouteMetadataSkeleton`'s
  // `boot`), so what waits for the first paint past the splash still waits for
  // the route (objectui#12980), while the chrome is already on screen.
  const firstRouteDrawn = useRef(false);

  // A normal app was requested but isn't present in the loaded metadata — the
  // post-publish readiness lag, or a genuinely-missing app. Applies in BOTH
  // preview and published mode (preview already guarded this; published used to
  // fall through to the wrong-app fallback above — the bug). Pseudo-routes are
  // excluded so they keep their default-app fallback.
  const requestedAppMissing = !!appName && !matchedApp && !isSpecialRoute;

  // objectui#12706 — the pseudo-routes above skip `requestedAppMissing`, so
  // until this the access verdict was never asked for them: a session the Setup
  // app refuses (no `setup.access`; the server leaves Setup out of its list)
  // opened `/apps/setup` and got the DEFAULT app's landing under that app's
  // chrome, and `/apps/setup/metadata/...` drew Setup's item pages (the
  // permission-set and position editors) the same way.
  //
  // Two of them now wait on the verdict for the app the URL names (the same
  // probe as `requestedAppMissing` below) and draw the access-denied screen on
  // `denied`: the metadata-admin routes (`metadata/...`, with the legacy
  // spellings that redirect onto them) and Setup's root, the app's own landing.
  // Every other verdict keeps the pseudo-route rendering above, so an app that
  // does not exist, a server that does not answer and an adapter without the
  // probe change nothing.
  //
  // ⛔ Not the rest of the Setup subtree. `/system/*` links forward onto
  // `/apps/setup/system/*` (`SystemRedirect`, `ConsoleShell.tsx`). The server's
  // approval links (`/system/approvals?request=`) among them move on from there
  // to the reader's own app (`setupAliasApprovals.ts`, objectstack#35505), but
  // an older record link may still name `/apps/setup/OBJECT/record/ID`, so
  // whether those wait on Setup's verdict is a product decision, left open on
  // objectui#12706.
  //
  // objectstack#27507 — two more wait on it: the settings pages
  // (`system/settings`, `system/settings/:namespace`, the console host's) and
  // the marketplace (`system/marketplace[/:packageId]`, this file's). Without
  // the verdict a member opening them got the default app's chrome around the
  // page's own reading of the server's refusal: an empty settings hub ("No
  // settings registered"), the raw capability error on a settings page, the
  // marketplace's admin-only notice. Each now reads as the app root does; the
  // pages' inner states stay for a caller the app lets in.
  //
  // objectstack#28988 — and the object LIST routes under the `setup` alias
  // (`/apps/setup/OBJECT`, `…/view/ID`, `…/data`; the legacy
  // `/apps/setup/system/users` forwards onto one). The `/apps/setup` subtree is
  // a pseudo-route, so a member got the default app's chrome around the list
  // while the canonical `/apps/com.objectstack.setup/OBJECT`, an ordinary
  // unmatched app, already drew the refusal. The record routes the approvals
  // inbox links to stay outside this gate, as above; the list paths are
  // matched by route rank (`isObjectCollectionAppRoute`), so they never reach
  // one.
  //
  // objectstack#29102 — and the create form beside them (`/apps/setup/OBJECT/
  // new`), which a member reached the same way. It names no record, so no
  // inbox link lands on it.
  //
  // objectstack#47411 — and Setup's own dashboards, pages, reports and
  // component pages (`dashboard/NAME`, `page/NAME`, `report/NAME`,
  // `component/NS/NAME`): each is a menu entry of the Setup app and names no
  // record, so a member the app refuses gets the refusal there too.
  const isSetupRootRoute = location.pathname === '/apps/setup' || location.pathname === '/apps/setup/';
  const [appSubRoot, appSubPage] = appSubPath.split('/');
  const isSettingsOrMarketplaceRoute =
    appSubRoot === 'system' && (appSubPage === 'settings' || appSubPage === 'marketplace');
  const isSetupObjectCollectionRoute = isSetupRoute && isObjectCollectionAppRoute(appSubPath, hostRoutePaths);
  const isSetupMenuPageRoute = isSetupRoute && ['dashboard', 'page', 'report', 'component'].includes(appSubRoot);
  const appSurfaceAwaitsVerdict =
    !!appName &&
    !matchedApp &&
    (isMetadataRoute ||
      isSetupRootRoute ||
      isSettingsOrMarketplaceRoute ||
      isSetupObjectCollectionRoute ||
      isSetupMenuPageRoute);

  // Post-publish readiness: when a requested app isn't in the loaded metadata,
  // re-check ONCE (the registry can lag a beat behind a publish) before
  // concluding it's absent — so a just-built app resolves on its own instead
  // of flashing "not available", while we still never render a foreign app.
  //
  // objectui#4522 — the run is stored WITH the app it ran for and read back
  // only for that app. Held loose from a name, it was a flag for "a re-check
  // HAS run", reset on exactly one condition: `requestedAppMissing` going
  // false. Two missing apps in a row never satisfy that — `requestedAppMissing`
  // is true before the transition and true after it — so the state rode across
  // as 'done' and the SECOND app got no re-check at all. An app reached second
  // in one mount (launcher, then a typo'd URL, then the real freshly-published
  // app; or two attempts while a build lands) was shown "not available" with no
  // refresh behind it. Same keying as `accessProbe` below, deliberately: one
  // pattern in this file, not two.
  const [missingRecheckRun, setMissingRecheckRun] =
    useState<{ app: string; phase: 'checking' | 'done' } | null>(null);
  const missingRecheck: 'idle' | 'checking' | 'done' =
    missingRecheckRun && missingRecheckRun.app === appName ? missingRecheckRun.phase : 'idle';
  useEffect(() => {
    if (!requestedAppMissing) {
      // ⛔ The `if` is load-bearing — do not "simplify" it into an
      // unconditional `setMissingRecheckRun(null)` (or the functional form
      // `run => run === null ? run : null`, which reads as if React's bailout
      // covers it). `refreshMetadata` is a dep of this effect and its identity
      // comes from the HOST's metadata context: the shipped `MetadataProvider`
      // memoizes it, but a host — or a test — that hands back a fresh function
      // each render makes this effect run after every render. With no state
      // update in the body that is a no-op; with one, it is an infinite render
      // loop, and the surface it starves is the LAZY route inside
      // `ConsoleLayout`, which then never mounts. Measured while landing
      // objectui#4522: 4250 un-acted updates in one second and a permanently
      // empty content area on `/apps/setup/system/record/workgroups`, pinned
      // now by `apps/console/src/__tests__/AppContent.systemHubRoutes.test.tsx`
      // and by the resolved-app case in this state's own test file.
      if (missingRecheckRun !== null) setMissingRecheckRun(null);
      return;
    }
    if (missingRecheck === 'idle' && !metadataLoading && !previewDrafts && appName) {
      const rechecked = appName;
      setMissingRecheckRun({ app: rechecked, phase: 'checking' });
      // Settled BY NAME rather than by the `cancelled` flag the probe below
      // uses: this effect re-runs on its own state change, so a cleanup-based
      // cancel would fire on the way out of 'checking' and strand the check
      // there forever. A refresh landing late for a previous app leaves the
      // current app's run untouched.
      Promise.resolve(refreshMetadata()).finally(() =>
        setMissingRecheckRun(run => (run?.app === rechecked ? { app: rechecked, phase: 'done' } : run)),
      );
    }
  }, [requestedAppMissing, metadataLoading, previewDrafts, missingRecheck, missingRecheckRun, appName, refreshMetadata]);

  // objectui#4252 — WHY the app is missing, once the re-check above has settled
  // and it still is. The list this reads is the generic metadata list route
  // `GET /api/v1/meta/:type`, requested with the SINGULAR type segment `app`
  // (`MetadataProvider` → `client.meta.getItems('app')`), and the server filters
  // it per session (`filterAppForUser`, `packages/rest/src/rest-server.ts`), so
  // a withheld app and a nonexistent one are byte-identical in the list: both
  // absent. Everything this component can read
  // from the list has therefore already been read, and the remaining question
  // has to be asked of the BY-NAME route, which answers it explicitly since
  // objectstack#8013 (403 `PERMISSION_DENIED` for exists-but-unauthorized; 404
  // for every kind of absence). The maintainer ruling put the answer there
  // rather than as a flag in the list, so nothing below re-reads the list.
  //
  // Every verdict here is a MEASURED one, and the screen says only what was
  // measured — never what it guesses. objectui#4252 applied that rule to
  // `denied`; objectui#9262 applied the same rule to the rest of this screen's
  // population, which was seven further causes wearing one sentence about
  // publishing. `not_found` and `unreachable` are separate answers the
  // transport had always given and the probe used to fold into one `unknown`
  // (see `AppAccessVerdict`), so the branches below un-fold a collapse rather
  // than ask anything new — the enumeration surface the 2026-08-12 ruling
  // guarded is untouched, and the control plane still answers the same way for
  // every app the caller may not see.
  //
  // `unknown` now means only "nothing was asked": a host injected a DataSource
  // that cannot answer this (AGENTS #1). Guessing a cause for it would be the
  // same defect mirrored, so it keeps the screen that asserts nothing.
  // The verdict is stored WITH the app it describes, and read back only for
  // that app. Two missing apps in a row keep `requestedAppMissing` true the
  // whole way across, so nothing in this branch is reset by the transition — a
  // verdict held loose from its name would ride into the next URL and answer
  // for an app it never probed, telling a user their typo is a permission
  // problem. (`missingRecheck` above had the same shape and the same defect —
  // costing one skipped refresh rather than a wrong screen, which is why it was
  // filed separately; objectui#4522 keyed it the same way.)
  const [accessProbe, setAccessProbe] = useState<{ app: string; verdict: AppAccessVerdict } | null>(null);
  // A missing app is asked once its re-check has settled; an app surface under
  // a pseudo-route (objectui#12706, above) once the list has loaded, since a
  // list still loading has matched nothing yet.
  const verdictWanted =
    (requestedAppMissing && missingRecheck === 'done') || (appSurfaceAwaitsVerdict && !metadataLoading);
  useEffect(() => {
    if (!verdictWanted || previewDrafts || !appName) {
      // Cleared on the way out too, so the Retry button below (which returns
      // `missingRecheck` to 'idle') re-asks instead of replaying an answer.
      setAccessProbe(p => (p === null ? p : null));
      return;
    }
    if (accessProbe?.app === appName) return;
    const probe = dataSource?.probeAppAccess;
    if (typeof probe !== 'function') {
      // AGENTS #1 — the console is protocol-agnostic: a host may inject a
      // DataSource that cannot answer this. `unknown` is exactly that: the
      // question was never put, so the screen asserts nothing (objectui#9262).
      setAccessProbe({ app: appName, verdict: 'unknown' });
      return;
    }
    let cancelled = false;
    const probed = appName;
    void Promise.resolve(probe.call(dataSource, probed))
      .then(verdict => { if (!cancelled) setAccessProbe({ app: probed, verdict }); })
      // A probe that REJECTS has failed — `probeAppAccess` itself never throws,
      // so reaching here means a host implementation did. That is the absence
      // of an answer, not the absence of an app: `unreachable`, never `unknown`
      // (which now means nothing was asked at all) — objectui#9262.
      .catch(() => { if (!cancelled) setAccessProbe({ app: probed, verdict: 'unreachable' }); });
    return () => { cancelled = true; };
  }, [verdictWanted, previewDrafts, appName, accessProbe, dataSource]);
  // Never the previous app's answer: while a probe for a newly-requested app is
  // in flight, this is null and the branch below waits rather than rendering the
  // one it already has.
  const accessVerdict: AppAccessVerdict | null =
    accessProbe && accessProbe.app === appName ? accessProbe.verdict : null;

  useEffect(() => {
    if (!activeApp?.name) return;
    // ADR-0048 — build against the URL's own segment (`appSegment`, which may be
    // the package id) so the match works and the redirect keeps the same segment;
    // `activeApp.name` would flip a `/apps/<packageId>/…` URL to the name form.
    const packageMetadataPath = `/apps/${appSegment}/metadata/package`;
    if (
      location.pathname === packageMetadataPath ||
      location.pathname.startsWith(`${packageMetadataPath}/`)
    ) {
      navigate(`/apps/${appSegment}/component/developer/packages`, { replace: true });
    }
  }, [activeApp?.name, appSegment, location.pathname, navigate]);

  // objectstack-ai/objectstack#2604 — the create/edit overlay is URL-driven (`?form=new` / `?form=<id>`),
  // not component state: the record form is a TASK overlay over the origin
  // route, and putting its open-state in the URL makes browser Back close the
  // overlay (returning to the intact origin) instead of abandoning the route
  // with the overlay marooned on top. Same pattern as the detail drawer's
  // `?recordId=…` (useUrlOverlay / ADR-0054 C3). Open pushes a history entry;
  // every close strips the param with `replace` so no stale reopen-entry stays
  // ahead in history.
  const [searchParams, setSearchParams] = useSearchParams();
  const recordFormParam = searchParams.get(RECORD_FORM_PARAM);
  // objectstack-ai/objectstack#2604 D3 — child-task extension of the record-form URL contract:
  // `formObject` names the object the form edits when it is NOT the route's
  // object (a subtable child opened over its parent's detail); `formLink`
  // ("field:id") pre-links the parent on create. Keeping the whole task in
  // the URL means Back closes the overlay and a refresh reopens it still
  // correctly parent-linked — no transient component state to lose.
  const formObjectParam = searchParams.get(RECORD_FORM_OBJECT_PARAM);
  // objectstack#37246 — `formLink` repeats: the parent pair first, then the
  // values it seeds beside it (the relationship lookup's `dependsOn` fields).
  // Keyed on the pairs' JSON text, a primitive, so the values keep their identity
  // while the URL does (AGENTS.md #10).
  const formLinkKey = JSON.stringify(searchParams.getAll(RECORD_FORM_LINK_PARAM));
  const editingRecord = useMemo(
    () => (recordFormParam && recordFormParam !== 'new' ? { id: recordFormParam } : null),
    [recordFormParam],
  );
  const formLinkValues = useMemo(() => {
    const values: Record<string, string> = {};
    for (const pair of JSON.parse(formLinkKey) as string[]) {
      const i = pair.indexOf(':');
      const field = pair.slice(0, i);
      if (i <= 0 || field in values) continue;
      values[field] = pair.slice(i + 1);
    }
    return Object.keys(values).length > 0 ? values : undefined;
  }, [formLinkKey]);
  const [refreshKey, setRefreshKey] = useState(0);

  const isDialogOpen = !!recordFormParam;
  // objectstack#32685 — the form opens over the record drawer the URL names,
  // after it, as it does from a click: on a reload the drawer is drawn a
  // moment after the form would be, and the layer opened last is on top. The
  // form waits until the route's element is shown (not its skeleton, not a
  // suspended boundary) and every drawer that element mounts is drawn.
  const [recordDrawersOpening, setRecordDrawersOpening] = useState<RecordDrawersOpening>(NO_RECORD_DRAWERS_OPENING);
  const [routeSlotShown, setRouteSlotShown] = useState(false);
  // objectui#12291 — a seeded create's values, carried by the history entry
  // that opened the overlay (`handleEdit` below). The object the router keeps
  // for that entry, so its identity holds until the entry changes.
  const overlayCreateValues = editingRecord ? undefined : readRecordFormCreateValues(location.state);
  // objectstack#40011 — the field an edit opened from a record page row's
  // "Edit in form" opens at, carried the same way.
  const overlayFocusField = editingRecord ? readRecordFormFocus(location.state) : undefined;
  // objectstack#43804 — the record a Duplicate's create form was filled from.
  const overlayDuplicate = editingRecord ? undefined : readRecordFormDuplicate(location.state);

  // Close the record-form overlay by stripping `?form` in place. Reads the
  // LIVE location (not the hook's render-time snapshot) so it stays a no-op
  // when a success handler already navigated away in the same tick (the
  // post-create redirect below).
  const closeRecordForm = useCallback(() => {
    const sp = new URLSearchParams(window.location.search);
    if (!sp.has(RECORD_FORM_PARAM) && !sp.has(RECORD_FORM_OBJECT_PARAM) && !sp.has(RECORD_FORM_LINK_PARAM)) return;
    sp.delete(RECORD_FORM_PARAM);
    sp.delete(RECORD_FORM_OBJECT_PARAM);
    sp.delete(RECORD_FORM_LINK_PARAM);
    setSearchParams(sp, { replace: true });
  }, [setSearchParams]);
  // Back closes the form too, and asks first where its cross would
  // (objectstack#48066). The router keeps its location's key in the entry.
  const onRecordFormCloseGuard = useAskBeforeBack(() => (window.history.state?.key ?? 'default') === location.key);

  const { execute: executeAction, runner } = useActionRunner();

  // objectui#11080 — both toasts read the session's language: the words around
  // the operation's description are pack keys beside `actions.undo`, and the
  // description itself is interpolated unchanged.
  useGlobalUndo({
    dataSource: dataSource ?? undefined,
    onUndo: (op: any) => {
      toast.info(t('actions.undoneOperation', { description: op.description }), { duration: 4000 });
      setRefreshKey(k => k + 1);
      // Precisely-scoped invalidation — UndoableOperation carries the target
      // (objectName + recordId), so detail readers refresh in place too.
      if (op?.objectName) notifyDataChanged({ objectName: op.objectName, recordId: op.recordId });
    },
    onRedo: (op: any) => {
      toast.info(t('actions.redoneOperation', { description: op.description }), { duration: 3000 });
      setRefreshKey(k => k + 1);
      if (op?.objectName) notifyDataChanged({ objectName: op.objectName, recordId: op.recordId });
    },
    // objectstack#42809 — the record changed after the operation: nothing was
    // written, and the re-read shows the values that were kept.
    onConflict: (op) => {
      setRefreshKey(k => k + 1);
      notifyDataChanged({ objectName: op.objectName, recordId: op.recordId });
      toast.error(t('form.conflictTitle'), { description: t('actions.undoConflict') });
    },
    onError: (_op, error) => toastUndoFailure(t, error),
  });

  useEffect(() => {
    runner.registerHandler('crud_success', async (action: any) => {
      closeRecordForm();
      setRefreshKey(k => k + 1);
      // `warnings` / `notice`: the save's own advisory warning lines and its
      // hook's notice, which this one toast carries
      // (objectstack-ai/objectstack#27999, objectstack-ai/objectstack#28252).
      toastRecordSave(toast, action.params?.message ?? 'Record saved successfully', {
        warnings: action.params?.warnings,
        notice: action.params?.notice,
      });
      return { success: true, reload: true };
    });

    runner.registerHandler('dialog_cancel', async () => {
      closeRecordForm();
      return { success: true };
    });

    // Page-mode navigation handlers — declarative counterparts to the
    // imperative `handleEdit` callback. These let JSON schemas open the
    // full-screen create/edit pages directly via `<action:button>` without
    // any custom code:
    //   { "type": "action:button", "actionType": "navigate_create",
    //     "properties": { "params": { "objectName": "..." } } }
    //   { "type": "action:button", "actionType": "navigate_edit",
    //     "properties": { "params": { "objectName": "...", "recordId": "..." } } }
    // The button forwards `properties.params` as the runner's `params`,
    // which is what the handlers below read (objectui#10289, ruling A: a
    // node-level `params` is only the `ActionParam[]` input list).
    // The `objectName` param falls back to the action context's
    // `objectName` (set per view) so action buttons mounted inside an
    // ObjectView can omit it.
    // NOTE on duplication below: each handler reads `runner.getContext()`
    // INSIDE its closure (at action-invocation time) rather than once at
    // registration. Hoisting the call outside the registrations would
    // freeze the context to whatever it was when the effect last ran,
    // breaking dynamic per-view `runner.updateContext({ objectName, ... })`
    // calls (used by ObjectView / RecordDetailView). Keep the call where
    // it is.
    runner.registerHandler('navigate_create', async (action: any) => {
      const ctx = runner.getContext?.() ?? {};
      const result = resolveNavigateCreateUrl({
        action,
        context: ctx,
        defaultBaseUrl: `/apps/${appName ?? ''}`,
      });
      if (!result.success) return result;
      navigate(result.url);
      return { success: true };
    });

    runner.registerHandler('navigate_edit', async (action: any) => {
      const ctx = runner.getContext?.() ?? {};
      const result = resolveNavigateEditUrl({
        action,
        context: ctx,
        defaultBaseUrl: `/apps/${appName ?? ''}`,
      });
      if (!result.success) return result;
      navigate(result.url);
      return { success: true };
    });

    // NOTE: `flow` actions are handled at the per-view ActionProvider level
    // (RecordDetailView / ObjectView) so they share the same ActionRunner that
    // <action:button> renderers consume via useAction(). Do NOT register a
    // `flow` handler on this top-level useActionRunner — it lives on a
    // different ActionRunner instance and would never be invoked from the
    // record/list action buttons.
  }, [runner, navigate, appName, closeRecordForm]);

  useEffect(() => {
    if (!dataSource) return;
    const unsub = dataSource.onConnectionStateChange((event: any) => {
      setConnectionState(event.state);
      if (event.error) console.error('[Console] Connection error:', event.error);
    });
    setConnectionState(dataSource.getConnectionState());
    return unsub;
  }, [dataSource]);

  const cleanParts = location.pathname.split('/').filter(Boolean);
  let objectNameFromPath = cleanParts[2];
  if (
    objectNameFromPath === 'view' ||
    objectNameFromPath === 'record' ||
    objectNameFromPath === 'page' ||
    objectNameFromPath === 'dashboard' ||
    objectNameFromPath === 'design'
  ) {
    objectNameFromPath = '';
  }

  const currentObjectDef = allObjects.find((o: any) => o.name === objectNameFromPath);

  // The object the record-form overlay edits: the route's object by default,
  // or the `formObject` child override (objectstack-ai/objectstack#2604 D3 — subtable child task opened
  // over its parent's detail).
  const formObjectDef = formObjectParam
    ? allObjects.find((o: any) => o.name === formObjectParam)
    : currentObjectDef;
  const isChildFormTask = !!formObjectParam && formObjectParam !== currentObjectDef?.name;
  const duplicateNotice = useRecordDuplicateNotice(overlayDuplicate, formObjectDef, t('form.create'));
  // objectstack#40888 — a create from a RECORD POINTER list (a `sys_task` or
  // `sys_note` tab on a record page): its `formLink` names the pair's id half
  // first and seeds the object half beside it. The pair is the record the
  // list belongs to, so the form opens with it LOCKED (ruling 「预填并锁定」):
  // the id half is drawn as that record, read-only, with the read-only
  // sentence under it, and the object half is not drawn at all (a machine name
  // in a text box says nothing to a user); both still open seeded and are
  // written as seeded. Changing or clearing the link is not offered here. Any
  // other `formLink` stays an editable opening value, as before.
  const formLockedPointer = useMemo(
    () => (editingRecord ? undefined : lockedRecordPointerOf(formObjectDef?.fields, formLinkValues)),
    [editingRecord, formObjectDef, formLinkValues],
  );
  const formLockedFields = useMemo(() => {
    if (!formLockedPointer || !formObjectDef?.name) return undefined;
    const def = fieldDefOf(formObjectDef.fields, formLockedPointer.field);
    const declared = typeof def?.label === 'string' && def.label ? def.label : formLockedPointer.field;
    return lockedRecordPointerFields(
      formLockedPointer,
      fieldLabel(formObjectDef.name, formLockedPointer.field, declared),
      t('grid.readOnlyReason.readonly', { defaultValue: 'This field is read-only.' }),
    );
  }, [formLockedPointer, formObjectDef, fieldLabel, t]);
  // objectstack#39555 — `?form=new` on an object whose generic create is
  // CLOSED (a better-auth table such as `sys_team`, whose served operations
  // are get/list only) opens nothing. The verdict is the create form's own
  // lock, `resolveAffordance('createFormFields', …)` (the one `gateFormFields`
  // disables every field on and `ClosedAffordanceNotice` explains), so the
  // console never opens a form that could only draw read-only with a "no
  // permission" sentence. Which action is the object's create action is a
  // separate contract question; until one is declared, the param is dropped.
  const perms = usePermissions();
  // objectstack#41788 — a record route starts its page's first request (the
  // record, its field projection and its data lock) once the route object's
  // definition is in hand, not once the route's page list has landed; the
  // page joins it when it mounts (`useRecordRouteFirstPaint`).
  useRecordRouteFirstPaint({
    dataSource,
    appKey: activeAppKey,
    record: recordRoute,
    objects: allObjects,
    routeObject,
    perms,
  });
  const createClosed = (def: (SchemaLike & { name: string }) | undefined) =>
    !!def &&
    !resolveAffordance('createFormFields', { objectSchema: def, objectName: def.name, perms }).allowed;
  const genericCreateClosed = recordFormParam === 'new' && createClosed(formObjectDef);
  // Strip the param only on a settled answer: before `/me/permissions` lands
  // the grant reads fail-closed, and an open object's link must survive that.
  useEffect(() => {
    if (!genericCreateClosed || !perms.isLoaded) return;
    setSearchParams((prev) => {
      const sp = new URLSearchParams(prev);
      sp.delete(RECORD_FORM_PARAM);
      sp.delete(RECORD_FORM_OBJECT_PARAM);
      sp.delete(RECORD_FORM_LINK_PARAM);
      return sp;
    }, { replace: true });
  }, [genericCreateClosed, perms.isLoaded, setSearchParams]);
  const recordFormShown = useRecordFormOpensOverDrawers(
    isDialogOpen && !!formObjectDef && !genericCreateClosed && routeReadsSettled && routeSlotShown,
    recordDrawersOpening,
  );
  // objectstack#37444: the record form mounts the first time it opens, not with
  // every object page. Closed, it drew nothing, yet its lazy chunk (the whole of
  // `@object-ui/plugin-form`) was fetched before a list's first screen.
  const recordFormMounted = useOpenedOnce(recordFormShown);
  // objectstack#44504 — the form is on its way: asked for, and not drawn yet,
  // because the registry still has to bring its object or its code still loads.
  // An object the settled registry does not hold is not coming.
  const [recordFormCodeDrawn, setRecordFormCodeDrawn] = useState(false);
  const recordFormOnItsWay =
    isDialogOpen && !genericCreateClosed && routeReadsSettled && routeSlotShown && recordDrawersOpening.size === 0 &&
    (!!formObjectDef || !overlayRegistrySettled) &&
    !(recordFormShown && recordFormCodeDrawn);

  // objectstack#27138 — the record the overlay edits may be held by a pending
  // approval that locks it. The record's field projection leaves that lock out
  // (the server judges it on the values a save sends), so the dialog reads it
  // from the approvals read the record page reads, joined on the wire when the
  // page already asked, and through the same rule (`openApprovalOf` +
  // `resolveApprovalLock`): the dialog then draws the record read-only with
  // the page's lock sentence and no Save. The row has no `approval_status`
  // here (the overlay holds only its id), so an unanswered read locks nothing.
  const formApprovals = useRecordApprovals(
    editingRecord ? formObjectDef?.name : undefined,
    editingRecord?.id,
  );
  const formApprovalLocked = resolveApprovalLock({
    readAnswered: formApprovals.answered,
    openApproval: openApprovalOf(formApprovals),
    recordStatus: undefined,
  }).locked;
  // objectstack#38997 (ADR-0162) — a CLOSED record (a closed state of its
  // object holds, its own or its master's), from the same hook's data lock
  // read (`recordClosedByLock`, the record page's rule), so the dialog asks
  // nothing of its own: on a record page it joins the page's payload answer.
  // It opens read-only with the record page's closed sentence; a record both
  // closed and held reads as closed, as on the record page.
  const formLockedBy: 'closed' | 'approval' | undefined = recordClosedByLock(formApprovals)
    ? 'closed'
    : formApprovalLocked ? 'approval' : undefined;

  // objectstack-ai/objectstack#26172 — a record save names the record it wrote
  // (`ux-conventions.write-feedback`): `Task "Quarterly review" created`. The
  // message is the ONE builder every record save surface shares
  // (`recordSaveMessage` in `@object-ui/i18n`), read through the object being
  // saved.
  const recordSaveMessage = useCallback((saved: any): string => buildRecordSaveMessage(t, {
    label: formObjectDef ? servedObjectLabel(formObjectDef, language, objectLabel) : t('common.record', { defaultValue: 'Record' }),
    objectDef: formObjectDef,
    saved,
    mode: editingRecord ? 'edit' : 'create',
  }), [editingRecord, formObjectDef, objectLabel, language, t]);

  // objectstack-ai/objectstack#27999 — the open record form reports its own
  // write's advisory warnings: while the overlay is open, the write-warning
  // channel parks the answer warnings of the write it names (this record's
  // update, or a create of this object) on the claim instead of toasting them,
  // and the save toast carries them. Keyed on the URL's primitives, not on the
  // memoised `editingRecord` / `formObjectDef` (ui/AGENTS.md #10).
  const answerWarningClaim = useRef<AnswerWarningClaim | null>(null);
  const formObjectName: string | undefined = formObjectDef?.name;
  useEffect(() => {
    if (!dataSource || !recordFormParam || !formObjectName) return;
    const claim = claimAnswerWarnings(dataSource, recordFormParam === 'new'
      ? { operation: 'create', resource: formObjectName }
      : { operation: 'update', resource: formObjectName, id: recordFormParam });
    answerWarningClaim.current = claim;
    return () => {
      if (answerWarningClaim.current === claim) answerWarningClaim.current = null;
      claim.release();
    };
  }, [dataSource, recordFormParam, formObjectName]);

  const handleCrudSuccess = useCallback((saved?: any, feedback?: RecordSaveFeedback) => {
    executeAction({
      type: 'crud_success',
      params: { message: recordSaveMessage(saved), warnings: feedback?.warnings, notice: feedback?.notice },
    });
  }, [executeAction, recordSaveMessage]);

  const handleDialogCancel = useCallback(() => {
    executeAction({ type: 'dialog_cancel' });
  }, [executeAction]);

  // objectstack-ai/objectstack#2604 save invariant — *edit never moves you; create takes you to the
  // record you made.* Edit save: the origin route is untouched (crud_success
  // bumps refreshKey → origin refetches in place). Create save: land on the
  // new record's detail, on ITS derived surface — a light object's detail is
  // the drawer over the still-intact list; a heavy one is the detail route.
  // `replace: true` swaps out the transient `?form=…` entry so Back returns
  // to the pre-create origin.
  const handleRecordFormSuccess = useCallback(async (saved: any, outcome?: { createMore?: boolean; openSaved?: boolean }) => {
    // Child task (objectstack-ai/objectstack#2604 D3): the parent detail must stay EXACTLY as it was —
    // active tab, scroll, everything. So do NOT go through crud_success;
    // the child's open related lists refetch on their own via the
    // invalidation bus (#2269): the dataSource write already emitted a
    // MutationEvent that the bridge fans out — no manual notify needed.
    const feedback = answerWarningClaim.current?.take(saved);
    // 「Create more」 (objectstack-ai/objectstack#35980): the dialog stays open
    // on an empty form for the next record. Say the save landed and refresh
    // the list behind (a child task's related lists refetch on the bus), but
    // neither close the form nor leave for the new record.
    if (outcome?.createMore) {
      toastRecordSave(toast, recordSaveMessage(saved), feedback);
      if (!isChildFormTask) setRefreshKey(k => k + 1);
      return;
    }
    // objectstack#43804 — a copy made on a record page, or in the drawer of
    // another object's page, opens the new record's own page: the page under
    // the form still shows the source, and is not a list to draw a drawer
    // over. Back returns to it; the back link names the object's list. One made
    // over the object's own list lands as any create from that list, below.
    // So does 「Open saved version」 (objectstack#44545), wherever the form was:
    // its record is what the person asked to see.
    const savedId = saved?.id ?? saved?._id;
    const baseUrl = appSegment ? `/apps/${appSegment}` : '';
    const copiedOffList = isChildFormTask || location.pathname.startsWith(`${baseUrl}/${formObjectDef?.name}/record/`);
    if (((overlayDuplicate && copiedOffList) || outcome?.openSaved) && formObjectDef && savedId != null && savedId !== '') {
      if (isChildFormTask) toastRecordSave(toast, recordSaveMessage(saved), feedback);
      else handleCrudSuccess(saved, feedback);
      navigate(`${baseUrl}/${formObjectDef.name}/record/${encodeURIComponent(String(savedId))}`, {
        replace: true,
        state: {
          from: {
            pathname: `${baseUrl}/${formObjectDef.name}`,
            label: servedObjectPluralLabel(formObjectDef, language, objectPluralLabel),
          },
        },
      });
      return;
    }
    if (isChildFormTask) {
      toastRecordSave(toast, recordSaveMessage(saved), feedback);
      closeRecordForm();
      return;
    }
    handleCrudSuccess(saved, feedback);
    if (editingRecord || !currentObjectDef) return;
    const target = resolvePostCreateTarget({
      objectName: currentObjectDef.name,
      baseUrl: appSegment ? `/apps/${appSegment}` : '',
      pathname: location.pathname,
      search: window.location.search,
      // On a phone the record is always a page (objectstack#27058): the
      // spec's own rule, asked with the viewport.
      surface: deriveRecordSurface(currentObjectDef, isPhoneViewportNow() ? { viewport: 'mobile' } : {}),
      recordId: saved?.id ?? saved?._id,
    });
    if (target.kind === 'none') return;
    if (target.kind === 'detail-page') {
      // The new record's detail is a fresh route carrying no `?from=` trail,
      // so on its own it renders NO back affordance — a dead-end. Thread the
      // create's originating route as a history-state `from`, mirroring
      // ObjectView's list-row navigation (which is why clicking a row DOES
      // yield a back link). The origin is a list/view route, not a record, so
      // it rides history state rather than the record-only `?from=` trail.
      const originSp = new URLSearchParams(window.location.search);
      originSp.delete(RECORD_FORM_PARAM);
      originSp.delete(RECORD_FORM_OBJECT_PARAM);
      originSp.delete(RECORD_FORM_LINK_PARAM);
      const originQs = originSp.toString();
      const originPath = `${location.pathname}${originQs ? `?${originQs}` : ''}`;
      // The origin is a list of the object's records, so the back link names
      // it with the plural, as ObjectView's row navigation does (objectui#11733).
      const originLabel = servedObjectPluralLabel(currentObjectDef, language, objectPluralLabel);
      navigate(target.url, {
        replace: true,
        state: originLabel ? { from: { pathname: originPath, label: originLabel } } : undefined,
      });
      return;
    }
    navigate(target.url, { replace: true });
  }, [handleCrudSuccess, recordSaveMessage, isChildFormTask, editingRecord, currentObjectDef, appSegment, location.pathname, navigate, closeRecordForm, objectPluralLabel, language, overlayDuplicate, formObjectDef]);

  // Track recent items on route change. The hook matches `appName` against the
  // pathname's app segment, so it takes the ROUTE SEGMENT: handed
  // `activeApp.name`, it recorded nothing on a package-id route (objectui#11818).
  useTrackRouteAsRecent({
    pathname: location.pathname,
    appName: appSegment,
    objects: allObjects,
  });

  const handleEdit = (record: any, objectName?: string, options?: RecordFormOpenOptions) => {
    // objectstack#33111 — a record drawer level edits a record of ITS object,
    // which is not always the route's: the level names it, and the form is
    // then that object's child task (`formObject`, the record-form URL
    // contract above). Beside the record, never in it: the record doubles as
    // a create's seed values (`recordFormCreateValues`).
    const childObjectName =
      typeof objectName === 'string' && objectName !== '' && objectName !== currentObjectDef?.name
        ? objectName
        : undefined;
    const editObjectDef = childObjectName
      ? allObjects.find((o: any) => o.name === childObjectName)
      : currentObjectDef;
    // Page-mode opt-in: when the object metadata declares
    // `editMode: 'page'`, route to the full-screen create/edit page instead
    // of opening the global ModalForm. Default behavior (modal) is
    // preserved for any object without the flag.
    const target = resolveRecordFormTarget({
      objectDef: editObjectDef as any,
      baseUrl: appSegment ? `/apps/${appSegment}` : '',
      record,
    });
    if (target.kind === 'page') {
      // objectstack#40011 — an edit opened at a field rides that field on the
      // history entry it pushes (`RECORD_FORM_FOCUS_STATE`), here and below.
      navigate(
        target.url,
        options?.focusField ? { state: { [RECORD_FORM_FOCUS_STATE]: options.focusField } } : undefined,
      );
      return;
    }
    // Open the overlay via the URL (pushes one history entry → Back closes
    // the overlay, origin intact). `new` = create; a record id = edit.
    const rawId = record?.id ?? record?._id;
    const sp = new URLSearchParams(window.location.search);
    sp.set(RECORD_FORM_PARAM, rawId != null && rawId !== '' ? String(rawId) : 'new');
    // A level's object names the form's; a top-level task on the route's own
    // object drops any stale child-task overrides (see the record-form URL
    // contract above).
    if (childObjectName) sp.set(RECORD_FORM_OBJECT_PARAM, childObjectName);
    else sp.delete(RECORD_FORM_OBJECT_PARAM);
    sp.delete(RECORD_FORM_LINK_PARAM);
    // objectui#12291 — a new record that arrives carrying values (the
    // calendar's empty-day hand-off sends the day clicked) opens the create
    // form with them, riding the history entry this push makes
    // (`RECORD_FORM_CREATE_VALUES_STATE`). Page mode carries them in its URL,
    // above (`resolveRecordFormTarget`).
    const createValues = recordFormCreateValues(record);
    setSearchParams(sp, {
      // objectstack#44390 — pressed again before the form covers the button
      // (a double click): the same address, so one entry, and one Back closes.
      replace: sp.toString() === new URLSearchParams(window.location.search).toString(),
      ...(createValues
        ? { state: { [RECORD_FORM_CREATE_VALUES_STATE]: createValues } }
        : options?.focusField
          ? { state: { [RECORD_FORM_FOCUS_STATE]: options.focusField } }
          : {}),
    });
  };

  // objectstack#43804 — a record page's Duplicate opens the create form of its
  // object with the copy's values, on the history entry this pushes, so Back
  // and Cancel leave the record as it was. In page mode too: a whole record is
  // never spelled into the address (`RECORD_FORM_DUPLICATE_STATE`).
  const openRecordDuplicate: OpenRecordDuplicate = (duplicatedObject, values, notice) => {
    const state = recordDuplicateState(values, notice);
    const target = resolveRecordFormTarget({
      objectDef: allObjects.find((o: any) => o.name === duplicatedObject) as any,
      baseUrl: appSegment ? `/apps/${appSegment}` : '',
      record: null,
    });
    if (target.kind === 'page') {
      navigate(target.url, { state });
      return;
    }
    const sp = new URLSearchParams(window.location.search);
    sp.set(RECORD_FORM_PARAM, 'new');
    if (duplicatedObject !== currentObjectDef?.name) sp.set(RECORD_FORM_OBJECT_PARAM, duplicatedObject);
    else sp.delete(RECORD_FORM_OBJECT_PARAM);
    sp.delete(RECORD_FORM_LINK_PARAM);
    setSearchParams(sp, { state });
  };

  const handleAppChange = (newAppName: string) => {
    navigate(`/apps/${newAppName}`);
  };

  // objectui#5619 — `isWorkspaceAdminResolved` belongs in this readiness gate
  // for the same reason `metadataLoading` does: everything below branches on
  // the verdict. The guard at the "no active app" strand turns a `false` into a
  // replacing redirect to home that the later flip to `true` cannot undo,
  // and the chrome this mounts (ConsoleLayout -> UnifiedSidebar / AppHeader)
  // reads the same verdict to decide which navigation exists. Waiting for three
  // of four inputs and acting on the fourth mid-flight is the defect itself.
  //
  // Deliberately NOT a mask over one page (objectui#5621 correctly removed the
  // last of those): this is the ONE readiness gate this surface already has,
  // and it withholds every consequence shape at once — the redirect, both
  // marketplace refusals routed below, and the nav entries.
  //
  // Cost, measured: `useWorkspaceAdminStatus` reports `isResolved` the instant
  // `isAdmin` is true, so any admin the session already identifies (the
  // `positions[]` leg, which is every admin on a session minted with an active
  // organization stamped) waits exactly zero extra frames. What does wait is
  // the viewer whose verdict genuinely is not known yet — and for them a
  // frame that decides nothing is the honest one, not a screen built on a guess.
  //
  // objectui#12809 — the lazy metadata the current route reads does not hold
  // the gate at all (objectstack#35981): the chrome decides nothing from it,
  // so it mounts once the inputs above are in, and the route slot draws the
  // route's skeleton until its reads land (`routeReadsSettled`, below).
  //
  // objectstack#35981 — while the gate holds, the console chrome's empty frame
  // (`ConsoleBootShell`), not the full-screen splash: it names no app and draws
  // no navigation entry, which is exactly what the inputs above decide.
  //
  // objectstack#35981 — and the deployment flags (`featuresSettled`, above):
  // the chrome's navigation gates read them.
  if (!dataSource || metadataLoading || !isWorkspaceAdminResolved || !featuresSettled) return <ConsoleBootShell />;
  // objectstack#35505 — before any app's chrome mounts (which would record
  // Setup as the reader's last app), the alias inbox moves to its host.
  if (setupAliasApprovalsTarget === 'waiting') return <ConsoleBootShell />;
  if (setupAliasApprovalsTarget) return <Navigate to={setupAliasApprovalsTarget} replace state={location.state} />;
  if (routeReadsSettled) firstRouteDrawn.current = true;

  // ADR-0037 — preview mode renders its OWN empty/error states and never
  // falls through to the generic "No Apps Configured" guard below: inside a
  // draft preview (the Live Canvas iframe, or a hand-opened ?preview=draft
  // URL) that screen both lies ("nothing has been registered") and misdirects
  // ("Create Your First App") about an app the AI may have just drafted.
  if (previewDrafts && (requestedAppMissing || !activeApp)) {
    return (
      <PreviewDraftEmptyState
        appName={appName}
        error={metadataError}
        onRetry={() => void refreshMetadata()}
      />
    );
  }

  // (isCreateAppRoute / isSystemRoute / isMetadataRoute / isSetupRoute are
  // computed near the top — before activeApp — so the fallback + readiness
  // logic can use them. The metadata designer (Studio) in particular must stay
  // reachable with no active app: a fresh env where AI just drafted everything
  // has ZERO published apps, and that is the surface you review & publish from.)

  // objectui#4252 — the app EXISTS and this session may not open it. Say that,
  // and say it as the permanent decision it is: the old copy named a transient
  // deploy state, which sent a downstream acceptance round chasing a platform
  // defect for two test batches over a missing permission-set binding.
  //
  // No Retry here — retrying a permission decision cannot change it, and a
  // button that promises otherwise is the same misdirection one layer down.
  // The way back is HOME instead, because this screen (like every no-app
  // surface in this file) returns ABOVE the single `ConsoleLayout` mount and
  // so carries no header, no navigation and no workspace switcher — the
  // objectui#4473 strand, which a dead end here would recreate. Which home is
  // the DECLARED one (objectui#7373): a control-plane customer bounced to the
  // environment launcher lands among cards that act on an environment their
  // deployment does not have. Router-relative for the same reason as the
  // #4473 fix: `<Navigate>`/`navigate` resolve through the host's `basename`,
  // and both the declared landing and the launcher fallback are part of the
  // outer skeleton every host mounting this component provides (see this
  // file's header).
  //
  // The way home itself is shared with the app-missing screen below
  // (objectui#13122): that screen returns above `ConsoleLayout` too, so a Retry
  // alone left a stale bookmark or an uninstalled app's link a full-screen dead
  // end. One button, one copy key, one navigation for every screen that owes it:
  // `<BackToHomeButton>`, the way home of the shared `NotFoundState` as well.

  // One screen for both branches that draw a `denied` verdict below.
  const renderAppAccessDenied = () => (
    <div className={cn(CONSOLE_FULL_HEIGHT.screen, 'flex items-center justify-center')}>
      <Empty data-testid="app-access-denied">
        <EmptyTitle>
          {t('empty.appAccessDenied', { defaultValue: "You don't have access to this app" })}
        </EmptyTitle>
        <EmptyDescription>
          {t('empty.appAccessDeniedDescription', {
            defaultValue:
              'This app exists, but your account is not authorized to open it. Ask an administrator to grant you access.',
          })}
        </EmptyDescription>
        <div className="mt-4"><BackToHomeButton testId="app-access-denied-home" variant="default" to={homePath} /></div>
      </Empty>
    </div>
  );

  // objectui#12706 — an app surface under a pseudo-route, for an app the list
  // does not carry (`appSurfaceAwaitsVerdict`, computed near the top). Nothing
  // of it renders before the verdict, so a refused caller never mounts the
  // page; `denied` is the screen above, and every other verdict falls through
  // to the pseudo-route rendering below, unchanged.
  if (appSurfaceAwaitsVerdict && !previewDrafts) {
    if (accessVerdict === null) return <ConsoleBootShell />;
    if (accessVerdict === 'denied') return renderAppAccessDenied();
  }

  // A normal app was requested but isn't in the loaded metadata. Re-check once
  // for the post-publish lag, then say it's not available — NEVER render a
  // different app, and don't show the misleading "no apps configured" screen
  // below (there ARE apps). requestedAppMissing already excludes pseudo-routes.
  if (requestedAppMissing) {
    if (missingRecheck !== 'done' || accessVerdict === null) return <ConsoleBootShell />;
    if (accessVerdict === 'denied') return renderAppAccessDenied();
    // objectui#9262 — the remaining verdicts, each saying only what the probe
    // obtained. The screen this replaced asserted ONE transient deploy state
    // ("it may still be publishing") over every one of them; that sentence is
    // retired by the ruling, and a genuine post-publish lag now reads as
    // `not_found` — the forced `refreshMetadata()` above is what gives that lag
    // its chance to resolve before anything is said about it.
    //
    // Retry is offered on all three because all three can change on their own:
    // an absence ends when the app is created or published, an unreachable
    // server comes back, and an unasked question is still unasked. That is the
    // opposite of `denied` above, which no retry can move. Retry is never the
    // ONLY way out, though: each of the three also offers the denied screen's
    // way home (objectui#13122), since nothing here is guaranteed to change.
    //
    // ⭐ `granted` lands on the NEUTRAL screen deliberately, with `unknown`.
    // Reaching here with `granted` means the by-name route served the app while
    // the refreshed list still does not carry it (objectui#9262 cause 8, and the
    // one shape measured on a real server before this branch was written). The
    // console has no app document to render from and no account of the
    // disagreement, so the screen that asserts nothing is the honest one.
    const verdictScreen =
      accessVerdict === 'not_found'
        ? {
            testId: 'app-not-found',
            title: t('empty.appNotFound', { defaultValue: "This app can't be opened" }),
            description: t('empty.appNotFoundDescription', {
              defaultValue: 'The server did not return this app for your account.',
            }),
          }
        : accessVerdict === 'unreachable'
          ? {
              testId: 'app-unreachable',
              title: t('empty.appUnreachable', { defaultValue: "Couldn't reach the server" }),
              description: t('empty.appUnreachableDescription', {
                defaultValue: 'This app could not be checked. Try again in a moment.',
              }),
            }
          : {
              testId: 'app-not-available',
              title: t('empty.appNotAvailable', { defaultValue: 'App not available' }),
              description: t('empty.appNotAvailableDescription', {
                defaultValue: 'This app is not available — try again in a moment.',
              }),
            };
    return (
      <NotFoundState
        testId={verdictScreen.testId}
        // The app has not answered: the page's address is kept for Retry.
        stays
        className={cn(CONSOLE_FULL_HEIGHT.screen, 'p-0')}
        title={verdictScreen.title}
        description={verdictScreen.description}
        actions={
          <>
            <Button onClick={() => setMissingRecheckRun(null)} data-testid={`${verdictScreen.testId}-retry`}>
              {t('common.retry', { defaultValue: 'Retry' })}
            </Button>
            <BackToHomeButton testId={`${verdictScreen.testId}-home`} variant="default" to={homePath} />
          </>
        }
      />
    );
  }

  // objectui#4473 — a viewer with NO app to enter here must not be left on a
  // chrome-less screen. The app list arrives from `GET /api/v1/meta/:type` with
  // the SINGULAR type segment `app`, and the server filters that list PER
  // SESSION (`filterAppForUser`, `packages/rest/src/rest-server.ts`), so an
  // empty list on a `member` means "nothing here is yours to open", not "this
  // workspace has no apps" — and switching
  // organization lands exactly there: `WorkspaceSwitcher` reloads onto the
  // console root, `RootLandingRedirect` resolves the landing from the app
  // metadata `MetadataProvider` seeded out of sessionStorage (the PREVIOUS
  // org's, keyed by type only), and the resulting `/apps/setup` settles with an
  // empty list. Every no-app surface in this file returns ABOVE the single
  // `ConsoleLayout` mount, so what renders has no header, no navigation and no
  // workspace switcher: no way back except editing the URL by hand.
  //
  // The bounce is role-aware because that is what the empty state below already
  // presupposes, not as a stand-in for per-app access: its copy asserts a
  // WORKSPACE-level fact ("no apps are registered") that a per-user-filtered
  // list cannot establish, and offers two actions — create an app, open system
  // settings — that a non-admin cannot perform. For a workspace admin it stays
  // the deliberate first-run surface (#3573 / #3590). For everyone else HOME is
  // the honest destination: it renders inside the shell (top bar + workspace
  // switcher) and already carries the role-aware copy for this state ("No
  // applications yet — your workspace is being set up…", `home/HomePage.tsx`).
  // `replace`, so the strand is not left in history behind them.
  //
  // WHICH home is `homePath` (objectui#7373), not the launcher literal this
  // line used to carry: on a deployment that DECLARES a landing the launcher is
  // the wrong screen to strand someone on — cloud's control plane has no
  // environment for its "Build an app" cards to act on. Where nothing is
  // declared `homePath` IS the launcher, so this branch is unchanged for every
  // ordinary environment.
  //
  // Router-relative on purpose: `<Navigate>` resolves through the host's
  // `basename`, so the console's `/_console` mount is preserved without
  // building a URL by hand (`resolveConsoleUrl` is for full-page navigations
  // that leave the router — see `organizations/resolveHomeUrl.ts`). Both the
  // declared landing and the launcher fallback are
  // part of the outer skeleton every host that mounts this component provides
  // (see this file's header), and the no-assistant screen `RequireAiSurface`
  // in `ConsoleShell.tsx` shows leads home the same way.
  //
  // Telling "you may not enter THIS app" apart from "this app is not published"
  // is the other half of #4473 and stays gated on the backend permission-denied
  // envelope (objectstack#8013 → objectui#4252). Nothing here waits on it: the
  // guard reads only the per-user-filtered list that ships today.
  if (!activeApp && !isCreateAppRoute && !isSystemRoute && !isMetadataRoute && !isWorkspaceAdmin) {
    // `RedirectWithSplash`, not a bare `<Navigate>` (objectui#6378 / #6507).
    // Every readiness gate above this branch renders a boot frame, and the
    // branch returns ABOVE the single `ConsoleLayout` mount — so a bare
    // redirect, which renders null, hands the WHOLE viewport back to the page
    // background while `/home` renders at transition priority. Measured on the
    // three sibling gates #6506 fixed: 41-147 ms of empty `#root`. This one is
    // a boot-path gate on the same evidence rule and keeps the splash painted
    // across the handoff; the URL-rewrite redirects further down this file
    // (`LegacyMetadataRedirect`, `ShorthandRecordRedirect`) deliberately do NOT
    // convert -- they fire INSIDE `ConsoleLayout`, with the console already on
    // screen, and a splash there would cover a layout that never went away.
    return <RedirectWithSplash to={homePath} replace />;
  }

  if (!activeApp && !isCreateAppRoute && !isSystemRoute && !isMetadataRoute) return (
    <div className={cn(CONSOLE_FULL_HEIGHT.screen, 'flex items-center justify-center')}>
      <Empty>
        <EmptyTitle>{t('empty.noAppsConfigured')}</EmptyTitle>
        <EmptyDescription>
          {t('empty.noAppsConfiguredDescription')}
        </EmptyDescription>
        <div className="mt-4 flex flex-col sm:flex-row items-center gap-3">
          {/* #3573 — target the APP-SCOPED route, not the host root. `create-app`
              is declared by THIS component (the no-active-app branch just below,
              and the with-app router further down), i.e. inside the
              `/apps/:appName/*` subtree — never at the root. The former absolute
              `/create-app` resolved against the HOST's root route tree, which
              declares no such path, so the host's trailing catch-all silently
              bounced the user back to the landing page: a dead first-screen CTA.
              A plain relative `navigate('create-app')` does NOT fix it either —
              react-router 7 resolves a relative `to` against the LEAF match's
              FULL pathname, splat INCLUDED (`getResolveToMatches`), so from
              `/apps/setup/<anything>` it builds `/apps/setup/<anything>/create-app`,
              which matches no route and renders a blank screen. `/apps/<segment>`
              is the platform's canonical app URL (ADR-0048) and is what every
              other navigation in this file builds, so build it here too. (This
              branch is only reachable under `/apps/setup…`: it requires
              `isSetupRoute`, the one pseudo-route the guard above does not
              exclude — so `appName` is always present here.) */}
          <Button onClick={() => navigate(`/apps/${appName}/create-app`)} data-testid="create-first-app-btn">
            {t('empty.createFirstApp')}
          </Button>
          {/* #3590 — system settings live at `/apps/setup/system`, NOT at the
              bare `/apps/setup`. Being inside the `/apps/:appName/*` subtree is
              necessary but NOT sufficient: `isSystemRoute` keys on a `/system`
              segment, so bare `/apps/setup` fails every pseudo-route test above
              except `isSetupRoute` and falls straight back into THIS guard —
              i.e. it is this empty state's own URL, and the click was a no-op
              loop. `/apps/setup/system` flips `isSystemRoute`, which is exactly
              the switch that mounts `extraRoutesNoApp` (the branch just below),
              where the host declares its own `system` landing. The reference
              console host forwards it onto its settings hub, `system/settings`
              (objectui#3743 retired the card wall that used to render there).
              Spelled the same absolute way as the sidebar's whole `sys-*`
              cluster (`/apps/setup/system/...`); `appName` is provably `setup`
              here, so the two forms coincide. */}
          <Button variant="outline" onClick={() => navigate('/apps/setup/system')} data-testid="go-to-settings-btn">
            {t('empty.systemSettings')}
          </Button>
        </div>
      </Empty>
    </div>
  );

  if (!activeApp && (isCreateAppRoute || isSystemRoute || isMetadataRoute)) {
    // objectui#12809 — no chrome on this branch, so a route still waiting on
    // its metadata keeps the splash, as its Suspense fallback does.
    if (!routeReadsSettled) return <LoadingScreen />;
    return (
      <Suspense fallback={<LoadingScreen />}>
        <Routes>
          <Route path="create-app" element={<CreateAppPage />} />
          <Route path="system/marketplace" element={<MarketplacePage />} />
          <Route path="system/marketplace/:packageId" element={<MarketplacePackagePage />} />
          {/* Studio / metadata designer — reachable with no active app so a
              fresh env can review + publish its first (AI-authored) drafts. */}
          {/* objectstack ADR-0146 D1 — Setup carries no metadata catalog:
              every route but the datasource's opens Studio's area
              (`SetupMetadataRoute`). */}
          <Route path="metadata" element={<SetupMetadataRoute />} />
          <Route path="metadata/_diagnostics" element={<SetupMetadataRoute />} />
          <Route path="metadata/:type" element={<SetupMetadataRoute><MetadataResourceListPage /></SetupMetadataRoute>} />
          <Route path="metadata/:type/new" element={<SetupMetadataRoute><MetadataResourceEditPage createMode /></SetupMetadataRoute>} />
          <Route path="metadata/:type/:name" element={<SetupMetadataRoute><MetadataResourceEditPage /></SetupMetadataRoute>} />
          <Route path="metadata/:type/:name/history" element={<SetupMetadataRoute><MetadataResourceHistoryPage /></SetupMetadataRoute>} />
          {/* #3610 — the legacy metadata aliases, mirrored from the with-app
              branch below. They are NOT a second copy of the page: both render
              `LegacyMetadataRedirect`, which forwards onto the canonical
              `metadata/:type…` routes declared just above. Declaring them here
              is what stopped the zero-app console rendering a blank screen: the
              fallback navigation then aimed `sys-datasources` at an alias, and
              carried `sys-objects` onto one via the host's
              `system/metadata/:type` rewrite. Both pass `isMetadataRoute` (a
              `metadata` path segment — a substring test until #3638) and so land
              in THIS branch, which declared no `component/…` route at all —
              every one of them rendered a blank screen. #3610 mirrored the
              routes rather than re-point that navigation, because inventing a
              zero-app-only spelling would have given the alias a second
              canonical destination. #3660 re-pointed `sys-datasources` anyway —
              at the shared `metadata/:type` routes above, so no second spelling
              was created — and #3739 did the same for `sys-objects` and the
              home "Manage Objects" card, whose chain had already left these two
              routes at #3658, when the host stopped rewriting onto the alias.
              What is left for these two is bookmarks and external links: the
              arrivals that can never be re-pointed. */}
          <Route path="component/metadata/directory" element={<LegacyMetadataRedirect mode="directory" />} />
          <Route path="component/metadata/resource/*" element={<LegacyMetadataRedirect mode="resource" />} />
          {extraRoutesNoApp}
          {/* #3610 — same catch-all the with-app branch has carried all along.
              A `<Routes>` with no match renders `null`, i.e. a blank page that
              is indistinguishable from a crash: no 404, no error, nothing to
              report. This branch is the one a zero-app deployment lives in, so
              it is precisely where an unresolved URL most needs to say so. */}
          <Route path="*" element={<RouteNotFound />} />
        </Routes>
      </Suspense>
    );
  }

  return (
    <ExpressionProvider user={expressionUser} app={activeApp} data={NO_EXPRESSION_DATA} features={features}>
      {/* Session scope for `{current_user_id}` / `{current_org_id}` filter
          placeholders. Mounted here rather than folded into the expression
          scope above: that one is the predicate evaluation context (it carries
          no organization), and widening it for filter resolution would couple
          two unrelated contracts. Renderer packages deliberately do not depend
          on @object-ui/auth, so the shell supplies the values (framework
          objectstack-ai/objectstack#3574). */}
      <FilterScopeProvider
        currentUserId={user?.id ?? null}
        currentOrgId={activeOrganization?.id ?? null}
        // objectstack#40179 — until the organization list answers, a null
        // org id means "not known yet", not "none": a block that reads one
        // row by `{current_org_id}` waits instead of drawing its absence.
        resolving={!isMembershipResolved}
      >
      <RecordDrawerOpeningProvider value={setRecordDrawersOpening}>
      <RecordPageDrawerOpenProvider value={setRecordPageDrawersOpen}>
      <RecordDuplicateContext.Provider value={openRecordDuplicate}>
      {/* objectstack#41776 — an activity row's AI employee run links to the agent's Runs tab, for an author. */}
      <AgentRunLinkHost>
      {/* objectstack#44086 — every create form under here offers the company of its record. */}
      <FormCompanyFieldHost dataSource={dataSource}>
      {/* objectstack#44086 — a business unit saved with another kind or parent says first whose company changes. */}
      <UnitCompanyChangeHost dataSource={dataSource}>
      {/* objectstack#48224 — an approval delegation saved with no end date says first whose approvals go to whom. */}
      <ConsoleFormSaveQuestion dataSource={dataSource} user={user}>
      <ConsoleLayout
        activeAppName={activeAppKey ?? activeApp.name}
        activeApp={activeApp}
        onAppChange={handleAppChange}
        objects={allObjects}
        connectionState={connectionState}
        userId={user?.id}
        hostRoutePaths={hostRoutePaths}
      >
        <CommandPalette
          apps={apps}
          activeApp={activeApp}
          objects={allObjects}
          onAppChange={handleAppChange}
          dataSource={dataSource}
        />
        <KeyboardShortcutsDialog />
        <OnboardingWalkthrough />
        <DraftReviewNavigator appName={appName} />
          <PageErrorBoundary loading={<RouteMetadataSkeleton kind={routeSkeletonKind} />}>
            {/* objectstack#35981 — a route element whose chunk is still loading
                draws the route's skeleton in the slot, not the full-screen
                splash inside the chrome. It is the boot wait as that splash
                was (`data-boot-splash`), whenever it shows. */}
            <Suspense fallback={<RouteMetadataSkeleton kind={routeSkeletonKind} boot />}>
              <RouteFader className="h-full">
                {/* objectui#12809 — the route's metadata has not landed: its
                    skeleton, never its empty or "not found" state. */}
                {!routeReadsSettled ? <RouteMetadataSkeleton kind={routeSkeletonKind} boot={!firstRouteDrawn.current} /> : objectScope && routeObjectReadsFailed.length > 0 ? (
                  // objectui#13052 — the route's object read failed (a 5xx, a
                  // network drop, a code this build does not know): say so in
                  // the shell, and let Retry ask those names once more.
                  // objectstack#29728 — in the server's words when it answered.
                  <RouteObjectReadFailed
                    answer={routeObjectReadAnswer}
                    onRetry={() => {
                      for (const name of routeObjectReadsFailed) metadata.invalidate('object', name);
                    }}
                  />
                ) : routeObjectRefusal?.code === 'OBJECT_PACKAGE_DISABLED' ? (
                  // objectui#13052 — the server answered that the route's
                  // object exists and its package is disabled: the not-found
                  // view, with the sentence that says so.
                  <ObjectNotFoundState objectName={routeObjectRefusal.objectName} packageDisabled />
                ) : (
                <Routes>
                <Route
                  path="/"
                  element={
                    <AppRootLanding
                      app={activeApp}
                      ctx={{ currentUserId: user?.id ?? null }}
                      setupPath={isWorkspaceAdmin ? resolveSetupAppPath(apps) : null}
                      canonicalRoot={canonicalRoot}
                    />
                  }
                />
                {/* Metadata admin routes — declared BEFORE the generic
                    `:objectName/...` routes so the static `metadata` prefix
                    wins React Router's score tiebreaker (both
                    `metadata/:type/:name` and `:objectName/view/:viewId`
                    score 16; declaration order breaks the tie). */}
                <Route
                  path="metadata/package/*"
                  element={<Navigate to={`/apps/${appSegment}/component/developer/packages`} replace />}
                />
                {/* objectstack ADR-0146 D1 — Setup carries no metadata
                    catalog: every route but the datasource's opens Studio's
                    area (`SetupMetadataRoute`). */}
                <Route path="metadata">
                  <Route index element={<SetupMetadataRoute />} />
                  <Route path="_diagnostics" element={<SetupMetadataRoute />} />
                  <Route path=":type" element={<SetupMetadataRoute><MetadataResourceListPage /></SetupMetadataRoute>} />
                  <Route path=":type/new" element={<SetupMetadataRoute><MetadataResourceEditPage createMode /></SetupMetadataRoute>} />
                  <Route path=":type/:name" element={<SetupMetadataRoute><MetadataResourceEditPage /></SetupMetadataRoute>} />
                  <Route path=":type/:name/history" element={<SetupMetadataRoute><MetadataResourceHistoryPage /></SetupMetadataRoute>} />
                </Route>
                <Route path=":objectName" element={
                  <ObjectView dataSource={dataSource} objects={allObjects} onEdit={handleEdit} externalRefreshKey={refreshKey} />
                } />
                {/* objectstack#48083 — where New is closed the address opens
                    the list, as `?form=new` opens no form: on a settled answer
                    only, and declared first, so it wins over the form's route. */}
                {perms.isLoaded && createClosed(currentObjectDef) && (
                  <Route path=":objectName/new" element={
                    <Navigate to={`/apps/${appSegment}/${currentObjectDef.name}`} replace />
                  } />
                )}
                <Route path=":objectName/new" element={
                  <RecordFormPage mode="create" objects={allObjects} />
                } />
                <Route path=":objectName/view/:viewId" element={
                  <ObjectView dataSource={dataSource} objects={allObjects} onEdit={handleEdit} externalRefreshKey={refreshKey} />
                } />
                {/* ADR-0055: parameterized bare data surface — URL `filter[...]`
                    conditions over everything row-level security permits, NOT
                    anchored to any saved view. `data` is a reserved segment
                    alongside `new` / `view` / `record`. */}
                <Route path=":objectName/data" element={
                  <ObjectDataPage dataSource={dataSource} objects={allObjects} />
                } />
                <Route path=":objectName/record/:recordId" element={
                  <RecordDetailView dataSource={dataSource} objects={allObjects} onEdit={handleEdit} />
                } />
                <Route path=":objectName/record/:recordId/edit" element={
                  <RecordFormPage mode="edit" objects={allObjects} />
                } />
                <Route path={RECORD_NAMED_PAGE_ROUTE} element={
                  <RecordDetailView dataSource={dataSource} objects={allObjects} onEdit={handleEdit} />
                } />
                <Route path="dashboard/:dashboardName" element={<DashboardView dataSource={dataSource} />} />
                <Route path="report/:reportName" element={<ReportView dataSource={dataSource} />} />
                {/* objectui#13020: the app's report index, linked from the sidebar. */}
                <Route path="reports" element={<AppReportIndexView />} />
                {/* objectstack#36374 — the report builder for a new report. */}
                <Route path="reports/new" element={<ReportNewPage dataSource={dataSource} />} />
                <Route path="page/:pageName" element={<PageView />} />
                {/* objectstack ADR-0146 D11 — the retired Setup › Packaged
                    automation page (`automation:packaged`): a bookmark opens
                    Studio's Automations pillar. The static path outranks the
                    `:ns/:name` route below it. */}
                <Route path="component/automation/packaged" element={<PackagedAutomationRedirect />} />
                {/* objectstack#34724 (ADR-0146 D4, amended 2026-11-17) — the
                    retired Setup › Packaged Actions page
                    (`automation:packaged-actions`): a bookmark opens Studio,
                    where a packaged action's switch is. */}
                <Route path="component/automation/packaged-actions" element={<PackagedActionsRedirect />} />
                <Route path="component/:ns/:name/*" element={<ComponentNavView />} />
                {/* Legacy: old metadata routes built before the REST-style nesting
                    landed. Redirect to the new /metadata/:type/... shape. */}
                <Route path="component/metadata/directory" element={<LegacyMetadataRedirect mode="directory" />} />
                <Route path="component/metadata/resource/*" element={<LegacyMetadataRedirect mode="resource" />} />
                <Route path="search" element={<SearchResultsPage />} />
                <Route path="inbox" element={<InboxPage dataSource={dataSource} />} />
                <Route path="inbox/:inboxTab" element={<InboxPage dataSource={dataSource} />} />
                <Route path="create-app" element={<CreateAppPage />} />
                <Route path="edit-app/:editAppName" element={<EditAppPage />} />
                <Route path="system/marketplace" element={<MarketplacePage />} />
                <Route path="system/marketplace/:packageId" element={<MarketplacePackagePage />} />
                {extraRoutes}
                {/* Shorthand-deep-link redirect: a bare `/{:objectName}/:maybeRecordId`
                    URL is ambiguous — it could be a view id or a record id. When
                    the second segment matches a record-id shape (URL-safe, ≥6
                    chars, not a reserved word like `new` / `view` / `record`)
                    we forward it to the canonical record route. This catches:
                    - middle/Cmd-click links that legacy producers built before
                      the URL builder was fixed
                    - externally shared / pasted links (email, Slack)
                    - copy-paste of a record id appended to an object URL */}
                <Route path=":objectName/:maybeRecordId" element={<ShorthandRecordRedirect />} />
                {/* Catch-all: render an explicit "not found" instead of a blank
                    page so users always know when a URL didn't resolve. */}
                <Route path="*" element={<RouteNotFound />} />
              </Routes>
                )}
                {/* objectstack#32685 — after the route's element in the same
                    boundary: shown in the commit that shows the route, never
                    while it is suspended. */}
                <RouteSlotShown onShownChange={setRouteSlotShown} />
              </RouteFader>
            </Suspense>
          </PageErrorBoundary>
          {recordFormOnItsWay && (
            <RecordFormOpening objectDef={formObjectDef} flow={editingRecord ? 'edit' : 'create'} onClose={closeRecordForm} />
          )}
          {formObjectDef && recordFormMounted && (
            // objectstack#35403 — an edit draws the record's owner read-only,
            // with Change Owner beside it where the caller may transfer it.
            <ConsoleFormOwnerLine>
            <DesignModeRecordForm
              key={`${formObjectDef.name}:${editingRecord?.id || 'new'}`}
              lockedBy={formLockedBy}
              onCloseGuardChange={onRecordFormCloseGuard}
              // The definition this host already holds, so the dialog opens at
              // its final width (objectstack#42904).
              objectDef={formObjectDef}
              schema={{
                type: 'object-form',
                formType: 'modal',
                objectName: formObjectDef.name,
                mode: editingRecord ? 'edit' : 'create',
                recordId: editingRecord?.id,
                focusField: overlayFocusField,
                // Child create task (objectstack-ai/objectstack#2604 D3): pre-link the parent from the
                // `formLink` URL param (refresh-safe — the link survives).
                // Otherwise a create seeded by its opener (objectui#12291 — the
                // calendar's empty-day hand-off) opens with the values its
                // history entry carries. Each is handed as the object it is,
                // never a merge rebuilt per render: the form re-seeds whenever
                // `initialValues` is a new object.
                // objectstack-ai/objectstack#36425 — the dialog lays out by the
                // object's field groups and follows its fields' rules. No
                // internal form view is read: not its sections, tabs, subforms,
                // `modalSize`, buttons, layout or `defaults`. What the layout
                // carries is the field groups' inline child collections
                // (master-detail) and the derived phone size.
                //
                // The size: objectstack-ai/objectstack#2604 D1 — create/edit follow
                // the flow-surface derivation. This host calls it with no
                // `viewport`, so it gets the desktop answer, a bounded modal
                // (`size: 'auto'`) for field-heavy and light objects alike
                // (objectstack-ai/objectstack#23734, objectui#12592); a phone gets
                // ModalForm's full-screen sheet below `sm`. A derived `'full'`
                // stays full (`resolveRecordFormModalLayout`). Child tasks size
                // to the CHILD object's def.
                ...resolveRecordFormModalLayout(
                  formObjectDef as any,
                  deriveRecordFlowSurface(
                    formObjectDef,
                    isChildFormTask
                      ? (editingRecord ? 'child-edit' : 'child-create')
                      : (editingRecord ? 'edit' : 'create'),
                  ).size,
                ),
                title: editingRecord
                  ? t('form.editTitle', { object: servedObjectLabel(formObjectDef, language, objectLabel) })
                  : t(overlayDuplicate ? 'form.duplicateTitle' : 'form.createTitle', { object: servedObjectLabel(formObjectDef, language, objectLabel) }),
                notice: duplicateNotice,
                open: recordFormShown,
                onOpenChange: (open: boolean) => { if (!open) closeRecordForm(); },
                // The list the form may draw: `recordFormFieldNames`, the same
                // gate `RecordFormPage` runs. It reads the static `hidden` only
                // (objectui#6514's declared keys; the refused `visible` is not
                // read). A field's `visibleWhen` is evaluated by the form, where
                // the record is bound — evaluated here, with no record, a
                // `has()`-guarded predicate dropped the field before the form
                // could draw it, and a form laid out from `fieldGroups` draws
                // only listed fields. A create leaves out a field declaring
                // `showOnCreate: false` (`isFieldAskedOnFlow`,
                // objectstack-ai/objectstack#36425); an edit lists it.
                fields: recordFormFieldNames(formObjectDef.fields, editingRecord ? 'edit' : 'create'),
                onSuccess: handleRecordFormSuccess,
                onCancel: handleDialogCancel,
                // The footer's 「Create more」 switch on a create, for the
                // list's 「New」 and a related list's child create alike
                // (objectstack-ai/objectstack#35980). ModalForm shows it on a
                // create only. A copy is one record, so its form offers no next
                // one (objectstack#43804).
                createMore: !overlayDuplicate,
                // The dialog's own buttons and labels (`resolveRecordFormChrome`,
                // objectstack-ai/objectstack#36425: no form view's `buttons`,
                // `layout` or `defaults`). A create's opening values: the
                // `formLink` pre-link (objectstack-ai/objectstack#2604 D3,
                // refresh-safe), else the values its opener's history entry
                // carries (objectui#12291); each handed on as the object it is,
                // as the form re-seeds on a new `initialValues`.
                ...resolveRecordFormChrome({
                  flow: editingRecord ? 'edit' : 'create',
                  submitText: editingRecord
                    ? t('form.update', { defaultValue: 'Update' })
                    : t('form.create', { defaultValue: 'Create' }),
                  cancelText: t('common.cancel'),
                  createValues: editingRecord ? undefined : formLinkValues ?? overlayCreateValues,
                }),
                ...(formLockedFields ? { customFields: formLockedFields } : {}),
              }}
              dataSource={formDataSource ?? undefined}
            >
              <RouteSlotShown onShownChange={setRecordFormCodeDrawn} />
            </DesignModeRecordForm>
            </ConsoleFormOwnerLine>
          )}
      </ConsoleLayout>
      </ConsoleFormSaveQuestion>
      </UnitCompanyChangeHost>
      </FormCompanyFieldHost>
      </AgentRunLinkHost>
      </RecordDuplicateContext.Provider>
      </RecordPageDrawerOpenProvider>
      </RecordDrawerOpeningProvider>
      </FilterScopeProvider>
    </ExpressionProvider>
  );
}

// objectui#12113 — a `component` entry lands too: its URL is the one the
// sidebar follows, through `buildItemRoute` → `resolveHref`. Without it the
// Studio app, whose navigation is all `component` entries, had no landing at
// all.
const WORKING_LANDING_TYPES: ReadonlySet<string> = new Set(['object', 'page', 'dashboard', 'report', 'component']);
// objectstack-ai/objectstack#29678 — the last resort: a `doc` entry opens the
// in-app docs portal (`/docs/BOOK[/DOC]` under the app, `resolveHref`).
const DOC_LANDING_TYPES: ReadonlySet<string> = new Set(['doc']);

/** Whether a landing route is a page of the app's documentation, which draws no app menu. */
function landsInDocs(landing: string): boolean {
  return /^docs(?:[/?#]|$)/.test(landing);
}

/**
 * objectstack#46632 — whether this visit to the app's root is somebody coming
 * back from its documentation: 「Back to APP」 there says so in the history
 * entry (`cameFromAppDocs`, `AppDocsBackLink` in `apps/console`).
 */
function cameFromAppDocs(state: unknown): boolean {
  return !!state && typeof state === 'object' && (state as { cameFromAppDocs?: unknown }).cameFromAppDocs === true;
}

function findFirstRoute(items: any[], ctx?: NavTemplateContext, types: ReadonlySet<string> = WORKING_LANDING_TYPES): string {
  if (!items || items.length === 0) return '';
  for (const item of items) {
    if (types.has(item.type)) {
      const route = buildItemRoute(item, ctx);
      if (route) return route;
      continue;
    }
    if (item.type === 'group' && item.children) {
      const childRoute = findFirstRoute(item.children, ctx, types);
      if (childRoute !== '') return childRoute;
    }
  }
  return '';
}

// Build the per-item route segment without recursing through groups — the
// caller has already picked the item and just needs to know how to address
// it. Delegates to the layout package's resolveHref() so
// `recordId`/`recordMode`/`componentRef` semantics stay consistent with the
// sidebar.
function buildItemRoute(item: any, ctx?: NavTemplateContext): string {
  if (!item) return '';
  if (item.type === 'url' || item.type === 'action' || item.type === 'separator' || item.type === 'group') return '';
  const { href, external } = resolveHref(item, '', ctx);
  if (external || !href || href === '#') return '';
  // resolveHref returns leading-slash paths (`/sys_user/...`); the
  // Navigate target inside <Routes basename="/apps/:appName"> wants a
  // *relative* path so it composes with the app base.
  return href.replace(/^\//, '');
}

/**
 * Resolves the route to navigate to when the user lands on the bare
 * `/console/apps/:appName` URL.
 *
 * The app's declared per-audience landing comes first (`AppSchema.landing`,
 * objectstack-ai/objectstack#28022, ruling record 6545223246, letter A): the
 * first entry whose `visible` holds for this member, asked with the
 * navigation's own `visible` evaluator, opens the navigation entry its `item`
 * names, when the member is shown that entry. The rules, the predicate's scope
 * and what a fault does are `resolveDeclaredLandingRoute`'s
 * (`appDeclaredLanding.ts`).
 *
 * With no declared landing, or none that lands, the app's landing page is its
 * FIRST reachable navigation item, in `order`, among the entries the member is
 * shown (`navigation` arrives already gated, objectui#12426) — `findFirstRoute`
 * walks groups and lands on an `object`, `page`, `dashboard`, `report` or
 * `component` entry (objectui#12113 added `component`). It skips the item
 * types that address nothing inside the app (`url`, `separator`, `action`).
 * The walk covers every tree the member is shown: each `areas[].navigation` in
 * order, so an app whose entries live only under `areas` lands too
 * (objectstack-ai/objectstack#29771), and the top-level `navigation` only when
 * no area lands, on a `doc` entry included. Entries other packages contribute
 * fold into `navigation`, and an app with areas does not open on one of those
 * while an area has a page (objectstack#46266).
 * A `doc` entry is passed over there: a working entry outranks reading
 * material, so an app whose first entry is its manual still opens on its first
 * working entry. Only when no entry lands does the root open the FIRST `doc`
 * entry the member is shown, in the in-app docs portal
 * (objectstack-ai/objectstack#29678): an app whose navigation holds only docs
 * used to render an empty `main`. That doc is gated as a declared `doc`
 * landing is (objectstack-ai/objectstack#28450): by the server's audience gate
 * on the app read and on the doc read, not by the sidebar's doc-readability
 * answer, which is a lazy list read the root would have to wait on. Which app
 * the ROOT lands on is a separate question, decided by `isDefault`.
 *
 * The retired `app.homePageId` (spec 17.0.0, objectstack#4667) is not read: it
 * was an id cross-reference that fell back to the first item in silence when
 * it dangled. A `landing` entry's `item` is refused at parse when it names no
 * entry of the app (`checkAppLandingItems`), so it cannot dangle.
 */
function resolveLandingRoute(
  app: { landing?: unknown } | null | undefined,
  shownAreas: readonly NavigationItem[][],
  shownNavigation: NavigationItem[],
  evaluateVisibility: LandingVisibilityEvaluator,
  ctx?: NavTemplateContext,
): string {
  const declared = resolveDeclaredLandingRoute(
    app?.landing,
    [...shownAreas, shownNavigation],
    evaluateVisibility,
    (item) => buildItemRoute(item, ctx),
  );
  if (declared) return declared;
  for (const trees of [shownAreas, [shownNavigation]]) {
    const route = firstRouteAcross(trees, ctx) || firstRouteAcross(trees, ctx, DOC_LANDING_TYPES);
    if (route) return route;
  }
  return '';
}

/**
 * objectstack-ai/objectstack#29771 — the first route of `types` across every
 * given tree, in order: an app's areas as authored, or its top-level
 * `navigation`. The preference holds across the areas, not per area: a working
 * entry in any area outranks a `doc` entry in another, as it does inside one
 * tree (#29678). The sidebar elects
 * the area that holds the landed entry (`electSidebarArea`), so a landing in a
 * later area opens with that area active.
 */
function firstRouteAcross(
  shownTrees: readonly NavigationItem[][],
  ctx?: NavTemplateContext,
  types: ReadonlySet<string> = WORKING_LANDING_TYPES,
): string {
  for (const tree of shownTrees) {
    const route = findFirstRoute(tree ?? [], ctx, types);
    if (route) return route;
  }
  return '';
}

/**
 * objectstack-ai/objectstack#27450 — the landing target with the search and
 * hash the app-root URL arrived with carried onto it. The URL overlays
 * (`?palette=1`, `?recordId=`, `?form=`, `urlParams.ts`) live in the query, so
 * a redirect that rebuilt the URL from the landing alone dropped the overlay a
 * deep link asked for before anything read it.
 *
 * A landing that has a query of its own (a `page` entry's `params`, an
 * `object` entry's `filters`) keeps it, and the two MERGE: a key the arriving
 * URL names replaces the landing's values for that key, never doubles them —
 * the link is the more specific ask. With nothing arriving the target is
 * returned untouched; with no query on the landing the arriving search is
 * appended as written.
 */
function carryQueryOntoLanding(target: string, search: string, hash: string): string {
  const hashAt = target.indexOf('#');
  const beforeHash = hashAt >= 0 ? target.slice(0, hashAt) : target;
  const carriedHash = hash || (hashAt >= 0 ? target.slice(hashAt) : '');
  if (!search || search === '?') return `${beforeHash}${carriedHash}`;
  const queryAt = beforeHash.indexOf('?');
  if (queryAt < 0) return `${beforeHash}${search}${carriedHash}`;
  const params = new URLSearchParams(beforeHash.slice(queryAt + 1));
  const arriving = new URLSearchParams(search);
  for (const key of new Set(arriving.keys())) params.delete(key);
  arriving.forEach((value, key) => params.append(key, value));
  return `${beforeHash.slice(0, queryAt)}?${params.toString()}${carriedHash}`;
}

/**
 * Stands in for a record id a pending read has not answered yet, in the app
 * root's undecided landing only (objectstack#41604). Never navigated to.
 */
const PENDING_RECORD_ID = '-';

/**
 * The app root (`/apps/:appName`): navigates to the app's landing, or says the
 * member has nothing here.
 *
 * The landing is the first entry THIS MEMBER is shown (objectui#12426): the
 * tree is read through `navEntriesShownToMember` with the gates
 * `useNavMemberGates` builds, the very gates `UnifiedSidebar` draws with: the
 * `visible` evaluation, `requiredPermissions`, the runtime-capability gates and
 * the object-read prune. It used to read the SERVED tree, so a member whose
 * first entry the sidebar hid was sent to it anyway: on HotCRM a
 * `service_agent` landed on a dashboard built on an object they may not read,
 * with no active sidebar entry.
 *
 * An entry whose API `dataSource` read is still pending is hidden by those
 * gates (objectui#13029), but it is not decided yet (objectui#13097). So the
 * landing is asked twice: over the trees as the member is shown them now, and
 * over the trees as they would be shown if every pending entry were shown once
 * it answers. When the two disagree, on the landing route or on whether the
 * app shows this member anything, a pending read ahead of the first decided
 * entry could still change the answer: the root holds on a skeleton, neither
 * navigating nor saying "nothing here", and lands when the reads answer. A
 * failed read hides its entry, and the landing moves on. An app with no bound
 * entry, or whose first decided entry comes before every pending one, gets the
 * same answer twice and lands on first render, as before.
 *
 * It is a component, not an expression in `AppContent`'s render, because the
 * `visible` evaluator is the `ExpressionProvider` mounted INSIDE that render;
 * read from `AppContent` itself it would be an outer one, not the sidebar's.
 */
function AppRootLanding({
  app,
  ctx,
  setupPath,
  canonicalRoot,
}: {
  app: any;
  ctx: NavTemplateContext;
  setupPath: string | null;
  /**
   * objectstack#40661 — the app's one address when the URL reached this root
   * through the app's name alias, else `null`. The root then moves onto it
   * itself, and the move and the landing are one redirect: straight to the
   * landing on the app's address. A root that opens no landing moves to the
   * address's root; one still deciding holds, and moves when it lands.
   */
  canonicalRoot: string | null;
}) {
  const gates = useNavMemberGates();
  // objectstack#41604 — an entry's own bound value gives its `recordId`'s `{data}`.
  // objectstack#47788 — an entry that names a value which does not exist is no landing.
  const contextSelectorIds = declaredSelectorIds(app);
  const landingCtx: NavTemplateContext = { ...ctx, contextSelectorIds, entryData: gates.entryData };
  const location = useLocation();
  // objectstack#35881 — on a phone the app's root is the app's home: its whole
  // menu, drawn by the sidebar into this page (`PhoneAppHome`), rather than a
  // redirect to its first entry. Read synchronously, so the first frame does
  // not start a redirect a phone would then undo.
  const phone = usePhoneViewport();
  // objectstack#46560, objectstack#46639 — on a desktop and on a phone the
  // workbench's root is the home itself: its fixed entry, which no override of the app's menu, no declared landing
  // and no permission set takes away.
  const desktopHome = useDesktopHome();
  // objectstack#40661 — on the name alias, a root that opens no landing moves
  // onto the app's address as it renders, search, hash and state kept.
  const onAddress = (page: ReactNode): ReactNode =>
    canonicalRoot ? (
      <>
        {page}
        <Navigate to={`${canonicalRoot}${location.search}${location.hash}`} replace state={location.state} />
      </>
    ) : (
      page
    );
  if ((desktopHome || phone) && isWorkbenchApp(app)) {
    const target = canonicalRoot ? `${canonicalRoot.replace(/\/+$/, '')}/${WORKBENCH_HOME_ROUTE}` : WORKBENCH_HOME_ROUTE;
    return <RedirectWithRouteSkeleton to={carryQueryOntoLanding(target, location.search, location.hash)} replace recordsLanding />;
  }
  // objectstack#25338 — an app that names objects, none of which this member
  // may read, has nothing for them: its dashboards and pages would answer a
  // grid of "You don't have access" tiles. Say so once, before any landing is
  // chosen. The verdict is the object-read prune's own (`gates.can`), already
  // held for the whole shell, so nothing here waits on a read.
  if (appNamesOnlyUnreadableObjects(app, gates.can)) {
    return onAddress(<AppNoAccessEmptyState app={app} setupPath={setupPath} reason="no-readable-object" />);
  }
  const navigation = navEntriesShownToMember(app?.navigation || [], gates);
  const areas = (app?.areas || []) as Array<{ navigation?: NavigationItem[] } | null | undefined>;
  const shownApp = {
    navigation,
    areas: areas.map((area) => ({ navigation: navEntriesShownToMember(area?.navigation || [], gates) })),
  };
  // objectstack-ai/objectstack#28022 — a declared landing entry may name an
  // entry of any tree the member is shown, the areas first (objectstack#46266).
  const landing = resolveLandingRoute(
    app,
    shownApp.areas.map((area) => area.navigation),
    navigation,
    gates.evaluateVisibility,
    landingCtx,
  );
  // objectui#13097 — the same questions, as if every pending read showed its
  // entry. A different answer means a pending read is still deciding it.
  const undecided = navEntriesShownOncePendingReadsShow(app?.navigation || [], gates);
  const undecidedApp = {
    navigation: undecided,
    areas: areas.map((area) => ({ navigation: navEntriesShownOncePendingReadsShow(area?.navigation || [], gates) })),
  };
  const undecidedLanding = resolveLandingRoute(
    app,
    undecidedApp.areas.map((area) => area.navigation),
    undecided,
    gates.evaluateVisibility,
    // A record a pending read has not named yet is still a landing of its own:
    // without the stand-in it would have no route, and the root would land on
    // the next entry before the read answers.
    {
      ...landingCtx,
      entryData: (item) => (gates.readEntry(item).status === 'pending' ? PENDING_RECORD_ID : gates.entryData(item)),
    },
  );
  // objectstack#35881 — a phone never redirects to an entry: the menu is the
  // page. An app that shows this member no entry, now or once its pending
  // reads answer, still says so.
  if (phone) {
    if (appServesNoNavigation(shownApp) && appServesNoNavigation(undecidedApp)) {
      return onAddress(<AppNoAccessEmptyState app={app} setupPath={setupPath} />);
    }
    return onAddress(<PhoneAppHome basePath={location.pathname.replace(/\/+$/, '')} />);
  }
  if (
    undecidedLanding !== landing ||
    (!landing && appServesNoNavigation(shownApp) !== appServesNoNavigation(undecidedApp))
  ) {
    // objectstack#39926 — shaped like the landing the pending reads would
    // choose, which the redirect below then keeps.
    const pendingTarget = carryQueryOntoLanding(undecidedLanding || landing, location.search, location.hash);
    return <RouteMetadataSkeleton kind={skeletonKindForTarget(pendingTarget)} testId="app-landing-pending" />;
  }
  // objectstack#46632 — an app that opens on its documentation has no other way
  // to its menu, which the docs pages do not draw: whoever comes back from them
  // gets the app's frame, menu and all, not the document they left.
  if (landsInDocs(landing) && cameFromAppDocs(location.state)) {
    return onAddress(<AppNoAccessEmptyState app={app} setupPath={setupPath} reason="menu-after-docs" />);
  }
  // objectstack-ai/objectstack#27450 — search and hash carry over, as on the
  // other URL-rewrite redirects in this file. objectstack#39926 — the slot
  // keeps a skeleton shaped like the landing until it draws, never a bare
  // `<Navigate>`, which empties the slot for the hand-off.
  // objectstack#39928 — and keeps that kind for the next load's app root.
  // objectstack#40661 — on the name alias, built on the app's address: one
  // redirect, never a landing on the alias that would need a move of its own.
  if (landing) {
    const onRoot = canonicalRoot && !landing.startsWith('/') ? `${canonicalRoot.replace(/\/+$/, '')}/${landing}` : landing;
    return <RedirectWithRouteSkeleton to={carryQueryOntoLanding(onRoot, location.search, location.hash)} replace recordsLanding />;
  }
  // objectui#12079 — an app that shows this member NO navigation (every entry
  // gated away from them, or none served at all) is an app they have no access
  // in yet. Say so, and offer Setup to a caller who can grant access: the
  // same `isWorkspaceAdmin` read the no-app empty state gates its Setup button
  // on, and the same Setup URL the `/setup` deep link resolves. The question is
  // asked of the trees as this member is shown them (objectui#12426), so a
  // member who can see no entry gets this answer, never a page the sidebar
  // hides.
  if (appServesNoNavigation(shownApp)) {
    return onAddress(<AppNoAccessEmptyState app={app} setupPath={setupPath} />);
  }

  // objectstack-ai/objectstack#29771 — a navigation with no in-app landing:
  // every entry the member is shown, in `navigation` and in every area, is a
  // `url` or `action` link (a working or `doc` entry anywhere would have
  // landed). The root has no page of its own to open, so it says the app opens
  // from its menu, instead of the empty `main` it used to render. The member
  // does have access here, so the screen offers no Setup link. Before
  // objectui#12113 this fell through to the Studio app's overview.
  return onAddress(<AppNoAccessEmptyState app={app} setupPath={setupPath} reason="menu-only" />);
}

/**
 * Heuristic: distinguish a record id from a route fragment.
 *
 * Record ids in this system are URL-safe slugs (alnum + `_` / `-`), typically
 * 8+ chars (often 16+). They never collide with reserved second-segment
 * keywords used by the route table (`new`, `view`, `record`, `dashboard`,
 * `report`, `page`, `design`, `search`, `create-app`, `edit-app`).
 */
const RESERVED_SECOND_SEGMENTS = new Set([
  'new', 'view', 'record', 'edit',
  'dashboard', 'report', 'page',
  'design', 'search', 'create-app', 'edit-app',
  'metadata',
]);

function looksLikeRecordId(segment: string | undefined): boolean {
  if (!segment) return false;
  if (RESERVED_SECOND_SEGMENTS.has(segment)) return false;
  // Allow URL-safe slug chars; reject anything with `/`, `?`, `#`, spaces.
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) return false;
  // Most record ids are at least 6 chars (UUID, ULID, nanoid all >=8).
  return segment.length >= 6;
}

/**
 * objectstack ADR-0146 D1 (N-28) — a Setup metadata route. Setup carries no
 * metadata editor and no metadata catalog, so every route but the datasource's
 * opens Studio's "All metadata" area on the same page, query kept
 * (`setupMetadataStudioPath`). The datasource stays in Setup (D1): its URLs
 * render `children`, the metadata-admin page they always rendered.
 */
function SetupMetadataRoute({ children }: { children?: ReactNode }) {
  const location = useLocation();
  const rest = setupMetadataRest(location.pathname) ?? '';
  // objectstack#37565 — the environment directory is Setup's page only for whoever may open Setup.
  const setupAccess = holdsSetupAccess(usePermissions().systemPermissions);
  const target = setupMetadataStudioPath(rest, location.search, location.hash, setupAccess);
  if (target === null) return <>{children ?? <RouteNotFound />}</>;
  return <Navigate to={target} replace />;
}

/**
 * A bookmark of the retired Setup › Packaged automation page (objectstack
 * ADR-0146 D11) opens Studio's Automations pillar, where a packaged flow's
 * switch and New similar are, the query kept (`packagedAutomationStudioPath`).
 */
function PackagedAutomationRedirect() {
  const location = useLocation();
  return <Navigate to={packagedAutomationStudioPath(location.search, location.hash)} replace />;
}

/**
 * A bookmark of the retired Setup › Packaged Actions page (objectstack#34724)
 * opens Studio: the named app's Data pillar, else the Studio landing
 * (`packagedActionsStudioPath`).
 */
function PackagedActionsRedirect() {
  const location = useLocation();
  return <Navigate to={packagedActionsStudioPath(location.search, location.hash)} replace />;
}

/**
 * Translates pre-refactor metadata admin URLs
 * (`/apps/:app/component/metadata/resource/:name?type=:type`,
 *  `/apps/:app/component/metadata/directory`). A datasource URL lands on the
 * REST-style shape Setup still serves (`/apps/:app/metadata/datasource/:name`);
 * every other one opens Studio's "All metadata" area in one hop, the query it
 * carried kept (objectstack ADR-0146 D1, `setupMetadataStudioPath`).
 */
function LegacyMetadataRedirect({ mode }: { mode: 'directory' | 'resource' }) {
  const location = useLocation();
  const appBase = location.pathname.replace(/\/component\/metadata\/.*$/, '');
  const sp = new URLSearchParams(location.search);
  const type = mode === 'resource' ? (sp.get('type') ?? '') : '';
  sp.delete('type');
  const tail = mode === 'resource'
    ? (location.pathname.match(/\/component\/metadata\/resource(\/.*)?$/)?.[1] ?? '').replace(/^\/+/, '')
    : '';
  const rest = type ? [encodeURIComponent(type), tail].filter(Boolean).join('/') : '';
  // objectstack#37565 — the environment directory is Setup's page only for whoever may open Setup.
  const setupAccess = holdsSetupAccess(usePermissions().systemPermissions);
  const target = setupMetadataStudioPath(rest, mode === 'directory' ? location.search : sp.toString(), location.hash, setupAccess);
  if (target === null) {
    return <Navigate to={`${appBase}/metadata/${rest}${location.hash}`} replace />;
  }
  return <Navigate to={target} replace />;
}

/**
 * Redirects `/apps/:appName/:objectName/:recordId` shorthand to the
 * canonical `/apps/:appName/:objectName/record/:recordId` so externally
 * shared / pasted links work, and legacy URL producers that built the
 * shorthand keep functioning.
 */
function ShorthandRecordRedirect() {
  const { objectName, maybeRecordId } = useParams();
  const location = useLocation();
  if (objectName && looksLikeRecordId(maybeRecordId)) {
    const target = `${location.pathname.replace(/\/$/, '').replace(`/${maybeRecordId}`, `/record/${maybeRecordId}`)}${location.search}${location.hash}`;
    return <Navigate to={target} replace />;
  }
  return <RouteNotFound />;
}

/**
 * Visible "not found" fallback rendered for any unmatched URL inside the
 * console app shell. Previously these URLs produced a fully blank content
 * area with no indication that anything had gone wrong — users would think
 * the app had crashed. The shared `NotFoundState` with two ways out, back in
 * the history and to Home, turns an opaque failure into a recoverable one.
 */
function RouteNotFound() {
  const navigate = useNavigate();
  const homePath = useHomePath();
  const { t } = useObjectTranslation();
  return (
    <NotFoundState
      testId="route-not-found"
      className="p-8"
      title={t('console.notFound.title', { defaultValue: 'Page not found' })}
      description={t('console.notFound.description', {
        defaultValue: 'The URL you followed does not match any view in this app.',
      })}
      actions={
        <>
          <Button variant="outline" onClick={() => navigate(-1)} data-testid="route-not-found-back">
            {t('console.notFound.back', { defaultValue: 'Go back' })}
          </Button>
          <BackToHomeButton testId="route-not-found-home" to={homePath} />
        </>
      }
    />
  );
}

/**
 * objectui#12809 — whether the record-form overlay is open in the URL. Its
 * object definition comes from the `object` bucket on every route.
 */
function searchParamsHasRecordForm(search: string): boolean {
  const sp = new URLSearchParams(search);
  return sp.has(RECORD_FORM_PARAM) || sp.has(RECORD_FORM_OBJECT_PARAM);
}

/** The query without the record-form overlay's params: what the route under the form reads. */
function withoutRecordFormParams(search: string): string {
  const sp = new URLSearchParams(search);
  for (const param of [RECORD_FORM_PARAM, RECORD_FORM_OBJECT_PARAM, RECORD_FORM_LINK_PARAM]) sp.delete(param);
  return sp.toString();
}

/**
 * objectstack#32685 — reports whether the route slot's element is shown: from
 * the commit that shows it until it is hidden (unmounted, or suspended).
 * objectstack#44504 — and, inside the record form's boundary, whether the
 * form's code is in.
 */
function RouteSlotShown({ onShownChange }: { onShownChange: (shown: boolean) => void }) {
  useLayoutEffect(() => {
    onShownChange(true);
    return () => onShownChange(false);
  }, [onShownChange]);
  return null;
}

/**
 * objectstack#27626 — whether the record drawer is open in the URL. Over a
 * scoped route it reads the whole registry beside the scope.
 */
function searchParamsHasRecordDrawer(search: string): boolean {
  return new URLSearchParams(search).has(RECORD_DRAWER_PARAM);
}

/**
 * objectstack#27626 — the scope's objects, each the same document, then the
 * registry's objects the scope does not hold. The scope itself while the
 * registry adds nothing.
 */
function joinRegistryToScope(scope: any[], registry: any[]): any[] {
  const held = new Set(scope.map((o: any) => o?.name));
  const extra = registry.filter((o: any) => !held.has(o?.name));
  return extra.length > 0 ? [...scope, ...extra] : scope;
}

const NO_OBJECTS: any[] = [];

/**
 * objectui#12809 — whether every bucket in `readsKey` (comma-joined) has
 * answered: ready, or failed (a failure is an answer the route renders).
 *
 * A bucket that answered once and is now refetching (a `refresh()`, a lapsed
 * TTL) keeps its items while it loads, so it still counts: the route stays
 * mounted instead of dropping to a skeleton. A bucket back at `idle` (an
 * organization switch or an `invalidate` dropped its items) waits again.
 *
 * A provider without `ensureType` / `getTypeStatus` (test doubles, hosts on an
 * older context) has nothing to wait on: settled, as the old preload read it.
 */
function useLazyMetadataSettled(
  readsKey: string,
  ensureType: ((type: string) => Promise<unknown>) | undefined,
  getTypeStatus: ((type: string) => string) | undefined,
): boolean {
  const answered = useRef(new Set<string>());
  const types = readsKey ? readsKey.split(',') : [];
  const statuses = types.map((type) => getTypeStatus?.(type) ?? 'idle');
  // Asked from an effect, never from render (the provider bumps its context
  // when an answer lands). Re-asked whenever one of them is back at `idle`.
  const idleKey = types.filter((_, i) => statuses[i] === 'idle').join(',');
  useEffect(() => {
    if (!ensureType) return;
    for (const type of readsKey.split(',')) if (type) void ensureType(type);
  }, [readsKey, idleKey, ensureType]);

  if (!ensureType || !getTypeStatus || types.length === 0) return true;
  let settled = true;
  types.forEach((type, i) => {
    const status = statuses[i];
    if (status === 'ready' || status === 'error') answered.current.add(type);
    else if (status === 'idle') answered.current.delete(type);
    if (!answered.current.has(type)) settled = false;
  });
  return settled;
}

/** A record pointer a child create opens locked to: the pair's two fields and the record they name. */
export interface LockedRecordPointer {
  /** The pair's id half (`record_id`). */
  field: string;
  /** The pair's object half (`object_name`), the id half's `referenceVia`. */
  via: string;
  objectName: string;
  recordId: string;
}

/** One field definition, in either `fields` shape (record or array). */
function fieldDefOf(fields: unknown, name: string): Record<string, any> | undefined {
  if (Array.isArray(fields)) return fields.find((f: any) => f && f.name === name);
  if (!fields || typeof fields !== 'object' || !Object.prototype.hasOwnProperty.call(fields, name)) return undefined;
  const def = (fields as Record<string, unknown>)[name];
  return def && typeof def === 'object' ? (def as Record<string, any>) : undefined;
}

/**
 * objectstack#40888 — the record pointer a child create opens LOCKED to: the
 * `formLink` pair (the first pair is the link, objectstack#37246) when its
 * field is the id half of a record pointer (`referenceVia` on a `text` field)
 * and the object half is seeded beside it. `undefined` for any other link,
 * which the form keeps editable.
 */
export function lockedRecordPointerOf(
  fields: unknown,
  linkValues: Record<string, string> | undefined,
): LockedRecordPointer | undefined {
  if (!linkValues) return undefined;
  const [field] = Object.keys(linkValues);
  if (!field) return undefined;
  const def = fieldDefOf(fields, field);
  const via = def && def.type === 'text' && typeof def.referenceVia === 'string' ? def.referenceVia : undefined;
  if (!via || via === field) return undefined;
  const objectName = linkValues[via];
  const recordId = linkValues[field];
  if (typeof objectName !== 'string' || objectName === '' || typeof recordId !== 'string' || recordId === '') return undefined;
  return { field, via, objectName, recordId };
}

/**
 * objectstack#40888 — the form's own definitions of a locked pair
 * (`customFields`, which win over the object's by name): the id half drawn as
 * the record it names — a read-only `lookup` to the pair's object, so the form
 * shows that record's name, never its id — with the read-only sentence under
 * it, and the object half not drawn. Both keep the values the form opens
 * with, and a hidden field's value is still written.
 */
export function lockedRecordPointerFields(
  pointer: LockedRecordPointer,
  label: string,
  lockedText: string,
): FormField[] {
  return [
    {
      name: pointer.field,
      label,
      type: 'lookup',
      reference: pointer.objectName,
      readonly: true,
      description: lockedText,
    },
    { name: pointer.via, type: 'text', hidden: true },
  ];
}
