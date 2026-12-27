// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A business unit membership counts within its dates, and nowhere outside them.
 *
 * Measured over the real HTTP doors of a booted application, in `single` and in
 * the walled `isolated` posture, with four people who differ only in their
 * membership of one unit: it counts today, it ended, it has not begun, and its
 * row was deleted. Every door answers the ended and the not-begun one as it
 * answers the deleted row; the current one is the control at each.
 *
 * Two more people have a date that passes while the suite runs, with no write:
 * the records shared with the unit are gone for the one and there for the other at
 * that moment, and the periodic pass moves their primary unit. A third has a write that is refused each time: until that is repaired,
 * an administrator reads in Setup that a date waits. And one approval request is opened before a membership ends: it stays
 * with the approver it was opened for.
 *
 * The last case is about the units themselves: three of them in a line, of which
 * the middle one is switched off and on again, and what two delegated
 * administrators may give and take away there.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack, defineFlow } from '@objectstack/spec';
import { definePosition } from '@objectstack/spec/identity';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';

const SYS = { context: { isSystem: true } } as const;
const PASSWORD = 'Member!Pass123';
const DAY = 86_400_000;
const JOB = 'sharing_passed_dates_recompute';
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const object = (name: string) => ObjectSchema.create({
  name, label: name, pluralLabel: name, sharingModel: 'private',
  fields: { name: Field.text({ label: 'Name', required: true }), stage: Field.text({ label: 'Stage' }) },
});

const app = defineStack({
  manifest: { id: 'com.dogfood.unit-dates', namespace: 'udt', version: '0.0.0', type: 'app', name: 'Unit dates', description: 'One unit, and memberships that differ in their dates.' },
  requires: ['automation', 'triggers', 'sharing'],
  objects: ['udt_doc', 'udt_sheet', 'udt_ticket', 'udt_routed'].map(object),
  positions: [
    definePosition({ name: 'udt_post', label: 'Post', permissionSets: ['udt_extra'] } as never),
    definePosition({ name: 'udt_duty', label: 'Duty', delegatable: true, permissionSets: [] } as never),
  ],
  flows: [defineFlow({
    name: 'udt_sheet_approval', label: 'Sheet approval', description: 'One approval by the unit.', type: 'autolaunched', status: 'active', runAs: 'system',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: 'udt_sheet', triggerType: 'record-after-create' } },
      { id: 'gate', type: 'approval', label: 'Gate', config: { behavior: 'first_response', lockRecord: false, approvers: [{ type: 'department', value: 'bu_unit' }] } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'gate' },
      { id: 'e2', source: 'gate', target: 'end', label: 'approve' },
      { id: 'e3', source: 'gate', target: 'end', label: 'reject' },
    ],
  } as never)],
} as never);

const set = (value: Record<string, unknown>) => PermissionSetSchema.parse(value as never);
const crud = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false };
const governed = { ...crud, allowDelete: true };
const base = set({
  name: 'udt_base', label: 'Base',
  objects: { udt_doc: crud, udt_sheet: crud, udt_ticket: crud, udt_routed: crud, sys_user_position: { allowRead: true, allowCreate: true } },
});
const extra = set({ name: 'udt_extra', label: 'Extra', objects: { udt_doc: crud } });
const delegateOver = (name: string, businessUnit: string) => set({
  name, label: name,
  objects: {
    sys_user_position: governed, sys_user_permission_set: governed,
    sys_business_unit: { allowRead: true }, sys_business_unit_member: { allowRead: true }, sys_user: { allowRead: true },
  },
  adminScope: { businessUnit, includeSubtree: true, manageAssignments: true, assignablePermissionSets: ['udt_extra'] },
});
const DELEGATES = [
  delegateOver('udt_delegate', 'UDT Unit'), delegateOver('udt_delegate_top', 'UDT Top'), delegateOver('udt_delegate_middle', 'UDT Middle'),
];

const PEOPLE = ['owner', 'current', 'ended', 'future', 'deleted', 'leaves', 'joins', 'patched', 'stuck', 'leaver', 'delegate', 'standin',
  // The delegates over a line of three units, and one person in each unit.
  'over_top', 'over_middle', 'in_top', 'in_middle', 'in_bottom'] as const;
type Name = (typeof PEOPLE)[number];
/** The three whose membership counts nowhere: the last is the one with no row. */
const OUTSIDE = ['ended', 'future', 'deleted'] as const satisfies readonly Name[];

