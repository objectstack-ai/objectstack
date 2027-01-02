// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `OS_SKIP_SEED_DATA=1`: the apps a server starts load none of their seed data,
 * on a real `ObjectQL` over a real `SqlDriver`. Asserted on the stored rows and
 * on the two readings a serving start is judged by (`/ready`'s seed state and
 * the settlement tally).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { PluginContext } from '@objectstack/core';
import { AppPlugin } from './app-plugin';
import { mergeSeedDatasets, readSeedDatasets } from './seed-datasets.js';
import { readSeedReadiness } from './seed-readiness.js';
import { readSeedSettlement } from './seed-settlement.js';
import { hostSkipsSeedData } from './seed-skip.js';

const APP_ID = 'com.example.skip-seed';
const UNIT = {
  name: 'demo_unit',
  fields: { name: { type: 'text', required: true }, code: { type: 'text' } },
};
const UNITS = {
  object: 'demo_unit',
  mode: 'upsert',
  externalId: 'code',
  records: [
    { name: 'Acme', code: 'ACME' },
    { name: 'Field', code: 'FOPS' },
  ],
};
/** [#48059] No sample data: the app needs these rows on every installation. */
const NEEDED = {
  object: 'demo_unit',
  externalId: 'code',
  sample: false,
  records: [{ name: 'Default', code: 'DEF' }],
};
const INSTALLED_UNIT = {
  object: 'demo_unit',
  externalId: 'code',
  records: [{ name: 'Installed', code: 'INST' }],
};

const ENV = ['OS_SKIP_SEED_DATA', 'OS_INLINE_SEED_BUDGET_MS', 'OS_SEED_LOCALE', 'NODE_ENV'] as const;
const before = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
let driver: SqlDriver;
let engine: ObjectQL;

beforeEach(async () => {
  process.env.OS_INLINE_SEED_BUDGET_MS = '60000';
  delete process.env.OS_SEED_LOCALE;
  delete process.env.OS_SKIP_SEED_DATA;
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.initObjects([UNIT as any]);
  engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  engine.registry.registerObject(UNIT as any, APP_ID);
});

afterEach(async () => {
  await driver.disconnect();
  for (const k of ENV) {
    if (before[k] === undefined) delete process.env[k];
    else process.env[k] = before[k];
  }
});

/** One start of the app against the store of this test. */
async function start(
  posture: 'single' | 'isolated' = 'single',
  bundle: Record<string, unknown> = { id: APP_ID, data: [UNITS] },
  opts: { skipSeedData?: boolean } = {},
) {
  const metadata = {
    getObject: async (name: string) => (name === 'demo_unit' ? UNIT : undefined),
    listObjects: async () => [UNIT],
    getObjects: async () => [UNIT],
    get: async () => undefined, list: async () => [], exists: async () => false, listNames: async () => [],
    register: async () => {}, unregister: async () => {},
  };
  const services = new Map<string, unknown>([['tenancy', { posture }], ['objectql', engine], ['metadata', metadata]]);
  const hooks = new Map<string, Array<(p: unknown) => unknown>>();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const ctx = {
    logger,
    registerService: (name: string, svc: unknown) => {
      if (services.has(name)) throw new Error(`service '${name}' already registered`);
      services.set(name, svc);
    },
    getService: (name: string) => services.get(name),
    getServices: () => services,
    hook: (name: string, fn: (p: unknown) => unknown) => { hooks.set(name, [...(hooks.get(name) ?? []), fn]); },
    trigger: vi.fn(),
  } as unknown as PluginContext;
  await new AppPlugin(bundle, undefined, opts).start(ctx);
  return { ctx, services, hooks, logger };
}

const rows = async (where: Record<string, unknown> = {}) =>
  ((await engine.find('demo_unit', { where })) as Array<Record<string, unknown>>)
    .map((r) => ({ code: r.code, name: r.name, updated_at: r.updated_at }))
    .sort((a, b) => String(a.code).localeCompare(String(b.code)));
