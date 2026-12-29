// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#44106] The scenarios of a group of companies, over HTTP.
//
// The table in group-scenarios-44106.table.ts names every scenario of the card
// and where it is proven. This file reads the table, and holds what no other
// file proves: one story of a group (STORY), the single scenarios that need a
// scene of their own, and the same story in an organization with one company.
// The single scenarios stand in what the story leaves: without it most fail.
//
// The group: East with Suzhou below it, South, a head office and a shared
// centre. Units, people and posts are set by an administrator over HTTP, and
// every answer is asked for over HTTP by the person it is about. What is
// expected is worked out from the rules (the notes of 2026-12-27 in ADR-0117
// D6 to D8 and ADR-0168 D3.1), for the refused person as for the allowed one.
// Nothing is written below the API but by the run that fills old records.
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { backfillOwningCompanies } from '@objectstack/objectql';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { LATER, SCENARIOS } from './group-scenarios-44106.table.js';

type Row = Record<string, any>;
const SYS = { context: { isSystem: true } } as const;
const COLUMN = 'owning_company_id';

/** What each object says of who sees and who changes its records: the group's settings, and the plain ones they replace. */
const DEFAULTS = {
  grp_customer: ['public_read_company_write', 'public_read_write'],
  grp_contact: ['controlled_by_parent', 'controlled_by_parent'],
  grp_lead: ['private', 'private'],
  grp_quote: ['company_read', 'public_read'],
  grp_quote_line: ['controlled_by_parent', 'controlled_by_parent'],
  grp_order: ['private', 'private'],
  grp_invoice: ['company_read_write', 'public_read_write'],
  grp_price: ['company_read', 'public_read'],
  grp_product: ['public_read', 'public_read'],
  grp_partner: ['private', 'private'],
  grp_project: ['private', 'private'],
} as const;
type Obj = keyof typeof DEFAULTS;
const OBJECTS = Object.keys(DEFAULTS) as Obj[];
type Settings = 'group' | 'plain';

const text = (label: string) => Field.text({ label });
const of = (object: Obj, label: string, required = false) => Field.lookup(object, { label, required });
const master = (object: Obj, label: string) => Field.masterDetail(object, { label, required: true });
const FIELDS: Record<Obj, { fields: Row; source?: string[] }> = {
  grp_customer: { fields: {} },
  grp_contact: { fields: { customer: master('grp_customer', 'Customer') } },
  grp_lead: { fields: {} },
  grp_quote: { fields: { customer: master('grp_customer', 'Customer'), lead: of('grp_lead', 'Lead') }, source: ['lead'] },
  grp_quote_line: { fields: { quote: master('grp_quote', 'Quote') } },
  grp_order: { fields: { customer: master('grp_customer', 'Customer'), quote: of('grp_quote', 'Quote') }, source: ['quote'] },
  grp_invoice: { fields: { customer: master('grp_customer', 'Customer'), order: of('grp_order', 'Order') }, source: ['order'] },
  grp_price: { fields: {} },
  grp_product: { fields: {} },
  grp_partner: { fields: { tax_no: Field.text({ label: 'Tax number', unique: 'organization' }), supplier_no: Field.text({ label: 'Supplier number', unique: 'company' }), whole_group: Field.boolean({ label: 'For the whole group' }) } },
  grp_project: { fields: { partner: master('grp_partner', 'Partner') } },
};

const own = { allowRead: true, allowCreate: true, allowEdit: true };
const full = { ...own, allowDelete: true, allowTransfer: true, allowExport: true };
/** What each post may do. `company` is what the group says, `org` what it replaces. */
const setsOf = (settings: Settings) => {
  const company = settings === 'group' ? 'company' : 'org';
  const set = (name: string, objects: readonly Obj[], bits: Row, others: readonly Obj[] = [], less: Row = {}) => PermissionSetSchema.parse({
    name: `grp_${name}`, label: name, objects: Object.fromEntries([...objects.map((object) => [object, bits]), ...others.map((object) => [object, less])]),
  });
  const platform = { sys_user: { allowRead: true }, sys_business_unit: { allowRead: true }, sys_business_unit_member: { allowRead: true } };
  const sales = OBJECTS.filter((object) => object !== 'grp_invoice');
  const look = { allowRead: true };
  const correcting = set('correcting', ['grp_customer'], { ...look, allowEdit: true, modifyAllRecords: true });
  return [
    set('selling', sales, own, ['grp_invoice'], look),
    set('managing', OBJECTS, { ...full, readScope: company, writeScope: company }),
    set('keeping', OBJECTS, { ...own, readScope: company, writeScope: company }),
    set('assisting', sales, { ...own, readScope: company }),
    set('invoicing', ['grp_invoice'], { ...own, readScope: company, writeScope: company }, ['grp_order', 'grp_customer', 'grp_contact'], { ...look, readScope: company }),
    set('auditing', OBJECTS, { ...look, allowExport: true, readScope: 'org' }),
    set('heading', sales, { ...own, readScope: 'unit_and_below', writeScope: 'unit_and_below' }),
    set('leading', sales, { ...own, readScope: 'own_and_reports', writeScope: 'own_and_reports' }),
    { ...correcting, rowLevelSecurity: [{ name: 'grp_open_ones', object: 'grp_customer', operation: 'update' as const, using: "record.stage == 'open'" }] },
    set('visiting', ['grp_customer', 'grp_quote', 'grp_invoice', 'grp_product'], own),
    PermissionSetSchema.parse({
      name: 'grp_staffing', label: 'staffing', systemPermissions: ['setup.access'],
      objects: { ...platform, sys_user_position: full },
      adminScope: { businessUnit: 'South', includeSubtree: true, manageAssignments: true, assignablePermissionSets: ['grp_selling'] },
    }),
  ];
};
/** Post to permission set. */
const POSTS = {
  rep: 'selling', manager: 'managing', keeper: 'keeping', assistant: 'assisting', accountant: 'invoicing', auditor: 'auditing',
  department_head: 'heading', team_lead: 'leading', staffing_officer: 'staffing', visitor: 'visiting', corrector: 'correcting',
} as const;
type Post = keyof typeof POSTS;

