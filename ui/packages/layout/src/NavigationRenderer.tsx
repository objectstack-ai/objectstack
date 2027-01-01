/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * @object-ui/layout - Navigation Renderer
 *
 * Renders a `NavigationItem[]` tree from AppSchema JSON into a Shadcn sidebar.
 * Supports every `NavigationItemType` — object, dashboard, page, report, url,
 * component, action, doc and group — plus separators, badges, visibility
 * expressions, and RBAC permission guards.
 *
 * Enhanced with:
 * - Search filtering across navigation tree
 * - Pin/favorite navigation items (pinned items in "Favorites" section)
 * - A host control on every entry in place of the pin action, and host rows
 *   in the Favorites section (objectui#12427)
 * - The pinned section in the user's order, rearranged by dragging a row
 *   (via @dnd-kit). The app's own menu is never reorderable here: its order
 *   is authored in Studio (objectui#12059).
 *
 * @module NavigationRenderer
 */

import React, { useState, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import {
  ChevronRight,
  FileText,
  Pin,
  PinOff,
  Star,
} from 'lucide-react';
import { getLazyIcon, NeutralIconTile, ObjectIconTile } from '@object-ui/components';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useDndContext,
  useSensor,
  useSensors,
  type DragCancelEvent,
  type DragEndEvent,
  type DraggableSyntheticListeners,
  type KeyboardSensorOptions,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  arrayMove,
  sortableKeyboardCoordinates,
  type SortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarMenuAction,
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  Badge,
  Separator,
  cn,
  useIsMobile,
  useOptionalSidebar,
} from '@object-ui/components';
import type { NavigationItem, NavigationEntryItem, KeyedI18nLabel } from '@object-ui/types';
import { isElementApiDataSourceShape } from '@object-ui/react';
import { classifyNavItemUrl, isServerPath } from '@object-ui/core';
import { NavTargetLink } from './NavTargetLink';
// Aliased on import, following PR #4169's convention (as `AppSchemaRenderer`
// does): this file has its OWN `resolveLabel` over the KEYED vocabulary, and
// the spec's resolver reads the INLINE locale map — neither accepts the other's
// shape.
import { AI_CHAT_COMPONENT_REF, resolveI18nLabel as resolveInlineI18nLabel } from '@objectstack/spec/browser-safe';
// Internal module, not re-exported by `index.ts` (objectui#11395). ⛔ Do not
// re-export `byNavOrder` from this file: `index.ts` re-exports it whole.
import { byNavOrder } from './navOrder';
import { navGroupOpenStorageKey, useRememberedGroupOpen } from './navGroupOpenMemory';

/**
 * The class this file's sidebar group labels carry so that, once the sidebar
 * collapses to icons, a hidden label takes no pointer events (objectui#12744).
 *
 * In the collapsed icon sidebar the `SidebarGroupLabel` primitive hides its
 * label with `opacity-0` and `-mt-8` and nothing else, so the invisible label
 * stays hit-testable: it lies over the lower half of the row just above its
 * group, and a click on that row's icon lands on the label instead. A
 * collapsible group's label is its disclosure button, so the click toggles the
 * group and the row does not navigate. The variant here is the primitive's own
 * hiding condition, so the label stops taking pointer events exactly while it
 * is hidden; in the expanded sidebar it is visible, and a collapsible group's
 * label still toggles its group. Keyboard focus is unaffected.
 *
 * The primitive is a Shadcn-synced file, never edited here (AGENTS.md #7), so
 * the fix rides on the `className` each call site passes, which `cn` merges
 * over the primitive's classes (it sets no `pointer-events` class).
 * Module-local on purpose: `index.ts` re-exports this file whole.
 */
const HIDDEN_ICON_LABEL_NO_POINTER =
  'group-data-[state=collapsed]:group-data-[collapsible=icon]:pointer-events-none';

/**
 * The classes this file's sidebar group labels carry so that, once the sidebar
 * collapses to icons, a hidden label is no keyboard focus stop and nothing a
 * screen reader announces (objectui#12795).
 *
 * The primitive draws the label at `opacity-0` there, which leaves it in the
 * tab order and in the accessibility tree. A collapsible group's label is its
 * disclosure button, so Tab from the row above it landed on an invisible
 * button and Enter toggled a group the user could not see. `invisible`
 * (`visibility: hidden`) takes the label out of both, under the primitive's
 * own hiding condition, so in the expanded sidebar every label is focusable
 * and toggles as before. Visibility would switch at once and cut the label's
 * fade-out short, so under the same condition `visibility` joins the
 * primitive's transition list: the label stays visible while it fades and is
 * hidden when the fade ends. On expand the variant no longer applies, so the
 * label is visible at once and fades in as before.
 *
 * Module-local for the same reason as the constant above. Every
 * `SidebarGroupLabel` call site carries this pair; a pin enumerates them.
 */
const HIDDEN_ICON_LABEL_NOT_FOCUSABLE =
  'group-data-[state=collapsed]:group-data-[collapsible=icon]:invisible ' +
  'group-data-[state=collapsed]:group-data-[collapsible=icon]:transition-[margin,opacity,visibility]';

/** A group heading's tap target and text size on a phone. */
const PHONE_HEADING = 'min-h-[44px] rounded-xl text-[15px]';

/**
 * The text of a first-level group heading (objectstack#46234): the primitive's
 * 12px, 15px on a phone, in the page's foreground colour at 68%, or at 95% when
 * the group holds the current page. Stronger, not bolder.
 * `text-sidebar-foreground` is a lighter colour: at 68% it falls under a
 * contrast of 4.5 on the light sidebar. The text starts within a pixel of the
 * rows' icons, which stand at 6px in the app menu and at 8px in Studio's.
 */
const groupHeadingText = ({ isMobile, holdsCurrent = false }: { isMobile: boolean; holdsCurrent?: boolean }) =>
  cn('ps-[7px]', isMobile && PHONE_HEADING, holdsCurrent ? 'text-foreground/95' : 'text-foreground/[0.68]');

/**
 * The space around a first-level group (objectstack#46234): two closed groups
 * stand 36px apart, and an open one keeps 16px between its last row and the next
 * heading. The collapsed icon rail keeps the primitive's own 8px.
 */
const groupHeadingSpace = (open: boolean) =>
  cn(open ? 'pt-1 pb-3' : 'py-1', 'group-data-[state=collapsed]:group-data-[collapsible=icon]:py-2');

/** The 4px between a heading and its first row, the same as between two rows; none in the icon rail. */
const HEADING_TO_ROWS = 'pt-1 group-data-[state=collapsed]:group-data-[collapsible=icon]:pt-0';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Callback to evaluate a visibility expression.
 * Return `true` if the item should be visible.
 * When not provided, all items default to visible.
 *
 * The parameter is the item's own `visible` type, so the spec's
 * `{ dialect, source }` envelope reaches the evaluator as authored
 * (objectui#13075).
 *
 * `entry` is the navigation entry whose `visible` this is (objectui#13029).
 * The item guard always passes it. An entry may declare the spec's API
 * `dataSource` (`{ provider: 'api', read: { url }, path? }`), whose selected
 * value its `visible` reads as `data`; reading that binding is the host's job,
 * so an evaluator that answers such an entry reads it through `entry`. The
 * default evaluator reads no binding, so it hides an entry that declares one:
 * a value nobody read is unknown, and an unknown navigation gate is closed.
 */
export type VisibilityEvaluator = (
  expression: NavigationItem['visible'],
  entry?: NavigationItem,
) => boolean;

/**
 * Callback to check whether the current user satisfies **all** of the
 * given permission strings.  Each string is opaque — the consumer decides
 * the format (e.g. `"object:action"` or a named role).
 * When not provided, all items default to permitted.
 */
export type PermissionChecker = (permissions: string[]) => boolean;

/**
 * Callback to check whether the runtime advertises the named capabilities.
 *
 * Used to gate navigation entries that target objects or services which
 * may not exist in every runtime (e.g. `sys_app` / `sys_package` only
 * live in the cloud control-plane). When `requiresObject` or
 * `requiresService` is set on a navigation item and the checker returns
 * `false`, the item is hidden — preventing the 404-when-clicked trap.
 *
 * When not provided, capability gates default to *pass* (i.e. always
 * shown) so navigation works in environments that haven't wired up a
 * runtime capability probe yet.
 */
export type CapabilityChecker = (kind: 'object' | 'service', name: string) => boolean;

/** What a `type: 'doc'` navigation entry opens: a book, a page, or that page in that book. */
export interface DocNavTarget {
  book?: string;
  doc?: string;
}

/**
 * Answers whether the signed-in member may read what a `type: 'doc'` entry
 * opens (objectui#10188). `false` hides the entry.
 *
 * The server is the enforcer (ADR-0046 §6.7): its app read already drops a
 * `doc` entry the caller may not read (objectstack#19790), and this checker is
 * the renderer's defence in depth behind it (that ruling's point 2). This layer
 * holds no audience rules, so the host answers from the member's own doc / book
 * reads and never re-derives an audience. Kept apart from
 * {@link CapabilityChecker} on purpose: that one asks whether the RUNTIME has a
 * target, this one whether the MEMBER may read it.
 *
 * When not provided, `doc` entries pass — the server's answer stands.
 */
export type DocTargetChecker = (target: DocNavTarget) => boolean;

/**
 * What an UNLABELLED navigation entry inherits its text from (objectui#9868).
 *
 * `@objectstack/spec` 17.5.0 made a nav entry's `label` optional with a
 * declared semantic: absent ⇒ the entry shows, at RENDER time, the CURRENT label
 * of what it opens — the view's label when it names a view and that view is
 * labelled, else the object's PLURAL label (its `pluralLabel`, else its
 * `label` — an object entry opens the object's list; objectstack#40629) / the
 * dashboard's / report's / page's label. Those are the targets the spec's
 * `label` describe names (view, object and dashboard by the September ruling;
 * report and page added by objectstack#39426's ruling); `resolveNavItemLabel`
 * walks them in that order and asks a {@link NavTargetLabelResolver} about
 * each one.
 *
 * `reportIndex` is the odd one: a `report` entry with no `reportName` opens the
 * app's report index, which no metadata record names, so the host answers its
 * own wording for that page (objectstack#27525).
 */
export type NavLabelTarget =
  | { kind: 'view'; objectName: string; viewName: string }
  | { kind: 'object'; objectName: string }
  | { kind: 'dashboard'; dashboardName: string }
  | { kind: 'report'; reportName: string }
  | { kind: 'page'; pageName: string }
  | { kind: 'reportIndex' };

/**
 * Answers the CURRENT display label of a nav target from the host's metadata —
 * for an `object` target the object schema's `pluralLabel`, else its `label`
 * (the name of the list the entry opens, objectstack#40629), the named view's
 * `label`, the dashboard's, report's or page's `label` — or `undefined` when
 * the target carries none (or is not loaded).
 *
 * This layer holds no metadata, so the host supplies it: the console shell
 * reads the metadata cache it already loads (`useNavTargetLabel` in
 * `@object-ui/app-shell`). Without it, an unlabelled entry falls through to
 * its target's machine name.
 *
 * ## Contract: a resolver's answers are fixed for its identity
 *
 * The rows are memoised (`sameRowAnswers`, objectstack#37575): a row keeps its
 * current resolver when a new one answers the same for it, and the comparison
 * asks BOTH resolvers when it runs. So one resolver must give the same answer
 * for a target every time it is asked, and a host whose metadata changes hands
 * the renderer a NEW resolver. A resolver that read live host state would
 * answer the landed value for the old identity too, the comparison would find
 * nothing changed, and the row would keep what it first drew
 * (objectstack#38835).
 *
 * What a resolver may keep: the answers it has given, for its own lifetime,
 * never across a metadata version. A renamed target shows its new name once
 * the host's metadata changes and a new resolver is made.
 */
export type NavTargetLabelResolver = (target: NavLabelTarget) => string | undefined;

/**
 * What a navigation entry that names no `icon` draws instead: the icon of the
 * object it opens. An `object` entry opens an object's list (a `viewName`
 * picks the list, not the object), so the object page's own icon is the one
 * that says which list the row leads to. Every other entry draws its kind's
 * icon ({@link NAV_KIND_ICON}) on the neutral tile.
 */
export type NavIconTarget = { kind: 'object'; objectName: string };

/**
 * Answers the icon name the target declares in the host's metadata (the object
 * schema's `icon`), or `undefined` when it declares none or is not loaded.
 * Its answers are fixed for its identity, and it may keep them for its own
 * lifetime only, under the same contract as {@link NavTargetLabelResolver}.
 * Without it an entry with no `icon` keeps the generic icon.
 */
export type NavTargetIconResolver = (target: NavIconTarget) => string | undefined;

/**
 * Answers the palette colour the target declares in the host's metadata (the
 * object schema's `color`, objectstack#35985), or `undefined` when it declares
 * none or is not loaded. Its answers are fixed for its identity, under the
 * same contract as {@link NavTargetLabelResolver}. An `object` entry is always drawn as an
 * {@link ObjectIconTile}; without this resolver, or without a colour, the tile
 * is the neutral gray.
 */
export type NavTargetColorResolver = (target: NavIconTarget) => string | undefined;

/**
 * The palette colour an entry that is not an object's is drawn on, by entry id
 * (objectstack#46560). The host's own word about entries it supplies itself:
 * the console's home menu, whose few fixed entries stand among object and app
 * tiles. An entry it does not name keeps the neutral tile. Keep one identity
 * across renders: the rows are memoised on it.
 */
export type NavEntryTileColors = Readonly<Record<string, string>>;

/**
 * The icon name a navigation entry draws: its own `icon` when it names one,
 * else, for an `object` entry, the icon its object declares
 * ({@link NavTargetIconResolver}), else `undefined`, which
 * {@link resolveIcon} draws as the generic icon. An authored `icon` always
 * wins.
 */
export function resolveNavItemIcon(
  item: NavigationItem,
  targetIcon?: NavTargetIconResolver,
): string | undefined {
  if (item.type === 'separator') return undefined;
  if (typeof item.icon === 'string' && item.icon.trim() !== '') return item.icon;
  if (item.type === 'object' && item.objectName && targetIcon) {
    const icon = targetIcon({ kind: 'object', objectName: item.objectName });
    if (typeof icon === 'string' && icon.trim() !== '') return icon;
  }
  return undefined;
}

/**
 * The icon a navigation entry that is not an object draws when it names none
 * (objectstack#36141): one glyph per kind, drawn on the neutral tile. An
 * `object` entry has no row here: it draws its object's icon, else the
 * generic one ({@link resolveIcon}). Groups and separators draw no icon.
 */
export const NAV_KIND_ICON: Readonly<Record<Exclude<NavigationItem['type'], 'object' | 'group' | 'separator'>, string>> = {
  dashboard: 'layout-dashboard',
  report: 'chart-column',
  page: 'file',
  url: 'external-link',
  component: 'layout-grid',
  doc: 'book-open',
  action: 'zap',
};

/**
 * The icon name the row of a non-object entry draws on its neutral tile: its
 * own `icon` when it names one ({@link resolveNavItemIcon}), else its kind's
 * ({@link NAV_KIND_ICON}). `undefined` for an `object` entry, a group and a
 * separator, whose icons are decided elsewhere.
 */
export function resolveNavKindIcon(item: NavigationItem): string | undefined {
  if (item.type === 'object' || item.type === 'group' || item.type === 'separator') return undefined;
  return resolveNavItemIcon(item) ?? NAV_KIND_ICON[item.type];
}

/**
 * What a host's per-entry control is told about the row it sits in
 * (objectui#12427, {@link NavigationRendererProps.renderItemAction}).
 */
export interface NavItemActionContext {
  /**
   * The row's href, as its link renders it ({@link resolveHref}). Absent for an
   * `action` entry, which runs something and navigates nowhere, and for an
   * entry whose target resolves to no address (`#`).
   */
  href?: string;
  /** `href` leaves the console: the row opens it in a new tab. */
  external: boolean;
  /** The text the row shows ({@link resolveNavItemLabel}). */
  label: string;
  /** The renderer's `basePath`. */
  basePath: string;
}

export interface NavigationRendererProps {
  /** Navigation items to render */
  items: NavigationItem[];

  /**
   * Base URL prefix prepended to generated hrefs.
   * @example "/apps/crm"
   */
  basePath?: string;

  /** Optional visibility evaluator for `visible` expressions */
  evaluateVisibility?: VisibilityEvaluator;

  /** Optional permission checker for `requiredPermissions` */
  checkPermission?: PermissionChecker;

  /** Optional runtime-capability checker for `requiresObject` / `requiresService` */
  checkCapability?: CapabilityChecker;

  /** Optional member-readability checker for `doc` entries — see {@link DocTargetChecker} */
  checkDocTarget?: DocTargetChecker;

  /**
   * Called when an `action`-type item is clicked.
   *
   * A shell that renders `action` items MUST supply this: the renderer has no
   * dispatcher of its own and never reads `item.actionDef` — unpacking
   * `actionName` / `params` and invoking the action is the host's job (see
   * `useNavActionDispatch` in `@objectstack/app-shell`). Omitting it does not
   * degrade to an inert button; action items are **not rendered at all**,
   * because a nav entry that looks clickable and silently does nothing is worse
   * than an absent one (framework#4509 — every shipped sidebar omitted this
   * prop, so `actionDef.actionName` reached no dispatcher and every such item
   * dead-clicked).
   */
  onAction?: (item: NavigationItem) => void;

  // --- P1.7 Navigation Enhancements ---

  /** Search query to filter navigation items by label */
  searchQuery?: string;

  /** Enable pin/favorite toggle on navigation items */
  enablePinning?: boolean;

  /**
   * Called when a navigation item is pinned or unpinned. The optional
   * `item` and `basePath` arguments are passed so consumers can synthesize
   * a portable favorite record (with a real label/href) instead of storing
   * only the raw nav id. Older consumers that ignore the extra args keep
   * working unchanged.
   */
  onPinToggle?: (
    itemId: string,
    pinned: boolean,
    item?: NavigationItem,
    basePath?: string,
  ) => void;

  /**
   * The host's control for one entry (objectui#12427), drawn on every leaf and
   * `action` row where the pin action sits, IN PLACE of it: a row this fills
   * draws no pin action, so the host's control owns pinning (the console's ⋯
   * menu offers Add to / Remove from favorites, through the same pin store).
   * The control is a `SidebarMenuAction` (or renders one), so it sits where the
   * pin action sat and follows the row's hover.
   *
   * Drawn whatever `enablePinning` says, which keeps deciding the Favorites
   * section alone: a host that wants no control on a screen (a phone) does not
   * pass this there. Omitted ⇒ the pin action under `enablePinning` +
   * `onPinToggle`, as before. Groups and separators get none.
   */
  renderItemAction?: (item: NavigationItem, context: NavItemActionContext) => React.ReactNode;

  /**
   * Rows the host appends to the Favorites section, after the pinned entries
   * (objectui#12427): favorites that are not navigation entries, such as a
   * record. Each row is a `SidebarMenuItem`; the renderer lists them in a
   * `SidebarMenu` of their own, outside the pinned entries' drag order. The
   * section renders when it has a pinned entry (under `enablePinning`) or one
   * of these rows; `null`, `false` and an empty array are no rows. Omitted ⇒
   * the section holds pinned entries only, as before.
   */
  extraFavorites?: React.ReactNode;

  /**
   * Whether the Favorites section is closed (objectstack#39948): its header
   * still shows, its rows do not. Read only with
   * {@link NavigationRendererProps.onFavoritesCollapsedChange}.
   */
  favoritesCollapsed?: boolean;

  /**
   * Makes the Favorites section's header a disclosure button
   * (objectstack#39948), with `aria-expanded` and a chevron: a click or Enter
   * calls this with the state the section is to take, and the host keeps it
   * (the console keeps one choice per person, in every app). Omitted ⇒ the
   * header is a plain label and the section is always open, as before.
   */
  onFavoritesCollapsedChange?: (collapsed: boolean) => void;

  /**
   * Where the Favorites section sits (objectstack#39946): `start`, above the
   * menu (the default), or `end`, after it — the console's workbench, whose
   * Favorites list every app's and follow its own short menu.
   */
  favoritesPlacement?: 'start' | 'end';

  /**
   * What the host draws right after the menu's own entries, above a Favorites
   * section placed at the `end` (objectstack#46560): the console's home lists
   * the person's apps there. Omitted, nothing is between the two.
   */
  afterEntries?: React.ReactNode;

  // RETIRED (objectui#12059): `enableReorder` / `onReorder`, drag-to-reorder of
  // the app's menu. A menu's order is authored in Studio and every user sees
  // that order (maintainer ruling on objectui#12059, reversing objectui#11626).
  // Personal ordering lives in the pinned section only — `pinnedOrder` /
  // `onPinnedReorder` below. Do not re-add a menu reorder here.

  /**
   * The ids of the pinned entries in the user's order (objectui#12059). The
   * pinned section draws its entries in this order; a pinned entry it does not
   * name follows, in menu order. Omitted ⇒ the pinned section follows the menu.
   */
  pinnedOrder?: string[];

  /**
   * Makes the pinned section reorderable (objectui#12059): a pinned row is
   * dragged by the row itself, with no grip at rest (`cursor: grab`, and an
   * insertion line while dragging), or from the keyboard with dnd-kit's
   * keyboard sensor (Space picks the focused row up, the arrow keys move it,
   * Space drops it, Escape cancels). Called on a drop with the ids of the rows
   * the section draws, in their new order. Only the pinned section reorders;
   * the menu itself never does.
   */
  onPinnedReorder?: (pinnedIds: string[]) => void;

  // RETIRED (objectui#11299): `resolveObjectLabel` / `resolveDashboardLabel` /
  // `resolveViewLabel`, the three convention resolvers of the retired
  // translate-if-equal-to-name rule. objectui#11201 (ruling B) stopped
  // consulting them; they were kept as inert no-ops and are gone now. A present
  // label renders as authored and an absent one inherits through
  // `resolveTargetLabel`, which is where a target's localized name comes from.
  // Do not re-add them.

  /**
   * The viewer's locale (a BCP-47 tag such as `zh-CN`), for a PRESENT label
   * written as an inline locale map (`{ en: 'Accounts', 'zh-CN': '客户' }`,
   * the spec's `I18nLabel`): the map renders this locale's entry, through the
   * spec's own `resolveI18nLabel`. When the map has no entry for this locale,
   * the fallback order is that resolver's and is not restated here
   * (objectui#11299).
   *
   * Injected, like `t`: this layer carries no i18n dependency, so the host that
   * knows the language passes it (the console passes its active UI language,
   * the same value its sidebar resolves area labels in). Omitted ⇒ the
   * resolver's documented no-locale default, `en`. A plain-string label and an
   * absent one are unaffected.
   */
  locale?: string;

  /**
   * Resolver for the text an entry with NO `label` inherits (objectui#9868):
   * the current label of its view / object / dashboard, read from the host's
   * metadata at render time. Consulted ONLY for an absent `label` — an authored
   * label is never replaced by the target's metadata label, not even one
   * spelled like the target's machine name (the ruling refused that sentinel).
   * See {@link NavTargetLabelResolver} and {@link resolveNavItemLabel}.
   */
  resolveTargetLabel?: NavTargetLabelResolver;

  /**
   * Resolver for the icon an `object` entry with NO `icon` draws: the icon its
   * object declares, read from the host's metadata at render time. Consulted
   * ONLY for an absent `icon`; an authored icon is never replaced. See
   * {@link NavTargetIconResolver} and {@link resolveNavItemIcon}.
   */
  resolveTargetIcon?: NavTargetIconResolver;

  /**
   * Resolver for the colour of the tile an `object` entry is drawn on: the
   * palette colour its object declares (objectstack#35985). The entry's own
   * `icon`, when it names one, is still the glyph; the colour is always the
   * object's, so one object looks the same in every menu. See
   * {@link NavTargetColorResolver}.
   */
  resolveTargetColor?: NavTargetColorResolver;
  /** {@link NavEntryTileColors} */
  entryTileColors?: NavEntryTileColors;

  // RETIRED (`9c60144b5`): `resolveGroupLabel` / `resolveItemLabel`, the two
  // id-keyed label resolvers. They were unreachable by construction: they sat
  // behind a text comparison of the label against the node's own `id`
  // (`Workspace` vs `grp_workspace`), which never matched. App-navigation
  // localization is owned solely by the server-side `/meta` boundary (rung 1
  // of `resolveNavItemLabel`'s order). Do not re-add them; a sidebar label that
  // needs translating is translated there.

  /**
   * Optional i18n translation function for resolving KEYED label objects
   * (`{ key, defaultValue }`, see {@link resolveLabel}). When provided, labels
   * are translated through i18next; otherwise falls back to `defaultValue`.
   * An inline locale map (`{ en, 'zh-CN' }`) is not keyed and never reaches
   * it — {@link resolveNavItemLabel} reads a map itself, in {@link locale}.
   */
  t?: (key: string, options?: any) => string;

  /**
   * Optional template-variable context for resolving `recordId` on
   * `object`-type nav items that target a specific record. The shell
   * passes the signed-in user id / active org id; authors write
   * `{current_user_id}` / `{current_org_id}` in `recordId`. An entry that
   * declares a `dataSource` writes `{data}` for the value it binds, which the
   * host hands over as `entryData` (objectstack#41604).
   *
   * When omitted (or a referenced variable is missing), affected items
   * fall back to opening the list view so the link is still functional. An
   * entry whose `{data}` has no value has no address at all, never the list.
   *
   * `currentUserId` also scopes the groups' remembered open state: a user's
   * own expand/collapse of a group is kept in the browser per user, per app
   * (`basePath`) and per group (objectstack#39054). With no `currentUserId`
   * nothing is remembered, and groups open by the route and their `expanded`.
   */
  templateContext?: NavTemplateContext;
  /**
   * The sentence of an entry that names a value which does not exist
   * ({@link ResolvedNavHref.unknownName}), for `name`. Such an entry is drawn
   * greyed and opens nothing: on a desktop the sentence is its tooltip and its
   * accessible description, on a phone it stands under the row. Absent, the
   * English sentence is used. A row is memoised on it: pass one function.
   */
  describeUnknownName?: (name: string) => React.ReactNode;
}

// ---------------------------------------------------------------------------
// Icon Helper
// ---------------------------------------------------------------------------

/**
 * Resolve a Lucide icon component by name string.
 * Delegates to the shared `getLazyIcon` utility (lucide-react `DynamicIcon`
 * under the hood) so each icon ships as a separate micro-chunk.
 */
export function resolveIcon(name?: string): React.ComponentType<any> {
  if (!name) return FileText as any;
  return getLazyIcon(name) as any;
}

// ---------------------------------------------------------------------------
// I18nLabel resolver
// ---------------------------------------------------------------------------

/**
 * Resolve a NavigationItem label to a plain string.
 *
 * Handles both plain strings and the KEYED i18n form
 * `{ key, defaultValue?, params? }` — named `KeyedI18nLabel` in
 * `@object-ui/types` since #4581, which is what this signature now states
 * instead of a third inline copy of the same object literal. When a `t`
 * function is provided the key is translated via i18next.
 *
 * "Keyed", not the spec's `I18nLabel`: that one is the INLINE LOCALE MAP
 * (`{ en: 'Owner' }`) resolved against a BCP-47 locale, and the two answer
 * wrongly for each other's input, silently (objectui#4167).
 */
export function resolveLabel(
  label: string | KeyedI18nLabel,
  t?: (key: string, options?: any) => string,
): string {
  if (typeof label === 'string') return label;
  if (t) {
    const result = t(label.key, { defaultValue: label.defaultValue, ...label.params });
    if (result && result !== label.key) return result;
  }
  return label.defaultValue || label.key;
}

/**
 * Resolve a navigation item's display text, in the spec's one order
 * (`@objectstack/spec` `BaseNavItemSchema.label`, objectstack#20849):
 *
 * 1. The id-keyed bundle entry `apps.APP.navigation.ID.label`. That rung runs
 *    UPSTREAM of this function, at the server-side `/meta` boundary:
 *    `translateApp` in `@objectstack/spec` (`src/system/i18n-resolver.ts`)
 *    rewrites a node's `label` by its `id` before the metadata reaches this
 *    renderer. App-navigation localization has that one owner — localize nav
 *    labels there, never here.
 * 2. A PRESENT label, as authored ({@link presentNavItemLabel}): an inline
 *    locale map reads the entry for `locale` (the viewer's), and a string
 *    renders verbatim.
 * 3. An ABSENT label inherits its target's CURRENT label (objectui#9868 —
 *    `@objectstack/spec` 17.5.0 made it optional, cloud#2021 letter-A ruling),
 *    resolved here at render time and never written back — see
 *    {@link inheritedNavItemLabel} for the ladder. That arm is keyed on
 *    ABSENCE alone, so an authored label is never swapped for the target's
 *    metadata label, however it is spelled.
 *
 * ⛔ Nothing here matches a label's text against a name (objectui#11201,
 * ruling B). A present label equal to its target's machine name (`account`)
 * renders `account` in every locale: text cannot tell a deliberate `account`
 * from a machine-written one, so translation is keyed on identity (rung 1) or
 * comes through inheritance (rung 3). The three convention resolvers that
 * the retired rule consulted, and the three arguments that carried them, are
 * gone (objectui#11299).
 *
 * EXPORTED since `969ba84f4`, for the same reason {@link resolveHref} is: a
 * second surface now renders the same `NavigationItem[]`. `nav:menu` is the
 * app's navigation tree as PAGE CONTENT (`app-shell/src/views/nav-menu-renderer.tsx`),
 * and it cannot mount `NavigationRenderer` itself — that renders through
 * `SidebarMenuButton`, whose `useSidebar()` throws outside the shell's
 * `SidebarProvider`. Re-deriving the label rules there would put one nav entry
 * under two names on two surfaces of one app, which is exactly the drift the
 * "single source of truth" note on `resolveHref` exists to prevent. Nothing
 * about the behaviour changed with the keyword.
 */
export function resolveNavItemLabel(
  item: NavigationItem,
  t?: (key: string, options?: any) => string,
  targetLabel?: NavTargetLabelResolver,
  locale?: string,
): string {
  // A separator carries no `label` (objectui#10867): there is nothing to name.
  if (item.type === 'separator') return '';
  // Absent ⇒ inherit (objectui#9868).
  if (item.label === undefined) return inheritedNavItemLabel(item, targetLabel);
  return presentNavItemLabel(item.label, t, locale);
}

/**
 * The text of a PRESENT navigation label, as authored (rung 2 of
 * {@link resolveNavItemLabel}'s order).
 *
 *  - A string renders verbatim.
 *  - An inline locale map — the spec's `I18nLabel`, `{ en, 'zh-CN' }` — reads
 *    through the spec's own `resolveI18nLabel` in `locale`, the viewer's locale
 *    the host injects (objectui#11299; this layer carries no i18n dependency,
 *    so it is handed the locale rather than reading one). The fallback order
 *    when the map has no entry for that locale is the resolver's own, never
 *    restated here; with no `locale` at all it is the resolver's documented
 *    no-locale default (`en`). A map with no text at all reads `''`: it is
 *    present, so it inherits nothing.
 *  - objectui's KEYED reference `{ key, defaultValue?, params? }` resolves
 *    through `t` ({@link resolveLabel}), as before. The two object shapes do
 *    not overlap: the spec's inline-locale key pattern excludes both `key` and
 *    `defaultValue`.
 */
function presentNavItemLabel(
  label: unknown,
  t: ((key: string, options?: any) => string) | undefined,
  locale: string | undefined,
): string {
  if (typeof label === 'string') return label;
  if (isKeyedLabel(label)) return resolveLabel(label, t);
  return resolveInlineI18nLabel(label as Parameters<typeof resolveInlineI18nLabel>[0], locale) ?? '';
}

/** objectui's keyed label reference, told apart from an inline locale map by the two member names a map can never carry. */
function isKeyedLabel(label: unknown): label is KeyedI18nLabel {
  return typeof label === 'object' && label !== null && ('key' in label || 'defaultValue' in label);
}

/**
 * The text of a navigation ENTRY whose `label` is absent (objectui#9868).
 *
 * The spec's declared default, walked in the spec's order and resolved on every
 * render (nothing is stored, so a rename shows on the next render):
 *
 *  - `object` naming a view → the VIEW's label, else the OBJECT's plural
 *    label, else the `viewName` it names;
 *  - `object` → the object's plural label (its `pluralLabel`, else its
 *    `label`: the entry opens the object's list, objectstack#40629), else
 *    `objectName`;
 *  - `dashboard` → the dashboard's label, else `dashboardName`;
 *  - `report` naming a report → the report's label, else `reportName`;
 *  - `page` → the page's label, else `pageName`.
 *
 * The labels come from `targetLabel` — the host's metadata; this layer holds
 * none. The final rung is the MACHINE-NAME backstop: an entry always shows text
 * (the spec's own rule: identity is the target, text is inherited), including
 * before the host's metadata has loaded and in a host that supplies no
 * resolver.
 *
 * The spec's describe names inheritance for those five targets (view, object
 * and dashboard by the September ruling; report and page by objectstack#39426's
 * ruling). Every other entry type shows its target's machine name — `url`,
 * `componentRef`, `actionDef.actionName`, a `doc` entry's `doc` else its
 * `book` — until the card that first meets one extends the describe under that
 * same ruling; and an entry with no target of its
 * own (a `group`), or with its target missing, shows its `id`, which the
 * validator requires of every entry. A `report` entry with no `reportName` is
 * the app's report index: it shows the host's `reportIndex` answer, else its
 * `id`.
 */
function inheritedNavItemLabel(
  item: Exclude<NavigationItem, { type: 'separator' }>,
  targetLabel: NavTargetLabelResolver | undefined,
): string {
  const ask = (target: NavLabelTarget): string | undefined => {
    const text = targetLabel?.(target);
    return typeof text === 'string' && text.trim() !== '' ? text : undefined;
  };
  switch (item.type) {
    case 'object':
      if (!item.objectName) break;
      if (item.viewName) {
        return (
          ask({ kind: 'view', objectName: item.objectName, viewName: item.viewName })
          ?? ask({ kind: 'object', objectName: item.objectName })
          ?? item.viewName
        );
      }
      return ask({ kind: 'object', objectName: item.objectName }) ?? item.objectName;
    case 'dashboard':
      if (!item.dashboardName) break;
      return ask({ kind: 'dashboard', dashboardName: item.dashboardName }) ?? item.dashboardName;
    case 'page':
      if (!item.pageName) break;
      return ask({ kind: 'page', pageName: item.pageName }) ?? item.pageName;
    case 'report':
      if (item.reportName) return ask({ kind: 'report', reportName: item.reportName }) ?? item.reportName;
      // No `reportName`: the app's report index (objectstack#27525).
      return ask({ kind: 'reportIndex' }) ?? item.id;
    case 'url':
      if (item.url) return item.url;
      break;
    case 'component':
      if (item.componentRef) return item.componentRef;
      break;
    case 'action':
      if (item.actionDef?.actionName) return item.actionDef.actionName;
      break;
    case 'doc':
      // The page it opens, else the book (objectui#11197).
      if (item.doc) return item.doc;
      if (item.book) return item.book;
      break;
    default:
      break;
  }
  return item.id;
}

// ---------------------------------------------------------------------------
// Default evaluators — the one definition; a wrapper passes `undefined` through
// ---------------------------------------------------------------------------

const defaultVisibility: VisibilityEvaluator = (expr, entry) => {
  // objectui#13029 — this default reads no API binding, so an entry that
  // declares one is hidden: its `visible` is about a value never read.
  if (entry && isElementApiDataSourceShape(entry.dataSource)) return false;
  if (expr === false || expr === 'false') return false;
  return true;
};

const defaultPermission: PermissionChecker = () => true;

const defaultCapability: CapabilityChecker = () => true;

// ---------------------------------------------------------------------------
// Derived area visibility (objectui#3311)
// ---------------------------------------------------------------------------

/** Guard callbacks for {@link hasVisibleNavigationItems}. */
export interface NavigationVisibilityOptions {
  /** Evaluator for item `visible` expressions. The default hides a literal `false` and an entry with an API `dataSource`. */
  evaluateVisibility?: VisibilityEvaluator;
  /** Checker for item `requiredPermissions`. Defaults to always-permitted. */
  checkPermission?: PermissionChecker;
  /** Checker for `requiresObject` / `requiresService`. Defaults to pass. */
  checkCapability?: CapabilityChecker;
  /** Checker for what a `doc` entry opens ({@link DocTargetChecker}). Defaults to pass. */
  checkDocTarget?: DocTargetChecker;
  /**
   * Whether the host wires an `onAction` dispatcher. Without one, `action`
   * items are not rendered at all (framework#4509 — a nav entry that looks
   * clickable and silently does nothing is worse than an absent one), so
   * they cannot carry an area's visibility either. Defaults to `false`,
   * matching a renderer with no `onAction` prop.
   */
  hasActionHandler?: boolean;
}

/**
 * The per-item guard sequence, in ONE place.
 *
 * `visible`, then `requiredPermissions`, then the `requiresObject` /
 * `requiresService` runtime-capability gates, then — for a `doc` entry — the
 * host's member-readability answer (objectui#10188). It answers only "does this NODE
 * itself survive" — whether a surviving `group` has anything inside it is
 * `hasVisibleNavigationItems`'s question, and whether an `action` item has a
 * dispatcher is the caller's.
 *
 * Extracted because the sequence had been written out three times — in
 * `NavigationItemRenderer`, in `hasVisibleNavigationItems`, and nowhere at all
 * in `collectPinnedItems`, which is how the Favorites section came to render an
 * entry out of a subtree the same guards had already removed (`73a3c89af`).
 * A gate that holds on one path into a subtree and not on another is the
 * authoring trap this predicate exists to prevent, so the three callers share
 * the statement rather than agreeing about it.
 *
 * What it does NOT ask: whether the member may read the object a `type:
 * 'object'` entry opens. This layer holds no permissions and none of its
 * callbacks answers that question ({@link CapabilityChecker} asks whether the
 * RUNTIME has the object), so a host that knows prunes such an entry from the
 * tree before handing it here, which reaches all three callers at once. The
 * console does (`withoutUnreadableObjectEntries` in `@object-ui/app-shell`,
 * objectui#12109).
 */
function passesNavItemGuards(
  item: NavigationItem,
  options: NavigationVisibilityOptions,
): boolean {
  const {
    evaluateVisibility = defaultVisibility,
    checkPermission = defaultPermission,
    checkCapability = defaultCapability,
    checkDocTarget,
  } = options;

  // The entry rides along so an evaluator can bind its API `dataSource` as
  // `data` (objectui#13029); the decision about that binding is the evaluator's.
  if (!evaluateVisibility(item.visible, item)) return false;
  if (item.requiredPermissions?.length && !checkPermission(item.requiredPermissions)) return false;
  const requiresObject = (item as { requiresObject?: string }).requiresObject;
  const requiresService = (item as { requiresService?: string }).requiresService;
  if (requiresObject && !checkCapability('object', requiresObject)) return false;
  if (requiresService && !checkCapability('service', requiresService)) return false;
  // objectui#10188 — defence in depth behind the server's app read, which
  // already drops a `doc` entry the caller may not read (objectstack#19790).
  if (item.type === 'doc' && checkDocTarget && !checkDocTarget({ book: item.book, doc: item.doc })) return false;
  return true;
}

/**
 * Whether a navigation tree contains at least one item that would actually
 * render under the given guards — the exact guards `NavigationItemRenderer`
 * applies per item: the `visible` expression, `requiredPermissions`, the
 * `requiresObject` / `requiresService` runtime-capability gates, and (for
 * `action` items) the presence of an action dispatcher.
 *
 * Non-content nodes never count: a `separator` is a visual divider, and a
 * `group` counts only through its children — a group whose children are all
 * gated away contributes nothing a user can navigate to.
 *
 * This is the predicate behind DERIVED area visibility (objectui#3311).
 * `@objectstack/spec` 17.0.0 retired the authorable area-level `visible` /
 * `requiredPermissions` (`AREA_VISIBLE_RETIRED` /
 * `AREA_REQUIRED_PERMISSIONS_RETIRED`): an area is a layout grouping, not an
 * access boundary. What replaces those keys is not a new key but this
 * derivation: an area is visible iff something inside it is. Because it is
 * computed from the same guards that decide what renders, it can never
 * disagree with the rendered navigation — and there is nothing for a
 * metadata author to get wrong. An area with no items at all derives the
 * same way (no visible item → hidden).
 */
export function hasVisibleNavigationItems(
  items: NavigationItem[],
  options: NavigationVisibilityOptions = {},
): boolean {
  return !visibleNavigationEntries(items, options).next().done;
}

/**
 * The entries a navigation tree draws, in the sidebar's reading order: each
 * level sorted by the sidebar's one comparator (`byNavOrder`), a group
 * replaced by its surviving children, separators left out. Each node asks
 * {@link hasVisibleNavigationItems} about itself alone, which is the sidebar's
 * own per-node answer, so a gated group takes its children with it and an
 * `action` entry counts only with a dispatcher (`hasActionHandler`).
 *
 * The walk behind every tab bar that lists "the first entries the sidebar
 * draws": `AppSchemaRenderer`'s bottom nav and the console's phone menu bar
 * (objectstack#34594). Sharing it keeps their first entries the sidebar's
 * first drawn rows; ⛔ do not write the sort or the walk out at a call site.
 */
export function drawnNavigationEntries(
  items: readonly NavigationItem[],
  options: NavigationVisibilityOptions = {},
): NavigationEntryItem[] {
  const out: NavigationEntryItem[] = [];
  for (const item of items.slice().sort(byNavOrder)) {
    if (!hasVisibleNavigationItems([item], options)) continue;
    if (item.type === 'separator') continue;
    if (item.type === 'group') {
      out.push(...drawnNavigationEntries(item.children ?? [], options));
      continue;
    }
    out.push(item);
  }
  return out;
}

/**
 * How many entries a navigation tree would actually render under the given
 * guards — the count a collapsed nested group shows beside its label
 * (objectstack#25876), so a closed group holding one entry no longer looks
 * like one holding ten.
 *
 * The very walk {@link hasVisibleNavigationItems} stops at the first hit of:
 * separators and groups are not entries, a group contributes its surviving
 * descendants, and an `action` counts only with a dispatcher. Sharing the walk
 * keeps the count equal to what opening the group reveals.
 */
function countVisibleNavigationItems(
  items: NavigationItem[],
  options: NavigationVisibilityOptions,
): number {
  const walk = visibleNavigationEntries(items, options);
  let count = 0;
  while (!walk.next().done) count += 1;
  return count;
}

/** Every entry of `items` that would render, depth-first — the walk behind the two functions above. */
function* visibleNavigationEntries(
  items: NavigationItem[],
  options: NavigationVisibilityOptions,
): Generator<NavigationItem, void, undefined> {
  const { hasActionHandler = false } = options;

  for (const item of items) {
    // The same guard statement NavigationItemRenderer runs, not a copy of it.
    if (!passesNavItemGuards(item, options)) continue;

    if (item.type === 'separator') continue;
    if (item.type === 'group') {
      yield* visibleNavigationEntries(item.children ?? [], options);
      continue;
    }
    if (item.type === 'action' && !hasActionHandler) continue;

    yield item;
  }
}

// ---------------------------------------------------------------------------
// Internal helper: resolve href from NavigationItem
// ---------------------------------------------------------------------------

/**
 * Lightweight template-variable context for nav items that target a
 * specific record / org. The shell injects the signed-in user id and
 * active org id; the schema author writes `{current_user_id}` /
 * `{current_org_id}` in `recordId` and the renderer substitutes.
 *
 * Kept intentionally small — anything beyond this should be a Page or
 * a `component`-type nav, not encoded in metadata strings.
 */
export interface NavTemplateContext {
  currentUserId?: string | null;
  currentOrgId?: string | null;
  /**
   * Active values for app-level context selectors (e.g. the Studio
   * package scope). Keyed by the selector's `id`; referenced in nav
   * items as `{<id>}` (e.g. `{active_package}`). Empty/absent values
   * are treated as "no scope" and dropped from the resolved URL.
   */
  contextValues?: Record<string, string | null | undefined>;
  /**
   * The ids of every context selector the entry's app DECLARES, with or
   * without a value (objectstack#47788). It is what tells a selector nobody
   * has set yet (the condition is dropped, as ever) from a name that does not
   * exist (`{today}`, a typo), which leaves the entry without an address. A
   * host that omits it cannot tell the two apart, and both are dropped.
   */
  contextSelectorIds?: readonly string[];
  /**
   * The value an entry's OWN API `dataSource` binds, which its `recordId`
   * reads as `{data}` (objectstack#41604). The read is the host's job, as it is
   * for the entry's `visible`; `undefined` while it has not answered, after it
   * failed, and for an entry that declares no binding.
   */
  entryData?: (item: NavigationItem) => unknown;
}

const TEMPLATE_VAR_RE = /\{(current_user_id|current_org_id|[a-z][a-z0-9_]*)\}/g;

/** Does an `object` entry name its record by the value its own `dataSource` binds? */
export function navRecordIdReadsData(item: NavigationItem): boolean {
  if (item.type !== 'object' || !isElementApiDataSourceShape(item.dataSource)) return false;
  return typeof item.recordId === 'string' && item.recordId.includes('{data}');
}

/**
 * A bound value as a record id: a non-empty string, or a finite number as its
 * text. Anything else (`null`, a list, a whole record) names no record.
 */
export function navRecordIdFromData(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() === '' ? null : value;
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : null;
}

/**
 * An `object` entry's `recordId` with its template variables substituted, or
 * `null` when one has no value. `{data}` is the entry's own bound value. An entry
 * that writes it with no `dataSource` is refused by the spec; one stored before
 * that rule has no value for it, as for any name nothing fills.
 */
function resolveNavRecordId(item: NavigationItem, raw: string, ctx: NavTemplateContext | undefined): string | null {
  if (!navRecordIdReadsData(item)) return applyNavTemplate(raw, ctx);
  const data = navRecordIdFromData(ctx?.entryData?.(item));
  return data === null ? null : applyNavTemplate(raw, { ...ctx, contextValues: { ...ctx?.contextValues, data } });
}

/**
 * The first `{name}` of `raw` that names nothing: not the user, not the
 * organization, not a selector the app declares (objectstack#47788).
 * `undefined` when there is none, and when the context does not say which
 * selectors are declared.
 */
function unknownNavName(raw: unknown, ctx: NavTemplateContext | undefined, own?: string): string | undefined {
  const declared = ctx?.contextSelectorIds;
  if (!declared || typeof raw !== 'string' || !raw.includes('{')) return undefined;
  for (const [, name] of raw.matchAll(TEMPLATE_VAR_RE)) {
    if (name === 'current_user_id' || name === 'current_org_id' || name === own) continue;
    if (!declared.includes(name)) return name;
  }
  return undefined;
}

/** The answer for an entry that names `name`, which does not exist: no address. */
function unknownNameHref(name: string): ResolvedNavHref {
  return { href: '#', external: false, unknownName: name };
}

function applyNavTemplate(
  raw: string,
  ctx: NavTemplateContext | undefined,
): string | null {
  if (!raw.includes('{')) return raw;
  let missing = false;
  const out = raw.replace(TEMPLATE_VAR_RE, (_, name: string) => {
    let v: string | null | undefined;
    if (name === 'current_user_id') v = ctx?.currentUserId;
    else if (name === 'current_org_id') v = ctx?.currentOrgId;
    else v = ctx?.contextValues?.[name];
    if (!v) {
      missing = true;
      return '';
    }
    return v;
  });
  return missing ? null : out;
}

/**
 * The wire encoding of the declared `runAction` nav slot — ONE definition,
 * sited with `resolveHref` because that is the only thing that writes it.
 *
 * `ObjectNavItemSchema.runAction` (objectstack#7253) declares WHICH action an
 * object nav entry opens on arrival (an address opens an action's dialog,
 * never runs it); the URL is how that declaration
 * survives the navigation, because the list surface mounts in a fresh render
 * tree with nothing but the location to read. Naming the param after the slot
 * is deliberate: the slot owns the name, so producer and consumer cannot drift.
 *
 * Before this constant existed, the name was a bare `'runAction'` literal
 * hand-written at both ends — a private convention no schema declared, so
 * `objectui validate` could not see it, `RESERVED_URL_PARAMS` did not list it,
 * and a page could have repurposed the name with nothing to catch the
 * collision. Import this; never re-spell it. `@object-ui/app-shell`'s
 * `urlParams` re-exports it into the reserved registry rather than restating
 * it, so there is still exactly one definition.
 */
export const NAV_RUN_ACTION_PARAM = 'runAction';

/**
 * Encode a declared `runAction` onto a LIST-surface href.
 *
 * Applied to the two list landings (`filters` slice and bare/named view) and
 * deliberately NOT to the record deep-link above it: the spec defines the slot
 * as opening "on arrival at the object's list surface", and a `recordId` entry
 * arrives at a record detail page, which has no list toolbar to answer to it.
 * Encoding it there would put an unanswerable param on the URL that the
 * consumer would then have to decide whether to strip — a one-shot intent spent
 * on a surface that never had the action. The installed `@objectstack/spec@17.0.0`
 * still ACCEPTS `runAction` + `recordId` together (measured — the parse-level
 * exclusivity the card describes is not in this pin), so this precedence is
 * load-bearing rather than merely defensive.
 *
 * An empty string is treated as absent: the spec's `z.string()` accepts `''`
 * (measured), and no action can be named it, so encoding it would produce a
 * param that arms nothing.
 */
function withRunAction(href: string, item: NavigationItem): string {
  const name = (item as { runAction?: unknown }).runAction;
  if (typeof name !== 'string' || name === '') return href;
  const sep = href.includes('?') ? '&' : '?';
  return `${href}${sep}${NAV_RUN_ACTION_PARAM}=${encodeURIComponent(name)}`;
}

/**
 * The docs-portal href of a `doc` entry (ADR-0046 §6, objectui#11197), under the
 * `basePath` the entry renders in — `/apps/<package id>` in an app, which is the
 * package-container docs tree `AppHeader`'s "This app's docs" entry opens, and
 * `''` on home navigation, which is the top-level `/docs` portal. It uses the
 * portal's own two route shapes, `/docs/:slug` and `/docs/:slug/:name`:
 *
 *  - `{ doc }` → `…/docs/<doc>`: the portal's flat-doc permalink, which
 *    redirects to the doc's canonical in-book URL — so it resolves for any
 *    installed doc, book or no book;
 *  - `{ book }` → `…/docs/<book>`: the book landing, which opens the book at
 *    its first readable page;
 *  - `{ book, doc }` → `…/docs/<book>/<doc>`: that page, in that book's
 *    context.
 *
 * `book` is the book's NAME (what the entry names and the CLI's docs lint
 * checks), and the link carries it as written. The portal addresses a book by
 * its `slug` (default: the name), and resolves a segment that is a book's NAME
 * rather than its slug to that book, redirecting to the canonical slug URL —
 * after the lookups that answer today, so a slug or an installed doc's name
 * keeps its meaning (`bookNamedBy` in the console's `book-nav.ts`,
 * objectui#11197). So both `book` shapes reach a book that authors a `slug`,
 * and a package's implicit book, keyed by its package id, as before. The
 * audience gate is the server's (`/meta/doc`, ADR-0046 §6.7): the entry carries
 * no gate of its own beyond the base keys every sibling has.
 *
 * `#` when the entry names no target — the validator refuses that entry, so this
 * is a host that never parsed, not a route.
 */
function resolveDocHref(book: string | undefined, doc: string | undefined, basePath: string): string {
  const segment = (name: string) => encodeURIComponent(name);
  if (book && doc) return `${basePath}/docs/${segment(book)}/${segment(doc)}`;
  if (doc) return `${basePath}/docs/${segment(doc)}`;
  if (book) return `${basePath}/docs/${segment(book)}`;
  return '#';
}

/**
 * Resolve a NavigationItem to an absolute href (relative to `basePath`).
 *
 * Single source of truth for nav → URL mapping across the shell. Other
 * surfaces that need to navigate to a nav item (command palette,
 * pinned rail, search results, recent items, etc.) MUST use this helper
 * instead of constructing URLs ad-hoc — otherwise features like
 * `recordId` / `recordMode` / `componentRef` will silently regress.
 */
export interface ResolvedNavHref {
  href: string;
  /** `href` leaves the console: the row opens it in a new tab. */
  external: boolean;
  /**
   * `href` is a rooted path the SERVER answers (`isServerPath` from
   * `@object-ui/core`: `/api/…`, `/_auth/…`, `/_account/…`), opened in the same
   * tab: the row draws a plain link, a full-page load, never a router `Link`,
   * which would resolve it inside the console and show 「页面不存在」
   * (objectstack#40204). Set only on a `url` entry that does not open in a new
   * tab; the same rule as a button's `url` action.
   *
   * The href is the authored path, with no `apiBase` prefix (the url action
   * adds one for a split SPA + backend host): a served console is mounted by
   * the server it talks to, so a rooted path is same-origin, and the console's
   * dev server proxies these prefixes to the backend. A nav entry never took
   * that prefix, before this card or after.
   */
  server?: true;
  /**
   * The name in the entry's `recordId`, `filters` or `params` that does not
   * exist (objectstack#47788); `href` is then `#`. Opening the address without
   * that condition would show every record, so the entry opens nothing: a menu
   * draws it greyed with the reason, a search or a landing leaves it out.
   * Found only where the context says which selectors the app declares
   * ({@link NavTemplateContext.contextSelectorIds}).
   */
  unknownName?: string;
}

export function resolveHref(
  item: NavigationItem,
  basePath: string,
  templateContext?: NavTemplateContext,
): ResolvedNavHref {
  switch (item.type) {
    case 'object': {
      const objectPath = `${basePath}/${item.objectName ?? ''}`;
      // `recordId` (optionally templated) takes precedence over `viewName`:
      // when set, jump straight to the record detail page instead of the
      // list view. Used by self-service nav entries like "My Profile"
      // (`recordId: '{current_user_id}'`).
      const rawRecordId = (item as any).recordId as string | undefined;
      if (rawRecordId) {
        // `{data}` is the entry's own where it declares a `dataSource`.
        const unknown = unknownNavName(rawRecordId, templateContext, navRecordIdReadsData(item) ? 'data' : undefined);
        if (unknown !== undefined) return unknownNameHref(unknown);
        const resolved = resolveNavRecordId(item, rawRecordId, templateContext);
        if (resolved) {
          const recordHref = `${objectPath}/record/${encodeURIComponent(resolved)}`;
          const mode = (item as any).recordMode as 'view' | 'edit' | undefined;
          return { href: mode === 'edit' ? `${recordHref}/edit` : recordHref, external: false };
        }
        // objectstack#41604 — a record its own read has not named (pending,
        // refused, or none selected) is no address: the entry stands for that
        // one record, so its object's list would be the wrong page to open and
        // the wrong page to mark.
        if (navRecordIdReadsData(item)) return { href: '#', external: false };
        // Template variable couldn't be resolved (e.g. logged-out
        // pre-render). Fall through to the list view so the link is
        // still well-formed rather than a dead `#`.
      }
      // `filters` (#2251) targets the parameterized bare data surface
      // (`/:objectName/data`) instead of a saved view: each entry becomes a
      // `filter[<field>]=<value>` search param. Values pass through the same
      // template substitution as `recordId`. One whose template has no value
      // yet is dropped so the link stays well-formed; one that names a value
      // which does not exist leaves the entry without an address. Precedence:
      // recordId → filters → viewName.
      const navFilters = (item as any).filters as Record<string, string> | undefined;
      if (navFilters && typeof navFilters === 'object' && !Array.isArray(navFilters)) {
        const usp = new URLSearchParams();
        for (const [field, raw] of Object.entries(navFilters)) {
          if (raw === undefined || raw === null || field === '') continue;
          const unknown = unknownNavName(raw, templateContext);
          if (unknown !== undefined) return unknownNameHref(unknown);
          const resolved = applyNavTemplate(String(raw), templateContext);
          if (resolved !== null) usp.set(`filter[${field}]`, resolved);
        }
        const qs = usp.toString();
        return {
          href: withRunAction(qs ? `${objectPath}/data?${qs}` : `${objectPath}/data`, item),
          external: false,
        };
      }
      return {
        href: withRunAction(
          item.viewName ? `${objectPath}/view/${item.viewName}` : objectPath,
          item,
        ),
        external: false,
      };
    }
    case 'dashboard':
      return { href: item.dashboardName ? `${basePath}/dashboard/${item.dashboardName}` : '#', external: false };
    case 'page': {
      if (!item.pageName) return { href: '#', external: false };
      // Forward `params` as querystring so the page can read them via
      // `useSearchParams()` (PageView already does this). String values
      // additionally pass through `applyNavTemplate` so nav entries can
      // refer to `{current_user_id}` / `{current_org_id}` — exactly like
      // the `recordId` substitution above for object-typed nav items.
      const pageParams = item.params;
      let url = `${basePath}/page/${item.pageName}`;
      if (pageParams && typeof pageParams === 'object') {
        const usp = new URLSearchParams();
        for (const [k, v] of Object.entries(pageParams)) {
          if (v === undefined || v === null) continue;
          if (typeof v === 'string') {
            const unknown = unknownNavName(v, templateContext);
            if (unknown !== undefined) return unknownNameHref(unknown);
            const resolved = applyNavTemplate(v, templateContext);
            if (resolved !== null) usp.set(k, resolved);
          } else {
            usp.set(k, JSON.stringify(v));
          }
        }
        const qs = usp.toString();
        if (qs) url += `?${qs}`;
      }
      return { href: url, external: false };
    }
    case 'report':
      // No `reportName` is the app's report index (objectstack#27525), the
      // `reports` route; a named report its own route.
      return { href: item.reportName ? `${basePath}/report/${item.reportName}` : `${basePath}/reports`, external: false };
    case 'url': {
      // An app navigation address opens only http, https, mailto or an in-app
      // path (`classifyNavItemUrl`, the spec's `UrlNavItemSchema.url` rule).
      // Any other stored value resolves to no link, in every opener.
      if (classifyNavItemUrl(item.url) === null) return { href: '#', external: false };
      const external = item.target === '_blank';
      // A server path in the same tab is a full-page load, by the url action's
      // own rule (objectstack#40204).
      if (!external && isServerPath(item.url)) return { href: item.url as string, external, server: true };
      return { href: item.url as string, external };
    }
    case 'component': {
      // Phase 3b: `componentRef` is colon-joined (e.g. `metadata:resource`).
      // We map it to `/component/<ns>/<name>` so URLs stay clean and
      // React Router can pull the segments via :ns/:name params.
      // Any `params` on the nav item are serialised as querystring so
      // the same component can be reused across many nav entries with
      // different inputs (e.g. `params: { type: 'object' }` vs
      // `params: { type: 'field' }`).
      const ref = item.componentRef;
      if (!ref) return { href: '#', external: false };
      const segs = ref.split(':').filter(Boolean);
      if (segs.length === 0) return { href: '#', external: false };
      const navParams = item.params;
      // Special-case metadata refs: route to nested REST-style /metadata paths.
      //   metadata:directory                  → /metadata
      //   metadata:resource (+ params.type)   → /metadata/:type
      //   metadata:resource (+ type + name)   → /metadata/:type/:name
      if (segs[0] === 'metadata') {
        const kind = segs[1];
        const type = navParams && typeof navParams.type === 'string' ? navParams.type : undefined;
        const name = navParams && typeof navParams.name === 'string' ? navParams.name : undefined;
        // Forward any extra params (e.g. `package: '{active_package}'`) as
        // querystring so an app-level context selector transparently scopes
        // every metadata surface. `type`/`name` are encoded in the path, so
        // they're excluded here. Template vars without a value (no active
        // scope) are dropped, leaving a clean unscoped URL.
        let metaQs = '';
        if (navParams && typeof navParams === 'object') {
          const usp = new URLSearchParams();
          for (const [k, v] of Object.entries(navParams)) {
            if (k === 'type' || k === 'name') continue;
            if (v === undefined || v === null) continue;
            if (typeof v === 'string') {
              const unknown = unknownNavName(v, templateContext);
              if (unknown !== undefined) return unknownNameHref(unknown);
              const resolved = applyNavTemplate(v, templateContext);
              if (resolved) usp.set(k, resolved);
            } else {
              usp.set(k, JSON.stringify(v));
            }
          }
          const qs = usp.toString();
          if (qs) metaQs = `?${qs}`;
        }
        if (kind === 'directory' || !kind) {
          return { href: `${basePath}/metadata${metaQs}`, external: false };
        }
        if (kind === 'resource' && type) {
          const tail = name
            ? `/${encodeURIComponent(type)}/${encodeURIComponent(name)}`
            : `/${encodeURIComponent(type)}`;
          return { href: `${basePath}/metadata${tail}${metaQs}`, external: false };
        }
        return { href: `${basePath}/metadata${metaQs}`, external: false };
      }
      let url = `${basePath}/component/${segs.join('/')}`;
      // `ai:chat` (the AI inquiry home page): its params are page copy and a
      // suggestion list (`AiChatNavParamsSchema`), read by the page off the
      // navigation entry itself — never serialised into the URL.
      if (ref === AI_CHAT_COMPONENT_REF) return { href: url, external: false };
      if (navParams && typeof navParams === 'object') {
        const usp = new URLSearchParams();
        for (const [k, v] of Object.entries(navParams)) {
          if (v === undefined || v === null) continue;
          usp.set(k, typeof v === 'string' ? v : JSON.stringify(v));
        }
        const qs = usp.toString();
        if (qs) url += `?${qs}`;
      }
      return { href: url, external: false };
    }
    case 'doc':
      return { href: resolveDocHref(item.book, item.doc, basePath), external: false };
    default:
      return { href: '#', external: false };
  }
}

// ---------------------------------------------------------------------------
// Active-state matching — the inverse of resolveHref (#2272)
// ---------------------------------------------------------------------------

/**
 * Match-specificity ranks. The whole tree elects EXACTLY ONE active item:
 * every leaf gets a score against the current location and the highest
 * score wins (ties break to tree order). This replaces the old per-item
 * `computeIsActive` prefix heuristics, whose independent per-item decisions
 * needed a special case for every "two rows light up at once" report and
 * could not see search params at all (a `filters` item's href carries
 * `?filter[...]`, so exact-pathname matching never fired — the item never
 * highlighted while its bare-object sibling wrongly claimed `/data`).
 *
 * Ranking, most→least specific:
 *   record deep-link > filters slice > named view > exact non-object href
 *   with its query > exact non-object href ≈ exact bare object > object
 *   sub-route (weak claim) > exact non-object path without its query >
 *   boundary prefix.
 *
 * A bare object item weak-claims ALL of its object's sub-routes (`/record`,
 * `/new`, `/view/*`, `/data`) so the user keeps orientation even when no
 * more-specific sibling is registered; when one is, its higher rank wins.
 */
const MATCH_RECORD = 50;
const MATCH_FILTERS = 40;
const MATCH_VIEW = 30;
const MATCH_EXACT_QUERY = 26;
const MATCH_EXACT = 25;
const MATCH_OBJECT_SUBROUTE = 10;
const MATCH_OTHER_QUERY = 7;
const MATCH_PREFIX = 5;

/** Collect `filter[<field>]=<value>` search params into a map. */
function parseFilterParams(search: string): Map<string, string> {
  const out = new Map<string, string>();
  new URLSearchParams(search).forEach((value, key) => {
    const m = /^filter\[(.+)\]$/.exec(key);
    if (m && m[1] && value !== '') out.set(m[1], value);
  });
  return out;
}

/**
 * Canonical view ids are qualified (`<object>.<key>`, see MetadataProvider)
 * while nav items usually carry the short key — compare both in short form.
 */
function stripViewQualifier(objectName: string, view: string): string {
  return view.startsWith(`${objectName}.`) ? view.slice(objectName.length + 1) : view;
}

function itemMatchScore(
  item: NavigationItem,
  pathname: string,
  search: URLSearchParams,
  filterParams: Map<string, string>,
  basePath: string,
  ctx: NavTemplateContext | undefined,
): number {
  const { href, external } = resolveHref(item, basePath, ctx);
  if (external || href === '#') return 0;

  if (item.type === 'object' && item.objectName) {
    const objectPath = `${basePath}/${item.objectName}`;
    if (pathname !== objectPath && !pathname.startsWith(`${objectPath}/`)) return 0;
    const segs = pathname === objectPath ? [] : pathname.slice(objectPath.length + 1).split('/');

    // Record deep-link — exact record only. An unresolved template
    // (logged-out pre-render) falls through to the list-style checks,
    // mirroring resolveHref's fallback.
    const rawRecordId = (item as any).recordId as string | undefined;
    if (rawRecordId) {
      const resolved = resolveNavRecordId(item, rawRecordId, ctx);
      if (resolved) {
        return segs[0] === 'record' && decodeURIComponent(segs[1] ?? '') === resolved
          ? MATCH_RECORD
          : 0;
      }
    }

    // Filters slice — active only on `/data` with the SAME filter param
    // set (template-resolved, order-insensitive).
    const navFilters = (item as any).filters as Record<string, string> | undefined;
    if (navFilters && typeof navFilters === 'object' && !Array.isArray(navFilters)) {
      if (segs[0] !== 'data') return 0;
      const want = new Map<string, string>();
      for (const [field, raw] of Object.entries(navFilters)) {
        if (raw === undefined || raw === null || field === '') continue;
        const resolved = applyNavTemplate(String(raw), ctx);
        if (resolved !== null) want.set(field, resolved);
      }
      if (want.size !== filterParams.size) return 0;
      for (const [field, value] of want) {
        if (filterParams.get(field) !== value) return 0;
      }
      return MATCH_FILTERS;
    }

    if (item.viewName) {
      if (segs[0] !== 'view' || !segs[1]) return 0;
      const got = stripViewQualifier(item.objectName, decodeURIComponent(segs[1]));
      const want = stripViewQualifier(item.objectName, item.viewName);
      return got === want ? MATCH_VIEW : 0;
    }

    return segs.length === 0 ? MATCH_EXACT : MATCH_OBJECT_SUBROUTE;
  }

  // Non-object types match against their canonical href. When it carries a
  // query, the entry whose query the page carries wins (objectstack#46233). One
  // whose query the page lacks still claims its path when nothing else does:
  // a page may drop or change a param, as Setup's Positions does with `scope`.
  const [hrefPath, hrefQuery] = href.split('?');
  if (pathname === hrefPath) {
    const want = [...new URLSearchParams((hrefQuery ?? '').split('#')[0])];
    if (want.length === 0) return MATCH_EXACT;
    return want.every(([key, value]) => search.getAll(key).includes(value)) ? MATCH_EXACT_QUERY : MATCH_OTHER_QUERY;
  }

  // Directory/index components (e.g. `metadata:directory`) link to a parent
  // route that also hosts more-specific child items (`metadata:resource`
  // pointing at `/metadata/:type`) — the index never claims sub-routes.
  const ref = (item as any).componentRef as string | undefined;
  if (ref && ref.split(':')[1] === 'directory') return 0;

  // The app's own root is the address above every page of the app, so an entry
  // that opens it is marked there alone (objectstack#46233).
  if (hrefPath === basePath) return 0;

  return pathname.startsWith(`${hrefPath}/`) ? MATCH_PREFIX : 0;
}

/**
 * Resolve the SINGLE active navigation item for the current location — the
 * inverse of {@link resolveHref}. Surfaces that need "which menu am I in"
 * (sidebar highlight, breadcrumbs, recents, designer deep-links) MUST use
 * this instead of comparing URL strings ad-hoc; the two functions are
 * round-trip tested together.
 *
 * A menu passes the `guards` it draws its rows with, so the entry is elected
 * among the ones this person sees (objectstack#46258): of two entries of one
 * page, a hidden one listed first would win the tie and mark nothing. Without
 * `guards` every entry counts.
 */
export function resolveActiveNavItem(
  items: NavigationItem[],
  pathname: string,
  search: string,
  basePath: string,
  templateContext?: NavTemplateContext,
  guards?: NavigationVisibilityOptions,
): NavigationItem | null {
  const searchParams = new URLSearchParams(search);
  const filterParams = parseFilterParams(search);
  let best: NavigationItem | null = null;
  let bestScore = 0;
  const visit = (nodes: NavigationItem[] | undefined) => {
    if (!nodes) return;
    for (const node of nodes) {
      if (guards && !passesNavItemGuards(node, guards)) continue;
      if (node.type === 'group') {
        visit(node.children);
        continue;
      }
      const score = itemMatchScore(node, pathname, searchParams, filterParams, basePath, templateContext);
      if (score > bestScore) {
        best = node;
        bestScore = score;
      }
    }
  };
  visit(items);
  return best;
}

/**
 * The elected active item id, provided once at the tree root by
 * {@link NavigationRenderer} — per-item active state is a plain id
 * comparison, so at most one row can ever highlight.
 */
const ActiveNavIdContext = React.createContext<string | null>(null);

/**
 * Whether the rows draw at phone size (44 px rows, larger text and icons),
 * provided once at the tree root by {@link NavMobileSource} (objectstack#29141).
 */
const NavIsMobileContext = React.createContext<boolean>(false);

/**
 * Whether the desktop sidebar is collapsed to its icon rail, provided at the
 * tree root by {@link NavMobileSource} (objectstack#32156). In the rail a
 * group's label is hidden and its entries are the rail's icons, so a group
 * draws its entries there whether it is open or not: a closed group's entries
 * would otherwise be in no rail icon at all. The group's own open state is
 * left as it is, so the expanded sidebar shows it as the reader left it. Only
 * the groups read it, so a toggle re-renders the groups, not every row.
 */
const NavIconRailContext = React.createContext<boolean>(false);

/**
 * The phone-size answer the rows read, decided once for the whole tree.
 *
 * Inside a sidebar provider it is the provider's own `isMobile`, which settled
 * when the shell mounted. Each row used to ask `useIsMobile()` itself, and that
 * hook answers `false` on its first render and corrects itself in an effect:
 * every time the phone drawer opened, its whole tree mounted at desktop size,
 * then each row's effect read the viewport and set state, and the tree rendered
 * and restyled a second time. On the showcase (54 rows) that second pass was
 * about a third of the open at 4x CPU.
 *
 * With no sidebar provider the tree keeps the viewport answer it had, asked
 * once here for every row. The provider's value does not change when the
 * sidebar opens or closes, so the rows below do not re-render on a toggle:
 * `children` is the element the root rendered, and the provided value is the
 * same boolean. The icon-rail answer it also provides does change on a
 * toggle, and only the groups read it ({@link NavIconRailContext}).
 */
function NavMobileSource({ children }: { children: React.ReactNode }) {
  const sidebar = useOptionalSidebar();
  if (sidebar) {
    return (
      <NavIsMobileContext.Provider value={sidebar.isMobile}>
        <NavIconRailContext.Provider value={!sidebar.isMobile && sidebar.state === 'collapsed'}>
          {children}
        </NavIconRailContext.Provider>
      </NavIsMobileContext.Provider>
    );
  }
  return <ViewportMobileSource>{children}</ViewportMobileSource>;
}

function ViewportMobileSource({ children }: { children: React.ReactNode }) {
  const isMobile = useIsMobile();
  return <NavIsMobileContext.Provider value={isMobile}>{children}</NavIsMobileContext.Provider>;
}

/**
 * Whether a group is open on first view (objectui#13336):
 *
 * 1. A group that holds the current route opens, whatever it declares — a
 *    closed group would hide the active item and the user would lose
 *    orientation.
 * 2. Otherwise the author's declaration decides. `expanded` is the spec field
 *    name; `defaultOpen` is the legacy objectui field name. Either one, when
 *    set, is honoured as written.
 * 3. A group that declares neither opens. Its length does not decide:
 *    collapsing an undeclared group because it is long hid entries the
 *    navigation never asked to hide, so a group is closed on first view only
 *    when it says `expanded: false` (or `defaultOpen: false`).
 *
 * A group row and the phone drawer's first-frame budget (below) both read it.
 */
function groupOpensOnFirstView(item: NavigationItem, activeNavId: string | null): boolean {
  if (groupHoldsActiveItem(item, activeNavId)) return true;
  if (typeof item.expanded === 'boolean') return item.expanded;
  if (typeof item.defaultOpen === 'boolean') return item.defaultOpen;
  return true;
}

/** Whether a group holds the active entry, at any depth (rule 1 above). */
function groupHoldsActiveItem(item: NavigationItem, activeNavId: string | null): boolean {
  if (item.type !== 'group' || !activeNavId) return false;
  const visit = (nodes: NavigationItem[] | undefined): boolean =>
    !!nodes?.some((node) => node.id === activeNavId || (node.type === 'group' && visit(node.children)));
  return visit(item.children);
}

/** The height of one phone drawer row, `min-h-[44px]` on the rows below. */
const PHONE_ROW_PX = 44;

/**
 * How many rows the phone drawer draws in the frame it opens with: as many as
 * fit the window, and a few more (objectstack#29141). The rest of a long menu
 * lies below the fold, so it renders right after that frame instead of in it.
 */
function phoneFirstFrameRows(): number {
  const height = typeof window === 'undefined' ? 0 : window.innerHeight;
  return Math.ceil(height / PHONE_ROW_PX) + 4;
}

/**
 * The rows `item` draws on first view: one for an entry or a separator; for a
 * group, its label and, when it opens, its children's rows. Nothing for an
 * entry or a group the guards hide, under the very statements the rows run.
 */
function firstViewRowCount(
  item: NavigationItem,
  guards: NavigationVisibilityOptions,
  activeNavId: string | null,
): number {
  if (!passesNavItemGuards(item, guards)) return 0;
  if (item.type === 'action' && !guards.hasActionHandler) return 0;
  if (item.type !== 'group') return 1;
  const children = item.children ?? [];
  if (!hasVisibleNavigationItems(children, guards)) return 0;
  if (!groupOpensOnFirstView(item, activeNavId)) return 1;
  return children.reduce((rows, child) => rows + firstViewRowCount(child, guards, activeNavId), 1);
}

/**
 * How many of `sections` the phone drawer's first frame draws: the sections,
 * in order, until their rows fill {@link phoneFirstFrameRows}.
 */
function firstFrameSectionCount(sectionRows: number[], rowsAbove: number): number {
  const budget = phoneFirstFrameRows();
  let rows = rowsAbove;
  for (let i = 0; i < sectionRows.length; i += 1) {
    if (rows >= budget) return i;
    rows += sectionRows[i];
  }
  return sectionRows.length;
}

/**
 * Draws `children` (the tree's sections, or a flat menu's rows) whole, except
 * when a phone drawer opens on a menu longer than the window: then the first
 * `firstFrame()` of them draw in the frame the drawer opens with, and the rest
 * join in a transition right after it (objectstack#29141). Those are below the
 * fold, and the drawer slides in over several frames, so what the drawer shows
 * is unchanged; the opening frame just stops paying for rows nobody sees yet.
 *
 * The rows already drawn are not drawn again when the rest join: they are the
 * same elements, under the same keys. Desktop and every later update draw the
 * whole tree at once.
 */
function PhoneFirstFrame({
  firstFrame,
  children,
}: {
  /** How many of `children` the first frame draws; asked only on a phone, once. */
  firstFrame: () => number;
  children: React.ReactNode[];
}) {
  const isMobile = React.useContext(NavIsMobileContext);
  // Once whole, always whole: a menu that grows later draws its new rows at once.
  const [drawn, setDrawn] = useState(() => {
    const first = isMobile ? firstFrame() : Number.POSITIVE_INFINITY;
    return first >= children.length ? Number.POSITIVE_INFINITY : first;
  });
  const whole = drawn === Number.POSITIVE_INFINITY;
  React.useEffect(() => {
    if (!whole) React.startTransition(() => setDrawn(Number.POSITIVE_INFINITY));
  }, [whole]);
  return <>{whole ? children : children.slice(0, drawn)}</>;
}

// ---------------------------------------------------------------------------
// Search filter helper
// ---------------------------------------------------------------------------

/**
 * Recursively filter navigation items by search query (case-insensitive label match).
 * Groups are kept if any child matches, with non-matching children pruned.
 *
 * Matches the text the row SHOWS: `labelOf` defaults to
 * {@link resolveNavItemLabel} with no resolvers, and `NavigationRenderer` passes
 * its own resolvers and locale so an unlabelled entry is found by the label it
 * inherits (objectui#9868), not by a `label` it does not have, and a map-valued
 * one by its entry in the viewer's locale (objectui#11299).
 */
export function filterNavigationItems(
  items: NavigationItem[],
  query: string,
  labelOf: (item: NavigationItem) => string = (item) => resolveNavItemLabel(item),
): NavigationItem[] {
  if (!query.trim()) return items;
  const lowerQuery = query.toLowerCase().trim();

  return items.reduce<NavigationItem[]>((acc, item) => {
    // Separators are excluded during search
    if (item.type === 'separator') return acc;

    // Groups: recursively filter children
    if (item.type === 'group' && item.children?.length) {
      const filteredChildren = filterNavigationItems(item.children, query, labelOf);
      if (filteredChildren.length > 0) {
        acc.push({ ...item, children: filteredChildren });
      }
      return acc;
    }

    // Leaf items: match the label the row shows
    if (labelOf(item).toLowerCase().includes(lowerQuery)) {
      acc.push(item);
    }
    return acc;
  }, []);
}

// ---------------------------------------------------------------------------
// The pinned section's own order (objectui#12059)
// ---------------------------------------------------------------------------

/** Minimum pointer travel, in pixels, before a press on a pinned row becomes a drag; less is a click. */
const DRAG_ACTIVATION_DISTANCE = 5;

/**
 * The keyboard drag of a pinned row: Space picks the focused row up and drops
 * it, the arrow keys move it, Escape cancels. Not Enter, which dnd-kit binds
 * too by default: a pinned row is a link (or an action entry's button), and
 * Enter is how the keyboard follows it.
 */
const PINNED_KEYBOARD_SENSOR: KeyboardSensorOptions = {
  coordinateGetter: sortableKeyboardCoordinates,
  keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] },
};

/** The other rows hold still while a pinned row is dragged; the insertion line shows where it lands. */
const holdRowsStill: SortingStrategy = () => null;

/** Whether a drag was started from the keyboard; any other drag was started by a pointer. */
const startedByKeyboard = (event: { activatorEvent: Event | null }) =>
  event.activatorEvent?.type === 'keydown';

/**
 * Swallows the click that ends a pointer drag of a pinned row. The dragged row
 * follows the pointer, so the button is released over the row's own link and
 * the browser clicks it. dnd-kit stops that click's propagation, so the
 * router's `Link` never handles it, but nothing prevents its default: the
 * browser would follow the link with a full page load. The guard lasts as long
 * as dnd-kit's own (50ms after the drop).
 */
function swallowClickAfterPointerDrag(): void {
  const swallow = (event: MouseEvent) => event.preventDefault();
  window.addEventListener('click', swallow, { capture: true });
  window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 50);
}

/** The props every row renderer takes besides its `item`. */
interface NavRowProps {
  basePath: string;
  evalVis: VisibilityEvaluator;
  checkPerm: PermissionChecker;
  checkCap: CapabilityChecker;
  checkDocTarget?: DocTargetChecker;
  onAction?: (item: NavigationItem) => void;
  enablePinning?: boolean;
  onPinToggle?: (itemId: string, pinned: boolean, item?: NavigationItem, basePath?: string) => void;
  renderItemAction?: NavigationRendererProps['renderItemAction'];
  resolveTargetLabel?: NavTargetLabelResolver;
  resolveTargetIcon?: NavTargetIconResolver;
  resolveTargetColor?: NavTargetColorResolver;
  /** {@link NavEntryTileColors} */
  entryTileColors?: NavEntryTileColors;
  locale?: string;
  t?: NavigationRendererProps['t'];
  templateContext?: NavTemplateContext;
  describeUnknownName?: NavigationRendererProps['describeUnknownName'];
}

/**
 * The pinned section as a sortable list: its own `DndContext`, so a pinned row
 * moves among the pinned rows only. A drop reports the ids of the rows drawn
 * here, in their new order.
 */
function PinnedNavigationList({
  items,
  onReorder,
  rowProps,
}: {
  items: NavigationItem[];
  onReorder: (pinnedIds: string[]) => void;
  rowProps: NavRowProps;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: DRAG_ACTIVATION_DISTANCE } }),
    useSensor(KeyboardSensor, PINNED_KEYBOARD_SENSOR),
  );
  const ids = items.map((item) => item.id);

  const handleDragEnd = (event: DragEndEvent) => {
    if (!startedByKeyboard(event)) swallowClickAfterPointerDrag();
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from === -1 || to === -1) return;
    onReorder(arrayMove(ids, from, to));
  };

  const handleDragCancel = (event: DragCancelEvent) => {
    if (!startedByKeyboard(event)) swallowClickAfterPointerDrag();
  };

  return (
    <DndContext
      id="nav-pinned"
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <SortableContext items={ids} strategy={holdRowsStill}>
        <SidebarMenu>
          {items.map((item) => (
            <PinnedNavigationRow key={`fav-${item.id}`} item={item} rowProps={rowProps} />
          ))}
        </SidebarMenu>
      </SortableContext>
    </DndContext>
  );
}

