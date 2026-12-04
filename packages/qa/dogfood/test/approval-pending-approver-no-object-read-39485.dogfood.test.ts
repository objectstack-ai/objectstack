// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#39485 · ruling 7402324742, option A of analysis 7399361545; ruling
// 6429330267, letter A] The approver a pending step waits on reads the one
// record the request is about, its attachments and its comment thread, on a
// real boot, even when no permission set they hold names the object.
//
// ## Why this is pinned here
//
// The landed pending-approver grant (`approval-pending-approver-record-read`)
// is one more disjunct of the record-sharing filter, so it only ever reached an
// approver whose sets already grant the object: the object grant is asked
// before any row filter, and an approver whose sets never mention the object
// was refused at that gate. The ruling's words are unqualified (the resolved
// slate, and the override holder, read the record and what the record page
// reads for a reader), and the normal shape of an approval is an approver with
// no grant on the object at all — the submitter's manager. This file measures
// that approver end to end.
//
// ## The composition
//
// `bootStack` with the real `SecurityPlugin`, sharing, `ObjectQL`, SQL driver,
// REST and auth layers, automation, the record-change trigger, the approvals
// plugin, storage (attachments, the download door) and audit (comments). One
// object whose rows every member who holds it may read (`public_read`): the
// shape on which an admission that fell through to the object's ordinary
// sharing answer would hand out every row, so a leak is visible here. A
// two-step flow: step one waits on the approver, step two on someone else.
//
//   - The approver's only set names the approval request, attachment, file and
//     comment objects. It does not name the order object.
//   - The submitter holds the order object and may attach and comment.
//   - The stranger holds what the approver holds and is on no slate.
//
// ## What is asserted
//
//   ⭐ while step one is pending the approver reads the record by id, lists the
//      object and is served that record alone, downloads its attachment, reads
//      its comment thread and is answered `explain` admitted;
//   ⭐ another row of the object, one the approver's step no longer waits on,
//      stays refused by id, in the list, in a count and on its attachment;
//   ⭐ read only: an edit is refused and nothing lands; the export door is
//      refused;
//   ⭐ the stranger gets nothing;
//   ⭐ the step resolves and every read goes with it: the record, the list,
//      the download and the comment thread.
//
// Fixtures are synthetic. `@objectstack/plugin-approvals` and
// `@objectstack/trigger-record-change` resolve to SOURCE here (this project's
// alias), so the verdict is about the checkout, not the last build.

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

const OBJECT = 'apnr_order';
const SYS = { context: { isSystem: true } } as const;

const SUBMITTER = 'apnr-submitter@verify.test';
/** Step one's slate. Holds no set that names the order object. */
const APPROVER = 'apnr-approver@verify.test';
/** Step two's slate. */
const SECOND = 'apnr-second@verify.test';
/** On no slate; holds exactly what the approver holds. */
const STRANGER = 'apnr-stranger@verify.test';

const order = ObjectSchema.create({
  name: OBJECT,
  label: 'No-grant Approval Order',
  pluralLabel: 'No-grant Approval Orders',
  // Every holder of the object reads every row: the shape on which a fall
  // through to ordinary sharing would leak the whole object.
  sharingModel: 'public_read',
  enable: { files: true },
  fields: { name: Field.text({ label: 'Name', required: true }) },
});

const flow = defineFlow({
  name: `${OBJECT}_flow`,
  label: 'No-grant approval flow',
  description: 'Fires on insert and opens two approval steps in turn, one approver each.',
  type: 'autolaunched',
  status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'On Create', config: { objectName: OBJECT, triggerType: 'record-after-create' } },
    {
      id: 'first',
      type: 'approval',
      label: 'First',
      config: { approvers: [{ type: 'user', value: APPROVER }], behavior: 'first_response', lockRecord: false },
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
    id: 'com.dogfood.approval-pending-approver-no-object-read',
    namespace: 'apnr',
    version: '0.0.0',
    type: 'app',
    name: 'Pending Approver Without Object Read Fixture',
    description: 'A two-step approval flow on one file-enabled object the approver holds no grant on.',
  },
  // ADR-0097: the `record-after-create` start node needs the trigger capability.
  requires: ['automation', 'triggers'],
  objects: [order],
  flows: [flow],
});

const READ_ONLY = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } as const;

