// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36899 — Studio's left menu as data (ADR-0084, amended): six
 * groups in the amendment's order, a type in the group of its served domain,
 * the four entries that open no type's list in the groups of what they hold,
 * and the entry each Studio page marks current.
 *
 * objectstack#37201 — the menu reads the placement table (ADR-0084, amended
 * 2026-11-25): each group's entries in the table's order, each stamped with
 * its tier, the four entries that are not a type in 高级, a 常用 type the
 * settled sweep counts none of marked empty, and the 常用 types always listed.
 *
 * objectstack#37360 — 全部类型 All types (ADR-0084, amended 2026-11-25): a
 * package's entry under no group, opening the area's type directory, which is
 * now its current entry; CONTROL: the fold's rule still leaves out a 高级 type
 * the package holds none of.
 *
 * objectstack#38150 — the organization's own flows left the menu with their
 * scope (ADR-0084, amended 2026-11-26, `#amendment-2026-11-26-org`): two
 * entries that are not a type remain, and no menu holds a row for the items
 * of no package. Every case below that listed that row is rewritten on
 * purpose, and the cases that ran on the scope's segment keep their `~all` leg.
 */

import { describe, expect, it } from 'vitest';
import {
  STUDIO_MENU_ADVANCED_COOKIE,
  STUDIO_MENU_ALWAYS_TYPES,
  STUDIO_MENU_GROUPS,
  STUDIO_MENU_OVERVIEW_KEY,
  buildStudioMenu,
  readStudioMenuAdvancedCookie,
  studioMenuAllTypesEntry,
  studioMenuCurrentKey,
  studioMenuDraftedTypes,
  studioMenuEntryMatches,
  studioMenuOverviewEntry,
  studioMenuOverviewMatches,
  studioMenuScope,
  studioMenuTiers,
} from './studioMenuModel';
import { STUDIO_MENU_NO_ROW_TYPES, STUDIO_MENU_PLACEMENT } from './studioMenuPlacement';
import { studioMenuGroupLabel } from './studioMenuGroupLabel';
import { translateMetadataDomain } from '../metadata-admin/i18n';
// The zh rows of the menu's own names live in `@object-ui/i18n`'s lazily loaded `studio` namespace.
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');

const PKG = 'com.example.crm';
const TYPES = [
  { type: 'object', domain: 'data' },
  { type: 'view', domain: 'ui' },
  { type: 'flow', domain: 'automation' },
  { type: 'datasource', domain: 'system' },
  { type: 'permission', domain: 'security' },
  { type: 'agent', domain: 'ai' },
  { type: 'legacy', domain: 'identity' },
];

const keysOf = (menu: ReturnType<typeof buildStudioMenu>) =>
  Object.fromEntries(menu.map((g) => [g.group, g.entries.map((e) => e.key)]));

