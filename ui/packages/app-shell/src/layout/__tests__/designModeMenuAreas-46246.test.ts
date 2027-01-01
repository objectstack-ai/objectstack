// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An app's areas under the design mode's menu edits and their save
 * (objectstack#46246): all areas are one tree to the edits, an entry moved to
 * another area takes what the reader is not shown with it, and the save writes
 * `areas` and leaves the app's own `navigation` as it is.
 */

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const emitMetadataRefresh = vi.hoisted(() => vi.fn());
vi.mock('../../assistant/assistantBus', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  emitMetadataRefresh,
}));

import type { Menu } from '../designModeMenuModel';
import type { AppMenuSaveDoors, AppMenuSaveInput, DeploymentLocales } from '../designModeMenuSave';

// As `designModeMenuSave-36363`: the `unit` project shares its worker's modules.
vi.resetModules();
await import('@objectstack/spec/kernel');
await import('@objectstack/formula/eval-permissions');
const {
  areasMenu,
  areasOf,
  asHome,
  asOneArea,
  canBeHome,
  insertEntry,
  inShownOrder,
  moveEntry,
  moveToNewGroup,
  newAreaId,
  patchEntry,
  removeEntry,
  servedAreasMenu,
  siblingsAt,
  withEntryIds,
} = await import('../designModeMenuModel');
const { readStoredMenu, saveAppMenu } = await import('../designModeMenuSave');
afterAll(() => vi.resetModules());

const PKG = 'com.acme.erp';
const TEXTS = {
  notListed: 'not listed',
  pendingDraft: 'pending draft',
  noVersion: 'no version',
  notWritable: 'not writable',
  areasMoved: 'areas moved',
  areasUnseen: 'areas unseen',
};

const object = (id: string, objectName: string, extra: object = {}) => ({ id, type: 'object', objectName, ...extra });

/** As stored: `secret` and `ledger` are not served to this admin, so the area `books` is not either. */
const AREAS = [
  { id: 'stock', label: 'Stock', icon: 'boxes', navigation: [object('items', 'item'), object('moves', 'move', { filter: { open: true } })] },
  {
    id: 'sales',
    label: 'Sales',
    description: 'Orders and customers',
    navigation: [
      { id: 'daily', type: 'group', label: 'Daily', children: [object('orders', 'order'), object('secret', 'secret')] },
      object('customers', 'customer'),
      object('margin', 'margin'),
    ],
  },
  { id: 'books', label: 'Books', navigation: [object('ledger', 'ledger')] },
  { id: 'spare', label: 'Spare', navigation: [] },
];
const HIDDEN = new Set(['secret', 'margin', 'ledger']);

function pruned(entries: Menu): Menu {
  return entries
    .filter((e) => !HIDDEN.has(String(e.id)))
    .map((e) => (Array.isArray(e.children) ? { ...e, children: pruned(e.children as Menu) } : e));
}
const SERVED = AREAS.map((a) => ({ ...a, navigation: pruned(a.navigation) })).filter((a) => a.navigation.length > 0);

const seed = (served: unknown = SERVED, stored: unknown = AREAS) => withEntryIds(inShownOrder(servedAreasMenu(served, stored)));
/** 「Move to area」: the end of what the area shows. */
const toEndOf = (menu: Menu, id: string, area: string) => moveEntry(menu, id, area, siblingsAt(removeEntry(menu, id), area)!.length);
const ids = (menu: Menu | null) => (menu ?? []).map((e) => e.id);

