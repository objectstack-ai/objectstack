// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  createSecurityCatalogReader,
  type SecurityCatalogMetadataService,
  type SecurityCatalogPackageScopedRegistry,
  type SecurityCatalogRegistry,
} from './security-catalog.js';
import { positionGrantedSets, positionGrantedSetsByName } from './position-granted-sets.js';
import { isAuthzStoreUnavailableError } from './authz-store-unavailable.js';

/**
 * [ADR-0168 D3.2, D4.7] The one function every reader of a position's sets
 * calls: order, the scope of each set, the orphan `removeSets`, who writes,
 * the unreadable row, and difference D (the entry's definition stays the
 * app's own object, so the app's own sets keep resolving from the app's
 * package where a namesake exists). Over a stand-in registry carrying the
 * package-scoped reads; the same composition over a real engine is pinned in
 * `packages/plugins/plugin-security/src/position-extension-authz.test.ts`.
 */

type Def = Record<string, unknown>;

const CRM = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const SHOWCASE = 'com.example.showcase';
const ORG = 'com.objectstack.organization-customization';
const NAMESAKE = 'com.other.sales';
const PLATFORM = 'com.objectstack.security';

const set = (name: string, pkg: string | null): Def => ({ name, label: name, ...(pkg ? { _packageId: pkg } : {}) });

interface Stand {
  positions?: Def[];
  extensions?: Def[];
  /** Permission sets by name, each with its holder (`null` = the environment's). */
  sets?: Array<{ name: string; pkg: string | null }>;
  disabled?: string[];
  listThrows?: boolean;
}

function stand(opts: Stand): SecurityCatalogRegistry & SecurityCatalogPackageScopedRegistry {
  const disabled = new Set(opts.disabled ?? []);
  const positions = opts.positions ?? [];
  const extensions = opts.extensions ?? [];
  const sets = opts.sets ?? [];
  const packages = [
    { manifest: { id: CRM, namespace: 'crm' } },
    { manifest: { id: PAIR, namespace: 'crm_custom', dependencies: { [CRM]: '^4.0.0' } } },
    { manifest: { id: SHOWCASE, namespace: 'showcase' } },
    { manifest: { id: ORG, namespace: 'orgc' } },
    { manifest: { id: NAMESAKE, namespace: 'sales' } },
    { manifest: { id: PLATFORM, namespace: 'sys' } },
  ];
  const holderItem = (name: string, pkg: string) => sets.find((s) => s.name === name && s.pkg === pkg);
  return {
    getItem: (type, name) => (type === 'position' ? positions.find((p) => p.name === name) : undefined),
    listItems: (type) => {
      if (opts.listThrows) throw new Error('registry gone');
      const all = type === 'position' ? positions : type === 'position_extension' ? extensions : [];
      return all.filter((d) => !disabled.has(String(d._packageId ?? '')));
    },
    isPackageDisabled: (pkg) => (pkg ? disabled.has(pkg) : false),
    packageScopedHoldersOf: (type, name) =>
      type === 'permission' ? sets.filter((s) => s.name === name && s.pkg !== null).map((s) => s.pkg as string) : [],
    getPackageScopedItem: (type, name, pkg) => {
      const hit = type === 'permission' ? holderItem(name, pkg) : undefined;
      return hit ? set(hit.name, hit.pkg) : undefined;
    },
    getEnvironmentScopedItem: (type, name) => {
      const hit = type === 'permission' ? sets.find((s) => s.name === name && s.pkg === null) : undefined;
      return hit ? set(hit.name, null) : undefined;
    },
    // The package's own shipped position is the very object the list holds.
    getArtifactItem: (type, name) => (type === 'position' ? positions.find((p) => p.name === name) : undefined),
    getPackage: (id) => packages.find((p) => p.manifest.id === id) as never,
    getAllPackages: () => packages as never,
  };
}

const metadata: SecurityCatalogMetadataService = { get: async () => undefined, list: async () => [] };

const salesRep: Def = { name: 'crm_sales_rep', label: 'Sales Representative', permissionSets: ['crm_sales_user', 'crm_quote_user'], _packageId: CRM };

async function granted(opts: Stand, position = 'crm_sales_rep') {
  const catalog = createSecurityCatalogReader({ registry: stand(opts), metadata });
  const read = await positionGrantedSetsByName(catalog, position);
  if (!read) throw new Error(`no position ${position}`);
  return { catalog, ...read };
}

