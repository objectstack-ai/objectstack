// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// On the write doors, a row the caller cannot READ is a row that does not
// exist — on the PREDICATE door too: a predicate-scoped update or delete
// matches only the rows the read door would return to its caller.
//
// Measured on a real stack at the engine's predicate door — the surface flow
// data nodes and action bodies reach, under the context the REST door resolves
// for the caller's own bearer token (`resolveAuthzContext`) — on the two
// parent-derived join objects (`sys_attachment`, `sys_comment`, whose read
// visibility a data middleware derives from the row's parent record) and on
// one plain row-level-security object whose write-class policies reach rows its
// read policy hides.
//
// ── what is pinned, per principal class ───────────────────────────────────
//
// Two classes: a session OUTSIDE the ownership floor's `org_member` domain and
// an `org_member` INSIDE it. For each, on update and delete, on each object:
//
//   1. ⭐ a predicate matching only rows the caller cannot read answers
//      EXACTLY what a predicate matching nothing answers: success, zero rows,
//      nothing written;
//   2. a predicate matching a hidden row and a row the caller reads and may
//      write changes only the latter, and the affected count is one;
//   3. a caller who can read a matched row but may not write it keeps the
//      answer it had: the parent-derived gate's refusal where the write scope
//      reaches the row, zero rows where the write scope already excludes it;
//   4. the by-id doors keep their answers: the hidden row's by-id write still
//      answers the read door's not-found.
//
// A second top-level describe, at the foot of the file, pins the rule for a
// caller the read door REFUSES, at an HTTP door: a write from that caller is
// refused, whatever rows it addresses (its own header).
//
// ── the arming is the pin ─────────────────────────────────────────────────
//
// Each boot proves its principal's domain before anything is measured: outside
// must NOT hold `org_member`, inside MUST, and both hold the grants, or every
// cell measures an RBAC refusal instead. Each hidden row is proved hidden off
// the read door before it is written at.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import type { Flow } from '@objectstack/spec/automation';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { resolveAuthzContext } from '@objectstack/core';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { StorageServicePlugin } from '@objectstack/service-storage';
import { AuditPlugin } from '@objectstack/plugin-audit';
import {
  buildAttCase,
  buildAttSecret,
  buildAttReadonly,
  attFixtureBaselineSet,
  attachmentManagerSet,
} from './fixtures/attachments-fixture.js';
import { buildCmtOpen, buildCmtPrivate, buildCmtReadonly, commentManagerSet } from './fixtures/comments-fixture.js';
import { armedWhen, assertArmed, principalArmed, regradeOutsideMemberFloor, resolveAuthzFor } from './armed.js';
import { catalogPermissionSet } from './catalog-permission-set.js';

const SYS = { isSystem: true } as const;

/** The plain row-level-security object: reads reach own or shared rows, writes reach own rows or one team's. */
const buildPwLedger = () => ObjectSchema.create({
  name: 'pw_ledger',
  label: 'Predicate Write Ledger',
  pluralLabel: 'Predicate Write Ledgers',
  // [ruling of record 7403479935 (B)] `public_read`: on `public_read_write` the model's edit
  // grant stands beside the authored update policy, so a member who reads a row may write it,
  // and there is no reader who may not write to pin. A restriction lives on an owner-edits model.
  sharingModel: 'public_read',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    owner: Field.text({ label: 'Owner' }),
    team: Field.text({ label: 'Team' }),
    shared: Field.boolean({ label: 'Shared' }),
  },
});

