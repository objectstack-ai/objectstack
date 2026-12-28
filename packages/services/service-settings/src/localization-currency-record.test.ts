// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The home currency recorded in the database decides (ADR-0144 D4; ruling
 * record 7878579097, 「改成数据库为准」): `localization.currency` answers the
 * record above its cascade, so a write converts into it whatever the env pin
 * says; a pin that differs from the record refuses the boot; a database with
 * nothing recorded records once; the record lifts when its use ends.
 *
 * Each "boot" is a new kernel over one shared store, the way a restart reads
 * the same database. The engine is the real `ObjectQL`, and its home-amount
 * projection reads `localization` through the same settings bridge
 * `ObjectQLPlugin` installs (`packages/objectql/src/plugin.ts`).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiteKernel, ObjectKernel, resolveLocalizationContext } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
import { ObjectQL, applyDriverQueryInMemory } from '@objectstack/objectql';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { SysExchangeRate, SysPlatformSetting, SysSecret, SysSetting } from '@objectstack/platform-objects/system';
import { SettingsServicePlugin } from './settings-service-plugin.js';
import type { SettingsService } from './settings-service.js';
import { localizationSettingsManifest } from './manifests/localization.manifest.js';
import { CURRENCY_LOCK_COPY, EXCHANGE_RATE_OBJECT, RECYCLE_BIN_OBJECT, currencyLockCopy } from './localization-currency-lock.js';
import { SettingsValidationError } from './settings-service.types.js';
import { HOME_CURRENCY_HOLD_NAMESPACE, HOME_CURRENCY_RECORD_NAMESPACE, NONE_REMEMBERED_MS, homeCurrencyRecordKey } from './localization-currency-record.js';

type Row = Record<string, unknown>;
const SYS = { context: { isSystem: true } } as never;
const REFUSAL = /Refusing to start: the home currency in force is not the one/;

const INVOICE = {
  name: 'fx_invoice',
  fields: {
    currency_code: { type: 'text', valueDomain: 'iso_4217_currency' },
    invoice_date: { type: 'date' },
    amount: {
      type: 'currency',
      currencyConfig: {
        currencyMode: 'record', currencyField: 'currency_code',
        homeAmount: { field: 'amount_home', rateDate: 'invoice_date', rateField: 'amount_rate' },
      },
    },
    amount_home: { type: 'currency', readonly: true },
    amount_rate: { type: 'number', readonly: true },
  },
};

/** The recycle bin's columns the record reads (ADR-0148). */
const RECYCLE_BIN = {
  name: RECYCLE_BIN_OBJECT,
  fields: { object_name: { type: 'text' }, record_count: { type: 'number' }, organization_id: { type: 'text' } },
};