describe('the menu groups (objectstack#36899, ADR-0084 amended)', () => {
  it('are the six registered domains, in the amendment\'s order', () => {
    expect(STUDIO_MENU_GROUPS).toEqual(['data', 'ui', 'automation', 'system', 'security', 'ai']);
  });

  // objectstack#37565 — rewritten on purpose: the fourth entry that is not a type, the cross-package
  // environment directory, left the menu for Setup (ADR-0084, amended 2026-11-26, question 5).
  // objectstack#37920 — rewritten on purpose: the served `datasource` draws no row, so 平台 Platform
  // holds diagnostics alone here (ADR-0084, amended 2026-11-26, decision 12). It was `type:datasource`
  // first, opening Setup's Datasources page.
  // objectstack#38150 — rewritten on purpose: the organization's flows left 自动化 Automation with
  // their scope, so two entries that are not a type remain. It listed `orgFlows` after `type:flow`.
  it('a package: every type in its domain\'s group but datasource, and the two entries that are not a type', () => {
    const menu = buildStudioMenu({ scope: studioMenuScope(PKG), types: TYPES, counts: { object: 4 } });
    expect(keysOf(menu)).toEqual({
      data: ['type:object'],
      ui: ['type:view'],
      automation: ['type:flow'],
      system: ['diagnostics'],
      security: ['accessOverview', 'type:permission', 'owd'],
      ai: ['type:agent'],
    });
    const entry = (key: string) => menu.flatMap((g) => g.entries).find((e) => e.key === key)!;
    expect(entry('type:object')).toMatchObject({ to: `/studio/${PKG}/metadata/object?package=${PKG}`, count: 4 });
    expect(entry('type:view').count).toBeUndefined();
    // objectstack#38150 — no entry of any kind opens the retired package-less scope.
    expect(menu.flatMap((g) => g.entries).map((e) => e.key)).not.toContain('orgFlows');
    expect(menu.flatMap((g) => g.entries).some((e) => e.to.startsWith('/studio/~org'))).toBe(false);
    expect(entry('diagnostics').to).toBe(`/studio/${PKG}/metadata/_diagnostics`);
    // objectstack#36905 — the overview's own route.
    expect(entry('owd').to).toBe(`/studio/${PKG}/owd`);
    // objectstack#41283 — 访问总览, the Access group's first row, 常用.
    expect(entry('accessOverview')).toMatchObject({ to: `/studio/${PKG}/access-overview`, tier: 'common' });
    // objectstack#37565 — no entry opens the cross-package leg's directory any more.
    expect(menu.flatMap((g) => g.entries).map((e) => e.kind)).not.toContain('environment');
    expect(menu.flatMap((g) => g.entries).some((e) => e.to.startsWith('/studio/~all/'))).toBe(false);
  });

  // objectstack#37201 — rewritten on purpose: a group is drawn only where it holds an entry
  // (ADR-0084, amended 2026-11-25, §3.3). It was "a package draws all six groups, an empty one included".
  // objectstack#41283 — rewritten on purpose: 访问总览 Access overview joins Access (常用, first).
  it('a package draws a group only where it holds an entry: with no type served, the groups of the entries that are not a type', () => {
    const menu = buildStudioMenu({ scope: studioMenuScope(PKG), types: [], counts: {} });
    expect(keysOf(menu)).toEqual({
      system: ['diagnostics'],
      security: ['accessOverview', 'owd'],
    });
  });

  it.each(['~all'])('%s: the environment\'s menu, only the groups that hold an entry', (segment) => {
    const types = [
      { type: 'position', domain: 'security' },
      { type: 'permission', domain: 'security' },
    ];
    const menu = buildStudioMenu({ scope: studioMenuScope(segment), types, counts: {}, setupDirectory: true });
    // objectstack#37201 — the table's order, not the served one: permission set, then position.
    // objectstack#38150 — and no 自动化 Automation group: the row it held alone is retired.
    expect(keysOf(menu)).toEqual({
      security: ['type:permission', 'type:position'],
    });
    // objectstack#37565 — the environment catalog's lists are Setup's page now: the row opens it there.
    expect(menu.flatMap((g) => g.entries).find((e) => e.key === 'type:position')!.to).toBe(
      '/apps/setup/component/security/access-directory/position?scope=environment',
    );
  });

  // objectstack#37565 — a principal who may not open Setup keeps the list on Studio's cross-package leg.
  it.each([
    ['~all', false, '/studio/~all/metadata/position?scope=environment'],
    ['~all', undefined, '/studio/~all/metadata/position?scope=environment'],
    ['~all', true, '/apps/setup/component/security/access-directory/position?scope=environment'],
  ] as const)('%s, may open Setup: %s → the catalog row opens %s', (segment, setupDirectory, to) => {
    const menu = buildStudioMenu({
      scope: studioMenuScope(segment),
      types: [{ type: 'position', domain: 'security' }],
      counts: {},
      ...(setupDirectory === undefined ? {} : { setupDirectory }),
    });
    expect(menu.flatMap((g) => g.entries).find((e) => e.key === 'type:position')!.to).toBe(to);
  });
});

