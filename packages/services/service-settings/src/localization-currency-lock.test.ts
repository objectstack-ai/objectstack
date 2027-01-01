// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The home-currency lock (ADR-0144 D4, multi-currency M1-3):
 * `localization.currency` saves freely until an exchange rate row or a stored
 * row of an object declaring a `homeAmount` holds it, and is refused after
 * either (ruling record 8142681234 on objectstack#46460: a declaration alone
 * holds nothing); the refusal and the Localization page name what holds it, in
 * every locale the settings bundle ships. A record of the currency refuses as
 * it did before the lock followed the data.
 */

import { describe, expect, it, vi } from 'vitest';
import type { IHttpServer, IHttpRequest, IHttpResponse, RouteHandler } from '@objectstack/spec/contracts';
import { SettingsService } from './settings-service.js';
import { registerSettingsRoutes } from './settings-routes.js';
import { localizationSettingsManifest } from './manifests/localization.manifest.js';
import { mailSettingsManifest } from './manifests/mail.manifest.js';
import { settingsBuiltinTranslations } from './translations/index.js';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { SETTINGS_LIVE_STATUS_BANNER_ID, SettingsValidationError } from './settings-service.types.js';
import {
  CURRENCY_LOCK_COPY,
  homeCurrencyUnsetSentence,
  EXCHANGE_RATE_OBJECT,
  RECYCLE_BIN_OBJECT,
  readCurrencyHold,
  readCurrencyUsage,
  localizationCurrencyWritePredicate,
  registerLocalizationCurrencyLock,
  type CurrencyUsageEngine,
} from './localization-currency-lock.js';
import { currencyLockObjectLabels, type CurrencyLockObjectLabel } from './currency-lock-object-labels.js';

const ORG = 'org_alpha';
const OTHER_ORG = 'org_beta';
const ctx = { tenantId: ORG, userId: 'usr_admin' };

/** An invoice whose `amount` declares its home-currency projection (#27191's shape). */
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
/** A record-mode amount with no home projection: it does not use the home currency. */
const QUOTE = {
  name: 'quote',
  label: 'Quote',
  fields: { total: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'code' } } },
};

type StoredRow = { object: string; organization_id: string | null; object_name?: string; record_count?: number };
/** The registered objects; `keep` registers some and stores one row of {@link ORG} in each. */
type Objects = unknown[] & { keep(...schemas: Array<{ name: string } & Record<string, unknown>>): void };

/** One leaf of a `where`: equality, `$in` or `$gt`. */
function matches(value: unknown, leaf: unknown): boolean {
  if (leaf !== null && typeof leaf === 'object') {
    const { $in, $gt } = leaf as { $in?: unknown[]; $gt?: number };
    if ($in) return $in.includes(value);
    if ($gt !== undefined) return typeof value === 'number' && value > $gt;
  }
  return (value ?? null) === leaf;
}

/**
 * The engine the lock reads: `sys_exchange_rate` rows, the object registry, and
 * the stored rows of every other object. `count` answers for the rate table
 * alone, so a count of an object's table fails the test.
 */
function fakeEngine(opts: { rateObjectRegistered?: boolean; binRegistered?: boolean } = {}) {
  const rates: Array<{ organization_id: string | null; currency: string }> = [];
  const stored: StoredRow[] = [];
  const objects = Object.assign([QUOTE] as unknown[], {
    keep(...schemas: Array<{ name: string } & Record<string, unknown>>) {
      for (const schema of schemas) {
        objects.push(schema);
        stored.push({ object: schema.name, organization_id: ORG });
      }
    },
  }) as Objects;
  const count = vi.fn(async (name: string, query?: { where?: Record<string, unknown> }) => {
    if (name !== EXCHANGE_RATE_OBJECT) throw new Error(`unexpected count of ${name}`);
    const org = query?.where?.organization_id;
    return rates.filter((r) => org === undefined || r.organization_id === org).length;
  });
  const find = vi.fn(async (name: string, query?: { where?: Record<string, unknown>; limit?: number }) =>
    stored
      .filter((row) => row.object === name && Object.entries(query?.where ?? {}).every(([key, leaf]) => matches((row as Record<string, unknown>)[key], leaf)))
      .slice(0, query?.limit));
  const engine: CurrencyUsageEngine = {
    count,
    find,
    registry: {
      getAllObjects: () => objects,
      getObject: (name: string) =>
        (name === EXCHANGE_RATE_OBJECT && opts.rateObjectRegistered !== false) || (name === RECYCLE_BIN_OBJECT && opts.binRegistered)
          ? { name }
          : undefined,
    },
  };
  return { engine, rates, objects, stored, count, find };
}

function rig(opts: { rateObjectRegistered?: boolean; binRegistered?: boolean; objectLabel?: CurrencyLockObjectLabel; env?: Record<string, string>; recorded?: () => string | undefined } = {}) {
  const svc = new SettingsService({ env: opts.env ?? {} });
  svc.registerManifest(localizationSettingsManifest);
  const fake = fakeEngine(opts);
  expect(registerLocalizationCurrencyLock(svc, fake.engine, opts.objectLabel, opts.recorded ? { recorded: async () => opts.recorded!() } : {})).toBe(true);
  return { svc, ...fake };
}

async function refusalOf(p: Promise<unknown>): Promise<SettingsValidationError> {
  const err = await p.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(SettingsValidationError);
  return err as SettingsValidationError;
}

