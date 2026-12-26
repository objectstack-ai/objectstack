// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44079] The namespace {@link isOwnPackageItem} judges a holder in: its
 * package record's, and, for the id a multi-package stack holds its own
 * top-level items under (no record), the one that stack declares. The doors
 * over a real kernel are `meta-own-item-beside-stack-item-44079.integration.test.ts`
 * (`@objectstack/runtime`); this file holds the readings a door cannot reach.
 */

import { describe, expect, it } from 'vitest';
import { isListedOwnItemRow, isNameHolderRow, isOwnPackageItem, isOwnPackageItemRow, isOwnViewRow } from './protocol-own-package-item.js';

const STACK = 'com.acme.suite';
const OTHER = 'com.qa.other';
const NAME = 'suite_welcome';
const SHIPPED_BY_STACK: ReadonlySet<string> = new Set([STACK]);

/** An engine whose registry lists `packages` (id to namespace) and records `stacks` (id to namespace). */
const engineOf = (packages: Record<string, string | undefined>, stacks?: Record<string, string>) => ({
  registry: {
    getPackage: (id: string) => (id in packages ? { manifest: { id, namespace: packages[id] } } : undefined),
    getAllPackages: () => Object.entries(packages).map(([id, namespace]) => ({ manifest: { id, namespace } })),
    ...(stacks === undefined ? {} : { residualOwnerNamespaceOf: (id: string) => stacks[id] }),
  },
});
const owns = (engine: unknown, type: string, packageId: string, shippers = SHIPPED_BY_STACK) =>
  isOwnPackageItem(engine, type, NAME, packageId, undefined, shippers);

describe('the namespace a holder with no package record is judged in (#44079)', () => {
  it('is the one the stack declares: a package of another namespace holds its own item, by every verdict', () => {
    const engine = engineOf({ [OTHER]: 'other' }, { [STACK]: 'suite' });
    expect(owns(engine, 'page', OTHER)).toBe(true);
    const row = { package_id: OTHER, metadata: { name: NAME } };
    expect(isOwnPackageItemRow(engine, 'page', NAME, row, SHIPPED_BY_STACK)).toBe(true);
    expect(isNameHolderRow(engine, 'page', NAME, row, SHIPPED_BY_STACK)).toBe(true);
  });

  it('is none for an engine with no such reader, which answers as before', () => {
    expect(owns(engineOf({ [OTHER]: 'other' }), 'page', OTHER)).toBe(false);
  });

  it('is never read for an id with a package record, also one that declares none', () => {
    expect(owns(engineOf({ [OTHER]: 'other', [STACK]: undefined }, { [STACK]: 'suite' }), 'page', OTHER)).toBe(false);
    expect(owns(engineOf({ [OTHER]: 'other', [STACK]: 'other' }, { [STACK]: 'suite' }), 'page', OTHER)).toBe(false);
  });

  it('is never read for a permission set: the install and the save keep a stack\'s own set for itself', () => {
    expect(owns(engineOf({ [OTHER]: 'other' }, { [STACK]: 'suite' }), 'permission', OTHER)).toBe(false);
    // CONTROL: beside a PACKAGE of that namespace the set is the writer's own.
    expect(owns(engineOf({ [OTHER]: 'other', [STACK]: 'suite' }), 'permission', OTHER)).toBe(true);
  });

  it('is never read for a type the seal never judges: the holder count of a door naming no package stays as it was', () => {
    const row = { package_id: OTHER, metadata: { name: NAME } };
    for (const type of ['email_template', 'dashboard', 'report']) {
      expect(isNameHolderRow(engineOf({ [OTHER]: 'other' }, { [STACK]: 'suite' }), type, NAME, row, SHIPPED_BY_STACK), type).toBe(false);
    }
  });

  it('a stored row bound to the stack\'s own id: never its own item beside the item the stack ships, its own beside another namespace\'s', () => {
    const engine = engineOf({ [OTHER]: 'other' }, { [STACK]: 'suite' });
    const row = { package_id: STACK, metadata: { name: NAME } };
    expect(isOwnPackageItemRow(engine, 'page', NAME, row, SHIPPED_BY_STACK)).toBe(false);
    expect(isOwnPackageItemRow(engine, 'page', NAME, row, new Set([STACK, OTHER]))).toBe(false);
    expect(isOwnPackageItemRow(engine, 'page', NAME, row, new Set([OTHER]))).toBe(true);
  });
});