// ADR-0084, amended 2026-11-26, decision 12: a connection is managed in Setup → Integrations alone.
describe('the menu draws no datasource row (objectstack#37920)', () => {
  const served = [
    { type: 'api', domain: 'system' },
    { type: 'datasource', domain: 'system' },
    { type: 'external_catalog', domain: 'system' },
  ];

  it('the type stays listable and draws no row: it is in the no-row set and has no placement row', () => {
    expect(STUDIO_MENU_NO_ROW_TYPES.has('datasource')).toBe(true);
    expect(STUDIO_MENU_PLACEMENT.map((row) => row.type)).not.toContain('datasource');
  });

  it.each([PKG, '~all'])('%s: served, counted and settled, datasource draws no row; its neighbours do', (segment) => {
    for (const setupDirectory of [true, false]) {
      const menu = buildStudioMenu({
        scope: studioMenuScope(segment),
        types: served,
        counts: { datasource: 3, api: 1 },
        settled: true,
        setupDirectory,
      });
      const entries = menu.flatMap((g) => g.entries);
      expect(entries.map((e) => e.type)).not.toContain('datasource');
      expect(entries.some((e) => e.to.includes('/apps/setup/metadata/datasource'))).toBe(false);
      expect(menu.find((g) => g.group === 'system')!.entries.filter((e) => e.kind === 'type').map((e) => e.key)).toEqual([
        'type:api',
        'type:external_catalog',
      ]);
    }
  });

  it('a package whose only system type is datasource draws 平台 Platform with diagnostics alone, in the fold', () => {
    const menu = buildStudioMenu({ scope: studioMenuScope(PKG), types: [{ type: 'datasource', domain: 'system' }], counts: { datasource: 2 } });
    expect(keysOf(menu).system).toEqual(['diagnostics']);
    expect(studioMenuTiers(menu).common.map((g) => g.group)).not.toContain('system');
  });

  it('on ~all, a datasource alone leaves no 平台 Platform group', () => {
    for (const segment of ['~all']) {
      const menu = buildStudioMenu({ scope: studioMenuScope(segment), types: [{ type: 'datasource', domain: 'system' }], counts: {} });
      expect(menu.map((g) => g.group), segment).not.toContain('system');
    }
  });
});

/** A package's served types in the server's order: by domain, then alphabetically by type. */
const SERVED = [
  { type: 'dataset', domain: 'data' },
  { type: 'hook', domain: 'data' },
  { type: 'mapping', domain: 'data' },
  { type: 'object', domain: 'data' },
  { type: 'picklist', domain: 'data' },
  { type: 'zz_unplaced', domain: 'data' },
  { type: 'action', domain: 'ui' },
  { type: 'app', domain: 'ui' },
  { type: 'dashboard', domain: 'ui' },
  { type: 'form', domain: 'ui' },
  { type: 'page', domain: 'ui' },
  { type: 'report', domain: 'ui' },
  { type: 'view', domain: 'ui' },
  { type: 'flow', domain: 'automation' },
  { type: 'job', domain: 'automation' },
  { type: 'book', domain: 'system' },
  { type: 'doc', domain: 'system' },
  { type: 'email_template', domain: 'system' },
  { type: 'assignment_rule', domain: 'security' },
  { type: 'permission', domain: 'security' },
  { type: 'position', domain: 'security' },
  { type: 'agent', domain: 'ai' },
  { type: 'skill', domain: 'ai' },
  { type: 'tool', domain: 'ai' },
];

