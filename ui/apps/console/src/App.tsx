/**
 * ObjectStack Console — fork-ready runtime console template.
 *
 * Owns the full route tree including unauthenticated auth surfaces
 * (login, register, forgot/reset password, verify-email, setup,
 * oauth/consent, auth/device, accept-invitation). The legacy Account
 * SPA at `/_account/*` is being retired — these routes now live here
 * in the Console SPA so a single bundle covers the whole experience.
 *
 * Console-specific extras (system / settings / legacy metadata editor)
 * are injected via {@link AppContent}, which wraps `DefaultAppContent`
 * with extra `<Route>` children.
 */

import { lazy, Suspense, useCallback, useEffect, useMemo } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet, matchPath, useLocation, useNavigate } from 'react-router-dom';
import { useNativeHostRouting } from '@object-ui/mobile';
import { AuthProvider, useAuth, createAuthenticatedFetch } from '@object-ui/auth';
import { UploadProvider } from '@object-ui/fields';
import { createObjectStackUploadAdapter } from '@object-ui/data-objectstack';
import {
  AiAddressRedirect,
  ConsoleShell,
  RequireAiSurface,
  RequireOrganization,
  SystemRedirect,
  ConsoleToaster,
  LoadingScreen,
  DefaultHomeLayout,
  DocsPortalShell,
  RouteMetadataSkeleton,
  DefaultHomePage,
  DefaultOrganizationsLayout,
  DefaultOrganizationsPage,
  DefaultOrganizationLayout,
  DefaultMembersPage,
  DefaultInvitationsPage,
  DefaultSettingsPage,
  DefaultAcceptInvitationPage,
  useMetadata,
} from '@object-ui/app-shell';

import { AppContent, ConsolePermissionsRequest, ConsolePermissionsScope } from './AppContent';
import { FirstRunChecklist, type FirstRunChecklistPlacement } from './pages/settings/FirstRunChecklist';
import { FirstRunChecklistSourceWatch } from './pages/settings/firstRunChecklistState';
import { publishAuthState } from './i18nSession';
import { FaviconSync } from './components/FaviconSync';
import { RootLandingRedirect } from './components/RootLandingRedirect';
import { LinkRefusalNotice } from './components/LinkRefusalNotice';
import { ProtectedRoute } from './components/ProtectedRoute';
import { studioRoutes } from './components/StudioRoute';
import { SetupRoute } from './components/SetupRoute';
import { UnmatchedRoute } from './components/UnmatchedRoute';
import { nativeShellRouteTarget } from './nativeShellRoute';
import { useNativePushRegistration } from './nativePushRegistration';
import { FormPage } from './components/FormPage';
import { InternalFormRoute } from './components/InternalFormRoute';
import { FilePageHost } from './components/FilePageHost';
import { MetadataHmrReloader } from './components/MetadataHmrReloader';

/*
 * Package documentation portal (ADR-0046 section 6), lazy on purpose.
 *
 * Nothing on a normal console page load visits /docs, and `DocPage` is the
 * only console-owned module that reaches `@object-ui/plugin-markdown`. These
 * four therefore belong behind a lazy boundary.
 *
 * `AppContent.tsx` already lazy-imports `DocsLayout` / `DocsSlug` / `DocPage`
 * for the app-scoped `/apps/:packageId/docs` tree (ADR-0048). Importing the
 * same three STATICALLY here put them in the eager graph anyway, so that
 * `import()` moved nothing -- three `INEFFECTIVE_DYNAMIC_IMPORT` warnings on
 * every build (objectui#5467). Both sides must stay lazy: a static import on
 * either one silently re-defeats the split for BOTH, and the only signal is a
 * build warning that fails nothing.
 *
 * `DocsIndex` is lazy here for the same reason even though it carried no
 * warning (`AppContent` renders `AppDocsIndex` at that slot, so nothing
 * imported it dynamically). Left static it would keep `DocShell`,
 * `use-book-data` and `book-nav` eager on its own and the portal would only
 * half-leave the closure.
 */
const DocsLayout = lazy(() => import('./pages/DocsLayout'));
const DocsIndex = lazy(() => import('./pages/DocsIndex'));
const DocsSlug = lazy(() => import('./pages/DocsSlug'));
const DocPage = lazy(() => import('./pages/DocPage'));

