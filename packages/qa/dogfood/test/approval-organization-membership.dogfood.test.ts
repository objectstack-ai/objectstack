// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0093 D8.1] Who decides on a request is a member of its organization —
 * and so is who continues a paused run of it and who reads its notices.
 *
 * Measured over the real doors of a booted app, once per posture: `single`
 * (the default boot) and the walled `isolated` and `group`. Each leg has the same people:
 *
 *   - `stays` and `partner` hold the approver position and stay members,
 *     `partner` with the membership role `external`;
 *   - `boss` administers the organization;
 *   - three more hold the same position, submit a request and start a screen
 *     flow while they are members, and then their membership ends. They come
 *     back in the three standings a person can hold outside an organization:
 *     member of no organization, member of another and active in it, member of
 *     another with no active organization.
 *
 * Every refusal below is measured against the same person's own reading while
 * a member (the first test) and against a current member at the same door (the
 * controls).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { StorageServicePlugin } from '@objectstack/service-storage';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack, defineFlow } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';

type Row = Record<string, any>;
const SYS = { context: { isSystem: true } } as const;
const PASSWORD = 'Member!Pass123';
const POSITION = 'amb_desk';

/** The people whose membership ends, by the standing they come back in. */
const LEAVERS = {
  none: 'a member of no organization',
  other: 'a member of another organization, active in it',
  idle: 'a member of another organization, with none active',
} as const;
type Leaver = keyof typeof LEAVERS;
const LEAVING = Object.keys(LEAVERS) as Leaver[];
const APPROVERS = ['stays', 'partner', ...LEAVING] as const;
const PEOPLE = ['boss', ...APPROVERS] as const;
type Who = (typeof PEOPLE)[number];
const mail = (who: string) => `amb.${who}@example.com`;

/** One sheet object and one approval flow per way of naming the approvers. */
const SHEETS = { position: 'amb_position_sheet', user: 'amb_user_sheet' } as const;
type Sheet = keyof typeof SHEETS;
const SCREEN = 'amb_ask';
const LANDED = 'amb_landed';

const sheetObject = (name: string) => ObjectSchema.create({
  name, label: name, pluralLabel: name, sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name', required: true }), stage: Field.text({ label: 'Stage' }) },
});
const approvalFlow = (sheet: Sheet) => defineFlow({
  name: `${SHEETS[sheet]}_flow`, label: `${sheet} approval`, description: 'One approval step for a new sheet.',
  type: 'autolaunched', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'On Create', config: { objectName: SHEETS[sheet], triggerType: 'record-after-create' } },
    { id: 'gate', type: 'approval', label: 'Gate', config: {
      behavior: 'first_response', lockRecord: false,
      approvers: sheet === 'position' ? [{ type: 'position', value: POSITION }] : APPROVERS.map((who) => ({ type: 'user', value: mail(who) })),
    } },
    { id: 'rework', type: 'approval_revise', label: 'Awaiting Revision' },
    { id: 'ok', type: 'update_record', label: 'Mark approved', config: { objectName: SHEETS[sheet], filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { stage: 'approved' } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'gate' },
    { id: 'e2', source: 'gate', target: 'ok', label: 'approve' },
    { id: 'e3', source: 'gate', target: 'end', label: 'reject' },
    { id: 'e4', source: 'gate', target: 'rework', label: 'revise' },
    { id: 'e5', source: 'rework', target: 'gate', label: 'resubmit', type: 'back' },
    { id: 'e6', source: 'ok', target: 'end' },
  ],
} as never);
/** A screen the starter answers; the answer lands as a record. */
const screenFlow = defineFlow({
  name: SCREEN, label: 'Ask', description: 'One screen, then one record.', type: 'screen', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'ask', type: 'screen', label: 'Ask', config: { title: 'Ask', fields: [{ name: 'comment', label: 'Comment', type: 'text' }] } },
    { id: 'land', type: 'create_record', label: 'Land', config: { objectName: LANDED, fields: { name: { dialect: 'cel', source: 'comment' } } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'land' }, { id: 'e3', source: 'land', target: 'end' }],
} as never);

const app = defineStack({
  manifest: { id: 'com.dogfood.amb', namespace: 'amb', version: '0.0.0', type: 'app', name: 'Approval membership', description: 'Two approval flows and one screen flow.' },
  requires: ['automation', 'triggers'],
  objects: [sheetObject(SHEETS.position), sheetObject(SHEETS.user), sheetObject(LANDED)],
  flows: [approvalFlow('position'), approvalFlow('user'), screenFlow],
} as never);

