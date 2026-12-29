/**
 * AppSwitcher
 *
 * The app pill that follows the product mark in the top bar inside an app:
 * [app glyph] [App Name] [ChevronDown]. The glyph is the app's one identity
 * asset, `branding.logo`, or its `icon` on a tile (`AppMark`, objectui#12201).
 * Below `sm` the pill draws the glyph only and names the app in its tooltip
 * (objectui#12605).
 *
 * The dropdown (objectui#12605): a 「Switch Application」 group of the
 * installed apps with the current one checked — the workbench first when the
 * viewer is offered it, the Setup app not in it —
 * then 「Back to app start page」 with its `⌘⇧H` keycaps (where `/` lands from
 * 768 px up, the platform home page being retired: objectstack#36732), and
 * 「Settings」 (the Setup app, when the viewer's app list carries it). The
 * dropdown is a desktop's alone, and a desktop has no page listing the apps
 * any more: 「All apps」 opened the same app start page as the row above it,
 * while the switch group at the top is the list of apps, so the menu carries
 * no such row (objectstack#37163). A phone's 「All apps」 lives in its drawer
 * (`UnifiedSidebar`) and opens its app list at `/home`. For the viewers the top
 * bar offers its Studio button to, 「Edit APP in Studio」 follows a second
 * divider; for a read-only package's app it is 「Open APP in Studio」 behind an
 * eye (#27356 row 12).
 *
 * On a phone an app that has areas (objectstack#46242) reads 「App / Area」 where
 * the pill shows a name, and the sheet lists the areas under the app.
 *
 * One app, on a host's request (objectui#12913): when the runtime config asks
 * for it (`hideSingleAppSwitcher`) and the viewer's list holds exactly one
 * active, un-hidden app, the pill is the app's glyph and name with no
 * dropdown. Every other viewer, and every runtime that does not ask, gets the
 * pill above. On a phone an app with areas keeps the pill there too: its sheet
 * is the only way from one area to another.
 * @module
 */

import * as React from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Sheet,
  SheetContent,
  SheetTitle,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@object-ui/components';
import { ChevronDown, ChevronsUpDown, Check, Eye, Home, Pencil, Settings } from 'lucide-react';
import { useMetadata } from '../providers/MetadataProvider.js';
import { matchAppBySegment, appRouteSegment } from '../utils/index.js';
import { appAddressSegment, appIdentityKey, isSameApp } from '../utils/appRoute.js';
import { useObjectTranslation } from '@object-ui/i18n';
import { useServedAppLabel } from '../hooks/useServedAppLabel.js';
import { useHomePath } from '../hooks/useHomePath.js';
import { useLauncherApps } from '../hooks/useLauncherApps.js';
import { SETUP_APP_NAME, SETUP_APP_PACKAGE_ID } from '../console/ConsoleShell.js';
import { isSwitchedOn, workbenchFirst } from '../console/workbenchApp.js';
import { GO_HOME_SHORTCUT, shortcutKeycaps } from '../chrome/advertisedShortcuts.js';
import { isSingleAppSwitcherHidden } from '../runtime-config.js';
import { AppMark } from './AppMark.js';
import { PhoneAppList } from './PhoneAppList.js';
import { phoneTabOf } from './phoneTabs.js';
import { useAreaLabel } from './MenuAppAreas.js';
import { hasAreas } from './appAreas.js';
import { useOpenAppAreas } from './OpenAppAreasContext.js';
import { useAreaNavigation } from './useAreaNavigation.js';
import { usePhoneViewport } from '../hooks/usePhoneViewport.js';

/**
 * The Setup app in an app list: by its package id first, then by its name —
 * the order `resolveSetupAppPath` resolves it in.
 */
function findSetupApp<T extends { name?: unknown; _packageId?: unknown }>(apps: readonly T[]): T | undefined {
  return apps.find((a) => a?._packageId === SETUP_APP_PACKAGE_ID) ?? apps.find((a) => a?.name === SETUP_APP_NAME);
}

