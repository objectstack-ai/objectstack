// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The home currency the stored amounts were converted into (ADR-0144 D4 at
 * the environment layer, ruling record 7838036799): recorded at first use, and
 * held against the value in force at every boot. A changed pin, a removed pin
 * and a pin added over a different stored value are refused; a fresh database
 * and an unchanged pin boot; a database already in use records at its first
 * boot.
 *
 * Each "boot" is a new `SettingsService` with its own environment over one
 * shared store, the way a restart reads the same database.
 */

import { describe, expect, it } from 'vitest';
import { LiteKernel, ObjectKernel } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SysExchangeRate, SysPlatformSetting, SysSecret, SysSetting } from '@objectstack/platform-objects/system';
import { SettingsServicePlugin } from './settings-service-plugin.js';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { SettingsService } from './settings-service.js';
import { localizationSettingsManifest } from './manifests/localization.manifest.js';
import { EXCHANGE_RATE_OBJECT, registerLocalizationCurrencyLock } from './localization-currency-lock.js';
import {
  HOME_CURRENCY_RECORD_NAMESPACE,
  HomeCurrencyChangedError,
  bindHomeCurrencyRecordHooks,
  enforceHomeCurrencyAtBoot,
  homeCurrencyRecordKey,
  judgeHomeCurrencyAtBoot,
  liftChangedHomeCurrencies,
  type HomeCurrencyRecordEngine,
} from './localization-currency-record.js';
import { HomeCurrencyBoot } from './localization-currency-boot.js';
import type { SettingsEngine } from './settings-service.types.js';

type Row = Record<string, unknown>;
type Hook = { event: string; handler: (ctx: unknown) => Promise<void> | void; object?: string | string[]; packageId?: string };

const ORG = 'org_alpha';
const OTHER_ORG = 'org_beta';

const INVOICE = {
  name: 'invoice',
  label: 'Invoice',
  fields: {
    amount: {
      type: 'currency',
      currencyConfig: {
        currencyMode: 'record',
        currencyField: 'currency_code',
        homeAmount: { field: 'amount_home', rateDate: 'invoice_date', rateField: 'amount_rate' },
      },
    },
    amount_home: { type: 'currency', readonly: true },
    organization_id: { type: 'lookup', reference: 'sys_organization' },
  },
};
const NOTE = { name: 'note', label: 'Note', fields: { body: { type: 'text' } } };

/**
 * One database: tables, the object registry, and `sys_platform_setting`'s
 * UNIQUE (`namespace`, `key`) index, which `recordOnce` leans on.
 */
function database(opts: { objects?: unknown[]; organizations?: string[] | null } = {}) {
  const tables = new Map<string, Row[]>();
  const table = (name: string) => {
    let rows = tables.get(name);
    if (!rows) tables.set(name, (rows = []));
    return rows;
  };
  // Field equality, and the `$or` the settings cascade reads with; any other combinator is refused.
  const matches = (row: Row, where: Record<string, unknown> = {}): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === '$or') return (v as Array<Record<string, unknown>>).some((branch) => matches(row, branch));
      if (k.startsWith('$')) throw new Error(`test store: where combinator '${k}' is not implemented`);
      return (row[k] ?? null) === (v ?? null);
    });
  const objects: unknown[] = opts.objects ?? [];
  const organizations = opts.organizations === undefined ? [ORG] : opts.organizations;
  if (organizations) for (const id of organizations) table('sys_organization').push({ id });
  let seq = 0;
  const hooks: Hook[] = [];
  const engine: HomeCurrencyRecordEngine & SettingsEngine = {
    async find(object: string, query: any = {}) {
      await Promise.resolve();
      const rows = table(object).filter((r) => matches(r, query.where));
      return (typeof query.limit === 'number' ? rows.slice(0, query.limit) : rows).map((r) => ({ ...r }));
    },
    async insert(object: string, data: any) {
      await Promise.resolve();
      if (object === 'sys_platform_setting'
        && table(object).some((r) => r.namespace === data.namespace && r.key === data.key)) {
        throw new Error('UNIQUE constraint failed: sys_platform_setting.namespace, sys_platform_setting.key');
      }
      const row = { id: `row_${++seq}`, ...data };
      table(object).push(row);
      return { ...row };
    },
    async update(object: string, opts: any) {
      // The settings adapter's contract: a `where`-scoped update (`multi: true`),
      // judged by the same predicate the real engine applies.
      assertEngineUpdateDispatch(opts.data, { where: opts.where, multi: true });
      await Promise.resolve();
      for (const r of table(object)) if (matches(r, opts.where)) Object.assign(r, opts.data);
      return {};
    },
    async delete(object: string, options: any = {}) {
      // A by-id delete, the only shape the record sends, judged by the real
      // engine's own predicate.
      const dispatch = assertEngineDeleteDispatch(options);
      expect(dispatch.kind).toBe('by-id');
      await Promise.resolve();
      const rows = table(object);
      const at = rows.findIndex((r) => dispatch.kind === 'by-id' && r.id === dispatch.id);
      if (at >= 0) rows.splice(at, 1);
      return at >= 0;
    },
    async count(object: string, query: any = {}) {
      return table(object).filter((r) => matches(r, query.where)).length;
    },
    async aggregate(object: string, query: any = {}) {
      // The one shape the record sends: a count grouped by one field.
      expect(query.groupBy).toHaveLength(1);
      const by = query.groupBy[0] as string;
      const groups = new Map<unknown, number>();
      for (const r of table(object).filter((row) => matches(row, query.where))) {
        groups.set(r[by] ?? null, (groups.get(r[by] ?? null) ?? 0) + 1);
      }
      return [...groups].map(([key, n]) => ({ [by]: key, rates: n }));
    },
    registry: {
      getAllObjects: () => objects,
      getObject: (name: string) => {
        if (name === EXCHANGE_RATE_OBJECT) return { name };
        if (name === 'sys_organization') return organizations ? { name } : undefined;
        return objects.find((o: any) => o.name === name);
      },
    },
    registerHook(event, handler, options) {
      hooks.push({ event, handler, object: options?.object, packageId: options?.packageId });
    },
    unregisterHooksByPackage(packageId: string) {
      let removed = 0;
      for (let i = hooks.length - 1; i >= 0; i--) {
        if (hooks[i]!.packageId === packageId) {
          hooks.splice(i, 1);
          removed++;
        }
      }
      return removed;
    },
  };
  const calls: string[] = [];
  for (const verb of ['find', 'insert', 'update', 'delete', 'count', 'aggregate'] as const) {
    const real = (engine as any)[verb].bind(engine);
    (engine as any)[verb] = (object: string, ...rest: unknown[]) => {
      calls.push(`${verb} ${object}`);
      return real(object, ...rest);
    };
  }
  const addRate = (organizationId: string | null, currency = 'EUR') =>
    table(EXCHANGE_RATE_OBJECT).push({ id: `rate_${++seq}`, organization_id: organizationId, currency, rate: 0.9 });
  const recordOf = (organizationId: string | null) =>
    table('sys_platform_setting').find(
      (r) => r.namespace === HOME_CURRENCY_RECORD_NAMESPACE && r.key === homeCurrencyRecordKey(organizationId),
    )?.value;
  return { engine, table, objects, hooks, calls, addRate, recordOf };
}

/** One boot of the settings service over `db`, with the environment it reads. */
function boot(db: ReturnType<typeof database>, env: Record<string, string> = {}) {
  const svc = new SettingsService({ engine: db.engine, env });
  svc.registerManifest(localizationSettingsManifest);
  return svc;
}

/** Run the hooks bound for `event` the way the engine dispatches them. */
async function fire(db: ReturnType<typeof database>, event: string, ctx: Row) {
  for (const h of [...db.hooks]) {
    const scoped = h.object === undefined || [h.object].flat().includes(ctx.object as string);
    if (h.event === event && scoped) await h.handler(ctx);
  }
}

async function refusalOf(p: Promise<unknown>): Promise<HomeCurrencyChangedError> {
  const err = await p.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(HomeCurrencyChangedError);
  return err as HomeCurrencyChangedError;
}

