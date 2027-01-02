// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44101, ADR-0117 D7] "Why can this person open this record" names the
// record's company, the companies that count for the person and the reason: the
// table under D7, over HTTP on a real boot, asked by an administrator.
//
//   Group (division, top)
//   ├─ Finance (department)   Fiona, who reads the quotes of the whole organization
//   ├─ East (company)         Zhang (owns the customer and a quote), Li
//   │  └─ East sales          Sal
//   └─ South (company)        Chen (owns a quote); Mei, the manager, who holds the
//      │                      scope `company` on quotes through her post; Wim, who
//      │                      may write the notes of East and read none of them
//      └─ South shop          Sho
//   Ola belongs to no unit; Vera has View All on quotes; Otto may write every note
//   and read none. Pat belongs to no unit and holds two posts by unit.
//
// Customer: everyone reads, own company changes. Contact: follows its customer.
// Quote: own company reads, the owner changes. Note: private.
//
// The reports are recorded in `explain-names-company-44101.recorded.json`, held
// equal to the answers here. The Console's `explainCompanies.fixture.json` is a
// byte-identical copy, and its dialog says each in one sentence: the two change
// together.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema, type ExplainDecision } from '@objectstack/spec/security';

const HERE = dirname(fileURLToPath(import.meta.url));
const RECORDED = JSON.parse(readFileSync(resolve(HERE, 'explain-names-company-44101.recorded.json'), 'utf8')) as Record<string, ExplainDecision>;

const SYS = { context: { isSystem: true } } as const;
const CUSTOMER = 'enc_customer';
const CONTACT = 'enc_contact';
const QUOTE = 'enc_quote';
const NOTE = 'enc_note';
const name = Field.text({ label: 'Name', required: true });
const objects = [
  ObjectSchema.create({ name: CUSTOMER, label: 'Customer', sharingModel: 'public_read_company_write', fields: { name } as never }),
  ObjectSchema.create({
    name: CONTACT, label: 'Contact', sharingModel: 'controlled_by_parent',
    fields: { name, customer: Field.masterDetail(CUSTOMER, { label: 'Customer', required: true }) } as never,
  }),
  ObjectSchema.create({ name: QUOTE, label: 'Quote', sharingModel: 'company_read', fields: { name } as never }),
  ObjectSchema.create({ name: NOTE, label: 'Note', sharingModel: 'private', fields: { name } as never }),
];
const set = (id: string, on: Record<string, Record<string, unknown>>) => PermissionSetSchema.parse({ name: id, label: id, objects: on });
const all = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const baseline = set('enc_baseline', { [CUSTOMER]: { ...all, allowExport: true }, [CONTACT]: all, [QUOTE]: { ...all, allowExport: true }, [NOTE]: all });
const manager = set('enc_sales_manager', { [QUOTE]: { ...all, readScope: 'company', writeScope: 'company' } });
const finance = set('enc_finance', { [QUOTE]: { allowRead: true, readScope: 'org' } });
const viewer = set('enc_viewer', { [QUOTE]: { allowRead: true, viewAllRecords: true } });
const writer = set('enc_company_writer', { [NOTE]: { ...all, writeScope: 'company' } });
const everyWriter = set('enc_org_writer', { [NOTE]: { ...all, writeScope: 'org' } });
/** The two sets of Pat's posts, each at a unit alone and with the units below. */
const byUnit = ['a', 'b'].flatMap((which) => (['unit', 'unit_and_below'] as const).map((scope) => set(`enc_${which}_${scope}`, { [NOTE]: { allowRead: true, readScope: scope } })));

const app = defineStack({
  manifest: { id: 'com.dogfood.explain-names-company', namespace: 'enc', version: '0.0.0', type: 'app', name: 'Explain names the company' },
  objects,
  permissions: [manager, writer, ...byUnit],
  positions: [
    { name: 'enc_manager_post', label: 'Sales manager', permissionSets: [manager.name] },
    { name: 'enc_writer_post', label: 'Note writer', permissionSets: [writer.name] },
    ...byUnit.map((one) => ({ name: `${one.name}_post`, label: one.name, permissionSets: [one.name] })),
  ],
} as never);