describe.each(['single', 'isolated'] as const)('a business unit membership counts within its dates — posture `%s`', (posture) => {
  let stack: VerifyStack;
  let ql: any;
  let org: string;
  let admin: string;
  const id = {} as Record<Name, string>;
  const token = {} as Record<Name, string>;
  const membership = {} as Record<Name, string>;
  const inOrg = () => ({ context: { isSystem: true, tenantId: org } });
  const rows = (name: string, where: Record<string, unknown>): Promise<any[]> => ql.find(name, { where, ...SYS });
  const personOf = (userId: unknown): string => PEOPLE.find((name) => id[name] === String(userId)) ?? String(userId);

  /** One request, answered as its status and, for a refusal, its code. */
  async function http(as: string, method: string, path: string, body?: unknown): Promise<{ status: number; answer: string; body: any }> {
    const response = await stack.apiAs(as, method, path, body as never);
    const text = await response.text();
    let parsed: any = text;
    try { parsed = JSON.parse(text); } catch { /* the text stands */ }
    const code = parsed?.error?.code ?? parsed?.code;
    return { status: response.status, answer: code ? `${response.status} ${code}` : String(response.status), body: parsed };
  }
  async function until(what: string, probe: () => Promise<boolean>): Promise<void> {
    for (let i = 0; i < 150; i++) { if (await probe()) return; await pause(100); }
    throw new Error(`timed out waiting for ${what}`);
  }
  const reads = async (name: Name, objectName: string, record: string) => (await http(token[name], 'GET', `/data/${objectName}/${record}`)).answer;
  const insert = async (objectName: string, data: Record<string, unknown>) => String((await ql.insert(objectName, { organization_id: org, ...data }, inOrg())).id);
  const join = async (name: Name, dates: Record<string, string> = {}) => {
    membership[name] = await insert('sys_business_unit_member', { business_unit_id: 'bu_unit', user_id: id[name], is_primary: true, ...dates });
  };
  const primaryOf = async (name: Name) => (await rows('sys_user', { id: id[name] }))[0].primary_business_unit_id ?? null;
  const runPass = () => (stack.kernel.getService('job') as { trigger(name: string): Promise<void> }).trigger(JOB);
  /** A record whose creation opens one approval request for the unit. */
  async function openApproval(): Promise<{ request: string; approvers: string[] }> {
    const record = await insert('udt_sheet', { name: 'sheet', owner_id: id.owner });
    let request: any;
    await until('the approval request', async () => { [request] = await rows('sys_approval_request', { record_id: record }); return !!request; });
    const pending = Array.isArray(request.pending_approvers) ? request.pending_approvers : String(request.pending_approvers).split(',');
    return { request: String(request.id), approvers: pending.map(personOf).sort() };
  }

  beforeAll(async () => {
    stack = await bootStack(app as never, {
      automation: true,
      ...(posture === 'single' ? {} : { multiTenant: 'posture-only' as const }),
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, base, extra, ...DELEGATES], fallbackPermissionSet: base.name }),
      extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin()],
    } as never);
    ql = await stack.kernel.getServiceAsync<any>('objectql');
    const tenancy = await stack.kernel.getServiceAsync<any>('tenancy');
    expect(tenancy.posture).toBe(posture);

    await stack.signIn();
    const [adminUser] = await rows('sys_user', { email: 'admin@objectos.ai' });
    if (posture === 'single') org = String((await rows('sys_organization', { slug: 'default' }))[0].id);
    else {
      org = String((await ql.insert('sys_organization', { name: 'Unit dates', slug: 'unit-dates' }, SYS)).id);
      await ql.insert('sys_member', { user_id: adminUser.id, organization_id: org, role: 'owner' }, SYS);
    }
    for (const name of PEOPLE) {
      const email = `udt.${posture}.${name}@example.com`;
      await stack.signUp(email, PASSWORD, name);
      id[name] = String((await rows('sys_user', { email }))[0].id);
      if (posture !== 'single') await ql.insert('sys_member', { user_id: id[name], organization_id: org, role: 'member' }, SYS);
      await until(`the membership of ${name}`, async () => (await rows('sys_member', { user_id: id[name], organization_id: org })).length > 0);
      await insert('sys_user_permission_set', { user_id: id[name], permission_set: 'udt_base' });
    }
    await insert('sys_user_permission_set', { user_id: id.delegate, permission_set: 'udt_delegate' });
    await insert('sys_user_permission_set', { user_id: id.over_top, permission_set: 'udt_delegate_top' });
    await insert('sys_user_permission_set', { user_id: id.over_middle, permission_set: 'udt_delegate_middle' });
    await insert('sys_business_unit', { id: 'bu_unit', name: 'UDT Unit', kind: 'department', active: true });
    await join('current', { effective_from: at(-30 * DAY), effective_to: at(30 * DAY) });
    await join('ended', { effective_from: at(-30 * DAY), effective_to: at(-DAY) });
    await join('future', { effective_from: at(DAY) });
    await join('deleted');
    await join('patched');
    for (const name of ['current', ...OUTSIDE] as const) await insert('sys_user_position', { user_id: id[name], position: 'udt_duty' });
    admin = await stack.signIn();
    for (const name of PEOPLE) token[name] = await stack.signIn(`udt.${posture}.${name}@example.com`, PASSWORD);
    expect((await http(admin, 'DELETE', `/data/sys_business_unit_member/${membership.deleted}`)).status).toBe(200);
  }, 300_000);

  afterAll(async () => { await stack?.stop(); });

  it('the primary unit of a person is a membership that counts today', async () => {
    expect(await primaryOf('current')).toBe('bu_unit');
    for (const name of OUTSIDE) expect(await primaryOf(name), name).toBeNull();
  });

  it('a sharing rule to the unit, or to the unit and those below it, shares with the current member only', async () => {
    for (const recipientType of ['business_unit', 'unit_and_subordinates']) {
      const record = await insert('udt_doc', { name: 'doc', stage: recipientType, owner_id: id.owner });
      expect(await reads('current', 'udt_doc', record), 'before the rule').toBe('404 RECORD_NOT_FOUND');
      const rule = `udt_${recipientType}`;
      const made = await http(admin, 'POST', '/sharing/rules', {
        name: rule, label: rule, object: 'udt_doc', criteria: { stage: recipientType }, recipientType, recipientId: 'bu_unit', accessLevel: 'read',
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      expect((await http(admin, 'POST', `/sharing/rules/${rule}/evaluate`, {})).status).toBe(200);
      expect(await reads('current', 'udt_doc', record)).toBe('200');
      for (const name of OUTSIDE) expect(await reads(name, 'udt_doc', record), name).toBe('404 RECORD_NOT_FOUND');
    }
  });

  it('an ended date an administrator saves takes the shared record away before the save returns; an open request stays', async () => {
    const [record] = await rows('udt_doc', { stage: 'business_unit' });
    expect(await reads('patched', 'udt_doc', record.id)).toBe('200');
    const { request, approvers } = await openApproval();
    expect(approvers).toEqual(['current', 'patched']);
    expect((await http(admin, 'PATCH', `/data/sys_business_unit_member/${membership.patched}`, { effective_to: at(-60_000) })).status).toBe(200);
    expect(await reads('patched', 'udt_doc', record.id)).toBe('404 RECORD_NOT_FOUND');
    expect(await primaryOf('patched')).toBeNull();
    // The request that was open stays with the approver it was opened for.
    expect((await http(token.patched, 'POST', `/approvals/requests/${request}/approve`, {})).status).toBe(200);
    expect((await rows('sys_approval_request', { id: request }))[0].status).toBe('approved');
  });

  it('an approval step for the unit asks the current member only', async () => {
    const { request, approvers } = await openApproval();
    expect(approvers).toEqual(['current']);
    for (const name of OUTSIDE) {
      expect((await http(token[name], 'POST', `/approvals/requests/${request}/approve`, {})).status, name).toBeGreaterThanOrEqual(400);
    }
    expect((await http(token.current, 'POST', `/approvals/requests/${request}/approve`, {})).status).toBe(200);
  });

  it('a queue staffed by the unit shows its records to the current member only, and round robin assigns to nobody else', async () => {
    expect((await http(admin, 'POST', '/data/sys_queue', { name: 'udt_queue', label: 'Queue', organization_id: org })).status).toBe(201);
    expect((await http(admin, 'POST', '/data/sys_queue_member', { queue: 'udt_queue', recipient_type: 'business_unit', recipient_id: 'bu_unit', organization_id: org })).status).toBe(201);
    for (const name of OUTSIDE) {
      const ticket = await insert('udt_ticket', { name: 'ticket', owner_id: null, queue: 'udt_queue' });
      expect(await reads(name, 'udt_ticket', ticket), name).toBe('404 RECORD_NOT_FOUND');
      expect((await http(token[name], 'PATCH', `/data/udt_ticket/${ticket}`, { owner_id: id[name] })).status, name).toBeGreaterThanOrEqual(400);
      expect((await rows('udt_ticket', { id: ticket }))[0].owner_id ?? null, name).toBeNull();
    }
    const ticket = await insert('udt_ticket', { name: 'ticket', owner_id: null, queue: 'udt_queue' });
    expect(await reads('current', 'udt_ticket', ticket)).toBe('200');
    expect((await http(token.current, 'PATCH', `/data/udt_ticket/${ticket}`, { owner_id: id.current })).status).toBe(200);

    const rule = await http(admin, 'POST', '/data/sys_assignment_rule', {
      organization_id: org, name: 'udt_round_robin', label: 'Round robin', object_name: 'udt_routed',
      recipient_type: 'queue', recipient_id: 'udt_queue', strategy: 'round_robin', active: true,
    });
    expect(rule.status, JSON.stringify(rule.body)).toBe(201);
    const owners: string[] = [];
    for (let i = 0; i < 4; i++) owners.push(personOf((await rows('udt_routed', { id: await insert('udt_routed', { name: `row ${i}` }) }))[0].owner_id));
    expect(owners).toEqual(['current', 'current', 'current', 'current']);
  });

  it('a delegated administrator gives to the current member only, and takes away from an ended one', async () => {
    const give = async (name: Name) => ({
      position: (await http(token.delegate, 'POST', '/data/sys_user_position', { user_id: id[name], position: 'udt_post', business_unit_id: 'bu_unit' })).answer,
      grant: (await http(token.delegate, 'POST', '/data/sys_user_permission_set', { user_id: id[name], permission_set: 'udt_extra', valid_until: at(DAY), reason: 'cover' })).answer,
    });
    expect(await give('current')).toEqual({ position: '201', grant: '201' });
    for (const name of OUTSIDE) {
      expect(await give(name), name).toEqual({ position: '403 DELEGATION_SCOPE_VIOLATION', grant: '403 DELEGATION_SCOPE_VIOLATION' });
    }

    await join('leaver');
    // What the delegate gave while the membership counted, the delegate removes after it ended.
    expect(await give('leaver')).toEqual({ position: '201', grant: '201' });
    expect((await http(admin, 'PATCH', `/data/sys_business_unit_member/${membership.leaver}`, { effective_to: at(-60_000) })).status).toBe(200);
    expect(await give('leaver'), 'after the end').toEqual({ position: '403 DELEGATION_SCOPE_VIOLATION', grant: '403 DELEGATION_SCOPE_VIOLATION' });
    for (const [table, where] of [
      ['sys_user_position', { user_id: id.leaver, position: 'udt_post' }],
      ['sys_user_permission_set', { user_id: id.leaver, permission_set: 'udt_extra' }],
    ] as const) {
      const [row] = await rows(table, where);
      expect((await http(token.delegate, 'DELETE', `/data/${table}/${row.id}`)).answer, table).toBe('200');
      expect(await rows(table, where), table).toEqual([]);
    }
  });

  it('a person who holds a position without a unit delegates it in a unit they belong to today', async () => {
    const hand = (name: Name) => http(token[name], 'POST', '/data/sys_user_position', {
      user_id: id.standin, position: 'udt_duty', delegated_from: id[name], business_unit_id: 'bu_unit', valid_until: at(DAY), reason: 'cover',
    });
    for (const name of OUTSIDE) expect((await hand(name)).status, name).toBe(403);
    const handed = await hand('current');
    expect(handed.status, JSON.stringify(handed.body)).toBe(201);
  });

  it('a date that passes with no write takes the shared record from the one and gives it to the other at once', async () => {
    const [record] = await rows('udt_doc', { stage: 'business_unit' });
    const passes = Date.now() + 8_000;
    await join('leaves', { effective_to: new Date(passes).toISOString() });
    await join('joins', { effective_from: new Date(passes).toISOString() });
    await until('the share of the person who leaves', async () => (await reads('leaves', 'udt_doc', record.id)) === '200');
    expect(await reads('joins', 'udt_doc', record.id)).toBe('404 RECORD_NOT_FOUND');
    expect(Date.now(), 'the share was read before the date passed').toBeLessThan(passes);

    await pause(passes - Date.now() + 50);
    // The grant names the unit, and who is in it is read with each request: no pass is waited for.
    const shared = async () => {
      expect(await reads('leaves', 'udt_doc', record.id)).toBe('404 RECORD_NOT_FOUND');
      expect(await reads('joins', 'udt_doc', record.id)).toBe('200');
      expect(await reads('current', 'udt_doc', record.id)).toBe('200');
    };
    await shared();
    // The primary unit is a column of the person: that one waits for the pass.
    expect(await primaryOf('leaves')).toBe('bu_unit');
    await runPass();
    await shared();
    expect(await primaryOf('leaves')).toBeNull();
    expect(await primaryOf('joins')).toBe('bu_unit');
  });

  it('a passed date that cannot be applied: the job runs in Setup say since when and for how many, until a run completes', async () => {
    // What the Setup entry Job Runs asks for: this job's runs, newest first.
    const lastRun = async (): Promise<{ status: string; error?: string }> => {
      const { status, body } = await http(admin, 'GET', `/data/sys_job_run?job_name=${JOB}&sort=-started_at&limit=1`);
      expect(status, JSON.stringify(body)).toBe(200);
      return (body.data ?? body).records[0];
    };
    await runPass();
    expect((await lastRun()).status).toBe('success');

    // An app's own rule on the user refuses the write of the primary unit.
    const passes = Date.now() + 3_000;
    await join('stuck', { effective_to: new Date(passes).toISOString() });
    await until('the primary unit of the person', async () => (await primaryOf('stuck')) === 'bu_unit');
    ql.registerHook('beforeUpdate', (ctx: any) => {
      if (JSON.stringify(ctx.input).includes(id.stuck)) throw new Error('refused by a rule of the app');
    }, { object: 'sys_user', packageId: 'test.refuses' });
    expect(Date.now(), 'the write was refused before the date passed').toBeLessThan(passes);
    await pause(passes - Date.now() + 50);
    const since = new Date(passes).toISOString().slice(0, 16).replace('T', ' ');
    for (let run = 0; run < 2; run++) {
      await runPass();
      const waiting = await lastRun();
      expect(waiting.status).toBe('failed');
      expect(waiting.error).toContain(`Waiting for 1 person since ${since} (UTC): `);
      for (const named of [id.stuck, membership.stuck, `udt.${posture}.stuck`]) expect(waiting.error).not.toContain(named);
    }
    const summary = async () => (await http(admin, 'GET', `/data/sys_job?name=${JOB}`)).body;
    expect(JSON.stringify(await summary())).toContain('"failures_in_a_row":2');

    ql.unregisterHooksByPackage('test.refuses');
    await runPass();
    expect(await lastRun()).toMatchObject({ status: 'success' });
    expect((await lastRun()).error ?? null).toBeNull();
    expect(JSON.stringify(await summary())).toContain('"failures_in_a_row":0');
    expect(await primaryOf('stuck')).toBeNull();
  });

  it('a delegated administrator gives nothing in a unit that is switched off nor below it, and takes away there', async () => {
    const VIOLATION = '403 DELEGATION_SCOPE_VIOLATION';
    const UNIT = { in_top: 'bu_top', in_middle: 'bu_middle', in_bottom: 'bu_bottom' } as const;
    await insert('sys_business_unit', { id: 'bu_top', name: 'UDT Top', kind: 'department', active: true });
    await insert('sys_business_unit', { id: 'bu_middle', name: 'UDT Middle', kind: 'department', active: true, parent_business_unit_id: 'bu_top' });
    await insert('sys_business_unit', { id: 'bu_bottom', name: 'UDT Bottom', kind: 'department', active: true, parent_business_unit_id: 'bu_middle' });
    for (const name of ['in_top', 'in_middle', 'in_bottom'] as const) {
      await insert('sys_business_unit_member', { business_unit_id: UNIT[name], user_id: id[name], is_primary: true });
    }
    const give = async (by: Name, name: keyof typeof UNIT) => {
      const position = await http(token[by], 'POST', '/data/sys_user_position', { user_id: id[name], position: 'udt_post', business_unit_id: UNIT[name] });
      const grant = await http(token[by], 'POST', '/data/sys_user_permission_set', { user_id: id[name], permission_set: 'udt_extra', valid_until: at(DAY), reason: 'cover' });
      return { position: position.answer, grant: grant.answer, said: [position, grant].map((a) => JSON.stringify(a.body)) };
    };
    const change = async (by: Name, table: string, name: keyof typeof UNIT, data: Record<string, unknown>) => {
      const [row] = await rows(table, { user_id: id[name], ...(table === 'sys_user_position' ? {} : { permission_set: 'udt_extra' }) });
      return (await http(token[by], 'PATCH', `/data/${table}/${row.id}`, data)).answer;
    };
    const remove = async (by: Name, table: string, name: keyof typeof UNIT) => {
      const [row] = await rows(table, { user_id: id[name], ...(table === 'sys_user_position' ? {} : { permission_set: 'udt_extra' }) });
      return (await http(token[by], 'DELETE', `/data/${table}/${row.id}`)).answer;
    };
    const explain = async (by: Name, name: Name) => (await http(token[by], 'GET', `/security/explain?object=udt_doc&operation=read&userId=${id[name]}`)).answer;
    const mayGive = async (by: Name) => {
      const { body } = await http(token[by], 'GET', '/security/my-delegable-scope');
      return { units: [...body.scopes[0].businessUnitIds].sort(), placeable: [...body.placeableBusinessUnitIds].sort(), positions: body.assignablePositions };
    };
    const switchMiddle = async (active: boolean) => expect((await http(admin, 'PATCH', '/data/sys_business_unit/bu_middle', { active })).status).toBe(200);

    // While every unit is on, each delegate gives what it takes away later.
    expect(await give('over_top', 'in_middle')).toMatchObject({ position: '201', grant: '201' });
    expect(await give('over_middle', 'in_bottom')).toMatchObject({ position: '201', grant: '201' });
    expect(await mayGive('over_middle')).toEqual({ units: ['bu_bottom', 'bu_middle'], placeable: ['bu_bottom', 'bu_middle'], positions: ['udt_post'] });

    await switchMiddle(false);
    for (const by of ['over_top', 'over_middle'] as const) {
      for (const name of ['in_middle', 'in_bottom'] as const) {
        const answer = await give(by, name);
        expect(answer, `${by} to ${name}`).toMatchObject({ position: VIOLATION, grant: VIOLATION });
        for (const said of answer.said) expect(/'UDT Middle' is switched off/.test(said), said).toBe(by === 'over_middle');
        expect(await explain(by, name), `${by} explains ${name}`).toBe('403 PERMISSION_DENIED');
      }
    }
    expect(await explain('over_top', 'in_top')).toBe('200');
    expect(await mayGive('over_top')).toEqual({ units: ['bu_top'], placeable: ['bu_top'], positions: ['udt_post'] });
    expect(await mayGive('over_middle')).toEqual({ units: [], placeable: [], positions: [] });

    // Out of the unit that is off a row moves; into it, or left in it, none does.
    expect(await change('over_top', 'sys_user_position', 'in_middle', { reason: 'renewed' })).toBe(VIOLATION);
    expect(await change('over_top', 'sys_user_position', 'in_middle', { user_id: id.in_top, business_unit_id: 'bu_top' })).toBe('200');
    expect(await change('over_top', 'sys_user_permission_set', 'in_middle', { user_id: id.in_top })).toBe('200');
    expect(await change('over_top', 'sys_user_position', 'in_top', { user_id: id.in_middle })).toBe(VIOLATION);
    expect(await change('over_top', 'sys_user_position', 'in_top', { business_unit_id: 'bu_bottom' })).toBe(VIOLATION);
    expect(await change('over_top', 'sys_user_permission_set', 'in_top', { user_id: id.in_bottom })).toBe(VIOLATION);
    // And what a delegate gave there it removes there, its own unit being the one that is off.
    for (const table of ['sys_user_position', 'sys_user_permission_set']) expect(await remove('over_middle', table, 'in_bottom'), table).toBe('200');

    await switchMiddle(true);
    expect(await give('over_middle', 'in_middle')).toMatchObject({ position: '201', grant: '201' });
    expect(await give('over_top', 'in_bottom')).toMatchObject({ position: '201', grant: '201' });
    expect(await mayGive('over_top')).toMatchObject({ placeable: ['bu_bottom', 'bu_middle', 'bu_top'] });
    expect(await explain('over_middle', 'in_bottom')).toBe('200');
  });
});