const cel = (source: string) => ({ dialect: 'cel', source });
const appOf = (settings: Settings) => defineStack({
  manifest: { id: 'com.dogfood.group-scenarios', namespace: 'grp', version: '0.0.0', type: 'app', name: 'Group' },
  requires: ['automation', 'triggers', 'approvals', 'messaging', 'audit', 'queue', 'job'],
  objects: OBJECTS.map((name) => ObjectSchema.create({
    name, label: name, sharingModel: DEFAULTS[name][settings === 'group' ? 0 : 1], enable: { searchable: true, apiEnabled: true },
    fields: { name: Field.text({ label: 'Name', required: true, searchable: true }), note: text('Note'), stage: text('Stage'), ...FIELDS[name].fields },
    ...(FIELDS[name].source ? { owningCompany: { inheritFrom: FIELDS[name].source } } : {}),
  } as never)),
  positions: Object.entries(POSTS).map(([post, set]) => ({ name: `grp_${post}`, label: post, permissionSets: [`grp_${set}`] })),
  flows: [{
    name: 'grp_quote_approval', label: 'Quote approval', type: 'autolaunched', status: 'active', runAs: 'system',
    nodes: [
      { id: 'start', type: 'start', label: 'Submitted', config: { objectName: 'grp_quote', triggerType: 'record-after-update', condition: 'stage == "submitted" && previous.stage != "submitted"' } },
      { id: 'ask', type: 'approval', label: 'Manager', config: { approvers: [{ type: 'position', value: 'grp_manager' }], behavior: 'first_response', lockRecord: false } },
      { id: 'mark', type: 'update_record', label: 'Mark', config: { objectName: 'grp_quote', filter: { id: cel('record.id') }, fields: { stage: 'approved' } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'mark', label: 'approve' },
      { id: 'e3', source: 'ask', target: 'end', label: 'reject' }, { id: 'e4', source: 'mark', target: 'end' },
    ],
  }],
} as never);

/** Each unit: its kind in the group, and the unit above. */
const UNITS = {
  Group: ['division', null], Office: ['department', 'Group'], Centre: ['department', 'Group'],
  East: ['company', 'Group'], EastSales: ['department', 'East'], EastService: ['department', 'East'], Suzhou: ['company', 'East'],
  South: ['company', 'Group'], SouthSales: ['department', 'South'], SouthDesk: ['department', 'South'],
} as const;
type Unit = keyof typeof UNITS;
interface Cast { units?: Unit[]; posts?: Array<[Post, Unit | null]>; role?: 'external' }
/** Everybody: the units they belong to, the main one first, and the posts they hold. */
const CAST = {
  zhang: { units: ['EastSales'], posts: [['rep', 'EastSales']] },
  li: { units: ['EastSales'], posts: [['rep', 'EastSales']] },
  luo: { units: ['East'], posts: [['manager', 'East']] },
  su: { units: ['Suzhou'], posts: [['manager', 'Suzhou']] },
  chen: { units: ['SouthSales'], posts: [['rep', 'SouthSales']] },
  he: { units: ['South'], posts: [['manager', 'South']] },
  clerk: { units: ['Centre'], posts: [['accountant', 'Suzhou'], ['accountant', 'South']] },
  finance: { units: ['Office'], posts: [['auditor', 'Office']] },
  gao: { units: ['Group'], posts: [['manager', 'Group']] },
  both: { units: ['East', 'South'], posts: [['manager', 'East'], ['keeper', 'South']] },
  free: { posts: [['rep', null]] },
  portal: { posts: [['visitor', null]], role: 'external' },
  // Who one scenario alone needs.
  wei: { units: ['EastService'], posts: [['rep', 'EastService']] },
  dong: { units: ['EastService'], posts: [['department_head', 'EastService']] },
  ning: { units: ['SouthSales'], posts: [['assistant', 'SouthSales']] },
  xu: { units: ['SouthSales'], posts: [['rep', 'SouthSales']] },
  fan: { units: ['SouthSales'] },
  tang: { units: ['EastSales'], posts: [['team_lead', 'EastSales']] },
  pan: { units: ['Suzhou', 'SouthSales'], posts: [['manager', 'Suzhou'], ['assistant', 'SouthSales']] },
  mei: { units: ['South'], posts: [['keeper', 'South']] },
  officer: { units: ['South'], posts: [['staffing_officer', 'South']] },
  nowhere: { posts: [['manager', null]] },
  qin: { units: ['East'], posts: [['corrector', 'East']] },
} as const satisfies Record<string, Cast>;
type Person = keyof typeof CAST;
const PEOPLE = Object.keys(CAST) as Person[];
/** Who looks at each step of the story. */
const VIEWERS = PEOPLE.slice(0, PEOPLE.indexOf('wei'));

class World {
  stack!: VerifyStack;
  ql: any;
  admin = '';
  private notes = 0;
  token = {} as Record<Person, string>;
  id = {} as Record<Person, string>;
  unit = {} as Record<Unit, string>;
  /** What the story made, by the name it gave it. */
  made: Record<string, string> = {};
  constructor(readonly settings: Settings, readonly companies: readonly Unit[], readonly people: readonly Person[]) {}

  async call(who: Person | 'admin', method: string, path: string, body?: unknown) {
    const res = await this.stack.apiAs(who === 'admin' ? this.admin : this.token[who], method, path, body);
    const said = await res.text();
    let json: any;
    try { json = JSON.parse(said); } catch { json = undefined; }
    return { status: res.status, text: said, code: json?.error?.code ?? json?.code, json: json?.data ?? json };
  }
  async ok(who: Person | 'admin', method: string, path: string, body?: unknown): Promise<any> {
    const answer = await this.call(who, method, path, body);
    expect(answer.status, `${who} ${method} ${path}: ${answer.text.slice(0, 500)}`).toBeLessThan(300);
    return answer.json;
  }
  async create(who: Person | 'admin', object: string, body: Row): Promise<string> {
    const json = await this.ok(who, 'POST', `/data/${object}`, body);
    return String(json.id ?? json.record.id);
  }
  stored(object: string, id: string): Promise<Row> { return this.ql.findOne(object, { where: { id }, ...SYS }); }
  /** The name of the company a record is of. */
  async companyOf(object: Obj, id: string): Promise<string | null> {
    const mark = (await this.stored(object, id))[COLUMN] ?? null;
    return mark === null ? null : (Object.entries(this.unit).find(([, unit]) => unit === mark)?.[0] ?? String(mark));
  }
  /** Whether the person is let through. A refusal is a 403 or a 404: any other failure is no answer. */
  async may(who: Person, method: string, path: string, body?: unknown) {
    const answer = await this.call(who, method, path, body);
    expect([200, 403, 404], `${who} ${method} ${path}: ${answer.text.slice(0, 500)}`).toContain(answer.status);
    return { through: answer.status === 200, json: answer.json };
  }
  /** Who reads the record, by its id and in the list, which have to agree. */
  async readers(object: Obj, id: string, people: readonly Person[] = VIEWERS): Promise<string> {
    const who = await Promise.all(people.map(async (person) => {
      const { through: byId } = await this.may(person, 'GET', `/data/${object}/${id}`);
      const list = await this.may(person, 'POST', `/data/${object}/query`, { where: { id }, fields: ['id'] });
      const listed = list.through && (list.json.records as Row[]).length === 1;
      expect(listed, `${person} reads ${object}: by id ${byId}, in the list ${listed}`).toBe(byId);
      return byId ? person : null;
    }));
    return who.filter(Boolean).join(' ');
  }
  /** Who changes the record: what is stored afterwards is what counts. */
  async editors(object: Obj, id: string, people: readonly Person[] = VIEWERS): Promise<string> {
    const who: string[] = [];
    for (const person of people) {
      const note = `by ${person}, ${++this.notes}`;
      const { through } = await this.may(person, 'PATCH', `/data/${object}/${id}`, { note });
      const changed = (await this.stored(object, id)).note === note;
      expect(changed, `${person} changes ${object}: answered ${through}, stored ${changed}`).toBe(through);
      if (changed) who.push(person);
    }
    return who.join(' ');
  }
  async looked(object: Obj, id: string) {
    return { company: await this.companyOf(object, id), reads: await this.readers(object, id), changes: await this.editors(object, id) };
  }

  async start() {
    const sets = setsOf(this.settings);
    this.stack = await bootStack(appOf(this.settings) as never, {
      companies: 'any-number', automation: true,
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, ...sets] }),
    });
    this.admin = await this.stack.signIn();
    this.ql = await this.stack.kernel.getServiceAsync('objectql');
    for (const [name, [kind, above]] of Object.entries(UNITS) as Array<[Unit, readonly [string, Unit | null]]>) {
      this.unit[name] = await this.create('admin', 'sys_business_unit', {
        name, kind: kind === 'company' && !this.companies.includes(name) ? 'division' : kind, ...(above ? { parent_business_unit_id: this.unit[above] } : {}),
      });
    }
    for (const person of this.people) {
      const { units = [], posts = [], role } = CAST[person] as Cast;
      const email = `grp-${person}@verify.test`;
      this.token[person] = await this.stack.signUp(email, 'Grp-Pass-123', person);
      this.id[person] = String((await this.ql.findOne('sys_user', { where: { email }, ...SYS })).id);
      for (const [i, unit] of units.entries()) await this.join(person, unit, { is_primary: i === 0 });
      for (const [post, unit] of posts) await this.post(person, post, unit);
      if (role) {
        const { id: memberId, organization_id: organizationId } = await this.ql.findOne('sys_member', { where: { user_id: this.id[person] }, ...SYS });
        await this.ok('admin', 'POST', '/auth/organization/update-member-role', { memberId, role, organizationId });
      }
    }
  }
  join(person: Person, unit: Unit, more: Row = {}) {
    return this.create('admin', 'sys_business_unit_member', { user_id: this.id[person], business_unit_id: this.unit[unit], ...more });
  }
  post(person: Person, post: Post, unit: Unit | null) {
    return this.create('admin', 'sys_user_position', { user_id: this.id[person], position: `grp_${post}`, ...(unit ? { business_unit_id: this.unit[unit] } : {}) });
  }
}


