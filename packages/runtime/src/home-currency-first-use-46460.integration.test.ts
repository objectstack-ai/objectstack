// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46460 (ruling record 8142681234 on the card): the home currency is locked by
 * the first stored amount, not by a declaration. Over a real `SqlDriver`, on a
 * SQLite file and on the live servers CI provides:
 *
 * - a currency nothing is stored in changes freely, and a restart records
 *   nothing;
 * - the first row of an object that declares a home amount writes the record
 *   in that row's own unit, so the two commit or roll back together;
 * - two first writers at once both store their row, converted into one
 *   currency, under one record.
 */

import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { InMemoryCryptoProvider, SettingsServicePlugin, SettingsValidationError, type SettingsService } from '@objectstack/service-settings';
import { AppPlugin } from './app-plugin.js';
import { DriverPlugin } from './driver-plugin.js';

const BILL = 'fbill46460';
const APP = {
  manifest: { id: 'com.pin.firstuse46460', name: 'First use', version: '1.0.0' },
  objects: [{
    name: BILL,
    label: 'Bill',
    fields: {
      name: { type: 'text', label: 'Name' },
      code: { type: 'text', label: 'Currency' },
      day: { type: 'date', label: 'Date' },
      amount: {
        type: 'currency', label: 'Amount',
        currencyConfig: { currencyMode: 'record', currencyField: 'code', homeAmount: { field: 'amount_home', rateDate: 'day', rateField: 'amount_rate' } },
      },
      amount_home: { type: 'currency', label: 'Home amount', readonly: true },
      amount_rate: { type: 'number', label: 'Rate', readonly: true },
    },
  }],
} as never;

const ORG = 'org_1';
/** A system writer of the one organization. */
const SYS = { context: { isSystem: true, tenantId: ORG } } as never;
const RECORDS = { where: { namespace: 'internal:home-currency' }, context: { isSystem: true } } as never;
const PG = process.env.OS_TEST_POSTGRES_URL;
const MYSQL = process.env.OS_TEST_MYSQL_URL;
const dir = mkdtempSync(join(tmpdir(), 'os-46460-'));
let files = 0;

const CELLS: Array<{ label: string; concurrent: boolean; config: (() => Record<string, unknown>) | null }> = [
  // One connection: a second writer cannot start while the first one's unit is open.
  { label: 'sqlite', concurrent: false, config: () => ({ client: 'better-sqlite3', connection: { filename: join(dir, `${++files}.db`) }, useNullAsDefault: true }) },
  { label: 'live postgres', concurrent: true, config: PG ? () => ({ client: 'pg', connection: PG, pool: { min: 0, max: 6 } }) : null },
  { label: 'live mysql', concurrent: true, config: MYSQL ? () => ({ client: 'mysql2', connection: MYSQL, pool: { min: 0, max: 6 } }) : null },
];

afterAll(() => rmSync(dir, { recursive: true, force: true }));

