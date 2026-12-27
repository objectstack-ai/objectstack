// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0162 D8, D10] The closed-state refusal on the wire, on a real boot.
//
// ## The composition
//
// `bootStack` with the real `SecurityPlugin`, `ObjectQL`, SQL driver, REST and
// auth layers. Three synthetic objects: an invoice that closes at `settled`,
// its `master_detail` line, and a customer whose delete cascades to its
// invoices. A fourth, a private note that closes at `done`, carries the
// row-access case. Every row is written through the doors by the principals
// below, so each carries its organization and owner as a real write does.
//
// Principals, by permission set:
//
//   - the writer: create, read, edit and delete on every object;
//   - the withheld writer: the same, with the invoice's title field
//     `readable: false` (field-level security);
//   - the reader: read only on the invoice (the object permission refuses an
//     edit), and edit on the note it does not own (row access refuses it).
//
// ## What is asserted, by class
//
// - The person-facing member: a refused write carries `userMessage`, the
//   catalog's sentence in the caller's language, and the wire's `error` reads
//   the same sentence. Neither names an API name, a record id or a state value.
// - The title is the one the writer would be served (D8): the titled form for
//   the writer, the label form for the withheld writer, whose read of the same
//   record does not carry the title field (the control that the field is
//   really withheld).
// - A line write names the master by its label alone (D8).
// - A delete refused for what it would also remove names the record asked to
//   be deleted and the label of the object in the way (D6, D8). Its untitled
//   form is pinned at the engine (closed-state-refusal-sentence.test.ts).
// - D10 at the security layer: a caller the object permission or the row
//   access refuses gets the same answer on a closed record as on an open one,
//   status and body.
//
// What the wire relays of the refusal's other members is measured and pinned
// too: the developer sentence (API names) stays off the wire, and so do the
// lock's own `reason` / `lockReason` members (D8: nothing machine-readable in
// the refusal names the producer).

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { catalogPermissionSet } from './catalog-permission-set.js';

const INVOICE = 'csr_invoice';
const LINE = 'csr_line';
const CUSTOMER = 'csr_customer';
const NOTE = 'csr_note';
const SYS = { context: { isSystem: true } } as const;

/** Synthetic titles: words no sentence of the catalog contains. */
const T = {
  closedInvoice: 'Northwind March',
  openInvoice: 'Fabrikam April',
  customer: 'Contoso Holdings',
  otherCustomer: 'Litware Group',
} as const;

const Invoice = ObjectSchema.create({
  name: INVOICE,
  label: 'Invoice',
  pluralLabel: 'Invoices',
  sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Number', required: true }),
    status: Field.select({ label: 'Status', options: [{ label: 'Draft', value: 'draft' }, { label: 'Settled', value: 'settled' }] }),
    amount: Field.number({ label: 'Amount' }),
    customer: Field.lookup(CUSTOMER, { label: 'Customer', deleteBehavior: 'cascade' }),
  },
  closedStates: { status: ['settled'] },
});

const Line = ObjectSchema.create({
  name: LINE,
  label: 'Invoice line',
  pluralLabel: 'Invoice lines',
  sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Description', required: true }),
    qty: Field.number({ label: 'Quantity' }),
    invoice: Field.masterDetail(INVOICE, { label: 'Invoice', required: true }),
  },
});

const Customer = ObjectSchema.create({
  name: CUSTOMER,
  label: 'Customer',
  pluralLabel: 'Customers',
  sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name', required: true }) },
});

const Note = ObjectSchema.create({
  name: NOTE,
  label: 'Note',
  pluralLabel: 'Notes',
  sharingModel: 'private',
  fields: {
    name: Field.text({ label: 'Subject', required: true }),
    state: Field.select({ label: 'State', options: [{ label: 'Open', value: 'open' }, { label: 'Done', value: 'done' }] }),
  },
  closedStates: { state: ['done'] },
});

