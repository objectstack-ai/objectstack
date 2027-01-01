// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #39058 (epic #39050 ruling D1) — plugin-webhooks' Setup entries name the new Setup
// group ids directly. A contribution that still spells a retired id lands in
// its successor only through that group's `renamedFrom` and draws the
// `nav_contribution_group_renamed` warning on every boot; this file pins that
// they draw none, and where each entry sits among the platform's own
// entries in the merged Setup tree (the real `SchemaRegistry` fold over
// `SETUP_APP` and `SETUP_NAV_CONTRIBUTIONS`).

import { describe, expect, it } from 'vitest';
import { SchemaRegistry, checkNavContributionGroupRenames } from '@objectstack/objectql';
import { SETUP_APP, SETUP_NAV_CONTRIBUTIONS } from '@objectstack/platform-objects/apps';
import { WebhookOutboxPlugin } from './webhook-outbox-plugin.js';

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

describe('#39058 — plugin-webhooks names its new Setup group', () => {
  it('contributes Integrations & Developer, with no retired-group-id diagnostic', async () => {
    const contributions = setupContributions(await manifestsRegisteredBy(new WebhookOutboxPlugin({ autoEnqueue: false })));
    expect(contributions.map((c) => [c.group, c.priority, c.items.map((i: AnyRec) => i.id)])).toEqual([
      ['group_integrations_dev', 115, ['nav_webhooks', 'nav_http_deliveries']],
    ]);
    expect(checkNavContributionGroupRenames([SETUP_APP as any], contributions as any)).toEqual([]);
    // Non-vacuity: the retired id these entries used to spell is reported.
    expect(
      checkNavContributionGroupRenames([SETUP_APP as any], [{ ...contributions[0], group: 'group_integrations' }] as any)
        .map((d) => d.renamedTo),
    ).toEqual(['group_integrations_dev']);
  });

  it('serves the entries after API Keys and OAuth Applications, and before Public Forms', async () => {
    const contributions = setupContributions(await manifestsRegisteredBy(new WebhookOutboxPlugin({ autoEnqueue: false })));
    const ids = mergedGroup(contributions, 'group_integrations_dev');
    expect(ids.indexOf('nav_webhooks')).toBeGreaterThan(ids.indexOf('nav_oauth_apps'));
    expect(ids.indexOf('nav_http_deliveries')).toBe(ids.indexOf('nav_webhooks') + 1);
    expect(ids.indexOf('nav_public_forms')).toBeGreaterThan(ids.indexOf('nav_http_deliveries'));
    expect(ids.indexOf('nav_oauth_apps')).toBeGreaterThanOrEqual(0);
    // The slot carries no gate (#47926): each entry states its own.
    for (const item of contributions[0].items) expect(item.requiredPermissions).toEqual(['manage_platform_settings']);
  });
});
