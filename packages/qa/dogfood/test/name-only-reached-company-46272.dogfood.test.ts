// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46272, ADR-0117 D2 and D4] A person names only a company they reach, on a
// record they create and on a move: a real boot, signed-in people over HTTP, and
// the column read back from storage.
//
// ## The scene
//
//   Group (company, top)
//   ├─ Finance (department): Clerk; Head, who changes the records of the whole organization;
//   │     and Lead, who belongs to no company and holds a `company` post in East and in South
//   ├─ East (company)  └─ East sales (department): Zhang, and Both, who holds a `company` post here and in South
//   └─ South (company) └─ South sales (department): Chen
//
// Boss belongs to the group's own unit. Admin has Modify All and belongs to no
// unit. Everybody may transfer a record, so what is refused is the company.
//
// A deal has two kinds of detail. A line has a sharing of its own. A step follows
// its deal (`controlled_by_parent`), and a part follows its step: no set states a
// record scope on either, so the scope on the deal is the only one there is.
//
// An order is changed by the people of its company (`company_read_write`), which
// no record scope says: the default visibility opens the update and no move.
//
// The same organization first has no unit, then one company, and answers as an
// organization without companies always has.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { MCPServerPlugin } from '@objectstack/mcp';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const COLUMN = 'owning_company_id';
const SYS = { context: { isSystem: true } } as const;
const DEAL = 'nrc_deal';
const LINE = 'nrc_line';
const STEP = 'nrc_step';
const PART = 'nrc_part';
const ORDER = 'nrc_order';
const EAST = 'nrc_east';
const SOUTH = 'nrc_south';
const GROUP = 'nrc_group';

const objects = [
  ObjectSchema.create({
    name: DEAL, label: 'Deal', pluralLabel: 'Deals', sharingModel: 'private',
    fields: { name: Field.text({ label: 'Name', required: true }), code: Field.text({ label: 'Code', unique: true }) } as never,
  }),
  ObjectSchema.create({
    name: LINE, label: 'Line', pluralLabel: 'Lines', sharingModel: 'public_read_write',
    fields: { name: Field.text({ label: 'Name', required: true }), deal: Field.masterDetail(DEAL, { label: 'Deal', required: true }) } as never,
  }),
  ObjectSchema.create({
    name: STEP, label: 'Step', pluralLabel: 'Steps', sharingModel: 'controlled_by_parent',
    fields: { name: Field.text({ label: 'Name', required: true }), deal: Field.masterDetail(DEAL, { label: 'Deal', required: true }) } as never,
  }),
  ObjectSchema.create({
    name: PART, label: 'Part', pluralLabel: 'Parts', sharingModel: 'controlled_by_parent',
    fields: { name: Field.text({ label: 'Name', required: true }), step: Field.masterDetail(STEP, { label: 'Step', required: true }) } as never,
  }),
  ObjectSchema.create({
    name: ORDER, label: 'Order', pluralLabel: 'Orders', sharingModel: 'company_read_write',
    fields: { name: Field.text({ label: 'Name', required: true }) } as never,
  }),
];
const set = (name: string, more: Record<string, unknown>) => PermissionSetSchema.parse({
  name, label: name,
  objects: Object.fromEntries(objects.map((o) => [o.name, {
    allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, allowTransfer: true,
    ...(o.sharingModel === 'controlled_by_parent' ? {} : more),
  }])),
});
const baseline = set('nrc_baseline', {});
const company = set('nrc_company', { readScope: 'company', writeScope: 'company' });
const whole = set('nrc_whole', { readScope: 'org', writeScope: 'org' });
const all = set('nrc_all', { viewAllRecords: true, modifyAllRecords: true });
const narrow = set('nrc_narrow', { writeScope: 'own' });
/** An agent reads the units it names; the sets a person starts with do that for them. */
const units = PermissionSetSchema.parse({ name: 'nrc_units', label: 'Units', objects: { sys_business_unit: { allowRead: true, readScope: 'org' } } });