describe('the menu reads the placement table (objectstack#37201, ADR-0084 amended 2026-11-25)', () => {
  const menu = buildStudioMenu({ scope: studioMenuScope(PKG), types: SERVED, counts: {} });
  const entries = menu.flatMap((g) => g.entries);

  it("orders each group by the table, an unplaced type after the placed ones, then the entries that are not a type", () => {
    expect(keysOf(menu)).toEqual({
      data: ['type:object', 'type:dataset', 'type:picklist', 'type:hook', 'type:mapping', 'type:zz_unplaced'],
      // objectstack#37087 — form after report, and so directly before view, the type it was carved from.
      ui: ['type:app', 'type:page', 'type:dashboard', 'type:report', 'type:form', 'type:view', 'type:action'],
      automation: ['type:flow', 'type:job'],
      system: ['type:doc', 'type:book', 'type:email_template', 'diagnostics'],
      security: ['accessOverview', 'type:permission', 'type:position', 'type:assignment_rule', 'owd'],
      ai: ['type:agent', 'type:tool', 'type:skill'],
    });
  });

  it("stamps each type with its row's tier, and 高级 on a type with no row", () => {
    const tierOf = new Map(STUDIO_MENU_PLACEMENT.map((row) => [row.type, row.tier]));
    for (const e of entries.filter((x) => x.kind === 'type')) {
      expect(e.tier, e.key).toBe(e.type === 'zz_unplaced' ? 'advanced' : tierOf.get(e.type!));
    }
    expect(entries.find((e) => e.key === 'type:object')!.tier).toBe('common');
    expect(entries.find((e) => e.key === 'type:picklist')!.tier).toBe('advanced');
    // objectstack#37564 — placed by name (ADR-0084, amended 2026-11-26).
    expect(entries.find((e) => e.key === 'type:dataset')!.tier).toBe('common');
    expect(entries.find((e) => e.key === 'type:position')!.tier).toBe('common');
    // objectstack#37087 — so is form: 「表单放常用」.
    expect(entries.find((e) => e.key === 'type:form')!.tier).toBe('common');
  });

  it('the two entries that are not a type are 高级 on a package', () => {
    for (const key of ['diagnostics', 'owd']) {
      expect(entries.find((e) => e.key === key)!.tier, key).toBe('advanced');
    }
  });

  it('splits into the 常用 groups and the 高级 fold, a group in a tier only where it holds an entry of that tier', () => {
    const tiers = studioMenuTiers(menu);
    expect(Object.fromEntries(tiers.common.map((g) => [g.group, g.entries.map((e) => e.key)]))).toEqual({
      // objectstack#37564 — dataset directly after object, position directly after permission set, both above the fold.
      data: ['type:object', 'type:dataset'],
      // objectstack#37087 — form is the last of 界面 UI's 常用 types, above the fold.
      ui: ['type:app', 'type:page', 'type:dashboard', 'type:report', 'type:form'],
      automation: ['type:flow'],
      security: ['accessOverview', 'type:permission', 'type:position'],
      ai: ['type:agent', 'type:tool', 'type:skill'],
    });
    // 平台 Platform holds no 常用 entry: its label is drawn inside the fold alone; AI holds no 高级 one here.
    expect(tiers.common.map((g) => g.group)).not.toContain('system');
    expect(tiers.advanced.map((g) => g.group)).toEqual(['data', 'ui', 'automation', 'system', 'security']);
    expect(tiers.advanced.find((g) => g.group === 'security')!.entries.map((e) => e.key)).toEqual([
      'type:assignment_rule',
      'owd',
    ]);
    // objectstack#37087 — the fold's 界面 UI group is the two 高级 types, and form is not one of them.
    expect(tiers.advanced.find((g) => g.group === 'ui')!.entries.map((e) => e.key)).toEqual(['type:view', 'type:action']);
  });

  it('keeps every address and entry key: only the order and the tier are new', () => {
    for (const e of entries.filter((x) => x.kind === 'type')) {
      expect(e.key).toBe(`type:${e.type}`);
      // objectstack#41283 — on a package, 权限集 opens Access's own section.
      if (e.type === 'permission') expect(e.to).toBe(`/studio/${PKG}/access-sets`);
      else if (e.type === 'position') expect(e.to).toBe(`/studio/${PKG}/access-positions`);
      else expect(e.to).toBe(`/studio/${PKG}/metadata/${e.type}?package=${PKG}`);
    }
  });
});

