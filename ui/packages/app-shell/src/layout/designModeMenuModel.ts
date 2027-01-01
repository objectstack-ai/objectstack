// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The app's menu under the design mode (objectstack#36363): the edits the
 * sidebar's menu editor (`DesignModeMenu.tsx`) makes to the app's
 * `navigation`, as pure functions of the tree. Every function answers a new
 * tree and leaves the one it was given untouched, so a staged menu is never
 * changed in place.
 *
 * An entry is addressed by its `id`. The served tree may hold an entry
 * without one (the spec makes it optional): {@link withEntryIds} gives each
 * such entry an id by its place before the first edit, so an edit never
 * addresses an entry by a place that a previous edit moved.
 *
 * A group is an entry of `type: 'group'` holding `children`. A group is added
 * here to hold an entry ({@link moveToNewGroup}, objectstack#43573), and is
 * not removed or renamed; entries move within a group, between groups and to
 * the menu's top level.
 *
 * The edits read a level's ARRAY order as its shown order. The sidebar sorts
 * each level by `order` (objectstack#36591), so the editor is seeded with each
 * level put in that order ({@link inShownOrder}), and a save writes the order
 * back as `order` ({@link withOrderRewritten}).
 *
 * An app whose menu is split in areas (objectstack#46246) is one tree here
 * too: {@link areasMenu} puts each area at the top level as a group of its own
 * id, holding the area's `navigation`. An entry moved from one area to another
 * is then a move between groups, its stored keys and everything it holds kept,
 * and an id is unique over the whole app. {@link areasOf} turns the tree back.
 *
 * @module
 */

import { inMenuOrder } from '../views/metadata-admin/previews/AppNavCanvas.js';
import { clearedLabel, renamedLabel } from '../views/metadata-admin/previews/navItemLabel.js';
import { AiChatNavParamsSchema, type AiChatNavParams, type I18nLabel } from '@objectstack/spec/ui';
import { AI_CHAT_COMPONENT_REF } from '@objectstack/spec/browser-safe';

/** One menu entry, as the app document holds it. */
export type MenuEntry = Readonly<Record<string, unknown>> & { readonly id?: unknown; readonly type?: unknown };

/** A menu: the app's `navigation`. */
export type Menu = ReadonlyArray<MenuEntry>;

/** Where an entry sits: the group holding it (`null` for the top level) and its index there. */
export interface MenuPlace {
  readonly parentId: string | null;
  readonly index: number;
}

/**
 * The kinds the picker adds (objectstack#36363 item 2): existing things, a
 * link, and the app's AI inquiry page (`aiChat`, objectstack#37832), which
 * like a link lists nothing and is offered only while the app has none
 * ({@link aiChatOffered}).
 */
export const MENU_TARGET_KINDS = ['object', 'view', 'dashboard', 'report', 'page', 'url', 'aiChat'] as const;
export type MenuTargetKind = (typeof MENU_TARGET_KINDS)[number];

export function isGroup(entry: MenuEntry): boolean {
  return entry.type === 'group';
}

function childrenOf(entry: MenuEntry): Menu {
  return Array.isArray(entry.children) ? (entry.children as Menu) : [];
}

function idOf(entry: MenuEntry): string | null {
  return typeof entry.id === 'string' && entry.id ? entry.id : null;
}

/** Every entry id of `menu`, at every depth. */
export function entryIdsOf(menu: Menu): string[] {
  return menu.flatMap((entry) => {
    const id = idOf(entry);
    return [...(id ? [id] : []), ...entryIdsOf(childrenOf(entry))];
  });
}

/**
 * The areas of an app as one menu (objectstack#46246): each area a top-level
 * group of its own id, its `navigation` the group's `children`, every other
 * key as the area holds it.
 */
export function areasMenu(areas: unknown): Menu {
  if (!Array.isArray(areas)) return [];
  return (areas as unknown[]).flatMap((area) => {
    if (!area || typeof area !== 'object' || Array.isArray(area)) return [];
    const { navigation, ...own } = area as Record<string, unknown>;
    return [{ ...own, type: 'group', children: Array.isArray(navigation) ? navigation : [] }];
  });
}

/** The areas an {@link areasMenu} tree stands for. */
export function areasOf(menu: Menu): Array<Record<string, unknown>> {
  return menu.map((entry) => {
    const { type: _type, children: _children, ...own } = entry as Record<string, unknown>;
    return { ...own, navigation: childrenOf(entry) };
  });
}

/** The id of a new area: random, since an id used before would bring back the translations of the area that had it. */
export function newAreaId(taken: Menu): string {
  const ids = new Set(entryIdsOf(taken));
  for (;;) {
    const id = `area_${crypto.getRandomValues(new Uint32Array(2)).reduce((text, n) => text + n.toString(36), '').slice(0, 10)}`;
    if (!ids.has(id)) return id;
  }
}

/** `menu`, the one menu of `app`, as an {@link areasMenu} of one area with the app's name (`appName` where it states none) and icon. */
export function asOneArea(menu: Menu, id: string, app: { readonly label?: unknown; readonly icon?: unknown }, appName: string): Menu {
  return [{ id, label: app.label ?? appName, ...(app.icon ? { icon: app.icon } : {}), type: 'group', children: menu }];
}

/** Where the entries of the deleted area `id` went at last (`into`: from each deleted area to the next), or `undefined` for off the menu. */
export function heirOf(id: string, into: Readonly<Record<string, string>>, kept: (id: string) => boolean): string | undefined {
  let at: string | undefined = into[id];
  while (at !== undefined && !kept(at)) at = into[at];
  return at;
}

/**
 * The areas of the edited tree `menu` that hold something this reader was not
 * shown: a stored entry (`stored`, whose served copies `storedById` names)
 * goes where the nearest group around it that has a copy is now.
 */
export function areasOfUnseen(
  menu: Menu,
  stored: Menu,
  storedById: ReadonlyMap<string, MenuEntry>,
  into: Readonly<Record<string, string>>,
): Set<string> {
  const keyOf = new Map([...storedById].map(([id, entry]) => [entry, id]));
  const homes = new Set<string>();
  const walk = (entries: Menu, home: string | null) => {
    for (const entry of entries) {
      const key = keyOf.get(entry);
      if (isGroup(entry)) walk(childrenOf(entry), key ?? home);
      else if (entry.type !== 'separator' && key === undefined && home !== null) homes.add(home);
    }
  };
  walk(stored, null);
  const areaOf = new Map(menu.flatMap((area) => entryIdsOf([area]).map((id) => [id, String(area.id)] as const)));
  const out = new Set<string>();
  for (const home of homes) {
    const heir = areaOf.get(home) ?? heirOf(home, into, (id) => areaOf.has(id));
    if (heir !== undefined) out.add(heir);
  }
  return out;
}

/** `menu` with the entries `ids` names back at the end of the groups `from` has them in, where those are left. */
export function withEntriesBack(menu: Menu, from: Menu, ids: ReadonlySet<string>): Menu {
  const at = locate(from, idOf);
  const groupIds = new Set(groupsOf(menu).map((group) => group.id));
  const lost = [...at].filter(([id, { parentId }]) => ids.has(id) && !(parentId !== null && ids.has(parentId)));
  const back = (entries: Menu, groupId: string | null): Menu => [
    ...entries.map((entry) => (isGroup(entry) ? { ...entry, children: back(childrenOf(entry), idOf(entry)) } : entry)),
    ...lost.filter(([, { parentId }]) => (parentId !== null && !groupIds.has(parentId) ? null : parentId) === groupId).map(([, { entry }]) => entry),
  ];
  return back(menu, null);
}

/** `menu` without the entries `drop` names, at every depth. */
export function withoutEntries(menu: Menu, drop: (id: string) => boolean): Menu {
  return menu.flatMap((entry) => {
    const id = idOf(entry);
    if (id && drop(id)) return [];
    return isGroup(entry) ? [{ ...entry, children: withoutEntries(childrenOf(entry), drop) }] : [entry];
  });
}

/** The entries of `menu` not among `ids`, each with all it holds and out of the group it was in. */
export function entriesNotIn(menu: Menu, ids: ReadonlySet<string>): Menu {
  return menu.flatMap((entry) => (ids.has(String(entry.id)) ? entriesNotIn(childrenOf(entry), ids) : [entry]));
}

/** Every entry of `menu` that opens something, at every depth: no group and no separator. */
export function itemsOf(menu: Menu): MenuEntry[] {
  return menu.flatMap((entry) => (isGroup(entry) ? itemsOf(childrenOf(entry)) : entry.type === 'separator' ? [] : [entry]));
}

/**
 * The menu the editor is seeded from in an app with areas (objectstack#46246):
 * every area as stored, in the stored order, with what this reader was served
 * of it. An area the server left out (none of its entries may be opened by
 * this reader) is there with nothing in it, under its stored name.
 */
export function servedAreasMenu(served: unknown, stored: unknown): Menu {
  const copies = new Map(areasMenu(served).map((area) => [idOf(area), area]));
  return areasMenu(stored).map((area) => copies.get(idOf(area)) ?? { ...area, children: [] });
}

/**
 * The tree with an id of its own on every entry: an entry without one, or
 * with one an earlier entry holds, gets `nav_item_<n>`, the first `n` from 1
 * that no entry of the tree holds. The answer is the tree given when every
 * entry already has an id of its own. The save never writes such an id: it
 * finds the stored entry behind it (`storedKeyer`).
 */
export function withEntryIds(menu: Menu): Menu {
  const taken = new Set(entryIdsOf(menu));
  let next = 1;
  let changed = false;
  const seen = new Set<string>();
  const fresh = () => {
    while (taken.has(`nav_item_${next}`)) next += 1;
    const id = `nav_item_${next}`;
    taken.add(id);
    return id;
  };
  const walk = (entries: Menu): Menu => {
    // A level keeps its ids before what it holds: an area never loses its own to an entry.
    const kept = entries.map((entry) => {
      const id = idOf(entry);
      if (!id || seen.has(id)) return null;
      seen.add(id);
      return id;
    });
    const next = entries.map((entry, i) => {
      const id = kept[i];
      const kids = Array.isArray(entry.children) ? walk(entry.children as Menu) : null;
      if (id && (kids === null || kids === entry.children)) return entry;
      changed = true;
      return { ...entry, ...(id ? {} : { id: fresh() }), ...(kids ? { children: kids } : {}) };
    });
    return next.every((entry, i) => entry === entries[i]) ? entries : next;
  };
  const answer = walk(menu);
  return changed ? answer : menu;
}

/**
 * The menu with each level, at every depth, in the order the sidebar draws it
 * (objectstack#36591): through `inMenuOrder`, the menu's own rule (`order`
 * ascending, an absent `order` as `0`, ties in array order). A level already
 * in that order (one whose entries carry no `order`, say) is the same array,
 * and an entry whose children are already in it is the same object.
 */
export function inShownOrder(menu: Menu): Menu {
  const sorted = inMenuOrder(menu as ReadonlyArray<MenuEntry & { order?: number }>).map(([entry]) => {
    if (!Array.isArray(entry.children)) return entry;
    const kids = inShownOrder(entry.children as Menu);
    return kids === entry.children ? entry : { ...entry, children: kids };
  });
  return sorted.every((entry, i) => entry === menu[i]) ? menu : sorted;
}

/**
 * The menu with `order` written as each entry's place in its level, at every
 * depth (objectstack#36591): a level in which any entry carries `order` has
 * every entry numbered `0`, `1`, … in array order, so the sidebar's sort
 * (`order` ascending) draws the level as the array reads. A level in which no
 * entry carries `order` is left without it, so a menu authored by array order
 * gains no key. An entry already holding its number is the same object.
 */
export function withOrderRewritten(menu: Menu): Menu {
  const numbered = menu.some((entry) => entry.order !== undefined);
  const next = menu.map((entry, i) => {
    let out: MenuEntry = entry;
    if (Array.isArray(entry.children)) {
      const kids = withOrderRewritten(entry.children as Menu);
      if (kids !== entry.children) out = { ...out, children: kids };
    }
    if (numbered && out.order !== i) out = { ...out, order: i };
    return out;
  });
  return next.every((entry, i) => entry === menu[i]) ? menu : next;
}

/** A new entry id no entry of `menu` holds. */
export function newEntryId(menu: Menu, stem = 'nav_item'): string {
  const taken = new Set(entryIdsOf(menu));
  let n = 1;
  while (taken.has(`${stem}_${n}`)) n += 1;
  return `${stem}_${n}`;
}

/** Where the entry `id` sits, or `null` when no entry has it. */
export function placeOf(menu: Menu, id: string): MenuPlace | null {
  const walk = (entries: Menu, parentId: string | null): MenuPlace | null => {
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if (idOf(entry) === id) return { parentId, index: i };
      if (isGroup(entry)) {
        const found = walk(childrenOf(entry), idOf(entry));
        if (found) return found;
      }
    }
    return null;
  };
  return walk(menu, null);
}

/** The entry `id`, or `null`. */
export function entryOf(menu: Menu, id: string): MenuEntry | null {
  const place = placeOf(menu, id);
  return place ? siblingsAt(menu, place.parentId)?.[place.index] ?? null : null;
}

/** The entries of the group `parentId` (the top level for `null`), or `null` when there is no such group. */
export function siblingsAt(menu: Menu, parentId: string | null): Menu | null {
  if (parentId === null) return menu;
  const group = entryOf(menu, parentId);
  return group && isGroup(group) ? childrenOf(group) : null;
}

/** `menu` with the entries of the group `parentId` (the top level for `null`) replaced. */
function withSiblings(menu: Menu, parentId: string | null, entries: Menu): Menu {
  if (parentId === null) return entries;
  const walk = (list: Menu): Menu =>
    list.map((entry) => {
      if (!isGroup(entry)) return entry;
      if (idOf(entry) === parentId) return { ...entry, children: entries };
      const kids = childrenOf(entry);
      const next = walk(kids);
      return next === kids || next.every((e, i) => e === kids[i]) ? entry : { ...entry, children: next };
    });
  return walk(menu);
}

/** Every group of the menu, in reading order, with its depth (0 for a top-level group). */
export function groupsOf(menu: Menu): Array<{ id: string; entry: MenuEntry; depth: number }> {
  const out: Array<{ id: string; entry: MenuEntry; depth: number }> = [];
  const walk = (entries: Menu, depth: number) => {
    for (const entry of entries) {
      const id = idOf(entry);
      if (isGroup(entry) && id) {
        out.push({ id, entry, depth });
        walk(childrenOf(entry), depth + 1);
      }
    }
  };
  walk(menu, 0);
  return out;
}

/** `menu` without the entry `id` (and, for a group, what it holds). */
export function removeEntry(menu: Menu, id: string): Menu {
  const place = placeOf(menu, id);
  if (!place) return menu;
  const siblings = siblingsAt(menu, place.parentId) ?? [];
  return withSiblings(menu, place.parentId, siblings.filter((_, i) => i !== place.index));
}

/** `menu` with `entry` put in the group `parentId` (the top level for `null`) at `index`, clamped to the group's ends. */
export function insertEntry(menu: Menu, parentId: string | null, index: number, entry: MenuEntry): Menu {
  const siblings = siblingsAt(menu, parentId);
  if (!siblings) return menu;
  const at = Math.max(0, Math.min(index, siblings.length));
  return withSiblings(menu, parentId, [...siblings.slice(0, at), entry, ...siblings.slice(at)]);
}

/** `menu` with the entry `id` moved one place up (`-1`) or down (`1`) among its group's entries. */
export function moveBy(menu: Menu, id: string, delta: -1 | 1): Menu {
  const place = placeOf(menu, id);
  if (!place) return menu;
  const siblings = siblingsAt(menu, place.parentId) ?? [];
  const to = place.index + delta;
  if (to < 0 || to >= siblings.length) return menu;
  const next = [...siblings];
  [next[place.index], next[to]] = [next[to], next[place.index]];
  return withSiblings(menu, place.parentId, next);
}

/** Whether the entry `id` can move up (`-1`) or down (`1`) in its group. */
export function canMoveBy(menu: Menu, id: string, delta: -1 | 1): boolean {
  const place = placeOf(menu, id);
  if (!place) return false;
  const to = place.index + delta;
  return to >= 0 && to < (siblingsAt(menu, place.parentId)?.length ?? 0);
}

/** Whether `groupId` is `id` itself or a group inside it: an entry cannot move into itself. */
function holds(menu: Menu, id: string, groupId: string): boolean {
  if (id === groupId) return true;
  const entry = entryOf(menu, id);
  if (!entry || !isGroup(entry)) return false;
  return placeOf(childrenOf(entry), groupId) !== null;
}

/**
 * `menu` with the entry `id` moved to the group `parentId` (the top level for
 * `null`) at `index` of that group as it reads AFTER the entry has left its
 * old place (`Infinity` for its end). A move into the entry itself is no move.
 */
export function moveEntry(menu: Menu, id: string, parentId: string | null, index: number): Menu {
  const entry = entryOf(menu, id);
  if (!entry) return menu;
  if (parentId !== null && holds(menu, id, parentId)) return menu;
  const without = removeEntry(menu, id);
  if (!siblingsAt(without, parentId)) return menu;
  return insertEntry(without, parentId, index, entry);
}

/**
 * `menu` with a new top-level group `groupId`, named `label`, holding the
 * entry `id` alone (objectstack#43573). The group takes the place of a
 * top-level entry; for an entry in a group it follows the top-level group
 * that holds it. In an app with areas the top level is that of the entry's
 * area, `root`.
 */
export function moveToNewGroup(menu: Menu, id: string, groupId: string, label: string, root: string | null = null): Menu {
  const place = placeOf(menu, id);
  if (!place) return menu;
  let top = place;
  while (top.parentId !== root) {
    if (top.parentId === null) return menu;
    const holder = placeOf(menu, top.parentId);
    if (!holder) return menu;
    top = holder;
  }
  const at = place.parentId === root ? top.index : top.index + 1;
  return moveEntry(insertEntry(menu, root, at, { id: groupId, type: 'group', label, children: [] }), id, groupId, 0);
}

/** `menu` with `patch` merged into the entry `id`; a key patched to `undefined` is removed. */
export function patchEntry(menu: Menu, id: string, patch: Record<string, unknown>): Menu {
  const place = placeOf(menu, id);
  if (!place) return menu;
  const siblings = siblingsAt(menu, place.parentId) ?? [];
  const next: Record<string, unknown> = { ...siblings[place.index], ...patch };
  for (const [key, value] of Object.entries(patch)) if (value === undefined) delete next[key];
  return withSiblings(
    menu,
    place.parentId,
    siblings.map((e, i) => (i === place.index ? next : e)),
  );
}

/**
 * What an entry opens, as one key per thing: `object/<name>`,
 * `view/<view name>` (an object entry that lands on a view), `dashboard/`,
 * `report/`, `page/`, `url/`; `null` for a group, a separator or an entry
 * that names no target. The picker compares these only with each other
 * (`targetKeyFor`); they are no cache key, and are spelled with `/` so they
 * never read as the data adapter's `view:` keys.
 */
export function targetKeyOf(entry: MenuEntry): string | null {
  const str = (key: string) => (typeof entry[key] === 'string' && entry[key] ? (entry[key] as string) : null);
  switch (entry.type) {
    case 'object': {
      const view = str('viewName');
      const object = str('objectName');
      // A view is named `<object>.<key>`; an entry may name it by its key
      // alone (`viewName: 'my_projects'`, as HotCRM's menus do), which is
      // the same view of its own object.
      if (view) return `view/${view.includes('.') || !object ? view : `${object}.${view}`}`;
      // An entry that opens a record or a form is not the object's list.
      return object && !str('recordId') && !str('form') ? `object/${object}` : null;
    }
    case 'dashboard':
      return str('dashboardName') ? `dashboard/${str('dashboardName')}` : null;
    case 'report':
      return str('reportName') ? `report/${str('reportName')}` : null;
    case 'page':
      return str('pageName') ? `page/${str('pageName')}` : null;
    case 'url':
      return str('url') ? `url/${str('url')}` : null;
    default:
      return null;
  }
}

/** Every target the menu opens ({@link targetKeyOf}), at every depth. */
export function menuTargets(menu: Menu): Set<string> {
  const out = new Set<string>();
  const walk = (entries: Menu) => {
    for (const entry of entries) {
      const key = targetKeyOf(entry);
      if (key) out.add(key);
      walk(childrenOf(entry));
    }
  };
  walk(menu);
  return out;
}

/**
 * The menu entry that opens `name` of `kind`, with `id`; a link takes its
 * `label` and `url`. The AI inquiry page takes `name` as its label and
 * `params` as its copy (`AiChatNavParamsSchema`), none when absent.
 */
export function entryFor(
  kind: MenuTargetKind,
  name: string,
  id: string,
  link?: { label: string; url: string },
  params?: AiChatNavParams,
): MenuEntry {
  switch (kind) {
    case 'object':
      return { id, type: 'object', objectName: name };
    case 'view': {
      // A view item is named `<object>.<key>`.
      const dot = name.indexOf('.');
      return { id, type: 'object', objectName: dot > 0 ? name.slice(0, dot) : name, viewName: name };
    }
    case 'dashboard':
      return { id, type: 'dashboard', dashboardName: name };
    case 'report':
      return { id, type: 'report', reportName: name };
    case 'page':
      return { id, type: 'page', pageName: name };
    case 'url':
      return { id, type: 'url', label: link?.label ?? name, url: link?.url ?? name };
    case 'aiChat':
      return {
        id,
        type: 'component',
        label: name,
        icon: 'sparkles',
        componentRef: AI_CHAT_COMPONENT_REF,
        ...(params ? { params } : {}),
      };
  }
}

/** Whether the entry is the app's AI inquiry page: a `component` entry of `componentRef` `ai:chat`. */
export function isAiChatEntry(entry: MenuEntry): boolean {
  return entry.type === 'component' && entry.componentRef === AI_CHAT_COMPONENT_REF;
}

/** Every AI inquiry page entry of the menu, at every depth. */
function aiChatEntriesOf(menu: Menu): MenuEntry[] {
  const out: MenuEntry[] = [];
  const walk = (entries: Menu) => {
    for (const entry of entries) {
      if (isAiChatEntry(entry)) out.push(entry);
      walk(childrenOf(entry));
    }
  };
  walk(menu);
  return out;
}

/**
 * Whether the picker offers 「AI inquiry」 (objectstack#37832): only while the
 * app would still have no AI inquiry page after the save, so the picker
 * agrees with the spec's one-per-app rule (`checkAppSingleAiChatEntry`).
 *
 * Not offered when `menu` (the staged menu, at any depth) holds one, nor
 * when `stored` (the app's navigation as stored) holds one the reader was not
 * shown: such an entry is not in `served`, so the save keeps it. A stored one
 * the reader was shown counts through `menu` alone, so removing it in the
 * mode offers the kind again. `undefined` (the stored menu not read yet):
 * not offered, since the answer is not known; `null` (the read failed): the
 * staged menu alone, as the save refuses anyway.
 */
export function aiChatOffered(menu: Menu, served: Menu, stored: Menu | null | undefined): boolean {
  if (stored === undefined) return false;
  if (aiChatEntriesOf(menu).length > 0) return false;
  if (stored === null) return true;
  const shown = new Set(storedEntriesById(served, stored).values());
  return aiChatEntriesOf(stored).every((entry) => shown.has(entry));
}

/**
 * `menu` with the entry `id` made the app's home (objectstack#37832,
 * 「Set as home」): moved to the first place of the top level, and nothing
 * else; `landing` is never written. The home follows the app's landing rule
 * (ui ADR-0057 Amendment A4): a declared `landing` comes first; with none,
 * from 768 px up the first entry shown lands; below 768 px the app root is
 * the app's menu, where the entry is its first row.
 */
export function asHome(menu: Menu, id: string, root: string | null = null): Menu {
  return moveEntry(menu, id, root, 0);
}

/**
 * Whether 「Set as home」 has something to do for the entry `id`: it is not
 * already the first entry of the top level. An app with areas opens on the
 * first entry of its first area, so there only an entry of that area can be
 * made the home by a move within its own menu, `root`.
 */
export function canBeHome(menu: Menu, id: string, root: string | null = null): boolean {
  if (root !== null && idOf(menu[0] ?? {}) !== root) return false;
  const place = placeOf(menu, id);
  return !!place && (place.parentId !== root || place.index > 0);
}

/**
 * The AI inquiry page's copy as the form holds it (objectstack#37832): each
 * text as typed, and the suggested questions one per line.
 */
export interface AiChatForm {
  readonly title: string;
  readonly subtitle: string;
  readonly placeholder: string;
  readonly suggestions: string;
}

/** The fields of {@link AiChatForm}, each named for the `params` key it writes. */
export type AiChatFormField = keyof AiChatForm;

/** What the form says of a field the schema refuses: the issue's code and, for a bound, its limit. */
export interface AiChatFormIssue {
  readonly field: AiChatFormField;
  readonly code: string;
  readonly origin?: string;
  readonly maximum?: number;
  readonly message: string;
}

/** The form's answer: the params to store (`undefined` for none), or the issues the schema raised. */
export type AiChatFormVerdict =
  | { readonly ok: true; readonly params: AiChatNavParams | undefined }
  | { readonly ok: false; readonly issues: readonly AiChatFormIssue[] };

/**
 * The `params` the form writes, judged by `AiChatNavParamsSchema`
 * (objectstack#37832): each text trimmed, and a field left empty left out, so
 * the page draws its default copy for it; the suggestions are the non-empty
 * lines. A form with every field empty writes no `params`. Whatever the
 * schema refuses, the form refuses, field by field.
 */
export function aiChatParamsOf(form: AiChatForm): AiChatFormVerdict {
  const params: Record<string, unknown> = {};
  for (const key of ['title', 'subtitle', 'placeholder'] as const) {
    const text = form[key].trim();
    if (text) params[key] = text;
  }
  const suggestions = form.suggestions
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  if (suggestions.length > 0) params.suggestions = suggestions;
  if (Object.keys(params).length === 0) return { ok: true, params: undefined };
  const verdict = AiChatNavParamsSchema.safeParse(params);
  if (verdict.success) return { ok: true, params: verdict.data };
  return {
    ok: false,
    issues: verdict.error.issues.map((issue) => {
      const bound = issue as { origin?: unknown; maximum?: unknown };
      return {
        field: String(issue.path[0]) as AiChatFormField,
        code: issue.code,
        ...(typeof bound.origin === 'string' ? { origin: bound.origin } : {}),
        ...(typeof bound.maximum === 'number' ? { maximum: bound.maximum } : {}),
        message: issue.message,
      };
    }),
  };
}

/**
 * The form an entry's `params` fill: a record the schema takes, else an
 * empty form (the spec refuses a malformed record when the app is saved, so
 * one is never salvaged key by key).
 */
export function aiChatFormOf(params: unknown): AiChatForm {
  const verdict = params === undefined ? null : AiChatNavParamsSchema.safeParse(params);
  const copy = verdict?.success ? verdict.data : {};
  return {
    title: copy.title ?? '',
    subtitle: copy.subtitle ?? '',
    placeholder: copy.placeholder ?? '',
    suggestions: (copy.suggestions ?? []).join('\n'),
  };
}

/** The {@link targetKeyOf} key the picker's row `name` of `kind` would add. */
export function targetKeyFor(kind: MenuTargetKind, name: string): string {
  return `${kind}/${name}`;
}

/** An entry's own keys, its `children` left out: what a patch compares. */
function ownKeys(entry: MenuEntry): Record<string, unknown> {
  const { children: _children, ...own } = entry as Record<string, unknown>;
  return own;
}

interface Located {
  readonly entry: MenuEntry;
  readonly parentId: string | null;
}

function locate(menu: Menu, keyOf: (entry: MenuEntry) => string | null): Map<string, Located> {
  const out = new Map<string, Located>();
  const walk = (entries: Menu, parentId: string | null) => {
    for (const entry of entries) {
      const key = keyOf(entry);
      if (key) out.set(key, { entry, parentId });
      if (isGroup(entry)) walk(childrenOf(entry), key);
    }
  };
  walk(menu, null);
  return out;
}

/**
 * The key of each stored entry: the id of its served copy, or `null` for a
 * stored entry the reader was never shown.
 *
 * A stored entry with an id is keyed by it only when the served entry of that
 * id is the same thing (the same type and target): the editor gives served
 * entries without an id the first free `nav_item_<n>` of what the reader was
 * shown (`withEntryIds`), which a stored entry pruned from the reader can
 * already hold. Of several stored entries of one id (two areas may each list
 * the same entry, objectstack#46246), only the one in the served entry's own
 * group is taken; the others are matched as entries without an id are, since
 * the editor gave their served copies an id of its own (`withEntryIds`).
 * A stored entry without an id is matched to an unmatched served
 * entry by its group, type and target, in order; an id-less entry is served
 * with its stored keys (only an entry with an id is translated), so among
 * such twins the one whose keys are its own is taken first ({@link servedAs},
 * objectstack#36538): a twin the reader was not shown (one with other
 * `requiredPermissions`, say) never takes the shown one's key.
 */
interface StoredKeyer {
  (entry: MenuEntry): string | null;
  /** Give `copy`, a rebuilt or inserted entry, the key `key`. */
  alias(copy: MenuEntry, key: string | null): MenuEntry;
}

function sameThing(a: MenuEntry, b: MenuEntry): boolean {
  return a.type === b.type && targetKeyOf(a) === targetKeyOf(b);
}

/**
 * Whether the served entry `served` carries the own keys of the stored entry
 * `stored`, its `id` (which the editor gives an entry without one) and its
 * `children` (which the server prunes) left out (objectstack#36538).
 */
function servedAs(stored: MenuEntry, served: MenuEntry): boolean {
  const { id: _a, ...a } = ownKeys(stored);
  const { id: _b, ...b } = ownKeys(served);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) return false;
  return true;
}

function storedKeyer(served: Menu, stored: Menu): StoredKeyer {
  const servedAt = locate(served, idOf);
  const keys = new Map<MenuEntry, string>();
  const matched = new Set<string>();
  const give = (entry: MenuEntry, key: string) => {
    keys.set(entry, key);
    matched.add(key);
  };
  const flat = (entries: Menu): MenuEntry[] => entries.flatMap((entry) => [entry, ...(isGroup(entry) ? flat(childrenOf(entry)) : [])]);
  const all = flat(stored);
  /** The served copy that has the stored entry's own id and opens the same. */
  const copyOf = (entry: MenuEntry): string | null => {
    const id = idOf(entry);
    const copy = id ? servedAt.get(id) : undefined;
    return id && copy && sameThing(copy.entry, entry) ? id : null;
  };
  /** The served ids that are an entry's own; any other is one the editor gave (`withEntryIds`). */
  const own = new Set(all.map(copyOf).filter((id): id is string => id !== null));
  const once = new Set<string>();
  const repeated = new Set(entryIdsOf(stored).filter((id) => once.has(id) || !once.add(id)));
  // Each level claims its twins carrying their own keys first, in order, and
  // only then the rest, so a twin not shown never takes a shown one's key.
  const claim = (entries: Menu, parentId: string | null, given: boolean) => {
    for (const exact of [true, false]) {
      for (const entry of entries) {
        // One with an id of its own was looked for by it; only a repeated id is left to claim.
        const id = idOf(entry);
        if (keys.has(entry) || (id && !repeated.has(id))) continue;
        for (const [key, s] of servedAt) {
          if (matched.has(key) || (given && own.has(key))) continue;
          if (s.parentId !== parentId || !sameThing(s.entry, entry) || (exact && !servedAs(entry, s.entry))) continue;
          give(entry, key);
          break;
        }
      }
    }
  };
  // Group by group from the top: a group's key is known before what it holds
  // is looked for, so an entry is never taken for the one of its id in a group
  // of the same id elsewhere. A group never shown holds nothing to match.
  const inPlace = (entries: Menu, parentId: string | null, given: boolean) => {
    // Of two entries of one id in one group, the one shown is the one its keys say.
    for (const exact of [true, false]) {
      for (const entry of entries) {
        const id = copyOf(entry);
        if (!id || keys.has(entry) || matched.has(id)) continue;
        const copy = servedAt.get(id)!;
        if (copy.parentId === parentId && (!exact || servedAs(entry, copy.entry))) give(entry, id);
      }
    }
    claim(entries, parentId, given);
    for (const entry of entries) {
      const key = keys.get(entry);
      if (key && isGroup(entry)) inPlace(childrenOf(entry), key, given);
    }
  };
  inPlace(stored, null, true);
  // A shown entry somebody has moved since is found by its id wherever it is;
  // of several that could be it none is taken, since the wrong one may be hidden.
  const elsewhere = new Map<string, MenuEntry[]>();
  for (const entry of all) {
    const id = copyOf(entry);
    if (id && !keys.has(entry) && !matched.has(id)) elsewhere.set(id, [...(elsewhere.get(id) ?? []), entry]);
  }
  elsewhere.forEach((found, id) => {
    if (found.length === 1) give(found[0], id);
  });
  inPlace(stored, null, false);
  // What a group moved into one never shown holds.
  for (const entry of all) {
    const key = keys.get(entry);
    if (key && isGroup(entry)) inPlace(childrenOf(entry), key, false);
  }
  const keyOf = ((entry: MenuEntry) => keys.get(entry) ?? null) as StoredKeyer;
  keyOf.alias = (copy, key) => {
    if (key) keys.set(copy, key);
    return copy;
  };
  return keyOf;
}

/** The stored entry behind each served entry, by the served entry's id. */
export function storedEntriesById(served: Menu, stored: Menu): Map<string, MenuEntry> {
  const keyOf = storedKeyer(served, stored);
  const out = new Map<string, MenuEntry>();
  locate(stored, keyOf).forEach((located, id) => out.set(id, located.entry));
  return out;
}

/**
 * The served entries that keep their place: in the same group, and in the
 * longest run of that group's entries whose order the edits kept (so a
 * removal or an addition beside an entry does not move it, and of two
 * entries swapped one is moved, the later one in the served order). Only
 * the entries `counted` holds take part: an entry of another package's is
 * neither moved nor a reason to move one.
 */
function staysInOrder(served: Map<string, Located>, edited: Map<string, Located>, counted: (id: string) => boolean): Set<string> {
  const groups = new Map<string | null, { was: string[]; now: string[] }>();
  const groupOf = (parentId: string | null) => {
    let g = groups.get(parentId);
    if (!g) groups.set(parentId, (g = { was: [], now: [] }));
    return g;
  };
  served.forEach((was, id) => {
    if (counted(id) && edited.get(id)?.parentId === was.parentId) groupOf(was.parentId).was.push(id);
  });
  edited.forEach((now, id) => {
    if (counted(id) && served.get(id)?.parentId === now.parentId) groupOf(now.parentId).now.push(id);
  });
  const out = new Set<string>();
  groups.forEach(({ was, now }) => {
    // The longest common subsequence of the two orders.
    const n = was.length;
    const m = now.length;
    const len: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        len[i][j] = was[i] === now[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
      }
    }
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (was[i] === now[j]) {
        out.add(was[i]);
        i += 1;
        j += 1;
      } else if (len[i + 1][j] > len[i][j + 1]) i += 1;
      else j += 1;
    }
  });
  return out;
}