export interface AppSwitcherProps {
  /** The open app's key (`appIdentityKey`) or route segment. */
  activeAppName: string;
  onAppChange: (name: string) => void;
  /**
   * The app → Studio bridge target the top bar computed for its own Studio
   * button (`AppHeader`'s `studioDesignPath`, ADR-0080). When set, the dropdown
   * ends with an 「Edit APP in Studio」 row to the same place; `null` or absent
   * (a viewer the bridge is not offered to, or an app no package owns) draws
   * no row. Passed in rather than re-derived so the row and the button cannot
   * disagree about who may cross or where it lands.
   */
  designInStudioPath?: string | null;
  /**
   * How Studio opens `designInStudioPath` (#27356 row 12): `edit` (the
   * default) draws 「Edit APP in Studio」 with a pencil; `view`, for a read-only
   * package's app, draws 「Open APP in Studio」 with an eye. The top bar's
   * posture, passed in for the same reason as the path.
   */
  studioPosture?: 'edit' | 'view';
  /**
   * On a phone, draw one name beside the glyph (objectstack#35881): on the
   * app's menu page and the two inbox pages, where the pill is the bar's title.
   * It is the open area's name, else the app's (objectstack#46639); the pill's
   * accessible name keeps both.
   * Elsewhere on a phone the pill is the glyph alone, as before.
   */
  showNameOnPhone?: boolean;
}

