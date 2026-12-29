// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * SidebarAppMenu — the app sidebar's first row from 768 px up
 * (objectstack#36112): the app's glyph and name, which open a menu that only
 * switches apps. The viewer's apps, the current one checked and the
 * workbench first when the viewer is offered it, with a search
 * field above them once there are more than {@link APP_MENU_SEARCH_FROM}; the
 * Setup app last among them (`appSwitcherOrder`, objectstack#39886) for the
 * viewers the server serves it to; and, for the viewers who may build,
 * 「Add app」 at the foot (build with AI or in Studio, install from the
 * marketplace).
 *
 * objectstack#36485 — and the door into the design mode (`designMode.tsx`,
 * objectstack#36362), under the list, in one group with 「Add app」, for the
 * viewers the page header's door was drawn for (the header draws none any
 * more). The sidebar's head is drawn from 768 px up only, docked or floated
 * over the content while the sidebar is collapsed, so a phone gets no way in,
 * as before.
 *
 * objectstack#36758 — the design mode edits the app's layout only (its menu,
 * header pins and page arrangement), so its door reads 「Design mode」, the
 * word its bar shows. 「Edit app」 beside it opens this app's package in
 * Studio: the app switcher's Studio row, on its target and posture
 * (`useAppStudioEntry`), so the two cannot disagree. An installed
 * (read-only) package's app reads 「View in Studio」 there, behind an eye.
 * Each row keeps its own gate.
 *
 * objectstack#46242 — an app that has areas (two or more this viewer sees)
 * carries them: the first row says which is open, and in the menu they stand
 * under the app's row as a grid. The open app's are shown, another app's open
 * in place from the arrow at the end of its row. Pressing one opens the page
 * last open in it. In a menu that offers such an app the list opens when a
 * mouse rests on the first row, too, except in the design mode. An app without
 * areas is an ordinary row.
 *
 * objectstack#46560 — another app opens on the page last open in it, which its
 * row names (`useAppOpenings`).
 *
 * The first row reads 「App / Area」 below the desktop-home width. From there up it
 * reads the open area's name alone, its tooltip 「App / Area」, and the list leaves the workbench out: the home key
 * beside the row leads there (`HomeKey`). While the sidebar is collapsed the row
 * stands in the page's header as the app's logo (`logoOnly`).
 *
 * objectstack#46246 — while the design mode is on, the menu of an app that has
 * areas lists those alone, the empty ones too: a press shows that area's menu
 * for editing and opens no page.
 *
 * The list is `useLauncherApps`', the list Home's tiles and the phone's app
 * sheet draw, so every place offers the same apps. The phone keeps
 * `AppSwitcher`'s bottom sheet in its own top bar.
 * @module
 */

import * as React from 'react';
import { Link, useHref, useNavigate } from 'react-router-dom';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Input,
  cn,
} from '@object-ui/components';
import { BookOpen, Check, ChevronDown, ChevronRight, Eye, Pencil, PencilRuler, Plus } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import { useAuth } from '@object-ui/auth';
import { useMetadata } from '../providers/MetadataProvider.js';
import { matchAppBySegment } from '../utils/index.js';
import { appAddressSegment, appIdentityKey, appStudioDesignPath, isSameApp } from '../utils/appRoute.js';
import { useServedAppLabel } from '../hooks/useServedAppLabel.js';
import { useLauncherApps, type LauncherAppLike } from '../hooks/useLauncherApps.js';
import { WORKBENCH_APP_PACKAGE_ID, appSwitcherOrder, isSetupApp, isSwitchedOn } from '../console/workbenchApp.js';
import { useStudioEntryGate } from '../hooks/useStudioDesignGate.js';
import { addAppEntryClick, useAddAppEntries, useMayAddApp, type AddAppEntry } from '../hooks/useAddAppEntries.js';
import { AppMark } from './AppMark.js';
import { useDesignMode, useDesignModeActive } from './designMode.js';
import type { DesignModeAreas } from './designModeAreas.js';
import { AppAreaGrid, AppAreaName, MenuAppAreas, useAreaLabel, type AreasOf } from './MenuAppAreas.js';
import { declaresAreas, hasAreas, offersAreas, type AppAreaGates, type OpenAppAreas } from './appAreas.js';
import { onAppMenuKeyDown } from './appMenuKeys.js';
import { useAreaNavigation, type AreaNavigation } from './useAreaNavigation.js';
import { useAppOpenings, type AppOpening } from './useAppOpenings.js';
import { confirmUnsavedLeave } from '../chrome/unsavedEdits.js';
import { documentHref } from '../views/documentHref.js';
import { useDesktopHome } from '../hooks/useDesktopHome.js';
import { useHoverMenu } from './useHoverMenu.js';
import { useAppStudioEntry } from './ShellPageActions.js';
import type { StudioEntry } from '../hooks/useStudioDesignGate.js';
import { postureHasOrgWall, useTenancyPosture } from '../hooks/useTenancyPosture.js';