/**
 * What a sortable row hands the element that starts its drag, the row's own
 * link (or an action entry's button): dnd-kit's activator ref, the listeners
 * of both sensors, and the id of dnd-kit's keyboard instructions. No grip and
 * no extra focus stop: the element a user already reaches is the handle.
 */
interface NavDragActivator {
  ref: (element: HTMLElement | null) => void;
  listeners: DraggableSyntheticListeners;
  describedBy: string;
}

/**
 * The props that make a row's own link or button its drag activator. dnd-kit's
 * `role="button"` / `tabIndex` are left off, so a link stays a link. Releasing
 * Space is held back: Space picks the row up and drops it, and on an action
 * entry's button its release would also press the button.
 */
function dragActivatorProps(activator: NavDragActivator) {
  return {
    ref: activator.ref,
    ...activator.listeners,
    'aria-describedby': activator.describedBy,
    onKeyUp: (event: React.KeyboardEvent) => {
      if (event.code === 'Space') event.preventDefault();
    },
  };
}

/** What a sortable list hands the row it wraps: dnd-kit's node ref and transform for the row's own `<li>`, and the insertion line. */
interface NavRowNode {
  ref: (element: HTMLElement | null) => void;
  style: React.CSSProperties;
  /** Where the dragged row would land, drawn as a line on this row's edge. */
  dropIndicator: 'before' | 'after' | null;
}

