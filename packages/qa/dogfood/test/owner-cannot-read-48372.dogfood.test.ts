// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#48372] A write that names an owner who may not read the object is refused
// with the field code `reference_owner_cannot_read`, at every door a caller
// names an owner through: Change Owner (one record and a list), an edit, a
// create, a batch, and an import with its dry run. Real boot: the real
// SecurityPlugin resolves the named person's permission sets, one of them
// saved in the environment rather than shipped by the app.
//
// What must stay possible is pinned beside it: an owner whose right comes from
// the environment's own set, naming oneself, an owner the record already has,
// an owner a hook put in, a system write, and a flow with system rights.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { defineFlow } from '@objectstack/spec/automation';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { ensurePair } from './customization-pair.js';

const SYS = { isSystem: true } as const;
const OBJECT = 'onr_deal';
const DOOR = `/data/${OBJECT}`;
const OWN_SET = 'onr_environment_reader';
const CODE = 'reference_owner_cannot_read';
/** The refusal's own words, for the doors whose per-row report carries a sentence and no field code. */
const CANNOT_VIEW = 'may not view this kind of record';
/** A title the hook answers by putting the blind person in as owner. */
const DERIVED = 'owner derived by a hook';
/** A title the system flow answers by handing the record to the blind person. */
const ROUTED = 'routed by a system flow';

const Deal = ObjectSchema.create({
  name: OBJECT,
  sharingModel: 'public_read_write',
  label: 'Deal',
  pluralLabel: 'Deals',
  fields: { name: Field.text({ label: 'Name', required: true }), stage: Field.text({ label: 'Stage' }) },
});

const BLIND = 'onr-blind@verify.test';
const routing = defineFlow({
  name: 'onr_routing', label: 'Routing', description: 'Hands a record over with system rights.',
  type: 'autolaunched', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'On Create', config: { objectName: OBJECT, triggerType: 'record-after-create', condition: `record.name == '${ROUTED}'` } },
    { id: 'person', type: 'get_record', label: 'Find the person', config: { objectName: 'sys_user', filter: { email: BLIND }, outputVariable: 'person' } },
    { id: 'hand', type: 'update_record', label: 'Hand over', config: {
      objectName: OBJECT, filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { owner_id: { dialect: 'cel', source: 'person.id' } },
    } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'person' }, { id: 'e2', source: 'person', target: 'hand' }, { id: 'e3', source: 'hand', target: 'end' }],
} as never);

const app = defineStack({
  manifest: {
    id: 'com.dogfood.owner-cannot-read', namespace: 'onr', version: '0.0.0', type: 'app',
    name: 'Owner Cannot Read Fixture', description: 'A deal some members have no right to read.',
  },
  requires: ['automation', 'triggers'],
  objects: [Deal],
  flows: [routing],
});

const rights = { allowRead: true, allowCreate: true, allowEdit: true, allowTransfer: true };
const nothing = PermissionSetSchema.parse({ name: 'onr_nothing', label: 'No right on a deal', objects: {} });
const seller = PermissionSetSchema.parse({ name: 'onr_seller', label: 'Seller', objects: { [OBJECT]: rights } });
/** Writes deals, and may not hand one to somebody else. */
const clerk = PermissionSetSchema.parse({ name: 'onr_clerk', label: 'Clerk', objects: { [OBJECT]: { ...rights, allowTransfer: false } } });
const filer = PermissionSetSchema.parse({ name: 'onr_filer', label: 'Creates without reading', objects: { [OBJECT]: { allowCreate: true } } });

type Who = 'clerk' | 'seller' | 'colleague' | 'reader' | 'blind' | 'filer' | 'leaver';

