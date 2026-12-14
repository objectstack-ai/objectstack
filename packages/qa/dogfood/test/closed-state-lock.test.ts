// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D2 to D7, D10] The closed-state lock, on a real store.
 *
 * An object declares `closedStates`; a record whose stored state is one of
 * the listed values is closed, and so are its direct `master_detail` lines.
 * Every write a system context does not make is bound: an update, a delete, a
 * line create, update, delete or move is refused `409 RECORD_LOCKED`, and a
 * many-row write is refused whole before any row is written.
 *
 * Run on SQLite (`SqlDriver`, better-sqlite3 `:memory:`) in two store shapes,
 * each pinned on its own:
 *
 *  - **probe**: the store compiles the composed `ReadableIds` semi-join leaf,
 *    so a predicate write on lines is judged by one existence statement;
 *  - **no probe**: the same store declaring `readableIdsLeaf: false` (the
 *    MongoDB and OData shape), so a predicate write on lines is judged from
 *    the write's one read of its matched rows, under the engine's per-row
 *    ceiling.
 *
 * The cascade's "removes no row" is pinned on a store with transactions and
 * on one that declares `transactionsUnsupported`.
 *
 * Ground truth is read through knex, past every engine layer.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { MAX_BULK_PER_ROW_HOOK_ROWS } from '@objectstack/spec/data';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { SysUser } from '@objectstack/platform-objects/identity';
import { changeRecordsOwner, transferUserAssignedWork } from '@objectstack/core';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const SYS = { isSystem: true, userId: 'usr_system' } as const;
const CALLER = { userId: 'usr_caller', tenantId: DEFAULT_ORGANIZATION_ID, positions: [], permissions: [] } as const;

const CUSTOMER = 'dg_cs_customer';
const CONTACT = 'dg_cs_contact';
const INVOICE = 'dg_cs_invoice';
const LINE = 'dg_cs_line';
const BUDGET = 'dg_cs_budget';
const ALLOC = 'dg_cs_alloc';
const PAYMENT = 'dg_cs_payment';

const STATUS_OPTIONS = ['draft', 'sent', 'paid', 'void'].map((v) => ({ label: v, value: v }));

const OBJECTS = [
  { name: CUSTOMER, label: 'Customer', fields: { name: { type: 'text', label: 'Name' } } },
  { name: CONTACT, label: 'Contact', fields: { name: { type: 'text', label: 'Name' } } },
  {
    name: INVOICE,
    label: 'Invoice',
    fields: {
      name: { type: 'text', label: 'Number' },
      status: { type: 'select', label: 'Status', options: STATUS_OPTIONS },
      amount: { type: 'number', label: 'Amount' },
      customer: { type: 'lookup', label: 'Customer', reference: CUSTOMER, deleteBehavior: 'cascade' },
      contact: { type: 'lookup', label: 'Contact', reference: CONTACT },
    },
    closedStates: { status: ['paid', 'void'] },
  },
  {
    name: LINE,
    label: 'Invoice line',
    fields: {
      name: { type: 'text', label: 'Description' },
      qty: { type: 'number', label: 'Quantity' },
      invoice: { type: 'master_detail', label: 'Invoice', reference: INVOICE, required: true },
    },
  },
  {
    name: BUDGET,
    label: 'Budget',
    fields: {
      name: { type: 'text', label: 'Name' },
      state: { type: 'select', label: 'State', options: [{ label: 'Open', value: 'open' }, { label: 'Frozen', value: 'frozen' }] },
    },
    closedStates: { state: ['frozen'] },
  },
  {
    // A junction under two masters: a line of both (D3).
    name: ALLOC,
    label: 'Allocation',
    fields: {
      name: { type: 'text', label: 'Name' },
      invoice: { type: 'master_detail', label: 'Invoice', reference: INVOICE, required: true },
      budget: { type: 'master_detail', label: 'Budget', reference: BUDGET, required: true },
    },
  },
];

interface Shape { readonly probe: boolean; readonly transactions: boolean }

let engine: ObjectQL;
let driver: SqlDriver;

/**
 * A payment is a LOOKUP child of the invoice, not a line: the lock does not
 * bind it, and the invoice rolls its payments up into a summary field, so a
 * payment write reaches the invoice through the engine's own recompute.
 */
const PAYMENT_OBJECT = {
  name: PAYMENT,
  label: 'Payment',
  fields: {
    name: { type: 'text', label: 'Reference' },
    paid: { type: 'number', label: 'Paid' },
    invoice: { type: 'lookup', label: 'Invoice', reference: INVOICE },
  },
};
const withPaymentSummary = (objects: typeof OBJECTS): unknown[] => [
  ...objects.map((o) => (o.name === INVOICE
    ? { ...o, fields: { ...o.fields, paid_total: { type: 'summary', label: 'Paid total', summaryOperations: { object: PAYMENT, field: 'paid', function: 'sum' } } } }
    : o)),
  PAYMENT_OBJECT,
];

