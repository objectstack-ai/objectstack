// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every `<ObjectChart>` a react page of this app draws gets its rows.
 *
 * The Renewals Pipeline chart "Invoice value by status" summed the invoice's
 * `total`, which is in each invoice's own currency. The engine refuses that
 * sum unless it groups by the currency (ADR-0144 D6), so the chart showed
 * "Couldn't load chart data" to everyone who opened the page. Nothing said so
 * earlier: `os validate` checks that a chart's fields exist and that its axes
 * name the columns the aggregate returns, and both held.
 *
 * So this runs each chart's own `aggregate`, lifted out of the page source, on
 * the real engine over the app's real objects, with invoices in two currencies.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import * as objects from '../src/data/objects/index.js';
import * as pages from '../src/ui/pages/index.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

interface ChartAggregate { field?: string; function: string; groupBy: string }
interface Chart { page: string; objectName: string; aggregate: ChartAggregate; filter: unknown }

/** The selected account's id, which the page holds in its `sel` state. */
const SELECTED = 'acc_selected';

/** The `{…}` expression a JSX prop is given, evaluated with `sel` as the selected account. */
function propOf(tag: string, prop: string): unknown {
  const at = tag.indexOf(` ${prop}={`);
  if (at < 0) return undefined;
  const from = at + prop.length + 2;
  let depth = 0;
  for (let i = from; i < tag.length; i++) {
    if (tag[i] === '{') depth++;
    else if (tag[i] === '}' && --depth === 0) {
      // The expression is this app's own page source, not input.
      return new Function('sel', `return (${tag.slice(from + 1, i)});`)(SELECTED);
    }
  }
  throw new Error(`unbalanced ${prop} in ${tag}`);
}

/** Every `<ObjectChart … />` in the react pages this app ships. */
function objectCharts(): Chart[] {
  const found: Chart[] = [];
  for (const page of Object.values(pages) as Array<{ name?: string; kind?: string; source?: unknown }>) {
    if (page?.kind !== 'react' || typeof page.source !== 'string') continue;
    for (const [tag] of page.source.matchAll(/<ObjectChart\b[\s\S]*?\/>/g)) {
      const objectName = /objectName="([^"]+)"/.exec(tag)?.[1];
      const aggregate = propOf(tag, 'aggregate') as ChartAggregate | undefined;
      if (!objectName || !aggregate) throw new Error(`cannot read this chart: ${tag}`);
      found.push({ page: String(page.name), objectName, aggregate, filter: propOf(tag, 'filter') });
    }
  }
  return found;
}

const SYSTEM = { context: { userId: 'u_seed', isSystem: true } } as never;

const openEngines: ObjectQL[] = [];
afterEach(async () => {
  while (openEngines.length) {
    try { await openEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

async function boot(): Promise<ObjectQL> {
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  await driver.connect();
  const engine = new ObjectQL();
  openEngines.push(engine);
  engine.registerDriver(driver as never, true);
  await engine.init();
  const { Account, Product, Invoice, InvoiceLine } = objects;
  for (const def of [Account, Product, Invoice, InvoiceLine]) {
    engine.registry.registerObject(def as never, 'app:com.objectstack.showcase', 'showcase');
  }
  // The platform's rate table, with the columns a conversion reads.
  engine.registry.registerObject({
    name: 'sys_exchange_rate', label: 'Exchange Rate',
    fields: {
      currency: { type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency' },
      rate: { type: 'number', label: 'Rate', scale: 12, precision: 24 },
      effective_date: { type: 'date', label: 'Effective Date' },
    },
  } as never, 'test', 'test');
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  return engine;
}

/** The read `ObjectChart` asks for: one aggregation under the field's own name. */
function read(engine: ObjectQL, chart: Chart, field = chart.aggregate.field): Promise<Array<Record<string, unknown>>> {
  return engine.aggregate(chart.objectName, {
    ...(chart.filter ? { where: chart.filter } : {}),
    groupBy: [chart.aggregate.groupBy],
    aggregations: [{ function: chart.aggregate.function, field, alias: field }],
  } as never) as never;
}

describe('the charts on the react pages', () => {
  const charts = objectCharts();

  it('finds the Renewals Pipeline chart (extraction control)', () => {
    expect(charts.map((c) => `${c.page}: ${c.objectName}`)).toContain('showcase_renewals_pipeline: showcase_invoice');
  });

  for (const chart of charts) {
    it(`${chart.page}: ${chart.aggregate.function} of ${chart.objectName}.${chart.aggregate.field} by ${chart.aggregate.groupBy} is answered`, async () => {
      const engine = await boot();
      await expect(read(engine, chart)).resolves.toBeInstanceOf(Array);
    });
  }

  it('Invoice value by status adds the selected account\'s euro and dollar invoices in the home currency', async () => {
    const chart = charts.find((c) => c.page === 'showcase_renewals_pipeline')!;
    const engine = await boot();
    engine.setHomeLocalizationResolver(async () => ({ currency: 'USD' }));
    await engine.insert('sys_exchange_rate', { currency: 'EUR', rate: 0.5, effective_date: '2026-01-01' }, SYSTEM);
    await engine.insert('showcase_account', { id: SELECTED, name: 'Fabrikam', status: 'active' }, SYSTEM);
    await engine.insert('showcase_account', { id: 'acc_other', name: 'Contoso', status: 'active' }, SYSTEM);
    const product = (await engine.insert('showcase_product', { name: 'Widget' }, SYSTEM)) as { id: string };
    for (const [name, account, currency_code] of [
      ['INV-1', SELECTED, 'USD'],
      ['INV-2', SELECTED, 'EUR'],
      ['INV-3', 'acc_other', 'USD'],
    ]) {
      const invoice = (await engine.insert('showcase_invoice', {
        name, account, status: 'sent', currency_code, tax_rate: 0, issued_on: '2026-02-01', invoice_date: '2026-02-01',
      }, SYSTEM)) as { id: string };
      await engine.insert('showcase_invoice_line', {
        invoice: invoice.id, product: product.id, description: name, quantity: 1, unit_price: 100, amount: 100,
      }, SYSTEM);
    }

    // USD 100, plus EUR 100 at 0.5 euros a dollar: USD 300. Added raw it would
    // be 200, and with the other account's invoice 400.
    const rows = await read(engine, chart);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'sent', [chart.aggregate.field!]: 300 });
  });

  it('REVERSE: the same chart over the invoice\'s own-currency `total` is refused', async () => {
    const chart = charts.find((c) => c.page === 'showcase_renewals_pipeline')!;
    const engine = await boot();
    await expect(read(engine, chart, 'total')).rejects.toMatchObject({ code: 'INVALID_FIELD', status: 400, field: 'total' });
  });
});
