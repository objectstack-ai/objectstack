// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44501 · ruling 8067048813] The approver a pending step waits on reads the
// details directly under the one record the request is about, with no grant on
// the detail object, while the step waits: an invoice request with its tax
// lines, where the request alone tells the approver too little to decide.
//
// The record itself is `approval-pending-approver-controlled-by-parent-44501`'s
// and `approval-pending-approver-no-object-read-39485`'s. This file is about
// what hangs off it, for a record under review of either sharing model that
// hides it from the approver: `controlled_by_parent` under an account they
// cannot read, and `private`.
//
// ## What is asserted
//
//   - while the step is pending the approver reads the record's lines by id, in
//     the list and in a list filtered on the record;
//   - the same rows and no other through the global search and over MCP;
//   - nothing else opens: a line of another record of the same object, and what
//     hangs off a line (one level only);
//   - read only: an edit, a delete, a new line and an export are refused and
//     nothing lands;
//   - a line's attachments and comments follow the read of the line, as those
//     of any record do, and stay as they are: the approver downloads and reads
//     them, may add a comment of their own as any reader may, and adds or
//     removes no attachment and touches no other person's comment;
//   - a colleague on no slate, with the same sets, is refused;
//   - the read ends with the step: decided, recalled, or handed to someone else.
//
// Fixtures are synthetic. The doors are the REST and MCP doors of a real boot.

import { describe, it, expect } from 'vitest';
import { mkdtempSync, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { StorageServicePlugin } from '@objectstack/service-storage';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { MCPServerPlugin } from '@objectstack/mcp';
import { defineStack, defineFlow } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { catalogPermissionSet } from './catalog-permission-set.js';

const ACCOUNT = 'apdt_account';
const SYS = { context: { isSystem: true } } as const;

const SUBMITTER = 'apdt-submitter@verify.test';
/** On the slate; no set they hold names any object of the fixture. */
const APPROVER = 'apdt-approver@verify.test';
/** On no slate; holds exactly what the approver holds. */
const COLLEAGUE = 'apdt-colleague@verify.test';

/** One reviewed object, its lines and what hangs off a line. */
const family = (record: string, sharingModel: 'private' | 'controlled_by_parent') => ({
  record,
  line: `${record}_line`,
  part: `${record}_part`,
  underAccount: sharingModel === 'controlled_by_parent',
  objects: [
    ObjectSchema.create({
      name: record,
      label: 'Reviewed Record',
      pluralLabel: 'Reviewed Records',
      sharingModel,
      fields: {
        name: Field.text({ label: 'Name', required: true }),
        ...(sharingModel === 'controlled_by_parent' ? { account: Field.masterDetail(ACCOUNT, { label: 'Account', required: true }) } : {}),
      },
    }),
    ObjectSchema.create({
      name: `${record}_line`,
      label: 'Line',
      pluralLabel: 'Lines',
      sharingModel: 'controlled_by_parent',
      enable: { files: true },
      fields: { name: Field.text({ label: 'Name', required: true }), parent: Field.masterDetail(record, { label: 'Record', required: true }) },
    }),
    ObjectSchema.create({
      name: `${record}_part`,
      label: 'Line Part',
      pluralLabel: 'Line Parts',
      sharingModel: 'controlled_by_parent',
      fields: { name: Field.text({ label: 'Name', required: true }), line: Field.masterDetail(`${record}_line`, { label: 'Line', required: true }) },
    }),
  ],
  flow: defineFlow({
    name: `${record}_flow`,
    label: 'Approval',
    description: 'Fires on insert and opens one approval step.',
    type: 'autolaunched',
    status: 'active',
    nodes: [
      { id: 'start', type: 'start', label: 'On Create', config: { objectName: record, triggerType: 'record-after-create' } },
      { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: APPROVER }], behavior: 'first_response', lockRecord: false } },
      { id: 'approved', type: 'end', label: 'Approved' },
      { id: 'rejected', type: 'end', label: 'Rejected' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'review' },
      { id: 'e2', source: 'review', target: 'approved', label: 'approve' },
      { id: 'e3', source: 'review', target: 'rejected', label: 'reject' },
    ],
  }),
});
const FAMILIES = [family('apdt_request', 'controlled_by_parent'), family('apdt_order', 'private')];

const stackConfig = defineStack({
  manifest: {
    id: 'com.dogfood.approval-pending-approver-details',
    namespace: 'apdt',
    version: '0.0.0',
    type: 'app',
    name: 'Pending Approver Of A Record With Lines Fixture',
    description: 'An approval flow on records with lines, neither of which the approver holds a grant on.',
  },
  // ADR-0097: the `record-after-create` start node needs the trigger capability.
  requires: ['automation', 'triggers'],
  objects: [
    ObjectSchema.create({
      name: ACCOUNT,
      label: 'Account',
      pluralLabel: 'Accounts',
      sharingModel: 'private',
      fields: { name: Field.text({ label: 'Name', required: true }) },
    }),
    ...FAMILIES.flatMap((f) => f.objects),
  ],
  flows: FAMILIES.map((f) => f.flow),
});