const READ = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false };
const WRITE = { ...READ, allowCreate: true, allowEdit: true };
const everyone = PermissionSetSchema.parse({
  name: 'amb_everyone', label: 'Everyone',
  objects: {
    [SHEETS.position]: WRITE, [SHEETS.user]: WRITE, [LANDED]: WRITE,
    sys_approval_request: READ, sys_approval_action: READ, sys_file: { ...READ, allowCreate: true },
  },
});

describe.each(['single', 'isolated', 'group'] as const)(
  'who decides on a request, continues a run or reads a notice of an organization is a member of it — posture `%s`',
  (posture) => {
    let stack: VerifyStack;
    let ql: any;
    let approvals: any;
    let storageRoot: string;
    let organizationId = '';
    let adminToken = '';
    const previousMembershipPolicy = process.env.OS_AUTH_MEMBERSHIP_POLICY;
    const previousPosture = process.env.OS_TENANCY_POSTURE;
    const ids = {} as Record<Who, string>;
    const tokens = {} as Record<Who, string>;
    /** Per leaver: a request they are an approver of, one they submitted, their run, a file on the thread, their link. */
    const held = {} as Record<Leaver, { request: string; submitted: string; run: string; file: string; link: string }>;
    const whileMember = {} as Record<Leaver, Row>;

    const find = async (object: string, where: Row): Promise<Row[]> => ql.find(object, { where, limit: 500, ...SYS });
    const one = async (object: string, id: string): Promise<Row> => (await find(object, { id }))[0];
    async function http(token: string, method: string, path: string, body?: unknown) {
      const res = await stack.apiAs(token, method, path, body as never);
      const text = await res.text();
      let json: any;
      try { json = JSON.parse(text); } catch { json = text; }
      return { status: res.status, body: json, text, code: json?.code ?? json?.error?.code };
    }
    const rowsOf = (body: any): Row[] => body?.records ?? body?.data?.records ?? (Array.isArray(body?.data) ? body.data : []);
    const act = (token: string, request: string, verb: string, body: Row = {}) =>
      http(token, 'POST', `/approvals/requests/${request}/${verb}`, { comment: `${verb} of ${posture}`, ...body });
    const slateOf = (request: Row): string[] =>
      (Array.isArray(request.pending_approvers) ? request.pending_approvers : String(request.pending_approvers ?? '').split(','))
        .filter(Boolean).map((slot: string) => PEOPLE.find((who) => ids[who] === slot || mail(who) === slot) ?? slot).sort();

    async function openRequest(token: string, sheet: Sheet, name: string): Promise<Row> {
      const created = await http(token, 'POST', `/data/${SHEETS[sheet]}`, { name, stage: 'draft' });
      expect(created.status, created.text).toBe(201);
      const recordId = String(created.body.id ?? created.body.record?.id ?? created.body.data?.id);
      for (let i = 0; i < 100; i++) {
        const [request] = await find('sys_approval_request', { object_name: SHEETS[sheet], record_id: recordId });
        if (request) return request;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`no request opened for ${name}`);
    }
    async function membership(userId: string): Promise<Row> {
      for (let i = 0; i < 60; i++) {
        const [row] = await find('sys_member', { user_id: userId, organization_id: organizationId });
        if (row) return row;
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error(`no membership appeared for ${userId}`);
    }
    async function upload(token: string, name: string): Promise<string> {
      const { body, text } = await http(token, 'POST', '/storage/upload/presigned', { filename: name, mimeType: 'text/plain', size: 5, scope: 'attachments' });
      expect(body?.data?.fileId, text).toBeTruthy();
      await stack.raw(String(body.data.uploadUrl).replace(/^https?:\/\/[^/]+/, ''), {
        method: 'PUT', headers: body.data.headers ?? { 'content-type': 'text/plain' }, body: 'hello',
      });
      expect((await http(token, 'POST', '/storage/upload/complete', { fileId: body.data.fileId })).status).toBe(200);
      return String(body.data.fileId);
    }
    const inbox = async (token: string) => {
      const { body, status } = await http(token, 'GET', '/notifications?limit=50');
      const data = body?.data ?? body;
      return { status, listed: (data?.notifications ?? []).length as number, unread: data?.unreadCount as number };
    };
    /** Everything `who` is served about the request they hold a slot on, by every read door. */
    async function readings(token: string, who: Leaver): Promise<Row> {
      const { request, file, run } = held[who];
      const mine = await http(token, 'GET', `/approvals/requests?status=pending&approverId=${ids[who]}&limit=1`);
      return {
        read: (await http(token, 'GET', `/approvals/requests/${request}`)).status,
        history: rowsOf((await http(token, 'GET', `/approvals/requests/${request}/actions`)).body).length > 0,
        listed: rowsOf((await http(token, 'GET', '/approvals/requests')).body).length > 0,
        searched: rowsOf((await http(token, 'GET', `/approvals/requests?q=${encodeURIComponent(`held by ${who}`)}`)).body).length > 0,
        waiting: Number(mine.body?.total ?? 0) > 0,
        file: (await http(token, 'GET', `/storage/files/${file}/url`)).status === 200,
        dataRequest: (await http(token, 'GET', `/data/sys_approval_request/${request}`)).status === 200,
        dataRequests: rowsOf((await http(token, 'GET', '/data/sys_approval_request?limit=50')).body).length > 0,
        dataActions: rowsOf((await http(token, 'GET', '/data/sys_approval_action?limit=50')).body).length > 0,
        screen: (await http(token, 'GET', `/automation/${SCREEN}/runs/${run}/screen`)).status,
        inbox: await inbox(token),
      };
    }

    beforeAll(async () => {
      if (posture !== 'single') process.env.OS_AUTH_MEMBERSHIP_POLICY = 'invite-only';
      if (posture === 'group') process.env.OS_TENANCY_POSTURE = 'group';
      storageRoot = mkdtempSync(join(tmpdir(), 'amb-'));
      stack = await bootStack(app as never, {
        automation: true,
        ...(posture === 'single' ? {} : { multiTenant: 'posture-only' }),
        security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, everyone], fallbackPermissionSet: everyone.name }),
        extraPlugins: [
          new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin(),
          new StorageServicePlugin({ adapter: 'local', local: { rootDir: storageRoot }, bindToSettings: false } as never),
        ],
      } as never);
      ql = await stack.kernel.getServiceAsync('objectql');
      approvals = await stack.kernel.getServiceAsync('approvals');
      adminToken = await stack.signIn();
      const adminId = String((await find('sys_user', { email: 'admin@objectos.ai' }))[0].id);
      if (posture === 'single') {
        organizationId = String((await find('sys_organization', { slug: 'default' }))[0].id);
      } else {
        organizationId = String((await ql.insert('sys_organization', { name: 'Amb', slug: 'amb' }, SYS)).id);
        await ql.insert('sys_member', { user_id: adminId, organization_id: organizationId, role: 'owner' }, SYS);
        adminToken = await stack.signIn();
      }
      const elsewhere = String((await ql.insert('sys_organization', { name: 'Elsewhere', slug: 'amb-elsewhere' }, SYS)).id);

      for (const who of PEOPLE) {
        await stack.signUp(mail(who), PASSWORD, who);
        ids[who] = String((await find('sys_user', { email: mail(who) }))[0].id);
        const role = who === 'boss' ? 'admin' : who === 'partner' ? 'external' : 'member';
        if (posture !== 'single') await ql.insert('sys_member', { user_id: ids[who], organization_id: organizationId, role }, SYS);
        const row = await membership(ids[who]);
        if (row.role !== role) await ql.update('sys_member', { role }, { where: { id: row.id }, ...SYS });
        await ql.insert('sys_user_permission_set', { user_id: ids[who], permission_set: everyone.name, organization_id: organizationId }, SYS);
        if (who !== 'boss') await ql.insert('sys_user_position', { user_id: ids[who], position: POSITION, organization_id: organizationId }, SYS);
        tokens[who] = await stack.signIn(mail(who), PASSWORD);
      }

      // While every one of them is a member.
      for (const who of LEAVING) {
        const request = String((await openRequest(tokens.stays, 'position', `held by ${who}`)).id);
        const submitted = String((await openRequest(tokens[who], 'user', `submitted by ${who}`)).id);
        const file = await upload(tokens.stays, `${who}.txt`);
        const comment = await act(tokens.stays, request, 'comment', { attachments: [file] });
        expect(comment.status, comment.text).toBe(200);
        const started = await http(tokens[who], 'POST', `/automation/${SCREEN}/trigger`, {});
        const run = String(started.body?.data?.runId ?? started.body?.runId ?? '');
        expect(run, started.text).not.toBe('');
        held[who] = { request, submitted, run, file, link: (await approvals.issueActionTokens(request, ids[who])).approve };
        whileMember[who] = await readings(tokens[who], who);
      }

      // Their membership of the organization ends, and they come back.
      for (const who of LEAVING) {
        if (who !== 'none') await ql.insert('sys_member', { user_id: ids[who], organization_id: elsewhere, role: 'member' }, SYS);
        const row = await membership(ids[who]);
        const removed = await http(adminToken, 'POST', '/auth/organization/remove-member', { memberIdOrEmail: String(row.id), organizationId });
        expect(removed.status, removed.text).toBe(200);
        tokens[who] = await stack.signIn(mail(who), PASSWORD);
        if (who !== 'none') {
          const active = await http(tokens[who], 'POST', '/auth/organization/set-active', { organizationId: who === 'other' ? elsewhere : null });
          expect(active.status, active.text).toBe(200);
        }
        const context = (await stack.contextFor(tokens[who])) as Row;
        expect([context.tenantId ?? null, context.accessible_org_ids])
          .toEqual([who === 'other' ? elsewhere : null, who === 'none' ? [] : [elsewhere]]);
      }
    }, 300_000);

    afterAll(async () => {
      await stack?.stop?.();
      if (storageRoot) rmSync(storageRoot, { recursive: true, force: true });
      if (previousMembershipPolicy === undefined) delete process.env.OS_AUTH_MEMBERSHIP_POLICY;
      else process.env.OS_AUTH_MEMBERSHIP_POLICY = previousMembershipPolicy;
      if (previousPosture === undefined) delete process.env.OS_TENANCY_POSTURE;
      else process.env.OS_TENANCY_POSTURE = previousPosture;
    });

    it('CONTROL: the posture is the one named, and while a member each of them is served at every read door', async () => {
      const tenancy = await stack.kernel.getServiceAsync<{ posture: string; degraded: boolean }>('tenancy');
      expect(tenancy).toMatchObject({ posture, degraded: false });
      for (const who of LEAVING) {
        expect(whileMember[who], who).toEqual({
          read: 200, history: true, listed: true, searched: true, waiting: true, file: true,
          dataRequest: true, dataRequests: true, dataActions: true, screen: 200,
          inbox: { status: 200, listed: expect.any(Number), unread: expect.any(Number) },
        });
        expect(whileMember[who].inbox.listed, who).toBeGreaterThan(0);
        expect(whileMember[who].inbox.unread, who).toBeGreaterThan(0);
      }
    });

    describe.each(LEAVING)('%s', (who) => {
      it(`${LEAVERS[who]}: no read door serves the organization's requests, runs or notices`, async () => {
        expect(await readings(tokens[who], who)).toEqual({
          read: 404, history: false, listed: false, searched: false, waiting: false, file: false,
          dataRequest: false, dataRequests: false, dataActions: false, screen: 403,
          inbox: { status: 200, listed: 0, unread: 0 },
        });
        expect((await http(tokens[who], 'GET', `/approvals/requests/${held[who].submitted}`)).status, 'the request they submitted').toBe(404);
      });

      it(`${LEAVERS[who]}: no door acts on the organization's requests, and nothing changes`, async () => {
        const { request, submitted, link } = held[who];
        const state = async () => JSON.stringify([
          await one('sys_approval_request', request), await one('sys_approval_request', submitted),
          (await find('sys_approval_action', { request_id: request })).length, (await find('sys_approval_action', { request_id: submitted })).length,
          (await find('sys_approval_token', { request_id: request })).map((t) => t.consumed_at ?? null),
        ]);
        const before = await state();
        for (const id of [request, submitted]) {
          for (const [verb, body] of [
            ['comment'], ['request-info'], ['remind'], ['reassign', { to: ids.stays }], ['revise'], ['recall'], ['reject'], ['approve'],
          ] as Array<[string, Row?]>) {
            const answer = await act(tokens[who], id, verb, body);
            expect([verb, answer.status, answer.code], answer.text).toEqual([verb, 404, 'REQUEST_NOT_FOUND']);
          }
        }
        for (const action of ['approval_approve', 'approval_reject', 'approval_reassign']) {
          const answer = await http(tokens[who], 'POST', `/actions/sys_approval_request/${action}`, {
            recordId: request, params: action === 'approval_reassign' ? { to: ids.stays } : { comment: 'from the action door' },
          });
          expect(answer.status, `${action}: ${answer.text}`).toBeGreaterThanOrEqual(400);
        }
        // The link's page, rendered and redeemed: it names nothing of the request.
        const row = await one('sys_approval_request', request);
        for (const page of [
          await stack.raw(`/api/v1/approvals/act?token=${encodeURIComponent(link)}`),
          await stack.raw('/api/v1/approvals/act', {
            method: 'POST', body: `token=${encodeURIComponent(link)}`,
            headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://localhost:3000' },
          }),
        ]) {
          const html = await page.text();
          expect(html).toContain('no longer pending');
          for (const named of [row.record_id, SHEETS.position, 'Requester', 'Step']) expect(html, String(named)).not.toContain(String(named));
        }
        expect(await approvals.peekActionToken(link)).toEqual({ ok: false, reason: 'not_pending' });
        expect(await state()).toBe(before);
      });

      it(`${LEAVERS[who]}: does not continue the run they started`, async () => {
        const path = `/automation/${SCREEN}/runs/${held[who].run}/resume`;
        const answer = await http(tokens[who], 'POST', path, { inputs: { comment: `answered by ${who}` } });
        expect(answer.status, answer.text).toBe(403);
        expect(await find(LANDED, { name: `answered by ${who}` })).toEqual([]);
        // The run is still parked.
        expect(await find('sys_automation_run', { id: held[who].run })).toHaveLength(1);
      });
    });

    it('a new slate names the current members alone, by position and by user', async () => {
      for (const sheet of ['position', 'user'] as const) {
        const request = await openRequest(tokens.stays, sheet, `opened later, by ${sheet}`);
        expect(request.organization_id).toBe(organizationId);
        expect(slateOf(request), sheet).toEqual(['partner', 'stays']);
      }
    });

    it('CONTROL: the organization\'s administrator sees the slot that stayed and reassigns it, and a current member decides', async () => {
      const { request } = held.none;
      const seen = await http(tokens.boss, 'GET', `/approvals/requests/${request}`);
      expect(seen.status, seen.text).toBe(200);
      expect(slateOf(await one('sys_approval_request', request))).toEqual([...APPROVERS].sort());
      const back = await act(tokens.boss, request, 'reassign', { from: ids.stays, to: ids.other });
      expect([back.status, back.code], back.text).toEqual([400, 'VALIDATION_FAILED']);
      const moved = await act(tokens.boss, request, 'reassign', { from: ids.none, to: ids.boss });
      expect(moved.status, moved.text).toBe(200);
      expect(slateOf(await one('sys_approval_request', request))).toEqual([...APPROVERS.filter((w) => w !== 'none'), 'boss'].sort());

      for (const [who, decided] of [['stays', held.none.request], ['partner', held.other.request]] as const) {
        const answer = await act(tokens[who], decided, 'approve');
        expect(answer.status, answer.text).toBe(200);
        const row = await one('sys_approval_request', decided);
        expect(row.status, who).toBe('approved');
        expect((await one(SHEETS.position, String(row.record_id))).stage, who).toBe('approved');
      }
      // The link of a current member decides too.
      const open = String((await openRequest(tokens.stays, 'position', 'decided by link')).id);
      const { approve } = await approvals.issueActionTokens(open, ids.stays);
      expect(await approvals.redeemActionToken(approve)).toMatchObject({ ok: true });
    });

    it('CONTROL: a current member continues the run they started, and platform standing decides without a membership', async () => {
      const started = await http(tokens.stays, 'POST', `/automation/${SCREEN}/trigger`, {});
      const resumed = await http(tokens.stays, 'POST', `/automation/${SCREEN}/runs/${started.body?.data?.runId}/resume`, { inputs: { comment: 'answered by stays' } });
      expect(resumed.status, resumed.text).toBe(200);
      expect(await find(LANDED, { name: 'answered by stays' })).toHaveLength(1);

      const adminId = String((await find('sys_user', { email: 'admin@objectos.ai' }))[0].id);
      await ql.delete('sys_member', { where: { user_id: adminId, organization_id: organizationId }, multi: true, ...SYS });
      const token = await stack.signIn();
      expect((await stack.contextFor(token) as Row).posture).toBe('PLATFORM_ADMIN');
      const answer = await act(token, held.idle.request, 'approve');
      expect(answer.status, answer.text).toBe(200);
      expect((await one('sys_approval_request', held.idle.request)).status).toBe('approved');
    });
  },
);