describe('localization.currency — saves freely until used', () => {
  it('saves and changes before the first rate row and before any stored row', async () => {
    const { svc } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    await svc.set('localization', 'currency', 'EUR', ctx);
    await svc.set('localization', 'currency', null, ctx);
    await svc.set('localization', 'currency', 'CNY', ctx);
    expect((await svc.get('localization', 'currency', ctx)).value).toBe('CNY');
  });

  it('a record-mode amount without `homeAmount` does not lock it', async () => {
    const { svc } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    await svc.set('localization', 'currency', 'EUR', ctx);
    expect((await svc.get('localization', 'currency', ctx)).value).toBe('EUR');
  });

  it("another organization's rate rows do not lock this one", async () => {
    const { svc, rates } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    rates.push({ organization_id: OTHER_ORG, currency: 'EUR' });
    await svc.set('localization', 'currency', 'EUR', ctx);
    expect((await svc.get('localization', 'currency', ctx)).value).toBe('EUR');
  });
});

describe('localization.currency — locked once used', () => {
  it('is refused after the first rate row, naming it', async () => {
    const { svc, rates } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    rates.push({ organization_id: ORG, currency: 'EUR' });
    const err = await refusalOf(svc.set('localization', 'currency', 'EUR', ctx));
    expect(err.fields).toHaveLength(1);
    expect(err.fields[0]).toMatchObject({
      field: 'currency',
      code: 'invalid_value',
      label: 'Default currency',
      constraint: { lockedBy: 'in_use', objects: [], exchangeRates: 1 },
    });
    expect(err.fields[0].message).toMatch(/^The default currency is locked at USD because it is in use by 1 exchange rate\. /);
    expect((await svc.get('localization', 'currency', ctx)).value).toBe('USD');
  });

  it('is refused after the first stored row of an object declaring a home amount, naming the object', async () => {
    const { svc, objects } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.keep(INVOICE);
    const err = await refusalOf(svc.set('localization', 'currency', 'EUR', ctx));
    expect(err.fields[0].constraint).toEqual({ lockedBy: 'in_use', objects: ['invoice'], exchangeRates: 0 });
    expect(err.fields[0].message).toContain('in use by 1 object (Invoice).');
    expect((await svc.get('localization', 'currency', ctx)).value).toBe('USD');
  });

  it('names both users when both exist', async () => {
    const { svc, rates, objects } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.keep(INVOICE, { ...INVOICE, name: 'order', label: 'Order' });
    rates.push({ organization_id: ORG, currency: 'EUR' }, { organization_id: ORG, currency: 'JPY' });
    const err = await refusalOf(svc.set('localization', 'currency', 'EUR', ctx));
    expect(err.fields[0].message).toContain('in use by 2 objects (Invoice, Order) and 2 exchange rates.');
  });

  it('refuses a clear too, and the namespace reset with it', async () => {
    const { svc, rates } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    rates.push({ organization_id: ORG, currency: 'EUR' });
    await refusalOf(svc.set('localization', 'currency', null, ctx));
    await refusalOf(svc.setMany('localization', { currency: null, timezone: null }, ctx));
    expect((await svc.get('localization', 'currency', ctx)).value).toBe('USD');
  });

  it('lets a re-save of the value in force through, and the batch beside it', async () => {
    const { svc, rates } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    rates.push({ organization_id: ORG, currency: 'EUR' });
    await svc.setMany('localization', { currency: 'USD', timezone: 'Asia/Tokyo' }, ctx);
    expect((await svc.get('localization', 'timezone', ctx)).value).toBe('Asia/Tokyo');
  });

  it('lets the first value through while the currency is unset (ADR-0144 Open item 4: never blocks choosing one)', async () => {
    const { svc, rates, objects } = rig();
    rates.push({ organization_id: ORG, currency: 'EUR' });
    objects.keep(INVOICE);
    await svc.set('localization', 'currency', 'USD', ctx);
    await refusalOf(svc.set('localization', 'currency', 'GBP', ctx));
    expect((await svc.get('localization', 'currency', ctx)).value).toBe('USD');
  });

  it('lifts by itself once the last rate row and the last stored row are gone', async () => {
    const { svc, rates, objects, stored } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    rates.push({ organization_id: ORG, currency: 'EUR' });
    objects.keep(INVOICE);
    await refusalOf(svc.set('localization', 'currency', 'EUR', ctx));
    rates.length = 0;
    await refusalOf(svc.set('localization', 'currency', 'EUR', ctx));
    stored.length = 0;
    await svc.set('localization', 'currency', 'EUR', ctx);
    expect((await svc.get('localization', 'currency', ctx)).value).toBe('EUR');
  });

  it('counts no rate rows where the composition does not register the rate table', async () => {
    const { svc, count } = rig({ rateObjectRegistered: false });
    await svc.set('localization', 'currency', 'USD', ctx);
    await svc.set('localization', 'currency', 'EUR', ctx);
    expect(count).not.toHaveBeenCalled();
  });

  it('fails the write when the rate count fails, rather than guess', async () => {
    const { svc, count } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    count.mockRejectedValueOnce(new Error('driver down'));
    await expect(svc.set('localization', 'currency', 'EUR', ctx)).rejects.toThrow('driver down');
    expect((await svc.get('localization', 'currency', ctx)).value).toBe('USD');
  });
});

/** An invoice whose rows belong to an organization. */
const SCOPED_INVOICE = { ...INVOICE, fields: { ...INVOICE.fields, organization_id: { type: 'text' } } };
/** A deal whose detail rows are invoices. */
const DEAL = { name: 'deal', label: 'Deal', fields: { title: { type: 'text' } } };
const DEAL_INVOICE = { ...SCOPED_INVOICE, fields: { ...SCOPED_INVOICE.fields, deal: { type: 'master_detail', reference: 'deal' } } };

