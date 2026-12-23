/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ⌘K palette's groups for the page behind it (objectstack#36286): drawn at
 * the top of the palette, they offer what that page offers. Typing filters
 * their rows by their labels, ahead of the record hits (objectstack#43809).
 * A record page has one, 「This record」; an object's list has 「Current view」,
 * and above it, while rows are ticked, the selection's.
 *
 * Each row runs the page's own entry, behind the page's own condition, and is
 * drawn only where the page draws that entry:
 *
 * - On an object's list with rows ticked, every action its selection bar draws
 *   for them, its More included, in the bar's order (objectstack#43809).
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
 * from here either: the palette offers what that page's star offers, 「在 X 中
 * 打开」 (the stored address) and 「取消收藏」, as two rows.
 *
 * 「Add view」 is published by the page beside its own control
 * (`paletteCommands.ts`), the record's actions are reported by the header that
 * draws them (`palettePageActions.ts`), and the selection's by the selection
 * bar (`useListSelection`): none is recomputed here.
 *
 * The page is read off the address, matched against the route table the
 * console's own route reads are matched against (`APP_ROUTE_METADATA_READS`),
 * so a static route that shadows `:objectName` (`search`, `reports`) is not a
 * list. An object the console does not serve opens the not-found state, which
 * offers neither entry, so it has no group either.
 */

import type { ElementType } from 'react';
import { matchPath, matchRoutes, useNavigate } from 'react-router-dom';
import { CommandGroup, CommandItem, cn, useListSelection, type RecordHeaderDrawnAction } from '@object-ui/components';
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
import { servedObjectLabel, servedObjectPluralLabel } from '../hooks/servedObjectLabel.js';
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

/** One row of the page's groups. */
export interface PaletteCurrentPageRow {
  /** The heading of the group it is drawn under; rows of one group follow each other. */
  heading: string;
  /** The row's cmdk value: its kind (`PaletteEnterHint`) first. */
  value: string;
  testId: string;
  Icon: ElementType | null;
  label: string;
  /** The second line: why the row is off, or which app holds the star. */
  note?: string;
  noteTestId?: string;
  /** At the row's end: how many records are selected. An action may skip some of them. */
  scope?: string;
  destructive?: boolean;
  disabled?: boolean;
  run: () => void;
}

/** The record a record page shows, under the title it was last visited by. */
function useRecordVisitTitle(page: PaletteCurrentPage | null): string | undefined {
  const { recentItems } = useRecentItems();
  const recentLabel = useRecentItemLabel();
  if (page?.kind !== 'record') return undefined;
  // The record page records its visit under the favorite's id, with its title.
  const id = recordFavoriteItem(page.appSegment, page.objectName, page.recordId, undefined).id;
  const visit = recentItems.find((item) => item.type === 'record' && item.id === id);
  return visit ? recentLabel(visit) : undefined;
}

/**
 * What the rows act on, for the chip in the palette's input (objectstack#43809):
 * the record's name on a record page, the count of ticked rows on a list;
 * `undefined` when there is neither.
 */
export function usePaletteCurrentPageChip(
  page: PaletteCurrentPage | null,
  objectDef: CurrentPageObjectDef | undefined,
): string | undefined {
  const { t, language } = useObjectTranslation();
  const { objectLabel, objectPluralLabel } = useObjectLabel();
  const { count } = useListSelection(page?.kind === 'list');
  const recordTitle = useRecordVisitTitle(page);
  if (page?.kind === 'record') return recordTitle;
  if (count === 0 || !objectDef) return undefined;
  return t('console.commandPalette.selectionChip', {
    n: count,
    object: count === 1
      ? servedObjectLabel(objectDef, language, objectLabel, objectDef.name)
      : servedObjectPluralLabel(objectDef, language, objectPluralLabel),
    defaultValue: '{{n}} {{object}} selected',
  });
}

/**
 * The rows for `page`, in their order: a list's selected rows' actions, as its
 * selection bar draws them, then its 「Add view」 and its favorites entry; a
 * record page's own actions, as its header draws them, then the favorites
 * entry. Nothing is read while `page` is `null`.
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
  const recordTitle = useRecordVisitTitle(page);
  const pageActions = usePalettePageActions(page?.kind === 'record');
  const selection = useListSelection(page?.kind === 'list');
  const pageCommands = usePageCommands();
  if (!page) return [];

  let favorite: { isFavorite: boolean; toggle: () => void; elsewhere: FavoriteElsewhere | null } | null = listFavorite;
  if (page.kind === 'record') {
    const item = recordFavoriteItem(page.appSegment, page.objectName, page.recordId, recordTitle);
    favorite = { isFavorite: isFavorite(item.id), toggle: () => toggleFavorite(item), elsewhere: favoriteElsewhere(item.id) };
  }

  /** An action the page draws, as its own control resolved it. */
  const actionRow = (
    action: RecordHeaderDrawnAction,
    of: string,
    rest: Pick<PaletteCurrentPageRow, 'heading' | 'testId' | 'scope'>,
  ): PaletteCurrentPageRow => ({
    ...rest,
    value: `${PAGE_ACTION_KIND} ${of} ${page.objectName} ${action.key}`,
    Icon: action.icon ? getIcon(action.icon) : null,
    label: action.label,
    note: action.disabled ? action.disabledReason : undefined,
    noteTestId: 'palette-current-page-action-reason',
    destructive: action.destructive,
    disabled: action.disabled,
    run: action.run,
  });
  const heading = page.kind === 'record'
    ? t('console.commandPalette.thisRecord', { defaultValue: 'This record' })
    : t('console.commandPalette.currentView', { defaultValue: 'Current view' });
  const rows: PaletteCurrentPageRow[] = [
    ...selection.actions.map((action) => actionRow(action, 'selection', {
      heading: t('console.commandPalette.selectedRows', { n: selection.count, defaultValue: 'Selected ({{n}})' }),
      testId: 'palette-selection-action',
      scope: t('console.commandPalette.onSelectedRows', { n: selection.count, defaultValue: 'on {{n}} selected' }),
    })),
    ...pageActions.map((action) => actionRow(action, 'current page', { heading, testId: 'palette-current-page-action' })),
  ];
  // The list's own command, as the page publishes it, in the switcher's words.
  const addView = page.kind === 'list' ? pageCommands.find((published) => published.id === 'add-view') : undefined;
  if (addView) {
    rows.push({
      heading,
      value: `${ADD_VIEW_KIND} current page ${page.objectName}`,
      testId: 'palette-current-page-add-view',
      Icon: Plus,
      label: t('view.switcher.addView', { defaultValue: 'Add view' }),
      disabled: addView.disabled,
      run: addView.run,
    });
  }
  const elsewhere = favorite?.elsewhere ?? null;
  if (elsewhere) {
    rows.push(
      {
        heading,
        value: `favorite-open current page ${page.kind} ${page.objectName}`,
        testId: 'palette-current-page-favorite-open',
        Icon: ArrowUpRight,
        label: t('common.openInApp', { defaultValue: 'Open in {{app}}', app: elsewhere.appLabel }),
        note: t('common.starredInApp', { defaultValue: 'Starred in {{app}}', app: elsewhere.appLabel }),
        noteTestId: 'palette-current-page-favorite-owner',
        run: () => confirmUnsavedLeave(() => navigate(elsewhere.href)),
      },
      {
        heading,
        value: `${FAVORITE_REMOVE_KIND} current page ${page.kind} ${page.objectName}`,
        testId: 'palette-current-page-favorite',
        Icon: StarOff,
        label: t('common.unstar', { defaultValue: 'Remove from favorites' }),
        run: elsewhere.remove,
      },
    );
  } else if (favorite) {
    rows.push({
      heading,
      value: `${favorite.isFavorite ? FAVORITE_REMOVE_KIND : FAVORITE_ADD_KIND} current page ${page.kind} ${page.objectName}`,
      testId: 'palette-current-page-favorite',
      Icon: favorite.isFavorite ? StarOff : Star,
      label: favorite.isFavorite
        ? t('common.removeFromFavorites', { defaultValue: 'Remove from favorites' })
        : t('common.addToFavorites', { defaultValue: 'Add to favorites' }),
      run: favorite.toggle,
    });
  }
  return rows;
}