const fixtureStack = defineStack({
  manifest: {
    id: 'com.dogfood.closed-state-refusal',
    namespace: 'csr',
    version: '0.0.0',
    type: 'app',
    name: 'Closed-state refusal fixture',
    description: 'An invoice that closes, its lines, a customer that cascades to it, and a private note that closes.',
  },
  objects: [Invoice, Line, Customer, Note],
});

const FULL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } as const;
const writerSet = PermissionSetSchema.parse({
  name: 'csr_writer',
  label: 'Closed-state writer',
  objects: { [INVOICE]: FULL, [LINE]: FULL, [CUSTOMER]: FULL, [NOTE]: FULL },
});
const withheldSet = PermissionSetSchema.parse({
  name: 'csr_withheld',
  label: 'Closed-state writer, invoice title withheld',
  objects: { [INVOICE]: FULL, [LINE]: FULL, [CUSTOMER]: FULL, [NOTE]: FULL },
  fields: {
    [`${INVOICE}.name`]: { readable: false, editable: false },
  },
});
const readerSet = PermissionSetSchema.parse({
  name: 'csr_reader',
  label: 'Closed-state reader',
  objects: {
    [INVOICE]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
    [NOTE]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true },
  },
});

const PRINCIPALS = { writer: writerSet.name, withheld: withheldSet.name, reader: readerSet.name } as const;
type Who = keyof typeof PRINCIPALS;

const en = BUILTIN_OPERATION_MESSAGES.en;
const fill = (template: string, params: Record<string, string>) =>
  template.replace(/\{\{(\w+)\}\}/g, (m, k: string) => params[k] ?? m);

interface Answer {
  status: number;
  body: Record<string, any>;
}