/**
 * `menu` with each own entry that sits in or after the run of another
 * package's entries closing its level in `served` put just before that run,
 * at every depth (objectstack#36538, review N10). Those entries are appended
 * when the app is served, so an own entry at or past them is stored, and
 * served, before them; an entry the editor put there before it knew which
 * entries are another package's is drawn where the save puts it. `foreign`
 * tells another package's entry by its id. The answer is `menu` itself when
 * no entry moves.
 */
export function withOwnBeforeForeignRuns(menu: Menu, served: Menu, foreign: (id: string) => boolean): Menu {
  const isForeign = (entry: MenuEntry) => {
    const id = idOf(entry);
    return !!id && foreign(id);
  };
  const walk = (entries: Menu, parentId: string | null): Menu => {
    let next: Menu = entries.map((entry) => {
      if (!isGroup(entry)) return entry;
      const kids = childrenOf(entry);
      const fixed = walk(kids, idOf(entry));
      return fixed === kids ? entry : { ...entry, children: fixed };
    });
    if (next.every((entry, i) => entry === entries[i])) next = entries;
    const shown = siblingsAt(served, parentId) ?? [];
    let start = shown.length;
    while (start > 0 && isForeign(shown[start - 1])) start -= 1;
    const run = new Set(shown.slice(start).map(idOf));
    const first = next.findIndex((entry) => run.has(idOf(entry)));
    if (first < 0) return next;
    const after = next.slice(first);
    const own = after.filter((entry) => !isForeign(entry));
    if (own.length === 0) return next;
    return [...next.slice(0, first), ...own, ...after.filter(isForeign)];
  };
  return walk(menu, null);
}

