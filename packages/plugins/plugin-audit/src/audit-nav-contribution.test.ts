// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #23890 — the Audit plugin's Setup navigation contribution is ONE entry,
// "Audit Log", and it opens the console's audit browser.
//
// The browser is registered by the console under the `audit:log` component key
// (objectui `apps/console/src/registerSystemComponents.tsx`). At the commit
// objectstack's `.objectui-sha` pins (5e15928b4631) it filters by action,
// object, actor and date, offers `sys_audit_log`'s served list views as
// presets, and links to the object list ("Open as list") — so the list needs
// no menu entry of its own, and a second entry onto it was a second door onto
// the same rows (#23803, item 1). objectui pins the registration half
// (`orphanedPageComponentRefs-10520.test.tsx`); this file pins the half this
// repo owns — the one entry and the ref it names (#20142 first gave the page
// an entry).
//
// Why here and not in `@objectstack/platform-objects`: the page reads
// `sys_audit_log`, which this plugin owns (ADR-0029 K2), so its entry lives and
// dies with this plugin. Its one gate is the ledger's own read capability
// (`view_all_audit_log`); who it is served to, read over the wire per caller,
// is pinned in `packages/cli/test/setup-diagnostics-audience.pin.test.ts`.

import { describe, it, expect } from 'vitest';
import { SchemaRegistry, checkNavContributionGroupRenames } from '@objectstack/objectql';
import { SETUP_APP, SETUP_NAV_CONTRIBUTIONS } from '@objectstack/platform-objects/apps';
import { NavigationContributionSchema } from '@objectstack/spec/ui';
import { AuditPlugin } from './audit-plugin.js';
import { LEDGER_AUDIT_CAPABILITY } from './audit-log-read-visibility.js';

type NavItem = {
  id?: string;
  type?: string;
  label?: string;
  objectName?: string;
  componentRef?: string;
  url?: string;
  requiresService?: string;
  requiresObject?: string;
  requiredPermissions?: string[];
  children?: NavItem[];
};

/** Run the plugin's init() and return the manifest it registered. */
async function registeredManifest(): Promise<any> {
  const registered: any[] = [];
  const ctx: any = {
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    getService: (name: string) =>
      name === 'manifest' ? { register: (m: unknown) => registered.push(m) } : undefined,
    registerService() {},
    hook() {},
  };
  await new AuditPlugin().init(ctx);
  expect(registered).toHaveLength(1);
  return registered[0];
}

/**
 * The Setup app as `GET /api/v1/meta/app` folds it: the real `SchemaRegistry`
 * over `SETUP_APP`, `@objectstack/platform-objects`' own contributions and this
 * plugin's, registered under the manifest id the engine uses for them
 * (`engine.ts` step 4b). `structuredClone` because `registerItem` writes the
 * `_lock` envelope onto what it is handed (ADR-0010 §3.7).
 */
async function renderedSetup(): Promise<NavItem[]> {
  const manifest = await registeredManifest();
  const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
  (registry as any).logLevel = 'silent';
  registry.registerApp(structuredClone(SETUP_APP), '@objectstack/platform-objects');
  for (const contribution of SETUP_NAV_CONTRIBUTIONS) {
    registry.registerAppNavContribution(structuredClone(contribution) as any, '@objectstack/platform-objects');
  }
  for (const contribution of manifest.navigationContributions) {
    registry.registerAppNavContribution(structuredClone(contribution), manifest.id);
  }
  return (registry.getApp('setup')?.navigation ?? []) as NavItem[];
}

/** Every leaf of a nav tree, depth-first, with the group it sits in. */
function leaves(items: NavItem[], group?: string): Array<NavItem & { group?: string }> {
  return items.flatMap((item) =>
    Array.isArray(item.children) && item.children.length > 0
      ? leaves(item.children, item.id)
      : item.type === 'group' ? [] : [{ ...item, group }],
  );
}

/** An entry whose target is an audit surface: the browser, or the ledger's list. */
const isAuditSurface = (item: NavItem): boolean =>
  item.componentRef === 'audit:log' ||
  item.objectName === 'sys_audit_log' ||
  (typeof item.url === 'string' && /sys_audit_log|audit[/-]log/.test(item.url));