describe('localization.currency — the lock follows the stored data (#46460, ruling record 8142681234)', () => {
  it('a declaration with no stored row holds nothing: the save is accepted and the page states nothing', async () => {
    const { svc, objects, call } = pageRig();
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.push(INVOICE);
    await svc.set('localization', 'currency', 'CNY', ctx);
    expect((await svc.get('localization', 'currency', ctx)).value).toBe('CNY');
    const specifiers = (await call('GET', {})).body.data.manifest.specifiers;
    expect(specifiers.some((s: { id?: string }) => s.id === SETTINGS_LIVE_STATUS_BANNER_ID)).toBe(false);
  });

  it('reads one row per table and never counts an object’s table', async () => {
    const { svc, objects, stored, count, find } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.push(INVOICE);
    for (let i = 0; i < 3; i += 1) stored.push({ object: 'invoice', organization_id: ORG });
    await refusalOf(svc.set('localization', 'currency', 'EUR', ctx));
    expect(count.mock.calls.every(([name]) => name === EXCHANGE_RATE_OBJECT)).toBe(true);
    expect(find.mock.calls.length).toBeGreaterThan(0);
    for (const [, query] of find.mock.calls) expect(query).toMatchObject({ limit: 1, fields: ['id'], context: { isSystem: true } });
  });

  it('another organization’s row does not hold this organization’s currency', async () => {
    const { svc, objects, stored } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.push(SCOPED_INVOICE);
    stored.push({ object: 'invoice', organization_id: OTHER_ORG });
    await svc.set('localization', 'currency', 'EUR', ctx);
    expect((await svc.get('localization', 'currency', ctx)).value).toBe('EUR');
  });

  it('a row of no organization holds every organization’s currency', async () => {
    const { svc, objects, stored } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.push(SCOPED_INVOICE);
    stored.push({ object: 'invoice', organization_id: null });
    const err = await refusalOf(svc.set('localization', 'currency', 'EUR', ctx));
    expect(err.fields[0].constraint).toMatchObject({ lockedBy: 'in_use', objects: ['invoice'] });
  });

  it('a row in the recycle bin still holds the currency', async () => {
    const { svc, objects, stored } = rig({ binRegistered: true });
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.push(SCOPED_INVOICE);
    stored.push({ object: RECYCLE_BIN_OBJECT, organization_id: ORG, object_name: 'invoice', record_count: 1 });
    const err = await refusalOf(svc.set('localization', 'currency', 'EUR', ctx));
    expect(err.fields[0].constraint).toMatchObject({ lockedBy: 'in_use', objects: ['invoice'] });
    stored.length = 0;
    await svc.set('localization', 'currency', 'EUR', ctx);
  });

  it('a deleted parent whose bin entry carries more than itself holds the currency; a parent deleted alone does not', async () => {
    const { svc, objects, stored } = rig({ binRegistered: true });
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.push(DEAL, DEAL_INVOICE);
    stored.push({ object: RECYCLE_BIN_OBJECT, organization_id: ORG, object_name: 'deal', record_count: 1 });
    await svc.set('localization', 'currency', 'EUR', ctx);
    stored.push({ object: RECYCLE_BIN_OBJECT, organization_id: ORG, object_name: 'deal', record_count: 3 });
    await refusalOf(svc.set('localization', 'currency', 'USD', ctx));
  });

  it('a table that could not be read refuses the change and says which, with no object named as in use', async () => {
    const { svc, objects, find, call } = pageRig();
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.push(INVOICE);
    find.mockImplementation(async (name: string) => {
      if (name === 'invoice') throw new Error('connection reset');
      return [];
    });
    const err = await refusalOf(svc.set('localization', 'currency', 'EUR', ctx));
    expect(err.fields[0].constraint).toEqual({ lockedBy: 'unread', objects: ['invoice'] });
    expect(err.fields[0].message).toBe(CURRENCY_LOCK_COPY.en.unread('USD', 'Invoice'));
    expect(err.fields[0].message).not.toContain('connection reset');
    const banner = (await call('GET', {})).body.data.manifest.specifiers[0];
    expect(banner).toMatchObject({ id: SETTINGS_LIVE_STATUS_BANNER_ID, bannerSeverity: 'warning', bannerText: CURRENCY_LOCK_COPY.en.unread('USD', 'Invoice') });
    expect((await svc.get('localization', 'currency', ctx)).value).toBe('USD');
  });

  it('a table that does not exist yet holds no row', async () => {
    const { svc, objects, find } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.push(INVOICE);
    find.mockImplementation(async () => {
      throw Object.assign(new Error('no such table: invoice'), { code: 'SQLITE_ERROR' });
    });
    await svc.set('localization', 'currency', 'EUR', ctx);
  });

  it('an engine that cannot read rows refuses rather than admit the change', async () => {
    const { engine, objects } = fakeEngine();
    objects.push(INVOICE);
    const hold = await readCurrencyHold({ count: engine.count, registry: engine.registry }, ORG);
    expect(hold).toEqual({ objects: [], exchangeRates: 0, unread: [{ name: 'invoice', label: 'Invoice' }] });
  });

  it('a record stands over a declaration alone, exactly as before (condition of record 8142698182)', async () => {
    const { svc, objects, find } = rig({ recorded: () => 'USD' });
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.push(INVOICE);
    const err = await refusalOf(svc.set('localization', 'currency', 'EUR', ctx));
    expect(err.fields[0].constraint).toMatchObject({ lockedBy: 'in_use', objects: ['invoice'] });
    expect(err.fields[0].message.endsWith(`${CURRENCY_LOCK_COPY.en.lifts} ${CURRENCY_LOCK_COPY.en.clearObjects}`)).toBe(true);
    expect(find).not.toHaveBeenCalled();
  });

  it('every language says that a table could not be read, naming the currency and the object', () => {
    const seen = new Set<string>();
    for (const [locale, copy] of Object.entries(CURRENCY_LOCK_COPY)) {
      const text = copy.unread('USD', 'Invoice');
      expect(text, locale).toContain('USD');
      expect(text, locale).toContain('Invoice');
      seen.add(text);
    }
    expect(seen.size).toBe(Object.keys(CURRENCY_LOCK_COPY).length);
  });
});