describe('the 常用 types are always listed on a package (objectstack#37201)', () => {
  it('the list the directory rule keeps regardless of the sweep is the table\'s 常用 rows, in order', () => {
    expect(STUDIO_MENU_ALWAYS_TYPES).toEqual(STUDIO_MENU_PLACEMENT.filter((r) => r.tier === 'common').map((r) => r.type));
    expect(STUDIO_MENU_ALWAYS_TYPES).toEqual([
      'object', 'dataset',
      'app', 'page', 'dashboard', 'report', 'form',
      'flow',
      'permission', 'position',
      'agent', 'tool', 'skill',
    ]);
  });

  it("a new package's directory rule lists them though the sweep has none of them", async () => {
    const { scopeDirectoryEntries } = await import('../metadata-admin/directoryScope');
    const listed = scopeDirectoryEntries(SERVED, {
      environment: false,
      packageId: PKG,
      packagesByType: {},
      always: STUDIO_MENU_ALWAYS_TYPES,
    }).map((e) => e.type);
    expect(listed.sort()).toEqual([
      'agent', 'app', 'dashboard', 'dataset', 'flow', 'form', 'object', 'page', 'permission', 'position', 'report', 'skill', 'tool',
    ]);
  });

  // objectstack#37087 — `form` was on the directory's hidden types until its designer shipped.
  it('the directory rule lists form on a package, and still drops field and package', async () => {
    const { scopeDirectoryEntries, HIDDEN_DIRECTORY_TYPES } = await import('../metadata-admin/directoryScope');
    expect([...HIDDEN_DIRECTORY_TYPES].sort()).toEqual(['field', 'package']);
    const served = [
      { type: 'form', domain: 'ui' },
      { type: 'field', domain: 'data' },
      { type: 'package', domain: 'system' },
    ];
    const scope = { environment: false, packageId: PKG, always: STUDIO_MENU_ALWAYS_TYPES };
    // A package that holds one of each: form is listed, the two hidden types are not.
    expect(
      scopeDirectoryEntries(served, { ...scope, packagesByType: { form: [PKG], field: [PKG], package: [PKG] } }).map((e) => e.type),
    ).toEqual(['form']);
    // A package that holds no form: listed all the same, as every 常用 type is.
    expect(scopeDirectoryEntries(served, { ...scope, packagesByType: {} }).map((e) => e.type)).toEqual(['form']);
  });
});

describe('an empty 常用 type means the sweep answered none, not "not answered yet" (objectstack#37201)', () => {
  const types = [
    { type: 'object', domain: 'data' },
    { type: 'app', domain: 'ui' },
    { type: 'hook', domain: 'data' },
  ];
  const empty = (opts: { settled?: boolean; counts?: Record<string, number>; segment?: string }) =>
    buildStudioMenu({ scope: studioMenuScope(opts.segment ?? PKG), types, counts: opts.counts ?? {}, settled: opts.settled })
      .flatMap((g) => g.entries)
      .filter((e) => e.empty)
      .map((e) => e.key);

  it('settled: a 常用 type with no count, or a count of 0, is empty; one with items is not', () => {
    expect(empty({ settled: true, counts: { object: 2, app: 0 } })).toEqual(['type:app']);
    expect(empty({ settled: true, counts: {} })).toEqual(['type:object', 'type:app']);
  });

  it('not settled: nothing is empty', () => {
    expect(empty({ settled: false, counts: {} })).toEqual([]);
    expect(empty({ counts: {} })).toEqual([]);
  });

  it('a 高级 type is never marked empty, nor anything on ~all', () => {
    expect(empty({ settled: true })).not.toContain('type:hook');
    expect(empty({ settled: true, segment: '~all' })).toEqual([]);
  });
});

describe('the 高级 fold\'s cookie (objectstack#37201)', () => {
  it('is its own name, apart from the menu\'s collapse cookie', () => {
    expect(STUDIO_MENU_ADVANCED_COOKIE).toBe('studio_menu_advanced');
  });

  it('reads open only from the literal the menu writes; closed by default', () => {
    expect(readStudioMenuAdvancedCookie('')).toBe(false);
    expect(readStudioMenuAdvancedCookie('studio_menu_state=true')).toBe(false);
    expect(readStudioMenuAdvancedCookie('a=1; studio_menu_advanced=true')).toBe(true);
    expect(readStudioMenuAdvancedCookie('studio_menu_advanced=false')).toBe(false);
    expect(readStudioMenuAdvancedCookie('studio_menu_advanced=1')).toBe(false);
    expect(readStudioMenuAdvancedCookie('xstudio_menu_advanced=true')).toBe(false);
  });
});