const ledgerMemberSet: PermissionSet = PermissionSetSchema.parse({
  name: 'pw_ledger_member',
  label: 'Predicate write fixture — ledger member',
  objects: { pw_ledger: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
  rowLevelSecurity: [
    { name: 'pw_ledger_read', object: 'pw_ledger', operation: 'select', using: 'record.owner == current_user.id || record.shared == true' },
    { name: 'pw_ledger_update', object: 'pw_ledger', operation: 'update', using: "record.owner == current_user.id || record.team == 'ops'" },
    { name: 'pw_ledger_delete', object: 'pw_ledger', operation: 'delete', using: "record.owner == current_user.id || record.team == 'ops'" },
  ],
});

/**
 * [#22301] A BUILDER, called once per boot: this file keeps two stacks live at
 * once (outside and inside the organization), and `bootStack`'s instance rule
 * refuses a second live boot of one configuration object. A shallow copy would
 * not be a configuration of its own — a boot keeps live references into the
 * nested definitions it registers (the registry stores each object as a shallow
 * copy whose field definitions are the authored objects:
 * `packages/objectql/src/registry.ts`, `definition: { ...schema, name: fqn }`) —
 * so every nested definition is built again.
 */
const buildStackDefinition = () =>
  defineStack({
    manifest: {
      id: 'com.dogfood.predicate-write-unreadable-not-matched',
      version: '0.0.0',
      type: 'app',
      name: 'Predicate write: an unreadable row is not matched',
      description:
        'Open, private and read-only parents for sys_attachment and sys_comment, and a row-level-security ledger: the predicate write answer for rows the caller cannot read, beside the answer for a predicate matching nothing.',
    },
    objects: [buildAttCase(), buildAttSecret(), buildAttReadonly(), buildCmtOpen(), buildCmtPrivate(), buildCmtReadonly(), buildPwLedger()],
  });

function security(): SecurityPlugin {
  return new SecurityPlugin({
    defaultPermissionSets: [
      ...securityDefaultPermissionSets,
      attFixtureBaselineSet,
      attachmentManagerSet,
      commentManagerSet,
      ledgerMemberSet,
    ],
    fallbackPermissionSet: attFixtureBaselineSet.name,
  });
}

const GRANTS = [attachmentManagerSet.name, commentManagerSet.name, ledgerMemberSet.name];

interface Booted {
  stack: VerifyStack;
  rootDir: string;
  ql: any;
  adminId: string;
  userId: string;
  token: string;
}

/**
 * Boot the stack and sign `email` up. [ADR-0131 D3] Every boot is the
 * production `single` shape, so the sign-up is a member of the Default
 * Organization; the OUTSIDE class is that user re-graded to a membership
 * grade outside the ownership floor's `org_member` domain (an administrator's
 * act), not an org-less boot, which no longer exists.
 */
async function boot(inside: boolean, email: string): Promise<Booted> {
  const rootDir = mkdtempSync(join(tmpdir(), 'predicate-write-nm-'));
  const stack = await bootStack(buildStackDefinition() as never, {
    orgContext: inside,
    security: security(),
    extraPlugins: [
      new StorageServicePlugin({ adapter: 'local', local: { rootDir }, bindToSettings: false }),
      new AuditPlugin(),
    ],
  });
  await stack.signIn();
  let token = await stack.signUp(email);
  const ql = await stack.kernel.getServiceAsync<any>('objectql');
  const adminId = (await ql.findOne('sys_user', { where: { email: 'admin@objectos.ai' }, context: SYS }))?.id;
  const userId = (await ql.findOne('sys_user', { where: { email }, context: SYS }))?.id;
  // The grants are owned by the Default Organization, the organization both
  // principals' sessions are active in: a grant applies only in its own
  // organization, so an organization-less row would confer nothing on either.
  const defaultOrg = await ql.findOne('sys_organization', { where: { slug: 'default' }, context: SYS });
  expect(defaultOrg?.id, 'the `single` boot names a Default Organization').toBeTruthy();
  const orgId = String(defaultOrg.id);
  for (const name of GRANTS) {
    const set = await catalogPermissionSet(ql, name);
    expect(set, `fixture permission set ${name} served by the security catalog`).toBeTruthy();
    await ql.insert('sys_user_permission_set', {
      id: `ups_${userId}_${set.name}`, user_id: userId, permission_set: set.name, organization_id: orgId,
    }, { context: SYS });
  }
  if (!inside) {
    // [ADR-0093 D8.1, as amended] The OUTSIDE principal is a CURRENT member
    // whose grade maps to no `org_member` position, so no write-class row
    // filter binds it; its fresh session resolves the Default Organization from
    // that membership, so the grants above apply. A user with no membership at
    // all reaches none of the organization's data under any posture.
    token = await regradeOutsideMemberFloor(stack, email, orgId);
  }
  return { stack, rootDir, ql, adminId, userId, token };
}

type CallerContext = Awaited<ReturnType<typeof resolveAuthzContext>>;

/** The context the REST door resolves for this caller's bearer token. */
async function callerContext(b: Booted): Promise<CallerContext> {
  const authService: any = await b.stack.kernel.getServiceAsync('auth');
  let api: any = authService?.api;
  if (!api && typeof authService?.getApi === 'function') api = await authService.getApi();
  const headers = new Headers({ authorization: `Bearer ${b.token}` });
  return resolveAuthzContext({
    userAuthGates: undefined,
    apiKeyLifecycle: undefined,
    ql: b.ql,
    headers,
    getSession: async (h: any) => api?.getSession?.({ headers: h }),
  });
}

async function uploadFile(stack: VerifyStack, token: string): Promise<string> {
  const auth = { Authorization: `Bearer ${token}` };
  const presign = await stack.api('/storage/upload/presigned', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ filename: 'mine.txt', mimeType: 'text/plain', size: 5, scope: 'attachments' }),
  });
  expect(presign.status, 'presign').toBe(200);
  const { data } = (await presign.json()) as any;
  const put = await stack.raw(String(data.uploadUrl).replace(/^https?:\/\/[^/]+/, ''), {
    method: 'PUT',
    headers: data.headers ?? { 'content-type': 'text/plain' },
    body: 'hello',
  });
  expect(put.status, 'raw PUT').toBeLessThan(300);
  const complete = await stack.api('/storage/upload/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ fileId: data.fileId }),
  });
  expect(complete.status, 'complete').toBe(200);
  return String(data.fileId);
}