const READ_ONLY = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } as const;
const EVERY_RIGHT = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } as const;
const noGrantSet: PermissionSet = PermissionSetSchema.parse({
  name: 'apdt_no_grant',
  label: 'Detail lines fixture: no grant on any object of it',
  // Every right on attachments and comments, so what refuses a write of one is the line it hangs off.
  objects: { sys_approval_request: READ_ONLY, sys_attachment: EVERY_RIGHT, sys_file: EVERY_RIGHT, sys_comment: EVERY_RIGHT },
});
const submitterSet: PermissionSet = PermissionSetSchema.parse({
  name: 'apdt_submitter',
  label: 'Detail lines fixture: submitter',
  objects: {
    sys_approval_request: READ_ONLY, sys_attachment: EVERY_RIGHT, sys_file: EVERY_RIGHT, sys_comment: EVERY_RIGHT,
    ...Object.fromEntries([ACCOUNT, ...FAMILIES.flatMap((f) => [f.record, f.line, f.part])].map((name) =>
      [name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true }])),
  },
});

/** Drive the real presigned three-step upload; returns the file id. */
async function uploadFile(stack: VerifyStack, token: string, name: string): Promise<string> {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  const presign = await stack.api('/storage/upload/presigned', {
    method: 'POST', headers, body: JSON.stringify({ filename: name, mimeType: 'text/plain', size: 5, scope: 'attachments' }),
  });
  expect(presign.status, `presign: ${await presign.clone().text()}`).toBe(200);
  const { data } = (await presign.json()) as any;
  const put = await stack.raw(String(data.uploadUrl).replace(/^https?:\/\/[^/]+/, ''), {
    method: 'PUT', headers: data.headers ?? { 'content-type': 'text/plain' }, body: 'hello',
  });
  expect(put.status, 'raw PUT').toBeLessThan(300);
  const complete = await stack.api('/storage/upload/complete', { method: 'POST', headers, body: JSON.stringify({ fileId: data.fileId }) });
  expect(complete.status, `complete: ${await complete.clone().text()}`).toBe(200);
  return String(data.fileId);
}