/** The app count above which the menu draws a search field over the list. */
export const APP_MENU_SEARCH_FROM = 8;

/**
 * What 「Design mode」 does for this viewer, or `null` where it is not
 * drawn: it turns the shell's design mode on for the app on screen, in place.
 *
 * Drawn on the page header's button's condition, unchanged: a workspace admin
 * holding `manage_metadata`, on an app whose package Studio lists
 * (`useStudioEntryGate`, the gate `useAppStudioEntry` reads; it judges the
 * package the path names, so the app's own Studio path is read), so the
 * console's own apps get none. A read-only (installed) package's app gets it too
 * (objectstack#36363: its changes are saved as this environment's
 * customization), except where the customization door is walled off for this
 * caller. Not drawn where no shell holds the mode, nor while the mode is on.
 *
 * objectstack#36692 — while a dashboard's or a report's own editor is open
 * it stays drawn, and choosing it refuses, saying to save or cancel those
 * changes first: the mode's `enter` refuses while an editor holds it out
 * (`useHoldDesignModeOut`), so the screen never shows two Save/Cancel sets.
 */
function useEnterDesignMode(apps: Parameters<typeof matchAppBySegment>[0], activeAppName: string): (() => void) | null {
  const entry = useStudioEntryGate(appStudioDesignPath(matchAppBySegment(apps, activeAppName), true));
  const designMode = useDesignMode();
  const posture = useTenancyPosture();
  const { user } = useAuth();
  const customizable = !postureHasOrgWall(posture) || user?.isPlatformAdmin === true;
  if (!entry || !designMode || designMode.active) return null;
  if (entry.posture === 'view' && !customizable) return null;
  return designMode.enter;
}

/** 「Design mode」: the door into the design mode, named as its bar is. */
function DesignLayoutItem({ onEnter }: { onEnter: () => void }) {
  const { t } = useObjectTranslation();
  return (
    <DropdownMenuItem onSelect={onEnter} className="flex items-center gap-2.5 py-2" data-testid="sidebar-app-menu-design-layout">
      <span className="flex size-[22px] shrink-0 items-center justify-center text-muted-foreground" aria-hidden>
        <PencilRuler className="size-4" />
      </span>
      <span className="flex-1 truncate">{t('topbar.designLayout', { defaultValue: 'Design mode' })}</span>
    </DropdownMenuItem>
  );
}

/**
 * 「Edit app」: this app's package in Studio, where the app is built. An
 * installed (read-only) package opens in Studio's browse-only posture, so its
 * row reads 「View in Studio」 behind an eye, never a pencil.
 */