type ObjectName = 'sys_attachment' | 'sys_comment' | 'pw_ledger';

/** Rows the admin owns: one the caller cannot read, one it reads and may not write. */
async function seedForeign(b: Booted): Promise<Record<ObjectName, { hidden: string; readable: string }>> {
  const secret = await b.ql.insert('att_secret', { name: 'hidden parent', owner_id: b.adminId }, { context: { ...SYS } });
  const readonly = await b.ql.insert('att_readonly', { name: 'read-only parent', owner_id: b.adminId }, { context: { ...SYS } });
  const cmtSecret = await b.ql.insert('cmt_private', { name: 'hidden thread parent', owner_id: b.adminId }, { context: { ...SYS } });
  const cmtReadonly = await b.ql.insert('cmt_readonly', { name: 'read-only thread parent', owner_id: b.adminId }, { context: { ...SYS } });
  const attachment = (parentObject: string, parentId: string) =>
    b.ql.insert(
      'sys_attachment',
      {
        parent_object: parentObject,
        parent_id: parentId,
        file_id: `f_${parentId}`,
        file_name: 'a.txt',
        mime_type: 'text/plain',
        size: 1,
        uploaded_by: b.adminId,
      },
      { context: { ...SYS } },
    );
  const comment = (threadObject: string, parentId: string) =>
    b.ql.insert(
      'sys_comment',
      { thread_id: `${threadObject}:${parentId}`, body: 'the admin wrote this', author_id: b.adminId },
      { context: { ...SYS } },
    );
  const ledger = (name: string, team: string, shared: boolean) =>
    b.ql.insert('pw_ledger', { name, owner: b.adminId, team, shared }, { context: { ...SYS } });
  return {
    sys_attachment: {
      hidden: String((await attachment('att_secret', secret.id)).id),
      readable: String((await attachment('att_readonly', readonly.id)).id),
    },
    sys_comment: {
      hidden: String((await comment('cmt_private', cmtSecret.id)).id),
      readable: String((await comment('cmt_readonly', cmtReadonly.id)).id),
    },
    pw_ledger: {
      // The write-class policy reaches it (its team); the read policy does not.
      hidden: String((await ledger('hidden, ops team', 'ops', false)).id),
      // The read policy reaches it (shared); the write-class policy does not.
      readable: String((await ledger('shared, other team', 'x', true)).id),
    },
  };
}

/** One row per object the caller creates through the REST door, on a parent it may edit. */
async function seedOwn(b: Booted, tag: string): Promise<Record<ObjectName, string>> {
  const caseRow = await b.ql.insert('att_case', { name: `open parent ${tag}` }, { context: { ...SYS } });
  const fileId = await uploadFile(b.stack, b.token);
  const att = await b.stack.apiAs(b.token, 'POST', '/data/sys_attachment', {
    parent_object: 'att_case',
    parent_id: caseRow.id,
    file_id: fileId,
    file_name: 'mine.txt',
    mime_type: 'text/plain',
    size: 5,
  });
  expect(att.status, `own attachment: ${await att.clone().text()}`).toBeLessThan(300);
  const openRow = await b.ql.insert('cmt_open', { name: `open thread parent ${tag}` }, { context: { ...SYS } });
  const cmt = await b.stack.apiAs(b.token, 'POST', '/data/sys_comment', { thread_id: `cmt_open:${openRow.id}`, body: 'mine' });
  expect(cmt.status, `own comment: ${await cmt.clone().text()}`).toBeLessThan(300);
  const led = await b.stack.apiAs(b.token, 'POST', '/data/pw_ledger', { name: `mine ${tag}`, owner: b.userId, team: 'x', shared: false });
  expect(led.status, `own ledger row: ${await led.clone().text()}`).toBeLessThan(300);
  const attId = (await b.ql.findOne('sys_attachment', { where: { file_id: fileId }, context: SYS }))?.id;
  const cmtId = (await b.ql.findOne('sys_comment', { where: { thread_id: `cmt_open:${openRow.id}` }, context: SYS }))?.id;
  const ledId = (await b.ql.findOne('pw_ledger', { where: { name: `mine ${tag}` }, context: SYS }))?.id;
  return { sys_attachment: String(attId), sys_comment: String(cmtId), pw_ledger: String(ledId) };
}

