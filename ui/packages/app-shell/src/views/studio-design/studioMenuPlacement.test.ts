// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37200 — Studio's menu placement table agrees with the registry
 * and with the ruled order (ruling on #37192; ADR-0084 amended 2026-11-26,
 * objectstack#37564: `dataset` and `position` placed in 常用 by name;
 * objectstack#37087: `form` listed, and placed in 常用 by name).
 *
 * Three holds:
 *  - against `DEFAULT_METADATA_TYPE_REGISTRY`: every type the directory can
 *    list has exactly one row unless the menu draws no row for it
 *    (`STUDIO_MENU_NO_ROW_TYPES`: `datasource`, objectstack#37920), and every
 *    row names a registered, listable type — so a newly registered type fails
 *    here until it is placed;
 *  - against the ruling: the rows, in order, with their tiers. The expected
 *    values are literals, so a reordered or re-tiered row fails here, not in
 *    the menu;
 *  - against ADR-0084's type-to-group table: its Order and Tier columns
 *    equal this list, group by group, so the record and the code cannot drift
 *    apart; a drift either way names the type.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { HIDDEN_DIRECTORY_TYPES } from '../metadata-admin/directoryScope.js';
import { STUDIO_MENU_NO_ROW_TYPES, STUDIO_MENU_PLACEMENT } from './studioMenuPlacement.js';

/** The types a package's directory can list: every registered type it does not hide. */
const DIRECTORY_TYPES = DEFAULT_METADATA_TYPE_REGISTRY.map((entry) => entry.type).filter(
  (type) => !HIDDEN_DIRECTORY_TYPES.has(type),
);

/** The types the menu draws a row for: every type the directory lists but the no-row ones. */
const LISTABLE_TYPES = DIRECTORY_TYPES.filter((type) => !STUDIO_MENU_NO_ROW_TYPES.has(type));

describe('the menu placement table agrees with the registry (objectstack#37200)', () => {
  it('every type the directory can list has exactly one row', () => {
    for (const type of LISTABLE_TYPES) {
      expect(STUDIO_MENU_PLACEMENT.filter((row) => row.type === type).length, type).toBe(1);
    }
  });

  it('every row names a registered type the directory lists', () => {
    const registered = new Set<string>(DEFAULT_METADATA_TYPE_REGISTRY.map((entry) => entry.type));
    for (const row of STUDIO_MENU_PLACEMENT) {
      expect(registered.has(row.type), row.type).toBe(true);
      expect(HIDDEN_DIRECTORY_TYPES.has(row.type), row.type).toBe(false);
    }
  });

  it('the rows and the listable types are the same set', () => {
    expect(STUDIO_MENU_PLACEMENT.map((row) => row.type).sort()).toEqual([...LISTABLE_TYPES].sort());
  });

  // ADR-0084, amended 2026-11-26, decision 12: the type stays registered `system` and the
  // directory still lists it; like `field`, it is a type that draws no row.
  it('datasource is a registered system type the directory lists, and it has no row (objectstack#37920)', () => {
    expect([...STUDIO_MENU_NO_ROW_TYPES]).toEqual(['datasource']);
    expect(DEFAULT_METADATA_TYPE_REGISTRY.find((entry) => entry.type === 'datasource')?.domain).toBe('system');
    expect(DIRECTORY_TYPES).toContain('datasource');
    expect(STUDIO_MENU_PLACEMENT.map((row) => row.type)).not.toContain('datasource');
  });
});

describe('the menu placement table holds the ruled order and tiers (objectstack#37200)', () => {
  it('常用: object, dataset · app, page, dashboard, report, form · flow · permission, position · agent, tool, skill, in that order', () => {
    expect(STUDIO_MENU_PLACEMENT.filter((row) => row.tier === 'common').map((row) => row.type)).toEqual([
      'object', 'dataset',
      'app', 'page', 'dashboard', 'report', 'form',
      'flow',
      'permission', 'position',
      'agent', 'tool', 'skill',
    ]);
  });

  it("高级: every other type, in the proposal's order", () => {
    expect(STUDIO_MENU_PLACEMENT.filter((row) => row.tier === 'advanced').map((row) => row.type)).toEqual([
      'picklist', 'hook', 'mapping', 'object_extension', 'seed', 'picklist_extension',
      'view', 'action',
      'job',
      'doc', 'book', 'email_template', 'translation', 'api', 'external_catalog',
      'assignment_rule', 'sharing_rule', 'queue', 'capability', 'position_extension', 'permission_extension',
      'ai_context', 'knowledge_source',
    ]);
  });

  it('the common rows come first, and every row carries one of the two tiers', () => {
    const tiers = STUDIO_MENU_PLACEMENT.map((row) => row.tier);
    expect(new Set(tiers)).toEqual(new Set(['common', 'advanced']));
    expect(tiers.indexOf('advanced')).toBe(tiers.lastIndexOf('common') + 1);
  });

  it('picklist and email template are advanced, as ruled', () => {
    expect(STUDIO_MENU_PLACEMENT.find((row) => row.type === 'picklist')?.tier).toBe('advanced');
    expect(STUDIO_MENU_PLACEMENT.find((row) => row.type === 'email_template')?.tier).toBe('advanced');
  });

  // ADR-0084, amended 2026-11-26 ("Placements, and what moves to Setup"): two
  // placements by name. The rule's tests alone would sort each of them 高级.
  it('dataset and position are common, placed by name: dataset directly after object, position directly after permission', () => {
    const types = STUDIO_MENU_PLACEMENT.map((row) => row.type);
    expect(STUDIO_MENU_PLACEMENT.find((row) => row.type === 'dataset')?.tier).toBe('common');
    expect(STUDIO_MENU_PLACEMENT.find((row) => row.type === 'position')?.tier).toBe('common');
    expect(types.indexOf('dataset')).toBe(types.indexOf('object') + 1);
    expect(types.indexOf('position')).toBe(types.indexOf('permission') + 1);
  });

  // ADR-0084, amended 2026-11-26: 「表单放常用」, and item 11 of that amendment's
  // list for the place — last of 界面 UI's 常用 types. objectstack#37087 takes the
  // type off the directory's hidden types, so it owes a row here.
  it('form is listed and common, placed by name: directly after report, and so directly before view (objectstack#37087)', () => {
    const types = STUDIO_MENU_PLACEMENT.map((row) => row.type);
    expect(HIDDEN_DIRECTORY_TYPES.has('form')).toBe(false);
    expect(LISTABLE_TYPES).toContain('form');
    expect(STUDIO_MENU_PLACEMENT.find((row) => row.type === 'form')?.tier).toBe('common');
    expect(types.indexOf('form')).toBe(types.indexOf('report') + 1);
    const ui = types.filter((type) => DOMAIN_OF.get(type) === 'ui');
    expect(ui[ui.indexOf('form') + 1]).toBe('view');
  });

  // The two types the directory still hides, and why each draws no row.
  it('CONTROL: field and package stay hidden, and neither has a row', () => {
    expect([...HIDDEN_DIRECTORY_TYPES].sort()).toEqual(['field', 'package']);
    const types = STUDIO_MENU_PLACEMENT.map((row) => row.type);
    expect(types).not.toContain('field');
    expect(types).not.toContain('package');
  });

  it('each row holds a type and a tier, and nothing else (the group stays the served domain)', () => {
    for (const row of STUDIO_MENU_PLACEMENT) {
      expect(Object.keys(row).sort(), row.type).toEqual(['tier', 'type']);
    }
  });
});

const HERE = dirname(fileURLToPath(import.meta.url));
const ADR_0084 = resolve(HERE, '../../../../../../docs/adr/0084-application-builder-information-architecture.md');

/** One row of ADR-0084's type-to-group table: `| Group | domain | Order | Registered type | Tier |`. */
interface AdrRow {
  readonly domain: string;
  readonly order: number;
  readonly type: string;
  readonly tier: 'common' | 'advanced';
}

const ADR_ROW = /^\| \*\*[^|]+\*\* \| `([a-z_]+)` \| (\d+) \| `([a-z_]+)`[^|]* \| (常用|高级) \|$/;

function adrRows(): AdrRow[] {
  return readFileSync(ADR_0084, 'utf8')
    .split('\n')
    .map((line) => ADR_ROW.exec(line.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m): AdrRow => ({ domain: m[1], order: Number(m[2]), type: m[3], tier: m[4] === '常用' ? 'common' : 'advanced' }));
}

/**
 * One no-row entry of the same table: Order `—`, Tier `—` — a registered type
 * the menu draws no row for (`field`, edited inside its object; `datasource`,
 * decision 12), still written under the group its domain serves.
 */
interface AdrNoRow {
  readonly domain: string;
  readonly type: string;
}

const ADR_NO_ROW = /^\| \*\*[^|]+\*\* \| `([a-z_]+)` \| — \| `([a-z_]+)`[^|]* \| — \|$/;

function adrNoRows(): AdrNoRow[] {
  return readFileSync(ADR_0084, 'utf8')
    .split('\n')
    .map((line) => ADR_NO_ROW.exec(line.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m): AdrNoRow => ({ domain: m[1], type: m[2] }));
}

/** Each type's served registry `domain`. */
const DOMAIN_OF = new Map<string, string>(DEFAULT_METADATA_TYPE_REGISTRY.map((entry) => [entry.type, entry.domain]));

describe("the menu placement table equals ADR-0084's Order and Tier columns (objectstack#37200)", () => {
  const rows = adrRows();

  it('the ADR table is read: one row per listable type', () => {
    expect(rows.length).toBe(LISTABLE_TYPES.length);
  });

  it('every type has the same tier in the ADR and in the list', () => {
    for (const row of STUDIO_MENU_PLACEMENT) {
      expect(rows.find((r) => r.type === row.type)?.tier, `${row.type}: ADR-0084 row`).toBe(row.tier);
    }
    for (const r of rows) {
      expect(STUDIO_MENU_PLACEMENT.find((row) => row.type === r.type)?.tier, `${r.type}: placement row`).toBe(r.tier);
    }
  });

  it("every ADR row's group is the type's served domain", () => {
    for (const r of rows) expect(DOMAIN_OF.get(r.type), r.type).toBe(r.domain);
  });

  // objectstack#37977 — the no-row entries are read too, so deleting one, moving
  // it to another group or giving it a menu row again turns this suite red.
  it("the ADR's no-row entries are exactly the registered types the menu draws no row for", () => {
    const placed = new Set<string>(STUDIO_MENU_PLACEMENT.map((row) => row.type));
    const noRow = DEFAULT_METADATA_TYPE_REGISTRY.map((entry) => entry.type).filter((type) => !placed.has(type));
    expect(adrNoRows().map((r) => r.type).sort()).toEqual([...noRow].sort());
    expect(noRow.sort()).toEqual(['datasource', 'field']);
  });

  it("every no-row entry's group is the type's served domain", () => {
    const noRows = adrNoRows();
    expect(noRows.length).toBeGreaterThan(0);
    for (const r of noRows) expect(DOMAIN_OF.get(r.type), r.type).toBe(r.domain);
  });

  it("inside each group, the list's order is the ADR's Order column", () => {
    for (const domain of new Set(rows.map((r) => r.domain))) {
      const adr = rows.filter((r) => r.domain === domain).sort((a, b) => a.order - b.order).map((r) => r.type);
      const list = STUDIO_MENU_PLACEMENT.filter((row) => DOMAIN_OF.get(row.type) === domain).map((row) => row.type);
      expect(list, `group ${domain}`).toEqual(adr);
    }
  });
});

/** One group of the menu as the list and the registry draw it: its 常用 types, then its 高级 types. */
function groupTiers(domain: string): { common: string[]; advanced: string[] } {
  const rows = STUDIO_MENU_PLACEMENT.filter((row) => DOMAIN_OF.get(row.type) === domain);
  return {
    common: rows.filter((row) => row.tier === 'common').map((row) => row.type),
    advanced: rows.filter((row) => row.tier === 'advanced').map((row) => row.type),
  };
}

describe('the groups the 2026-11-26 placements touch read as ADR-0084 lists them (objectstack#37564)', () => {
  it('the registry serves dataset under data, so the menu draws it in 数据 Data with no special case', () => {
    expect(DOMAIN_OF.get('dataset')).toBe('data');
    expect(DOMAIN_OF.get('dashboard')).toBe('ui');
    expect(DOMAIN_OF.get('report')).toBe('ui');
  });

  // objectstack#39536 — `picklist_extension`, registered after the ruling, last in its group (ADR-0084 item 6).
  it('数据 Data: object · dataset | picklist · hook · mapping · object_extension · seed · picklist_extension', () => {
    expect(groupTiers('data')).toEqual({
      common: ['object', 'dataset'],
      advanced: ['picklist', 'hook', 'mapping', 'object_extension', 'seed', 'picklist_extension'],
    });
  });

  // objectstack#37087 — `form` is registered `ui` (ADR-0159 D2) and listed, so it joins the 常用 types, after `report`.
  it('界面 UI closes up behind dataset and gains form: app · page · dashboard · report · form | view · action', () => {
    expect(DOMAIN_OF.get('form')).toBe('ui');
    expect(groupTiers('ui')).toEqual({
      common: ['app', 'page', 'dashboard', 'report', 'form'],
      advanced: ['view', 'action'],
    });
  });

  // objectstack#37920 — the datasource row is gone; external_catalog closes up behind api.
  it('平台 Platform: no 常用 type | doc · book · email_template · translation · api · external_catalog', () => {
    expect(groupTiers('system')).toEqual({
      common: [],
      advanced: ['doc', 'book', 'email_template', 'translation', 'api', 'external_catalog'],
    });
  });

  // objectstack#41796 — `position_extension`, registered after the ruling, last in its group (ADR-0084 item 6);
  // objectstack#41797 — `permission_extension` after it, the same way.
  it('访问 Access: permission · position | assignment_rule · sharing_rule · queue · capability · position_extension · permission_extension', () => {
    expect(groupTiers('security')).toEqual({
      common: ['permission', 'position'],
      advanced: ['assignment_rule', 'sharing_rule', 'queue', 'capability', 'position_extension', 'permission_extension'],
    });
  });
});