/** One pinned row, sortable by the row itself. */
function PinnedNavigationRow({ item, rowProps }: { item: NavigationItem; rowProps: NavRowProps }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
    isOver,
    activeIndex,
    index,
  } = useSortable({ id: item.id });
  const { activatorEvent } = useDndContext();

  // A pointer drag carries the row under the pointer. A keyboard drag leaves
  // it in place, dimmed, so it never covers the row it is over: the insertion
  // line alone shows where it lands.
  const heldInPlace = isDragging && activatorEvent?.type === 'keydown';
  const style: React.CSSProperties = {
    transform: heldInPlace ? undefined : CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : undefined,
    zIndex: isDragging ? 10 : undefined,
  };
  const dropIndicator =
    isOver && !isDragging && activeIndex !== -1 ? (activeIndex < index ? 'after' : 'before') : null;

  return (
    <NavigationItemRenderer
      item={item}
      {...rowProps}
      dragActivator={{
        ref: setActivatorNodeRef,
        listeners,
        describedBy: attributes['aria-describedby'],
      }}
      row={{ ref: setNodeRef, style, dropIndicator }}
    />
  );
}

/** The insertion line on a row's edge while a pinned row is dragged over it. */
function DropIndicator({ at }: { at: 'before' | 'after' }) {
  return (
    <span
      aria-hidden="true"
      data-drop-indicator={at}
      className={cn(
        'pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-primary',
        at === 'before' ? '-top-px' : '-bottom-px',
      )}
    />
  );
}