const app = defineStack({
  manifest: {
    id: 'com.dogfood.name-only-reached-company', namespace: 'nrc', version: '0.0.0', type: 'app',
    name: 'Reached Company Fixture', description: 'Deals in a group of two companies.',
  },
  objects,
  permissions: [company],
  positions: [{ name: 'nrc_company_post', label: 'Company post', permissionSets: [company.name] }],
  actions: [{
    name: 'nrc_open_in', label: 'Open a deal', objectName: DEAL, type: 'script',
    params: [{ name: 'company', label: 'Company', type: 'text' }],
    body: { language: 'js', capabilities: ['api.write'], source: `await ctx.api.object('${DEAL}').insert({ name: 'by an action', ${COLUMN}: input.company }); return { ok: true };` },
  }],
} as never);

const PEOPLE = {
  zhang: 'nrc_east_sales', chen: 'nrc_south_sales', both: 'nrc_east_sales', head: 'nrc_finance', clerk: 'nrc_finance', lead: 'nrc_finance', boss: GROUP, admin: null,
} as const;
type Person = keyof typeof PEOPLE;

const NOT_CREATED = /^You can create a record only in a company you belong to/;
const NOT_MOVED = /^You can move a record only between companies you belong to/;

describe('[#46272] a person names only a company they reach', () => {
  let stack: VerifyStack;
  let ql: any;
  let organization: string;
  const token = {} as Record<Person, string>;
  const userId = {} as Record<Person, string>;
  const before = {} as Record<'none' | 'one', { sole: number[]; unknown: number[]; offered: any; unnamedReads: number; namedReads: number }>;

  const send = async (who: Person, method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token[who], method, path, body as never);
    const text = await res.text();
    const answer = (text ? JSON.parse(text) : {}) as any;
    return { status: res.status, answer, data: answer.data ?? answer, text };
  };
  const post = (who: Person, path: string, body: unknown) => send(who, 'POST', path, body);
  /** The sentence for the person, wherever the door puts it. */
  const said = (answer: any): string => answer.userMessage ?? answer.error?.userMessage ?? answer.error?.message ?? answer.error;
  const stored = async (id: string, of = DEAL) => (await ql.findOne(of, { where: { id }, ...SYS })) as Record<string, any>;
  const marked = async (id: string, of = DEAL) => (await stored(id, of))[COLUMN] ?? null;
  const create = async (who: Person, body: Record<string, unknown> = {}, of = DEAL) => {
    const { status, data, text } = await post(who, `/data/${of}`, { name: `by ${who}`, ...body });
    expect(status, text).toBe(201);
    return String(data.id ?? data.record?.id);
  };
  /** A deal the system stores, shared with `editor` where one is named. */
  const deal = async (mark: string | null, editor?: Person, name = 'stored') => {
    const { id } = await ql.insert(DEAL, { name, owner_id: userId.chen, organization_id: organization, ...(mark ? { [COLUMN]: mark } : {}) }, SYS);
    if (mark === null || (await marked(id)) !== mark) await ql.update(DEAL, { id, [COLUMN]: mark }, SYS);
    if (editor) {
      await ql.insert('sys_record_share', {
        object_name: DEAL, record_id: id, recipient_type: 'user', recipient_id: userId[editor], access_level: 'edit', source: 'manual', organization_id: organization,
      }, SYS);
    }
    return String(id);
  };
  const offered = async (who: Person, record: Record<string, unknown> = {}, of = DEAL) =>
    (await post(who, `/data/${of}/move-company/default`, { record })).data;
  const move = (who: Person, ids: string[], companyId: string) => post(who, `/data/${DEAL}/move-company`, { ids, companyId });
  const count = () => ql.count(DEAL, SYS);

  /** What naming a company answers while there is nothing to tell apart: by a person of no unit. */
  const answersNow = async (companyId: string) => {
    const doors = async (id: string) => [
      (await post('clerk', `/data/${DEAL}`, { name: 'early', [COLUMN]: id })).status,
      (await post('clerk', `/data/${DEAL}/createMany`, [{ name: 'early', [COLUMN]: id }])).status,
      (await move('clerk', [await create('clerk')], id)).status,
    ];
    return {
      sole: await doors(companyId), unknown: await doors('nrc_nowhere'), offered: await offered('clerk'),
      unnamedReads: await membershipReads({}), namedReads: await membershipReads({ [COLUMN]: companyId }),
    };
  };
  /** How often one create asks who belongs to which unit. */
  const membershipReads = async (body: Record<string, unknown>) => {
    const driver = ql.getDriverForObject('sys_business_unit_member');
    const find = driver.find;
    let reads = 0;
    driver.find = function (this: unknown, of: string, ...rest: unknown[]) {
      if (of === 'sys_business_unit_member') reads += 1;
      return find.call(this, of, ...rest);
    };
    try {
      await post('clerk', `/data/${DEAL}`, { name: 'counted', ...body });
      return reads;
    } finally {
      driver.find = find;
    }
  };

  beforeAll(async () => {
    stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], {
      companies: 'any-number',
      extraPlugins: [new MCPServerPlugin()],
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline, whole, all, narrow, units],
        fallbackPermissionSet: baseline.name,
      }),
    });
    ql = await stack.kernel.getServiceAsync('objectql');

    // The first account to sign up is the deployment's administrator, so it is nobody of the scene.
    await stack.signUp('nrc-first@verify.test');
    for (const who of Object.keys(PEOPLE) as Person[]) {
      const email = `nrc-${who}@verify.test`;
      token[who] = await stack.signUp(email);
      userId[who] = String((await ql.findOne('sys_user', { where: { email }, ...SYS }))?.id ?? '');
      expect(userId[who]).not.toBe('');
    }
    organization = String((await ql.find('sys_organization', { limit: 1, ...SYS }))[0]?.id ?? '');
    if (!organization) {
      organization = 'nrc_org';
      await ql.insert('sys_organization', { id: organization, name: 'Group', slug: 'nrc-group' }, SYS);
    }
    const unit = (id: string, name: string, kind: string, parent?: string) => ql.insert('sys_business_unit', {
      id, name, kind, active: true, organization_id: organization, ...(parent ? { parent_business_unit_id: parent } : {}),
    }, SYS);

    before.none = await answersNow('nrc_nothing_yet');
    await unit(EAST, 'East', 'company');
    before.one = await answersNow(EAST);

    await unit(GROUP, 'Group', 'company');
    await ql.update('sys_business_unit', { id: EAST, parent_business_unit_id: GROUP }, SYS);
    await unit('nrc_finance', 'Finance', 'department', GROUP);
    await unit('nrc_east_sales', 'East sales', 'department', EAST);
    await unit(SOUTH, 'South', 'company', GROUP);
    await unit('nrc_south_sales', 'South sales', 'department', SOUTH);
    for (const [who, id] of Object.entries(PEOPLE)) {
      if (id) await ql.insert('sys_business_unit_member', { user_id: userId[who as Person], business_unit_id: id, is_primary: true }, SYS);
    }
    for (const who of ['both', 'lead'] as const) for (const place of ['nrc_east_sales', 'nrc_south_sales']) {
      await ql.insert('sys_user_position', { user_id: userId[who], position: 'nrc_company_post', business_unit_id: place, organization_id: organization }, SYS);
    }
    await ql.insert('sys_user_permission_set', { user_id: userId.head, permission_set: whole.name }, SYS);
    await ql.insert('sys_user_permission_set', { user_id: userId.admin, permission_set: all.name }, SYS);
  }, 180_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('says nothing new in an organization with no company, or with one', () => {
    // The unit named is not there: refused as any missing reference.
    expect(before.none.sole).toEqual([400, 400, 400]);
    expect(before.none.offered).toEqual({ companyId: null, companies: [] });
    expect(before.one.sole).toEqual([201, 201, 200]);
    expect(before.one.unknown).toEqual([400, 400, 400]);
    expect(before.one.offered).toEqual({ companyId: null, companies: [{ id: EAST, name: 'East' }] });
    // And naming one costs no read of who belongs where.
    expect(before.none.namedReads).toBeLessThanOrEqual(before.none.unnamedReads);
    expect(before.one.namedReads).toBe(before.one.unnamedReads);
  });

  it('offers each person the companies they reach', async () => {
    const ids = async (who: Person) => (await offered(who)).companies.map(({ id }: { id: string }) => id);
    expect({
      zhang: await ids('zhang'), chen: await ids('chen'), both: await ids('both'), boss: await ids('boss'),
      head: await ids('head'), admin: await ids('admin'), clerk: await ids('clerk'),
    }).toEqual({
      zhang: [EAST], chen: [SOUTH], both: [EAST, SOUTH], boss: [EAST, SOUTH], head: [EAST, SOUTH], admin: [EAST, SOUTH], clerk: [],
    });
    const preview = await post('zhang', `/data/${DEAL}/move-company/preview`, { ids: [await create('zhang')] });
    expect(preview.data.companies).toEqual([{ id: EAST, name: 'East' }]);
  });

  it('a create: the own company is stored, another is refused with a sentence that names none', async () => {
    expect(await marked(await create('zhang', { [COLUMN]: EAST }))).toBe(EAST);
    const stood = await count();
    const answers = [];
    // Out of reach, the group itself being no exception for who is of none of it, and not there at all: one answer.
    for (const id of [SOUTH, 'nrc_nowhere', 'nrc_finance']) {
      const { status, answer } = await post('zhang', `/data/${DEAL}`, { name: 'no', [COLUMN]: id });
      expect(status).toBe(403);
      expect(answer.code ?? answer.error?.code).toBe('PERMISSION_DENIED');
      answers.push(JSON.stringify(answer).replaceAll(id, 'ID'));
      expect(said(answer)).toMatch(NOT_CREATED);
      expect(JSON.stringify(answer)).not.toMatch(/South|Finance/);
    }
    expect(new Set(answers.map((text) => text.replace(/"(traceId|requestId|timestamp)":"[^"]*"/g, ''))).size).toBe(1);
    // The group is a unit of the person's own tree, and no company of anybody.
    expect((await post('zhang', `/data/${DEAL}`, { name: 'no', [COLUMN]: GROUP })).status).toBe(400);
    expect(await count()).toBe(stood);
  });

  it.each(['both', 'head', 'admin', 'boss'] as const)('a create: %s names either company', async (who) => {
    for (const id of [EAST, SOUTH]) expect(await marked(await create(who, { [COLUMN]: id }))).toBe(id);
  });

  it('is refused before a uniqueness is judged, so a value taken in South is not told', async () => {
    await ql.insert(DEAL, { name: 'taken', code: 'T-1', [COLUMN]: SOUTH, organization_id: organization, owner_id: userId.chen }, SYS);
    const { status, answer } = await post('zhang', `/data/${DEAL}`, { name: 'no', code: 'T-1', [COLUMN]: SOUTH });
    expect(status).toBe(403);
    expect(JSON.stringify(answer)).not.toMatch(/unique|already|T-1/i);
  });

  it('every other door a create goes through refuses it, and lets the own company pass', async () => {
    const source = await create('zhang');
    const doors: Record<string, (id: string) => Promise<{ status: number; text: string }>> = {
      createMany: (id) => post('zhang', `/data/${DEAL}/createMany`, [{ name: 'many' }, { name: 'many', [COLUMN]: id }]),
      batchCreate: (id) => post('zhang', `/data/${DEAL}/batch`, { operation: 'create', records: [{ data: { name: 'batch', [COLUMN]: id } }], options: { atomic: true } }),
      batchUpsert: (id) => post('zhang', `/data/${DEAL}/batch`, { operation: 'upsert', records: [{ data: { name: 'upsert', [COLUMN]: id } }], options: { atomic: true } }),
      batchUpsertByKey: (id) => post('zhang', `/data/${DEAL}/batch`, {
        operation: 'upsert', matchFields: ['code'], records: [{ data: { name: 'upsert', code: `K-${id}`, [COLUMN]: id } }], options: { atomic: true },
      }),
      crossObjectBatch: (id) => post('zhang', '/batch', { operations: [{ object: DEAL, action: 'create', data: { name: 'cross', [COLUMN]: id } }] }),
      clone: (id) => post('zhang', `/data/${DEAL}/${source}/clone`, { overrides: { name: 'copy', [COLUMN]: id } }),
      action: (id) => post('zhang', `/actions/${DEAL}/nrc_open_in`, { params: { company: id } }),
      mcp: async (id) => {
        const res = await stack.api('/mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token.zhang}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_record', arguments: { objectName: DEAL, data: { name: 'mcp', [COLUMN]: id } } } }),
        });
        const text = await res.text();
        return { status: /"isError":\s*true|PERMISSION_DENIED/.test(text) ? 403 : res.status, text };
      },
    };
    for (const [door, call] of Object.entries(doors)) {
      const stood = await count();
      const refused = await call(SOUTH);
      expect(await count(), `${door} stored nothing: ${refused.text}`).toBe(stood);
      expect(refused.text, door).toMatch(/PERMISSION_DENIED/);
      const passed = await call(EAST);
      expect(passed.status, `${door}: ${passed.text}`).toBeLessThan(300);
      expect(await count(), `${door}: ${passed.text}`).toBeGreaterThan(stood);
    }
    expect(await ql.count(DEAL, { where: { [COLUMN]: SOUTH, owner_id: userId.zhang }, ...SYS })).toBe(0);
  });

  it('an agent that acts for a person names a company only where both reach it', async () => {
    const through = (who: Person, ...permissions: string[]) => async (id: string) => {
      const context = { userId: 'nrc_agent', principalKind: 'agent', tenantId: organization, permissions: [...permissions, units.name], positions: [], onBehalfOf: { userId: userId[who], principalKind: 'human' } };
      return ql.insert(DEAL, { name: 'by an agent', [COLUMN]: id }, { context }).then(() => 'stored', (err: any) => err.code);
    };
    const answers = async (ask: (id: string) => Promise<string>) => [await ask(EAST), await ask(SOUTH)];
    expect(await answers(through('zhang', whole.name)), 'no more than the person').toEqual(['stored', 'PERMISSION_DENIED']);
    expect(await answers(through('both', whole.name))).toEqual(['stored', 'stored']);
    // An agent whose sets say nothing of a scope takes nothing away (ADR-0090 D10).
    expect(await answers(through('head', baseline.name))).toEqual(['stored', 'stored']);
    // One that states `own` leaves the person's own companies, not those of their posts or their scope.
    expect(await answers(through('both', narrow.name)), 'no more than the agent').toEqual(['stored', 'PERMISSION_DENIED']);
    expect(await answers(through('head', narrow.name)), 'no more than the agent').toEqual(['PERMISSION_DENIED', 'PERMISSION_DENIED']);
  });

  it('an ordinary update names no company at any door: the column keeps its value', async () => {
    const id = await create('zhang');
    await send('zhang', 'PATCH', `/data/${DEAL}/${id}`, { name: 'patched', [COLUMN]: SOUTH });
    await post('zhang', `/data/${DEAL}/updateMany`, { records: [{ id, data: { name: 'patched', [COLUMN]: SOUTH } }] });
    await post('zhang', `/data/${DEAL}/batch`, { operation: 'update', records: [{ id, data: { name: 'patched', [COLUMN]: SOUTH } }] });
    await post('zhang', `/data/${DEAL}/batch`, { operation: 'upsert', records: [{ id, data: { name: 'patched', [COLUMN]: SOUTH } }] });
    await post('zhang', '/batch', { operations: [{ object: DEAL, action: 'update', id, data: { name: 'patched', [COLUMN]: SOUTH } }] });
    expect(await stored(id)).toMatchObject({ name: 'patched', [COLUMN]: EAST });
  });

  it('an import by a person of East: the row of South fails, and the dry run says the same', async () => {
    const rows = (tag: string) => [{ name: `${tag} south`, [COLUMN]: 'South' }, { name: `${tag} east`, [COLUMN]: 'East' }, { name: `${tag} none`, [COLUMN]: '' }];
    const run = async (who: Person, tag: string, dryRun: boolean) =>
      (await post(who, `/data/${DEAL}/import`, { format: 'json', rows: rows(tag), dryRun })).data.results
        .map(({ ok, field, code, error }: any) => ({ ok, field, code, error }));
    const dry = await run('zhang', 'zhang', true);
    expect(await ql.count(DEAL, { where: { name: 'zhang east' }, ...SYS })).toBe(0);
    const real = await run('zhang', 'zhang', false);
    expect(real).toEqual(dry);
    expect(real.map(({ ok }: { ok: boolean }) => ok)).toEqual([false, true, true]);
    expect(real[0]).toMatchObject({ field: COLUMN, code: 'PERMISSION_DENIED', error: expect.stringMatching(NOT_CREATED) });
    expect(await ql.count(DEAL, { where: { name: 'zhang south' }, ...SYS })).toBe(0);
    expect((await run('head', 'head', false)).map(({ ok }: { ok: boolean }) => ok)).toEqual([true, true, true]);
  });

  it('a move: the target has to be reached', async () => {
    const id = await create('zhang');
    const { status, answer } = await move('zhang', [id], SOUTH);
    expect(status).toBe(400);
    expect(answer.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { fields: [{ field: 'companyId', code: 'reference_not_found' }] } });
    expect(answer.error.message).toMatch(/you can choose a company you belong to/);
    expect(JSON.stringify(answer)).not.toMatch(/South/);
    // The same words for an id that names nothing.
    expect((await move('zhang', [id], 'nrc_nowhere')).answer.error.message.replace('nrc_nowhere', SOUTH)).toBe(answer.error.message);
    expect(await marked(id)).toBe(EAST);
    // Nor does the preview say which numbers a company out of reach has.
    const preview = await post('zhang', `/data/${DEAL}/move-company/preview`, { ids: [id], companyId: SOUTH });
    expect({ status: preview.status, message: preview.answer.error.message }).toEqual({ status, message: answer.error.message });
  });

  it('a move: a record of South that is shared to somebody of East does not come to East', async () => {
    const id = await deal(SOUTH, 'zhang');
    expect((await send('zhang', 'PATCH', `/data/${DEAL}/${id}`, { name: 'edited' })).status, 'the share lets them change it').toBe(200);
    const { data } = await move('zhang', [id], EAST);
    expect(data).toMatchObject({ updated: 0, failed: 1, failures: [{ id, code: 'PERMISSION_DENIED', message: expect.stringMatching(NOT_MOVED) }] });
    expect(await marked(id)).toBe(SOUTH);
    // One they cannot read answers as one that is not there.
    const unseen = await deal(SOUTH);
    const failure = (of: any) => of.data.failures.map(({ code }: { code: string }) => code);
    expect(failure(await move('zhang', [unseen], EAST))).toEqual(failure(await move('zhang', ['nrc_no_such_deal'], EAST)));
  });

  it.each(['both', 'head', 'admin'] as const)('a move: %s takes a record from South to East and back', async (who) => {
    const id = await deal(SOUTH, 'both');
    for (const to of [EAST, SOUTH]) {
      expect((await move(who, [id], to)).data).toMatchObject({ updated: 1, failed: 0 });
      expect(await marked(id)).toBe(to);
    }
  });

  it('a move: a record without a company goes to a company the person reaches', async () => {
    const id = await deal(null, 'zhang');
    expect((await move('zhang', [id], SOUTH)).status).toBe(400);
    expect((await move('zhang', [id], EAST)).data).toMatchObject({ updated: 1, moved: [{ id, from: null }] });
    expect(await marked(id)).toBe(EAST);
  });

  it('a move: a record marked with the group needs the whole organization, or the top of the group', async () => {
    const top = async () => {
      const id = await deal(SOUTH, 'zhang');
      for (const recipient of ['both', 'boss'] as const) {
        await ql.insert('sys_record_share', {
          object_name: DEAL, record_id: id, recipient_type: 'user', recipient_id: userId[recipient], access_level: 'edit', source: 'manual', organization_id: organization,
        }, SYS);
      }
      // As a record keeps it from before the unit had companies below it.
      await ql.getDriverForObject(DEAL).update(DEAL, id, { [COLUMN]: GROUP });
      expect(await marked(id)).toBe(GROUP);
      return id;
    };
    for (const who of ['zhang', 'both'] as const) {
      const id = await top();
      expect((await move(who, [id], EAST)).data, who).toMatchObject({ updated: 0, failed: 1, failures: [{ code: 'PERMISSION_DENIED' }] });
      expect(await marked(id)).toBe(GROUP);
    }
    for (const who of ['boss', 'head', 'admin'] as const) {
      const id = await top();
      expect((await move(who, [id], EAST)).data, who).toMatchObject({ updated: 1, failed: 0 });
      expect(await marked(id)).toBe(EAST);
    }
  });

  it('what the platform derives is nobody\'s choice, and the form shows it without offering it', async () => {
    const id = await deal(SOUTH, 'zhang');
    expect(await offered('zhang', { deal: id }, LINE)).toEqual({ companyId: SOUTH, companyName: 'South', companies: [{ id: EAST, name: 'East' }] });
    expect(await marked(await create('zhang', { deal: id }, LINE), LINE)).toBe(SOUTH);
    expect((await post('zhang', `/data/${LINE}`, { name: 'no', deal: id, [COLUMN]: SOUTH })).status).toBe(403);
  });

  it('somebody of no company: the record has none, and the form is told not to ask', async () => {
    expect(await offered('clerk')).toEqual({ companyId: null, companies: [] });
    expect(await marked(await create('clerk'))).toBeNull();
    for (const who of ['head', 'admin'] as const) expect(await offered(who)).toMatchObject({ companyId: null, noOwnCompany: true });
    // The top of the group belongs to every company below it, and has to choose. So has
    // who belongs to none and holds posts that cover some.
    expect(await offered('boss')).not.toHaveProperty('noOwnCompany');
    expect(await offered('lead')).toEqual({ companyId: null, companies: [{ id: EAST, name: 'East' }, { id: SOUTH, name: 'South' }] });
  });

  it('offers what a create stores, on every object, and refuses what it does not offer', async () => {
    const differ: string[] = [];
    for (const who of Object.keys(PEOPLE) as Person[]) {
      const own = await create(who);
      const under: Record<string, Record<string, unknown>> = { [DEAL]: {}, [ORDER]: {}, [LINE]: { deal: own }, [STEP]: { deal: own }, [PART]: { step: await create(who, { deal: own }, STEP) } };
      for (const [of, record] of Object.entries(under)) {
        const offers = (await offered(who, record, of)).companies.map(({ id }: { id: string }) => id);
        for (const id of [EAST, SOUTH]) {
          const { status, answer } = await post(who, `/data/${of}`, { name: 'asked', ...record, [COLUMN]: id });
          if (status !== 201) expect(said(answer)).toMatch(NOT_CREATED);
          if ((status === 201) !== offers.includes(id)) differ.push(`${who} ${of} ${id}: ${status}, offered ${offers}`);
        }
      }
    }
    expect(differ).toEqual([]);
  });

  describe('an object whose default visibility lets own company edit', () => {
    /** An order of Chen's the system stores in this company. */
    const order = async (mark: string) => {
      const { id } = await ql.insert(ORDER, { name: 'stored', owner_id: userId.chen, organization_id: organization, [COLUMN]: mark }, SYS);
      expect(await marked(id, ORDER)).toBe(mark);
      return String(id);
    };
    const edits = async (who: Person, id: string) => (await send(who, 'PATCH', `/data/${ORDER}/${id}`, { name: `by ${who}` })).status;
    const moveOrder = (who: Person, id: string, companyId: string) => post(who, `/data/${ORDER}/move-company`, { ids: [id], companyId });

    it('who may edit by that alone does not move the record, with the transfer grant and both companies their own', async () => {
      const id = await order(SOUTH);
      expect(await edits('boss', id)).toBe(200);
      const { data } = await moveOrder('boss', id, EAST);
      expect(data).toMatchObject({ updated: 0, failed: 1, failures: [{ id, code: 'PERMISSION_DENIED', message: expect.stringMatching(/^You do not have permission to move this record/) }] });
      expect(await marked(id, ORDER)).toBe(SOUTH);
      // Nor does somebody of the one company: the other is not theirs to choose.
      const colleague = await order(EAST);
      expect(await edits('zhang', colleague)).toBe(200);
      expect((await moveOrder('zhang', colleague, SOUTH)).status).toBe(400);
      expect(await marked(colleague, ORDER)).toBe(EAST);
    });

    it('the owner moves it, and so does who may edit it by a share or by a record scope', async () => {
      const shared = await order(SOUTH);
      await ql.insert('sys_record_share', {
        object_name: ORDER, record_id: shared, recipient_type: 'user', recipient_id: userId.boss, access_level: 'edit', source: 'manual', organization_id: organization,
      }, SYS);
      for (const [who, id] of [['boss', await create('boss', { [COLUMN]: SOUTH }, ORDER)], ['boss', shared], ['lead', await order(SOUTH)], ['head', await order(SOUTH)]] as const) {
        expect((await moveOrder(who, id, EAST)).data, who).toMatchObject({ updated: 1, failed: 0 });
        expect(await marked(id, ORDER)).toBe(EAST);
      }
    });

    it('a create names the companies the person belongs to, and the people of the one it names edit the record', async () => {
      expect(await marked(await create('zhang', { [COLUMN]: EAST }, ORDER), ORDER)).toBe(EAST);
      const { status, answer } = await post('zhang', `/data/${ORDER}`, { name: 'no', [COLUMN]: SOUTH });
      expect(status).toBe(403);
      expect(said(answer)).toMatch(NOT_CREATED);
      const id = await create('boss', { [COLUMN]: SOUTH }, ORDER);
      expect(await edits('chen', id)).toBe(200);
      expect(await edits('zhang', id)).toBe(404);
    });
  });

  describe('details that follow their master', () => {
    /** A deal of South with two steps and a part under the first, all of South. */
    const withSteps = async (editor: Person) => {
      const id = await deal(SOUTH, editor);
      const under = async (of: string, body: Record<string, unknown>) => {
        const made = await ql.insert(of, { name: 'under', organization_id: organization, ...body }, SYS);
        expect(await marked(made.id, of)).toBe(SOUTH);
        return String(made.id);
      };
      const steps = [await under(STEP, { deal: id }), await under(STEP, { deal: id })];
      return { id, steps, part: await under(PART, { step: steps[0] }) };
    };
    const preview = async (who: Person, body: Record<string, unknown>) => (await post(who, `/data/${DEAL}/move-company/preview`, body)).data;

    it.each([['`company`', 'both'], ['`company`, of no company', 'lead'], ['`org`', 'head']] as const)(
      'the write scope %s on the master alone moves master and details together, as the preview says', async (_scope, who) => {
        const { id, steps, part } = await withSteps('both');
        for (const body of [{ ids: [id] }, { ids: [id], companyId: EAST }]) {
          const answer = await preview(who, body);
          expect(answer).not.toHaveProperty('unreached');
          const [detail, ...more] = answer.details;
          expect(more).toEqual([]);
          expect(detail).toMatchObject({ object: STEP, byCompany: [{ companyId: SOUTH, count: 2 }], below: [{ object: PART }] });
          expect(detail).not.toHaveProperty('unreached');
        }
        const { data } = await post(who, `/data/${DEAL}/move-company`, { ids: [id], companyId: EAST, details: [STEP] });
        expect(data).toMatchObject({ updated: 1, failed: 0, details: [{ object: STEP, updated: 2, failed: 0 }, { object: PART, updated: 1, failed: 0 }] });
        expect([await marked(id), await marked(steps[0]!, STEP), await marked(steps[1]!, STEP), await marked(part, PART)]).toEqual([EAST, EAST, EAST, EAST]);
        // And names a company on a new one.
        const step = await create(who, { deal: id, [COLUMN]: SOUTH }, STEP);
        expect(await marked(step, STEP)).toBe(SOUTH);
        expect(await marked(await create(who, { step, [COLUMN]: EAST }, PART), PART)).toBe(EAST);
      });

    it('without that scope the preview counts them among what stays, as the move answers, and names no company', async () => {
      const { id, steps } = await withSteps('zhang');
      const answer = await preview('zhang', { ids: [id], companyId: EAST });
      const { data } = await post('zhang', `/data/${DEAL}/move-company`, { ids: [id], companyId: EAST, details: [STEP] });
      expect(answer.unreached).toEqual({ ids: [id], message: data.failures[0].message });
      expect(answer.unreached.message).toMatch(NOT_MOVED);
      expect(answer.details).toMatchObject([{ object: STEP, unreached: { count: 2, message: answer.unreached.message } }]);
      expect(JSON.stringify(answer)).not.toMatch(/"South"/);
      expect(data).toMatchObject({ updated: 0, failed: 1 });
      expect(await marked(steps[0]!, STEP)).toBe(SOUTH);
      expect((await post('zhang', `/data/${STEP}`, { name: 'no', deal: id, [COLUMN]: SOUTH })).status).toBe(403);
      expect((await post('zhang', `/data/${STEP}`, { name: 'yes', deal: id, [COLUMN]: EAST })).status).toBe(201);
    });
  });
});