/** One database: a driver of plain Maps, read through the engine's own in-memory query reading. */
function database(opts: { recorded?: Record<string, string>; rates?: Array<[string, number, (string | null)?]>; invoices?: boolean; organizations?: string[]; bin?: boolean; units?: boolean } = {}) {
  const store = new Map<string, Map<string, Row>>();
  const rowsOf = (o: string) => {
    let rows = store.get(o);
    if (!rows) store.set(o, (rows = new Map()));
    return rows;
  };
  const select = (o: string, ast: any) =>
    applyDriverQueryInMemory([...rowsOf(o).values()], { where: ast?.where, orderBy: ast?.orderBy, limit: ast?.limit, offset: ast?.offset });
  let n = 0;
  const dropped = new Set<string>();
  /** Tables whose reads fail, as on a lost connection. */
  const unreadable = new Set<string>();
  const live = (o: string) => {
    if (dropped.has(o)) throw new Error(`SQLITE_ERROR: no such table: ${o}`);
  };
  const driver: any = {
    // `units: false`: a transport that opens no transaction, as the remote Turso one declares.
    name: 'memory', version: '0.0.0', supports: opts.units === false ? { transactionsUnsupported: true } : {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) { if (unreadable.has(o)) throw new Error('connection reset'); return select(o, ast).map((r) => ({ ...r })); },
    async findOne(o: string, ast: any) { const [hit] = select(o, { ...ast, limit: 1 }); return hit ? { ...hit } : null; },
    async create(o: string, data: Row) { const id = (data.id as string) ?? `r_${++n}`; rowsOf(o).set(id, { ...data, id }); return { ...data, id }; },
    async update(o: string, id: string, data: Row) { const row = { ...rowsOf(o).get(id), ...data, id }; rowsOf(o).set(id, row); return { ...row }; },
    async updateMany(o: string, ast: any, data: Row) {
      const hits = select(o, ast);
      for (const r of hits) rowsOf(o).set(r.id as string, { ...r, ...data });
      return hits.length;
    },
    async delete(o: string, id: string) { return rowsOf(o).delete(id); },
    async deleteMany() { return 0; },
    async count(o: string, ast: any) { live(o); return select(o, ast).length; },
    async aggregate(o: string, ast: any) {
      const by = ast?.groupBy?.[0] as string;
      const groups = new Map<unknown, number>();
      for (const r of select(o, ast)) groups.set(r[by] ?? null, (groups.get(r[by] ?? null) ?? 0) + 1);
      return [...groups].map(([k, c]) => ({ [by]: k, rates: c }));
    },
    async bulkCreate(o: string, rows: Row[]) { return Promise.all(rows.map((r) => this.create(o, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async syncSchema(o: string) { dropped.delete(o); }, async dropTable(o: string) { store.delete(o); dropped.add(o); },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  for (const [key, value] of Object.entries(opts.recorded ?? {})) {
    rowsOf('sys_platform_setting').set(`rec_${key}`, {
      id: `rec_${key}`, namespace: HOME_CURRENCY_RECORD_NAMESPACE, key, value, value_enc: null, encrypted: false, updated_by: null,
    });
  }
  for (const [currency, rate, organization_id] of opts.rates ?? []) {
    rowsOf(EXCHANGE_RATE_OBJECT).set(`rate_${currency}`, { id: `rate_${currency}`, currency, rate, effective_date: '2025-01-01', organization_id: organization_id ?? null });
  }
  for (const id of opts.organizations ?? []) rowsOf('sys_organization').set(id, { id, name: id, slug: id });
  const recordOf = (key = homeCurrencyRecordKey(null)) =>
    [...rowsOf('sys_platform_setting').values()].find((r) => r.namespace === HOME_CURRENCY_RECORD_NAMESPACE && r.key === key)?.value;
  const records = () => [...rowsOf('sys_platform_setting').values()].filter((r) => r.namespace === HOME_CURRENCY_RECORD_NAMESPACE).length;
  return { driver, rowsOf, recordOf, records, unreadable, invoices: opts.invoices ?? true, organizations: opts.organizations !== undefined, bin: opts.bin === true };
}
type Db = ReturnType<typeof database>;

/** Publishes `objectql` from `init()` and installs the settings bridge `ObjectQLPlugin` installs. */
class EnginePlugin implements Plugin {
  name = 'com.objectstack.engine.objectql';
  version = '0.0.0';
  type = 'standard' as const;
  providesServices = ['objectql'];
  engine = new ObjectQL();
  constructor(private readonly db: Db) {}
  init = async (ctx: PluginContext) => {
    this.engine.registerDriver(this.db.driver, true);
    await this.engine.init();
    for (const o of [SysSetting, SysPlatformSetting, SysSecret, SysExchangeRate]) this.engine.registry.registerObject(o as any, 'test');
    if (this.db.organizations) this.engine.registry.registerObject(SysOrganization as any, 'test');
    if (this.db.invoices) this.engine.registry.registerObject(INVOICE as any, 'test');
    if (this.db.bin) this.engine.registry.registerObject(RECYCLE_BIN as any, 'test');
    this.engine.setHomeLocalizationResolver(async (organizationId) => {
      const settings = ctx.getService<SettingsService>('settings');
      const many = await settings.getMany('localization', ['currency', 'timezone'], organizationId !== undefined ? { tenantId: organizationId } : {});
      const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
      return { currency: text(many.currency?.value), timezone: text(many.timezone?.value) };
    });
    ctx.registerService('objectql', this.engine);
  };
}

/** A writer whose `start()` writes an invoice: a seed in the boot window, before `kernel:bootstrapped`. */
class InvoiceWriterPlugin implements Plugin {
  name = 'com.objectstack.test.invoice-writer';
  version = '0.0.0';
  type = 'standard' as const;
  written: Row | undefined;
  constructor(private readonly engine: () => ObjectQL) {}
  init = async () => {};
  start = async () => {
    this.written = await this.engine().insert('fx_invoice', { currency_code: 'EUR', invoice_date: '2026-03-01', amount: 90 }, SYS) as Row;
  };
}

/** The protocol's uninstall-cleanup registry, run the way `deletePackage` runs its steps. */
class ProtocolPlugin implements Plugin {
  name = 'com.objectstack.test.protocol';
  version = '0.0.0';
  type = 'standard' as const;
  readonly cleanups = new Map<string, (args: { packageId: string }) => Promise<{ success: boolean; removed: number }>>();
  init = async (ctx: PluginContext) => {
    ctx.registerService('protocol', { registerUninstallCleanup: (name: string, cleanup: any) => void this.cleanups.set(name, cleanup) });
  };
  /** The uninstall verb's order: each object's table dropped unless `keepData`, the package withdrawn, the cleanups last. */
  async uninstall(engine: ObjectQL, packageId: string, objects: string[], opts: { keepData?: boolean } = {}) {
    if (opts.keepData !== true) for (const o of objects) await engine.dropObjectSchema(o);
    expect(engine.registry.uninstallPackage(packageId)).toBe(true);
    const outcomes = [];
    for (const [name, cleanup] of this.cleanups) outcomes.push({ name, ...(await cleanup({ packageId })) });
    return outcomes;
  }
}

function settingsPlugin(env: Record<string, string>, extra: { runPlatformMigrations?: boolean } = {}) {
  return new SettingsServicePlugin({ registerRoutes: false, env, manifests: [localizationSettingsManifest] as never, actionHandlers: {}, ...extra });
}

async function boot(db: Db, env: Record<string, string>, opts: { writer?: boolean; kernel?: 'lite' | 'no-boot-phases'; protocol?: ProtocolPlugin; posture?: string } = {}) {
  const engine = new EnginePlugin(db);
  const writer = new InvoiceWriterPlugin(() => engine.engine);
  const kernel: any = opts.kernel === 'no-boot-phases'
    ? new ObjectKernel({ bootPhaseHooks: false, gracefulShutdown: false, skipSystemValidation: true, logger: { level: 'silent' } } as never)
    : opts.posture
      ? new ObjectKernel({ gracefulShutdown: false, skipSystemValidation: true, logger: { level: 'silent' } } as never)
      : new LiteKernel({ logger: { level: 'silent' } as never });
  await kernel.use(engine);
  if (opts.posture) {
    await kernel.use({
      name: 'com.objectstack.test.tenancy', version: '0.0.0',
      init: async (ctx: PluginContext) => ctx.registerService('tenancy', { posture: opts.posture }),
    } as Plugin);
  }
  if (opts.writer) await kernel.use(writer);
  if (opts.protocol) await kernel.use(opts.protocol);
  const plugin = settingsPlugin(env);
  await kernel.use(plugin);
  const settings = () => kernel.getService('settings') as SettingsService;
  return { kernel, engine: engine.engine, writer, settings, plugin };
}

describe('the recorded home currency decides the conversion', () => {
  it('a write in the boot window converts into the RECORDED currency, under a pin that differs, and the boot is refused', async () => {
    const db = database({ recorded: { deployment: 'USD' }, rates: [['EUR', 0.9]] });
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }, { writer: true });
    await expect(b.kernel.bootstrap()).rejects.toThrow(REFUSAL);
    expect(b.writer.written).toMatchObject({ amount_home: 100, amount_rate: 0.9 });
  });

  it('a one-shot posture that never reaches kernel:bootstrapped is not refused, and converts into the record', async () => {
    const db = database({ recorded: { deployment: 'USD' }, rates: [['EUR', 0.9]] });
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }, { kernel: 'no-boot-phases' });
    await b.kernel.bootstrap();
    const row = await b.engine.insert('fx_invoice', { currency_code: 'EUR', invoice_date: '2026-03-01', amount: 45 }, SYS) as Row;
    expect(row).toMatchObject({ amount_home: 50, amount_rate: 0.9 });
    expect(db.recordOf()).toBe('USD');
  });

  it('CONTROL: with nothing recorded the pin converts, as before (EUR to EUR at rate 1)', async () => {
    const db = database();
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }, { kernel: 'no-boot-phases' });
    await b.kernel.bootstrap();
    const row = await b.engine.insert('fx_invoice', { currency_code: 'EUR', invoice_date: '2026-03-01', amount: 45 }, SYS) as Row;
    expect(row).toMatchObject({ amount_home: 45, amount_rate: 1 });
  });

  it('the settings read answers the recorded value, locked, naming why the pin no longer applies', async () => {
    const db = database({ recorded: { deployment: 'USD' } });
    const b = await boot(db, {}, { kernel: 'no-boot-phases' });
    await b.kernel.bootstrap();
    for (const resolved of [await b.settings().get('localization', 'currency'), (await b.settings().getMany('localization', ['currency']))['currency']!]) {
      expect(resolved).toMatchObject({ value: 'USD', source: 'global', locked: true });
      expect(resolved.lockedReason).toMatch(/^Recorded in this database: .* OS_LOCALIZATION_CURRENCY and the saved setting no longer change it/);
    }
    expect((await b.settings().getCascade('localization', 'currency')).value).not.toBe('USD');
  });
});