describe('[ADR-0162 D8, D10] the closed-state refusal on the wire', () => {
  let stack: VerifyStack;
  let ql: any;
  const token: Record<Who | 'admin', string> = {} as never;
  const id: Record<string, string> = {};
  /** Every value a person-facing string must not carry: API names, ids, state values. */
  const forbidden = (): string[] => [INVOICE, LINE, CUSTOMER, NOTE, 'csr_', 'settled', 'closedStates', ...Object.values(id)];

  const call = async (who: Who | 'admin', method: string, path: string, body?: unknown, locale?: string): Promise<Answer> => {
    const res = await stack.api(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token[who]}`,
        ...(locale ? { 'Accept-Language': locale } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : {} };
  };
  const created = async (who: Who | 'admin', object: string, body: Record<string, unknown>): Promise<string> => {
    const a = await call(who, 'POST', `/data/${object}`, body);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    return String(a.body?.id ?? a.body?.record?.id ?? '');
  };
  /** The two person-facing strings of a refusal, and what neither may carry. */
  const personFacing = (a: Answer): string => {
    expect(a.status, JSON.stringify(a.body)).toBe(409);
    expect(a.body.code).toBe('RECORD_LOCKED');
    expect(typeof a.body.userMessage, JSON.stringify(a.body)).toBe('string');
    expect(a.body.error, 'the wire\'s `error` reads the same sentence').toBe(a.body.userMessage);
    for (const value of forbidden()) {
      expect(a.body.userMessage, `userMessage carries ${value}`).not.toContain(value);
      expect(a.body.error, `error carries ${value}`).not.toContain(value);
    }
    // [#44310] The fixture closes on `settled`: the sentence does not call that "closed".
    expect(a.body.userMessage).not.toMatch(/closed/i);
    return a.body.userMessage as string;
  };

  beforeAll(async () => {
    stack = await bootStack(fixtureStack as unknown as Parameters<typeof bootStack>[0], {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, writerSet, withheldSet, readerSet],
        fallbackPermissionSet: readerSet.name,
      }),
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    const idOf = async (email: string) =>
      String((await ql.findOne('sys_user', { where: { email }, context: { isSystem: true } }))?.id ?? '');
    token.admin = await stack.signIn();
    for (const who of Object.keys(PRINCIPALS) as Who[]) {
      const email = `csr-${who}@verify.test`;
      token[who] = await stack.signUp(email);
      const userId = await idOf(email);
      id[`${who}User`] = userId;
      expect(await catalogPermissionSet(ql, PRINCIPALS[who]), PRINCIPALS[who]).toBeTruthy();
      await ql.insert('sys_user_permission_set', { user_id: userId, permission_set: PRINCIPALS[who] }, SYS);
    }

    // Every row through the doors. Lines are added while their invoice is
    // open; the closing write lands whole (D4) and closes it.
    id.customer = await created('writer', CUSTOMER, { name: T.customer });
    id.otherCustomer = await created('writer', CUSTOMER, { name: T.otherCustomer });
    id.closedInvoice = await created('writer', INVOICE, { name: T.closedInvoice, status: 'draft', amount: 10, customer: id.customer });
    id.openInvoice = await created('writer', INVOICE, { name: T.openInvoice, status: 'draft', amount: 10, customer: id.otherCustomer });
    id.closedLine = await created('writer', LINE, { name: 'Widgets', qty: 1, invoice: id.closedInvoice });
    id.openLine = await created('writer', LINE, { name: 'Gadgets', qty: 1, invoice: id.openInvoice });
    const closing = await call('writer', 'PATCH', `/data/${INVOICE}/${id.closedInvoice}`, { status: 'settled', amount: 12 });
    expect(closing.status, JSON.stringify(closing.body)).toBe(200);
    // Notes owned by the administrator: private to the reader, who may edit the object.
    id.closedNote = await created('admin', NOTE, { name: 'Quarter close', state: 'open' });
    id.openNote = await created('admin', NOTE, { name: 'Quarter plan', state: 'open' });
    expect((await call('admin', 'PATCH', `/data/${NOTE}/${id.closedNote}`, { state: 'done' })).status).toBe(200);

    // The scene is real: the withheld writer is served the invoice without
    // its title field, the writer with it.
    const read = async (who: Who) => (await call(who, 'GET', `/data/${INVOICE}/${id.closedInvoice}`)).body;
    const withheld = read('withheld');
    const writer = read('writer');
    const w = (await withheld).record ?? (await withheld);
    const v = (await writer).record ?? (await writer);
    expect('name' in w, 'the withheld writer is served no title field').toBe(false);
    expect(v.name).toBe(T.closedInvoice);
  }, 180_000);

  afterAll(async () => {
    if (stack) await stack.stop();
  });

  it('an update of a closed record names it by the title the writer is served, in userMessage and error alike', async () => {
    const a = await call('writer', 'PATCH', `/data/${INVOICE}/${id.closedInvoice}`, { amount: 99 });
    expect(personFacing(a)).toBe(fill(en.record_closed, { object: 'Invoice', title: T.closedInvoice }));
  });

  it('a writer whose field permissions withhold the title field is told the label form, never the stored title', async () => {
    const a = await call('withheld', 'PATCH', `/data/${INVOICE}/${id.closedInvoice}`, { amount: 99 });
    const sentence = personFacing(a);
    expect(sentence).toBe(fill(en.record_closed_untitled, { object: 'Invoice' }));
    expect(sentence).not.toContain(T.closedInvoice);
  });

  it('a delete of a closed record answers the same sentence family', async () => {
    const a = await call('writer', 'DELETE', `/data/${INVOICE}/${id.closedInvoice}`);
    expect(personFacing(a)).toBe(fill(en.record_closed, { object: 'Invoice', title: T.closedInvoice }));
  });

  it('a line write names the master by its label alone: an update in place, and a new line', async () => {
    const update = await call('writer', 'PATCH', `/data/${LINE}/${id.closedLine}`, { qty: 5 });
    expect(personFacing(update)).toBe(fill(en.record_closed_untitled, { object: 'Invoice' }));
    const create = await call('writer', 'POST', `/data/${LINE}`, { name: 'Extra', qty: 1, invoice: id.closedInvoice });
    expect(personFacing(create)).toBe(fill(en.record_closed_untitled, { object: 'Invoice' }));
  });

  it('a delete refused for what it would also remove names the record asked to be deleted and the object in the way', async () => {
    const writer = await call('writer', 'DELETE', `/data/${CUSTOMER}/${id.customer}`);
    expect(personFacing(writer)).toBe(fill(en.record_closed_delete_blocked, { object: 'Customer', title: T.customer, blockingObject: 'Invoice' }));
    // The untitled form (root title not served) is pinned at the engine in
    // closed-state-refusal-sentence.test.ts: on this wire a writer whose
    // field permissions withhold the customer's title field is refused the
    // delete of its own customer by the security layer before the engine is
    // reached (reported out of scope).
    // Nothing was removed.
    expect((await call('writer', 'GET', `/data/${INVOICE}/${id.closedInvoice}`)).status).toBe(200);
    expect((await call('writer', 'GET', `/data/${CUSTOMER}/${id.customer}`)).status).toBe(200);
  });

  it('answers in the caller\'s language', async () => {
    const a = await call('writer', 'PATCH', `/data/${INVOICE}/${id.closedInvoice}`, { amount: 99 }, 'zh-CN');
    expect(personFacing(a)).toBe(fill(BUILTIN_OPERATION_MESSAGES['zh-CN'].record_closed, { object: 'Invoice', title: T.closedInvoice }));
  });

  it('relays neither the developer sentence nor the lock\'s own members', async () => {
    const a = await call('writer', 'PATCH', `/data/${INVOICE}/${id.closedInvoice}`, { amount: 99 });
    personFacing(a);
    const wire = JSON.stringify(a.body);
    expect(wire).not.toContain('closedStates');
    expect(a.body).not.toHaveProperty('developerMessage');
    expect(a.body).not.toHaveProperty('reason');
    expect(a.body).not.toHaveProperty('lockReason');
    expect(a.body).not.toHaveProperty('blockingObject');
  });

  it('D10: a caller the object permission refuses gets the same answer on a closed record as on an open one', async () => {
    const closed = await call('reader', 'PATCH', `/data/${INVOICE}/${id.closedInvoice}`, { amount: 1 });
    const open = await call('reader', 'PATCH', `/data/${INVOICE}/${id.openInvoice}`, { amount: 1 });
    expect(closed.status).toBe(403);
    expect(closed.body.code).toBe('PERMISSION_DENIED');
    expect(closed).toEqual(open);
    const closedDelete = await call('reader', 'DELETE', `/data/${INVOICE}/${id.closedInvoice}`);
    const openDelete = await call('reader', 'DELETE', `/data/${INVOICE}/${id.openInvoice}`);
    expect(closedDelete.status).toBe(403);
    expect(closedDelete).toEqual(openDelete);
  });

  it('D10: a caller the row access refuses gets the same answer on a closed record as on an open one', async () => {
    const closed = await call('reader', 'PATCH', `/data/${NOTE}/${id.closedNote}`, { name: 'x' });
    const open = await call('reader', 'PATCH', `/data/${NOTE}/${id.openNote}`, { name: 'x' });
    expect(closed.status).not.toBe(409);
    expect(closed.body.code).not.toBe('RECORD_LOCKED');
    // The two answers differ only by the id the caller addressed, where the body echoes it.
    expect(JSON.stringify(closed).split(id.closedNote).join('ID')).toBe(JSON.stringify(open).split(id.openNote).join('ID'));
    const closedDelete = await call('reader', 'DELETE', `/data/${NOTE}/${id.closedNote}`);
    const openDelete = await call('reader', 'DELETE', `/data/${NOTE}/${id.openNote}`);
    expect(closedDelete.status).not.toBe(409);
    expect(JSON.stringify(closedDelete).split(id.closedNote).join('ID')).toBe(JSON.stringify(openDelete).split(id.openNote).join('ID'));
    // CONTROL: the owner is told the note is closed.
    const owner = await call('admin', 'PATCH', `/data/${NOTE}/${id.closedNote}`, { name: 'x' });
    expect(owner.status).toBe(409);
    expect(owner.body.code).toBe('RECORD_LOCKED');
  });
});