const codes = async (where?: Record<string, unknown>) => (await rows(where)).map((r) => r.code);

describe('OS_SKIP_SEED_DATA', () => {
  it('only `1` sets it', () => {
    expect(hostSkipsSeedData({ OS_SKIP_SEED_DATA: '1' })).toBe(true);
    for (const value of [undefined, '', '0', 'false']) expect(hostSkipsSeedData({ OS_SKIP_SEED_DATA: value })).toBe(false);
  });

  it.each(['single', 'isolated'] as const)('a %s start writes nothing, is settled, and warns of nothing', async (posture) => {
    process.env.OS_SKIP_SEED_DATA = '1';
    const { ctx, services, logger } = await start(posture);

    expect(await rows()).toEqual([]);
    // Settled, not suppressed: nothing that waits for the seed may wait on.
    expect(readSeedSettlement(ctx)).toEqual({ pending: 0, inFlight: 0, suppressed: [] });
    expect(readSeedReadiness(ctx)).toBe('settled');
    expect(services.get('seed-summary')).toEqual([
      { source: APP_ID, inserted: 0, updated: 0, skipped: 0, rejected: 0, notLoadedBy: 'OS_SKIP_SEED_DATA' },
    ]);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.info.mock.calls.filter((c) => String(c[0]).includes('OS_SKIP_SEED_DATA'))).toHaveLength(1);
  });

  it('a locale no dataset names is not judged: there is no seed to refuse', async () => {
    process.env.OS_SKIP_SEED_DATA = '1';
    process.env.OS_SEED_LOCALE = 'zh';
    const { ctx, logger } = await start('single', { id: APP_ID, data: [{ ...UNITS, locale: ['en'] }] });
    expect(readSeedReadiness(ctx)).toBe('settled');
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('a restart with it stays empty, and the first start without it loads the seed', async () => {
    process.env.OS_SKIP_SEED_DATA = '1';
    await start();
    await start();
    expect(await rows()).toEqual([]);

    delete process.env.OS_SKIP_SEED_DATA;
    await start();
    expect(await codes()).toEqual(['ACME', 'FOPS']);
  });

  it('on a store that holds the seed, nothing is deleted, updated or brought back, an `upsert` set included', async () => {
    await start();
    const acme = (await engine.find('demo_unit', { where: { code: 'ACME' } }))[0] as { id: string };
    const fops = (await engine.find('demo_unit', { where: { code: 'FOPS' } }))[0] as { id: string };
    await engine.update('demo_unit', { id: acme.id, name: 'Renamed' }, { context: { isSystem: true } } as any);
    await engine.delete('demo_unit', { where: { id: fops.id }, context: { isSystem: true } } as any);
    const held = await rows();
    expect(held.map((r) => r.name)).toEqual(['Renamed']);

    process.env.OS_SKIP_SEED_DATA = '1';
    await start();
    expect(await rows()).toEqual(held);

    // Control: without it, this `upsert` set writes its value back.
    delete process.env.OS_SKIP_SEED_DATA;
    await start();
    expect((await rows({ code: 'ACME' }))[0]?.name).toBe('Acme');
  });

  it('leaves nothing of the app for a new organization to replay; an installed package still offers its own', async () => {
    const control = await start('isolated');
    expect(readSeedDatasets(control.ctx)).toEqual([UNITS]);
    expect(control.services.has('seed-replayer')).toBe(true);

    process.env.OS_SKIP_SEED_DATA = '1';
    const { ctx, services } = await start('isolated');
    // What every replay for a new organization reads.
    expect(readSeedDatasets(ctx)).toBeUndefined();
    expect(services.has('seed-replayer')).toBe(false);

    // An administrator's install adds its own set to that list, as it does today.
    mergeSeedDatasets(ctx, [INSTALLED_UNIT], 'com.example.installed');
    expect(readSeedDatasets(ctx)).toEqual([INSTALLED_UNIT]);
  });

  it('the dev seeder for objects added while `os dev` runs loads nothing either', async () => {
    process.env.NODE_ENV = 'development';
    const reload = { metadata: { objects: [{ name: 'demo_unit' }], data: [UNITS] } };
    process.env.OS_SKIP_SEED_DATA = '1';
    const skipped = await start('single', { id: APP_ID });
    for (const fn of skipped.hooks.get('metadata:reloaded') ?? []) await fn(reload);
    expect(await rows()).toEqual([]);

    // Control: the same reload without the setting loads the new object's rows.
    delete process.env.OS_SKIP_SEED_DATA;
    const loaded = await start('single', { id: APP_ID });
    for (const fn of loaded.hooks.get('metadata:reloaded') ?? []) await fn(reload);
    expect(await codes()).toEqual(['ACME', 'FOPS']);
  });

  it('a planning boot (`skipSeedData`) keeps its own, suppressed answer', async () => {
    process.env.OS_SKIP_SEED_DATA = '1';
    for (const bundle of [undefined, { id: APP_ID, data: [UNITS, NEEDED] }]) {
      const { ctx } = await start('single', bundle, { skipSeedData: true });
      expect(readSeedSettlement(ctx)).toEqual({ pending: 1, inFlight: 0, suppressed: ['skip-seed-data'] });
    }
    expect(await rows()).toEqual([]);
  });

  describe('with a dataset that is no sample data (#48059)', () => {
    const BOTH = { id: APP_ID, data: [UNITS, NEEDED] };
    const counted = { source: APP_ID, updated: 0, rejected: 0 };

    it('a start loads it and leaves the samples out', async () => {
      process.env.OS_SKIP_SEED_DATA = '1';
      const { ctx, services, logger } = await start('single', BOTH);
      expect(await codes()).toEqual(['DEF']);
      expect(readSeedSettlement(ctx)).toEqual({ pending: 0, inFlight: 0, suppressed: [] });
      expect(services.get('seed-summary')).toEqual([
        expect.objectContaining({ ...counted, inserted: 1, skipped: 0, notLoadedBy: 'OS_SKIP_SEED_DATA', onlySamplesNotLoaded: true }),
      ]);
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();

      delete process.env.OS_SKIP_SEED_DATA;
      await start('single', BOTH);
      expect(await codes()).toEqual(['ACME', 'DEF', 'FOPS']);
    });

    it('an app with no sample data at all starts as without the setting', async () => {
      process.env.OS_SKIP_SEED_DATA = '1';
      const { services } = await start('single', { id: APP_ID, data: [NEEDED] });
      expect(await codes()).toEqual(['DEF']);
      const [outcome] = services.get('seed-summary') as object[];
      expect(outcome).toMatchObject({ ...counted, inserted: 1 });
      expect(outcome).not.toHaveProperty('notLoadedBy');
    });

    it('the locale is judged on everything the app declares, as without the setting', async () => {
      process.env.OS_SKIP_SEED_DATA = '1';
      process.env.OS_SEED_LOCALE = 'en';
      const { logger } = await start('single', { id: APP_ID, data: [{ ...UNITS, locale: ['en'] }, NEEDED] });
      expect(await codes()).toEqual(['DEF']);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('a new organization is offered it alone', async () => {
      process.env.OS_SKIP_SEED_DATA = '1';
      const { ctx, services } = await start('isolated', BOTH);
      expect(readSeedDatasets(ctx)).toEqual([NEEDED]);
      expect(services.has('seed-replayer')).toBe(true);
    });

    it('the dev seeder loads it for an object added while `os dev` runs', async () => {
      process.env.NODE_ENV = 'development';
      process.env.OS_SKIP_SEED_DATA = '1';
      const { hooks } = await start('single', { id: APP_ID });
      for (const fn of hooks.get('metadata:reloaded') ?? []) {
        await fn({ metadata: { objects: [{ name: 'demo_unit' }], data: BOTH.data } });
      }
      expect(await codes()).toEqual(['DEF']);
    });
  });
});
