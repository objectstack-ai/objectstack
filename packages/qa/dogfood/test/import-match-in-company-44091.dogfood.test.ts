// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44091, ADR-0117 D2, ADR-0120 D1] An import whose match key is unique inside
// a company finds the record of the row's own company, over the real HTTP stack:
// first with no company, then with one, then in a group of two.
//
//   Group (company, top)
//   ├─ Finance (department)   head
//   ├─ East (company)         zhang, li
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

const CONTRACT = 'imc_contract';
/** Everybody reads and changes it. */
const INVOICE = 'imc_invoice';
/** Everybody reads it, its owner changes it. */
const SHOWN = 'imc_shown';
/** Its owner reads it and nobody else. */
const PRIVATE = 'imc_private';
/** Its company is its parent's, which a file may bring in an earlier row. */
const PLAN = 'imc_plan';
/** Nobody reads its company column. */
const HIDDEN = 'imc_hidden';
const ORDER = 'imc_order';
const LINE = 'imc_order_line';
const CUSTOMER = 'imc_customer';
/** Follows a contract everybody reads, and is kept to its own company (#48183); a line of it follows it. */
const QUOTE = 'imc_quote';
const QUOTE_LINE = 'imc_quote_line';

const invoice = (name: string, sharingModel: string, more: Row = {}) => ObjectSchema.create({
  name, label: name, sharingModel, ...more, owningCompany: { inheritFrom: ['contract'] },
  fields: {
    no: Field.text({ label: 'No', required: true, unique: 'company' }),
    title: Field.text({ label: 'Title' }),
    ref: Field.text({ label: 'Reference', unique: true }),
    contract: Field.lookup(CONTRACT, { label: 'Contract' }),
  },
} as never);
/** The company of the record of the same kind it names by title. */
const underParent = (name: string) => ({
  name, label: name, sharingModel: 'public_read_write', nameField: 'title', owningCompany: { inheritFrom: ['parent'] },
  fields: { no: Field.text({ label: 'No', required: true, unique: 'company' }), title: Field.text({ label: 'Title' }), parent: Field.lookup(name, { label: 'Parent', displayField: 'title' } as never) },
});
const objects = [
  ObjectSchema.create({ name: CONTRACT, label: 'Contract', sharingModel: 'public_read_write', nameField: 'name', fields: { name: Field.text({ label: 'Name', required: true }) } }),
  invoice(INVOICE, 'public_read_write'), invoice(SHOWN, 'public_read'), invoice(PRIVATE, 'private'), invoice(HIDDEN, 'public_read_write'),
  ObjectSchema.create(underParent(PLAN) as never), ObjectSchema.create({ ...underParent(ORDER), label: 'Order' } as never),
  ObjectSchema.create({
    name: LINE, label: 'Order line', sharingModel: 'controlled_by_parent',
    fields: { order: Field.masterDetail(ORDER, { label: 'Order', required: true }), product: Field.text({ label: 'Product', required: true }) },
  }),
  ObjectSchema.create({
    name: QUOTE, label: 'Quote', sharingModel: 'controlled_by_parent', sharing: { controlledByParent: { withinRecordCompany: true } },
    // Of the company that sells, and not of the one the contract is of.
    owningCompany: { inheritFrom: ['offer'] },
    fields: { offer: Field.lookup(CONTRACT, { label: 'Offer' }), no: Field.text({ label: 'No', required: true, unique: 'company' }), title: Field.text({ label: 'Title' }), contract: Field.masterDetail(CONTRACT, { label: 'Contract', required: true }) },
  } as never),
  ObjectSchema.create({
    name: QUOTE_LINE, label: 'Quote line', sharingModel: 'controlled_by_parent',
    fields: { quote: Field.masterDetail(QUOTE, { label: 'Quote', required: true }), product: Field.text({ label: 'Product', required: true }) },
  }),
  ObjectSchema.create({
    name: CUSTOMER, label: 'Customer', sharingModel: 'public_read_write', nameField: 'name',
    fields: { name: Field.text({ label: 'Name', required: true, unique: true }), city: Field.text({ label: 'City' }) },
  }),
];
const columns = [
  { source: 'No', target: 'no' }, { source: 'Title', target: 'title' }, { source: 'Company', target: CO, transform: 'lookup' as const },
  { source: 'Contract', target: 'contract', transform: 'lookup' as const },
];
const mappings = [
  defineMapping({ name: 'imc_invoices', label: 'Invoices', targetObject: INVOICE, sourceFormat: 'json', mode: 'upsert', upsertKey: ['no'], fieldMapping: columns }),
  defineMapping({
    name: 'imc_orders', label: 'Orders', targetObject: ORDER, mode: 'upsert', upsertKey: ['no'],
    fieldMapping: [{ source: 'No', target: 'no' }, { source: 'Title', target: 'title' }, { source: 'Company', target: CO, transform: 'lookup' }, { source: 'Parent', target: 'parent', transform: 'lookup' }],
    children: [{ targetObject: LINE, fieldMapping: [{ source: 'Product', target: 'product' }], absentLines: 'delete' }],
  }),
  defineMapping({
    name: 'imc_quotes', label: 'Quotes', targetObject: QUOTE, mode: 'upsert', upsertKey: ['no'], fieldMapping: columns,
    children: [{ targetObject: QUOTE_LINE, fieldMapping: [{ source: 'Product', target: 'product' }], absentLines: 'delete' }],
  }),
];

