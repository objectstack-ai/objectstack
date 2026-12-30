// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47053, ADR-0117 D2, ADR-0120 D1] A reference cell of an import names a record by
// a number that is unique inside a company, and the record is looked for in the
// company of the row: over the real HTTP stack, on SQLite.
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

type Row = Record<string, any>;
const CO = 'owning_company_id';
const SYS = { context: { isSystem: true } } as const;

const CONTRACT = 'irc_contract';
/** Everybody reads and changes it. `replaces` names another order and is no source of the company. */
const ORDER = 'irc_order';
/** Its owner reads it and nobody else. */
const PRIVATE = 'irc_private_order';
/** Nobody reads its company column. */
const HIDDEN = 'irc_hidden_order';
/** Its company is its contract's, else its order's, else its voucher's. */
const INVOICE = 'irc_invoice';
/** Its company is nobody's but its own, its owner's or that of the person who imports. */
const PAYMENT = 'irc_payment';
const LINE = 'irc_line';
const PRODUCT = 'irc_product';
/** [#47083] Its number is its title. */
const VOUCHER = 'irc_voucher';

const order = (name: string, sharingModel: string) => ObjectSchema.create({
  name, label: 'Order', sharingModel, nameField: 'title',
  fields: {
    title: Field.text({ label: 'Title', required: true }),
    ref: Field.text({ label: 'External number', unique: 'company' }),
    alt: Field.text({ label: 'Other number', unique: 'company' }),
    replaces: Field.lookup(name, { label: 'Replaces' }),
  },
} as never);
const objects = [
  ObjectSchema.create({ name: CONTRACT, label: 'Contract', sharingModel: 'public_read_write', nameField: 'name', fields: { name: Field.text({ label: 'Name', required: true }) } }),
  order(ORDER, 'public_read_write'), order(PRIVATE, 'private'), order(HIDDEN, 'public_read_write'),
  ObjectSchema.create({
    name: INVOICE, label: 'Invoice', sharingModel: 'public_read_write', owningCompany: { inheritFrom: ['contract', 'order', 'voucher'] },
    fields: {
      no: Field.text({ label: 'No', required: true, unique: 'company' }),
      doc: Field.text({ label: 'Document', unique: true }),
      contract: Field.lookup(CONTRACT, { label: 'Contract' }),
      order: Field.lookup(ORDER, { label: 'Order' }),
      voucher: Field.lookup(VOUCHER, { label: 'Voucher' }),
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
      voucher: Field.lookup(VOUCHER, { label: 'Voucher' }),
    },
  } as never),
  ObjectSchema.create({ name: VOUCHER, label: 'Voucher', sharingModel: 'public_read_write', nameField: 'no', fields: { no: Field.text({ label: 'No', required: true, unique: 'company' }) } }),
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

describe('[#47053] a reference cell by a number that is unique inside a company', () => {
  let stack: VerifyStack;
  let ql: any;
  let organization = '';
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
    for (const row of rows) await ql.insert(object, { ...([ORDER, PRIVATE, HIDDEN].includes(object) ? { title: row.id } : {}), ...row }, { context: { isSystem: true, tenantId: organization } });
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
    stack = await bootStack(defineStack({
      manifest: { id: 'com.dogfood.import-reference-in-company', namespace: 'irc', version: '0.0.0', type: 'app', name: 'Import reference in company' },
      objects, mappings,
    } as never) as never, {
      companies: 'any-number',
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, baseline], fallbackPermissionSet: baseline.name }),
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

  afterAll(async () => { await stack?.stop?.(); });

  const PLAIN = (label: string, value: string) => `${label}: no record matches "${value}"`;
  const PER_COMPANY = (label: string, value: string) => `${label}: each company can have its own "${value}"`;
  /** One row alone: what was said, and what the record holds where one was written. */
  const one = async (who: Person, object: string, row: Row, lookup: string, more: Row = {}) => {
    const [result] = (await load(who, object, [row], more)).results;
    if (!result.ok) return { code: result.code, error: result.error as string };
    const [stored] = await ql.find(object, { where: { id: result.id }, ...SYS });
    return { company: String(stored[CO] ?? 'none').replace('irc_', ''), [lookup]: stored[lookup] };
  };

  it('in an organization without a company the number is one in the organization', async () => {
    await put(ORDER, [{ id: 'on1', ref: 'X-OLD' }]);
    expect(await one('zhang', INVOICE, { no: 'I-0', order: 'X-OLD' }, 'order')).toEqual({ company: 'none', order: 'on1' });
    expect(await one('zhang', PAYMENT, { doc: 'D-0', order: 'X-NONE' }, 'order')).toEqual({ code: 'reference_not_found', error: PLAIN('Order', 'X-NONE') }); // adr0112-ok: D6 field-level code, not the error catalog
  });

  it('with one company too: a record from before it, and one the importing person has no company for', async () => {
    await unit('irc_east', 'East', 'company');
    await belongs('zhang');
    await put(ORDER, [{ id: 'oe1', ref: 'X-1', [CO]: 'irc_east' }]);
    await put(HIDDEN, [{ id: 'he1', ref: 'H-1', [CO]: 'irc_east' }]);
    for (const [who, object, row, lookup, expected] of [
      ['zhang', INVOICE, { no: 'I-1', order: 'X-1' }, 'order', { company: 'east', order: 'oe1' }],
      ['zhang', INVOICE, { no: 'I-2', order: 'X-OLD' }, 'order', { company: 'east', order: 'on1' }],
      ['head', PAYMENT, { doc: 'D-1', order: 'X-1' }, 'order', { company: 'none', order: 'oe1' }],
      ['head', INVOICE, { no: 'I-3', order: 'X-1' }, 'order', { company: 'east', order: 'oe1' }],
      ['zhang', PAYMENT, { doc: 'D-2', hidden_order: 'H-1' }, 'hidden_order', { company: 'east', hidden_order: 'he1' }],
    ] as Array<[Person, string, Row, string, Row]>) expect(await one(who, object, row, lookup), JSON.stringify(row)).toEqual(expected);
  });

  describe('in a group of two companies', () => {
    beforeAll(async () => {
      await unit('irc_group', 'Group', 'company');
      await ql.update('sys_business_unit', { id: 'irc_east', parent_business_unit_id: 'irc_group' }, SYS);
      await unit('irc_south', 'South', 'company', 'irc_group');
      await unit('irc_finance', 'Finance', 'department', 'irc_group');
      for (const who of ['chen', 'head', 'both'] as const) await belongs(who);
      await belongs('both', 'irc_south');
      await clear(INVOICE, PAYMENT, ORDER, HIDDEN);
      await put(ORDER, [
        { id: 'oe1', ref: 'X-1', [CO]: 'irc_east' }, { id: 'os1', ref: 'X-1', [CO]: 'irc_south' },
        { id: 'oe2', ref: 'X-E', [CO]: 'irc_east' }, { id: 'os3', ref: 'X-S', [CO]: 'irc_south' }, { id: 'on1', ref: 'X-OLD' },
      ]);
      await put(PRODUCT, [{ id: 'pe', name: 'East bolt', code: 'P-1', [CO]: 'irc_east' }, { id: 'ps', name: 'South bolt', code: 'P-1', [CO]: 'irc_south' }]);
      await put(CONTRACT, [{ id: 'cs', name: 'South deal', [CO]: 'irc_south' }]);
      await put(PRIVATE, [
        { id: 'pre', ref: 'Q-1', [CO]: 'irc_east', owner_id: userId.zhang }, { id: 'prs', ref: 'Q-1', [CO]: 'irc_south', owner_id: userId.chen },
        { id: 'prs2', ref: 'Q-2', [CO]: 'irc_south', owner_id: userId.chen }, { id: 'prs4', ref: 'Q-4', [CO]: 'irc_south', owner_id: userId.chen },
        { id: 'pb1', ref: 'Q-1B', [CO]: 'irc_east', owner_id: userId.both }, { id: 'pb2', ref: 'Q-2B', [CO]: 'irc_east', owner_id: userId.both }, { id: 'prs3', ref: 'Q-1B', [CO]: 'irc_south', owner_id: userId.chen },
      ]);
      await put(HIDDEN, [{ id: 'he1', ref: 'H-1', [CO]: 'irc_east' }]);
    });

    it('each source of the company, first the one a create would take; the record ends in the company its create gives it', async () => {
      const REFUSED = { code: 'reference_not_found', error: expect.stringContaining('Order: each company can have its own "X-') }; // adr0112-ok: D6 field-level code, not the error catalog
      let n = 100;
      for (const [what, who, object, row, expected] of [
        ['a named company', 'both', PAYMENT, { [CO]: 'South', order: 'X-1' }, { company: 'south', order: 'os1' }],
        ['the other one', 'both', PAYMENT, { [CO]: 'East', order: 'X-1' }, { company: 'east', order: 'oe1' }],
        ['the source document of another cell', 'zhang', INVOICE, { contract: 'South deal', order: 'X-1' }, { company: 'south', order: 'os1' }],
        ['a named company against the source document', 'both', INVOICE, { [CO]: 'East', contract: 'South deal', order: 'X-1' }, { company: 'east', order: 'oe1' }],
        ['the person who imports', 'zhang', PAYMENT, { order: 'X-1' }, { company: 'east', order: 'oe1' }],
        ['another person', 'chen', PAYMENT, { order: 'X-1' }, { company: 'south', order: 'os1' }],
        ['nobody of a company: a record without one', 'head', PAYMENT, { order: 'X-OLD' }, { company: 'none', order: 'on1' }],
        ['nobody of a company', 'head', PAYMENT, { order: 'X-1' }, REFUSED],
        ['a company that does not hold the number', 'both', PAYMENT, { [CO]: 'South', order: 'X-E' }, REFUSED],
        ['a record without a company is of none', 'zhang', PAYMENT, { order: 'X-OLD' }, REFUSED],
        // The cell is the source document here.
        ['its own source: the one record of the person\'s company', 'zhang', INVOICE, { order: 'X-E' }, { company: 'east', order: 'oe2' }],
        ['its own source: the number of two companies', 'zhang', INVOICE, { order: 'X-1' }, REFUSED],
        ['its own source: the number of another company alone', 'zhang', INVOICE, { order: 'X-S' }, REFUSED],
        ['its own source: a named company settles it', 'zhang', INVOICE, { [CO]: 'East', order: 'X-1' }, { company: 'east', order: 'oe1' }],
      ] as Array<[string, Person, string, Row, Row]>) {
        const key = object === INVOICE ? 'no' : 'doc';
        const got = await one(who, object, { [key]: `S-${n++}`, ...row }, 'order');
        expect(got, what).toEqual(expected);
        if (!('order' in expected)) continue;
        const made = await send(token[who], 'POST', `/data/${object}`, {
          [key]: `S-${n++}`, order: expected.order, ...(row.contract ? { contract: 'cs' } : {}), ...(row[CO] ? { [CO]: `irc_${row[CO].toLowerCase()}` } : {}),
        });
        expect(made.status, made.text).toBeLessThan(300);
        const [stored] = await ql.find(object, { where: { id: made.body.id }, ...SYS });
        expect(String(stored[CO] ?? 'none').replace('irc_', ''), `${what}: the create`).toBe(expected.company);
      }
    });

    it('two records that hold the number in two fields raise the same doubt as two that hold it in one', async () => {
      await put(ORDER, [
        { id: 'fe1', ref: 'F-1', [CO]: 'irc_east' }, { id: 'fs1', alt: 'F-1', [CO]: 'irc_south' },
        { id: 'fs2', ref: 'F-2', [CO]: 'irc_south' }, { id: 'fe2', alt: 'F-2', [CO]: 'irc_east' },
        { id: 'fe3', ref: 'F-3', alt: 'F-3', [CO]: 'irc_east' },
      ]);
      const before = await held(INVOICE, 'no', 'order');
      for (const number of ['F-1', 'F-2']) {
        expect(await one('zhang', INVOICE, { no: `W-${number}`, order: number }, 'order'), number)
          .toEqual({ code: 'reference_not_found', error: expect.stringContaining(PER_COMPANY('Order', number)) }); // adr0112-ok: D6 field-level code, not the error catalog
      }
      expect(await held(INVOICE, 'no', 'order')).toEqual(before);
      expect(await one('zhang', INVOICE, { no: 'W-3', order: 'F-3' }, 'order')).toEqual({ company: 'east', order: 'fe3' });
    });

    it('[#47083] a number that is the title of its record is looked up in the company of the row too', async () => {
      await put(VOUCHER, [
        { id: 've1', no: 'V-1', [CO]: 'irc_east' }, { id: 'vs1', no: 'V-1', [CO]: 'irc_south' },
        { id: 've2', no: 'V-E', [CO]: 'irc_east' }, { id: 'vs2', no: 'V-S', [CO]: 'irc_south' },
      ]);
      const REFUSED = { code: 'reference_not_found', error: expect.stringContaining('Voucher: each company can have its own "V-') }; // adr0112-ok: D6 field-level code, not the error catalog
      let n = 0;
      for (const [what, who, object, row, expected] of [
        ['only another company holds it, the row names its own', 'both', PAYMENT, { [CO]: 'East', voucher: 'V-S' }, REFUSED],
        ['only another company holds it', 'zhang', PAYMENT, { voucher: 'V-S' }, REFUSED],
        ['the company that holds it', 'both', PAYMENT, { [CO]: 'South', voucher: 'V-S' }, { company: 'south', voucher: 'vs2' }],
        ['both companies hold it', 'both', PAYMENT, { [CO]: 'South', voucher: 'V-1' }, { company: 'south', voucher: 'vs1' }],
        ['the id names a record of any company', 'zhang', PAYMENT, { voucher: 'vs2' }, { company: 'east', voucher: 'vs2' }],
        ['its own source: another company alone', 'zhang', INVOICE, { voucher: 'V-S' }, REFUSED],
        ['its own source: both companies', 'zhang', INVOICE, { voucher: 'V-1' }, REFUSED],
        ['its own source: the person\'s company alone', 'zhang', INVOICE, { voucher: 'V-E' }, { company: 'east', voucher: 've2' }],
      ] as Array<[string, Person, string, Row, Row]>) {
        expect(await one(who, object, { [object === INVOICE ? 'no' : 'doc']: `TI-${n++}`, ...row }, 'voucher'), what).toEqual(expected);
      }
      // An update: the company of the stored record.
      await put(PAYMENT, [{ id: 'tu1', doc: 'TU-1', [CO]: 'irc_south' }]);
      const upsert = { writeMode: 'upsert', matchFields: ['doc'] };
      expect(said(await load('both', PAYMENT, [{ doc: 'TU-1', voucher: 'V-E' }], upsert))).toEqual(['reference_not_found']);
      expect(said(await load('both', PAYMENT, [{ doc: 'TU-1', voucher: 'V-1' }], upsert))).toEqual(['updated']);
      expect((await ql.find(PAYMENT, { where: { id: 'tu1' }, ...SYS }))[0].voucher).toBe('vs1');
    });

    it('two such cells of a row are looked up in one company', async () => {
      const row = { order: 'X-1', product: 'P-1' };
      for (const [who, more, ids] of [['zhang', {}, ['oe1', 'pe']], ['both', { [CO]: 'South' }, ['os1', 'ps']]] as Array<[Person, Row, string[]]>) {
        const [done] = (await load(who, PAYMENT, [{ doc: `T-${who}`, ...row, ...more }])).results;
        const [stored] = await ql.find(PAYMENT, { where: { id: done.id }, ...SYS });
        expect([stored.order, stored.product]).toEqual(ids);
      }
    });

    it('nothing is said of a record the person cannot read, nor by other words', async () => {
      const say = async (who: Person, row: Row) => {
        const { code, error } = (await one(who, PAYMENT, { doc: 'U-1', ...row }, 'own_order')) as Row;
        expect(code).toBe('reference_not_found');
        return error.replaceAll(row.own_order, '#');
      };
      // Held by South alone, then by nobody.
      expect(await say('zhang', { own_order: 'Q-2' })).toBe(PLAIN('Own order', '#'));
      expect(await say('zhang', { own_order: 'Q-404' })).toBe(PLAIN('Own order', '#'));
      expect(await say('both', { [CO]: 'South', own_order: 'Q-4' })).toBe(PLAIN('Own order', '#'));
      // The person reads East's. South holds the number too, then it does not: one sentence.
      const taken = await say('both', { [CO]: 'South', own_order: 'Q-1B' });
      expect(taken).toContain(PER_COMPANY('Own order', '#'));
      expect(await say('both', { [CO]: 'South', own_order: 'Q-2B' })).toBe(taken);
      // Of two holders the person reads one, in their own company.
      expect(await one('zhang', PAYMENT, { doc: 'U-2', own_order: 'Q-1' }, 'own_order')).toEqual({ company: 'east', own_order: 'pre' });
      // A company column nobody reads tells nothing for certain.
      expect(await one('zhang', PAYMENT, { doc: 'U-3', hidden_order: 'H-1' }, 'hidden_order')).toMatchObject({ error: expect.stringContaining(PER_COMPANY('Hidden order', 'H-1')) });
    });

    it('[#47075] the report marks such a cell by data, and not one whose number only others can read', async () => {
      for (const dryRun of [true, false]) {
        const { results } = await post('both', PAYMENT, { dryRun, rows: [
          { doc: 'M-1', [CO]: 'South', own_order: 'Q-1B' }, { doc: 'M-2', [CO]: 'South', own_order: 'Q-4' }, { doc: 'M-3', [CO]: 'South', own_order: 'Q-404' },
        ] });
        expect(results.map((r: Row) => r.errors.map((e: Row) => [e.field, e.code, e.perCompany])), String(dryRun)).toEqual([
          [['own_order', 'reference_not_found', true]], // adr0112-ok: D6 field-level code, not the error catalog
          [['own_order', 'reference_not_found', undefined]], // adr0112-ok: D6 field-level code, not the error catalog
          [['own_order', 'reference_not_found', undefined]], // adr0112-ok: D6 field-level code, not the error catalog
        ]);
      }
    });

    it('a company the person may not act for is refused as its create is, and nothing is written', async () => {
      const before = await held(PAYMENT, 'doc', 'order');
      const done = await load('zhang', PAYMENT, [{ doc: 'F-1', [CO]: 'South', order: 'X-1' }]);
      expect(said(done)).toEqual(['PERMISSION_DENIED']);
      expect(await held(PAYMENT, 'doc', 'order')).toEqual(before);
    });

    it('a row that updates a record: its number is looked up in the company the record is in', async () => {
      await clear(PAYMENT);
      await put(PAYMENT, [{ id: 'y1', doc: 'D-1', [CO]: 'irc_south' }, { id: 'y2', doc: 'D-2', [CO]: 'irc_south' }, { id: 'y3', doc: 'D-3', [CO]: 'irc_south' }]);
      const upsert = { writeMode: 'upsert', matchFields: ['doc'] };
      const done = await load('both', PAYMENT, [
        { doc: 'D-1', order: 'X-1' }, { doc: 'D-2', [CO]: 'East', order: 'X-1' }, { doc: 'D-3', order: 'X-E' }, { doc: 'D-4', order: 'X-1' },
      ], upsert);
      expect(said(done), JSON.stringify(done.results)).toEqual(['updated', 'updated', 'reference_not_found', 'created']);
      expect(await held(PAYMENT, 'doc', 'order')).toEqual(['east/D-4 -> oe1', 'south/D-1 -> os1', 'south/D-2 -> os1', 'south/D-3 -> ']);
    });

    it('a match key that holds the number: the row finds its record, and twice in one file is refused', async () => {
      await clear(PAYMENT);
      await put(PAYMENT, [{ id: 'k1', doc: 'K', order: 'oe1', [CO]: 'irc_east' }]);
      const upsert = { writeMode: 'upsert', matchFields: ['order', 'doc'] };
      expect(said(await load('zhang', PAYMENT, [{ order: 'X-1', doc: 'K', product: 'P-1' }], upsert))).toEqual(['updated']);
      expect(await held(PAYMENT, 'doc', 'product')).toEqual(['east/K -> pe']);
      expect(said(await load('zhang', PAYMENT, [{ order: 'X-1', doc: 'K2' }, { order: 'X-1', doc: 'K2' }], upsert))).toEqual(['DUPLICATE_MATCH_KEY', 'DUPLICATE_MATCH_KEY']);
    });

    it('the match key and the reference are both unique inside a company; one number twice in a file names one record', async () => {
      await clear(INVOICE);
      await put(INVOICE, [{ id: 'ie', no: 'I-1', [CO]: 'irc_east' }, { id: 'is', no: 'I-1', [CO]: 'irc_south' }]);
      const upsert = { writeMode: 'upsert', matchFields: ['no'] };
      const done = await load('both', INVOICE, [
        { no: 'I-1', [CO]: 'South', order: 'X-1' }, { no: 'I-1', [CO]: 'East', order: 'X-1' }, { no: 'I-2', [CO]: 'South', order: 'X-1' }, { no: 'I-2', [CO]: 'South', order: 'X-1' },
      ], upsert);
      expect(said(done), JSON.stringify(done.results)).toEqual(['updated', 'updated', 'DUPLICATE_MATCH_KEY', 'DUPLICATE_MATCH_KEY']);
      expect(said(await load('both', INVOICE, [{ no: 'I-3', [CO]: 'South', order: 'X-1' }, { no: 'I-4', [CO]: 'South', order: 'X-1' }], upsert))).toEqual(['created', 'created']);
      expect(await held(INVOICE, 'no', 'order')).toEqual(['east/I-1 -> oe1', 'south/I-1 -> os1', 'south/I-3 -> os1', 'south/I-4 -> os1']);
    });

    it('a row that names an earlier row of its file by such a number', async () => {
      const rows = [{ title: 'New', ref: 'N-1' }, { title: 'Next', ref: 'N-2', replaces: 'N-1' }];
      // A dry run stores nothing, so it finds no record of the file: as with a number of the whole organization.
      expect(said(await post('zhang', ORDER, { rows, dryRun: true }))).toEqual(['created', 'reference_not_found']);
      const done = await post('zhang', ORDER, { rows });
      expect(said(done), JSON.stringify(done.results)).toEqual(['created', 'created']);
      const [next] = await ql.find(ORDER, { where: { ref: 'N-2' }, ...SYS });
      expect(next.replaces).toBe(done.results[0].id);
      // South's N-1 is stored, East's comes in this file.
      await put(ORDER, [{ id: 'osn', ref: 'N-7', [CO]: 'irc_south' }]);
      const both = await post('zhang', ORDER, { rows: [{ title: 'Seven', ref: 'N-7' }, { title: 'Eight', ref: 'N-8', replaces: 'N-7' }] });
      expect(said(both), JSON.stringify(both.results)).toEqual(['created', 'created']);
      expect((await ql.find(ORDER, { where: { ref: 'N-8' }, ...SYS }))[0].replaces).toBe(both.results[0].id);
    });

    it('a row that names an earlier row of its file by its title, where a stored order has that title as its number', async () => {
      await put(ORDER, [{ id: 'ot1', ref: 'T-1', [CO]: 'irc_east' }]);
      const rows = (n: number, title: string) => [{ title, ref: `TA-${n}` }, { title: `Follows ${n}`, ref: `TB-${n}`, replaces: 'T-1' }];
      const replaced = async (n: number) => (await ql.find(ORDER, { where: { ref: `TB-${n}` }, ...SYS }))[0].replaces;
      // No row has the title: the number finds the stored order.
      expect(said(await load('zhang', ORDER, rows(1, 'Another')))).toEqual(['created', 'created']);
      expect(await replaced(1)).toBe('ot1');
      const done = await load('zhang', ORDER, rows(2, 'T-1'));
      expect(said(done), JSON.stringify(done.results)).toEqual(['created', 'created']);
      expect(await replaced(2)).toBe(done.results[0].id);
    });

    it('a row that names an order by a title that an earlier row gave it, in a file with such a number', async () => {
      await put(ORDER, ['ta', 'tb', 'tc', 'td', 'te'].map((id) => ({ id, title: `Title ${id}`, [CO]: 'irc_east' })));
      const done = await post('zhang', ORDER, { writeMode: 'update', matchFields: ['id'], rows: [
        { id: 'te', replaces: 'X-E' }, { id: 'ta', title: 'Renamed' }, { id: 'tb', title: 'Title ta' }, { id: 'tc', replaces: 'Title ta' }, { id: 'td', replaces: 'Title tb' },
      ] });
      expect(said(done), JSON.stringify(done.results)).toEqual(['updated', 'updated', 'updated', 'updated', 'reference_not_found']);
      const now = await ql.find(ORDER, { where: { id: { $in: ['tc', 'td', 'te'] } }, ...SYS });
      expect(now.map((r: Row) => `${r.id} -> ${r.replaces ?? ''}`).sort()).toEqual(['tc -> tb', 'td -> ', 'te -> oe2']);
    });

    it('a line of its own file is of the company of the invoice it names', async () => {
      await clear(LINE, INVOICE);
      await put(INVOICE, [{ id: 'i7', no: 'I-7', doc: 'DOC-7', [CO]: 'irc_south' }]);
      const done = await load('zhang', LINE, [{ invoice: 'DOC-7', product: 'P-1', qty: 1 }]);
      expect(said(done), JSON.stringify(done.results)).toEqual(['created']);
      expect(await held(LINE, 'invoice', 'product')).toEqual(['south/i7 -> ps']);
    });

    it('documents with lines: the document\'s order and the products of its lines are of its company', async () => {
      await clear(LINE, INVOICE);
      await put(INVOICE, [{ id: 'i1', no: 'I-1', [CO]: 'irc_south' }]);
      const csv = ['No,Company,Order,Product,Qty', 'I-1,South,X-1,P-1,1', 'I-1,East,X-1,P-1,2', ',,,P-1,3', 'I-2,South,X-1,P-1,4', 'I-3,South,X-E,P-1,5'].join('\n');
      const file = { format: 'csv', csv, rows: undefined, writeMode: undefined, mappingName: 'irc_invoices' };
      const done = await load('both', INVOICE, [], file);
      expect(said(done), JSON.stringify(done.results)).toEqual(['updated', 'created', 'created', 'created', 'reference_not_found']);
      expect(done.results[4].error).toContain(PER_COMPANY('Order', 'X-E'));
      expect(await held(INVOICE, 'no', 'order')).toEqual(['east/I-1 -> oe1', 'south/I-1 -> os1', 'south/I-2 -> os1']);
      expect(await held(LINE, 'qty', 'product')).toEqual(['east/2 -> pe', 'east/3 -> pe', 'south/1 -> ps', 'south/4 -> ps']);
    });
  });
});