const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
interface Step { title: string; proves?: string; run(w: World): Promise<unknown>; expected: unknown; alone: unknown }
const INSIDE = 'zhang li luo su chen he clerk finance gao both free';
/** With one company "own company" is everybody inside: these read the quotes and their lines, and the managers change them. */
const QUOTED = 'zhang li luo su chen he finance gao both free';
/**
 * The story, step by step: what is done, and what everybody then finds. `expected` is the group of three companies,
 * `alone` the organization whose one company is East: South and Suzhou are divisions there, so what their people
 * make has no company, `company` in a permission set reads as the whole organization and "own company" as everyone.
 */
const STORY: Step[] = [
  {
    title: 'Zhang of East enters a customer and its contact: the whole group reads them, East changes them',
    async run(w) {
      w.made.customer = await w.create('zhang', 'grp_customer', { name: 'Acme' });
      w.made.contact = await w.create('zhang', 'grp_contact', { name: 'Ms Wu', customer: w.made.customer });
      return { customer: await w.looked('grp_customer', w.made.customer), contact: await w.looked('grp_contact', w.made.contact) };
    },
    expected: {
      customer: { company: 'East', reads: INSIDE, changes: 'zhang li luo gao both' },
      contact: { company: 'East', reads: INSIDE, changes: 'zhang li luo gao both' },
    },
    alone: {
      // Everyone changes a customer whose permission sets let them change any: not the accountant and not the auditor.
      customer: { company: 'East', reads: INSIDE, changes: 'zhang li luo su chen he gao both free' },
      contact: { company: 'East', reads: INSIDE, changes: 'zhang li luo su chen he gao both free' },
    },
  },
  {
    title: 'Chen of South and Zhang of East each quote to it: a quote is of the seller\'s company, and so are its lines',
    async run(w) {
      const saved = await w.ok('chen', 'POST', '/batch', { operations: [
        { object: 'grp_quote', action: 'create', data: { name: 'Quote of South', customer: w.made.customer } },
        { object: 'grp_quote_line', action: 'create', data: { name: 'Pumps', quote: { $ref: 0 } } },
      ] });
      [w.made.south, w.made.line] = saved.results.map((row: Row) => String(row.id));
      w.made.east = await w.create('zhang', 'grp_quote', { name: 'Quote of East', customer: w.made.customer });
      return { south: await w.looked('grp_quote', w.made.south!), line: await w.looked('grp_quote_line', w.made.line!), east: await w.looked('grp_quote', w.made.east) };
    },
    expected: {
      south: { company: 'South', reads: 'chen he finance gao both', changes: 'chen he gao both' },
      line: { company: 'South', reads: 'chen he finance gao both', changes: 'chen he gao both' },
      east: { company: 'East', reads: 'zhang li luo finance gao both', changes: 'zhang luo gao both' },
    },
    alone: {
      south: { company: null, reads: QUOTED, changes: 'luo su chen he gao both' },
      line: { company: null, reads: QUOTED, changes: 'luo su chen he gao both' },
      east: { company: 'East', reads: QUOTED, changes: 'zhang luo su he gao both' },
    },
  },
  {
    title: 'Chen submits the quote: South\'s manager is asked, East\'s can neither open the request nor decide it',
    async run(w) {
      await w.ok('chen', 'PATCH', `/data/grp_quote/${w.made.south}`, { stage: 'submitted' });
      const { id } = await w.ql.findOne('sys_approval_request', { where: { record_id: w.made.south }, ...SYS });
      const opens: string[] = [];
      for (const person of VIEWERS) if ((await w.may(person, 'GET', `/approvals/requests/${id}`)).through) opens.push(person);
      const decided = [];
      for (const person of ['luo', 'he'] as const) decided.push((await w.call(person, 'POST', `/approvals/requests/${id}/approve`, {})).status);
      return { opens: opens.join(' '), decided, stage: (await w.stored('grp_quote', w.made.south!)).stage };
    },
    expected: { opens: 'chen he', decided: [404, 200], stage: 'approved' },
    // Every manager is asked and the first answer decides. A request is open to who sent it, who is asked and who
    // answered it: He is none of these any more.
    alone: { opens: 'luo su chen he gao both', decided: [200, 404], stage: 'approved' },
  },
  {
    title: 'the order out of the quote, and the invoice the shared centre makes out of the order, stay with South',
    async run(w) {
      w.made.order = await w.create('chen', 'grp_order', { name: 'Order', customer: w.made.customer, quote: w.made.south });
      w.made.invoice = await w.create('clerk', 'grp_invoice', { name: 'Invoice', customer: w.made.customer, order: w.made.order });
      return { order: await w.looked('grp_order', w.made.order), invoice: await w.looked('grp_invoice', w.made.invoice) };
    },
    expected: {
      order: { company: 'South', reads: 'chen he clerk finance gao both', changes: 'chen he gao both' },
      invoice: { company: 'South', reads: 'chen he clerk finance gao both', changes: 'he clerk gao both' },
    },
    alone: {
      order: { company: null, reads: 'luo su chen he clerk finance gao both', changes: 'luo su chen he gao both' },
      invoice: { company: null, reads: INSIDE, changes: 'luo su he clerk gao both' },
    },
  },
  {
    title: 'the customer moves to South: only who reaches both companies moves it, and then South changes it, and of East its owner alone',
    async run(w) {
      const moved: Row = {};
      for (const person of ['zhang', 'luo', 'he', 'gao'] as const) {
        const answer = await w.call(person, 'POST', '/data/grp_customer/move-company', { ids: [w.made.customer], companyId: w.unit.South });
        moved[person] = answer.status === 200 ? answer.json.updated : answer.status;
      }
      return {
        moved, customer: await w.looked('grp_customer', w.made.customer!), contact: await w.looked('grp_contact', w.made.contact!),
        quoteOfEast: await w.companyOf('grp_quote', w.made.east!),
      };
    },
    expected: {
      moved: { zhang: 400, luo: 400, he: 0, gao: 1 },
      customer: { company: 'South', reads: INSIDE, changes: 'zhang chen he gao both' },
      // A detail follows its master for who may do what; the company written on it stays.
      contact: { company: 'East', reads: INSIDE, changes: 'zhang chen he gao both' },
      quoteOfEast: 'East',
    },
    // South is no company here: nobody moves anything to it, and all stays as it was.
    alone: {
      moved: { zhang: 400, luo: 400, he: 400, gao: 400 },
      customer: { company: 'East', reads: INSIDE, changes: 'zhang li luo su chen he gao both free' },
      contact: { company: 'East', reads: INSIDE, changes: 'zhang li luo su chen he gao both free' },
      quoteOfEast: 'East',
    },
  },
  {
    proves: '16',
    title: 'Li of East is lent to South: South\'s quotes open for the time, and close with the unit or with the last day',
    async run(w) {
      const quote = () => w.readers('grp_quote', w.made.south!, ['li', 'chen']);
      const desk = (active: boolean) => w.ok('admin', 'PATCH', `/data/sys_business_unit/${w.unit.SouthDesk}`, { active });
      const before = await quote();
      const lent = await w.join('li', 'SouthDesk', { effective_from: day(-1), effective_to: day(30) });
      const during = await quote();
      const made = await w.companyOf('grp_order', await w.create('li', 'grp_order', { name: 'Order while lent', customer: w.made.customer }));
      await desk(false);
      const switchedOff = await quote();
      await desk(true);
      const switchedOn = await quote();
      await w.ok('admin', 'PATCH', `/data/sys_business_unit_member/${lent}`, { effective_from: day(-3), effective_to: day(-1) });
      return { before, during, made, switchedOff, switchedOn, ended: await quote() };
    },
    expected: { before: 'chen', during: 'li chen', made: 'East', switchedOff: 'chen', switchedOn: 'li chen', ended: 'chen' },
    alone: { before: 'li chen', during: 'li chen', made: 'East', switchedOff: 'li chen', switchedOn: 'li chen', ended: 'li chen' },
  },
  {
    proves: '17',
    title: 'Zhang goes to South for good: the old quote stays East\'s and stays Zhang\'s until it is handed over, the new one is South\'s',
    async run(w) {
      const at = { user_id: w.id.zhang, business_unit_id: w.unit.EastSales };
      for (const object of ['sys_business_unit_member', 'sys_user_position']) {
        const [row] = await w.ql.find(object, { where: at, ...SYS });
        await w.ok('admin', 'DELETE', `/data/${object}/${row.id}`);
      }
      await w.join('zhang', 'SouthSales', { is_primary: true });
      await w.post('zhang', 'rep', 'SouthSales');
      const old = await w.looked('grp_quote', w.made.east!);
      const fresh = await w.looked('grp_quote', await w.create('zhang', 'grp_quote', { name: 'New quote', customer: w.made.customer }));
      await w.ok('luo', 'POST', `/data/grp_quote/${w.made.east}/change-owner`, { ownerId: w.id.li });
      return { old, fresh, handedOver: await w.looked('grp_quote', w.made.east!) };
    },
    expected: {
      old: { company: 'East', reads: 'zhang li luo finance gao both', changes: 'zhang luo gao both' },
      fresh: { company: 'South', reads: 'zhang chen he finance gao both', changes: 'zhang he gao both' },
      handedOver: { company: 'East', reads: 'li luo finance gao both', changes: 'li luo gao both' },
    },
    alone: {
      old: { company: 'East', reads: QUOTED, changes: 'zhang luo su he gao both' },
      fresh: { company: null, reads: QUOTED, changes: 'zhang luo su he gao both' },
      handedOver: { company: 'East', reads: QUOTED, changes: 'li luo su he gao both' },
    },
  },
];

