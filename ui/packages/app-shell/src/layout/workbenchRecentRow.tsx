// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench sidebar's Recent section (objectstack#39948).
 *
 * A business app's sidebar lists what was opened in that app; the workbench is
 * the cross-app place, so its Recent lists every app's entries, newest first,
 * at most five. They are the rows the home's recent block lists
 * (`useHomeRecentRows`), which the workbench home no longer draws from 768 px
 * up: the sidebar is where they are now.
 *
 * Each row is compact, one line: a tile and the entry's name. The tile draws
 * the entry's icon (its object's, else its kind's) in the colour of the app it
 * was opened in (`appTileFace`, the face the app's own icon tile has), so the
 * colour says which app a row belongs to; an entry opened in no app known here
 * draws the neutral tile. What the row leaves out is in its tooltip: the full
 * name, the kind (a record's object), the app and when it was opened.
 *
 * @module
 */

import * as React from 'react';
import { Link } from 'react-router-dom';
import { Clock } from 'lucide-react';
import { SidebarMenuButton, SidebarMenuItem, cn } from '@object-ui/components';
import { NavigationGroupSection } from '@object-ui/layout';
import { useDisplayLocale } from '@object-ui/i18n';
import type { RecentItem } from '../hooks/useRecentItems.js';
import { useHomeRecentRows } from '../console/home/useHomeRecentRows.js';
import { appSegmentOf } from '../console/home/appLastOpened.js';
import { matchAppBySegment } from '../utils/index.js';
import { timeAgo } from '../utils/relativeTime.js';
import { getIcon } from '../utils/getIcon.js';
import { appTileFace, type AppTileApp } from './appTileColors.js';
import { CONTENT_KIND_ICON } from './contentItemTile.js';

/** How many entries the workbench's Recent lists. */
export const WORKBENCH_RECENT_ROWS = 5;

/** The tile's edge, glyph and corners: the sidebar's 20 px row tile, 24 px on a phone. */
const TILE_SIZE = {
  sm: { box: 'h-5 w-5 rounded-[5px]', glyph: 'h-3! w-3!' },
  md: { box: 'h-6 w-6 rounded-[6px]', glyph: 'h-3.5! w-3.5!' },
} as const;

/** The entry's icon on its app's tile. Decorative: the row names the entry beside it. */
export function WorkbenchRecentTile({
  app,
  icon,
  size = 'sm',
}: {
  /** The app the entry was opened in, or `undefined` for the neutral tile. */
  app: AppTileApp | undefined;
  /** A Lucide name. */
  icon: string;
  size?: keyof typeof TILE_SIZE;
}) {
  const face = appTileFace(app);
  const Glyph = getIcon(icon);
  const s = TILE_SIZE[size];
  return (
    <span
      aria-hidden
      data-testid="workbench-recent-tile"
      data-app-tile={face.kind === 'auto' ? face.color : face.kind}
      data-icon={icon}
      className={cn('-mx-0.5 inline-flex shrink-0 items-center justify-center', s.box, face.className)}
      style={face.kind === 'declared' ? face.style : undefined}
    >
      {/* eslint-disable-next-line react-hooks/static-components -- getIcon returns a stable icon component from a static registry, not one created during render */}
      <Glyph className={s.glyph} strokeWidth={2.25} />
    </span>
  );
}

export interface WorkbenchRecentSectionProps {
  /** The enabled apps an entry's address is resolved against. */
  apps: readonly Record<string, unknown>[];
  /** The section's title, the sidebar's Recent label. */
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isMobile?: boolean;
}

/** The section, or nothing while no entry is there. */
export function WorkbenchRecentSection({ apps, title, open, onOpenChange, isMobile = false }: WorkbenchRecentSectionProps) {
  const rows = useHomeRecentRows(apps);
  const displayLocale = useDisplayLocale();
  const labelId = React.useId();
  const items = rows.items.slice(0, WORKBENCH_RECENT_ROWS);
  if (items.length === 0) return null;

  const row = (item: RecentItem) => {
    const { context, app: appName, icon } = rows.describe(item);
    const segment = appSegmentOf(item.href);
    const app = segment ? (matchAppBySegment(apps, segment) as AppTileApp | undefined) : undefined;
    const label = rows.labelOf(item);
    const tooltip = [label, context, appName, timeAgo(item.visitedAt, displayLocale)].filter(Boolean).join(' · ');
    return (
      <SidebarMenuItem key={item.id}>
        {/* The tooltip shows in the open sidebar too: the row carries no trail. */}
        <SidebarMenuButton asChild tooltip={{ children: tooltip, hidden: isMobile }}>
          <Link to={item.href} data-testid="workbench-recent-row" data-recent-type={item.type}>
            <WorkbenchRecentTile
              app={app}
              icon={icon ?? CONTENT_KIND_ICON[item.type] ?? 'file'}
              size={isMobile ? 'md' : 'sm'}
            />
            <span className="truncate">{label}</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  };

  return (
    <NavigationGroupSection
      label={
        <span className="flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5" />
          {title}
        </span>
      }
      open={open}
      onOpenChange={onOpenChange}
      isMobile={isMobile}
      labelId={labelId}
      data-testid="sidebar-recent"
    >
      {items.map(row)}
    </NavigationGroupSection>
  );
}