describe('[#44111] a package\'s own published view, beside a view of the name another package ships', () => {
  const CRM = 'com.qa.crm';
  const HR = 'com.qa.hr';
  const DEP = 'com.qa.dep';
  const VIEW = 'qa_obj.qa_view';
  const SHIPPED_BY_CRM: ReadonlySet<string> = new Set([CRM]);
  /** A registry listing crm, hr (another namespace), crm's pair and a package that depends on crm. */
  const manifests: Record<string, Record<string, unknown>> = {
    [CRM]: { id: CRM, type: 'app', namespace: 'crm' },
    [HR]: { id: HR, type: 'app', namespace: 'hr' },
    [`${CRM}.custom`]: { id: `${CRM}.custom`, type: 'app', namespace: 'crm_custom', dependencies: { [CRM]: '^1.0.0' } },
    [DEP]: { id: DEP, type: 'app', namespace: 'dep', dependencies: { [CRM]: '^1.0.0' } },
  };
  const engine = {
    registry: {
      getPackage: (id: string) => (id in manifests ? { manifest: manifests[id] } : undefined),
      getAllPackages: () => Object.values(manifests).map((manifest) => ({ manifest })),
    },
  };
  const row = (packageId: unknown, body: Record<string, unknown> = { name: VIEW }) => ({ package_id: packageId, metadata: body });

  it('a view row bound to a package with no claim on the shipper is that package\'s own, whatever the two namespaces', () => {
    expect(isOwnViewRow(engine, 'view', VIEW, row(HR), SHIPPED_BY_CRM)).toBe(true);
    expect(isOwnViewRow(engine, 'views', VIEW, row(HR), SHIPPED_BY_CRM)).toBe(true);
    expect(isListedOwnItemRow(engine, 'view', VIEW, row(HR), SHIPPED_BY_CRM)).toBe(true);
    // A literal name carries its prefix in itself: a package of the shipper's namespace is judged the same.
    const coOwner = { registry: { ...engine.registry, getPackage: (id: string) => (id === HR ? { manifest: { id: HR, namespace: 'crm' } } : engine.registry.getPackage(id)) } };
    expect(isOwnViewRow(coOwner, 'view', VIEW, row(HR), SHIPPED_BY_CRM)).toBe(true);
  });

  it('CONTROL: the shipper\'s own row, its customization pair\'s, a dependent\'s and a row declaring `overrides` stay the shipper\'s view', () => {
    expect(isOwnViewRow(engine, 'view', VIEW, row(CRM), SHIPPED_BY_CRM)).toBe(false);
    expect(isOwnViewRow(engine, 'view', VIEW, row(`${CRM}.custom`), SHIPPED_BY_CRM)).toBe(false);
    expect(isOwnViewRow(engine, 'view', VIEW, row(DEP), SHIPPED_BY_CRM)).toBe(false);
    expect(isOwnViewRow(engine, 'view', VIEW, row(HR, { name: VIEW, overrides: { package: CRM } }), SHIPPED_BY_CRM)).toBe(false);
    expect(isOwnViewRow(engine, 'view', VIEW, row(HR, JSON.stringify({ name: VIEW, overrides: { package: CRM } }) as never), SHIPPED_BY_CRM)).toBe(false);
  });

  it('CONTROL: a view row that carries a form keeps the address the stored-form census reads it at (ADR-0159 D7)', () => {
    const form = { type: 'simple', sections: [{ fields: ['name'] }] };
    expect(isOwnViewRow(engine, 'view', VIEW, row(HR, { name: VIEW, object: 'qa_obj', viewKind: 'form', config: form }), SHIPPED_BY_CRM)).toBe(false);
    expect(isOwnViewRow(engine, 'view', VIEW, row(HR, JSON.stringify({ name: VIEW, object: 'qa_obj', viewKind: 'form', config: form }) as never), SHIPPED_BY_CRM)).toBe(false);
    expect(isOwnViewRow(engine, 'view', VIEW, row(HR, { name: VIEW, object: 'qa_obj', formViews: { contact: form } }), SHIPPED_BY_CRM)).toBe(false);
    // A list view of the same package is still its own.
    expect(isOwnViewRow(engine, 'view', VIEW, row(HR, { name: VIEW, object: 'qa_obj', config: { type: 'grid', columns: [] } }), SHIPPED_BY_CRM)).toBe(true);
  });

  it('CONTROL: a row bound to the App a shipping module is composed into, or to another module of that App, overlays the module\'s view', () => {
    const APP = 'com.qa.suite';
    const MODULE = `${APP}.service`;
    const SIBLING = `${APP}.sales`;
    const suite: Record<string, Record<string, unknown>> = {
      ...manifests,
      [APP]: { id: APP, type: 'app', namespace: 'suite' },
      [MODULE]: { id: MODULE, type: 'module', namespace: 'suite', dependencies: { [APP]: '^3.0.0' } },
      [SIBLING]: { id: SIBLING, type: 'module', namespace: 'suite', dependencies: { [APP]: '^3.0.0' } },
    };
    const composed = {
      registry: {
        getPackage: (id: string) => (id in suite ? { manifest: suite[id] } : undefined),
        getAllPackages: () => Object.values(suite).map((manifest) => ({ manifest })),
      },
    };
    const SHIPPED_BY_MODULE: ReadonlySet<string> = new Set([MODULE]);
    expect(isOwnViewRow(composed, 'view', VIEW, row(APP), SHIPPED_BY_MODULE)).toBe(false);
    expect(isOwnViewRow(composed, 'view', VIEW, row(SIBLING), SHIPPED_BY_MODULE)).toBe(false);
    expect(isListedOwnItemRow(composed, 'view', VIEW, row(APP), SHIPPED_BY_MODULE)).toBe(false);
    // A package outside that App is still its own view's holder.
    expect(isOwnViewRow(composed, 'view', VIEW, row(HR), SHIPPED_BY_MODULE)).toBe(true);
  });

  it('CONTROL: a row bound to no package, a name nobody ships and any other type answer false, so a view never joins the door types', () => {
    for (const unbound of [null, undefined, '', 'sys_metadata']) {
      expect(isOwnViewRow(engine, 'view', VIEW, row(unbound), SHIPPED_BY_CRM), String(unbound)).toBe(false);
    }
    expect(isOwnViewRow(engine, 'view', VIEW, row(HR), new Set())).toBe(false);
    for (const type of ['dashboard', 'page', 'object']) {
      expect(isOwnViewRow(engine, type, VIEW, row(HR), SHIPPED_BY_CRM), type).toBe(false);
    }
    // The door predicates are untouched: the bare read and the save count no second holder of a literal name.
    expect(isNameHolderRow(engine, 'view', VIEW, row(HR), SHIPPED_BY_CRM)).toBe(false);
    expect(isOwnPackageItemRow(engine, 'view', VIEW, row(HR), SHIPPED_BY_CRM)).toBe(false);
  });

});
