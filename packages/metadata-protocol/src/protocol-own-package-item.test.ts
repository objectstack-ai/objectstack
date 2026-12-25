// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44079] The namespace {@link isOwnPackageItem} judges a holder in: its
 * package record's, and, for the id a multi-package stack holds its own
 * top-level items under (no record), the one that stack declares. The doors
 * over a real kernel are `meta-own-item-beside-stack-item-44079.integration.test.ts`
 * (`@objectstack/runtime`); this file holds the readings a door cannot reach.
 */

import { describe, expect, it } from 'vitest';
import { isNameHolderRow, isOwnPackageItem, isOwnPackageItemRow } from './protocol-own-package-item.js';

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
