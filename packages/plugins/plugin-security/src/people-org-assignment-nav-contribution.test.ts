// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0146 D7, objectstack#41584] The Security plugin's two Setup assignment
// entries — "Position Members" (`nav_position_holders`) and "Permission Set
// Grants" (`nav_permission_set_assignment`) — left the navigation for every
// caller. Who holds a position is that position's Members tab, and who carries
// a permission set is the set's Usage tab, where a personal grant asks for an
// expiry and a reason; both pages sit below Setup's access directory, whose
// Positions and Permission Sets entries `@objectstack/platform-objects`
// contributes.
//
// The pages' refs (`security:position-holders`,
// `security:permission-set-assignment`) stay registered in the console, so a
// stored link still opens and is sent on to the tab; the console pins that
// half. This file pins the half this repository owns: the plugin contributes
// no Setup entry at all, and the rendered Setup navigation names neither ref.

import { describe, it, expect } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import { SETUP_APP, SETUP_NAV_CONTRIBUTIONS, SetupAppTranslations } from '@objectstack/platform-objects/apps';
import { SecurityPlugin } from './security-plugin.js';

type NavItem = {
  id?: string;
  type?: string;
  componentRef?: string;
  url?: string;
  children?: NavItem[];
};

/** Run the plugin's init() and return the manifest it registered. */
async function registeredManifest(): Promise<any> {
  const registered: any[] = [];
  const ctx: any = {
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    getService: (name: string) => {
      if (name === 'manifest') return { register: (m: unknown) => registered.push(m) };
      throw new Error(`service not registered: ${name}`);
    },
    registerService() {},
    hook() {},
  };
  await new SecurityPlugin().init(ctx);
  expect(registered).toHaveLength(1);
  return registered[0];
}

const RETIRED_IDS = ['nav_position_holders', 'nav_permission_set_assignment'];
const RETIRED_REFS = ['security:position-holders', 'security:permission-set-assignment'];

/**
 * The Setup app as `GET /api/v1/meta/app` folds it: the real `SchemaRegistry`
 * over `SETUP_APP`, platform-objects' own contributions, and this plugin's,
 * registered under its manifest id.
 */
async function renderedSetup(): Promise<NavItem[]> {
  const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
  (registry as any).logLevel = 'silent';
  registry.registerApp(structuredClone(SETUP_APP), '@objectstack/platform-objects');
  for (const contribution of SETUP_NAV_CONTRIBUTIONS) {
    registry.registerAppNavContribution(structuredClone(contribution) as any, '@objectstack/platform-objects');
  }
  const manifest = await registeredManifest();
  for (const contribution of manifest.navigationContributions ?? []) {
    registry.registerAppNavContribution(structuredClone(contribution), manifest.id);
  }
  return (registry.getApp('setup')?.navigation ?? []) as NavItem[];
}

const groupChildren = (nav: NavItem[], group: string): NavItem[] =>
  nav.find((n) => n.id === group)?.children ?? [];

describe('SecurityPlugin — no Setup assignment entries (objectstack#41584)', () => {
  it('contributes no Setup navigation entry', async () => {
    const manifest = await registeredManifest();
    // Control: the manifest is the plugin's, with its objects.
    expect(Array.isArray(manifest.objects) && manifest.objects.length > 0).toBe(true);
    const items = ((manifest.navigationContributions ?? []) as Array<{ items: NavItem[] }>).flatMap((c) => c.items);
    expect(items).toEqual([]);
  });

  it('the rendered Access & Sharing group reads Access Overview, Upgrade Notices, Positions, Permission Sets', async () => {
    const nav = await renderedSetup();
    expect(groupChildren(nav, 'group_access_sharing').map((i) => i.id)).toEqual([
      'nav_access_overview',
      'nav_upgrade_notices',
      'nav_access_positions',
      'nav_access_permission_sets',
    ]);
  });

  it('no entry of the rendered Setup navigation names a retired id or opens a retired page', async () => {
    const nav = await renderedSetup();
    const all = nav.flatMap((n) => [n, ...(n.children ?? [])]);
    // Control: the walk reads entries below the groups.
    expect(all.some((i) => i.id === 'nav_users')).toBe(true);
    expect(all.filter((i) => RETIRED_IDS.includes(String(i.id)))).toEqual([]);
    expect(all.filter((i) => RETIRED_REFS.includes(String(i.componentRef)))).toEqual([]);
    expect(all.filter((i) => RETIRED_REFS.some((ref) => String(i.url ?? '').includes(ref.replace(':', '/'))))).toEqual([]);
  });

  it('no Setup locale labels a retired entry', () => {
    const navOf = (locale: string) =>
      ((SetupAppTranslations as any)[locale]?.apps?.setup?.navigation ?? {}) as Record<string, unknown>;
    const locales = Object.keys(SetupAppTranslations);
    // Control: every Setup locale carries the group, so the loop judges something.
    expect(locales.filter((l) => navOf(l).group_access_sharing).sort()).toEqual([
      'ar', 'de', 'en', 'es-ES', 'fr', 'ja-JP', 'ko', 'pt-BR', 'ru', 'zh-CN', 'zh-Hant',
    ]);
    for (const locale of locales) {
      expect({ locale, ids: RETIRED_IDS.filter((id) => id in navOf(locale)) }).toEqual({ locale, ids: [] });
    }
  });
});