describe('the current entry (aria-current)', () => {
  const current = (segment: string, path: string) => {
    const [pathname, query = ''] = path.split('?');
    return studioMenuCurrentKey({ segment, pathname, search: query ? `?${query}` : '' });
  };

  // objectstack#37360 — rewritten on purpose: the directory is now an entry's page, 全部类型 All types.
  // It was "an area page is its type, diagnostics, or nothing at the directory".
  it('an area page is its type, diagnostics, or at the directory 全部类型 All types', () => {
    expect(current(PKG, `/studio/${PKG}/metadata/view`)).toBe('type:view');
    expect(current(PKG, `/studio/${PKG}/metadata/view/v1/history`)).toBe('type:view');
    expect(current(PKG, `/studio/${PKG}/metadata/_diagnostics`)).toBe('diagnostics');
    expect(current(PKG, `/studio/${PKG}/metadata`)).toBe('allTypes');
  });

  it('a pillar page is the type it designs; the OWD overview\'s route is that entry', () => {
    // objectstack#36904, objectstack#36903 — the object and flow designers are area pages: their type.
    expect(current(PKG, `/studio/${PKG}/metadata/object/account`)).toBe('type:object');
    expect(current(PKG, `/studio/${PKG}/metadata/flow/notify`)).toBe('type:flow');
    // objectstack#36905 — a permission set and the overview have left the Access pillar.
    expect(current(PKG, `/studio/${PKG}/metadata/permission/admin`)).toBe('type:permission');
    expect(current(PKG, `/studio/${PKG}/owd`)).toBe('owd');
    expect(current(PKG, `/studio/${PKG}/owd?object=account`)).toBe('owd');
    expect(current(PKG, `/studio/${PKG}/access?surface=owd:overview`)).toBeNull();
    expect(current(PKG, `/studio/${PKG}/bogus`)).toBeNull();
  });

  it('Access\'s permission-set and position sections are their types\' entries (objectstack#41283)', () => {
    expect(current(PKG, `/studio/${PKG}/access-sets`)).toBe('type:permission');
    expect(current(PKG, `/studio/${PKG}/access-overview`)).toBe('accessOverview');
    expect(current(PKG, `/studio/${PKG}/access-sets?set=crm_rep&tab=admin`)).toBe('type:permission');
    expect(current(PKG, `/studio/${PKG}/access-positions?position=crm_lead&tab=what`)).toBe('type:position');
  });

  // objectstack#37565 — rewritten on purpose: the leg's root redirects to Setup's directory, so no entry is it.
  // objectstack#38150 — rewritten on purpose: the package-less scope is retired, so no entry is "its
  // flows". The Loose list of flows it redirects to is the flow type's list on the cross-package leg.
  it('the cross-package leg\'s root is no entry; a type\'s list there is that type, the Loose list of flows included', () => {
    expect(current('~all', '/studio/~all/metadata')).toBeNull();
    expect(current('~all', '/studio/~all/metadata/position')).toBe('type:position');
    expect(current('~all', '/studio/~all/metadata/flow')).toBe('type:flow');
    expect(current('~all', '/studio/~all/metadata/flow/nightly_digest')).toBe('type:flow');
  });
});

describe('the menu search', () => {
  const entry = { key: 'type:permission', kind: 'type' as const, type: 'permission', to: '/', tier: 'common' as const };
  it('matches the label or the machine name, case-insensitive; an empty query matches all', () => {
    expect(studioMenuEntryMatches(entry, 'Permission Sets', 'sets')).toBe(true);
    expect(studioMenuEntryMatches(entry, '权限集', 'PERMISSION')).toBe(true);
    expect(studioMenuEntryMatches(entry, 'Permission Sets', 'flow')).toBe(false);
    expect(studioMenuEntryMatches(entry, 'Permission Sets', '  ')).toBe(true);
  });
});

