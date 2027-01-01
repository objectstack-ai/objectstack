// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #39058 (epic #39050 ruling D1) — plugin-sharing's Setup entries name the new Setup
// group ids directly. A contribution that still spells a retired id lands in
// its successor only through that group's `renamedFrom` and draws the
// `nav_contribution_group_renamed` warning on every boot; this file pins that
// they draw none, and where each entry sits among the platform's own
// entries in the merged Setup tree (the real `SchemaRegistry` fold over
// `SETUP_APP` and `SETUP_NAV_CONTRIBUTIONS`).

import { describe, expect, it } from 'vitest';
import { SchemaRegistry, checkNavContributionGroupRenames } from '@objectstack/objectql';
import { SETUP_APP, SETUP_NAV_CONTRIBUTIONS } from '@objectstack/platform-objects/apps';
import { SharingServicePlugin } from './sharing-plugin.js';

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

describe('#39058 — plugin-sharing names its new Setup groups', () => {
  it('splits its entries across Access & Sharing, Audit & Data and Routing & Approvals, with no retired-group-id diagnostic', async () => {
    const contributions = setupContributions(await manifestsRegisteredBy(new SharingServicePlugin()));
    expect(contributions.map((c) => [c.group, c.priority, c.items.map((i: AnyRec) => i.id)])).toEqual([
      ['group_access_sharing', 200, ['nav_sharing_rules']],
      ['group_audit_data', 310, ['nav_record_shares']],
      ['group_routing_approvals', 200, ['nav_assignment_rules', 'nav_queues', 'nav_queue_members']],
    ]);
    expect(checkNavContributionGroupRenames([SETUP_APP as any], contributions as any)).toEqual([]);
    // Non-vacuity: the retired id these entries used to spell is reported.
    expect(
      checkNavContributionGroupRenames([SETUP_APP as any], [{ ...contributions[0], group: 'group_access_control' }] as any)
        .map((d) => d.renamedTo),
    ).toEqual(['group_access_sharing']);
  });

  it('serves the sharing entries after Access Overview, Positions and Permission Sets, and the routing entries in Routing & Approvals', async () => {
    const contributions = setupContributions(await manifestsRegisteredBy(new SharingServicePlugin()));
    expect(mergedGroup(contributions, 'group_access_sharing')).toEqual(['nav_access_overview', 'nav_upgrade_notices', 'nav_access_positions', 'nav_access_permission_sets', 'nav_sharing_rules']);
    expect(mergedGroup(contributions, 'group_routing_approvals')).toEqual(['nav_assignment_rules', 'nav_queues', 'nav_queue_members']);
    // Routing & Approvals keeps the gate the retired Approvals group carried,
    // and each routing entry declares the same gate itself: who sees them
    // does not change by the move out of the ungated Access group.
    const routing = (SETUP_APP.navigation as AnyRec[]).find((n) => n.id === 'group_routing_approvals');
    expect(routing?.requiredPermissions).toEqual(['manage_platform_settings']);
    for (const item of contributions[2].items) expect(item.requiredPermissions).toEqual(['manage_platform_settings']);
  });

  it('serves Sharing Details with the logs in Audit & Data, before Delivery Log, behind its own gate (#47926)', async () => {
    const contributions = setupContributions(await manifestsRegisteredBy(new SharingServicePlugin()));
    expect(mergedGroup(contributions, 'group_audit_data')).toEqual(['nav_recycle_bin', 'nav_job_runs', 'nav_record_shares', 'nav_notifications', 'nav_notification_events']);
    // Neither slot gates it, so the entry's gate is the whole of its audience,
    // before the move and after it.
    for (const id of ['group_access_sharing', 'group_audit_data']) {
      expect((SETUP_APP.navigation as AnyRec[]).find((n) => n.id === id)?.requiredPermissions).toBeUndefined();
    }
    const entry = contributions.flatMap((c) => c.items as AnyRec[]).find((i) => i.id === 'nav_record_shares');
    expect(entry?.requiredPermissions).toEqual(['manage_platform_settings']);
  });
});