describe('the boot comparison', () => {
  it('a pinned boot whose pin differs from the record is refused, naming the record; the record is untouched', async () => {
    const db = database({ recorded: { deployment: 'USD' } });
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' });
    const err = await b.kernel.bootstrap().then(() => undefined, (e: Error) => e);
    expect(err?.name).toBe('HomeCurrencyChangedError');
    expect(err?.message).toMatch(/amounts converted into USD; EUR is in force now \(OS_LOCALIZATION_CURRENCY\)/);
    expect(db.recordOf()).toBe('USD');
  });

  it('CONTROL: a pin that agrees with the record boots', async () => {
    const db = database({ recorded: { deployment: 'USD' } });
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    await b.kernel.bootstrap();
    await b.kernel.shutdown();
  });

  it('no pin: nothing to compare, the boot goes ahead and reads the record', async () => {
    const db = database({ recorded: { deployment: 'USD' } });
    const b = await boot(db, {});
    await b.kernel.bootstrap();
    expect((await b.settings().get('localization', 'currency')).value).toBe('USD');
    await b.kernel.shutdown();
  });

  it('judges each organization on its own record, listing the one refused', async () => {
    const db = database({ recorded: { 'organization:org_a': 'EUR', 'organization:org_b': 'USD' } });
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' });
    const err = await b.kernel.bootstrap().then(() => undefined, (e: Error) => e);
    expect(err?.message).toMatch(/Organization org_b: amounts converted into USD/);
    expect(err?.message).not.toMatch(/org_a/);
  });
});

describe('recording, once', () => {
  it('a fresh database records at the first use, once; later uses write nothing', async () => {
    const db = database({ invoices: false });
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    await b.kernel.bootstrap();
    expect(db.records()).toBe(0);
    for (const c of ['JPY', 'GBP']) {
      await b.engine.insert(EXCHANGE_RATE_OBJECT, { currency: c, rate: 150, effective_date: '2026-01-01' }, SYS);
    }
    await expect.poll(() => db.recordOf()).toBe('USD');
    expect(db.records()).toBe(1);
    await b.kernel.shutdown();
  });

  it('a database in use with nothing recorded records the code in force at boot', async () => {
    const db = database({ rates: [['EUR', 0.9]], invoices: false });
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    await b.kernel.bootstrap();
    expect(db.recordOf()).toBe('USD');
    await b.kernel.shutdown();
    const again = await boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' });
    await expect(again.kernel.bootstrap()).rejects.toThrow(REFUSAL);
  });

  it('a boot that repairs nothing (runPlatformMigrations: false) records nothing, and still refuses', async () => {
    const used = database({ rates: [['EUR', 0.9]], invoices: false });
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(new EnginePlugin(used));
    kernel.use(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'USD' }, { runPlatformMigrations: false }));
    await kernel.bootstrap();
    expect(used.records()).toBe(0);
    await kernel.shutdown();
    const recorded = database({ recorded: { deployment: 'USD' } });
    const refused = new LiteKernel({ logger: { level: 'silent' } as never });
    refused.use(new EnginePlugin(recorded));
    refused.use(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'EUR' }, { runPlatformMigrations: false }));
    await expect(refused.bootstrap()).rejects.toThrow(REFUSAL);
  });
});

/** The read, the page and the save give one answer: USD is locked by its record, and the record stays. */
async function expectLockedByRecord(b: Awaited<ReturnType<typeof boot>>, db: Db) {
  expect(await b.settings().get('localization', 'currency')).toMatchObject({ value: 'USD', locked: true });
  const reason = CURRENCY_LOCK_COPY.en.recorded('USD');
  expect(await b.settings().liveStatusOf('localization')).toMatchObject({
    type: 'info_banner', label: CURRENCY_LOCK_COPY.en.lockedLabel('USD'), bannerText: reason, bannerSeverity: 'info',
  });
  for (const next of ['EUR', null]) {
    const err = await b.settings().set('localization', 'currency', next).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(SettingsValidationError);
    expect((err as SettingsValidationError).code).toBe('SETTINGS_VALIDATION');
    expect((err as SettingsValidationError).fields).toEqual([
      expect.objectContaining({ field: 'currency', code: 'invalid_value', message: reason, constraint: { lockedBy: 'recorded' } }),
    ]);
  }
  expect(db.recordOf()).toBe('USD');
}