type Outcome = { kind: 'landed'; result: unknown } | { kind: 'refused'; code?: string; status?: number; message: string };

function outcome(p: Promise<unknown>): Promise<Outcome> {
  return p.then(
    (result) => ({ kind: 'landed' as const, result }),
    (e: any) => ({ kind: 'refused' as const, code: e?.code, status: e?.statusCode ?? e?.status, message: String(e?.message) }),
  );
}

/** Copied at every call: the engine stamps its own columns onto the payload it is handed. */
const PATCH: Readonly<Record<ObjectName, Readonly<Record<string, unknown>>>> = {
  sys_attachment: { description: 'swept' },
  sys_comment: { body: 'swept' },
  pw_ledger: { name: 'swept' },
};

/**
 * A reader who may not write a matched row keeps the answer it had. Which
 * answer that is depends on whether the write scope reaches the row. Inside
 * the `org_member` domain the platform's ownership floor binds updates to rows
 * the caller created, so the row is not matched at all; on delete the
 * parent-derived kits' row reaches their per-row gate, which refuses it by
 * name. Outside the domain the kit's gate refuses on both verbs. The ledger's
 * write-class policy does not reach its readable row in either class.
 */
const READER_ANSWER: Record<'outside' | 'inside', Record<ObjectName, Record<'update' | 'delete', unknown>>> = {
  outside: {
    sys_attachment: {
      update: { kind: 'refused', code: 'RECORD_NOT_ACCESSIBLE', status: 403 },
      delete: { kind: 'refused', code: 'ATTACHMENT_DELETE_DENIED', status: 403 },
    },
    sys_comment: {
      update: { kind: 'refused', code: 'RECORD_NOT_ACCESSIBLE', status: 403 },
      delete: { kind: 'refused', code: 'RECORD_NOT_ACCESSIBLE', status: 403 },
    },
    pw_ledger: { update: { kind: 'landed', result: 0 }, delete: { kind: 'landed', result: 0 } },
  },
  inside: {
    sys_attachment: {
      update: { kind: 'landed', result: 0 },
      delete: { kind: 'refused', code: 'ATTACHMENT_DELETE_DENIED', status: 403 },
    },
    sys_comment: {
      update: { kind: 'landed', result: 0 },
      delete: { kind: 'refused', code: 'RECORD_NOT_ACCESSIBLE', status: 403 },
    },
    pw_ledger: { update: { kind: 'landed', result: 0 }, delete: { kind: 'landed', result: 0 } },
  },
};

const OBJECTS: ObjectName[] = ['sys_attachment', 'sys_comment', 'pw_ledger'];
const VERBS = ['update', 'delete'] as const;

