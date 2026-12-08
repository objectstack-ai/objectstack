// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The start wizard's scenarios (objectstack#39874): first-party listings the
 * platform flags for the workbench's start wizard, read from the control
 * plane's `GET /api/v1/marketplace/start-scenarios` through this
 * environment's marketplace proxy, and installed as the environment's own
 * copy with their sample records.
 *
 * - {@link startScenariosOffered}: whether this console can install a
 *   scenario at all. The list names listings a HOSTED environment installs
 *   `unmanaged` with sample rows; only the hosted install door (a cloud base
 *   and no install-local route, the package page's `hostedModeDoor`) takes
 *   that request. Elsewhere the wizard reads no list and offers the 「Add app」
 *   entries alone.
 * - {@link listStartScenarios}: the list, narrowed item by item. An item
 *   without a package id or a name is dropped, never drawn half-empty.
 * - {@link scenarioLandingApp}: which app of the copy to open once the install
 *   answers. A copy may be renamed into its namespace (`crm_enterprise` copied
 *   under `acmecrm` is `acmecrm_enterprise`), so the listing's `app_name` is
 *   matched against the door's own answer (`copied`, `namespace`), as the
 *   hosted first open's landing reads it (cloud `landingAppPath`).
 *
 * @module
 */

import { getCloudBase, getRuntimeConfig, isMarketplaceEnabled } from '../../runtime-config.js';
import { call } from './marketplaceApi.js';

/** One scenario, as the start-scenarios read serves it. */
export interface StartScenario {
  /** The control plane's `sys_package.id`: what the install door and the listing page name. */
  packageId: string;
  /** The package's manifest id. */
  manifestId: string | null;
  /** The app the listing declares, by its source name; `null` when it declares none. */
  appName: string | null;
  /** The name in the requested locale, else the listing's base name. */
  displayName: string;
  /** One line: the tagline, else the description's first line. */
  description: string | null;
  iconUrl: string | null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * The scenarios of one start-scenarios answer (`data` of the envelope), in the
 * order served: the control plane already orders them by the flag. Anything
 * that is not an item with a package id and a name is left out.
 */
export function readStartScenarios(data: unknown): StartScenario[] {
  const items = data && typeof data === 'object' ? (data as { items?: unknown }).items : undefined;
  if (!Array.isArray(items)) return [];
  const scenarios: StartScenario[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const packageId = text(row.package_id);
    const displayName = text(row.display_name);
    if (!packageId || !displayName) continue;
    scenarios.push({
      packageId,
      manifestId: text(row.manifest_id),
      appName: text(row.app_name),
      displayName,
      description: text(row.description),
      iconUrl: text(row.icon_url),
    });
  }
  return scenarios;
}

/**
 * Whether this console installs a scenario: a mounted marketplace reached
 * through a cloud base, with no install-local route (the hosted install door
 * that copies a listing `unmanaged` with its sample rows).
 */
export function startScenariosOffered(): boolean {
  return isMarketplaceEnabled() && !!getCloudBase() && !getRuntimeConfig().features?.installLocal;
}

/** The scenarios, names in `locale`. Rejects as every browse read does (`call`). */
export async function listStartScenarios(locale: string | undefined): Promise<StartScenario[]> {
  const qs = locale ? `?locale=${encodeURIComponent(locale)}` : '';
  return readStartScenarios(await call<unknown>(`/start-scenarios${qs}`));
}

/**
 * The app of the copy an install answer holds, to open: the copied app of the
 * listing's own name (kept); else the ONE copied app named the answer's
 * namespace + `_` + a tail of that name after one of its `_`s (renamed); else
 * the only app copied. `null` when the answer names no copied app, or several
 * with none of those readings: the caller then opens the listing instead.
 */
export function scenarioLandingApp(appName: string | null, answer: unknown): string | null {
  const data = answer && typeof answer === 'object' && !Array.isArray(answer) ? (answer as Record<string, unknown>) : {};
  if (!Array.isArray(data.copied)) return null;
  const apps = data.copied
    .filter(
      (item): item is { type: string; name: string } =>
        !!item &&
        typeof item === 'object' &&
        (item as { type?: unknown }).type === 'app' &&
        typeof (item as { name?: unknown }).name === 'string' &&
        (item as { name: string }).name !== '',
    )
    .map((item) => item.name);
  if (appName && apps.includes(appName)) return appName;
  const namespace = typeof data.namespace === 'string' ? data.namespace : '';
  if (appName && namespace !== '') {
    const renamed = new Set<string>();
    for (let i = appName.indexOf('_'); i !== -1; i = appName.indexOf('_', i + 1)) {
      const candidate = `${namespace}_${appName.slice(i + 1)}`;
      if (apps.includes(candidate)) renamed.add(candidate);
    }
    if (renamed.size === 1) return [...renamed][0]!;
    if (renamed.size > 1) return null;
  }
  return apps.length === 1 ? apps[0]! : null;
}