describe('a declaration alone records nothing (#46460, ruling record 8142681234)', () => {
  const STORED = { id: 'inv_1', currency_code: 'USD', invoice_date: '2026-03-01', amount: 90, amount_home: 90, amount_rate: 1 };

  it('a currency chosen while nothing is stored is not recorded by a restart, and still changes', async () => {
    const db = database();
    const b = await boot(db, {});
    await b.kernel.bootstrap();
    await b.settings().set('localization', 'currency', 'USD');
    await b.kernel.shutdown();
    const again = await boot(db, {});
    await again.kernel.bootstrap();
    expect(db.records()).toBe(0);
    expect(await again.settings().get('localization', 'currency')).toMatchObject({ value: 'USD', locked: false });
    expect(await again.settings().liveStatusOf('localization')).toBeUndefined();
    await again.settings().set('localization', 'currency', 'CHF');
    expect((await again.settings().get('localization', 'currency')).value).toBe('CHF');
    await again.kernel.shutdown();
  });

  it('organizations that chose a currency and store nothing get no record at boot, each still free to change', async () => {
    const db = database({ organizations: ['org_a', 'org_b', 'org_c'] });
    const b = await boot(db, {});
    await b.kernel.bootstrap();
    await b.settings().set('localization', 'currency', 'USD', { tenantId: 'org_a' });
    await b.settings().set('localization', 'currency', 'CNY', { tenantId: 'org_b' });
    await b.kernel.shutdown();
    const again = await boot(db, {});
    await again.kernel.bootstrap();
    expect(db.records()).toBe(0);
    await again.settings().set('localization', 'currency', 'EUR', { tenantId: 'org_a' });
    expect((await again.settings().get('localization', 'currency', { tenantId: 'org_b' })).value).toBe('CNY');
    await again.kernel.shutdown();
  });

  it('a database that already stores a row records the code in force at boot, and a changed pin is then refused', async () => {
    const db = database();
    db.rowsOf('fx_invoice').set(STORED.id, STORED);
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    await b.kernel.bootstrap();
    expect(db.recordOf()).toBe('USD');
    await b.kernel.shutdown();
    const again = await boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' });
    await expect(again.kernel.bootstrap()).rejects.toThrow(REFUSAL);
  });

  it('a row with an empty amount is a stored row: the boot records for it', async () => {
    const db = database();
    db.rowsOf('fx_invoice').set('inv_empty', { id: 'inv_empty', currency_code: null, amount: null });
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    await b.kernel.bootstrap();
    expect(db.recordOf()).toBe('USD');
    await b.kernel.shutdown();
  });

  it('a row left in the recycle bin is a stored row: the boot records for it', async () => {
    const db = database({ bin: true });
    db.rowsOf(RECYCLE_BIN_OBJECT).set('bin_1', { id: 'bin_1', object_name: 'fx_invoice', record_count: 1, organization_id: null });
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    await b.kernel.bootstrap();
    expect(db.recordOf()).toBe('USD');
    await b.kernel.shutdown();
  });

  it('CONTROL: a recycle bin that holds only other objects records nothing', async () => {
    const db = database({ bin: true });
    db.rowsOf(RECYCLE_BIN_OBJECT).set('bin_1', { id: 'bin_1', object_name: 'notes_note', record_count: 4, organization_id: null });
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    await b.kernel.bootstrap();
    expect(db.records()).toBe(0);
    await b.kernel.shutdown();
  });

  it('a stored row of no organization, in a database with organizations, records the deployment\'s currency at boot and no organization\'s', async () => {
    const db = database({ organizations: ['org_a'] });
    db.rowsOf('fx_invoice').set(STORED.id, STORED);
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    await b.kernel.bootstrap();
    expect(db.recordOf('deployment')).toBe('USD');
    expect(db.recordOf('organization:org_a')).toBeUndefined();
    await b.kernel.shutdown();
  });

  it('a save that a record overtakes between the lock and its write is refused by the record, in the caller\'s language, and stores nothing', async () => {
    const db = database();
    const b = await boot(db, {});
    await b.kernel.bootstrap();
    await b.settings().set('localization', 'currency', 'USD');
    // The lock asks the record, which answers none; another process then commits one before the save's row is written.
    const record = (b.plugin as unknown as { homeCurrency: { recordedAfterWaiting(organizationId: string | null): Promise<string | undefined> } }).homeCurrency;
    const waited = record.recordedAfterWaiting.bind(record);
    record.recordedAfterWaiting = async (organizationId) => {
      const answer = await waited(organizationId);
      db.rowsOf('sys_platform_setting').set('rec_deployment', {
        id: 'rec_deployment', namespace: HOME_CURRENCY_RECORD_NAMESPACE, key: 'deployment', value: 'USD', value_enc: null, encrypted: false, updated_by: null,
      });
      return answer;
    };
    const refused = await b.settings().setMany('localization', { currency: 'EUR' }, {}, { locale: 'zh-CN' }).then(() => undefined, (e: unknown) => e) as SettingsValidationError;
    expect(refused).toBeInstanceOf(SettingsValidationError);
    expect(refused.fields[0]).toMatchObject({ field: 'currency', message: currencyLockCopy('zh-CN').recorded('USD'), constraint: { lockedBy: 'recorded' } });
    expect(currencyLockCopy('zh-CN').recorded('USD')).not.toBe(currencyLockCopy('en').recorded('USD'));
    expect((await b.settings().getCascade('localization', 'currency')).value).toBe('USD');
    await b.kernel.shutdown();
  });

  it('a table that cannot be read at boot gets no record, and a change is refused while it cannot be read', async () => {
    const db = database();
    db.rowsOf('fx_invoice').set(STORED.id, STORED);
    db.unreadable.add('fx_invoice');
    const pinned = await boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    const warned = vi.spyOn(pinned.kernel.logger, 'warn');
    await pinned.kernel.bootstrap();
    expect(db.records()).toBe(0);
    // The operator is told which table, and what follows from it.
    expect(warned.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('could not read fx_invoice'))).toEqual([
      expect.stringMatching(/no home currency was recorded for it at this boot\. A change of the default currency stays refused while it cannot be read\.$/),
    ]);
    await pinned.kernel.shutdown();
    const b = await boot(db, {});
    await b.kernel.bootstrap();
    await b.settings().set('localization', 'currency', 'USD');
    const refused = async () => (await b.settings().set('localization', 'currency', 'EUR').then(() => undefined, (e: unknown) => e)) as SettingsValidationError;
    expect((await refused()).fields[0].constraint).toEqual({ lockedBy: 'unread', objects: ['fx_invoice'] });
    db.unreadable.clear();
    expect((await refused()).fields[0].constraint).toMatchObject({ lockedBy: 'in_use', objects: ['fx_invoice'] });
    expect((await b.settings().get('localization', 'currency')).value).toBe('USD');
    await b.kernel.shutdown();
  });

  it('the first stored row records the currency in force, on a driver that opens no unit, and a change is refused from then', async () => {
    const db = database({ units: false });
    const b = await boot(db, {});
    await b.kernel.bootstrap();
    // No unit can cover the write, so no hook asks for one: the insert is the insert it was.
    expect(b.engine.canRequireTransaction('fx_invoice')).toBe(false);
    expect(b.engine.canRequireTransaction('sys_setting')).toBe(false);
    await b.settings().set('localization', 'currency', 'USD');
    await b.settings().set('localization', 'currency', 'CNY');
    await b.engine.insert('fx_invoice', { currency_code: 'CNY', invoice_date: '2026-03-01', amount: 90 }, SYS);
    await expect.poll(() => db.recordOf()).toBe('CNY');
    const err = await b.settings().set('localization', 'currency', 'USD').then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(SettingsValidationError);
    expect((await b.settings().get('localization', 'currency'))).toMatchObject({ value: 'CNY', locked: true });
    await b.kernel.shutdown();
  });
});

