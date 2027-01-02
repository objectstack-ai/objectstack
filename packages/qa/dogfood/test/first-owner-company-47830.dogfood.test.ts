// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47830, ADR-0117] A record that waits in a queue has no owner and so no
// company. Whoever gets it first brings the company of theirs, through every
// door that can give a record an owner, on a real boot with signed-in people.
//
// ── The scene ───────────────────────────────────────────────────────────────
//
// One organization with two groups:
//
//   Apex (group) ─┬─ East (company):  rep, mate, and the manager `east`
//                 └─ South (company): seller, and the manager `south`
//   Delta (group) ── North (company)
//
// `apex` and `delta` hold the manager's post at the top of their group. `desk`
// belongs to no unit and may change every record and its owner. The manager's post
// reads and changes the records of its company, but for `foc_ruled`, where only the
// sharing rule opens them.
//
//   foc_lead   private, a number unique in a company;
//   foc_open   its default is "own company, read and write";
//   foc_ruled  private, with a rule that shares each record with the managers of
//              its own company (`withinRecordCompany`);
//   foc_quote  private, made from a lead (`owningCompany.inheritFrom`);
//   foc_offer  a detail of `foc_client`, which everybody reads, kept to its own
//              company (`withinRecordCompany`);
//   foc_note   a detail of `foc_lead` that follows it;
//   foc_price  the same, kept to its own company;
//   foc_case   private; each new one asks for an approval of the managers and of
//              the position `foc_signer`, which `mate` holds in East, `seller` in
//              South, and nobody at the top of a group when the step opens.
//
// The rule itself, both kinds of driver and the cost: `first-owner-company.test.ts`
// in `@objectstack/objectql`.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backfillOwningCompanies } from '@objectstack/objectql';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { bootStack, type VerifyStack } from '@objectstack/verify';

type Row = Record<string, any>;
const SYS = { context: { isSystem: true } } as const;
const LEAD = 'foc_lead';
const OPEN = 'foc_open';
const RULED = 'foc_ruled';
const QUOTE = 'foc_quote';
const CASE = 'foc_case';
const CLIENT = 'foc_client';
const OFFER = 'foc_offer';
const NOTE = 'foc_note';
const PRICE = 'foc_price';
const SIGNER = 'foc_signer';
const OBJECTS = [LEAD, OPEN, RULED] as const;
const MANAGER = 'foc_manager';
const QUEUE = 'foc_intake';

const objectOf = (name: string, sharingModel: string) => ObjectSchema.create({
  name, label: name, sharingModel: sharingModel as never,
  fields: { name: Field.text({ label: 'Name', required: true }), batch: Field.text({ label: 'Batch' }), number: Field.text({ label: 'Number', unique: 'company' }) },
});
const quote = ObjectSchema.create({
  name: QUOTE, label: QUOTE, sharingModel: 'private', owningCompany: { inheritFrom: ['lead'] },
  fields: { name: Field.text({ label: 'Name', required: true }), lead: Field.lookup(LEAD, { label: 'Lead' }) },
});
const offer = ObjectSchema.create({
  name: OFFER, label: OFFER, sharingModel: 'controlled_by_parent', sharing: { controlledByParent: { withinRecordCompany: true } },
  owningCompany: { inheritFrom: ['lead'] },
  fields: {
    name: Field.text({ label: 'Name', required: true }), lead: Field.lookup(LEAD, { label: 'Lead' }),
    client: Field.masterDetail(CLIENT, { label: 'Client', required: true }),
  },
});
const detailOf = (name: string, sharing?: Row) => ObjectSchema.create({
  name, label: name, sharingModel: 'controlled_by_parent', ...(sharing && { sharing: sharing as never }),
  fields: { name: Field.text({ label: 'Name', required: true }), lead: Field.masterDetail(LEAD, { label: 'Lead', required: true }) },
});
const setOf = (name: string, bits: Row, objects: readonly string[] = [...OBJECTS, QUOTE, CASE, CLIENT, OFFER, NOTE, PRICE]) => PermissionSetSchema.parse({
  name, label: name, objects: Object.fromEntries(objects.map((object) => [object, bits])),
});
const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const baseline = setOf('foc_baseline', CRUD);
const managing = setOf('foc_managing', { ...CRUD, readScope: 'company', writeScope: 'company' }, [LEAD, OPEN, QUOTE]);
const giving = setOf('foc_giving', { ...CRUD, allowTransfer: true, modifyAllRecords: true });

