// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47665] An approval step that says `namedApproversOnly` is decided only by
// the people it names, and [#47725] `standbyApprovers` names who may step in —
// measured at the HTTP door on a real boot (real `SecurityPlugin`, a real
// record trigger, real approvals plugin).
//
// ── what is pinned ─────────────────────────────────────────────────────────
//
//   1. ⭐ with the option on, an administrator's approve, reject, recall and
//      reassign, an approver's reassign, the submitter's recall and an
//      out-of-office substitute are all refused, each with a sentence for the
//      person, and the request still waits; with it off each of them works;
//   2. ⭐ a request nobody on the step can decide any more is handed to a person
//      by an administrator, who still cannot decide it: to another person, and
//      the same where the step finds nobody as it starts;
//   3. a stand-by approver is not asked, opens the request, and one decision of
//      theirs ends a step that asks for more;
//   4. the served `viewer` block says what each of these callers may do.
//
// The plugin's own `named-approvers.integration.test.ts` holds who counts as
// able to decide, every behavior and the failed reads.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { defineFlow, defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const EMAIL = {
  submitter: 'nao-submitter@verify.test',
  chief: 'nao-chief@verify.test',
  second: 'nao-second@verify.test',
  deputy: 'nao-deputy@verify.test',
  away: 'nao-away@verify.test',
  substitute: 'nao-substitute@verify.test',
  other: 'nao-other@verify.test',
} as const;
type Person = keyof typeof EMAIL;
const SYS = { context: { isSystem: true } } as const;
const user = (person: Person) => ({ type: 'user', value: EMAIL[person] });

/** One object per step, so that a create opens exactly the step under test. */
const STEPS = {
  nao_named: { approvers: [user('chief')], namedApproversOnly: true },
  nao_default: { approvers: [user('chief')] },
  nao_named_away: { approvers: [user('away')], namedApproversOnly: true },
  nao_default_away: { approvers: [user('away')] },
  nao_nobody: { approvers: [{ type: 'position', value: 'nao_unstaffed' }], namedApproversOnly: true },
  nao_standby: { approvers: [user('chief'), user('second')], behavior: 'unanimous', namedApproversOnly: true, standbyApprovers: [user('deputy')] },
} as const;
type Step = keyof typeof STEPS;
const NAMES = Object.keys(STEPS) as Step[];

const app = defineStack({
  manifest: { id: 'com.dogfood.nao', namespace: 'nao', version: '0.0.0', type: 'app', name: 'NAO', description: 'Steps left to their named approvers' },
  requires: ['automation', 'triggers'],
  objects: NAMES.map((name) => ObjectSchema.create({
    name, label: name, pluralLabel: name, sharingModel: 'public_read_write',
    fields: { name: Field.text({ label: 'Name', required: true }) },
  })),
  flows: NAMES.map((name) => defineFlow({
    name: `${name}_review`, label: 'Review', description: 'Opens one step.', type: 'autolaunched', status: 'active',
    nodes: [
      { id: 'start', type: 'start', label: 'On create', config: { objectName: name, triggerType: 'record-after-create' } },
      { id: 'gate', type: 'approval', label: 'Gate', config: STEPS[name] as any },
      { id: 'ok', type: 'end', label: 'Approved' },
      { id: 'no', type: 'end', label: 'Rejected' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'gate' },
      { id: 'e2', source: 'gate', target: 'ok', label: 'approve' },
      { id: 'e3', source: 'gate', target: 'no', label: 'reject' },
    ],
  })),
});

const works = PermissionSetSchema.parse({
  name: 'nao_works', label: 'Works on the documents',
  objects: Object.fromEntries(NAMES.map((name) => [name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false }])),
});