/** The groups. `run` closes the palette and runs the entry, as every palette command does. */
export function PaletteCurrentPageGroup({
  rows,
  run,
}: {
  rows: readonly PaletteCurrentPageRow[];
  run: (command: () => void) => void;
}) {
  const headings = [...new Set(rows.map((row) => row.heading))];
  return (
    <>
      {headings.map((heading) => (
        <CommandGroup key={heading} heading={heading}>
          {rows.filter((row) => row.heading === heading).map(({
            value, testId, Icon, label, note, noteTestId, scope, destructive, disabled, run: runRow,
          }) => (
            <CommandItem
              key={value}
              data-testid={testId}
              value={value}
              disabled={disabled}
              onSelect={() => run(runRow)}
              className={cn(destructive && 'text-destructive data-[selected=true]:text-destructive')}
            >
              {/* An entry whose control draws no icon keeps its label in line. */}
              {Icon ? <Icon className="me-2 h-4 w-4 shrink-0" /> : <span className="me-2 h-5 w-5 shrink-0" aria-hidden="true" />}
              {note ? (
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{label}</span>
                  <span className="truncate text-xs text-muted-foreground" data-testid={noteTestId}>{note}</span>
                </span>
              ) : (
                <span className="truncate">{label}</span>
              )}
              {scope && (
                <span className="ms-auto shrink-0 ps-2 text-xs text-muted-foreground" data-testid="palette-selection-scope">{scope}</span>
              )}
            </CommandItem>
          ))}
        </CommandGroup>
      ))}
    </>
  );
}
