/**
 * ConsoleLayout
 *
 * Root layout shell for the console application. Composes the AppShell
 * with the UnifiedSidebar, header, and main content area, and hosts the AI
 * assistant's drawer (objectstack#34608: the right rail, opened by the top-bar
 * robot). Sets navigation context to 'app' for app-specific routes.
 * @module
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { AppShell } from '@object-ui/layout';
import { cn } from '@object-ui/components';
import { DesignModeActions } from '@object-ui/react';
import { resolveAffordance } from '@object-ui/core';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';

// The drawer's chrome is eager; the chat graph (plugin-chatbot, shiki,
// streamdown, mermaid, @ai-sdk) loads with its body, when it first opens.
import { useConsoleChatDock } from './useConsoleChatDock.js';
import { ChatDockControlProvider } from './chatDockControl.js';
import { consoleChatSurface } from './chatSurfaceContext.js';
import { DraftPreviewBar } from '../preview/DraftPreviewBar.js';
import { UnpublishedAppBar } from '../preview/UnpublishedAppBar.js';
import { usePreviewDrafts } from '../preview/PreviewModeContext.js';
import { ConsoleNotificationBanners } from './ConsoleNotificationBanners.js';
import { UnifiedSidebar } from './UnifiedSidebar.js';
import { PhoneAppNavBar } from './PhoneAppNavBar.js';
import { isWorkbenchApp } from '../console/workbenchApp.js';
import { useRecordPhoneHomeReturn } from './phoneHomeReturn.js';
import { isPhoneTabRoute, phoneTabOf } from './phoneTabs.js';
import { PhoneAppHomeSlotProvider } from './PhoneAppHome.js';
import { OpenAppAreasProvider } from './OpenAppAreasContext.js';
import { PhonePageBarProvider } from './PhonePageBar.js';
import { SidebarDocsNavSlotProvider } from './sidebarDocsNavSlot.js';
import { useLastApp } from '../context/LastAppProvider.js';
import { rememberAppReturnPage } from '../utils/appReturnPage.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import { appAddressSegment, studioPackageId } from '../utils/appRoute.js';
import { ShellAssistantFallback, ShellCollapsedBar, ShellPageActionsScope, ShellSidebarExpandFallback } from './ShellPageActions.js';
import { ChromeBannerHost } from './chromeBannerHost.js';
import { ConnectionBanner } from './ConnectionBanner.js';
import { useGoHomeShortcut } from '../chrome/goHomeShortcut.js';
import { useHomePath } from '../hooks/useHomePath.js';
import { AppHeader } from './AppHeader.js';
import { CollapsedAppHead, useHomeKey } from './HomeKey.js';
import { confirmUnsavedLeave } from '../chrome/unsavedEdits.js';
import { DesignModeProvider, useDesignModeController } from './designMode.js';
import { DesignModeBar } from './DesignModeBar.js';
import { DesignModePageNote, DesignModeUploads } from './DesignModePageHold.js';
import { DesignModeStagedPinsBridge } from './DesignModeHeaderPins.js';
import { useDesignModeArrival } from './useDesignModeArrival.js';
import { useResponsiveSidebar } from '../hooks/useResponsiveSidebar.js';
import { usePhoneNavDrawerHistory } from './usePhoneNavDrawerHistory.js';
import { usePhoneViewport } from '../hooks/usePhoneViewport.js';
import { isAppAskPagePath, isAppDocsPath, isRecordPagePath } from './consoleRoutePaths.js';
import { SIDEBAR_TOGGLE_CHORD, primeConsoleSidebarOpen } from './consoleSidebarRail.js';
import { useAiSurfaceEnabled } from '../hooks/useAiSurface.js';
import { servedObjectLabel } from '../hooks/servedObjectLabel.js';
import { useNavTargetLabel } from '../hooks/useNavTargetLabel.js';
import { useNavigationContext } from '../context/NavigationContext.js';
import { CommandPaletteProvider } from '../context/CommandPaletteProvider.js';
import {
  useAdvertiseShortcut,
  type AdvertisedShortcut,
  type ShortcutLabelTranslate,
} from '../chrome/advertisedShortcuts.js';
import { resolveKeyedI18nLabel } from '../utils/index.js';
import { getProductName } from '../runtime-config.js';
import type { ConnectionState } from '@object-ui/data-objectstack';

/** Minimal object shape used by the chatbot context */
interface ConsoleObject {
  name: string;
  label?: string;
}