describe('the lift', () => {
  it('deleting the last exchange rate drops the record; the next first use records the code in force then', async () => {
    const db = database({ invoices: false });
    const b = await boot(db, {});
    await b.kernel.bootstrap();
    await b.settings().set('localization', 'currency', 'USD');
    const rate = await b.engine.insert(EXCHANGE_RATE_OBJECT, { currency: 'JPY', rate: 150, effective_date: '2026-01-01' }, SYS) as Row;
    await expect.poll(() => db.recordOf()).toBe('USD');
    // Every key has its record: the first-use hooks stand aside, and a rate is written with no unit.
    const begun = vi.spyOn(db.driver, 'beginTransaction');
    const inUnit = async (work: () => Promise<unknown>) => {
      begun.mockClear();
      await work();
      return begun.mock.calls.length > 0;
    };
    let day = 1;
    const more: Row[] = [];
    const another = async () => void more.push(await b.engine.insert(EXCHANGE_RATE_OBJECT,
      { currency: 'JPY', rate: 150, effective_date: `2026-02-${String(++day).padStart(2, '0')}` }, SYS) as Row);
    await expect.poll(() => inUnit(another)).toBe(false);
    for (const row of [rate, ...more]) await b.engine.delete(EXCHANGE_RATE_OBJECT, { where: { id: row.id }, context: { isSystem: true } } as never);
    await expect.poll(() => db.recordOf()).toBeUndefined();
    await b.settings().set('localization', 'currency', 'CNY');
    expect((await b.settings().get('localization', 'currency')).value).toBe('CNY');
    // The record was dropped: the next first use has its unit back, and its record when the write answers.
    expect(await inUnit(() => b.engine.insert(EXCHANGE_RATE_OBJECT, { currency: 'JPY', rate: 20, effective_date: '2026-01-01' }, SYS))).toBe(true);
    expect(db.recordOf()).toBe('CNY');
    await b.kernel.shutdown();
  });

  it('a save never ends a record: a change and a clear are refused while it stands, though nothing uses the currency', async () => {
    const db = database({ recorded: { deployment: 'USD' }, invoices: false });
    const b = await boot(db, {});
    await b.kernel.bootstrap();
    await expectLockedByRecord(b, db);
    // The value in force saved again changes nothing, so it passes.
    await b.settings().set('localization', 'currency', 'USD');
    expect(db.recordOf()).toBe('USD');
    await b.kernel.shutdown();
  });

  it('CONTROL: with nothing recorded and nothing using it, the currency changes and the page states nothing', async () => {
    const db = database({ invoices: false });
    const b = await boot(db, {});
    await b.kernel.bootstrap();
    await b.settings().set('localization', 'currency', 'USD');
    await b.settings().set('localization', 'currency', 'CNY');
    expect(await b.settings().get('localization', 'currency')).toMatchObject({ value: 'CNY', locked: false });
    expect(await b.settings().liveStatusOf('localization')).toBeUndefined();
    await b.kernel.shutdown();
  });

  it("another organization's record does not lock the deployment's currency", async () => {
    const db = database({ recorded: { 'organization:org_a': 'EUR' }, invoices: false });
    const b = await boot(db, {});
    await b.kernel.bootstrap();
    await b.settings().set('localization', 'currency', 'USD');
    await b.settings().set('localization', 'currency', 'CNY');
    expect(db.recordOf('organization:org_a')).toBe('EUR');
    await b.kernel.shutdown();
  });
});

describe('a caller that names no organization (a job)', () => {
  const RATE = { currency: 'EUR', rate: 160, effective_date: '2026-01-01' };
  const currencyOf = async (b: Awaited<ReturnType<typeof boot>>, ctx: Row = {}) => {
    const one = (await b.settings().get('localization', 'currency', ctx)).value;
    expect((await b.settings().getMany('localization', ['currency'], ctx))['currency']!.value).toBe(one);
    return one ?? undefined;
  };
  /** What a job's `ctx.currency` is read through, its cache included. */
  const jobCurrency = async (b: Awaited<ReturnType<typeof boot>>) =>
    (await resolveLocalizationContext({ ql: b.engine, settings: b.settings() } as never)).currency;
  /** A boot under a JPY pin that records `org_a`'s currency at its first rate, then the restart without the pin. */
  async function pinRemoved(db: Db) {
    const pinned = await boot(db, { OS_LOCALIZATION_CURRENCY: 'JPY' });
    await pinned.kernel.bootstrap();
    await pinned.engine.insert(EXCHANGE_RATE_OBJECT, { ...RATE, organization_id: 'org_a' }, SYS);
    await expect.poll(() => db.recordOf('organization:org_a')).toBe('JPY');
    await pinned.kernel.shutdown();
    const b = await boot(db, {});
    await b.kernel.bootstrap();
    return b;
  }

  it('is told the record of the only organization, once the pin is removed', async () => {
    const db = database({ organizations: ['org_a'], invoices: false });
    const b = await pinRemoved(db);
    expect(db.recordOf()).toBeUndefined();
    expect(await currencyOf(b, { tenantId: 'org_a' })).toBe('JPY');
    expect(await currencyOf(b)).toBe('JPY');
    expect(await jobCurrency(b)).toBe('JPY');
    expect(await b.settings().get('localization', 'currency')).toMatchObject({ source: 'tenant', locked: true });
    await b.kernel.shutdown();
  });

  it('is told no organization\'s record once a second organization exists, right after it is added', async () => {
    const db = database({ organizations: ['org_a'], invoices: false });
    const b = await pinRemoved(db);
    expect(await currencyOf(b)).toBe('JPY');
    expect(await jobCurrency(b)).toBe('JPY');
    await b.engine.insert('sys_organization', { id: 'org_b', name: 'B', slug: 'org_b' }, SYS);
    expect(await currencyOf(b)).toBeUndefined();
    expect(await jobCurrency(b)).toBeUndefined();
    expect(await currencyOf(b, { tenantId: 'org_b' })).toBeUndefined();
    expect(await currencyOf(b, { tenantId: 'org_a' })).toBe('JPY');
    await b.kernel.shutdown();
  });

  it('is told no organization\'s record behind a wall, one organization or not', async () => {
    const db = database({ organizations: ['org_a'], recorded: { 'organization:org_a': 'JPY' }, invoices: false });
    const b = await boot(db, {}, { posture: 'isolated' });
    await b.kernel.bootstrap();
    expect(await currencyOf(b)).toBeUndefined();
    expect(await currencyOf(b, { tenantId: 'org_a' })).toBe('JPY');
    await b.kernel.shutdown();
  });

  it("is told the deployment's record where there is no organization, and before the only organization's", async () => {
    for (const organizations of [[], ['org_a']]) {
      const db = database({ organizations, recorded: { deployment: 'USD', 'organization:org_a': 'JPY' }, invoices: false });
      const b = await boot(db, {});
      await b.kernel.bootstrap();
      expect(await currencyOf(b)).toBe('USD');
      await b.kernel.shutdown();
    }
  });

  it('a row of no organization converts into the only organization\'s currency, which is then recorded for such rows', async () => {
    const db = database({ organizations: ['org_a'] });
    const b = await pinRemoved(db);
    await b.engine.insert(EXCHANGE_RATE_OBJECT, { ...RATE, organization_id: null }, SYS);
    const row = await b.engine.insert('fx_invoice', { currency_code: 'EUR', invoice_date: '2026-03-01', amount: 3200 }, SYS) as Row;
    expect(row).toMatchObject({ amount_rate: 160, amount_home: 20 });
    await expect.poll(() => db.recordOf()).toBe('JPY');
    await b.kernel.shutdown();
  });
});