async function boot(shape: Shape, extra: { recycleBin?: boolean; users?: boolean; summary?: boolean } = {}): Promise<void> {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const supports = (driver as unknown as { supports: Record<string, unknown> }).supports;
  Object.defineProperty(driver, 'supports', {
    configurable: true,
    value: { ...supports, readableIdsLeaf: shape.probe, ...(shape.transactions ? {} : { transactionsUnsupported: true }) },
  });
  engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.dogfood.closed-state-lock',
    name: 'Closed-state lock',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [...(extra.summary ? withPaymentSummary(OBJECTS) : OBJECTS), ...(extra.recycleBin ? [SysRecycleBin] : []), ...(extra.users ? [SysUser] : [])],
  } as never);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  await engine.insert(CUSTOMER, { id: 'cu1', name: 'Acme' }, { context: SYS } as never);
  await engine.insert(CONTACT, { id: 'ct1', name: 'Ada' }, { context: SYS } as never);
  for (const [id, status] of [['inv_open', 'draft'], ['inv_open2', 'sent'], ['inv_paid', 'paid'], ['inv_void', 'void']] as const) {
    await engine.insert(INVOICE, { id, name: id, status, amount: 10, customer: 'cu1', contact: 'ct1' }, { context: SYS } as never);
  }
  for (const [id, invoice] of [['l_open', 'inv_open'], ['l_open2', 'inv_open2'], ['l_paid', 'inv_paid'], ['l_paid2', 'inv_paid']] as const) {
    await engine.insert(LINE, { id, name: id, qty: 1, invoice }, { context: SYS } as never);
  }
  await engine.insert(BUDGET, { id: 'b_open', name: 'Open', state: 'open' }, { context: SYS } as never);
  await engine.insert(BUDGET, { id: 'b_frozen', name: 'Frozen', state: 'frozen' }, { context: SYS } as never);
  await engine.insert(ALLOC, { id: 'a_open', name: 'a', invoice: 'inv_open', budget: 'b_open' }, { context: SYS } as never);
  await engine.insert(ALLOC, { id: 'a_frozen', name: 'b', invoice: 'inv_open', budget: 'b_frozen' }, { context: SYS } as never);
}

afterEach(async () => {
  await engine?.destroy();
});

type Knex = (table: string) => { select: (...c: string[]) => Promise<Array<Record<string, unknown>>> };
const knex = (): Knex => (driver as unknown as { knex: Knex }).knex;

/** The table as stored: `id:col` for each row, sorted. */
async function stored(table: string, col: string): Promise<string[]> {
  const rows = await knex()(table).select('id', col);
  return rows.map((r) => `${r.id}:${r[col]}`).sort();
}

async function refusal(run: () => Promise<unknown>): Promise<{ code?: unknown; status?: unknown; reason?: unknown; blockingObject?: unknown; message?: unknown; userMessage?: unknown }> {
  try {
    await run();
  } catch (e) {
    return e as never;
  }
  throw new Error('expected the write to be refused, and it landed');
}

/**
 * [D4, D8] #38518: a refusal that could not judge the write carries the
 * catalog's opaque sentence as its `userMessage` (no default locale: en), and
 * its `message` stays the developer's sentence.
 */
function expectUnjudgedSentence(err: { userMessage?: unknown; message?: unknown }): void {
  expect(err.userMessage).toBe(BUILTIN_OPERATION_MESSAGES.en.record_closed_unjudged);
  expect(String(err.message)).toMatch(/^RECORD_LOCKED: the closed-state lock could not judge /);
}

const by = (context: unknown) => ({ context }) as never;
const multi = (where: unknown, context: unknown = CALLER) => ({ where, multi: true, context }) as never;

const SHAPES: ReadonlyArray<readonly [string, Shape]> = [
  ['a store that runs the probe', { probe: true, transactions: true }],
  ['a store that cannot run the line probe', { probe: false, transactions: true }],
];