describe('AuditPlugin — one Setup audit entry (#23890)', () => {
  it('contributes exactly one entry into group_audit_data, and it parses', async () => {
    const manifest = await registeredManifest();
    expect(manifest.navigationContributions).toHaveLength(1);
    const [contribution] = manifest.navigationContributions;
    expect(contribution).toMatchObject({ app: 'setup', group: 'group_audit_data', priority: 100 });
    expect((contribution.items as NavItem[]).map((i) => i.id)).toEqual(['nav_audit_logs']);
    expect(() => NavigationContributionSchema.parse(contribution)).not.toThrow();
  });

  it('"Audit Log" routes to the `audit:log` registry key, never to the object list', async () => {
    const manifest = await registeredManifest();
    const [entry] = manifest.navigationContributions[0].items as NavItem[];
    expect(entry).toMatchObject({
      id: 'nav_audit_logs',
      type: 'component',
      componentRef: 'audit:log',
      label: 'Audit Log',
    });
    // A registry KEY, never a console path (objectui#2763).
    expect(entry.componentRef).toMatch(/^[a-z0-9_-]+:[a-z0-9_-]+$/);
    // The list is reached from the page's "Open as list" link, so the entry
    // names no object. A component item has no object route to gate, and a
    // contribution exists only while this plugin is installed — which is
    // exactly when the page's `sys_audit_log` reads can answer. No
    // runtime-capability gate (`requiresObject` / `requiresService`).
    expect(entry.objectName).toBeUndefined();
    expect(entry.requiresObject).toBeUndefined();
    expect(entry.requiresService).toBeUndefined();
    // Its audience is the ledger's own read capability, never the Setup
    // slot's admin power: `view_all_audit_log` alone, so an auditor who holds
    // no `manage_platform_settings` is served the entry.
    expect(entry.requiredPermissions).toEqual([LEDGER_AUDIT_CAPABILITY]);
    expect(LEDGER_AUDIT_CAPABILITY).toBe('view_all_audit_log');
  });

  it('the rendered Setup nav has exactly one entry whose target is an audit surface', async () => {
    const all = leaves(await renderedSetup());
    // Control: the fold really carries the other contributors' entries, so an
    // empty walk cannot pass the count below by vacuity.
    expect(all.map((i) => i.id)).toContain('nav_sessions');
    expect(all.length).toBeGreaterThan(10);

    const audit = all.filter(isAuditSurface);
    expect(audit.map((i) => i.id)).toEqual(['nav_audit_logs']);
    // Served under `group_audit_data`, the group the contribution names (#39058).
    expect(audit[0]).toMatchObject({ type: 'component', componentRef: 'audit:log', group: 'group_audit_data' });
    // The page's former id is not served beside it.
    expect(all.map((i) => i.id)).not.toContain('nav_audit_log_browser');
  });
});

// #39058 (epic #39050 ruling D1) — the contribution names a current Setup group
// id, never a retired one the anchors answer only through `renamedFrom`, so a
// boot carrying this plugin draws no `nav_contribution_group_renamed` warning;
// and the Audit Log is the first entry of Audit & Data.
describe('#39058 — the Audit Log names its new Setup group', () => {
  it('draws no retired-group-id diagnostic against SETUP_APP', async () => {
    const manifest = await registeredManifest();
    const contributions = (manifest.navigationContributions as any[]).map((c) => ({ ...c, packageId: manifest.id }));
    expect(contributions.length).toBeGreaterThan(0);
    expect(checkNavContributionGroupRenames([SETUP_APP as any], contributions)).toEqual([]);
    // Non-vacuity: the same check names a contribution still spelling the
    // retired id this one used to.
    expect(
      checkNavContributionGroupRenames([SETUP_APP as any], [{ ...contributions[0], group: 'group_diagnostics' }]).map((d) => d.renamedTo),
    ).toEqual(['group_audit_data']);
  });

  it('serves the Audit Log first in Audit & Data, ahead of the platform entries', async () => {
    const group = (await renderedSetup()).find((item) => item.id === 'group_audit_data');
    const ids = (group?.children ?? []).map((child) => child.id);
    expect(ids[0]).toBe('nav_audit_logs');
    expect(ids).toEqual(expect.arrayContaining(['nav_recycle_bin', 'nav_settings_lifecycle', 'nav_settings_storage']));
  });
});