describe('[ADR-0168 D3.2] positionGrantedSets — order and scope', () => {
  it('no difference: the app\'s declared sets, in its order, each read from the position (the app\'s package)', async () => {
    const { entry, granted: g } = await granted({ positions: [salesRep] });
    expect(g.adjustment).toBe('none');
    expect(g.sets.map((s) => [s.name, s.origin])).toEqual([['crm_sales_user', 'app'], ['crm_quote_user', 'app']]);
    expect(g.sets[0]!.scope).toEqual({ position: entry });
  });

  it('adjusted: the app\'s sets less removeSets first, in the app\'s order, then addSets, each in its own scope', async () => {
    const { granted: g } = await granted({
      positions: [salesRep],
      extensions: [{
        name: 'crm_sales_rep', extend: 'crm_sales_rep', basedOn: '4.0.0', _packageId: PAIR,
        addSets: [{ name: 'showcase_contributor', package: SHOWCASE }, { name: 'org_extra' }],
        removeSets: ['crm_quote_user', 'crm_gone_in_v5'],
      }],
    });
    expect(g.adjustment).toBe('adjusted');
    expect(g.sets.map((s) => [s.name, s.origin])).toEqual([
      ['crm_sales_user', 'app'], ['showcase_contributor', 'added'], ['org_extra', 'added'],
    ]);
    expect(g.sets[1]!.scope).toEqual({ packageId: SHOWCASE, holderOnly: true });
    expect(g.sets[2]!.scope).toEqual({ callerPackageId: null });
    // The orphan `removeSets` name (the app no longer declares it) is ignored at read.
    expect(g.removed).toEqual(['crm_quote_user']);
    expect(g.declared).toEqual(['crm_sales_user', 'crm_quote_user']);
    expect(g.adjustmentPackageId).toBe(PAIR);
  });

  it('S32: a set the app later declares arrives on the adjusted position with no change to the row, and an added set it now declares is listed once, in the app\'s place', async () => {
    const upgraded = { ...salesRep, permissionSets: ['crm_sales_user', 'crm_quote_user', 'crm_forecast_user'] };
    const { granted: g } = await granted({
      positions: [upgraded],
      extensions: [{ name: 'crm_sales_rep', extend: 'crm_sales_rep', _packageId: PAIR, addSets: [{ name: 'crm_forecast_user' }, { name: 'showcase_contributor', package: SHOWCASE }] }],
    });
    expect(g.sets.map((s) => [s.name, s.origin])).toEqual([
      ['crm_sales_user', 'app'], ['crm_quote_user', 'app'], ['crm_forecast_user', 'app'], ['showcase_contributor', 'added'],
    ]);
  });

  it('S14: a row with both lists empty — or no row — answers exactly the app\'s declaration', async () => {
    const none = await granted({ positions: [salesRep] });
    const empty = await granted({ positions: [salesRep], extensions: [{ name: 'crm_sales_rep', extend: 'crm_sales_rep', _packageId: PAIR }] });
    expect(empty.granted.sets.map((s) => s.name)).toEqual(none.granted.sets.map((s) => s.name));
    expect(none.granted.sets.map((s) => s.name)).toEqual(salesRep.permissionSets);
  });
});

