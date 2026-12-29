/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ⌘K palette's groups for the page behind it (objectstack#36286): drawn at
 * the top of the palette, they offer what that page offers. Typing filters
 * their rows by their labels, ahead of the record hits (objectstack#43809).
 * A record on screen has one, 「This record」: a record page's, or that of the
 * record a drawer or a pane shows over the page. An object's list has 「Current
 * view」, and above both, while rows are ticked, the selection's.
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
 * - Of a record (`RecordDetailView`), every action its header draws, the `⋯`
 *   included, in the header's order, each off while its control is off; after
 *   its Edit, New task and New note where the record lists them
 *   (`RecordPageShortcuts`). A row whose single key is live shows it
 *   (objectstack#43809).
 * - Of a record, the star beside the record's name: the `record` favorite
 *   `recordFavoriteItem` builds, named by the title the record was last
 *   visited under.
 *
 * A page favorite starred in another app (objectstack#39945) is not toggled
 * from here either: the palette offers what that page's star offers, 「在 X 中
 * 打开」 (the stored address) and 「取消收藏」, as two rows.
 *
 * 「Add view」 is published by the page beside its own control
 * (`paletteCommands.ts`), the record's actions are reported by the header that
 * draws them (`recordScopes.ts`), and the selection's by the selection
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
import { CommandGroup, CommandItem, Kbd, cn, useListSelection, type RecordHeaderDrawnAction } from '@object-ui/components';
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
import { useDrawnActions, type RecordScope } from './recordScopes.js';
import { isRecordCreateActionKey, RECORD_ACTION_SHORTCUTS, RECORD_EDIT_ACTION_KEY } from './recordShortcuts.js';
import { shortcutKeycaps, useAdvertisedShortcuts, type AdvertisedShortcut } from './advertisedShortcuts.js';

/** The page behind the palette, when it is one the group offers entries for. */
export type PaletteCurrentPage =
  | { kind: 'list'; appSegment: string; objectName: string }
  | PaletteRecord;

/** The record the group is for: the address's, or the one on top of it, with what it draws. */
export type PaletteRecord = { kind: 'record'; appSegment: string; objectName: string; recordId: string }
  & Partial<Pick<RecordScope, 'title' | 'actions'>>;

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
  /** At the row's end, not on a phone: the single key that runs it. */
  shortcut?: AdvertisedShortcut;
  destructive?: boolean;
  disabled?: boolean;
  run: () => void;
}

/** The record's title: the one it is shown under, else the one it was last visited under. */
function useRecordVisitTitle(page: PaletteCurrentPage | null): string | undefined {
  const { recentItems } = useRecentItems();
  const recentLabel = useRecentItemLabel();
  if (page?.kind !== 'record') return undefined;
  if (page.title) return page.title;
  // The record page records its visit under the favorite's id, with its title.
  const id = recordFavoriteItem(page.appSegment, page.objectName, page.recordId, undefined).id;
  const visit = recentItems.find((item) => item.type === 'record' && item.id === id);
  return visit ? recentLabel(visit) : undefined;
}

/**
 * What the first rows act on, for the chip in the palette's input
 * (objectstack#43809): the count of ticked rows on a list, else the name of the
 * record on screen; `undefined` when there is neither.
 */
export function usePaletteCurrentPageChip(
  list: PaletteCurrentPage | null,
  record: PaletteCurrentPage | null,
  objectDef: CurrentPageObjectDef | undefined,
): string | undefined {
  const { t, language } = useObjectTranslation();
  const { objectLabel, objectPluralLabel } = useObjectLabel();
  const { count } = useListSelection(list !== null);
  const recordTitle = useRecordVisitTitle(record);
  if (count === 0 || !objectDef) return recordTitle;
  return t('console.commandPalette.selectionChip', {
    n: count,
    object: count === 1
      ? servedObjectLabel(objectDef, language, objectLabel, objectDef.name)
      : servedObjectPluralLabel(objectDef, language, objectPluralLabel),
    defaultValue: '{{n}} {{object}} selected',
  });
}

/** The row of an action the page draws, as the action's own control resolved it. */
function actionRow(action: RecordHeaderDrawnAction, of: string): Omit<PaletteCurrentPageRow, 'heading' | 'testId'> {
  return {
    value: `${PAGE_ACTION_KIND} ${of} ${action.key}`,
    Icon: action.icon ? getIcon(action.icon) : null,
    label: action.label,
    note: action.disabled ? action.disabledReason : undefined,
    noteTestId: 'palette-current-page-action-reason',
    destructive: action.destructive,
    disabled: action.disabled,
    run: action.run,
  };
}

/** The header's entries in its order, with New task and New note after Edit, or after them all where it draws none. */
function quickCreatesAfterEdit(actions: readonly RecordHeaderDrawnAction[]): readonly RecordHeaderDrawnAction[] {
  const creates = actions.filter((action) => isRecordCreateActionKey(action.key));
  const header = actions.filter((action) => !isRecordCreateActionKey(action.key));
  const edit = header.findIndex((action) => action.key === RECORD_EDIT_ACTION_KEY);
  const at = edit < 0 ? header.length : edit + 1;
  return [...header.slice(0, at), ...creates, ...header.slice(at)];
}

/** The rows of the list's ticked records: its selection bar's actions, in the bar's order (objectstack#43809). */
export function usePaletteSelectionRows(list: PaletteCurrentPage | null): PaletteCurrentPageRow[] {
  const { t } = useObjectTranslation();
  const { count, actions } = useListSelection(list !== null);
  return actions.map((action) => ({
    ...actionRow(action, `selection ${list?.objectName}`),
    heading: t('console.commandPalette.selectedRows', { n: count, defaultValue: 'Selected ({{n}})' }),
    testId: 'palette-selection-action',
    scope: t('console.commandPalette.onSelectedRows', { n: count, defaultValue: 'on {{n}} selected' }),
  }));
}

/**
 * The rows for `page`, in their order: a list's 「Add view」 and its favorites
 * entry; a record's own actions, as its header draws them, then its favorites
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
  const recordActions = useDrawnActions(page?.kind === 'record' ? page.actions : undefined);
  const advertised = useAdvertisedShortcuts();
  const pageCommands = usePageCommands();
  if (!page) return [];

  let favorite: { isFavorite: boolean; toggle: () => void; elsewhere: FavoriteElsewhere | null } | null = listFavorite;
  if (page.kind === 'record') {
    const item = recordFavoriteItem(page.appSegment, page.objectName, page.recordId, recordTitle);
    favorite = { isFavorite: isFavorite(item.id), toggle: () => toggleFavorite(item), elsewhere: favoriteElsewhere(item.id) };
  }

  const heading = page.kind === 'record'
    ? t('console.commandPalette.thisRecord', { defaultValue: 'This record' })
    : t('console.commandPalette.currentView', { defaultValue: 'Current view' });
  const rows: PaletteCurrentPageRow[] = [
    ...quickCreatesAfterEdit(recordActions).map((action) => ({
      ...actionRow(action, `current page ${page.objectName}`),
      heading,
      testId: 'palette-current-page-action',
      shortcut: advertised.find((shortcut) => shortcut === RECORD_ACTION_SHORTCUTS.get(action.key)),
    })),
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
            value, testId, Icon, label, note, noteTestId, scope, shortcut, destructive, disabled, run: runRow,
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
              {/* No key hints on a phone. */}
              {shortcut && (
                <span className="ms-auto hidden shrink-0 gap-1 ps-2 sm:flex" data-testid="palette-current-page-shortcut">
                  {shortcutKeycaps(shortcut.chord).map((cap) => <Kbd key={cap}>{cap}</Kbd>)}
                </span>
              )}
            </CommandItem>
          ))}
        </CommandGroup>
      ))}
    </>
  );
}
