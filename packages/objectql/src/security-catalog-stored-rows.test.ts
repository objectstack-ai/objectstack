// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { SchemaRegistry, findEnvironmentHeldSecurityCatalogNames, findPackageHeldSecurityCatalogNames } from './registry.js';
import { findStoredSecurityCatalogRowHolders } from './security-catalog-stored-rows.js';

/**
 * [#42026, ADR-0048 N.3, ADR-0150 D2] `findStoredSecurityCatalogRowHolders` —
 * what `os migrate security-catalog-overlays` asks of each stored row on a
 * registry that hydrated nothing — answers what the cold boot's catalog check
 * answers once the row is registered as hydration registers it: the bare slot
 * for a package-unbound row, the row package's overlay slot otherwise,
 * wearing its own package's stamp, or, for a customization pair's row of a
 * name its base ships, the base's (the envelope hydration grafts).
 */
const CRM = 'com.qa.crm';
const X = 'qa_shared_x';

// `crm2` co-owns crm's namespace by declaring crm a dependency (ADR-0141 D5).
const PACKAGES: ReadonlyArray<readonly [string, string, string[]]> = [
  [CRM, 'crm', []],
  ['com.qa.hr', 'hr', []],
  ['com.qa.crm2', 'crm', [CRM]],
  ['com.qa.crm.custom', 'crm_custom', []],
  ['com.qa.base', 'base', []],
];

function registryWithCrmShipping(type: 'permission' | 'position'): SchemaRegistry {
  const registry = new SchemaRegistry({ multiTenant: false });
  for (const [id, namespace, deps] of PACKAGES) {
    const dependencies = Object.fromEntries(deps.map((d) => [d, '*']));
    registry.installPackage({ id, name: namespace, namespace, version: '1.0.0', type: 'app', dependencies } as never, 'code' as never);
  }
  registry.registerItem(type, { name: X, label: 'Shipped by crm', ...(type === 'permission' ? { objects: {} } : {}) } as never, 'name' as never, CRM);
  return registry;
}

const ROWS: ReadonlyArray<readonly [string, 'permission' | 'position', string | null, string | undefined]> = [
  // label, type, row package, stamp hydration grafts (undefined: the row's own package)
  ['an unbound permission set', 'permission', null, undefined],
  ['hr\'s own permission set (another namespace)', 'permission', 'com.qa.hr', undefined],
  ['crm\'s own stored permission set (the declarer\'s slot)', 'permission', CRM, undefined],
  ['a permission set of a package of crm\'s namespace', 'permission', 'com.qa.crm2', undefined],
  ['a permission set of a package of a shareable namespace', 'permission', 'com.qa.base', undefined],
  ['crm\'s customization pair\'s permission set, wearing crm\'s envelope', 'permission', 'com.qa.crm.custom', CRM],
  ['hr\'s position (a type of one holder per name)', 'position', 'com.qa.hr', undefined],
  ['an unbound position', 'position', null, undefined],
];

describe('findStoredSecurityCatalogRowHolders answers the cold boot\'s per-row verdict (#42026)', () => {
  it.each(ROWS)('%s', (_label, type, rowPackage, stamp) => {
    // The step's registry: no stored row registered.
    const offline = registryWithCrmShipping(type);
    const held = findPackageHeldSecurityCatalogNames(offline).find((e) => e.catalogType === type && e.name === X);
    expect(held?.packageIds).toEqual([CRM]);
    const answer = findStoredSecurityCatalogRowHolders(offline, { catalogType: type, name: X, packageId: rowPackage }, held!.packageIds);

    // The cold boot's registry: the row registered as hydration registers it.
    const booted = registryWithCrmShipping(type);
    const body = { name: X, label: 'stored', _provenance: 'org', ...(type === 'permission' ? { objects: {} } : {}) };
    if (rowPackage === null) booted.registerItem(type, body as never, 'name' as never);
    else booted.registerItem(type, { ...body, _packageId: stamp ?? rowPackage } as never, 'name' as never, undefined, { storedRowPackage: rowPackage });
    const refused = findEnvironmentHeldSecurityCatalogNames(booted)
      .filter((c) => c.catalogType === type && c.name === X)
      .map((c) => c.incomingPackageId);

    expect(answer).toEqual(refused);
  });

  it('another namespace\'s own permission set is held against nobody; the unbound fork against the holder', () => {
    const offline = registryWithCrmShipping('permission');
    expect(findStoredSecurityCatalogRowHolders(offline, { catalogType: 'permission', name: X, packageId: 'com.qa.hr' }, [CRM])).toEqual([]);
    expect(findStoredSecurityCatalogRowHolders(offline, { catalogType: 'permission', name: X, packageId: null }, [CRM])).toEqual([CRM]);
  });
});

