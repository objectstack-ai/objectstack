// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The phone home's menu block (objectstack#46639): the workbench's
 * configurable entries, four in a row under the apps.
 *
 * The entries are the desktop home menu's own (`configurableHomeEntries` over
 * the served workbench app), through the same gates and with the same names,
 * icons and addresses, so an administrator arranges one menu for both. A
 * group's entries stand in its place, since a grid draws no headings. Home,
 * Notifications and Approvals are the bottom bar's and are not repeated.
 *
 * The icons are plain lines, so an entry does not read as an app. With more
 * entries than {@link HOME_MENU_CELLS} the last place opens a sheet of all of
 * them. With none the block draws nothing.
 *
 * @module
 */

import * as React from 'react';
import { Ellipsis } from 'lucide-react';
import { useAuth } from '@object-ui/auth';
import { Sheet, SheetContent, SheetTitle, SheetTrigger, cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import {
  NavTargetLink,
  drawnNavigationEntries,
  resolveHref,
  resolveNavItemIcon,
  resolveNavItemLabel,
  resolveNavKindIcon,
} from '@object-ui/layout';
import type { NavigationItem } from '@object-ui/types';
import { useNavActionDispatch } from '../../hooks/useNavActionDispatch.js';
import { useNavDocTargetCheck } from '../../hooks/useNavDocTargetCheck.js';
import { useNavMemberGates } from '../../hooks/useNavMemberGates.js';
import { useNavTargetIcon } from '../../hooks/useNavTargetIcon.js';
import { useNavTargetLabel } from '../../hooks/useNavTargetLabel.js';
import { useLauncherApps, useServedApps } from '../../hooks/useLauncherApps.js';
import { withoutAccountMenuGroup } from '../../layout/accountMenuNav.js';
import { areasOnAppAddress, visibleAppAreas } from '../../layout/appAreas.js';
import { configurableHomeEntries } from '../../layout/workbenchHomeMenuModel.js';
import { useMetadata } from '../../providers/MetadataProvider.js';
import { appAddressSegment, navigationOnAppAddress } from '../../utils/appRoute.js';
import { getIcon } from '../../utils/getIcon.js';
import { withoutUnreadableObjectEntries } from '../../utils/navObjectReadGate.js';
import { WORKBENCH_APP_PACKAGE_ID } from '../workbenchApp.js';
import { declaredSelectorIds, describeUnknownNavName } from '../../views/navUnknownName.js';

/** The block's places: two rows of four. */
export const HOME_MENU_CELLS = 8;

const TILE_CLASS =
  'flex h-[60px] w-full min-w-0 flex-col items-center justify-center gap-1.5 rounded-lg px-1 text-center text-xs transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring';

/** One entry as the grid draws it. */
interface HomeMenuTile {
  id: string;
  label: string;
  icon: string | undefined;
  /** The name in the entry that does not exist: the tile is greyed and opens nothing (objectstack#47788). */
  unknownName?: string;
  /** Where the entry leads; absent for one that runs an action. */
  target?: { href: string; external?: boolean };
  run?: () => void;
}

function useHomeMenuTiles(): HomeMenuTile[] {
  const { apps: metadataApps } = useMetadata();
  const apps: any[] = metadataApps || [];
  const workbench = apps.find((app) => app?._packageId === WORKBENCH_APP_PACKAGE_ID);
  // A permission set that hides the workbench takes its entries, never the
  // home. Until the first answer says whether one does, none is drawn.
  const { pending } = useLauncherApps(apps);
  const shown = useServedApps(workbench ? [workbench] : []).length > 0 && !pending;
  const { t, language } = useObjectTranslation();
  const { user, activeOrganization } = useAuth();
  const { evaluateVisibility, checkPermission, checkCapability, can, entryData } = useNavMemberGates();
  const targetLabel = useNavTargetLabel({ byName: true });
  const targetIcon = useNavTargetIcon();
  const runAction = useNavActionDispatch(WORKBENCH_APP_PACKAGE_ID);

  const served = shown ? workbench : undefined;
  const areas = areasOnAppAddress(apps, served);
  const navigation: NavigationItem[] = navigationOnAppAddress(
    apps,
    served,
    withoutAccountMenuGroup(Array.isArray(served?.navigation) ? served.navigation : []),
  );
  const checkDocTarget = useNavDocTargetCheck([navigation, ...areas.map((area) => area.navigation)]);
  if (!served) return [];

  const gates = { evaluateVisibility, checkPermission, checkCapability, checkDocTarget, can, hasActionHandler: true };
  const entries = configurableHomeEntries(
    withoutUnreadableObjectEntries(navigation, can),
    visibleAppAreas(areas, gates),
  );
  const basePath = `/apps/${appAddressSegment(apps, served) ?? served.name}`;
  const templateContext = {
    currentUserId: user?.id ?? null,
    currentOrgId: activeOrganization?.id ?? null,
    contextSelectorIds: declaredSelectorIds(served),
    entryData,
  };
  return drawnNavigationEntries(entries, gates).map((entry): HomeMenuTile => {
    const label = resolveNavItemLabel(entry, t, targetLabel, language);
    if (entry.type === 'action') {
      return { id: entry.id, label, icon: resolveNavKindIcon(entry), run: () => runAction(entry) };
    }
    const { href, external, unknownName } = resolveHref(entry, basePath, templateContext);
    const icon =
      entry.type === 'object'
        ? resolveNavItemIcon(entry, targetIcon)
        : (resolveNavKindIcon(entry) ?? resolveNavItemIcon(entry));
    if (unknownName !== undefined) return { id: entry.id, label, icon, unknownName };
    return { id: entry.id, label, icon, target: { href, external } };
  });
}

function HomeMenuGrid({
  tiles,
  onOpen,
  children,
}: {
  tiles: readonly HomeMenuTile[];
  onOpen?: () => void;
  /** Cells after the tiles. */
  children?: React.ReactNode;
}) {
  const gridId = React.useId();
  return (
    <ul className="grid grid-cols-4 gap-1">
      {tiles.map((tile) => {
        const Icon = getIcon(tile.icon);
        const face = (
          <>
            <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="w-full truncate">{tile.label}</span>
          </>
        );
        const shared = { title: tile.label, className: TILE_CLASS, 'data-testid': `home-menu-entry-${tile.id}` };
        return (
          <li key={tile.id} className="min-w-0">
            {tile.unknownName !== undefined ? (
              <button
                type="button"
                aria-disabled="true"
                aria-describedby={`${gridId}-${tile.id}`}
                {...shared}
                className={cn(TILE_CLASS, 'cursor-not-allowed opacity-50 hover:bg-transparent')}
              >
                {face}
              </button>
            ) : tile.run ? (
              <button
                type="button"
                {...shared}
                onClick={() => {
                  onOpen?.();
                  tile.run?.();
                }}
              >
                {face}
              </button>
            ) : tile.target?.external ? (
              <a href={tile.target.href} target="_blank" rel="noopener noreferrer" onClick={onOpen} {...shared}>
                {face}
              </a>
            ) : (
              <NavTargetLink to={tile.target?.href ?? '#'} onClick={onOpen} {...shared}>
                {face}
              </NavTargetLink>
            )}
          </li>
        );
      })}
      {children}
      {/* A tile is too narrow for the reason, so it stands under the grid, led by the tile's name. */}
      {tiles.map(
        (tile) =>
          tile.unknownName !== undefined && (
            <li key={`${tile.id}-reason`} id={`${gridId}-${tile.id}`} className="col-span-4 px-3 py-1 text-xs text-muted-foreground">
              <span className="font-medium">{tile.label}</span> {describeUnknownNavName(tile.unknownName)}
            </li>
          ),
      )}
    </ul>
  );
}

export function HomeMenuBlock() {
  const { t } = useObjectTranslation();
  const tiles = useHomeMenuTiles();
  const [open, setOpen] = React.useState(false);
  if (tiles.length === 0) return null;
  const label = t('console.nav.menuLabel', { defaultValue: 'App navigation' });
  const more = t('common.more', { defaultValue: 'More' });
  const overflows = tiles.length > HOME_MENU_CELLS;
  return (
    <nav aria-label={label} data-testid="home-menu-block" className="rounded-xl border bg-card py-2">
      <HomeMenuGrid tiles={overflows ? tiles.slice(0, HOME_MENU_CELLS - 1) : tiles}>
        {overflows && (
          <li className="min-w-0">
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <button type="button" data-testid="home-menu-more" className={cn(TILE_CLASS, 'text-muted-foreground')}>
                  <Ellipsis className="size-5 shrink-0" aria-hidden />
                  <span className="w-full truncate">{more}</span>
                </button>
              </SheetTrigger>
              <SheetContent
                side="bottom"
                aria-describedby={undefined}
                data-testid="home-menu-sheet"
                className="flex max-h-[85vh] flex-col gap-0 rounded-t-2xl p-0"
              >
                <div className="flex h-12 shrink-0 items-center justify-center px-14">
                  <SheetTitle className="text-base font-medium">{more}</SheetTitle>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
                  <HomeMenuGrid tiles={tiles} onOpen={() => setOpen(false)} />
                </div>
              </SheetContent>
            </Sheet>
          </li>
        )}
      </HomeMenuGrid>
    </nav>
  );
}