describe('the stored row names the organization, whatever an app hook answers', () => {
  const ORG_INVOICE = { ...INVOICE, name: 'fx_org_invoice', fields: { ...INVOICE.fields, organization_id: { type: 'text' } } };
  const answers: Array<[string, (ctx: any) => void]> = [
    ['assigns another row', (ctx) => { ctx.result = { ...ctx.result, organization_id: 'org_b' }; }],
    ['edits the row in place', (ctx) => { ctx.result.organization_id = 'org_b'; }],
    ['leaves the field out and edits the payload', (ctx) => { delete ctx.result.organization_id; ctx.input.data.organization_id = 'org_b'; }],
    ['answers null and edits the payload', (ctx) => { ctx.result = null; ctx.input.data.organization_id = 'org_b'; }],
  ];
  const writes: Array<[string, Row]> = [
    [EXCHANGE_RATE_OBJECT, { currency: 'JPY', rate: 150, effective_date: '2026-01-01' }],
    ['fx_org_invoice', { currency_code: 'USD', invoice_date: '2026-03-01', amount: 90 }],
  ];

  async function booted(db: Db) {
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    await b.kernel.bootstrap();
    b.engine.registry.registerObject(ORG_INVOICE as any, 'test');
    return b;
  }

  for (const [object, row] of writes) {
    it.each(answers)(`a create of ${object}: a hook that %s leaves the record with the row's organization`, async (_what, answer) => {
      for (const [organization, key] of [['org_a', 'organization:org_a'], [null, 'deployment']] as const) {
        const db = database({ invoices: false });
        const b = await booted(db);
        b.engine.registerHook('afterInsert', async (ctx: any) => { answer(ctx); }, { object, priority: 1 } as never);
        await b.engine.insert(object, { ...row, organization_id: organization }, SYS);
        await expect.poll(() => db.records()).toBe(1);
        expect(db.recordOf(key)).toBe('USD');
        await b.kernel.shutdown();
      }
    });
  }

  it.each<[string, (ctx: any) => void]>([
    ['assigns another row before the write', (ctx) => { ctx.previous = { ...ctx.previous, organization_id: 'org_b' }; }],
    ['edits the row before the write in place', (ctx) => { ctx.previous.organization_id = 'org_b'; }],
    ['leaves the field out', (ctx) => { delete ctx.previous.organization_id; }],
  ])('a delete of the last rate: a hook that %s drops the record of its organization', async (_what, answer) => {
    const db = database({ recorded: { 'organization:org_a': 'USD', 'organization:org_b': 'USD' }, rates: [['EUR', 0.9, 'org_a']], invoices: false });
    const b = await boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    await b.kernel.bootstrap();
    b.engine.registerHook('afterDelete', async (ctx: any) => { answer(ctx); }, { object: EXCHANGE_RATE_OBJECT, priority: 1 } as never);
    await b.engine.delete(EXCHANGE_RATE_OBJECT, { where: { id: 'rate_EUR' }, context: { isSystem: true } } as never);
    await expect.poll(() => db.recordOf('organization:org_a')).toBeUndefined();
    expect(db.recordOf('organization:org_b')).toBe('USD');
    await b.kernel.shutdown();
  });
});