/**
 * [#42047, ADR-0146] Two packages of different namespaces ship one permission
 * set; the stored row is bound to one shipper's customization pair. The cold
 * boot's hydration grafts the envelope the lookup scoped to the pair answers,
 * which falls back to the shipper registered FIRST, and keeps it only when the
 * pair is that shipper's: the row wears its base's stamp where the base
 * registered first, its own where the base registered second. The step answers
 * the boot's verdict in all four cells (the boot's own verdict is measured on a
 * real hydrating boot in `@objectstack/cli`'s
 * `security-catalog-overlays-42047.test.ts`).
 */
describe('findStoredSecurityCatalogRowHolders: a customization pair\'s set of a name two namespaces ship (#42047)', () => {
  const ALPHA = 'com.qa.alpha';
  const BETA = 'com.qa.beta';
  const NS: Record<string, string> = { [ALPHA]: 'alpha', [BETA]: 'beta' };

  function twoShippers(order: readonly string[]): SchemaRegistry {
    const registry = new SchemaRegistry({ multiTenant: false });
    for (const base of order) {
      registry.installPackage({ id: base, name: NS[base], namespace: NS[base], version: '1.0.0', type: 'app', dependencies: {} } as never, 'code' as never);
    }
    for (const base of order) {
      registry.installPackage({
        id: `${base}.custom`, name: `${NS[base]}_custom`, namespace: `${NS[base]}_custom`, version: '1.0.0', type: 'module', dependencies: { [base]: '^1' },
      } as never, 'code' as never);
    }
    for (const base of order) registry.registerItem('permission', { name: X, label: `Shipped by ${base}`, objects: {} } as never, 'name' as never, base);
    return registry;
  }

  const CELLS: ReadonlyArray<readonly [string, readonly [string, string], string, readonly string[]]> = [
    // label, registration order, customized base, the boot's refusal
    ['alpha, beta; the pair of beta (registered second)', [ALPHA, BETA], BETA, []],
    ['beta, alpha; the pair of alpha (registered second)', [BETA, ALPHA], ALPHA, []],
    ['CONTROL alpha, beta; the pair of alpha (registered first)', [ALPHA, BETA], ALPHA, [ALPHA]],
    ['CONTROL beta, alpha; the pair of beta (registered first)', [BETA, ALPHA], BETA, [BETA]],
  ];

  it.each(CELLS)('%s', (_label, order, customized, refused) => {
    const pair = `${customized}.custom`;
    const offline = twoShippers(order);
    const held = findPackageHeldSecurityCatalogNames(offline).find((e) => e.catalogType === 'permission' && e.name === X);
    expect([...held!.packageIds].sort()).toEqual([ALPHA, BETA]);
    const answer = findStoredSecurityCatalogRowHolders(offline, { catalogType: 'permission', name: X, packageId: pair }, held!.packageIds);
    expect(answer).toEqual(refused);

    // The boot's registry, the row wearing the stamp hydration grafts: its
    // base's where the base registered first, its own otherwise.
    const booted = twoShippers(order);
    booted.registerItem('permission', { name: X, label: 'stored', _provenance: 'org', objects: {}, _packageId: customized === order[0] ? customized : pair } as never,
      'name' as never, undefined, { storedRowPackage: pair });
    expect(findEnvironmentHeldSecurityCatalogNames(booted)
      .filter((c) => c.catalogType === 'permission' && c.name === X)
      .map((c) => c.incomingPackageId)).toEqual(refused);
  });
});
