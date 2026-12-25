// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44501 · ruling 7402324742 on #39485; ruling 6429330267, letter A] The
// approver a pending step waits on opens the one record the request is about
// when that record is a `controlled_by_parent` detail of a master they cannot
// read: on a real boot, holding a grant on the object or none.
//
// ## Why this is pinned here
//
// A `controlled_by_parent` record is read through its master and record sharing
// imposes nothing on it, so the pending-approver disjunct of the sharing filter
// (`approval-pending-approver-record-read`) never reached it, and the admission
// beside the object grant (`approval-pending-approver-no-object-read-39485`)
// was ANDed with the parent-derived scope. The real shape is an invoice request
// under an account, approved by someone who works on other accounts.
//
// ## What is asserted
//
//   - while the step is pending each approver reads the record by id, in the
//     list and in a list filtered on the field that names them, downloads its
//     attachment and reads its comments;
//   - nothing else opens: another request of the same account, the account;
//   - read only: an edit and a delete are refused and nothing lands, and so is
//     an export, by an approver whose sets carry no export grant;
//   - a colleague with the same grants, on no slate, reads nothing;
//   - the read ends with the step: decided, recalled, or handed to someone else.
//
// Fixtures are synthetic. The doors are the REST doors of a real boot.

import { describe, it, expect } from 'vitest';
import { mkdtempSync, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { StorageServicePlugin } from '@objectstack/service-storage';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { defineStack, defineFlow } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { catalogPermissionSet } from './catalog-permission-set.js';

const ACCOUNT = 'apcp_account';
const REQUEST = 'apcp_request';
const SYS = { context: { isSystem: true } } as const;

const SUBMITTER = 'apcp-submitter@verify.test';
/** On step one's slate; holds read and edit on requests, and read on accounts. */
const HOLDER = 'apcp-holder@verify.test';
/** On step one's slate; no set they hold names either object. */
const NO_GRANT = 'apcp-no-grant@verify.test';
/** Step two's slate. */
const SECOND = 'apcp-second@verify.test';
/** On no slate; holds exactly what the holder holds. */
const COLLEAGUE = 'apcp-colleague@verify.test';

const account = ObjectSchema.create({
  name: ACCOUNT,
  label: 'Reviewed Account',
  pluralLabel: 'Reviewed Accounts',
  sharingModel: 'private',
  fields: { name: Field.text({ label: 'Name', required: true }) },
});
const request = ObjectSchema.create({
  name: REQUEST,
  label: 'Reviewed Request',
  pluralLabel: 'Reviewed Requests',
  sharingModel: 'controlled_by_parent',
  enable: { files: true },
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    approver_email: Field.text({ label: 'Approver' }),
    account: Field.masterDetail(ACCOUNT, { label: 'Account', required: true }),
  },
});

const flow = defineFlow({
  name: `${REQUEST}_flow`,
  label: 'Request approval',
  description: 'Fires on insert and opens two approval steps in turn.',
  type: 'autolaunched',
  status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'On Create', config: { objectName: REQUEST, triggerType: 'record-after-create' } },
    {
      id: 'first',
      type: 'approval',
      label: 'First',
      config: { approvers: [{ type: 'user', value: HOLDER }, { type: 'user', value: NO_GRANT }], behavior: 'first_response', lockRecord: false },
    },
    {
      id: 'second',
      type: 'approval',
      label: 'Second',
      config: { approvers: [{ type: 'user', value: SECOND }], behavior: 'first_response', lockRecord: false },
    },
    { id: 'approved', type: 'end', label: 'Approved' },
    { id: 'rejected', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'first' },
    { id: 'e2', source: 'first', target: 'second', label: 'approve' },
    { id: 'e3', source: 'first', target: 'rejected', label: 'reject' },
    { id: 'e4', source: 'second', target: 'approved', label: 'approve' },
    { id: 'e5', source: 'second', target: 'rejected', label: 'reject' },
  ],
});

const stackConfig = defineStack({
  manifest: {
    id: 'com.dogfood.approval-pending-approver-controlled-by-parent',
    namespace: 'apcp',
    version: '0.0.0',
    type: 'app',
    name: 'Pending Approver Of A Detail Fixture',
    description: 'A two-step approval flow on a detail whose master the approvers cannot read.',
  },
  // ADR-0097: the `record-after-create` start node needs the trigger capability.
  requires: ['automation', 'triggers'],
  objects: [account, request],
  flows: [flow],
});

const READ_ONLY = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } as const;
const SYSTEM_READS = { sys_approval_request: READ_ONLY, sys_attachment: READ_ONLY, sys_file: READ_ONLY, sys_comment: READ_ONLY };