function doors(stored: Record<string, unknown>, { writable = true, locales }: { writable?: boolean; locales?: DeploymentLocales } = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const d: AppMenuSaveDoors = {
    ...(locales ? { readLocales: async () => locales } : {}),
    listPackages: async () => new Map([[PKG, { id: PKG, name: 'ERP', writable, manifest: { version: '1.0.0' } }]]),
    ensureCustomization: async (base) => ({
      basePackageId: base,
      packageId: `${base}.custom`,
      namespace: 'erp_custom',
      created: false,
      writable: true,
    }),
    client: {
      list: async () => [],
      layered: async (type) => {
        if (type === 'translation') return { code: null, overlay: null, overlayScope: null, effective: null };
        const code = { name: 'erp', label: 'ERP', ...stored };
        return { code, effective: code };
      },
      save: async (...args) => void calls.push(['save', ...args]),
      publish: async (...args) => void calls.push(['publish', ...args]),
      reset: async (...args) => void calls.push(['reset', ...args]),
    },
  };
  const saved = (type = 'app') =>
    calls.find(([c, t]) => c === 'save' && t === type)?.[3] as Record<string, unknown> & { areas: Array<{ id: string; navigation: Menu }> };
  return { d, calls, saved, menuOf: (area: string) => saved().areas.find((a) => a.id === area)!.navigation };
}
const input = (served: Menu, navigation: Menu, extra: Partial<AppMenuSaveInput> = {}): AppMenuSaveInput => ({
  appName: 'erp',
  packageId: PKG,
  served,
  navigation,
  areas: true,
  ...extra,
});

beforeEach(() => emitMetadataRefresh.mockReset());

describe("an app's areas as one menu (objectstack#46246)", () => {
  it('each area is a top-level group of its id, and the tree turns back into the same areas', () => {
    expect(ids(areasMenu(AREAS))).toEqual(['stock', 'sales', 'books', 'spare']);
    expect(areasOf(areasMenu(AREAS))).toEqual(AREAS);
    expect(areasMenu(undefined)).toEqual([]);
  });

  it('every stored area is there in the stored order; one the reader is not served is empty', () => {
    const menu = seed();
    expect(ids(menu)).toEqual(['stock', 'sales', 'books', 'spare']);
    expect(menu[2]).toMatchObject({ label: 'Books', children: [] });
    expect(ids(siblingsAt(menu, 'sales'))).toEqual(['daily', 'customers']);
  });

  it('an id two areas share is one entry’s own; the other gets another, and the area keeps its id', () => {
    const menu = withEntryIds(
      areasMenu([
        { id: 'a', label: 'A', navigation: [object('list', 'item'), object('b', 'other')] },
        { id: 'b', label: 'B', navigation: [object('list', 'item')] },
      ]),
    );
    expect(ids(menu)).toEqual(['a', 'b']);
    expect(ids(siblingsAt(menu, 'a'))).toEqual(['list', 'nav_item_1']);
    expect(ids(siblingsAt(menu, 'b'))).toEqual(['nav_item_2']);
  });

  it('a new group for an entry, and 「Set as home」, stay in the entry’s area', () => {
    const menu = seed();
    const grouped = moveToNewGroup(menu, 'orders', 'g1', 'New', 'sales');
    expect(ids(siblingsAt(grouped, 'sales'))).toEqual(['daily', 'g1', 'customers']);
    expect(ids(siblingsAt(grouped, 'g1'))).toEqual(['orders']);
    expect(ids(siblingsAt(asHome(menu, 'moves', 'stock'), 'stock'))).toEqual(['moves', 'items']);
    // The app opens on its first area: only an entry of that one can be the home.
    expect(canBeHome(menu, 'moves', 'stock')).toBe(true);
    expect(canBeHome(menu, 'items', 'stock')).toBe(false);
    expect(canBeHome(menu, 'customers', 'sales')).toBe(false);
  });
});