function StudioAppItem({ entry }: { entry: StudioEntry }) {
  const { t } = useObjectTranslation();
  const view = entry.posture === 'view';
  return (
    <DropdownMenuItem asChild className="flex items-center gap-2.5 py-2">
      <Link to={entry.path} data-testid={view ? 'sidebar-app-menu-view-in-studio' : 'sidebar-app-menu-edit-app'}>
        <span className="flex size-[22px] shrink-0 items-center justify-center text-muted-foreground" aria-hidden>
          {view ? <Eye className="size-4" /> : <Pencil className="size-4" />}
        </span>
        <span className="flex-1 truncate">
          {view
            ? t('topbar.viewInStudio', { defaultValue: 'View in App Studio' })
            : t('topbar.editApp', { defaultValue: 'Edit app' })}
        </span>
      </Link>
    </DropdownMenuItem>
  );
}

/** 「Add app」 and its choices. */
function AddAppSubmenu({ entries }: { entries: readonly AddAppEntry[] }) {
  const { t } = useObjectTranslation();
  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger className="flex items-center gap-2.5 py-2" data-testid="sidebar-app-menu-add">
          <span className="flex size-[22px] shrink-0 items-center justify-center text-muted-foreground" aria-hidden>
            <Plus className="size-4" />
          </span>
          <span className="flex-1 truncate">{t('layout.appSwitcher.addApp', { defaultValue: 'Add app' })}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-56">
          {entries.map((entry) => (
            <DropdownMenuItem key={entry.key} asChild className="flex items-center gap-2.5 py-2">
              <Link to={entry.to} onClick={addAppEntryClick(entry)} data-testid={`sidebar-app-menu-add-${entry.key}`}>
                <entry.icon className="size-4 text-muted-foreground" />
                <span className="flex-1 truncate">{entry.label}</span>
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}

/** Which page of the app its row opens (objectstack#46560). */
function LastPage({ name }: { name: string | null | undefined }) {
  const { t } = useObjectTranslation();
  if (!name) return null;
  const text = t('layout.appSwitcher.lastPage', { defaultValue: 'Last at “{{page}}”', page: name });
  return (
    <span className="max-w-[55%] shrink-0 truncate text-xs font-normal text-muted-foreground" title={text} data-testid="sidebar-app-menu-last-page">
      {text}
    </span>
  );
}

/**
 * The menu's app list: the viewer's apps, with a search field above them once
 * there are more than {@link APP_MENU_SEARCH_FROM}. `activeApp` is checked and
 * choosing it does nothing; without one (the docs portal, which is in no app)
 * no row is checked. An app of the same name in another package is another row
 * (objectstack#43614).
 */
function AppMenuList({
  apps,
  launcherApps,
  activeApp,
  areasOf,
  activeAreaId = null,
  query,
  onQueryChange,
  onAppChange,
  expanded,
  onExpandedChange,
  areaNavigation: { openArea },
  autoFocusSearch,
}: {
  apps: NonNullable<ReturnType<typeof useMetadata>['apps']>;
  launcherApps: ReturnType<typeof useLauncherApps>['apps'];
  activeApp?: Parameters<typeof isSameApp>[0];
  areasOf: AreasOf;
  /** The open app's area on screen. */
  activeAreaId?: string | null;
  query: string;
  onQueryChange: (query: string) => void;
  onAppChange: (segment: string) => void;
  /** The apps whose areas the reader opened or closed, by app key; the open app's start open. */
  expanded: Readonly<Record<string, boolean>>;
  onExpandedChange: (key: string, open: boolean) => void;
  areaNavigation: AreaNavigation;
  autoFocusSearch: boolean;
}) {
  const { t } = useObjectTranslation();
  const { appLabel } = useServedAppLabel();
  const openingOf = useAppOpenings();
  const navigate = useNavigate();
  const rootHref = useHref('/');
  const openApp = (app: any, opening: AppOpening) => {
    if (opening.state) {
      confirmUnsavedLeave(() => navigate(opening.to, { state: opening.state }), documentHref(rootHref, opening.to));
    } else {
      onAppChange(appAddressSegment(apps, app) ?? app.name);
    }
  };
  const searchable = launcherApps.length > APP_MENU_SEARCH_FROM;
  const needle = query.trim().toLocaleLowerCase();
  // The switchers' one order (`appSwitcherOrder`), the phone list's too: the
  // workbench first, the way back to it from any app; Setup last; the rest
  // in their order (objectstack#39886).
  const ordered = appSwitcherOrder(launcherApps);
  const areaLabel = useAreaLabel();
  const baseId = React.useId();
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const searching = searchable && needle !== '';
  const matches = (text: string) => text.toLocaleLowerCase().includes(needle);
  const withAreas = ordered.some((app: any) => areasOf(app) !== null);
  // A search finds areas too: an app is listed for its own name, or for the
  // areas that match, which are then the ones shown under it.
  const listed = ordered.flatMap((app: any) => {
    const view = areasOf(app);
    const hits = searching ? (view?.areas ?? []).filter((area) => matches(areaLabel(area))) : [];
    return !searching || hits.length > 0 || matches(appLabel(app))
      ? [{ app, view, hits, opening: isSameApp(app, activeApp) ? null : openingOf(app) }]
      : [];
  });
  // With a grid open the menu is as wide as five areas need, and with a last page named, too.
  const gridOpen = listed.some(
    ({ app, view, hits }) =>
      view !== null && (hits.length > 0 || (expanded[appIdentityKey(apps, app) ?? app.name] ?? isSameApp(app, activeApp))),
  );
  const wide = gridOpen || listed.some(({ opening }) => opening?.lastPage);
  return (
    <>
      {searchable && (
        <div
          className="p-1"
          onKeyDown={(event) => {
            event.stopPropagation();
            if (!withAreas || event.key !== 'ArrowDown') return;
            event.preventDefault();
            listRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
          }}
        >
          <Input
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder={t('layout.appSwitcher.searchApps', { defaultValue: 'Search apps…' })}
            aria-label={t('layout.appSwitcher.searchApps', { defaultValue: 'Search apps…' })}
            data-testid="sidebar-app-menu-search"
            className="h-8"
            autoFocus={autoFocusSearch}
          />
        </div>
      )}
      <div
        ref={listRef}
        className={cn(
          'overflow-y-auto',
          wide ? 'w-[362px]' : 'w-[246px]',
          launcherApps.some(declaresAreas) ? 'max-h-[min(70vh,40rem)]' : 'max-h-[min(60vh,28rem)]',
        )}
        onKeyDownCapture={withAreas ? onAppMenuKeyDown : undefined}
      >
        {listed.map(({ app, view, hits, opening }) => {
          const isActive = isSameApp(app, activeApp);
          const key = appIdentityKey(apps, app) ?? app.name;
          if (view) {
            const areasOpen = hits.length > 0 || (expanded[key] ?? isActive);
            const label = appLabel(app);
            const gridId = `${baseId}-${key}`;
            const areasLabel = t('layout.appSwitcher.areasOf', { defaultValue: 'Areas of {{app}}', app: label });
            return (
              <div key={key} data-app-row="">
                <div className="flex items-center">
                  <DropdownMenuItem
                    onSelect={() => {
                      if (opening) openApp(app, opening);
                    }}
                    className={cn('flex min-w-0 flex-1 items-center gap-2.5 py-2', isActive && 'font-semibold')}
                    aria-current={isActive ? 'true' : undefined}
                    data-testid={`sidebar-app-menu-row-${key}`}
                  >
                    <AppMark app={app} size="sm" />
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    <LastPage name={opening?.lastPage} />
                  </DropdownMenuItem>
                  {/* What a search found is shown as found: there is nothing to close. */}
                  {hits.length === 0 && (
                    <DropdownMenuItem
                      data-area-toggle=""
                      aria-label={areasLabel}
                      aria-expanded={areasOpen}
                      aria-controls={areasOpen ? gridId : undefined}
                      onSelect={(event) => {
                        event.preventDefault();
                        onExpandedChange(key, !areasOpen);
                      }}
                      className="size-9 shrink-0 justify-center p-0 text-muted-foreground"
                      data-testid={`sidebar-app-menu-toggle-${key}`}
                    >
                      {areasOpen ? <ChevronDown aria-hidden /> : <ChevronRight className="rtl:rotate-180" aria-hidden />}
                    </DropdownMenuItem>
                  )}
                </div>
                {areasOpen && (
                  <AppAreaGrid
                    variant="menu"
                    id={gridId}
                    label={areasLabel}
                    areas={hits.length > 0 ? hits : view.areas}
                    activeAreaId={isActive ? activeAreaId : null}
                    onPick={(areaId) => openArea(view, areaId)}
                    testIdPrefix={`sidebar-app-menu-${key}`}
                  />
                )}
              </div>
            );
          }
          return (
            <React.Fragment key={key}>
            {withAreas && !searching && isSetupApp(app) && <DropdownMenuSeparator />}
            <DropdownMenuItem
              onSelect={() => {
                if (opening) openApp(app, opening);
              }}
              className="flex items-center gap-2.5 py-2"
              data-testid={`sidebar-app-menu-row-${key}`}
            >
              <AppMark app={app} size="sm" />
              <span className="min-w-0 flex-1 truncate">{appLabel(app)}</span>
              <LastPage name={opening?.lastPage} />
              {isActive && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
            </DropdownMenuItem>
            </React.Fragment>
          );
        })}
        {listed.length === 0 && (
          <div className="px-2 py-1.5 text-sm text-muted-foreground" data-testid="sidebar-app-menu-empty">
            {t('layout.appSwitcher.noAppsMatch', { defaultValue: 'No apps match' })}
          </div>
        )}
      </div>
    </>
  );
}

/**
 * The apps this menu switches between. Where the home has a key of its own the
 * workbench is not one of them: it is the home, not an app beside the others.
 */
function useSwitcherApps<T extends LauncherAppLike>(apps: readonly T[]): T[] {
  const { apps: launcherApps } = useLauncherApps(apps);
  const desktopHome = useDesktopHome();
  return desktopHome ? launcherApps.filter((app) => app._packageId !== WORKBENCH_APP_PACKAGE_ID) : launcherApps;
}

/** What the list keeps while the menu is open, and forgets when it closes. */
function useAppMenuList() {
  const [query, setQuery] = React.useState('');
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({});
  // Out here, not in the list: an answer can come after the menu has closed.
  const areaNavigation = useAreaNavigation();
  const reset = () => {
    setQuery('');
    setExpanded({});
  };
  return {
    reset,
    listProps: {
      query,
      onQueryChange: setQuery,
      expanded,
      onExpandedChange: (key: string, open: boolean) => setExpanded((prev) => ({ ...prev, [key]: open })),
      areaNavigation,
    },
  };
}

export interface SidebarAppMenuProps {
  /** The open app's key (`appIdentityKey`) or route segment. */
  activeAppName: string;
  /** Opens the app at this address segment (the host asks first about unsaved edits). */
  onAppChange: (segment: string) => void;
  /** The open app's areas, as the sidebar shows them. */
  openAreas?: OpenAppAreas | null;
  /** The sidebar's gates; without them the menu does not open by the mouse. */
  gates?: AppAreaGates;
  /** In the design mode, the open app's areas as its editor holds them; `null` for an app without any. */
  designAreas?: DesignModeAreas & {
    readonly activeAreaId: string | null;
    readonly onPick: (areaId: string) => void;
  } | null;
  /** Draw the app's logo without its name, for a page's header. */
  logoOnly?: boolean;
}

/** The first row's button, in an app and on the documentation portal. */
const MENU_HEAD_CLASSES =
  'flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-start text-sm font-medium text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[state=open]:bg-sidebar-accent';

/** The design mode's panel of areas brings the drag library, which no other menu needs. */
const loadAreaMenu = () => import('./DesignModeAreaMenu.js');
const DesignModeAreaMenu = React.lazy(() => loadAreaMenu().then((m) => ({ default: m.DesignModeAreaMenu })));

export function SidebarAppMenu({ activeAppName, onAppChange, openAreas = null, gates, designAreas = null, logoOnly = false }: SidebarAppMenuProps) {
  const { t } = useObjectTranslation();
  const { appLabel } = useServedAppLabel();
  const { apps: metadataApps } = useMetadata();
  const apps = metadataApps || [];
  const launcherApps = useSwitcherApps(apps);
  const mayAddApp = useMayAddApp();
  // objectstack#36908 — a menu with nothing to offer is not drawn: 「Add app」
  // (and the separator above it) only when the list has an entry.
  const addAppEntries = useAddAppEntries();
  const offerAddApp = mayAddApp && addAppEntries.length > 0;
  const enterDesignMode = useEnterDesignMode(apps, activeAppName);
  const studioEntry = useAppStudioEntry(true, activeAppName).entry;
  const areaLabel = useAreaLabel();
  const desktopHome = useDesktopHome();
  const { reset, listProps } = useAppMenuList();
  // The design mode's own menu is opened by a press: a menu that opened under
  // a dragged entry would take the drop.
  const designing = useDesignModeActive();
  // Loaded as the mode starts, so the first press on the first row opens it.
  // Best effort, so it answers its own failure (a chunk that did not arrive, a
  // test file that ended mid-load): the menu's `React.lazy` makes its own
  // import() when it is drawn and reports a real failure there.
  React.useEffect(() => {
    if (designing) loadAreaMenu().catch(() => undefined);
  }, [designing]);
  const menu = useHoverMenu({ enabled: !designing && !!gates && offersAreas(launcherApps, openAreas, gates), onClose: reset });

  // The route may name an app the launcher does not offer (a direct URL to an
  // app the viewer's permission sets hide): the row still names where they are.
  // Resolved among every app the route opens, so a key read back here names the
  // app it was made for.
  const activeApp = matchAppBySegment(apps.filter(isSwitchedOn), activeAppName);
  if (!activeApp) return null;
  const activeLabel = appLabel(activeApp);
  const activeArea =
    openAreas && hasAreas(openAreas.areas)
      ? openAreas.areas.find((area) => area.id === openAreas.activeAreaId)
      : undefined;
  const activeAreaLabel = designAreas
    ? designAreas.areas.find((area) => area.id === designAreas.activeAreaId)?.label
    : activeArea && areaLabel(activeArea);
  const areasLabel = t('layout.appSwitcher.areasOf', { defaultValue: 'Areas of {{app}}', app: activeLabel });

  const fullName = activeAreaLabel ? `${activeLabel} / ${activeAreaLabel}` : activeLabel;
  const head = (
    <button
      type="button"
      data-testid="sidebar-app-menu-trigger"
      title={fullName}
      aria-label={logoOnly ? fullName : undefined}
      className={cn(MENU_HEAD_CLASSES, logoOnly && 'flex-none gap-1')}
    >
      <AppMark app={activeApp} size="sm" />
      {logoOnly ? null : activeAreaLabel && !desktopHome ? (
        <AppAreaName app={activeLabel} area={activeAreaLabel} />
      ) : (
        <span className="min-w-0 truncate">{activeAreaLabel ?? activeLabel}</span>
      )}
      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
  if (designAreas) {
    return (
      <React.Suspense fallback={head}>
        <DesignModeAreaMenu
          label={areasLabel}
          areas={designAreas.areas}
          actions={designAreas.actions}
          activeAreaId={designAreas.activeAreaId}
          onPick={designAreas.onPick}
        >
          {head}
        </DesignModeAreaMenu>
      </React.Suspense>
    );
  }

  return (
    <DropdownMenu open={menu.open} onOpenChange={menu.onOpenChange} modal={menu.modal}>
      <DropdownMenuTrigger asChild {...menu.triggerProps}>
        {head}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={4} className="w-auto" {...menu.contentProps} data-testid="sidebar-app-menu">
        <MenuAppAreas apps={apps} listed={launcherApps} open={openAreas}>
          {(areasOf) => (
            <AppMenuList
              apps={apps}
              launcherApps={launcherApps}
              activeApp={activeApp}
              areasOf={areasOf}
              activeAreaId={openAreas?.activeAreaId}
              onAppChange={onAppChange}
              autoFocusSearch={!menu.byHover}
              {...listProps}
            />
          )}
        </MenuAppAreas>
        {(enterDesignMode || studioEntry || offerAddApp) && <DropdownMenuSeparator />}
        {enterDesignMode && <DesignLayoutItem onEnter={enterDesignMode} />}
        {studioEntry && <StudioAppItem entry={studioEntry} />}
        {offerAddApp && <AddAppSubmenu entries={addAppEntries} />}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * objectstack#37197 — the docs portal's first row (`DocsPortalShell`): a
 * neutral 「Documentation」 head where an app's name is, since the portal is
 * in no app. It opens the same app list as the app menu, under 「Your apps」,
 * with no row checked, and 「Add app」 for the viewers who may build. The
 * app-scoped rows (「Design mode」, 「Edit app」) are not drawn: there is no
 * app here for them to act on. Choosing an app opens it.
 */
export function SidebarDocsPortalMenu({
  onAppChange,
  gates,
  logoOnly = false,
}: Pick<SidebarAppMenuProps, 'onAppChange' | 'gates' | 'logoOnly'>) {
  const { t } = useObjectTranslation();
  const { apps: metadataApps } = useMetadata();
  const apps = metadataApps || [];
  const launcherApps = useSwitcherApps(apps);
  const mayAddApp = useMayAddApp();
  // objectstack#36908 — the same list and rule as the app menu: no 「Add app」
  // (and no separator for it) when there is nothing to offer.
  const addAppEntries = useAddAppEntries();
  const offerAddApp = mayAddApp && addAppEntries.length > 0;
  const { reset, listProps } = useAppMenuList();
  const menu = useHoverMenu({ enabled: !!gates && offersAreas(launcherApps, null, gates), onClose: reset });
  const label = t('help.documentation', { defaultValue: 'Documentation' });
  return (
    <DropdownMenu open={menu.open} onOpenChange={menu.onOpenChange} modal={menu.modal}>
      <DropdownMenuTrigger asChild {...menu.triggerProps}>
        <button
          type="button"
          data-testid="sidebar-docs-portal-menu-trigger"
          title={label}
          aria-label={logoOnly ? label : undefined}
          className={cn(MENU_HEAD_CLASSES, logoOnly && 'flex-none gap-1')}
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-foreground/80" aria-hidden>
            <BookOpen className="size-3.5" />
          </span>
          {!logoOnly && <span className="min-w-0 truncate">{label}</span>}
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={4} className="w-auto" {...menu.contentProps} data-testid="sidebar-docs-portal-menu">
        <div className="px-2 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">
          {t('layout.appSwitcher.yourApps', { defaultValue: 'Your apps' })}
        </div>
        <MenuAppAreas apps={apps} listed={launcherApps} open={null}>
          {(areasOf) => (
            <AppMenuList
              apps={apps}
              launcherApps={launcherApps}
              areasOf={areasOf}
              onAppChange={onAppChange}
              autoFocusSearch={!menu.byHover}
              {...listProps}
            />
          )}
        </MenuAppAreas>
        {offerAddApp && <DropdownMenuSeparator />}
        {offerAddApp && <AddAppSubmenu entries={addAppEntries} />}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