// ---------------------------------------------------------------------------
// NavigationGroupSection — the collapsible group, shared with Studio's menu
// ---------------------------------------------------------------------------

export interface NavigationGroupSectionProps {
  /** The group's name: the text of its disclosure button. */
  label: React.ReactNode;
  /** Whether the group lists its rows. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Drawn open whatever `open` says: the icon rail lists every group's rows. */
  forceOpen?: boolean;
  /** Whether the group lists the current page. Its heading is darker then, open or closed. */
  holdsCurrent?: boolean;
  /** A group inside a group: a smaller label with more room around it. */
  nested?: boolean;
  /** The number a nested group's header shows while it is closed; nothing is drawn without one. */
  closedCount?: number;
  /** The phone drawer's sizing: a 44 px tap target, larger text and chevron. */
  isMobile?: boolean;
  /** The disclosure button's id; the group's list is named by it when given. */
  labelId?: string;
  /** On the `SidebarGroup`. */
  className?: string;
  'data-testid'?: string;
  /** The group's rows: `SidebarMenuItem`s, or `<li>`s that hold one. */
  children: React.ReactNode;
}

/**
 * A collapsible sidebar group: its label is the disclosure button, with a
 * chevron that turns down while the group is open, and its rows are listed
 * under it while it is open. The app's menu draws every `group` entry with it,
 * and Studio's left menu draws its groups with it, so the two menus' group
 * headers cannot drift apart (objectstack#37452).
 */