describe('the group names: one dictionary for the menu and the directory (ADR-0084, amended)', () => {
  it('the menu names `system` Platform / 平台 and `security` Access / 访问', () => {
    expect(STUDIO_MENU_GROUPS.map((g) => studioMenuGroupLabel(g, 'en'))).toEqual(['Data', 'UI', 'Automation', 'Platform', 'Access', 'AI']);
    expect(STUDIO_MENU_GROUPS.map((g) => studioMenuGroupLabel(g, 'zh-CN'))).toEqual(['数据', '界面', '自动化', '平台', '访问', 'AI']);
  });

  it('the menu draws each group with the shared dictionary\'s word, in en and zh-CN', () => {
    for (const locale of ['en', 'zh-CN']) {
      for (const g of STUDIO_MENU_GROUPS) {
        expect(studioMenuGroupLabel(g, locale), `${g} in ${locale}`).toBe(translateMetadataDomain(g, locale));
      }
    }
  });
});

describe('全部类型 All types: the 高级 fold\'s last row, under no group (objectstack#37360, ADR-0084 amended 2026-11-25)', () => {
  it('a package has it: it opens the area\'s type directory, and it is 高级', () => {
    expect(studioMenuAllTypesEntry(studioMenuScope(PKG))).toEqual({
      key: 'allTypes',
      kind: 'allTypes',
      to: `/studio/${PKG}/metadata`,
      tier: 'advanced',
    });
  });

  it('~all, which draws no fold, has none', () => {
    expect(studioMenuAllTypesEntry(studioMenuScope('~all'))).toBeNull();
  });

  it('it sits under no group: no group of the menu or of either tier holds it', () => {
    const menu = buildStudioMenu({ scope: studioMenuScope(PKG), types: SERVED, counts: {} });
    const keys = menu.flatMap((g) => g.entries.map((e) => e.key));
    expect(keys).not.toContain('allTypes');
    const tiers = studioMenuTiers(menu);
    expect([...tiers.common, ...tiers.advanced].flatMap((g) => g.entries.map((e) => e.key))).not.toContain('allTypes');
  });

  it('CONTROL: the fold\'s rule does not change — a 高级 type the package holds none of is still left out', async () => {
    const { scopeDirectoryEntries } = await import('../metadata-admin/directoryScope');
    // The package holds a hook and nothing else of 高级; email_template and doc are served, held by none.
    const listed = scopeDirectoryEntries(SERVED, {
      environment: false,
      packageId: PKG,
      packagesByType: { hook: [PKG], email_template: ['com.other.pkg'] },
      always: STUDIO_MENU_ALWAYS_TYPES,
    });
    const advanced = studioMenuTiers(buildStudioMenu({ scope: studioMenuScope(PKG), types: listed, counts: { hook: 2 } })).advanced;
    const keys = advanced.flatMap((g) => g.entries.map((e) => e.key));
    expect(keys).toContain('type:hook');
    expect(keys).not.toContain('type:email_template');
    expect(keys).not.toContain('type:doc');
  });
});