for (const [label, shape] of SHAPES) {
  describe(`[ADR-0162 D4] the closed-state lock on ${label}`, () => {
    // ── the record itself ──────────────────────────────────────────────────
    it('a closed record refuses a by-id update, whichever field it carries; an open one takes it (control)', async () => {
      await boot(shape);
      const err = await refusal(() => engine.update(INVOICE, { id: 'inv_paid', amount: 99 }, by(CALLER)));
      expect([err.code, err.status, err.reason]).toEqual(['RECORD_LOCKED', 409, 'record_closed']);
      await engine.update(INVOICE, { id: 'inv_open', amount: 99 }, by(CALLER));
      expect(await stored(INVOICE, 'amount')).toEqual(['inv_open2:10', 'inv_open:99', 'inv_paid:10', 'inv_void:10']);
    });

    it('the state field is frozen with the rest: a caller cannot reopen a closed record', async () => {
      await boot(shape);
      const err = await refusal(() => engine.update(INVOICE, { id: 'inv_void', status: 'draft' }, by(CALLER)));
      expect(err.code).toBe('RECORD_LOCKED');
      expect(await stored(INVOICE, 'status')).toContain('inv_void:void');
    });

    it('an update that carries no field writes nothing and is not refused', async () => {
      await boot(shape);
      await engine.update(INVOICE, { id: 'inv_paid' }, by(CALLER));
    });

    it('a closed record refuses a by-id delete, and stays', async () => {
      await boot(shape);
      const err = await refusal(() => engine.delete(INVOICE, { where: { id: 'inv_paid' }, context: CALLER } as never));
      expect([err.code, err.reason]).toEqual(['RECORD_LOCKED', 'record_closed']);
      expect(await stored(INVOICE, 'status')).toContain('inv_paid:paid');
    });

    it('a predicate update that reaches one closed record is refused whole; no row changes', async () => {
      await boot(shape);
      const err = await refusal(() => engine.update(INVOICE, { amount: 7 }, multi({ amount: 10 })));
      expect([err.code, err.reason]).toEqual(['RECORD_LOCKED', 'record_closed']);
      expect(await stored(INVOICE, 'amount')).toEqual(['inv_open2:10', 'inv_open:10', 'inv_paid:10', 'inv_void:10']);
      // control: a predicate that reaches only open records lands.
      await engine.update(INVOICE, { amount: 7 }, multi({ status: { $in: ['draft', 'sent'] } }));
      expect(await stored(INVOICE, 'amount')).toEqual(['inv_open2:7', 'inv_open:7', 'inv_paid:10', 'inv_void:10']);
    });

    it('a predicate delete that reaches one closed record is refused whole; no row is removed', async () => {
      await boot(shape);
      const err = await refusal(() => engine.delete(INVOICE, multi({ customer: 'cu1' })));
      expect(err.code).toBe('RECORD_LOCKED');
      expect(await stored(INVOICE, 'status')).toHaveLength(4);
    });

    it('a create of a record in a closed state is not judged (no stored state yet)', async () => {
      await boot(shape);
      await engine.insert(INVOICE, { id: 'inv_born_paid', name: 'x', status: 'paid', amount: 1 }, by(CALLER));
      expect(await stored(INVOICE, 'status')).toContain('inv_born_paid:paid');
    });

    // ── a line of the record ──────────────────────────────────────────────
    it('a line create under a closed master is refused; under an open one it lands (control)', async () => {
      await boot(shape);
      const err = await refusal(() => engine.insert(LINE, { name: 'n', qty: 1, invoice: 'inv_paid' }, by(CALLER)));
      expect([err.code, err.reason, err.blockingObject]).toEqual(['RECORD_LOCKED', 'master_closed', INVOICE]);
      await engine.insert(LINE, { id: 'l_new', name: 'n', qty: 1, invoice: 'inv_open' }, by(CALLER));
      expect(await stored(LINE, 'invoice')).toContain('l_new:inv_open');
    });

    it('a many-row create of lines is refused whole when one row names a closed master', async () => {
      await boot(shape);
      const err = await refusal(() => engine.insert(LINE, [
        { id: 'l_a', name: 'a', qty: 1, invoice: 'inv_open' },
        { id: 'l_b', name: 'b', qty: 1, invoice: 'inv_void' },
      ], by(CALLER)));
      expect(err.code).toBe('RECORD_LOCKED');
      expect(await stored(LINE, 'invoice')).toEqual(['l_open2:inv_open2', 'l_open:inv_open', 'l_paid2:inv_paid', 'l_paid:inv_paid']);
    });

    it('a line of a closed record refuses an update and a delete', async () => {
      await boot(shape);
      expect((await refusal(() => engine.update(LINE, { id: 'l_paid', qty: 5 }, by(CALLER)))).reason).toBe('master_closed');
      expect((await refusal(() => engine.delete(LINE, { where: { id: 'l_paid' }, context: CALLER } as never))).reason).toBe('master_closed');
      expect(await stored(LINE, 'qty')).toEqual(['l_open2:1', 'l_open:1', 'l_paid2:1', 'l_paid:1']);
    });

    it('a move is refused at either end: out of a closed master, and into one; open to open lands', async () => {
      await boot(shape);
      expect((await refusal(() => engine.update(LINE, { id: 'l_paid', invoice: 'inv_open' }, by(CALLER)))).reason).toBe('master_closed');
      expect((await refusal(() => engine.update(LINE, { id: 'l_open', invoice: 'inv_paid' }, by(CALLER)))).reason).toBe('master_closed');
      await engine.update(LINE, { id: 'l_open', invoice: 'inv_open2' }, by(CALLER));
      expect(await stored(LINE, 'invoice')).toContain('l_open:inv_open2');
    });

    it('a predicate update of lines that reaches one line of a closed record is refused whole', async () => {
      await boot(shape);
      const err = await refusal(() => engine.update(LINE, { qty: 3 }, multi({ qty: 1 })));
      expect([err.code, err.reason]).toEqual(['RECORD_LOCKED', 'master_closed']);
      expect(await stored(LINE, 'qty')).toEqual(['l_open2:1', 'l_open:1', 'l_paid2:1', 'l_paid:1']);
      // control: lines of open records only.
      await engine.update(LINE, { qty: 3 }, multi({ invoice: { $in: ['inv_open', 'inv_open2'] } }));
      expect(await stored(LINE, 'qty')).toEqual(['l_open2:3', 'l_open:3', 'l_paid2:1', 'l_paid:1']);
    });

    it('a predicate delete of lines that reaches one line of a closed record is refused whole', async () => {
      await boot(shape);
      const err = await refusal(() => engine.delete(LINE, multi({ qty: 1 })));
      expect(err.reason).toBe('master_closed');
      expect(await stored(LINE, 'qty')).toHaveLength(4);
    });

    it('a predicate update that moves open lines into a closed master is refused', async () => {
      await boot(shape);
      const err = await refusal(() => engine.update(LINE, { invoice: 'inv_paid' }, multi({ invoice: 'inv_open' })));
      expect(err.reason).toBe('master_closed');
      expect(await stored(LINE, 'invoice')).toContain('l_open:inv_open');
    });

    it('a junction row is a line of both masters: closed when either is', async () => {
      await boot(shape);
      // a_frozen hangs under an open invoice and a frozen budget.
      expect((await refusal(() => engine.update(ALLOC, { id: 'a_frozen', name: 'z' }, by(CALLER)))).blockingObject).toBe(BUDGET);
      await engine.update(ALLOC, { id: 'a_open', name: 'z' }, by(CALLER));
      expect((await refusal(() => engine.update(ALLOC, { name: 'y' }, multi({ invoice: 'inv_open' })))).blockingObject).toBe(BUDGET);
    });

    it('a predicate move out of a closed master is refused whole', async () => {
      await boot(shape);
      const err = await refusal(() => engine.update(LINE, { invoice: 'inv_open' }, multi({ invoice: 'inv_paid' })));
      expect(err.reason).toBe('master_closed');
      expect((await stored(LINE, 'invoice')).filter((r) => r.endsWith(':inv_paid'))).toHaveLength(2);
    });

    it('a many-row create of records in a closed state is not judged', async () => {
      await boot(shape);
      await engine.insert(INVOICE, [
        { id: 'inv_b1', name: 'b1', status: 'paid', amount: 1 },
        { id: 'inv_b2', name: 'b2', status: 'void', amount: 1 },
      ], by(CALLER));
      expect(await stored(INVOICE, 'status')).toEqual(expect.arrayContaining(['inv_b1:paid', 'inv_b2:void']));
    });

    it('a refused write runs no before-phase hook (D10)', async () => {
      await boot(shape);
      const ran: string[] = [];
      engine.registerHook('beforeUpdate', async (ctx: { object: string }) => { ran.push(ctx.object); }, { object: [INVOICE, LINE] } as never);
      engine.registerHook('beforeDelete', async (ctx: { object: string }) => { ran.push(ctx.object); }, { object: [INVOICE, LINE] } as never);
      await refusal(() => engine.update(INVOICE, { id: 'inv_paid', amount: 1 }, by(CALLER)));
      await refusal(() => engine.update(LINE, { id: 'l_paid', qty: 1 }, by(CALLER)));
      await refusal(() => engine.update(LINE, { qty: 2 }, multi({ qty: 1 })));
      await refusal(() => engine.delete(INVOICE, { where: { id: 'inv_paid' }, context: CALLER } as never));
      await refusal(() => engine.delete(LINE, multi({ qty: 1 })));
      expect(ran).toEqual([]);
      await engine.update(INVOICE, { id: 'inv_open', amount: 1 }, by(CALLER));
      expect(ran).toEqual([INVOICE]);
    });

    it(`a predicate line write is judged ${shape.probe ? 'by one statement on the line table' : 'from the matched rows and one read of their masters'}`, async () => {
      await boot(shape);
      const seen: string[] = [];
      const find = driver.find.bind(driver);
      (driver as unknown as { find: typeof find }).find = (async (object: string, ast: unknown, opts: unknown) => {
        seen.push(object);
        return find(object as never, ast as never, opts as never);
      }) as typeof find;
      await engine.update(LINE, { qty: 8 }, multi({ invoice: 'inv_open' }));
      if (shape.probe) {
        expect(seen.filter((o) => o === INVOICE)).toEqual([]);
        expect(seen.filter((o) => o === LINE)).toHaveLength(1);
      } else {
        expect(seen.filter((o) => o === LINE)).toHaveLength(1);
        expect(seen.filter((o) => o === INVOICE)).toHaveLength(1);
      }
    });

    // ── what cannot be judged (D4) ─────────────────────────────────────────
    it('cannot judge: a line write that names its master by something that is not one id', async () => {
      await boot(shape);
      const err = await refusal(() => engine.insert(LINE, { name: 'n', qty: 1, invoice: { id: 'inv_open' } }, by(CALLER)));
      expect([err.code, err.reason]).toEqual(['RECORD_LOCKED', 'cannot_judge']);
      expectUnjudgedSentence(err);
    });

    it('cannot judge: a read of the state that fails', async () => {
      await boot(shape);
      const find = driver.find.bind(driver);
      (driver as unknown as { find: typeof find }).find = (async (object: string, ast: unknown, opts: unknown) => {
        // The lock's probe of the master carries the closed predicate in its where.
        if (object === INVOICE && JSON.stringify((ast as { where?: unknown })?.where ?? null).includes('"paid"')) throw new Error('store unavailable');
        return find(object as never, ast as never, opts as never);
      }) as typeof find;
      const err = await refusal(() => engine.update(LINE, { id: 'l_open', qty: 9 }, by(CALLER)));
      expect([err.code, err.reason]).toEqual(['RECORD_LOCKED', 'cannot_judge']);
      expectUnjudgedSentence(err);
      expect(await stored(LINE, 'qty')).toContain('l_open:1');
    });

    // ── the write that closes, and who is bound (D4 ▲, D5) ─────────────────
    it('a write that closes an open record lands whole with its other fields; the next write is refused', async () => {
      await boot(shape);
      await engine.update(INVOICE, { id: 'inv_open', status: 'paid', amount: 42 }, by(CALLER));
      expect(await stored(INVOICE, 'amount')).toContain('inv_open:42');
      expect(await stored(INVOICE, 'status')).toContain('inv_open:paid');
      expect((await refusal(() => engine.update(INVOICE, { id: 'inv_open', amount: 43 }, by(CALLER)))).code).toBe('RECORD_LOCKED');
      expect((await refusal(() => engine.insert(LINE, { name: 'late', qty: 1, invoice: 'inv_open' }, by(CALLER)))).code).toBe('RECORD_LOCKED');
    });

    it('a write with no principal (no context at all) is refused', async () => {
      await boot(shape);
      expect((await refusal(() => engine.update(INVOICE, { id: 'inv_paid', amount: 1 }))).code).toBe('RECORD_LOCKED');
      expect((await refusal(() => engine.update(LINE, { id: 'l_paid', qty: 2 }))).code).toBe('RECORD_LOCKED');
    });

    it('a system context writes and deletes a closed record and its lines', async () => {
      await boot(shape);
      await engine.update(INVOICE, { id: 'inv_paid', amount: 5 }, by(SYS));
      await engine.update(LINE, { id: 'l_paid', qty: 5 }, by(SYS));
      await engine.update(LINE, { qty: 6 }, multi({ invoice: 'inv_paid' }, SYS));
      await engine.insert(LINE, { id: 'l_sys', name: 's', qty: 1, invoice: 'inv_paid' }, by(SYS));
      await engine.delete(INVOICE, { where: { id: 'inv_paid' }, context: SYS } as never);
      expect(await stored(INVOICE, 'status')).not.toContain('inv_paid:paid');
      expect((await stored(LINE, 'invoice')).filter((r) => r.endsWith(':inv_paid'))).toEqual([]);
    });

    // ── the delete's cascade (D6) and the referential clear (D7) ───────────
    it('a delete whose cascade reaches a closed record removes no row, and names the object in the way', async () => {
      await boot(shape);
      const err = await refusal(() => engine.delete(CUSTOMER, { where: { id: 'cu1' }, context: CALLER } as never));
      expect([err.code, err.reason, err.blockingObject]).toEqual(['RECORD_LOCKED', 'cascade_reaches_closed', INVOICE]);
      expect(await stored(CUSTOMER, 'name')).toEqual(['cu1:Acme']);
      expect(await stored(INVOICE, 'status')).toHaveLength(4);
      expect(await stored(LINE, 'qty')).toHaveLength(4);
      // a system context deletes, its cascade with it.
      await engine.delete(CUSTOMER, { where: { id: 'cu1' }, context: SYS } as never);
      expect(await stored(INVOICE, 'status')).toEqual([]);
    });

    it(`a cascade that reaches a line of a closed record is refused, ${shape.probe ? 'by one probe on the line table' : 'from the lines\' keys and one probe of their masters'}`, async () => {
      await boot(shape);
      const seen: Array<{ object: string; where: string; fields: unknown }> = [];
      const find = driver.find.bind(driver);
      (driver as unknown as { find: typeof find }).find = (async (object: string, ast: unknown, opts: unknown) => {
        const a = ast as { where?: unknown; fields?: unknown };
        seen.push({ object, where: JSON.stringify(a.where ?? null), fields: a.fields });
        return find(object as never, ast as never, opts as never);
      }) as typeof find;
      // inv_open is open; its cascade reaches a_frozen, a line of the frozen budget.
      const err = await refusal(() => engine.delete(INVOICE, { where: { id: 'inv_open' }, context: CALLER } as never));
      expect([err.code, err.reason, err.blockingObject]).toEqual(['RECORD_LOCKED', 'cascade_reaches_closed', BUDGET]);
      expect(await stored(INVOICE, 'status')).toContain('inv_open:draft');
      expect(await stored(ALLOC, 'budget')).toEqual(['a_frozen:b_frozen', 'a_open:b_open']);
      const budgetReads = seen.filter((r) => r.object === BUDGET);
      if (shape.probe) {
        expect(budgetReads).toEqual([]);
      } else {
        // The masters are asked of the store: the closed predicate rides the
        // probe's where, and only the id comes back.
        expect(budgetReads).toHaveLength(1);
        expect(budgetReads[0].where).toContain('frozen');
        expect(budgetReads[0].fields).toEqual(['id']);
      }
    });

    it('cannot judge: a delete whose cascade\'s read of the state fails removes no row', async () => {
      await boot(shape);
      const find = driver.find.bind(driver);
      (driver as unknown as { find: typeof find }).find = (async (object: string, ast: unknown, opts: unknown) => {
        // The cascade's probe of the invoices it reaches carries the closed predicate in its where.
        if (object === INVOICE && JSON.stringify((ast as { where?: unknown })?.where ?? null).includes('"paid"')) throw new Error('store unavailable');
        return find(object as never, ast as never, opts as never);
      }) as typeof find;
      const err = await refusal(() => engine.delete(CUSTOMER, { where: { id: 'cu1' }, context: CALLER } as never));
      expect([err.code, err.reason]).toEqual(['RECORD_LOCKED', 'cannot_judge']);
      expectUnjudgedSentence(err);
      expect(await stored(CUSTOMER, 'name')).toEqual(['cu1:Acme']);
      expect(await stored(INVOICE, 'status')).toHaveLength(4);
    });

    it('a referential clear lands on a closed record: exactly the cleared field', async () => {
      await boot(shape);
      await engine.delete(CONTACT, { where: { id: 'ct1' }, context: CALLER } as never);
      expect(await stored(INVOICE, 'contact')).toEqual(['inv_open2:null', 'inv_open:null', 'inv_paid:null', 'inv_void:null']);
      expect(await stored(INVOICE, 'status')).toContain('inv_paid:paid');
    });
  });
}