export function NavigationGroupSection({
  label,
  open,
  onOpenChange,
  forceOpen = false,
  holdsCurrent = false,
  nested = false,
  closedCount,
  isMobile = false,
  labelId,
  className,
  'data-testid': testId,
  children,
}: NavigationGroupSectionProps) {
  return (
    <Collapsible open={open || forceOpen} onOpenChange={onOpenChange}>
      <SidebarGroup className={cn(!nested && groupHeadingSpace(open), className)} data-testid={testId}>
        <SidebarGroupLabel
          asChild
          className={cn(
            HIDDEN_ICON_LABEL_NO_POINTER,
            HIDDEN_ICON_LABEL_NOT_FOCUSABLE,
            !nested && groupHeadingText({ isMobile, holdsCurrent }),
          )}
        >
          <CollapsibleTrigger
            id={labelId}
            className={cn('flex w-full items-center justify-between', nested && isMobile && PHONE_HEADING)}
            // The row of the current page says so itself while it is in view.
            aria-current={holdsCurrent && !open && !forceOpen ? 'true' : undefined}
          >
            {nested ? label : <span className="min-w-0 truncate">{label}</span>}
            {/* objectstack#25876 — a collapsed nested group says how much it holds.
                Open, its entries are in view and the count is noise. `aria-hidden`: the disclosure's name stays the label, and
                it already announces collapsed. In icon mode it hides under
                the very classes the label does. */}
            {nested && !open && closedCount !== undefined && (
              <Badge
                variant="secondary"
                aria-hidden="true"
                className={cn(
                  'ms-auto px-1.5 py-0 text-[10px] font-medium tabular-nums',
                  HIDDEN_ICON_LABEL_NO_POINTER,
                  HIDDEN_ICON_LABEL_NOT_FOCUSABLE,
                )}
              >
                {closedCount}
              </Badge>
            )}
            <ChevronRight
              className={cn(
                nested && !open ? 'ms-1' : 'ms-auto',
                'transition-transform',
                isMobile ? 'h-5 w-5' : 'h-4 w-4',
                open && 'rotate-90',
                !nested && 'opacity-70',
              )}
            />
          </CollapsibleTrigger>
        </SidebarGroupLabel>
        <CollapsibleContent>
          <SidebarGroupContent className={nested ? undefined : HEADING_TO_ROWS}>
            <SidebarMenu aria-labelledby={labelId}>{children}</SidebarMenu>
          </SidebarGroupContent>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  );
}