/** The keys of the table a case here is about. */
const PROVEN: string[] = [];
const LIMIT = 60_000;
function proves(key: string, run: () => Promise<void>) {
  PROVEN.push(key);
  it(`${key}: ${[...SCENARIOS, ...LATER].find((row) => row.key === key)?.name}`, run, LIMIT);
}

describe('three companies: one customer, from the first quote to a colleague who leaves', () => {
  const w = new World('group', ['East', 'Suzhou', 'South'], PEOPLE);
  beforeAll(() => w.start(), LIMIT);
  afterAll(async () => { await w.stack?.stop?.(); });

  for (const { title, proves: key, run, expected } of STORY) {
    if (key) PROVEN.push(key);
    it(key ? `${key}: ${title}` : title, async () => { expect(await run(w)).toEqual(expected); }, LIMIT);
  }

  /** The people the case is about: who of them reads the record, and who changes it. */
  const asked = async (object: Obj, id: string, people: readonly Person[]) => [await w.readers(object, id, people), await w.editors(object, id, people)];
  const order = (who: Person, more: Row = {}) => w.create(who, 'grp_order', { name: `Order of ${who}`, customer: w.made.customer, ...more });
  const rule = (name: string, criteria: Row) => w.ok('admin', 'POST', '/sharing/rules', {
    name, label: name, object: 'grp_partner', criteria, recipientType: 'unit_and_subordinates', recipientId: w.unit.Group, accessLevel: 'read',
  });

  proves('4', async () => {
    const [shared, kept] = [await w.create('li', 'grp_partner', { name: 'Shared', whole_group: true }), await w.create('li', 'grp_partner', { name: 'Kept' })];
    await rule('grp_some', { whole_group: true });
    // A rule to the group reaches its units: who may read partners at all, and belongs to one, reads it now, and nobody more changes it.
    expect(await w.looked('grp_partner', shared)).toEqual({ company: 'East', reads: 'zhang li luo su chen he finance gao both', changes: 'li luo gao both' });
    expect(await w.looked('grp_partner', kept)).toEqual({ company: 'East', reads: 'li luo finance gao both', changes: 'li luo gao both' });
  });

  proves('5', async () => {
    const partner = await w.create('li', 'grp_partner', { name: 'Partner of East' });
    const deal = await w.create('li', 'grp_project', { name: 'Joint deal', partner });
    expect(await w.readers('grp_project', deal)).toBe('li luo finance gao both');
    await w.ok('li', 'POST', `/data/grp_project/${deal}/shares`, { recipientType: 'user', recipientId: w.id.chen, accessLevel: 'read' });
    expect(await w.looked('grp_project', deal)).toEqual({ company: 'East', reads: 'li luo chen finance gao both', changes: 'li luo gao both' });
    // The one document, and not what it hangs on: neither to read nor to put something under.
    expect(await w.readers('grp_partner', partner)).toBe('li luo finance gao both');
    expect((await w.call('chen', 'POST', '/data/grp_project', { name: 'Under it', partner })).code).toBe('VALIDATION_FAILED');
    expect(await w.ql.count('grp_project', { where: { name: 'Under it' }, ...SYS })).toBe(0);
  });

  proves('7', async () => {
    const [service, sales] = [await order('wei'), await order('li')];
    expect(await asked('grp_order', service, ['wei', 'dong', 'li', 'luo'])).toEqual(['wei dong luo', 'wei dong luo']);
    expect(await asked('grp_order', sales, ['wei', 'dong', 'li', 'luo'])).toEqual(['li luo', 'li luo']);
  });

  proves('8', async () => {
    expect(await asked('grp_order', await order('chen'), ['ning'])).toEqual(['ning', '']);
    expect(await asked('grp_order', await order('ning'), ['ning'])).toEqual(['ning', 'ning']);
    expect(await asked('grp_order', await order('li'), ['ning'])).toEqual(['', '']);
  });

  proves('9', async () => {
    const [east, south, product] = [await w.create('luo', 'grp_price', { name: 'East' }), await w.create('he', 'grp_price', { name: 'South' }), await w.create('luo', 'grp_product', { name: 'Pump' })];
    expect(await w.readers('grp_price', east)).toBe('li luo finance gao both');
    expect(await w.readers('grp_price', south)).toBe('zhang chen he finance gao both');
    expect(await w.readers('grp_product', product)).toBe('zhang li luo su chen he finance gao both free');
  });

  proves('11', async () => {
    // Pan is manager at Suzhou and assistant at South, `both` manager at East and keeper at South; Mei is keeper at South alone.
    const people = ['pan', 'mei', 'both'] as const;
    const [east, suzhou, south] = [await order('li', { name: 'E11' }), await order('su', { name: 'Z11' }), await order('chen', { name: 'S11' })];
    // Reading and changing: each post for its own companies.
    expect(await asked('grp_order', east, people)).toEqual(['both', 'both']);
    expect(await asked('grp_order', suzhou, people)).toEqual(['pan both', 'pan both']);
    expect(await asked('grp_order', south, people)).toEqual(['pan mei both', 'mei both']);
    // Export, handing over and deleting: a right from one post holds for what another post opens. Mei shows that a keeper
    // has none of them; `both` has them from East and uses them at South. Pan exports South's by the right from Suzhou,
    // and is stopped at the other two because the post at South changes nothing.
    const got: Row = {};
    for (const person of people) {
      const file = await w.call(person, 'GET', '/data/grp_order/export?format=json');
      got[person] = [['E11', 'Z11', 'S11'].filter((name) => file.status === 200 && file.text.includes(name)).join(' ')];
      for (const [method, path, body] of [['POST', `/data/grp_order/${south}/change-owner`, { ownerId: w.id.xu }], ['DELETE', `/data/grp_order/${south}`, undefined]] as const) {
        got[person].push((await w.call(person, method, path, body)).status);
      }
    }
    expect(got).toEqual({ pan: ['Z11 S11', 403, 403], mei: ['', 403, 403], both: ['E11 Z11 S11', 200, 200] });
  });

  proves('13', async () => {
    const invoice = (who: Person) => w.create(who, 'grp_invoice', { name: `Invoice of ${who}`, customer: w.made.customer });
    expect(await w.looked('grp_invoice', await invoice('luo'))).toEqual({ company: 'East', reads: 'li luo finance gao both', changes: 'luo gao both' });
    expect(await w.looked('grp_invoice', await invoice('su'))).toEqual({ company: 'Suzhou', reads: 'luo su clerk finance gao both', changes: 'luo su clerk gao both' });
    expect(await w.looked('grp_invoice', await invoice('he'))).toEqual({ company: 'South', reads: 'zhang chen he clerk finance gao both', changes: 'he clerk gao both' });
  });

  proves('14', async () => {
    const [parent, subsidiary] = [await order('luo'), await order('su')];
    expect(await asked('grp_order', parent, ['luo', 'su'])).toEqual(['luo', 'luo']);
    expect(await asked('grp_order', subsidiary, ['luo', 'su'])).toEqual(['luo su', 'luo su']);
  });

  proves('15', async () => {
    const [report, another] = [await order('xu'), await order('chen')];
    expect(await w.readers('grp_order', report, ['tang'])).toBe('');
    await w.ok('admin', 'POST', '/auth/admin/set-user-manager', { userId: w.id.xu, managerId: w.id.tang });
    expect(await asked('grp_order', report, ['tang', 'luo', 'li'])).toEqual(['tang', 'tang']);
    expect(await w.readers('grp_order', another, ['tang'])).toBe('');
  });

  proves('18', async () => {
    // A manager like He, but neither the person nor the post has a unit: what everyone reads is read, and "own company" gives nothing.
    const people = ['nowhere', 'he'] as const;
    expect(await asked('grp_customer', w.made.customer!, people)).toEqual(['nowhere he', 'he']);
    expect(await asked('grp_quote', w.made.south!, people)).toEqual(['he', 'he']);
    expect(await asked('grp_order', w.made.order!, people)).toEqual(['he', 'he']);
  });

  proves('19', async () => {
    const names = async (object: Obj) => ((await w.ok('portal', 'GET', `/data/${object}`)).records as Row[]).map(({ name }) => name).join(' ');
    const all = async () => [await names('grp_customer'), await names('grp_quote'), await names('grp_invoice'), await names('grp_product')];
    await w.create('luo', 'grp_product', { name: 'Valve' });
    await w.create('portal', 'grp_customer', { name: 'Myself' });
    expect(await all()).toEqual(['Myself', '', '', '']);
    await w.ok('chen', 'POST', `/data/grp_quote/${w.made.south}/shares`, { recipientType: 'user', recipientId: w.id.portal, accessLevel: 'read' });
    expect(await all()).toEqual(['Myself', 'Quote of South', '', '']);
    expect(await asked('grp_quote', w.made.south!, ['portal'])).toEqual(['portal', '']);
  });

  proves('20', async () => {
    const give = async (by: Person, person: Person, post: Post, unit: Unit) =>
      (await w.call(by, 'POST', '/data/sys_user_position', { user_id: w.id[person], position: `grp_${post}`, business_unit_id: w.unit[unit] })).code ?? 'given';
    const enters = async () => (await w.call('fan', 'POST', '/data/grp_customer', { name: 'By Fan' })).status;
    expect(await enters()).toBe(403);
    expect(await give('officer', 'fan', 'rep', 'SouthSales')).toBe('given');
    expect(await enters()).toBe(201);
    const outside = 'DELEGATION_SCOPE_VIOLATION';
    expect(await give('officer', 'fan', 'rep', 'EastSales')).toBe(outside);
    expect(await give('officer', 'li', 'rep', 'SouthSales')).toBe(outside);
    expect(await give('officer', 'fan', 'manager', 'South')).toBe(outside);
    expect(await give('he', 'fan', 'rep', 'SouthSales')).toBe('PERMISSION_DENIED');
    // Who gives the posts reads nothing by it.
    expect(await w.readers('grp_customer', w.made.customer!, ['officer'])).toBe('');
  });

  proves('26', async () => {
    const queue = async (name: string, recipient_type: string, recipient_id: string) => {
      await w.create('admin', 'sys_queue', { name, label: name });
      await w.create('admin', 'sys_queue_member', { queue: name, recipient_type, recipient_id });
      return w.create('gao', 'grp_lead', { name: `Lead in ${name}`, owner_id: null, queue: name, [COLUMN]: w.unit.South });
    };
    // By name: the people of South who work the queue. Who covers the company reads the lead, and changes it once it has an owner.
    const lead = await queue('grp_south_leads', 'user', w.id.chen);
    expect(await w.looked('grp_lead', lead)).toEqual({ company: 'South', reads: 'chen he finance gao both', changes: 'chen' });
    // By position: every rep of the group, whatever the company of the lead.
    expect(await w.readers('grp_lead', await queue('grp_leads', 'position', 'grp_rep'))).toBe('zhang li chen he finance gao both free');
    await w.ok('chen', 'PATCH', `/data/grp_lead/${lead}`, { owner_id: w.id.chen });
    expect((await w.stored('grp_lead', lead)).owner_id).toBe(w.id.chen);
    expect(await w.looked('grp_lead', lead)).toEqual({ company: 'South', reads: 'chen he finance gao both', changes: 'chen he gao both' });
  });

  proves('32', async () => {
    const [east, south] = [await w.create('li', 'grp_partner', { name: 'Open' }), await w.create('chen', 'grp_partner', { name: 'Closed' })];
    await rule('grp_east_open', { [COLUMN]: w.unit.East });
    expect(await w.looked('grp_partner', east)).toEqual({ company: 'East', reads: 'zhang li luo su chen he finance gao both', changes: 'li luo gao both' });
    expect(await w.looked('grp_partner', south)).toEqual({ company: 'South', reads: 'chen he finance gao both', changes: 'chen he gao both' });
    await w.ok('admin', 'DELETE', '/sharing/rules/grp_east_open');
    expect(await w.readers('grp_partner', east)).toBe('li luo finance gao both');
  });

  proves('duplicate', async () => {
    const hidden = await w.create('li', 'grp_partner', { name: 'Hidden Ltd', tax_no: 'T-1', supplier_no: 'S-1' });
    expect(await w.readers('grp_partner', hidden, ['chen'])).toBe('');
    // Unique in the organization: refused, and the answer names the field, not the record. An import row says the same.
    const typed = await w.call('chen', 'POST', '/data/grp_partner', { name: 'Again', tax_no: 'T-1' });
    const row = await w.call('chen', 'POST', '/data/grp_partner/import', { format: 'json', writeMode: 'upsert', matchFields: ['tax_no'], rows: [{ name: 'Again', tax_no: 'T-1' }] });
    expect([typed.status, typed.code, typed.json.field]).toEqual([409, 'UNIQUE_VIOLATION', 'tax_no']);
    expect(row.json.results).toMatchObject([{ ok: false, code: 'UNIQUE_VIOLATION', field: 'tax_no' }]);
    for (const { text: said } of [typed, row]) { expect(said).not.toContain('Hidden'); expect(said).not.toContain(hidden); }
    // Unique in a company: the other company has its own.
    expect(await w.companyOf('grp_partner', await w.create('chen', 'grp_partner', { name: 'Again', supplier_no: 'S-1' }))).toBe('South');
  });

  proves('other owner', async () => {
    const lead = await w.create('li', 'grp_lead', { name: 'Handed over' });
    await w.ok('luo', 'POST', `/data/grp_lead/${lead}/change-owner`, { ownerId: w.id.chen });
    // It stays with East: its owner has it, and the owner's own manager does not.
    expect(await w.looked('grp_lead', lead)).toEqual({ company: 'East', reads: 'luo chen finance gao both', changes: 'luo chen gao both' });
  });

  proves('two companies', async () => {
    // The company of the main unit, or another one the person reaches and names.
    expect(await w.companyOf('grp_order', await order('both'))).toBe('East');
    expect(await w.companyOf('grp_order', await order('both', { [COLUMN]: w.unit.South }))).toBe('South');
  });

  proves('modify all', async () => {
    // Qin of East holds Modify All on customers and a policy for the open ones. East's are the own company's, open or
    // not. Beside a policy Modify All brings no record of its own, so of South's Qin changes what the policy names.
    const customer = (who: Person, stage: string) => w.create(who, 'grp_customer', { name: `Customer of ${who}`, stage });
    expect(await asked('grp_customer', await customer('li', 'closed'), ['qin'])).toEqual(['qin', 'qin']);
    expect(await asked('grp_customer', await customer('chen', 'open'), ['qin'])).toEqual(['qin', 'qin']);
    expect(await asked('grp_customer', await customer('chen', 'closed'), ['qin'])).toEqual(['qin', '']);
  });

  /** Who opens the task by its address. */
  const taskReaders = async (id: string) => {
    const who = await Promise.all(VIEWERS.map(async (person) => (await w.may(person, 'GET', `/data/sys_task/${id}`)).through && person));
    return who.filter(Boolean).join(' ');
  };
  proves('tasks', async () => {
    // A contact follows its customer: the story. A task is read by who reads the record it is on, and by its assignee; events are HotCRM's.
    const task = (who: Person, object: Obj, id: string, more: Row = {}) => ({ title: `Task of ${who}`, object_name: object, record_id: id, ...more });
    expect(await taskReaders(await w.create('li', 'sys_task', task('li', 'grp_customer', w.made.customer!)))).toBe(INSIDE);
    expect(await taskReaders(await w.create('li', 'sys_task', task('li', 'grp_quote', w.made.east!, { assignee_id: w.id.chen })))).toBe('li luo chen finance gao both');
    expect(await w.readers('grp_quote', w.made.east!, ['chen'])).toBe('');
    expect((await w.call('chen', 'POST', '/data/sys_task', task('chen', 'grp_quote', w.made.east!))).code).toBe('VALIDATION_FAILED');
  });

  proves('notices', async () => {
    const inbox = async (person: Person) => ((await w.ok(person, 'GET', '/data/sys_inbox_message')).records as Row[]).filter(({ topic }) => topic === 'collab.mention');
    await w.ok('li', 'POST', '/data/sys_comment', {
      thread_id: `grp_quote:${w.made.east}`, body: 'Quote of East, look at this', mentions: JSON.stringify([w.id.chen, w.id.he, w.id.luo]),
    });
    await vi.waitFor(async () => expect(await inbox('luo')).toHaveLength(1), { timeout: 15_000, interval: 100 });
    // Luo was named last, so the notices of the other two would be there by now.
    expect([await inbox('chen'), await inbox('he')]).toEqual([[], []]);
    // Nor does any other list of the platform or the app tell South's manager the name.
    expect((await w.stored('grp_quote', w.made.east!)).name).toBe('Quote of East');
    const lists = await Promise.all(Object.keys(w.ql.getConfigs()).map(async (object) => ({ object, ...(await w.call('he', 'GET', `/data/${object}`)) })));
    expect(lists.filter(({ status }) => status === 200).map(({ object }) => object)).toEqual(expect.arrayContaining(['grp_quote', 'sys_activity', 'sys_comment', 'sys_task']));
    expect(lists.filter(({ text: said }) => said.includes('Quote of East')).map(({ object }) => object)).toEqual([]);
  });
});