describe('[ADR-0162 D4] the per-row ceiling on a store that cannot run the line probe', () => {
  const seedLines = async (count: number) => {
    const rows = Array.from({ length: count }, (_, i) => ({
      id: `bulk_${i}`, name: 'bulk', qty: 4, invoice: 'inv_open', organization_id: DEFAULT_ORGANIZATION_ID,
    }));
    const k = (driver as unknown as { knex: (t: string) => { insert: (r: unknown[]) => Promise<unknown> } }).knex;
    for (let i = 0; i < rows.length; i += 400) await k(LINE).insert(rows.slice(i, i + 400));
  };

  it('a predicate line write whose matched rows pass the ceiling cannot be judged, and is refused', async () => {
    await boot({ probe: false, transactions: true });
    await seedLines(MAX_BULK_PER_ROW_HOOK_ROWS + 1);
    const err = await refusal(() => engine.update(LINE, { qty: 5 }, multi({ qty: 4 })));
    expect([err.code, err.reason]).toEqual(['RECORD_LOCKED', 'cannot_judge']);
    expectUnjudgedSentence(err);
    expect(String(err.message)).toContain(String(MAX_BULK_PER_ROW_HOOK_ROWS));
  }, 60_000);

  it('CONTROL: the same write on a store that runs the probe is judged by one statement and lands', async () => {
    await boot({ probe: true, transactions: true });
    await seedLines(MAX_BULK_PER_ROW_HOOK_ROWS + 1);
    await engine.update(LINE, { qty: 5 }, multi({ qty: 4 }));
    const rows = await knex()(LINE).select('id', 'qty');
    expect(rows.filter((r) => r.qty === 5)).toHaveLength(MAX_BULK_PER_ROW_HOOK_ROWS + 1);
  }, 60_000);
});