/*
 * The public share page `/s/:token` renders the chat UI (`ChatbotEnhanced` and
 * everything it reaches in `@object-ui/plugin-chatbot`), so it is lazy for the
 * same reason (objectui#13410). The `/ai…` addresses no longer draw a page: they
 * open the console's chat drawer (objectstack#34608, `AiAddressRedirect`), whose
 * body loads the chat UI when it first renders.
 */
const SharedRecordPage = lazy(() => import('./pages/SharedRecordPage'));
// One file in a window of its own (objectstack#46121).
const FilePage = lazy(() => import('./pages/FilePage'));
// Dev-only page drawn with `ObjectGrid`: lazy, so the grid package stays off
// every first load.
const DevRowActions = lazy(() => import('./dev/DevRowActions'));

/*
 * The public auth pages and the dev harness pages are route-only: a signed-in
 * first screen draws none of them, so they load with their route instead of
 * riding every first load (objectstack#37572).
 *
 * The auth pages take NO `<Suspense>` of their own: they suspend into
 * `ConsoleShell`'s boundary, which also holds `NativeShellRouting`, so the
 * mobile shell's `ready()` still waits until the first route is on screen
 * (`/login` is the first route of a signed-out cold start). A boundary of
 * their own would commit the fallback and post `ready()` over it. The dev
 * pages sit behind `ProtectedRoute` and keep their own, as `DevRowActions`
 * above does.
 */
const LoginPage = lazy(() => import('./pages/auth/LoginPage').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('./pages/auth/RegisterPage').then((m) => ({ default: m.RegisterPage })));
const ForgotPasswordPage = lazy(() => import('./pages/auth/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import('./pages/auth/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })));
const SetPasswordPage = lazy(() => import('./pages/auth/SetPasswordPage').then((m) => ({ default: m.SetPasswordPage })));
const VerifyEmailPage = lazy(() => import('./pages/auth/VerifyEmailPage').then((m) => ({ default: m.VerifyEmailPage })));
const VerifyEmailPromptPage = lazy(() => import('./pages/auth/VerifyEmailPromptPage').then((m) => ({ default: m.VerifyEmailPromptPage })));
const OAuthConsentPage = lazy(() => import('./pages/auth/OAuthConsentPage').then((m) => ({ default: m.OAuthConsentPage })));
const DeviceAuthPage = lazy(() => import('./pages/auth/DeviceAuthPage').then((m) => ({ default: m.DeviceAuthPage })));
const DevMasterDetail = lazy(() => import('./dev/DevMasterDetail').then((m) => ({ default: m.DevMasterDetail })));
const DevLists = lazy(() => import('./dev/DevLists').then((m) => ({ default: m.DevLists })));
const DevModal = lazy(() => import('./dev/DevModal').then((m) => ({ default: m.DevModal })));
const DevLookup = lazy(() => import('./dev/DevLookup').then((m) => ({ default: m.DevLookup })));

const SERVER_URL = import.meta.env.VITE_SERVER_URL || '';
const AUTH_URL = `${SERVER_URL}/api/v1/auth`;

/**
 * Resolve the React Router basename from an explicit `<base href>` tag.
 *
 * The published Console build uses a relative Vite base (`./`) so the
 * same `dist/` works under any mount path. Hosts that embed the SPA
 * inject a `<base href="/path/">` into the served HTML (the framework
 * CLI does this automatically); standalone / dev runs have no `<base>`
 * and fall back to `'/'`.
 *
 * **Do not use `document.baseURI`** — when no `<base>` tag is present
 * it returns the *current document URL*, which would make the router
 * treat e.g. `/home` as its basename and cascade into `/home/home/home`
 * on every subsequent navigation.
 */
function resolveBasename(): string {
  try {
    if (typeof document === 'undefined') return '/';
    const baseEl = document.querySelector('base');
    const href = baseEl?.getAttribute('href');
    if (!href) return '/';
    const url = new URL(href, window.location.origin);
    const path = url.pathname.replace(/\/$/, '');
    return path || '/';
  } catch {
    return '/';
  }
}

const BASENAME = resolveBasename();

