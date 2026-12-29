// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46497] An approval step that says `excludeUsersInFields` keeps the people
// its record names from approving — measured at the HTTP door on a real boot
// (real `SecurityPlugin`, a real record trigger, real approvals plugin).
//
// ── what is pinned ─────────────────────────────────────────────────────────
//
//   1. ⭐ the request a create opens has the person the record names off its
//      approvers, whatever the trigger carried, and `created_by` counts as such
//      a field;
//   2. an administrator the record names is refused at `approve` with
//      `403 FORBIDDEN` and a sentence for them, and a hand-on to the person
//      with `400 VALIDATION_FAILED` and one for whoever hands it on;
//   3. ⭐ nobody learns from the request whom a field names that they may not
//      read: not on the served request, its history or the generic data door;
//      the submitter is not told which people the step refuses.
//
// The plugin's own `exclude-users-in-fields.integration.test.ts` holds the
// slates, the counts and every later door.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { defineFlow, defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const ORDER = 'xuf_change_order';
const EMAIL = {
  submitter: 'xuf-submitter@verify.test',
  engineer: 'xuf-engineer@verify.test',
  chief: 'xuf-chief@verify.test',
  restricted: 'xuf-restricted@verify.test',
} as const;
type Person = keyof typeof EMAIL;
const SYS = { context: { isSystem: true } } as const;

const order = ObjectSchema.create({
  name: ORDER, label: 'Change order', pluralLabel: 'Change orders', sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    drawn_up_by: Field.user({ label: 'Drawn up by', multiple: true }),
  },
});

const flow = defineFlow({
  name: 'xuf_review', label: 'Change order review', description: 'Opens one step.', type: 'autolaunched', status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'On create', config: { objectName: ORDER, triggerType: 'record-after-create' } },
    {
      id: 'gate', type: 'approval', label: 'Gate',
      config: {
        approvers: Object.values(EMAIL).map((value) => ({ type: 'user', value })),
        behavior: 'first_response', excludeUsersInFields: ['created_by', 'drawn_up_by'],
      },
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
  manifest: { id: 'com.dogfood.xuf', namespace: 'xuf', version: '0.0.0', type: 'app', name: 'XUF', description: 'Further people an approval keeps out' },
  requires: ['automation', 'triggers'],
  objects: [order],
  flows: [flow],
});

const works = PermissionSetSchema.parse({
  name: 'xuf_works', label: 'Works on change orders',
  objects: { [ORDER]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false } },
});
/** The same work, by somebody who may not read who drew the order up. */
const withheld = PermissionSetSchema.parse({
  ...works, name: 'xuf_withheld', label: 'May not read who drew it up',
  fields: { [`${ORDER}.drawn_up_by`]: { readable: false, editable: false } },
});