describe('[ADR-0162 D6] a refused cascade removes no row, with and without transactions', () => {
  for (const transactions of [true, false]) {
    it(`on a store ${transactions ? 'with' : 'without'} transactions`, async () => {
      await boot({ probe: true, transactions });
      const before = [await stored(CUSTOMER, 'name'), await stored(INVOICE, 'status'), await stored(LINE, 'qty')];
      expect((await refusal(() => engine.delete(CUSTOMER, { where: { id: 'cu1' }, context: CALLER } as never))).reason).toBe('cascade_reaches_closed');
      expect([await stored(CUSTOMER, 'name'), await stored(INVOICE, 'status'), await stored(LINE, 'qty')]).toEqual(before);
    });
  }
});

describe('[ADR-0162 D7] restore', () => {
  const entryFor = async (object: string, id: string): Promise<string> => {
    const rows = await knex()('sys_recycle_bin').select('id', 'object_name', 'record_id');
    const hit = rows.find((r) => r.object_name === object && r.record_id === id);
    if (!hit) throw new Error(`no recycle-bin entry for ${object}/${id}`);
    return String(hit.id);
  };

  it('refuses to put a line back under a live closed master that is not part of the entry; a system context restores', async () => {
    await boot({ probe: true, transactions: true }, { recycleBin: true });
    await engine.delete(LINE, { where: { id: 'l_open' }, context: CALLER } as never);
    await engine.update(INVOICE, { id: 'inv_open', status: 'paid' }, by(CALLER));
    const entry = await entryFor(LINE, 'l_open');
    const err = await refusal(() => engine.restore(entry, { context: CALLER } as never));
    expect([err.code, err.reason, err.blockingObject]).toEqual(['RECORD_LOCKED', 'master_closed', INVOICE]);
    expect(await stored(LINE, 'invoice')).not.toContain('l_open:inv_open');
    await engine.restore(entry, { context: SYS } as never);
    expect(await stored(LINE, 'invoice')).toContain('l_open:inv_open');
  });

  it('an entry comes back as it stood, closed or not: a closed record restored with its lines', async () => {
    await boot({ probe: true, transactions: true }, { recycleBin: true });
    await engine.delete(INVOICE, { where: { id: 'inv_paid' }, context: SYS } as never);
    const entry = await entryFor(INVOICE, 'inv_paid');
    await engine.restore(entry, { context: SYS } as never);
    expect(await stored(INVOICE, 'status')).toContain('inv_paid:paid');
    expect((await stored(LINE, 'invoice')).filter((r) => r.endsWith(':inv_paid'))).toHaveLength(2);
  });

  it('cannot judge: a restore whose read of the live master\'s state fails puts nothing back', async () => {
    await boot({ probe: true, transactions: true }, { recycleBin: true });
    await engine.delete(LINE, { where: { id: 'l_open' }, context: CALLER } as never);
    const entry = await entryFor(LINE, 'l_open');
    const find = driver.find.bind(driver);
    (driver as unknown as { find: typeof find }).find = (async (object: string, ast: unknown, opts: unknown) => {
      // The restore's probe of the live master carries the closed predicate in its where.
      if (object === INVOICE && JSON.stringify((ast as { where?: unknown })?.where ?? null).includes('"paid"')) throw new Error('store unavailable');
      return find(object as never, ast as never, opts as never);
    }) as typeof find;
    const err = await refusal(() => engine.restore(entry, { context: CALLER } as never));
    expect([err.code, err.reason]).toEqual(['RECORD_LOCKED', 'cannot_judge']);
    expectUnjudgedSentence(err);
    expect(await stored(LINE, 'invoice')).not.toContain('l_open:inv_open');
  });

  it('CONTROL: a line restored under an open master lands for the caller', async () => {
    await boot({ probe: true, transactions: true }, { recycleBin: true });
    await engine.delete(LINE, { where: { id: 'l_open' }, context: CALLER } as never);
    await engine.restore(await entryFor(LINE, 'l_open'), { context: CALLER } as never);
    expect(await stored(LINE, 'invoice')).toContain('l_open:inv_open');
  });
});