interface ConsoleLayoutProps {
  children: React.ReactNode;
  /**
   * The open app's key (`appIdentityKey`): its name, or its address where
   * another app shares that name. Read back with `matchAppBySegment`; never a
   * text to show.
   */
  activeAppName: string;
  activeApp: any;
  onAppChange: (name: string) => void;
  objects: any[];
  connectionState?: ConnectionState;
  /**
   * Signed-in user id. Forwarded to the floating chatbot so it can hydrate
   * server-backed conversation history. Omit for unauthenticated/local-only.
   */
  userId?: string;
  /**
   * objectstack#30043 — the paths of the host's extra app routes
   * (`AppContent`'s `extraRoutes`). A page one of them draws names no surface
   * to the dock, the way it shadows `:objectName` in `<Routes>`.
   */
  hostRoutePaths?: readonly string[];
}

/**
 * `⌘B` / `Ctrl+B` toggles the sidebar: it matches `b` with ⌘ or Ctrl, and a
 * bare `B` does nothing. From 768 px up the console sidebar answers it as a
 * press on its expand / collapse button (`useConsoleSidebarRailPanel`, ruling
 * 7074574380 on objectstack#36112); on a phone the listener is
 * `SidebarProvider`'s own (`@object-ui/components`' synced Shadcn primitive,
 * mounted by `AppShell`). The shortcut is advertised from inside that
 * provider, by {@link ConsoleLayoutInner} (objectui#11674).
 */
const TOGGLE_SIDEBAR_SHORTCUT: AdvertisedShortcut = {
  id: 'toggle-sidebar',
  group: 'navigation',
  chord: SIDEBAR_TOGGLE_CHORD,
  label: (t: ShortcutLabelTranslate) => t('console.shortcuts.toggleSidebar'),
};

/**
 * The id of the console's route slot, the element that holds the page: the
 * skip link's target (objectui#13130).
 */
const CONSOLE_MAIN_CONTENT_ID = 'console-main-content';

/**
 * objectui#13130 — the shell's first Tab stop: "Skip to content", hidden until
 * it has keyboard focus. Without it a keyboard user walked the whole app bar
 * and every sidebar entry (two stops each: the link and its "More actions"
 * button) before reaching anything on the page.
 *
 * It moves focus to the route slot rather than navigating to the fragment:
 * the console is a routed app, and a hash written into the URL would be a
 * history entry and URL state nobody asked for (objectui AGENTS.md §5 #8). The
 * `href` keeps it a link, and is the fallback when the slot is not mounted.
 *
 * The target is the route slot, not the `<main>` around it: `<main>` belongs
 * to `@object-ui/layout`'s `AppShell`, which takes no id or ref for it, while
 * the slot is this layout's own element and is the one holding the page.
 */
function SkipToContentLink({ targetRef }: { targetRef: React.RefObject<HTMLDivElement | null> }) {
  const { t } = useObjectTranslation();
  return (
    <a
      href={`#${CONSOLE_MAIN_CONTENT_ID}`}
      data-testid="console-skip-to-content"
      onClick={(event) => {
        const target = targetRef.current;
        if (!target) return;
        event.preventDefault();
        target.focus();
      }}
      className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-md focus:outline-none focus:ring-2 focus:ring-ring"
    >
      {t('console.skipToContent')}
    </a>
  );
}

// objectstack#35981 — shared with the boot frame, which draws the same shape.
export { isAppDocsPath, isRecordPagePath } from './consoleRoutePaths.js';

// objectstack#44221 — out of the shell's first download: only a caller who may
// assign positions asks for it. A chunk that does not load costs the notice,
// never the app under it.
const UnheldPositionsNotice = React.lazy(() =>
  import('./unheldPositions/UnheldPositionsNotice.js').then(
    (m) => ({ default: m.UnheldPositionsNotice }),
    () => ({ default: () => null }),
  ),
);

/**
 * objectstack#44221 — the notice that the open app ships positions nobody
 * holds, for a caller whose grants admit writing an assignment row. An app
 * still in preview, or not published yet, has its own bar and no members.
 *
 * The row is the one the position's Members tab reads for its Add. It is asked
 * without the object's schema, which only the whole object registry carries:
 * a page of the app must not load that for one line.
 */