const all = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const baseline = PermissionSetSchema.parse({
  name: 'imc_baseline', label: 'Baseline',
  objects: { ...Object.fromEntries(objects.map((o) => [o.name, all])), sys_import_job: { allowRead: true } },
  fields: { [`${HIDDEN}.${CO}`]: { readable: false, editable: false } },
});

const PEOPLE = { zhang: 'imc_east', li: 'imc_east', chen: 'imc_south', head: 'imc_finance', both: 'imc_east' } as const;
type Person = keyof typeof PEOPLE;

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
const ok = async (who: Person, method: string, path: string, body?: unknown) => {
  const done = await send(token[who], method, path, body);
  expect(done.status, `${method} ${path}: ${done.text}`).toBeLessThan(300);
  return done.body;
};
const post = (who: Person, object: string, more: Row) => ok(who, 'POST', `/data/${object}/import`, { format: 'json', writeMode: 'upsert', matchFields: ['no'], ...more });
const orders = (lines: string[]) => ({ format: 'csv', csv: lines.join('\n'), rows: undefined, matchFields: undefined, writeMode: undefined, mappingName: 'imc_orders' });
const said = (done: Row) => done.results.map((r: Row) => r.code ?? r.action);
/** Import as a dry run, then for real: both must say the same. */
const load = async (who: Person, object: string, rows: Row[], more: Row = {}) => {
  const dry = await post(who, object, { rows, ...more, dryRun: true });
  const done = await post(who, object, { rows, ...more });
  expect(said(dry), 'the dry run').toEqual(said(done));
  return done;
};
/** Every stored record as `company/number: title`, sorted. */
const held = async (object: string): Promise<string[]> =>
  (await ql.find(object, { limit: 1000, ...SYS })).map((r: Row) => `${(r[CO] ?? 'none').replace('imc_', '')}/${r.no}: ${r.title ?? ''}`).sort();
const put = (object: string, rows: Array<[company: string | null, no: string, owner?: Person]>) => Promise.all(rows.map(([company, no, owner]) =>
  ql.insert(object, { [CO]: company, no, title: 'old', ...(owner ? { owner_id: userId[owner] } : {}) }, { context: { isSystem: true, tenantId: organization } })));
const clear = async (...of: string[]) => { for (const object of of) await ql.delete(object, { where: {}, multi: true, ...SYS }); };
const unit = (id: string, name: string, kind: string, parent?: string) => ql.insert('sys_business_unit', {
  id, name, kind, active: true, organization_id: organization, ...(parent ? { parent_business_unit_id: parent } : {}),
}, SYS);
const belongs = (who: Person, to: string = PEOPLE[who]) => ql.insert('sys_business_unit_member', { user_id: userId[who], business_unit_id: to, is_primary: to === PEOPLE[who] }, SYS);
/** One import job, waited for. */
const job = async (who: Person, object: string, rows: Row[]) => {
  const { jobId } = await ok(who, 'POST', `/data/${object}/import/jobs`, { format: 'json', writeMode: 'upsert', matchFields: ['no'], rows });
  for (let i = 0; i < 200; i++) {
    const body = await ok(who, 'GET', `/data/import/jobs/${jobId}/results`);
    if (!['pending', 'running'].includes(body.status)) return { jobId, ...body };
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`import job ${jobId} did not finish`);
};