describe('[ADR-0162 D5] engine-derived writes that reach a closed record', () => {
  it('the summary recompute writes the closed invoice in a system context, and lands', async () => {
    await boot({ probe: true, transactions: true }, { summary: true });
    // The caller writes a payment (a lookup child, not a line): the write is
    // free, and the roll-up onto inv_paid is the engine's own write.
    await engine.insert(PAYMENT, { id: 'p1', name: 'p1', paid: 7, invoice: 'inv_paid' }, by(CALLER));
    expect(await stored(INVOICE, 'paid_total')).toContain('inv_paid:7');
    // The caller's own write of that field on the closed invoice is still refused.
    expect((await refusal(() => engine.update(INVOICE, { id: 'inv_paid', amount: 11 }, by(CALLER)))).code).toBe('RECORD_LOCKED');
  });

  it('the recycle-bin relink puts a cleared reference back on a closed record, for the caller', async () => {
    await boot({ probe: true, transactions: true }, { recycleBin: true });
    await engine.delete(CONTACT, { where: { id: 'ct1' }, context: CALLER } as never);
    expect(await stored(INVOICE, 'contact')).toContain('inv_paid:null');
    const rows = await knex()('sys_recycle_bin').select('id', 'object_name', 'record_id');
    const entry = rows.find((r) => r.object_name === CONTACT && r.record_id === 'ct1');
    await engine.restore(String(entry?.id), { context: CALLER } as never);
    expect(await stored(INVOICE, 'contact')).toEqual(['inv_open2:ct1', 'inv_open:ct1', 'inv_paid:ct1', 'inv_void:ct1']);
    expect(await stored(INVOICE, 'status')).toContain('inv_paid:paid');
  });
});

