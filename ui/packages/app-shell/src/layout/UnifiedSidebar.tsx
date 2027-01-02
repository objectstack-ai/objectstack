/**
 * UnifiedSidebar
 *
 * Airtable-style contextual sidebar that dynamically switches between Home and App navigation.
 * Features:
 * - Persistent across all authenticated routes
 * - Context-aware navigation (Home vs App)
 * - Pinned bottom area (Settings, Help, User Profile)
 * - Smooth transitions between contexts
 * - Back to Home navigation from App context
 * - App switcher dropdown
 *
 * @module
 */

import * as React from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { getIcon } from '../utils/getIcon.js';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarMenuAction,
  PAGE_BAR_HEIGHT,
  cn,
  useSidebar,
} from '@object-ui/components';
import {
  Star,
  StarOff,
  LayoutGrid,
  Layers,
  Search,
} from 'lucide-react';
import { NavTargetLink, NavigationGroupSection, NavigationRenderer, type NavItemActionContext } from '@object-ui/layout';
import type { NavigationArea, NavigationItem } from '@object-ui/types';
import { useMetadata } from '../providers/MetadataProvider.js';
import { useAuth, useWorkspaceAdminStatus } from '@object-ui/auth';
import { useRecentItems } from '../hooks/useRecentItems.js';
import { useRecentItemLabel } from '../hooks/useRecentItemLabel.js';
import { useFavorites } from '../hooks/useFavorites.js';
import { useNavPins } from '../hooks/useNavPins.js';
import { useNavActionDispatch } from '../hooks/useNavActionDispatch.js';
import { useNavTargetLabel } from '../hooks/useNavTargetLabel.js';
import { useNavTargetColor, useNavTargetIcon } from '../hooks/useNavTargetIcon.js';
import { ContentItemTile, favoriteItemObject } from './contentItemTile.js';
import { recentItemObject } from '../console/home/recentItemTypeLabel.js';
import { readRecentObjects } from '../console/home/readRecentObjects.js';
import { useNavDocTargetCheck } from '../hooks/useNavDocTargetCheck.js';
import { useNavMemberGates } from '../hooks/useNavMemberGates.js';
import { matchAppBySegment } from '../utils/index.js';
import { appAddressSegment, appIdentityKey, navigationOnAppAddress } from '../utils/appRoute.js';
import { withoutUnreadableObjectEntries } from '../utils/navObjectReadGate.js';
import { useHomePath } from '../hooks/useHomePath.js';
import { usePlatformHomePath } from '../hooks/usePlatformHomePath.js';
// Aliased for symmetry with objectui's own `resolveKeyedI18nLabel` above (the
// names stopped colliding in objectui#4167): this is the spec's resolver (new in
// @objectstack/spec 17.0.0-rc.6) for the INLINE per-locale map form of
// `I18nLabel`, not for a translation-key ref.
import { useObjectTranslation } from '@object-ui/i18n';
// The served app label as given; the `{ns}.apps.{name}.label` bundle lookup
// only for an app no server translated (objectstack#30311).
import { useServedAppLabel } from '../hooks/useServedAppLabel.js';
import { useNavigationContext } from '../context/NavigationContext.js';
import { useAppContextSelectors } from './ContextSelectors.js';
import { declaredSelectorIds, describeUnknownNavName } from '../views/navUnknownName.js';
import { AppMark } from './AppMark.js';
import { CONSOLE_BELOW_TOP_BAR } from './consoleTopBar.js';
import { LocalizedSidebarTrigger } from './LocalizedSidebarTrigger.js';
import { SidebarAppMenu, SidebarDocsPortalMenu } from './SidebarAppMenu.js';
import { InboxBell } from './InboxBell.js';
import { HomeKey, InboxArrivals, useHomeKey } from './HomeKey.js';
import { AccountMenu } from './AccountMenu.js';
import { HelpMenu } from './HelpMenu.js';
import { withoutAccountMenuGroup } from './accountMenuNav.js';
import { useCommandPalette, useCommandPaletteProviderMounted } from '../context/CommandPaletteProvider.js';
import { confirmUnsavedLeave } from '../chrome/unsavedEdits.js';
import {
  CONSOLE_EXPANDED_SIDEBAR_WIDTH,
  CONSOLE_SIDEBAR_WIDTH_PREFERENCE,
  SIDEBAR_EDGE_ZONE,
  SIDEBAR_RESIZING_FRAME,
  useConsoleSidebarRail,
  useConsoleSidebarRailPanel,
  isRightToLeft,
} from './consoleSidebarRail.js';
import { SidebarWidthHandle } from './SidebarWidthHandle.js';
import { useWorkspacePreference } from '../utils/workspacePreference.js';
import { SidebarItemMenu, sidebarItemDesignPath, favoriteDesignPath } from './SidebarItemMenu.js';
import { SortableFavoriteRows, type FavoriteRowDragProps } from './SortableFavoriteRows.js';
import {
  AllFavoritesEntry,
  INERT_FAVORITE_ROW_BUTTON_CLASS,
  allFavoritesEntryShown,
  preventInertRowAuxClick,
  sidebarContentFavorites,
  useCompactFavoriteFace,
} from './sidebarContentFavorites.js';
import { WorkbenchFavorites, locateNavPins, navPinObjectNames } from './workbenchMenuFavorites.js';
import { useChatDockControl } from './chatDockControl.js';
import {
  conversationFavoritePage,
  conversationFavoriteTarget,
  useUnavailableConversationFavorites,
} from './conversationFavorites.js';
import { resolveAiApiBase } from '../hooks/aiApiBase.js';
import { useDesignModeActive } from './designMode.js';
import type { DesignModeAreas } from './designModeAreas.js';
import { areaAddressesRoute, electSidebarArea, pickedArea, type SidebarAreaRoute } from './sidebarAreaElection.js';
import { appMenus, areasAsDrawn, areasOnAppAddress, hasAreas, landingAreaId, visibleAppAreas, type OpenAppAreas } from './appAreas.js';
import { pageToRemember, readAreaMemory, rememberArea } from './areaPages.js';
import { isAppDocsPath } from './consoleRoutePaths.js';
import { useAreaPageScope } from './useAreaNavigation.js';
import { usePublishOpenAppAreas } from './OpenAppAreasContext.js';
import { AppAreaName, useAreaLabel } from './MenuAppAreas.js';
import type { FavoriteItem } from '../hooks/useFavorites.js';
import { usePhoneAppHomeSlot } from './PhoneAppHome.js';
import { useSidebarFooterSlot } from './sidebarFooterSlot.js';
import { SidebarDocsNavTarget } from './sidebarDocsNavSlot.js';
import { useSidebarSections } from '../context/SidebarSectionsProvider.js';
import { isSwitchedOn, isWorkbenchApp } from '../console/workbenchApp.js';
import { WorkbenchRecentSection } from './workbenchRecentRow.js';
import { HomeAppsSection, HomeMenuHead } from './WorkbenchHomeMenu.js';
import { HOME_ENTRY_TILE_COLORS, configurableHomeEntries, fixedHomeEntries } from './workbenchHomeMenuModel.js';
import { useDesktopHome } from '../hooks/useDesktopHome.js';
import { useWaitingCounts } from '../hooks/useWaitingCounts.js';
import { useLauncherApps, useServedApps } from '../hooks/useLauncherApps.js';
import { isAiServiceNavItem, useAiServiceState } from '../hooks/useAiService.js';

/**
 * The app's menu as the design mode edits it (objectstack#36363). Loaded on
 * the mode's first use: it brings the metadata client and the package doors
 * the menu's write needs, which no other sidebar row reads.
 */
const DesignModeMenu = React.lazy(() => import('./DesignModeMenu.js'));

/**
 * The classes every group label here carries so that, once the sidebar
 * collapses to icons, a hidden label is no keyboard focus stop and nothing a
 * screen reader announces (objectui#12795). The primitive draws the label at
 * `opacity-0` there, which leaves it in the tab order and in the accessibility
 * tree; `invisible` takes it out of both, under the primitive's own hiding
 * condition, so the expanded sidebar is unchanged. `visibility` joins the
 * primitive's transition list under the same condition, so the label still
 * fades out before it is hidden, and on expand it is visible at once and fades
 * in. `NavigationRenderer` (in `@object-ui/layout`) gives its group labels the
 * same pair, and a pin enumerates every `SidebarGroupLabel` call site.
 */
