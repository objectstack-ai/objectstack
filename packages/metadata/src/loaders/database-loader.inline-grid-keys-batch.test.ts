// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #41414 (contract L2 S1 on PR #42201): the loader's plural read serves a
 * type's stored object rows as ONE batch, so a stored child row's
 * `inlineEdit` / `inlineColumns` / `inlineAmountField` land on the parent
 * row's placing field group instead of being deleted (the one-row read can
 * only delete them). Pinned on the real store (`driver-sqlite-wasm`):
 *
 *   - parent and child in the same package;
 *   - parent stored elsewhere (another package of the same environment);
 *   - no placing group: the keys are deleted, the parent is served as stored;
 *   - nothing is written: the rows stay as stored.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { DatabaseLoader } from './database-loader.js';

const LINES = { key: 'lines', label: 'Lines', relatedList: 'bl_order_line' };

const parent = (fieldGroups: unknown[]) => ({
  name: 'bl_order',
  label: 'Order',
  fields: { name: { type: 'text', label: 'Name' } },
  fieldGroups,
});

const CHILD = {
  name: 'bl_order_line',
  label: 'Order Line',
  fields: {
    order: {
      type: 'master_detail',
      reference: 'bl_order',
      inlineEdit: 'form',
      inlineColumns: [{ name: 'product' }, { name: 'qty' }],
      inlineAmountField: 'amount',
    },
  },
};

describe('DatabaseLoader — a stored child row\'s inline grid keys move onto the parent row (#41414)', () => {
  let driver: SqliteWasmDriver;
  let loader: DatabaseLoader;

  const seed = (id: string, body: Record<string, unknown>, packageId: string | null) =>
    driver.create('sys_metadata', {
      id,
      type: 'object',
      name: body.name,
      state: 'active',
      version: 1,
      checksum: `seed_${id}`,
      source: 'database',
      package_id: packageId,
      metadata: JSON.stringify(body),
    });

  const served = async () => {
    const items = (await loader.loadMany('object')) as Array<Record<string, any>>;
    return new Map(items.map((item) => [item.name as string, item]));
  };

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    loader = new DatabaseLoader({ driver, cache: { enabled: false } });
    await loader.list('object');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await driver.disconnect();
  });

  for (const [label, parentPackage] of [
    ['parent in the same package', 'com.acme.sales'],
    ['parent stored elsewhere (another package)', 'com.acme.core'],
  ] as const) {
    it(`${label}: the parent's placing group carries the values, the child FK none`, async () => {
      await seed('r_child', CHILD, 'com.acme.sales');
      await seed('r_parent', parent([LINES]), parentPackage);
      const items = await served();
      expect(items.get('bl_order')?.fieldGroups?.[0]).toEqual({
        ...LINES,
        inlineEdit: 'form',
        formColumns: [{ name: 'product' }, { name: 'qty' }],
        amountField: 'amount',
      });
      expect(items.get('bl_order_line')?.fields?.order).toEqual({ type: 'master_detail', reference: 'bl_order' });
    });
  }

  it('no placing group: the child keys are deleted, the parent is served as stored', async () => {
    const plain = parent([{ key: 'info', label: 'Info' }]);
    await seed('r_child', CHILD, null);
    await seed('r_parent', plain, null);
    const items = await served();
    expect(items.get('bl_order')?.fieldGroups).toEqual(plain.fieldGroups);
    expect(items.get('bl_order_line')?.fields?.order).toEqual({ type: 'master_detail', reference: 'bl_order' });
  });

  it('writes nothing: the rows stay as stored', async () => {
    await seed('r_child', CHILD, null);
    await seed('r_parent', parent([LINES]), null);
    await served();
    const rows = (await driver.find('sys_metadata', { where: { type: 'object' } })) as Array<{ name: string; metadata: string }>;
    const byName = new Map(rows.map((r) => [r.name, JSON.parse(r.metadata)]));
    expect(byName.get('bl_order_line')).toEqual(CHILD);
    expect(byName.get('bl_order')).toEqual(parent([LINES]));
  });
});