describe('home currency record — the boot check', () => {
  it('records the pin at the first boot of a used database, and boots', async () => {
    const db = database({ objects: [INVOICE] });
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    expect(db.recordOf(ORG)).toBe('USD');
  });

  it('a changed pin is refused, naming the recorded currency and the way back', async () => {
    const db = database({ objects: [INVOICE] });
    db.addRate(ORG);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);

    const err = await refusalOf(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine));
    expect(err.mismatches).toEqual([{ organizationId: ORG, recorded: 'USD', inForce: 'EUR', source: 'env' }]);
    expect(err.message).toContain('OS_LOCALIZATION_CURRENCY=USD');
    // Refusing changes nothing: the record still names the converted currency.
    expect(db.recordOf(ORG)).toBe('USD');
  });

  it('changing the pin back boots', async () => {
    const db = database({ objects: [INVOICE] });
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    await refusalOf(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine));
    await expect(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine)).resolves.toBeUndefined();
  });

  it('a removed pin that leaves no currency in force is refused', async () => {
    const db = database({ objects: [INVOICE] });
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    const err = await refusalOf(enforceHomeCurrencyAtBoot(boot(db), db.engine));
    expect(err.mismatches).toEqual([{ organizationId: ORG, recorded: 'USD', inForce: null, source: expect.any(String) }]);
  });

  it('a removed pin that falls back to a different stored value is refused', async () => {
    const db = database({ objects: [INVOICE] });
    const pinned = boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    await enforceHomeCurrencyAtBoot(pinned, db.engine);
    // A value stored beneath the pin: the pin answered every read until it was removed.
    await boot(db).set('localization', 'currency', 'EUR', { tenantId: ORG });
    const err = await refusalOf(enforceHomeCurrencyAtBoot(boot(db), db.engine));
    expect(err.mismatches).toMatchObject([{ organizationId: ORG, recorded: 'USD', inForce: 'EUR' }]);
  });

  it('a pin added over a different stored value is refused', async () => {
    const db = database({ objects: [INVOICE] });
    await boot(db).set('localization', 'currency', 'EUR', { tenantId: ORG });
    await enforceHomeCurrencyAtBoot(boot(db), db.engine);
    expect(db.recordOf(ORG)).toBe('EUR');
    const err = await refusalOf(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine));
    expect(err.mismatches).toEqual([{ organizationId: ORG, recorded: 'EUR', inForce: 'USD', source: 'env' }]);
  });

  it('CONTROL: an unchanged pin on a used database boots, again and again', async () => {
    const db = database({ objects: [INVOICE] });
    db.addRate(ORG);
    for (let i = 0; i < 3; i++) {
      await expect(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine)).resolves.toBeUndefined();
    }
    expect(db.table('sys_platform_setting')).toHaveLength(1);
  });

  it('CONTROL: a fresh database is unaffected — any pin boots, and nothing is recorded', async () => {
    const db = database({ objects: [NOTE] });
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine);
    await enforceHomeCurrencyAtBoot(boot(db), db.engine);
    expect(db.recordOf(ORG)).toBeUndefined();
  });

  it('a database in use with nothing recorded (the first boot after upgrade) records what is in force, and boots', async () => {
    const db = database({ objects: [NOTE] });
    db.addRate(ORG);
    db.addRate(ORG, 'JPY');
    const lines: string[] = [];
    const logger = { warn: (m: string) => lines.push(m), info: (m: string) => lines.push(m) };
    await expect(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'GBP' }), db.engine, { logger })).resolves.toBeUndefined();
    expect(db.recordOf(ORG)).toBe('GBP');
    // The boot names what it recorded, and for whom.
    expect(lines).toEqual([expect.stringContaining(`recorded the home currency (GBP) of organization ${ORG}`)]);
    lines.splice(0);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'GBP' }), db.engine, { logger });
    expect(lines).toEqual([]);
  });

  it('a boot never drops a record: one that sees the currency unused still refuses another pin', async () => {
    const db = database({ objects: [INVOICE] });
    db.addRate(ORG);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    // The same database booted without the package that declares the home
    // amount, and with no rate: its tables still hold the converted amounts.
    db.objects.splice(0);
    db.table(EXCHANGE_RATE_OBJECT).splice(0);
    const err = await refusalOf(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine));
    expect(err.mismatches).toEqual([{ organizationId: ORG, recorded: 'USD', inForce: 'EUR', source: 'env' }]);
    expect(db.recordOf(ORG)).toBe('USD');
    // Back with the package, the record still names the converted currency.
    db.objects.push(INVOICE);
    await refusalOf(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine));
    await expect(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine)).resolves.toBeUndefined();
  });

  it('judges each organization on its own, and lists every one refused', async () => {
    const db = database({ objects: [NOTE], organizations: [ORG, OTHER_ORG] });
    db.addRate(ORG);
    await boot(db).set('localization', 'currency', 'USD', { tenantId: ORG });
    await boot(db).set('localization', 'currency', 'JPY', { tenantId: OTHER_ORG });
    await enforceHomeCurrencyAtBoot(boot(db), db.engine);
    expect(db.recordOf(ORG)).toBe('USD');
    // OTHER_ORG has no rate row: unused, nothing recorded.
    expect(db.recordOf(OTHER_ORG)).toBeUndefined();
    const mismatches = await judgeHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'JPY' }), db.engine);
    expect(mismatches).toEqual([{ organizationId: ORG, recorded: 'USD', inForce: 'JPY', source: 'env' }]);
  });

  it('a composition with no organization object judges the deployment', async () => {
    const db = database({ objects: [INVOICE], organizations: null });
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    expect(db.recordOf(null)).toBe('USD');
    const err = await refusalOf(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine));
    expect(err.mismatches).toEqual([{ organizationId: null, recorded: 'USD', inForce: 'EUR', source: 'env' }]);
  });
});

/**
 * Make every read and write of `absent` fail the way SQLite refuses a table a
 * DDL-deferring boot never created; `refusal` swaps in another failure.
 */
function withoutTable(db: ReturnType<typeof database>, absent: string, refusal?: Error) {
  const refuse = (object: string) => {
    if (object === absent) throw refusal ?? new Error(`SQLITE_ERROR: no such table: ${absent}`);
  };
  for (const verb of ['find', 'insert', 'count'] as const) {
    const real = (db.engine as any)[verb].bind(db.engine);
    (db.engine as any)[verb] = async (object: string, ...rest: unknown[]) => {
      refuse(object);
      return real(object, ...rest);
    };
  }
}

describe('home currency record — a boot that repairs nothing (write: false)', () => {
  const NO_WRITE = { write: false } as const;

  it('a used database with nothing recorded boots, and nothing is written', async () => {
    const db = database({ objects: [INVOICE] });
    db.addRate(ORG);
    await expect(
      enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine, NO_WRITE),
    ).resolves.toBeUndefined();
    expect(db.table('sys_platform_setting')).toHaveLength(0);
  });

  it('a changed pin is still refused against the record that exists, and the record is untouched', async () => {
    const db = database({ objects: [INVOICE] });
    db.addRate(ORG);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    const before = db.table('sys_platform_setting').map((r) => ({ ...r }));

    const err = await refusalOf(
      enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine, NO_WRITE),
    );
    expect(err.mismatches).toEqual([{ organizationId: ORG, recorded: 'USD', inForce: 'EUR', source: 'env' }]);
    const removed = await refusalOf(enforceHomeCurrencyAtBoot(boot(db), db.engine, NO_WRITE));
    expect(removed.mismatches).toMatchObject([{ organizationId: ORG, recorded: 'USD', inForce: null }]);
    expect(db.table('sys_platform_setting')).toEqual(before);
  });

  it('CONTROL: the recorded pin boots', async () => {
    const db = database({ objects: [INVOICE] });
    db.addRate(ORG);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    await expect(
      enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine, NO_WRITE),
    ).resolves.toBeUndefined();
  });

  it('an unused currency keeps its record, and another pin is still refused', async () => {
    const db = database({ objects: [NOTE] });
    db.addRate(ORG);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    db.table(EXCHANGE_RATE_OBJECT).splice(0);
    await refusalOf(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine, NO_WRITE));
    expect(db.recordOf(ORG)).toBe('USD');
  });
});

