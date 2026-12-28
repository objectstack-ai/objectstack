// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44086, ADR-0117] Records are moved to another company, and a create form asks
// for the company it starts from, on a real boot: signed-in people over REST, the
// column read back from storage.
//
// ## The scene
//
//   Group (company, top)
//   ├─ East (company) └─ East sales (department): Zhang, Li who may transfer, and Wang
//   └─ South (company)
//
// An account with contacts; a quote under it, and lines under the quote. An
// account's ERP number and a quote's number are unique inside a company (#44085).

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const COLUMN = 'owning_company_id';
const SYS = { context: { isSystem: true } } as const;

const ACCOUNT = 'mvc_account';
const CONTACT = 'mvc_contact';
const QUOTE = 'mvc_quote';
const LINE = 'mvc_quote_line';

const object = (id: string, label: string, fields: Record<string, unknown>) => ObjectSchema.create({
  name: id,
  label,
  pluralLabel: `${label}s`,
  sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name', required: true }), ...fields } as never,
});
const master = (reference: string) => Field.masterDetail(reference, { label: 'Of', required: true });

const objects = [
  object(ACCOUNT, 'Account', { erp_number: Field.text({ label: 'ERP number', unique: 'company' }) }),
  object(CONTACT, 'Contact', { account: master(ACCOUNT) }),
  object(QUOTE, 'Quote', { account: master(ACCOUNT), number: Field.text({ label: 'Number', unique: 'company' }) }),
  object(LINE, 'Quote line', { quote: master(QUOTE) }),
];

const app = defineStack({
  manifest: {
    id: 'com.dogfood.move-company',
    namespace: 'mvc',
    version: '0.0.0',
    type: 'app',
    name: 'Move Company Fixture',
    description: 'Accounts and quotes in a group of two companies.',
  },
  objects,
});

const set = (name: string, more: Record<string, boolean | string>) => PermissionSetSchema.parse({
  name,
  label: name,
  objects: Object.fromEntries(objects.map((o) => [
    o.name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, ...more },
  ])),
});
const baseline = set('mvc_baseline', {});
// These two reach both companies. Who does not: `name-only-reached-company-46272.dogfood.test.ts`.
const everywhere = set('mvc_everywhere', { writeScope: 'org' });
const mover = set('mvc_mover', { writeScope: 'org', allowTransfer: true });

const PEOPLE = ['zhang', 'li', 'wang'] as const;
type Person = (typeof PEOPLE)[number];

