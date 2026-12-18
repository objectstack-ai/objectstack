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
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { SettingsService } from './settings-service.js';
import { localizationSettingsManifest } from './manifests/localization.manifest.js';
import { EXCHANGE_RATE_OBJECT } from './localization-currency-lock.js';
import {
  HOME_CURRENCY_RECORD_NAMESPACE,
  HomeCurrencyChangedError,
  bindHomeCurrencyRecordHooks,
  enforceHomeCurrencyAtBoot,
  homeCurrencyRecordKey,
  judgeHomeCurrencyAtBoot,
  type HomeCurrencyRecordEngine,
} from './localization-currency-record.js';
import type { SettingsEngine } from './settings-service.types.js';

type Row = Record<string, unknown>;
type Hook = { event: string; handler: (ctx: unknown) => Promise<void> | void; object?: string };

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
    registry: {
      getAllObjects: () => objects,
      getObject: (name: string) => {
        if (name === EXCHANGE_RATE_OBJECT) return { name };
        if (name === 'sys_organization') return organizations ? { name } : undefined;
        return objects.find((o: any) => o.name === name);
      },
    },
    registerHook(event, handler, options) {
      hooks.push({ event, handler, object: options?.object });
    },
    unregisterHooksByPackage() {
      return hooks.splice(0).length;
    },
  };
  const addRate = (organizationId: string | null, currency = 'EUR') =>
    table(EXCHANGE_RATE_OBJECT).push({ id: `rate_${++seq}`, organization_id: organizationId, currency, rate: 0.9 });
  const recordOf = (organizationId: string | null) =>
    table('sys_platform_setting').find(
      (r) => r.namespace === HOME_CURRENCY_RECORD_NAMESPACE && r.key === homeCurrencyRecordKey(organizationId),
    )?.value;
  return { engine, table, objects, hooks, addRate, recordOf };
}

/** One boot of the settings service over `db`, with the environment it reads. */
function boot(db: ReturnType<typeof database>, env: Record<string, string> = {}) {
  const svc = new SettingsService({ engine: db.engine, env });
  svc.registerManifest(localizationSettingsManifest);
  return svc;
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
    await expect(enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'GBP' }), db.engine)).resolves.toBeUndefined();
    expect(db.recordOf(ORG)).toBe('GBP');
  });

  it("the lock's lift: once nothing uses the currency, the record is dropped and another pin boots", async () => {
    const db = database({ objects: [NOTE] });
    db.addRate(ORG);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    db.table(EXCHANGE_RATE_OBJECT).splice(0);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine);
    expect(db.recordOf(ORG)).toBeUndefined();
    db.addRate(ORG);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine);
    expect(db.recordOf(ORG)).toBe('EUR');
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

  it('an unused currency keeps its record: the lift is left to a boot that writes', async () => {
    const db = database({ objects: [NOTE] });
    db.addRate(ORG);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'USD' }), db.engine);
    db.table(EXCHANGE_RATE_OBJECT).splice(0);
    await enforceHomeCurrencyAtBoot(boot(db, { OS_LOCALIZATION_CURRENCY: 'EUR' }), db.engine, NO_WRITE);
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
  const fire = async (db: ReturnType<typeof database>, event: string, ctx: Row) => {
    for (const h of db.hooks) {
      if (h.event === event && (h.object === undefined || h.object === ctx.object)) await h.handler(ctx);
    }
  };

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