describe('home currency record — a boot over tables not created yet', () => {
  it('no sys_platform_setting table: nothing is recorded, so the boot goes ahead', async () => {
    const db = database({ objects: [INVOICE] });
    withoutTable(db, 'sys_platform_setting');
    await expect(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine)).resolves.toBeUndefined();
    await expect(enforceHomeCurrencyAtBoot(boot(db), db.engine)).resolves.toBeUndefined();
  });

  it('no sys_organization table: no organization is judged', async () => {
    const db = database({ objects: [INVOICE] });
    withoutTable(db, 'sys_organization');
    await expect(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine)).resolves.toBeUndefined();
    expect(db.recordOf(ORG)).toBeUndefined();
  });

  it('no sys_exchange_rate table: no rate is counted, and a recorded currency is still held', async () => {
    const db = database({ objects: [INVOICE] });
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    withoutTable(db, EXCHANGE_RATE_OBJECT);
    const err = await refusalOf(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine));
    expect(err.mismatches).toMatchObject([{ organizationId: ORG, recorded: 'USD', inForce: 'EUR' }]);
  });

  it('another table\'s absence, or any other refusal, still stops the boot', async () => {
    const other = database({ objects: [INVOICE] });
    withoutTable(other, 'sys_platform_setting', new Error('SQLITE_ERROR: no such table: sys_somewhere_else'));
    await expect(enforceHomeCurrencyAtBoot(boot(other, { OS_LOCALIZATION_CURRENCY: 'USD' }), other.engine))
      .rejects.toThrow(/sys_somewhere_else/);
    const broken = database({ objects: [INVOICE] });
    withoutTable(broken, 'sys_platform_setting', new Error('SQLITE_BUSY: database is locked'));
    await expect(enforceHomeCurrencyAtBoot(boot(broken, { OS_LOCALIZATION_CURRENCY: 'USD' }), broken.engine))
      .rejects.toThrow(/SQLITE_BUSY/);
  });
});

describe('home currency record — first use at runtime', () => {

  it('the first exchange rate row records the currency in force, so a later pin change is refused', async () => {
    const db = database({ objects: [NOTE] });
    const svc = boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    await enforceHomeCurrencyAtBoot(svc, db.engine);
    expect(bindHomeCurrencyRecordHooks(db.engine, svc)).toBe(true);
    expect(db.recordOf(ORG)).toBeUndefined();

    db.addRate(ORG);
    await fire(db, 'afterInsert', { object: EXCHANGE_RATE_OBJECT, result: { organization_id: ORG } });
    expect(db.recordOf(ORG)).toBe('USD');
    await refusalOf(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine));
  });

  it('a row of an object declaring a home amount records it; any other row does not', async () => {
    const db = database({ objects: [NOTE] });
    const svc = boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    bindHomeCurrencyRecordHooks(db.engine, svc);
    await fire(db, 'afterInsert', { object: 'note', result: { organization_id: ORG } });
    expect(db.recordOf(ORG)).toBeUndefined();
    db.objects.push(INVOICE);
    await fire(db, 'afterInsert', { object: 'invoice', result: { organization_id: ORG } });
    expect(db.recordOf(ORG)).toBe('USD');
  });

  it('deleting the last exchange rate row drops the record (the lock lifts)', async () => {
    const db = database({ objects: [NOTE] });
    const svc = boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    bindHomeCurrencyRecordHooks(db.engine, svc);
    db.addRate(ORG);
    db.addRate(ORG, 'JPY');
    await fire(db, 'afterInsert', { object: EXCHANGE_RATE_OBJECT, result: { organization_id: ORG } });
    const first = db.table(EXCHANGE_RATE_OBJECT).splice(0, 1)[0];
    await fire(db, 'afterDelete', { object: EXCHANGE_RATE_OBJECT, previous: first });
    expect(db.recordOf(ORG)).toBe('USD');
    const last = db.table(EXCHANGE_RATE_OBJECT).splice(0, 1)[0];
    await fire(db, 'afterDelete', { object: EXCHANGE_RATE_OBJECT, previous: last });
    expect(db.recordOf(ORG)).toBeUndefined();
  });

  it('with no currency in force, nothing is recorded', async () => {
    const db = database({ objects: [NOTE] });
    bindHomeCurrencyRecordHooks(db.engine, boot(db));
    db.addRate(ORG);
    await fire(db, 'afterInsert', { object: EXCHANGE_RATE_OBJECT, result: { organization_id: ORG } });
    expect(db.recordOf(ORG)).toBeUndefined();
  });
});

describe('home currency record — rows that belong to no organization', () => {
  it('a registered organization object with no rows still judges the amounts seeded with no organization', async () => {
    const db = database({ objects: [INVOICE], organizations: [] });
    db.table('invoice').push({ id: 'inv_1', organization_id: null, amount: 10 });
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    expect(db.recordOf(null)).toBe('USD');
    const err = await refusalOf(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine));
    expect(err.mismatches).toEqual([{ organizationId: null, recorded: 'USD', inForce: 'EUR', source: 'env' }]);
    expect(err.message).toContain('The rows of no organization: amounts converted into USD');
  });

  it('a rate row with no organization is a use of its own, beside the organizations\'', async () => {
    const db = database({ objects: [NOTE], organizations: [ORG] });
    db.addRate(null);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    expect(db.recordOf(null)).toBe('USD');
    expect(db.recordOf(ORG)).toBeUndefined();
  });

  it('CONTROL: with no row of no organization, the deployment is not recorded', async () => {
    const db = database({ objects: [INVOICE], organizations: [ORG] });
    db.table('invoice').push({ id: 'inv_1', organization_id: ORG, amount: 10 });
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    expect(db.recordOf(ORG)).toBe('USD');
    expect(db.recordOf(null)).toBeUndefined();
  });

  it('the first-use hook files a row that names no organization under the deployment, which the boot judges', async () => {
    const db = database({ objects: [INVOICE], organizations: [] });
    const svc = boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    bindHomeCurrencyRecordHooks(db.engine, svc);
    await fire(db, 'afterInsert', { object: 'invoice', result: { id: 'inv_1', organization_id: null } });
    expect(db.recordOf(null)).toBe('USD');
    await refusalOf(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine));
  });
});

describe('home currency record — a host without the localization setting', () => {
  it('is not judged, whatever is recorded and pinned', async () => {
    const db = database({ objects: [INVOICE] });
    db.addRate(ORG);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    const bare = new SettingsService({ engine: db.engine, env: { OS_LOCALIZATION_CURRENCY: 'EUR' } });
    await expect(enforceHomeCurrencyAtBoot(bare, db.engine)).resolves.toBeUndefined();
  });
});

describe('home currency record — the lift at a change in Settings', () => {
  it('a change the settings door admits, with nothing using the currency, drops the record it ends', async () => {
    const db = database({ objects: [NOTE] });
    await boot(db).set('localization', 'currency', 'USD', { tenantId: ORG });
    db.addRate(ORG);
    await enforceHomeCurrencyAtBoot(boot(db), db.engine);
    expect(db.recordOf(ORG)).toBe('USD');
    db.table(EXCHANGE_RATE_OBJECT).splice(0);

    const svc = boot(db);
    const homeCurrency = new HomeCurrencyBoot({ host: svc, env: {}, write: true });
    registerLocalizationCurrencyLock(svc, db.engine, undefined, { onChangeAdmitted: homeCurrency.noteAdmitted });
    homeCurrency.arm(db.engine);
    homeCurrency.bind(true);
    await svc.set('localization', 'currency', 'EUR', { tenantId: ORG });
    await expect.poll(() => db.recordOf(ORG)).toBeUndefined();
    // The next boot runs under the new currency.
    await expect(enforceHomeCurrencyAtBoot(boot(db), db.engine)).resolves.toBeUndefined();
    homeCurrency.dispose();
  });

  it('a record whose currency is still used is kept', async () => {
    const db = database({ objects: [INVOICE] });
    await boot(db).set('localization', 'currency', 'USD', { tenantId: ORG });
    await enforceHomeCurrencyAtBoot(boot(db), db.engine);
    // A value moved beneath the record by a path the lock does not judge.
    for (const r of db.table('sys_setting')) if (r.key === 'currency') r.value = 'EUR';
    await liftChangedHomeCurrencies(boot(db), db.engine);
    expect(db.recordOf(ORG)).toBe('USD');
  });

  it('the way back is worded by where the value in force comes from', async () => {
    const db = database({ objects: [INVOICE] });
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    const pinned = await refusalOf(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine));
    expect(pinned.message).toContain('Fix: set OS_LOCALIZATION_CURRENCY=USD (or remove it, if the saved setting is USD)');
    await boot(db).set('localization', 'currency', 'EUR', { tenantId: ORG });
    const saved = await refusalOf(enforceHomeCurrencyAtBoot(boot(db), db.engine));
    expect(saved.message).toContain('EUR is in force now (the saved setting)');
    expect(saved.message).toContain('Fix: set OS_LOCALIZATION_CURRENCY=USD, which pins USD for every organization, and restart.');
  });
});

