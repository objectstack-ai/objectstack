// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A PAID invoice is closed (ADR-0162): the invoice declares
 * `closedStates: { status: ['paid'] }`, and the platform refuses a caller's
 * write to it and to its lines with `409 RECORD_LOCKED`.
 *
 * This file used to pin three app hooks that refused adding, removing and
 * moving a line with sentences of their own. The hooks are gone; the same
 * writes are refused by the platform, with its code. Two kinds of write the
 * hooks never covered are refused now too, by design (ADR-0162 Execution
 * item 3): an edit of the paid header (where only `tax_rate`, which carries
 * `readonlyWhen`, used to be held) and an edit of a line under it (where
 * `description`, `position`, `service_start` and `receipt` used to land, and
 * `product`, `quantity` and `unit_price` were stripped). A delete of the paid
 * invoice is refused as well, where only its button was hidden.
 *
 * The harness is the production one `task-reopen-hook-refusal.test.ts` uses:
 * real `ObjectQL`, real `SqlDriver` (better-sqlite3), the app's real objects
 * and hooks. Every refusal is read twice: the error is the platform's lock
 * (`code`, `status`, `reason`), and the store is unchanged — the line count
 * and the invoice's rolled-up `total`. The draft control proves the lock is
 * about the header's status, not about lines in general, and a system write
 * (the seed's identity) is not bound.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { QuickJSScriptRunner, hookBodyRunnerFactory } from '@objectstack/runtime';

import { Account, Product, Invoice, InvoiceLine } from '../src/data/objects/index.js';
import { allHooks } from '../src/data/hooks/index.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const APP_ID = 'com.objectstack.showcase';
const PACKAGE_ID = `app:${APP_ID}`;

const openEngines: ObjectQL[] = [];
afterEach(async () => {
  while (openEngines.length) {
    try { await openEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

/** The invoice as the app declares it, or (for the REVERSE block) without `closedStates`. */
const invoiceWithoutClosedStates = (() => {
  const { closedStates: _dropped, ...rest } = Invoice as typeof Invoice & { closedStates?: unknown };
  return rest;
})();

async function bootShowcase(invoice: unknown = Invoice): Promise<ObjectQL> {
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
  for (const def of [Account, Product, invoice, InvoiceLine]) {
    engine.registry.registerObject(def as never, PACKAGE_ID, 'showcase');
  }
  await engine.syncSchemas();
  // A real `single` install's Default Organization: the system writes below
  // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
  await installDefaultOrganization(engine);
  engine.bindHooks(allHooks as never[], {
    packageId: PACKAGE_ID,
    bodyRunner: hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: APP_ID }),
  });
  return engine;
}

/** The fixture loader's identity: a system write, which the lock does not bind (the seed's own case, ADR-0162 D5). */
const SYSTEM = { context: { userId: 'u_seed', isSystem: true } };
/** An ordinary user's write: a caller, which the lock binds. */
const USER = { context: { userId: 'u_showcase' } };

interface Fixture {
  engine: ObjectQL;
  paid: string;
  draft: string;
  product: string;
  paidLine: string;
  draftLine: string;
}

/**
 * One paid and one draft invoice, each with one line. Lines go in while the
 * paid header is still a draft, then the header is marked paid, the order a
 * real invoice takes — every fixture write is a system write.
 */
async function invoicesWithLines(invoice?: unknown): Promise<Fixture> {
  const engine = await bootShowcase(invoice);
  engine.setHomeLocalizationResolver(async () => ({ currency: 'USD' }));
  const account: any = await engine.insert('showcase_account', { name: 'Contoso', status: 'active' }, SYSTEM as never);
  const product: any = await engine.insert('showcase_product', { name: 'Widget B', unit_price: 49.99 }, SYSTEM as never);
  // A line's amounts follow its invoice's currency (objectstack#36005), so a
  // line with a price needs a header with a code: a blank one refuses the line
  // `ERR_CURRENCY_CODE_REQUIRED`. A coded header projects its home amount, so
  // the bare engine is handed the home currency the showcase's `.env` pins.
  const header = async (name: string) =>
    String(((await engine.insert('showcase_invoice', { name, account: String(account.id), status: 'draft', currency_code: 'USD' }, SYSTEM as never)) as any).id);
  const paid = await header('INV-1003');
  const draft = await header('INV-1004');
  const line = async (invoice: string) =>
    String(((await engine.insert(
      'showcase_invoice_line',
      { invoice, product: String(product.id), quantity: 6, unit_price: 49.99, amount: 299.94 },
      SYSTEM as never,
    )) as any).id);
  const paidLine = await line(paid);
  const draftLine = await line(draft);
  await engine.update(
    'showcase_invoice',
    { id: paid, status: 'paid', issued_on: '2026-09-20', paid_on: '2026-10-18' },
    SYSTEM as never,
  );
  return { engine, paid, draft, product: String(product.id), paidLine, draftLine };
}

/** What a header holds: its status, its rolled-up `total`, and how many lines hang off it. */
async function headerState(engine: ObjectQL, invoice: string) {
  const row: any = (await engine.find('showcase_invoice', { where: { id: invoice } }, SYSTEM as never))[0];
  const lines = await engine.find('showcase_invoice_line', { where: { invoice } }, SYSTEM as never);
  return { status: row?.status, total: Number(row?.total), lines: lines.length };
}

/** Run a write and hand back what it threw (null if it resolved). */
const refusalOf = (write: Promise<unknown>) => write.then(() => null, (e: unknown) => e);

/**
 * The platform's closed-state refusal (ADR-0162 D8): `409 RECORD_LOCKED`, with
 * the reason it was refused — `record_closed` for the paid invoice's own
 * write, `master_closed` for a line of it.
 */
function expectRecordLocked(err: unknown, reason: 'record_closed' | 'master_closed'): void {
  expect(err, 'expected the write to be refused, but it resolved').not.toBeNull();
  const e = err as { code?: unknown; status?: unknown; reason?: unknown; lockReason?: unknown };
  expect([e.code, e.status, e.reason, e.lockReason]).toEqual(['RECORD_LOCKED', 409, reason, 'closed_state']);
}

/** A line as stored, read as system. */
async function lineRow(engine: ObjectQL, id: string) {
  return (await engine.find('showcase_invoice_line', { where: { id } }, SYSTEM as never))[0] as any;
}

const newLine = (f: Fixture, invoice: string) => ({
  invoice, product: f.product, quantity: 2, unit_price: 10, amount: 20,
});

describe('a paid invoice\'s lines are closed: adding, removing and moving one is refused RECORD_LOCKED', () => {
  it('the fixture rolls the lines up: each header totals its one line', async () => {
    const f = await invoicesWithLines();
    expect(await headerState(f.engine, f.paid)).toEqual({ status: 'paid', total: 299.94, lines: 1 });
    expect(await headerState(f.engine, f.draft)).toEqual({ status: 'draft', total: 299.94, lines: 1 });
  }, 30000);

  it('a new line under a paid header is refused, and the total does not move', async () => {
    const f = await invoicesWithLines();
    const err = await refusalOf(f.engine.insert('showcase_invoice_line', newLine(f, f.paid), USER as never));
    expectRecordLocked(err, 'master_closed');
    expect(await headerState(f.engine, f.paid)).toEqual({ status: 'paid', total: 299.94, lines: 1 });
  }, 30000);

  it('removing a line from a paid header is refused, and the total does not move', async () => {
    const f = await invoicesWithLines();
    const err = await refusalOf(f.engine.delete('showcase_invoice_line', { where: { id: f.paidLine }, context: USER.context } as never));
    expectRecordLocked(err, 'master_closed');
    expect(await headerState(f.engine, f.paid)).toEqual({ status: 'paid', total: 299.94, lines: 1 });
  }, 30000);

  it('a bulk delete reaching a paid header\'s line is refused too', async () => {
    // A predicate write is refused whole before any row is written (ADR-0162 D4).
    const f = await invoicesWithLines();
    const err = await refusalOf(
      f.engine.delete('showcase_invoice_line', { where: { invoice: f.paid }, multi: true, context: USER.context } as never),
    );
    expectRecordLocked(err, 'master_closed');
    expect(await headerState(f.engine, f.paid)).toEqual({ status: 'paid', total: 299.94, lines: 1 });
  }, 30000);

  it('moving a line ONTO a paid header is refused; both totals stay', async () => {
    const f = await invoicesWithLines();
    const err = await refusalOf(f.engine.update('showcase_invoice_line', { id: f.draftLine, invoice: f.paid }, USER as never));
    expectRecordLocked(err, 'master_closed');
    expect(await headerState(f.engine, f.paid)).toEqual({ status: 'paid', total: 299.94, lines: 1 });
    expect(await headerState(f.engine, f.draft)).toEqual({ status: 'draft', total: 299.94, lines: 1 });
  }, 30000);

  it('moving a line OFF a paid header is refused; both totals stay', async () => {
    const f = await invoicesWithLines();
    const err = await refusalOf(f.engine.update('showcase_invoice_line', { id: f.paidLine, invoice: f.draft }, USER as never));
    expectRecordLocked(err, 'master_closed');
    expect(await headerState(f.engine, f.paid)).toEqual({ status: 'paid', total: 299.94, lines: 1 });
    expect(await headerState(f.engine, f.draft)).toEqual({ status: 'draft', total: 299.94, lines: 1 });
  }, 30000);

});

describe('what changes by design: the paid header, its delete, and an edit of a line are refused too', () => {
  it('an edit of the paid header is refused whole, not only its readonlyWhen field', async () => {
    const f = await invoicesWithLines();
    const header = async () => (await f.engine.find('showcase_invoice', { where: { id: f.paid } }, SYSTEM as never))[0] as any;
    const before = await header();
    expect(before.region, 'the fixture header is not already in the region the write asks for').not.toBe('emea');
    const err = await refusalOf(f.engine.update('showcase_invoice', { id: f.paid, region: 'emea', tax_rate: 99 }, USER as never));
    expectRecordLocked(err, 'record_closed');
    const after = await header();
    expect([after.region, Number(after.tax_rate), after.status]).toEqual([before.region, Number(before.tax_rate), 'paid']);
  }, 30000);

  it('a delete of the paid invoice is refused, and its line stays', async () => {
    const f = await invoicesWithLines();
    const err = await refusalOf(f.engine.delete('showcase_invoice', { where: { id: f.paid }, context: USER.context } as never));
    expectRecordLocked(err, 'record_closed');
    expect(await headerState(f.engine, f.paid)).toEqual({ status: 'paid', total: 299.94, lines: 1 });
  }, 30000);

  it('an edit of a line under the paid header is refused whole, the fields without readonlyWhen included', async () => {
    const f = await invoicesWithLines();
    const before = await lineRow(f.engine, f.paidLine);
    const err = await refusalOf(f.engine.update(
      'showcase_invoice_line',
      { id: f.paidLine, description: 'edited after payment', position: 7, service_start: '09:30' },
      USER as never,
    ));
    expectRecordLocked(err, 'master_closed');
    const after = await lineRow(f.engine, f.paidLine);
    expect([after.description ?? null, Number(after.position), after.service_start ?? null])
      .toEqual([before.description ?? null, Number(before.position), before.service_start ?? null]);
  }, 30000);

  it('a line edit carrying a readonlyWhen field is refused whole, not stripped', async () => {
    const f = await invoicesWithLines();
    const err = await refusalOf(f.engine.update(
      'showcase_invoice_line',
      { id: f.paidLine, quantity: 99, description: 'qty change attempt' },
      USER as never,
    ));
    expectRecordLocked(err, 'master_closed');
    const after = await lineRow(f.engine, f.paidLine);
    expect([Number(after.quantity), after.description ?? null]).toEqual([6, null]);
    expect(await headerState(f.engine, f.paid)).toEqual({ status: 'paid', total: 299.94, lines: 1 });
  }, 30000);

  it('a system write is not bound: the seed\'s identity edits the paid header and adds a line', async () => {
    const f = await invoicesWithLines();
    await f.engine.update('showcase_invoice', { id: f.paid, region: 'emea' }, SYSTEM as never);
    await f.engine.insert('showcase_invoice_line', newLine(f, f.paid), SYSTEM as never);
    expect(await headerState(f.engine, f.paid)).toEqual({ status: 'paid', total: 319.94, lines: 2 });
  }, 30000);
});

describe('the draft control: a draft header\'s lines add, edit, move and remove as before', () => {
  it('a new line under a draft header lands and rolls up', async () => {
    const f = await invoicesWithLines();
    await f.engine.insert('showcase_invoice_line', newLine(f, f.draft), USER as never);
    expect(await headerState(f.engine, f.draft)).toEqual({ status: 'draft', total: 319.94, lines: 2 });
  }, 30000);

  it('removing a line from a draft header lands and rolls up', async () => {
    const f = await invoicesWithLines();
    await f.engine.delete('showcase_invoice_line', { where: { id: f.draftLine }, context: USER.context } as never);
    expect(await headerState(f.engine, f.draft)).toEqual({ status: 'draft', total: 0, lines: 0 });
  }, 30000);

  it('moving a line between two draft headers lands', async () => {
    const f = await invoicesWithLines();
    const other = String(((await f.engine.insert(
      'showcase_invoice',
      { name: 'INV-1002', account: String(((await f.engine.find('showcase_account', {}, SYSTEM as never))[0] as any).id), status: 'draft', currency_code: 'USD' },
      SYSTEM as never,
    )) as any).id);
    await f.engine.update('showcase_invoice_line', { id: f.draftLine, invoice: other }, USER as never);
    expect((await headerState(f.engine, other)).lines).toBe(1);
    expect((await headerState(f.engine, f.draft)).lines).toBe(0);
  }, 30000);

  it('an edit of a line under a draft header that leaves `invoice` alone lands', async () => {
    const f = await invoicesWithLines();
    await f.engine.update('showcase_invoice_line', { id: f.draftLine, description: 'Widget B units' }, USER as never);
    const row: any = (await f.engine.find('showcase_invoice_line', { where: { id: f.draftLine } }, SYSTEM as never))[0];
    expect(row.description).toBe('Widget B units');
  }, 30000);
});

describe('REVERSE: without the invoice\'s closedStates the same writes land — the lock is the declaration', () => {
  it('a line is added to, moved onto and removed from a paid header, and its total moves', async () => {
    const f = await invoicesWithLines(invoiceWithoutClosedStates);
    await f.engine.insert('showcase_invoice_line', newLine(f, f.paid), USER as never);
    expect(await headerState(f.engine, f.paid)).toEqual({ status: 'paid', total: 319.94, lines: 2 });
    await f.engine.update('showcase_invoice_line', { id: f.draftLine, invoice: f.paid }, USER as never);
    expect((await headerState(f.engine, f.paid)).lines).toBe(3);
    await f.engine.delete('showcase_invoice_line', { where: { id: f.paidLine }, context: USER.context } as never);
    expect((await headerState(f.engine, f.paid)).lines).toBe(2);
  }, 30000);
});