export function AppSwitcher({
  activeAppName,
  onAppChange,
  designInStudioPath,
  studioPosture = 'edit',
  showNameOnPhone = false,
}: AppSwitcherProps) {
  const { apps: metadataApps } = useMetadata();
  // objectstack#35881 — on a phone the pill opens the app list as a bottom
  // sheet rather than a dropdown. Read before any return (rules of hooks).
  // The sheet holds the list alone: a way home would open that same list (a
  // phone's `/home` is it), 「Settings」 is the Setup row in
  // it, and 「Edit / Open APP in Studio」 stays a desktop entry.
  const phone = usePhoneViewport();
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const { t } = useObjectTranslation();
  const { appLabel } = useServedAppLabel();
  // objectui#7256 — the way out goes where every other Home affordance in the
  // chrome goes (`useHomePath`): from 768 px up, the app start page `/` lands on.
  const homePath = useHomePath();

  const apps = metadataApps || [];
  // Hidden apps (App.hidden === true) live in the avatar dropdown
  // (personal-settings-style surfaces like the Account app), not the
  // top-level App Switcher.
  //
  // ⛔ Do NOT add `_unpublished` here (objectstack#6955 / objectstack-ai/objectstack#4829 A1). That key is
  // the ADR-0045 publish gate and is enforced server-side — the REST metadata
  // gate withholds unpublished apps from non-builders, so anything that reaches
  // this list is already permitted. Filtering it here would hide a builder's own
  // in-progress app from the builder. Pinned by
  // `__tests__/AppSwitcher.publishState.test.tsx`.
  //
  // An app the user's permission sets hide (`tabPermissions: hidden`) is not
  // offered either: the menu offers what Home's tiles offer, narrowed by the
  // `/me/apps` answer (objectstack#26838). The pill below still names such an app when the user
  // is in it — it opens from a direct URL, so it is where they are.
  const { apps: activeApps } = useLauncherApps(apps);
  // ADR-0048 (A) — route segment may be a package id; match by it (name fallback).
  // Among every app the route opens, the ones the menu does not offer included,
  // so a key read back here names the app it was made for (objectstack#43614).
  const activeApp = matchAppBySegment(apps.filter(isSwitchedOn), activeAppName) || activeApps[0];

  const published = useOpenAppAreas();
  const areaNavigation = useAreaNavigation();
  const areaLabel = useAreaLabel();
  const onMenuPage = phoneTabOf(useLocation().pathname) === 'menu';

  if (!activeApp) return null;

  const appLabelText = appLabel(activeApp);
  // The sidebar's areas of the app this pill names: while an app is being
  // opened the two may not agree yet.
  const openAreas =
    published && hasAreas(published.areas) && isSameApp(published.app, activeApp) ? published : null;
  const activeArea = openAreas?.areas.find((area) => area.id === openAreas.activeAreaId);

  // objectui#12913 — the host asked for no switcher, and there is nothing to
  // switch to: the viewer is served one active, un-hidden app, counted off the
  // same `activeApps` the menu draws (Setup included, so a viewer served Setup
  // as well keeps the menu and its 「Settings」 row). The app's glyph and name
  // stand in the pill's place, with no dropdown; the product mark is still the
  // way home. Below `sm` the name is for assistive technology only, as the
  // pill's glyph-alone form is.
  if (isSingleAppSwitcherHidden() && activeApps.length === 1 && !(phone && openAreas)) {
    return (
      <span
        data-testid="app-switcher-single-app"
        title={appLabelText}
        className="flex min-w-0 sm:min-w-10 items-center gap-1.5 px-1.5 py-1 text-sm font-medium text-foreground/80 max-w-[40vw] sm:max-w-none"
      >
        <AppMark app={activeApp} size="sm" />
        <span className="truncate whitespace-nowrap max-sm:sr-only">{appLabelText}</span>
      </span>
    );
  }

  // objectui#12605 — Setup is the menu's 「Settings」 row, not one of the apps
  // to switch between. Read off the viewer's own list: a viewer whose list
  // carries no Setup app (the server withholds it without `setup.access`) is
  // offered no row.
  if (phone) {
    const switchLabel = t('layout.appSwitcher.switchApplication', { defaultValue: 'Switch Application' });
    const fullName = activeArea ? `${appLabelText} / ${areaLabel(activeArea)}` : appLabelText;
    return (
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <button
          type="button"
          data-testid="app-switcher-trigger"
          title={fullName}
          // The bar shows one name; a screen reader is told the app too.
          aria-label={fullName}
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          onClick={() => setSheetOpen(true)}
          className="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-1.5 text-foreground transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-w-[60vw]"
        >
          <AppMark app={activeApp} size={showNameOnPhone ? 'md' : 'sm'} />
          {showNameOnPhone ? (
            <>
              <span data-testid="app-switcher-phone-name" className="truncate whitespace-nowrap text-[17px] font-semibold">
                {activeArea ? areaLabel(activeArea) : appLabelText}
              </span>
              <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </>
          ) : null}
        </button>
        <SheetContent
          side="bottom"
          data-testid="app-switcher-sheet"
          aria-describedby={undefined}
          className="flex max-h-[85vh] flex-col gap-0 rounded-t-2xl p-0"
        >
          <div className="flex h-14 shrink-0 items-center justify-center px-14">
            <SheetTitle className="text-base font-medium">{switchLabel}</SheetTitle>
          </div>
          <PhoneAppList
            variant="sheet"
            activeAppName={activeAppName}
            openAreas={openAreas}
            areaNavigation={areaNavigation}
            onAreaOpened={() => setSheetOpen(false)}
            onPick={(app) => {
              setSheetOpen(false);
              // Pressing an app opens its menu page, the open app's too; there it only closes the sheet.
              if (!onMenuPage || !isSameApp(app, activeApp)) onAppChange(appAddressSegment(apps, app) ?? app.name);
            }}
          />
        </SheetContent>
      </Sheet>
    );
  }

  const setupApp = findSetupApp(activeApps);
  // The workbench, when the viewer is offered it, is the first app row: the
  // way back to it from any app (`workbenchFirst`). The rest keep their order.
  const switchApps = workbenchFirst(setupApp ? activeApps.filter((app) => app !== setupApp) : activeApps);
  const setupPath = setupApp ? `/apps/${appRouteSegment(setupApp) ?? setupApp.name}` : null;

  // The pill shrinks inside the bar's left zone, so a long app name truncates
  // instead of spilling over the search (objectui#12472). It stops at its own
  // glyph and arrow: below that they would lie under the chip and the crumbs
  // that follow it (objectstack#46632).
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="app-switcher-trigger"
          title={appLabelText}
          className="flex min-w-0 md:min-w-15 items-center gap-1.5 rounded-md px-1.5 py-1 text-sm font-medium text-foreground/80 hover:bg-accent hover:text-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring max-w-[40vw] sm:max-w-none max-md:min-h-11 max-md:min-w-11 max-md:justify-center"
        >
          <AppMark app={activeApp} size="sm" />
          {/* Below `sm` the pill is the glyph alone; `title` names the app
              there, as its tooltip and its accessible name (objectui#12605). */}
          <span className="hidden sm:inline truncate whitespace-nowrap">{appLabelText}</span>
          <ChevronDown className="hidden sm:block h-3.5 w-3.5 text-muted-foreground shrink-0" />
        </button>
      </DropdownMenuTrigger>
      {/* Below `md` every row is 44 px tall, a phone's touch target
          (objectstack#29075); the primitive's rows are 32 px. The class rides
          on the menu so each row it holds takes it. The top bar's other menus
          spell the same class. */}
      <DropdownMenuContent align="start" sideOffset={8} className="w-64 max-md:[&_[role=menuitem]]:min-h-11">
        <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">
          {t('layout.appSwitcher.switchApplication', { defaultValue: 'Switch Application' })}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {switchApps.map((app: any) => {
          const label = appLabel(app);
          const isActive = isSameApp(app, activeApp);
          const key = appIdentityKey(apps, app);
          return (
            <DropdownMenuItem
              key={key}
              onClick={() => onAppChange(appAddressSegment(apps, app) ?? app.name)}
              className="flex items-center gap-2.5 py-2"
              data-testid={`app-switcher-row-${key}`}
            >
              <AppMark app={app} size="sm" />
              <span className="flex-1 truncate">{label}</span>
              {isActive && <Check className="size-3.5 text-primary shrink-0" />}
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className="flex items-center gap-2.5 py-2">
          <Link to={homePath} data-testid="app-switcher-home">
            <span className="flex size-[22px] shrink-0 items-center justify-center text-muted-foreground" aria-hidden>
              <Home className="size-4" />
            </span>
            <span className="flex-1 truncate">
              {t('layout.appSwitcher.backToHome', { defaultValue: 'Back to app start page' })}
            </span>
            <kbd className="pointer-events-none ms-auto font-mono text-xs text-muted-foreground">
              {shortcutKeycaps(GO_HOME_SHORTCUT.chord).join('')}
            </kbd>
          </Link>
        </DropdownMenuItem>
        {setupApp && setupPath ? (
          <DropdownMenuItem asChild className="flex items-center gap-2.5 py-2">
            <Link to={setupPath} data-testid="app-switcher-settings">
              <span className="flex size-[22px] shrink-0 items-center justify-center text-muted-foreground" aria-hidden>
                <Settings className="size-4" />
              </span>
              <span className="flex-1 truncate">
                {/* The Setup app's own label, as its header draws it once it
                    is open, so the entry and the app it opens share one name. */}
                {appLabel(setupApp) ||
                  t('layout.appSwitcher.settings', { defaultValue: 'Settings' })}
              </span>
              {activeApp === setupApp && <Check className="size-3.5 text-primary shrink-0" />}
            </Link>
          </DropdownMenuItem>
        ) : null}
        {designInStudioPath ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild className="flex items-center gap-2.5 py-2">
              <Link
                to={designInStudioPath}
                data-testid={studioPosture === 'view' ? 'app-switcher-view-in-studio' : 'app-switcher-edit-in-studio'}
              >
                <span className="flex size-[22px] shrink-0 items-center justify-center text-muted-foreground" aria-hidden>
                  {studioPosture === 'view' ? <Eye className="size-4" /> : <Pencil className="size-4" />}
                </span>
                <span className="flex-1 truncate">
                  {studioPosture === 'view'
                    ? t('layout.appSwitcher.openAppInStudio', {
                        defaultValue: 'Open {{app}} in App Studio',
                        app: appLabelText,
                      })
                    : t('layout.appSwitcher.editAppInStudio', {
                        defaultValue: 'Edit {{app}} in App Studio',
                        app: appLabelText,
                      })}
                </span>
              </Link>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