describe('home currency record — the cost of a boot', () => {
  it('a pinned boot over many recorded organizations reads a fixed number of times, and writes nothing', async () => {
    const organizations = Array.from({ length: 1000 }, (_, i) => `org_${i}`);
    const db = database({ objects: [INVOICE], organizations });
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    expect(db.table('sys_platform_setting')).toHaveLength(1000);
    db.calls.splice(0);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    // The records, the organization ids, and the rows of no organization
    // (one count of the rates, one per declaring object): nothing per organization.
    expect(db.calls).toEqual([
      'find sys_platform_setting',
      'find sys_organization',
      'count sys_exchange_rate',
      'count invoice',
    ]);
  });
});

describe('home currency record — the hooks a boot leaves on the engine', () => {
  it('once the boot is judged: the guard is gone, no update hook is bound, and teardown takes the rest', async () => {
    const db = database({ objects: [INVOICE] });
    const env = { OS_LOCALIZATION_CURRENCY: 'USD' };
    const homeCurrency = new HomeCurrencyBoot({ host: boot(db, env), env, write: true });
    homeCurrency.arm(db.engine);
    const scopes = () => db.hooks.map((h) => (h.object === undefined ? h.event : `${h.event} ${[h.object].flat().join(',')}`)).sort();
    expect(scopes()).toEqual(['beforeInsert', 'beforeUpdate']);
    homeCurrency.bind(true);
    await homeCurrency.judgeAtBoot();
    expect(scopes()).toEqual(['afterDelete sys_exchange_rate', 'afterInsert']);
    homeCurrency.dispose();
    expect(db.hooks).toEqual([]);
  });
});

describe('home currency record — the lift reads only what the change names', () => {
  /** A database with `n` organizations recorded under USD, each holding its own saved USD. */
  async function recordedOrganizations(n: number) {
    const organizations = Array.from({ length: n }, (_, i) => `org_${i}`);
    const db = database({ objects: [NOTE], organizations });
    for (const id of organizations) await boot(db).set('localization', 'currency', 'USD', { tenantId: id });
    for (const id of organizations) db.addRate(id);
    await enforceHomeCurrencyAtBoot(boot(db), db.engine);
    db.table(EXCHANGE_RATE_OBJECT).splice(0);
    const svc = boot(db);
    const homeCurrency = new HomeCurrencyBoot({ host: svc, env: {}, write: true });
    registerLocalizationCurrencyLock(svc, db.engine, undefined, { onChangeAdmitted: homeCurrency.noteAdmitted });
    homeCurrency.arm(db.engine);
    homeCurrency.bind(true);
    // What the lift reads: the record table by key or whole, and the value in force per organization.
    const reads: string[] = [];
    const find = db.engine.find.bind(db.engine);
    db.engine.find = (async (object: string, query: any = {}) => {
      if (object === 'sys_platform_setting' && query.where?.namespace === HOME_CURRENCY_RECORD_NAMESPACE) {
        reads.push(query.where.key === undefined ? 'every record' : `record ${query.where.key}`);
      }
      return find(object, query);
    }) as typeof db.engine.find;
    const get = svc.get.bind(svc);
    svc.get = (async (namespace: string, key: string, ctx?: { tenantId?: string }) => {
      if (namespace === 'localization' && key === 'currency' && ctx?.tenantId) reads.push(`in force ${ctx.tenantId}`);
      return get(namespace, key, ctx);
    }) as typeof svc.get;
    return { db, svc, homeCurrency, reads };
  }

  it('a change admitted for one organization reads its record and the deployment\'s, not every organization\'s', async () => {
    const { db, svc, homeCurrency, reads } = await recordedOrganizations(20);
    reads.splice(0);
    await svc.set('localization', 'currency', 'EUR', { tenantId: 'org_7' });
    await expect.poll(() => db.recordOf('org_7')).toBeUndefined();
    expect(reads.filter((r) => r.startsWith('record') || r === 'every record')).toEqual([
      'record organization:org_7',
      'record deployment',
    ]);
    expect(reads.filter((r) => r.startsWith('in force') && r !== 'in force org_7')).toEqual([]);
    expect(db.recordOf('org_8')).toBe('USD');
    homeCurrency.dispose();
  });

  it('a change the lock admitted for nobody (a first value) reads no record at all', async () => {
    const { db, svc, homeCurrency, reads } = await recordedOrganizations(5);
    db.table('sys_organization').push({ id: 'org_new' });
    reads.splice(0);
    await svc.set('localization', 'currency', 'EUR', { tenantId: 'org_new' });
    await new Promise((r) => setTimeout(r, 0));
    expect(reads.filter((r) => r.startsWith('record') || r === 'every record')).toEqual([]);
    homeCurrency.dispose();
  });
});

describe('home currency record — the rows of no organization, judged as a reader that names none', () => {
  it('a second organization changes what they are read in, and the refusal says so instead of naming a pin', async () => {
    const db = database({ objects: [INVOICE], organizations: [ORG] });
    db.table('invoice').push({ id: 'inv_1', organization_id: null, amount: 10 });
    await boot(db).set('localization', 'currency', 'EUR', { tenantId: ORG });
    await enforceHomeCurrencyAtBoot(boot(db), db.engine);
    expect(db.recordOf(null)).toBe('EUR');
    db.table('sys_organization').push({ id: OTHER_ORG });
    await boot(db).set('localization', 'currency', 'EUR', { tenantId: OTHER_ORG });
    const err = await refusalOf(enforceHomeCurrencyAtBoot(boot(db), db.engine));
    expect(err.mismatches).toMatchObject([{ organizationId: null, recorded: 'EUR', inForce: null }]);
    expect(err.message).toContain('The rows of no organization: amounts converted into EUR; no home currency is in force now (read with no organization).');
    expect(err.message).toContain('the only organization\'s while the deployment has exactly one, the deployment-wide value once it has several');
    expect(err.message).not.toContain('the pin that was in force');
  });
});

describe('home currency record — a declared object whose table is not there yet', () => {
  it('holds no row of no organization, so the boot goes ahead', async () => {
    const db = database({ objects: [INVOICE], organizations: [] });
    withoutTable(db, 'invoice');
    await expect(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine)).resolves.toBeUndefined();
    expect(db.recordOf(null)).toBeUndefined();
  });
});

describe('home currency record — a rate written while the last one is deleted', () => {
  it('keeps the currency recorded', async () => {
    const db = database({ objects: [NOTE] });
    const svc = boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' });
    bindHomeCurrencyRecordHooks(db.engine, svc);
    db.addRate(ORG);
    await fire(db, 'afterInsert', { object: EXCHANGE_RATE_OBJECT, result: { organization_id: ORG } });
    expect(db.recordOf(ORG)).toBe('USD');
    // The record's delete is where a second writer lands its first rate:
    // that rate's own hook runs while the record is still there.
    const remove = db.engine.delete!.bind(db.engine);
    let raced = false;
    db.engine.delete = (async (object: string, options?: any) => {
      if (object === 'sys_platform_setting' && !raced) {
        raced = true;
        db.addRate(ORG, 'GBP');
        await fire(db, 'afterInsert', { object: EXCHANGE_RATE_OBJECT, result: { organization_id: ORG } });
      }
      return remove(object, options);
    }) as typeof db.engine.delete;
    const last = db.table(EXCHANGE_RATE_OBJECT).splice(0, 1)[0];
    await fire(db, 'afterDelete', { object: EXCHANGE_RATE_OBJECT, previous: last });
    expect(raced).toBe(true);
    expect(db.table(EXCHANGE_RATE_OBJECT)).toHaveLength(1);
    expect(db.recordOf(ORG)).toBe('USD');
  });
});

