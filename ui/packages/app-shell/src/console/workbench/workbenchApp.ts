// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench — the platform's built-in app every signed-in person has, its
 * package `com.objectstack.workbench` — as the console names it: its package
 * id, the component its 首页 / Home menu entry mounts, and the order its home's
 * 「My apps」 rail lists the other apps in.
 *
 * The app itself is declared by the platform (`scope: 'system'`,
 * `protection.lock: 'full'`); the console only recognises it by package id,
 * the field the `/meta/app` list grafts onto every item (`isPlatformBuiltinApp`
 * says why no other field will do).
 *
 * @module
 */

import { SETUP_APP_NAME, SETUP_APP_PACKAGE_ID } from '../setupApp.js';

/** The workbench app's package id. */
export const WORKBENCH_PACKAGE_ID = 'com.objectstack.workbench';

/** The component the workbench's Home menu entry mounts (`type: 'component'`). */
export const WORKBENCH_HOME_COMPONENT_REF = 'workbench:home';

interface AppIdentity {
  name?: unknown;
  _packageId?: unknown;
}

export function isWorkbenchApp(app: AppIdentity | null | undefined): boolean {
  return app?._packageId === WORKBENCH_PACKAGE_ID;
}

function isSetup(app: AppIdentity): boolean {
  return app._packageId === SETUP_APP_PACKAGE_ID || app.name === SETUP_APP_NAME;
}

/**
 * The apps the workbench home's 「My apps」 rail lists: the launcher's apps
 * (`useLauncherApps` — active, not hidden, not withheld by `/me/apps`) in the
 * switcher's order, less the workbench itself, with Setup moved last, as the
 * phone's app list orders it.
 */
export function workbenchRailApps<T extends AppIdentity>(launcherApps: readonly T[]): T[] {
  const others = launcherApps.filter((app) => !isWorkbenchApp(app));
  return [...others.filter((app) => !isSetup(app)), ...others.filter((app) => isSetup(app))];
}