describe('excludeUsersInFields at the HTTP door (#46497)', () => {
  let stack: VerifyStack;
  let ql: any;
  const who = {} as Record<Person | 'admin', { token: string; id: string }>;

  const as = async (person: Person | 'admin', method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(who[person].token, method, path, body as any) as unknown as Response;
    const text = await res.text();
    let json: any;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, body: json, text, code: json?.code, userMessage: String(json?.userMessage ?? '') };
  };

  /** The submitter creates an order that these people drew up; the request it waits on. */
  const open = async (name: string, drawnUpBy: Array<Person | 'admin'>): Promise<{ request: string; approvers: string[] }> => {
    const created = await as('submitter', 'POST', `/data/${ORDER}`, { name, drawn_up_by: drawnUpBy.map((p) => who[p].id) });
    expect(created.status, created.text).toBeLessThan(300);
    const record = String(created.body.id ?? created.body.record?.id);
    const row = await ql.findOne('sys_approval_request', { where: { record_id: record, status: 'pending' }, ...SYS });
    expect(row, 'the order waits on its approval').toBeTruthy();
    return { request: String(row.id), approvers: String(row.pending_approvers).split(',') };
  };

  beforeAll(async () => {
    stack = await bootStack(app as any, {
      automation: true,
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, works, withheld] }),
      extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin()],
    } as any);
    ql = await stack.kernel.getServiceAsync('objectql');
    const token = await stack.signIn();
    who.admin = { token, id: String((await stack.apiAs(token, 'GET', '/auth/get-session').then((r: any) => r.json())).user.id) };
    for (const [person, email] of Object.entries(EMAIL) as Array<[Person, string]>) {
      const own = await stack.signUp(email);
      const id = String((await ql.findOne('sys_user', { where: { email }, ...SYS })).id);
      await ql.insert('sys_user_permission_set', {
        user_id: id, permission_set: person === 'restricted' ? withheld.name : works.name,
      }, SYS);
      who[person] = { token: own, id };
    }
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  it('⭐ whoever drew the order up, and whoever created it, are not asked', async () => {
    const one = await open('One engineer', ['engineer']);
    expect(one.approvers.sort()).toEqual([EMAIL.chief, EMAIL.restricted].sort());
    const several = await open('Several', ['engineer', 'chief']);
    expect(several.approvers).toEqual([EMAIL.restricted]);
    const nobody = await open('Nobody named', []);
    expect(nobody.approvers.sort()).toEqual([EMAIL.chief, EMAIL.engineer, EMAIL.restricted].sort());
    expect((await as('chief', 'POST', `/approvals/requests/${one.request}/approve`, {})).status).toBe(200);
  }, 60_000);

  it('an administrator who drew it up cannot approve it, and the request cannot be handed to an engineer who did', async () => {
    const { request } = await open('By the administrator', ['admin', 'engineer']);
    const served = await as('admin', 'GET', `/approvals/requests/${request}`);
    expect((served.body.data ?? served.body).viewer).toMatchObject({ can_override: true, can_override_approve: false });

    const approved = await as('admin', 'POST', `/approvals/requests/${request}/approve`, {});
    expect([approved.status, approved.code], approved.text).toEqual([403, 'FORBIDDEN']);
    expect(approved.userMessage).toMatch(/^This approval step does not let you approve this request\. /);
    expect(approved.userMessage).not.toMatch(/drawn_up_by|Drawn up by|excludeUsersInFields/);

    const handedOn = await as('chief', 'POST', `/approvals/requests/${request}/reassign`, { to: who.engineer.id });
    expect([handedOn.status, handedOn.code], handedOn.text).toEqual([400, 'VALIDATION_FAILED']);
    expect(handedOn.userMessage).toMatch(/^You cannot reassign this request to .+: this approval step does not let them approve it\./);
    expect(handedOn.userMessage).not.toContain(who.engineer.id);

    expect((await as('admin', 'POST', `/approvals/requests/${request}/reject`, { comment: 'Not ready.' })).status).toBe(200);
  }, 60_000);

  it('⭐ an approver who may not read who drew it up does not learn it from the request', async () => {
    const { request } = await open('Withheld', ['engineer']);
    const paths = [
      `/data/sys_approval_request/${request}`, '/data/sys_approval_request',
      `/data/sys_approval_request?select=id,prior_values_json`, `/data/sys_approval_request/${request}?select=id,node_config_json`,
      `/approvals/requests/${request}/actions`,
    ];
    let compared = 0;
    for (const path of paths) {
      const theirs = await as('restricted', 'GET', path);
      expect(theirs.text, path).not.toContain(who.engineer.id);
      const chiefs = await as('chief', 'GET', path);
      if (chiefs.text.includes(who.engineer.id)) compared += 1;
    }
    // CONTROL: the reader who may read the field reads the same rows with the id in them.
    expect(compared, 'the id is there to be withheld').toBeGreaterThan(0);

    // A filter answers no better than a read.
    const filter = encodeURIComponent(JSON.stringify({ prior_values_json: { $contains: who.engineer.id } }));
    const guessed = await as('restricted', 'GET', `/data/sys_approval_request?filter=${filter}`);
    expect(guessed.status === 200 && guessed.text.includes(request), guessed.text).toBe(false);
  }, 60_000);

  it('only somebody who can hand the request on is told whom it cannot go to', async () => {
    const { request } = await open('Told', ['engineer']);
    const refused = async (person: Person) => {
      const served = await as(person, 'GET', `/approvals/requests/${request}`);
      return (served.body.data ?? served.body).viewer.reassign_refused_user_ids as string[];
    };
    expect(await refused('chief')).toContain(who.engineer.id);
    expect(await refused('submitter')).not.toContain(who.engineer.id);
  }, 60_000);
});