describe('home currency record — a record dropped anywhere is recorded again at the next first use', () => {
  it('dropped through the Settings door: the next first use in this process records the new currency', async () => {
    const db = database({ objects: [] });
    await boot(db).set('localization', 'currency', 'USD', { tenantId: ORG });
    const svc = boot(db);
    const homeCurrency = new HomeCurrencyBoot({ host: svc, env: {}, write: true });
    registerLocalizationCurrencyLock(svc, db.engine, undefined, { onChangeAdmitted: homeCurrency.noteAdmitted });
    homeCurrency.arm(db.engine);
    homeCurrency.bind(true);
    await homeCurrency.judgeAtBoot();
    // First use: a row of an object that declares a home amount.
    db.objects.push(INVOICE);
    await fire(db, 'afterInsert', { object: 'invoice', result: { organization_id: ORG } });
    await fire(db, 'afterInsert', { object: 'invoice', result: { organization_id: ORG } });
    expect(db.recordOf(ORG)).toBe('USD');
    // The object no longer declares one, so nothing uses the currency, and
    // Settings changes it: the lift drops the record.
    db.objects.splice(0);
    await svc.set('localization', 'currency', 'EUR', { tenantId: ORG });
    await expect.poll(() => db.recordOf(ORG)).toBeUndefined();
    db.addRate(ORG);
    await fire(db, 'afterInsert', { object: EXCHANGE_RATE_OBJECT, result: { organization_id: ORG } });
    expect(db.recordOf(ORG)).toBe('EUR');
    homeCurrency.dispose();
  });

  it('dropped by another replica over the same store: the next first use here records again', async () => {
    const db = database({ objects: [NOTE] });
    const env = { OS_LOCALIZATION_CURRENCY: 'USD' };
    bindHomeCurrencyRecordHooks(db.engine, boot(db, env));
    // The other replica: the same tables, its own hook registry.
    const peerHooks: Hook[] = [];
    const peer = {
      ...db.engine,
      registerHook: (event: string, handler: Hook['handler'], options?: { object?: string; packageId?: string }) => {
        peerHooks.push({ event, handler, object: options?.object, packageId: options?.packageId });
      },
      unregisterHooksByPackage: () => 0,
    } as typeof db.engine;
    bindHomeCurrencyRecordHooks(peer, boot(db, env));

    db.addRate(ORG);
    await fire(db, 'afterInsert', { object: EXCHANGE_RATE_OBJECT, result: { organization_id: ORG } });
    await fire(db, 'afterInsert', { object: EXCHANGE_RATE_OBJECT, result: { organization_id: ORG } });
    expect(db.recordOf(ORG)).toBe('USD');
    // The peer deletes the last rate, and its hook drops the record.
    const last = db.table(EXCHANGE_RATE_OBJECT).splice(0, 1)[0];
    for (const h of peerHooks.filter((x) => x.event === 'afterDelete')) {
      await h.handler({ object: EXCHANGE_RATE_OBJECT, previous: last });
    }
    expect(db.recordOf(ORG)).toBeUndefined();
    db.addRate(ORG);
    await fire(db, 'afterInsert', { object: EXCHANGE_RATE_OBJECT, result: { organization_id: ORG } });
    expect(db.recordOf(ORG)).toBe('USD');
  });

  it('CONTROL: a record that stays is read, not written again, at each later use', async () => {
    const db = database({ objects: [NOTE] });
    bindHomeCurrencyRecordHooks(db.engine, boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }));
    db.addRate(ORG);
    await fire(db, 'afterInsert', { object: EXCHANGE_RATE_OBJECT, result: { organization_id: ORG } });
    db.calls.splice(0);
    for (let i = 0; i < 3; i++) {
      await fire(db, 'afterInsert', { object: EXCHANGE_RATE_OBJECT, result: { organization_id: ORG } });
    }
    expect(db.calls.filter((c) => c.startsWith('insert'))).toEqual([]);
    expect(db.table('sys_platform_setting')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// The plugin itself, over the real `ObjectQL` on a driver of plain Maps (the
// shape `settings-prebind-read-warning.test.ts` uses): when the boot judges,
// and that a writer is held until it has.
// ---------------------------------------------------------------------------

function mapDriver() {
  const store = new Map<string, Map<string, Row>>();
  let nextId = 0;
  const rowsOf = (object: string) => {
    let rows = store.get(object);
    if (!rows) store.set(object, (rows = new Map()));
    return rows;
  };
  const matches = (row: Row, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    return Object.entries(where).every(([k, v]) => {
      if (k === '$or') return (v as any[]).some((b) => matches(row, b));
      if (k === '$and') return (v as any[]).every((b) => matches(row, b));
      if (k.startsWith('$')) throw new Error(`map driver: unsupported operator ${k}`);
      return (row[k] ?? null) === (v ?? null);
    });
  };
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {} as any,
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; },
    async find(o: string, ast: any) {
      const rows = [...rowsOf(o).values()].filter((r) => matches(r, ast?.where));
      const page = typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
      return page.map((r) => ({ ...r }));
    },
    async findOne(o: string, ast: any) {
      for (const r of rowsOf(o).values()) if (matches(r, ast?.where)) return { ...r };
      return null;
    },
    async create(o: string, data: Row) {
      const id = (data.id as string) ?? `row_${++nextId}`;
      const row = { ...data, id };
      rowsOf(o).set(id, row);
      return { ...row };
    },
    async update(o: string, id: string, data: Row) {
      const cur = rowsOf(o).get(id);
      if (!cur) return null;
      const next = { ...cur, ...data, id };
      rowsOf(o).set(id, next);
      return { ...next };
    },
    async upsert(o: string, data: Row) {
      const id = data.id as string | undefined;
      return id && rowsOf(o).has(id) ? this.update(o, id, data) : this.create(o, data);
    },
    async delete(o: string, id: string) { return rowsOf(o).delete(id); },
    async count(o: string, ast: any) { return (await this.find(o, ast)).length; },
    async aggregate() { return []; },
    async bulkCreate(o: string, rows: Row[]) { return Promise.all(rows.map((r) => this.create(o, r))); },
    async bulkUpdate() { return []; },
    async bulkDelete() {},
    async updateMany() { return 0; },
    async deleteMany() { return 0; },
    async syncSchema() {}, async dropTable() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  // Each driver verb the engine reaches, as `verb object`.
  const calls: string[] = [];
  for (const verb of ['find', 'findOne', 'create', 'update', 'delete', 'count', 'updateMany', 'deleteMany', 'bulkUpdate'] as const) {
    const real = driver[verb].bind(driver);
    driver[verb] = (object: string, ...rest: unknown[]) => {
      calls.push(`${verb} ${object}`);
      return real(object, ...rest);
    };
  }
  return { driver, rowsOf, calls };
}

/** Publishes `objectql` from `init()`, where the real ObjectQLPlugin does. */
class EnginePlugin implements Plugin {
  name = 'com.objectstack.engine.objectql';
  version = '0.0.0';
  type = 'standard' as const;
  providesServices = ['objectql'];
  constructor(private readonly engine: ObjectQL) {}
  init = async (ctx: PluginContext) => {
    ctx.registerService('objectql', this.engine);
  };
}

/** A writer whose `start()` adds an exchange rate row: a seed that starts before the settings plugin. */
class RateWriterPlugin implements Plugin {
  name = 'com.objectstack.test.rate-writer';
  version = '0.0.0';
  type = 'standard' as const;
  outcome = 'not run';
  constructor(private readonly engine: ObjectQL) {}
  init = async () => {};
  start = async () => {
    try {
      await this.engine.insert(EXCHANGE_RATE_OBJECT, { currency: 'JPY', rate: 150, effective_date: '2026-01-01' }, { context: { isSystem: true } } as never);
      this.outcome = 'written';
    } catch (e: any) {
      this.outcome = `refused: ${e?.name}`;
    }
  };
}

/** A database with no organization object: one record of the deployment, and its rate rows. */
async function pluginDatabase(opts: { recorded?: string; rates?: number } = {}) {
  const { driver, rowsOf, calls } = mapDriver();
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  for (const o of [SysSetting, SysPlatformSetting, SysSecret, SysExchangeRate]) {
    engine.registry.registerObject(o as any, 'com.objectstack.test.home-currency');
  }
  if (opts.recorded !== undefined) {
    rowsOf('sys_platform_setting').set('rec_1', {
      id: 'rec_1', namespace: HOME_CURRENCY_RECORD_NAMESPACE, key: homeCurrencyRecordKey(null), value: opts.recorded,
      value_enc: null, encrypted: false, updated_at: new Date().toISOString(), updated_by: null,
    });
  }
  for (let i = 0; i < (opts.rates ?? 0); i++) {
    rowsOf(EXCHANGE_RATE_OBJECT).set(`rate_${i}`, { id: `rate_${i}`, currency: 'EUR', rate: 0.9, effective_date: '2025-01-01', source: 'manual' });
  }
  const recordOf = () => [...rowsOf('sys_platform_setting').values()]
    .find((r) => r.namespace === HOME_CURRENCY_RECORD_NAMESPACE && r.key === homeCurrencyRecordKey(null))?.value;
  return { engine, driver, rowsOf, recordOf, calls };
}

function settingsPlugin(env: Record<string, string>, extra: { manifests?: unknown[] } = {}) {
  return new SettingsServicePlugin({
    registerRoutes: false,
    env,
    manifests: (extra.manifests ?? [localizationSettingsManifest]) as never,
    actionHandlers: {},
  });
}

const REFUSAL = /Refusing to start: the home currency in force is not the one/;

describe('SettingsServicePlugin — when the home currency is judged', () => {
  it('a writer that starts before the settings plugin is refused under a changed pin, and the boot with it', async () => {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    const writer = new RateWriterPlugin(db.engine);
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(new EnginePlugin(db.engine));
    kernel.use(writer);
    kernel.use(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'EUR' }));
    await expect(kernel.bootstrap()).rejects.toThrow(REFUSAL);
    expect(writer.outcome).toBe('refused: HomeCurrencyChangedError');
    expect(db.rowsOf(EXCHANGE_RATE_OBJECT).size).toBe(1);
    expect(db.recordOf()).toBe('USD');
  });

  it('CONTROL: under the recorded pin the same writer writes, and the boot goes ahead', async () => {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    const writer = new RateWriterPlugin(db.engine);
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(new EnginePlugin(db.engine));
    kernel.use(writer);
    kernel.use(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'USD' }));
    await kernel.bootstrap();
    expect(writer.outcome).toBe('written');
    expect(db.rowsOf(EXCHANGE_RATE_OBJECT).size).toBe(2);
    await kernel.shutdown();
  });

  it('a kernel that withholds its boot-phase hooks is still refused, in start()', async () => {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    const kernel = new ObjectKernel({
      bootPhaseHooks: false, gracefulShutdown: false, skipSystemValidation: true, logger: { level: 'silent' },
    } as never);
    await kernel.use(new EnginePlugin(db.engine));
    await kernel.use(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'EUR' }));
    await expect(kernel.bootstrap()).rejects.toThrow(REFUSAL);
  });

  it('a removed pin is refused at kernel:bootstrapped, once the stored value can be read', async () => {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(new EnginePlugin(db.engine));
    kernel.use(settingsPlugin({}));
    await expect(kernel.bootstrap()).rejects.toThrow(REFUSAL);
  });

  it('a used database records at boot, and a first rate written at run time records too', async () => {
    const used = await pluginDatabase({ rates: 1 });
    const first = new LiteKernel({ logger: { level: 'silent' } as never });
    first.use(new EnginePlugin(used.engine));
    first.use(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'USD' }));
    await first.bootstrap();
    expect(used.recordOf()).toBe('USD');
    await first.shutdown();

    const fresh = await pluginDatabase();
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(new EnginePlugin(fresh.engine));
    kernel.use(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'USD' }));
    await kernel.bootstrap();
    expect(fresh.recordOf()).toBeUndefined();
    await fresh.engine.insert(EXCHANGE_RATE_OBJECT, { currency: 'JPY', rate: 150, effective_date: '2026-01-01' }, { context: { isSystem: true } } as never);
    await expect.poll(() => fresh.recordOf()).toBe('USD');
    await kernel.shutdown();
  });

  it('an engine that cannot be judged (no count, no aggregate) stops the boot', async () => {
    const partial = {
      async find() { return []; }, async insert(_o: string, d: unknown) { return d; },
      registry: { getAllObjects: () => [], getObject: () => undefined },
    };
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use({
      name: 'com.objectstack.engine.objectql', version: '0.0.0', type: 'standard', providesServices: ['objectql'],
      init: async (ctx: PluginContext) => ctx.registerService('objectql', partial),
    } as Plugin);
    kernel.use(settingsPlugin({}));
    await expect(kernel.bootstrap()).rejects.toThrow(/offers no find \/ count \/ aggregate/);
  });

  it('a host that replaced the built-in manifests boots, whatever is recorded and pinned', async () => {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(new EnginePlugin(db.engine));
    kernel.use(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'EUR' }, {
      manifests: [{ namespace: 'probe', version: 1, label: 'Probe', scope: 'global', specifiers: [] }],
    }));
    await kernel.bootstrap();
    await kernel.shutdown();
  });
});

