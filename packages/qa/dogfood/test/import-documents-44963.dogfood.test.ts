// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44963] A mapping with `children`, imported over the real HTTP stack by ordinary
// signed-in people, with security, sharing, flows and webhooks on: on SQLite always, on
// PostgreSQL where `OS_TEST_POSTGRES_URL` names a server, in a database of its own.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { MessagingServicePlugin } from '@objectstack/service-messaging';
import { WebhookOutboxPlugin } from '@objectstack/plugin-webhooks';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { defineFlow, defineStack } from '@objectstack/spec';
import { defineWebhook } from '@objectstack/spec/automation';
import { ObjectSchema, Field, defineMapping } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ensurePair } from './customization-pair.js';
import { ownPostgresDatabase } from './live-database.testkit.js';

type Row = Record<string, any>;

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const CELLS = [
  { name: 'sqlite', runs: true, live: false },
  { name: 'postgresql (OS_TEST_POSTGRES_URL)', runs: !!PG_URL, live: true },
];
const APP = 'com.dogfood.import-documents';
const ORDER = 'idc_order';
const LINE = 'idc_order_line';

const lineFields = {
  product: Field.text({ label: 'Product', required: true }),
  qty: Field.number({ label: 'Quantity', required: true, min: 1 }),
  amount: Field.number({ label: 'Amount' }),
};
const toOrder = Field.masterDetail(ORDER, { label: 'Order', required: true });
const objects = [
  ObjectSchema.create({ name: 'idc_customer', label: 'Customer', sharingModel: 'public_read_write', nameField: 'name', fields: { name: Field.text({ label: 'Name', required: true }) } }),
  ObjectSchema.create({
    name: ORDER, label: 'Sales Order', sharingModel: 'private', closedStates: { status: ['confirmed'] },
    fields: {
      no: Field.text({ label: 'Order No.', required: true, unique: true }),
      customer: Field.lookup('idc_customer', { label: 'Customer' }),
      status: Field.select({ label: 'Status', options: [{ label: 'Draft', value: 'draft', default: true }, { label: 'Confirmed', value: 'confirmed' }] }),
      note: Field.text({ label: 'Note' }),
      total: Field.summary({ label: 'Total', summaryOperations: { object: LINE, field: 'amount', function: 'sum' } }),
    },
  }),
  ObjectSchema.create({
    name: LINE, label: 'Order Line', sharingModel: 'controlled_by_parent', fields: { order: toOrder, ...lineFields },
    validations: [{ name: 'no_bulk', type: 'script', severity: 'error', message: 'A line holds at most 500.', condition: 'record.qty > 500' }],
  }),
  // Lines a mapping may not replace, and lines the API does not expose for writing.
  ObjectSchema.create({ name: 'idc_open_line', label: 'Open Line', sharingModel: 'public_read_write', fields: { order: toOrder, ...lineFields } }),
  ObjectSchema.create({ name: 'idc_shut_line', label: 'Shut Line', sharingModel: 'controlled_by_parent', enable: { apiMethods: ['get', 'list'] }, fields: { order: toOrder, ...lineFields } }),
  ObjectSchema.create({ name: 'idc_keep_line', label: 'Kept Line', sharingModel: 'controlled_by_parent', enable: { apiMethods: ['get', 'list', 'create', 'update'] }, fields: { order: toOrder, ...lineFields } }),
  ObjectSchema.create({ name: 'idc_bill', label: 'Bill of Materials', sharingModel: 'public_read_write', fields: { product: Field.text({ label: 'Makes', required: true }) } }),
  ObjectSchema.create({
    name: 'idc_bill_line', label: 'Component', sharingModel: 'controlled_by_parent',
    fields: { bill: Field.masterDetail('idc_bill', { label: 'Bill', required: true }), component: Field.text({ label: 'Component', required: true }), qty: Field.number({ label: 'Quantity' }) },
  }),
];

