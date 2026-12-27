// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the app menus draw of an app's areas (objectstack#46242), on a desktop
 * (`SidebarAppMenu`) and on a phone (`PhoneAppList`): which areas each listed
 * app has for this member, the grid of them, and the name `App / Area`.
 *
 * @module
 */

import * as React from 'react';
import { DropdownMenuItem, cn } from '@object-ui/components';
import { useAuth } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import type { NavigationArea } from '@object-ui/types';
import { resolveI18nLabel as resolveInlineI18nLabel } from '@objectstack/spec/browser-safe';
import { getIcon } from '../utils/getIcon.js';
import { appAddressSegment, appIdentityKey, isSameApp } from '../utils/appRoute.js';
import { useNavDocTargetCheck } from '../hooks/useNavDocTargetCheck.js';
import { useNavMemberGates } from '../hooks/useNavMemberGates.js';
import { OTHER_AREA_ID, areasOnAppAddress, declaresAreas, hasAreas, servedAreas, visibleAppAreas, type AppAreasView, type OpenAppAreas } from './appAreas.js';

/** The areas of a listed app, or `null` for an app without any: one visible area alone is none. */
export type AreasOf = (app: unknown) => AppAreasView | null;

interface MenuAppAreasProps {
  /** Every app of the metadata list, which an app's address is resolved on. */
  apps: readonly any[];
  /** The apps the menu offers. */
  listed: readonly any[];
  /** The open app's areas, as the sidebar shows them. */
  open: OpenAppAreas | null;
  children: (areasOf: AreasOf) => React.ReactNode;
}

/**
 * Hands the list each offered app's areas. The open app's are the sidebar's
 * own. The other apps' are judged here, by the same gates in one pass over all
 * of them, and only while a menu that offers one is mounted: an entry of
 * another app may need a read to be judged, which no closed menu should cost.
 */
export function MenuAppAreas({ apps, listed, open, children }: MenuAppAreasProps) {
  const openAreas: AreasOf = (app) => (open && hasAreas(open.areas) && isSameApp(app as any, open.app) ? open : null);
  const others = listed.filter((app) => declaresAreas(app) && !isSameApp(app, open?.app));
  if (others.length === 0) return <>{children(openAreas)}</>;
  return (
    // An entry that binds an API read loads its schema first: the list is
    // there meanwhile, with the open app's areas.
    <React.Suspense fallback={<>{children(openAreas)}</>}>
      <OtherAppAreas apps={apps} others={others} openAreas={openAreas}>
        {children}
      </OtherAppAreas>
    </React.Suspense>
  );
}

function OtherAppAreas({
  apps,
  others,
  openAreas,
  children,
}: {
  apps: readonly any[];
  others: readonly any[];
  openAreas: AreasOf;
  children: (areasOf: AreasOf) => React.ReactNode;
}) {
  const { user, activeOrganization } = useAuth();
  const declared: NavigationArea[] = others.flatMap((app) => servedAreas(app));
  const { evaluateVisibility, checkPermission, checkCapability, can, entryData } = useNavMemberGates({ areas: declared });
  const checkDocTarget = useNavDocTargetCheck(declared.map((area) => area?.navigation));
  // Every host of these menus runs a menu's action entries, so they count as content.
  const gates = { evaluateVisibility, checkPermission, checkCapability, checkDocTarget, can, hasActionHandler: true };
  const templateContext = {
    currentUserId: user?.id ?? null,
    currentOrgId: activeOrganization?.id ?? null,
    entryData,
  };
  const views = new Map<unknown, AppAreasView>();
  for (const app of others) {
    const areas = visibleAppAreas(areasOnAppAddress(apps, app), gates);
    if (!hasAreas(areas)) continue;
    views.set(app, {
      app,
      appKey: appIdentityKey(apps, app) ?? app.name,
      basePath: `/apps/${appAddressSegment(apps, app)}`,
      areas,
      gates,
      templateContext,
    });
  }
  return <>{children((app) => openAreas(app) ?? views.get(app) ?? null)}</>;
}

