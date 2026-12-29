// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench app's identity, and its place in the app switcher.
 *
 * The workbench is the starting app the platform ships by default (its home,
 * tasks, notes and approvals): the package `com.objectstack.workbench`, whose
 * app is named `workbench`. Every app
 * switcher offers it as its first app row, desktop dropdown and phone list
 * alike, so the way back to it from any app is the same row in the same place.
 *
 * Reordering is all this module does. Whether the viewer is offered the
 * workbench at all stays the launcher list's answer (`useLauncherApps`): a
 * permission set that hides it hides the row with it, and a deployment that
 * does not register it draws the switcher exactly as before.
 *
 * The one order every app switcher lists apps in, desktop menus and the
 * phone list alike, is {@link appSwitcherOrder} (objectstack#39886): the
 * workbench first, Setup last, every other app as served.
 *
 * @module
 */

import { SETUP_APP_NAME, SETUP_APP_PACKAGE_ID } from './setupApp.js';

/** The workbench app's package id (ADR-0048, one app per package). */
export const WORKBENCH_APP_PACKAGE_ID = 'com.objectstack.workbench';

/**
 * The workbench app's metadata `name`, the per-tenant alias
 * `matchAppBySegment()` also resolves it by.
 */
export const WORKBENCH_APP_NAME = 'workbench';

/** Is this app the workbench? By its package id first, then by its name. */
export function isWorkbenchApp(app: { name?: unknown; _packageId?: unknown } | null | undefined): boolean {
  return app?._packageId === WORKBENCH_APP_PACKAGE_ID || app?.name === WORKBENCH_APP_NAME;
}

/**
 * Whether an app is switched on. The workbench always is, by its package id
 * alone, as the landing reads it (objectstack#46560): it is everybody's home,
 * so an override that sets `active: false` does not take it away.
 */
export function isSwitchedOn(app: { active?: unknown; _packageId?: unknown } | null | undefined): boolean {
  return app?.active !== false || app?._packageId === WORKBENCH_APP_PACKAGE_ID;
}

/**
 * The same apps with the workbench moved to the front; every other app keeps
 * its order. A list without the workbench comes back in its own order.
 */
export function workbenchFirst<T extends { name?: unknown; _packageId?: unknown }>(apps: readonly T[]): T[] {
  return [...apps.filter((app) => isWorkbenchApp(app)), ...apps.filter((app) => !isWorkbenchApp(app))];
}

/** Is this app Setup? By its package id or its name. */
export function isSetupApp(app: { name?: unknown; _packageId?: unknown } | null | undefined): boolean {
  return app?._packageId === SETUP_APP_PACKAGE_ID || app?.name === SETUP_APP_NAME;
}

/**
 * The app switchers' one order (objectstack#39886): the workbench first when
 * the list holds it, Setup last, every other app in the list's own order. The
 * desktop sidebar's app menu and the phone's app list both draw it, so a row
 * sits in the same place on either; the top bar's dropdown draws it too, with
 * Setup as its 「Settings」 row below the apps. The app the viewer is in does
 * not change it.
 */
export function appSwitcherOrder<T extends { name?: unknown; _packageId?: unknown }>(apps: readonly T[]): T[] {
  return workbenchFirst([...apps.filter((app) => !isSetupApp(app)), ...apps.filter((app) => isSetupApp(app))]);
}