/**
 * Native shell mode: wires the router to the ObjectStack mobile shell when it
 * hosts this Console (`window.ObjectStackNative`, see `@object-ui/mobile`).
 *
 * Rendered beside `<Routes>`, inside `ConsoleShell`'s Suspense boundary, so
 * its first effect runs once the first route has committed, which is when
 * `ready()` is posted. Every navigation posts `routeChanged` with the router's
 * path, query and hash (the basename is already stripped), and the shell's
 * `objectstack-native:navigate` event moves this router instead of reloading
 * the page. `data-os-native-shell` on the root element names the platform, so
 * a stylesheet can tell shell mode apart. Without the bridge this renders
 * nothing and installs nothing.
 *
 * The shell's route is a push route, the notification's `actionUrl`, and is
 * never navigated verbatim (objectstack#29750): it is hosted the way the inbox
 * hosts that link (`nativeShellRouteTarget`). Inside an app it goes under the
 * app the URL names. Anywhere else (Home, a cold start) the route goes to the
 * router as given, and the catch-all's `UnmatchedRoute` hosts it once the app
 * list is loaded: under the app the person last had open while it is still
 * active, else the first active app. The shell's published `currentAppName` is
 * left to that guard because it is an app NAME, and only the app list turns a
 * name into the address its route uses.
 *
 * Push registration (`useNativePushRegistration`) is called first, so its
 * listener for a rotated token is installed in the commit that posts `ready()`,
 * and its unregister answers the shell's removal of this connection.
 */
function NativeShellRouting() {
  const location = useLocation();
  const navigate = useNavigate();
  // Outside every `MetadataProvider`, so the empty list; see `nativeShellRouteTarget`.
  const { apps } = useMetadata();
  const hostHint = matchPath('/apps/:appName/*', location.pathname)?.params.appName;
  const navigateShellRoute = useCallback(
    (route: string) => {
      const path = nativeShellRouteTarget(route, hostHint, apps);
      if (path !== null) navigate(path);
    },
    [apps, hostHint, navigate],
  );
  const unregisterPushDevice = useNativePushRegistration(location.pathname);
  const host = useNativeHostRouting({
    route: `${location.pathname}${location.search}${location.hash}`,
    navigate: navigateShellRoute,
    onConnectionRemoved: unregisterPushDevice,
  });
  const platform = host?.platform;
  useEffect(() => {
    if (!platform) return undefined;
    document.documentElement.setAttribute('data-os-native-shell', platform);
    return () => document.documentElement.removeAttribute('data-os-native-shell');
  }, [platform]);
  return null;
}

/** Home's checklist slot: the first-run checklist, where Home places it. */
function homeChecklist(placement: FirstRunChecklistPlacement) {
  return <FirstRunChecklist placement={placement} />;
}

/**
 * Wraps `DefaultHomeLayout` so the FAB gets the signed-in user id, and draws
 * an administrator's first-run checklist in Home's checklist slot
 * (objectstack#30206): above the page's own sections on a desktop, after the
 * apps on a phone (objectstack#34596). The route sits under
 * `ConsolePermissionsScope`, which is what tells the checklist whether this
 * session may write the settings it lists; for anyone else it draws nothing.
 *
 * The address resolves like `/` does, at every width (objectstack#39872):
 * the declared default, a held set's `default_on` app, the last-used app, the
 * workbench, the first product app — and draws the page, its no-apps empty
 * state, only for a viewer with none of those.
 */
function HomeRoute() {
  const { user } = useAuth();
  const page = (
    <DefaultHomeLayout userId={user?.id}>
      <DefaultHomePage checklist={homeChecklist} />
    </DefaultHomeLayout>
  );
  return <RootLandingRedirect home={page} />;
}

/**
 * What the docs portal's lazy chunks draw while they load: the route slot's
 * skeleton, in the page shape every docs route has (`skeletonKindForPath`'s
 * `docs/*` row). The portal's frame is already drawn around it, so the
 * full-screen splash (`LoadingScreen`) would cover chrome that is up
 * (objectstack#39928); it stays only where no chrome is drawn.
 */
const DOCS_ROUTE_FALLBACK = <RouteMetadataSkeleton kind="page" testId="docs-route-skeleton" />;

/**
 * The docs portal's frame, around the lazily loaded docs layout, so the frame
 * is up while the portal's chunk loads. From 768 px up it is the app-less
 * variant of the app shell (objectstack#37197): the sidebar with a neutral
 * 「Documentation」 head and the docs tree, no top bar, no app guessed. A
 * phone keeps Home's layout with the docs bar (objectstack#35424).
 */
function DocsPortalRoute() {
  const { user } = useAuth();
  return (
    <DocsPortalShell userId={user?.id}>
      <Suspense fallback={DOCS_ROUTE_FALLBACK}><DocsLayout /></Suspense>
    </DocsPortalShell>
  );
}