describe("saving the menu of an app's area (objectstack#46246)", () => {
  it('writes the areas alone: a `navigation` the app also holds stays, and so does every other key', async () => {
    const legacy = [object('old', 'item')];
    const { d, saved, menuOf } = doors({ areas: AREAS, navigation: legacy, icon: 'factory' });
    const served = seed();
    await saveAppMenu(input(served, insertEntry(served, 'stock', 1, object('lots', 'lot'))), TEXTS, d);
    expect(ids(menuOf('stock'))).toEqual(['items', 'lots', 'moves']);
    expect(saved()).toMatchObject({ icon: 'factory', navigation: legacy });
    expect(saved().areas.map(({ navigation: _n, ...own }) => own)).toEqual(AREAS.map(({ navigation: _n, ...own }) => own));
    expect(saved().areas.slice(1)).toEqual(AREAS.slice(1));
  });

  it('an entry moved to another area keeps its stored keys and goes to the end, after what the reader is not shown', async () => {
    const { d, menuOf } = doors({ areas: AREAS });
    const served = seed();
    await saveAppMenu(input(served, toEndOf(served, 'moves', 'sales')), TEXTS, d);
    expect(ids(menuOf('stock'))).toEqual(['items']);
    expect(menuOf('sales')).toEqual([...AREAS[1].navigation, AREAS[0].navigation[1]]);
  });

  it('a group moved to an area nothing of which is served takes the entries it hides', async () => {
    const { d, menuOf } = doors({ areas: AREAS });
    const served = seed();
    await saveAppMenu(input(served, toEndOf(served, 'daily', 'books')), TEXTS, d);
    expect(menuOf('books')).toEqual([AREAS[2].navigation[0], AREAS[1].navigation[0]]);
    expect(ids(menuOf('sales'))).toEqual(['customers', 'margin']);
  });

  it('two areas that list one entry: an edit of the second one writes the second one', async () => {
    const areas = [
      { id: 'a', label: 'A', navigation: [object('list', 'item', { label: 'Items' })] },
      { id: 'b', label: 'B', navigation: [object('list', 'item', { label: 'Items' }), object('other', 'other')] },
    ];
    const { d, saved } = doors({ areas });
    const served = seed(areas, areas);
    const second = siblingsAt(served, 'b')![0];
    await saveAppMenu(input(served, patchEntry(served, String(second.id), { label: 'All items' })), TEXTS, d);
    expect(saved().areas).toEqual([areas[0], { ...areas[1], navigation: [object('list', 'item', { label: 'All items' }), areas[1].navigation[1]] }]);
  });

  it('two areas with a group of one id, one entry of which is hidden: removing the shown one keeps the hidden one', async () => {
    const reports = (label: string) => ({ id: 'reports', type: 'group', label, children: [object('sales', 'item')] });
    const stored = [
      { id: 'a', label: 'A', navigation: [reports('First')] },
      { id: 'b', label: 'B', navigation: [reports('Second')] },
    ];
    // The first area's `sales` is not served to this admin.
    const served = seed([{ ...stored[0], navigation: [{ ...reports('First'), children: [] }] }, stored[1]], stored);
    const { d, saved } = doors({ areas: stored });
    await saveAppMenu(input(served, removeEntry(served, 'sales')), TEXTS, d);
    expect(saved().areas).toEqual([stored[0], { ...stored[1], navigation: [{ ...reports('Second'), children: [] }] }]);
  });

  it('an entry stored without an id gets one of its own when its name is translated', async () => {
    const areas = [
      { id: 'a', label: 'A', navigation: [object('nav_item_1', 'secret'), { type: 'object', objectName: 'item', label: 'Items' }] },
      { id: 'b', label: 'B', navigation: [object('other', 'other')] },
    ];
    const served = seed([{ ...areas[0], navigation: [areas[0].navigation[1]] }, areas[1]], areas);
    const shown = String(siblingsAt(served, 'a')![0].id);
    expect(shown).toBe('nav_item_1');
    const { d, saved, menuOf } = doors({ areas }, { locales: { codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' } });
    await saveAppMenu(input(served, patchEntry(served, shown, { label: '物料' }), { labels: { language: 'zh-CN' } }), TEXTS, d);
    const [hidden, named] = menuOf('a');
    expect(hidden).toEqual(areas[0].navigation[0]);
    expect(named).toEqual({ ...areas[0].navigation[1], id: expect.any(String) });
    expect(named.id).not.toBe('nav_item_1');
    expect(JSON.stringify(saved('translation'))).toContain(`"navigation":{"${String(named.id)}":{"label":"物料"}}`);
  });

  it('entries without ids are found by what they open, and keep having none', async () => {
    const areas = [
      { id: 'a', label: 'A', navigation: [{ type: 'object', objectName: 'one' }, { type: 'object', objectName: 'two' }] },
      { id: 'b', label: 'B', navigation: [{ type: 'object', objectName: 'one' }] },
    ];
    const served = seed(areas, areas);
    const { d, saved } = doors({ areas });
    await saveAppMenu(input(served, toEndOf(served, String(siblingsAt(served, 'a')![1].id), 'b')), TEXTS, d);
    expect(saved().areas.map((a) => a.navigation)).toEqual([[areas[0].navigation[0]], [areas[1].navigation[0], areas[0].navigation[1]]]);
  });

  it('an entry added while somebody added one of its id, to the menu nobody is shown, gets another', async () => {
    const { d, menuOf } = doors({ areas: AREAS, navigation: [object('nav_item_1', 'item')] });
    const served = seed();
    await saveAppMenu(input(served, insertEntry(served, 'spare', 0, object('nav_item_1', 'lot'))), TEXTS, d);
    expect(menuOf('spare')).toHaveLength(1);
    expect(menuOf('spare')[0].id).not.toBe('nav_item_1');
  });

  it('a removed entry takes the landing that named it along; the others stay', async () => {
    const landing = [{ item: 'moves' }, { item: 'orders' }];
    const { d, saved } = doors({ areas: AREAS, landing });
    const served = seed();
    await saveAppMenu(input(served, removeEntry(served, 'moves')), TEXTS, d);
    expect(saved().landing).toEqual([landing[1]]);
  });

  it('a name typed in another language is a translation, keyed as an app’s menu is', async () => {
    const { d, saved } = doors(
      { areas: AREAS },
      { locales: { codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' } },
    );
    const served = seed();
    await saveAppMenu(input(served, patchEntry(served, 'items', { label: '物料' }), { labels: { language: 'zh-CN' } }), TEXTS, d);
    expect(JSON.stringify(saved('translation'))).toContain('"navigation":{"items":{"label":"物料"}}');
    expect(saved()).toBeUndefined();
  });

  it('an installed app is saved whole into its customization package, areas included', async () => {
    const { d, calls, menuOf } = doors({ areas: AREAS }, { writable: false });
    const served = seed();
    await saveAppMenu(input(served, toEndOf(served, 'moves', 'spare')), TEXTS, d);
    expect(calls[0][4]).toMatchObject({ packageId: `${PKG}.custom` });
    expect(ids(menuOf('spare'))).toEqual(['moves']);
  });

  it('refuses, and writes nothing, once the app was split in areas or put back in one menu', async () => {
    const served = seed();
    const plain = doors({ navigation: [object('items', 'item')] });
    await expect(saveAppMenu(input(served, removeEntry(served, 'moves')), TEXTS, plain.d)).rejects.toThrow('areas moved');
    const split = doors({ areas: AREAS });
    await expect(
      saveAppMenu(input([object('items', 'item')], [], { areas: false }), TEXTS, split.d),
    ).rejects.toThrow('areas moved');
    expect([...plain.calls, ...split.calls]).toEqual([]);
  });

  it('the stored read answers the areas beside the menu', async () => {
    const { d } = doors({ areas: AREAS });
    expect(await readStoredMenu('erp', PKG, d.client)).toEqual({ label: 'ERP', navigation: [], areas: AREAS });
  });
});

describe('saving areas added, sorted and deleted (objectstack#46246)', () => {
  const EN = { codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' };
  const area = (id: string, label: string): Menu[number] => ({ id, label, type: 'group', children: [] });
  /** The area `id` deleted, what is shown of it at the end of `target`. */
  const deletedInto = (menu: Menu, id: string, target: string) =>
    removeEntry(siblingsAt(menu, id)!.reduce<Menu>((next, entry) => toEndOf(next, String(entry.id), target), menu), id);

  it('a new id is random and none the app holds', () => {
    const made = new Set(Array.from({ length: 200 }, () => newAreaId(areasMenu(AREAS))));
    expect(made.size).toBe(200);
    for (const id of made) expect(id).toMatch(/^area_[a-z0-9]+$/);
  });

  it('sorted: the array is in the new order, with every area as stored and no `order`', async () => {
    const { d, saved } = doors({ areas: AREAS });
    const served = seed();
    await saveAppMenu(input(served, moveEntry(served, 'spare', null, 0)), TEXTS, d);
    expect(saved().areas).toEqual([AREAS[3], AREAS[0], AREAS[1], AREAS[2]]);
  });

  it('deleted into another, then that one into a third: nothing of either is lost', async () => {
    const { d, saved } = doors({ areas: AREAS });
    const served = seed();
    const once = deletedInto(served, 'sales', 'books');
    await saveAppMenu(input(served, deletedInto(once, 'books', 'stock'), { into: { sales: 'books', books: 'stock' } }), TEXTS, d);
    expect(ids(saved().areas as never)).toEqual(['stock', 'spare']);
    expect(ids(saved().areas[0].navigation)).toEqual(['items', 'moves', 'daily', 'customers', 'margin', 'ledger']);
    expect(saved().areas[0].navigation[2]).toEqual(AREAS[1].navigation[0]);
  });

  it('deleted into an area added in the same session', async () => {
    const { d, saved } = doors({ areas: AREAS });
    const served = seed();
    await saveAppMenu(input(served, deletedInto([...served, area('area_new', 'New')], 'sales', 'area_new'), { into: { sales: 'area_new' } }), TEXTS, d);
    expect(saved().areas.at(-1)).toEqual({ id: 'area_new', label: 'New', navigation: AREAS[1].navigation });
  });

  it('is refused when an area to be taken off the menu holds what this admin was not shown', async () => {
    const { d, calls } = doors({ areas: AREAS });
    const served = seed();
    await expect(saveAppMenu(input(served, removeEntry(served, 'sales')), TEXTS, d)).rejects.toThrow('areas unseen');
    expect(calls).toEqual([]);
  });

  it('taken off the menu: what was moved out of it before is kept where it went', async () => {
    const { d, saved } = doors({ areas: AREAS });
    const served = seed();
    await saveAppMenu(input(served, removeEntry(toEndOf(served, 'items', 'spare'), 'stock')), TEXTS, d);
    expect(saved().areas).toEqual([AREAS[1], AREAS[2], { ...AREAS[3], navigation: [AREAS[0].navigation[0]] }]);
  });

  it.each([
    ['another area', 'spare'],
    ['an area added in the same session', 'area_new'],
  ])('is refused when a group that hides an entry was moved into it: %s', async (_name, target) => {
    const { d, calls } = doors({ areas: AREAS });
    const served = seed();
    const moved = toEndOf([...served, area('area_new', 'New')], 'daily', target);
    await expect(saveAppMenu(input(served, removeEntry(moved, target)), TEXTS, d)).rejects.toThrow('areas unseen');
    expect(calls).toEqual([]);
  });

  it('is refused when somebody added an entry to it meanwhile', async () => {
    const theirs = AREAS.map((a) => (a.id === 'stock' ? { ...a, navigation: [...a.navigation, object('lots', 'lot')] } : a));
    const { d } = doors({ areas: theirs });
    const served = seed();
    await expect(saveAppMenu(input(served, removeEntry(served, 'stock')), TEXTS, d)).rejects.toThrow('areas unseen');
  });

  it('is not refused once the group that hides an entry was moved out of it', async () => {
    const areas = [{ id: 'one', label: 'One', navigation: [AREAS[1].navigation[0]] }, AREAS[3]];
    const { d, saved } = doors({ areas });
    const served = seed([{ ...areas[0], navigation: pruned(areas[0].navigation as Menu) }], areas);
    await saveAppMenu(input(served, removeEntry(toEndOf(served, 'daily', 'spare'), 'one')), TEXTS, d);
    expect(saved().areas).toEqual([{ ...AREAS[3], navigation: [AREAS[1].navigation[0]] }]);
  });

  it('deleted into an area that hides an entry: its entries follow that one together', async () => {
    const { d, menuOf } = doors({ areas: AREAS });
    const served = seed();
    await saveAppMenu(input(served, deletedInto(served, 'stock', 'sales'), { into: { stock: 'sales' } }), TEXTS, d);
    expect(ids(menuOf('sales'))).toEqual(['daily', 'customers', 'margin', 'items', 'moves']);
  });

  it('an area renamed outside the source language keeps its stored name, and the new one is its translation', async () => {
    const { d, calls, saved } = doors({ areas: AREAS }, { locales: EN });
    const served = seed();
    await saveAppMenu(input(served, patchEntry(served, 'stock', { label: '库存' }), { labels: { language: 'zh-CN' } }), TEXTS, d);
    expect(JSON.stringify(saved('translation'))).toContain('"stock":{"label":"库存"}');
    expect(calls.some(([c, type]) => c === 'save' && type === 'app')).toBe(false);
  });

  it('is refused when somebody deleted one of the areas meanwhile', async () => {
    const { d, calls } = doors({ areas: AREAS.slice(1) });
    const served = seed();
    await expect(saveAppMenu(input(served, toEndOf(served, 'customers', 'stock')), TEXTS, d)).rejects.toThrow('areas moved');
    expect(calls).toEqual([]);
  });

  it('a new area named outside the source language has that name stored and as its translation', async () => {
    const { d, saved } = doors({ areas: AREAS }, { locales: EN });
    const served = seed();
    await saveAppMenu(input(served, [...served, area('area_new', '质量')], { labels: { language: 'zh-CN' } }), TEXTS, d);
    expect(saved().areas.at(-1)).toEqual({ id: 'area_new', label: '质量', navigation: [] });
    expect(JSON.stringify(saved('translation'))).toContain('"navigation":{"area_new":{"label":"质量"}}');
  });

  describe('an app of one menu given areas', () => {
    const NAV = [
      { ...object('orders', 'order', { label: 'Orders' }), order: 2 },
      { id: 'more', type: 'group', label: 'More', renamedFrom: ['old_more'], order: 1, children: [object('secret', 'secret'), object('items', 'item')] },
    ];
    const split = (appLabel: string) => {
      const served = asOneArea(withEntryIds(inShownOrder(pruned(NAV))), 'area_first', { label: appLabel, icon: 'factory' }, 'erp');
      return { served, menu: [...served, area('area_new', 'New')] };
    };

    it('keeps every entry with its id, and leaves out what no area may hold', async () => {
      const { d, saved } = doors({ navigation: NAV, icon: 'factory' });
      const { served, menu } = split('ERP');
      await saveAppMenu(input(served, menu, { split: 'area_first' }), TEXTS, d);
      expect(saved()).not.toHaveProperty('navigation');
      const { renamedFrom: _r, ...more } = NAV[1] as Record<string, unknown>;
      expect(saved().areas).toEqual([
        { id: 'area_first', label: 'ERP', icon: 'factory', navigation: [{ ...more, order: 0 }, { ...NAV[0], order: 1 }] },
        { id: 'area_new', label: 'New', navigation: [] },
      ]);
    });

    it('its first area has the app’s stored name, which is served as the app’s name in every language', async () => {
      const { d, saved } = doors({ navigation: NAV }, { locales: EN });
      const { served, menu } = split('进销存');
      await saveAppMenu(input(served, menu, { split: 'area_first', labels: { language: 'zh-CN' } }), TEXTS, d);
      expect(saved().areas[0]).toMatchObject({ label: 'ERP' });
      // Of the two areas only the one just named is translated.
      expect(JSON.stringify(saved('translation'))).toContain('"navigation":{"area_new":{"label":"New"}}');
    });

    it('of an installed app is written to its customization, as an override of the package', async () => {
      const { d, calls, saved } = doors({ navigation: NAV }, { writable: false });
      const { served, menu } = split('ERP');
      await saveAppMenu(input(served, menu, { split: 'area_first' }), TEXTS, d);
      expect(saved()).toMatchObject({ areas: [{ id: 'area_first' }, { id: 'area_new' }] });
      expect(saved()).not.toHaveProperty('navigation');
      expect(calls.find(([c]) => c === 'save')![4]).toMatchObject({ packageId: `${PKG}.custom` });
    });

    it('is refused when somebody gave it areas meanwhile', async () => {
      const { d } = doors({ areas: AREAS });
      const { served, menu } = split('ERP');
      await expect(saveAppMenu(input(served, menu, { split: 'area_first' }), TEXTS, d)).rejects.toThrow('areas moved');
    });
  });
});
