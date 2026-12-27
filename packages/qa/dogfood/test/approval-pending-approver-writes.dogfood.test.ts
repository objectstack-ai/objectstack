// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ruling 6429330267] While an approval step waits on a person they may READ
// the one record the request is about. This file is about writes, through the
// REST doors of a real boot with the real approvals service: the writes of the
// record, of its details and of a share link to it answer as they do with no
// step waiting on them. What the step lets them read
// is `approval-pending-approver-record-read`'s and its siblings'.
//
// ## What is asserted
//
// For an approver whose set grants every right on a record's details, on a
// private record with a set that writes every record of the object and reads
// their own, and on a public one with a set that does not name it:
//
//   - the record under review is read, so the step is on them;
//   - a detail that needs READ on the record (`writeRequiresMasterRead`) is not
//     edited, added or deleted, a detail they own (`ownerMayEdit`) is not
//     edited, and no share link to the record is minted: `403`, nothing stored;
//   - nor are the record itself and a detail that declares neither edited, and
//     no such detail is added: what the write answers with no step waiting, or
//     `403` where that is `404`;
//   - the same record with no step waiting refuses the same writes;
//   - a record of their own takes each of them, the step waiting or not.
//
// The whole table (by condition, in one call, moved between records, the owner
// and the shares changed, by share, rule and View All) is plugin-security's:
// `pending-approver-read-admission` and `pending-approver-record-writes`.

