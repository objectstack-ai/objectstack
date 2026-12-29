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
 * - a read of the currency in a unit that stores no row leaves no record;
 * - two first writers at once both store their row, converted into one
 *   currency, under one record;
 * - a save of the currency and a first writer's open unit exclude each other:
 *   the save is refused once that unit has committed its record, and is never
 *   answered a success for a currency the record overrules;
 * - once every organization has its record, an insert sends the statements it
 *   sent before this record existed;
 * - while no currency is chosen, a record without an amount is stored, alone
 *   and in an import, and a record with one is refused in the language of
 *   whoever wrote it, else of the organization.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, runImport, type ImportProtocolLike, type PluginContext } from '@objectstack/core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin, runInSavepoint, type ObjectQL } from '@objectstack/objectql';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { InMemoryCryptoProvider, SettingsServicePlugin, SettingsValidationError, type SettingsService } from '@objectstack/service-settings';
// Paid at collection, not inside a test's clock: the source under test loads it dynamically.
import '@objectstack/metadata';
import { AppPlugin } from './app-plugin.js';
import { DriverPlugin } from './driver-plugin.js';

const BILL = 'fbill46460';
/** The object of an app registered after the boot. */
const LATE = 'flate46460';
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

/** An app registered after the boot. A package registered at run time is held to the declared value domain of its currency field. */
const LATE_APP = (() => {
  const first = (APP as unknown as { objects: Array<{ fields: Record<string, unknown> }> }).objects[0];
  return {
    // The body `ObjectQL.registerApp` takes: the package's id at the top, as every install door hands it.
    id: 'com.pin.late46460', name: 'Late', version: '1.0.0',
    objects: [{ ...first, name: LATE, label: 'Late bill', fields: { ...first.fields, code: { type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency' } } }],
  };
})();

const ORG = 'org_1';
/** A system writer of the one organization. */
const SYS = { context: { isSystem: true, tenantId: ORG } } as never;
const RECORDS = { where: { namespace: 'internal:home-currency' }, context: { isSystem: true } } as never;
const PG = process.env.OS_TEST_POSTGRES_URL;
const MYSQL = process.env.OS_TEST_MYSQL_URL;
const dir = mkdtempSync(join(tmpdir(), 'os-46460-'));
let files = 0;

/**
 * A live server is shared with every other live file of the step, so each
 * live cell works in a place of its own and nowhere else: a schema on
 * PostgreSQL (reached through `searchPath`), a database on MySQL. The cell
 * creates it before its first case and drops it after its last, whether the
 * cases passed or not; `wipe` empties tables of that place only.
 */
const SPACE = `os_first_use_46460_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;

interface Cell {
  label: string;
  concurrent: boolean;
  /** The connection of one kernel, or `null` when the cell's server is not given. */
  config: (() => Record<string, unknown>) | null;
  /** Statements on the server itself, outside the cell's place: `[create, drop]`. */
  place?: { client: string; url: string; create: string; drop: string };
}

/** The MySQL URL with the cell's own database in place of the shared one. */
const ownDatabase = (url: string): string => {
  const target = new URL(url);
  target.pathname = `/${SPACE}`;
  return target.toString();
};

const CELLS: Cell[] = [
  // One connection: a second writer cannot start while the first one's unit is open.
  { label: 'sqlite', concurrent: false, config: () => ({ client: 'better-sqlite3', connection: { filename: join(dir, `${++files}.db`) }, useNullAsDefault: true }) },
  {
    label: 'live postgres', concurrent: true,
    config: PG ? () => ({ client: 'pg', connection: PG, searchPath: [SPACE], pool: { min: 0, max: 6 } }) : null,
    ...(PG ? { place: { client: 'pg', url: PG, create: `CREATE SCHEMA ${SPACE}`, drop: `DROP SCHEMA IF EXISTS ${SPACE} CASCADE` } } : {}),
  },
  {
    label: 'live mysql', concurrent: true,
    config: MYSQL ? () => ({ client: 'mysql2', connection: ownDatabase(MYSQL), pool: { min: 0, max: 6 } }) : null,
    ...(MYSQL ? { place: { client: 'mysql2', url: MYSQL, create: `CREATE DATABASE ${SPACE}`, drop: `DROP DATABASE IF EXISTS ${SPACE}` } } : {}),
  },
];

afterAll(() => rmSync(dir, { recursive: true, force: true }));

for (const { label, concurrent, config, place } of CELLS) {
  describe.skipIf(!config)(`[#46460] the first stored amount locks the home currency: ${label}`, () => {
    /** One statement on the server, over a connection of its own. */
    const onServer = async (statement: string) => {
      if (!place) return;
      const server = new SqlDriver({ client: place.client, connection: place.url } as never);
      try {
        await server.connect();
        await server.execute(statement);
      } finally {
        await server.disconnect().catch(() => undefined);
      }
    };
    beforeAll(async () => {
      if (!place) return;
      await onServer(place.drop);
      await onServer(place.create);
    }, 60_000);
    // After every case of the cell, failed ones included: nothing of this file stays on the server.
    afterAll(async () => {
      if (place) await onServer(place.drop);
    }, 60_000);

    let kernel: ObjectKernel | undefined;
    let made: Record<string, unknown>;

    /** A shared server keeps its tables between tests: start each one from none of these rows. */
    const wipe = async () => {
      if (label === 'sqlite') return;
      const driver = new SqlDriver(made as never);
      await driver.connect();
      for (const table of [BILL, LATE, 'sys_exchange_rate', 'sys_platform_setting', 'sys_setting', 'sys_organization']) {
        await driver.execute(`delete from ${table}`).catch(() => undefined);
      }
      await driver.disconnect();
    };

    const opened: SqlDriver[] = [];
    /** Stop the kernel and give its connections back: a server has a limit, and this file boots many kernels. */
    const down = async () => {
      await kernel?.shutdown();
      kernel = undefined;
      for (const driver of opened.splice(0)) await driver.disconnect().catch(() => undefined);
    };

    const boot = async (early?: (statement: string) => void) => {
      kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
      const driver = new SqlDriver(made as never);
      opened.push(driver);
      await kernel.use(new DriverPlugin(driver as never));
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
      if (early) {
        // The statements of the boot itself, from the driver's connect on.
        const connect = driver.connect.bind(driver);
        driver.connect = async (...args: Parameters<typeof connect>) => {
          const answer = await connect(...args);
          (driver as unknown as { knex: { on(event: 'query', listener: (query: { sql: string; bindings: unknown }) => void): void } }).knex
            .on('query', ({ sql, bindings }) => early(`${sql} ${JSON.stringify(bindings ?? null)}`));
          return answer;
        };
      }
      await kernel.bootstrap();
      const engine = kernel.getService<ObjectQL>('objectql');
      const settings = kernel.getService<SettingsService>('settings');
      const sent: Array<{ sql: string; bindings: unknown }> = [];
      (driver as unknown as { knex: { on(event: 'query', listener: (query: { sql: string; bindings: unknown }) => void): void } }).knex
        .on('query', ({ sql, bindings }) => sent.push({ sql, bindings }));
      return {
        engine,
        settings,
        /** A row written as another process writes it: no hook of this one runs. */
        elsewhere: (table: string, row: Record<string, unknown>) =>
          (driver as unknown as { knex: (table: string) => { insert(row: Record<string, unknown>): Promise<unknown> } }).knex(table).insert(row),
        /** Rows deleted as by hand: no hook of this process runs. */
        erase: (table: string, where: Record<string, unknown>) =>
          (driver as unknown as { knex: (table: string) => { where(where: Record<string, unknown>): { del(): Promise<unknown> } } }).knex(table).where(where).del(),
        /** The keys that have a lock row. */
        holds: async () => (await engine.find('sys_platform_setting', { where: { namespace: 'internal:home-currency-hold' }, context: { isSystem: true } } as never) as Array<{ key: string }>).map((r) => r.key),
        /** The statements `work` sends: each one's first word, and whether any names the record. */
        statements: async (work: () => Promise<unknown>) => {
          sent.length = 0;
          await work();
          return {
            verbs: sent.map(({ sql }) => sql.trim().split(/[\s;]+/)[0].toUpperCase()),
            /** Each statement with its values, in the order sent. */
            sent: sent.map(({ sql, bindings }) => `${sql} ${JSON.stringify(bindings ?? null)}`),
            aboutTheRecord: sent.filter(({ sql, bindings }) => `${sql} ${JSON.stringify(bindings ?? null)}`.includes('internal:home-currency')).length,
          };
        },
        currency: async () => (await settings.get('localization', 'currency', { tenantId: ORG })),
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
      await down();
      return boot();
    };
    const bill = (name: string, amount: number | null = 100) => ({ name, code: 'CNY', day: '2026-03-01', amount });

    afterEach(async () => {
      await down();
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
        // The unit reads its own record, which goes with it: nothing of it is remembered.
        expect(await t.currency()).toMatchObject({ value: 'CNY', locked: true });
        throw new Error('the caller gives up');
      })).rejects.toThrow('the caller gives up');
      expect(await t.bills()).toEqual([]);
      expect(await t.records()).toEqual([]);
      await t.save('USD');
      await t.engine.insert(BILL, { ...bill('kept'), code: 'USD' }, SYS);
      expect(await t.records()).toEqual(['USD']);
    }, 120_000);

    it('a first row undone by a caller’s savepoint, in a unit that commits, leaves no record and nothing remembered', async () => {
      const t = await fresh();
      await t.save('CNY');
      let fail = true;
      // Registered after the record's own hook: the record is written, then this one fails the insert.
      (t.engine as unknown as { registerHook(event: string, handler: () => void, options: object): void })
        .registerHook('afterInsert', () => { if (fail) throw new Error('a later hook fails'); }, { object: BILL, packageId: 'com.pin.firstuse46460' });
      await t.engine.transaction(async (trx: unknown) => {
        const context = { context: { ...(trx as object), tenantId: ORG } } as never;
        await expect(runInSavepoint(t.engine, () => t.engine.insert(BILL, bill('undone'), context))).rejects.toThrow('a later hook fails');
        // The unit goes on and commits other work.
        await t.settings.set('localization', 'timezone', 'Asia/Tokyo', { tenantId: ORG });
      });
      expect(await t.bills()).toEqual([]);
      expect(await t.records()).toEqual([]);
      // Given a moment for anything queued for the commit to run.
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(await t.currency()).toMatchObject({ value: 'CNY', locked: false });
      await t.save('USD');
      fail = false;
      const row = await t.engine.insert(BILL, { ...bill('kept'), code: 'USD' }, SYS) as Record<string, unknown>;
      expect(Number(row.amount_home)).toBe(100);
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

    it('once every organization has its record, an insert sends what it sent before: no unit, and no statement about the record', async () => {
      const t = await fresh();
      await t.save('CNY');
      // Before the record: the insert runs in a unit, where the record is written.
      const first = await t.statements(() => t.engine.insert(BILL, bill('first'), SYS));
      expect(first.verbs).toContain('BEGIN');
      expect(first.aboutTheRecord).toBeGreaterThan(0);
      // The hooks stand aside after the commit, on their own turn.
      await expect.poll(async () => (await t.statements(() => t.engine.insert(BILL, bill('next'), SYS))).verbs, { timeout: 10_000 })
        .not.toContain('BEGIN');
      const later = await t.statements(() => t.engine.insert(BILL, bill('later'), SYS));
      expect(later.verbs.filter((verb) => verb === 'INSERT')).toHaveLength(1);
      expect(later.verbs.filter((verb) => verb !== 'INSERT' && verb !== 'SELECT')).toEqual([]);
      expect(later.aboutTheRecord).toBe(0);
      expect(await t.records()).toEqual(['CNY']);
    }, 120_000);

    it('a key that can be a first use again gets its unit back: a new organization, an organization added elsewhere', async () => {
      const t = await fresh();
      await t.save('CNY');
      let n = 0;
      /** One more rate of the first organization: a write that is no first use once its record stands. */
      const rate = () => ({ currency: 'USD', effective_date: new Date(Date.UTC(2020, 0, 1) + (++n) * 86_400_000).toISOString().slice(0, 10), rate: 0.5, source: 'manual' });
      const unitOf = async (work: () => Promise<unknown>) => (await t.statements(work)).verbs.includes('BEGIN');
      const aside = () => expect.poll(() => unitOf(() => t.engine.insert('sys_exchange_rate', rate(), SYS)), { timeout: 10_000 }).toBe(false);
      await t.engine.insert('sys_exchange_rate', rate(), SYS);
      expect(await t.records()).toEqual(['CNY']);
      await aside();
      // A new organization: its first row is written in a unit again, with its record.
      await t.engine.insert('sys_organization', { id: 'org_2', name: 'Two', slug: 'two' }, { context: { isSystem: true } } as never);
      const two = { context: { isSystem: true, tenantId: 'org_2' } } as never;
      await t.settings.set('localization', 'currency', 'EUR', { tenantId: 'org_2' });
      expect(await unitOf(() => t.engine.insert(BILL, { ...bill('two'), code: 'EUR' }, two))).toBe(true);
      expect((await t.records()).sort()).toEqual(['CNY', 'EUR']);
      await aside();
      // Two organizations another process added: the first row of one has no unit, the first row of the next has.
      await t.elsewhere('sys_organization', { id: 'org_3', name: 'Three', slug: 'three' });
      await t.elsewhere('sys_organization', { id: 'org_4', name: 'Four', slug: 'four' });
      for (const id of ['org_3', 'org_4']) await t.settings.set('localization', 'currency', 'EUR', { tenantId: id });
      expect(await unitOf(() => t.engine.insert(BILL, { ...bill('three'), code: 'EUR' }, { context: { isSystem: true, tenantId: 'org_3' } } as never))).toBe(false);
      // Its record is written after the row; once it stands, only the fourth organization keeps the hooks bound.
      await expect.poll(async () => (await t.records()).sort(), { timeout: 10_000 }).toEqual(['CNY', 'EUR', 'EUR']);
      expect(await unitOf(() => t.engine.insert(BILL, { ...bill('four'), code: 'EUR' }, { context: { isSystem: true, tenantId: 'org_4' } } as never))).toBe(true);
      await expect.poll(async () => (await t.records()).sort(), { timeout: 10_000 }).toEqual(['CNY', 'EUR', 'EUR', 'EUR']);
    }, 180_000);

    it('a writer that names no organization, whose row gets one from a hook, holds that organization’s key before its row is written', async () => {
      const t = await fresh();
      await t.save('CNY');
      (t.engine as unknown as { registerHook(event: string, handler: (ctx: { input: { data: Record<string, unknown> } }) => void, options: object): void })
        .registerHook('beforeInsert', (ctx) => { ctx.input.data.organization_id = ORG; }, { object: BILL, packageId: 'com.pin.firstuse46460' });
      const { sent } = await t.statements(() => t.engine.insert(BILL, bill('assigned'), { context: { isSystem: true } } as never));
      const held = sent.findIndex((q) => q.includes('internal:home-currency-hold') && q.includes(`organization:${ORG}`));
      const stored = sent.findIndex((q) => /^insert into .?fbill46460/i.test(q));
      expect(held).toBeGreaterThanOrEqual(0);
      expect(stored).toBeGreaterThan(held);
      expect(await t.records()).toEqual(['CNY']);
      expect((await t.bills()).map((r) => Number(r.amount_home))).toEqual([100]);
    }, 120_000);

    it('a read of the currency in a unit whose insert was refused leaves no record, and the currency still changes', async () => {
      const t = await fresh();
      await t.save('CNY');
      t.engine.registerHook('beforeInsert', async (context: unknown) => {
        if ((context as { input?: { data?: { name?: unknown } } }).input?.data?.name === 'refused') throw new Error('refused by the app');
      }, { object: BILL, packageId: 'test.refusal' } as never);
      await t.engine.transaction(async (trx: unknown) => {
        const inUnit = { context: { ...(trx as object), tenantId: ORG } } as never;
        await expect(t.engine.insert(BILL, bill('refused'), inUnit)).rejects.toThrow('refused by the app');
        // A page read, and a save the lock refuses for another reason, inside the same unit.
        expect((await t.currency()).value).toBe('CNY');
        await t.settings.set('localization', 'currency', 'not-a-currency', { tenantId: ORG }).catch(() => undefined);
      });
      await expect.poll(() => t.records(), { timeout: 10_000 }).toEqual([]);
      expect(await t.bills()).toEqual([]);
      await t.save('USD');
      expect(await t.currency()).toMatchObject({ value: 'USD', locked: false });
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
        await down();
      }
    }, 240_000);

    it.skipIf(!concurrent)('a save while a first writer’s unit is open waits for it: refused once the record is committed, accepted when the writer gives up', async () => {
      for (const end of ['commit', 'rollback'] as const) {
        const t = await fresh();
        await t.save('CNY');
        let release!: () => void;
        const held = new Promise<void>((resolve) => { release = resolve; });
        let inserted!: () => void;
        const firstIn = new Promise<void>((resolve) => { inserted = resolve; });
        const writer = t.engine.transaction(async (trx: unknown) => {
          await t.engine.insert(BILL, bill('one'), { context: { ...(trx as object), tenantId: ORG } } as never);
          inserted();
          await held;
          if (end === 'rollback') throw new Error('the first writer gives up');
        }).then(() => 'committed', () => 'rolled back');
        await firstIn;
        let answered = false;
        const save = t.save('USD').then(() => 'saved', (error: unknown) => error).finally(() => { answered = true; });
        await new Promise((resolve) => setTimeout(resolve, 500));
        // The administrator has no answer while the writer's unit is open.
        expect(answered, end).toBe(false);
        release();
        await writer;
        const answer = await save;
        if (end === 'commit') {
          expect(answer, end).toBeInstanceOf(SettingsValidationError);
          // Refused as any currency a stored amount uses, before a key was written.
          expect((answer as SettingsValidationError).fields[0].constraint).toMatchObject({ lockedBy: 'in_use', objects: [BILL] });
          expect(await t.currency(), end).toMatchObject({ value: 'CNY', locked: true });
          expect(await t.records(), end).toEqual(['CNY']);
          expect((await t.bills()).map((r) => Number(r.amount_home)), end).toEqual([100]);
        } else {
          expect(answer, end).toBe('saved');
          expect(await t.currency(), end).toMatchObject({ value: 'USD', locked: false });
          expect(await t.records(), end).toEqual([]);
        }
        await down();
      }
    }, 240_000);

    it.skipIf(!concurrent)('a save of several keys that meets a first writer is refused whole: no key of it is stored', async () => {
      const t = await fresh();
      await t.save('CNY');
      await t.settings.set('localization', 'timezone', 'UTC', { tenantId: ORG });
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      let inserted!: () => void;
      const firstIn = new Promise<void>((resolve) => { inserted = resolve; });
      const writer = t.engine.transaction(async (trx: unknown) => {
        await t.engine.insert(BILL, bill('one'), { context: { ...(trx as object), tenantId: ORG } } as never);
        inserted();
        await held;
      });
      await firstIn;
      const save = t.settings.setMany('localization', { timezone: 'Asia/Tokyo', currency: 'USD' }, { tenantId: ORG })
        .then(() => 'saved', (error: unknown) => error);
      await new Promise((resolve) => setTimeout(resolve, 500));
      release();
      await writer;
      expect(await save).toBeInstanceOf(SettingsValidationError);
      expect((await t.settings.get('localization', 'timezone', { tenantId: ORG })).value).toBe('UTC');
      expect(await t.currency()).toMatchObject({ value: 'CNY', locked: true });
      expect(await t.records()).toEqual(['CNY']);
    }, 120_000);

    it('a lock row that is not there is made by the unit that needs it, and holds as any other', async () => {
      const t = await fresh();
      await t.save('CNY');
      // Deleted by hand after the boot made them, as on a database restored without them.
      await t.erase('sys_platform_setting', { namespace: 'internal:home-currency-hold' });
      if (!concurrent) {
        await t.engine.insert(BILL, bill('one'), SYS);
        expect(await t.records()).toEqual(['CNY']);
        expect(await t.holds()).toContain(`organization:${ORG}`);
        return;
      }
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      let inserted!: () => void;
      const firstIn = new Promise<void>((resolve) => { inserted = resolve; });
      const writer = t.engine.transaction(async (trx: unknown) => {
        await t.engine.insert(BILL, bill('one'), { context: { ...(trx as object), tenantId: ORG } } as never);
        inserted();
        await held;
      });
      await firstIn;
      let answered = false;
      const save = t.save('USD').then(() => 'saved', (error: unknown) => error).finally(() => { answered = true; });
      const second = t.engine.insert(BILL, bill('two'), SYS).then(() => 'stored', (error: unknown) => String(error));
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(answered ? await save : 'no answer yet').toBe('no answer yet');
      release();
      await writer;
      expect(await save).toBeInstanceOf(SettingsValidationError);
      expect(await second).toBe('stored');
      expect(await t.records()).toEqual(['CNY']);
      expect((await t.holds()).filter((key) => key === `organization:${ORG}`)).toHaveLength(1);
      expect((await t.bills()).map((r) => Number(r.amount_home))).toEqual([100, 100]);
    }, 120_000);

    /** The record doors over this engine, as the REST and import routes reach it. */
    const doors = (engine: ObjectQL) => {
      const protocol = new ObjectStackProtocolImplementation(engine as never) as unknown as ImportProtocolLike & {
        createData(a: unknown): Promise<unknown>;
      };
      const fields = (APP as unknown as { objects: Array<{ fields: Record<string, unknown> }> }).objects[0].fields;
      return {
        protocol,
        /** An import of `rows`, written by a user of the organization whose call carries no language. */
        importRows: (rows: Array<Record<string, unknown>>) => runImport({
          p: protocol, objectName: BILL, metaMap: new Map(Object.entries(fields)), writeMode: 'insert', matchFields: ['name'], dryRun: false,
          runAutomations: false, trimWhitespace: true, skipBlankMatchKey: false, context: { userId: 'usr_importer', tenantId: ORG }, rows,
        } as never) as Promise<{ results: Array<{ ok: boolean }> }>,
      };
    };
    const refusal = async (work: Promise<unknown>) => work.then(() => null, (e) => e as Error & { code?: string; status?: number; field?: string; setting?: string });

    it('no currency chosen: a record without an amount is stored, alone and in an import, and nothing is recorded', async () => {
      const t = await fresh();
      const { importRows } = doors(t.engine);
      await t.engine.insert(BILL, bill('plain', null), SYS);
      const summary = await importRows([{ name: 'i1', code: 'CNY', day: '2026-03-01' }, { name: 'i2' }, { name: 'i3', code: 'USD' }]);
      expect(summary.results.map((r) => r.ok)).toEqual([true, true, true]);
      const rows = await t.bills();
      expect(rows.map((r) => r.name)).toEqual(['i1', 'i2', 'i3', 'plain']);
      expect(rows.every((r) => r.amount_home === null || r.amount_home === undefined)).toBe(true);
      expect(await t.records()).toEqual([]);
      // The first choice of a currency still passes afterwards.
      await t.save('EUR');
      expect((await t.currency()).value).toBe('EUR');
    }, 120_000);

    it('no currency chosen: an import of amounts is refused line by line in the organization\'s stored language, and its lines without an amount are stored', async () => {
      const t = await fresh();
      await t.settings.set('localization', 'locale', 'zh-CN', { tenantId: ORG });
      const { importRows } = doors(t.engine);
      const summary = await importRows([{ name: 'with', code: 'CNY', day: '2026-03-01', amount: '100' }, { name: 'without', code: 'CNY', day: '2026-03-01' }]);
      expect(summary.results.map((r) => r.ok)).toEqual([false, true]);
      const said = JSON.stringify(summary.results[0]);
      expect(said).toContain('ERR_HOME_CURRENCY_UNSET');
      expect(said).toContain('系统设置 → 公司设置 → 语言与区域 → 默认货币');
      expect((await t.bills()).map((r) => r.name)).toEqual(['without']);
      expect(await t.records()).toEqual([]);
    }, 120_000);

    it('no currency chosen: an API call reads the refusal in the language it carries, with the engine\'s code, status and fields', async () => {
      const t = await fresh();
      await t.settings.set('localization', 'locale', 'zh-CN', { tenantId: ORG });
      const { protocol } = doors(t.engine);
      // What the HTTP door puts on the write for `Accept-Language: de-DE`.
      const german = await refusal(protocol.createData({ object: BILL, data: bill('de'), context: { userId: 'u1', tenantId: ORG, locale: 'de-DE' } }));
      expect(german?.message).toContain('Setup → Unternehmenseinstellungen → Sprache und Region → Standardwährung');
      expect({ code: german?.code, status: german?.status, field: german?.field, setting: german?.setting })
        .toEqual({ code: 'ERR_HOME_CURRENCY_UNSET', status: 400, field: 'amount', setting: 'localization.currency' });
      // A language the copy does not carry reads English, never the stored one: the caller named a language.
      const swahili = await refusal(protocol.createData({ object: BILL, data: bill('sw'), context: { userId: 'u1', tenantId: ORG, locale: 'sw' } }));
      expect(swahili?.message).toContain('Setup → Company Settings → Language & Region → Default currency');
      expect(swahili?.code).toBe('ERR_HOME_CURRENCY_UNSET');
      // A call that carries none reads the organization's stored language.
      const stored = await refusal(protocol.createData({ object: BILL, data: bill('zh'), context: { userId: 'u1', tenantId: ORG } }));
      expect(stored?.message).toContain('系统设置 → 公司设置 → 语言与区域 → 默认货币');
      expect(await t.bills()).toEqual([]);
      // Once the currency is chosen the same call is stored.
      await t.save('CNY');
      await protocol.createData({ object: BILL, data: bill('ok'), context: { userId: 'u1', tenantId: ORG, locale: 'de-DE' } });
      expect((await t.bills()).map((r) => [r.name, Number(r.amount_home)])).toEqual([['ok', 100]]);
    }, 120_000);

    it('an app that arrives after the boot: the first row of its object is written in a unit, with its record', async () => {
      const t = await fresh();
      await t.save('CNY');
      (t.engine as unknown as { registerApp(body: unknown): void }).registerApp(LATE_APP);
      await (t.engine as unknown as { syncSchemas(): Promise<void> }).syncSchemas();
      // No transaction of the caller's: the unit is the one the object's own hook asks for.
      const first = await t.statements(() => t.engine.insert(LATE, bill('late'), SYS));
      expect(first.verbs).toContain('BEGIN');
      expect(await t.records()).toEqual(['CNY']);
    }, 120_000);

    it('at boot the lock rows of every organization are read in one statement', async () => {
      let t = await fresh();
      for (const id of ['org_2', 'org_3', 'org_4']) {
        await t.engine.insert('sys_organization', { id, name: id, slug: id }, { context: { isSystem: true } } as never);
      }
      await expect.poll(async () => (await t.holds()).length, { timeout: 10_000 }).toBe(5);
      await down();
      const sent: string[] = [];
      t = await boot((sql) => sent.push(sql));
      expect(sent.filter((q) => q.includes('internal:home-currency-hold') && /^select/i.test(q))).toHaveLength(1);
      expect((await t.holds()).length).toBe(5);
    }, 120_000);

    it.skipIf(!concurrent)('an app that arrives after the boot: the first row of its object holds the currency against a save', async () => {
      const t = await fresh();
      await t.save('CNY');
      (t.engine as unknown as { registerApp(body: unknown): void }).registerApp(LATE_APP);
      await (t.engine as unknown as { syncSchemas(): Promise<void> }).syncSchemas();
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      let inserted!: () => void;
      const firstIn = new Promise<void>((resolve) => { inserted = resolve; });
      const writer = t.engine.transaction(async (trx: unknown) => {
        await t.engine.insert(LATE, bill('late'), { context: { ...(trx as object), tenantId: ORG } } as never);
        inserted();
        await held;
      });
      await firstIn;
      let answered = false;
      const save = t.save('USD').then(() => 'saved', (error: unknown) => error).finally(() => { answered = true; });
      await new Promise((resolve) => setTimeout(resolve, 500));
      // No answer while the writer's unit is open.
      expect(answered ? await save : 'no answer yet').toBe('no answer yet');
      release();
      await writer;
      expect(await save).toBeInstanceOf(SettingsValidationError);
      expect(await t.records()).toEqual(['CNY']);
      expect(await t.currency()).toMatchObject({ value: 'CNY', locked: true });
      const rows = await t.engine.find(LATE, { context: { isSystem: true } } as never) as Array<Record<string, unknown>>;
      expect(rows.map((r) => Number(r.amount_home))).toEqual([100]);
    }, 120_000);

    // A first writer that arrives during a save waits for it on the record's key,
    // then reads the currency again and records what the save left. The engine
    // opens its units at READ COMMITTED on both servers, so that second read sees
    // the save's commit.
    it.skipIf(!concurrent)('a first writer that arrives during a save waits for it, and its row and record take the saved currency', async () => {
      const t = await fresh();
      await t.save('CNY');
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      let written!: () => void;
      const saveWritten = new Promise<void>((resolve) => { written = resolve; });
      const save = t.engine.transaction(async () => {
        await t.save('USD');
        written();
        await held;
      });
      await saveWritten;
      // A USD bill: converted at rate 1 into USD, refused for a missing rate into CNY.
      const writer = t.engine.insert(BILL, { ...bill('during'), code: 'USD' }, SYS).then((row) => row as Record<string, unknown>, (error: unknown) => ({ error: String(error) }));
      await new Promise((resolve) => setTimeout(resolve, 500));
      release();
      await save;
      const row: Record<string, unknown> = await writer;
      expect(row.error).toBeUndefined();
      expect(Number(row.amount_home)).toBe(100);
      expect(await t.records()).toEqual(['USD']);
      expect(await t.currency()).toMatchObject({ value: 'USD', locked: true });
    }, 120_000);

    // A unit that reads the currency and stores nothing, a first writer behind
    // it, and a save of another currency in between. Both wait for the reader.
    // Then either the save goes first and the writer is converted into (here:
    // refused for a missing rate into) the saved currency, or the writer goes
    // first and the save is refused. Never: a save answered a success beside a
    // record of the old currency, or a stored row with no record.
    it.skipIf(!concurrent)('a unit that reads and stores nothing leaves nothing under a first writer and a save that wait for it', async () => {
      for (let round = 0; round < 3; round += 1) {
        const t = await fresh();
        await t.save('CNY');
        t.engine.registerHook('beforeInsert', async (context: unknown) => {
          if ((context as { input?: { data?: { name?: unknown } } }).input?.data?.name === 'refused') throw new Error('refused by the app');
        }, { object: BILL, packageId: 'test.refusal' } as never);
        let release!: () => void;
        const held = new Promise<void>((resolve) => { release = resolve; });
        let read!: () => void;
        const hasRead = new Promise<void>((resolve) => { read = resolve; });
        const reader = t.engine.transaction(async (trx: unknown) => {
          await expect(t.engine.insert(BILL, bill('refused'), { context: { ...(trx as object), tenantId: ORG } } as never)).rejects.toThrow('refused by the app');
          expect((await t.currency()).value).toBe('CNY');
          read();
          await held;
        });
        await hasRead;
        const settled = { writer: false, save: false };
        const writer = t.engine.insert(BILL, bill('one'), SYS).then(() => 'stored', (error: unknown) => String(error)).finally(() => { settled.writer = true; });
        await new Promise((resolve) => setTimeout(resolve, 150));
        const save = t.save('USD').then(() => 'saved', (error: unknown) => error).finally(() => { settled.save = true; });
        await new Promise((resolve) => setTimeout(resolve, 400));
        expect(settled, `round ${round}`).toEqual({ writer: false, save: false });
        release();
        await reader;
        const [wrote, saved] = [await writer, await save];
        const records = await t.records();
        const rows = await t.bills();
        if (saved === 'saved') {
          // The save went first: the writer met USD, and a CNY bill has no rate into it.
          expect(wrote, `round ${round}`).toContain('ExchangeRateMissingError');
          expect(rows, `round ${round}`).toEqual([]);
          expect(records, `round ${round}`).toEqual([]);
          expect(await t.currency(), `round ${round}`).toMatchObject({ value: 'USD', locked: false });
        } else {
          expect(saved, `round ${round}`).toBeInstanceOf(SettingsValidationError);
          // When the reader lets go, the writer and the save both wait for the
          // key's lock row, and the database may give it to either; both
          // refusals are right. Writer first: the save's early wait
          // (recordedAfterWaiting) finds the record, and the lock counts the
          // stored rows: in_use, with the object. Save first: its early wait
          // finds no record and gives the row back, the writer stores its
          // amount and the record in one unit, and the save's own write waits
          // for that unit (holdSave) and is refused `recorded` before it
          // stores anything. Either way the assertions below hold.
          const constraint = (saved as SettingsValidationError).fields[0].constraint as { lockedBy?: unknown };
          if (constraint.lockedBy === 'recorded') expect(constraint, `round ${round}`).toEqual({ lockedBy: 'recorded' });
          else expect(constraint, `round ${round}`).toMatchObject({ lockedBy: 'in_use', objects: [BILL] });
          expect(wrote, `round ${round}`).toBe('stored');
          expect(rows.map((r) => Number(r.amount_home)), `round ${round}`).toEqual([100]);
          expect(records, `round ${round}`).toEqual(['CNY']);
          expect(await t.currency(), `round ${round}`).toMatchObject({ value: 'CNY', locked: true });
        }
        await down();
      }
    }, 360_000);
  });
}