describe('readCurrencyUsage', () => {
  it("counts the organization's own rows, under a system read", async () => {
    const { engine, rates, count } = fakeEngine();
    rates.push({ organization_id: ORG, currency: 'EUR' }, { organization_id: OTHER_ORG, currency: 'EUR' });
    expect((await readCurrencyUsage(engine, ORG)).exchangeRates).toBe(1);
    expect(count).toHaveBeenLastCalledWith(EXCHANGE_RATE_OBJECT, {
      where: { organization_id: ORG },
      context: { isSystem: true },
    });
  });

  it('counts every row in a composition with no organization object', async () => {
    const { engine, rates } = fakeEngine();
    rates.push({ organization_id: null, currency: 'EUR' }, { organization_id: null, currency: 'JPY' });
    expect((await readCurrencyUsage(engine, null)).exchangeRates).toBe(2);
  });
});

describe('the copy — every language on the platform locale table', () => {
  it('covers the locales of settingsBuiltinTranslations, and one entry per platform locale table language', () => {
    for (const locale of Object.keys(settingsBuiltinTranslations)) expect(CURRENCY_LOCK_COPY).toHaveProperty([locale]);
    expect(Object.keys(CURRENCY_LOCK_COPY)).toHaveLength(PLATFORM_LOCALE_TAGS.length);
  });

  it.each([
    ['zh-CN', '默认货币已锁定为 USD：它已被 1 个对象（Invoice）和 2 条汇率使用。'],
    ['ja', '既定の通貨は USD でロックされています。1 件のオブジェクト（Invoice）と 2 件の為替レートで使用されているためです。'],
    ['es-MX', 'La moneda predeterminada está bloqueada en USD porque está en uso en 1 objeto (Invoice) y 2 tipos de cambio.'],
    ['fr-FR', 'La devise par défaut est verrouillée sur USD, car elle est utilisée par 1 objet (Invoice) et 2 taux de change.'],
    ['zh-TW', '預設貨幣已鎖定為 USD：它已被 1 個物件（Invoice）和 2 筆匯率使用。'],
    ['ru', 'Валюта по умолчанию зафиксирована как USD, потому что она используется: 1 объект (Invoice) и 2 обменных курса.'],
    ['sw-KE', 'The default currency is locked at USD because it is in use by 1 object (Invoice) and 2 exchange rates.'],
  ])('writes the refusal in %s', async (locale, opening) => {
    const { svc, rates, objects } = rig();
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.keep(INVOICE);
    rates.push({ organization_id: ORG, currency: 'EUR' }, { organization_id: ORG, currency: 'JPY' });
    const err = await refusalOf(svc.setMany('localization', { currency: 'EUR' }, ctx, { locale }));
    expect(err.fields[0].message.startsWith(opening)).toBe(true);
  });

  it('every language: the recorded lock names the currency and gives its reason in that language', async () => {
    const texts = Object.values(CURRENCY_LOCK_COPY).map((copy) => copy.recorded('USD'));
    for (const text of texts) expect(text).toContain('USD');
    expect(new Set(texts).size).toBe(texts.length);
    const { engine } = fakeEngine();
    const predicate = localizationCurrencyWritePredicate(engine, undefined, { recorded: async () => 'USD' });
    const refusal = await predicate({ namespace: 'localization', key: 'currency', next: 'EUR', current: 'USD', organizationId: ORG, ctx, locale: 'zh-CN' });
    expect(refusal).toEqual({ message: CURRENCY_LOCK_COPY['zh-CN'].recorded('USD'), constraint: { lockedBy: 'recorded' } });
  });

  it('fails the write when the record cannot be read, rather than guess', async () => {
    const { engine } = fakeEngine();
    const predicate = localizationCurrencyWritePredicate(engine, undefined, { recorded: async () => { throw new Error('store down'); } });
    await expect(predicate({ namespace: 'localization', key: 'currency', next: 'EUR', current: 'USD', organizationId: ORG, ctx }))
      .rejects.toThrow('store down');
  });
});

// ── The page: GET /api/settings/localization ──────────────────────────────

class MockHttp implements IHttpServer {
  routes = new Map<string, RouteHandler>();
  private add(method: string, path: string, handler: RouteHandler) {
    this.routes.set(`${method} ${path}`, handler);
  }
  get(path: string, h: RouteHandler) { this.add('GET', path, h); return this as any; }
  post(path: string, h: RouteHandler) { this.add('POST', path, h); return this as any; }
  put(path: string, h: RouteHandler) { this.add('PUT', path, h); return this as any; }
  delete(path: string, h: RouteHandler) { this.add('DELETE', path, h); return this as any; }
  patch(path: string, h: RouteHandler) { this.add('PATCH', path, h); return this as any; }
  use() { return this as any; }
  listen() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  getInstance() { return null; }
}