// ---------------------------------------------------------------------------
// NavigationItemRenderer (recursive)
//
// objectstack#37575 — memoised. The sidebar draws one of these per entry (about
// seventy on the showcase app), each with its ⋯ menu and tooltip, and the shell
// re-renders the sidebar every time a boot read lands. Unmemoised, every one of
// those re-renders redrew every row: on the list page's first load, about eight
// full passes over ~2,700 components before first paint. A row reads only its
// props and the tree's contexts (active entry, phone, icon rail), so a row whose
// props are unchanged has nothing new to draw; the hosts keep their callbacks
// stable (`UnifiedSidebar`) so that this holds, and the target resolvers are
// compared by what they answer for the row (`sameRowAnswers`).
// ---------------------------------------------------------------------------

/** A row's props (objectstack#37575: named, so the memo comparator below can read them). */
interface NavItemRendererProps {
  item: NavigationItem;
  basePath: string;
  evalVis: VisibilityEvaluator;
  checkPerm: PermissionChecker;
  checkCap: CapabilityChecker;
  checkDocTarget?: DocTargetChecker;
  onAction?: (item: NavigationItem) => void;
  enablePinning?: boolean;
  onPinToggle?: (itemId: string, pinned: boolean, item?: NavigationItem, basePath?: string) => void;
  renderItemAction?: NavigationRendererProps['renderItemAction'];
  /** The row's own link or button starts its drag, when the pinned section's sortable list draws it. */
  dragActivator?: NavDragActivator;
  /** The sortable node this row is, when the pinned section's sortable list draws it. */
  row?: NavRowNode;
  /**
   * Whether this entry is drawn as a child of a menu `<ul>` — every entry
   * is, except a top-level group, which is a section of its own. A list's
   * children must be `<li>`s (objectui#11690), so in a list every arm roots
   * at one: a separator and a nested group included, not just a row.
   */
  inList?: boolean;
  resolveTargetLabel?: NavTargetLabelResolver;
  resolveTargetIcon?: NavTargetIconResolver;
  resolveTargetColor?: NavTargetColorResolver;
  /** {@link NavEntryTileColors} */
  entryTileColors?: NavEntryTileColors;
  locale?: string;
  t?: (key: string, options?: any) => string;
  templateContext?: NavTemplateContext;
  describeUnknownName?: (name: string) => React.ReactNode;
}

/** What {@link NavigationRendererProps.describeUnknownName} says when the host gives none. */
function unknownNameSentence(name: string): string {
  return `This menu item can't be opened: its settings use “${name}”, which doesn't exist. Ask an administrator to fix it.`;
}