/**
 * The edits made to `served` (the tree the editor was seeded from, every
 * entry with an id) that turned it into `edited`, applied by entry id to
 * `stored`, the app's navigation as stored (objectstack#36363).
 *
 * The served tree is not what is stored: its labels are translated for the
 * reader's language (`translateApp`), and entries the reader may not open
 * are pruned from it (`filterNav`). So the save never writes it back. It
 * writes `stored` with the edits replayed on it:
 *
 * - an entry `edited` no longer holds is removed;
 * - an entry `edited` adds is put in its group after the entry before it; an
 *   added group is put in empty, and what it holds follows it there, a stored
 *   entry with its stored keys (objectstack#43573);
 * - an entry moved (to another group, or out of the order its group's other
 *   entries kept, `staysInOrder`) is taken out and put back after the entry
 *   before it in `edited`, its stored keys kept;
 * - an entry whose own keys changed (a rename, an icon) has those keys
 *   written, and only those: a key it did not change keeps its stored value.
 *
 * Every other stored entry, one the reader was never shown included, stays
 * where it was and is the same object. Stored entries are matched to their
 * served copies by `storedKeyer`.
 *
 * Nothing the stored menu does not hold is ever written from its served
 * copy: an entry another package puts into the menu (`navigationContributions`,
 * appended when the app is served), or one that has left the stored menu
 * since the editor read it, is not moved, patched or written, and takes no
 * part in the order comparison. Only an entry `served` does not hold is an
 * addition; one whose id a stored entry already holds is written under a
 * fresh `nav_item_<n>` that neither menu holds, and `writtenAs`, when given,
 * is told so (the edited id, then the id written), so what is keyed by the
 * entry's id elsewhere (its translation, objectstack#36504) follows it.
 *
 * With `areas` (objectstack#46246) the trees are {@link areasMenu}'s, and an
 * entry put at the end of another area's menu goes to the end of it as
 * stored, after the entries this reader is not shown. `reserved` holds ids of
 * the app outside the three trees, which no added entry may take either.
 *
 * `into` names, for an area `edited` no longer holds, the area its entries went
 * to: what the reader was not shown of it goes to the end of that one.
 *
 * `named` holds the served ids of entries something is about to be stored by
 * the id of (a translated name): one stored without an id is given one, and
 * `writtenAs` told it.
 */