/** The approver, the stranger and the second approver: never the order object. */
const noOrderSet: PermissionSet = PermissionSetSchema.parse({
  name: 'apnr_no_order',
  label: 'Pending approver fixture — no grant on the order object',
  objects: {
    sys_approval_request: READ_ONLY,
    sys_attachment: READ_ONLY,
    sys_file: READ_ONLY,
    sys_comment: READ_ONLY,
  },
});
/** The submitter: creates and reads orders, attaches files and comments on them. */
const submitterSet: PermissionSet = PermissionSetSchema.parse({
  name: 'apnr_submitter',
  label: 'Pending approver fixture — submitter',
  objects: {
    [OBJECT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true },
    sys_approval_request: READ_ONLY,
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

describe('[#39485] the pending approver without a grant on the object reads the one record under review', () => {
  it(
    'reads the record, its attachment and its comments while the step is pending, nothing else, and loses them when it resolves',
    async () => {
      const rootDir = mkdtempSync(join(tmpdir(), 'apnr-dogfood-'));
      const stack = await bootStack(stackConfig as unknown as Parameters<typeof bootStack>[0], {
        automation: true,
        security: new SecurityPlugin({
          defaultPermissionSets: [...securityDefaultPermissionSets, noOrderSet, submitterSet],
          fallbackPermissionSet: noOrderSet.name,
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
        const grant = async (email: string, set: string) => {
          expect(await catalogPermissionSet(ql, set), `${set} is served by the catalog`).toBeTruthy();
          await ql.insert('sys_user_permission_set', { user_id: await idOf(email), permission_set: set }, SYS);
        };

        const submitter = await stack.signUp(SUBMITTER);
        const approver = await stack.signUp(APPROVER);
        const second = await stack.signUp(SECOND);
        const stranger = await stack.signUp(STRANGER);
        await grant(SUBMITTER, submitterSet.name);
        for (const email of [APPROVER, SECOND, STRANGER]) await grant(email, noOrderSet.name);

        const create = async (name: string): Promise<string> => {
          const res = await stack.apiAs(submitter, 'POST', `/data/${OBJECT}`, { name });
          expect(res.status, await res.clone().text()).toBe(201);
          const body = (await res.json()) as { id?: string; record?: { id?: string } };
          return String(body.id ?? body.record?.id ?? '');
        };
        const attachTo = async (recordId: string, fileName: string): Promise<string> => {
          const fileId = await uploadFile(stack, submitter, fileName);
          const res = await stack.apiAs(submitter, 'POST', '/data/sys_attachment', {
            parent_object: OBJECT,
            parent_id: recordId,
            file_id: fileId,
            file_name: fileName,
            mime_type: 'text/plain',
            size: 5,
          });
          expect(res.status, `attach: ${await res.clone().text()}`).toBeLessThan(300);
          return fileId;
        };
        const commentOn = async (recordId: string, body: string) => {
          const res = await stack.apiAs(submitter, 'POST', '/data/sys_comment', { thread_id: `${OBJECT}:${recordId}`, body });
          expect(res.status, `comment: ${await res.clone().text()}`).toBe(201);
        };
        const pendingOn = async (recordId: string): Promise<Array<{ id: string }>> =>
          ql.find('sys_approval_request', { where: { object_name: OBJECT, record_id: recordId, status: 'pending' }, context: SYS.context });
        const readStatus = async (token: string, recordId: string): Promise<number> =>
          (await stack.apiAs(token, 'GET', `/data/${OBJECT}/${encodeURIComponent(recordId)}`)).status;
        /** The ids the list door serves, or the refusal's status. */
        const listIds = async (token: string): Promise<string[] | number> => {
          const res = await stack.apiAs(token, 'GET', `/data/${OBJECT}`);
          if (res.status !== 200) return res.status;
          const body = (await res.json()) as { records?: Array<{ id: string }>; data?: Array<{ id: string }> };
          return (body.records ?? body.data ?? []).map((r) => String(r.id)).sort();
        };
        const downloadStatus = async (token: string, fileId: string): Promise<number> =>
          (await stack.apiAs(token, 'GET', `/storage/files/${fileId}/url`)).status;
        const commentBodies = async (token: string, recordId: string): Promise<string[] | number> => {
          const res = await stack.apiAs(token, 'GET', `/data/sys_comment?thread_id=${encodeURIComponent(`${OBJECT}:${recordId}`)}`);
          if (res.status !== 200) return res.status;
          const body = (await res.json()) as { records?: Array<{ body: string }>; data?: Array<{ body: string }> };
          return (body.records ?? body.data ?? []).map((r) => String(r.body)).sort();
        };
        const decide = async (token: string, requestId: string, verb: 'approve' | 'reject') => {
          const res = await stack.apiAs(token, 'POST', `/approvals/requests/${requestId}/${verb}`, verb === 'reject' ? { comment: 'Over budget.' } : {});
          expect(res.status, `${verb} ${requestId}: ${await res.clone().text()}`).toBe(200);
        };

        // Two orders, each opened on step one (the approver's), each with a
        // file and a comment.
        const underReview = await create('order under review');
        const moved = await create('order moved on');
        const reviewFile = await attachTo(underReview, 'review.txt');
        const movedFile = await attachTo(moved, 'moved.txt');
        await commentOn(underReview, 'note on the order under review');
        await commentOn(moved, 'note on the order moved on');
        const [reviewStep] = await pendingOn(underReview);
        expect(reviewStep, 'the flow opened step one on the order under review').toBeTruthy();
        const [movedStepOne] = await pendingOn(moved);
        expect(movedStepOne, 'the flow opened step one on the other order').toBeTruthy();
        // The other order moves on to step two: the approver's step no longer
        // waits on it, so it is an ordinary row of the object to them.
        await decide(approver, movedStepOne.id, 'approve');
        const [movedStepTwo] = await pendingOn(moved);
        expect(movedStepTwo, 'step two opened on the other order').toBeTruthy();

        // The scene, before any read is believed. The submitter reads and
        // downloads; the stranger, who holds what the approver holds and is
        // on no slate, gets nothing — no set of that shape names the object.
        expect(await readStatus(submitter, underReview)).toBe(200);
        expect(await downloadStatus(submitter, reviewFile)).toBe(200);
        expect(await readStatus(stranger, underReview)).toBeGreaterThanOrEqual(400);
        expect(await downloadStatus(stranger, reviewFile)).toBe(403);

        // ⭐ 1 — while step one is pending, the approver reads the record under
        // review, is served it alone in the list, downloads its attachment and
        // reads its comment thread.
        // Soft, so a red run names every door that refuses, not the first.
        expect.soft(await readStatus(approver, underReview), 'the pending approver reads the record under review').toBe(200);
        expect.soft(await listIds(approver), 'the list serves the record under review and no other row').toEqual([underReview]);
        expect.soft(await downloadStatus(approver, reviewFile), "the pending approver downloads the record's attachment").toBe(200);
        expect.soft(await commentBodies(approver, underReview), "the pending approver reads the record's comments").toEqual([
          'note on the order under review',
        ]);
        // The query door, asked for every row of the object, serves the vouched row alone.
        const queried = await stack.apiAs(approver, 'POST', `/data/${OBJECT}/query`, {});
        const queriedText = await queried.text();
        expect(queried.status, queriedText).toBe(200);
        const queriedBody = JSON.parse(queriedText) as { records?: Array<{ id: string }>; data?: Array<{ id: string }>; total?: number };
        expect((queriedBody.records ?? queriedBody.data ?? []).map((r) => String(r.id)), 'the query door serves the vouched row alone').toEqual([underReview]);
        if (queriedBody.total !== undefined) expect(queriedBody.total, 'the total counts the vouched row alone').toBe(1);

        // ⭐ 1b — `explain` says what the door does.
        const explained = await stack.apiAs(approver, 'POST', '/security/explain', {
          object: OBJECT, operation: 'read', recordId: underReview,
        });
        const explainText = await explained.text();
        expect(explained.status, explainText).toBe(200);
        const decision = JSON.parse(explainText)?.data ?? JSON.parse(explainText);
        expect(decision.allowed, `explain admits the read: ${explainText}`).toBe(true);
        expect(decision.record).toMatchObject({ recordId: underReview, visible: true });
        expect(explainText, 'explain names the request').toContain(reviewStep.id);

        // ⭐ 2 — confined to the vouched record: the other row of the object
        // stays refused by id, in the list (above) and on its attachment.
        expect(await readStatus(approver, moved), 'another row of the object stays refused').toBeGreaterThanOrEqual(400);
        expect(await downloadStatus(approver, movedFile), "another row's attachment stays refused").toBe(403);
        expect(await commentBodies(approver, moved), "another row's comments stay out of reach").toEqual([]);

        // ⭐ 3 — read only: an edit is refused and nothing lands; no export.
        const edit = await stack.apiAs(approver, 'PATCH', `/data/${OBJECT}/${underReview}`, { name: 'edited by the approver' });
        expect(edit.status, await edit.clone().text()).toBe(403);
        const stored = await ql.findOne(OBJECT, { where: { id: underReview }, context: SYS.context });
        expect(stored?.name).toBe('order under review');
        const exported = await stack.apiAs(approver, 'GET', `/data/${OBJECT}/export`);
        expect(exported.status, `export: ${await exported.clone().text()}`).toBe(403);

        // ⭐ 4 — the stranger, on no slate, still gets nothing.
        expect(await readStatus(stranger, underReview)).toBeGreaterThanOrEqual(400);
        expect(await listIds(stranger), 'the stranger is refused the object').toBe(403);
        expect(await commentBodies(stranger, underReview)).toEqual([]);
        expect(await downloadStatus(stranger, reviewFile)).toBe(403);

        // ⭐ 5 — the step resolves and every read goes with it.
        await decide(approver, reviewStep.id, 'reject');
        expect(await pendingOn(underReview)).toEqual([]);
        expect(await readStatus(approver, underReview), 'the read closes with the step').toBeGreaterThanOrEqual(400);
        expect(await listIds(approver), 'the object closes with the step').toBe(403);
        expect(await downloadStatus(approver, reviewFile), 'the download closes with the step').toBe(403);
        expect(await commentBodies(approver, underReview), 'the comment thread closes with the step').toEqual([]);
      } finally {
        await stack.stop();
        await fs.rm(rootDir, { recursive: true, force: true });
      }
    },
    180_000,
  );
});
