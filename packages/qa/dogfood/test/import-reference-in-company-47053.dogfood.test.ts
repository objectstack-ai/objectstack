// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47053, ADR-0117 D2, ADR-0120 D1] A reference cell of an import names a record by
// a number that is unique inside a company, and the record is looked for in the
// company of the row: over the real HTTP stack, on SQLite always, and on PostgreSQL
// where `OS_TEST_POSTGRES_URL` names a server, in a database of its own.
//
//   Group (company, top)
//   ├─ Finance (department)   head
//   ├─ East (company)         zhang
//   └─ South (company)        chen
//
// `both` is of East, and a member of South as well: only they may name either.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema, defineMapping } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ownPostgresDatabase } from './live-database.testkit.js';

type Row = Record<string, any>;
const CO = 'owning_company_id';
const SYS = { context: { isSystem: true } } as const;
const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const CELLS = [
  { name: 'sqlite', runs: true, live: false },
  { name: 'postgresql (OS_TEST_POSTGRES_URL)', runs: !!PG_URL, live: true },
];

const CONTRACT = 'irc_contract';
/** Everybody reads and changes it. `replaces` names another order and is no source of the company. */
const ORDER = 'irc_order';
/** Its owner reads it and nobody else. */
const PRIVATE = 'irc_private_order';
/** Nobody reads its company column. */
const HIDDEN = 'irc_hidden_order';
/** Its company is its contract's, else its order's. */
const INVOICE = 'irc_invoice';
/** Its company is nobody's but its own, its owner's or that of the person who imports. */
const PAYMENT = 'irc_payment';
const LINE = 'irc_line';
const PRODUCT = 'irc_product';

const order = (name: string, sharingModel: string) => ObjectSchema.create({
  name, label: 'Order', sharingModel, nameField: 'title',
  fields: {
    title: Field.text({ label: 'Title', required: true }),
    ref: Field.text({ label: 'External number', unique: 'company' }),
    replaces: Field.lookup(name, { label: 'Replaces' }),
  },
} as never);
const objects = [
  ObjectSchema.create({ name: CONTRACT, label: 'Contract', sharingModel: 'public_read_write', nameField: 'name', fields: { name: Field.text({ label: 'Name', required: true }) } }),
  order(ORDER, 'public_read_write'), order(PRIVATE, 'private'), order(HIDDEN, 'public_read_write'),
  ObjectSchema.create({
    name: INVOICE, label: 'Invoice', sharingModel: 'public_read_write', owningCompany: { inheritFrom: ['contract', 'order'] },
    fields: {
      no: Field.text({ label: 'No', required: true, unique: 'company' }),
      doc: Field.text({ label: 'Document', unique: true }),
      contract: Field.lookup(CONTRACT, { label: 'Contract' }),
      order: Field.lookup(ORDER, { label: 'Order' }),
    },
  } as never),
  ObjectSchema.create({
    name: PAYMENT, label: 'Payment', sharingModel: 'public_read_write',
    fields: {
      doc: Field.text({ label: 'Document', required: true, unique: true }),
      order: Field.lookup(ORDER, { label: 'Order' }),
      own_order: Field.lookup(PRIVATE, { label: 'Own order' }),
      hidden_order: Field.lookup(HIDDEN, { label: 'Hidden order' }),
      product: Field.lookup(PRODUCT, { label: 'Product' }),
    },
  } as never),
  ObjectSchema.create({ name: PRODUCT, label: 'Product', sharingModel: 'public_read_write', nameField: 'name', fields: { name: Field.text({ label: 'Name', required: true }), code: Field.text({ label: 'Code', unique: 'company' }) } }),
  ObjectSchema.create({
    name: LINE, label: 'Invoice line', sharingModel: 'controlled_by_parent',
    fields: { invoice: Field.masterDetail(INVOICE, { label: 'Invoice', required: true, displayField: 'no' } as never), product: Field.lookup(PRODUCT, { label: 'Product', required: true }), qty: Field.number({ label: 'Quantity' }) },
  }),
];
const mappings = [
  defineMapping({
    name: 'irc_invoices', label: 'Invoices', targetObject: INVOICE, mode: 'upsert', upsertKey: ['no'],
    fieldMapping: [
      { source: 'No', target: 'no' }, { source: 'Company', target: CO, transform: 'lookup' },
      { source: 'Contract', target: 'contract', transform: 'lookup' }, { source: 'Order', target: 'order', transform: 'lookup' },
    ],
    children: [{ targetObject: LINE, fieldMapping: [{ source: 'Product', target: 'product', transform: 'lookup' }, { source: 'Qty', target: 'qty' }], absentLines: 'delete' }],
  }),
];

const all = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const baseline = PermissionSetSchema.parse({
  name: 'irc_baseline', label: 'Baseline',
  objects: Object.fromEntries(objects.map((o) => [o.name, all])),
  fields: { [`${HIDDEN}.${CO}`]: { readable: false, editable: false } },
});

