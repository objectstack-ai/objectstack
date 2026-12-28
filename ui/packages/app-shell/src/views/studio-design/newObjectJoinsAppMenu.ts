// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A new object or report joins its package's app menu (objectstack#36748,
 * folded in by the maintainer's 「这张卡里一起做」; a new report since
 * objectstack#39530).
 *
 * The landing's 「新建应用」 door creates the app before any object exists, so
 * its menu starts empty. Only the top bar's Create app seeded a menu, from the
 * objects already there; nothing added a later object, and the app opened on
 * an empty screen. So Studio's 新建对象, once the object is live, adds it to
 * the menu of its package's app, and the report builder's first save does the
 * same for the new report, which no menu reached otherwise:
 *
 *   - only when the package has exactly ONE published app: with none there is
 *     no menu (Create app seeds one later); with several, which menu is the
 *     author's call, made in design mode;
 *   - an item stored in a customization package (`<base>.custom`, ADR-0146
 *     D3: a code-defined or installed app's, whose own package is read-only)
 *     joins a menu of its BASE, whose apps the pair does not hold
 *     (objectstack#40373, the zone owner's 「要,加进当前应用菜单」): the menu
 *     of the app the designer was opened from (`openedIn`) when it is one of
 *     the base's apps, else the base's one app by the rule above. The menu is
 *     saved as the base app's override, in that same pair (`saveAppMenu`);
 *   - only when no entry of that menu already opens the item;
 *   - an app whose menu is split in areas shows only those, so the item joins
 *     its one area, or none when it has several: which one is the author's
 *     call too, made in design mode (objectstack#46246);
 *   - through the design mode's menu save (`saveAppMenu`, objectstack#36363):
 *     the stored menu, the entry appended at the end, written as a draft
 *     under the first-write pin and published at once. A draft somebody left
 *     pending on the app is refused, never overwritten; a refused publish
 *     discards the draft the save wrote.
 *
 * The entry is the one a seeded menu carries (`buildAppSkeleton`): an object
 * or report entry with no `label`, so it shows the item's current label.
 *
 * This never undoes the item: a failure is answered to the caller, which
 * says so and leaves the menu to design mode.
 */

import {
  consoleAppMenuDoors,
  readStoredMenu,
  saveAppMenu,
  type AppMenuSaveDoors,
  type AppMenuSaveTexts,
} from '../../layout/designModeMenuSave.js';
import { areasMenu, withEntryIds, type Menu, type MenuEntry } from '../../layout/designModeMenuModel.js';
import { customizationBasePackageId } from '@objectstack/spec/browser-safe';
import type { I18nLabel } from '@objectstack/spec/ui';

/** What adding the new item to its package's app menu came to. */
export type AppMenuJoin =
  | { kind: 'added'; app: { name: string; label: I18nLabel } }
  | { kind: 'skipped'; why: 'no-app' | 'several-apps' | 'already-there' }
  /** The app has several areas: the item is in none of them, and only its author can say which (objectstack#46246). */
  | { kind: 'skipped'; why: 'several-areas'; app: { name: string; label: I18nLabel } }
  /** `app` is `null` when the package's apps could not be read, so which menu is unknown. */
  | { kind: 'failed'; app: { name: string; label: I18nLabel } | null; error: unknown };

/** The new item a menu entry opens: an object, or a report (objectstack#39530). */
export type AppMenuItem = { type: 'object'; objectName: string } | { type: 'report'; reportName: string };

/** The client the join reads the package's apps with and saves the menu through. */
export type AppMenuJoinClient = AppMenuSaveDoors['client'] & {
  list: (type: string, options: { packageId: string }) => Promise<unknown>;
};

/** Every entry of a menu, its groups' children included. */
function entriesOf(menu: Menu): MenuEntry[] {
  return menu.flatMap((entry) => [entry, ...(Array.isArray(entry.children) ? entriesOf(entry.children as Menu) : [])]);
}

/** The item's machine name. */
function nameOf(item: AppMenuItem): string {
  return item.type === 'object' ? item.objectName : item.reportName;
}

/** Whether the entry opens the item. */
function opens(entry: MenuEntry, item: AppMenuItem): boolean {
  return item.type === 'object'
    ? entry.type === 'object' && entry.objectName === item.objectName
    : entry.type === 'report' && entry.reportName === item.reportName;
}

/** The entry that opens `item`, with an id no entry of `menu` holds (`nav_NAME`, then `nav_NAME_2`, …). */
export function appMenuEntry(item: AppMenuItem, menu: Menu): MenuEntry {
  const taken = new Set(entriesOf(menu).map((e) => e.id).filter((id): id is string => typeof id === 'string'));
  const name = nameOf(item);
  let id = `nav_${name}`;
  for (let n = 2; taken.has(id); n++) id = `nav_${name}_${n}`;
  return { id, ...item };
}

/** The entry that opens `objectName`, with an id no entry of `menu` holds ({@link appMenuEntry}). */
export function objectMenuEntry(objectName: string, menu: Menu): MenuEntry {
  return appMenuEntry({ type: 'object', objectName }, menu);
}

/**
 * Add the new `item` to an app menu, by the rules above.
 *
 * `packageId` is the package the item is stored in. `openedIn` is the route
 * key (the app's name, or its package id, ADR-0048) of the app the designer
 * was opened from: the routed app of the report builder, the app page Studio
 * was entered from for Studio's 新建对象 (`readAppReturnPage`). It picks the
 * menu only for an item stored in a customization package (objectstack#40373).
 */
export async function addNewItemToAppMenu(
  client: AppMenuJoinClient,
  input: { packageId: string; item: AppMenuItem; openedIn?: string | null },
  texts: AppMenuSaveTexts,
  doors?: AppMenuSaveDoors,
): Promise<AppMenuJoin> {
  const { packageId, item, openedIn } = input;
  // objectstack#40373 — an item in a pair joins a menu of the pair's base: the
  // pair holds no app of its own, its base's app is the one it customizes.
  const base = customizationBasePackageId(packageId);
  const menuPackage = base ?? packageId;
  let listed: Array<Record<string, unknown>> | null;
  try {
    listed = (await client.list('app', { packageId: menuPackage })) as Array<Record<string, unknown>> | null;
  } catch (error) {
    // Which app's menu is unknown: answered, never thrown over the live item.
    return { kind: 'failed', app: null, error };
  }
  const apps = (listed ?? [])
    .filter((a) => typeof a?.name === 'string' && a.name)
    .map((a) => ({ name: String(a.name), label: (a.label ?? a.name) as I18nLabel }));
  if (apps.length === 0) return { kind: 'skipped', why: 'no-app' };
  // The app the designer was opened from, when it is one of the base's apps:
  // matched as Studio's 「‹ Back to app」 matches it (`rememberedPackageApp`),
  // by name, else by the package id that routes the base's first app.
  const opened =
    base !== null && openedIn ? (apps.find((a) => a.name === openedIn) ?? (openedIn === base ? apps[0] : undefined)) : undefined;
  if (!opened && apps.length > 1) return { kind: 'skipped', why: 'several-apps' };
  const app = opened ?? apps[0];
  try {
    const stored = await readStoredMenu(app.name, menuPackage, client);
    if (stored === null) throw new Error(texts.notListed);
    const areas = stored.areas.length > 0;
    const menu = areas ? areasMenu(stored.areas) : stored.navigation;
    if (entriesOf(menu).some((e) => opens(e, item))) {
      return { kind: 'skipped', why: 'already-there' };
    }
    if (stored.areas.length > 1) return { kind: 'skipped', why: 'several-areas', app };
    // As the design mode's editor does: the stored menu, each entry given an
    // id, is the menu the edit started from.
    const served = withEntryIds(menu);
    const entry = appMenuEntry(item, [...served, ...stored.navigation]);
    const navigation = areas
      ? served.map((area) => ({ ...area, children: [...((area.children as Menu | undefined) ?? []), entry] }))
      : [...served, entry];
    // The doors are made here, inside the try: one that throws is a failed
    // join, never a throw over the saved item and the navigation after it.
    // A base that is read-only has its menu written to its pair, as an
    // override of the base's app (`prepareAppMenuSave`).
    await saveAppMenu(
      { appName: app.name, packageId: menuPackage, served, navigation, areas },
      texts,
      doors ?? consoleAppMenuDoors(client),
    );
    return { kind: 'added', app };
  } catch (error) {
    return { kind: 'failed', app, error };
  }
}

/** A new object joins its package's one app menu (objectstack#36748), or, in a pair, its base's (objectstack#40373). */
export function addNewObjectToAppMenu(
  client: AppMenuJoinClient,
  input: { packageId: string; objectName: string; openedIn?: string | null },
  texts: AppMenuSaveTexts,
  doors?: AppMenuSaveDoors,
): Promise<AppMenuJoin> {
  const { packageId, objectName, openedIn } = input;
  return addNewItemToAppMenu(client, { packageId, item: { type: 'object', objectName }, openedIn }, texts, doors);
}

/** A new report joins its package's one app menu (objectstack#39530), or, in a pair, its base's (objectstack#40373). */
export function addNewReportToAppMenu(
  client: AppMenuJoinClient,
  input: { packageId: string; reportName: string; openedIn?: string | null },
  texts: AppMenuSaveTexts,
  doors?: AppMenuSaveDoors,
): Promise<AppMenuJoin> {
  const { packageId, reportName, openedIn } = input;
  return addNewItemToAppMenu(client, { packageId, item: { type: 'report', reportName }, openedIn }, texts, doors);
}