describe('an uninstall that ends the use lifts the record', () => {
  const FX_PACKAGE = 'com.example.fx';
  const FX_APP = { id: FX_PACKAGE, namespace: 'fx', objects: [INVOICE] };

  /** Boot with no pin, choose USD, install the package declaring a home amount, write one invoice: USD is recorded. */
  async function inUse(db: Db, opts: { rate?: boolean } = {}) {
    const protocol = new ProtocolPlugin();
    const b = await boot(db, {}, { protocol });
    await b.kernel.bootstrap();
    await b.settings().set('localization', 'currency', 'USD');
    b.engine.registerApp(FX_APP as never);
    if (opts.rate) await b.engine.insert(EXCHANGE_RATE_OBJECT, { currency: 'EUR', rate: 0.9, effective_date: '2025-01-01' }, SYS);
    await b.engine.insert('fx_invoice', { currency_code: 'USD', invoice_date: '2026-03-01', amount: 90 }, SYS);
    await expect.poll(() => db.recordOf()).toBe('USD');
    return { ...b, protocol };
  }

  it('the last declaring package uninstalled with its data gone: the record is dropped, and a changed pin boots', async () => {
    const db = database({ invoices: false });
    const b = await inUse(db);
    const outcomes = await b.protocol.uninstall(b.engine, FX_PACKAGE, ['fx_invoice']);
    expect(outcomes).toEqual([{ name: 'settings.home-currency-record', success: true, removed: 1 }]);
    expect(db.recordOf()).toBeUndefined();
    await b.settings().set('localization', 'currency', 'EUR');
    expect(await b.settings().get('localization', 'currency')).toMatchObject({ value: 'EUR', locked: false });
    await b.kernel.shutdown();
    const again = await boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' });
    await again.kernel.bootstrap();
    expect((await again.settings().get('localization', 'currency')).value).toBe('EUR');
    await again.kernel.shutdown();
  });

  it('CONTROL: an uninstall that keeps the data keeps the record, and a changed pin is still refused', async () => {
    const db = database({ invoices: false });
    const b = await inUse(db);
    const outcomes = await b.protocol.uninstall(b.engine, FX_PACKAGE, ['fx_invoice'], { keepData: true });
    expect(outcomes).toEqual([{ name: 'settings.home-currency-record', success: true, removed: 0 }]);
    expect(db.rowsOf('fx_invoice').size).toBe(1);
    expect(db.recordOf()).toBe('USD');
    await b.kernel.shutdown();
    const again = await boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' });
    await expect(again.kernel.bootstrap()).rejects.toThrow(REFUSAL);
  });

  it('an uninstall that keeps the data keeps the currency locked, before and after a restart: the kept row keeps its currency', async () => {
    const db = database({ invoices: false });
    const b = await inUse(db);
    await b.protocol.uninstall(b.engine, FX_PACKAGE, ['fx_invoice'], { keepData: true });
    await expectLockedByRecord(b, db);
    await b.kernel.shutdown();
    const again = await boot(db, {});
    await again.kernel.bootstrap();
    await expectLockedByRecord(again, db);
    again.engine.registerApp(FX_APP as never);
    expect([...db.rowsOf('fx_invoice').values()]).toEqual([expect.objectContaining({ amount: 90, amount_home: 90 })]);
    expect((await again.settings().get('localization', 'currency')).value).toBe('USD');
    await again.kernel.shutdown();
  });

  it('an object that stops declaring its home amount keeps the currency locked', async () => {
    const db = database({ invoices: false });
    const b = await inUse(db);
    await b.kernel.shutdown();
    const again = await boot(db, {});
    again.engine.registerApp({
      ...FX_APP, objects: [{ ...INVOICE, fields: { currency_code: { type: 'text' }, amount: { type: 'number' } } }],
    } as never);
    await again.kernel.bootstrap();
    expect(again.engine.registry.getObject('fx_invoice')).toBeDefined();
    await expectLockedByRecord(again, db);
    await again.kernel.shutdown();
  });

  it('CONTROL: an exchange rate still recorded keeps the record, and a changed pin is still refused', async () => {
    const db = database({ invoices: false });
    const b = await inUse(db, { rate: true });
    await b.protocol.uninstall(b.engine, FX_PACKAGE, ['fx_invoice']);
    expect(db.recordOf()).toBe('USD');
    await b.kernel.shutdown();
    const again = await boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' });
    await expect(again.kernel.bootstrap()).rejects.toThrow(REFUSAL);
  });

  it('an uninstall that withdraws no object declaring a home amount lifts nothing, even a record nothing registered uses', async () => {
    const db = database({ recorded: { deployment: 'USD' }, invoices: false });
    const protocol = new ProtocolPlugin();
    const b = await boot(db, {}, { protocol });
    await b.kernel.bootstrap();
    b.engine.registerApp({ id: 'com.example.notes', namespace: 'notes', objects: [{ name: 'notes_note', fields: { title: { type: 'text' } } }] } as never);
    const outcomes = await protocol.uninstall(b.engine, 'com.example.notes', ['notes_note']);
    expect(outcomes).toEqual([{ name: 'settings.home-currency-record', success: true, removed: 0 }]);
    expect(db.recordOf()).toBe('USD');
    await b.kernel.shutdown();
  });
});

