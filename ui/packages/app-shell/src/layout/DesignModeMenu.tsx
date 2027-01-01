// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The app's menu while the design mode is on (objectstack#36363): the
 * sidebar draws this in place of the menu, with the edits the card asks for
 * and nothing else.
 *
 * - Under each group, and under the top level, a row 「Add menu item」. It
 *   first puts a dashed row 「Choose a menu item…」 where the entry will go,
 *   then opens the picker: a search box over the kinds of existing thing an
 *   entry opens (objects, views, dashboards, reports, pages, a link); a kind
 *   lists those that exist and are not in the menu yet, and the one picked
 *   takes the dashed row's place.
 * - On each entry, on hover or focus, a 「⋮」 menu: move up, move down, move
 *   to a group, add an item before or after it, rename and icon, remove from
 *   the menu. Removing takes the entry off the menu only; what it opened is
 *   kept, and the picker offers it again.
 * - An entry can be dragged to another place, in its group or another one,
 *   or moved from the keyboard: Space picks it up, the arrows move it, Space
 *   or Enter drops it and Escape puts it back. Enter on an entry not picked up
 *   opens its page (objectstack#36538, review N13). A drop outside the menu
 *   moves nothing (review N14).
 *
 * A name is changed in any language, and lands where that language reads it
 * (objectstack#36504, relaxing ruling (4) of objectstack#36363): in the app's
 * source language (`sourceLocale` on `GET /i18n/locales`) over an entry shown
 * by its stored label, the stored label; in any other language, or over a
 * translation, that language's translation of the entry, the stored label
 * kept (`saveAppMenu`). A stored label written as an inline locale map takes
 * the name in the entry shown only, every other language kept
 * (objectstack#36876). The rename says so when the name will be a
 * translation. An entry added outside the source language takes its name the
 * same way: stored without one, translated (review N5 of objectstack#36437);
 * a link, a group and the AI inquiry page, which have no other name to show,
 * store it as well until the source language names them (objectstack#47838).
 *
 * An entry another package puts into the menu (its manifest's
 * `navigationContributions`, appended when the app is served) is not in the
 * app's stored menu, so it is not moved, renamed or removed here: its
 * 「⋮」 says it is changed in that package, and it is not dragged. Adding an
 * item before or after it stays open; no other entry is moved past it (a
 * move up, a move down or a drop onto it), since its place is that package's.
 * A group another package puts into the menu takes no own entry: it is not
 * offered by 「Move to group」, is no drop target, and has no 「Add menu item」
 * (objectstack#36538, review N9), since the save could put such an entry
 * nowhere but the end of the stored menu.
 *
 * The picker's 「AI inquiry」 (objectstack#37832) adds the app's AI inquiry
 * page, an `ai:chat` component entry (ui ADR-0057 Amendment A4). Like a link
 * it lists nothing: a small form takes the entry's name and the page's copy,
 * judged by `AiChatNavParamsSchema` as typed (`aiChatParamsOf`). An app has at
 * most one, so the kind is not offered once the app has one (`aiChatOffered`).
 * That entry's 「⋮」 edits the copy again, and 「Set as home」 moves it to the
 * first place of the top level, and writes no `landing`. The home follows the
 * app's landing rule (ui ADR-0057 Amendment A4): a declared `landing` comes
 * first; with none, from 768 px up the first entry shown lands; below 768 px
 * the app root is the app's menu, where the entry is its first row.
 *
 * In the picker's 「Dashboards」, the first row is 「New dashboard…」
 * (objectstack#36364): it asks for a name, and on 「Create」 the dashboard is
 * created, empty, where the menu is saved, its entry takes the dashed row's
 * place, and the mode saves at once, every other staged change with it
 * (`saveAppMenuWithNewItem`); then the new dashboard's page opens with the
 * mode entered again and that dashboard selected, editable in place
 * (`dashboardEditArrival`, objectstack#39371). 「Cancel」 writes nothing.
 * 「Reports」 lists only reports that exist (objectstack#36692, the
 * maintainer's ruling to keep report editing its own entry, as Twenty does):
 * a new report is made from the reports index, then linked here.
 *
 * The mode may arrive asking this menu to open first (objectstack#36907, a
 * Studio dashboard list's 「New」, `useDesignModeOpening`): the picker then
 * opens at once, on its 「Dashboards」, for an entry at the end of the top
 * level, as that level's 「Add menu item」 would. A dashboard created from it
 * opens with the Studio list it came from (`?studio=`), so its × goes back
 * there; closing the picker drops that, and later adds are plain.
 *
 * Every edit is staged with the mode (`useDesignModeChange`), under one key
 * for the app's menu: the mode's 「Save」 writes it (`saveAppMenu`), its
 * 「Cancel」 drops it. The menu drawn is the staged one, so it survives a page
 * change. The menu is staged naming the items its entries open
 * (`menuReferences`), so a save commits any of them that is staged first and
 * never publishes the menu over one that failed (objectstack#39369). What
 * the save would refuse is asked when the editor is drawn (objectstack#39459,
 * `designModeMenuRefusal.tsx`): while it reads, and when it refuses, the menu
 * is drawn read-only, with the reason, and nothing is staged.
 *
 * 「Move to group」 ends with 「New group…」 (objectstack#43573), so an app with
 * no group gets one here: it asks for a name, and on 「Create」 the group is
 * staged at the top level with the entry in it (`moveToNewGroup`). 「Cancel」
 * stages nothing. A group is not removed or renamed here, and nothing about
 * who sees an entry is changed: both stay in Studio.
 *
 * Each level is drawn in the order the sidebar draws it, `order` first
 * (`inShownOrder`, objectstack#36591), so the menu reads the same in and out
 * of the mode, and a move is saved as `order` where the level carries it.
 *
 * An app whose menu is split in areas (objectstack#46246) is edited one area at
 * a time, the one `areaId` names. All its areas are one tree here
 * (`areasMenu`), so what follows holds for them too, 「top level」 read as the
 * area's own. They come from the stored app, the empty ones and those this
 * admin may open nothing of included, and nothing is staged before it is read.
 * An entry's 「⋮」, and a group's, gets 「Move to area」, which puts it at the
 * end of another area's menu. `onAreas` tells the sidebar the areas there are.
 *
 * The areas themselves are changed from the sidebar's first row
 * (`DesignModeAreaMenu`), through the actions `onAreas` hands it: added,
 * renamed, sorted and deleted, all staged here with the rest. An area that
 * holds entries is deleted into another one, or with its entries taken off the
 * menu; the second is refused while it holds what this admin is not shown. An
 * app with fewer than two areas has no such panel, and ends its menu with
 * 「Add area」 instead. In an app with one menu that makes two: the menu there
 * is, named as the app, and the new one (`split`).
 *
 * An installed app this environment customized ends with 「Restore package
 * original」, the way back Studio's mark offers: it deletes the customization of
 * the app as a whole, and says so before it does.
 *
 * Loaded only while the mode is on (`UnifiedSidebar` lazy-loads it): it
 * brings the metadata client and the package doors the menu's write needs.
 *
 * @module
 */

import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowLeft,
  ChevronRight,
  FileText,
  LayoutDashboard,
  Link2,
  MoreVertical,
  LayoutGrid,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Table2,
  BarChart3,
  Database,
} from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  cn,
} from '@object-ui/components';
import {
  NavTargetLink,
  resolveHref,
  resolveNavItemIcon,
  resolveNavItemLabel,
  resolveNavKindIcon,
  type NavTargetIconResolver,
  type NavTargetLabelResolver,
} from '@object-ui/layout';
import type { NavigationItem } from '@object-ui/types';
import { useObjectTranslation } from '@object-ui/i18n';
import { resolveI18nLabel } from '@objectstack/spec/browser-safe';
import { getIcon } from '../utils/getIcon.js';
import { useMetadataClient } from '../views/metadata-admin/useMetadata.js';
import { createTakenText } from '../views/runtimeCreateTaken.js';
import { listedCustomizationPairOf } from '../views/studio-design/packages-io.js';
import { fetchListedPackageSummaries } from '../views/studio-design/packageSummaryRead.js';
import { isAddMenuItemOpening, useDesignMode, useDesignModeChange, useDesignModeOpening } from './designMode.js';
import {
  MENU_TARGET_KINDS,
  aiChatFormOf,
  aiChatOffered,
  aiChatParamsOf,
  areasMenu,
  areasOfUnseen,
  asHome,
  asOneArea,
  canBeHome,
  canMoveBy,
  entryFor,
  entriesNotIn,
  entryIdsOf,
  entryOf,
  groupsOf,
  inShownOrder,
  insertEntry,
  isAiChatEntry,
  isGroup,
  itemsOf,
  menuTargets,
  moveBy,
  moveEntry,
  moveToNewGroup,
  newAreaId,
  newEntryId,
  patchEntry,
  placeOf,
  removeEntry,
  servedAreasMenu,
  siblingsAt,
  storedEntriesById,
  targetKeyFor,
  withEntryIds,
  withEntriesBack,
  withoutEntries,
  withOwnBeforeForeignRuns,
  type Menu,
  labelGoesToTranslation,
  type AiChatForm,
  type AiChatFormIssue,
  type MenuEntry,
  type MenuTargetKind,
} from './designModeMenuModel.js';
import type { AiChatNavParams } from '@objectstack/spec/ui';
import {
  consoleAppMenuDoors,
  fetchDeploymentLocales,
  labelLanguageOf,
  menuReferences,
  readStoredMenu,
  saveAppMenu,
  type DeploymentLocales,
  type StoredAppMenu,
} from './designModeMenuSave.js';
import { freeItemName, isNewMenuItemKind, saveAppMenuWithNewItem, type NewMenuItemKind } from './designModeMenuCreate.js';
import { dashboardEditArrival } from './designModeArrival.js';
import { DesignModeMenuRefused, useAppMenuRefusal } from './designModeMenuRefusal.js';
import { withoutAccountMenuGroup } from './accountMenuNav.js';
import { OTHER_AREA_ID } from './appAreas.js';
import { designModeAreaNote, type DesignModeArea, type DesignModeAreaActions, type DesignModeAreas } from './designModeAreas.js';
import { MENU_KEYBOARD_CODES } from './designModeMenuKeys.js';
import { servedCustomizationOf, usePackagedItemRestore, type RestoreClient, type ServedCustomization } from '../views/PackagedItemCustomizationMark.js';
import { t as tStudio, useMetadataLocale } from '../views/metadata-admin/i18n.js';
import { withStudioReturn } from '../views/studio-design/studioAddress.js';

/**
 * The group label's icon-mode hiding, as the sidebar's own labels declare it
 * (objectui#12795): invisible, so it leaves focus and the accessibility tree
 * when the rail collapses to icons.
 */
const HIDDEN_ICON_LABEL_NOT_FOCUSABLE =
  'group-data-[state=collapsed]:group-data-[collapsible=icon]:invisible ' +
  'group-data-[state=collapsed]:group-data-[collapsible=icon]:transition-[margin,opacity,visibility]';

/** The key the app's menu is staged under. */
const APP_MENU_CHANGE_KEY = 'app-menu';

/**
 * The staged menu, with the one its edits started from. The two stay together
 * when the app is read again under them (a refused save does that): an entry
 * somebody added since is then no difference between them, and the save does
 * not take it for one removed here.
 */
interface StagedMenu {
  readonly menu: Menu;
  readonly served: Menu;
  readonly inAreas: boolean;
  /** The area an app's one menu becomes, and where deleted areas' entries went (`AppMenuSaveInput`). */
  readonly split?: string;
  /** What `served` was before the split, the entries other packages add included. */
  readonly plain?: Menu;
  readonly into?: Readonly<Record<string, string>>;
}

/** Where the next picked entry goes. */
interface AddAt {
  readonly parentId: string | null;
  readonly index: number;
}

/** The drop zone at the end of a group (`null`: the top level). */
const endZoneId = (parentId: string | null) => `design-menu-end:${parentId ?? ''}`;
const parentOfEndZone = (id: string): string | null | undefined => {
  if (!id.startsWith('design-menu-end:')) return undefined;
  const rest = id.slice('design-menu-end:'.length);
  return rest === '' ? null : rest;
};

/** Whether the point `at` lies outside the box `box`. */
function outside(at: { x: number; y: number }, box: DOMRect): boolean {
  return at.x < box.left || at.x > box.right || at.y < box.top || at.y > box.bottom;
}

export interface DesignModeMenuProps {
  /** The app on screen: its name, its served `navigation` and `areas`, and its package. */
  readonly app: {
    readonly name: string;
    readonly label?: unknown;
    readonly icon?: unknown;
    readonly navigation?: unknown;
    readonly areas?: unknown;
    readonly landing?: unknown;
    readonly _packageId?: unknown;
  };
  /** The area whose menu is edited; the app's first when it names none. */
  readonly areaId?: string | null;
  /** Told the app's areas as they are staged; `null` for an app with one menu, and when the editor goes. */
  readonly onAreas?: (areas: DesignModeAreas | null) => void;
  /** Asks for the area `areaId` to be shown. */
  readonly onPickArea?: (areaId: string) => void;
  readonly basePath: string;
  readonly resolveTargetLabel?: NavTargetLabelResolver;
  readonly resolveTargetIcon?: NavTargetIconResolver;
}

export default function DesignModeMenu({ app, areaId = null, onAreas, onPickArea, basePath, resolveTargetLabel, resolveTargetIcon }: DesignModeMenuProps) {
  const { t, language } = useObjectTranslation();
  const change = useDesignModeChange<StagedMenu>(APP_MENU_CHANGE_KEY);
  const mode = useDesignMode();
  const client = useMetadataClient();
  const packageId = typeof app._packageId === 'string' ? app._packageId : '';
  // The stored menu, for where a rename lands (objectstack#36504) and for the
  // app's areas (objectstack#46246); `undefined` while read, `null` unread.
  const [storedApp, setStoredApp] = React.useState<StoredAppMenu | null | undefined>(undefined);
  const [storedReads, setStoredReads] = React.useState(0);
  // The served app may lack every area this admin can open nothing of, so
  // whether it is split in areas is asked of the stored one. An app that is
  // served without the key has none.
  const mayHaveAreas = Array.isArray(app.areas);
  const nowInAreas = storedApp ? storedApp.areas.length > 0 : mayHaveAreas;
  const storedAreas = storedApp?.areas;
  const servedNow = React.useMemo(
    // Each level in the sidebar's order (objectstack#36591): the edits read a
    // level's array order as its shown order, and the save writes it back.
    () =>
      withEntryIds(
        inShownOrder(
          nowInAreas
            ? storedAreas
              ? servedAreasMenu(app.areas, storedAreas)
              : areasMenu(app.areas)
            : Array.isArray(app.navigation)
              ? (app.navigation as Menu)
              : [],
        ),
      ),
    [app.navigation, app.areas, nowInAreas, storedAreas],
  );
  const { menu: staged, served, inAreas, split, plain, into }: StagedMenu = change.value ?? { menu: servedNow, served: servedNow, inAreas: nowInAreas };
  // objectstack#39459 — what the save would refuse is asked first: while it
  // reads, and when it refuses, the menu is drawn read-only and stages nothing.
  const asked = useAppMenuRefusal(app);
  // An app with areas is edited from the stored one alone (objectstack#46246).
  const areasUnread = mayHaveAreas && !storedApp;
  const refusal = {
    checking: asked.checking || (areasUnread && storedApp === undefined),
    reason:
      asked.reason ??
      (areasUnread && storedApp === null
        ? t('designMode.menu.refusedStoredUnread', {
            defaultValue: "This app's saved menu could not be read, so it cannot be changed here. Reload the page and try again.",
          })
        : null),
  };
  const locked = refusal.checking || refusal.reason !== null;

  const texts = React.useMemo(
    () => ({
      notListed: t('designMode.menu.notListed', {
        defaultValue: "This app's package is not listed, so its menu cannot be saved.",
      }),
      pendingDraft: t('designMode.menu.pendingDraft', {
        defaultValue: 'This app has unpublished changes in App Studio. Publish or discard them there, then save again.',
      }),
      noVersion: t('designMode.menu.noVersion', {
        defaultValue: "This app's package states no version, so its menu cannot be customized.",
      }),
      notWritable: t('designMode.menu.notWritable', {
        defaultValue: "This app's customization package cannot be written, so its menu cannot be saved.",
      }),
      storedUnread: t('designMode.menu.storedUnread', {
        defaultValue: "This app's saved menu could not be read, so nothing was saved.",
      }),
      areasMoved: t('designMode.menu.areasMoved', {
        defaultValue: "Someone changed how this app's menu is split in areas, so nothing was saved. Reload the page and make your changes again.",
      }),
      areasUnseen: t('designMode.menu.areasUnseen', {
        defaultValue: 'The area you deleted holds menu items you may not open, or that were added since this page was loaded, so nothing was saved. Move its items to another area instead.',
      }),
      publishedMoved: t('designMode.menu.publishedMoved', {
        defaultValue: "Someone published this app's menu while you were saving, so nothing was saved. Save again to apply your changes over theirs.",
      }),
      translationPendingDraft: t('designMode.menu.translationPendingDraft', {
        defaultValue: "This app's menu names in this language have unpublished changes in App Studio. Publish or discard them there, then save again.",
      }),
    }),
    [t],
  );
  const appName = app.name;
  // The language the labels of an edit are typed in, as the edit is staged
  // (objectstack#36504): the save stores each label where that language reads it.
  const labels = React.useMemo(() => ({ language }), [language]);
  const commit = React.useCallback(
    ({ menu: navigation, served, inAreas, split, into }: StagedMenu) =>
      saveAppMenu({ appName, packageId, served, navigation, labels, areas: inAreas, split, into }, texts, consoleAppMenuDoors(client as never)),
    [appName, packageId, labels, texts, client],
  );
  const stage = change.stage;
  // The save's result list names the menu; it commits after the items it
  // opens that are staged too (objectstack#39369).
  const resultLabel = t('designMode.menu.resultLabel', { defaultValue: 'App menu' });
  const stagedAs = React.useCallback(
    (next: Menu) => ({ label: resultLabel, references: menuReferences(next) }),
    [resultLabel],
  );
  const update = React.useCallback(
    (next: Menu, reshaped: Omit<StagedMenu, 'menu'> = { served, inAreas, split, plain, into }) => {
      if (!locked) stage({ menu: next, ...reshaped }, commit, stagedAs(next));
    },
    [locked, stage, served, inAreas, split, plain, into, commit, stagedAs],
  );

  const [addAt, setAddAt] = React.useState<AddAt | null>(null);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  /** The entry a new group is being named for (objectstack#43573). */
  const [grouping, setGrouping] = React.useState<string | null>(null);
  /** The area whose name and icon are asked for; one without an `id` is a new one. */
  const [namingArea, setNamingArea] = React.useState<{ readonly id: string | null } | null>(null);
  /** The area being deleted, while it is asked where its entries go. */
  const [deletingArea, setDeletingArea] = React.useState<string | null>(null);
  /** The AI inquiry page entry whose copy is being edited (objectstack#37832). */
  const [editingCopy, setEditingCopy] = React.useState<string | null>(null);

  // The deployment's languages, for where a rename lands (objectstack#36504); `undefined` while read.
  const [locales, setLocales] = React.useState<DeploymentLocales | null | undefined>(undefined);
  React.useEffect(() => {
    let cancelled = false;
    void readStoredMenu(appName, packageId, client as never).then((stored) => !cancelled && setStoredApp(stored));
    void fetchDeploymentLocales().then((read) => !cancelled && setLocales(read));
    return () => {
      cancelled = true;
    };
    // Read again with the served app, which changes when somebody saved it.
  }, [appName, packageId, client, storedReads, app.navigation, app.areas]);
  /** The stored menu, in the shape of `served`. */
  const storedMenu = React.useMemo<Menu | null | undefined>(
    () => {
      if (!storedApp) return storedApp;
      if (split) return asOneArea(storedApp.navigation, split, storedApp, appName);
      return inAreas ? areasMenu(storedApp.areas) : storedApp.navigation;
    },
    [storedApp, inAreas, split, appName],
  );
  /** Everything the stored app holds: an app with areas may keep a `navigation` nobody is shown, whose ids are taken too. */
  const storedAll = React.useMemo<Menu>(
    () => (storedApp ? [...areasMenu(storedApp.areas), ...storedApp.navigation] : []),
    [storedApp],
  );
  const storedById = React.useMemo(
    () => (storedMenu ? storedEntriesById(served, storedMenu) : null),
    [served, storedMenu],
  );
  /** Whether the entry `id` is another package's (served, and not in the stored menu). */
  const contributed = (id: string): boolean => !!storedById && !storedById.has(id) && !!entryOf(served, id);
  // An own entry the editor put in or past another package's closing entries
  // before the stored read told them apart is drawn where the save puts it:
  // before them (objectstack#36538, review N10).
  const menu = storedById ? withOwnBeforeForeignRuns(staged, served, contributed) : staged;
  /** The area on screen (objectstack#46246), the group every 「top level」 below is; `null` in an app with one menu. */
  const root: string | null = !inAreas ? null : ((menu.find((area) => area.id === areaId) ?? menu[0])?.id as string | undefined) ?? null;
  /**
   * What is in no area (objectstack#46266): the served top-level `navigation`,
   * or after a split what other packages add to the menu there was. The menus
   * show it as one more area, so it is shown here, and stays as it is.
   */
  const other = React.useMemo<Menu>(() => {
    if (!inAreas) return [];
    if (!plain) return withEntryIds(inShownOrder(withoutAccountMenuGroup(Array.isArray(app.navigation) ? (app.navigation as MenuEntry[]) : [])));
    const own = new Set(entryIdsOf(served));
    return entriesNotIn(plain, own);
  }, [inAreas, plain, served, app.navigation]);
  const onOther = areaId === OTHER_AREA_ID && other.length > 0;
  const shown: Menu = onOther ? other : (inAreas && root === null ? null : siblingsAt(menu, root)) ?? [];
  /** Nothing on screen may be changed. */
  const fixed = locked || onOther;
  /** Whether the group `parentId` (the top level for `null`) is another package's: no own entry goes into it. */
  const foreignGroup = (parentId: string | null): boolean => parentId !== null && contributed(parentId);
  /** Whether the entry beside `id`, `by` places away in its group, is another package's. */
  const besideContributed = (id: string, by: -1 | 1): boolean => {
    const place = placeOf(menu, id);
    const beside = place ? (siblingsAt(menu, place.parentId) ?? [])[place.index + by] : undefined;
    return typeof beside?.id === 'string' && contributed(beside.id);
  };
  /**
   * Where the group `parentId` of `list` ends for the app's own entries: before
   * the run of other packages' entries that closes it (its length when none).
   * Contributions are appended to a group when the app is served, so an own
   * entry put at or past that run is stored, and served, before it; the editor
   * puts it there too, so it shows where everyone will see it.
   */
  const ownEndOf = (list: Menu, parentId: string | null): number => {
    const siblings = siblingsAt(list, parentId) ?? [];
    let end = siblings.length;
    while (end > 0 && typeof siblings[end - 1]?.id === 'string' && contributed(String(siblings[end - 1].id))) end -= 1;
    return end;
  };
  /** The entry `id` moved to the own end of the group `parentId`. */
  const moveToOwnEnd = (id: string, parentId: string | null): Menu =>
    moveEntry(menu, id, parentId, ownEndOf(removeEntry(menu, id), parentId));

  const labelOf = React.useCallback(
    (entry: MenuEntry) =>
      resolveNavItemLabel(entry as unknown as NavigationItem, t as never, resolveTargetLabel, language) ||
      String(entry.id ?? ''),
    [t, resolveTargetLabel, language],
  );
  const groups = groupsOf(shown);

  // objectstack#46246 — the app's areas as staged, for the sidebar's first row and app menu.
  /** The areas that hold, as they are staged, an entry this admin is not shown. */
  const unseenIn = inAreas && storedById && storedMenu ? areasOfUnseen(menu, storedMenu, storedById, into ?? {}) : new Set<string>();
  const areas: DesignModeArea[] = !inAreas
    ? []
    : menu.map((area) => {
        const id = String(area.id);
        const hidden = unseenIn.has(id);
        const holds = itemsOf([area]).length > 0;
        return {
          id,
          label: resolveI18nLabel(area.label as never, language) || id,
          ...(typeof area.icon === 'string' ? { icon: area.icon } : {}),
          ...(holds || !storedById ? {} : { state: hidden ? ('hidden' as const) : ('empty' as const) }),
        };
      });
  // The panel holds these across the edits; each reads what is staged when it is asked.
  const focusBack = React.useRef<(() => void) | null>(null);
  const areaEdits = React.useRef<Pick<DesignModeAreaActions, 'onDelete' | 'onMove'>>(null);
  const areaActions = React.useMemo<DesignModeAreaActions>(
    () => ({
      onAdd: (back) => {
        focusBack.current = back;
        setNamingArea({ id: null });
      },
      onEdit: (id, back) => {
        focusBack.current = back;
        setNamingArea({ id });
      },
      onDelete: (id, back) => {
        focusBack.current = back;
        areaEdits.current?.onDelete(id, back);
      },
      onMove: (id, index) => areaEdits.current?.onMove(id, index),
    }),
    [],
  );
  const allAreas: DesignModeArea[] =
    areas.length > 0 && other.length > 0
      ? [...areas, { id: OTHER_AREA_ID, label: t('sidebar.otherArea', { defaultValue: 'Other' }), icon: 'blocks', state: 'other' }]
      : areas;
  const areasKey = inAreas && storedApp ? JSON.stringify(allAreas) : null;
  React.useEffect(() => {
    onAreas?.(areasKey === null ? null : { areas: JSON.parse(areasKey) as DesignModeArea[], actions: locked ? null : areaActions });
  }, [areasKey, locked, areaActions, onAreas]);
  React.useEffect(() => () => onAreas?.(null), [onAreas]);
  const areaNote = designModeAreaNote(allAreas.find((area) => area.id === (onOther ? OTHER_AREA_ID : root))?.state, t);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: MENU_KEYBOARD_CODES }),
  );
  // The collision rule (objectstack#36538, review N14): a pointer released
  // outside the menu's own box is over nothing, so the drop moves nothing;
  // inside it, and for a keyboard move (which has no pointer), the nearest
  // entry's centre, as before.
  const menuArea = React.useRef<HTMLDivElement>(null);
  const collision = React.useCallback<CollisionDetection>((args) => {
    const at = args.pointerCoordinates;
    const box = at ? menuArea.current?.getBoundingClientRect() : null;
    if (at && box && outside(at, box)) return [];
    return closestCenter(args);
  }, []);
  const keyboardHint = t('designMode.menu.keyboardHint', {
    defaultValue: 'Drag an item to move it, or focus it and press Space, then the arrow keys. Enter opens it.',
  });
  const leafIds = React.useMemo(() => {
    const out: string[] = [];
    const walk = (entries: Menu) => {
      for (const entry of entries) {
        if (isGroup(entry)) walk((entry.children as Menu) ?? []);
        else if (entry.type !== 'separator' && typeof entry.id === 'string') out.push(entry.id);
      }
    };
    walk(shown);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shown` is `menu` at `root`
  }, [menu, root]);

  // The click that ends a pointer drag lands on the dragged entry's link when
  // the drop moved nothing (a drop refused on another package's entry, say):
  // it is not a click, so it opens nothing. dnd-kit stops that click's
  // propagation in the document's capture phase but leaves its default (a full
  // navigation), so the default is cancelled before it, on the window.
  //
  // The window after a pointer drag starts at the RELEASE of the press that
  // dragged, never at the drag's end: an Escape while the button is held ends
  // the drag, and the release that follows, however late, is still no click
  // (objectstack#36538, review N12). A keyboard move holds the links shut
  // until it ends, whatever the pointer does meanwhile (review N16).
  const lastDragEnd = React.useRef(0);
  /** A pointer press began a drag, and has not been released. */
  const pointerDrag = React.useRef(false);
  /** A keyboard move is held. */
  const keyboardDrag = React.useRef(false);
  /** A pointer button is down. */
  const pointerHeld = React.useRef(false);
  const onDragStart = (event: DragStartEvent) => {
    if (typeof KeyboardEvent !== 'undefined' && event.activatorEvent instanceof KeyboardEvent) keyboardDrag.current = true;
    else pointerDrag.current = true;
  };
  const endDrag = () => {
    keyboardDrag.current = false;
    // Still held (an Escape mid-drag): the release stamps the window.
    if (pointerHeld.current) return;
    pointerDrag.current = false;
    lastDragEnd.current = Date.now();
  };
  React.useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const justDragged = keyboardDrag.current || pointerDrag.current || Date.now() - lastDragEnd.current < 300;
      if (justDragged && event.target instanceof Element && event.target.closest('[data-design-menu-link]')) event.preventDefault();
    };
    // The drag's end is stamped from the pointer itself too: dnd-kit reports a
    // drag's end only after its start has rendered, so a flick released before
    // that would leave the flag set and every link of the editor shut. A new
    // press starts over.
    const onPress = () => {
      pointerHeld.current = true;
      pointerDrag.current = false;
    };
    const onRelease = () => {
      pointerHeld.current = false;
      if (!pointerDrag.current) return;
      pointerDrag.current = false;
      lastDragEnd.current = Date.now();
    };
    window.addEventListener('click', onClick, true);
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('pointerup', onRelease, true);
    window.addEventListener('pointercancel', onRelease, true);
    return () => {
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('pointerup', onRelease, true);
      window.removeEventListener('pointercancel', onRelease, true);
    };
  }, []);

  const onDragEnd = (event: DragEndEvent) => {
    endDrag();
    const id = String(event.active.id);
    const overId = event.over ? String(event.over.id) : null;
    if (!overId || overId === id) return;
    const endParent = parentOfEndZone(overId);
    if (endParent !== undefined) {
      if (!foreignGroup(endParent)) update(moveToOwnEnd(id, endParent));
      return;
    }
    const from = placeOf(menu, id);
    const to = placeOf(menu, overId);
    if (!from || !to || contributed(overId) || foreignGroup(to.parentId)) return;
    // `to.index` read after the entry leaves: below its old place in the same
    // group it lands after the entry dropped on, elsewhere before it.
    update(moveEntry(menu, id, to.parentId, to.index));
  };

  const startAdd = (at: AddAt) => {
    if (locked) return;
    setAddAt({ parentId: at.parentId, index: Math.min(at.index, ownEndOf(menu, at.parentId)) });
  };

  // objectstack#36907 — what the mode arrived asking to open: the picker on
  // its 「Dashboards」, at the end of the top level, taken once. `arrivedFrom`
  // is the Studio list it came from, kept while that picker is open. An entry
  // that selects an item is that item's page's to take (objectstack#39371).
  const arrivalOpening = useDesignModeOpening(isAddMenuItemOpening);
  const [pickerKind, setPickerKind] = React.useState<MenuTargetKind | null>(null);
  const [arrivedFrom, setArrivedFrom] = React.useState<string | null>(null);
  const takeArrival = arrivalOpening.take;
  React.useEffect(() => {
    // Answered once the menu's check has: a refused menu takes the opening and opens nothing.
    if (!arrivalOpening.opening || refusal.checking) return;
    const taken = takeArrival();
    if (!taken || refusal.reason !== null) return;
    startAdd({ parentId: root, index: shown.length });
    setPickerKind(taken.column);
    setArrivedFrom(taken.studioReturn);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- answered once per opening
  }, [arrivalOpening.opening, takeArrival, refusal.checking, refusal.reason]);
  const closePicker = () => {
    setAddAt(null);
    setPickerKind(null);
    setArrivedFrom(null);
  };
  const pick = (entry: MenuEntry) => {
    if (!addAt) return;
    update(insertEntry(menu, addAt.parentId, addAt.index, entry));
    closePicker();
  };

  // objectstack#36364 — a new dashboard, in the held place: created, put in
  // the menu and saved with every other staged change in one act, then opened
  // for editing. Resolves `false` when nothing was saved (the mode has said
  // why); the held place and the picker stay, for another try or a cancel.
  const navigate = useNavigate();
  const saveWith = change.saveWith;
  const createItem = async (kind: NewMenuItemKind, label: string, taken: readonly string[]): Promise<boolean> => {
    if (!addAt) return false;
    let name: string;
    try {
      name = await freeItemName(kind, label, taken, client as never);
    } catch (err) {
      toast.error(
        t('designMode.saveFailed', {
          defaultValue: 'Some changes were not saved: {{reason}}',
          reason: err instanceof Error ? err.message : String(err),
        }),
      );
      return false;
    }
    const entry = entryFor(kind, name, newEntryId([...menu, ...storedAll]));
    const item = { kind, name, label };
    const itemTexts = {
      ...texts,
      itemPendingDraft: t('designMode.menu.newItemPendingDraft', {
        defaultValue: 'A draft with this name is already pending. Try again.',
      }),
      itemLeft: t('designMode.menu.newItemLeft', {
        defaultValue: 'The new dashboard "{{name}}" could not be removed again; remove it in App Studio.',
        name: label,
      }),
      itemTaken: (taken: string, target: string) => createTakenText(client as never, kind, taken, language, target),
    };
    const withNew = insertEntry(menu, addAt.parentId, addAt.index, entry);
    const saved = await saveWith(
      { menu: withNew, served, inAreas, split, plain, into },
      ({ menu: navigation }) =>
        saveAppMenuWithNewItem(
          { appName, packageId, served, navigation, labels, areas: inAreas, split, into, item },
          itemTexts,
          consoleAppMenuDoors(client as never),
        ),
      stagedAs(withNew),
    );
    if (!saved) return false;
    const href = resolveHref(entry as unknown as NavigationItem, basePath).href;
    closePicker();
    navigate(arrivedFrom ? withStudioReturn(href, arrivedFrom) : href, { state: dashboardEditArrival(name) });
    return true;
  };

  // The entry leaves the screen with its 「⋮」, which had the focus: the entry
  // that takes its place gets it, else the area's 「Add menu item」.
  const focusNext = React.useRef<string | null>(null);
  const takeFocusNext = (): boolean => {
    const next = focusNext.current;
    if (next === null) return false;
    focusNext.current = null;
    const row = [...(menuArea.current?.querySelectorAll<HTMLElement>('[data-testid]') ?? [])].find(
      (el) => el.dataset.testid === (next ? `design-menu-entry-${next}` : 'design-menu-add-top'),
    );
    (row?.querySelector('a') ?? row)?.focus();
    return true;
  };
  const onMenuClosed = (event: Event) => {
    if (takeFocusNext()) event.preventDefault();
  };
  // An act that asked nothing has no dialog to close: the focus goes once it is drawn.
  const focusAfter = React.useRef(false);
  React.useEffect(() => {
    if (!focusAfter.current) return;
    focusAfter.current = false;
    takeFocusNext();
  });
  const moveToArea = (id: string, target: string) => {
    const leaving = new Set(itemsOf([entryOf(menu, id)!]).map((entry) => entry.id));
    const at = leafIds.findIndex((leaf) => leaving.has(leaf));
    const rest = leafIds.filter((leaf) => !leaving.has(leaf));
    focusNext.current = rest[Math.min(Math.max(at, 0), rest.length - 1)] ?? '';
    update(moveToOwnEnd(id, target));
  };
  /** A question about an area is closed: the focus goes where the answer put it, else back to what asked. */
  const onAreaDialogClosed = (event: Event) => {
    const back = focusBack.current;
    focusBack.current = null;
    if (focusNext.current !== null || !back) return onMenuClosed(event);
    event.preventDefault();
    back();
  };
  const otherAreas = areas.filter((area) => area.id !== root);

  const appLabel = resolveI18nLabel(app.label as never, language) || appName;
  const addArea = (label: string, icon: string, nameOfMenu: string) => {
    const taken = [...menu, ...storedAll];
    const added: MenuEntry = { id: newAreaId(taken), label, ...(icon ? { icon } : {}), type: 'group', children: [] };
    if (inAreas) {
      update([...menu, added]);
      // From the panel the new area is shown. Out of a menu that had none, that
      // menu stays: its entries are what goes to the new area next.
      if (areas.length > 1) onPickArea?.(String(added.id));
      else focusNext.current = '';
      return;
    }
    const first = newAreaId([...taken, added]);
    // What other packages add goes into no area, so it is not shown in this one.
    const own = (entries: Menu) => asOneArea(withoutEntries(entries, contributed), first, app, appName);
    const menuAsArea = nameOfMenu === appLabel ? own(menu) : patchEntry(own(menu), first, { label: nameOfMenu });
    update([...menuAsArea, added], { served: own(served), inAreas: true, split: first, plain: served });
    onPickArea?.(first);
    focusNext.current = '';
  };
  /** Delete the area `id`, its entries put at the end of the area `target`, or off the menu for `null`. */
  const deleteArea = (id: string, target: string | null) => {
    const held = siblingsAt(menu, id) ?? [];
    const kept = target === null ? menu : held.reduce<Menu>((next, entry) => moveEntry(next, String(entry.id), target, siblingsAt(next, target)?.length ?? 0), menu);
    const next = removeEntry(kept, id);
    const only = next.length === 1 ? next[0] : null;
    if (only) focusNext.current = '';
    if (only && plain && only.id === split) {
      // The areas just added are gone again: the app has one menu, as it had.
      const [was] = served;
      if (JSON.stringify(only.children) === JSON.stringify(was.children)) change.unstage();
      else {
        const kept = new Set(entryIdsOf(served));
        const others = new Set(entryIdsOf(plain).filter((other) => !kept.has(other)));
        update(withEntriesBack(only.children as Menu, plain, others), { served: plain, inAreas: false });
      }
      return;
    }
    update(next, { served, inAreas, split, plain, into: target === null ? into : { ...into, [id]: target } });
    onPickArea?.(target ?? (onOther ? OTHER_AREA_ID : id === root ? String(next[0].id) : String(root)));
  };
  areaEdits.current = {
    onMove: (id, index) => update(moveEntry(menu, id, null, index)),
    // An area with nothing in it goes at once; 「Cancel」 brings it back, as it does everything here.
    onDelete: (id) => {
      if (areas.find((area) => area.id === id)?.state !== 'empty') return setDeletingArea(id);
      deleteArea(id, null);
      focusAfter.current = true;
    },
  };
  const areaNamed = namingArea?.id ? menu.find((area) => area.id === namingArea.id) : undefined;
  const areaDeleted = deletingArea ? menu.find((area) => area.id === deletingArea) : undefined;
  const landings = new Set(Array.isArray(app.landing) ? app.landing.map((landing) => (landing as { item?: unknown } | null)?.item) : []);

  const renderLeaf = (entry: MenuEntry, depth: number) => {
    const id = String(entry.id);
    const place = placeOf(menu, id);
    return (
      <MenuLeaf
        key={id}
        id={id}
        depth={depth}
        entry={entry}
        label={labelOf(entry)}
        basePath={basePath}
        resolveTargetIcon={resolveTargetIcon}
        fixed={fixed || contributed(id)}
        actions={
          fixed ? null : (
          <EntryActions
            label={labelOf(entry)}
            fixed={contributed(id)}
            canUp={canMoveBy(menu, id, -1) && !besideContributed(id, -1)}
            canDown={canMoveBy(menu, id, 1) && !besideContributed(id, 1)}
            groups={groups
              .filter((g) => g.id !== place?.parentId && !contributed(g.id))
              .map((g) => ({ id: g.id, label: labelOf(g.entry), depth: g.depth }))}
            canAdd={!foreignGroup(place?.parentId ?? null)}
            areas={otherAreas}
            atTopLevel={place?.parentId === root}
            onUp={() => update(moveBy(menu, id, -1))}
            onDown={() => update(moveBy(menu, id, 1))}
            onMoveTo={(groupId) => update(moveToOwnEnd(id, groupId ?? root))}
            onMoveToArea={(target) => moveToArea(id, target)}
            onClosed={onMenuClosed}
            onNewGroup={() => setGrouping(id)}
            onAddBefore={() => place && startAdd({ parentId: place.parentId, index: place.index })}
            onAddAfter={() => place && startAdd({ parentId: place.parentId, index: place.index + 1 })}
            onRename={() => setRenaming(id)}
            onRemove={() => update(removeEntry(menu, id))}
            aiChat={
              isAiChatEntry(entry)
                ? {
                    canBeHome: canBeHome(menu, id, root),
                    onEditCopy: () => setEditingCopy(id),
                    onSetHome: () => update(asHome(menu, id, root)),
                  }
                : undefined
            }
          />
          )
        }
      />
    );
  };

  const renderEntries = (entries: Menu, parentId: string | null, depth: number): React.ReactNode[] => {
    const rows: React.ReactNode[] = [];
    entries.forEach((entry, index) => {
      if (addAt && addAt.parentId === parentId && addAt.index === index) rows.push(<Placeholder key="placeholder" depth={depth} />);
      if (isGroup(entry)) {
        const gid = String(entry.id);
        rows.push(
          <li key={gid} className={cn('list-none', depth === 0 && 'pb-3 pt-1')} data-testid={`design-menu-group-${gid}`}>
            {/* As the menu draws its headings (`NavigationGroupSection`, objectstack#46234). */}
            <div
              className={cn(
                'group/menu-item relative flex h-8 items-center justify-between px-2 text-xs font-medium',
                depth === 0 ? 'text-foreground/[0.68]' : 'text-sidebar-foreground/70',
              )}
              style={{ paddingInlineStart: depth === 0 ? 7 : `${0.5 + depth * 0.75}rem` }}
            >
              <span className="me-auto min-w-0 truncate">{labelOf(entry)}</span>
              {!fixed && otherAreas.length > 0 && (
                <GroupActions
                  label={labelOf(entry)}
                  fixed={contributed(gid)}
                  areas={otherAreas}
                  onMoveToArea={(target) => moveToArea(gid, target)}
                  onClosed={onMenuClosed}
                />
              )}
              <ChevronRight className={cn('h-4 w-4 shrink-0 rotate-90', depth === 0 && 'opacity-70')} aria-hidden="true" />
            </div>
            <ul className={cn('flex flex-col gap-0.5', depth === 0 && 'mt-1')}>{renderEntries((entry.children as Menu) ?? [], gid, depth + 1)}</ul>
          </li>,
        );
      } else if (entry.type === 'separator') {
        rows.push(<li key={String(entry.id)} role="separator" className="mx-2 my-1 list-none border-t border-sidebar-border" />);
      } else {
        rows.push(renderLeaf(entry, depth));
      }
    });
    if (addAt && addAt.parentId === parentId && addAt.index >= entries.length) rows.push(<Placeholder key="placeholder" depth={depth} />);
    // Another package's group takes no own entry: no 「Add menu item」, no drop at its end.
    // A menu read-only (checking, refused, or what is in no area) takes none either.
    if (fixed || foreignGroup(parentId)) return rows;
    rows.push(
      <AddRow
        key="add"
        parentId={parentId}
        testId={`design-menu-add-${parentId === root || parentId === null ? 'top' : parentId}`}
        depth={depth}
        label={t('designMode.menu.addItem', { defaultValue: 'Add menu item' })}
        onAdd={() => startAdd({ parentId, index: entries.length })}
      />,
    );
    return rows;
  };

  const customization = servedCustomizationOf(app);
  const renamed = renaming ? entryOf(menu, renaming) : null;
  const grouped = grouping ? entryOf(menu, grouping) : null;
  const copyEdited = editingCopy ? entryOf(menu, editingCopy) : null;
  /**
   * The language a name typed for the entry `id` is a translation in, or
   * `null` when it is the stored label (objectstack#36504): the save's own
   * rule (`labelGoesToTranslation`), read here to say so. Unsaid while the
   * languages or the stored menu are read.
   */
  const translatedIn = (id: string): string | null => {
    if (locales === undefined || storedMenu === undefined) return null;
    const typedIn = labelLanguageOf(language, locales);
    const goes = labelGoesToTranslation(typedIn, entryOf(served, id), storedById?.get(id));
    return goes ? typedIn.locale : null;
  };

  return (
    <SidebarGroup data-testid="design-mode-menu">
      <SidebarGroupLabel className={HIDDEN_ICON_LABEL_NOT_FOCUSABLE}>{t('designMode.menu.title', { defaultValue: 'Menu' })}</SidebarGroupLabel>
      {refusal.reason ? (
        <DesignModeMenuRefused reason={refusal.reason} className={HIDDEN_ICON_LABEL_NOT_FOCUSABLE} />
      ) : onOther ? null : (
        <p
          className={cn('px-2 pb-1 text-xs text-sidebar-foreground/60', HIDDEN_ICON_LABEL_NOT_FOCUSABLE)}
          data-testid="design-menu-keyboard-hint"
        >
          {keyboardHint}
        </p>
      )}
      {areaNote && (
        <p
          className={cn('px-2 pb-1 text-xs text-sidebar-foreground/60', HIDDEN_ICON_LABEL_NOT_FOCUSABLE)}
          data-testid="design-menu-area-note"
        >
          {areaNote}
        </p>
      )}
      <SidebarGroupContent>
        <DndContext
          sensors={sensors}
          collisionDetection={collision}
          accessibility={{ screenReaderInstructions: { draggable: keyboardHint } }}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onDragCancel={endDrag}
        >
          <SortableContext items={leafIds} strategy={verticalListSortingStrategy}>
            <div ref={menuArea} data-testid="design-menu-area">
              <SidebarMenu>{renderEntries(shown, root, 0)}</SidebarMenu>
            </div>
          </SortableContext>
        </DndContext>
        {customization && (
          <RestoreMenu
            name={appName}
            label={appLabel}
            customization={customization}
            client={client as unknown as RestoreClient}
            unsavedEdit={change.value !== undefined}
            saving={mode?.saving === true}
            onRestored={() => {
              change.unstage();
              setStoredReads((n) => n + 1);
            }}
          />
        )}
        {!locked && storedApp && allAreas.length < 2 && (
          <SidebarMenu className="mt-2">
            <SidebarMenuItem>
              <SidebarMenuButton
                type="button"
                onClick={(event) => {
                  const row = event.currentTarget;
                  focusBack.current = () => row.focus();
                  setNamingArea({ id: null });
                }}
                aria-describedby="design-menu-add-area-hint"
                className="text-sidebar-foreground/60 hover:text-sidebar-foreground"
                data-testid="design-menu-add-area"
              >
                <LayoutGrid className="h-4 w-4" />
                <span>{t('designMode.menu.addArea', { defaultValue: 'Add area' })}</span>
              </SidebarMenuButton>
              <p id="design-menu-add-area-hint" className={cn('px-2 text-xs text-sidebar-foreground/60', HIDDEN_ICON_LABEL_NOT_FOCUSABLE)}>
                {t('designMode.menu.addAreaHint', { defaultValue: 'Splits a menu that is too long into parts.' })}
              </p>
            </SidebarMenuItem>
          </SidebarMenu>
        )}
      </SidebarGroupContent>
      {addAt && (
        <MenuItemPicker
          packageId={packageId}
          // One list may stand in two areas: what another area opens is still offered.
          inMenu={menuTargets(shown)}
          aiChatOffered={aiChatOffered(menu, served, storedMenu && storedAll)}
          initialKind={pickerKind}
          onClose={closePicker}
          onPick={(kind, name, link, params) =>
            pick(entryFor(kind, name, newEntryId([...menu, ...storedAll]), link, params))
          }
          onCreate={createItem}
          language={language}
        />
      )}
      {grouped && (
        <NameDialog
          testId="design-menu-new-group"
          title={t('appDesigner.newGroup', { defaultValue: 'New Group' })}
          onCancel={() => setGrouping(null)}
          onCreate={(label) => {
            const groupId = newEntryId([...menu, ...storedAll], 'nav_group');
            update(moveToNewGroup(menu, String(grouped.id), groupId, label, root));
            setGrouping(null);
          }}
        />
      )}
      {copyEdited && (
        <AiChatCopyDialog
          params={copyEdited.params}
          onClose={() => setEditingCopy(null)}
          onDone={(params) => {
            update(patchEntry(menu, String(copyEdited.id), { params }));
            setEditingCopy(null);
          }}
        />
      )}
      {renamed && (
        <RenameDialog
          label={labelOf(renamed)}
          icon={typeof renamed.icon === 'string' ? renamed.icon : ''}
          translatedIn={translatedIn(String(renamed.id))}
          language={language}
          onClose={() => setRenaming(null)}
          onDone={(label, icon) => {
            // A name left as it was stays inherited (or as authored); a cleared one inherits again
            // (one that is a translation drops it). Where the name is stored is the save's.
            const patch: Record<string, unknown> = { icon: icon || undefined };
            if (label !== labelOf(renamed)) patch.label = label || undefined;
            update(patchEntry(menu, String(renamed.id), patch));
            setRenaming(null);
          }}
        />
      )}
      {namingArea && (areaNamed || !namingArea.id) && (
        <RenameDialog
          testId="design-area-name"
          title={
            areaNamed
              ? t('designMode.menu.areaNameIcon', { defaultValue: 'Name and icon' })
              : t('designMode.menu.addArea', { defaultValue: 'Add area' })
          }
          required
          label={areaNamed ? labelOf(areaNamed) : ''}
          icon={typeof areaNamed?.icon === 'string' ? areaNamed.icon : ''}
          nameOfMenu={inAreas ? undefined : appLabel}
          translatedIn={areaNamed && entryOf(served, String(areaNamed.id)) ? translatedIn(String(areaNamed.id)) : null}
          language={language}
          onCloseAutoFocus={onAreaDialogClosed}
          onClose={() => setNamingArea(null)}
          onDone={(label, icon, nameOfMenu) => {
            if (areaNamed) {
              const patch: Record<string, unknown> = { icon: icon || undefined };
              if (label !== labelOf(areaNamed)) patch.label = label;
              update(patchEntry(menu, String(areaNamed.id), patch));
            } else addArea(label, icon, nameOfMenu);
            setNamingArea(null);
          }}
        />
      )}
      {areaDeleted && (
        <DeleteAreaDialog
          label={labelOf(areaDeleted)}
          others={areas.filter((area) => area.id !== areaDeleted.id)}
          unseen={unseenIn.has(String(areaDeleted.id))}
          landing={itemsOf([areaDeleted]).some((entry) => landings.has(entry.id))}
          onCloseAutoFocus={onAreaDialogClosed}
          onClose={() => setDeletingArea(null)}
          onDelete={(target) => {
            deleteArea(String(areaDeleted.id), target);
            setDeletingArea(null);
          }}
        />
      )}
    </SidebarGroup>
  );
}

/**
 * 「Restore package original」 at the end of an installed app's customized menu
 * (objectstack#46246). A customized menu stands in the package's place as a
 * whole (ADR-0146), so without it a menu the package changes later is never
 * seen here again. Not drawn for a caller the customization door is walled for.
 */
function RestoreMenu({
  name,
  label,
  customization,
  client,
  unsavedEdit,
  saving,
  onRestored,
}: {
  name: string;
  label: string;
  customization: ServedCustomization;
  client: RestoreClient;
  unsavedEdit: boolean;
  /** 「Save」 is writing the customization: it is not deleted under it. */
  saving: boolean;
  onRestored: () => void;
}) {
  const { t } = useObjectTranslation();
  const locale = useMetadataLocale();
  const restore = usePackagedItemRestore({
    type: 'app',
    name,
    label,
    customization,
    client,
    unsavedEdit,
    detail: tStudio('engine.studio.customize.restoreAppDetail', locale),
    onRestored,
  });
  if (!restore.ask) return null;
  return (
    <SidebarMenu className="mt-2">
      <SidebarMenuItem>
        <SidebarMenuButton
          type="button"
          disabled={restore.busy || saving}
          onClick={restore.ask}
          className="text-sidebar-foreground/60 hover:text-sidebar-foreground"
          data-testid="design-menu-restore"
        >
          <RotateCcw className="h-4 w-4" />
          <span>{t('designMode.menu.restore', { defaultValue: 'Restore the original menu' })}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      {restore.dialog}
    </SidebarMenu>
  );
}

function indent(depth: number): React.CSSProperties | undefined {
  return depth > 0 ? { paddingLeft: `${depth * 0.75}rem` } : undefined;
}

function MenuLeaf({
  id,
  depth,
  entry,
  label,
  basePath,
  resolveTargetIcon,
  fixed,
  actions,
}: {
  id: string;
  depth: number;
  entry: MenuEntry;
  label: string;
  basePath: string;
  resolveTargetIcon?: NavTargetIconResolver;
  /** Another package's entry: not dragged. */
  fixed: boolean;
  actions: React.ReactNode;
}) {
  const sortable = useSortable({ id, disabled: fixed });
  const item = entry as unknown as NavigationItem;
  const iconName =
    item.type === 'object' && item.objectName
      ? resolveNavItemIcon(item, resolveTargetIcon)
      : resolveNavKindIcon(item) ?? resolveNavItemIcon(item);
  const icon = React.createElement(getIcon(iconName), { className: 'h-4 w-4' });
  const { href, external } = resolveHref(item, basePath);
  // The editor's drag is dnd-kit's alone: the browser's own drag of the link
  // is off too. `data-design-menu-link` marks the link whose post-drag click
  // the editor cancels.
  const link = {
    draggable: false,
    onDragStart: (event: React.DragEvent) => event.preventDefault(),
    'data-design-menu-link': '',
    ...sortable.attributes,
    ...sortable.listeners,
  };
  return (
    <SidebarMenuItem
      ref={sortable.setNodeRef}
      style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition, ...indent(depth) }}
      className={cn(sortable.isDragging && 'z-10 opacity-70')}
      data-testid={`design-menu-entry-${id}`}
    >
      <SidebarMenuButton asChild tooltip={label} className={fixed ? undefined : 'cursor-grab'}>
        {external ? (
          <a href={href} target="_blank" rel="noopener noreferrer" {...link}>
            {icon}
            <span>{label}</span>
          </a>
        ) : (
          <NavTargetLink to={href} {...link}>
            {icon}
            <span>{label}</span>
          </NavTargetLink>
        )}
      </SidebarMenuButton>
      {actions}
    </SidebarMenuItem>
  );
}

function Placeholder({ depth }: { depth: number }) {
  const { t } = useObjectTranslation();
  return (
    <li className="list-none" style={indent(depth)} data-testid="design-menu-placeholder">
      <div className="mx-0.5 flex h-8 items-center rounded-md border border-dashed border-sidebar-border px-2 text-sm text-sidebar-foreground/60 md:h-7">
        {t('designMode.menu.placeholder', { defaultValue: 'Choose a menu item…' })}
      </div>
    </li>
  );
}

function AddRow({
  parentId,
  testId,
  depth,
  label,
  onAdd,
}: {
  parentId: string | null;
  testId: string;
  depth: number;
  label: string;
  onAdd: () => void;
}) {
  const drop = useDroppable({ id: endZoneId(parentId) });
  return (
    <SidebarMenuItem ref={drop.setNodeRef} style={indent(depth)} className={cn(drop.isOver && 'rounded-md bg-sidebar-accent/50')}>
      <SidebarMenuButton
        type="button"
        onClick={onAdd}
        className="text-sidebar-foreground/60 hover:text-sidebar-foreground"
        data-testid={testId}
      >
        <Plus className="h-4 w-4" />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** 「Move to area」 and the app's other areas (objectstack#46246). */
function MoveToAreaSub({
  fixed,
  areas,
  onMoveToArea,
}: {
  fixed: boolean;
  areas: readonly DesignModeArea[];
  onMoveToArea: (areaId: string) => void;
}) {
  const { t } = useObjectTranslation();
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger
        disabled={fixed}
        className="data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
        data-testid="design-menu-move-to-area"
      >
        {t('designMode.menu.moveToArea', { defaultValue: 'Move to area' })}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-[min(60vh,28rem)] overflow-y-auto">
        {areas.map((area) => (
          <DropdownMenuItem key={area.id} onSelect={() => onMoveToArea(area.id)} data-testid={`design-menu-move-to-area-${area.id}`}>
            {React.createElement(getIcon(area.icon), { className: 'h-4 w-4 text-muted-foreground', 'aria-hidden': true })}
            {area.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** What a group's 「⋮」 offers in an app with other areas (objectstack#46246): it goes there with all it holds. */
function GroupActions({
  label,
  fixed,
  areas,
  onMoveToArea,
  onClosed,
}: {
  label: string;
  fixed: boolean;
  areas: readonly DesignModeArea[];
  onMoveToArea: (areaId: string) => void;
  onClosed: (event: Event) => void;
}) {
  const { t } = useObjectTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t('designMode.menu.actions', { defaultValue: 'Actions for {{name}}', name: label })}
          className="me-1 flex size-5 shrink-0 items-center justify-center rounded-md outline-none hover:bg-sidebar-accent focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-sidebar-ring group-hover/menu-item:opacity-100 data-[state=open]:opacity-100 md:opacity-0"
          data-testid="design-menu-group-actions"
        >
          <MoreVertical className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" onCloseAutoFocus={onClosed}>
        {fixed && <ContributedNote />}
        <MoveToAreaSub fixed={fixed} areas={areas} onMoveToArea={onMoveToArea} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Why another package's entry is not changed here. */
function ContributedNote() {
  const { t } = useObjectTranslation();
  return (
    <>
      <p className="max-w-56 px-2 py-1.5 text-xs text-muted-foreground" data-testid="design-menu-contributed">
        {t('designMode.menu.contributed', { defaultValue: 'Another package adds this item. It is moved, renamed or removed there.' })}
      </p>
      <DropdownMenuSeparator />
    </>
  );
}

function EntryActions({
  label,
  fixed,
  canUp,
  canDown,
  groups,
  areas,
  canAdd,
  atTopLevel,
  onUp,
  onDown,
  onMoveTo,
  onMoveToArea,
  onClosed,
  onNewGroup,
  onAddBefore,
  onAddAfter,
  onRename,
  onRemove,
  aiChat,
}: {
  label: string;
  /** Another package's entry: only adding beside it is open. */
  fixed: boolean;
  canUp: boolean;
  canDown: boolean;
  groups: Array<{ id: string; label: string; depth: number }>;
  /** The app's other areas (objectstack#46246); none in an app with one menu. */
  areas: readonly DesignModeArea[];
  /** Whether an item may be added beside it: not in another package's group. */
  canAdd: boolean;
  atTopLevel: boolean;
  onUp: () => void;
  onDown: () => void;
  onMoveTo: (groupId: string | null) => void;
  onMoveToArea: (areaId: string) => void;
  /** The menu has closed and is about to give the focus back to its trigger. */
  onClosed: (event: Event) => void;
  /** Name a new group for it (objectstack#43573). */
  onNewGroup: () => void;
  onAddBefore: () => void;
  onAddAfter: () => void;
  onRename: () => void;
  onRemove: () => void;
  /** The AI inquiry page entry's own actions (objectstack#37832); absent for every other entry. */
  aiChat?: { canBeHome: boolean; onEditCopy: () => void; onSetHome: () => void };
}) {
  const { t } = useObjectTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuAction
          showOnHover
          aria-label={t('designMode.menu.actions', { defaultValue: 'Actions for {{name}}', name: label })}
          data-testid="design-menu-actions"
        >
          <MoreVertical className="h-3.5 w-3.5" />
        </SidebarMenuAction>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" onCloseAutoFocus={onClosed}>
        {fixed && <ContributedNote />}
        <DropdownMenuItem disabled={fixed || !canUp} onSelect={onUp}>
          {t('designMode.menu.moveUp', { defaultValue: 'Move up' })}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={fixed || !canDown} onSelect={onDown}>
          {t('designMode.menu.moveDown', { defaultValue: 'Move down' })}
        </DropdownMenuItem>
        <DropdownMenuSub>
          {/* The shared sub-trigger draws a disabled entry as an enabled one; this one says it. */}
          <DropdownMenuSubTrigger disabled={fixed} className="data-[disabled]:pointer-events-none data-[disabled]:opacity-50">
            {t('designMode.menu.moveToGroup', { defaultValue: 'Move to group' })}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {!atTopLevel && (
              <DropdownMenuItem onSelect={() => onMoveTo(null)}>
                {t('designMode.menu.topLevel', { defaultValue: 'Top level' })}
              </DropdownMenuItem>
            )}
            {groups.map((g) => (
              <DropdownMenuItem key={g.id} onSelect={() => onMoveTo(g.id)} style={indent(g.depth)}>
                {g.label}
              </DropdownMenuItem>
            ))}
            {(groups.length > 0 || !atTopLevel) && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={onNewGroup} data-testid="design-menu-new-group-for">
              {`${t('appDesigner.newGroup', { defaultValue: 'New Group' })}…`}
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {areas.length > 0 && (
          <MoveToAreaSub fixed={fixed} areas={areas} onMoveToArea={onMoveToArea} />
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!canAdd} onSelect={onAddBefore}>
          {t('designMode.menu.addBefore', { defaultValue: 'Add an item before' })}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!canAdd} onSelect={onAddAfter}>
          {t('designMode.menu.addAfter', { defaultValue: 'Add an item after' })}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={fixed} onSelect={onRename}>
          {t('designMode.menu.rename', { defaultValue: 'Rename and icon' })}
        </DropdownMenuItem>
        {aiChat && (
          <>
            <DropdownMenuItem disabled={fixed} onSelect={aiChat.onEditCopy}>
              {t('designMode.menu.aiChatEdit', { defaultValue: 'Edit inquiry page' })}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={fixed || !aiChat.canBeHome} onSelect={aiChat.onSetHome}>
              {t('designMode.menu.setAsHome', { defaultValue: 'Set as home' })}
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={fixed} onSelect={onRemove} className="text-destructive focus:text-destructive">
          {t('designMode.menu.remove', { defaultValue: 'Remove from menu' })}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The metadata type each picked kind lists (a link and the AI inquiry page list nothing). */
const KIND_METADATA: Record<Exclude<MenuTargetKind, 'url' | 'aiChat'>, string> = {
  object: 'object',
  view: 'view',
  dashboard: 'dashboard',
  report: 'report',
  page: 'page',
};

const KIND_ICON: Record<MenuTargetKind, React.ComponentType<{ className?: string }>> = {
  object: Database,
  view: Table2,
  dashboard: LayoutDashboard,
  report: BarChart3,
  page: FileText,
  url: Link2,
  aiChat: Sparkles,
};

interface TargetRow {
  readonly kind: MenuTargetKind;
  readonly name: string;
  readonly label: string;
}

/**
 * The existing things of every kind, of the app's package and of its paired
 * customization package when there is one, by name. A failed read is an
 * empty list for that kind: the picker says there is nothing to add.
 */
function useTargetRows(packageId: string, language: string): { rows: TargetRow[]; loading: boolean } {
  const client = useMetadataClient();
  const [state, setState] = React.useState<{ rows: TargetRow[]; loading: boolean }>({ rows: [], loading: true });
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      let packages = packageId ? [packageId] : [];
      try {
        const pair = packageId ? listedCustomizationPairOf(await fetchListedPackageSummaries(), packageId) : null;
        if (pair) packages = [...packages, pair];
      } catch {
        /* the base's rows alone */
      }
      const rows: TargetRow[] = [];
      for (const kind of Object.keys(KIND_METADATA) as Array<keyof typeof KIND_METADATA>) {
        const seen = new Set<string>();
        for (const pkg of packages) {
          let listed: Array<Record<string, unknown>>;
          try {
            listed = ((await client.list(KIND_METADATA[kind], { packageId: pkg })) ?? []) as Array<Record<string, unknown>>;
          } catch {
            listed = [];
          }
          for (const row of listed) {
            const name = typeof row?.name === 'string' ? row.name : '';
            if (!name || seen.has(name)) continue;
            // A record page needs a record to open: no menu entry can pass one.
            if (kind === 'page' && row.type === 'record') continue;
            seen.add(name);
            const label = resolveI18nLabel(row.label as never, language) || name;
            rows.push({ kind, name, label });
          }
        }
      }
      if (!cancelled) setState({ rows, loading: false });
    })();
    return () => {
      cancelled = true;
    };
  }, [client, packageId, language]);
  return state;
}

function MenuItemPicker({
  packageId,
  inMenu,
  aiChatOffered: aiChatOpen,
  initialKind = null,
  onClose,
  onPick,
  onCreate,
  language,
}: {
  packageId: string;
  inMenu: ReadonlySet<string>;
  /** Whether 「AI inquiry」 is offered: the app has no AI inquiry page yet (objectstack#37832). */
  aiChatOffered: boolean;
  /** The kind the picker opens on (objectstack#36907); `null`: the list of kinds. */
  initialKind?: MenuTargetKind | null;
  onClose: () => void;
  onPick: (kind: MenuTargetKind, name: string, link?: { label: string; url: string }, params?: AiChatNavParams) => void;
  /** Create a new `kind` named `label`; `taken` is every name of that kind the picker lists. */
  onCreate: (kind: NewMenuItemKind, label: string, taken: readonly string[]) => Promise<boolean>;
  language: string;
}) {
  const { t } = useObjectTranslation();
  const { rows, loading } = useTargetRows(packageId, language);
  const [kind, setKind] = React.useState<MenuTargetKind | null>(initialKind);
  const [query, setQuery] = React.useState('');
  const [link, setLink] = React.useState({ label: '', url: '' });
  /** The kind being named for creation (objectstack#36364), `null` while picking. */
  const [naming, setNaming] = React.useState<NewMenuItemKind | null>(null);
  // Each key written whole, so the i18n call-site gate sees every one.
  const newTitles: Record<NewMenuItemKind, string> = {
    dashboard: t('designMode.menu.newDashboardTitle', { defaultValue: 'New dashboard' }),
  };
  if (naming !== null) {
    return (
      <NameDialog
        testId={`design-menu-new-${naming}`}
        title={newTitles[naming]}
        hint={t('designMode.menu.newItemSavesAll', {
          defaultValue: 'Creating it saves your other design changes too, then opens it for editing.',
        })}
        onCancel={onClose}
        onCreate={(label) =>
          onCreate(naming, label, rows.filter((row) => row.kind === naming).map((row) => row.name))
        }
      />
    );
  }
  // Each key written whole, so the i18n call-site gate sees every one.
  const newTexts: Record<NewMenuItemKind, string> = {
    dashboard: t('designMode.menu.newDashboard', { defaultValue: 'New dashboard…' }),
  };
  // Each key written whole, so the i18n call-site gate sees every one.
  const kindTexts: Record<MenuTargetKind, string> = {
    object: t('designMode.menu.kind.object', { defaultValue: 'Objects' }),
    view: t('designMode.menu.kind.view', { defaultValue: 'Views' }),
    dashboard: t('designMode.menu.kind.dashboard', { defaultValue: 'Dashboards' }),
    report: t('designMode.menu.kind.report', { defaultValue: 'Reports' }),
    page: t('designMode.menu.kind.page', { defaultValue: 'Pages' }),
    url: t('designMode.menu.kind.url', { defaultValue: 'Link' }),
    aiChat: t('designMode.menu.kind.aiChat', { defaultValue: 'AI inquiry' }),
  };
  const kindText = (k: MenuTargetKind) => kindTexts[k];
  const q = query.trim().toLowerCase();
  const offered = rows.filter(
    (row) =>
      !inMenu.has(targetKeyFor(row.kind, row.name)) &&
      (kind === null || row.kind === kind) &&
      (!q || row.label.toLowerCase().includes(q) || row.name.toLowerCase().includes(q)),
  );
  const title = t('designMode.menu.pickerTitle', { defaultValue: 'Add menu item' });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="design-menu-picker">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {kind !== 'url' && kind !== 'aiChat' && (
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('designMode.menu.search', { defaultValue: 'Search…' })}
              aria-label={t('designMode.menu.search', { defaultValue: 'Search…' })}
              className="ps-8"
              data-testid="design-menu-picker-search"
            />
          </div>
        )}
        {kind !== null && (
          <Button type="button" variant="ghost" size="sm" className="w-fit gap-1 px-1" onClick={() => setKind(null)}>
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
            {kindText(kind)}
          </Button>
        )}
        {kind === 'aiChat' ? (
          <AiChatCopyForm
            withName
            initial={aiChatFormOf(undefined)}
            submitText={t('designMode.menu.add', { defaultValue: 'Add' })}
            onSubmit={(name, params) => onPick('aiChat', name, undefined, params)}
          />
        ) : kind === 'url' ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (link.label.trim() && link.url.trim()) onPick('url', link.url.trim(), { label: link.label.trim(), url: link.url.trim() });
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="design-menu-link-label">{t('designMode.menu.linkLabel', { defaultValue: 'Label' })}</Label>
              <Input id="design-menu-link-label" value={link.label} onChange={(e) => setLink({ ...link, label: e.target.value })} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="design-menu-link-url">{t('designMode.menu.linkUrl', { defaultValue: 'URL' })}</Label>
              <Input id="design-menu-link-url" value={link.url} onChange={(e) => setLink({ ...link, url: e.target.value })} placeholder="https://" />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={!link.label.trim() || !link.url.trim()}>
                {t('designMode.menu.add', { defaultValue: 'Add' })}
              </Button>
            </DialogFooter>
          </form>
        ) : kind === null && !q ? (
          <ul className="flex flex-col" data-testid="design-menu-picker-kinds">
            {MENU_TARGET_KINDS.filter((k) => k !== 'aiChat' || aiChatOpen).map((k) => {
              const Icon = KIND_ICON[k];
              return (
                <li key={k}>
                  <button
                    type="button"
                    onClick={() => setKind(k)}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-start text-sm hover:bg-accent"
                  >
                    <Icon className="h-4 w-4 text-muted-foreground" />
                    <span className="flex-1">{kindText(k)}</span>
                    <ChevronRight className="h-4 w-4 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <ul className="flex max-h-72 flex-col overflow-y-auto" data-testid="design-menu-picker-rows">
            {kind !== null && isNewMenuItemKind(kind) && (
              <li>
                <button
                  type="button"
                  onClick={() => setNaming(kind)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-start text-sm font-medium text-primary hover:bg-accent"
                  data-testid={`design-menu-picker-new-${kind}`}
                >
                  <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="flex-1 truncate">{newTexts[kind]}</span>
                </button>
              </li>
            )}
            {loading ? (
              <li className="px-2 py-2 text-sm text-muted-foreground">{t('designMode.menu.loading', { defaultValue: 'Loading…' })}</li>
            ) : offered.length === 0 ? (
              <li className="px-2 py-2 text-sm text-muted-foreground">
                {t('designMode.menu.none', { defaultValue: 'Nothing to add here' })}
              </li>
            ) : (
              offered.map((row) => {
                const Icon = KIND_ICON[row.kind];
                return (
                  <li key={`${row.kind}:${row.name}`}>
                    <button
                      type="button"
                      onClick={() => onPick(row.kind, row.name)}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-start text-sm hover:bg-accent"
                    >
                      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="flex-1 truncate">{row.label}</span>
                      {kind === null && <span className="shrink-0 text-xs text-muted-foreground">{kindText(row.kind)}</span>}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The name step of 「New dashboard…」 (objectstack#36364) and of 「New group…」
 * (objectstack#43573): a name, and 「Create」 or 「Cancel」. 「Cancel」 (and
 * closing the dialog) writes nothing; 「Create」 waits on `onCreate`, and stays
 * open with the name when it fails.
 */
function NameDialog({
  testId,
  title,
  hint,
  onCancel,
  onCreate,
}: {
  testId: string;
  title: string;
  /** What 「Create」 does besides, said under the name. */
  hint?: string;
  onCancel: () => void;
  onCreate: (label: string) => unknown;
}) {
  const { t } = useObjectTranslation();
  const [label, setLabel] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const busyRef = React.useRef(false);
  const submit = async () => {
    const name = label.trim();
    if (!name || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await onCreate(name);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busyRef.current && onCancel()}>
      <DialogContent className="sm:max-w-sm" data-testid={testId}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="design-menu-new-name">{t('designMode.menu.name', { defaultValue: 'Name' })}</Label>
            <Input
              id="design-menu-new-name"
              autoFocus
              value={label}
              disabled={busy}
              onChange={(e) => setLabel(e.target.value)}
              aria-describedby={hint ? 'design-menu-new-hint' : undefined}
              data-testid="design-menu-new-name"
            />
            {hint && (
              <p id="design-menu-new-hint" className="text-xs text-muted-foreground">
                {hint}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel} disabled={busy} data-testid="design-menu-new-cancel">
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </Button>
            <Button type="submit" disabled={busy || !label.trim()} data-testid="design-menu-new-create">
              {busy
                ? t('designMode.menu.creating', { defaultValue: 'Creating…' })
                : t('designMode.menu.create', { defaultValue: 'Create' })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The name of the language `locale`, in the language `reader`; the tag itself where the runtime names none. */
function languageName(locale: string, reader: string): string {
  try {
    return new Intl.DisplayNames([reader, 'en'], { type: 'language' }).of(locale) ?? locale;
  } catch {
    return locale;
  }
}

function RenameDialog({
  testId = 'design-menu-rename',
  title,
  required = false,
  nameOfMenu,
  label,
  icon,
  translatedIn,
  language,
  onCloseAutoFocus,
  onClose,
  onDone,
}: {
  testId?: string;
  title?: string;
  /** The name may not be left empty. */
  required?: boolean;
  /** Ask first for the name of the menu there is, which becomes an area beside the one named here; the name offered. */
  nameOfMenu?: string;
  label: string;
  icon: string;
  /**
   * The language a new name is that language's translation in, the stored
   * name kept (objectstack#36504); `null` when it is the stored name.
   */
  translatedIn: string | null;
  /** The reader's language, the one the hint names a language in. */
  language: string;
  onCloseAutoFocus?: (event: Event) => void;
  onClose: () => void;
  onDone: (label: string, icon: string, nameOfMenu: string) => void;
}) {
  const { t } = useObjectTranslation();
  const [name, setName] = React.useState(label);
  const [iconName, setIconName] = React.useState(icon);
  const [menuName, setMenuName] = React.useState(nameOfMenu ?? '');
  const complete = !required || (name.trim() !== '' && (nameOfMenu === undefined || menuName.trim() !== ''));
  const preview = React.createElement(getIcon(iconName || undefined), { className: 'h-4 w-4' });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm" onCloseAutoFocus={onCloseAutoFocus} data-testid={testId}>
        <DialogHeader>
          <DialogTitle>{title ?? t('designMode.menu.rename', { defaultValue: 'Rename and icon' })}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (complete) onDone(name.trim(), iconName.trim(), menuName.trim());
          }}
        >
          {nameOfMenu !== undefined && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="design-area-name-of-menu">{t('designMode.menu.areaOfMenu', { defaultValue: 'Name for the current menu' })}</Label>
              <Input
                id="design-area-name-of-menu"
                aria-describedby="design-area-name-of-menu-hint"
                value={menuName}
                onChange={(e) => setMenuName(e.target.value)}
              />
              <p id="design-area-name-of-menu-hint" className="text-xs text-muted-foreground">
                {t('designMode.menu.areaOfMenuHint', { defaultValue: 'It becomes the first area and keeps all its items.' })}
              </p>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="design-menu-rename-label">
              {nameOfMenu === undefined
                ? t('designMode.menu.name', { defaultValue: 'Name' })
                : t('designMode.menu.newAreaName', { defaultValue: 'Name of the new area' })}
            </Label>
            <Input
              id="design-menu-rename-label"
              autoFocus
              aria-describedby={translatedIn ? 'design-menu-rename-label-hint' : undefined}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            {translatedIn && (
              <p id="design-menu-rename-label-hint" className="text-xs text-muted-foreground" data-testid="design-menu-rename-translation">
                {t('designMode.menu.renameTranslation', {
                  defaultValue: "The new name is shown in {{language}}. The app's other languages keep their names.",
                  language: languageName(translatedIn, language),
                })}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="design-menu-rename-icon">{t('designMode.menu.icon', { defaultValue: 'Icon' })}</Label>
            <div className="flex items-center gap-2">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border">
                {preview}
              </span>
              <Input id="design-menu-rename-icon" value={iconName} onChange={(e) => setIconName(e.target.value)} placeholder="briefcase" />
            </div>
            <p className="text-xs text-muted-foreground">
              {t('designMode.menu.iconHint', { defaultValue: 'A Lucide icon name, such as "briefcase".' })}
            </p>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={!complete}>{t('designMode.menu.done', { defaultValue: 'Done' })}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Asks where the entries of an area being deleted go: to another area, or off the menu. */
function DeleteAreaDialog({
  label,
  others,
  unseen,
  landing,
  onCloseAutoFocus,
  onClose,
  onDelete,
}: {
  label: string;
  others: readonly DesignModeArea[];
  /** It holds entries this admin is not shown, so they may not be taken off the menu. */
  unseen: boolean;
  /** One of its entries is a page the app opens on. */
  landing: boolean;
  onCloseAutoFocus: (event: Event) => void;
  onClose: () => void;
  onDelete: (target: string | null) => void;
}) {
  const { t } = useObjectTranslation();
  const [off, setOff] = React.useState(false);
  const [target, setTarget] = React.useState(others[0]?.id ?? '');
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" onCloseAutoFocus={onCloseAutoFocus} data-testid="design-area-delete">
        <DialogHeader>
          <DialogTitle>{t('designMode.menu.deleteAreaTitle', { defaultValue: 'Delete the area "{{name}}"?', name: label })}</DialogTitle>
          <DialogDescription>
            {t('designMode.menu.deleteAreaWhere', { defaultValue: 'Choose where its menu items go. What they open is not deleted.' })}
          </DialogDescription>
        </DialogHeader>
        <RadioGroup value={off ? 'off' : 'move'} onValueChange={(value) => setOff(value === 'off')} className="gap-3">
          <div className="flex items-center gap-2">
            <RadioGroupItem value="move" id="design-area-delete-move" />
            <Label htmlFor="design-area-delete-move" className="shrink-0">
              {t('designMode.menu.deleteAreaMove', { defaultValue: 'Move them to' })}
            </Label>
            <Select value={target} onValueChange={(value) => { setTarget(value); setOff(false); }}>
              <SelectTrigger
                className="h-8 min-w-0 flex-1"
                aria-label={t('designMode.menu.deleteAreaMove', { defaultValue: 'Move them to' })}
                data-testid="design-area-delete-target"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {others.map((area) => (
                  <SelectItem key={area.id} value={area.id}>
                    {area.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-start gap-2">
            <RadioGroupItem
              value="off"
              id="design-area-delete-off"
              disabled={unseen}
              aria-describedby={unseen ? 'design-area-delete-unseen' : undefined}
              className="mt-px"
            />
            <div className="flex flex-col gap-1">
              <Label htmlFor="design-area-delete-off" className={cn(unseen && 'opacity-50')}>
                {t('designMode.menu.deleteAreaOff', { defaultValue: 'Take them off the menu' })}
              </Label>
              {unseen && (
                <p id="design-area-delete-unseen" className="text-xs text-muted-foreground">
                  {t('designMode.menu.deleteAreaUnseen', {
                    defaultValue: 'Not possible: the area also holds menu items you may not open.',
                  })}
                </p>
              )}
            </div>
          </div>
        </RadioGroup>
        {off && landing && (
          <p className="text-xs text-muted-foreground" data-testid="design-area-delete-landing">
            {t('designMode.menu.deleteAreaLanding', {
              defaultValue: 'The app opens on one of these items. Without it, the app opens on another one.',
            })}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </Button>
          <Button type="button" variant="destructive" onClick={() => onDelete(off ? null : target)} data-testid="design-area-delete-confirm">
            {t('designMode.menu.deleteArea', { defaultValue: 'Delete area' })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


/**
 * The AI inquiry page's form (objectstack#37832): with `withName`, the menu
 * entry's name first; then the page's heading, subtitle, question-box hint and
 * suggested questions (one per line). A field left empty draws the page's
 * default. What `AiChatNavParamsSchema` refuses is said under its field, and
 * the form cannot be sent until it is mended (`aiChatParamsOf`).
 */
function AiChatCopyForm({
  withName = false,
  initial,
  submitText,
  onSubmit,
}: {
  withName?: boolean;
  initial: AiChatForm;
  submitText: string;
  onSubmit: (name: string, params: AiChatNavParams | undefined) => void;
}) {
  const { t } = useObjectTranslation();
  const [name, setName] = React.useState(() => (withName ? t('designMode.menu.aiChatName', { defaultValue: 'Ask AI' }) : ''));
  const [form, setForm] = React.useState<AiChatForm>(initial);
  const verdict = aiChatParamsOf(form);
  const issueText = (issue: AiChatFormIssue): string => {
    if (issue.code === 'too_big' && issue.maximum !== undefined) {
      return issue.origin === 'array'
        ? t('designMode.menu.aiChatTooMany', { defaultValue: 'At most {{max}} questions.', max: issue.maximum })
        : t('designMode.menu.aiChatTooLong', { defaultValue: 'At most {{max}} characters.', max: issue.maximum });
    }
    return issue.message;
  };
  const issuesOf = (field: keyof AiChatForm): string[] =>
    verdict.ok ? [] : [...new Set(verdict.issues.filter((issue) => issue.field === field).map(issueText))];
  const field = (key: keyof AiChatForm, label: string, multiline = false, hint?: string) => {
    const id = `design-menu-ai-chat-${key}`;
    const issues = issuesOf(key);
    const describedBy = [hint ? `${id}-hint` : '', issues.length > 0 ? `${id}-issue` : ''].filter(Boolean).join(' ') || undefined;
    const props = {
      id,
      value: form[key],
      'aria-invalid': issues.length > 0 || undefined,
      'aria-describedby': describedBy,
      'data-testid': id,
    };
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        {multiline ? (
          <Textarea {...props} rows={4} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
        ) : (
          <Input {...props} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
        )}
        {hint && (
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )}
        {issues.length > 0 && (
          <p id={`${id}-issue`} className="text-xs text-destructive" data-testid={`${id}-issue`}>
            {issues.join(' ')}
          </p>
        )}
      </div>
    );
  };
  const canSend = verdict.ok && (!withName || name.trim() !== '');
  return (
    <form
      className="flex flex-col gap-3"
      data-testid="design-menu-ai-chat-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (verdict.ok && canSend) onSubmit(name.trim(), verdict.params);
      }}
    >
      {withName && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="design-menu-ai-chat-name">{t('designMode.menu.name', { defaultValue: 'Name' })}</Label>
          <Input id="design-menu-ai-chat-name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {t('designMode.menu.aiChatDefaults', { defaultValue: "Leave a field empty to show the page's default." })}
      </p>
      {field('title', t('designMode.menu.aiChatTitle', { defaultValue: 'Heading' }))}
      {field('subtitle', t('designMode.menu.aiChatSubtitle', { defaultValue: 'Subtitle' }))}
      {field('placeholder', t('designMode.menu.aiChatPlaceholder', { defaultValue: 'Question box hint' }))}
      {field(
        'suggestions',
        t('designMode.menu.aiChatSuggestions', { defaultValue: 'Suggested questions' }),
        true,
        t('designMode.menu.aiChatSuggestionsHint', { defaultValue: 'One per line, at most 4.' }),
      )}
      <DialogFooter>
        <Button type="submit" disabled={!canSend} data-testid="design-menu-ai-chat-submit">
          {submitText}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The AI inquiry page's copy, edited again from its entry's 「⋮」 (objectstack#37832). */
function AiChatCopyDialog({
  params,
  onClose,
  onDone,
}: {
  params: unknown;
  onClose: () => void;
  onDone: (params: AiChatNavParams | undefined) => void;
}) {
  const { t } = useObjectTranslation();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="design-menu-ai-chat-edit">
        <DialogHeader>
          <DialogTitle>{t('designMode.menu.aiChatEdit', { defaultValue: 'Edit inquiry page' })}</DialogTitle>
        </DialogHeader>
        <AiChatCopyForm
          initial={aiChatFormOf(params)}
          submitText={t('designMode.menu.done', { defaultValue: 'Done' })}
          onSubmit={(_name, next) => onDone(next)}
        />
      </DialogContent>
    </Dialog>
  );
}