const noGrantSet: PermissionSet = PermissionSetSchema.parse({
  name: 'apcp_no_grant',
  label: 'Detail approver fixture: no grant on either object',
  objects: SYSTEM_READS,
});
const holderSet: PermissionSet = PermissionSetSchema.parse({
  name: 'apcp_holder',
  label: 'Detail approver fixture: works on requests',
  objects: { ...SYSTEM_READS, [ACCOUNT]: READ_ONLY, [REQUEST]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
});
const submitterSet: PermissionSet = PermissionSetSchema.parse({
  name: 'apcp_submitter',
  label: 'Detail approver fixture: submitter',
  objects: {
    sys_approval_request: READ_ONLY,
    [ACCOUNT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
    [REQUEST]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true },
    sys_attachment: { allowRead: true, allowCreate: true, allowEdit: false, allowDelete: false },
    sys_file: { allowRead: true, allowCreate: true, allowEdit: false, allowDelete: false },
    sys_comment: { allowRead: true, allowCreate: true, allowEdit: false, allowDelete: false },
  },
});

/** Drive the real presigned three-step upload; returns the file id. */
async function uploadFile(stack: VerifyStack, token: string, name: string): Promise<string> {
  const presign = await stack.api('/storage/upload/presigned', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ filename: name, mimeType: 'text/plain', size: 5, scope: 'attachments' }),
  });
  expect(presign.status, `presign: ${await presign.clone().text()}`).toBe(200);
  const { data } = (await presign.json()) as any;
  const put = await stack.raw(String(data.uploadUrl).replace(/^https?:\/\/[^/]+/, ''), {
    method: 'PUT',
    headers: data.headers ?? { 'content-type': 'text/plain' },
    body: 'hello',
  });
  expect(put.status, 'raw PUT').toBeLessThan(300);
  const complete = await stack.api('/storage/upload/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ fileId: data.fileId }),
  });
  expect(complete.status, `complete: ${await complete.clone().text()}`).toBe(200);
  return String(data.fileId);
}