describe('[#44086] a person chooses the company of a record', () => {
  let stack: VerifyStack;
  let ql: any;
  const token = {} as Record<Person, string>;
  const userId = {} as Record<Person, string>;
  /** What the doors answered while the organization had no unit at all. */
  const withoutCompanies = {} as { created: unknown; default: unknown; preview: any };

  const call = async (who: Person, path: string, body: Record<string, unknown>, status = 200): Promise<any> => {
    const res = await stack.apiAs(token[who], 'POST', `/data/${path}`, body);
    const answer = (await res.json()) as any;
    expect(res.status, JSON.stringify(answer)).toBe(status);
    return status < 300 && answer.data ? answer.data : answer;
  };
  const create = async (who: Person, of: string, body: Record<string, unknown> = {}) => {
    const answer = await call(who, of, { name: `${of} by ${who}`, ...body }, 201);
    return String(answer.id ?? answer.record?.id);
  };
  const stored = async (of: string, id: string) => (await ql.findOne(of, { where: { id }, ...SYS })) as Record<string, unknown>;
  const companyOf = async (of: string, id: string) => (await stored(of, id))[COLUMN] ?? null;
  /** An account of East with a contact, a contact of South, and a quote with a line. */
  const accountWithDetails = async () => {
    const account = await create('zhang', ACCOUNT);
    const contact = await create('zhang', CONTACT, { account });
    const elsewhere = await create('wang', CONTACT, { account, [COLUMN]: 'mvc_south' });
    const quote = await create('zhang', QUOTE, { account });
    const line = await create('zhang', LINE, { quote });
    return { account, contact, elsewhere, quote, line };
  };

  beforeAll(async () => {
    stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], {
      companies: 'any-number',
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline, everywhere, mover],
        fallbackPermissionSet: baseline.name,
      }),
      extraPlugins: [new AuditPlugin()],
    });
    ql = await stack.kernel.getServiceAsync('objectql');

    // The first account to sign up is the deployment's administrator, so it is nobody of the scene.
    await stack.signUp('mvc-first@verify.test');
    for (const who of PEOPLE) {
      const email = `mvc-${who}@verify.test`;
      token[who] = await stack.signUp(email);
      userId[who] = String((await ql.findOne('sys_user', { where: { email }, ...SYS }))?.id ?? '');
      expect(userId[who]).not.toBe('');
    }
    await ql.insert('sys_user_permission_set', { user_id: userId.li, permission_set: mover.name }, SYS);
    await ql.insert('sys_user_permission_set', { user_id: userId.wang, permission_set: everywhere.name }, SYS);

    const early = await create('zhang', ACCOUNT);
    withoutCompanies.created = await companyOf(ACCOUNT, early);
    withoutCompanies.default = await call('zhang', `${ACCOUNT}/move-company/default`, { record: {} });
    withoutCompanies.preview = await call('zhang', `${ACCOUNT}/move-company/preview`, { ids: [early] });

    let organization = (await ql.find('sys_organization', { limit: 1, ...SYS }))[0]?.id;
    if (!organization) {
      organization = 'mvc_org';
      await ql.insert('sys_organization', { id: organization, name: 'Group', slug: 'mvc-group' }, SYS);
    }
    for (const [id, name, kind, parent] of [
      ['mvc_group', 'Group', 'company', undefined],
      ['mvc_east', 'East', 'company', 'mvc_group'],
      ['mvc_east_sales', 'East sales', 'department', 'mvc_east'],
      ['mvc_south', 'South', 'company', 'mvc_group'],
    ] as const) {
      await ql.insert('sys_business_unit', {
        id, name, kind, active: true, organization_id: organization,
        ...(parent ? { parent_business_unit_id: parent } : {}),
      }, SYS);
    }
    for (const who of PEOPLE) {
      await ql.insert('sys_business_unit_member', { user_id: userId[who], business_unit_id: 'mvc_east_sales', is_primary: true }, SYS);
    }
  }, 180_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('an organization without a company offers none, and its records have none', () => {
    expect(withoutCompanies.created).toBeNull();
    expect(withoutCompanies.default).toEqual({ companyId: null, companies: [] });
    expect(withoutCompanies.preview.companies).toEqual([]);
  });

  it('a new record: the form starts from the company the insert would give, and the choice is stored', async () => {
    const offered = await call('wang', `${ACCOUNT}/move-company/default`, { record: {} });
    expect(offered).toEqual({
      companyId: 'mvc_east',
      companies: [{ id: 'mvc_east', name: 'East' }, { id: 'mvc_south', name: 'South' }],
    });
    expect(await companyOf(ACCOUNT, await create('wang', ACCOUNT))).toBe(offered.companyId);

    const southern = await create('wang', ACCOUNT, { [COLUMN]: 'mvc_south' });
    expect(await companyOf(ACCOUNT, southern)).toBe('mvc_south');
    // A detail starts from its master's company.
    const contact = await call('wang', `${CONTACT}/move-company/default`, { record: { account: southern } });
    expect(contact.companyId).toBe('mvc_south');
  });

  it('without the transfer grant the record stays, however the move is asked for', async () => {
    const account = await create('zhang', ACCOUNT);
    const report = await call('wang', `${ACCOUNT}/move-company`, { ids: [account], companyId: 'mvc_south' });
    expect(report).toMatchObject({ updated: 0, failed: 1, failures: [{ id: account, code: 'PERMISSION_DENIED' }] });
    expect(await companyOf(ACCOUNT, account)).toBe('mvc_east');
  });

  it('an ordinary edit does not move a record, not even for someone who may transfer it', async () => {
    const account = await create('zhang', ACCOUNT);
    await stack.apiAs(token.li, 'PATCH', `/data/${ACCOUNT}/${account}`, { name: 'renamed', [COLUMN]: 'mvc_south' });
    expect(await companyOf(ACCOUNT, account)).toBe('mvc_east');
  });

  it('the preview counts the details by company and changes nothing; the move changes the named record only', async () => {
    const { account, contact, elsewhere, quote, line } = await accountWithDetails();
    const preview = await call('li', `${ACCOUNT}/move-company/preview`, { ids: [account] });
    expect(preview.records).toEqual([{ companyId: 'mvc_east', count: 1 }]);
    expect(preview.companies.map((c: any) => c.id)).toEqual(['mvc_east', 'mvc_south']);
    expect(preview.details).toHaveLength(2);
    expect(preview.details).toEqual(expect.arrayContaining([
      expect.objectContaining({ object: CONTACT, byCompany: [{ companyId: 'mvc_east', count: 1 }], none: 0, other: 1 }),
      expect.objectContaining({ object: QUOTE, byCompany: [{ companyId: 'mvc_east', count: 1 }], below: [{ object: LINE, label: 'Quote line' }] }),
    ]));
    expect(await companyOf(ACCOUNT, account)).toBe('mvc_east');

    const report = await call('li', `${ACCOUNT}/move-company`, { ids: [account], companyId: 'mvc_south' });
    expect(report).toMatchObject({ updated: 1, failed: 0, moved: [{ id: account, from: 'mvc_east' }] });
    expect(await companyOf(ACCOUNT, account)).toBe('mvc_south');
    expect((await stored(ACCOUNT, account)).owner_id).toBe(userId.zhang);
    for (const [of, id] of [[CONTACT, contact], [QUOTE, quote], [LINE, line]] as const) expect(await companyOf(of, id)).toBe('mvc_east');
    expect(await companyOf(CONTACT, elsewhere)).toBe('mvc_south');
  });

  it('the details that were ticked go along with what is under them', async () => {
    const { account, contact, quote, line } = await accountWithDetails();
    const report = await call('li', `${ACCOUNT}/move-company`, { ids: [account], companyId: 'mvc_south', details: [QUOTE] });
    expect(report.details).toEqual([
      expect.objectContaining({ object: QUOTE, updated: 1, failed: 0, remaining: 0 }),
      expect.objectContaining({ object: LINE, updated: 1, failed: 0, remaining: 0 }),
    ]);
    expect(await companyOf(QUOTE, quote)).toBe('mvc_south');
    expect(await companyOf(LINE, line)).toBe('mvc_south');
    expect(await companyOf(CONTACT, contact)).toBe('mvc_east');
  });

  it('several records move in one request, and one that cannot does not stop the others', async () => {
    const [one, two] = [await create('zhang', ACCOUNT), await create('zhang', ACCOUNT)];
    const report = await call('li', `${ACCOUNT}/move-company`, { ids: [one, 'mvc_no_such_record', two], companyId: 'mvc_south' });
    expect(report).toMatchObject({ updated: 2, failed: 1, failures: [{ id: 'mvc_no_such_record' }] });
    expect(await companyOf(ACCOUNT, one)).toBe('mvc_south');
    expect(await companyOf(ACCOUNT, two)).toBe('mvc_south');
  });

  it('[#44085] a record whose number the other company has is refused, it alone, and the preview named it', async () => {
    await create('zhang', ACCOUNT, { erp_number: 'E-1', [COLUMN]: 'mvc_south' });
    const other = await create('zhang', ACCOUNT, { [COLUMN]: 'mvc_south' });
    await create('zhang', QUOTE, { account: other, number: 'Q-1' });
    // Both companies may have it.
    const same = await create('zhang', ACCOUNT, { erp_number: 'E-1' });
    const free = await create('zhang', ACCOUNT, { erp_number: 'E-2' });
    const [taken, open] = [await create('zhang', QUOTE, { account: free, number: 'Q-1' }), await create('zhang', QUOTE, { account: free, number: 'Q-2' })];

    const ask = { ids: [same, free], companyId: 'mvc_south' };
    const preview = await call('li', `${ACCOUNT}/move-company/preview`, ask);
    expect(preview.duplicates).toEqual([same]);
    expect(preview.details).toEqual([expect.objectContaining({ object: QUOTE, duplicates: [{ object: QUOTE, id: taken }], notCompared: 0 })]);
    // Zhang may not move records, so is not told which numbers South uses.
    expect(await call('zhang', `${ACCOUNT}/move-company/preview`, ask)).not.toHaveProperty('duplicates');

    const report = await call('li', `${ACCOUNT}/move-company`, { ...ask, details: [QUOTE] });
    expect(report).toMatchObject({ updated: 1, failed: 1, moved: [{ id: free }], failures: [{ id: same, code: 'UNIQUE_VIOLATION' }] });
    expect(report.details[0]).toMatchObject({ object: QUOTE, updated: 1, failed: 1, failures: [{ id: taken, code: 'UNIQUE_VIOLATION' }] });
    expect(report.failures[0].message).not.toMatch(/South|erp_number|mvc_/);
    expect(await Promise.all([companyOf(ACCOUNT, same), companyOf(ACCOUNT, free), companyOf(QUOTE, taken), companyOf(QUOTE, open)]))
      .toEqual(['mvc_east', 'mvc_south', 'mvc_east', 'mvc_south']);
  });

  it('the top unit, a department and an unknown unit are refused before anything is written', async () => {
    const account = await create('zhang', ACCOUNT);
    for (const companyId of ['mvc_group', 'mvc_east_sales', 'mvc_nowhere']) {
      const answer = await call('li', `${ACCOUNT}/move-company`, { ids: [account], companyId }, 400);
      expect(answer.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { fields: [{ field: 'companyId', code: 'reference_not_found' }] } });
    }
    expect(await companyOf(ACCOUNT, account)).toBe('mvc_east');
  });

  it('the history says who moved the record, when, from which company and to which', async () => {
    const account = await create('zhang', ACCOUNT);
    await call('li', `${ACCOUNT}/move-company`, { ids: [account], companyId: 'mvc_south' });
    const entries = await ql.find('sys_activity', { where: { object_name: ACCOUNT, record_id: account, type: 'updated' }, ...SYS });
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    const metadata = typeof entry.metadata === 'string' ? JSON.parse(entry.metadata) : entry.metadata;
    expect(entry.actor_id).toBe(userId.li);
    expect(entry.timestamp).toBeTruthy();
    expect(metadata.old).toEqual({ [COLUMN]: 'mvc_east' });
    expect(metadata.new).toEqual({ [COLUMN]: 'mvc_south' });
    // The text names neither: it is searched, also by people who may not see business units.
    expect(entry.summary).not.toMatch(/East|South/);
  });
});