/** An area's name in the reader's language. */
export function useAreaLabel(): (area: NavigationArea) => string {
  const { t, language } = useObjectTranslation();
  return (area) =>
    area.id === OTHER_AREA_ID
      ? t('sidebar.otherArea', { defaultValue: 'Other' })
      : resolveInlineI18nLabel(area.label, language) || area.id;
}

const TILE_CLASS =
  'flex min-w-0 flex-col items-center justify-center gap-1.5 rounded-[10px] px-0.5 text-xs text-foreground/80';
/** The area shown now, in the primary colour. */
const CURRENT_TILE_CLASS =
  'bg-primary/10 font-medium text-primary hover:bg-primary/15 focus:bg-primary/20 focus:text-primary dark:bg-primary/30 dark:text-foreground dark:focus:bg-primary/40 dark:focus:text-foreground';

export interface AppAreaGridProps {
  /** `menu` draws menu items, five in a row; `sheet` draws a phone's buttons, four in a row. */
  variant: 'menu' | 'sheet';
  areas: readonly NavigationArea[];
  activeAreaId?: string | null;
  onPick: (areaId: string) => void;
  /** Names the grid for assistive technology: the app whose areas these are. */
  label: string;
  id?: string;
  testIdPrefix: string;
  /** What to say of an area besides its name (objectstack#46246); its tile is drawn lighter. */
  noteOf?: (areaId: string) => string | undefined;
  /** Tiles after the areas. */
  children?: React.ReactNode;
}

/** The tiles in one row of the desktop menu's grid. */
export const MENU_GRID_COLUMNS = 5;

/** An app's areas as a grid of icons with their names. */
export function AppAreaGrid({ variant, areas, activeAreaId, onPick, label, id, testIdPrefix, noteOf, children }: AppAreaGridProps) {
  const areaLabel = useAreaLabel();
  return (
    <div
      role="group"
      id={id}
      aria-label={label}
      data-testid={`${testIdPrefix}-areas`}
      data-area-grid=""
      className={cn('grid gap-1', variant === 'menu' ? 'grid-cols-5 px-0.5 pb-1.5 pt-0.5' : 'grid-cols-4 px-2 pb-2')}
    >
      {areas.map((area) => {
        const Icon = getIcon(area.icon);
        const current = area.id === activeAreaId;
        const name = areaLabel(area);
        const note = noteOf?.(area.id);
        const face = (
          <>
            <Icon className={cn('size-5! shrink-0 [stroke-width:1.7]', note && 'opacity-60')} aria-hidden />
            <span className="max-w-full truncate">{name}</span>
            {note && <span className="sr-only">{note}</span>}
          </>
        );
        const shared = {
          title: note ? `${name}: ${note}` : name,
          'aria-current': current ? ('true' as const) : undefined,
          'data-testid': `${testIdPrefix}-area-${area.id}`,
        };
        return variant === 'menu' ? (
          <DropdownMenuItem
            key={area.id}
            {...shared}
            data-area-tile=""
            onSelect={() => onPick(area.id)}
            className={cn(TILE_CLASS, 'h-[60px]', note && 'text-muted-foreground', current && CURRENT_TILE_CLASS)}
          >
            {face}
          </DropdownMenuItem>
        ) : (
          <button
            key={area.id}
            type="button"
            {...shared}
            onClick={() => onPick(area.id)}
            className={cn(
              TILE_CLASS,
              'h-[68px] outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
              note && 'text-muted-foreground',
              current && CURRENT_TILE_CLASS,
            )}
          >
            {face}
          </button>
        );
      })}
      {children}
    </div>
  );
}

/** `App / Area`: the app lighter, the area as the title. Short of room, the app's name is cut first. */
export function AppAreaName({ app, area }: { app: string; area: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="min-w-0 shrink-[999] truncate font-normal text-muted-foreground">{app}</span>
      <span className="shrink-0 font-normal text-muted-foreground/60" aria-hidden>
        /
      </span>
      <span className="min-w-0 truncate" data-testid="app-area-name">
        {area}
      </span>
    </span>
  );
}
