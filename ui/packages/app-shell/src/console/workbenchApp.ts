// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench app's identity, and its place in the app switcher.
 *
 * The workbench is the platform's built-in starting app (its home, tasks,
 * notes and approvals), declared like Account: a system-scope package
 * `com.objectstack.workbench` whose app is named `workbench`. Every app
 * switcher offers it as its first app row, desktop dropdown and phone list
 * alike, so the way back to it from any app is the same row in the same place.
 *
 * Reordering is all this module does. Whether the viewer is offered the
 * workbench at all stays the launcher list's answer (`useLauncherApps`): a
 * permission set that hides it hides the row with it, and a deployment that
 * does not register it draws the switcher exactly as before.
 *
 * @module
 */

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
 * The same apps with the workbench moved to the front; every other app keeps
 * its order. A list without the workbench comes back in its own order.
 */
export function workbenchFirst<T extends { name?: unknown; _packageId?: unknown }>(apps: readonly T[]): T[] {
  return [...apps.filter((app) => isWorkbenchApp(app)), ...apps.filter((app) => !isWorkbenchApp(app))];
}