const headColumns = [
  { source: 'Order No.', target: 'no' }, { source: 'Customer', target: 'customer', transform: 'lookup' as const },
  { source: 'Status', target: 'status' }, { source: 'Note', target: 'note' },
];
const lineColumns = [{ source: 'Product', target: 'product' }, { source: 'Quantity', target: 'qty' }, { source: 'Amount', target: 'amount' }];
const ordersWith = (name: string, targetObject: string) => ({
  name, label: name, targetObject: ORDER, fieldMapping: headColumns, mode: 'upsert' as const, upsertKey: ['no'],
  children: [{ targetObject, fieldMapping: lineColumns, absentLines: 'delete' as const }],
});
const mappings = [
  defineMapping(ordersWith('idc_orders', LINE)),
  defineMapping({
    name: 'idc_bills', label: 'Bills', targetObject: 'idc_bill', mode: 'insert', fieldMapping: [{ source: 'Makes', target: 'product' }],
    children: [{ targetObject: 'idc_bill_line', fieldMapping: [{ source: 'Component', target: 'component' }, { source: 'Quantity', target: 'qty' }] }],
  }),
];

/** Tells the person who created an order; the webhook tells another system. */
const TellCreator = defineFlow({
  name: 'idc_tell', label: 'Tell the creator', type: 'autolaunched', status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'On create', config: { objectName: ORDER, triggerType: 'record-after-create' } },
    {
      id: 'tell', type: 'notify', label: 'Tell',
      config: { topic: 'idc.order', recipients: [{ dialect: 'cel', source: 'record.created_by' }], channels: ['inbox'], title: 'Order {{ record.no }}', message: 'New order {{ record.no }}' },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'tell' }, { id: 'e2', source: 'tell', target: 'end' }],
});
const app = defineStack({
  manifest: { id: APP, namespace: 'idc', version: '0.0.0', type: 'app', name: 'Import documents' },
  requires: ['automation', 'triggers', 'webhooks', 'realtime'],
  objects, mappings, flows: [TellCreator],
  webhooks: [defineWebhook({ name: 'idc_order_out', label: 'Orders out', object: ORDER, triggers: ['create', 'update'], url: 'https://hooks.example/orders', isActive: true })],
} as any);

const full = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const everything = { ...Object.fromEntries(objects.map((o) => [o.name, full])), sys_import_job: { allowRead: true } };
const setOf = (name: string, over: Row = {}, rules: Row[] = []) => PermissionSetSchema.parse({ name, label: name, objects: { ...everything, ...over }, rowLevelSecurity: rules });
/** Ordinary people: one with every right, one who may not delete a line, one who may not create one, one from whom a row rule hides some lines. */
const PEOPLE = {
  clerk: setOf('idc_clerk'),
  keeper: setOf('idc_keeper', { [LINE]: { ...full, allowDelete: false } }),
  header: setOf('idc_header', { [LINE]: { ...full, allowCreate: false } }),
  narrow: setOf('idc_narrow', {}, [{ name: 'idc_no_secret', object: LINE, operation: 'all', using: "record.product != 'Secret'" }]),
};
type Person = keyof typeof PEOPLE;
const SYS = { context: { isSystem: true } };

const HEADER = 'Order No.,Customer,Status,Note,Product,Quantity,Amount';
const csv = (...lines: string[]) => [HEADER, ...lines].join('\n');