function UnheldPositionsLine({ app, appLabel }: { app: any; appLabel: string }) {
  const preview = usePreviewDrafts();
  const perms = usePermissions();
  const packageId = studioPackageId(app);
  if (!packageId || preview || app?._unpublished === true) return null;
  if (!resolveAffordance('relatedNew', { objectName: 'sys_user_position', perms }).allowed) return null;
  return (
    <React.Suspense fallback={null}>
      <UnheldPositionsNotice packageId={packageId} appLabel={appLabel} />
    </React.Suspense>
  );
}

/** Inner component that can access SidebarProvider context */
function ConsoleLayoutInner({ children }: { children: React.ReactNode }) {
  useResponsiveSidebar();
  usePhoneNavDrawerHistory();
  useAdvertiseShortcut(TOGGLE_SIDEBAR_SHORTCUT);
  return <>{children}</>;
}

export function ConsoleLayout({
  children,
  activeAppName,
  activeApp,
  onAppChange,
  objects,
  connectionState,
  userId,
  hostRoutePaths,
}: ConsoleLayoutProps) {
  const appLabel = resolveKeyedI18nLabel(activeApp?.label) || activeApp?.name || activeAppName;
  // objectstack#28077 — once, before `AppShell`'s sidebar provider reads its
  // cookie: a narrow window's first frame is already the rail.
  useState(primeConsoleSidebarOpen);
  // Runtime, server-pushed AI gating (shared with the `/ai` route guard and the
  // top-bar robot): the drawer exists only when the server actually serves AI,
  // or when an explicit `VITE_AI_BASE_URL` opt-in points at an external server.
  const { enabled: showChatbot } = useAiSurfaceEnabled();
  // ADR-0057 P2: the AI-Studio-off downgrade (a `build` default falls back to
  // `ask` when authoring is deployment-disabled) is no longer spelled here — it
  // is folded into the ONE `resolveSurfaceAgent` resolver, applied to the raw
  // `app.defaultAgent` below. This was the special case that existed nowhere
  // else; it now lives in exactly one place.
  const { setContext, setCurrentAppName } = useNavigationContext();
  // objectui#13130 — the skip link's target (see `SkipToContentLink`).
  const mainContentRef = useRef<HTMLDivElement>(null);

  const location = useLocation();
  // ⌘⇧H home from any app page, at every width (objectui#12605).
  const homePath = useHomePath();
  useGoHomeShortcut(true, homePath);
  // objectstack#28483 (ruling letter A) — on a phone a record page has one
  // bar, its own top bar (「‹ <object plural>」 and the stepper), so the app
  // bar is not mounted there. The app menu, search, notifications and account
  // stay on every other route, one 「‹」 away. From 768 px up every route keeps
  // the app bar. The width is read synchronously, at the breakpoint the record
  // page draws its phone face at, so the two never disagree for a frame.
  const phone = usePhoneViewport();
  const recordPageOwnsTopBar = phone && isRecordPagePath(location.pathname);
  // objectstack#35882 — on a phone the bottom bar (Home, Notifications,
  // Approvals, search) is drawn on the three pages it opens, on an app's menu
  // page, and on no page below them: a list, a record or a form has the page to itself, and 「‹」 at
  // the top left goes back. The route slot leaves the bar's height free at its
  // end.
  const phoneNavBar = phone && isPhoneTabRoute(location.pathname);
  useRecordPhoneHomeReturn();
  // objectstack#36792 — the inset's end padding only scrolls when it follows
  // in-flow content: a page taller than an `h-full` route slot overflows the
  // slot, and the scroll ends at the page's bottom, under the bar. So on the
  // bar's home, menu and approvals pages the slot grows with its page (at least the
  // height the banners leave, so a short page or an empty state still fills it)
  // and the padding ends the scroll above the bar. The inbox list keeps the fixed slot:
  // it is an object list page, which bounds itself and scrolls its rows in its
  // own box (objectui#12463), and a growing slot would unbound a long one.
  const phoneSlotGrows = phoneNavBar && phoneTabOf(location.pathname) !== 'notifications';
  // objectstack#35424 — a docs page has one navigation, the docs' own (the
  // app's books and a way back to the app), so the app's menu is not drawn
  // there. objectstack#37150 (ruling 7142354097 on objectstack#36107) — from
  // 768 px up the page still draws in the app shell like every other app page:
  // the sidebar is mounted, its head and foot as everywhere, and its body
  // carries the docs' navigation in the menu's place. A phone keeps what it
  // had: no sidebar, the app bar, and the column in the page.
  const docsPage = isAppDocsPath(location.pathname);
  // objectstack#46639 — nor does a phone mount it on the workbench's pages: the
  // home draws the workbench's menu itself, and the sidebar is a drawer there
  // that a swipe from the edge would open over it.
  const noSidebar = phone && (docsPage || isWorkbenchApp(activeApp));
  // objectstack#35881 — the app this person last had open, where a phone
  // lands after sign-in. Recorded at every width: it is the person's last app.
  const { rememberApp } = useLastApp();
  useEffect(() => {
    if (activeAppName) rememberApp(activeAppName);
  }, [activeAppName, rememberApp]);
  // objectstack#36501 — and the app page in view, where Studio's 「‹ Back to
  // app」 returns: an app → Studio entry leaves from the page recorded last.
  useEffect(() => {
    if (!activeAppName) return;
    rememberAppReturnPage({
      path: `${location.pathname}${location.search}${location.hash}`,
      app: activeAppName,
      label: appLabel,
    });
  }, [activeAppName, appLabel, location.pathname, location.search, location.hash]);
  const { apps: metadataApps } = useMetadata();
  const appBasePath = `/apps/${appAddressSegment(metadataApps, activeApp) ?? activeAppName}`;
  // objectstack#46560 — the home itself has no way home and no app's logo.
  const homeKey = useHomeKey();
  const collapsedHead = homeKey !== null && !(isWorkbenchApp(activeApp) && !docsPage);
  // objectstack#36362 — the app's design mode, held here so it stays on from
  // page to page of the app; never on a phone, which has no 「Design mode」.
  const designMode = useDesignModeController({ appName: activeAppName, appBasePath, enabled: !phone });
  // objectstack#36907 — a Studio dashboard list's 「New」 arrives with the
  // mode asked to enter and the 「Add menu item」 picker on its dashboards;
  // read once and cleared, so Back or a reload enters nothing.
  useDesignModeArrival(designMode, !phone);
  // objectstack#30043 — the page in view, handed to the dock as its
  // `context.surface` (cloud#1610's shape): the object of a list, the object
  // and record id of a record page, the dashboard, report or page. Read off the
  // URL each render, so the next send after a navigation carries the new page.
  // objectstack#28106 — the query string too: a record open in a list's
  // detail drawer (`?recordId=`) is the record in view.
  const dockSurface = useMemo(
    () => consoleChatSurface(location.pathname, hostRoutePaths, location.search),
    [location.pathname, location.search, hostRoutePaths],
  );
  // The chip's label: the label the page in view shows. An object's is its own
  // translated label, the served label as given, the bundle only when none is
  // served; a dashboard's, report's or page's is the one its menu entry shows
  // (`useNavTargetLabel`, read by name). Display only; it never enters
  // `context.surface`. No label in hand (still loading, or none declared) →
  // no chip text: the chat pane draws no `type · name` pair in its place.
  const { objectLabel } = useObjectLabel();
  const { language } = useObjectTranslation();
  const navTargetLabel = useNavTargetLabel({ byName: true });
  const dockSurfaceLabel = useMemo(() => {
    const artifact = dockSurface?.artifact;
    if (!artifact) return undefined;
    switch (artifact.type) {
      case 'object': {
        const def = (objects as ConsoleObject[] | undefined)?.find((o) => o?.name === artifact.name);
        return def ? servedObjectLabel(def, language, objectLabel) || undefined : undefined;
      }
      case 'dashboard':
        return navTargetLabel({ kind: 'dashboard', dashboardName: artifact.name });
      case 'report':
        return navTargetLabel({ kind: 'report', reportName: artifact.name });
      case 'page':
        return navTargetLabel({ kind: 'page', pageName: artifact.name });
      default:
        return undefined;
    }
  }, [dockSurface, objects, objectLabel, language, navTargetLabel]);
  // objectstack#34608 — the console's one chat container. Same AI-surface gate
  // as every entry point, so it renders nothing on OSS / agent-less runtimes.
  // The dock honors the app's own default agent through the ONE resolver
  // (bounded to ask/build there); a build thread binds to this app when its
  // package is authorable (objectui#10926, the dock decides).
  const chatDock = useConsoleChatDock({
    enabled: showChatbot,
    userId,
    defaultAgent: activeApp?.defaultAgent,
    appPackageId: activeApp?._packageId,
    surfaceContext: dockSurface,
    surfaceArtifactLabel: dockSurfaceLabel,
    // ui ADR-0057 Amendment A4 — the app's AI inquiry page draws its own ask
    // conversation, so the drawer stays closed there.
    askPageActive: isAppAskPagePath(location.pathname),
  });

  // Set navigation context to 'app' when this layout mounts
  useEffect(() => {
    setContext('app');
    setCurrentAppName(activeAppName);
  }, [setContext, setCurrentAppName, activeAppName]);

  return (
    // The drawer's handle, for the top-bar robot and the pages (objectstack#34608).
    <ChatDockControlProvider value={chatDock.control}>
    {/* One shared, URL-addressable command-palette open state for both the
        AppHeader trigger (navbar) and the CommandPalette (children) — ADR-0054. */}
    <CommandPaletteProvider>
    {/* objectui#13130 — first in the DOM, so it is the first Tab stop. */}
    <SkipToContentLink targetRef={mainContentRef} />
    {/* objectstack#35881 — the phone app home's slot, shared by the sidebar
        (which draws the menu into it) and the route (which holds it). */}
    <PhoneAppHomeSlotProvider>
    {/* objectstack#46242 — the open app's areas, from the sidebar to the phone's app switcher. */}
    <OpenAppAreasProvider>
    {/* objectstack#35883 — a page's own phone top row, drawn by the app bar. */}
    <PhonePageBarProvider>
    {/* objectstack#37150 — the sidebar's place for an app's docs navigation,
        shared by the sidebar (which holds it) and the docs page (which draws
        its column into it). */}
    <SidebarDocsNavSlotProvider>
    <DesignModeProvider value={designMode}>
    {/* objectstack#46438 — nor does an action change a record under the mode. */}
    <DesignModeActions active={designMode.active}>
    {/* objectstack#36820 — the row menus of every grid on the shell's pages
        preview a staged header arrangement, as the header does. */}
    <DesignModeStagedPinsBridge changes={designMode.changes}>
    <AppShell
      sidebar={
        noSidebar ? undefined : (
         <UnifiedSidebar
           activeAppName={activeAppName}
           onAppChange={onAppChange}
           railOverlay
           docsNav={docsPage}
         />
        )
      }
      // objectstack#36112 — from 768 px up an app draws no top bar: the app
      // menu, search, account and the home key (the bell where there is none,
      // objectstack#46560) are the sidebar's, the page's buttons its own header's. An app's docs pages are no exception
      // (objectstack#37150). A phone keeps its bar (and its record page draws
      // its own instead, objectstack#28483).
      //
      // objectstack#36362 — while the design mode is on, its bar takes the
      // top slot instead, across the whole window, on every route.
      showHeader={designMode.active || (phone && !recordPageOwnsTopBar)}
      navbar={
        designMode.active ? (
          <DesignModeBar mode={designMode} />
        ) : (
          <AppHeader
            variant="app"
            appName={appLabel}
            objects={objects}
            connectionState={connectionState}
            activeAppName={activeAppName}
            onAppChange={onAppChange}
          />
        )
      }
      // objectui#12463, objectstack#44972 — at every width the inset is a flex
      // column: the banners box (`shrink-0`, below) keeps its height and the
      // route slot (below) takes the rest. A slot that was 100% of the inset ON
      // TOP of a banner would push the end of a page that bounds itself below
      // the window by the banner's height: a list's record-count footer, or
      // Cancel and Save of a record being edited on a phone.
      //
      // objectstack#34594 — while the phone bottom bar is drawn, the inset keeps
      // the bar's height (h-12, its 4 px padding each side, plus the safe
      // area; objectstack#35882) free at its bottom: a page
      // that bounds itself to the inset ends above the bar (the inset's
      // content box is that much shorter), and a taller page scrolls its last
      // row out from under the bar (a scroll container's end padding scrolls).
      className={cn(
        '!p-0 overflow-y-auto overflow-x-hidden bg-muted/5 flex flex-col',
        phoneNavBar && '!pb-[calc(3.5rem+env(safe-area-inset-bottom))]',
      )}
      rightRail={chatDock.rail}
      branding={
        // The tab title is the app's whether or not it declares a brand; an app
        // that declares none keeps the theme's own colours.
        activeApp
          ? {
              primaryColor: activeApp.branding?.primaryColor,
              accentColor: activeApp.branding?.accentColor,
              favicon: activeApp.branding?.favicon,
              title: activeApp.label
                ? `${resolveKeyedI18nLabel(activeApp.label)} — ${getProductName()}`
                : undefined,
            }
          : undefined
      }
    >
      <ConsoleLayoutInner>
        {/* objectstack#36111 — the pages under the shell draw its top-right
            button group; objectstack#36112 — and the sidebar's expand button
            at their headers' left edge while it is collapsed. */}
        <ShellPageActionsScope
          sidebarExpand={!noSidebar}
          appHead={
            collapsedHead ? (
              <CollapsedAppHead
                activeAppName={activeAppName}
                onAppChange={(segment) => confirmUnsavedLeave(() => onAppChange?.(segment))}
              />
            ) : null
          }
        >
        {/* ADR-0037: unmistakable watermark while rendering the draft overlay
            (?preview=draft) — with one-click exit and one-click Publish. */}
        {/* objectui#12463 — the banners sit in one non-shrinking box, so in
            the flex column above only the route page gives up height. */}
        <div data-testid="console-banners" className="shrink-0">
        {/* objectstack#36112 — from 768 px up the shell's standing banners
            (impersonation, read rate, storage) and the connection notice sit
            here, the content's width, since no top bar carries them. */}
        {!phone && <ChromeBannerHost />}
        {/* objectstack#43217 — on a phone the header's chip names the lost
            connection, and this banner only the starting environment. */}
        <ConnectionBanner state={connectionState} startingOnly={phone} />
        <DraftPreviewBar />
        {/* ADR-0045: materialized-but-unlisted app — real and interactive,
            invisible to end users until the Publish visibility flip. */}
        <UnpublishedAppBar />
        <UnheldPositionsLine app={activeApp} appLabel={appLabel} />
        {/* #3014: `displayType: 'banner'` notifications. In flow, above the
            route content and below the two preview bars — a banner states a
            standing condition, same as its neighbours here. */}
        <ConsoleNotificationBanners />
        {/* objectstack#46474 — why a page that is code can't be used in the mode. */}
        <DesignModePageNote />
        </div>
        <ShellCollapsedBar />
        {/* objectui#12463 — the route slot: the ONE flex item allowed below its
            content height (`min-h-0`). An `h-full` box whose overflow is
            visible has an automatic minimum height of its own 100%, so without
            it the slot would not shrink below the banners. It is a block box,
            so a natural-height page inside it (search results, marketplace)
            keeps its full height and overflows the slot; the inset scrolls it
            exactly as before, and a `sticky` element inside the page still has
            the whole page to stick within. ⛔ Never force `min-h-0` on every
            inset child instead: a page root placed directly in a flex column
            with `min-h-0` is squeezed to the inset's height.
            objectui#13130 — the skip link's target: focusable by script
            (`tabIndex={-1}`), never a Tab stop of its own. */}
        <div
          id={CONSOLE_MAIN_CONTENT_ID}
          ref={mainContentRef}
          tabIndex={-1}
          data-testid="console-route"
          className={cn(
            'h-full min-h-0 focus:outline-none',
            // objectstack#36792 — a one-track grid that grows to the height the
            // banners leave, so a page's `h-full` root still resolves against
            // it, and past it with a taller page (`shrink-0`: the inset never
            // squeezes it back). The track's `minmax(0,1fr)` keeps a wide page
            // from widening the slot.
            phoneSlotGrows && 'grid h-auto shrink-0 grow grid-cols-[minmax(0,1fr)]',
          )}
        >
        <ShellSidebarExpandFallback />
        {/* objectstack#37858 — a route whose page draws no button group gets
            the assistant's entry at its top-right corner. */}
        <ShellAssistantFallback />
        {/* objectstack#46474 — no file is uploaded from a page under the mode. */}
        <DesignModeUploads>{children}</DesignModeUploads>
        </div>
        </ShellPageActionsScope>
      </ConsoleLayoutInner>

      {/* objectstack#35882 — the phone's bottom bar, after the page in reading order. */}
      {phoneNavBar && <PhoneAppNavBar basePath={appBasePath} activeAppName={activeAppName} />}

      {/* Under `md` the drawer is a bottom sheet (no room for a rail on a phone). */}
      {chatDock.sheet}
    </AppShell>
    </DesignModeStagedPinsBridge>
    </DesignModeActions>
    </DesignModeProvider>
    </SidebarDocsNavSlotProvider>
    </PhonePageBarProvider>
    </OpenAppAreasProvider>
    </PhoneAppHomeSlotProvider>
    </CommandPaletteProvider>
    </ChatDockControlProvider>
  );
}