/** Opens nothing: records whether `kernel:listening` was ever dispatched. */
class ListenerPlugin implements Plugin {
  name = 'com.objectstack.test.listener';
  version = '0.0.0';
  type = 'standard' as const;
  listened = false;
  init = async (ctx: PluginContext) => {
    ctx.hook('kernel:listening', async () => {
      this.listened = true;
    });
  };
}

/** Publishes `objectql` only in its own `start()`, after the settings plugin has started. */
class LateEnginePlugin implements Plugin {
  name = 'com.objectstack.test.late-engine';
  version = '0.0.0';
  type = 'standard' as const;
  constructor(private readonly engine: ObjectQL) {}
  init = async () => {};
  start = async (ctx: PluginContext) => {
    ctx.registerService('objectql', this.engine);
  };
}

describe('SettingsServicePlugin — the refusal on every kernel, and the hooks it leaves', () => {
  it('a kernel that tolerates a failed start() (rollbackOnFailure: false) still fails the boot, and never listens', async () => {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    const listener = new ListenerPlugin();
    const kernel = new ObjectKernel({
      rollbackOnFailure: false, gracefulShutdown: false, skipSystemValidation: true, logger: { level: 'silent' },
    } as never);
    await kernel.use(new EnginePlugin(db.engine));
    await kernel.use(listener);
    await kernel.use(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'EUR' }));
    await expect(kernel.bootstrap()).rejects.toThrow(REFUSAL);
    expect(listener.listened).toBe(false);
  });

  it('an engine published after the settings plugin started is judged at kernel:bootstrapped', async () => {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'EUR' }));
    kernel.use(new LateEnginePlugin(db.engine));
    await expect(kernel.bootstrap()).rejects.toThrow(REFUSAL);
  });

  it('CONTROL: the same late engine under the recorded pin boots', async () => {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'USD' }));
    kernel.use(new LateEnginePlugin(db.engine));
    await kernel.bootstrap();
    await kernel.shutdown();
  });

  it('after the boot, a predicate update of an object that uses no currency reads no row set for a hook', async () => {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    db.engine.registry.registerObject(NOTE as any, 'com.objectstack.test.home-currency');
    db.rowsOf('note').set('n1', { id: 'n1', body: 'a' });
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(new EnginePlugin(db.engine));
    kernel.use(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'USD' }));
    await kernel.bootstrap();
    db.calls.splice(0);
    await db.engine.update('note', { body: 'b' }, { where: { body: 'a' }, multi: true, context: { isSystem: true } } as never);
    expect(db.calls.filter((c) => c.endsWith(' note'))).toEqual(['updateMany note']);
    await kernel.shutdown();
  });
});