const PEOPLE = {
  zhang: 'enc_east', li: 'enc_east', chen: 'enc_south', mei: 'enc_south', fiona: 'enc_hq', ola: null, vera: null,
  sal: 'enc_east_sales', sho: 'enc_south_shop', wim: 'enc_south', otto: null, pat: null,
} as const;
type Person = keyof typeof PEOPLE;
const EAST = { id: 'enc_east', name: 'East' };
const SOUTH = { id: 'enc_south', name: 'South' };

describe('[#44101] the explain report names the company', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let organization: string;
  const token = {} as Record<Person, string>;
  const id = {} as Record<Person, string>;
  const record: Record<string, string> = {};
  const before: Record<string, ExplainDecision[]> = {};

  const explain = async (asker: string, body: Record<string, unknown>): Promise<ExplainDecision> => {
    const res = await stack.apiAs(asker, 'POST', '/security/explain', body);
    const text = await res.text();
    expect(res.status, text).toBe(200);
    const said = JSON.parse(text);
    return said.data ?? said;
  };
  const object = (of: string) => (of.startsWith('note') ? NOTE : of.startsWith('quote') ? QUOTE : of === 'contact' ? CONTACT : CUSTOMER);
  const about = (who: Person, operation: string, of: string) => explain(admin, { object: object(of), operation, userId: id[who], recordId: record[of] });
  const create = async (who: Person, of: string, more: Record<string, unknown> = {}) => {
    const res = await stack.apiAs(token[who], 'POST', `/data/${object(of)}`, { name: of, ...more });
    const text = await res.text();
    expect(res.status, text).toBe(201);
    const made = JSON.parse(text).data ?? JSON.parse(text);
    record[of] = String(made.id ?? made.record.id);
  };
  const unit = (unitId: string, label: string, kind: string, parent: string | null) => ql.insert('sys_business_unit', {
    id: unitId, name: label, kind, active: true, organization_id: organization, ...(parent ? { parent_business_unit_id: parent } : {}),
  }, SYS);
  const share = (who: Person, of: string, more: Record<string, unknown>) => ql.insert('sys_record_share', {
    object_name: object(of), record_id: record[of], recipient_type: 'user', recipient_id: id[who], access_level: 'read', organization_id: organization, ...more,
  }, SYS);
  /** The same questions in an organization with nothing to tell apart. */
  const answersNow = async () => [await about('li', 'read', 'quote early'), await about('chen', 'read', 'quote early'), await about('chen', 'update', 'quote early')];

  beforeAll(async () => {
    stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], {
      companies: 'any-number',
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline, finance, viewer, everyWriter], fallbackPermissionSet: baseline.name,
      }),
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    admin = await stack.signIn();
    for (const who of Object.keys(PEOPLE) as Person[]) {
      token[who] = await stack.signUp(`enc-${who}@verify.test`);
      id[who] = String((await ql.findOne('sys_user', { where: { email: `enc-${who}@verify.test` }, ...SYS })).id);
    }
    organization = String((await ql.find('sys_organization', { limit: 1, ...SYS }))[0].id);

    await create('zhang', 'quote early');
    before.none = await answersNow();
    await unit('enc_east', 'East', 'company', null);
    before.one = await answersNow();

    await unit('enc_group', 'Group', 'division', null);
    await ql.update('sys_business_unit', { id: 'enc_east', parent_business_unit_id: 'enc_group' }, SYS);
    await unit('enc_south', 'South', 'company', 'enc_group');
    await unit('enc_hq', 'Finance', 'department', 'enc_group');
    await unit('enc_east_sales', 'East sales', 'department', 'enc_east');
    await unit('enc_south_shop', 'South shop', 'department', 'enc_south');
    for (const [who, place] of Object.entries(PEOPLE)) {
      if (place) await ql.insert('sys_business_unit_member', { user_id: id[who as Person], business_unit_id: place, is_primary: true, organization_id: organization }, SYS);
    }
    await ql.insert('sys_user_position', { user_id: id.mei, position: 'enc_manager_post', business_unit_id: 'enc_south', organization_id: organization }, SYS);
    await ql.insert('sys_user_position', { user_id: id.wim, position: 'enc_writer_post', business_unit_id: 'enc_east', organization_id: organization }, SYS);
    await ql.insert('sys_user_permission_set', { user_id: id.otto, permission_set: everyWriter.name }, SYS);
    await ql.insert('sys_user_permission_set', { user_id: id.fiona, permission_set: finance.name }, SYS);
    await ql.insert('sys_user_permission_set', { user_id: id.vera, permission_set: viewer.name }, SYS);
    await create('zhang', 'customer');
    await create('zhang', 'contact', { customer: record.customer });
    await create('zhang', 'quote east');
    await create('chen', 'quote south');
    for (const who of ['zhang', 'chen', 'sal', 'sho'] as const) await create(who, `note of ${who}`);
  }, 240_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('says nothing of companies in an organization with none, or with one', () => {
    for (const reports of [before.none, before.one]) {
      expect(reports!.map((report) => report.record?.visible)).toEqual([true, true, false]);
      for (const report of reports!) expect(report).not.toHaveProperty('companies');
      expect(reports!.map((report) => report.reason)).toEqual([{ kind: 'default_everyone' }, { kind: 'default_everyone' }, { kind: 'none' }]);
    }
  });

  it('⭐ answers every row of the table with the reason, and the record\'s company', async () => {
    const TABLE: Array<[Person, string, string, boolean, string]> = [
      ['zhang', 'read', 'customer', true, 'owner'],
      ['zhang', 'update', 'customer', true, 'owner'],
      ['li', 'read', 'customer', true, 'default_everyone'],
      ['li', 'update', 'customer', true, 'default_own_company'],
      ['li', 'read', 'contact', true, 'parent'],
      ['li', 'read', 'quote east', true, 'default_own_company'],
      ['li', 'update', 'quote east', false, 'none'],
      ['li', 'read', 'quote south', false, 'none'],
      ['zhang', 'update', 'quote east', true, 'owner'],
      ['chen', 'read', 'customer', true, 'default_everyone'],
      ['chen', 'update', 'customer', false, 'none'],
      ['chen', 'read', 'contact', true, 'parent'],
      ['chen', 'read', 'quote east', false, 'none'],
      ['chen', 'update', 'quote south', true, 'owner'],
      ['li', 'update', 'contact', true, 'parent'],
      ['chen', 'update', 'contact', false, 'parent'],
      ['chen', 'delete', 'customer', false, 'none'],
      ['mei', 'read', 'customer', true, 'default_everyone'],
      ['mei', 'update', 'customer', false, 'none'],
      ['mei', 'read', 'quote east', false, 'none'],
      ['mei', 'read', 'quote south', true, 'default_own_company'],
      ['mei', 'update', 'quote south', true, 'scope'],
      ['mei', 'delete', 'quote south', true, 'scope'],
      ['mei', 'update', 'quote east', false, 'none'],
      ['fiona', 'read', 'customer', true, 'default_everyone'],
      ['fiona', 'read', 'contact', true, 'parent'],
      ['fiona', 'read', 'quote east', true, 'scope'],
      ['fiona', 'read', 'quote south', true, 'scope'],
    ];
    const answered: typeof TABLE = [];
    for (const [who, operation, of] of TABLE) {
      const report = await about(who, operation, of);
      answered.push([who, operation, of, report.record!.visible, report.companies?.reason?.kind ?? '(absent)']);
      expect(report.companies?.record, `${who} ${operation} ${of}`).toEqual(of === 'quote south' ? SOUTH : EAST);
      expect(report.companies?.counted[0]).toMatchObject({ through: 'membership', companies: PEOPLE[who] === 'enc_east' ? [EAST] : PEOPLE[who] === 'enc_south' ? [SOUTH] : [] });
    }
    expect(answered).toEqual(TABLE);
  }, 240_000);

  it('⭐ tells the own company from the company a post covers', async () => {
    const reads = (await about('mei', 'read', 'quote south')).companies!;
    const writes = (await about('mei', 'update', 'quote south')).companies!;
    const counted = [
      { through: 'membership', companies: [SOUTH], coversRecord: true },
      { through: 'scope', permissionSets: [manager.name], position: 'enc_manager_post', companies: [SOUTH], coversRecord: true },
    ];
    expect(reads).toEqual({ record: SOUTH, counted, reason: { kind: 'default_own_company' } });
    expect(writes).toEqual({ record: SOUTH, counted, reason: { kind: 'scope', scope: 'company', permissionSets: [manager.name] } });
    expect((await about('mei', 'read', 'quote east')).companies!.counted.map((way) => way.coversRecord)).toEqual([false, false]);
    expect((await about('fiona', 'read', 'quote east')).companies!.reason).toEqual({ kind: 'scope', scope: 'org', permissionSets: [finance.name] });
  });

  it('⭐ a write scope over a record the person cannot read stays counted, and the reason is the missing read', async () => {
    const EAST_WRITE = { through: 'scope', permissionSets: [writer.name], position: 'enc_writer_post', companies: [EAST], coversRecord: true };
    for (const operation of ['update', 'delete'] as const) {
      const wim = await about('wim', operation, 'note of zhang');
      expect(wim.record).toMatchObject({ visible: false, decidedBy: 'sharing' });
      expect(wim.companies).toEqual({
        record: EAST,
        counted: [{ through: 'membership', companies: [SOUTH], coversRecord: false }, EAST_WRITE],
        reason: { kind: 'read_missing', scope: 'company', permissionSets: [writer.name] },
      });
      const otto = await about('otto', operation, 'note of zhang');
      expect(otto.record?.visible).toBe(false);
      expect(otto.companies!.reason).toEqual({ kind: 'read_missing', scope: 'org', permissionSets: [everyWriter.name] });
      // Nobody who holds no write scope is told that a read is missing.
      expect((await about('chen', operation, 'note of zhang')).companies).toMatchObject({ counted: [{ through: 'membership' }], reason: { kind: 'none' } });
    }
    // The scope does not cover a record of South, and a read is refused as a read.
    expect((await about('wim', 'update', 'note of chen')).companies!.reason).toEqual({ kind: 'none' });
    expect((await about('wim', 'read', 'note of zhang')).companies!.reason).toEqual({ kind: 'none' });
    // As the door answers.
    expect((await stack.apiAs(token.wim, 'PATCH', `/data/${NOTE}/${record['note of zhang']}`, { name: 'x' })).status).toBe(404);
  }, 120_000);

  it('⭐ of two posts by unit, no set is named that does not reach the record', async () => {
    /** The units below each, and each note's owner's unit: `unit` reaches its people's records, `unit_and_below` also those of the units below. */
    const BELOW: Record<string, string[]> = { enc_east: ['enc_east_sales'], enc_east_sales: [], enc_south_shop: [] };
    const NOTES = { 'note of zhang': 'enc_east', 'note of sal': 'enc_east_sales', 'note of sho': 'enc_south_shop' };
    const reaches = (scope: string, at: string, owner: string) => at === owner || (scope === 'unit_and_below' && BELOW[at]!.includes(owner));
    const units = Object.keys(BELOW);
    const PAIRS = units.flatMap((one, i) => units.slice(i).map((other) => [one, other] as const));
    const SCOPES = ['unit', 'unit_and_below'] as const;
    let told = 0;
    let open = 0;
    for (const [one, other] of PAIRS) for (const a of SCOPES) for (const b of SCOPES) {
      const posts = [{ set: `enc_a_${a}`, scope: a, at: one }, { set: `enc_b_${b}`, scope: b, at: other }];
      const rows = await Promise.all(posts.map((post) => ql.insert('sys_user_position', {
        user_id: id.pat, position: `${post.set}_post`, business_unit_id: post.at, organization_id: organization,
      }, SYS)));
      for (const [note, owner] of Object.entries(NOTES)) {
        const report = await about('pat', 'read', note);
        const cell = `${a} at ${one}, ${b} at ${other}, ${note}`;
        const reaching = posts.filter((post) => reaches(post.scope, post.at, owner)).map((post) => post.set);
        const { kind, permissionSets = [], oneOf } = report.companies!.reason!;
        expect([report.record!.visible, kind], cell).toEqual(reaching.length > 0 ? [true, 'scope'] : [false, 'none']);
        if (reaching.length === 0) continue;
        if (oneOf) {
          open++;
          expect(permissionSets, cell).toEqual(expect.arrayContaining(reaching));
          // Never where the answer is known: both at one unit.
          expect(one, cell).not.toBe(other);
        } else {
          told++;
          expect(reaching, cell).toEqual(expect.arrayContaining(permissionSets));
          expect(permissionSets, cell).not.toEqual([]);
        }
      }
      for (const row of rows) await ql.delete('sys_user_position', { where: { id: row.id }, ...SYS });
    }
    expect([told, open].every((count) => count > 0)).toBe(true);
  }, 240_000);

  it('⭐ names no company to a person who explains themselves, nor in a batch', async () => {
    for (const who of ['zhang', 'chen', 'mei'] as const) for (const of of ['customer', 'quote east', 'quote south']) {
      for (const named of [{}, { userId: id[who] }]) {
        const report = await explain(token[who], { object: object(of), operation: 'read', recordId: record[of], ...named });
        expect(report, `${who} on ${of}`).not.toHaveProperty('companies');
      }
    }
    // Who may ask about another person did not move.
    expect((await stack.apiAs(token.chen, 'POST', '/security/explain', { object: QUOTE, operation: 'read', userId: id.zhang, recordId: record['quote east'] })).status).toBe(403);
    expect(await explain(admin, { object: QUOTE, operation: 'read', userId: id.chen, recordIds: [record['quote east']] })).not.toHaveProperty('companies');
    expect(await explain(admin, { object: QUOTE, operation: 'read', userId: id.chen })).not.toHaveProperty('companies');
  });

  it('⭐ the recorded reports, which the Console draws, are the ones answered here', async () => {
    const recorded: Record<string, unknown> = {};
    const keep = async (who: Person, operation: string, of: string, as = `${who} ${operation} ${of}`) => {
      // The dialog reads structured fields only: the English prose, the per-layer trace and the field story stay out.
      const report = await about(who, operation, of);
      // The decision's own reason is the one its companies carry (`explain-says-why-47971.dogfood.test.ts`).
      expect(report.reason, as).toEqual(report.companies?.reason);
      const { readFilter: _filter, reason: _reason, ...kept } = { ...report, layers: report.layers.map(({ detail: _detail, record: _trace, fieldChannels: _fields, ...layer }) => ({ ...layer, detail: '' })) };
      let text = JSON.stringify(kept);
      for (const [person, userId] of Object.entries(id)) text = text.replaceAll(userId, `u_${person}`);
      for (const [label, recordId] of Object.entries(record)) text = text.replaceAll(recordId, label);
      recorded[as] = JSON.parse(text);
    };
    await keep('zhang', 'read', 'quote east');
    await keep('li', 'read', 'quote east');
    await keep('li', 'update', 'quote east');
    await keep('chen', 'read', 'customer');
    await keep('chen', 'update', 'customer');
    await keep('chen', 'read', 'contact');
    await keep('chen', 'read', 'quote east');
    await keep('mei', 'update', 'quote south');
    await keep('fiona', 'read', 'quote east');
    await keep('vera', 'read', 'quote east');
    await keep('ola', 'read', 'quote east');
    await keep('li', 'export', 'quote east');
    await keep('chen', 'export', 'customer');
    await keep('chen', 'export', 'quote east');
    await keep('wim', 'update', 'note of zhang');
    await keep('chen', 'update', 'note of zhang');
    for (const [post, at] of [['enc_a_unit_post', 'enc_east_sales'], ['enc_b_unit_post', 'enc_south_shop']]) {
      // An id of its own: the report lists the posts in the order of their rows.
      await ql.insert('sys_user_position', { id: `enc_pat_${post}`, user_id: id.pat, position: post, business_unit_id: at, organization_id: organization }, SYS);
    }
    await keep('pat', 'read', 'note of sal');
    // A share made by hand, then a rule's.
    await share('chen', 'quote east', { source: 'manual' });
    await keep('chen', 'read', 'quote east', 'chen read quote east, shared');
    const rule = (ruleId: string, label: string, more: Record<string, unknown>) => ql.insert('sys_sharing_rule', {
      id: ruleId, name: ruleId, label, object_name: QUOTE, active: true, organization_id: organization, ...more,
    }, SYS);
    await rule('enc_rule', 'Quotes to Ola', { recipient_type: 'user', recipient_id: id.ola, access_level: 'read', criteria_json: JSON.stringify({ name: 'quote east' }) });
    await keep('ola', 'read', 'quote east', 'ola read quote east, by a rule');
    // The managers of the record's company alone: Mei's South, and not East.
    await rule('enc_managers', 'Quotes to managers', {
      recipient_type: 'position', recipient_id: 'enc_manager_post', within_record_company: true, access_level: 'edit', criteria_json: JSON.stringify({ name: { $contains: 'quote' } }),
    });
    await keep('mei', 'update', 'quote south', 'mei update quote south, by a rule within the company');
    expect((await about('mei', 'update', 'quote east')).companies?.reason).toEqual({ kind: 'none' });
    // A record nobody's company is named on.
    await ql.update(QUOTE, { id: record['quote early'], owning_company_id: null }, SYS);
    await keep('li', 'read', 'quote early');
    expect(recorded).toEqual(RECORDED);
  }, 120_000);
});