describe('DatabaseLoader — a stored translation row\'s FK title strings move onto the parent\'s keys (#41414 PR 2b)', () => {
  let driver: SqliteWasmDriver;
  let loader: DatabaseLoader;

  const seed = (id: string, type: string, name: string, body: Record<string, unknown>, state = 'active') =>
    driver.create('sys_metadata', {
      id,
      type,
      name,
      state,
      version: 1,
      checksum: `seed_${id}`,
      source: 'database',
      package_id: 'com.acme.sales',
      metadata: JSON.stringify(body),
    });

  const TITLED_CHILD = {
    name: 'bl_order_line',
    label: 'Order Line',
    fields: { order: { type: 'master_detail', reference: 'bl_order', inlineTitle: 'Line Items' } },
  };
  const ZH = { name: 'zh', locale: 'zh-CN', objects: { bl_order_line: { fields: { order: { label: '订单', inlineTitle: '明细' } } } } };

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    loader = new DatabaseLoader({ driver, cache: { enabled: false } });
    await loader.list('object');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await driver.disconnect();
  });

  it('reads the object rows beside the translation row: the string lands on the parent\'s section key', async () => {
    await seed('r_parent', 'object', 'bl_order', parent([LINES]));
    await seed('r_child', 'object', 'bl_order_line', TITLED_CHILD);
    await seed('r_zh', 'translation', 'zh', ZH);
    const [bundle] = (await loader.loadMany('translation')) as Array<Record<string, any>>;
    expect(bundle.objects.bl_order._sections.lines.label).toBe('明细');
    expect(bundle.objects.bl_order_line.fields.order).toEqual({ label: '订单' });
    // Nothing is written: the stored row keeps its body.
    const [stored] = await driver.find('sys_metadata', { where: { id: 'r_zh' } }) as Array<Record<string, unknown>>;
    expect(JSON.parse(String(stored.metadata))).toEqual(ZH);
  });

  it('no object row of the translation row\'s state: the string is deleted, nothing lands', async () => {
    await seed('r_parent', 'object', 'bl_order', parent([LINES]), 'draft');
    await seed('r_child', 'object', 'bl_order_line', TITLED_CHILD, 'draft');
    await seed('r_zh', 'translation', 'zh', ZH);
    const [bundle] = (await loader.loadMany('translation')) as Array<Record<string, any>>;
    expect(bundle.objects.bl_order).toBeUndefined();
    expect(bundle.objects.bl_order_line.fields.order).toEqual({ label: '订单' });
  });
});

describe('DatabaseLoader — a stored page row\'s detail entry reads the stored object rows beside it (#41948)', () => {
  let driver: SqliteWasmDriver;
  let loader: DatabaseLoader;

  const seed = (id: string, type: string, name: string, body: Record<string, unknown>, state = 'active') =>
    driver.create('sys_metadata', {
      id,
      type,
      name,
      state,
      version: 1,
      checksum: `seed_${id}`,
      source: 'database',
      package_id: 'com.acme.sales',
      metadata: JSON.stringify(body),
    });

  const LINE_CHILD = {
    name: 'bl_order_line',
    label: 'Order Line',
    fields: {
      order: { type: 'master_detail', reference: 'bl_order', inlineAmountField: 'line_total' },
      line_total: { type: 'currency', label: 'Line Total' },
    },
  };
  const ENTRY = { childObject: 'bl_order_line', totalField: 'total_amount' };
  const DESK = {
    name: 'bl_order_desk',
    label: 'Order Desk',
    regions: [{ name: 'main', components: [{ type: 'object-master-detail-form', properties: { objectName: 'bl_order', details: [ENTRY] } }] }],
  };
  const detailsOf = (page: Record<string, any>) => page.regions[0].components[0].properties.details;

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    loader = new DatabaseLoader({ driver, cache: { enabled: false } });
    await loader.list('object');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await driver.disconnect();
  });

  it('the child is a stored object row: the entry is served with the column it summed, and nothing is written', async () => {
    await seed('r_child', 'object', 'bl_order_line', LINE_CHILD);
    await seed('r_desk', 'page', 'bl_order_desk', DESK);
    const [page] = (await loader.loadMany('page')) as Array<Record<string, any>>;
    expect(detailsOf(page)).toEqual([{ ...ENTRY, amountField: 'line_total' }]);
    const [stored] = await driver.find('sys_metadata', { where: { id: 'r_desk' } }) as Array<Record<string, unknown>>;
    expect(JSON.parse(String(stored.metadata))).toEqual(DESK);
  });

  it('no stored child of the page row\'s state: the entry is served as stored (its TODO stands)', async () => {
    await seed('r_child', 'object', 'bl_order_line', LINE_CHILD, 'draft');
    await seed('r_desk', 'page', 'bl_order_desk', DESK);
    const [page] = (await loader.loadMany('page')) as Array<Record<string, any>>;
    expect(detailsOf(page)).toEqual([ENTRY]);
  });

  it('two stored object rows of the child\'s name in the page row\'s state: the entry is served as stored', async () => {
    const bare = { ...LINE_CHILD, fields: { ...LINE_CHILD.fields, order: { type: 'master_detail', reference: 'bl_order' }, amount: { type: 'currency' } } };
    await seed('r_child', 'object', 'bl_order_line', LINE_CHILD);
    await driver.create('sys_metadata', {
      id: 'r_child_2', type: 'object', name: 'bl_order_line', state: 'active', version: 1, checksum: 'seed_r_child_2',
      source: 'database', package_id: 'com.vendor.other', metadata: JSON.stringify(bare),
    });
    await seed('r_desk', 'page', 'bl_order_desk', DESK);
    const [page] = (await loader.loadMany('page')) as Array<Record<string, any>>;
    expect(detailsOf(page)).toEqual([ENTRY]);
  });

  it('a stored object_extension row that replaces the child FK: the entry is served as stored', async () => {
    await seed('r_child', 'object', 'bl_order_line', LINE_CHILD);
    await seed('r_ext', 'object_extension', 'bl_order_line.ext', {
      extend: 'bl_order_line',
      fields: { order: { type: 'master_detail', reference: 'bl_order' } },
    });
    await seed('r_desk', 'page', 'bl_order_desk', DESK);
    const [page] = (await loader.loadMany('page')) as Array<Record<string, any>>;
    expect(detailsOf(page)).toEqual([ENTRY]);
  });
});