describe('[#44501] the pending approver reads the lines of the record under review, with no grant on the line object', () => {
  it(
    'by id and in lists, read only, that record\'s alone and one level down, until the step ends',
    async () => {
      const rootDir = mkdtempSync(join(tmpdir(), 'apdt-dogfood-'));
      const stack = await bootStack(stackConfig as unknown as Parameters<typeof bootStack>[0], {
        automation: true,
        security: new SecurityPlugin({
          defaultPermissionSets: [...securityDefaultPermissionSets, noGrantSet, submitterSet],
          fallbackPermissionSet: noGrantSet.name,
        }),
        extraPlugins: [
          new RecordChangeTriggerPlugin(),
          new ApprovalsServicePlugin(),
          new StorageServicePlugin({ adapter: 'local', local: { rootDir }, bindToSettings: false }),
          new AuditPlugin(),
          new MCPServerPlugin(),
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
        const approver = await enrol(APPROVER, noGrantSet.name);
        const colleague = await enrol(COLLEAGUE, noGrantSet.name);

        const create = async (object: string, data: Record<string, unknown>): Promise<string> => {
          const res = await stack.apiAs(submitter, 'POST', `/data/${object}`, data);
          expect(res.status, await res.clone().text()).toBe(201);
          const made = (await res.json()) as { id?: string; record?: { id?: string } };
          return String(made.id ?? made.record?.id ?? '');
        };
        const statusOf = async (token: string, method: string, path: string, body?: Record<string, unknown>): Promise<number> =>
          (await stack.apiAs(token, method, path, body)).status;
        const listIds = async (token: string, object: string, query = ''): Promise<string[] | number> => {
          const res = await stack.apiAs(token, 'GET', `/data/${object}${query}`);
          if (res.status !== 200) return res.status;
          const list = (await res.json()) as { records?: any[]; data?: any[] };
          return (list.records ?? list.data ?? []).map((r) => String(r.id)).sort();
        };
        /** One MCP `tools/call` over the live transport; the refusal's code, or the parsed answer. */
        const tool = async (token: string, name: string, args: Record<string, unknown>): Promise<any> => {
          const res = await stack.api('/mcp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
          });
          expect(res.status, await res.clone().text()).toBe(200);
          const { result } = (await res.json()) as any;
          const payload = JSON.parse(String(result?.content?.[0]?.text));
          return result.isError === true ? payload.error?.code : payload;
        };
        const queried = async (token: string, objectName: string) => {
          const answer = await tool(token, 'query_records', { objectName });
          return typeof answer === 'string' ? answer : answer.records.map((r: any) => String(r.id)).sort();
        };
        const accountId = await create(ACCOUNT, { name: 'The account' });

        for (const f of FAMILIES) {
          const act = async (token: string, recordId: string, verb: string, input: Record<string, unknown> = {}) => {
            const rows = await ql.find('sys_approval_request', { where: { object_name: f.record, record_id: recordId, status: 'pending' }, context: SYS.context });
            expect(rows.length, `a step is pending on ${recordId}`).toBe(1);
            const res = await stack.apiAs(token, 'POST', `/approvals/requests/${rows[0].id}/${verb}`, input);
            expect(res.status, `${verb}: ${await res.clone().text()}`).toBe(200);
          };
          /** A record, one line under it and one part under the line. */
          const open = async (name: string) => {
            const record = await create(f.record, { name, ...(f.underAccount ? { account: accountId } : {}) });
            const line = await create(f.line, { name: `line of ${name}`, parent: record });
            return { record, line, part: await create(f.part, { name: `part of ${name}`, line }) };
          };
          const review = await open('under review');
          const sibling = await open('decided before');
          await act(approver, sibling.record, 'approve');

          // Soft, so a red run names every door that refuses, not the first.
          expect.soft(await statusOf(approver, 'GET', `/data/${f.line}/${review.line}`), `${f.line}: by id`).toBe(200);
          expect.soft(await listIds(approver, f.line), `${f.line}: the list`).toEqual([review.line]);
          expect.soft(await listIds(approver, f.line, `?parent=${encodeURIComponent(review.record)}`), `${f.line}: the record's lines`).toEqual([review.line]);
          // Nothing else opens.
          expect(await statusOf(approver, 'GET', `/data/${f.line}/${sibling.line}`), `${f.line}: another record's line`).toBeGreaterThanOrEqual(400);
          expect(await listIds(approver, f.part), `${f.part}: one level only`).toBe(403);
          expect(await statusOf(approver, 'GET', `/data/${f.part}/${review.part}`), `${f.part}: one level only, by id`).toBe(403);
          expect(await listIds(approver, ACCOUNT), 'the account').toBe(403);
          expect(await listIds(colleague, f.line), `${f.line}: a colleague`).toBe(403);
          // Through other doors, the same rows.
          const search = async (token: string) => {
            const res = await stack.apiAs(token, 'GET', `/search?q=${encodeURIComponent('line of')}&objects=${f.line}`);
            expect(res.status, await res.clone().text()).toBe(200);
            const text = await res.text();
            return [review.line, sibling.line].map((id) => text.includes(id));
          };
          expect(await search(submitter), 'the control: search finds both lines').toEqual([true, true]);
          expect.soft(await search(approver), `${f.line}: search`).toEqual([true, false]);
          expect(await queried(submitter, f.line), 'the control: MCP answers both lines').toEqual([review.line, sibling.line].sort());
          expect.soft(await queried(approver, f.line), `${f.line}: over MCP`).toEqual([review.line]);
          expect.soft((await tool(approver, 'get_record', { objectName: f.line, recordId: review.line }))?.name ?? 'refused', `${f.line}: over MCP, by id`).toBe('line of under review');
          expect(await tool(approver, 'get_record', { objectName: f.line, recordId: sibling.line }), `${f.line}: another record's line over MCP`).toBe('RECORD_NOT_FOUND');
          expect(await queried(approver, f.part), `${f.part}: one level only, over MCP`).toBe('PERMISSION_DENIED');
          expect(await queried(colleague, f.line), `${f.line}: a colleague over MCP`).toBe('PERMISSION_DENIED');
          // What hangs off a line by name follows the read of the line, and no write of it opens.
          const attach = async (token: string, line: string, fileId: string) =>
            stack.apiAs(token, 'POST', '/data/sys_attachment', {
              parent_object: f.line, parent_id: line, file_id: fileId, file_name: 'a.txt', mime_type: 'text/plain', size: 5,
            });
          const files: Record<string, { file: string; attachment: string; comment: string }> = {};
          for (const { line } of [review, sibling]) {
            const file = await uploadFile(stack, submitter, 'a.txt');
            const attached = await attach(submitter, line, file);
            expect(attached.status, await attached.clone().text()).toBeLessThan(300);
            const made = (await attached.json()) as any;
            files[line] = { file, attachment: String(made.id ?? made.record?.id), comment: await create('sys_comment', { thread_id: `${f.line}:${line}`, body: `about ${line}` }) };
          }
          const comments = async (token: string, line: string) => {
            const res = await stack.apiAs(token, 'GET', `/data/sys_comment?thread_id=${encodeURIComponent(`${f.line}:${line}`)}`);
            return ((await res.json()) as any).records?.map((row: any) => row.body);
          };
          const download = (token: string, line: string) => statusOf(token, 'GET', `/storage/files/${files[line]!.file}/url`);
          expect.soft(await download(approver, review.line), `${f.line}: its attachment`).toBe(200);
          expect.soft(await comments(approver, review.line), `${f.line}: its comments`).toEqual([`about ${review.line}`]);
          expect(await download(approver, sibling.line), `${f.line}: another record's attachment`).toBe(403);
          expect(await comments(approver, sibling.line), `${f.line}: another record's comments`).toEqual([]);
          const own = await uploadFile(stack, approver, 'b.txt');
          expect((await attach(approver, review.line, own)).status, `${f.line}: add an attachment`).toBe(403);
          expect(await statusOf(approver, 'DELETE', `/data/sys_attachment/${files[review.line]!.attachment}`), 'remove an attachment').toBe(403);
          expect(await statusOf(approver, 'PATCH', `/data/sys_comment/${files[review.line]!.comment}`, { body: 'x' }), "edit another person's comment").toBe(403);
          expect(await statusOf(approver, 'DELETE', `/data/sys_comment/${files[review.line]!.comment}`), "remove another person's comment").toBe(403);
          expect(await comments(submitter, review.line), 'nothing landed').toEqual([`about ${review.line}`]);
          // Whoever reads a record may comment on it, holding the right to comment: so on this line, and on no other.
          const remark = (line: string) => statusOf(approver, 'POST', '/data/sys_comment', { thread_id: `${f.line}:${line}`, body: 'a question' });
          expect(await remark(review.line), `${f.line}: a comment of their own`).toBe(201);
          expect(await remark(sibling.line), `${f.line}: on another record's line`).toBeGreaterThanOrEqual(400);
          // Read only.
          expect(await statusOf(approver, 'PATCH', `/data/${f.line}/${review.line}`, { name: 'edited' }), `${f.line}: edit`).toBe(403);
          expect(await statusOf(approver, 'DELETE', `/data/${f.line}/${review.line}`), `${f.line}: delete`).toBe(403);
          expect(await statusOf(approver, 'POST', `/data/${f.line}`, { name: 'added', parent: review.record }), `${f.line}: add`).toBe(403);
          const stored = await ql.find(f.line, { where: { parent: review.record }, context: SYS.context });
          expect(stored.map((r: any) => r.name), 'nothing landed').toEqual(['line of under review']);
          const exportOf = async (token: string) => {
            const res = await stack.apiAs(token, 'GET', `/data/${f.line}/export`);
            return { status: res.status, text: await res.text() };
          };
          const carried = await exportOf(submitter);
          expect([carried.status, carried.text.includes('line of under review')], 'the control: an export grant carries it out').toEqual([200, true]);
          const exported = await exportOf(approver);
          expect([exported.status, exported.text.includes('line of under review')], `${f.line}: export`).toEqual([403, false]);

          // The read ends with the step, however it ends.
          const recalled = await open('to be recalled');
          const handedOver = await open('to be handed over');
          expect(await listIds(approver, f.line)).toEqual([review.line, recalled.line, handedOver.line].sort());
          await act(submitter, recalled.record, 'recall');
          expect(await listIds(approver, f.line), 'recalled').toEqual([review.line, handedOver.line].sort());
          await act(approver, handedOver.record, 'reassign', { from: APPROVER, to: await idOf(COLLEAGUE) });
          expect(await listIds(approver, f.line), 'handed to a colleague').toEqual([review.line]);
          expect(await listIds(colleague, f.line), 'who reads what now waits on them').toEqual([handedOver.line]);
          await act(approver, review.record, 'reject', { comment: 'Over budget.' });
          expect(await listIds(approver, f.line), 'decided').toBe(403);
          expect(await statusOf(approver, 'GET', `/data/${f.line}/${review.line}`), 'decided, by id').toBe(403);
          expect(await queried(approver, f.line), 'decided, over MCP').toBe('PERMISSION_DENIED');
          expect(await download(approver, review.line), 'decided, its attachment').toBe(403);
          expect(await comments(approver, review.line), 'decided, its comments').toEqual([]);
        }
      } finally {
        await stack.stop();
        await fs.rm(rootDir, { recursive: true, force: true });
      }
    },
    180_000,
  );
});