for (const cell of CELLS) {
  describe.skipIf(!cell.runs)(`[#44963] one file brings orders with their lines (${cell.name})`, () => {
    let stack: VerifyStack;
    let database: Awaited<ReturnType<typeof ownPostgresDatabase>> | undefined;
    let ql: any;
    let admin: string;
    const token = {} as Record<Person, string>;

    const call = async (who: string, method: string, path: string, body?: unknown) => {
      const res = await stack.apiAs(who, method, path, body);
      const text = await res.text();
      let answer: any = {};
      try { answer = JSON.parse(text); } catch { /* not JSON */ }
      return { status: res.status, code: answer.error?.code ?? answer.code ?? null, message: answer.error?.message ?? answer.error ?? '', answer, text };
    };
    const load = (file: string, more: Row = {}, who: Person = 'clerk') =>
      call(token[who], 'POST', `/data/${ORDER}/import`, { csv: file, mappingName: 'idc_orders', ...more });
    const order = async (no: string): Promise<Row | undefined> => (await ql.find(ORDER, { where: { no }, ...SYS }))[0];
    const linesOf = async (no: string, object = LINE): Promise<string[]> => {
      const head = await order(no);
      return head ? (await ql.find(object, { where: { order: head.id }, ...SYS })).map((l: Row) => `${l.product}×${l.qty}`).sort() : [];
    };
    const codes = (answer: Row) => answer.results.map((r: Row) => r.code ?? r.action);
    const rowsIn = async (object: string) => (await ql.find(object, { limit: 1000, ...SYS })).length;
    const settle = () => new Promise((r) => setTimeout(r, 200));

    beforeAll(async () => {
      if (cell.live) database = await ownPostgresDatabase(PG_URL!, import.meta.url);
      stack = await bootStack(app, {
        ...(database ? { databaseDriver: 'postgres' as const, databaseUrl: database.url } : {}),
        security: new SecurityPlugin({
          defaultPermissionSets: [...securityDefaultPermissionSets, PermissionSetSchema.parse({ name: 'idc_base', label: 'Base', objects: {} }), ...Object.values(PEOPLE)],
          fallbackPermissionSet: 'idc_base',
        }),
        extraPlugins: [new RecordChangeTriggerPlugin(), new MessagingServicePlugin(), new WebhookOutboxPlugin()],
      });
      ql = await stack.kernel.getServiceAsync<any>('objectql');
      admin = await stack.signIn();
      for (const who of Object.keys(PEOPLE) as Person[]) {
        token[who] = await stack.signUp(`idc-${who}@verify.test`);
        const [user] = await ql.find('sys_user', { where: { email: `idc-${who}@verify.test` }, ...SYS });
        await ql.insert('sys_user_permission_set', { user_id: user.id, permission_set: PEOPLE[who].name }, SYS);
      }
      for (const name of ['Acme', 'Globex']) expect((await call(token.clerk, 'POST', '/data/idc_customer', { name })).status).toBe(201);
      await ensurePair(stack, admin, APP);
    }, 180_000);

    afterAll(async () => {
      await stack?.stop();
      await database?.drop();
    });

    it('reads both layouts: the order repeated on each row, or written once above its lines', async () => {
      const done = await load(csv(
        'A-1,Acme,,,Bolt,1,10', 'A-1,Acme,,,Nut,2,20',
        'A-2,Globex,,first,Bolt,3,30', ',,,,Nut,4,40', ',,,,Washer,5,50',
        ',,,,,,',
        'A-3,Acme,,no lines,,,',
      ));
      expect(done.status, done.text).toBe(200);
      expect(done.answer).toMatchObject({
        writeMode: 'upsert', total: 7, created: 6, skipped: 1, errors: 0,
        documents: { total: 3, created: 3, updated: 0, skipped: 0, failed: 0 }, lines: { created: 5, deleted: 0 },
      });
      expect([await linesOf('A-1'), await linesOf('A-2'), await linesOf('A-3')]).toEqual([['Bolt×1', 'Nut×2'], ['Bolt×3', 'Nut×4', 'Washer×5'], []]);
      expect(Number((await order('A-2'))!.total)).toBe(120);
      expect((await order('A-1'))!.customer).toBe((await ql.find('idc_customer', { where: { name: 'Acme' }, ...SYS }))[0].id);
      // Every row of an order names it.
      expect(new Set(done.answer.results.slice(0, 2).map((r: Row) => r.id)).size).toBe(1);
      // The person who imports owns what they import.
      expect((await order('A-1'))!.owner_id).toBe((await stack.contextFor(token.clerk)).userId);
    });

    it('imported again, the lines of the file take the place of the stored ones, and the order keeps its id', async () => {
      await load(csv('B-1,Acme,,,Bolt,1,10', ',,,,Nut,2,20'));
      const before = await order('B-1');
      const again = await load(csv('B-1,Globex,,changed,Washer,7,70'));
      expect(again.answer, again.text).toMatchObject({ updated: 1, documents: { created: 0, updated: 1 }, lines: { created: 1, deleted: 2 } });
      expect(await order('B-1')).toMatchObject({ id: before!.id, note: 'changed' });
      expect(await linesOf('B-1')).toEqual(['Washer×7']);
      expect(Number((await order('B-1'))!.total)).toBe(70);

      // An order the file brings no line for keeps its own.
      const head = await load(csv('B-1,,,head only,,,'));
      expect(head.answer.lines).toEqual({ created: 0, deleted: 0 });
      expect(await linesOf('B-1')).toEqual(['Washer×7']);
    });

    it('one bad line refuses its order alone, names itself, and leaves nothing of the order behind', async () => {
      await load(csv('C-2,Acme,,stored,Bolt,1,10'));
      const lines = await rowsIn(LINE);
      const done = await load(csv(
        'C-1,Acme,,,Bolt,1,10', ',,,,Nut,900,20', // the line's own rule refuses it while the order is being written
        'C-2,Acme,,changed,Nut,2,20', ',,,,Washer,not a number,30',
        'C-3,Acme,,,Bolt,1,10',
      ));
      expect(done.status, done.text).toBe(200);
      expect(codes(done.answer)).toEqual(['DOCUMENT_REFUSED', 'rule_violation', 'DOCUMENT_REFUSED', 'invalid_number', 'created']);
      expect(done.answer.results[1].error).toContain('A line holds at most 500.');
      expect(done.answer.results[0].error).toContain('row 2');
      expect(done.answer.results[2].error).toContain('row 4');
      expect(done.answer).toMatchObject({ errors: 4, created: 1, documents: { total: 3, created: 1, failed: 2 } });
      expect(await order('C-1')).toBeUndefined();
      expect(await order('C-2')).toMatchObject({ note: 'stored' });
      expect(await linesOf('C-2')).toEqual(['Bolt×1']);
      expect(await rowsIn(LINE)).toBe(lines + 1);
    });

    it('a stored order whose new lines are refused half way keeps the lines it had', async () => {
      await load(csv('C-4,Acme,,stored,Bolt,1,10', ',,,,Nut,2,20'));
      const done = await load(csv('C-4,Acme,,changed,Washer,3,30', ',,,,Nut,900,20'));
      expect(codes(done.answer), done.text).toEqual(['DOCUMENT_REFUSED', 'rule_violation']);
      expect(done.answer.lines).toEqual({ created: 0, deleted: 0 });
      expect(await order('C-4')).toMatchObject({ note: 'stored' });
      expect(await linesOf('C-4')).toEqual(['Bolt×1', 'Nut×2']);
      expect(Number((await order('C-4'))!.total)).toBe(30);
    });

    it('refuses what the file itself has wrong: rows that disagree, one order in two places, a line with no order', async () => {
      const disagree = await load(csv('D-1,Acme,,,Bolt,1,10', 'D-1,Globex,,,Nut,2,20'));
      expect(codes(disagree.answer), disagree.text).toEqual(['DOCUMENT_ROWS_INVALID', 'DOCUMENT_ROWS_INVALID']);
      expect(disagree.answer.results[0].error).toContain('Customer');

      const split = await load(csv('D-2,Acme,,,Bolt,1,10', 'D-3,Acme,,,Bolt,1,10', 'D-2,Acme,,,Nut,2,20'));
      expect(codes(split.answer)).toEqual(['DOCUMENT_ROWS_INVALID', 'created', 'DOCUMENT_ROWS_INVALID']);

      const loose = await load(csv(',,,,Bolt,1,10', 'D-4,Acme,,,Bolt,1,10'));
      expect(codes(loose.answer)).toEqual(['DOCUMENT_ROWS_INVALID', 'created']);
      for (const no of ['D-1', 'D-2']) expect(await order(no), no).toBeUndefined();

      // A line under an order that is refused never slides into the order above it.
      const blank = await load(csv('D-5,Acme,,,Bolt,1,10', ',Acme,,,Nut,2,20'));
      expect(codes(blank.answer)).toEqual(['created', 'BLANK_MATCH_KEY']);
      expect(await linesOf('D-5')).toEqual(['Bolt×1']);
    });

    it('a confirmed order refuses its import; an import that confirms one brings its lines first', async () => {
      // An old order moved in is confirmed from the start.
      const old = csv('E-2,Acme,Confirmed,,Bolt,1,10', ',,,,Nut,2,20');
      for (const dryRun of [true, false]) expect((await load(old, { dryRun })).answer).toMatchObject({ created: 2, errors: 0, lines: { created: 2, deleted: 0 } });
      expect(await order('E-2')).toMatchObject({ status: 'confirmed', total: 30 });
      expect(await linesOf('E-2')).toEqual(['Bolt×1', 'Nut×2']);

      const closing = await load(csv('E-1,Acme,,,Bolt,1,10'));
      expect(closing.answer.created, closing.text).toBe(1);
      const confirmed = await load(csv('E-1,Acme,Confirmed,,Nut,2,20'));
      expect(confirmed.answer, confirmed.text).toMatchObject({ updated: 1, lines: { created: 1, deleted: 1 } });
      expect(await order('E-1')).toMatchObject({ status: 'confirmed' });
      expect(await linesOf('E-1')).toEqual(['Nut×2']);

      const late = await load(csv('E-1,Acme,Confirmed,,Washer,3,30'));
      expect(late.answer, late.text).toMatchObject({ errors: 1, documents: { failed: 1 } });
      expect(late.answer.results[0].code).toBe('RECORD_LOCKED');
      expect(await linesOf('E-1')).toEqual(['Nut×2']);
    });

    it('a dry run writes nothing, reports the same counts, and says what it could not check', async () => {
      await load(csv('F-1,Acme,,,Bolt,1,10', ',,,,Nut,2,20'));
      const [orders, lines] = [await rowsIn(ORDER), await rowsIn(LINE)];
      const file = csv('F-1,Acme,,,Washer,3,30', 'F-2,Acme,,,Bolt,1,10', ',,,,Nut,2,20', 'F-3,Nobody,,,Bolt,1,10', 'F-4,Acme,,,Bolt,0,10');
      const dry = await load(file, { dryRun: true });
      expect(dry.status, dry.text).toBe(200);
      expect(dry.answer).toMatchObject({ dryRun: true, created: 2, updated: 1, errors: 2, documents: { total: 4, created: 1, updated: 1, failed: 2 }, lines: { created: 3, deleted: 2 } });
      // adr0112-ok: D6 — the code of a dry run's warning on a field, not the error catalog
      expect(dry.answer.results[1].warnings).toEqual([expect.objectContaining({ code: 'judged_on_import', message: expect.stringContaining('Sales Order') })]);
      expect([await rowsIn(ORDER), await rowsIn(LINE)]).toEqual([orders, lines]);

      const real = await load(file);
      for (const key of ['created', 'updated', 'errors', 'documents', 'lines']) expect(real.answer[key], key).toEqual(dry.answer[key]);
      expect(codes(real.answer)).toEqual(codes(dry.answer));
    });

    it('asks the lines\' rights of the person: who may not create or delete a line imports nothing', async () => {
      await load(csv('G-1,Acme,,,Bolt,1,10'));
      const [lines, orders] = [await linesOf('G-1'), await rowsIn(ORDER)];
      const header = await load(csv('G-2,Acme,,,Bolt,1,10'), {}, 'header');
      expect(codes(header.answer), header.text).toEqual(['PERMISSION_DENIED']);
      expect(await rowsIn(ORDER)).toBe(orders);

      // The keeper's own order, so that only the right to delete a line is missing.
      expect((await load(csv('G-3,Acme,,,Bolt,1,10'), {}, 'keeper')).answer.created).toBe(1);
      const keeper = await load(csv('G-3,Acme,,,Nut,2,20'), {}, 'keeper');
      expect(codes(keeper.answer), keeper.text).toEqual(['PERMISSION_DENIED']);
      expect(await linesOf('G-3')).toEqual(['Bolt×1']);

      // A private order of somebody else is not found, and its number is taken.
      const other = await load(csv('G-1,Acme,,,Nut,2,20'), {}, 'keeper');
      expect(other.answer.errors, other.text).toBe(1);
      expect(await linesOf('G-1')).toEqual(lines);
    });

    it('an order with a stored line the person cannot see is refused, not written beside it', async () => {
      expect((await load(csv('G-4,Acme,,,Bolt,1,10'), {}, 'narrow')).answer.created).toBe(1);
      await ql.insert(LINE, { order: (await order('G-4'))!.id, product: 'Secret', qty: 1 }, SYS);
      const file = csv('G-4,Acme,,changed,Nut,2,20');
      // The dry run counts the lines the person sees, and tells nothing of the other.
      expect((await load(file, { dryRun: true }, 'narrow')).answer.lines).toEqual({ created: 1, deleted: 1 });
      expect((await load(file, {}, 'narrow')).answer.results).toMatchObject([{ code: 'RECORD_NOT_FOUND', error: 'This record does not exist, or you do not have access to it.' }]); // names no id and no object
      expect(await order('G-4')).not.toMatchObject({ note: 'changed' });
      expect(await linesOf('G-4')).toEqual(['Bolt×1', 'Secret×1']);
    });

    it('refuses the request before any row: keys the mapping decides, lines the API does not expose, lines that may not be replaced', async () => {
      const orders = await rowsIn(ORDER);
      const file = csv('H-1,Acme,,,Bolt,1,10');
      for (const [key, value] of [['writeMode', 'insert'], ['matchFields', ['note']], ['skipBlankMatchKey', true]] as const) {
        const refused = await load(file, { [key]: value });
        expect([refused.status, refused.code], refused.text).toEqual([400, 'INVALID_REQUEST']);
        expect(refused.message).toContain(key);
        const job = await call(token.clerk, 'POST', `/data/${ORDER}/import/jobs`, { csv: file, mappingName: 'idc_orders', [key]: value });
        expect([job.status, job.code], job.text).toEqual([400, 'INVALID_REQUEST']);
      }
      // Mappings saved at runtime never met `defineStack`, so the door judges them.
      for (const [target, expected] of [
        ['idc_shut_line', [405, 'OBJECT_API_METHOD_NOT_ALLOWED']],
        ['idc_keep_line', [405, 'OBJECT_API_METHOD_NOT_ALLOWED']],
        ['idc_open_line', [400, 'INVALID_REQUEST']],
        ['idc_customer', [400, 'INVALID_REQUEST']],
      ] as const) {
        const name = `idc_saved_${target.slice(4)}`;
        const saved = await call(admin, 'PUT', `/meta/mapping/${name}?package=${APP}.custom`, ordersWith(name, target));
        expect(saved.status, saved.text).toBeLessThan(300);
        for (const dryRun of [true, false]) {
          const refused = await load(file, { mappingName: name, dryRun });
          expect([refused.status, refused.code], `${target}: ${refused.text}`).toEqual(expected);
        }
      }
      expect(await rowsIn(ORDER)).toBe(orders);
    });

    it('a refused order sends nothing: no notification, no webhook', async () => {
      await settle();
      const sent = async () => [await rowsIn('sys_notification'), await rowsIn('sys_http_delivery')];
      const [notices, hooks] = await sent();
      const refused = await load(csv('I-1,Acme,,,Bolt,1,10', ',,,,Nut,900,20'));
      expect(refused.answer.errors, refused.text).toBe(2);
      await settle();
      expect(await sent()).toEqual([notices, hooks]);

      // The control: the same order without the bad line sends both.
      expect((await load(csv('I-1,Acme,,,Bolt,1,10'))).answer.created).toBe(1);
      await settle();
      const [noticesAfter, hooksAfter] = await sent();
      expect(noticesAfter).toBe(notices + 1);
      expect(hooksAfter).toBeGreaterThan(hooks);
    });

    it('a document without a key is added again by a second import', async () => {
      const file = 'Makes,Component,Quantity\nTable,Leg,4\n,Top,1\nChair,Leg,4\nChair,Seat,1';
      for (const times of [1, 2]) {
        const done = await call(token.clerk, 'POST', '/data/idc_bill/import', { csv: file, mappingName: 'idc_bills' });
        expect(done.answer, done.text).toMatchObject({ created: 4, documents: { total: 2, created: 2 }, lines: { created: 4 } });
        expect([await rowsIn('idc_bill'), await rowsIn('idc_bill_line')]).toEqual([2 * times, 4 * times]);
      }
    });

    it('answers a template by mapping name, and the template as it is served imports: one order with two lines', async () => {
      const template = (who: Person, name: string, object = ORDER) => stack.apiAs(token[who], 'GET', `/data/${object}/export?template=true&mappingName=${name}`);
      const res = await template('clerk', 'idc_orders');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-disposition')).toContain('idc_orders');
      const xlsxBase64 = Buffer.from(await res.arrayBuffer()).toString('base64');
      const done = await call(token.clerk, 'POST', `/data/${ORDER}/import`, { format: 'xlsx', xlsxBase64, mappingName: 'idc_orders' });
      expect(done.answer, done.text).toMatchObject({ total: 2, errors: 0, documents: { total: 1, created: 1 }, lines: { created: 2 } });
      expect(await linesOf('Sample')).toEqual(['Sample×1', 'Sample×1']);

      // A person who may not create the lines gets no template, and neither does a mapping nobody declared.
      expect((await template('header', 'idc_orders')).status).toBe(403);
      expect((await template('clerk', 'idc_nothing')).status).toBe(404);
    });

    describe('as a job', () => {
      const job = async (file: string) => {
        const made = await call(token.clerk, 'POST', `/data/${ORDER}/import/jobs`, { csv: file, mappingName: 'idc_orders' });
        expect(made.status, made.text).toBe(201);
        for (let i = 0; ; i++) {
          const at = await call(token.clerk, 'GET', `/data/import/jobs/${made.answer.jobId}`);
          expect(at.status, at.text).toBe(200);
          if (at.answer.completedAt) return at.answer;
          expect(i, `the job did not end: ${at.text}`).toBeLessThan(100);
          await new Promise((r) => setTimeout(r, 50));
        }
      };

      it('counts orders and lines, and an undo takes back the orders it created with their lines', async () => {
        const done = await job(csv('J-1,Acme,,,Bolt,1,10', ',,,,Nut,2,20', 'J-2,Acme,,,Nut,900,20'));
        expect(done).toMatchObject({ status: 'succeeded', created: 2, errors: 1, undoable: true, documents: { total: 2, created: 1, failed: 1 }, lines: { created: 2, deleted: 0 } });
        const lines = await rowsIn(LINE);
        const undone = await call(token.clerk, 'POST', `/data/import/jobs/${done.jobId}/undo`);
        expect(undone.answer, undone.text).toMatchObject({ success: true, deleted: 1, failed: 0 });
        expect(await order('J-1')).toBeUndefined();
        expect(await rowsIn(LINE)).toBe(lines - 2);
        const closed = await job(csv('J-5,Acme,Confirmed,,Bolt,1,10'));
        expect((await call(token.clerk, 'POST', `/data/import/jobs/${closed.jobId}/undo`)).answer).toMatchObject({ deleted: 0, failed: 1 });
      });

      it('an import that changed a stored order cannot be undone, because its old lines are gone', async () => {
        await job(csv('J-3,Acme,,,Bolt,1,10'));
        const done = await job(csv('J-4,Acme,,,Bolt,1,10', 'J-3,Acme,,,Nut,2,20'));
        expect(done).toMatchObject({ status: 'succeeded', documents: { created: 1, updated: 1 }, undoable: false });
        const undone = await call(token.clerk, 'POST', `/data/import/jobs/${done.jobId}/undo`);
        expect([undone.status, undone.code]).toEqual([422, 'NOT_UNDOABLE']);
        expect(await linesOf('J-3')).toEqual(['Nut×2']);
      });
    });
  });
}
