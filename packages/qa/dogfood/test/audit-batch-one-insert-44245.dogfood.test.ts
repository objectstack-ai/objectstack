// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44245] A document saved with its lines through `POST /batch` writes its
// `sys_audit_log` rows in one insert and its `sys_activity` rows in another,
// where each write used to send two inserts of its own while the save held the
// other writers. Counted on the showcase invoice, as shipped, over the real
// HTTP stack with the audit plugin on. And through a script body's
// `ctx.api.transaction`, whose begin and commit are two host calls.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const INVOICE = 'showcase_invoice';
const LINE = 'showcase_invoice_line';

describe('[#44245] the audit rows of one POST /batch', () => {
  let stack: VerifyStack;
  let token = '';
  let account = '';
  let product: any;
  const statements: string[] = [];

  /** Save one invoice with `lines` lines, and answer its id and the INSERTs the two tables received. */
  const saveInvoice = async (name: string, lines: number) => {
    statements.length = 0;
    const res = await stack.apiAs(token, 'POST', '/batch', {
      operations: [
        {
          object: INVOICE, action: 'create',
          data: { name, account, status: 'draft', owner: 'admin@objectos.ai', currency_code: 'EUR', invoice_date: '2026-06-15', tax_rate: 10 },
        },
        ...Array.from({ length: lines }, (_, i) => ({
          object: LINE, action: 'create',
          data: { invoice: { $ref: 0 }, product: product.id, quantity: 1, unit_price: 10 + i, description: `Line ${i}` },
        })),
      ],
    });
    const answer: any = await res.json();
    expect(res.status, JSON.stringify(answer)).toBe(200);
    // The activity table is rotated: its physical name carries a date.
    const into = (table: string) => statements.filter((s) => new RegExp(`^insert into .?${table}`, 'i').test(s)).length;
    const results = answer.results ?? answer.data?.results;
    return { id: String(results[0].id ?? results[0].record?.id), ledger: into('sys_audit_log'), activity: into('sys_activity') };
  };

  beforeAll(async () => {
    stack = await bootShowcase({ extraPlugins: [new AuditPlugin()] });
    token = await stack.signIn();
    account = String((await stack.rows('showcase_account', { status: 'active' }))[0].id);
    [product] = await stack.rows('showcase_product', { sku: 'WIDGET-A' });
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    ql.getDriverForObject(INVOICE).knex.on('query', (q: { sql: string }) => statements.push(q.sql));
    await saveInvoice('INV-44245-COLD', 1);
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  it('an invoice with ten lines: one insert per table, and a ledger row for every line', async () => {
    const saved = await saveInvoice('INV-44245-10', 10);
    expect({ ledger: saved.ledger, activity: saved.activity }).toEqual({ ledger: 1, activity: 1 });
    const lines = (await stack.rows(LINE, { invoice: saved.id })).map((line: any) => line.id).sort();
    expect(lines).toHaveLength(10);
    const recorded = await stack.rows('sys_audit_log', { object_name: LINE, action: 'create', record_id: { $in: lines } });
    expect(recorded.map((row: any) => row.record_id).sort()).toEqual(lines);
    const [header] = await stack.rows('sys_audit_log', { object_name: INVOICE, action: 'create', record_id: saved.id });
    expect(header, 'the invoice has its own create row').toBeTruthy();
  });
});

const ITEM = 'aub_item';
const inTransaction = (end: string) => ({
  language: 'js',
  capabilities: ['api.write', 'api.transaction'],
  source: `
    const ids = [];
    try {
      await ctx.api.transaction(async () => {
        for (const title of ['one', 'two', 'three']) ids.push((await ctx.api.object('${ITEM}').insert({ title })).id);
        ${end}
      });
    } catch (e) { return { ids, rolledBack: true }; }
    return { ids, rolledBack: false };`,
});
const bodyStack = defineStack({
  manifest: {
    id: 'com.dogfood.audit-body-one-insert', namespace: 'aub', version: '0.0.0', type: 'app',
    name: 'Audit Body One Insert Fixture', description: 'Script bodies that write several records in ctx.api.transaction.',
  },
  objects: [ObjectSchema.create({ name: ITEM, label: 'Item', fields: { title: Field.text({ label: 'Title', required: true }) } })],
  actions: [
    { name: 'aub_keep', label: 'Insert three', objectName: ITEM, type: 'script', body: inTransaction('') },
    { name: 'aub_undo', label: 'Insert three, then give up', objectName: ITEM, type: 'script', body: inTransaction("throw new Error('the body gives up');") },
  ],
} as any);

describe('[#44245] the audit rows of a script body\'s ctx.api.transaction', () => {
  let stack: VerifyStack;
  let token = '';
  const statements: string[] = [];

  const run = async (action: string): Promise<{ ids: string[]; rolledBack: boolean }> => {
    statements.length = 0;
    const res = await stack.apiAs(token, 'POST', `/actions/${ITEM}/${action}`, {});
    const answer: any = await res.json();
    expect(res.status, JSON.stringify(answer)).toBe(200);
    return answer.data ?? answer;
  };
  /** The records of `ids` that `table` holds a row about. */
  const recorded = async (table: string, ids: string[]): Promise<string[]> =>
    (await stack.rows(table, { object_name: ITEM, record_id: { $in: ids } })).map((row: any) => row.record_id).sort();

  beforeAll(async () => {
    stack = await bootStack(bodyStack as unknown as Parameters<typeof bootStack>[0], { extraPlugins: [new AuditPlugin()] });
    token = await stack.signIn();
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    ql.getDriverForObject(ITEM).knex.on('query', (q: { sql: string }) => statements.push(q.sql));
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  it('three inserts: one timeline insert, and each record has its ledger and timeline row', async () => {
    const { ids, rolledBack } = await run('aub_keep');
    // Counted on the timeline: the invocation itself is a ledger entry of its own.
    const timeline = statements.filter((s) => /^insert into .?sys_activity/i.test(s)).length;
    expect({ rolledBack, timeline }).toEqual({ rolledBack: false, timeline: 1 });
    expect(ids).toHaveLength(3);
    expect(await recorded('sys_audit_log', ids)).toEqual([...ids].sort());
    expect(await recorded('sys_activity', ids)).toEqual([...ids].sort());
  });

  it('a body transaction that throws leaves no record and no row about one', async () => {
    const { ids, rolledBack } = await run('aub_undo');
    expect(rolledBack).toBe(true);
    expect(await stack.rows(ITEM, { id: { $in: ids } })).toEqual([]);
    expect(await recorded('sys_audit_log', ids)).toEqual([]);
    expect(await recorded('sys_activity', ids)).toEqual([]);
  });
});