describe('[#44501] the pending approver opens the detail record under review, whatever master it stands under', () => {
  it(
    'reads the record, its attachment and its comments while the step is pending, nothing else, and loses them however the step ends',
    async () => {
      const rootDir = mkdtempSync(join(tmpdir(), 'apcp-dogfood-'));
      const stack = await bootStack(stackConfig as unknown as Parameters<typeof bootStack>[0], {
        automation: true,
        security: new SecurityPlugin({
          defaultPermissionSets: [...securityDefaultPermissionSets, noGrantSet, holderSet, submitterSet],
          fallbackPermissionSet: noGrantSet.name,
        }),
        extraPlugins: [
          new RecordChangeTriggerPlugin(),
          new ApprovalsServicePlugin(),
          new StorageServicePlugin({ adapter: 'local', local: { rootDir }, bindToSettings: false }),
          new AuditPlugin(),
        ],
      });
      try {
        const ql: any = await stack.kernel.getServiceAsync('objectql');
        const idOf = async (email: string): Promise<string> =>
          String((await ql.findOne('sys_user', { where: { email }, context: SYS.context }))?.id ?? '');
        const enrol = async (email: string, set: string): Promise<string> => {
          const token = await stack.signUp(email);
          expect(await catalogPermissionSet(ql, set), `${set} is served by the catalog`).toBeTruthy();
          await ql.insert('sys_user_permission_set', { user_id: await idOf(email), permission_set: set }, SYS);
          return token;
        };
        const submitter = await enrol(SUBMITTER, submitterSet.name);
        const holder = await enrol(HOLDER, holderSet.name);
        const noGrant = await enrol(NO_GRANT, noGrantSet.name);
        await enrol(SECOND, noGrantSet.name);
        const colleague = await enrol(COLLEAGUE, holderSet.name);

        const create = async (object: string, data: Record<string, unknown>): Promise<string> => {
          const res = await stack.apiAs(submitter, 'POST', `/data/${object}`, data);
          expect(res.status, await res.clone().text()).toBe(201);
          const made = (await res.json()) as { id?: string; record?: { id?: string } };
          return String(made.id ?? made.record?.id ?? '');
        };
        const stepOf = async (recordId: string): Promise<string> => {
          const rows = await ql.find('sys_approval_request', { where: { object_name: REQUEST, record_id: recordId, status: 'pending' }, context: SYS.context });
          expect(rows.length, `a step is pending on ${recordId}`).toBe(1);
          return String(rows[0].id);
        };
        const act = async (token: string, recordId: string, verb: string, input: Record<string, unknown> = {}) => {
          const res = await stack.apiAs(token, 'POST', `/approvals/requests/${await stepOf(recordId)}/${verb}`, input);
          expect(res.status, `${verb}: ${await res.clone().text()}`).toBe(200);
        };
        const readStatus = async (token: string, object: string, id: string): Promise<number> =>
          (await stack.apiAs(token, 'GET', `/data/${object}/${encodeURIComponent(id)}`)).status;
        const rowsOf = async (token: string, path: string): Promise<any[] | number> => {
          const res = await stack.apiAs(token, 'GET', path);
          if (res.status !== 200) return res.status;
          const list = (await res.json()) as { records?: any[]; data?: any[] };
          return list.records ?? list.data ?? [];
        };
        const listIds = async (token: string, query = ''): Promise<string[] | number> => {
          const rows = await rowsOf(token, `/data/${REQUEST}${query}`);
          return Array.isArray(rows) ? rows.map((r) => String(r.id)).sort() : rows;
        };
        const downloadStatus = async (token: string, fileId: string): Promise<number> =>
          (await stack.apiAs(token, 'GET', `/storage/files/${fileId}/url`)).status;
        const comments = async (token: string, recordId: string): Promise<string[] | number> => {
          const rows = await rowsOf(token, `/data/sys_comment?thread_id=${encodeURIComponent(`${REQUEST}:${recordId}`)}`);
          return Array.isArray(rows) ? rows.map((r) => String(r.body)) : rows;
        };

        const accountId = await create(ACCOUNT, { name: 'The account' });
        const open = (name: string) => create(REQUEST, { name, account: accountId, approver_email: HOLDER });
        const review = await open('under review');
        const sibling = await open('moved on');
        const fileId = await uploadFile(stack, submitter, 'review.txt');
        const attached = await stack.apiAs(submitter, 'POST', '/data/sys_attachment', {
          parent_object: REQUEST, parent_id: review, file_id: fileId, file_name: 'review.txt', mime_type: 'text/plain', size: 5,
        });
        expect(attached.status, await attached.clone().text()).toBeLessThan(300);
        const commented = await stack.apiAs(submitter, 'POST', '/data/sys_comment', { thread_id: `${REQUEST}:${review}`, body: 'please look' });
        expect(commented.status, await commented.clone().text()).toBe(201);
        // The sibling's step moves on, so it waits on neither approver.
        await act(holder, sibling, 'approve');

        // The scene: the colleague holds what the holder holds, and reads nothing.
        expect(await readStatus(submitter, REQUEST, review)).toBe(200);
        expect(await readStatus(colleague, REQUEST, review)).toBe(404);
        expect(await listIds(colleague)).toEqual([]);

        const exportOf = async (token: string, query = ''): Promise<{ status: number; text: string }> => {
          const res = await stack.apiAs(token, 'GET', `/data/${REQUEST}/export${query}`);
          return { status: res.status, text: await res.text() };
        };
        // The export door's control: an export grant of one's own carries the record out.
        const own = await exportOf(submitter);
        expect(own.status, own.text).toBe(200);
        expect(own.text).toContain('under review');

        const filtered = `?approver_email=${encodeURIComponent(HOLDER)}`;
        for (const [who, token] of [['the holder', holder], ['the approver with no grant', noGrant]] as const) {
          // Soft, so a red run names every door that refuses, not the first.
          expect.soft(await readStatus(token, REQUEST, review), `${who} opens the record`).toBe(200);
          expect.soft(await listIds(token), `${who} lists it alone`).toEqual([review]);
          expect.soft(await listIds(token, filtered), `${who} finds it by the approver field`).toEqual([review]);
          expect.soft(await downloadStatus(token, fileId), `${who} downloads its attachment`).toBe(200);
          expect.soft(await comments(token, review), `${who} reads its comments`).toEqual(['please look']);
          // Nothing else opens.
          expect(await readStatus(token, REQUEST, sibling), `${who}: another request of the account`).toBeGreaterThanOrEqual(400);
          expect(await readStatus(token, ACCOUNT, accountId), `${who}: the account`).toBeGreaterThanOrEqual(400);
          // Read only.
          expect((await stack.apiAs(token, 'PATCH', `/data/${REQUEST}/${review}`, { name: 'edited' })).status, `${who} edits`).toBe(403);
          expect((await stack.apiAs(token, 'DELETE', `/data/${REQUEST}/${review}`)).status, `${who} deletes`).toBe(403);
          // Reading it is no export right: neither approver's sets grant one.
          for (const query of ['', filtered]) {
            const exported = await exportOf(token, query);
            expect(exported.status, `${who} exports: ${exported.text}`).toBe(403);
            expect(exported.text).not.toContain('under review');
          }
        }
        expect((await ql.findOne(REQUEST, { where: { id: review }, context: SYS.context }))?.name).toBe('under review');

        // The read ends with the step, however it ends.
        const recalled = await open('to be recalled');
        const handedOver = await open('to be handed over');
        expect(await listIds(holder)).toEqual([review, recalled, handedOver].sort());
        await act(submitter, recalled, 'recall');
        expect(await listIds(holder), 'recalled').toEqual([review, handedOver].sort());
        await act(holder, handedOver, 'reassign', { from: HOLDER, to: await idOf(COLLEAGUE) });
        expect(await listIds(holder), 'handed to a colleague').toEqual([review]);
        expect(await listIds(colleague), 'the colleague reads what now waits on them').toEqual([handedOver]);
        await act(holder, review, 'reject', { comment: 'Over budget.' });
        expect(await listIds(holder), 'decided').toEqual([]);
        for (const token of [holder, noGrant]) {
          expect(await readStatus(token, REQUEST, review)).toBeGreaterThanOrEqual(400);
          expect(await downloadStatus(token, fileId)).toBe(403);
          expect(await comments(token, review)).toEqual([]);
        }
      } finally {
        await stack.stop();
        await fs.rm(rootDir, { recursive: true, force: true });
      }
    },
    180_000,
  );
});