describe('[ADR-0162 D10] free when not declared, and a master the write names', () => {
  it('an object that neither declares the key nor is a line of one reads nothing extra', async () => {
    await boot({ probe: true, transactions: true });
    const seen: string[] = [];
    const find = driver.find.bind(driver);
    (driver as unknown as { find: typeof find }).find = (async (object: string, ast: unknown, opts: unknown) => {
      seen.push(object);
      return find(object as never, ast as never, opts as never);
    }) as typeof find;
    await engine.update(CUSTOMER, { id: 'cu1', name: 'Acme 2' }, by(CALLER));
    await engine.update(CUSTOMER, { name: 'Acme 3' }, multi({ id: 'cu1' }));
    expect(seen.filter((o) => o === INVOICE || o === BUDGET)).toEqual([]);
  });

  it('a master a beforeInsert hook supplies is not judged by the lock (the lock runs before the hooks)', async () => {
    await boot({ probe: true, transactions: true });
    engine.registerHook('beforeInsert', (async (ctx: { input: { data: Record<string, unknown> } }) => {
      if (ctx.input.data.name === 'hooked') ctx.input.data.invoice = 'inv_paid';
    }) as never, { object: LINE } as never);
    await engine.insert(LINE, { id: 'l_hooked', name: 'hooked', qty: 1, invoice: 'inv_open' }, by(CALLER));
    expect(await stored(LINE, 'invoice')).toContain('l_hooked:inv_paid');
  });
});