describe('the end of the remembered "nothing recorded" (#46566)', () => {
  afterEach(() => vi.restoreAllMocks());

  type Sent = { what: 'record' | 'cascade' | 'hold' | 'other'; start: number; end: number; round: number };

  /** Every statement on the settings tables from here on, each answered after a wait, as over a network. */
  function watch(db: Db) {
    const sent: Sent[] = [];
    let tick = 0;
    for (const verb of ['find', 'update'] as const) {
      const answer = db.driver[verb].bind(db.driver);
      db.driver[verb] = async (o: string, ...rest: unknown[]) => {
        const asked = JSON.stringify(rest[0] ?? null);
        const what = verb === 'update' ? 'hold'
          : asked.includes(`"${HOME_CURRENCY_RECORD_NAMESPACE}"`) ? 'record'
          : asked.includes(`"${HOME_CURRENCY_HOLD_NAMESPACE}"`) ? 'other'
          : o === 'sys_setting' || o === 'sys_platform_setting' ? 'cascade' : 'other';
        const start = ++tick;
        const entry: Sent = { what, start, end: Infinity, round: 1 + Math.max(0, ...sent.filter((s) => s.end < start).map((s) => s.round)) };
        sent.push(entry);
        await new Promise((resolve) => setTimeout(resolve, 2));
        try {
          return await answer(o, ...rest);
        } finally {
          entry.end = ++tick;
        }
      };
    }
    return {
      sent,
      /** What one read sends and how many rounds it waits for. */
      async of(read: () => Promise<unknown>) {
        const from = sent.length;
        const before = Math.max(0, ...sent.map((s) => s.round));
        const answered = await read();
        const own = sent.slice(from);
        return {
          answered, own,
          rounds: Math.max(before, ...own.map((s) => s.round)) - before,
          count: (what: Sent['what']) => own.filter((s) => s.what === what).length,
        };
      },
    };
  }

  /** The remembered time ends now. */
  const endRemembered = () => {
    const at = Date.now() + NONE_REMEMBERED_MS + 1;
    vi.spyOn(Date, 'now').mockReturnValue(at);
  };
  /** Another process records a key: this one is not told. */
  const recordElsewhere = (db: Db, organizationId: string | null, value: string) => {
    const key = homeCurrencyRecordKey(organizationId);
    db.rowsOf('sys_platform_setting').set(`else_${key}`, { id: `else_${key}`, namespace: HOME_CURRENCY_RECORD_NAMESPACE, key, value, value_enc: null, encrypted: false, updated_by: null });
  };

  async function booted(opts: Parameters<typeof database>[0], env: Record<string, string> = {}) {
    const db = database(opts);
    const b = await boot(db, env);
    await b.kernel.bootstrap();
    return { db, b, settings: b.settings() };
  }

  const READS: Array<[string, (s: SettingsService, ctx: { tenantId?: string }) => Promise<unknown>]> = [
    ['get', (s, ctx) => s.get('localization', 'currency', ctx)],
    ['getWithRow', (s, ctx) => s.getWithRow('localization', 'currency', ctx)],
    ['getMany', (s, ctx) => s.getMany('localization', ['timezone', 'currency', 'locale'], ctx)],
    ['getNamespace', (s, ctx) => s.getNamespace('localization', ctx)],
  ];
  const CALLERS: Array<[string, Parameters<typeof database>[0], { tenantId?: string }]> = [
    ['an organization', { organizations: ['org_1'] }, { tenantId: 'org_1' }],
    ['no organization, where there is one', { organizations: ['org_1'] }, {}],
    ['no organization, where there is none', {}, {}],
  ];

  for (const [reader, read] of READS) {
    for (const [caller, opts, ctx] of CALLERS) {
      it(`${reader} for a caller of ${caller} waits no round more, and answers the same`, async () => {
        const { db, settings } = await booted(opts);
        await read(settings, ctx);
        const seen = watch(db);
        const remembered = await seen.of(() => read(settings, ctx));
        endRemembered();
        const ended = await seen.of(() => read(settings, ctx));
        // The controls: the record was asked only the second time, and the cascade both times.
        expect([remembered.count('record'), ended.count('record')]).toEqual([0, 'tenantId' in ctx || !db.organizations ? 1 : 2]);
        expect(remembered.count('cascade')).toBeGreaterThan(0);
        expect(ended.count('cascade')).toBe(remembered.count('cascade'));
        expect(ended.rounds).toBeLessThanOrEqual(remembered.rounds);
        // In flight at once: the cascade, and the last record asked.
        const record = ended.own.filter((s) => s.what === 'record').pop()!;
        expect(ended.own.some((s) => s.what === 'cascade' && s.start < record.end && record.start < s.end)).toBe(true);
        expect(ended.answered).toEqual(remembered.answered);
      });
    }
  }

  it('a record another process wrote answers over the cascade read with it, pin or not, as a known record does', async () => {
    for (const env of [{}, { OS_LOCALIZATION_CURRENCY: 'EUR' }] as Array<Record<string, string>>) {
      const { db, settings } = await booted({ organizations: ['org_1'] }, env);
      const ctx = { tenantId: 'org_1' };
      if (!env.OS_LOCALIZATION_CURRENCY) await settings.set('localization', 'currency', 'GBP', ctx);
      expect((await settings.get('localization', 'currency', ctx)).value).toBe(env.OS_LOCALIZATION_CURRENCY ?? 'GBP');
      recordElsewhere(db, 'org_1', 'USD');
      endRemembered();
      const seen = watch(db);
      const first = await seen.of(() => settings.getMany('localization', ['currency', 'timezone'], ctx));
      expect(first.count('record')).toBe(1);
      const answered = (first.answered as Record<string, any>).currency;
      expect(answered).toMatchObject({ value: 'USD', source: 'tenant', locked: true, cascadeChain: [{ scope: 'tenant', value: 'USD', locked: true, effective: true }] });
      expect(answered.lockedReason).toContain('USD');
      // Known from here: nothing is read, the cascade included, and the answer is the same one.
      const known = await seen.of(() => settings.get('localization', 'currency', ctx));
      expect(known.own).toEqual([]);
      expect(known.answered).toEqual(answered);
      vi.restoreAllMocks();
    }
  });

  it("the deployment's record answers before the organization's, though both are asked at once", async () => {
    const { db, settings } = await booted({ organizations: ['org_1'] });
    await settings.get('localization', 'currency');
    recordElsewhere(db, 'org_1', 'USD');
    recordElsewhere(db, null, 'JPY');
    endRemembered();
    expect(await settings.get('localization', 'currency')).toMatchObject({ value: 'JPY', source: 'global', locked: true });
  });

  it('a cascade that cannot be read does not take a recorded answer away; without a record it fails as it did', async () => {
    const { db, settings } = await booted({ organizations: ['org_1'] });
    const ctx = { tenantId: 'org_1' };
    await settings.get('localization', 'currency', ctx);
    endRemembered();
    db.unreadable.add('sys_setting');
    await expect(settings.get('localization', 'currency', ctx)).rejects.toThrow('connection reset');
    recordElsewhere(db, 'org_1', 'USD');
    vi.restoreAllMocks();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3 * NONE_REMEMBERED_MS);
    expect((await settings.getWithRow('localization', 'currency', ctx)).resolved.value).toBe('USD');
  });

  it('a record that cannot be read fails the read once, with the cascade failing beside it', async () => {
    const { db, settings } = await booted({ organizations: ['org_1'] });
    await settings.get('localization', 'currency');
    endRemembered();
    db.unreadable.add('sys_setting');
    db.unreadable.add('sys_platform_setting');
    for (const ctx of [{}, { tenantId: 'org_1' }]) {
      await expect(settings.get('localization', 'currency', ctx)).rejects.toThrow('connection reset');
      await expect(settings.getMany('localization', ['currency', 'timezone'], ctx)).rejects.toThrow('connection reset');
    }
    // A rejection nobody took would fail this run.
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

  it('a pin in force still reads no stored row, and another key asks for no record', async () => {
    const { db, settings } = await booted({ organizations: ['org_1'] }, { OS_LOCALIZATION_CURRENCY: 'EUR' });
    const ctx = { tenantId: 'org_1' };
    await settings.get('localization', 'currency', ctx);
    const seen = watch(db);
    endRemembered();
    for (const read of [
      () => settings.get('localization', 'currency', ctx),
      () => settings.getWithRow('localization', 'currency', ctx),
      () => settings.getMany('localization', ['currency'], ctx),
    ]) {
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + NONE_REMEMBERED_MS + 1);
      const { own } = await seen.of(read);
      expect(own.map((s) => s.what)).toEqual(['record']);
    }
    expect((await seen.of(() => settings.getMany('localization', ['timezone', 'locale'], ctx))).own.map((s) => s.what)).toEqual(['cascade', 'cascade']);
  });

  it('inside the unit of a first row the order stands: the record, the lock, the record again, then the cascade', async () => {
    const { db, b } = await booted({ organizations: ['org_1'] });
    await b.settings().set('localization', 'currency', 'EUR', { tenantId: 'org_1' });
    endRemembered();
    const seen = watch(db);
    const { own } = await seen.of(() => b.engine.insert('fx_invoice', { currency_code: 'EUR', invoice_date: '2026-03-01', amount: 45 }, { context: { isSystem: true, tenantId: 'org_1' } } as never));
    const lock = own.find((s) => s.what === 'hold')!;
    const cascade = own.filter((s) => s.what === 'cascade');
    const records = own.filter((s) => s.what === 'record');
    expect(cascade.length).toBeGreaterThan(0);
    const first = Math.min(...cascade.map((s) => s.start));
    expect(records.some((s) => s.end < lock.start)).toBe(true);
    expect(records.some((s) => s.start > lock.end && s.end < first)).toBe(true);
    // Nothing of the cascade is under way at the same time as a record's read.
    expect(cascade.some((c) => records.some((r) => c.start < r.end && r.start < c.end))).toBe(false);
  });
});