export function rebaseMenuEdits(
  served: Menu,
  edited: Menu,
  stored: Menu,
  writtenAs?: Map<string, string>,
  {
    areas = false,
    reserved = [],
    named = new Set(),
    into = {},
  }: {
    readonly areas?: boolean;
    readonly reserved?: Iterable<string>;
    readonly named?: ReadonlySet<string>;
    readonly into?: Readonly<Record<string, string>>;
  } = {},
): Menu {
  const keyOf = storedKeyer(served, stored);
  const s = locate(served, idOf);
  const e = locate(edited, idOf);
  const storedKeys = new Set(locate(stored, keyOf).keys());
  /** A served entry the stored menu does not hold: never written from its served copy. */
  const foreign = (id: string) => s.has(id) && !storedKeys.has(id);
  const removed = new Set([...s.keys()].filter((id) => !e.has(id)));
  const stays = staysInOrder(s, e, (id) => !foreign(id));
  const placed: string[] = [];
  const patches = new Map<string, Record<string, unknown>>();
  e.forEach((now, id) => {
    const was = s.get(id);
    if (!was) {
      placed.push(id);
      return;
    }
    if (foreign(id)) return;
    if (!stays.has(id)) placed.push(id);
    const before = ownKeys(was.entry);
    const after = ownKeys(now.entry);
    const patch: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) patch[key] = after[key];
    }
    if (Object.keys(patch).length > 0) patches.set(id, patch);
  });
  const lifted = new Set(placed);

  // The ids a written entry may not take: every id either menu holds.
  const heldIds = new Set<string>([...reserved, ...locate(stored, idOf).keys(), ...s.keys(), ...e.keys()]);
  let fresh = 1;
  const freshId = () => {
    while (heldIds.has(`nav_item_${fresh}`)) fresh += 1;
    const id = `nav_item_${fresh}`;
    heldIds.add(id);
    return id;
  };
  // The stored entries a moved one takes along, by key, each with its patch.
  const taken = new Map<string, MenuEntry>();
  const patched = (entry: MenuEntry, key: string | null): MenuEntry => {
    const patch = key ? patches.get(key) : undefined;
    const unnamed = key !== null && named.has(key) && !idOf(entry);
    if (!patch && !unnamed) return entry;
    const next: Record<string, unknown> = { ...(unnamed ? { id: freshId() } : {}), ...entry, ...patch };
    if (unnamed) writtenAs?.set(key, String(next.id));
    for (const [k, v] of Object.entries(patch ?? {})) if (v === undefined) delete next[k];
    return keyOf.alias(next, key);
  };
  /** What is left of an area that was deleted into another, by the area it goes to. */
  const leftOf: Array<{ readonly to: string; readonly entries: Menu }> = [];
  const strip = (entries: Menu): Menu => {
    const out: MenuEntry[] = [];
    let changed = false;
    for (const entry of entries) {
      const key = keyOf(entry);
      if (key && removed.has(key)) {
        // Walked with no heir too: what was moved out of it is taken along from here.
        const entries = strip(childrenOf(entry));
        const to = heirOf(key, into, (id) => e.has(id));
        if (to !== undefined) leftOf.push({ to, entries });
        changed = true;
        continue;
      }
      let next = entry;
      if (isGroup(entry)) {
        const kids = childrenOf(entry);
        const kept = strip(kids);
        if (kept !== kids) next = keyOf.alias({ ...entry, children: kept }, key);
      }
      next = patched(next, key);
      if (key && lifted.has(key)) {
        taken.set(key, next);
        changed = true;
        continue;
      }
      if (next !== entry) changed = true;
      out.push(next);
    }
    return changed ? out : entries;
  };
  let result = strip(stored);

  // Put each placed entry back, in the edited tree's reading order, after the
  // nearest entry before it in `edited` that the result holds.
  const holdsKey = (menu: Menu, key: string) => {
    const walk = (entries: Menu): boolean => entries.some((x) => keyOf(x) === key || (isGroup(x) && walk(childrenOf(x))));
    return walk(menu);
  };
  const indexIn = (entries: Menu, key: string) => entries.findIndex((x) => keyOf(x) === key);
  const groupEntries = (menu: Menu, parentId: string | null): Menu | null => {
    if (parentId === null) return menu;
    let found: Menu | null = null;
    const walk = (entries: Menu) => {
      for (const x of entries) {
        if (found) return;
        if (keyOf(x) === parentId && isGroup(x)) found = childrenOf(x);
        else if (isGroup(x)) walk(childrenOf(x));
      }
    };
    walk(menu);
    return found;
  };
  const replaceGroup = (menu: Menu, parentId: string | null, entries: Menu): Menu => {
    if (parentId === null) return entries;
    return menu.map((x) => {
      if (!isGroup(x)) return x;
      if (keyOf(x) === parentId) return keyOf.alias({ ...x, children: entries }, parentId);
      const kids = childrenOf(x);
      const next = replaceGroup(kids, parentId, entries);
      return next === kids || next.every((k, i) => k === kids[i]) ? x : keyOf.alias({ ...x, children: next }, keyOf(x));
    });
  };
  const editedSiblings = (parentId: string | null): string[] => {
    const group = parentId === null ? edited : siblingsAt(edited, parentId) ?? [];
    return group.map((x) => idOf(x)).filter((x): x is string => !!x);
  };
  const isAreaLevel = (parentId: string | null) => parentId !== null && e.get(parentId)?.parentId === null;
  const storedIds = new Set([...reserved, ...locate(stored, idOf).keys()]);
  for (const id of placed) {
    const now = e.get(id)!;
    let entry: MenuEntry;
    if (taken.has(id)) entry = taken.get(id)!;
    else if (!s.has(id)) {
      const added = isGroup(now.entry) ? { ...now.entry, children: [] } : now.entry;
      entry = keyOf.alias(storedIds.has(id) ? { ...added, id: freshId() } : added, id);
      if (entry.id !== id) writtenAs?.set(id, String(entry.id));
    }
    else continue;
    // A group the stored menu lacks: the entry goes to the end of the top level.
    const lost = now.parentId !== null && !groupEntries(result, now.parentId);
    const parentId = lost ? null : now.parentId;
    const siblings = groupEntries(result, parentId) ?? [];
    const order = editedSiblings(now.parentId);
    // The end of an area's own menu, reached from outside it, alone or with others behind it.
    const incoming = (other: string) => s.get(other)?.parentId !== now.parentId;
    const toEnd = lost || (areas && isAreaLevel(now.parentId) && order.slice(order.indexOf(id)).every(incoming));
    let at = toEnd ? siblings.length : 0;
    for (let i = toEnd ? -1 : order.indexOf(id) - 1; i >= 0; i -= 1) {
      const before = indexIn(siblings, order[i]);
      if (before >= 0) {
        at = before + 1;
        break;
      }
    }
    if (holdsKey(result, id)) continue;
    result = replaceGroup(result, parentId, [...siblings.slice(0, at), entry, ...siblings.slice(at)]);
  }
  for (const { to, entries } of leftOf) {
    if (entries.length > 0) result = replaceGroup(result, to, [...(groupEntries(result, to) ?? []), ...entries]);
  }
  return result;
}