describe('[#48372] an owner who may not read the object is refused', () => {
  let stack: VerifyStack;
  let ql: any;
  const token = {} as Record<Who, string>;
  const id = {} as Record<Who, string>;

  const call = async (who: Who, method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token[who], method, path, body);
    return { status: res.status, body: (await res.json()) as any };
  };
  const stored = async (recordId: string) => ql.findOne(OBJECT, { where: { id: recordId }, context: SYS });
  const named = async (name: string) => ql.find(OBJECT, { where: { name }, context: SYS });
  const deal = async (name: string, owner: Who = 'seller') =>
    String((await ql.insert(OBJECT, { name, owner_id: id[owner] }, { context: SYS })).id);
  const codes = (body: any) => (body.fields ?? []).map((f: any) => [f.field, f.code]);
  const expectRefused = (answer: { status: number; body: any }) => {
    expect(answer.status, JSON.stringify(answer.body)).toBe(400);
    expect(codes(answer.body), JSON.stringify(answer.body)).toEqual([['owner_id', CODE]]);
  };

  beforeAll(async () => {
    stack = await bootStack(app as never, {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, nothing, seller, clerk, filer],
        fallbackPermissionSet: nothing.name,
      }),
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    const admin = await stack.signIn();
    for (const who of ['clerk', 'seller', 'colleague', 'reader', 'blind', 'filer', 'leaver'] as const) {
      const email = `onr-${who}@verify.test`;
      token[who] = await stack.signUp(email);
      id[who] = String((await ql.findOne('sys_user', { where: { email }, context: SYS })).id);
    }
    // A new item is saved into a writable package (ADR-0070 D1): the app's `.custom` pair.
    const pkg = await ensurePair(stack, admin, 'com.dogfood.owner-cannot-read');
    const saved = await stack.apiAs(admin, 'PUT', `/meta/permission/${OWN_SET}?package=${pkg}`, {
      name: OWN_SET, label: 'Saved in the environment', objects: { [OBJECT]: { allowRead: true } },
    });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const grant = (who: Who, set: string) => ql.insert('sys_user_permission_set', { user_id: id[who], permission_set: set }, { context: SYS });
    await grant('clerk', clerk.name);
    await grant('seller', seller.name);
    await grant('colleague', seller.name);
    await grant('leaver', seller.name);
    await grant('filer', filer.name);
    await grant('reader', OWN_SET);
    ql.registerHook('beforeInsert', async (ctx: any) => {
      if (ctx.input?.data?.name === DERIVED) ctx.input.data.owner_id = id.blind;
    }, { object: OBJECT });
    ql.registerHook('beforeUpdate', async (ctx: any) => {
      if (ctx.input?.data?.stage === DERIVED) ctx.input.data.owner_id = id.blind;
    }, { object: OBJECT });
  }, 180_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('ARMED: the blind person is answered 403 on the object, the environment-set reader 200', async () => {
    expect((await call('blind', 'GET', DOOR)).status).toBe(403);
    expect((await call('reader', 'GET', DOOR)).status).toBe(200);
  });

  it('Change Owner, one record: refused, and the record stays; a reader by the environment\'s own set receives it', async () => {
    const one = await deal('change one');
    const refused = await call('seller', 'POST', `${DOOR}/${one}/change-owner`, { ownerId: id.blind });
    expect(refused.status, JSON.stringify(refused.body)).toBe(400);
    expect(refused.body.error).toMatchObject({ code: 'VALIDATION_FAILED', message: expect.stringContaining(CANNOT_VIEW) });
    expect((await stored(one)).owner_id).toBe(id.seller);
    expect((await call('seller', 'POST', `${DOOR}/${one}/change-owner`, { ownerId: id.reader })).status).toBe(200);
    expect((await stored(one)).owner_id).toBe(id.reader);
  });

  it('Change Owner, a list: every row is reported with the reason and none moves', async () => {
    const ids = [await deal('change list 1'), await deal('change list 2')];
    const answer = await call('seller', 'POST', `${DOOR}/change-owner`, { ids, ownerId: id.blind });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body.data).toMatchObject({ updated: 0, failed: 2 });
    for (const failure of answer.body.data.failures) expect(JSON.stringify(failure)).toContain(CANNOT_VIEW);
    for (const row of ids) expect((await stored(row)).owner_id).toBe(id.seller);
  });

  it('an edit and a create over the API: refused; a colleague who reads is stored', async () => {
    const one = await deal('edit one');
    expectRefused(await call('seller', 'PATCH', `${DOOR}/${one}`, { owner_id: id.blind }));
    expect((await stored(one)).owner_id).toBe(id.seller);
    expect((await call('seller', 'PATCH', `${DOOR}/${one}`, { owner_id: id.colleague })).status).toBe(200);

    expectRefused(await call('seller', 'POST', DOOR, { name: 'create for blind', owner_id: id.blind }));
    expect(await named('create for blind')).toEqual([]);
    expect((await call('seller', 'POST', DOOR, { name: 'create for reader', owner_id: id.reader })).status).toBeLessThan(300);
    expect((await named('create for reader'))[0].owner_id).toBe(id.reader);
  });

  it('a batch of creates: the row is refused with the reason', async () => {
    const answer = await call('seller', 'POST', `${DOOR}/batch`, {
      operation: 'create', records: [{ data: { name: 'batch blind', owner_id: id.blind } }, { data: { name: 'batch own', owner_id: id.seller } }],
      options: { atomic: false, continueOnError: true },
    });
    expect(answer.body.results[0].errors[0]).toMatchObject({ code: 'VALIDATION_FAILED', httpStatus: 400, message: expect.stringContaining(CANNOT_VIEW) });
    expect(await named('batch blind')).toEqual([]);
    expect(await named('batch own')).toHaveLength(1);
  });

  it('an import: only the rows naming such an owner fail, and the dry run answers the same', async () => {
    const rows = [
      { name: 'import 1', owner_id: BLIND }, { name: 'import 2', owner_id: 'onr-reader@verify.test' },
      { name: 'import 3', owner_id: BLIND }, { name: 'import 4', owner_id: 'onr-seller@verify.test' },
    ];
    for (const dryRun of [true, false]) {
      const answer = await call('seller', 'POST', `${DOOR}/import`, { format: 'json', rows, dryRun });
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      expect(answer.body.results.map((r: any) => [r.ok, r.code]), `dryRun ${dryRun}`).toEqual([[false, CODE], [true, undefined], [false, CODE], [true, undefined]]);
    }
    expect(await named('import 1')).toEqual([]);
    expect((await named('import 2'))[0].owner_id).toBe(id.reader);
  });

  it.each([
    ['create', {}], ['update', { writeMode: 'update', matchFields: ['name'] }],
  ] as const)('a preview of a %s asks the question only where the write itself would get to it', async (verb, options) => {
    const name = `previewed ${verb}`;
    await deal(name, 'clerk');
    const preview = async (who: Who, owner: Who) => {
      const answer = await call(who, 'POST', `${DOOR}/import`, { format: 'json', dryRun: true, rows: [{ name, owner_id: id[owner] }], ...options });
      const { ok, code, error } = answer.body.results[0];
      return { ok, code, error };
    };
    // The write of a member without the transfer grant is refused before the question, whoever is named.
    expect(await preview('clerk', 'blind')).toEqual(await preview('clerk', 'reader'));
    expect((await preview('seller', 'blind')).code, 'CONTROL: with the grant it is asked').toBe(CODE);
    for (const owner of ['blind', 'reader'] as const) {
      expect((await call('clerk', 'POST', DOOR, { name: 'clerk hands over', owner_id: id[owner] })).status).toBe(403);
    }
  });

  it('an import asks for one person once, however many rows name them', async () => {
    const find = ql.find;
    let grantReads = 0;
    ql.find = function (object: string, ...rest: unknown[]) {
      if (object === 'sys_user_permission_set') grantReads += 1;
      return find.call(this, object, ...rest);
    };
    const run = async (size: number) => {
      grantReads = 0;
      const rows = Array.from({ length: size }, (_, i) => ({ name: `once ${size}-${i}`, owner_id: id.colleague }));
      const answer = await call('seller', 'POST', `${DOOR}/import`, { format: 'json', rows });
      expect(answer.body.results.every((r: any) => r.ok), JSON.stringify(answer.body).slice(0, 500)).toBe(true);
      return grantReads;
    };
    try {
      const small = await run(2);
      expect(small).toBeGreaterThan(0);
      expect(await run(20)).toBe(small);
    } finally { delete ql.find; }
  });

  it('an owner the record already has stays editable after they lost the right', async () => {
    const one = await deal('leaver keeps this', 'leaver');
    await ql.delete('sys_user_permission_set', { where: { user_id: id.leaver }, multi: true, context: SYS });
    expect((await call('leaver', 'GET', DOOR)).status, 'ARMED: the right is gone').toBe(403);
    const edit = await call('seller', 'PATCH', `${DOOR}/${one}`, { stage: 'won', owner_id: id.leaver });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    expect(await stored(one)).toMatchObject({ owner_id: id.leaver, stage: 'won' });
    // Handing them another record is a new assignment.
    const other = await deal('not for the leaver');
    expectRefused(await call('seller', 'PATCH', `${DOOR}/${other}`, { owner_id: id.leaver }));
  });

  it('naming oneself is no hand-over: a member who creates without reading may send their own id', async () => {
    const answer = await call('filer', 'POST', DOOR, { name: 'filed', owner_id: id.filer });
    expect(answer.status, JSON.stringify(answer.body)).toBeLessThan(300);
    expect((await named('filed'))[0].owner_id).toBe(id.filer);
  });

  it('an owner a hook put in, a system write and a system flow are not judged', async () => {
    const derived = await call('seller', 'POST', DOOR, { name: DERIVED, owner_id: id.seller });
    expect(derived.status, JSON.stringify(derived.body)).toBeLessThan(300);
    expect((await named(DERIVED))[0].owner_id).toBe(id.blind);
    const edited = await deal('derived on an edit');
    expect((await call('seller', 'PATCH', `${DOOR}/${edited}`, { stage: DERIVED })).status).toBe(200);
    expect((await stored(edited)).owner_id).toBe(id.blind);

    expect((await stored(await deal('system write', 'blind'))).owner_id).toBe(id.blind);

    const routed = await call('seller', 'POST', DOOR, { name: ROUTED });
    expect(routed.status, JSON.stringify(routed.body)).toBeLessThan(300);
    await expect.poll(async () => (await named(ROUTED))[0].owner_id, { timeout: 10_000 }).toBe(id.blind);
  });
});