function pageRig(opts: { objectLabel?: CurrencyLockObjectLabel; env?: Record<string, string>; binRegistered?: boolean; recorded?: () => string | undefined } = {}) {
  const base = rig(opts);
  const http = new MockHttp();
  registerSettingsRoutes(http, base.svc, {
    contextFromRequest: () => ({ ...ctx, enforced: true, permissions: ['setup.access', 'setup.write'] }),
  });
  const call = async (verb: 'GET' | 'PUT', headers: Record<string, string>, body?: unknown) => {
    const req: IHttpRequest = {
      params: { namespace: 'localization' }, query: {}, body, headers, method: verb, path: '/',
    };
    const state: { status: number; body?: any } = { status: 200 };
    const res: IHttpResponse = {
      json: vi.fn((data) => { state.body = data; }) as any,
      send: vi.fn() as any,
      status: vi.fn((code: number) => { state.status = code; return res; }) as any,
      header: vi.fn(() => res) as any,
    };
    await http.routes.get(`${verb} /api/settings/:namespace`)!(req, res);
    return state;
  };
  return { ...base, call };
}

describe('the Localization page states what uses the currency', () => {
  it('states nothing while nothing uses it', async () => {
    const { svc, call } = pageRig();
    await svc.set('localization', 'currency', 'USD', ctx);
    const { body } = await call('GET', {});
    expect(body.data.manifest.specifiers).toEqual(localizationSettingsManifest.specifiers);
  });

  it('heads the page with the lock and its users once used, in the request language', async () => {
    const { svc, rates, objects, call } = pageRig();
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.keep(INVOICE);
    rates.push({ organization_id: ORG, currency: 'EUR' });
    const en = (await call('GET', {})).body.data.manifest.specifiers[0];
    expect(en).toMatchObject({
      type: 'info_banner',
      id: SETTINGS_LIVE_STATUS_BANNER_ID,
      label: 'Default currency locked: USD',
      bannerSeverity: 'info',
    });
    // The way out that follows is the next describe's (#39802).
    expect(en.bannerText.startsWith(
      'In use by 1 object (Invoice) and 1 exchange rate. Converted amounts are stored in this currency. ' +
        'It can change again only once no exchange rate is recorded and no record is stored in an object with a home-currency amount, the recycle bin included. ',
    )).toBe(true);
    const zh = (await call('GET', { 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' })).body.data.manifest.specifiers[0];
    expect(zh.label).toBe('默认货币已锁定：USD');
    expect(zh.bannerText.startsWith(
      '已被 1 个对象（Invoice）和 1 条汇率使用。换算后的金额都以该币种存储。只有在不再有任何汇率记录，且带本位币金额的对象中不再存有任何记录（包括回收站）之后，才能修改。',
    )).toBe(true);
  });

  it('warns while the currency is unset and something already needs it', async () => {
    const { rates, call } = pageRig();
    rates.push({ organization_id: ORG, currency: 'EUR' });
    const banner = (await call('GET', { 'accept-language': 'ja-JP' })).body.data.manifest.specifiers[0];
    expect(banner).toMatchObject({ label: '既定の通貨が設定されていません', bannerSeverity: 'warning' });
    expect(banner.bannerText).toContain('使用状況: 1 件の為替レート。');
  });

  it('answers a refused save 400 SETTINGS_VALIDATION, the refusal in the request language', async () => {
    const { svc, rates, call } = pageRig();
    await svc.set('localization', 'currency', 'USD', ctx);
    rates.push({ organization_id: ORG, currency: 'EUR' });
    const { status, body } = await call('PUT', { 'accept-language': 'es-ES' }, { currency: 'EUR' });
    expect(status).toBe(400);
    expect(body.error.code).toBe('SETTINGS_VALIDATION');
    expect(body.error.details.fields[0]).toMatchObject({ field: 'currency', code: 'invalid_value' });
    expect(body.error.details.fields[0].message).toMatch(/^La moneda predeterminada está bloqueada en USD porque está en uso en 1 tipo de cambio\./);
  });
});

/**
 * The page's statement says what lifts the lock, as the refusal does (ADR-0144
 * D4: the lock lifts once no rate row and no `homeAmount` declaration remain),
 * and never that the currency "can no longer be changed". A value pinned by the
 * environment is refused for the pin, so there the statement names the pin.
 */
describe('the Localization page says what lifts the lock', () => {
  /** A fresh showcase-shaped instance with its samples installed: two EUR and two JPY rate rows, and an Invoice declaring a home amount with one row. */
  function installSamples(rates: Array<{ organization_id: string | null; currency: string }>, objects: Objects) {
    objects.keep({ ...INVOICE, name: 'showcase_invoice' });
    for (const currency of ['EUR', 'EUR', 'JPY', 'JPY']) rates.push({ organization_id: ORG, currency });
  }
  const LIFTS_EN = 'It can change again only once no exchange rate is recorded and no record is stored in an object with a home-currency amount, the recycle bin included.';

  it('on a fresh instance with samples installed, the banner says what lifts the lock, in the words of the refusal', async () => {
    const { svc, rates, objects, call } = pageRig();
    await svc.set('localization', 'currency', 'USD', ctx);
    installSamples(rates, objects);
    const banner = (await call('GET', {})).body.data.manifest.specifiers[0];
    expect(banner).toMatchObject({ id: SETTINGS_LIVE_STATUS_BANNER_ID, label: 'Default currency locked: USD', bannerSeverity: 'info' });
    const { clearRates } = CURRENCY_LOCK_COPY.en;
    expect(banner.bannerText).toBe(
      'In use by 1 object (Invoice) and 4 exchange rates. Converted amounts are stored in this currency. ' +
        `${LIFTS_EN} ${clearRates}`,
    );
    const refused = await call('PUT', {}, { currency: 'EUR' });
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('SETTINGS_VALIDATION');
    expect(refused.body.error.details.fields[0].message.endsWith(`${LIFTS_EN} ${clearRates}`)).toBe(true);
  });

  it('every language: the banner and the refusal carry the same lifting condition', () => {
    for (const [locale, copy] of Object.entries(CURRENCY_LOCK_COPY)) {
      expect(copy.lifts.trim(), locale).not.toBe('');
      expect(copy.lockedText('2 objects', copy.lifts), locale).toContain(copy.lifts);
      expect(copy.refusal('USD', '2 objects', copy.lifts), locale).toContain(copy.lifts);
      expect(copy.liftsStored.trim(), locale).not.toBe('');
      expect(copy.liftsStored, locale).not.toBe(copy.lifts);
    }
  });

  it('when the environment pins the currency, the banner names the pin as the reason, as the refusal does', async () => {
    const { rates, objects, call } = pageRig({ env: { OS_LOCALIZATION_CURRENCY: 'USD' } });
    installSamples(rates, objects);
    const banner = (await call('GET', {})).body.data.manifest.specifiers[0];
    expect(banner.label).toBe('Default currency locked: USD');
    expect(banner.bannerText).toBe(
      'Pinned by the platform administrator, so it cannot be changed here. ' +
        'In use by 1 object (Invoice) and 4 exchange rates; converted amounts are stored in this currency.',
    );
    const zh = (await call('GET', { 'accept-language': 'zh-CN' })).body.data.manifest.specifiers[0];
    expect(zh.bannerText.startsWith('此值已由平台管理员固定，无法在这里修改。')).toBe(true);
    const refused = await call('PUT', {}, { currency: 'EUR' });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('SETTINGS_LOCKED');
  });

  it('while the currency is unset, the page asks for it and says until when it can still change', async () => {
    const { rates, objects, call } = pageRig();
    installSamples(rates, objects);
    const banner = (await call('GET', {})).body.data.manifest.specifiers[0];
    expect(banner).toMatchObject({ label: 'No default currency set', bannerSeverity: 'warning' });
    expect(banner.bannerText).toBe(
      'Exchange rates and home-currency amounts need a default currency, and none is set. ' +
        'In use: 1 object (Invoice) and 4 exchange rates. Choose it below; it can be changed until the first exchange rate ' +
        'or the first record with a home-currency amount is stored.',
    );
  });

  it('CONTROL: with nothing using the currency, set or pinned, the page states nothing', async () => {
    const tenant = pageRig();
    await tenant.svc.set('localization', 'currency', 'USD', ctx);
    expect((await tenant.call('GET', {})).body.data.manifest.specifiers).toEqual(localizationSettingsManifest.specifiers);
    const pinned = pageRig({ env: { OS_LOCALIZATION_CURRENCY: 'USD' } });
    expect((await pinned.call('GET', {})).body.data.manifest.specifiers).toEqual(localizationSettingsManifest.specifiers);
  });
});

/**
 * objectstack#39802 — on a fresh showcase-shaped instance the sample rows lock
 * the currency, and the statement said only that the lock lifts "once no
 * exchange rate is recorded and no object declares a home-currency amount":
 * no way out. After the condition, the page and the refusal now say how to
 * clear each kind of use that is present: where the rate rows (sample rows
 * included) are deleted, and that an object's declaration belongs to the app
 * that defines it. Whether sample rows should count at all is not changed here.
 */
describe('the lock says how to clear what holds it', () => {
  async function lockedBy(use: { rates: number; invoice: boolean; recorded?: boolean }) {
    const page = pageRig(use.recorded ? { recorded: () => 'USD' } : {});
    await page.svc.set('localization', 'currency', 'USD', ctx);
    // A record stands over a declaration alone, as after an uninstall that kept nothing but the record.
    if (use.invoice && use.recorded) page.objects.push(INVOICE);
    else if (use.invoice) page.objects.keep(INVOICE);
    for (let i = 0; i < use.rates; i++) page.rates.push({ organization_id: ORG, currency: 'EUR' });
    const statement = async (headers: Record<string, string>) =>
      (await page.call('GET', headers)).body.data.manifest.specifiers[0].bannerText as string;
    const refusal = async (headers: Record<string, string>) => {
      const refused = await page.call('PUT', headers, { currency: 'CNY' });
      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe('SETTINGS_VALIDATION');
      return refused.body.error.details.fields[0].message as string;
    };
    return { statement, refusal };
  }

  it('a record, rate rows and a declaring object: the page and the refusal end with the same way out, in the caller’s language', async () => {
    const { statement, refusal } = await lockedBy({ rates: 4, invoice: true, recorded: true });
    for (const [headers, copy] of [
      [{}, CURRENCY_LOCK_COPY.en],
      [{ 'accept-language': 'zh-CN' }, CURRENCY_LOCK_COPY['zh-CN']],
    ] as const) {
      const wayOut = [copy.lifts, copy.clearRates, copy.clearObjects].join(copy.sentenceGap);
      expect((await statement(headers)).endsWith(wayOut)).toBe(true);
      expect((await refusal(headers)).endsWith(wayOut)).toBe(true);
    }
  });

  it('a record and only rate rows: it says where they are deleted, and says nothing about objects', async () => {
    const { statement, refusal } = await lockedBy({ rates: 2, invoice: false, recorded: true });
    const { lifts, clearRates, clearObjects } = CURRENCY_LOCK_COPY.en;
    for (const text of [await statement({}), await refusal({})]) {
      expect(text.endsWith(`${lifts} ${clearRates}`)).toBe(true);
      expect(text).not.toContain(clearObjects);
    }
  });

  it('a record and only a declaring object: it names the app as what removes it, and says nothing about deleting rates', async () => {
    const { statement, refusal } = await lockedBy({ rates: 0, invoice: true, recorded: true });
    const { lifts, clearRates, clearObjects } = CURRENCY_LOCK_COPY.en;
    for (const text of [await statement({}), await refusal({})]) {
      expect(text.endsWith(`${lifts} ${clearObjects}`)).toBe(true);
      expect(text).not.toContain(clearRates);
    }
  });

  it('no record, stored rows and rate rows: the way out is the data going, and where the rates are deleted', async () => {
    const { statement, refusal } = await lockedBy({ rates: 2, invoice: true });
    const { liftsStored, clearRates, clearObjects } = CURRENCY_LOCK_COPY.en;
    for (const text of [await statement({}), await refusal({})]) {
      expect(text.endsWith(`${liftsStored} ${clearRates}`)).toBe(true);
      expect(text).not.toContain(clearObjects);
    }
  });

  it('no record and only stored rows: it says nothing about rates or about uninstalling an app', async () => {
    const { statement, refusal } = await lockedBy({ rates: 0, invoice: true });
    const { liftsStored, clearRates, clearObjects } = CURRENCY_LOCK_COPY.en;
    for (const text of [await statement({}), await refusal({})]) {
      expect(text.endsWith(liftsStored)).toBe(true);
      expect(text).not.toContain(clearRates);
      expect(text).not.toContain(clearObjects);
    }
  });

  it('every language: the rate sentence names the page where the rows are deleted', () => {
    for (const [locale, copy] of Object.entries(CURRENCY_LOCK_COPY)) {
      expect(copy.clearRates, locale).toContain('→');
      expect(copy.clearObjects.trim(), locale).not.toBe('');
      expect([' ', ''], locale).toContain(copy.sentenceGap);
    }
  });

  it('CONTROL: an environment pin still names the pin, with no way out an admin cannot take', async () => {
    const { rates, objects, call } = pageRig({ env: { OS_LOCALIZATION_CURRENCY: 'USD' } });
    objects.keep(INVOICE);
    rates.push({ organization_id: ORG, currency: 'EUR' });
    const text = (await call('GET', {})).body.data.manifest.specifiers[0].bannerText as string;
    expect(text).not.toContain(CURRENCY_LOCK_COPY.en.clearRates);
    expect(text).not.toContain(CURRENCY_LOCK_COPY.en.clearObjects);
  });
});

describe('registerLocalizationCurrencyLock', () => {
  it('registers nothing on a service without the localization namespace', () => {
    const svc = new SettingsService({ env: {} });
    svc.registerManifest(mailSettingsManifest);
    expect(registerLocalizationCurrencyLock(svc, fakeEngine().engine)).toBe(false);
  });
});

/**
 * objectstack#39710 — the objects the lock lists read in the caller's language:
 * a zh-CN admin read 「已被 1 个对象（Invoice）…」 where the navigation named the
 * object 「发票」. The label is the metadata route's, over the i18n service's
 * bundle (`currency-lock-object-labels.ts`).
 */
describe('the lock names its objects in the caller’s language', () => {
  /** An i18n service holding `objects.invoice.label` in zh-CN, authored in English. */
  const i18n = {
    getLocales: () => ['en', 'zh-CN'],
    // As the served service answers: a language it holds nothing in is an empty bundle.
    getTranslations: (locale: string): Record<string, unknown> =>
      ({ 'zh-CN': { objects: { invoice: { label: '发票' } } }, en: { objects: { invoice: { label: 'Invoice' } } } })[locale] ?? {},
    getDefaultLocale: () => 'en',
    getFallbackLocale: () => 'en',
  };
  const labels = (service: unknown, registry: unknown = undefined) =>
    currencyLockObjectLabels(() => service, () => registry);

  it('the page’s statement reads 「发票」 under zh-CN and 「Invoice」 under en', async () => {
    const { svc, rates, objects, call } = pageRig({ objectLabel: labels(i18n) });
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.keep(INVOICE);
    rates.push({ organization_id: ORG, currency: 'EUR' });
    const zh = (await call('GET', { 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' })).body.data.manifest.specifiers[0];
    expect(zh.bannerText.startsWith('已被 1 个对象（发票）和 1 条汇率使用。')).toBe(true);
    const en = (await call('GET', {})).body.data.manifest.specifiers[0];
    expect(en.bannerText).toContain('In use by 1 object (Invoice)');
  });

  it('a bare `zh` request negotiates to the zh-CN pack', async () => {
    const { svc, objects, call } = pageRig({ objectLabel: labels(i18n) });
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.keep(INVOICE);
    const zh = (await call('GET', { 'accept-language': 'zh' })).body.data.manifest.specifiers[0];
    expect(zh.bannerText).toContain('1 个对象（发票）');
  });

  it('the refusal names the object in the caller’s language; the constraint keeps its machine name', async () => {
    const { svc, objects, call } = pageRig({ objectLabel: labels(i18n) });
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.keep(INVOICE);
    const { status, body } = await call('PUT', { 'accept-language': 'zh-CN' }, { currency: 'EUR' });
    expect(status).toBe(400);
    expect(body.error.code).toBe('SETTINGS_VALIDATION');
    expect(body.error.details.fields[0].message).toContain('1 个对象（发票）');
    expect(body.error.details.fields[0].constraint).toMatchObject({ objects: ['invoice'] });
  });

  it('a renamed packaged object reads its rename, not the catalog’s translation of its old label', () => {
    const registry = { getPackagedObjectBase: (name: string) => (name === 'invoice' ? { name, label: 'Invoice' } : undefined) };
    expect(labels(i18n, registry)({ name: 'invoice', label: 'Bill' }, 'zh-CN')).toBe('Bill');
    expect(labels(i18n, registry)({ name: 'invoice', label: 'Invoice' }, 'zh-CN')).toBe('发票');
  });

  it('[#43800] a caller of a third language reads the authored label unless the object’s package declares a source language', () => {
    const OWNER = 'com.example.billing';
    const invoice = { name: 'invoice', label: 'Rechnung' };
    const registry = { getObject: (name: string) => ({ ...invoice, name, _packageId: OWNER }) };
    const declaring = (packages: Record<string, string>) => ({ ...i18n, getPackageSourceLocale: (id: string) => packages[id] });
    expect(labels(declaring({}), registry)(invoice, 'ja')).toBe('Rechnung');
    expect(labels(declaring({}), registry)(invoice, 'zh-CN')).toBe('发票');
    expect(labels(declaring({ [OWNER]: 'de' }), registry)(invoice, 'ja')).toBe('Invoice');
  });

  it.each([
    ['A: declares en, reads German', ['en'], 'de', 'Datei'],
    ['B: declares en and zh-Hans, reads Traditional Chinese', ['en', 'zh-Hans'], 'zh-Hant', '檔案'],
    ['CONTROL: declares en and zh-Hans, reads zh-CN', ['en', 'zh-Hans'], 'zh-CN', '文件'],
  ])('[#47514] a platform object in a language the project does not declare. %s', (_case, declared, locale, label) => {
    const packs: Record<string, string> = { en: 'File', 'zh-CN': '文件', 'zh-Hans': '文件', 'zh-Hant': '檔案', de: 'Datei' };
    const service = (sourceLocale?: string) => ({
      ...i18n,
      getLocales: () => declared,
      getTranslations: (code: string) => (packs[code] ? { objects: { sys_file: { label: packs[code] } } } : {}),
      getPackageSourceLocale: () => sourceLocale,
    });
    const registry = { getObject: (name: string) => ({ name, label: 'File', _packageId: 'com.objectstack.storage' }) };
    const file = { name: 'sys_file', label: 'File' };
    expect(labels(service(), registry)(file, locale)).toBe(label);
    // A package that declares `i18n` is read in its declared languages.
    expect(labels(service('en'), registry)(file, locale)).toBe(declared.includes('zh-Hans') ? '文件' : 'File');
  });

  it('CONTROL: with no i18n service, no locale, or a service that throws, the authored label stands', async () => {
    expect(labels(undefined)({ name: 'invoice', label: 'Invoice' }, 'zh-CN')).toBe('Invoice');
    expect(labels(i18n)({ name: 'invoice', label: 'Invoice' }, undefined)).toBe('Invoice');
    const throwing = { getLocales: () => { throw new Error('down'); }, getTranslations: () => ({}) };
    expect(labels(throwing)({ name: 'invoice', label: 'Invoice' }, 'zh-CN')).toBe('Invoice');
    const { svc, objects, call } = pageRig({ objectLabel: labels(undefined) });
    await svc.set('localization', 'currency', 'USD', ctx);
    objects.keep(INVOICE);
    const zh = (await call('GET', { 'accept-language': 'zh-CN' })).body.data.manifest.specifiers[0];
    expect(zh.bannerText).toContain('1 个对象（Invoice）');
  });
});

describe('the refusal of an amount with no default currency, in the 11 languages of the lock copy (objectstack#46460)', () => {
  const LOCALES = Object.keys(CURRENCY_LOCK_COPY) as Array<keyof typeof CURRENCY_LOCK_COPY>;

  it('every language says it in its own words and names the path by its own labels', () => {
    expect(LOCALES).toHaveLength(11);
    const english = homeCurrencyUnsetSentence('en', undefined);
    expect(english).toContain('Setup → Company Settings → Language & Region → Default currency');
    expect(english).toContain('was not saved');
    for (const locale of LOCALES) {
      const sentence = homeCurrencyUnsetSentence(locale, undefined);
      expect(sentence, locale).toContain(CURRENCY_LOCK_COPY[locale].settingPath);
      expect(sentence, locale).not.toContain('${');
      if (locale !== 'en') expect(sentence, locale).not.toBe(english);
    }
    expect(new Set(LOCALES.map((locale) => homeCurrencyUnsetSentence(locale, undefined))).size).toBe(11);
  });

  it('a setting that holds something other than a currency code is quoted, in every language', () => {
    for (const locale of LOCALES) {
      const sentence = homeCurrencyUnsetSentence(locale, 'dollars');
      expect(sentence, locale).toContain('dollars');
      expect(sentence, locale).toContain(CURRENCY_LOCK_COPY[locale].settingPath);
      expect(sentence, locale).not.toBe(homeCurrencyUnsetSentence(locale, undefined));
    }
  });

  it('a language is matched as the lock copy matches it, and an unknown or absent one reads English', () => {
    const english = homeCurrencyUnsetSentence('en', undefined);
    expect(homeCurrencyUnsetSentence('de-AT', undefined)).toBe(homeCurrencyUnsetSentence('de', undefined));
    expect(homeCurrencyUnsetSentence('pt', undefined)).toBe(homeCurrencyUnsetSentence('pt-BR', undefined));
    expect(homeCurrencyUnsetSentence('zh-TW', undefined)).toBe(homeCurrencyUnsetSentence('zh-Hant', undefined));
    expect(homeCurrencyUnsetSentence('zh', undefined)).toBe(homeCurrencyUnsetSentence('zh-CN', undefined));
    expect(homeCurrencyUnsetSentence('sw', undefined)).toBe(english);
    expect(homeCurrencyUnsetSentence(undefined, undefined)).toBe(english);
  });

  it('the Arabic path is written right to left, with the arrow pointing left', () => {
    expect(CURRENCY_LOCK_COPY.ar.settingPath.split(' ← ')).toHaveLength(4);
    expect(CURRENCY_LOCK_COPY.ar.settingPath).not.toContain('→');
  });
});
