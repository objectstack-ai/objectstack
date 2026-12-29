// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46496] A step that says `recallBy: 'record_editors'` lets whoever may edit
// the record take its waiting request back — measured at the HTTP door on a
// real boot (real `SecurityPlugin` and sharing, real flow, real approvals
// plugin).
//
// ── what is pinned ─────────────────────────────────────────────────────────
//
//   1. ⭐ "may edit the record" is the person's own edit: for seven kinds of
//      people, the request is served and can be recalled exactly where their
//      own `PATCH` of the record is stopped by the approval's lock alone
//      (`409 RECORD_LOCKED`), and answers `404 REQUEST_NOT_FOUND`, as an
//      unknown id does, where the `PATCH` is refused for a right they lack;
//   2. what such a person is served before they recall: the request's row,
//      with none of the record's values; no history, and nothing of it at the
//      generic data door, by id or as a list;
//      An approver who may not edit the record reads the request and cannot
//      recall it;
//   3. they recall it: the record unlocks, their own `PATCH` goes through, and
//      they now read the request's history as someone who acted on it;
//   4. a personal API key is its owner, and the action door
//      (`POST /actions/sys_approval_request/approval_recall`) answers as the
//      route does.
//
// The plugin's own `record-editor-recall-46496.integration.test.ts` holds the
// principals that are never admitted, with a stand-in for the judgement.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { defineFlow, defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';

const ORDER = 'rbe_order';
const APPROVER = 'rbe-approver@verify.test';
const SECRET = 'a value of the record';
const SYS = { context: { isSystem: true } } as const;

const order = ObjectSchema.create({
  name: ORDER, label: 'Order', pluralLabel: 'Orders', sharingModel: 'private',
  fields: { name: Field.text({ label: 'Name', required: true }), note: Field.text({ label: 'Note' }) },
});

const flow = defineFlow({
  name: 'rbe_order_review', label: 'Order review', description: 'Opens one step.', type: 'autolaunched', status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'On create', config: { objectName: ORDER, triggerType: 'record-after-create' } },
    {
      id: 'gate', type: 'approval', label: 'Gate',
      config: { approvers: [{ type: 'user', value: APPROVER }], behavior: 'first_response', recallBy: 'record_editors' },
    },
    { id: 'ok', type: 'end', label: 'Approved' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'gate' },
    { id: 'e2', source: 'gate', target: 'ok', label: 'approve' },
    { id: 'e3', source: 'gate', target: 'no', label: 'reject' },
  ],
});

const app = defineStack({
  manifest: { id: 'com.dogfood.rbe', namespace: 'rbe', version: '0.0.0', type: 'app', name: 'RBE', description: 'Recall by record editors' },
  requires: ['automation', 'triggers'],
  objects: [order],
  flows: [flow],
});

const set = (name: string, grants: Record<string, unknown>) => PermissionSetSchema.parse({
  name, label: name,
  objects: { [ORDER]: { allowRead: false, allowCreate: false, allowEdit: false, allowDelete: false, ...grants } },
});

/** Seven kinds of people, each with one permission set, and whether they may edit the owner's record. */
const PEOPLE = {
  owner: { set: set('rbe_owner', { allowRead: true, allowCreate: true, allowEdit: true }), edits: true },
  colleague: { set: set('rbe_colleague', { allowRead: true, allowEdit: true, readScope: 'org', writeScope: 'org' }), edits: true },
  shared: { set: set('rbe_shared', { allowRead: true, allowEdit: true }), edits: true },
  readsAll: { set: set('rbe_reads_all', { allowRead: true, allowEdit: true, readScope: 'org', writeScope: 'own' }), edits: false },
  readOnly: { set: set('rbe_read_only', { allowRead: true, readScope: 'org' }), edits: false },
  ownOnly: { set: set('rbe_own_only', { allowRead: true, allowEdit: true }), edits: false },
  nothing: { set: set('rbe_nothing', {}), edits: false },
} as const;
type Person = keyof typeof PEOPLE;