describe('概览 Overview: the package\'s own page, the menu\'s first row (objectstack#37454)', () => {
  it('is a package\'s, opening its overview on Info; none on ~all', () => {
    expect(studioMenuOverviewEntry(studioMenuScope(PKG), null)).toEqual({
      key: STUDIO_MENU_OVERVIEW_KEY,
      to: `/studio/${PKG}/overview`,
      pendingTo: `/studio/${PKG}/overview?tab=pending`,
    });
    expect(studioMenuOverviewEntry(studioMenuScope('~all'), 3)).toBeNull();
  });

  it('carries the pending count as its badge only while something is pending', () => {
    expect(studioMenuOverviewEntry(studioMenuScope(PKG), 3)?.pending).toBe(3);
    // Nothing pending, and a count not read yet: no badge, not a zero.
    expect(studioMenuOverviewEntry(studioMenuScope(PKG), 0)).not.toHaveProperty('pending');
    expect(studioMenuOverviewEntry(studioMenuScope(PKG), null)).not.toHaveProperty('pending');
    expect(studioMenuOverviewEntry(studioMenuScope(PKG), undefined)).not.toHaveProperty('pending');
  });

  it('is in no group and no tier: the groups never list it', () => {
    const menu = buildStudioMenu({ scope: studioMenuScope(PKG), types: SERVED, counts: {} });
    const tiers = studioMenuTiers(menu);
    const keys = [...menu.flatMap((g) => g.entries), ...tiers.common.flatMap((g) => g.entries), ...tiers.advanced.flatMap((g) => g.entries)].map(
      (e) => e.key,
    );
    expect(keys).not.toContain(STUDIO_MENU_OVERVIEW_KEY);
  });

  it('a search matches it by its name alone; an empty search lists it', () => {
    expect(studioMenuOverviewMatches('概览', '')).toBe(true);
    expect(studioMenuOverviewMatches('Overview', 'VIEW')).toBe(true);
    expect(studioMenuOverviewMatches('概览', '概')).toBe(true);
    expect(studioMenuOverviewMatches('Overview', 'flow')).toBe(false);
  });

  it('its page, on either tab, is the current entry; CONTROL: the OWD overview stays its own', () => {
    const current = (path: string) => {
      const [pathname, query = ''] = path.split('?');
      return studioMenuCurrentKey({ segment: PKG, pathname, search: query ? `?${query}` : '' });
    };
    expect(current(`/studio/${PKG}/overview`)).toBe(STUDIO_MENU_OVERVIEW_KEY);
    expect(current(`/studio/${PKG}/overview?tab=pending`)).toBe(STUDIO_MENU_OVERVIEW_KEY);
    expect(current(`/studio/${PKG}/owd`)).toBe('owd');
    expect(current(`/studio/${PKG}/overviews`)).toBeNull();
  });
});

describe('a type with a pending never-published draft is not empty (objectstack#41589)', () => {
  const types = [
    { type: 'object', domain: 'data' },
    { type: 'app', domain: 'ui' },
    { type: 'permission', domain: 'security' },
    { type: 'position', domain: 'security' },
  ];
  const menu = (draftedTypes: ReadonlySet<string> | undefined, opts: { segment?: string; counts?: Record<string, number> } = {}) =>
    buildStudioMenu({ scope: studioMenuScope(opts.segment ?? PKG), types, counts: opts.counts ?? { object: 2 }, settled: true, draftedTypes })
      .flatMap((g) => g.entries)
      .filter((e) => e.kind === 'type');
  const empty = (entries: ReturnType<typeof menu>) => entries.filter((e) => e.empty).map((e) => e.key);

  it('a drafted 常用 type the sweep counts none of is not empty; the others still are', () => {
    expect(empty(menu(undefined))).toEqual(['type:app', 'type:permission', 'type:position']);
    const drafted = menu(new Set(['permission', 'position']));
    expect(empty(drafted)).toEqual(['type:app']);
    expect(drafted.filter((e) => e.drafted).map((e) => e.key)).toEqual(['type:permission', 'type:position']);
  });

  it('the draft discarded (off the ledger): empty again', () => {
    expect(empty(menu(new Set()))).toEqual(['type:app', 'type:permission', 'type:position']);
  });

  it('published counts are the sweep\'s, drafted or not', () => {
    const counts = { object: 2, permission: 0 };
    const counted = (d?: ReadonlySet<string>) => Object.fromEntries(menu(d, { counts }).map((e) => [e.key, e.count]));
    expect(counted(new Set(['object', 'permission']))).toEqual(counted(undefined));
  });

  it('CONTROL: ~all marks nothing drafted or empty', () => {
    const all = menu(new Set(['permission']), { segment: '~all' });
    expect(all.filter((e) => e.empty || e.drafted)).toEqual([]);
  });

  it('a stored type spelling folds to the served one; a type the ledger does not hold adds nothing', () => {
    expect([...studioMenuDraftedTypes([{ type: 'permissions' }, { type: 'position' }])].sort()).toEqual(['permission', 'position']);
    expect(studioMenuDraftedTypes(null).size).toBe(0);
    expect(empty(menu(studioMenuDraftedTypes([{ type: 'permissions' }])))).toEqual(['type:app', 'type:position']);
  });
});