describe('one company: the group\'s settings answer as the plain ones, and both as the rules say', () => {
  // Both start as an organization that never heard of companies.
  const group = new World('group', [], VIEWERS);
  const plain = new World('plain', [], VIEWERS);
  const both = async <T>(ask: (w: World) => Promise<T>) => ({ group: await ask(group), plain: await ask(plain) });
  const becomes = (w: World, unit: Unit) => w.ok('admin', 'PATCH', `/data/sys_business_unit/${w.unit[unit]}`, { kind: 'company' });
  const fill = async (w: World, apply: boolean) => {
    const { decided, undecided, written, failures } = await backfillOwningCompanies(w.ql, { info() {}, warn() {} }, { apply });
    return { decided, undecided, written, failures };
  };
  const old = async (w: World) => ({ east: await w.looked('grp_order', w.made.oldEast!), south: await w.looked('grp_order', w.made.oldSouth!) });
  beforeAll(async () => { await group.start(); await plain.start(); }, LIMIT);
  afterAll(async () => { await group.stack?.stop?.(); await plain.stack?.stop?.(); });

  it('old records: the same before the first company and after it, and the run that fills their company changes nothing', async () => {
    const before = await both(async (w) => {
      const customer = await w.create('gao', 'grp_customer', { name: 'Old customer' });
      w.made.oldEast = await w.create('li', 'grp_order', { name: 'Old, of East', customer });
      w.made.oldSouth = await w.create('chen', 'grp_order', { name: 'Old, of South', customer });
      return old(w);
    });
    const everybody = { reads: 'luo su he clerk finance gao both', changes: 'luo su he gao both' };
    expect(before.plain).toEqual({
      east: { company: null, reads: `li ${everybody.reads}`, changes: `li ${everybody.changes}` },
      south: { company: null, reads: 'luo su chen he clerk finance gao both', changes: 'luo su chen he gao both' },
    });
    expect(before.group).toEqual(before.plain);
    const after = await both(async (w) => { await becomes(w, 'East'); return { tried: await fill(w, false), filled: await fill(w, true), old: await old(w) }; });
    expect(after.group).toEqual(after.plain);
    // Of the three records Li's order alone has an owner in a company.
    expect(after.group.tried).toEqual({ decided: 1, undecided: 2, written: 0, failures: [] });
    expect(after.group.filled).toEqual({ ...after.group.tried, written: 1 });
    expect(after.group.old).toEqual({ ...before.plain, east: { ...before.plain.east, company: 'East' } });
  }, LIMIT);

  PROVEN.push('33');
  for (const [i, { run, alone }] of STORY.entries()) {
    it(`33: step ${i + 1} of the story, with one company`, async () => { expect(await both(run)).toEqual({ group: alone, plain: alone }); }, LIMIT);
  }

  proves('34', async () => {
    // The first company, and the records of its people, are done above; South's people waited in a plain division.
    const waiting = await fill(group, false);
    expect(waiting).toMatchObject({ decided: 0, written: 0 });
    await becomes(group, 'South');
    // From here until the second run, South's records have no company: their owners and the head office read them.
    expect((await old(group)).south).toEqual({ company: null, reads: 'chen finance gao', changes: 'chen gao' });
    // All of them but one: the old customer is the group's own, entered by Gao, who stands above every company.
    const all = { decided: waiting.undecided - 1, undecided: 1, failures: [] };
    expect(await fill(group, false)).toEqual({ ...all, written: 0 });
    expect(await fill(group, true)).toEqual({ ...all, written: all.decided });
    // Suzhou is a department of East here, so its manager covers East.
    expect(await old(group)).toEqual({
      east: { company: 'East', reads: 'li luo su clerk finance gao both', changes: 'li luo su gao both' },
      south: { company: 'South', reads: 'chen he clerk finance gao both', changes: 'chen he gao both' },
    });
  });
});