describe('predicate write door: a row the caller cannot read is not matched', () => {
  const classes: Record<'outside' | 'inside', { b?: Booted; ctx?: CallerContext; foreign?: Awaited<ReturnType<typeof seedForeign>> }> = {
    outside: {},
    inside: {},
  };

  beforeAll(async () => {
    classes.outside.b = await boot(false, 'pw-outside@verify.test');
    classes.inside.b = await boot(true, 'pw-inside@verify.test');
    const outside = classes.outside.b;
    const inside = classes.inside.b;

    await assertArmed([
      armedWhen({
        control: "a principal OUTSIDE the ownership floor's domain — no write-class row filter of the platform binds it",
        disarmedBy: 'a principal still bound to the organization: it then holds org_member and the two classes collapse into one',
        observe: () => resolveAuthzFor(outside.stack, outside.token),
        armed: (ctx) => !ctx.positions.includes('org_member') && GRANTS.every((g) => ctx.permissions.includes(g)),
        describe: (ctx) => `positions=${JSON.stringify(ctx.positions)} permissions=${JSON.stringify(ctx.permissions)}`,
      }),
      principalArmed({
        stack: inside.stack,
        token: inside.token,
        who: 'the org_member',
        positions: ['org_member'],
        permissions: GRANTS,
        control: "a principal INSIDE the ownership floor's domain — the platform's write-class row filter binds it",
        disarmedBy: 'a principal outside the organization in this half: no org_member, and the inside class measures the outside one twice',
      }),
    ]);

    for (const k of ['outside', 'inside'] as const) {
      classes[k].foreign = await seedForeign(classes[k].b!);
      classes[k].ctx = await callerContext(classes[k].b!);
    }
  }, 240_000);

  afterAll(async () => {
    for (const k of ['outside', 'inside'] as const) {
      const b = classes[k].b;
      await b?.stack?.stop();
      if (b?.rootDir) await fs.rm(b.rootDir, { recursive: true, force: true });
    }
  });

  for (const who of ['outside', 'inside'] as const) {
    for (const object of OBJECTS) {
      for (const verb of VERBS) {
        it(`${who} · ${object} · ${verb}: hidden rows are not matched; visible rows are; readers keep their answer`, async () => {
          const { b, ctx, foreign } = classes[who] as { b: Booted; ctx: CallerContext; foreign: Awaited<ReturnType<typeof seedForeign>> };
          const own = (await seedOwn(b, `${who}-${object}-${verb}`))[object];
          const { hidden, readable } = foreign[object];
          const write = (ids: string[]) =>
            outcome(
              verb === 'update'
                ? b.ql.update(object, { ...PATCH[object] }, { where: { id: { $in: ids } }, multi: true, context: { ...ctx } })
                : b.ql.delete(object, { where: { id: { $in: ids } }, multi: true, context: { ...ctx } }),
            );
          const stored = (id: string) => b.ql.findOne(object, { where: { id }, context: SYS });
          const untouched = async (id: string) => {
            const row = await stored(id);
            expect(row, `${id} is still there`).toBeTruthy();
            for (const [k, v] of Object.entries(PATCH[object])) expect(row[k]).not.toBe(v);
          };

          // The preconditions, read off the read door.
          expect(await b.ql.find(object, { where: { id: { $in: [hidden] } }, context: { ...ctx } }), 'the hidden row is hidden').toEqual([]);
          expect(await b.ql.findOne(object, { where: { id: readable }, context: { ...ctx } }), 'the readable row is readable').toBeTruthy();
          expect(await b.ql.findOne(object, { where: { id: own }, context: { ...ctx } }), 'the own row is readable').toBeTruthy();

          // 1. ⭐ Only hidden rows matched ≡ nothing matched.
          const onlyHidden = await write([hidden]);
          const nothing = await write([`pw_missing_${who}_${object}_${verb}`]);
          expect(nothing, JSON.stringify(nothing)).toEqual({ kind: 'landed', result: 0 });
          expect(onlyHidden, JSON.stringify(onlyHidden)).toEqual(nothing);
          await untouched(hidden);

          // 3. A reader who may not write keeps the answer it had.
          const reader = await write([readable]);
          expect(reader, JSON.stringify(reader)).toMatchObject(READER_ANSWER[who][object][verb] as object);
          await untouched(readable);

          // 2. Hidden + visible: only the visible row changes, and it alone is counted.
          const mixed = await write([hidden, own]);
          expect(mixed, JSON.stringify(mixed)).toEqual({ kind: 'landed', result: 1 });
          await untouched(hidden);
          const after = await stored(own);
          if (verb === 'update') for (const [k, v] of Object.entries(PATCH[object])) expect(after?.[k]).toBe(v);
          else expect(after, 'the own row is deleted').toBeFalsy();

          // 4. The by-id door keeps its answer: the hidden row is a missing row.
          const byId = await outcome(
            verb === 'update'
              ? b.ql.update(object, { ...PATCH[object] }, { where: { id: hidden }, context: { ...ctx } })
              : b.ql.delete(object, { where: { id: hidden }, context: { ...ctx } }),
          );
          expect(byId, JSON.stringify(byId)).toMatchObject({ kind: 'refused', code: 'RECORD_NOT_FOUND', status: 404 });
          await untouched(hidden);
        });
      }
    }
  }
});