describe('SettingsServicePlugin — a boot that suppresses its start()', () => {
  it('leaves no guard on the engine: a predicate update afterwards reads no row set for a hook', async () => {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    db.engine.registry.registerObject(NOTE as any, 'com.objectstack.test.home-currency');
    db.rowsOf('note').set('n1', { id: 'n1', body: 'a' });
    // The CLI's declaration boot: the plugin composed, its `start()` replaced by a no-op.
    const settings = settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'USD' });
    const declarationsOnly = new Proxy(settings, {
      get: (target, prop, receiver) => (prop === 'start' ? async () => {} : Reflect.get(target, prop, receiver)),
    });
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(new EnginePlugin(db.engine));
    kernel.use(declarationsOnly);
    await kernel.bootstrap();
    db.calls.splice(0);
    await db.engine.update('note', { body: 'b' }, { where: { body: 'a' }, multi: true, context: { isSystem: true } } as never);
    expect(db.calls.filter((c) => c.endsWith(' note'))).toEqual(['updateMany note']);
    await kernel.shutdown();
  });
});

/** `engine` has a hook bound for `event` on `object`. */
const hooked = (engine: ObjectQL, event: string, object: string): boolean =>
  (engine as unknown as { hasHooksFor(e: string, o: string): boolean }).hasHooksFor(event, object);

/**
 * The settings plugin composed the way the CLI composes it for a schema
 * command (`composeProviderForDeclarations` and `composeForDeclarations` in
 * `packages/cli/src/utils/schema-migration-plugins.ts`): `start()` never runs,
 * and `init()` gets a context whose `hook()` registers nothing (a platform
 * provider) or declines the phases after the declarations (a host mount).
 */
function declarationsOnly<T extends object>(plugin: T, withheld: 'every-hook' | 'post-declaration'): T {
  const declining = (ctx: PluginContext): PluginContext => new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'hook') {
        return (name: string, ...rest: unknown[]) => {
          if (withheld === 'every-hook' || name === 'kernel:bootstrapped' || name === 'kernel:listening') return undefined;
          return (target.hook as (...a: unknown[]) => unknown)(name, ...rest);
        };
      }
      const value = (target as unknown as Record<string | symbol, unknown>)[prop];
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
  return new Proxy(plugin, {
    get(target, prop) {
      if (prop === 'start') return async () => {};
      const value = (target as Record<string | symbol, unknown>)[prop];
      if (prop === 'init' && typeof value === 'function') {
        return (ctx: PluginContext) => (value as (c: PluginContext) => unknown).call(target, declining(ctx));
      }
      return typeof value === 'function' && prop !== 'constructor' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

const insertRate = (engine: ObjectQL) =>
  engine.insert(EXCHANGE_RATE_OBJECT, { currency: 'JPY', rate: 150, effective_date: '2026-01-01' }, { context: { isSystem: true } } as never);

describe.each(['every-hook', 'post-declaration'] as const)('SettingsServicePlugin — the CLI declaration boot (%s withheld)', (withheld) => {
  async function declarationBoot(env: Record<string, string>) {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    db.engine.registry.registerObject(NOTE as any, 'com.objectstack.test.home-currency');
    db.rowsOf('note').set('n1', { id: 'n1', body: 'a' });
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(new EnginePlugin(db.engine));
    kernel.use(declarationsOnly(settingsPlugin(env), withheld));
    await kernel.bootstrap();
    return { db, kernel };
  }
  const updateNote = (engine: ObjectQL, body: string) =>
    engine.update('note', { body }, { where: {}, multi: true, context: { isSystem: true } } as never);

  it('pinned: the first write has the pin judged, and on a clean verdict the guard leaves the engine', async () => {
    const { db, kernel } = await declarationBoot({ OS_LOCALIZATION_CURRENCY: 'USD' });
    expect(hooked(db.engine, 'beforeUpdate', 'note')).toBe(true);
    await updateNote(db.engine, 'b');
    await expect.poll(() => hooked(db.engine, 'beforeUpdate', 'note')).toBe(false);
    db.calls.splice(0);
    await updateNote(db.engine, 'c');
    expect(db.calls.filter((c) => c.endsWith(' note'))).toEqual(['updateMany note']);
    await insertRate(db.engine);
    expect(db.rowsOf(EXCHANGE_RATE_OBJECT).size).toBe(2);
    await kernel.shutdown();
  });

  it('pinned to another currency: a rate write is refused, and still refused once the guard has judged', async () => {
    const { db, kernel } = await declarationBoot({ OS_LOCALIZATION_CURRENCY: 'EUR' });
    await updateNote(db.engine, 'b');
    await expect(insertRate(db.engine)).rejects.toThrow(REFUSAL);
    await expect(insertRate(db.engine)).rejects.toThrow(REFUSAL);
    expect(hooked(db.engine, 'beforeInsert', EXCHANGE_RATE_OBJECT)).toBe(true);
    expect(db.rowsOf(EXCHANGE_RATE_OBJECT).size).toBe(1);
    await kernel.shutdown();
  });

  it('unpinned: no guard is armed, since nothing converts before the settings engine binds', async () => {
    const { db, kernel } = await declarationBoot({});
    expect(hooked(db.engine, 'beforeUpdate', 'note')).toBe(false);
    db.calls.splice(0);
    await updateNote(db.engine, 'b');
    expect(db.calls.filter((c) => c.endsWith(' note'))).toEqual(['updateMany note']);
    await kernel.shutdown();
  });
});

describe('SettingsServicePlugin — a boot that suppresses start() and still reaches kernel:bootstrapped', () => {
  /** The settings plugin with `start()` replaced and the kernel's own context. */
  const startSuppressed = (plugin: SettingsServicePlugin) => new Proxy(plugin, {
    get: (target, prop, receiver) => (prop === 'start' ? async () => {} : Reflect.get(target, prop, receiver)),
  });

  it('a changed pin keeps the guard: kernel:bootstrapped judges before it lets the guard go', async () => {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(new EnginePlugin(db.engine));
    kernel.use(startSuppressed(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'EUR' })));
    await kernel.bootstrap();
    await expect(insertRate(db.engine)).rejects.toThrow(REFUSAL);
    expect(db.rowsOf(EXCHANGE_RATE_OBJECT).size).toBe(1);
    await kernel.shutdown();
  });

  it('a guard that refused a write during the boot is still there after kernel:bootstrapped', async () => {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    const writer = new RateWriterPlugin(db.engine);
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(new EnginePlugin(db.engine));
    kernel.use(writer);
    kernel.use(startSuppressed(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'EUR' })));
    await kernel.bootstrap();
    expect(writer.outcome).toBe('refused: HomeCurrencyChangedError');
    await expect(insertRate(db.engine)).rejects.toThrow(REFUSAL);
    expect(db.rowsOf(EXCHANGE_RATE_OBJECT).size).toBe(1);
    await kernel.shutdown();
  });
});

/**
 * Units of work on the Map driver, as a knex transaction behaves: a handle
 * refuses use once its unit committed or rolled back ("Transaction query
 * already complete"), so a read that enrolled in a unit and ran after it
 * fails, as it does on a real database. The record reads
 * (`sys_platform_setting`) report the handle they were given, and wait for
 * `open()` when `held`. `oneConnection`: a pool of one connection, as on
 * SQLite: a read that carries no handle waits while a unit is open, since the
 * unit holds the only connection; `release()` lets such reads through, and
 * `waiting()` counts the reads waiting for it.
 */