const HIDDEN_ICON_LABEL_NOT_FOCUSABLE =
  'group-data-[state=collapsed]:group-data-[collapsible=icon]:invisible ' +
  'group-data-[state=collapsed]:group-data-[collapsible=icon]:transition-[margin,opacity,visibility]';

/**
 * The classes the sidebar content carries so that, once the sidebar collapses
 * to icons, the rail scrolls vertically when its rows overflow (objectui#12794).
 * The `SidebarContent` primitive sets `overflow-hidden` under this variant, so
 * the rows below the fold could not be reached until the sidebar expanded.
 *
 * `cn` (tailwind-merge) drops the primitive's same-variant `overflow-hidden`
 * only for a later same-variant `overflow-*` shorthand; an `overflow-y-*` alone
 * leaves it in place and lets stylesheet order decide. So the shorthand here
 * is `overflow-auto`, and `overflow-x-hidden` keeps the horizontal axis
 * clipped: the rail's rows are wider than the 3rem rail, and it never scrolls
 * sideways. The rail draws no scrollbar: a classic bar takes its width out of
 * the 3rem rail, so the icon buttons would run under it and sit off-centre.
 * The wheel, touch and keyboard focus still scroll it. Marked important
 * because a host may theme every scrollbar with an unlayered `*` rule (the
 * console does), which outranks any layered utility. Off icon mode nothing
 * changes: the expanded sidebar and the mobile sheet keep the primitive's own
 * `overflow-auto` and the host's scrollbar.
 */
const ICON_RAIL_SCROLLS_VERTICALLY =
  'group-data-[state=collapsed]:group-data-[collapsible=icon]:overflow-auto ' +
  'group-data-[state=collapsed]:group-data-[collapsible=icon]:overflow-x-hidden ' +
  'group-data-[state=collapsed]:group-data-[collapsible=icon]:[scrollbar-width:none]!';

/**
 * Lazy-resolved Lucide icon — see ../utils/getIcon for impl.
 * The local symbol is kept for backwards compat with existing call sites
 * within this file.
 */

interface UnifiedSidebarProps {
  /** When in app context, the open app's key (`appIdentityKey`) or route segment */
  activeAppName?: string;
  /** Callback when user switches apps */
  onAppChange?: (name: string) => void;
  /**
   * The console's sidebar (objectstack#27593, objectstack#35062): from 768 px
   * up a collapsed sidebar is hidden, takes no width, and floats its full menu
   * over the content from the window's left edge and from the app bar's
   * trigger; below the fold width it collapses on its own. The console layout
   * sets it, and folds the sidebar with
   * `useResponsiveSidebar`; off, the sidebar is drawn as the provider says at
   * every width, collapsed to the primitive's icon rail.
   */
  railOverlay?: boolean;
  /**
   * objectstack#37150 — the route is one of the app's documentation pages
   * (`isAppDocsPath`): the body holds the docs' navigation, which the page
   * draws into `SidebarDocsNavTarget`, in place of the app's menu and its
   * recent items (objectstack#35424). The head and the foot are unchanged.
   */
  docsNav?: boolean;
  /**
   * objectstack#37197 — the docs portal (`/docs…`, `DocsPortalShell`), a page
   * in no app: from 768 px up the shell's head and foot as in an app, with a
   * neutral 「Documentation」 menu (the viewer's apps, none checked) where an
   * app's name menu is, and the docs tree the page draws as the body. Nothing
   * here resolves, marks or remembers an app.
   */
  docsPortal?: boolean;
  /**
   * With `docsPortal`: whether a command palette is mounted for the search
   * field to open (the portal mounts Home's, which needs a host app).
   */
  docsPortalSearch?: boolean;
}

function isMetadataDirectoryItem(item: NavigationItem): boolean {
  return (item as any).componentRef === 'metadata:directory';
}

function isOverviewGroup(item: NavigationItem): boolean {
  if (item.type !== 'group') return false;
  const id = String(item.id ?? '').toLowerCase();
  const label = typeof item.label === 'string' ? item.label.toLowerCase() : '';
  return id === 'overview' || label === 'overview';
}

/**
 * The ⋯ menu every entry carries (objectui#12427), as the `renderItemAction`
 * the navigation renderer calls per row. Built once per pin store and app
 * (objectstack#37575), so the memoised rows see the same callback across
 * renders.
 */
function navItemActionRenderer(
  togglePin: ReturnType<typeof useNavPins>['togglePin'],
  activeApp: Parameters<typeof sidebarItemDesignPath>[1],
) {
  return (item: NavigationItem, row: NavItemActionContext) => (
    <SidebarItemMenu
      label={row.label}
      href={row.href}
      external={row.external}
      isFavorite={!!item.pinned}
      onToggleFavorite={() => togglePin(item.id, !item.pinned, item, row.basePath)}
      designPath={sidebarItemDesignPath(item, activeApp)}
    />
  );
}