/**
 * An entry that opens nothing because a name in it does not exist
 * (objectstack#47788): greyed, not a link, and still a focus stop, so the
 * reason is read by a pointer, a keyboard and a screen reader alike.
 */
function UnknownNameButton({
  label,
  reason,
  className,
  children,
}: {
  label: string;
  reason: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  const isMobile = React.useContext(NavIsMobileContext);
  const inIconRail = React.useContext(NavIconRailContext);
  const reasonId = React.useId();
  return (
    <>
      <SidebarMenuButton
        aria-disabled="true"
        aria-describedby={reasonId}
        tooltip={
          isMobile
            ? undefined
            : {
                hidden: false,
                // Under the row and no wider than the sidebar: the tooltip is
                // drawn inside the sidebar, and beside it a page's own sticky
                // cells would cover it.
                ...(inIconRail
                  ? { className: 'max-w-xs' }
                  : { side: 'bottom', align: 'start', className: 'max-w-[calc(var(--sidebar-width)-1rem)]' }),
                children: (
                  <>
                    {inIconRail && <span className="block font-medium">{label}</span>}
                    {reason}
                  </>
                ),
              }
        }
        className={cn(
          className,
          'cursor-not-allowed hover:bg-transparent active:bg-transparent aria-disabled:pointer-events-auto',
        )}
      >
        {children}
      </SidebarMenuButton>
      <p id={reasonId} className={isMobile ? 'px-2 pb-2 text-xs text-muted-foreground' : 'sr-only'}>
        {reason}
      </p>
    </>
  );
}

/**
 * An entry's count stands at the row's end. A row with an action (pin, the
 * host's menu) keeps its last 24 px free for it, and where that action shows
 * only on hover (a pointer that hovers, from 768 px) the free space read as a
 * gap beside the count. There the count stands in it at rest, and moves over
 * whenever the action shows: hover, focus in the row, its menu open. It is
 * offset, not laid out anew, so a long label beside it never reflows. An
 * icon-mode sidebar pads its rows evenly and keeps no such space, so the count
 * is not offset there.
 */
const ENTRY_BADGE_CLASS = cn(
  'ms-auto shrink-0 text-[10px] px-1.5 py-0 relative start-0 transition-[inset-inline-start] motion-reduce:transition-none',
  '[@media(hover:hover)_and_(min-width:768px)]:not-group-data-[collapsible=icon]:group-has-[[data-sidebar=menu-action]:not([data-state=open])]/menu-item:group-[:not(:hover,:focus-within)]/menu-item:start-6',
);

/** The label gives way to the count beside it: the button itself cuts only its last child. */
const BADGED_LABEL_CLASS = 'truncate';

function NavigationItemRow({
  item,
  basePath,
  evalVis,
  checkPerm,
  checkCap,
  checkDocTarget,
  onAction,
  enablePinning,
  onPinToggle,
  renderItemAction,
  dragActivator,
  row,
  inList = true,
  resolveTargetLabel,
  resolveTargetIcon,
  resolveTargetColor,
  entryTileColors,
  locale,
  t: tProp,
  templateContext,
  describeUnknownName = unknownNameSentence,
}: NavItemRendererProps): React.ReactElement | null {
  // iOS-native mobile drawer polish: >=44px tap targets, larger text and
  // icons, rounder rows. Desktop (>=768px) keeps the compact rail untouched.
  // Decided once for the tree (`NavMobileSource`), not by a hook per row.
  const isMobile = React.useContext(NavIsMobileContext);
  const mobileBtnClass = isMobile ? 'min-h-[44px] text-[15px] gap-3 rounded-xl' : undefined;
  // A row's tooltip names it in the icon rail. On a phone the primitive draws
  // the tooltip `hidden`, so a row there skips the Tooltip it would never show:
  // one Radix Tooltip per row was a measurable part of every drawer open
  // (objectstack#29141).
  const rowTooltip = (label: string) => (isMobile ? undefined : label);
  // The open state: the route, then the user's remembered toggle, then the
  // author (objectui#13336, objectstack#39054) — see `navGroupOpenMemory`.
  const activeNavId = React.useContext(ActiveNavIdContext);
  const initialOpen = React.useMemo(() => groupOpensOnFirstView(item, activeNavId), [item, activeNavId]);
  const [isOpen, setIsOpen] = useRememberedGroupOpen({
    isGroup: item.type === 'group',
    storageKey:
      item.type === 'group' ? navGroupOpenStorageKey(templateContext?.currentUserId, basePath, item.id) : null,
    holdsActive: groupHoldsActiveItem(item, activeNavId),
    firstView: initialOpen,
    activeNavId,
  });
  // In the icon rail a group lists its entries open or not (objectstack#32156).
  const inIconRail = React.useContext(NavIconRailContext);

  // --- Per-item guards: `visible`, `requiredPermissions`, and the
  // runtime-capability gates (an entry whose required object/service is not
  // registered in this runtime — e.g. `sys_app` only exists when the tenant
  // service is loaded — is hidden). One statement, shared with the area
  // derivation and the Favorites collection so none of the three can drift.
  const guardOptions: NavigationVisibilityOptions = {
    evaluateVisibility: evalVis,
    checkPermission: checkPerm,
    checkCapability: checkCap,
    checkDocTarget,
    hasActionHandler: !!onAction,
  };
  if (!passesNavItemGuards(item, guardOptions)) return null;

  // --- Separator --- a rule, not an entry: its item is hidden from assistive
  // tech, so a screen reader neither counts it in the list nor reads an empty
  // item (objectui#11690).
  if (item.type === 'separator') {
    return (
      <li aria-hidden="true">
        <Separator className="my-2" />
      </li>
    );
  }

  // --- Group (collapsible) ---
  if (item.type === 'group') {
    const children = (item.children ?? []).slice().sort(byNavOrder);

    // A group survives only through its children (`73a3c89af`). Without
    // this the group's own label rendered as a disclosure that opens onto
    // nothing once every child was gated away — and it contradicted
    // `hasVisibleNavigationItems`, which already scores such a group as
    // contributing nothing and is the predicate the area switcher elects
    // areas by. The same statement decides both, so the sidebar and the area
    // list can no longer disagree about what the user can reach. A group
    // authored with no children at all derives the same way, as it already
    // does for area election.
    if (!hasVisibleNavigationItems(children, guardOptions)) return null;

    const groupLabel = resolveNavItemLabel(item, tProp, resolveTargetLabel, locale);

    const rowProps: NavRowProps = {
      basePath,
      evalVis,
      checkPerm,
      checkCap,
      checkDocTarget,
      onAction,
      enablePinning,
      onPinToggle,
      renderItemAction,
      resolveTargetLabel,
      resolveTargetIcon,
      resolveTargetColor,
      entryTileColors,
      locale,
      t: tProp,
      templateContext,
      describeUnknownName,
    };

    const group = (
      <NavigationGroupSection
        label={groupLabel}
        open={isOpen}
        onOpenChange={setIsOpen}
        forceOpen={inIconRail}
        nested={inList}
        holdsCurrent={groupHoldsActiveItem(item, activeNavId)}
        closedCount={inList && !isOpen ? countVisibleNavigationItems(children, guardOptions) : undefined}
        isMobile={isMobile}
      >
        {children.map((child) => (
          <NavigationItemRenderer
            key={child.id}
            item={child}
            {...rowProps}
          />
        ))}
      </NavigationGroupSection>
    );
    // A plain `<li>`, not a `SidebarMenuItem`: that one is a `group/menu-item`,
    // and every row inside the nested group would show its hover-only pin
    // action whenever the pointer is anywhere over the group.
    return inList ? (
      <li>
        {group}
      </li>
    ) : (
      group
    );
  }

  // --- Action ---
  if (item.type === 'action') {
    // No dispatcher, no button (framework#4509). This mirrors the capability
    // guards above: an item the host cannot actually serve is hidden, not
    // rendered dead. It also makes the omission visible to whoever adds a new
    // shell — a missing `onAction` shows up as "my action item vanished",
    // which leads to the prop, instead of "clicking does nothing", which for
    // three releases led nowhere.
    if (!onAction) return null;
    const Icon = resolveIcon(resolveNavKindIcon(item));
    // Through `resolveNavItemLabel`, not `resolveLabel`: an action entry's
    // `label` may be absent too (objectui#9868), and that is where the absent
    // arm lives — as is the inline-locale-map read (objectui#11201), which
    // `resolveLabel` does not do.
    const actionLabel = resolveNavItemLabel(item, tProp, resolveTargetLabel, locale);
    return (
      <SidebarMenuItem ref={row?.ref} style={row?.style}>
        {row?.dropIndicator && <DropIndicator at={row.dropIndicator} />}
        <SidebarMenuButton
          tooltip={rowTooltip(actionLabel)}
          onClick={() => onAction?.(item)}
          className={cn(mobileBtnClass, dragActivator && 'cursor-grab')}
          {...(dragActivator ? dragActivatorProps(dragActivator) : {})}
        >
          <NeutralIconTile glyph={Icon} size={isMobile ? 'md' : 'sm'} className="-mx-0.5" />
          <span className={item.badge != null ? BADGED_LABEL_CLASS : undefined}>{actionLabel}</span>
          {item.badge != null && (
            <Badge variant={item.badgeVariant ?? 'default'} className={ENTRY_BADGE_CLASS}>
              {item.badge}
            </Badge>
          )}
        </SidebarMenuButton>
        {renderItemAction
          ? renderItemAction(item, { external: false, label: actionLabel, basePath })
          : enablePinning && onPinToggle && (
          <SidebarMenuAction
            showOnHover
            onClick={() => onPinToggle(item.id, !item.pinned, item, basePath)}
            aria-label={
              tProp
                ? tProp(item.pinned ? 'console.nav.unpinItem' : 'console.nav.pinItem', {
                    defaultValue: item.pinned ? `Unpin ${actionLabel}` : `Pin ${actionLabel}`,
                    name: actionLabel,
                  })
                : (item.pinned ? `Unpin ${actionLabel}` : `Pin ${actionLabel}`)
            }
          >
            {item.pinned ? (
              <PinOff className="h-3.5 w-3.5" />
            ) : (
              <Pin className="h-3.5 w-3.5" />
            )}
          </SidebarMenuAction>
        )}
      </SidebarMenuItem>
    );
  }

  // --- Leaf items (every entry that navigates: object / dashboard / page / report / url / component / doc) ---
  // An `object` entry with no `icon` draws its object's icon, so each list in
  // the menu is told apart the way its own page header shows it.
  // objectstack#35985 — an `object` entry is drawn as its object's tile (a
  // white glyph on the object's palette colour), one with a `viewName` too.
  // objectstack#36141 — every other entry is drawn on the neutral tile, with
  // its own icon else its kind's, so the column is one shape throughout and
  // colour says only which object a row opens.
  const objectTarget: NavIconTarget | null =
    item.type === 'object' && item.objectName ? { kind: 'object', objectName: item.objectName } : null;
  const iconName = objectTarget ? resolveNavItemIcon(item, resolveTargetIcon) : resolveNavKindIcon(item) ?? resolveNavItemIcon(item);
  const entryColor = entryTileColors?.[item.id];
  const Icon = resolveIcon(iconName);
  const { href, external, unknownName } = resolveHref(item, basePath, templateContext);
  const isActive = activeNavId !== null && item.id === activeNavId;
  const itemLabel = resolveNavItemLabel(item, tProp, resolveTargetLabel, locale);

  const content = (
    <>
      {objectTarget || entryColor ? (
        <ObjectIconTile
          icon={iconName}
          glyph={Icon}
          color={objectTarget ? resolveTargetColor?.(objectTarget) : entryColor}
          size={isMobile ? 'md' : 'sm'}
          className="-mx-0.5"
        />
      ) : (
        <NeutralIconTile icon={iconName} glyph={Icon} size={isMobile ? 'md' : 'sm'} className="-mx-0.5" />
      )}
      <span className={item.badge != null ? BADGED_LABEL_CLASS : undefined}>{itemLabel}</span>
      {item.badge != null && (
        <Badge variant={item.badgeVariant ?? 'default'} className={ENTRY_BADGE_CLASS}>
          {item.badge}
        </Badge>
      )}
    </>
  );

  // A pinned row in a sortable pinned section is dragged by its own link: no
  // grip at rest, a grab cursor, and the link stays the row's one focus stop.
  const activatorProps = dragActivator ? dragActivatorProps(dragActivator) : {};

  return (
    <SidebarMenuItem ref={row?.ref} style={row?.style}>
      {row?.dropIndicator && <DropIndicator at={row.dropIndicator} />}
      {unknownName !== undefined ? (
        <UnknownNameButton label={itemLabel} reason={describeUnknownName(unknownName)} className={mobileBtnClass}>
          {content}
        </UnknownNameButton>
      ) : (
      <SidebarMenuButton
        asChild
        isActive={isActive}
        tooltip={rowTooltip(itemLabel)}
        className={cn(mobileBtnClass, dragActivator && 'cursor-grab')}
      >
        {external ? (
          <a href={href} target="_blank" rel="noopener noreferrer" {...activatorProps}>
            {content}
          </a>
        ) : (
          // A server path draws a plain link, a full-page load in this tab (objectstack#40204).
          <NavTargetLink to={href} {...activatorProps}>
            {content}
          </NavTargetLink>
        )}
      </SidebarMenuButton>
      )}
      {renderItemAction
        ? renderItemAction(item, { href: href === '#' ? undefined : href, external, label: itemLabel, basePath })
        : enablePinning && onPinToggle && (
        <SidebarMenuAction
          showOnHover
          onClick={() => onPinToggle(item.id, !item.pinned, item, basePath)}
          aria-label={
            tProp
              ? tProp(item.pinned ? 'console.nav.unpinItem' : 'console.nav.pinItem', {
                  defaultValue: item.pinned ? `Unpin ${itemLabel}` : `Pin ${itemLabel}`,
                  name: itemLabel,
                })
              : (item.pinned ? `Unpin ${itemLabel}` : `Pin ${itemLabel}`)
          }
        >
          {item.pinned ? (
            <PinOff className="h-3.5 w-3.5" />
          ) : (
            <Pin className="h-3.5 w-3.5" />
          )}
        </SidebarMenuAction>
      )}
    </SidebarMenuItem>
  );
}

const NavigationItemRenderer = React.memo(NavigationItemRow, sameRowAnswers);

type NavRowRendererProps = NavItemRendererProps;
const ROW_TARGET_RESOLVERS = new Set(['resolveTargetLabel', 'resolveTargetIcon', 'resolveTargetColor']);
/** The props a leaf row is compared by what they answer for it, not by identity. */
const ROW_ANSWER_PROPS = new Set([...ROW_TARGET_RESOLVERS, 'checkCap']);

/**
 * objectstack#37575 — whether a row's new props draw what its current ones draw.
 *
 * Every prop is compared by identity, except the three target resolvers. The
 * host rebuilds those whenever its metadata store changes (each boot read
 * that lands does that), while what a resolver answers for any one row rarely
 * changes. A leaf row asks them for three things only: its label, its icon and
 * its tile colour. If the new resolvers give the same three answers as the
 * current ones, the row has nothing new to draw, and it keeps the resolvers it
 * has, which still give those answers. A group draws its entries, and each of
 * those asks its own questions, so a group with any new resolver is redrawn and
 * its entries are compared one by one.
 *
 * This holds only because a resolver's answers are fixed for its identity
 * (the contract on {@link NavTargetLabelResolver}): asked now, the current
 * resolver answers what it drew.
 *
 * The capability checker is compared the same way: the host rebuilds it with
 * the resolvers, and a leaf row asks it about its own `requiresObject` and
 * `requiresService` only.
 */
function sameRowAnswers(prev: NavRowRendererProps, next: NavRowRendererProps): boolean {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  for (const key of keys) {
    if (ROW_ANSWER_PROPS.has(key)) continue;
    if (!Object.is(prev[key as keyof NavRowRendererProps], next[key as keyof NavRowRendererProps])) return false;
  }
  if (
    prev.resolveTargetLabel === next.resolveTargetLabel &&
    prev.resolveTargetIcon === next.resolveTargetIcon &&
    prev.resolveTargetColor === next.resolveTargetColor &&
    prev.checkCap === next.checkCap
  ) return true;
  const { item, t, locale } = next;
  if (item.type === 'group') return false;
  const requiresObject = (item as { requiresObject?: string }).requiresObject;
  const requiresService = (item as { requiresService?: string }).requiresService;
  if (requiresObject && prev.checkCap('object', requiresObject) !== next.checkCap('object', requiresObject)) return false;
  if (requiresService && prev.checkCap('service', requiresService) !== next.checkCap('service', requiresService)) return false;
  if (resolveNavItemLabel(item, t, prev.resolveTargetLabel, locale) !== resolveNavItemLabel(item, t, next.resolveTargetLabel, locale)) return false;
  if (resolveNavItemIcon(item, prev.resolveTargetIcon) !== resolveNavItemIcon(item, next.resolveTargetIcon)) return false;
  if (item.type === 'object' && item.objectName) {
    const target: NavIconTarget = { kind: 'object', objectName: item.objectName };
    if (prev.resolveTargetColor?.(target) !== next.resolveTargetColor?.(target)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// NavigationRenderer (main export)
// ---------------------------------------------------------------------------

/**
 * Renders a `NavigationItem[]` tree into Shadcn Sidebar components.
 *
 * Features:
 * - Every navigation item type + separators
 * - Nested collapsible groups
 * - Badge indicators
 * - Visibility expression evaluation
 * - RBAC permission guards
 * - Active-route highlighting
 * - Search filtering across navigation tree
 * - Pin/favorite items with dedicated "Favorites" section, in the user's
 *   order and reorderable by dragging a pinned row (objectui#12059)
 * - A host control on every entry in place of the pin action
 *   (`renderItemAction`), and host rows after the pinned ones in the Favorites
 *   section (`extraFavorites`) (objectui#12427), above the menu or after it
 *   (`favoritesPlacement`, objectstack#39946)
 *
 * @example
 * ```tsx
 * <NavigationRenderer
 *   items={appSchema.navigation}
 *   basePath="/apps/crm"
 *   evaluateVisibility={(expr) => evaluateVisibility(expr, evaluator)}
 *   checkPermission={(perms) => perms.every(p => can(p))}
 *   searchQuery={searchTerm}
 *   enablePinning
 *   onPinToggle={(id, pinned) => updatePin(id, pinned)}
 *   pinnedOrder={pinnedIds}
 *   onPinnedReorder={(ids) => savePinOrder(ids)}
 * />
 * ```
 */
export function NavigationRenderer({
  items,
  basePath = '',
  evaluateVisibility: evalVis = defaultVisibility,
  checkPermission: checkPerm = defaultPermission,
  checkCapability: checkCap = defaultCapability,
  checkDocTarget,
  onAction,
  searchQuery,
  enablePinning,
  onPinToggle,
  renderItemAction,
  extraFavorites,
  favoritesCollapsed = false,
  onFavoritesCollapsedChange,
  favoritesPlacement = 'start',
  afterEntries,
  pinnedOrder,
  onPinnedReorder,
  resolveTargetLabel,
  resolveTargetIcon,
  resolveTargetColor,
  entryTileColors,
  locale,
  t: tProp,
  templateContext,
  describeUnknownName,
}: NavigationRendererProps) {
  // --- Active item election (#2272) — computed ONCE for the whole tree
  // against every entry this person sees, whatever the search shows, so search
  // filtering never changes what counts as active. Per-item state is an id
  // comparison.
  const location = useLocation();
  const activeNavId = useMemo(
    () =>
      resolveActiveNavItem(items, location.pathname, location.search, basePath, templateContext, {
        evaluateVisibility: evalVis,
        checkPermission: checkPerm,
        checkCapability: checkCap,
        checkDocTarget,
      })?.id ?? null,
    [items, location.pathname, location.search, basePath, templateContext, evalVis, checkPerm, checkCap, checkDocTarget],
  );

  // --- Search filtering --- against the label each row SHOWS, so an
  // unlabelled entry is found by the text it inherits (objectui#9868).
  const filteredItems = useMemo(
    () =>
      searchQuery
        ? filterNavigationItems(items, searchQuery, (item) =>
            resolveNavItemLabel(item, tProp, resolveTargetLabel, locale),
          )
        : items,
    [items, searchQuery, tProp, resolveTargetLabel, locale],
  );

  // --- Pinned items (favorites section) --- in the user's order when the
  // host passes one (objectui#12059), else in menu order.
  const pinnedItems = useMemo(
    () =>
      orderPinnedItems(
        collectPinnedItems(filteredItems, {
          evaluateVisibility: evalVis,
          checkPermission: checkPerm,
          checkCapability: checkCap,
          checkDocTarget,
          // A pin whose entry opens nothing is not offered here; it stays
          // stored, and is back once the entry is corrected (objectstack#47788).
        }).filter((item) => resolveHref(item, basePath, templateContext).unknownName === undefined),
        pinnedOrder,
      ),
    [filteredItems, evalVis, checkPerm, checkCap, checkDocTarget, pinnedOrder, basePath, templateContext],
  );

  // --- Sort top-level items by order --- (the one comparator the tab bar uses too, objectui#11395)
  const sorted = filteredItems.slice().sort(byNavOrder);

  // --- Shared renderer props ---
  const itemProps: NavRowProps = {
    basePath,
    evalVis,
    checkPerm,
    checkCap,
    checkDocTarget,
    onAction,
    enablePinning,
    onPinToggle,
    renderItemAction,
    resolveTargetLabel,
    resolveTargetIcon,
    resolveTargetColor,
    entryTileColors,
    locale,
    t: tProp,
    templateContext,
    describeUnknownName,
  };

  const hasGroups = sorted.some((i) => i.type === 'group');

  // --- The phone drawer's first frame (objectstack#29141) --- the rows each
  // top-level entry draws on first view, and the rows the Favorites section
  // draws above them; read only when a phone drawer opens (`PhoneFirstFrame`).
  const firstViewGuards: NavigationVisibilityOptions = {
    evaluateVisibility: evalVis,
    checkPermission: checkPerm,
    checkCapability: checkCap,
    checkDocTarget,
    hasActionHandler: !!onAction,
  };
  const firstViewRows = (item: NavigationItem) => firstViewRowCount(item, firstViewGuards, activeNavId);

  // --- Favorites section (pinned items) --- the one place a user orders the
  // sidebar (objectui#12059): sortable when the host stores the order. The
  // host's own favorite rows follow the pinned ones (objectui#12427), outside
  // that order, and the section draws when either kind is there.
  const showPinned = !!enablePinning && pinnedItems.length > 0;
  const hasExtraFavorites = React.Children.toArray(extraFavorites).length > 0;
  // objectstack#39948 — a host that keeps the section's state makes its
  // header a disclosure button; a closed section draws its header alone.
  const favoritesToggle = !!onFavoritesCollapsedChange;
  const favoritesOpen = !(favoritesToggle && favoritesCollapsed);
  const favoritesListId = React.useId();
  const favoritesTitle = tProp ? tProp('console.nav.favorites', { defaultValue: 'Favorites' }) : 'Favorites';
  const favoritesSection = showPinned || hasExtraFavorites ? (
    <SidebarGroup className={groupHeadingSpace(favoritesOpen)} data-testid="nav-favorites-section">
      {favoritesToggle ? (
        <FavoritesLabel asChild>
          <button
            type="button"
            aria-expanded={favoritesOpen}
            aria-controls={favoritesOpen ? favoritesListId : undefined}
            onClick={() => onFavoritesCollapsedChange?.(favoritesOpen)}
            className="flex w-full items-center gap-1.5"
          >
            <Star className="h-3.5 w-3.5" />
            {favoritesTitle}
            <ChevronRight
              aria-hidden="true"
              className={cn('ms-auto h-4 w-4 opacity-70 transition-transform', favoritesOpen && 'rotate-90')}
            />
          </button>
        </FavoritesLabel>
      ) : (
        <FavoritesLabel>
          <Star className="h-3.5 w-3.5" />
          {favoritesTitle}
        </FavoritesLabel>
      )}
      {favoritesOpen && (
      <SidebarGroupContent id={favoritesListId} className={HEADING_TO_ROWS}>
        {showPinned && (onPinnedReorder ? (
          <PinnedNavigationList items={pinnedItems} onReorder={onPinnedReorder} rowProps={itemProps} />
        ) : (
          <SidebarMenu>
            {pinnedItems.map((item) => (
              <NavigationItemRenderer
                key={`fav-${item.id}`}
                item={item}
                {...itemProps}
              />
            ))}
          </SidebarMenu>
        ))}
        {hasExtraFavorites && (
          <SidebarMenu className={cn(showPinned && 'mt-1')}>
            {extraFavorites}
          </SidebarMenu>
        )}
      </SidebarGroupContent>
      )}
    </SidebarGroup>
  ) : null;
  // A closed section's first frame is its header alone. Placed after the menu,
  // the section is no row above it.
  const favoritesAtEnd = favoritesPlacement === 'end';
  const favoritesRows = !favoritesSection || favoritesAtEnd
    ? 0
    : favoritesOpen
      ? 1 + (showPinned ? pinnedItems.length : 0) + React.Children.toArray(extraFavorites).length
      : 1;
  const favoritesAbove = favoritesAtEnd ? null : favoritesSection;
  const favoritesBelow = favoritesAtEnd ? favoritesSection : null;

  // --- No explicit groups → wrap in a single SidebarGroup ---
  if (!hasGroups) {
    return (
      <NavMobileSource>
        <ActiveNavIdContext.Provider value={activeNavId}>
          {favoritesAbove}
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                <PhoneFirstFrame
                  firstFrame={() => firstFrameSectionCount(sorted.map(firstViewRows), favoritesRows)}
                >
                  {sorted.map((item) => (
                    <NavigationItemRenderer
                      key={item.id}
                      item={item}
                      {...itemProps}
                    />
                  ))}
                </PhoneFirstFrame>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
          {afterEntries}
          {favoritesBelow}
        </ActiveNavIdContext.Provider>
      </NavMobileSource>
    );
  }

  // Mixed content: render groups inline, wrap consecutive leaf items
  const fragments: React.ReactNode[] = [];
  // The top-level entries each fragment draws, for the phone first frame.
  const fragmentItems: NavigationItem[][] = [];
  let leafBuffer: NavigationItem[] = [];

  const flushLeaves = (key: string) => {
    if (leafBuffer.length === 0) return;
    const leaves = leafBuffer;
    leafBuffer = [];
    fragmentItems.push(leaves);
    fragments.push(
      <SidebarGroup key={key}>
        <SidebarGroupContent>
          <SidebarMenu>
            {leaves.map((item) => (
              <NavigationItemRenderer
                key={item.id}
                item={item}
                {...itemProps}
              />
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>,
    );
  };

  sorted.forEach((item, idx) => {
    if (item.type === 'group') {
      flushLeaves(`leaf-${idx}`);
      fragmentItems.push([item]);
      fragments.push(
        <NavigationItemRenderer
          key={item.id}
          item={item}
          inList={false}
          {...itemProps}
        />,
      );
    } else {
      leafBuffer.push(item);
    }
  });

  flushLeaves('leaf-end');

  return (
    <NavMobileSource>
      <ActiveNavIdContext.Provider value={activeNavId}>
        {favoritesAbove}
        <PhoneFirstFrame
          firstFrame={() =>
            firstFrameSectionCount(
              fragmentItems.map((entries) => entries.reduce((rows, entry) => rows + firstViewRows(entry), 0)),
              favoritesRows,
            )
          }
        >
          {fragments}
        </PhoneFirstFrame>
        {afterEntries}
        {favoritesBelow}
      </ActiveNavIdContext.Provider>
    </NavMobileSource>
  );
}

/** The Favorites section's heading, drawn like the group headings beside it (objectstack#46234). */
function FavoritesLabel({ asChild, children }: { asChild?: boolean; children: React.ReactNode }) {
  const isMobile = React.useContext(NavIsMobileContext);
  return (
    <SidebarGroupLabel
      asChild={asChild}
      className={cn(
        'flex items-center gap-1.5',
        HIDDEN_ICON_LABEL_NO_POINTER,
        HIDDEN_ICON_LABEL_NOT_FOCUSABLE,
        groupHeadingText({ isMobile }),
      )}
    >
      {children}
    </SidebarGroupLabel>
  );
}

// ---------------------------------------------------------------------------
// Helper: the pinned entries in the user's order (objectui#12059)
// ---------------------------------------------------------------------------

/**
 * The pinned entries, each once: those `order` names first, in its order, then
 * any it does not name, in menu order. Without an order, menu order.
 */
function orderPinnedItems(pinned: NavigationItem[], order: string[] | undefined): NavigationItem[] {
  const unique: NavigationItem[] = [];
  const seen = new Set<string>();
  for (const item of pinned) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    unique.push(item);
  }
  if (!order?.length) return unique;
  const rank = new Map(order.map((id, i) => [id, i]));
  return unique
    .map((item, i) => ({ item, key: rank.get(item.id) ?? order.length + i }))
    .sort((a, b) => a.key - b.key)
    .map(({ item }) => item);
}

// ---------------------------------------------------------------------------
// Helper: collect all pinned items (leaf-only) from a navigation tree
// ---------------------------------------------------------------------------

function collectPinnedItems(
  items: NavigationItem[],
  options: NavigationVisibilityOptions,
): NavigationItem[] {
  const pinned: NavigationItem[] = [];
  for (const item of items) {
    // A gated-away node takes its whole subtree with it (`73a3c89af`).
    // This walk is a SECOND path into the same children, so without the guard
    // an author who gated a group watched a pinned descendant keep rendering
    // under Favorites — the group's `visible` predicate evaluated, answered
    // false, and changed nothing the excluded user could see. Guarding here
    // rather than leaving it to the per-item render also means a Favorites
    // section whose every entry is gated away is not rendered at all, instead
    // of a "Favorites" heading over an empty list.
    if (!passesNavItemGuards(item, options)) continue;

    if (item.type !== 'group' && item.type !== 'separator' && item.pinned) {
      pinned.push(item);
    }
    if (item.children?.length) {
      pinned.push(...collectPinnedItems(item.children, options));
    }
  }
  return pinned;
}
