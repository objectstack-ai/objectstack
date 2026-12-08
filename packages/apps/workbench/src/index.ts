// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `@objectstack/workbench` — the built-in Workbench app (工作台) as its own
 * ObjectStack package (ADR-0048: one app per package).
 *
 * The everyday app every signed-in person can enter: a home, tasks, notes and
 * the approvals inbox, drawn by the existing app shell. It is a console
 * navigation-shell app (`AppSchema`) given a distinct package id
 * (`com.objectstack.workbench`), so `/apps/<packageId>` (alias
 * `/apps/workbench`) resolves to exactly this app. The app document itself,
 * `WORKBENCH_APP`, lives beside Setup's and Account's in
 * `@objectstack/platform-objects/apps`, where the platform's translation
 * bundle labels it.
 *
 * Unlike Setup and Account it is NOT a kernel package: its manifest is
 * `scope: 'project'` and the app carries no protection lock, so the ADR-0146
 * ensure door gives it a `.custom` pair and an administrator may customize the
 * app there (a `system` package gets no pair, ruling record 6691217245). Being
 * registered at boot it is a code package, which no environment uninstalls
 * (ADR-0070 `isWritablePackage`); a customer who does not want it hides it for
 * everyone with a permission set. It is wired into both stock boot loops —
 * `packages/cli/src/commands/serve.ts` (`os serve`, which `os dev` runs) and
 * `packages/plugins/plugin-dev/src/dev-plugin.ts` (`DevPlugin`) — beside
 * Setup and Account, and `PLATFORM_PROVIDED_APP_NAMES`
 * (`@objectstack/spec/system`) lists its app name.
 */

import { WORKBENCH_APP } from '@objectstack/platform-objects/apps';
import { WorkbenchHomePage } from '@objectstack/platform-objects/pages';

export const WORKBENCH_APP_PACKAGE_ID = 'com.objectstack.workbench';
export const WORKBENCH_APP_NAMESPACE = 'workbench';
export const WORKBENCH_APP_VERSION = '1.0.0';

/** Manifest header for the Workbench app package. */
export const workbenchAppManifestHeader = {
  id: WORKBENCH_APP_PACKAGE_ID,
  namespace: WORKBENCH_APP_NAMESPACE,
  version: WORKBENCH_APP_VERSION,
  type: 'plugin' as const,
  scope: 'project' as const,
  name: 'Workbench',
  description: 'ObjectStack Workbench — the built-in everyday app: home, tasks, notes and approvals.',
  dependencies: ['com.objectstack.plugin-auth'],
};

/**
 * Thin plugin that registers the Workbench app manifest. Structurally typed
 * against the kernel `Plugin` contract.
 */
export class WorkbenchAppPlugin {
  readonly name = WORKBENCH_APP_PACKAGE_ID;
  readonly type = 'standard';
  readonly version = WORKBENCH_APP_VERSION;
  // Kernel plugin dependency is matched by plugin NAME (AuthPlugin.name =
  // 'com.objectstack.auth'), not by package id: the workbench is for
  // signed-in people, so it loads after the auth objects, as Account does.
  readonly dependencies: string[] = ['com.objectstack.auth'];

  async init(_ctx: any): Promise<void> {
    // No-op: registration happens in start() once the manifest service exists.
  }

  async start(ctx: any): Promise<void> {
    const manifest = ctx?.getService?.('manifest');
    if (!manifest || typeof manifest.register !== 'function') return;
    // The home's arrangement (`workbench_home`) is served from this package,
    // beside the app whose 首页 entry draws it.
    manifest.register({ ...workbenchAppManifestHeader, apps: [WORKBENCH_APP], pages: [WorkbenchHomePage] });
  }
}

/** Convenience factory mirroring the rest of the plugin ecosystem. */
export function createWorkbenchAppPlugin(): WorkbenchAppPlugin {
  return new WorkbenchAppPlugin();
}

export { WORKBENCH_APP, WorkbenchHomePage };
