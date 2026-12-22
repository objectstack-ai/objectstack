// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ChromiumDriver } from './chromium-driver.js';
import { PrintService, type PrintEngine } from './print-service.js';

/**
 * A page's name is unique within its package, so two installed apps may each
 * ship a record page `document`. The print judges the page of the app the
 * request names, whichever app was installed first.
 */

const CONSOLE = 'http://127.0.0.1:3000/_console';
const PDF = Buffer.from('%PDF-1.4 page of the app');
const USER = { userId: 'usr_alice', tenantId: 'org_1', principalKind: 'human' } as ExecutionContext;

const SALES = 'com.acme.sales';
const STORE = 'com.acme.store';
const NOTES = 'com.acme.notes';
const PRINT = { paperSize: 'A4' };

type Item = { name: string } & Record<string, unknown>;
interface Installed {
  id: string;
  apps?: Item[];
  objects?: Item[];
  pages?: Item[];
}

const document = (object: string, extra: Record<string, unknown> = {}): Item => ({
  name: 'document',
  type: 'record',
  object,
  print: PRINT,
  ...extra,
});

/** The two apps, each with its own object; a case gives each its page. */
const salesWith = (...pages: Item[]): Installed => ({
  id: SALES,
  apps: [{ name: 'sales' }],
  objects: [{ name: 'sales_invoice' }],
  pages,
});
const storeWith = (...pages: Item[]): Installed => ({
  id: STORE,
  apps: [{ name: 'store' }],
  objects: [{ name: 'store_order' }],
  pages,
});

/**
 * The registry's reads as `SchemaRegistry#getItem` declares them (ADR-0048
 * section 3.3, pinned in `packages/objectql/src/registry-get-item-own-first.test.ts`):
 * the environment's own copy of the name, then the named package's item, then
 * the first one installed.
 */
function registryOf(installed: readonly Installed[], environmentPages: readonly Item[] = []): PrintEngine['registry'] {
  const items = installed.flatMap(({ id, apps = [], objects = [], pages = [] }) =>
    Object.entries({ app: apps, object: objects, page: pages }).flatMap(([type, list]) =>
      list.map((item) => ({ type, id, item: { ...item, _packageId: id } })),
    ),
  );
  const getItem = (type: string, name: string, packageId?: string): unknown => {
    const environment = type === 'page' ? environmentPages.find((page) => page.name === name) : undefined;
    const held = items.filter((entry) => entry.type === type && entry.item.name === name);
    return environment ?? (held.find((entry) => entry.id === packageId) ?? held[0])?.item;
  };
  return { getItem, getObject: (name: string) => getItem('object', name) } as PrintEngine['registry'];
}

/** What a print of one record answered: the route the browser opened, or the refusal's `code` and `status`. */
async function print(
  registry: PrintEngine['registry'],
  request: { app: string; object: string; page?: string },
): Promise<{ route: string } | { code: unknown; status: unknown; message: string }> {
  const renderPdf = vi.fn(async (_job: { url: string }) => PDF);
  const service = new PrintService({
    placement: {
      state: 'configured',
      resolved: { placement: 'local', target: '/staged/chromium', consoleUrl: CONSOLE },
    },
    driver: { placement: 'local', probe: async () => ({ version: 'stand-in' }), renderPdf } as unknown as ChromiumDriver,
    getEngine: () => ({ findOne: async () => ({ id: 'r1' }), registry }) as unknown as PrintEngine,
    getMinter: () => ({
      mint: async () => ({
        token: 'minted-token',
        cookie: { name: 'os.session_token', value: 'minted', path: '/', httpOnly: true, secure: false },
        revoke: async () => undefined,
      }),
    }),
  });
  await service.probe();
  try {
    const out = await service.printRecordToPdf({ page: 'document', recordId: 'r1', ...request }, USER);
    expect(out.pdf).toBe(PDF);
  } catch (err) {
    const { code, status, message } = err as { code: unknown; status: unknown; message: string };
    expect(renderPdf).not.toHaveBeenCalled();
    return { code, status, message };
  }
  expect(renderPdf).toHaveBeenCalledTimes(1);
  return { route: renderPdf.mock.calls[0]![0].url.slice(CONSOLE.length) };
}

/** Run `check` with the packages installed in the order given, and in the reverse one. */
function inBothInstallOrders(
  title: string,
  installed: readonly Installed[],
  check: (registry: PrintEngine['registry']) => Promise<void>,
): void {
  for (const order of [installed, [...installed].reverse()]) {
    it(`${title} [installed: ${order.map(({ id }) => id).join(', ')}]`, () => check(registryOf(order)));
  }
}