describe("recallBy 'record_editors' at the HTTP door (#46496)", () => {
  let stack: VerifyStack;
  let ql: any;
  const who = {} as Record<Person | 'approver', { token: string; id: string }>;

  const answer = async (res: Response) => {
    const text = await res.text();
    let body: any;
    try { body = JSON.parse(text); } catch { body = undefined; }
    return { status: res.status, code: body?.code ?? body?.error?.code, body, text };
  };
  const as = async (person: Person | 'approver', method: string, path: string, body?: unknown) =>
    answer(await stack.apiAs(who[person].token, method, path, body as any) as unknown as Response);

  /** The owner creates an order; the request it waits on. `shared` is given an edit share of it. */
  const open = async (name: string): Promise<{ record: string; request: string }> => {
    const created = await as('owner', 'POST', `/data/${ORDER}`, { name, note: SECRET });
    expect(created.status, created.text).toBeLessThan(300);
    const record = String(created.body.id ?? created.body.record?.id);
    const pending = await ql.findOne('sys_approval_request', { where: { record_id: record, status: 'pending' }, ...SYS });
    expect(pending, 'the order waits on its approval').toBeTruthy();
    await ql.insert('sys_record_share', {
      object_name: ORDER, record_id: record, recipient_type: 'user', recipient_id: who.shared.id,
      access_level: 'edit', source: 'manual', organization_id: pending.organization_id,
    }, SYS);
    return { record, request: String(pending.id) };
  };

  beforeAll(async () => {
    stack = await bootStack(app as any, {
      automation: true,
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, ...Object.values(PEOPLE).map((p) => p.set)],
      }),
      extraPlugins: [new SharingServicePlugin(), new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin()],
    } as any);
    ql = await stack.kernel.getServiceAsync('objectql');
    const join = async (key: Person | 'approver', email: string, permissionSet: string) => {
      const token = await stack.signUp(email);
      const id = String((await ql.findOne('sys_user', { where: { email }, ...SYS })).id);
      await ql.insert('sys_user_permission_set', { user_id: id, permission_set: permissionSet }, SYS);
      who[key] = { token, id };
    };
    for (const [key, person] of Object.entries(PEOPLE)) {
      await join(key as Person, `rbe-${key.toLowerCase()}@verify.test`, person.set.name);
    }
    await join('approver', APPROVER, PEOPLE.readOnly.set.name);
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  it.each(Object.keys(PEOPLE) as Person[])("%s: the request is theirs to recall exactly where the record is theirs to edit", async (person) => {
    const { record, request } = await open(`For ${person}`);
    const edit = await as(person, 'PATCH', `/data/${ORDER}/${record}`, { name: 'Changed' });
    const read = await as(person, 'GET', `/approvals/requests/${request}`);
    const recall = await as(person, 'POST', `/approvals/requests/${request}/recall`, {});
    const status = (await ql.findOne('sys_approval_request', { where: { id: request }, ...SYS })).status;

    if (PEOPLE[person].edits) {
      expect([edit.status, edit.code], edit.text).toEqual([409, 'RECORD_LOCKED']);
      expect([read.status, recall.status, status], recall.text).toEqual([200, 200, 'recalled']);
      const after = await as(person, 'PATCH', `/data/${ORDER}/${record}`, { name: 'Changed' });
      expect(after.status, after.text).toBe(200);
    } else {
      expect(edit.status, edit.text).not.toBe(200);
      expect(edit.code).not.toBe('RECORD_LOCKED');
      // The same answers an id that names no request gets.
      const unknown = {
        read: await as(person, 'GET', '/approvals/requests/areq_none'),
        recall: await as(person, 'POST', '/approvals/requests/areq_none/recall', {}),
      };
      expect(read.text).toBe(unknown.read.text.replaceAll('areq_none', request));
      expect(recall.text).toBe(unknown.recall.text.replaceAll('areq_none', request));
      expect([read.status, recall.status, recall.code, status]).toEqual([404, 404, 'REQUEST_NOT_FOUND', 'pending']);
    }
  }, 60_000);

  it('an approver who may not edit the record reads the request, and cannot recall it', async () => {
    const { record, request } = await open('Approver');
    const edit = await as('approver', 'PATCH', `/data/${ORDER}/${record}`, { name: 'Changed' });
    expect(edit.code, edit.text).not.toBe('RECORD_LOCKED');
    const read = await as('approver', 'GET', `/approvals/requests/${request}`);
    expect((read.body.data ?? read.body).viewer, read.text).toMatchObject({ can_act: true, can_recall_as_editor: false });
    const recall = await as('approver', 'POST', `/approvals/requests/${request}/recall`, {});
    expect([recall.status, recall.code], recall.text).toEqual([403, 'FORBIDDEN']);
    expect((await ql.findOne('sys_approval_request', { where: { id: request }, ...SYS })).status).toBe('pending');
  }, 60_000);

  it('the colleague is served the row alone, and reads the whole request once they have acted on it', async () => {
    const { record, request } = await open('Row alone');
    const said = await as('approver', 'POST', `/approvals/requests/${request}/comment`, { comment: 'Between us.' });
    expect(said.status, said.text).toBe(200);

    const before = await as('colleague', 'GET', `/approvals/requests/${request}`);
    const row = before.body.data ?? before.body;
    expect(row).toMatchObject({ id: request, status: 'pending', payload_withheld: true, viewer: { can_recall_as_editor: true } });
    const listed = await as('colleague', 'GET', `/approvals/requests?object=${ORDER}&recordId=${record}`);
    expect(listed.text).toContain(request);
    const history = await as('colleague', 'GET', `/approvals/requests/${request}/actions`);
    expect(history.body.data).toEqual([]);
    for (const served of [before, listed, history]) {
      expect(served.text).not.toContain(SECRET);
      expect(served.text).not.toContain('Between us.');
    }
    const inbox = await as('colleague', 'GET', '/approvals/requests');
    expect(inbox.text).not.toContain(request);

    // The generic data door knows nothing of the rule: they are a stranger there.
    const generic = async () => {
      const rows: string[] = [];
      for (const path of [`/data/sys_approval_request/${request}`, '/data/sys_approval_request', '/data/sys_approval_action', '/data/sys_approval_approver']) {
        const res = await as('colleague', 'GET', path);
        if (res.status === 200 && res.text.includes(request)) rows.push(path);
      }
      return rows;
    };
    expect(await generic()).toEqual([]);

    expect((await as('colleague', 'POST', `/approvals/requests/${request}/recall`, { comment: 'We need it.' })).status).toBe(200);
    const after = await as('colleague', 'GET', `/approvals/requests/${request}/actions`);
    expect(after.text).toContain('Between us.');
    expect((await as('colleague', 'GET', `/approvals/requests/${request}`)).text).toContain(SECRET);
  }, 60_000);

  it('a personal API key is its owner, and the action door answers as the route does', async () => {
    const byKey = await open('By key');
    const made = await as('colleague', 'POST', '/keys', { name: 'mine' });
    const key = made.body?.data?.key ?? made.body?.key;
    expect(typeof key, made.text).toBe('string');
    const recalled = await answer(await stack.api(`/approvals/requests/${byKey.request}/recall`, {
      method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json' }, body: '{}',
    } as any) as unknown as Response);
    expect(recalled.status, recalled.text).toBe(200);

    const byAction = await open('By action');
    const refused = await as('readOnly', 'POST', '/actions/sys_approval_request/approval_recall', { recordId: byAction.request });
    expect(refused.status, refused.text).toBe(404);
    const done = await as('colleague', 'POST', '/actions/sys_approval_request/approval_recall', { recordId: byAction.request });
    expect(done.status, done.text).toBe(200);
    expect((await ql.findOne('sys_approval_request', { where: { id: byAction.request }, ...SYS })).status).toBe('recalled');
  }, 60_000);
});