const flow = {
  name: 'foc_route', label: 'Route', type: 'screen', status: 'active', runAs: 'system',
  variables: [{ name: 'batch', type: 'text', isInput: true }, { name: 'owner', type: 'text', isInput: true }],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'route', type: 'update_record', label: 'Route', config: {
      objectName: LEAD, multi: true, filter: { batch: { dialect: 'cel', source: 'batch' } }, fields: { owner_id: { dialect: 'cel', source: 'owner' } } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'a', source: 'start', target: 'route' }, { id: 'b', source: 'route', target: 'end' }],
};

const approval = {
  name: 'foc_case_approval', label: 'Case approval', type: 'autolaunched', status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'On create', config: { objectName: CASE, triggerType: 'record-after-create' } },
    { id: 'ask', type: 'approval', label: 'Ask', config: {
      approvers: [{ type: 'position', value: MANAGER }, { type: 'position', value: SIGNER }], behavior: 'first_response', lockRecord: false } },
    { id: 'yes', type: 'end', label: 'Yes' }, { id: 'no', type: 'end', label: 'No' },
  ],
  edges: [
    { id: 'a', source: 'start', target: 'ask' },
    { id: 'b', source: 'ask', target: 'yes', label: 'approve' }, { id: 'c', source: 'ask', target: 'no', label: 'reject' },
  ],
};

const app = defineStack({
  manifest: { id: 'com.dogfood.first-owner-company', namespace: 'foc', version: '0.0.0', type: 'app', name: 'First owner company' },
  requires: ['automation', 'triggers'],
  objects: [objectOf(LEAD, 'private'), objectOf(OPEN, 'company_read_write'), objectOf(RULED, 'private'), quote, objectOf(CASE, 'private'), objectOf(CLIENT, 'public_read_write'), offer,
    detailOf(NOTE), detailOf(PRICE, { controlledByParent: { withinRecordCompany: true } })],
  permissions: [managing],
  positions: [{ name: MANAGER, label: 'Manager', permissionSets: [managing.name] }, { name: 'foc_told', label: 'Told', permissionSets: [] }, { name: SIGNER, label: 'Signer', permissionSets: [] }],
  sharingRules: [{
    name: 'foc_within', label: 'Within', type: 'criteria', object: RULED, condition: "record.name != ''", accessLevel: 'read',
    sharedWith: { type: 'position', value: 'foc_told', withinRecordCompany: true },
  }],
  flows: [flow, approval],
} as never);

/** The unit each person belongs to, and the unit their post is at. */
const PEOPLE: Record<string, { unit?: string; post?: string }> = {
  rep: { unit: 'foc_east' }, mate: { unit: 'foc_east' }, seller: { unit: 'foc_south' },
  east: { unit: 'foc_east', post: 'foc_east' }, south: { unit: 'foc_south', post: 'foc_south' },
  apex: { unit: 'foc_apex', post: 'foc_apex' }, delta: { unit: 'foc_delta', post: 'foc_delta' },
  desk: {}, clerk: {},
};
const NAMES = Object.keys(PEOPLE);