const NOT_A_PAGE_OF_IT = { code: 'VALIDATION_ERROR', status: 400, message: expect.stringContaining('is not a record page of') };
const NO_PRINT = { code: 'VALIDATION_ERROR', status: 400, message: expect.stringContaining("does not declare 'print'") };

describe('the print door judges the page of the request\'s app (objectstack#42947)', () => {
  describe('two apps ship a print page of one name', () => {
    inBothInstallOrders(
      'each on its own object: both apps print their own record',
      [salesWith(document('sales_invoice')), storeWith(document('store_order'))],
      async (registry) => {
        expect(await print(registry, { app: STORE, object: 'store_order' })).toEqual({
          route: `/apps/${STORE}/store_order/record/r1/page/document`,
        });
        expect(await print(registry, { app: SALES, object: 'sales_invoice' })).toEqual({
          route: `/apps/${SALES}/sales_invoice/record/r1/page/document`,
        });
      },
    );

    inBothInstallOrders(
      'both on one object, one of them the default: each app prints on its own page\'s route',
      [salesWith(document('sales_invoice', { isDefault: true })), storeWith(document('sales_invoice'))],
      async (registry) => {
        expect(await print(registry, { app: STORE, object: 'sales_invoice' })).toEqual({
          route: `/apps/${STORE}/sales_invoice/record/r1/page/document`,
        });
        expect(await print(registry, { app: SALES, object: 'sales_invoice' })).toEqual({
          route: `/apps/${SALES}/sales_invoice/record/r1`,
        });
      },
    );

    inBothInstallOrders(
      'both on one object, one without print: that app is refused, the other prints',
      [salesWith(document('sales_invoice')), storeWith(document('sales_invoice', { print: undefined }))],
      async (registry) => {
        expect(await print(registry, { app: STORE, object: 'sales_invoice' })).toEqual(NO_PRINT);
        expect(await print(registry, { app: SALES, object: 'sales_invoice' })).toEqual({
          route: `/apps/${SALES}/sales_invoice/record/r1/page/document`,
        });
      },
    );

    inBothInstallOrders(
      'the request may name the app by its name, as the console\'s route may',
      [salesWith(document('sales_invoice')), storeWith(document('sales_invoice', { print: undefined }))],
      async (registry) => {
        expect(await print(registry, { app: 'store', object: 'sales_invoice' })).toEqual(NO_PRINT);
        expect(await print(registry, { app: 'sales', object: 'sales_invoice' })).toEqual({
          route: '/apps/sales/sales_invoice/record/r1/page/document',
        });
      },
    );

    inBothInstallOrders(
      'an app that opens the other app\'s record prints it on the page of that record\'s object',
      [salesWith(document('sales_invoice')), storeWith(document('store_order'))],
      async (registry) => {
        expect(await print(registry, { app: STORE, object: 'sales_invoice' })).toEqual({
          route: `/apps/${STORE}/sales_invoice/record/r1/page/document`,
        });
      },
    );

    inBothInstallOrders(
      'a page of that name on neither app\'s object is still refused',
      [salesWith(document('sales_invoice')), storeWith(document('store_order'))],
      async (registry) => {
        expect(await print(registry, { app: STORE, object: 'crm_lead' })).toEqual(NOT_A_PAGE_OF_IT);
      },
    );
  });

  describe('what printed before prints as before', () => {
    it('one app alone, named by its package id, by its name, or by a segment no app answers', async () => {
      const registry = registryOf([storeWith(document('store_order'))]);
      for (const app of [STORE, 'store', 'nowhere']) {
        expect(await print(registry, { app, object: 'store_order' })).toEqual({
          route: `/apps/${app}/store_order/record/r1/page/document`,
        });
      }
    });

    inBothInstallOrders(
      'a page another package adds for the app\'s object',
      [storeWith(), { id: NOTES, pages: [document('store_order')] }],
      async (registry) => {
        expect(await print(registry, { app: STORE, object: 'store_order' })).toEqual({
          route: `/apps/${STORE}/store_order/record/r1/page/document`,
        });
      },
    );

    it('the environment\'s own copy of the page is the one judged', async () => {
      const shipped = [storeWith(document('store_order'))];
      const request = { app: STORE, object: 'store_order' };
      expect(await print(registryOf(shipped, [document('store_order', { print: undefined })]), request)).toEqual(NO_PRINT);
      expect(await print(registryOf(shipped, [document('store_order', { isDefault: true })]), request)).toEqual({
        route: `/apps/${STORE}/store_order/record/r1`,
      });
    });

    it('a name no package holds: RESOURCE_NOT_FOUND / 404', async () => {
      const registry = registryOf([storeWith(document('store_order'))]);
      expect(await print(registry, { app: STORE, object: 'store_order', page: 'receipt' })).toMatchObject({
        code: 'RESOURCE_NOT_FOUND',
        status: 404,
      });
    });
  });
});