describe('[ADR-0168 D3, D4.7] who writes, and the unreadable row', () => {
  it('a row another package wrote is not the difference: skipped and named, the app\'s value served', async () => {
    const { granted: g } = await granted({
      positions: [salesRep],
      extensions: [{ name: 'crm_sales_rep', extend: 'crm_sales_rep', _packageId: SHOWCASE, removeSets: ['crm_sales_user'] }],
    });
    expect(g.adjustment).toBe('none');
    expect(g.sets.map((s) => s.name)).toEqual(['crm_sales_user', 'crm_quote_user']);
    expect(g.skipped).toEqual([{ packageId: SHOWCASE, reason: 'not-the-pair' }]);
  });

  it('the pair\'s row that does not parse distributes NO set, the app\'s own included — never the app\'s default', async () => {
    for (const body of [
      { addSets: 'showcase_contributor' },
      { addSets: [{ name: 'Not Snake' }] },
      { removeSets: ['crm_sales_user'], futureKey: true },
      { extend: 'crm_sales_manager', removeSets: [] },
    ]) {
      const { granted: g } = await granted({
        positions: [salesRep],
        extensions: [{ name: 'crm_sales_rep', extend: 'crm_sales_rep', _packageId: PAIR, ...body }],
      });
      expect(g.adjustment, JSON.stringify(body)).toBe('unreadable');
      expect(g.sets, JSON.stringify(body)).toEqual([]);
      expect(g.declared).toEqual(['crm_sales_user', 'crm_quote_user']);
    }
  });

  it('a row aimed at a position no difference may target closes nothing: skipped and named', async () => {
    const targets: Def[] = [
      { name: 'everyone', label: 'Everyone', permissionSets: ['member_default'], _packageId: PLATFORM },
      { name: 'org_admin', label: 'Org admin', permissionSets: ['org_admin_set'], _packageId: CRM },
      { name: 'env_position', label: 'Env', permissionSets: ['crm_sales_user'] },
      { name: 'sys_position', label: 'Sys', permissionSets: ['crm_sales_user'], _packageId: PLATFORM },
    ];
    for (const target of targets) {
      const name = String(target.name);
      const { granted: g } = await granted({
        positions: [target],
        extensions: [{ name, extend: name, _packageId: PAIR, addSets: 'unreadable' }],
      }, name);
      expect(g.adjustment, name).toBe('none');
      expect(g.sets.map((s) => s.name), name).toEqual(target.permissionSets);
      expect(g.skipped, name).toEqual([{ packageId: PAIR, reason: 'untargetable-position' }]);
    }
  });

  it('a disabled pair adjusts nothing (the registry does not list its items)', async () => {
    const { granted: g } = await granted({
      positions: [salesRep],
      disabled: [PAIR],
      extensions: [{ name: 'crm_sales_rep', extend: 'crm_sales_rep', _packageId: PAIR, removeSets: ['crm_sales_user'] }],
    });
    expect(g.adjustment).toBe('none');
  });

  it('a registry that cannot be read is an outage, never "no difference"', async () => {
    const catalog = createSecurityCatalogReader({ registry: stand({ positions: [salesRep] }), metadata });
    const entry = (await catalog.resolve('position', 'crm_sales_rep'))!;
    const broken = createSecurityCatalogReader({ registry: stand({ positions: [salesRep], listThrows: true }), metadata });
    let error: unknown;
    try {
      await positionGrantedSets(broken, entry);
    } catch (e) {
      error = e;
    }
    expect(isAuthzStoreUnavailableError(error)).toBe(true);
  });
});

describe('[ADR-0168 D3.2, R6] scopes resolve as written — difference D', () => {
  const sets = [
    { name: 'crm_sales_user', pkg: CRM },
    { name: 'crm_sales_user', pkg: NAMESAKE },
    { name: 'showcase_contributor', pkg: SHOWCASE },
    { name: 'org_extra', pkg: null },
  ];
  const extension = {
    name: 'crm_sales_rep', extend: 'crm_sales_rep', _packageId: PAIR,
    addSets: [{ name: 'showcase_contributor', package: SHOWCASE }, { name: 'org_extra' }],
  };

  it('the entry keeps the app\'s own definition object, so the app\'s set resolves from the app\'s package beside a namesake', async () => {
    const { catalog, entry, granted: g } = await granted({ positions: [salesRep], sets, extensions: [extension] });
    expect(entry.definition).toBe(salesRep);
    const resolved = await Promise.all(g.sets.map((s) => catalog.resolve('permission', s.name, s.scope)));
    expect(resolved.map((r) => (r ? [r.name, r.packageId ?? null] : null))).toEqual([
      // `crm_quote_user` is declared and held by no package: it confers nothing.
      ['crm_sales_user', CRM], null, ['showcase_contributor', SHOWCASE], ['org_extra', null],
    ]);
  });

  it('an added set whose package is gone grants nothing — never another holder of the name', async () => {
    const { catalog, granted: g } = await granted({
      positions: [salesRep],
      sets: [{ name: 'showcase_contributor', pkg: null }],
      // The package written on the entry was uninstalled: the registry no longer knows it.
      extensions: [{ ...extension, addSets: [{ name: 'showcase_contributor', package: 'com.gone.showcase' }] }],
    });
    const added = g.sets.find((s) => s.origin === 'added')!;
    expect(await catalog.resolve('permission', added.name, added.scope)).toBeUndefined();
    // Control: the same name read as a stored column (no `holderOnly`) re-reads the environment's set.
    expect(await catalog.resolve('permission', added.name, { packageId: 'com.gone.showcase' })).toBeDefined();
  });
});