beforeAll(async () => {
  stack = await bootStack(defineStack({
    manifest: { id: 'com.dogfood.import-match-in-company', namespace: 'imc', version: '0.0.0', type: 'app', name: 'Import match in company' },
    objects, mappings,
  } as never) as never, {
    companies: 'any-number',
    security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, baseline], fallbackPermissionSet: baseline.name }),
  } as never);
  ql = await stack.kernel.getServiceAsync('objectql');
  // The first account to sign up is the deployment's administrator, so it is nobody of the scene.
  await stack.signUp('imc-first@verify.test');
  for (const who of Object.keys(PEOPLE) as Person[]) {
    const email = `imc-${who}@verify.test`;
    token[who] = await stack.signUp(email);
    userId[who] = String((await ql.findOne('sys_user', { where: { email }, ...SYS })).id);
  }
  organization = (await ql.find('sys_organization', { limit: 1, ...SYS }))[0]?.id;
  if (!organization) {
    organization = 'imc_org';
    await ql.insert('sys_organization', { id: organization, name: 'Group', slug: 'imc-group' }, SYS);
  }
}, 180_000);

afterAll(async () => { await stack?.stop?.(); });

describe('[#44091] an import finds the record of the row\'s own company', () => {
  it('in an organization without a company, the number is one in the organization', async () => {
    await put(INVOICE, [[null, 'INV-1']]);
    const done = await load('zhang', INVOICE, [{ no: 'INV-1', title: 'new' }, { no: 'INV-2', title: 'more' }]);
    expect(said(done)).toEqual(['updated', 'created']);
    expect(await held(INVOICE)).toEqual(['none/INV-1: new', 'none/INV-2: more']);
    expect(said(await load('zhang', INVOICE, [{ no: 'INV-3' }, { no: 'INV-3' }]))).toEqual(['DUPLICATE_MATCH_KEY', 'DUPLICATE_MATCH_KEY']);
  });

  it('with one company, a row of it does not touch a record from before there was one', async () => {
    await unit('imc_east', 'East', 'company');
    await belongs('zhang');
    await put(INVOICE, [['imc_east', 'INV-2']]);
    const done = await load('zhang', INVOICE, [{ no: 'INV-1', title: 'East' }, { no: 'INV-2', title: 'East' }]);
    expect(said(done)).toEqual(['created', 'updated']);
    // Somebody of no company still finds the records without one.
    expect(said(await load('head', INVOICE, [{ no: 'INV-1', title: 'head' }]))).toEqual(['updated']);
    expect(await held(INVOICE)).toEqual(['east/INV-1: East', 'east/INV-2: East', 'none/INV-1: head', 'none/INV-2: more']);
  });

  describe('in a group of two companies', () => {
    const contract = {} as Record<'East deal' | 'South deal', string>;
    beforeAll(async () => {
      await unit('imc_group', 'Group', 'company');
      await ql.update('sys_business_unit', { id: 'imc_east', parent_business_unit_id: 'imc_group' }, SYS);
      await unit('imc_south', 'South', 'company', 'imc_group');
      await unit('imc_finance', 'Finance', 'department', 'imc_group');
      for (const who of ['li', 'chen', 'head', 'both'] as const) await belongs(who);
      await belongs('both', 'imc_south');
      contract['East deal'] = (await ok('zhang', 'POST', `/data/${CONTRACT}`, { name: 'East deal' })).id;
      contract['South deal'] = (await ok('chen', 'POST', `/data/${CONTRACT}`, { name: 'South deal' })).id;
    });

    /** INV-001 in East, in South and without a company. */
    const three = async (object = INVOICE) => {
      await clear(object);
      await put(object, [['imc_east', 'INV-001', 'zhang'], ['imc_south', 'INV-001', 'chen'], [null, 'INV-001', 'head']]);
    };

    it.each([
      ['matchFields', {}, (r: Row) => r],
      ['a saved mapping', { matchFields: undefined, writeMode: undefined, mappingName: 'imc_invoices' }, ({ no, title, [CO]: company }: Row) => ({ No: no, Title: title, Company: company ?? '' })],
    ] as const)('%s: one file with both companies\' rows updates each company\'s own', async (_how, more, spell) => {
      await three();
      const done = await load('both', INVOICE, [
        { no: 'INV-001', [CO]: 'South', title: 'S' }, { no: 'INV-001', [CO]: 'East', title: 'E' }, { no: 'INV-002', [CO]: 'South', title: 'S2' },
      ].map(spell), more);
      expect(said(done), JSON.stringify(done.results)).toEqual(['updated', 'updated', 'created']);
      expect(await held(INVOICE)).toEqual(['east/INV-001: E', 'none/INV-001: old', 'south/INV-001: S', 'south/INV-002: S2']);
    });

    it('without a company column, a row is of the source document\'s company, else the owner\'s, else the importing person\'s', async () => {
      await three();
      for (const [who, row, expected] of [
        ['zhang', { title: 'by zhang' }, ['east/INV-001: by zhang', 'none/INV-001: old', 'south/INV-001: old']],
        ['chen', { title: 'by chen' }, ['east/INV-001: by zhang', 'none/INV-001: old', 'south/INV-001: by chen']],
        ['zhang', { title: 'contract', contract: 'South deal' }, ['east/INV-001: by zhang', 'none/INV-001: old', 'south/INV-001: contract']],
        ['chen', { title: 'owner', owner_id: userId.zhang }, ['east/INV-001: owner', 'none/INV-001: old', 'south/INV-001: contract']],
        ['head', { title: 'by head' }, ['east/INV-001: owner', 'none/INV-001: by head', 'south/INV-001: contract']],
      ] as Array<[Person, Row, string[]]>) {
        expect(said(await load(who, INVOICE, [{ no: 'INV-001', ...row }])), String(row.title)).toEqual(['updated']);
        expect(await held(INVOICE), String(row.title)).toEqual(expected);
      }
      // Created where it was looked for: the same rows with a new number.
      const made = await load('zhang', INVOICE, [{ no: 'INV-9' }, { no: 'INV-9', contract: 'South deal', title: 'c' }]);
      expect(said(made)).toEqual(['created', 'created']);
      expect((await held(INVOICE)).filter((r) => r.includes('INV-9'))).toEqual(['east/INV-9: ', 'south/INV-9: c']);
    });

    it('the same number twice in one company is refused, whatever says the company', async () => {
      await three();
      const done = await load('zhang', INVOICE, [
        { no: 'INV-001', contract: 'South deal' }, { no: 'INV-001', title: 'E' }, { no: 'INV-001', [CO]: 'South' },
      ]);
      expect(said(done)).toEqual(['DUPLICATE_MATCH_KEY', 'updated', 'DUPLICATE_MATCH_KEY']);
      expect(done.results[0].error).toContain('1, 3');
      expect(await held(INVOICE)).toEqual(['east/INV-001: E', 'none/INV-001: old', 'south/INV-001: old']);
    });

    it('ordered key sets: a reference of the organization across companies, the number within one', async () => {
      await three();
      await ql.insert(INVOICE, { no: 'INV-7', ref: 'R-7', [CO]: 'imc_south', title: 'old' }, SYS);
      const done = await load('zhang', INVOICE, [{ ref: 'R-7', title: 'by ref' }, { no: 'INV-001', title: 'by no' }], { matchFields: [['ref'], ['no']] });
      expect(said(done)).toEqual(['updated', 'updated']);
      expect(await held(INVOICE)).toEqual(['east/INV-001: by no', 'none/INV-001: old', 'south/INV-001: old', 'south/INV-7: by ref']);
    });

    it('a job does the same, and its undo puts each company\'s record back', async () => {
      await three();
      const before = await held(INVOICE);
      const done = await job('both', INVOICE, [{ no: 'INV-001', [CO]: 'South', title: 'S' }, { no: 'INV-001', title: 'E' }, { no: 'INV-8', [CO]: 'South', title: 'S8' }]);
      expect(said(done), JSON.stringify(done.results)).toEqual(['updated', 'updated', 'created']);
      expect(await held(INVOICE)).toEqual(['east/INV-001: E', 'none/INV-001: old', 'south/INV-001: S', 'south/INV-8: S8']);
      expect(await ok('both', 'POST', `/data/import/jobs/${done.jobId}/undo`)).toMatchObject({ deleted: 1, restored: 2, failed: 0 });
      expect(await held(INVOICE)).toEqual(before);
    });

    it('documents with lines: one number under each other in two companies is two orders', async () => {
      await clear(ORDER);
      await put(ORDER, [['imc_east', 'O-1'], ['imc_south', 'O-1']]);
      const done = await load('both', ORDER, [], orders(['No,Company,Title,Product', 'O-1,South,S,Bolt', ',,,Nut', 'O-1,East,E,Washer', 'O-1,,,Screw', 'O-2,South,S2,Pin']));
      expect(done.documents, JSON.stringify(done.results)).toMatchObject({ total: 3, created: 1, updated: 2, failed: 0 });
      expect(await held(ORDER)).toEqual(['east/O-1: E', 'south/O-1: S', 'south/O-2: S2']);
      const lines = async (company: string, no: string) => {
        const [order] = await ql.find(ORDER, { where: { [CO]: company, no }, ...SYS });
        return (await ql.find(LINE, { where: { order: order.id }, ...SYS })).map((l: Row) => l.product).sort();
      };
      expect([await lines('imc_south', 'O-1'), await lines('imc_east', 'O-1'), await lines('imc_south', 'O-2')])
        .toEqual([['Bolt', 'Nut'], ['Screw', 'Washer'], ['Pin']]);
    });

    it('documents with lines kept to their own company: another company\'s is neither changed nor given lines', async () => {
      const deal = contract['East deal'];
      const south = await ok('chen', 'POST', `/data/${QUOTE}`, { no: 'Q-1', title: 'old', contract: deal });
      await ok('chen', 'POST', `/data/${QUOTE_LINE}`, { quote: south.id, product: 'Bolt' });
      const quotes = (company: string) => post('zhang', QUOTE, { ...orders(['No,Title,Contract,Company,Product', `Q-1,new,East deal,${company},Nut`, ',,,,Pin']), mappingName: 'imc_quotes' });
      const named = await quotes('South');
      expect(named.documents, JSON.stringify(named.results)).toMatchObject({ total: 1, created: 0, updated: 0, failed: 1 });
      const own = await quotes('');
      expect(own.documents, JSON.stringify(own.results)).toMatchObject({ total: 1, created: 1, updated: 0, failed: 0 });
      expect(await held(QUOTE)).toEqual(['east/Q-1: new', 'south/Q-1: old']);
      const lines = async (where: Row) => (await ql.find(QUOTE_LINE, { where, ...SYS })).map((l: Row) => l.product).sort();
      expect(await lines({ quote: south.id })).toEqual(['Bolt']);
      expect(await lines({ quote: { $ne: south.id } })).toEqual(['Nut', 'Pin']);
      await clear(QUOTE_LINE, QUOTE);
    });

    it.each([['late', 'plain'], ['plain', 'late']])('a company known only in a row\'s own turn: the first of two rows with one number writes, the other does not (%s, %s)', async (...order) => {
      for (const stored of [true, false]) {
        await clear(PLAN);
        if (stored) await put(PLAN, [['imc_east', 'P-1']]);
        const done = await post('zhang', PLAN, { rows: [{ no: 'P-7', title: 'above' }, ...order.map((title) => ({ no: 'P-1', title, ...(title === 'late' ? { parent: 'above' } : {}) }))] });
        expect(said(done)).toEqual(['created', stored ? 'updated' : 'created', 'DUPLICATE_MATCH_KEY']);
        expect(done.results[2].error).toContain('An earlier row of this import already writes the record');
        expect(await held(PLAN)).toEqual([`east/P-1: ${order[0]}`, 'east/P-7: above']);
      }
      await clear(LINE, ORDER);
      await put(ORDER, [['imc_east', 'O-1']]);
      const rows = order.map((title) => `O-1,${title},${title === 'late' ? 'above' : ''},${title}`);
      const done = await post('zhang', ORDER, orders(['No,Title,Parent,Product', 'O-7,above,,Top', rows[0]!, 'O-9,gap,,Gap', rows[1]!]));
      expect(said(done)).toEqual(['created', 'updated', 'created', 'DOCUMENT_ROWS_INVALID']);
      expect(await held(ORDER)).toEqual([`east/O-1: ${order[0]}`, 'east/O-7: above', 'east/O-9: gap']);
      expect((await ql.find(LINE, { limit: 100, ...SYS })).map((l: Row) => l.product).sort()).toEqual(['Gap', 'Top', order[0]]);
    });

    it('ordered key sets, one of which names the company: the rows are compared by the set each is matched by', async () => {
      const matchFields = [[CO, 'title'], ['no']];
      const two = async () => { await clear(INVOICE); await put(INVOICE, [['imc_east', 'INV-1'], ['imc_east', 'INV-2']]); };
      await two();
      expect(said(await load('zhang', INVOICE, [{ no: 'INV-1', title: 'A' }, { no: 'INV-1', title: 'B' }], { matchFields }))).toEqual(['DUPLICATE_MATCH_KEY', 'DUPLICATE_MATCH_KEY']);
      expect(await held(INVOICE)).toEqual(['east/INV-1: old', 'east/INV-2: old']);
      expect(said(await load('zhang', INVOICE, [{ no: 'INV-1', title: 'A' }, { no: 'INV-2', title: 'A' }], { matchFields }))).toEqual(['updated', 'updated']);
      expect(await held(INVOICE)).toEqual(['east/INV-1: A', 'east/INV-2: A']);
    });

    it('a declaration that cannot be read once in a request lets no row over another company\'s record', async () => {
      const protocol: any = await stack.kernel.getServiceAsync('protocol');
      const read = protocol.getMetaItem;
      let left = 0;
      protocol.getMetaItem = function (args: Row) {
        return args?.name === INVOICE && --left === 0 ? Promise.reject(new Error('SQLITE_BUSY')) : read.call(this, args);
      };
      try {
        let failed = 0;
        for (let nth = 1; nth <= 6; nth++) {
          await clear(INVOICE);
          await put(INVOICE, [['imc_south', 'INV-001']]);
          left = nth;
          const done = await send(token.zhang, 'POST', `/data/${INVOICE}/import`, { format: 'json', writeMode: 'upsert', matchFields: ['no'], rows: [{ no: 'INV-001', title: 'E' }] });
          if (left <= 0) failed++;
          left = 0;
          expect(await held(INVOICE), `read ${nth}: ${done.text}`).toContain('south/INV-001: old');
        }
        expect(failed).toBeGreaterThan(1);
      } finally {
        delete protocol.getMetaItem;
      }
    });

    it('a person who may not read the company column cannot import by such a key', async () => {
      await three(HIDDEN);
      for (const dryRun of [true, false]) {
        const done = await post('zhang', HIDDEN, { rows: [{ no: 'INV-001', title: 'x' }, { no: 'INV-2', title: 'x' }], dryRun });
        expect(done).toMatchObject({ ok: 0, errors: 2 });
      }
      expect(await held(HIDDEN)).toEqual(['east/INV-001: old', 'none/INV-001: old', 'south/INV-001: old']);
    });

    it('a pull meets no such key: the object it may write, a synced copy, has no company and cannot declare it', () => {
      expect(() => invoice('imc_pulled', 'public_read_write', { managedBy: 'synced' }))
        .toThrow(expect.objectContaining({ issues: expect.arrayContaining([expect.objectContaining({ path: ['fields', 'no', 'unique'] })]) }));
    });

    it('a record the person may read and not change is found and refused, and nothing is created beside it', async () => {
      await three(SHOWN);
      const [south] = await ql.find(SHOWN, { where: { [CO]: 'imc_south' }, ...SYS });
      await ql.update(SHOWN, { id: south.id, ref: 'R-1' }, SYS);
      // As it is where the key is unique in the organization: the dry run finds the record, the import is refused it.
      for (const [row, matchFields] of [[{ no: 'INV-001', [CO]: 'South' }, ['no']], [{ ref: 'R-1' }, ['ref']]] as Array<[Row, string[]]>) {
        const rows = [{ ...row, title: 'mine now' }];
        expect(said(await post('zhang', SHOWN, { rows, matchFields, dryRun: true }))).toEqual(['updated']);
        expect(said(await post('zhang', SHOWN, { rows, matchFields }))).toEqual(['PERMISSION_DENIED']);
      }
      expect(await held(SHOWN)).toEqual(['east/INV-001: old', 'none/INV-001: old', 'south/INV-001: old']);
    });

    it('a new row that names a company the person does not reach is refused as the create is, and one that names none is of the person\'s own', async () => {
      await three();
      const create = await send(token.zhang, 'POST', `/data/${INVOICE}`, { no: 'INV-404', [CO]: 'imc_south' });
      expect([create.status, create.body.code ?? create.body.error?.code]).toEqual([403, 'PERMISSION_DENIED']);
      const done = await load('zhang', INVOICE, [{ no: 'INV-404', [CO]: 'South', title: 'S' }, { no: 'INV-404', title: 'E' }]);
      expect(said(done), JSON.stringify(done.results)).toEqual(['PERMISSION_DENIED', 'created']);
      expect(done.results[0]).toMatchObject({ ok: false, field: CO });
      expect(await held(INVOICE)).toEqual(['east/INV-001: old', 'east/INV-404: E', 'none/INV-001: old', 'south/INV-001: old']);
    });

    it('a record the person cannot read is not there: a row answers what its plain create answers', async () => {
      await clear(PRIVATE);
      await put(PRIVATE, [['imc_south', 'INV-001', 'chen'], ['imc_east', 'INV-002', 'li']]);
      const rows: Row[] = [
        // East's own file: South's number is new, and nothing says that South has it.
        { no: 'INV-001', title: 'E' },
        // Held by a colleague, then by a company the row names and the person does not reach: refused before anybody asks for the number.
        { no: 'INV-002' }, { no: 'INV-001', [CO]: 'South' },
      ];
      const seen = (done: Row) => done.results.map(({ id: _id, ...r }: Row) => r);
      const answers = async (more: Row) => {
        const dry = await post('zhang', PRIVATE, { rows, ...more, dryRun: true });
        const done = await post('zhang', PRIVATE, { rows, ...more });
        await ql.delete(PRIVATE, { where: { [CO]: 'imc_east', no: 'INV-001' }, multi: true, ...SYS });
        return [seen(dry), seen(done)];
      };
      const upsert = await answers({});
      expect(upsert).toEqual(await answers({ writeMode: 'insert', matchFields: undefined }));
      expect(upsert[1]!.map((r: Row) => r.code ?? r.action)).toEqual(['created', 'UNIQUE_VIOLATION', 'PERMISSION_DENIED']);
      // An update has no create to answer: a number South holds and one it does not read alike.
      const [taken, free] = seen(await load('zhang', PRIVATE, [{ no: 'INV-001', [CO]: 'South' }, { no: 'INV-404', [CO]: 'South' }], { writeMode: 'update' }));
      expect({ ...taken, row: 0 }).toEqual({ ...free, row: 0 });
    });

    it('customers keyed by a name that is unique in the organization: a row of South finds the one customer, whose company stays', async () => {
      const customer = await ok('zhang', 'POST', `/data/${CUSTOMER}`, { name: 'Acme' });
      for (const [who, row] of [['chen', {}], ['chen', { [CO]: 'South' }]] as Array<[Person, Row]>) {
        const done = await load(who, CUSTOMER, [{ name: 'Acme', city: `row ${Object.keys(row).length}`, ...row }], { matchFields: ['name'] });
        expect(said(done), JSON.stringify(done.results)).toEqual(['updated']);
        expect(await ql.find(CUSTOMER, { ...SYS })).toEqual([expect.objectContaining({ id: customer.id, [CO]: 'imc_east', city: `row ${Object.keys(row).length}` })]);
      }
    });

    it('a batch upsert still refuses such a key', async () => {
      const done = await send(token.zhang, 'POST', `/data/${INVOICE}/batch`, { operation: 'upsert', matchFields: ['no'], records: [{ data: { no: 'INV-001', title: 'x' } }] });
      expect([done.status, done.body.error?.code ?? done.body.code]).toEqual([400, 'INVALID_REQUEST']);
    });
  });
});