describe('[ADR-0162 D7] Change Owner and the hand-over of a user\'s work are bound like any edit', () => {
  const seedUsers = async () => {
    for (const id of ['usr_a', 'usr_b']) {
      await engine.insert('sys_user', { id, name: id, email: `${id}@example.com` }, { context: SYS } as never);
    }
    for (const id of ['inv_open', 'inv_paid', 'inv_void']) await engine.update(INVOICE, { id, owner_id: 'usr_a' }, by(SYS));
    for (const id of ['l_open', 'l_paid']) await engine.update(LINE, { id, owner_id: 'usr_a' }, by(SYS));
  };

  it('the bulk form moves the open records and lists each closed one among its failures, with RECORD_LOCKED', async () => {
    await boot({ probe: true, transactions: true }, { users: true });
    await seedUsers();
    const report = await changeRecordsOwner(engine as never, INVOICE, ['inv_open', 'inv_paid', 'inv_void'], { ownerId: 'usr_b' }, CALLER);
    expect(report.updated).toBe(1);
    expect(report.failed).toBe(2);
    expect(report.failures.map((f: { id: unknown; code?: unknown }) => [f.id, f.code])).toEqual([
      ['inv_paid', 'RECORD_LOCKED'],
      ['inv_void', 'RECORD_LOCKED'],
    ]);
    expect(await stored(INVOICE, 'owner_id')).toEqual(['inv_open2:null', 'inv_open:usr_b', 'inv_paid:usr_a', 'inv_void:usr_a']);
  });

  it('a line of a closed record keeps its owner the same way', async () => {
    await boot({ probe: true, transactions: true }, { users: true });
    await seedUsers();
    const report = await changeRecordsOwner(engine as never, LINE, ['l_open', 'l_paid'], { ownerId: 'usr_b' }, CALLER);
    expect(report.failures.map((f: { id: unknown; code?: unknown }) => [f.id, f.code])).toEqual([['l_paid', 'RECORD_LOCKED']]);
  });

  it('the hand-over of a user\'s work leaves the closed records with that user and counts them among the failures', async () => {
    await boot({ probe: true, transactions: true }, { users: true });
    await seedUsers();
    const report = await transferUserAssignedWork(engine as never, 'usr_a', 'usr_b', CALLER, { objects: [INVOICE] });
    const invoice = report.objects.find((o: { object: string }) => o.object === INVOICE)!;
    expect([invoice.updated, invoice.failed]).toEqual([1, 2]);
    expect(invoice.failures.every((f: { code?: unknown }) => f.code === 'RECORD_LOCKED')).toBe(true);
    expect(await stored(INVOICE, 'owner_id')).toEqual(['inv_open2:null', 'inv_open:usr_b', 'inv_paid:usr_a', 'inv_void:usr_a']);
  });

  it('CONTROL: a system context changes the owner of a closed record', async () => {
    await boot({ probe: true, transactions: true }, { users: true });
    await seedUsers();
    const report = await changeRecordsOwner(engine as never, INVOICE, ['inv_paid'], { ownerId: 'usr_b' }, SYS);
    expect([report.updated, report.failed]).toEqual([1, 0]);
  });
});
