// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the workbench home adds to the workbench's identity
 * (`console/workbenchApp.ts`, which names the app): the component its
 * 首页 / Home menu entry mounts, and the order its home's 「My apps」 rail lists
 * the other apps in.
 *
 * @module
 */

import { SETUP_APP_NAME, SETUP_APP_PACKAGE_ID } from '../setupApp.js';
import { WORKBENCH_APP_PACKAGE_ID } from '../workbenchApp.js';

/** The component the workbench's Home menu entry mounts (`type: 'component'`). */
export const WORKBENCH_HOME_COMPONENT_REF = 'workbench:home';

interface AppIdentity {
  name?: unknown;
  _packageId?: unknown;
}

function isSetup(app: AppIdentity): boolean {
  return app._packageId === SETUP_APP_PACKAGE_ID || app.name === SETUP_APP_NAME;
}

/**
 * The apps the workbench home's 「My apps」 rail lists: the launcher's apps
 * (`useLauncherApps` — active, not hidden, not withheld by `/me/apps`) in the
 * switcher's order, less the workbench itself, with Setup moved last, as the
 * phone's app list orders it.
 *
 * The workbench is left out by its package id alone, as the landing order
 * reads it (`utils/homePath.ts`): an app merely NAMED `workbench` from another
 * package is somebody's product app, and the rail lists it.
 */
export function workbenchRailApps<T extends AppIdentity>(launcherApps: readonly T[]): T[] {
  const others = launcherApps.filter((app) => app._packageId !== WORKBENCH_APP_PACKAGE_ID);
  return [...others.filter((app) => !isSetup(app)), ...others.filter((app) => isSetup(app))];
}
