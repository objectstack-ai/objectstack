// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44082, ADR-0117] A record the system creates names its company too, on a
// real boot: a flow that runs as the system, an app's hook, a sample-data load
// and an import, each read back from storage.
//
// ## The scene
//
//   Group (company, top)
//   ├─ Finance (department)
//   ├─ East (company)
//   │  └─ East sales (department)
//   └─ South (company)
//      └─ South sales (department)
//
// Every flow here is set off by somebody of another company than the record's,
// so a company taken from the acting person or the new record's owner shows.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { SeedLoaderService } from '@objectstack/metadata-protocol';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const COLUMN = 'owning_company_id';
const SYS = { context: { isSystem: true } } as const;

const ACCOUNT = 'ocw_account';
const CONTRACT = 'ocw_contract';
const TASK = 'ocw_task';
const QUOTE = 'ocw_quote';
const ORDER = 'ocw_order';
const PLAN = 'ocw_billing_plan';

const object = (id: string, label: string, fields: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => ObjectSchema.create({
  name: id,
  label,
  pluralLabel: `${label}s`,
  sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name', required: true }), status: Field.text({ label: 'Status' }), ...fields } as never,
  ...more,
});
const account = () => Field.masterDetail(ACCOUNT, { label: 'Account', required: true });

const objects = [
  object(ACCOUNT, 'Account'),
  object(CONTRACT, 'Contract'),
  object(TASK, 'Task'),
  object(QUOTE, 'Quote', { account: account(), contract: Field.lookup(CONTRACT, { label: 'Contract' }) }, { owningCompany: { inheritFrom: ['contract'] } }),
  object(ORDER, 'Order', { account: account(), quote: Field.lookup(QUOTE, { label: 'Quote' }) }, { owningCompany: { inheritFrom: ['quote'] } }),
  object(PLAN, 'Billing plan', { order: Field.masterDetail(ORDER, { label: 'Order', required: true }) }),
];

const cel = (source: string) => ({ dialect: 'cel', source });
/** A flow whose steps run one after the other, as the system. */
const flow = (name: string, type: string, start: Record<string, unknown>, steps: Array<Record<string, unknown>>) => {
  const nodes = [
    { id: 'start', type: 'start', label: 'Start', ...(Object.keys(start).length > 0 ? { config: start } : {}) },
    ...steps.map((config, i) => ({ id: `s${i}`, type: 'create_record', label: `Step ${i}`, config })),
    { id: 'end', type: 'end', label: 'End' },
  ];
  return {
    name, label: name, type, status: 'active', runAs: 'system', nodes,
    edges: nodes.slice(1).map((node, i) => ({ id: `e${i}`, source: nodes[i]!.id, target: node.id })),
  };
};
const taskFor = (via: string) => ({ objectName: TASK, fields: { name: cel(`'${via}:' + record.name`) } });

const app = defineStack({
  manifest: {
    id: 'com.dogfood.owning-company-system-writes',
    namespace: 'ocw',
    version: '0.0.0',
    type: 'app',
    name: 'Owning Company System Writes Fixture',
    description: 'Flows, a hook, sample data and an import in a group of two companies.',
  },
  requires: ['automation', 'triggers'],
  objects,
  flows: [
    flow('ocw_on_signed', 'record_change', { objectName: CONTRACT, triggerType: 'record-after-update', condition: "record.status == 'signed'" }, [taskFor('signed')]),
    flow('ocw_on_deleted', 'record_change', { objectName: CONTRACT, triggerType: 'record-after-delete' }, [taskFor('deleted')]),
    flow('ocw_by_button', 'screen', {}, [taskFor('button')]),
    flow('ocw_on_accepted', 'record_change', { objectName: QUOTE, triggerType: 'record-after-update', condition: "record.status == 'accepted'" }, [
      { objectName: ORDER, fields: { name: cel("'order:' + record.name"), account: cel('record.account'), quote: cel('record.id') }, outputVariable: 'made' },
      { objectName: PLAN, fields: { name: cel("'plan:' + record.name"), order: cel('made.id') } },
    ]),
  ],
  actions: [{ name: 'ocw_follow_up', label: 'Follow up', objectName: CONTRACT, type: 'flow', target: 'ocw_by_button', locations: ['record_page'] }],
  hooks: [{
    name: 'ocw_on_contract', object: CONTRACT, events: ['afterInsert'], runAs: 'system',
    handler: (ctx: any) => ctx.api.object(TASK).insert({ name: `hook:${ctx.result.name}`, owner_id: ctx.result.status }),
  }],
} as never);

const baseline = PermissionSetSchema.parse({
  name: 'ocw_baseline',
  label: 'OCW baseline',
  objects: {
    ...Object.fromEntries(objects.map((o) => [o.name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true }])),
    // An import job is read by the person who started it.
    sys_import_job: { allowRead: true },
  },
});