export function App() {
  /**
   * The console's ONE upload destination, mounted above `ConsoleShell` so it
   * reaches every file/image control in the console — including the ones that
   * do NOT render inside the route tree (objectui#10131).
   *
   * Why the altitude is the whole fix. `ConnectedShell`'s
   * `GlobalActionRuntimeProvider` renders `{children}` and then
   * `{runtime.dialogs}` + `{modalElement}` as its SIBLINGS: the action-param
   * dialog and the `ModalForm` a modal action opens (a lookup's inline
   * "create the referenced record", a related list's New) are mounted beside
   * the route element, not under it. This provider used to live in
   * `AppContent`, which is the element of exactly one route — `/apps/:appName/*`
   * — so every one of those dialogs rendered OUTSIDE it.
   *
   * And `useUpload()` fails OPEN: with no provider above it, it silently hands
   * back `createObjectUrlAdapter()`, which mints a `blob:` URL from thin air
   * and reports success. So a file picked in one of those dialogs produced
   * ZERO requests on the wire, `fileValueForSubmit` stored the legacy inline
   * blob instead of the `sys_file` id, and the engine answered
   * `400 ... expected string, received object` — a payload-shaped error whose
   * cause was a missing upload. Both halves are this one mount point.
   *
   * Contrast the control that already worked in those same dialogs: a lookup
   * round-trips its opaque server-minted id because the `dataSource` it needs
   * (`SchemaRendererProvider`) was deliberately hoisted to the level whose own
   * docstring says it sits there "so it reaches EVERY field widget, including
   * a relation field inside a create/edit form that renders in a Radix Dialog
   * portal". Uploads now sit at that same altitude.
   *
   * `fetchImpl` is not optional here: the storage routes authenticate the
   * caller, and `RecordAttachmentsPanel` — the one console surface that was
   * already uploading correctly — states why the adapter's default bare
   * `fetch` is not enough, that "the storage routes require a session and
   * there is no cookie for `credentials: 'include'` to carry". The same
   * wrapper also carries `X-Tenant-ID`, so an upload lands in the tenant the
   * rest of the session is reading.
   */
  const uploadFetch = useMemo(() => createAuthenticatedFetch(), []);
  const uploadAdapter = useMemo(
    () => createObjectStackUploadAdapter({ baseUrl: SERVER_URL, fetchImpl: uploadFetch }),
    [uploadFetch],
  );
  // `onAuthStateChange`: the session answer the two `/i18n` loaders `main.tsx`
  // hands to `I18nProvider` wait for, so a signed-out page load never reads
  // `/i18n` and a signed-in one reads it with the session (objectui#12034).
  return (
    <AuthProvider authUrl={AUTH_URL} onAuthStateChange={publishAuthState}>
      {/* objectui#7482 — no `position` override: the console takes
          `ConsoleToaster`'s own documented top-right anchor.

          `bottom-right` predates the ChatDock (ADR-0057 P3a) and the FAB that
          launches it, and the bottom-right corner now belongs to them: a
          success toast landed exactly on the assistant composer's send button.
          Two things went wrong, not one. It COVERED the button — and because
          sonner pauses a toast's dismiss timer while the pointer is over the
          toaster region (`expanded || interacting || isDocumentHidden`), a
          pointer resting on the composer under it kept 「客户更新成功」 on
          screen indefinitely, so the only way out was the × . The toaster's
          4s default was never wrong; it just never got to run. */}
      <ConsoleToaster />
      {/* After the toaster, so it is listening when a held link refusal is shown. */}
      <LinkRefusalNotice />
      <MetadataHmrReloader />
      {/* objectstack#42699: above every route, because colleagues are invited and
          assistants authorized on routes that mount no checklist. */}
      <FirstRunChecklistSourceWatch />
      <BrowserRouter basename={BASENAME}>
        <FaviconSync />
        <UploadProvider adapter={uploadAdapter}>
        <ConsoleShell>
          <NativeShellRouting />
          <Routes>
            {/*
              * Public auth surfaces — render OUTSIDE ProtectedRoute so
              * unauthenticated visitors can reach them. Each page handles
              * its own redirect-once-authenticated logic.
              */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            {/*
              * Set an initial local password after SSO-as-owner entry on a
              * per-environment runtime. Public (session cookie already set by
              * the cloud sso-exchange) + shell-less, like the other auth
              * surfaces — see SetPasswordPage. The cloud auth-proxy redirects
              * here as `/set-password?next=…`.
              */}
            <Route path="/set-password" element={<SetPasswordPage />} />
            <Route path="/verify-email" element={<VerifyEmailPage />} />
            <Route path="/verify-email-prompt" element={<VerifyEmailPromptPage />} />
            {/* Public ONLY while the deployment is un-bootstrapped — see
              * SetupRoute. Once an owner exists this is the platform-settings
              * deep link and carries this host's normal auth guard. */}
            <Route path="/setup" element={<SetupRoute />} />
            <Route path="/oauth/consent" element={<OAuthConsentPage />} />
            <Route path="/auth/device" element={<DeviceAuthPage />} />
            {/*
              * Invitation acceptance — app-shell's `DefaultAcceptInvitationPage`
              * (objectui#3811). This route used to render a console-local thin
              * page that offered only accept/decline; the app-shell page fetches
              * the invitation and shows which organization, which role and when
              * it expires, then switches the user into that organization on
              * accept. Both were shipped for the same URL under two i18n
              * namespaces; the thin page and its `acceptInvitation.*` keys are
              * gone, `organization.accept.*` is the only namespace for this
              * screen. Rendered bare (no `AuthLayout`) — the page paints its own
              * full-viewport shell, like the other self-shelled auth surfaces.
              */}
            <Route
              path="/accept-invitation/:invitationId"
              element={<DefaultAcceptInvitationPage />}
            />
            {/*
              * Public anonymous form — rendered OUTSIDE ProtectedRoute so
              * unauthenticated visitors can submit. The slug maps 1:1 to a
              * FormView whose `sharing.allowAnonymous === true`.
              */}
            <Route path="/f/:slug" element={<FormPage mode="public" />} />
            {/*
              * Public capability-token landing page. Lives outside
              * ProtectedRoute so anonymous visitors can open a share
              * link. The page itself talks directly to the framework
              * REST API and renders a read-only view.
              */}
            <Route path="/s/:token" element={<Suspense fallback={<LoadingScreen />}><SharedRecordPage /></Suspense>} />
            {/* Application builder (ADR-0080/0084) — the whole `/studio`
              * subtree, declared in `components/StudioRoute` so its ENTRY gate
              * and the routes it guards cannot be separated by an edit to
              * either one.
              *
              * Before objectui#5519 these were three sibling routes here, two
              * of them wrapped in `ProtectedRoute` (auth only) and one wrapped
              * in nothing: `/_console/studio/` rendered the full pillar builder
              * to any authenticated principal on deployments where the nav tile
              * is deliberately absent and every metadata write is refused. The
              * only gate in the path was the backend's write refusal — one
              * layer too late for a capability whose declared meaning is
              * "Enter the Studio metadata-design surfaces". */}
            {studioRoutes}
            {/* objectui#12700 — Home and every app share ONE
              * `/auth/me/permissions` source. A pathless layout route is their
              * common ancestor: its element (auth, the shell, the permissions
              * provider) stays mounted when the user moves between `/home` and
              * `/apps/…`, so the answer is fetched once per session load and
              * Home's navigation gates (the bell's and the activity card's
              * roster) answer `current_user.can(...)` from it.
              * ⛔ `/studio/*` stays outside it (`components/studioEntry.ts`).
              * `ConsolePermissionsRequest` asks for that answer as soon as the
              * session names the organization, in the `organization/list`
              * wave; the scope takes it (objectstack#29114).
              *
              * objectstack#32633 — the landing route `/` is a child of this
              * same layout, so its redirect keeps the one `ConnectedShell` the
              * landing was resolved in (its adapter, its `/meta/app` answer and
              * its user-state bridge with the boot `sys_user_preference` read):
              * the destination never mounts a second shell that asks them
              * again. The organization gate and the permissions scope sit one
              * level down, over the destinations only: `/` only redirects, and
              * the gate belongs to where it lands. */}
            <Route element={
              <>
                <ConsolePermissionsRequest />
                <ProtectedRoute requireOrganization={false} readsLocalization>
                  <Outlet />
                </ProtectedRoute>
              </>
            }>
              {/*
                * The landing resolver reads App METADATA, so it needs the data
                * layer — which needs a session. It used to mount `ConnectedShell`
                * bare, with no AuthGuard above it, so an unauthenticated visitor
                * opening `/_console/` mounted the whole metadata tree and fired
                * `meta/object` + `meta/view` + `meta/app` straight into 401
                * before the login form was drawn (objectui#4042). Guarding it
                * sends those visitors to /login without a single doomed request;
                * a signed-in visitor still lands exactly where `isDefault`
                * resolves.
                */}
              <Route path="/" element={<RootLandingRedirect />} />
              <Route element={
                <RequireOrganization>
                  <ConsolePermissionsScope>
                    <FilePageHost>
                      <Outlet />
                    </FilePageHost>
                  </ConsolePermissionsScope>
                </RequireOrganization>
              }>
                <Route path="/home" element={<HomeRoute />} />
                {/* Package documentation (ADR-0046 §6): a platform-level portal
                  * lists every installed `doc` (grouped by the launcher's apps),
                  * and one viewer route renders any item; cross-references
                  * between docs resolve to that same viewer route. App-independent,
                  * so it is drawn in Home's frame with the docs bar (`docs`
                  * variant: 「PRODUCT / Documentation」), under this layout for
                  * the same `/auth/me/permissions` answer Home reads
                  * (objectstack#35424). The layout fetches book + doc once and
                  * shares it with every child route via context. Children:
                  *   index        → book index
                  *   :slug        → a book landing, or a flat-doc permalink that
                  *                  redirects to its canonical /docs/<book>/<name>
                  *   :slug/:name  → in-book reader (doc identity stays single-
                  *                  coordinate; the book segment is derived nav). */}
                <Route path="/docs" element={<DocsPortalRoute />}>
                  <Route index element={<Suspense fallback={DOCS_ROUTE_FALLBACK}><DocsIndex /></Suspense>} />
                  <Route path=":slug" element={<Suspense fallback={DOCS_ROUTE_FALLBACK}><DocsSlug /></Suspense>} />
                  <Route path=":slug/:name" element={<Suspense fallback={DOCS_ROUTE_FALLBACK}><DocPage /></Suspense>} />
                </Route>
                <Route path="/apps/:appName/*" element={<AppContent />} />
                {/* Internal authed form — same renderer as `/f/:slug`, different
                  * submit path, and (objectui#4109) rendered INSIDE the console
                  * shell instead of as a bare page. The URL is unchanged: per the
                  * 2026-08-10 ruling on objectstack#7245 the missing chrome was
                  * the defect, not the navigation, so deep links keep working.
                  * `InternalFormRoute` owns the chrome + the "land on the created
                  * record" target; the public `/f/:slug` above stays chrome-less
                  * and outside this layout on purpose (an anonymous visitor has
                  * no console to be in, and no permissions to ask about).
                  *
                  * Under this layout rather than beside it (objectstack#29187):
                  * `FormPage` refuses a form whose write the caller holds no
                  * grant for BEFORE drawing a field, and it reads that grant
                  * from this layout's `/auth/me/permissions` answer — the one
                  * its in-app twin `/apps/:appName/forms/:name` already reads.
                  * One answer for both URLs, so one form never behaves
                  * differently by URL; a hop from `/home` or an app keeps the
                  * layout, so the answer is not asked again. */}
                <Route path="/forms/:name" element={<InternalFormRoute />} />
                {/* One stored file, filling the window: where the preview's "open
                  * in new tab" goes for a person who may view the file and not
                  * download it, and for everyone while the screen carries the
                  * watermark. Under this layout for its permissions answer. */}
                <Route path="/files/:fileId" element={<Suspense fallback={<LoadingScreen />}><FilePage /></Suspense>} />
              </Route>
            </Route>
            {/* Dev-only: ADR-0001 master-detail subform verification harness. */}
            <Route path="/dev/master-detail" element={
              <ProtectedRoute>
                <Suspense fallback={<LoadingScreen />}><DevMasterDetail /></Suspense>
              </ProtectedRoute>
            } />
            {/* Dev-only: lightweight list primitives (definition-list, repeater). */}
            <Route path="/dev/lists" element={
              <ProtectedRoute>
                <Suspense fallback={<LoadingScreen />}><DevLists /></Suspense>
              </ProtectedRoute>
            } />
            {/* Dev-only: action modal transport (center/side/bottom/fullscreen). */}
            <Route path="/dev/modal" element={
              <ProtectedRoute>
                <Suspense fallback={<LoadingScreen />}><DevModal /></Suspense>
              </ProtectedRoute>
            } />
            {/* Dev-only: line-item grid with a lookup cell. */}
            <Route path="/dev/lookup" element={
              <ProtectedRoute>
                <Suspense fallback={<LoadingScreen />}><DevLookup /></Suspense>
              </ProtectedRoute>
            } />
            {/* Dev-only: row-action inline-overflow (multiple primary actions). */}
            <Route path="/dev/row-actions" element={
              <ProtectedRoute>
                <Suspense fallback={<LoadingScreen />}><DevRowActions /></Suspense>
              </ProtectedRoute>
            } />
            <Route path="/organizations" element={
              <ProtectedRoute requireOrganization={false}>
                <DefaultOrganizationsLayout><DefaultOrganizationsPage /></DefaultOrganizationsLayout>
              </ProtectedRoute>
            } />
            {/*
              * Organization management — single-org admin surface reached
              * from the "Manage" button on the organizations list. The
              * layout resolves the org by `:slug`, makes it active, and
              * renders Members / Invitations / Settings tabs into its
              * Outlet. `requireOrganization={false}` because the layout
              * itself drives org activation from the slug.
              * `readsLocalization`: the member and invitation dates are in
              * the organization's time zone (objectstack#43356). The list
              * above opens before an organization is chosen, so it stays in
              * the browser's, like the accept page its invitations open.
              */}
            <Route path="/organizations/:slug" element={
              <ProtectedRoute requireOrganization={false} readsLocalization>
                <DefaultOrganizationLayout />
              </ProtectedRoute>
            }>
              <Route index element={<Navigate to="members" replace />} />
              <Route path="members" element={<DefaultMembersPage />} />
              <Route path="invitations" element={<DefaultInvitationsPage />} />
              <Route path="settings" element={<DefaultSettingsPage />} />
            </Route>
            <Route path="/system/*" element={<SystemRedirect />} />
            {/*
              objectstack#34608 (ui ADR-0057 as amended) — the AI assistant has
              one container, the right-side drawer, and no page. The old
              full-page addresses (`/ai`, `/ai/:agent`,
              `/ai/:agent/:conversationId`, with `?package=` / `?new=`) stay
              routed so bookmarks and shared links keep working:
              `AiAddressRedirect` opens the drawer on the conversation the
              address names, filling the window, over the declared landing.

              `RequireAiSurface` keeps these from dead-ending on a runtime that
              serves no AI (Community Edition): with AI unavailable a stale
              bookmark / external link gets a screen saying so, with the way
              home. Purely additive runtime gating — the same server signal the
              top-bar robot uses.
            */}
            <Route path="/ai" element={
              <ProtectedRoute>
                <RequireAiSurface><AiAddressRedirect /></RequireAiSurface>
              </ProtectedRoute>
            } />
            <Route path="/ai/:agent" element={
              <ProtectedRoute>
                <RequireAiSurface><AiAddressRedirect /></RequireAiSurface>
              </ProtectedRoute>
            } />
            <Route path="/ai/:agent/:conversationId" element={
              <ProtectedRoute>
                <RequireAiSurface><AiAddressRedirect /></RequireAiSurface>
              </ProtectedRoute>
            } />
            {/* `RedirectWithSplash`, not a bare `<Navigate>` (objectui#6378).
              * This is a BOOT redirect: a URL the router does not know is
              * commonly the very first thing a session renders (a stale deep
              * link, or a console served under a mount path with no
              * `<base href>` for `resolveBasename` to read), so it fires with
              * the splash freshly torn down and nothing else on screen.
              * Measured on that entry: 35-95 ms of empty `#root`. The nested
              * `index` redirect above is deliberately NOT changed — it fires
              * under an already-painted organization layout, where covering the
              * screen with a splash would be the regression. */}
            {/* objectstack#29750 — an app-relative path (a push route such as
              * `/opportunity/123`, arriving as the first URL or handed over by
              * `NativeShellRouting`) is hosted under an app the way the inbox
              * hosts it; a stale Console link still redirects to `/`. */}
            <Route path="*" element={<UnmatchedRoute />} />
          </Routes>
        </ConsoleShell>
        </UploadProvider>
      </BrowserRouter>
    </AuthProvider>
  );
}

// Re-export AppContent so tests/extenders that import { AppContent } from './App'
// keep working.
export { AppContent } from './AppContent';