describe('the table', () => {
  const rows = [...SCENARIOS, ...LATER];
  it('names scenarios 1 to 35, and a case here proves each one that says so, and no other', () => {
    expect(SCENARIOS.map(({ key }) => key)).toEqual(Array.from({ length: 35 }, (_, i) => String(i + 1)));
    expect([...PROVEN].sort()).toEqual(rows.filter(({ proof }) => 'here' in proof).map(({ key }) => key).sort());
  });
  const here = fileURLToPath(import.meta.url);
  const sourceOf = (file: string) => readFileSync(join(dirname(here), file), 'utf8');
  it.each([basename(here), ...new Set(rows.flatMap(({ proof }) => ('there' in proof ? proof.there.map(({ file }) => file) : [])))])('no case of %s is switched off, by itself or by what it stands in', (file) => {
    expect(sourceOf(file)).not.toMatch(/^(?!\s*\/\/).*\b(?:it|test|describe)(?:\.\w+)*\.(?:skip|todo|fails|runIf|skipIf)\b/m);
  });
  it.each(rows.flatMap(({ key, proof }) => ('there' in proof ? proof.there.map((at) => ({ key, ...at })) : [])))('$key is proven in $file: $title', ({ file, title }) => {
    const source = sourceOf(file);
    const plainly = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const written = ['\'', '"', '`'].map((quote) => plainly(quote + title.replaceAll(quote, `\\${quote}`) + quote)).join('|');
    // A line that opens a case, plain or by a table: `it('…'`, `])('…'`. A line that is commented out does not.
    expect(source, `${file} has no case "${title}"`).toMatch(new RegExp(`^(?!\\s*//)(?:\\s*(?:it|describe)|.*\\))\\(\\s*(?:${written})`, 'm'));
  });
});