// ── A write from a caller the read door refuses is refused ─────────────────
//
// [#21829, ruling B] A caller the read door REFUSES writes none of the
// object's records, whatever its write addresses: the predicate update and
// delete it addresses are answered the read door's own refusal before the
// write runs, and its by-id update and delete are refused too.
//
// The HTTP door: a `runAs: 'user'` flow started at
// `POST /automation/:name/trigger`, whose `update_record` / `delete_record`
// node declares bulk intent (`multi: true`) over a filter the start input
// supplies — a predicate write under the caller's own identity, addressed by
// that caller. The object's read is gated on a capability the writer lacks and
// its writes are not (ADR-0066 ⑤): since an object permission that edits or
// deletes a record also reads it, the one shape in which the write door admits
// a caller the read door refuses. The boot is the production `single` shape.
//
//   1. ⭐ the writer's predicate update and delete answer the read door's
//      refusal (the run fails with the node's inner refusal), for a filter
//      naming rows and a filter naming none alike, and no row changes;
//   2. control: a principal holding the capability keeps its predicate write;
//   3. control: the by-id update and the by-id delete give the writer the read
//      door's refusal for its own row, another user's row and an id naming
//      none alike (#39225; #21829 ruling B). Delete on an owned
//      `public_read_write` object follows the owner (ruling of record
//      7288570890, C), so the owner's row and another user's row take
//      different branches of step 2.7; both ask the read door.

const GATED_READ_CAP = 'pw_gated_read';

/** Read-gated on a capability; writes are not gated. No row-level policy binds it. */
const buildPwGated = () => ObjectSchema.create({
  name: 'pw_gated',
  label: 'Predicate Write Gated',
  pluralLabel: 'Predicate Write Gated',
  sharingModel: 'public_read_write',
  requiredPermissions: { read: [GATED_READ_CAP] },
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    tag: Field.text({ label: 'Tag' }),
  },
});

/** `start → <verb>_record (multi, filtered by the `tag` input) → end`, as the triggering user. */
const sweepFlow = (verb: 'update' | 'delete'): Flow => ({
  name: `pw_gated_sweep_${verb}`,
  label: `Sweep gated rows by tag (${verb})`,
  type: 'autolaunched',
  runAs: 'user',
  variables: [{ name: 'tag', type: 'text', isInput: true }],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    verb === 'update'
      ? {
          id: 'sweep',
          type: 'update_record',
          label: 'Sweep',
          config: { objectName: 'pw_gated', filter: { tag: { dialect: 'cel', source: 'tag' } }, fields: { name: 'swept' }, multi: true },
        }
      : {
          id: 'sweep',
          type: 'delete_record',
          label: 'Sweep',
          config: { objectName: 'pw_gated', filter: { tag: { dialect: 'cel', source: 'tag' } }, multi: true },
        },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'sweep' },
    { id: 'e2', source: 'sweep', target: 'end' },
  ],
} as Flow);

const buildGatedStackDefinition = () =>
  defineStack({
    manifest: {
      id: 'com.dogfood.predicate-write-read-door-refusal',
      version: '0.0.0',
      type: 'app',
      name: 'Predicate write: a caller the read door refuses',
      description:
        'A read-gated object and two user-mode flows that update or delete its rows by a filter: the answer a caller the read door refuses gets from a predicate write.',
    },
    objects: [buildPwGated()],
    flows: [sweepFlow('update'), sweepFlow('delete')],
  });