export function UnifiedSidebar({
  activeAppName,
  onAppChange,
  railOverlay = false,
  docsNav = false,
  docsPortal = false,
  docsPortalSearch = false,
}: UnifiedSidebarProps) {
  const { isMobile, setOpenMobile } = useSidebar();
  const location = useLocation();
  const { t, language } = useObjectTranslation();
  const areaName = useAreaLabel();
  const { appLabel } = useServedAppLabel();
  const { context, currentAppName } = useNavigationContext();
  const { user, activeOrganization } = useAuth();
  const { isAdmin: isWorkspaceAdmin } = useWorkspaceAdminStatus();
  // An entry with no `label` shows its target's CURRENT label, read from the
  // metadata cache at render time (objectui#9868). `nav:menu` wires the same
  // hook, so the two surfaces cannot name one entry two ways.
  const resolveNavTargetLabel = useNavTargetLabel({ byName: true });
  const resolveNavTargetIcon = useNavTargetIcon();
  const resolveNavTargetColor = useNavTargetColor();
  // Collapsed, the console's sidebar is hidden and its menu floats over the
  // content (objectstack#35062); a window starts in the reader's choice for
  // its side of the threshold, else expanded from 1280 px and collapsed below
  // (objectstack#36112), and `useResponsiveSidebar` gives it that state.
  const rail = useConsoleSidebarRail({ enabled: railOverlay });
  const sidebarRef = React.useRef<HTMLDivElement | null>(null);
  const railPanel = useConsoleSidebarRailPanel(rail, sidebarRef);
  // objectstack#36227 — from 768 px up the reader drags the docked sidebar's
  // right edge to resize it; this browser keeps the width, and the menu
  // floating over a collapsed sidebar takes it too.
  const [keptWidth, setKeptWidth] = useWorkspacePreference(
    CONSOLE_SIDEBAR_WIDTH_PREFERENCE,
    'user',
    CONSOLE_EXPANDED_SIDEBAR_WIDTH,
  );
  const [dragWidth, setDragWidth] = React.useState<number | null>(null);
  const sidebarWidth = dragWidth ?? keptWidth;
  // objectstack#36112 — from 768 px up the console draws no top bar: the
  // sidebar starts at the top of the window and carries the app menu and
  // the search in its head, with the bell or the home key beside them, and the account at its foot. The docs
  // portal is the one page in no app that draws the same (objectstack#37197).
  const shellChrome = rail.desktop && (context === 'app' || docsPortal);
  // objectstack#36362 — while the design mode is on, its bar is above the
  // sidebar, and the menu shows the app's own entries only: the person's
  // Favorites are not the app's to change.
  const designMode = useDesignModeActive();
  const { openCommandPalette } = useCommandPalette();
  const paletteMounted = useCommandPaletteProviderMounted();
  const hasCommandPalette = paletteMounted && (!docsPortal || docsPortalSearch);

  // A swipe from the edge the menu stands at opens it on a phone: the left edge,
  // or the right one in a right-to-left page.
  React.useEffect(() => {
    const EDGE_THRESHOLD = 30;
    const SWIPE_DISTANCE = 50;
    let touchStartX = 0;
    const handleTouchStart = (e: TouchEvent) => {
      touchStartX = e.touches[0].clientX;
    };
    const handleTouchEnd = (e: TouchEvent) => {
      const rtl = isRightToLeft(document.body);
      const fromEdge = rtl ? window.innerWidth - touchStartX : touchStartX;
      const inward = (e.changedTouches[0].clientX - touchStartX) * (rtl ? -1 : 1);
      if (fromEdge < EDGE_THRESHOLD && inward > SWIPE_DISTANCE && isMobile) {
        // Idempotent direct open (ADR-0054 C1) — no synthetic click dispatch.
        setOpenMobile(true);
      }
    };
    document.addEventListener('touchstart', handleTouchStart, { passive: true });
    document.addEventListener('touchend', handleTouchEnd, { passive: true });
    return () => {
      document.removeEventListener('touchstart', handleTouchStart);
      document.removeEventListener('touchend', handleTouchEnd);
    };
  }, [isMobile, setOpenMobile]);

  // On a phone the sidebar is a drawer over the page, so a route change closes
  // it: an entry tapped in the drawer opens its page uncovered, whichever row
  // (navigation, favorite, recent) it was (objectstack#29075). Keyed on the
  // route, not on any one row's handler, so a row added later closes it too.
  const routeKey = `${location.pathname}${location.search}`;
  const lastRouteKey = React.useRef(routeKey);
  React.useEffect(() => {
    if (lastRouteKey.current === routeKey) return;
    lastRouteKey.current = routeKey;
    if (isMobile) setOpenMobile(false);
  }, [routeKey, isMobile, setOpenMobile]);

  const { recentItems: allRecentItems } = useRecentItems();
  // A recent entry's text is the item's own, resolved on this render
  // (objectui#11678); the entry stores identity only.
  const recentLabel = useRecentItemLabel();
  const { favorites, removeFavorite, reorderFavorites, reorderNavPins, refreshLabel: refreshFavoriteLabel } = useFavorites();
  const chatDock = useChatDockControl();

  const metadata = useMetadata();
  const { apps: metadataApps } = metadata;
  const apps = metadataApps || [];
  // objectui#7256 — every "Home" row below follows the product's DECLARED
  // landing, so the sidebar cannot offer a second home the top bar disowns.
  const homePath = useHomePath();
  // The phone drawer's way out of the app: the platform home, never the landing,
  // which may be the app in view.
  const platformHomePath = usePlatformHomePath();
  // Filter switcher to non-hidden apps; active-app lookup spans all so
  // direct navigation to /apps/account still renders.
  const activeApps = apps.filter((a: any) => isSwitchedOn(a) && a.hidden !== true);
  // ADR-0048 (A) — route segment may be a package id; match by it (name fallback).
  const enabledApps = apps.filter(isSwitchedOn);
  const activeApp = matchAppBySegment(enabledApps, activeAppName || currentAppName) || activeApps[0];
  // objectstack#43614 — what this sidebar keeps per app is keyed by the app,
  // not by a name another package's app may share.
  const activeAppKey = appIdentityKey(apps, activeApp);
  // A Studio package entry is labelled from the package list (objectui#11863),
  // which this sidebar does not load, so it is left out here rather than drawn
  // as its id. The Studio landing lists the recent packages. Only the phone
  // drawer lists these rows: from 768 px up an app's sidebar has no Recent
  // (objectstack#47339), because the workbench lists every app's.
  const recentItems = isMobile ? allRecentItems.filter((item) => item.type !== 'package') : [];
  // `type: 'action'` nav items dispatch through here (framework#4509). The
  // sidebar renders inside ConsoleShell's GlobalActionRuntimeProvider, so this
  // resolves to the fully-wired console runner — confirm/param/result dialogs
  // included — with no provider of its own. An app's entries read their action
  // from the app's package (ADR-0150 D5); Home's entries are the shell's own
  // and name no package.
  const dispatchNavAction = useNavActionDispatch(
    context === 'app' && typeof activeApp?._packageId === 'string' && activeApp._packageId
      ? activeApp._packageId
      : undefined,
  );
  // The app's identity — `branding.logo`, or its `icon` on a tile — is drawn
  // by the top bar's app pill on desktop, so this sidebar draws no logo header
  // there (objectui#12201, which retired the one objectui#10827 added). On a
  // phone the top bar hides the pill, and the drawer header below names the
  // app instead.

  // Pin persistence, and the pinned section's order (objectui#12059). The app's
  // own menu is drawn in the order the app authors: arranging it is Studio's
  // job, so this sidebar offers no menu reorder and keeps no personal menu
  // order. A stored `objectui-nav-order-<app>` key from before is not read.
  // The pins are this app's alone (objectstack#47342).
  const { togglePin, applyPins, pinnedIds, reorderPins } = useNavPins(
    context === 'app' && activeApp ? { app: activeApp, apps } : undefined,
  );

  // The member's gates: `visible`, `requiredPermissions`, runtime
  // capabilities, and the object-read verdict the tree is pruned by. Built in
  // `useNavMemberGates`, which the app root's landing reads too, so the first
  // entry a member is sent to is one this sidebar draws (objectui#12426).
  const {
    evaluateVisibility: evalVis,
    checkPermission: checkPerm,
    checkCapability: checkCap,
    can,
    entryData,
  } = useNavMemberGates();

  // App-level context selectors (e.g. Studio's package scope). Their
  // values are injected into nav items as `{<id>}` template vars so a
  // single dropdown transparently scopes every secondary menu.
  const { contextValues, element: contextSelectorsUI } = useAppContextSelectors(
    activeAppKey || 'home',
    activeApp?.contextSelectors,
    t,
  );

  // The template context every navigation href here resolves with; the area
  // election below matches routes with it too, so it agrees with the drawn
  // highlight.
  //
  // objectstack#37575 — kept by content, not rebuilt per render: every row of
  // the menu takes it as a prop and is memoised (`NavigationItemRenderer`), so
  // a fresh object here redrew all of them each time the shell re-rendered.
  // `contextValues` is a fresh map every render, so it is keyed by its text.
  const contextValuesKey = JSON.stringify(contextValues);
  // objectstack#47788 — keyed the same way: which names exist, with a value or not.
  const selectorIdsKey: string | undefined = JSON.stringify(declaredSelectorIds(activeApp));
  const currentUserId = user?.id ?? null;
  const currentOrgId = activeOrganization?.id ?? null;
  const navTemplateContext = React.useMemo(
    () => ({
      currentUserId,
      currentOrgId,
      contextValues: JSON.parse(contextValuesKey) as Record<string, string>,
      contextSelectorIds: selectorIdsKey === undefined ? undefined : (JSON.parse(selectorIdsKey) as string[]),
      // objectstack#41604 — an entry's own bound value, its `recordId`'s `{data}`.
      entryData,
    }),
    [currentUserId, currentOrgId, contextValuesKey, selectorIdsKey, entryData],
  );

  // Area management.
  //
  // Area visibility is DERIVED from the items inside (objectui#3311 /
  // objectui#3319): an area is offered iff at least one of its navigation
  // items survives the same item-level guards NavigationRenderer applies
  // (`visible`, `requiredPermissions`, runtime capabilities, action-dispatcher
  // presence). The active area is elected among the VISIBLE areas only, so the
  // user is never landed in — or stranded on — an area that renders nothing.
  // The app menus ask the same function for every other app (`visibleAppAreas`,
  // objectstack#46242). They offer the areas under the app's name; this
  // sidebar lists them itself only where a host draws no such menu.
  //
  // Both trees are read on the app's own address (objectstack#46233), before
  // anything below asks which entry the route addresses. Memoised for cost
  // only: the rows are memoised on their entries (objectstack#37575).
  const areas: NavigationArea[] = React.useMemo(() => areasOnAppAddress(apps, activeApp), [apps, activeApp]);
  const appNavigationTree: NavigationItem[] | undefined = React.useMemo(
    () =>
      activeApp?.navigation
        ? navigationOnAppAddress(apps, activeApp, activeApp.navigation as NavigationItem[])
        : activeApp?.navigation,
    [apps, activeApp],
  );
  // An entry bound to an object the caller may not read is not drawn
  // (objectui#12109): the tree is pruned HERE, before it reaches the layout,
  // because no callback the layout asks answers "may this member read this
  // object" (see `withoutUnreadableObjectEntries`). Every area's tree and the
  // flat tree are pruned the same way, so the area election below and the drawn
  // menu read the same tree. Not memoised: a tree with nothing to prune comes
  // back as the very array it was, so a caller who may read everything hands
  // the layout the authored tree, and nothing downstream keys on the identity
  // of a pruned one (AGENTS.md #10).
  // The Account app's `grp_account_menu` is the account menu's rows, never
  // this sidebar's (objectstack#39901).
  const readableAppNavigation: NavigationItem[] | undefined = appNavigationTree
    ? withoutUnreadableObjectEntries(withoutAccountMenuGroup(appNavigationTree), can)
    : appNavigationTree;
  // A `doc` entry the member may not read is not drawn (objectui#10188) —
  // defence in depth behind the server's app read, which already drops it
  // (objectstack#19790). Asked only in an app: on Home `activeApp` is merely
  // the first app, whose menu this sidebar does not draw.
  const checkDocTarget = useNavDocTargetCheck(
    context === 'app' ? [activeApp?.navigation, ...areas.map((area) => area.navigation)] : [],
  );
  const areaGates = {
    evaluateVisibility: evalVis,
    checkPermission: checkPerm,
    checkCapability: checkCap,
    checkDocTarget,
    can,
    // This sidebar always wires `onAction={dispatchNavAction}` on its
    // NavigationRenderer (framework#4509), so `action` items render and
    // count as area content.
    hasActionHandler: !!dispatchNavAction,
  };
  const visibleAreas = visibleAppAreas(areas, areaGates);
  // A page's area is judged by the entries drawn for this member: a hidden
  // entry with the same address in another area claims no page (objectstack#46242).
  const drawnAreas = areasAsDrawn(visibleAreas, areaGates);
  // The route the area election reads: in an app, the area whose navigation
  // holds the entry the current page addresses is shown (`electSidebarArea`).
  const areaRoute: SidebarAreaRoute | null =
    context === 'app' && activeApp
      ? {
          pathname: location.pathname,
          search: location.search,
          basePath: `/apps/${appAddressSegment(apps, activeApp)}`,
          templateContext: navTemplateContext,
        }
      : null;
  const { userId: areaUserId, orgId: areaOrgId } = useAreaPageScope();
  const electArea = (currentId: string | null): string | null => {
    return electSidebarArea(drawnAreas, currentId, areaRoute, {
      picked: pickedArea(location.state),
      // The app's root is a phone's home: the area last used in this browser,
      // else the one holding the app's declared landing.
      home: activeAppKey
        ? [
            readAreaMemory({ userId: areaUserId, orgId: areaOrgId }, activeAppKey).last,
            landingAreaId(activeApp?.landing, drawnAreas, evalVis),
          ]
        : [],
    });
  };
  // Kept with the app it was chosen in: another app may use the same area ids.
  const [areaChoice, setAreaChoice] = React.useState<{ appKey: string | undefined; id: string | null }>(() => ({
    appKey: activeAppKey,
    id: electArea(null),
  }));
  if (areaChoice.appKey !== activeAppKey) setAreaChoice({ appKey: activeAppKey, id: electArea(null) });
  const activeAreaId = areaChoice.appKey === activeAppKey ? areaChoice.id : null;
  const setActiveAreaId = React.useCallback(
    (id: string) => {
      setAreaChoice({ appKey: activeAppKey, id });
      if (activeAppKey) rememberArea({ userId: areaUserId, orgId: areaOrgId }, activeAppKey, id, null);
    },
    [activeAppKey, areaUserId, areaOrgId],
  );

  // Every menu a page can be remembered for: the areas, or the one menu of an
  // app without any (objectstack#46560). The workbench is the home, which
  // opens on its first page.
  const drawnMenus =
    context === 'app' && !isWorkbenchApp(activeApp)
      ? areas.length > 0
        ? drawnAreas
        : areasAsDrawn(appMenus([], readableAppNavigation), areaGates)
      : [];

  // Of the entries, not the areas alone: one that is judged late (it waits for a
  // read) can be the open page's, in an area other entries had shown already.
  const drawnEntryIds = JSON.stringify((areas.length > 0 ? drawnAreas : drawnMenus).map((area) => [area.id, area.navigation.map((entry) => entry.id)]));
  const statePick = pickedArea(location.state);

  // Re-elect when the app, the entries drawn or the route changes. The
  // current area stays while it is still visible and holds the page or its
  // object, or no area does (`electSidebarArea`), so merely REVEALING a new area never steals the
  // user's selection, and a user's own pick holds on a page it addresses.
  //
  // The page is remembered for the area elected here, not for the one shown a
  // frame earlier, and only when an entry of that area addresses it. Reading
  // the docs is no use of an area, whichever holds an entry for them.
  React.useEffect(() => {
    const id = electArea(activeAreaId);
    setAreaChoice((prev) => (prev.appKey === activeAppKey && prev.id === id ? prev : { appKey: activeAppKey, id }));
    const elected = areas.length > 0 ? drawnMenus.find((area) => area.id === id) : drawnMenus[0];
    if (elected && areaRoute && activeAppKey && !isAppDocsPath(location.pathname) && areaAddressesRoute(elected, areaRoute)) {
      rememberArea(
        { userId: areaUserId, orgId: areaOrgId },
        activeAppKey,
        elected.id,
        pageToRemember(location, areaRoute.basePath),
      );
    }
  }, [activeAppKey, drawnEntryIds, location.pathname, location.search, statePick, context, areaUserId, areaOrgId]);

  // Resolve navigation items. The render-time `?? visibleAreas[0]` fallback
  // covers the frame between a gating change hiding the active area and the
  // effect above re-electing.
  const activeArea = visibleAreas.find((a) => a.id === activeAreaId) ?? visibleAreas[0];
  const appNavigation: NavigationItem[] = activeArea?.navigation || readableAppNavigation || [];
  const openAreas: OpenAppAreas | null =
    context === 'app' && activeApp && activeAppKey && areaRoute && !docsPortal
      ? {
          app: activeApp,
          appKey: activeAppKey,
          basePath: areaRoute.basePath,
          areas: visibleAreas,
          gates: areaGates,
          templateContext: navTemplateContext,
          activeAreaId: activeArea?.id ?? null,
          showArea: setActiveAreaId,
        }
      : null;
  usePublishOpenAppAreas(openAreas);

  // objectstack#46246 — in the design mode the menu's editor says which areas
  // the app has, the ones this admin is not shown included. Picking one changes
  // the menu being edited and opens no page; the pick holds until the page
  // moves the sidebar to another area.
  const [designAreas, setDesignAreas] = React.useState<DesignModeAreas | null>(null);
  const [designPick, setDesignPick] = React.useState<{ appKey?: string; at: string | null; id: string } | null>(null);
  const shownAreaId = activeArea?.id ?? null;
  if (designPick && (!designMode || designPick.appKey !== activeAppKey || designPick.at !== shownAreaId)) setDesignPick(null);
  // One the editor does not hold, or has deleted since, is no area to edit: it falls back to the first.
  const designAreaId =
    [designPick?.id, shownAreaId].find((id) => id && (!designAreas || designAreas.areas.some((area) => area.id === id))) ??
    designAreas?.areas[0]?.id ??
    null;
  const pickDesignArea = React.useCallback(
    (id: string) => setDesignPick({ appKey: activeAppKey, at: shownAreaId, id }),
    [activeAppKey, shownAreaId],
  );

  // Home navigation items. For workspace admins we surface the full system
  // ("Administration") nav right here on /home — previously the home context
  // showed ONLY a "Home" link, so a fresh env (no apps yet) rendered a bare
  // centered page with the real menu nowhere in sight.
  // Non-admins get just Home — system administration is owner/admin-gated.
  const homeNavigation: NavigationItem[] = React.useMemo(() => {
    const items: NavigationItem[] = [
      { id: 'home-dashboard', label: t('home.nav', { defaultValue: 'Home' }), type: 'url' as const, url: homePath, icon: 'home' },
      // Package documentation portal (ADR-0046) — visible to all users, not
      // just workspace admins, so it lives in the base items rather than the
      // admin cluster below.
      { id: 'docs', label: t('layout.systemNav.documentation', { defaultValue: 'Documentation' }), type: 'url' as const, url: '/docs', icon: 'book-open' },
    ];
    if (isWorkspaceAdmin) {
      // #3590 — `sys-settings` targets the system hub `/apps/setup/system`, not
      // the bare `/apps/setup`. This cluster exists FOR the fresh env described
      // above (no apps yet), and that is precisely where bare `/apps/setup` is a
      // dead link: with zero apps it renders `AppContent`'s "No Apps Configured"
      // empty state (`isSystemRoute` keys on a `/system` segment), so an admin
      // landing on `/home` — `resolveLandingPath([])` — had no way through. The
      // `/system` form resolves in BOTH branches (`extraRoutesNoApp` with no
      // active app, `extraRoutes` once one exists), so an app-bearing deployment
      // now reaches the hub here instead of whatever app `/apps/setup` fell back
      // to. Every sibling below already spelled `/apps/setup/system/...` — the
      // datasource entry excepted: it names the engine's canonical
      // `/apps/setup/metadata/datasource` route (#3660), because for it the
      // `system/...` spelling is a redirect rather than a page. There is no
      // Object Manager entry: objects are Studio's (objectstack ADR-0146 D1),
      // and Setup keeps the datasource alone of the metadata types.
      const adminItems: NavigationItem[] = [
        { id: 'sys-settings', label: t('layout.systemNav.systemSettings', { defaultValue: 'System Settings' }), type: 'url' as const, url: '/apps/setup/system', icon: 'settings' },
        { id: 'sys-apps', label: t('layout.systemNav.applications', { defaultValue: 'Applications' }), type: 'url' as const, url: '/apps/setup/system/apps', icon: 'layout-grid' },
        { id: 'sys-marketplace', label: t('layout.systemNav.appMarketplace', { defaultValue: 'App Marketplace' }), type: 'url' as const, url: '/apps/setup/system/marketplace', icon: 'store' },
        // #3660 — canonical `…/metadata/datasource`, not the legacy
        // `…/component/metadata/resource?type=datasource` alias. The alias
        // renders `LegacyMetadataRedirect`, a bare `<Navigate>` onto this very
        // URL, so pointing here removes a hop without moving the landing page.
        // The alias route itself is untouched.
        { id: 'sys-datasources', label: t('layout.systemNav.datasources', { defaultValue: 'Datasources' }), type: 'url' as const, url: '/apps/setup/metadata/datasource', icon: 'database' },
        { id: 'sys-users', label: t('layout.systemNav.users', { defaultValue: 'Users' }), type: 'url' as const, url: '/apps/setup/system/users', icon: 'users' },
        { id: 'sys-orgs', label: t('layout.systemNav.organizations', { defaultValue: 'Organizations' }), type: 'url' as const, url: '/apps/setup/system/organizations', icon: 'building-2' },
        { id: 'sys-roles', label: t('layout.systemNav.roles', { defaultValue: 'Roles' }), type: 'url' as const, url: '/apps/setup/system/roles', icon: 'shield' },
        { id: 'sys-config', label: t('layout.systemNav.configuration', { defaultValue: 'Configuration' }), type: 'url' as const, url: '/apps/setup/system/settings', icon: 'sliders-horizontal' },
      ];
      items.push({
        id: 'sys-administration',
        label: t('layout.systemNav.administration', { defaultValue: 'Administration' }),
        type: 'group' as const,
        icon: 'shield',
        // Opened by default (objectui#3609). On `/home` this group IS the
        // admin's navigation, and this cluster exists for the zero-app
        // deployment whose whole complaint was "no way through" — its entries
        // behind a closed disclosure would re-create that. `NavigationRenderer`
        // opens a group that declares nothing (objectui#13336), so this line
        // restates that default; it is kept so the intent is written on the
        // group itself rather than left to whatever the renderer defaults to.
        expanded: true,
        children: adminItems,
      });
    }
    return items;
  }, [t, isWorkspaceAdmin, homePath]);

  // objectstack#46560 — on a desktop the workbench is the home: its menu starts
  // with the console's own entries, then the ones the app serves, and lists the
  // person's apps. While its menu is being designed the editor shows the app's.
  const workbench = context === 'app' && isWorkbenchApp(activeApp);
  const desktopHome = useDesktopHome();
  const homeMenu = workbench && shellChrome && desktopHome && !designMode && !docsNav;
  // Where the home has a key, the menu's entries and the key's dot stand in for
  // the bell.
  const bell = useHomeKey() === null;
  // Asked for only where this menu shows the counts.
  const { unread, approvals } = useWaitingCounts(homeMenu);
  // A permission set that hides the workbench takes the entries it serves out
  // of the menu; the home, its fixed entries and its apps are everybody's.
  // Until the first answer says whether one does, none is drawn and then taken
  // away.
  const { pending: servedAppsPending } = useLauncherApps(apps);
  const servesWorkbench = useServedApps(homeMenu ? [activeApp] : []).length > 0;
  const workbenchHidden = servedAppsPending || !servesWorkbench;
  const homeLabel = t('home.nav', { defaultValue: 'Home' });
  const notificationsLabel = t('sidebar.notifications', { defaultValue: 'Notifications' });
  const approvalsLabel = t('sidebar.approvals', { defaultValue: 'Approvals' });
  // Read at every width: a pin of one of them is a favorite the workbench lists
  // (objectstack#47342), though only the desktop home draws this menu.
  // Memoised for cost only: the rows are memoised on their entries.
  const homeMenuEntries = React.useMemo(
    () =>
      workbench
        ? [
            ...fixedHomeEntries({
              segment: appAddressSegment(apps, activeApp) ?? activeApp.name,
              labels: { home: homeLabel, notifications: notificationsLabel, approvals: approvalsLabel },
              unread,
              approvals,
            }),
            ...(homeMenu && workbenchHidden ? [] : configurableHomeEntries(readableAppNavigation ?? [], visibleAreas)),
          ]
        : [],
    [
      workbench,
      homeMenu,
      workbenchHidden,
      apps,
      activeApp,
      homeLabel,
      notificationsLabel,
      approvalsLabel,
      unread,
      approvals,
      readableAppNavigation,
      JSON.stringify(visibleAreas.map((area) => area.id)),
    ],
  );

  // Determine which navigation to show based on context
  const navigationItems = context === 'home' ? homeNavigation : homeMenu ? homeMenuEntries : appNavigation;
  // ADR-0048 (A) — the app's one address among the full metadata list, the
  // list `/apps/SEGMENT` resolves on: its package id when that reaches this
  // app, else its name (a package's second app shares the first app's id).
  const basePath = context === 'app' && activeApp ? `/apps/${appAddressSegment(apps, activeApp)}` : '';
  // objectstack#42404 — Studio's AI-service types are withheld where the deployment serves no AI.
  const aiServiceAbsent = useAiServiceState({ enabled: context === 'app' && activeApp?.name === 'studio' }).absent;
  const studioNavigationItems = React.useMemo(() => {
    if (context !== 'app' || activeApp?.name !== 'studio') return navigationItems;
    const walk = (items: NavigationItem[]): NavigationItem[] =>
      items.flatMap((item): NavigationItem[] => {
        if (isMetadataDirectoryItem(item)) return [];
        if (aiServiceAbsent && isAiServiceNavItem(item)) return [];
        // A separator has no children to walk (objectui#10867).
        if (item.type === 'separator') return [item];
        const children = item.children?.length ? walk(item.children) : item.children;
        if (item.type === 'group' && children?.length === 0) return [];
        if (children !== item.children) {
          return [{ ...item, children }];
        }
        return [item];
      });
    return walk(navigationItems).flatMap((item) => {
      if (!isOverviewGroup(item)) return [item];
      return item.children ?? [];
    });
  }, [activeApp?.name, aiServiceAbsent, context, navigationItems]);

  // Apply pin state
  const processedNavigation = React.useMemo(
    () => applyPins(studioNavigationItems),
    [studioNavigationItems, applyPins],
  );

  // objectstack#39948 — whether Favorites and Recent are open: one choice per
  // person, the same in every app (Favorites open, Recent closed until they
  // choose). Recent is drawn by the workbench and by a phone's drawer.
  const { sections, setSectionOpen } = useSidebarSections();
  const onFavoritesCollapsedChange = React.useCallback(
    (collapsed: boolean) => setSectionOpen('favorites', !collapsed),
    [setSectionOpen],
  );
  const onRecentOpenChange = React.useCallback((open: boolean) => setSectionOpen('recent', open), [setSectionOpen]);
  const onAppsOpenChange = React.useCallback((open: boolean) => setSectionOpen('apps', open), [setSectionOpen]);
  const recentLabelId = React.useId();

  // objectstack#35881 — on a phone the app's root is the app's home, its whole
  // menu: this sidebar draws its own navigation tree into the slot that page
  // holds (`PhoneAppHome`), so the page lists what the sidebar lists, in its
  // order, under the same gates.
  const phoneHomeSlot = usePhoneAppHomeSlot();
  // objectstack#36739 — what the host draws at the sidebar's bottom.
  const footerSlot = useSidebarFooterSlot();

  // One ⋯ menu on every entry, in place of the pin action (objectui#12427):
  // its first entry adds the entry to Favorites or removes it, through the
  // same pin store the pin action wrote. Not on a phone, where the sidebar
  // draws no per-entry control (objectui#1055) and pinning stays off. Its
  // Design entry opens what the app bar's Edit app opens for the entry, in the
  // app whose navigation this is (objectui#12520).
  //
  // objectstack#37575 — one callback across renders while the pin store and
  // the app are the same, for the same reason as `navTemplateContext` above.
  const renderNavItemAction = React.useMemo(() => navItemActionRenderer(togglePin, activeApp), [togglePin, activeApp]);

  // The favorites that are not navigation entries (an object, a record, a
  // dashboard, a page or an app the user starred) are rows of the same
  // Favorites section, after the pinned entries, at the top of the sidebar
  // (objectui#12427). They used to be a group of their own after Recent, below
  // the fold on a long menu. Each row shows its stored label (the store's
  // `refreshLabel` keeps it current) and carries the same ⋯ menu, whose
  // favorites entry removes it. Its Design entry reads the app the favorite's
  // own address names, which need not be this one (objectui#12520). A phone
  // keeps the control it had (no hover).
  //
  // A starred list view (objectstack#27594) is a row of the app it was
  // starred in, the app its address names, drawn with its object's icon. The
  // rows are the user's to order: dragged, they keep the order on every device
  // (the favorites store's `reorderFavorites`). A phone, which draws no drag,
  // keeps them in that order.
  // The objects the Recent, Favorites and Starred rows name, asked in ONE
  // presence read; a name not answered `read` is asked nothing by name
  // (objectstack#34692, as Home's recent rows).
  //
  // objectstack#47342 — the workbench lists the starred menu items of every app.
  const navPins = React.useMemo(
    () => (workbench ? locateNavPins(favorites, apps, { app: activeApp, menu: homeMenuEntries }) : []),
    [workbench, favorites, apps, activeApp, homeMenuEntries],
  );
  const contentObjectNames = [
    ...new Set(
      [
        ...favorites.map((f) => favoriteItemObject(f)),
        ...navPinObjectNames(navPins),
        ...recentItems.slice(0, 5).map((r) => recentItemObject(r)),
      ].filter((name): name is string => !!name),
    ),
  ].sort();
  const contentObjectReading = readRecentObjects(metadata, contentObjectNames);
  const contentTile = (kind: string, objectName?: string, icon?: string) => (
    <ContentItemTile
      kind={kind}
      objectName={objectName}
      objectRead={!objectName || contentObjectReading(objectName) === 'read'}
      icon={icon}
      targetIcon={resolveNavTargetIcon}
      targetColor={resolveNavTargetColor}
      size={isMobile ? 'md' : 'sm'}
      className="-mx-0.5"
    />
  );
  // objectstack#39946 — a business app lists its own content favorites (and
  // those no app owns); the workbench lists none (objectstack#47342).
  const contentFavorites = workbench ? [] : sidebarContentFavorites(favorites, enabledApps, activeApp);
  const compactFavoriteFace = useCompactFavoriteFace(enabledApps, contentObjectReading);
  // objectstack#37863 — a favourite conversation's row opens the drawer in
  // place on it (the target its history row opens), and its address only where
  // no drawer takes it: no host, the app's AI inquiry page (A4), or a click
  // that asks for a new tab. A conversation the server answers is gone or not
  // this user's is drawn unavailable and opens nothing; its ⋯ still removes it.
  // objectstack#38454 — a conversation starred on an app's `ai:chat` page
  // reopens on that page: its row follows the page's address, never the drawer.
  // The workbench's conversations are in its full list alone, and are read once
  // it opens.
  const [fullListOpened, setFullListOpened] = React.useState(false);
  const unavailableConversations = useUnavailableConversationFavorites(
    workbench && fullListOpened ? favorites : contentFavorites,
    resolveAiApiBase(),
    refreshFavoriteLabel,
  );
  const openConversationFavorite = (item: FavoriteItem, event: React.MouseEvent) => {
    const target = conversationFavoriteTarget(item);
    if (!target) return;
    if (unavailableConversations.has(item.id)) {
      event.preventDefault();
      return;
    }
    if (conversationFavoritePage(item)) return;
    if (!chatDock || chatDock.askPageActive) return;
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    chatDock.open(target);
    if (isMobile) setOpenMobile(false);
  };
  const unavailableText = t('sidebar.conversationUnavailable', { defaultValue: 'This conversation is no longer available' });
  const contentFavoriteRow = (item: FavoriteItem, drag?: FavoriteRowDragProps) => {
    const unavailable = unavailableConversations.has(item.id);
    return (
      <>
        <SidebarMenuButton
          asChild
          tooltip={unavailable ? `${item.label} · ${unavailableText}` : item.label}
          className={unavailable ? INERT_FAVORITE_ROW_BUTTON_CLASS : undefined}
        >
          <NavTargetLink
            to={item.href}
            {...(drag ?? {})}
            onClick={item.type === 'conversation' ? (event) => openConversationFavorite(item, event) : undefined}
            onAuxClick={unavailable ? preventInertRowAuxClick : undefined}
            aria-disabled={unavailable || undefined}
            data-unavailable={unavailable || undefined}
            className={unavailable ? 'text-muted-foreground line-through decoration-muted-foreground/60' : undefined}
          >
            {/* objectstack#36141 — the menu's tiles: an object, one of its
                views or records is that object's tile, the rest neutral. */}
            {contentTile(item.type, favoriteItemObject(item), item.type === 'view' ? item.icon : undefined)}
            <span className="truncate">{item.label}</span>
            {unavailable ? <span className="sr-only">{`(${unavailableText})`}</span> : null}
          </NavTargetLink>
        </SidebarMenuButton>
        <SidebarItemMenu
          label={item.label}
          href={item.href}
          isFavorite
          onToggleFavorite={() => removeFavorite(item.id)}
          designPath={favoriteDesignPath(item, apps)}
        />
      </>
    );
  };
  const contentFavoriteRows = contentFavorites.length === 0
    ? []
    : isMobile
      ? contentFavorites.map(item => <SidebarMenuItem key={item.id}>{contentFavoriteRow(item)}</SidebarMenuItem>)
      : [
          <SortableFavoriteRows
            key="favorite-rows"
            items={contentFavorites}
            onReorder={reorderFavorites}
            renderRow={contentFavoriteRow}
          />,
        ];
  // objectstack#39947 — the section's last row, 「全部收藏」, opens every
  // favorite grouped by app, with the count against the cap.
  const fullList = {
    favorites,
    face: compactFavoriteFace,
    onRemove: removeFavorite,
    onOpen: (item: FavoriteItem, event: React.MouseEvent) => {
      if (item.type === 'conversation') openConversationFavorite(item, event);
    },
    goneNote: (item: FavoriteItem) => (unavailableConversations.has(item.id) ? unavailableText : undefined),
    isMobile,
  };
  if (workbench) {
    // The rows of the workbench's section: every app's starred menu items, then
    // that list, which holds the content favorites too (objectstack#47342).
    if (favorites.length > 0) {
      contentFavoriteRows.push(
        <WorkbenchFavorites
          key="workbench-favorites"
          {...fullList}
          apps={apps}
          workbench={activeApp}
          pins={navPins}
          menuPending={homeMenu && servedAppsPending}
          objectReading={contentObjectReading}
          onAction={dispatchNavAction}
          onReorder={reorderNavPins}
          onOpenChange={(open) => open && setFullListOpened(true)}
        />,
      );
    }
  } else if (allFavoritesEntryShown(favorites, enabledApps, activeApp)) {
    contentFavoriteRows.push(<AllFavoritesEntry key="all-favorites" {...fullList} apps={enabledApps} />);
  }

  // The app's menu: its context selectors, its area switcher and its
  // navigation tree. Drawn in the sidebar, and on a phone also into the app
  // home's slot (objectstack#35881), so the two cannot differ.
  const renderAppMenu = (where: 'sidebar' | 'home') => (
    <>
          {/* App-level context selectors (e.g. package scope) */}
          {contextSelectorsUI && (
            <SidebarGroup className="group-data-[state=collapsed]:hidden px-2 pb-1">
              <div className="rounded-lg border border-sidebar-border/70 bg-sidebar-accent/25 p-1.5 shadow-xs">
                <SidebarGroupContent>
                  {contextSelectorsUI}
                </SidebarGroupContent>
              </div>
            </SidebarGroup>
          )}

          {/* Area Switcher — for a host that draws this sidebar without the
              console's head and top bar, whose app menus list the areas
              (objectstack#46242). Offered only when MULTIPLE areas are visible;
              area visibility is derived from the items inside (#3319) */}
           {!railOverlay && hasAreas(visibleAreas) && (
             <SidebarGroup>
               <SidebarGroupLabel className={`flex items-center gap-1.5 text-foreground/[0.68] ${HIDDEN_ICON_LABEL_NOT_FOCUSABLE}`}>
                 <Layers className="h-3.5 w-3.5" />
                 {t('sidebar.area', { defaultValue: 'Area' })}
               </SidebarGroupLabel>
               <SidebarGroupContent>
                 <SidebarMenu>
                   {visibleAreas.map((area) => {
                     const AreaIcon = getIcon(area.icon);
                     const isActiveArea = area.id === activeArea?.id;
                     const areaLabel = areaName(area);
                     return (
                       <SidebarMenuItem key={area.id}>
                         <SidebarMenuButton
                           isActive={isActiveArea}
                           tooltip={areaLabel}
                           onClick={() => setActiveAreaId(area.id)}
                         >
                           <AreaIcon className="h-4 w-4" />
                           <span>{areaLabel}</span>
                         </SidebarMenuButton>
                       </SidebarMenuItem>
                     );
                   })}
                 </SidebarMenu>
               </SidebarGroupContent>
             </SidebarGroup>
           )}

           {/* App Navigation tree. `locale` is the same `language` the area
               labels above resolve in, so an entry label written as an inline
               locale map reads the viewer's entry too (objectui#11299).
               objectstack#36363 — while the design mode is on, the app's
               menu is drawn by its editor instead, one area's at a time in an
               app that has areas (objectstack#46246). */}
           {designMode && where === 'sidebar' && context === 'app' && activeApp ? (
             <React.Suspense fallback={null}>
               <DesignModeMenu
                 app={activeApp}
                 areaId={designAreaId}
                 onAreas={setDesignAreas}
                onPickArea={pickDesignArea}
                 basePath={basePath}
                 resolveTargetLabel={resolveNavTargetLabel}
                 resolveTargetIcon={resolveNavTargetIcon}
               />
             </React.Suspense>
           ) : (
           <NavigationRenderer
             items={processedNavigation}
             basePath={basePath}
             evaluateVisibility={evalVis}
             checkPermission={checkPerm}
             checkCapability={checkCap}
             checkDocTarget={checkDocTarget}
             // The workbench's own pins are among its rows of every app's (objectstack#47342).
             enablePinning={!isMobile && !designMode && !workbench}
             // On a phone no row draws a per-entry control (objectui#1055),
             // the drawer's or the app home's; the pins that once offered an
             // entry to the bottom bar are gone with it (objectstack#35882).
             renderItemAction={isMobile ? undefined : renderNavItemAction}
             // The app home lists the menu alone: no Favorites section there
             // (objectstack#35881), nor while the design mode is on (objectstack#36362).
             extraFavorites={where === 'home' || designMode ? undefined : contentFavoriteRows}
             favoritesCollapsed={!sections.favorites}
             // objectstack#39946 — the workbench's Favorites follow its menu.
             favoritesPlacement={workbench ? 'end' : 'start'}
             afterEntries={
               homeMenu ? <HomeAppsSection apps={apps} open={sections.apps} onOpenChange={onAppsOpenChange} /> : undefined
             }
             onFavoritesCollapsedChange={where === 'home' ? undefined : onFavoritesCollapsedChange}
             pinnedOrder={pinnedIds}
             onPinnedReorder={reorderPins}
             resolveTargetLabel={resolveNavTargetLabel}
             resolveTargetIcon={resolveNavTargetIcon}
             resolveTargetColor={resolveNavTargetColor}
             entryTileColors={homeMenu ? HOME_ENTRY_TILE_COLORS : undefined}
             locale={language}
             onAction={dispatchNavAction}
             t={t}
             templateContext={navTemplateContext}
             describeUnknownName={describeUnknownNavName}
           />
           )}
    </>
  );

  return (
    <div
      data-testid="console-sidebar-frame"
      className={cn(railPanel.frameClassName, dragWidth !== null && SIDEBAR_RESIZING_FRAME)}
      style={rail.desktop ? ({ '--sidebar-width': `${sidebarWidth}px` } as React.CSSProperties) : undefined}
    >
    <Sidebar
      ref={sidebarRef}
      collapsible={railPanel.collapsible}
      className={cn((!rail.desktop || designMode) && CONSOLE_BELOW_TOP_BAR, railPanel.panelClassName)}
      {...railPanel.panelProps}
    >
      {/* Mobile-only drawer header — the app's glyph and name (objectui#12201
          item 3). On a phone the top bar hides the app pill, so this is the
          one place that says which app the user is in. It replaces the old
          Home row, and keeps that row's job: the trailing 「All apps」
          button is the way back out of the app, since a phone has no
          path-separator, no back arrow and no top-bar pill to open. Render
          it inside the sheet header so it survives the SidebarHeader vs
          SidebarContent split. */}
      {isMobile && context === 'app' && activeApp && (
        <SidebarHeader className="border-b p-1.5">
          <div className="flex min-h-[44px] items-center gap-2.5 px-2" data-testid="mobile-sidebar-app">
            <AppMark app={activeApp} size="md" />
            <span className="flex-1 truncate text-[15px] font-semibold">
              {railOverlay && activeArea && hasAreas(visibleAreas) ? (
                <AppAreaName app={appLabel(activeApp)} area={areaName(activeArea)} />
              ) : (
                appLabel(activeApp)
              )}
            </span>
            <Link to={platformHomePath ?? homePath} onClick={() => setOpenMobile(false)} data-testid="mobile-sidebar-home" aria-label={t('layout.appSwitcher.allApps', { defaultValue: 'All apps' })} title={t('layout.appSwitcher.allApps', { defaultValue: 'All apps' })} className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring">
              <LayoutGrid className="h-5 w-5" />
            </Link>
          </div>
        </SidebarHeader>
      )}
      {shellChrome && (activeApp || docsPortal) && (
        <SidebarHeader className="gap-0 p-0" data-testid="sidebar-shell-head">
          {/* objectstack#43758 — the page bar's own height and line, so the two
              lines are one and the app's name stands beside the page's. */}
          <div
            className={cn('flex min-w-0 shrink-0 items-center gap-1 border-b px-2', PAGE_BAR_HEIGHT)}
            data-testid="sidebar-shell-head-app"
          >
            {!homeMenu && <HomeKey />}
            {docsPortal ? (
              // objectstack#37197 — the portal is in no app: a neutral head
              // that opens the app list, with no app checked.
              <SidebarDocsPortalMenu onAppChange={(segment) => confirmUnsavedLeave(() => onAppChange?.(segment))} gates={areaGates} />
            ) : homeMenu ? (
              <HomeMenuHead />
            ) : (
              <SidebarAppMenu
                activeAppName={activeAppName ?? activeAppKey ?? activeApp.name}
                onAppChange={(segment) => confirmUnsavedLeave(() => onAppChange?.(segment))}
                openAreas={openAreas}
                gates={areaGates}
                designAreas={
                  designMode && designAreas && hasAreas(designAreas.areas)
                    ? { ...designAreas, activeAreaId: designAreaId, onPick: pickDesignArea }
                    : null
                }
              />
            )}
            <LocalizedSidebarTrigger
              className="text-muted-foreground"
              aria-label={t('sidebar.collapse', { defaultValue: 'Collapse sidebar' })}
              data-testid="sidebar-collapse"
            />
          </div>
          {(hasCommandPalette || bell) && (
          <div className="flex min-w-0 items-center gap-1.5 px-2 pb-1 pt-2">
            {hasCommandPalette && (
              <button
                type="button"
                data-testid="action:command-palette:open"
                aria-label={t('console.search', { defaultValue: 'Search…' })}
                aria-keyshortcuts="Meta+K Control+K"
                onClick={openCommandPalette}
                className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md border bg-background/60 px-2 text-muted-foreground transition-colors hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                <Search className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="flex-1 truncate text-start text-sm">{t('console.search', { defaultValue: 'Search…' })}</span>
                <kbd className="pointer-events-none inline-flex h-5 items-center gap-0.5 rounded border bg-background px-1.5 text-xs font-medium text-muted-foreground">
                  <span className="text-xs">⌘</span>K
                </kbd>
              </button>
            )}
            {bell && <InboxBell />}
          </div>
          )}
          {!bell && <InboxArrivals />}
        </SidebarHeader>
      )}
      <SidebarContent className={`pt-2 ${ICON_RAIL_SCROLLS_VERTICALLY}`}>
        {docsPortal || (docsNav && context === 'app' && activeApp) ? (
          // objectstack#37150 — an app's docs page: the docs' own navigation,
          // drawn here by the page (it carries its own landmark). The docs
          // portal's tree, likewise (objectstack#37197).
          <SidebarDocsNavTarget />
        ) : (
        <>
        {/* The sidebar's one navigation landmark, so assistive tech can jump
            to it. The `Sidebar` primitive draws a plain `div` (and a dialog on
            a phone) and is Shadcn-synced, so the landmark rides inside its
            content slot, where it reaches the drawer as well. */}
        <nav
          aria-label={t('console.nav.menuLabel', { defaultValue: 'App navigation' })}
          className="transition-opacity duration-200 ease-in-out"
        >
          {context === 'app' && activeApp ? (
           <>
          {renderAppMenu('sidebar')}

           {/* The app's report index is an entry its navigation declares,
               `{ type: 'report' }` with no `reportName` (objectstack#27525):
               the renderer above draws it, and the sidebar injects no index
               row of its own. An app whose navigation declares none shows
               none. */}

           {/* Recent Items — a disclosure whose state is kept (objectstack#39948).
               The workbench lists every app's, compact (`workbenchRecentRow`);
               its desktop menu lists none, because the home page does
               (objectstack#46560). Any other app lists its recent items in
               the phone drawer alone (objectstack#47339). */}
           {homeMenu ? null : workbench ? (
             <WorkbenchRecentSection
               apps={enabledApps}
               title={t('sidebar.recent', { defaultValue: 'Recent' })}
               open={sections.recent}
               onOpenChange={onRecentOpenChange}
               isMobile={isMobile}
             />
           ) : recentItems.length > 0 && (
             <NavigationGroupSection
               label={t('sidebar.recent', { defaultValue: 'Recent' })}
               open={sections.recent}
               onOpenChange={onRecentOpenChange}
               isMobile={isMobile}
               labelId={recentLabelId}
               data-testid="sidebar-recent"
             >
               {recentItems.slice(0, 5).map(item => (
                 <SidebarMenuItem key={item.id}>
                   <SidebarMenuButton asChild tooltip={recentLabel(item)}>
                     <Link to={item.href}>
                       {contentTile(item.type, recentItemObject(item))}
                       <span className="truncate">{recentLabel(item)}</span>
                     </Link>
                   </SidebarMenuButton>
                 </SidebarMenuItem>
               ))}
             </NavigationGroupSection>
           )}
           </>
         ) : (
           /* Home Navigation */
           <>
           {/* ONE navigation renderer, both arms (objectui#3609).

               This arm used to hand-roll
               `homeNavigation.map(item => <Link to={item.url || '/home'}>)`.
               That map does not recurse, so `type: 'group'` was simply
               unsupported here — and home navigation is the only navigation
               that groups. The nine-entry Administration cluster collapsed into
               a single row; a group carries no `url` of its own, so
               `|| '/home'` pointed that row back at the page the user was
               already standing on, and not one child ever reached the DOM.
               `resolveLandingPath([])` sends a fresh-deployment admin to
               exactly this screen, and `HomePage` deliberately dropped its own
               System card because "the system entries are already in the nav" —
               so the net effect was an admin with no route into system
               administration at all.

               Routing this arm through the SAME `NavigationRenderer` the app
               arm uses (above) removes the divergence instead of teaching a
               second renderer to recurse: groups render as Collapsibles, and
               every entry passes the same item-level `visible` /
               `requiredPermissions` / runtime-capability guards. The component
               takes `basePath` as a prop and reads only `useLocation()` — it
               has no `activeApp` coupling — so nothing had to be loosened to
               reuse it here.

               `basePath=""` is what this arm's `basePath` already computes to
               (`context === 'app' && activeApp ? … : ''`), and every home entry
               is `type: 'url'`, whose href resolution is verbatim — so the two
               surviving top-level links keep byte-identical hrefs.

               Deliberately NOT forwarded from the app arm:
               - `enablePinning` (and the pinned section's order) — a pinned
                 section would land directly above this arm's own "Starred"
                 group. A separate product decision, not part of unflattening
                 a group. (The app arm's menu reorder, also left out here, is
                 retired: objectui#12059.)
               (Until `9c60144b5` this list also named `resolveGroupLabel` /
               `resolveItemLabel`. Those props are gone from the renderer
               entirely — they were unreachable for every real nav entry, and
               app-nav localization belongs to the server `/meta` boundary.) */}
           <NavigationRenderer
             items={homeNavigation}
             basePath=""
             evaluateVisibility={evalVis}
             checkPermission={checkPerm}
             checkCapability={checkCap}
             resolveTargetLabel={resolveNavTargetLabel}
             locale={language}
             onAction={dispatchNavAction}
             t={t}
             templateContext={navTemplateContext}
             describeUnknownName={describeUnknownNavName}
           />

           {/* Starred Apps */}
           {favorites.filter(f => f.type === 'object' || f.type === 'dashboard' || f.type === 'page').length > 0 && (
             <SidebarGroup>
               <SidebarGroupLabel className={`flex items-center gap-1.5 text-foreground/[0.68] ${HIDDEN_ICON_LABEL_NOT_FOCUSABLE}`}>
                 <Star className="h-3.5 w-3.5" />
                 {t('sidebar.starred', { defaultValue: 'Starred' })}
               </SidebarGroupLabel>
               <SidebarGroupContent>
                 <SidebarMenu>
                   {favorites.filter(f => f.type === 'object' || f.type === 'dashboard' || f.type === 'page').slice(0, 8).map(item => (
                     <SidebarMenuItem key={item.id}>
                       <SidebarMenuButton asChild tooltip={item.label}>
                         <Link to={item.href}>
                           {contentTile(item.type, favoriteItemObject(item))}
                           <span className="truncate">{item.label}</span>
                         </Link>
                       </SidebarMenuButton>
                       <SidebarMenuAction
                         showOnHover
                         onClick={(e: any) => { e.stopPropagation(); removeFavorite(item.id); }}
                         aria-label={t('sidebar.removeFromFavorites', { defaultValue: 'Remove {{name}} from favorites', name: item.label })}
                       >
                         <StarOff className="h-3 w-3" />
                       </SidebarMenuAction>
                     </SidebarMenuItem>
                   ))}
                 </SidebarMenu>
               </SidebarGroupContent>
             </SidebarGroup>
           )}
           </>
         )}
        </nav>
        </>
        )}
      </SidebarContent>
      {shellChrome && (
        <SidebarFooter className="gap-1 border-t border-sidebar-border p-2">
          {footerSlot?.('sidebar')}
          <AccountMenu trigger="sidebar" />
        </SidebarFooter>
      )}
      {/* No footer trigger: from 768 px up the trigger is the head's collapse
          button and, while collapsed, the page header's expand button; on a
          phone the app bar's left slot holds it. */}
      {railPanel.docked && (
        <SidebarWidthHandle width={sidebarWidth} onPreview={setDragWidth} onCommit={setKeptWidth} />
      )}
    </Sidebar>
    {/* objectstack#35062 — the window's left edge while the sidebar is
        hidden: resting the pointer on it, or a press, floats the menu. For
        the pointer only; the keyboard has the page header's expand button
        and ⌘B, which dock the sidebar. */}
    {railPanel.edgeZoneProps && (
      <div
        data-testid="console-sidebar-edge"
        aria-hidden="true"
        className={cn(SIDEBAR_EDGE_ZONE, rail.desktop && !designMode ? 'top-0 h-svh' : CONSOLE_BELOW_TOP_BAR)}
        {...railPanel.edgeZoneProps}
      />
    )}
    {/* objectstack#35881 — on a phone, the app's menu on the app's home page. */}
    {phoneHomeSlot && isMobile && context === 'app' && activeApp
      ? createPortal(
          <nav
            aria-label={t('console.nav.menuLabel', { defaultValue: 'App navigation' })}
            data-testid="phone-app-home-nav"
          >
            {renderAppMenu('home')}
            {/* objectstack#47584 — a phone draws no 「?」 button, so the help
                menu is the last row of the app's menu. */}
            <SidebarGroup data-testid="phone-app-home-help">
              <HelpMenu inApp appPackageId={activeApp._packageId} trigger="row" triggerTestId="phone-app-home-help-row" />
            </SidebarGroup>
            {footerSlot?.('phoneAppHome')}
          </nav>,
          phoneHomeSlot,
        )
      : null}
    </div>
  );
}