/**
 * Where a label the editor took is stored (objectstack#36504): the language it
 * was typed in, as the deployment names it (`locale`), and whether that is
 * the app's source language (`source`), the one its stored labels are in.
 */
export interface MenuLabelLanguage {
  readonly locale: string;
  readonly source: boolean;
}

/**
 * Whether a label typed in `language` for an entry goes to that language's
 * translation, not to the stored label (objectstack#36504, ruling (4) of
 * objectstack#36363 relaxed by it). The stored label is the app's own text, so
 * it takes only a label typed in the source language, and only where the
 * label shown is the stored one: an entry added in this session (`shown` is
 * `null`), or one whose served label (`translateApp`'s answer for the reader)
 * equals its stored label. Every other label is a translation: one typed in
 * another language, and one typed over a translation shown in the source
 * language, which the stored label would never reach. An entry the stored
 * menu does not hold (`stored` absent) has no stored label to take it.
 */
export function labelGoesToTranslation(
  language: MenuLabelLanguage,
  shown: MenuEntry | null,
  stored: MenuEntry | null | undefined,
): boolean {
  if (!language.source) return true;
  if (!shown) return false;
  if (!stored) return true;
  return JSON.stringify(shown.label) !== JSON.stringify(stored.label);
}

/** The label edits of a menu that are translations, and the menu left to store. */
export interface MenuLabelSplit {
  /**
   * `edited` with each translated label put back as served (an added entry's
   * taken off), and each label stored over an inline locale map merged into
   * that map (objectstack#36876).
   */
  readonly navigation: Menu;
  /** The translated labels, by the edited entry's id; `null` drops the entry's translation. */
  readonly labels: ReadonlyMap<string, string | null>;
}

