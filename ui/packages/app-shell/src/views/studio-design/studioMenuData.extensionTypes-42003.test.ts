// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42003 — the extension types in Studio's menu.
 *
 * Pinned, as an ENUMERATION over every registered extension type (the
 * registry's `*_extension` types), so the next one cannot drop out silently:
 *  - the menu builds a row for each when the sweep lists it on the package,
 *    with its own line icon;
 *  - on a base package, a type only its `.custom` pair holds is listed
 *    (`sweepWithPairAdditions`): the pair's items are bound to the
 *    pair, so the base's sweep never named the base for them;
 *  - the Setup-written ones (`position_extension`, `permission_extension`)
 *    point to Setup's page for whoever may open Setup, and only those.
 */

import { describe, expect, it } from 'vitest';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { scopeDirectoryEntries } from '../metadata-admin/directoryScope.js';
import { accessDirectoryPath } from '../setup/accessDirectory.js';
import { STUDIO_MENU_TYPE_ICONS } from './StudioMenu.js';
import {
  STUDIO_SETUP_WRITTEN_TYPES,
  isStudioSetupWrittenType,
  studioMenuEntryWithSetupPointer,
} from './studioMenuData.js';
import { sweepWithPairAdditions } from './packageDiagnostics.js';
import { diagnosticsTallies } from '../metadata-admin/diagnosticsTallies.js';
import { buildStudioMenu, type StudioMenuEntry } from './studioMenuModel.js';

const BASE = 'com.example.showcase';
const PAIR = `${BASE}.custom`;

const EXTENSION_TYPES = DEFAULT_METADATA_TYPE_REGISTRY.map((e) => e.type).filter((t) => t.endsWith('_extension'));
const served = DEFAULT_METADATA_TYPE_REGISTRY.map((e) => ({ type: e.type, label: e.label, domain: e.domain }));

const sweepOf = (stats: Record<string, { count: number; packages: string[] }>) => ({
  entries: [],
  total: 0,
  scannedTypes: 1,
  scannedItems: 1,
  stats: Object.fromEntries(Object.entries(stats).map(([type, s]) => [type, { ...s, locked: 0 }])),
});

const typeEntries = (menu: ReturnType<typeof buildStudioMenu>): StudioMenuEntry[] =>
  menu.flatMap((g) => g.entries).filter((e) => e.kind === 'type');

describe('every registered extension type is drawn in the menu (objectstack#42003)', () => {
  it('the enumeration is not vacuous', () => {
    expect(EXTENSION_TYPES).toEqual(
      expect.arrayContaining(['object_extension', 'picklist_extension', 'position_extension', 'permission_extension']),
    );
  });

  it.each(EXTENSION_TYPES)('%s: a row on the pair the sweep lists it on, with its own icon', (type) => {
    const types = scopeDirectoryEntries(served, {
      environment: false,
      packageId: PAIR,
      packagesByType: { [type]: [PAIR] },
    });
    const menu = buildStudioMenu({
      scope: { kind: 'package', packageId: PAIR },
      types,
      counts: { [type]: 2 },
      settled: true,
      setupDirectory: true,
    });
    const row = typeEntries(menu).find((e) => e.type === type);
    expect(row?.count).toBe(2);
    expect(STUDIO_MENU_TYPE_ICONS[type]).toBeDefined();
  });

  it.each(EXTENSION_TYPES)('%s: listed on the base when only its pair holds one', (type) => {
    const base = sweepOf({ object: { count: 3, packages: [BASE] } });
    const { packagesByType } = diagnosticsTallies(base);
    // Before: the base's directory rule drops the type.
    expect(
      scopeDirectoryEntries(served, { environment: false, packageId: BASE, packagesByType }).map((e) => e.type),
    ).not.toContain(type);
    const pair = sweepOf({ [type]: { count: 1, packages: [PAIR] } });
    const scoped = diagnosticsTallies(sweepWithPairAdditions(base, pair, BASE)).packagesByType;
    expect(
      scopeDirectoryEntries(served, { environment: false, packageId: BASE, packagesByType: scoped }).map((e) => e.type),
    ).toContain(type);
  });
});

describe('the packages of a type the pair adds to', () => {
  it('a type the pair counts nothing of is left as it is', () => {
    const base = sweepOf({ object: { count: 2, packages: [BASE] } });
    const pair = sweepOf({ object: { count: 0, packages: [BASE] }, view: { count: 0, packages: [] } });
    expect(sweepWithPairAdditions(base, pair, BASE).stats).toEqual(base.stats);
  });

  it('a type the base already lists names the base once', () => {
    const base = sweepOf({ object: { count: 2, packages: [BASE] } });
    const pair = sweepOf({ object: { count: 1, packages: [PAIR] } });
    expect(sweepWithPairAdditions(base, pair, BASE).stats?.object.packages).toEqual([BASE, PAIR]);
  });
});

describe('Setup-written types point to Setup (rulings 7865852152, 7867516071)', () => {
  const entryOf = (type: string): StudioMenuEntry => ({ key: `type:${type}`, kind: 'type', type, to: `/studio/${BASE}/metadata/${type}`, tier: 'advanced' });

  it('exactly the two Setup-written types', () => {
    expect(Object.keys(STUDIO_SETUP_WRITTEN_TYPES).sort()).toEqual(['permission_extension', 'position_extension']);
    for (const type of EXTENSION_TYPES) {
      expect(isStudioSetupWrittenType(type)).toBe(type === 'position_extension' || type === 'permission_extension');
    }
  });

  it('position_extension opens Setup\'s positions, permission_extension Setup\'s permission sets', () => {
    expect(studioMenuEntryWithSetupPointer(entryOf('position_extension'), true)).toMatchObject({
      to: accessDirectoryPath('position'),
      setup: true,
    });
    expect(studioMenuEntryWithSetupPointer(entryOf('permission_extension'), true)).toMatchObject({
      to: accessDirectoryPath('permission'),
      setup: true,
    });
  });

  it('without Setup access the row keeps its Studio list, which is read-only', () => {
    const e = entryOf('position_extension');
    expect(studioMenuEntryWithSetupPointer(e, false)).toBe(e);
  });

  it.each(['object_extension', 'picklist_extension', 'object'])('CONTROL: %s keeps its Studio row', (type) => {
    const e = entryOf(type);
    expect(studioMenuEntryWithSetupPointer(e, true)).toBe(e);
  });
});
