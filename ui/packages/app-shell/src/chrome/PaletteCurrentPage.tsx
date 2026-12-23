/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ⌘K palette's "Current page" group (objectstack#36286): drawn at the top
 * of the palette, it offers what the page behind the palette offers. Typing
 * filters its rows by their labels, ahead of the record hits
 * (objectstack#43809).
 *
 * Each row runs the page's own entry, behind the page's own condition, and is
 * drawn only where the page draws that entry:
 *
 * - On an object's list (`ObjectView`), the list's favorites entry of its ⋮
 *   More menu: `useObjectListFavorite`, with the plural label the list is
 *   titled by.
 * - On an object's list, 「Add view」: what the view switcher's own 「Add
 *   view」 runs (its create card, or the admin's Create View dialog), listed
 *   while the switcher offers it.
 * - On a record page (`RecordDetailView`), every action its header draws, the
 *   `⋯` included, in the header's order, each off while its control is off
 *   (objectstack#43809).
 * - On a record page, the star beside the record's name: the `record` favorite
 *   `recordFavoriteItem` builds, named by the title the record was last
 *   visited under.
 *
 * A page favorite starred in another app (objectstack#39945) is not toggled
 * from here either: the group offers what that page's star offers, 「在 X 中
 * 打开」 (the stored address) and 「取消收藏」, as two rows.
 *
 * 「Add view」 is published by the page beside its own control
 * (`paletteCommands.ts`), and the record's actions are reported by the header
 * that draws them (`palettePageActions.ts`): neither is recomputed here.
 *
 * The page is read off the address, matched against the route table the
 * console's own route reads are matched against (`APP_ROUTE_METADATA_READS`),
 * so a static route that shadows `:objectName` (`search`, `reports`) is not a
 * list. An object the console does not serve opens the not-found state, which
 * offers neither entry, so it has no group either.
 */

import type { ElementType } from 'react';
import { matchPath, matchRoutes, useNavigate } from 'react-router-dom';
import { CommandGroup, CommandItem, cn } from '@object-ui/components';
import { ArrowUpRight, Plus, Star, StarOff } from 'lucide-react';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { APP_ROUTE_METADATA_READS } from '../console/appRouteMetadataReads.js';
import { objectViewRouteObject } from '../console/appObjectScope.js';
import { recordFavoriteItem } from '../context/FavoritesProvider.js';
import { useFavorites } from '../hooks/useFavorites.js';
import { useRecentItems } from '../context/RecentItemsProvider.js';
import { useRecentItemLabel } from '../hooks/useRecentItemLabel.js';
import { useObjectListFavorite } from '../layout/SidebarItemMenu.js';
import { useFavoriteElsewhere, type FavoriteElsewhere } from '../layout/favoriteOwner.js';
import { confirmUnsavedLeave } from './unsavedEdits.js';
import { servedObjectPluralLabel } from '../hooks/servedObjectLabel.js';
import { getIcon } from '../utils/getIcon.js';
import { ADD_VIEW_KIND, FAVORITE_ADD_KIND, FAVORITE_REMOVE_KIND, PAGE_ACTION_KIND } from './PaletteEnterHint.js';
import { usePageCommands } from './paletteCommands.js';
import { usePalettePageActions } from './palettePageActions.js';

/** The page behind the palette, when it is one the group offers entries for. */
export type PaletteCurrentPage =
  | { kind: 'list'; appSegment: string; objectName: string }
  | { kind: 'record'; appSegment: string; objectName: string; recordId: string };

/** The route paths (below `/apps/:appName`) whose element is `RecordDetailView`. */
const RECORD_PAGE_ROUTES: readonly string[] = [
  ':objectName/record/:recordId',
  ':objectName/record/:recordId/page/:pageName',
];

/**
 * The page at `pathname`: an object's list or a record page, of an object
 * `isServedObject` knows; `null` on every other page.
 */
export function paletteCurrentPage(
  pathname: string,
  isServedObject: (objectName: string) => boolean,
): PaletteCurrentPage | null {
  const app = matchPath('/apps/:appSegment/*', pathname);
  const appSegment = app?.params.appSegment;
  if (!appSegment) return null;
  const subPath = app.params['*'] ?? '';

  const listObject = objectViewRouteObject(subPath);
  if (listObject) return isServedObject(listObject) ? { kind: 'list', appSegment, objectName: listObject } : null;

  const matches = matchRoutes(
    APP_ROUTE_METADATA_READS.map(({ path }) => ({ path })),
    `/${subPath.replace(/^\/+/, '')}`,
  );
  const match = matches?.[matches.length - 1];
  if (!match || !RECORD_PAGE_ROUTES.includes(match.route.path ?? '')) return null;
  const { objectName, recordId } = match.params;
  if (!objectName || !recordId || !isServedObject(objectName)) return null;
  return { kind: 'record', appSegment, objectName, recordId };
}

/** The object definition keys the group reads. */
interface CurrentPageObjectDef {
  name: string;
  label?: unknown;
  pluralLabel?: unknown;
}

/** One row of the group. */
export interface PaletteCurrentPageRow {
  /** The row's cmdk value: its kind (`PaletteEnterHint`) first. */
  value: string;
  testId: string;
  Icon: ElementType | null;
  label: string;
  /** A second name the row is found by: the action's machine name. */
  name?: string;
  /** The second line: why the row is off, or which app holds the star. */
  note?: string;
  noteTestId?: string;
  destructive?: boolean;
  disabled?: boolean;
  run: () => void;
}

/**
 * The group's rows for `page`, in their order: a record page's own actions
 * first, as its header draws them, then the favorites entry, then a list's
 * 「Add view」. Nothing is read while `page` is `null`.
 */
export function usePaletteCurrentPageRows(
  page: PaletteCurrentPage | null,
  objectDef: CurrentPageObjectDef | undefined,
): PaletteCurrentPageRow[] {
  const { t, language } = useObjectTranslation();
  const { objectPluralLabel } = useObjectLabel();
  const listPage = page?.kind === 'list' && objectDef ? page : null;
  // The list's ⋮ More entry, with the title the list is drawn under.
  const listFavorite = useObjectListFavorite({
    appSegment: listPage?.appSegment,
    objectName: listPage?.objectName,
    label: listPage && objectDef ? servedObjectPluralLabel(objectDef, language, objectPluralLabel) : '',
  });
  const { isFavorite, toggleFavorite } = useFavorites();
  const favoriteElsewhere = useFavoriteElsewhere(page?.appSegment);
  const navigate = useNavigate();
  const { recentItems } = useRecentItems();
  const recentLabel = useRecentItemLabel();
  const pageActions = usePalettePageActions(page?.kind === 'record');
  const pageCommands = usePageCommands();
  if (!page) return [];

  let favorite: { isFavorite: boolean; toggle: () => void; elsewhere: FavoriteElsewhere | null } | null = listFavorite;
  if (page.kind === 'record') {
    const id = recordFavoriteItem(page.appSegment, page.objectName, page.recordId, undefined).id;
    // The record page records its visit under the favorite's id, with its title.
    const visit = recentItems.find((item) => item.type === 'record' && item.id === id);
    const item = recordFavoriteItem(page.appSegment, page.objectName, page.recordId, visit ? recentLabel(visit) : undefined);
    favorite = { isFavorite: isFavorite(item.id), toggle: () => toggleFavorite(item), elsewhere: favoriteElsewhere(item.id) };
  }

  const rows: PaletteCurrentPageRow[] = pageActions.map((action) => ({
    value: `${PAGE_ACTION_KIND} current page ${page.objectName} ${action.key}`,
    testId: 'palette-current-page-action',
    Icon: action.icon ? getIcon(action.icon) : null,
    label: action.label,
    name: action.key,
    note: action.disabled ? action.disabledReason : undefined,
    noteTestId: 'palette-current-page-action-reason',
    destructive: action.destructive,
    disabled: action.disabled,
    run: action.run,
  }));
  const elsewhere = favorite?.elsewhere ?? null;
  if (elsewhere) {
    rows.push(
      {
        value: `favorite-open current page ${page.kind} ${page.objectName}`,
        testId: 'palette-current-page-favorite-open',
        Icon: ArrowUpRight,
        label: t('common.openInApp', { defaultValue: 'Open in {{app}}', app: elsewhere.appLabel }),
        note: t('common.starredInApp', { defaultValue: 'Starred in {{app}}', app: elsewhere.appLabel }),
        noteTestId: 'palette-current-page-favorite-owner',
        run: () => confirmUnsavedLeave(() => navigate(elsewhere.href)),
      },
      {
        value: `${FAVORITE_REMOVE_KIND} current page ${page.kind} ${page.objectName}`,
        testId: 'palette-current-page-favorite',
        Icon: StarOff,
        label: t('common.unstar', { defaultValue: 'Remove from favorites' }),
        run: elsewhere.remove,
      },
    );
  } else if (favorite) {
    rows.push({
      value: `${favorite.isFavorite ? FAVORITE_REMOVE_KIND : FAVORITE_ADD_KIND} current page ${page.kind} ${page.objectName}`,
      testId: 'palette-current-page-favorite',
      Icon: favorite.isFavorite ? StarOff : Star,
      label: favorite.isFavorite
        ? t('common.removeFromFavorites', { defaultValue: 'Remove from favorites' })
        : t('common.addToFavorites', { defaultValue: 'Add to favorites' }),
      run: favorite.toggle,
    });
  }
  // The list's own command, as the page publishes it, in the switcher's words.
  const addView = page.kind === 'list' ? pageCommands.find((published) => published.id === 'add-view') : undefined;
  if (addView) {
    rows.push({
      value: `${ADD_VIEW_KIND} current page ${page.objectName}`,
      testId: 'palette-current-page-add-view',
      Icon: Plus,
      label: t('view.switcher.addView', { defaultValue: 'Add view' }),
      disabled: addView.disabled,
      run: addView.run,
    });
  }
  return rows;
}

/** The group. `run` closes the palette and runs the entry, as every palette command does. */
export function PaletteCurrentPageGroup({
  rows,
  run,
}: {
  rows: readonly PaletteCurrentPageRow[];
  run: (command: () => void) => void;
}) {
  const { t } = useObjectTranslation();
  if (rows.length === 0) return null;
  return (
    <CommandGroup heading={t('console.commandPalette.currentPage', { defaultValue: 'Current page' })}>
      {rows.map(({ value, testId, Icon, label, note, noteTestId, destructive, disabled, run: runRow }) => (
        <CommandItem
          key={value}
          data-testid={testId}
          value={value}
          disabled={disabled}
          onSelect={() => run(runRow)}
          className={cn(destructive && 'text-destructive data-[selected=true]:text-destructive')}
        >
          {/* An entry whose control draws no icon keeps its label in line. */}
          {Icon ? <Icon className="mr-2 h-4 w-4 shrink-0" /> : <span className="mr-2 h-4 w-4 shrink-0" aria-hidden="true" />}
          {note ? (
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{label}</span>
              <span className="truncate text-xs text-muted-foreground" data-testid={noteTestId}>{note}</span>
            </span>
          ) : (
            <span className="truncate">{label}</span>
          )}
        </CommandItem>
      ))}
    </CommandGroup>
  );
}
