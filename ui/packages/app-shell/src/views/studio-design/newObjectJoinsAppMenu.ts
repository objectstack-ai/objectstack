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
 *   - only when no entry of that menu already opens the item;
 *   - through the design mode's menu save (`saveAppMenu`, objectstack#36363):
 *     the stored menu, the entry appended at the top level, written as a draft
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
import { withEntryIds, type Menu, type MenuEntry } from '../../layout/designModeMenuModel.js';
import type { I18nLabel } from '@objectstack/spec/ui';

/** What adding the new item to its package's app menu came to. */
export type AppMenuJoin =
  | { kind: 'added'; app: { name: string; label: I18nLabel } }
  | { kind: 'skipped'; why: 'no-app' | 'several-apps' | 'already-there' }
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

/** Add the new `item` to the menu of its package's one app, by the rules above. */
export async function addNewItemToAppMenu(
  client: AppMenuJoinClient,
  input: { packageId: string; item: AppMenuItem },
  texts: AppMenuSaveTexts,
  doors?: AppMenuSaveDoors,
): Promise<AppMenuJoin> {
  const { packageId, item } = input;
  let listed: Array<Record<string, unknown>> | null;
  try {
    listed = (await client.list('app', { packageId })) as Array<Record<string, unknown>> | null;
  } catch (error) {
    // Which app's menu is unknown: answered, never thrown over the live item.
    return { kind: 'failed', app: null, error };
  }
  const apps = (listed ?? [])
    .filter((a) => typeof a?.name === 'string' && a.name)
    .map((a) => ({ name: String(a.name), label: (a.label ?? a.name) as I18nLabel }));
  if (apps.length === 0) return { kind: 'skipped', why: 'no-app' };
  if (apps.length > 1) return { kind: 'skipped', why: 'several-apps' };
  const [app] = apps;
  try {
    const stored = await readStoredMenu(app.name, packageId, client);
    if (stored === null) throw new Error(texts.notListed);
    if (entriesOf(stored).some((e) => opens(e, item))) {
      return { kind: 'skipped', why: 'already-there' };
    }
    // As the design mode's editor does: the stored menu, each entry given an
    // id, is the menu the edit started from.
    const served = withEntryIds(stored);
    const navigation = [...served, appMenuEntry(item, served)];
    // The doors are made here, inside the try: one that throws is a failed
    // join, never a throw over the saved item and the navigation after it.
    await saveAppMenu({ appName: app.name, packageId, served, navigation }, texts, doors ?? consoleAppMenuDoors(client));
    return { kind: 'added', app };
  } catch (error) {
    return { kind: 'failed', app, error };
  }
}

/** A new object joins its package's one app menu (objectstack#36748). */
export function addNewObjectToAppMenu(
  client: AppMenuJoinClient,
  input: { packageId: string; objectName: string },
  texts: AppMenuSaveTexts,
  doors?: AppMenuSaveDoors,
): Promise<AppMenuJoin> {
  return addNewItemToAppMenu(client, { packageId: input.packageId, item: { type: 'object', objectName: input.objectName } }, texts, doors);
}

/** A new report joins its package's one app menu (objectstack#39530). */
export function addNewReportToAppMenu(
  client: AppMenuJoinClient,
  input: { packageId: string; reportName: string },
  texts: AppMenuSaveTexts,
  doors?: AppMenuSaveDoors,
): Promise<AppMenuJoin> {
  return addNewItemToAppMenu(client, { packageId: input.packageId, item: { type: 'report', reportName: input.reportName } }, texts, doors);
}