/**
 * Whether a translated name of `entry` is its stored label too, until the
 * source language gives it one (objectstack#47838): it has no stored label, and
 * nothing it opens has a name to show in its place. A link would show its
 * address, a group its id, the AI inquiry page its component's name. This
 * narrows ruling (4) of objectstack#36363, that the stored label holds text in
 * the source language only, for these three; a stored label, once there, is
 * never written from another language. `shown` is the served entry, `null` for
 * one added in this session; one shown but not in the stored menu is another
 * package's, and is not written.
 */
function needsStoredName(entry: MenuEntry, shown: MenuEntry | null, stored: MenuEntry | undefined): boolean {
  if (entry.type !== 'url' && !isGroup(entry) && !isAiChatEntry(entry)) return false;
  return stored ? !stored.label : !shown;
}

/**
 * Split the label edits that turned `served` into `edited` (objectstack#36504):
 * those {@link labelGoesToTranslation} sends to `language`'s translation come
 * out as `labels`, and the entry is put back with its served label, so the
 * stored label is never written from them; an entry added with a label typed
 * outside the source language is stored without one, its base label left
 * for the source language to set (review N5 of objectstack#36437), save one
 * that would then show its address or its id ({@link needsStoredName}): that
 * one stores the typed name as well (objectstack#47838). A cleared
 * name drops the entry's translation (`null`). `storedById` is the stored
 * entry behind each served one (`storedEntriesById`).
 *
 * A label that stays for the stored label over an inline locale map
 * (`{ en: 'Orders', 'zh-CN': '订单' }`) never replaces the map
 * (objectstack#36876): only the entry the editor showed in `shownIn`, the
 * session language each label was shown and typed in, takes the new name,
 * and a cleared name drops only that entry; every other language keeps its
 * text. The entry is the Studio nav editors' own choice (`renamedLabel` /
 * `clearedLabel`), never a second copy of it. A plain-string label is
 * replaced as before.
 *
 * `both` names the entries whose stored label and translation are one text
 * (objectstack#47973): a name typed for one stays in the menu and comes out
 * as a label too.
 */
