// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39798 — a marketplace app reinstalled in another language over the sample
 * rows its earlier install left, proven on a REAL driver.
 *
 * The unit pin (`metadata-protocol/src/seed-loader-unique-conflict-39798.test.ts`)
 * builds the duplicate-key error by hand. Here the refusal is the database's
 * own: real `SqlDriver` on better-sqlite3 on disk, real `ObjectQL` (its batched
 * insert included), real `SeedLoaderService`.
 *
 * The case, as the card reported it: the English install seeded products keyed
 * by `name` with a unique `sku`, and order lines naming them. An uninstall keeps
 * every record. The Chinese install carries new names (the key) and the SAME
 * SKUs, so its key match finds nothing and each insert hits the SKU
 * constraint; every order line naming those products then failed to resolve.
 *
 * Pinned (ruling 7591829901, the part buildable regardless of D1/D2): the
 * second load reports no error and drops no reference, writes no second row
 * of a SKU, leaves the English rows as they are, and links its order lines to
 * them.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SeedLoaderService } from '@objectstack/metadata-protocol';
import { SqlDriver } from '@objectstack/driver-sql';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import {
  captureExpectedReadRefusals,
  type ExpectedReadRefusalCapture,
} from './expected-read-refusal-noise.js';

const PRODUCT = {
  name: 'rs_product',
  fields: {
    name: { type: 'text' },
    sku: { type: 'text', unique: true },
  },
};
const LINE = {
  name: 'rs_line',
  fields: {
    name: { type: 'text' },
    product: { type: 'lookup', reference: 'rs_product' },
  },
};

const SYSTEM_READ: EngineQueryOptions = { context: { isSystem: true } };

const SEED_CONFIG = {
  dryRun: false, haltOnError: false, multiPass: true,
  defaultMode: 'upsert', batchSize: 1000, transaction: false,
} as any;

function metadataFor(objects: any[]) {
  const byName = new Map(objects.map((o) => [o.name, o]));
  return {
    getObject: async (name: string) => byName.get(name),
    listObjects: async () => objects,
    register: async () => {}, get: async (_t: string, n: string) => byName.get(n),
    list: async () => [], unregister: async () => {}, exists: async () => false, listNames: async () => [],
  } as any;
}

const quietLogger = () => ({ info() {}, warn() {}, error() {}, debug() {} });

/** One install's sample data: three products and a line naming each. */
function sampleData(names: [string, string, string], lineNames: [string, string, string]) {
  return [
    {
      object: 'rs_product',
      externalId: 'name',
      mode: 'upsert',
      env: ['prod', 'dev', 'test'],
      records: names.map((name, i) => ({ name, sku: `SKU-${i + 1}` })),
    },
    {
      object: 'rs_line',
      externalId: 'name',
      mode: 'upsert',
      env: ['prod', 'dev', 'test'],
      records: lineNames.map((name, i) => ({ name, product: names[i] })),
    },
  ];
}

// See seed-loader-driver-text-real-driver.integration.test.ts: the engine's
// single-tenant probe reads a table this fixture never provisions.
const ABSENT_TENANCY_TABLE = 'sys_organization';

describe('[#39798] a reinstall in another language over an earlier install\'s rows, on a REAL driver', () => {
  let dir: string | null = null;
  let engine: ObjectQL | null = null;
  let noise: ExpectedReadRefusalCapture | null = null;

  afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = null;
    if (dir) { rmSync(dir, { recursive: true, force: true }); dir = null; }
    expect(noise?.tablesSeen() ?? ['no capture was installed']).toEqual([]);
    noise = null;
  });

  it('en install, then zh install with the same SKUs: no error, no dropped reference, no second SKU row', async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-39798-real-'));
    const driver = new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename: join(dir, 'data.sqlite') },
      useNullAsDefault: true,
    });
    noise = captureExpectedReadRefusals([ABSENT_TENANCY_TABLE]);
    noise.captureDriver(driver);
    await driver.initObjects([PRODUCT, LINE]);

    engine = new ObjectQL();
    noise.captureEngine(engine);
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(PRODUCT as any, 'com.objectstack.test.39798');
    engine.registry.registerObject(LINE as any, 'com.objectstack.test.39798');
    const metadata = metadataFor([PRODUCT, LINE]);

    // ── The English install ──────────────────────────────────────────────────
    const en = await new SeedLoaderService(engine as never, metadata, quietLogger() as never).load({
      seeds: sampleData(['Laptop', 'Monitor', 'Keyboard'], ['Line 1', 'Line 2', 'Line 3']),
      config: SEED_CONFIG,
    } as never);
    expect(en.errors).toEqual([]);
    const enProducts = await engine.find('rs_product', SYSTEM_READ);
    expect(enProducts).toHaveLength(3);
    const enIdBySku = new Map(enProducts.map((r: any) => [r.sku, String(r.id)]));

    // ── The uninstall keeps every record; the Chinese install ────────────────
    const zh = await new SeedLoaderService(engine as never, metadata, quietLogger() as never).load({
      seeds: sampleData(['笔记本电脑', '显示器', '键盘'], ['明细 1', '明细 2', '明细 3']),
      config: SEED_CONFIG,
    } as never);

    // Non-vacuity: the database itself refused each Chinese product.
    const products = await engine.find('rs_product', SYSTEM_READ);
    expect(products.map((r: any) => r.sku).sort()).toEqual(['SKU-1', 'SKU-2', 'SKU-3']);
    // The English rows are left exactly as they were.
    expect(products.map((r: any) => r.name).sort()).toEqual(['Keyboard', 'Laptop', 'Monitor']);

    expect(zh.errors).toEqual([]);
    const zhProduct = zh.results.find((r: any) => r.object === 'rs_product')!;
    expect(zhProduct).toMatchObject({ inserted: 0, skipped: 3, errored: 0 });
    const zhLine = zh.results.find((r: any) => r.object === 'rs_line')!;
    expect(zhLine).toMatchObject({ inserted: 3, errored: 0, referencesDropped: 0 });

    // Each Chinese line links to the English product holding its SKU.
    const lines = await engine.find('rs_line', SYSTEM_READ);
    const zhLines = lines.filter((r: any) => String(r.name).startsWith('明细'));
    expect(zhLines).toHaveLength(3);
    for (const line of zhLines) {
      const n = Number(String(line.name).split(' ')[1]);
      expect(String(line.product)).toBe(enIdBySku.get(`SKU-${n}`));
    }
  });
});