describe('namedApproversOnly and standbyApprovers at the HTTP door (#47665)', () => {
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
  const rowOf = async (request: string): Promise<any> => ql.findOne('sys_approval_request', { where: { id: request }, ...SYS });
  const viewerOf = async (person: Person | 'admin', request: string) => {
    const served = await as(person, 'GET', `/approvals/requests/${request}`);
    expect(served.status, served.text).toBe(200);
    return (served.body.data ?? served.body).viewer;
  };
  let seq = 0;
  /** The submitter creates a document; the id of the request it waits on. */
  const open = async (step: Step): Promise<string> => {
    const created = await as('submitter', 'POST', `/data/${step}`, { name: `Document ${seq += 1}` });
    expect(created.status, created.text).toBeLessThan(300);
    const record = String(created.body.id ?? created.body.record?.id);
    const row = await ql.findOne('sys_approval_request', { where: { record_id: record, status: 'pending' }, ...SYS });
    expect(row, 'the document waits on its approval').toBeTruthy();
    return String(row.id);
  };

  beforeAll(async () => {
    stack = await bootStack(app as any, {
      automation: true,
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, works] }),
      extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin()],
    } as any);
    ql = await stack.kernel.getServiceAsync('objectql');
    const token = await stack.signIn();
    who.admin = { token, id: String((await stack.apiAs(token, 'GET', '/auth/get-session').then((r: any) => r.json())).user.id) };
    for (const [person, email] of Object.entries(EMAIL) as Array<[Person, string]>) {
      const own = await stack.signUp(email);
      const id = String((await ql.findOne('sys_user', { where: { email }, ...SYS })).id);
      await ql.insert('sys_user_permission_set', { user_id: id, permission_set: works.name }, SYS);
      who[person] = { token: own, id };
    }
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  const WAYS: Array<[string, Person | 'admin', string, () => Record<string, unknown>, string]> = [
    ['an administrator approves', 'admin', 'approve', () => ({}), 'approved'],
    ['an administrator rejects', 'admin', 'reject', () => ({ comment: 'No.' }), 'rejected'],
    ['an administrator recalls', 'admin', 'recall', () => ({}), 'recalled'],
    ['an administrator reassigns', 'admin', 'reassign', () => ({ to: who.other.id }), 'pending'],
    ['an approver hands it on', 'chief', 'reassign', () => ({ to: who.other.id }), 'pending'],
    ['the submitter recalls', 'submitter', 'recall', () => ({}), 'recalled'],
  ];

  it.each(WAYS)('⭐ %s: refused with the option on, done with it off', async (_way, person, verb, body, status) => {
    const named = await open('nao_named');
    const refused = await as(person, 'POST', `/approvals/requests/${named}/${verb}`, body());
    expect([refused.status, refused.code], refused.text).toEqual([403, 'FORBIDDEN']);
    expect(refused.userMessage).toMatch(/named on this step/);
    expect(refused.userMessage).not.toMatch(/namedApproversOnly/);
    expect(await rowOf(named)).toMatchObject({ status: 'pending', pending_approvers: EMAIL.chief });

    const usual = await open('nao_default');
    const done = await as(person, 'POST', `/approvals/requests/${usual}/${verb}`, body());
    expect(done.status, done.text).toBe(200);
    const after = await rowOf(usual);
    expect(after.status).toBe(status);
    if (verb === 'reassign') expect(after.pending_approvers).toBe(who.other.id);
  }, 60_000);

  it('⭐ an out-of-office substitute takes the place with the option off, and not with it on', async () => {
    const declared = await as('away', 'POST', '/data/sys_approval_delegation', {
      delegator_id: who.away.id, delegate_id: who.substitute.id, valid_from: '2026-01-01T00:00:00Z', valid_until: '2099-01-01T00:00:00Z', reason: 'Leave',
    });
    expect(declared.status, declared.text).toBeLessThan(300);
    expect((await rowOf(await open('nao_default_away'))).pending_approvers).toBe(who.substitute.id);

    const named = await open('nao_named_away');
    expect([EMAIL.away, who.away.id]).toContain((await rowOf(named)).pending_approvers);
    const refused = await as('substitute', 'POST', `/approvals/requests/${named}/approve`, {});
    expect([refused.status, refused.code], refused.text).toEqual([404, 'REQUEST_NOT_FOUND']);
    expect((await as('away', 'POST', `/approvals/requests/${named}/approve`, {})).status).toBe(200);
  }, 60_000);

  /** A step left to the approvers it names goes to somebody other than the person who reassigns it. */
  const goesToAnotherPerson = async (request: string): Promise<void> => {
    const before = await rowOf(request);
    const { email } = await ql.findOne('sys_user', { where: { id: who.admin.id }, ...SYS });
    for (const to of [who.admin.id, email, String(email).toUpperCase(), 'position:nao_unstaffed']) {
      const refused = await as('admin', 'POST', `/approvals/requests/${request}/reassign`, { to });
      expect([refused.status, refused.code], `${to}: ${refused.text}`).toEqual([400, 'VALIDATION_FAILED']);
    }
    expect(await rowOf(request)).toEqual(before);
    expect((await viewerOf('admin', request)).reassign_refused_user_ids).toContain(who.admin.id);
  };

  it('⭐ a step that finds nobody as it starts: the administrators hand it on, and decide nothing', async () => {
    const request = await open('nao_nobody');
    expect((await rowOf(request)).pending_approvers.split(',')).toContain(who.admin.id);
    const offered = { can_act: false, can_override: false, can_override_approve: false, can_override_reassign: true };
    expect(await viewerOf('admin', request)).toMatchObject(offered);
    const inbox = (await as('admin', 'GET', `/approvals/requests?status=pending&approverId=${who.admin.id}`)).body.data;
    expect(inbox.find((r: any) => r.id === request)?.viewer).toMatchObject(offered);
    for (const [verb, body] of [['approve', {}], ['reject', { comment: 'No.' }], ['recall', {}]] as const) {
      const refused = await as('admin', 'POST', `/approvals/requests/${request}/${verb}`, body);
      expect([refused.status, refused.code], refused.text).toEqual([403, 'FORBIDDEN']);
    }
    await goesToAnotherPerson(request);
    const moved = await as('admin', 'POST', `/approvals/requests/${request}/reassign`, { to: who.other.id });
    expect(moved.status, moved.text).toBe(200);
    expect((await rowOf(request)).pending_approvers).toBe(who.other.id);
    expect((await as('other', 'POST', `/approvals/requests/${request}/approve`, {})).status).toBe(200);
    expect((await rowOf(request)).status).toBe('approved');
  }, 60_000);

  it('⭐ a request nobody on the step can decide: an administrator hands it to a person, and cannot decide it', async () => {
    const request = await open('nao_named');
    expect(await viewerOf('admin', request)).toMatchObject({ named_approvers_only: true, can_override: false, can_override_approve: false, can_override_reassign: false });
    await ql.update('sys_user', { id: who.chief.id, banned: true }, SYS);
    try {
      expect(await viewerOf('admin', request)).toMatchObject({ can_override: false, can_override_reassign: true });
      const decided = await as('admin', 'POST', `/approvals/requests/${request}/approve`, {});
      expect([decided.status, decided.code], decided.text).toEqual([403, 'FORBIDDEN']);
      await goesToAnotherPerson(request);
      const moved = await as('admin', 'POST', `/approvals/requests/${request}/reassign`, { to: who.other.id });
      expect(moved.status, moved.text).toBe(200);
    } finally {
      await ql.update('sys_user', { id: who.chief.id, banned: false }, SYS);
    }
    expect(await viewerOf('admin', request)).toMatchObject({ can_override_reassign: false });
    expect((await as('other', 'POST', `/approvals/requests/${request}/approve`, {})).status).toBe(200);
    expect((await rowOf(request)).status).toBe('approved');
  }, 60_000);

  it('a stand-by approver is not asked, opens the request, and ends the step alone; they may not hand it on or recall it', async () => {
    const request = await open('nao_standby');
    const ids = async (path: string) => ((await as('deputy', 'GET', path)).body?.data ?? []).map((r: any) => r.id);
    expect(await ids(`/approvals/requests?status=pending&approverId=${who.deputy.id}`)).not.toContain(request);
    expect(await ids('/approvals/requests?status=pending')).toContain(request);
    expect(await viewerOf('deputy', request)).toMatchObject({ can_act: false, can_override: false, can_decide_as_standby: true });
    expect((await as('other', 'GET', `/approvals/requests/${request}`)).status).toBe(404);

    for (const [verb, body] of [['reassign', { to: who.other.id }], ['recall', {}]] as const) {
      const refused = await as('deputy', 'POST', `/approvals/requests/${request}/${verb}`, body);
      expect([refused.status, refused.code], refused.text).toEqual([403, 'FORBIDDEN']);
    }
    const decided = await as('deputy', 'POST', `/approvals/requests/${request}/approve`, {});
    expect(decided.status, decided.text).toBe(200);
    expect((await rowOf(request)).status).toBe('approved');
    const history = (await as('submitter', 'GET', `/approvals/requests/${request}/actions`)).body;
    expect((history.data ?? history).find((a: any) => a.action === 'approve')).toMatchObject({ via_standby: true, via_override: false });
  }, 60_000);
});