export function splitLabelEdits(
  served: Menu,
  edited: Menu,
  storedById: ReadonlyMap<string, MenuEntry>,
  language: MenuLabelLanguage,
  shownIn: string,
  both: (id: string) => boolean = () => false,
): MenuLabelSplit {
  const s = locate(served, idOf);
  const labels = new Map<string, string | null>();
  const visit = (entries: Menu): Menu => {
    let changed = false;
    const out = entries.map((entry) => {
      let next = entry;
      if (isGroup(entry)) {
        const kids = childrenOf(entry);
        const kept = visit(kids);
        if (kept !== kids) next = { ...next, children: kept };
      }
      const id = idOf(entry);
      const was = id ? s.get(id)?.entry ?? null : null;
      const typed = (entry as Record<string, unknown>).label;
      const relabelled = was ? JSON.stringify(typed) !== JSON.stringify(was.label) : typed !== undefined;
      if (id && was && relabelled && both(id)) {
        labels.set(id, typeof typed === 'string' && typed ? typed : null);
      } else if (id && relabelled && labelGoesToTranslation(language, was, storedById.get(id))) {
        const text = typeof typed === 'string' && typed ? typed : null;
        // An entry added without a name has no translation to drop.
        if (text !== null || was) labels.set(id, text);
        const { label: _typed, ...rest } = next as Record<string, unknown>;
        if (text !== null && needsStoredName(entry, was, storedById.get(id))) next = { ...rest, label: text };
        // In its place, so an entry only relabelled reads as unchanged and the menu is not written.
        else next = was && was.label !== undefined ? { ...next, label: was.label } : rest;
      } else if (relabelled && was && isLocaleMap(was.label)) {
        // The stored label, shown as served: the served map is the stored one.
        const { label: _typed, ...rest } = next as Record<string, unknown>;
        const label =
          typeof typed === 'string' && typed
            ? renamedLabel(was.label as I18nLabel, typed, shownIn)
            : clearedLabel(was.label as I18nLabel, shownIn);
        next = label === undefined ? rest : { ...rest, label };
      }
      if (next !== entry) changed = true;
      return next;
    });
    return changed ? out : entries;
  };
  return { navigation: visit(edited), labels };
}

/** Whether a label is an inline locale map, not a plain string. */
function isLocaleMap(label: unknown): boolean {
  return !!label && typeof label === 'object' && !Array.isArray(label);
}