for (const { label, concurrent, config } of CELLS) {
  describe.skipIf(!config)(`[#46460] the first stored amount locks the home currency: ${label}`, () => {
    let kernel: ObjectKernel | undefined;
    let made: Record<string, unknown>;

    /** A shared server keeps its tables between tests: start each one from none of these rows. */
    const wipe = async () => {
      if (label === 'sqlite') return;
      const driver = new SqlDriver(made as never);
      await driver.connect();
      for (const table of [BILL, 'sys_exchange_rate', 'sys_platform_setting', 'sys_setting', 'sys_organization']) {
        await driver.execute(`delete from ${table}`).catch(() => undefined);
      }
      await driver.disconnect();
    };

    const boot = async () => {
      kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
      await kernel.use(new DriverPlugin(new SqlDriver(made as never) as never));
      await kernel.use(new ObjectQLPlugin());
      await kernel.use(new AppPlugin(APP));
      await kernel.use(new PlatformObjectsPlugin());
      await kernel.use({
        name: 'test.organizations',
        version: '1.0.0',
        dependencies: ['com.objectstack.engine.objectql'],
        async init(ctx: PluginContext) {
          ctx.getService<{ register(manifest: unknown): void }>('manifest').register({
            id: 'com.zz.identity', name: 'identity', version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysOrganization],
          });
        },
      });
      await kernel.use(new SettingsServicePlugin({ registerRoutes: false, env: {}, cryptoProvider: new InMemoryCryptoProvider() }));
      await kernel.bootstrap();
      const engine = kernel.getService<ObjectQL>('objectql');
      const settings = kernel.getService<SettingsService>('settings');
      return {
        engine,
        settings,
        save: (code: string) => settings.set('localization', 'currency', code, { tenantId: ORG }),
        records: async () => (await engine.find('sys_platform_setting', RECORDS) as Array<{ value: unknown }>).map((r) => r.value),
        bills: async () => (await engine.find(BILL, { context: { isSystem: true }, orderBy: [{ field: 'name', order: 'asc' }] } as never) as Array<Record<string, unknown>>),
      };
    };
    const fresh = async () => {
      made = config!();
      await wipe();
      const t = await boot();
      await t.engine.insert('sys_organization', { id: ORG, name: 'Org', slug: 'default' }, { context: { isSystem: true } } as never);
      return t;
    };
    const restart = async () => {
      await kernel!.shutdown();
      return boot();
    };
    const bill = (name: string, amount: number | null = 100) => ({ name, code: 'CNY', day: '2026-03-01', amount });

    afterEach(async () => {
      await kernel?.shutdown();
      kernel = undefined;
    }, 60_000);

    it('a currency no amount is stored in changes freely, and a restart records nothing', async () => {
      let t = await fresh();
      await t.save('USD');
      await t.save('CNY');
      expect(await t.records()).toEqual([]);
      t = await restart();
      expect(await t.records()).toEqual([]);
      await t.save('EUR');
      expect((await t.settings.get('localization', 'currency', { tenantId: ORG })).value).toBe('EUR');
    }, 120_000);

    it('the first amount is converted, and its record is there when the write answers; a change is then refused, across a restart', async () => {
      let t = await fresh();
      await t.save('CNY');
      const row = await t.engine.insert(BILL, bill('first'), SYS) as Record<string, unknown>;
      expect(Number(row.amount_home)).toBe(100);
      expect(await t.records()).toEqual(['CNY']);
      await expect(t.save('USD')).rejects.toBeInstanceOf(SettingsValidationError);
      t = await restart();
      expect(await t.records()).toEqual(['CNY']);
      await expect(t.save('USD')).rejects.toBeInstanceOf(SettingsValidationError);
      expect((await t.settings.get('localization', 'currency', { tenantId: ORG })).value).toBe('CNY');
    }, 120_000);

    it('a unit that rolls back leaves no row and no record, and the currency still changes', async () => {
      const t = await fresh();
      await t.save('CNY');
      await expect(t.engine.transaction(async (trx: unknown) => {
        await t.engine.insert(BILL, bill('undone'), { context: { ...(trx as object), tenantId: ORG } } as never);
        throw new Error('the caller gives up');
      })).rejects.toThrow('the caller gives up');
      expect(await t.bills()).toEqual([]);
      expect(await t.records()).toEqual([]);
      await t.save('USD');
      await t.engine.insert(BILL, { ...bill('kept'), code: 'USD' }, SYS);
      expect(await t.records()).toEqual(['USD']);
    }, 120_000);

    it('a batch of first rows writes one record, and every row is converted', async () => {
      const t = await fresh();
      await t.save('CNY');
      await t.engine.insert(BILL, [bill('a'), bill('b', 250), bill('c', 7)], SYS);
      expect((await t.bills()).map((r) => Number(r.amount_home))).toEqual([100, 250, 7]);
      expect(await t.records()).toEqual(['CNY']);
    }, 120_000);

    it('a first row with an empty amount holds the currency too', async () => {
      const t = await fresh();
      await t.save('CNY');
      await t.engine.insert(BILL, bill('empty', null), SYS);
      await expect(t.save('USD')).rejects.toBeInstanceOf(SettingsValidationError);
      await expect.poll(() => t.records(), { timeout: 10_000 }).toEqual(['CNY']);
    }, 120_000);

    it('the first exchange rate writes the record with its row', async () => {
      const t = await fresh();
      await t.save('CNY');
      await t.engine.insert('sys_exchange_rate', { currency: 'USD', effective_date: '2026-01-01', rate: 0.5, source: 'manual' }, SYS);
      expect(await t.records()).toEqual(['CNY']);
      await expect(t.save('USD')).rejects.toBeInstanceOf(SettingsValidationError);
    }, 120_000);

    it('once a record stands, a writer makes no statement about it', async () => {
      const t = await fresh();
      await t.save('CNY');
      await t.engine.insert(BILL, bill('first'), SYS);
      const driver = kernel!.getService<ObjectQL>('objectql').getDriver(BILL) as unknown as Record<string, (...args: unknown[]) => unknown>;
      const touched: string[] = [];
      for (const verb of ['find', 'findOne', 'create', 'count', 'update']) {
        const real = driver[verb].bind(driver);
        driver[verb] = (object: unknown, ...rest: unknown[]) => {
          // The settings cascade reads its own namespace from this table on every write; the record's is another.
          if (object === 'sys_platform_setting' && JSON.stringify(rest[0] ?? null).includes('internal:home-currency')) touched.push(verb);
          return real(object, ...rest);
        };
      }
      await t.engine.insert(BILL, bill('second'), SYS);
      expect(touched).toEqual([]);
      expect(await t.records()).toEqual(['CNY']);
    }, 120_000);

    it.skipIf(!concurrent)('two first writers at once both store their row, under one record', async () => {
      const t = await fresh();
      await t.save('CNY');
      const answers = await Promise.allSettled(['a', 'b', 'c', 'd'].map((name) => t.engine.insert(BILL, bill(name), SYS)));
      expect(answers.map((a) => a.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled', 'fulfilled']);
      expect((await t.bills()).map((r) => Number(r.amount_home))).toEqual([100, 100, 100, 100]);
      expect(await t.records()).toEqual(['CNY']);
    }, 120_000);

    it.skipIf(!concurrent)('a first writer that waits on another’s open unit keeps its own unit, whichever way the other ends', async () => {
      for (const end of ['commit', 'rollback'] as const) {
        const t = await fresh();
        await t.save('CNY');
        let release!: () => void;
        const held = new Promise<void>((resolve) => { release = resolve; });
        let inserted!: () => void;
        const firstIn = new Promise<void>((resolve) => { inserted = resolve; });
        const one = t.engine.transaction(async (trx: unknown) => {
          await t.engine.insert(BILL, bill('one'), { context: { ...(trx as object), tenantId: ORG } } as never);
          inserted();
          await held;
          if (end === 'rollback') throw new Error('the first writer gives up');
        }).then(() => 'committed', () => 'rolled back');
        await firstIn;
        const two = t.engine.transaction(async (trx: unknown) => {
          await t.engine.insert(BILL, bill('two'), { context: { ...(trx as object), tenantId: ORG } } as never);
          // The unit is still usable after the record's key was contended.
          await t.engine.insert(BILL, bill('two-b'), { context: { ...(trx as object), tenantId: ORG } } as never);
        }).then(() => 'committed', (error: unknown) => `failed: ${String(error)}`);
        await new Promise((resolve) => setTimeout(resolve, 300));
        release();
        expect(await one, end).toBe(end === 'commit' ? 'committed' : 'rolled back');
        expect(await two, end).toBe('committed');
        expect((await t.bills()).map((r) => r.name), end).toEqual(end === 'commit' ? ['one', 'two', 'two-b'] : ['two', 'two-b']);
        expect(await t.records(), end).toEqual(['CNY']);
        await kernel!.shutdown();
        kernel = undefined;
      }
    }, 240_000);
  });
}
