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

/** The home's route inside the app (`component/<namespace>/<name>`, as the menu renderer writes a component entry's). */
export const WORKBENCH_HOME_ROUTE = `component/${WORKBENCH_HOME_COMPONENT_REF.replace(':', '/')}`;

/** The component the workbench's People menu entry mounts: the people directory. */
export const WORKBENCH_PEOPLE_COMPONENT_REF = 'workbench:people';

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

/** The service the workbench's 审批 entry is gated on (`requiresService`). */
const APPROVALS_SERVICE = 'approvals';

/**
 * Whether this deployment serves approvals, as the workbench's own menu
 * answers it (objectstack#40264). The server drops a menu entry gated on a
 * service the kernel does not run (`requiresService`, ADR-0057 D10,
 * `filterAppForUser`), so the served workbench app still carrying an entry
 * gated on `approvals` IS the menu's verdict — read here, not probed a second
 * way, so the home's 待审批 column and the 审批 menu entry cannot disagree.
 *
 * Unknown reads `true` (the server's own gate fails open the same way): no
 * workbench app among `apps`, or one served without a navigation list.
 */
export function workbenchServesApprovals(apps: readonly unknown[] | undefined): boolean {
  const workbench = (apps ?? []).find(
    (app) => !!app && typeof app === 'object' && (app as AppIdentity)._packageId === WORKBENCH_APP_PACKAGE_ID,
  ) as { navigation?: unknown; areas?: unknown } | undefined;
  if (!workbench || (!Array.isArray(workbench.navigation) && !Array.isArray(workbench.areas))) return true;
  const gatedOnApprovals = (entry: unknown): boolean => {
    if (!entry || typeof entry !== 'object') return false;
    const e = entry as Record<string, unknown>;
    if (e.requiresService === APPROVALS_SERVICE) return true;
    return (['navigation', 'areas', 'children'] as const).some(
      (key) => Array.isArray(e[key]) && (e[key] as unknown[]).some(gatedOnApprovals),
    );
  };
  return gatedOnApprovals(workbench);
}