const PEOPLE = { zhang: 'irc_east', chen: 'irc_south', head: 'irc_finance', both: 'irc_east' } as const;
type Person = keyof typeof PEOPLE;

for (const cell of CELLS) describe.runIf(cell.runs)(`[#47053] a reference cell by a number that is unique inside a company: ${cell.name}`, () => {
  let stack: VerifyStack;
  let ql: any;
  let organization = '';
  let dropDatabase: (() => Promise<void>) | undefined;
  const token = {} as Record<Person, string>;
  const userId = {} as Record<Person, string>;

  const send = async (as: string, method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(as, method, path, body as never);
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as any, text };
  };
  const post = async (who: Person, object: string, more: Row): Promise<Row> => {
    const done = await send(token[who], 'POST', `/data/${object}/import`, { format: 'json', writeMode: 'insert', ...more });
    expect(done.status, done.text).toBeLessThan(300);
    return done.body;
  };
  const said = (done: Row) => done.results.map((r: Row) => r.code ?? r.action);
  /** Import as a dry run, then for real: both must say the same, sentence for sentence. */
  const load = async (who: Person, object: string, rows: Row[], more: Row = {}) => {
    const dry = await post(who, object, { rows, ...more, dryRun: true });
    const done = await post(who, object, { rows, ...more });
    const seen = (of: Row) => of.results.map((r: Row) => [r.code ?? r.action, r.field, r.error]);
    expect(seen(dry), 'the dry run').toEqual(seen(done));
    return done;
  };
  const clear = async (...of: string[]) => { for (const object of of) await ql.delete(object, { where: {}, multi: true, ...SYS }); };
  const put = async (object: string, rows: Row[]) => {
    for (const row of rows) await ql.insert(object, { title: row.id, ...row }, { context: { isSystem: true, tenantId: organization } });
  };
  /** Every record of `object` as `company/key -> what its lookup holds`, sorted. */
  const held = async (object: string, key: string, lookup: string): Promise<string[]> =>
    (await ql.find(object, { limit: 1000, ...SYS })).map((r: Row) => `${(r[CO] ?? 'none').replace('irc_', '')}/${r[key]} -> ${r[lookup] ?? ''}`).sort();
  const unit = (id: string, name: string, kind: string, parent?: string) => ql.insert('sys_business_unit', {
    id, name, kind, active: true, organization_id: organization, ...(parent ? { parent_business_unit_id: parent } : {}),
  }, SYS);
  const belongs = (who: Person, to: string = PEOPLE[who]) =>
    ql.insert('sys_business_unit_member', { user_id: userId[who], business_unit_id: to, is_primary: to === PEOPLE[who] }, SYS);

  beforeAll(async () => {
    const live = cell.live ? await ownPostgresDatabase(PG_URL!, 'import_reference_in_company_47053') : undefined;
    dropDatabase = live?.dispose;
    stack = await bootStack(defineStack({
      manifest: { id: 'com.dogfood.import-reference-in-company', namespace: 'irc', version: '0.0.0', type: 'app', name: 'Import reference in company' },
      objects, mappings,
    } as never) as never, {
      companies: 'any-number',
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, baseline], fallbackPermissionSet: baseline.name }),
      ...(live ? { databaseDriver: live.driver } : {}),
    } as never);
    ql = await stack.kernel.getServiceAsync('objectql');
    // The first account to sign up is the deployment's administrator, so it is nobody of the scene.
    await stack.signUp('irc-first@verify.test');
    for (const who of Object.keys(PEOPLE) as Person[]) {
      const email = `irc-${who}@verify.test`;
      token[who] = await stack.signUp(email);
      userId[who] = String((await ql.findOne('sys_user', { where: { email }, ...SYS })).id);
    }
    organization = (await ql.find('sys_organization', { limit: 1, ...SYS }))[0]?.id;
    if (!organization) {
      organization = 'irc_org';
      await ql.insert('sys_organization', { id: organization, name: 'Group', slug: 'irc-group' }, SYS);
    }
  }, 180_000);

  afterAll(async () => { await stack?.stop?.(); await dropDatabase?.(); });

  it('the card: an invoice names its order by the external number', async () => {
    await unit('irc_east', 'East', 'company'); await unit('irc_group', 'Group', 'company');
    await ql.update('sys_business_unit', { id: 'irc_east', parent_business_unit_id: 'irc_group' }, SYS);
    await unit('irc_south', 'South', 'company', 'irc_group'); await unit('irc_finance', 'Finance', 'department', 'irc_group');
    for (const who of ['zhang', 'chen', 'head', 'both'] as const) await belongs(who);
    await belongs('both', 'irc_south');
    await put(ORDER, [{ id: 'oe1', ref: 'X-1', [CO]: 'irc_east' }]);
    const done = await load('zhang', INVOICE, [{ no: 'I-1', order: 'X-1' }]);
    expect(said(done), JSON.stringify(done.results)).toEqual(['created']);
    expect(await held(INVOICE, 'no', 'order')).toEqual(['east/I-1 -> oe1']);
  });
});