describe('[#47830] the first owner of a record brings its company', () => {
  let stack: VerifyStack;
  let ql: any;
  let organization: string;
  const token: Row = {};
  const id: Record<string, string> = {};

  const call = async (person: string, method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token[person], method, path, body);
    const text = await res.text();
    let json: any;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, text, code: json?.error?.code ?? json?.code, json: json?.data ?? json };
  };
  const ok = async (person: string, method: string, path: string, body?: unknown) => {
    const answer = await call(person, method, path, body);
    expect(answer.status, answer.text).toBeLessThan(300);
    return answer.json;
  };
  let made = 0;
  /** A record waiting in the queue, as a web form leaves it. */
  const waiting = async (object: string = LEAD, more: Row = {}) =>
    String((await ql.insert(object, { name: `web ${++made}`, queue: QUEUE, organization_id: organization, ...more }, SYS)).id);
  const signs = (person: string, unit: string) => ql.insert(
    'sys_user_position', { user_id: id[person], position: SIGNER, business_unit_id: unit, organization_id: organization }, SYS);
  const stored = async (recordId: string, object: string = LEAD) => {
    const row = await ql.findOne(object, { where: { id: recordId }, ...SYS });
    return [NAMES.find((name) => id[name] === row.owner_id) ?? null, row.owning_company_id ?? null];
  };
  const whoReads = async (object: string, recordId: string) => {
    const who: string[] = [];
    for (const person of NAMES) if (person !== 'desk' && (await call(person, 'GET', `/data/${object}/${recordId}`)).status === 200) who.push(person);
    return who;
  };
  const take = (person: string, recordId: string, object: string = LEAD) => call(person, 'PATCH', `/data/${object}/${recordId}`, { owner_id: id[person] });

  beforeAll(async () => {
    stack = await bootStack(app as never, {
      companies: 'any-number', extraPlugins: [new AuditPlugin(), new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin()],
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, baseline, giving], fallbackPermissionSet: baseline.name }),
    });
    await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
    organization = String((await ql.find('sys_organization', { limit: 1, ...SYS }))[0].id);
    const own = { organization_id: organization };
    for (const [unit, parent] of [
      ['foc_apex', null], ['foc_east', 'foc_apex'], ['foc_south', 'foc_apex'], ['foc_delta', null], ['foc_north', 'foc_delta'],
    ] as const) {
      await ql.insert('sys_business_unit', { id: unit, name: unit, kind: parent ? 'company' : 'division', parent_business_unit_id: parent, active: true, ...own }, SYS);
    }
    await ql.insert('sys_queue', { name: QUEUE, label: 'Intake', ...own }, SYS);
    for (const person of NAMES) {
      const email = `foc-${person}@verify.test`;
      token[person] = await stack.signUp(email);
      id[person] = String((await ql.findOne('sys_user', { where: { email }, ...SYS })).id);
      const { unit, post } = PEOPLE[person]!;
      if (unit) await ql.insert('sys_business_unit_member', { user_id: id[person], business_unit_id: unit, is_primary: true, ...own }, SYS);
      if (post) for (const position of [MANAGER, 'foc_told']) await ql.insert('sys_user_position', { user_id: id[person], position, business_unit_id: post, ...own }, SYS);
    }
    for (const person of ['rep', 'seller']) {
      await ql.insert('sys_queue_member', { queue: QUEUE, recipient_type: 'user', recipient_id: id[person], ...own }, SYS);
    }
    await signs('mate', 'foc_east');
    await signs('seller', 'foc_south');
    await ql.insert('sys_user_permission_set', { user_id: id.desk, permission_set: giving.name, ...own }, SYS);
  }, 240_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('every door that gives a waiting record an owner writes that owner\'s company', async () => {
    const owner_id = id.rep;
    const doors: Record<string, (recordId: string) => Promise<unknown>> = {
      edit: (r) => ok('desk', 'PATCH', `/data/${LEAD}/${r}`, { owner_id }),
      changeOwner: (r) => ok('desk', 'POST', `/data/${LEAD}/${r}/change-owner`, { ownerId: owner_id }),
      changeOwners: (r) => ok('desk', 'POST', `/data/${LEAD}/change-owner`, { ids: [r], ownerId: owner_id }),
      updateMany: (r) => ok('desk', 'POST', `/data/${LEAD}/updateMany`, { records: [{ id: r, data: { owner_id } }] }),
      batch: (r) => ok('desk', 'POST', `/data/${LEAD}/batch`, { operation: 'update', records: [{ id: r, data: { owner_id } }], options: {} }),
      import: (r) => ok('desk', 'POST', `/data/${LEAD}/import`, { format: 'json', writeMode: 'update', matchFields: ['id'], rows: [{ id: r, owner_id }] }),
      upsert: (r) => ok('desk', 'POST', `/data/${LEAD}/import`, { format: 'json', writeMode: 'upsert', matchFields: ['id'], rows: [{ id: r, name: 'again', owner_id }] }),
    };
    const answers: Row = { take: [] };
    const taken = await waiting();
    expect(await stored(taken)).toEqual([null, null]);
    await ok('rep', 'PATCH', `/data/${LEAD}/${taken}`, { owner_id });
    answers.take = await stored(taken);
    for (const [door, write] of Object.entries(doors)) {
      const recordId = await waiting();
      await write(recordId);
      answers[door] = await stored(recordId);
    }
    expect(answers).toEqual(Object.fromEntries(['take', ...Object.keys(doors)].map((door) => [door, ['rep', 'foc_east']])));
  }, 120_000);

  it('a flow that gives many at once fills the empty ones and leaves the others; each says so in its history', async () => {
    const [empty, southern] = [await waiting(LEAD, { batch: 'b1' }), await waiting(LEAD, { batch: 'b1', owning_company_id: 'foc_south' })];
    await ok('desk', 'POST', `/automation/${flow.name}/trigger`, { params: { batch: 'b1', owner: id.rep } });
    expect([await stored(empty), await stored(southern)]).toEqual([['rep', 'foc_east'], ['rep', 'foc_south']]);
    const changeOf = async (recordId: string) => {
      const [entry] = await ql.find('sys_activity', { where: { object_name: LEAD, record_id: recordId, type: 'updated' }, ...SYS });
      const said = typeof entry.metadata === 'string' ? JSON.parse(entry.metadata) : entry.metadata;
      return [said.old.owning_company_id ?? null, said.new.owning_company_id ?? null];
    };
    expect(await changeOf(empty)).toEqual([null, 'foc_east']);
    expect(await changeOf(southern)).toEqual([null, null]);
  }, 60_000);

  it('of two who take it at once one gets it, with their own company', async () => {
    const recordId = await waiting();
    const answers = await Promise.all([take('rep', recordId), take('seller', recordId)]);
    expect(answers.filter(({ status }) => status < 300)).toHaveLength(1);
    expect([['rep', 'foc_east'], ['seller', 'foc_south']]).toContainEqual(await stored(recordId));
  }, 60_000);

  it('who takes one cannot choose the company: an ordinary edit drops it, and a move still needs the right to move', async () => {
    const recordId = await waiting();
    await ok('rep', 'PATCH', `/data/${LEAD}/${recordId}`, { owner_id: id.rep, owning_company_id: 'foc_south' });
    expect(await stored(recordId)).toEqual(['rep', 'foc_east']);
    expect((await call('rep', 'POST', `/data/${LEAD}/move-company`, { ids: [recordId], companyId: 'foc_south' })).status).toBe(400);
    expect(await stored(recordId)).toEqual(['rep', 'foc_east']);
  }, 60_000);

  it('released and taken by another company, it stays with the first', async () => {
    const recordId = await waiting();
    await take('rep', recordId);
    await ok('rep', 'PATCH', `/data/${LEAD}/${recordId}`, { owner_id: null });
    expect(await stored(recordId)).toEqual([null, 'foc_east']);
    await take('seller', recordId);
    expect(await stored(recordId)).toEqual(['seller', 'foc_east']);
    expect(await whoReads(LEAD, recordId)).toEqual(['seller', 'east', 'apex']);
  }, 60_000);

  it('a number the company already has refuses the take and leaves the record waiting', async () => {
    await ql.insert(LEAD, { name: 'first', number: 'N-1', owner_id: id.rep, organization_id: organization }, SYS);
    const recordId = await waiting(LEAD, { number: 'N-1' });
    expect(await take('rep', recordId)).toMatchObject({ status: 409, code: 'UNIQUE_VIOLATION' });
    expect(await stored(recordId)).toEqual([null, null]);
    expect((await take('seller', recordId)).status).toBe(200);
    expect(await stored(recordId)).toEqual(['seller', 'foc_south']);
  }, 60_000);

  it('who reads it: its company and the top of that group gain, the top of another group loses, a sister company never had it', async () => {
    const before: Row = {};
    const after: Row = {};
    for (const object of OBJECTS) {
      const recordId = await waiting(object, { queue: null });
      before[object] = await whoReads(object, recordId);
      await ok('desk', 'PATCH', `/data/${object}/${recordId}`, { owner_id: id.rep });
      expect(await stored(recordId, object)).toEqual(['rep', 'foc_east']);
      after[object] = await whoReads(object, recordId);
    }
    expect(before).toEqual({ [LEAD]: ['apex', 'delta'], [OPEN]: ['apex', 'delta'], [RULED]: ['apex', 'delta'] });
    expect(after).toEqual({ [LEAD]: ['rep', 'east', 'apex'], [OPEN]: ['rep', 'mate', 'east', 'apex'], [RULED]: ['rep', 'east', 'apex'] });
  }, 120_000);

  it('made from a record of another company, it belongs to that one, and the manager of who took it gains nothing', async () => {
    const lead = await waiting(LEAD, { owning_company_id: 'foc_south' });
    const recordId = await waiting(QUOTE, { queue: null });
    await ql.update(QUOTE, { id: recordId, lead }, SYS);
    expect(await stored(recordId, QUOTE)).toEqual([null, null]);
    await ok('desk', 'PATCH', `/data/${QUOTE}/${recordId}`, { owner_id: id.rep });
    expect(await stored(recordId, QUOTE)).toEqual(['rep', 'foc_south']);
    expect(await whoReads(QUOTE, recordId)).toEqual(['rep', 'south', 'apex']);
  }, 60_000);

  it('a detail kept to its company is read by that company once it has its first owner, and by the top of another group no more', async () => {
    // The client is North's; the offer names no lead, so its owner answers and not its master.
    const client = await waiting(CLIENT, { queue: null, owning_company_id: 'foc_north' });
    const recordId = await waiting(OFFER, { queue: null, client });
    await ql.update(OFFER, { id: recordId, owner_id: null }, SYS);
    expect(await stored(recordId, OFFER)).toEqual([null, null]);
    expect(await whoReads(OFFER, recordId)).toEqual(['apex', 'delta']);
    await ok('desk', 'PATCH', `/data/${OFFER}/${recordId}`, { owner_id: id.rep });
    expect(await stored(recordId, OFFER)).toEqual(['rep', 'foc_east']);
    expect(await whoReads(OFFER, recordId)).toEqual(['rep', 'mate', 'east', 'apex']);
    // Everybody still reads the client, so the company alone keeps the others out.
    expect(await whoReads(CLIENT, client)).toEqual(NAMES.filter((name) => name !== 'desk'));
    for (const person of ['seller', 'delta']) {
      const list = await ok(person, 'GET', `/data/${OFFER}`);
      expect((list.records ?? list).map((row: Row) => row.id)).not.toContain(recordId);
      expect((await call(person, 'PATCH', `/data/${OFFER}/${recordId}`, { name: 'changed' })).status).toBe(404);
    }
  }, 60_000);

  it('an approval that runs keeps the people it asked; the slot of a position goes to the holders of the new company', async () => {
    const pending = async () => {
      const recordId = await waiting(CASE);
      const [request] = await ql.find('sys_approval_request', { where: { record_id: recordId, status: 'pending' }, ...SYS });
      return { recordId, request: String(request.id) };
    };
    const asked = async (request: string) => {
      const row = await ql.findOne('sys_approval_request', { where: { id: request }, ...SYS });
      return String(row.pending_approvers).split(',').map((slot) => NAMES.find((name) => id[name] === slot) ?? slot).sort();
    };
    const mayAct = async (request: string) => {
      const who: string[] = [];
      for (const person of NAMES) {
        const { status, json } = await call(person, 'GET', `/approvals/requests/${request}`);
        if (status === 200 && (json?.data ?? json).viewer.can_act) who.push(person);
      }
      return who;
    };
    const approve = async (person: string, request: string) => (await call(person, 'POST', `/approvals/requests/${request}/approve`, {})).status;
    const SLATE = ['apex', 'delta', `position:${SIGNER}`];

    const [first, second] = [await pending(), await pending()];
    // Somebody at the top of a group gets the position while the record has no company.
    await signs('clerk', 'foc_delta');
    for (const { request } of [first, second]) {
      expect(await asked(request)).toEqual(SLATE);
      expect(await mayAct(request)).toEqual(['apex', 'delta', 'clerk']);
    }
    for (const { recordId, request } of [first, second]) {
      expect((await take('rep', recordId, CASE)).status).toBe(200);
      expect(await stored(recordId, CASE)).toEqual(['rep', 'foc_east']);
      expect(await asked(request)).toEqual(SLATE);
      expect(await mayAct(request)).toEqual(['mate', 'apex', 'delta']);
    }
    for (const person of ['clerk', 'seller', 'east']) expect([403, 404]).toContain(await approve(person, first.request));
    expect(await approve('mate', first.request)).toBe(200);
    expect(await approve('delta', second.request)).toBe(200);
  }, 120_000);

  // Last: the backfill fills what the cases above left without a company.
  it('the details of a record that gets its first owner stay without a company until the backfill takes it from their master', async () => {
    const lead = await waiting();
    const note = await waiting(NOTE, { queue: null, lead });
    const price = await waiting(PRICE, { queue: null, lead });
    expect((await take('rep', lead)).status).toBe(200);
    expect(await stored(lead)).toEqual(['rep', 'foc_east']);
    expect([await stored(note, NOTE), await stored(price, PRICE)]).toEqual([[null, null], [null, null]]);
    const readers = async () => ({ lead: await whoReads(LEAD, lead), note: await whoReads(NOTE, note), price: await whoReads(PRICE, price) });
    const company = ['rep', 'east', 'apex'];
    expect(await readers()).toEqual({ lead: company, note: company, price: ['apex'] });

    const { failures } = await backfillOwningCompanies(ql, { info() {}, warn() {} }, { apply: true });
    expect(failures).toEqual([]);
    expect([await stored(note, NOTE), await stored(price, PRICE)]).toEqual([[null, 'foc_east'], [null, 'foc_east']]);
    expect(await readers()).toEqual({ lead: company, note: company, price: company });
  }, 120_000);
});