import { describe, it, expect } from 'vitest';
import { bootStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { defineStack, defineFlow } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { catalogPermissionSet } from './catalog-permission-set.js';

const SYS = { context: { isSystem: true } } as const;
const APPROVER = 'apw-approver@verify.test';
const SUBMITTER = 'apw-submitter@verify.test';

const family = (record: string, sharingModel: 'private' | 'public_read') => {
  const detail = (name: string, controlledByParent?: Record<string, boolean>) => ObjectSchema.create({
    name, label: name, pluralLabel: name, sharingModel: 'controlled_by_parent', ...(controlledByParent ? { sharing: { controlledByParent } } : {}),
    fields: { name: Field.text({ label: 'Name', required: true }), record: Field.masterDetail(record, { label: 'Record', required: true }) },
  });
  return {
    record, memo: `${record}_memo`, task: `${record}_task`, line: `${record}_line`,
    objects: [
      ObjectSchema.create({
        name: record, label: 'Record', pluralLabel: 'Records', sharingModel, publicSharing: { enabled: true },
        fields: { name: Field.text({ label: 'Name', required: true }), kind: Field.text({ label: 'Kind' }) },
      }),
      detail(`${record}_memo`, { writeRequiresMasterRead: true }),
      detail(`${record}_task`, { ownerMayEdit: true }),
      detail(`${record}_line`),
    ],
    flow: defineFlow({
      name: `${record}_flow`, label: 'Approval', description: 'Opens one approval step.', type: 'autolaunched', status: 'active',
      nodes: [
        { id: 'start', type: 'start', label: 'On Create', config: { objectName: record, triggerType: 'record-after-create', condition: 'kind == "review"' } },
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
  };
};
/** A private record whose object the approver's set grants, and a public one it does not name. */
const PRIVATE = family('apw_case', 'private');
const PUBLIC = family('apw_notice', 'public_read');
const FAMILIES = [PRIVATE, PUBLIC];

const stackConfig = defineStack({
  manifest: { id: 'com.dogfood.approval-pending-approver-writes', namespace: 'apw', version: '0.0.0', type: 'app', name: 'Pending Approver Writes Fixture', description: 'An approval step on records whose details need READ on them.' },
  // ADR-0097: the `record-after-create` start node needs the trigger capability.
  requires: ['automation', 'triggers'],
  objects: FAMILIES.flatMap((f) => f.objects),
  flows: FAMILIES.map((f) => f.flow),
});
const EVERY_RIGHT = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } as const;
const REQUESTS = { sys_approval_request: { allowRead: true } };
const approverSet = PermissionSetSchema.parse({
  name: 'apw_approver', label: 'Pending approver writes fixture: approver',
  objects: {
    ...REQUESTS,
    [PRIVATE.record]: { ...EVERY_RIGHT, readScope: 'own', writeScope: 'org' },
    ...Object.fromEntries(FAMILIES.flatMap((f) => [f.memo, f.task, f.line]).map((name) => [name, EVERY_RIGHT])),
  },
});
const submitterSet = PermissionSetSchema.parse({
  name: 'apw_submitter', label: 'Pending approver writes fixture: submitter',
  objects: { ...REQUESTS, ...Object.fromEntries(FAMILIES.flatMap((f) => [f.record, f.memo, f.task, f.line]).map((name) => [name, EVERY_RIGHT])) },
});

describe('a step waiting on a person opens the read of the record, not a write of it, of its details or of a link to it', () => {
  it('each of those writes answers as with no step, and a record of their own takes them all', async () => {
    const stack = await bootStack(stackConfig as unknown as Parameters<typeof bootStack>[0], {
      automation: true,
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, approverSet, submitterSet] }),
      extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin()],
    });
    try {
      const ql: any = await stack.kernel.getServiceAsync('objectql');
      const enrol = async (email: string, set: string) => {
        const token = await stack.signUp(email);
        expect(await catalogPermissionSet(ql, set), `${set} is served by the catalog`).toBeTruthy();
        const id = String((await ql.findOne('sys_user', { where: { email }, ...SYS })).id);
        await ql.insert('sys_user_permission_set', { user_id: id, permission_set: set }, SYS);
        return { token, id };
      };
      const submitter = await enrol(SUBMITTER, submitterSet.name);
      const approver = await enrol(APPROVER, approverSet.name);
      const organization_id = (await stack.contextFor(submitter.token) as any).tenantId;

      for (const f of FAMILIES) {
        /** A record with a memo to edit, a memo to delete and a task of the approver's. */
        const open = async (kind: 'review' | 'plain', owner: { token: string; id: string }) => {
          const made = await stack.apiAs(owner.token, 'POST', `/data/${f.record}`, { name: kind, kind });
          expect(made.status, await made.clone().text()).toBe(201);
          const body = (await made.json()) as any;
          const record = String(body.id ?? body.record?.id);
          expect(await ql.count('sys_approval_request', { where: { record_id: record, status: 'pending' }, ...SYS }), 'a step waits').toBe(kind === 'review' ? 1 : 0);
          const put = async (object: string, name: string) =>
            String((await ql.insert(object, { name, record, owner_id: approver.id, organization_id }, SYS)).id);
          return { record, memo: await put(f.memo, 'memo'), spare: await put(f.memo, 'spare'), task: await put(f.task, 'task'), line: await put(f.line, 'line') };
        };
        type Scene = Awaited<ReturnType<typeof open>>;
        const as = (method: string, path: string, body?: Record<string, unknown>) => stack.apiAs(approver.token, method, path, body);
        const writes = async (s: Scene) => Object.fromEntries(await Promise.all(Object.entries({
          'edit a memo': () => as('PATCH', `/data/${f.memo}/${s.memo}`, { name: 'edited' }),
          'add a memo': () => as('POST', `/data/${f.memo}`, { name: 'added', record: s.record }),
          'delete a memo': () => as('DELETE', `/data/${f.memo}/${s.spare}`),
          'edit a task they own': () => as('PATCH', `/data/${f.task}/${s.task}`, { name: 'edited' }),
          'edit the record': () => as('PATCH', `/data/${f.record}/${s.record}`, { name: 'edited' }),
          'edit a line': () => as('PATCH', `/data/${f.line}/${s.line}`, { name: 'edited' }),
          'add a line': () => as('POST', `/data/${f.line}`, { name: 'added', record: s.record }),
          'mint a share link': () => as('POST', '/share-links', { object: f.record, recordId: s.record }),
        }).map(async ([what, write]) => [what, (await write()).status])));
        const stored = async (s: Scene) => ({
          memos: (await ql.find(f.memo, { where: { record: s.record }, ...SYS })).map((r: any) => r.name).sort(),
          tasks: (await ql.find(f.task, { where: { record: s.record }, ...SYS })).map((r: any) => r.name),
          lines: (await ql.find(f.line, { where: { record: s.record }, ...SYS })).map((r: any) => r.name).sort(),
          record: (await ql.findOne(f.record, { where: { id: s.record }, ...SYS })).name,
          links: await ql.count('sys_share_link', { where: { record_id: s.record }, ...SYS }),
        });
        const untouched = (record: string) => ({ memos: ['memo', 'spare'], tasks: ['task'], lines: ['line'], record, links: 0 });

        const [review, plain] = [await open('review', submitter), await open('plain', submitter)];
        expect((await as('GET', `/data/${f.record}/${review.record}`)).status, `${f.record}: the step opens the read`).toBe(200);
        expect((await as('GET', `/data/${f.record}/${plain.record}`)).status, `${f.record}: no step, no read`).toBeGreaterThanOrEqual(403);

        const refused = await writes(plain);
        for (const [what, status] of Object.entries(await writes(review))) {
          expect.soft(refused[what], `${f.record}: ${what}, no step`).toBeGreaterThanOrEqual(400);
          expect.soft(status, `${f.record}: ${what}, a step waiting`).toBe(refused[what] === 404 ? 403 : refused[what]);
        }
        expect.soft(await stored(review), `${f.record}: nothing landed`).toEqual(untouched('review'));
        expect(await stored(plain)).toEqual(untouched('plain'));

        if (f === PRIVATE) {
          // Their own record, read as its owner: every write lands, the step waiting on them or not.
          for (const kind of ['review', 'plain'] as const) {
            const own = await open(kind, approver);
            expect(await writes(own), `their own, ${kind}`).toEqual({
              'edit a memo': 200, 'add a memo': 201, 'delete a memo': 200, 'edit a task they own': 200, 'mint a share link': 201,
              'edit the record': 200, 'edit a line': 200, 'add a line': 201,
            });
            expect(await stored(own), `their own, ${kind}`).toEqual({ memos: ['added', 'edited'], tasks: ['edited'], lines: ['added', 'edited'], record: 'edited', links: 1 });
          }
        }
      }
    } finally {
      await stack.stop();
    }
  }, 120_000);
});