/** Changes every task of the organization, so an import by them names any company. */
const everywhere = PermissionSetSchema.parse({
  name: 'ocw_everywhere',
  label: 'OCW everywhere',
  objects: { [TASK]: { allowRead: true, allowCreate: true, allowEdit: true, writeScope: 'org' } },
});

const UNITS = [
  { id: 'ocw_group', name: 'Group', kind: 'company', parent: null },
  { id: 'ocw_finance', name: 'Finance', kind: 'department', parent: 'ocw_group' },
  { id: 'ocw_east', name: 'East', kind: 'company', parent: 'ocw_group' },
  { id: 'ocw_east_sales', name: 'East sales', kind: 'department', parent: 'ocw_east' },
  { id: 'ocw_south', name: 'South', kind: 'company', parent: 'ocw_group' },
  { id: 'ocw_south_sales', name: 'South sales', kind: 'department', parent: 'ocw_south' },
] as const;
const PEOPLE = { zhang: 'ocw_east_sales', chen: 'ocw_south_sales', wang: 'ocw_east_sales' } as const;
type Person = keyof typeof PEOPLE;

describe('[#44082] a record the system creates names its company', () => {
  let stack: VerifyStack;
  let ql: any;
  const token = {} as Record<Person, string>;
  const userId = {} as Record<Person, string>;

  /** The one record of `of` with this name, waited for briefly: an after-write run ends beside its write. */
  const named = async (of: string, name: string): Promise<Record<string, unknown>> => {
    for (let i = 0; i < 100; i++) {
      const rows = await ql.find(of, { where: { name }, ...SYS });
      if (rows.length > 0) {
        expect(rows, `one ${of} '${name}'`).toHaveLength(1);
        return rows[0];
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`no ${of} '${name}' was created`);
  };
  const companyOf = async (of: string, name: string) => (await named(of, name))[COLUMN] ?? null;
  const call = async (who: Person, method: string, path: string, body?: Record<string, unknown>) => {
    const res = await stack.apiAs(token[who], method, path, body as never);
    const text = await res.text();
    expect(res.status, `${method} ${path}: ${text}`).toBeLessThan(300);
    return (text ? JSON.parse(text) : {}) as any;
  };
  const create = async (who: Person, of: string, body: Record<string, unknown>) => {
    const answer = await call(who, 'POST', `/data/${of}`, body);
    return String(answer.id ?? answer.record?.id);
  };
  const seed = async (records: Array<Record<string, unknown>>) => new SeedLoaderService(
    ql, (await stack.kernel.getServiceAsync('metadata')) as never, { info() {}, warn() {}, error() {}, debug() {} } as never,
  ).loadStored({ seeds: [{ object: TASK, externalId: 'name', mode: 'upsert', env: ['prod', 'dev', 'test'], records }] });

  beforeAll(async () => {
    stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], {
      companies: 'any-number',
      automation: true,
      extraPlugins: [new RecordChangeTriggerPlugin()],
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline, everywhere],
        fallbackPermissionSet: baseline.name,
      }),
    });
    ql = await stack.kernel.getServiceAsync('objectql');

    // The first account to sign up is the deployment's administrator, so it is nobody of the scene.
    await stack.signUp('ocw-first@verify.test');
    for (const who of Object.keys(PEOPLE) as Person[]) {
      const email = `ocw-${who}@verify.test`;
      token[who] = await stack.signUp(email);
      userId[who] = String((await ql.findOne('sys_user', { where: { email }, ...SYS }))?.id ?? '');
      expect(userId[who]).not.toBe('');
    }
    await ql.insert('sys_user_permission_set', { user_id: userId.wang, permission_set: everywhere.name }, SYS);
  }, 180_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('sample data loaded before the organization has a company: empty, and a company that is not there is reported', async () => {
    await seed([{ name: 'seed:early' }, { name: 'seed:early, no owner' }]);
    for (const name of ['seed:early', 'seed:early, no owner']) expect(await companyOf(TASK, name)).toBeNull();
    const reported = await seed([{ name: 'seed:too early', [COLUMN]: 'South' }]);
    expect(reported.success).toBe(false);
    expect(reported.errors).toEqual([expect.objectContaining({ field: COLUMN, attemptedValue: 'South' })]);
    expect(await companyOf(TASK, 'seed:too early')).toBeNull();
  });

  describe('in a group of two companies', () => {
    beforeAll(async () => {
      let organization = (await ql.find('sys_organization', { limit: 1, ...SYS }))[0]?.id;
      if (!organization) {
        organization = 'ocw_org';
        await ql.insert('sys_organization', { id: organization, name: 'Group', slug: 'ocw-group' }, SYS);
      }
      for (const { parent, ...unit } of UNITS) {
        await ql.insert('sys_business_unit', {
          ...unit, active: true, organization_id: organization, ...(parent ? { parent_business_unit_id: parent } : {}),
        }, SYS);
      }
      for (const who of Object.keys(PEOPLE) as Person[]) {
        await ql.insert('sys_business_unit_member', { user_id: userId[who], business_unit_id: PEOPLE[who], is_primary: true }, SYS);
      }
    });

    it('a flow set off by a record of East creates records of East, whoever set it off and owns them', async () => {
      const contract = await create('zhang', CONTRACT, { name: 'c1' });
      await call('chen', 'PATCH', `/data/${CONTRACT}/${contract}`, { status: 'signed' });
      const task = await named(TASK, 'signed:c1');
      expect(task).toMatchObject({ owner_id: userId.chen, [COLUMN]: 'ocw_east' });
    });

    it('a flow set off by the deletion of a record of East creates records of East', async () => {
      const contract = await create('zhang', CONTRACT, { name: 'c2' });
      await ql.delete(CONTRACT, { where: { id: contract }, context: { isSystem: true, userId: userId.chen } });
      expect(await companyOf(TASK, 'deleted:c2')).toBe('ocw_east');
    });

    it('a flow a person starts by a button on a record of East creates records of East', async () => {
      const contract = await create('zhang', CONTRACT, { name: 'c3' });
      await call('chen', 'POST', `/actions/${CONTRACT}/ocw_follow_up`, { recordId: contract });
      expect(await companyOf(TASK, 'button:c3')).toBe('ocw_east');
    });

    it('the order a flow makes from an accepted quote of South for an account of East is South\'s, and so is its billing plan', async () => {
      const shared = await create('zhang', ACCOUNT, { name: 'shared' });
      expect(await companyOf(ACCOUNT, 'shared')).toBe('ocw_east');
      const quote = await create('chen', QUOTE, { name: 'q1', account: shared });
      expect(await companyOf(QUOTE, 'q1')).toBe('ocw_south');
      await call('zhang', 'PATCH', `/data/${QUOTE}/${quote}`, { status: 'accepted' });
      expect(await companyOf(ORDER, 'order:q1')).toBe('ocw_south');
      expect(await companyOf(PLAN, 'plan:q1')).toBe('ocw_south');
    });

    it('a hook that runs as the system creates records of the company of the record that fired it', async () => {
      // The hook gives its task to the person the contract's status names.
      await create('zhang', CONTRACT, { name: 'c4', status: userId.chen });
      expect(await named(TASK, 'hook:c4')).toMatchObject({ owner_id: userId.chen, [COLUMN]: 'ocw_east' });
    });

    it('sample data: the company a row names, by its name or id, else its owner\'s; a replay fills an empty one only where it gives the first owner', async () => {
      const result = await seed([
        { name: 'seed:named', [COLUMN]: 'South' },
        { name: 'seed:by id', [COLUMN]: 'ocw_south' },
        { name: 'seed:owned', owner_id: userId.zhang },
        { name: 'seed:early', status: 'replayed', owner_id: userId.zhang },
        { name: 'seed:early, no owner', status: 'replayed' },
      ]);
      expect(result.success, JSON.stringify(result.errors)).toBe(true);
      expect(await companyOf(TASK, 'seed:named')).toBe('ocw_south');
      expect(await companyOf(TASK, 'seed:by id')).toBe('ocw_south');
      expect(await companyOf(TASK, 'seed:owned')).toBe('ocw_east');
      // [#47830] The first owner brings the company, on a replay as in any update.
      expect(await named(TASK, 'seed:early')).toMatchObject({ status: 'replayed', [COLUMN]: 'ocw_east' });
      expect(await named(TASK, 'seed:early, no owner')).toMatchObject({ status: 'replayed', [COLUMN]: null });
      expect((await seed([{ name: 'seed:top', [COLUMN]: 'Group' }])).success).toBe(false);
    });

    describe('an import', () => {
      type Result = { ok: boolean; field?: string; error?: string };
      const rowsOf = (tag: string) => [
        { name: `${tag}:south`, [COLUMN]: 'South' },
        { name: `${tag}:empty`, [COLUMN]: '' },
        { name: `${tag}:top`, [COLUMN]: 'Group' },
        { name: `${tag}:department`, [COLUMN]: 'East sales' },
      ];
      const sync = async (rows: object[], dryRun = false): Promise<Result[]> =>
        (await call('wang', 'POST', `/data/${TASK}/import`, { format: 'json', rows, dryRun })).results;
      const job = async (rows: object[]): Promise<Result[]> => {
        const { jobId } = await call('wang', 'POST', `/data/${TASK}/import/jobs`, { format: 'json', rows });
        for (let i = 0; i < 200; i++) {
          const body = await call('wang', 'GET', `/data/import/jobs/${jobId}/results`);
          if (!['pending', 'running'].includes(body.status)) return body.results;
          await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error(`import job ${jobId} did not finish`);
      };

      it.each([['at once', sync], ['as a job', job]] as const)('%s: a row names its company; the top unit and a department are refused', async (how, run) => {
        const results = await run(rowsOf(how));
        expect(results.map((r) => r.ok), JSON.stringify(results)).toEqual([true, true, false, false]);
        expect(await companyOf(TASK, `${how}:south`)).toBe('ocw_south');
        expect(await companyOf(TASK, `${how}:empty`)).toBe('ocw_east');
        for (const refused of results.slice(2)) {
          expect(refused.field).toBe(COLUMN);
          expect(refused.error).toMatch(/is not a company of this organization; .*, or leave it empty/);
        }
        expect(await ql.count(TASK, { where: { name: `${how}:top` }, ...SYS })).toBe(0);
      });

      it('a dry run answers what the import answers, and stores nothing', async () => {
        const said = (results: Result[]) => results.map(({ ok, field, error }) => ({ ok, field, error }));
        const dry = await sync(rowsOf('same'), true);
        expect(await ql.count(TASK, { where: { name: 'same:south' }, ...SYS })).toBe(0);
        expect(said(dry)).toEqual(said(await sync(rowsOf('same'))));
      });
    });
  });
});
