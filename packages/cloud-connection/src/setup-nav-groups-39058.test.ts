// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #39058 (epic #39050 ruling D1) — cloud-connection's Setup entries (Browse Marketplace and Cloud Connection) name the new Setup
// group ids directly. A contribution that still spells a retired id lands in
// its successor only through that group's `renamedFrom` and draws the
// `nav_contribution_group_renamed` warning on every boot; this file pins that
// they draw none, and where each entry sits among the platform's own
// entries in the merged Setup tree (the real `SchemaRegistry` fold over
// `SETUP_APP` and `SETUP_NAV_CONTRIBUTIONS`).

import { describe, expect, it } from 'vitest';
import { SchemaRegistry, checkNavContributionGroupRenames } from '@objectstack/objectql';
import { SETUP_APP, SETUP_NAV_CONTRIBUTIONS } from '@objectstack/platform-objects/apps';
import { CLOUD_CONNECTION_UI_BUNDLE } from './cloud-connection-ui.js';
import { MARKETPLACE_BROWSE_UI_BUNDLE, MARKETPLACE_INSTALLED_UI_BUNDLE } from './marketplace-ui.js';

type AnyRec = Record<string, any>;

/**
 * The manifests a plugin registers from `init()`, captured off a context that
 * serves the `manifest` service and inert stand-ins for the rest of the
 * interface (`packages/core/src/types.ts`).
 */
async function manifestsRegisteredBy(plugin: { init(ctx: any): Promise<void> | void }): Promise<AnyRec[]> {
  const manifests: AnyRec[] = [];
  const ctx = {
    getService: (name: string) => (name === 'manifest' ? { register: (m: AnyRec) => manifests.push(m) } : undefined),
    registerService: () => {},
    registerServiceFactory: () => {},
    replaceService: () => {},
    getServiceScoped: async () => undefined,
    getServices: () => new Map(),
    hook: () => {},
    trigger: async () => {},
    logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    getKernel: () => undefined,
  };
  await plugin.init(ctx);
  return manifests;
}

/** Every `setup` contribution of the given manifests, tagged with the manifest id. */
const setupContributions = (manifests: AnyRec[]): AnyRec[] =>
  manifests
    .flatMap((m) => (m?.navigationContributions ?? []).map((c: AnyRec) => ({ ...c, packageId: m.id })))
    .filter((c) => c.app === 'setup');

/** The children of one group of the merged Setup tree, by id. */
function mergedGroup(contributions: AnyRec[], groupId: string): string[] {
  const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
  (registry as AnyRec).logLevel = 'silent';
  registry.registerApp(structuredClone(SETUP_APP), '@objectstack/platform-objects');
  for (const c of SETUP_NAV_CONTRIBUTIONS) registry.registerAppNavContribution(structuredClone(c) as any, '@objectstack/platform-objects');
  for (const c of contributions) registry.registerAppNavContribution(structuredClone(c) as any, c.packageId);
  const group = ((registry.getApp('setup') as AnyRec | undefined)?.navigation ?? []).find((n: AnyRec) => n?.id === groupId);
  return (group?.children ?? []).map((c: AnyRec) => String(c?.id));
}

const bundles = (): AnyRec[] => [MARKETPLACE_BROWSE_UI_BUNDLE, MARKETPLACE_INSTALLED_UI_BUNDLE, CLOUD_CONNECTION_UI_BUNDLE] as AnyRec[];

describe('#39058 — cloud-connection names its new Setup groups', () => {
  it('contributes Apps & AI and Integrations & Developer, with no retired-group-id diagnostic', () => {
    const contributions = setupContributions(bundles());
    expect(contributions.map((c) => [c.group, c.priority, c.items.map((i: AnyRec) => i.id)])).toEqual([
      ['group_apps_ai', 150, ['nav_marketplace_browse']],
      ['group_integrations_dev', 110, ['nav_cloud_connection']],
    ]);
    expect(checkNavContributionGroupRenames([SETUP_APP as any], contributions as any)).toEqual([]);
    // Non-vacuity: the retired ids these entries used to spell are reported.
    expect(
      checkNavContributionGroupRenames([SETUP_APP as any], [
        { ...contributions[0], group: 'group_apps' },
        { ...contributions[1], group: 'group_integrations' },
      ] as any).map((d) => d.renamedTo),
    ).toEqual(['group_apps_ai', 'group_integrations_dev']);
  });

  it('serves Browse Marketplace right after Installed Apps, and Cloud Connection after OAuth Applications', () => {
    const contributions = setupContributions(bundles());
    // The epic's table: Installed Apps, Marketplace, …, AI Model Service.
    expect(mergedGroup(contributions, 'group_apps_ai')).toEqual(['nav_packages', 'nav_marketplace_browse', 'nav_settings_ai']);
    const integrations = mergedGroup(contributions, 'group_integrations_dev');
    expect(integrations.slice(0, 3)).toEqual(['nav_api_keys', 'nav_oauth_apps', 'nav_cloud_connection']);
  });
});