/** Every bit on the object, and not the capability its read requires. */
const gatedWriterSet: PermissionSet = PermissionSetSchema.parse({
  name: 'pw_gated_writer',
  label: 'Predicate write fixture — gated writer',
  objects: { pw_gated: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
});

/** The capability the object's read requires, and nothing else. */
const gatedReaderSet: PermissionSet = PermissionSetSchema.parse({
  name: 'pw_gated_reader',
  label: 'Predicate write fixture — gated reader',
  systemPermissions: [GATED_READ_CAP],
  objects: {},
});

describe('a write from a caller the read door refuses is refused, whatever rows it addresses (HTTP door)', () => {
  let stack: VerifyStack;
  let ql: any;
  let writerTok: string;
  let readerTok: string;
  const ids: Record<string, string[]> = {};

  interface Answer { status: number; body: any }
  const call = async (token: string, method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.apiAs(token, method, path, body);
    let parsed: unknown;
    try { parsed = await res.json(); } catch { parsed = undefined; }
    return { status: res.status, body: parsed };
  };
  const trigger = (token: string, verb: 'update' | 'delete', tag: string) =>
    call(token, 'POST', `/automation/pw_gated_sweep_${verb}/trigger`, { params: { tag } });
  /** The refusal an HTTP answer carries: code and message, whichever envelope spells them. */
  const refusalOf = (a: Answer) => ({
    code: a.body?.error?.code ?? a.body?.code,
    message: typeof a.body?.error === 'string' ? a.body.error : a.body?.error?.message ?? a.body?.message,
  });
  /** Every row, as the system reads it. */
  const snapshot = async () =>
    JSON.stringify(
      ((await ql.find('pw_gated', { limit: 100, context: SYS })) as any[])
        .map((r) => [r.id, r.name, r.tag])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );

  beforeAll(async () => {
    stack = await bootStack(buildGatedStackDefinition() as never, {
      orgContext: true,
      automation: true,
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, gatedWriterSet, gatedReaderSet],
        fallbackPermissionSet: gatedWriterSet.name,
      }),
    });
    await stack.signIn();
    ql = await stack.kernel.getServiceAsync<any>('objectql');
    const defaultOrg = await ql.findOne('sys_organization', { where: { slug: 'default' }, context: SYS });
    expect(defaultOrg?.id, 'the `single` boot names a Default Organization').toBeTruthy();
    const grant = async (email: string, sets: string[]): Promise<string> => {
      const token = await stack.signUp(email);
      const userId = (await ql.findOne('sys_user', { where: { email }, context: SYS }))?.id;
      expect(userId, `${email} provisioned`).toBeTruthy();
      for (const name of sets) {
        expect(await catalogPermissionSet(ql, name), `fixture permission set ${name} served by the security catalog`).toBeTruthy();
        await ql.insert('sys_user_permission_set', {
          id: `ups_${userId}_${name}`, user_id: userId, permission_set: name, organization_id: String(defaultOrg.id),
        }, { context: SYS });
      }
      return token;
    };
    writerTok = await grant('pw-gated-writer@verify.test', [gatedWriterSet.name]);
    readerTok = await grant('pw-gated-reader@verify.test', [gatedWriterSet.name, gatedReaderSet.name]);

    // Each principal's rows are created under its own context, as the REST door
    // resolves it for its bearer token, so the platform's ownership floor admits
    // that principal's writes to them: what refuses the writer below is its
    // read, never the floor.
    const contextFor = async (token: string) => {
      const authService: any = await stack.kernel.getServiceAsync('auth');
      let api: any = authService?.api;
      if (!api && typeof authService?.getApi === 'function') api = await authService.getApi();
      return resolveAuthzContext({
        userAuthGates: undefined,
        apiKeyLifecycle: undefined,
        ql,
        headers: new Headers({ authorization: `Bearer ${token}` }),
        getSession: async (h: any) => api?.getSession?.({ headers: h }),
      });
    };
    const writerCtx = await contextFor(writerTok);
    const readerCtx = await contextFor(readerTok);
    const seeds = [
      ['alpha', 2, writerCtx],
      ['beta', 2, writerCtx],
      ['gamma', 2, readerCtx],
      ['delta', 1, readerCtx],
      ['epsilon', 1, writerCtx],
      ['kappa', 1, SYS],
    ] as const;
    for (const [tag, n, context] of seeds) {
      ids[tag] = [];
      for (let i = 0; i < n; i++) {
        ids[tag].push(String((await ql.insert('pw_gated', { name: `${tag} ${i}`, tag }, { context: { ...context } })).id));
      }
    }

    await assertArmed([
      armedWhen({
        control: 'the writer holds the write grant and not the capability the read requires — the read door refuses it',
        disarmedBy: 'a writer holding the capability (it reads, and measures the control) or missing the grant (an object refusal)',
        observe: async () => ({
          ctx: await resolveAuthzFor(stack, writerTok),
          read: (await call(writerTok, 'GET', '/data/pw_gated')).status,
        }),
        armed: ({ ctx, read }) =>
          ctx.permissions.includes(gatedWriterSet.name) && !ctx.permissions.includes(gatedReaderSet.name) && read === 403,
        describe: ({ ctx, read }) => `permissions=${JSON.stringify(ctx.permissions)} GET=${read}`,
      }),
      armedWhen({
        control: 'the reader holds the write grant and the capability — the read door answers it',
        disarmedBy: 'a reader missing the capability: the control then measures the refused caller twice',
        observe: async () => ({
          ctx: await resolveAuthzFor(stack, readerTok),
          read: (await call(readerTok, 'GET', '/data/pw_gated')).status,
        }),
        armed: ({ ctx, read }) =>
          ctx.permissions.includes(gatedWriterSet.name) && ctx.permissions.includes(gatedReaderSet.name) && read === 200,
        describe: ({ ctx, read }) => `permissions=${JSON.stringify(ctx.permissions)} GET=${read}`,
      }),
    ]);
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
  });

  for (const [verb, tag] of [['update', 'alpha'], ['delete', 'beta']] as const) {
    it(`${verb}: the writer's predicate ${verb} answers the read door's refusal, for rows and for none, and no row changes`, async () => {
      const read = await call(writerTok, 'GET', '/data/pw_gated');
      expect(read.status, JSON.stringify(read.body)).toBe(403);
      const readRefusal = refusalOf(read);
      expect(readRefusal.code).toBe('PERMISSION_DENIED');
      const before = await snapshot();

      const rows = await trigger(writerTok, verb, tag);
      const none = await trigger(writerTok, verb, 'nowhere');

      for (const got of [rows, none]) {
        expect(got.status, JSON.stringify(got.body)).toBe(400);
        expect(got.body?.error?.code, JSON.stringify(got.body)).toBe('FLOW_FAILED');
        expect(got.body?.data, JSON.stringify(got.body)).toBeUndefined();
        expect(got.body?.error?.details?.innerRefusal, JSON.stringify(got.body)).toEqual(readRefusal);
      }
      expect(none.body?.error?.message).toBe(rows.body?.error?.message);
      // Refused means untouched — every row of the object.
      expect(await snapshot()).toBe(before);
    });
  }

  it('control: a principal holding the capability keeps its predicate update and delete', async () => {
    const updated = await trigger(readerTok, 'update', 'gamma');
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect(updated.body?.data?.success, JSON.stringify(updated.body)).toBe(true);
    for (const id of ids.gamma) {
      expect((await ql.findOne('pw_gated', { where: { id }, context: SYS }))?.name).toBe('swept');
    }

    const deleted = await trigger(readerTok, 'delete', 'delta');
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
    expect(deleted.body?.data?.success, JSON.stringify(deleted.body)).toBe(true);
    for (const id of ids.delta) expect(await ql.findOne('pw_gated', { where: { id }, context: SYS })).toBeFalsy();
    // Its filter wrote nothing else.
    expect((await ql.findOne('pw_gated', { where: { id: ids.kappa[0] }, context: SYS }))?.name).toBe('kappa 0');
  });

  it('control: the by-id update and delete give the writer one refusal, the read door\'s, for its own row, another user\'s row and an id naming none; no row is touched', async () => {
    // A row of the writer's own that no other case here addresses.
    const id = ids.epsilon[0];
    // A row another user owns (the reader's); no case here deletes it.
    const others = ids.gamma[0];
    const missing = 'pwgatedmissing0001';
    /** The answer with the caller-supplied id written out, so two ids compare. */
    const withoutId = (a: Answer, written: string) => JSON.stringify(a).split(written).join('ID');

    const row = await call(writerTok, 'PATCH', `/data/pw_gated/${id}`, { name: 'should not land' });
    const othersRow = await call(writerTok, 'PATCH', `/data/pw_gated/${others}`, { name: 'should not land' });
    const none = await call(writerTok, 'PATCH', `/data/pw_gated/${missing}`, { name: 'should not land' });
    expect(row.status, JSON.stringify(row.body)).toBe(403);
    expect(refusalOf(row).code, JSON.stringify(row.body)).toBe('PERMISSION_DENIED');
    expect(withoutId(othersRow, others)).toBe(withoutId(row, id));
    expect(withoutId(none, missing)).toBe(withoutId(row, id));

    // [Ruling of record 7288570890, C] Delete on this owned public_read_write
    // object follows the owner, as on `private`: the writer's own row passes
    // the sharing verdict and another user's row does not, so they take
    // different branches of step 2.7. [#39225] Both ask the read door, so the
    // own row, another user's row and an id naming none get its one refusal,
    // and nothing about any row is told.
    const ownDelete = await call(writerTok, 'DELETE', `/data/pw_gated/${id}`);
    const othersDelete = await call(writerTok, 'DELETE', `/data/pw_gated/${others}`);
    const noneDelete = await call(writerTok, 'DELETE', `/data/pw_gated/${missing}`);
    expect(ownDelete.status, JSON.stringify(ownDelete.body)).toBe(403);
    expect(refusalOf(ownDelete).code, JSON.stringify(ownDelete.body)).toBe('PERMISSION_DENIED');
    expect(withoutId(othersDelete, others)).toBe(withoutId(ownDelete, id));
    expect(withoutId(noneDelete, missing)).toBe(withoutId(ownDelete, id));

    expect((await ql.findOne('pw_gated', { where: { id }, context: SYS }))?.name).toBe('epsilon 0');
    expect(await ql.findOne('pw_gated', { where: { id: others }, context: SYS })).toBeTruthy();
  });
});