function withUnits(driver: any, opts: { held?: boolean; failFirstRecordRead?: boolean; oneConnection?: boolean } = {}) {
  const finished = new WeakSet<object>();
  let unitsOpen = 0;
  let released = false;
  let connectionFree: Array<() => void> = [];
  const freeConnection = () => {
    const waiting = connectionFree;
    connectionFree = [];
    for (const go of waiting) go();
  };
  const connection = (options: any) =>
    !opts.oneConnection || released || options?.transaction || unitsOpen === 0
      ? Promise.resolve()
      : new Promise<void>((r) => { connectionFree.push(r); });
  const release = () => {
    released = true;
    freeConnection();
  };
  const begun: object[] = [];
  const recordReads: unknown[] = [];
  let open!: () => void;
  const gate = opts.held ? new Promise<void>((r) => { open = r; }) : Promise.resolve();
  if (!opts.held) open = () => {};
  let failNext = opts.failFirstRecordRead === true;
  const use = (options: any) => {
    const trx = options?.transaction;
    if (trx && finished.has(trx)) throw new Error('Transaction query already complete');
  };
  driver.beginTransaction = async () => {
    const handle = { unit: begun.length + 1 };
    begun.push(handle);
    unitsOpen++;
    return handle;
  };
  const finish = (h: object) => {
    if (finished.has(h)) return;
    finished.add(h);
    if (--unitsOpen === 0) freeConnection();
  };
  driver.commit = async (h: object) => { finish(h); };
  driver.rollback = async (h: object) => { finish(h); };
  const find = driver.find;
  driver.find = async (o: string, ast: unknown, options: any) => {
    await connection(options);
    if (o === 'sys_platform_setting') {
      recordReads.push(options?.transaction);
      await gate;
      if (failNext) {
        failNext = false;
        throw new Error('record read failed once');
      }
    }
    use(options);
    return find(o, ast, options);
  };
  return { begun, recordReads, open, release, waiting: () => connectionFree.length };
}

describe('SettingsServicePlugin — the pin judgement a write starts without awaiting it', () => {
  async function pinnedDeclarationBoot() {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    db.engine.registry.registerObject(NOTE as any, 'com.objectstack.test.home-currency');
    db.rowsOf('note').set('n1', { id: 'n1', body: 'a' });
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(new EnginePlugin(db.engine));
    kernel.use(declarationsOnly(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'USD' }), 'every-hook'));
    await kernel.bootstrap();
    return { db, kernel };
  }
  const updateNote = (engine: ObjectQL, body: string) =>
    engine.update('note', { body }, { where: {}, multi: true, context: { isSystem: true } } as never);

  it('fired from a write inside a unit, its read runs outside that unit and answers once the unit has committed', async () => {
    const { db, kernel } = await pinnedDeclarationBoot();
    const units = withUnits(db.driver, { held: true });
    await db.engine.transaction(async () => {
      await updateNote(db.engine, 'b');
      // The unit stays open until the judgement's read has reached the driver.
      for (let i = 0; units.recordReads.length === 0 && i < 1000; i++) await new Promise((r) => setImmediate(r));
    });
    expect(units.begun, 'a unit really opened').toHaveLength(1);
    units.open();
    await insertRate(db.engine);
    expect(db.rowsOf(EXCHANGE_RATE_OBJECT).size).toBe(2);
    await expect.poll(() => hooked(db.engine, 'beforeUpdate', 'note')).toBe(false);
    // The detached read, and the rate write's own read when it reaches the guard before that one has
    // answered: whichever ran, none took a handle of the unit.
    expect(units.recordReads.length).toBeGreaterThan(0);
    expect(units.recordReads.filter((h) => h !== undefined), 'no read took a handle of the unit').toEqual([]);
    await kernel.shutdown();
  });

  it('a first read that throws is not kept: the next held write asks again, and the guard leaves on its answer', async () => {
    const { db, kernel } = await pinnedDeclarationBoot();
    const units = withUnits(db.driver, { failFirstRecordRead: true });
    await updateNote(db.engine, 'b');
    for (let i = 0; units.recordReads.length === 0 && i < 1000; i++) await new Promise((r) => setImmediate(r));
    await insertRate(db.engine);
    expect(units.recordReads).toHaveLength(2);
    expect(db.rowsOf(EXCHANGE_RATE_OBJECT).size).toBe(2);
    expect(hooked(db.engine, 'beforeInsert', EXCHANGE_RATE_OBJECT)).toBe(false);
    await kernel.shutdown();
  });

  it('on one connection, a rate write in the unit whose earlier write started the read does not wait on that read', async () => {
    const { db, kernel } = await pinnedDeclarationBoot();
    const units = withUnits(db.driver, { oneConnection: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stalled = new Promise<'stalled'>((r) => { timer = setTimeout(() => r('stalled'), 2000); });
    try {
      const unit = db.engine.transaction(async () => {
        await updateNote(db.engine, 'b');
        await insertRate(db.engine);
      }).then(() => 'committed' as const);
      expect(await Promise.race([unit, stalled]), 'the unit committed rather than waiting on its own connection').toBe('committed');
    } finally {
      clearTimeout(timer);
      units.release();
    }
    expect(units.begun, 'a unit really opened').toHaveLength(1);
    expect(db.rowsOf(EXCHANGE_RATE_OBJECT).size).toBe(2);
    expect(units.recordReads[0], 'the held write read inside its own unit').toBe(units.begun[0]);
    await expect.poll(() => hooked(db.engine, 'beforeInsert', EXCHANGE_RATE_OBJECT)).toBe(false);
    await kernel.shutdown();
  });

  it('on one connection, a rate write in a unit does not wait on a read an awaiting caller outside the unit started', async () => {
    const { db, kernel } = await pinnedDeclarationBoot();
    const units = withUnits(db.driver, { oneConnection: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stalled = new Promise<'stalled'>((r) => { timer = setTimeout(() => r('stalled'), 2000); });
    let entered!: () => void;
    const inUnit = new Promise<void>((r) => { entered = r; });
    let proceed!: () => void;
    const go = new Promise<void>((r) => { proceed = r; });
    let outside: Promise<unknown> | undefined;
    try {
      const unit = db.engine.transaction(async () => {
        entered();
        await go;
        await insertRate(db.engine);
      }).then(() => 'committed' as const);
      await inUnit;
      // A rate write with no unit asks first; its read carries no handle and waits for the connection.
      outside = insertRate(db.engine);
      for (let i = 0; units.waiting() === 0 && i < 1000; i++) await new Promise((r) => setImmediate(r));
      expect(units.waiting(), 'the outside caller is left pending').toBe(1);
      proceed();
      expect(await Promise.race([unit, stalled]), 'the unit committed rather than waiting on its own connection').toBe('committed');
    } finally {
      clearTimeout(timer);
      proceed();
      units.release();
    }
    await outside;
    expect(units.begun, 'a unit really opened').toHaveLength(1);
    expect(db.rowsOf(EXCHANGE_RATE_OBJECT).size).toBe(3);
    expect(units.recordReads, "the unit's write read on its own unit's handle").toContain(units.begun[0]);
    await expect.poll(() => hooked(db.engine, 'beforeInsert', EXCHANGE_RATE_OBJECT)).toBe(false);
    await kernel.shutdown();
  });

  it('a held write whose own read throws is refused, and the next one asks again', async () => {
    const { db, kernel } = await pinnedDeclarationBoot();
    const units = withUnits(db.driver, { failFirstRecordRead: true });
    await expect(insertRate(db.engine)).rejects.toThrow('record read failed once');
    expect(db.rowsOf(EXCHANGE_RATE_OBJECT).size).toBe(1);
    await insertRate(db.engine);
    expect(units.recordReads).toHaveLength(2);
    expect(db.rowsOf(EXCHANGE_RATE_OBJECT).size).toBe(2);
    await kernel.shutdown();
  });
});

describe('SettingsServicePlugin — start() after a held write whose read threw', () => {
  it('start() asks again rather than keep the throw, and the boot completes on its answer', async () => {
    const db = await pluginDatabase({ recorded: 'USD', rates: 1 });
    const units = withUnits(db.driver, { failFirstRecordRead: true });
    const writer = new RateWriterPlugin(db.engine);
    const kernel = new LiteKernel({ logger: { level: 'silent' } as never });
    kernel.use(new EnginePlugin(db.engine));
    kernel.use(writer);
    kernel.use(settingsPlugin({ OS_LOCALIZATION_CURRENCY: 'USD' }));
    await kernel.bootstrap();
    expect(writer.outcome).toBe('refused: Error');
    expect(units.recordReads.length).toBeGreaterThanOrEqual(2);
    await insertRate(db.engine);
    expect(db.rowsOf(EXCHANGE_RATE_OBJECT).size).toBe(2);
    await kernel.shutdown();
  });
});
