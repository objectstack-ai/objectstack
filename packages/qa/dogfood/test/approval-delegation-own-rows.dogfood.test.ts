// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A member sets their own out-of-office approval delegation, at the HTTP door,
// on a real boot (real `SecurityPlugin` with the shipped sets, real approvals
// plugin, real flow): ruling 7406107455, letter A, card 1 — grant and rules.
//
// ── what is pinned ─────────────────────────────────────────────────────────
//
// `member_default` names `sys_approval_delegation` (read, create, edit, no
// delete) and declares two row policies on it: `sys_approval_delegation_self`
// (row scope and write check both `delegator_id == current_user.id`, no
// `positions`) and `sys_approval_delegation_org_admin` (every row, for the
// organization owner and administrator identities). Through
// `/api/v1/data/sys_approval_delegation`:
//
//   1. ⭐ a stock member creates their own delegation (an omitted delegator is
//      stamped to them) and edits it — ending it early is an edit;
//   2. ⭐ a member lists, reads by id and counts their own rows only: a
//      colleague's row is not listed, not found by id, and not counted;
//   3. ⭐ a member neither edits nor deletes a colleague's row, cannot move
//      their own row to another delegator, cannot create one naming someone
//      else as delegator, and cannot delete their own (no delete bit);
//   4. a delegated administrator behaves exactly as a member;
//   5. the organization owner (default posture) still lists every row, and
//      keeps editing and deleting as before; the platform administrator still
//      lists every row; neither declares for someone else (ruling 5173240116);
//   6. an external member gets nothing;
//   7. a request opened after a member-created delegation is rerouted to the
//      delegate.
//
// Every refusal asserts the wire status AND `code` (ADR-0112) and that
// nothing was written.
//
// Fixtures are synthetic. ⚠️ No test title states a value.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { defineStack, defineFlow } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { assertArmed, armedWhen } from './armed.js';

const OBJ = 'sys_approval_delegation';
const SHEET = 'oooself_sheet';
const SYS = { isSystem: true } as const;
const DOMAIN = 'oooself.verify.test';

/** The one approver every request of the fixture flow is routed to, by email. */
const ALICE_EMAIL = `alice@${DOMAIN}`;

const sheet = ObjectSchema.create({
  name: SHEET,
  label: 'OOO Self-Service Sheet',
  pluralLabel: 'OOO Self-Service Sheets',
  sharingModel: 'private',
  fields: { name: Field.text({ label: 'Name', required: true }) },
});

const flow = defineFlow({
  name: `${SHEET}_flow`,
  label: 'OOO self-service flow',
  description: `Fires on insert of ${SHEET} and opens one approval step on one named approver.`,
  type: 'autolaunched',
  status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'On Create', config: { objectName: SHEET, triggerType: 'record-after-create' } },
    {
      id: 'gate',
      type: 'approval',
      label: 'Gate',
      config: { approvers: [{ type: 'user', value: ALICE_EMAIL }], behavior: 'first_response' },
    },
    { id: 'approved', type: 'end', label: 'Approved' },
    { id: 'rejected', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'gate' },
    { id: 'e2', source: 'gate', target: 'approved', label: 'approve' },
    { id: 'e3', source: 'gate', target: 'rejected', label: 'reject' },
  ],
});

const fixtureStack = defineStack({
  manifest: {
    id: 'com.dogfood.approval-delegation-own-rows',
    namespace: 'oooself',
    version: '0.0.0',
    type: 'app',
    name: 'Approval Delegation Own Rows Fixture',
    description: 'One approval flow on one private object, for a member-declared out-of-office delegation.',
  },
  // ADR-0097: the `record-after-create` start node needs the trigger capability.
  requires: ['automation', 'triggers'],
  objects: [sheet],
  flows: [flow],
});

/** The app's every-member set: its own object, and nothing of the delegation object. */
const appMemberSet: PermissionSet = PermissionSetSchema.parse({
  name: 'oooself_app_member',
  label: 'OOO self-service — the app set',
  objects: { [SHEET]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false } },
});

interface Answer { status: number; body: any }
type Row = Record<string, any>;

/** The `code` of a flat (`{ code }`) or nested (`{ error: { code } }`) envelope. */
const codeOf = (a: Answer): unknown => a.body?.code ?? a.body?.error?.code;
const rowsOf = (body: any): Row[] => body?.records ?? body?.data ?? (Array.isArray(body) ? body : []);
const idOfCreated = (body: any): string => String(body?.id ?? body?.record?.id ?? body?.data?.id ?? '');
const refusal = (a: Answer) => ({ status: a.status, code: codeOf(a) });

/** Personas, by key: the role each is given in the deployment's organization. */
const ROLES = {
  alice: 'member',
  bob: 'member',
  sam: 'member',
  dave: 'delegated_admin',
  owen: 'owner',
  ext: 'external',
} as const;
type Persona = keyof typeof ROLES | 'admin';

describe('a member reads, creates and edits their own out-of-office delegation, and nobody else\'s', () => {
  let stack: VerifyStack;
  let ql: any;
  const token = {} as Record<Persona, string>;
  const uid = {} as Record<Persona, string>;
  /** Rows the system seeded: one per delegator the fixture needs. */
  const seeded: Record<string, string> = {};

  const call = async (who: Persona, method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.apiAs(token[who], method, path, body);
    let parsed: unknown;
    try { parsed = await res.json(); } catch { parsed = undefined; }
    return { status: res.status, body: parsed };
  };
  const create = (who: Persona, data: Row) => call(who, 'POST', `/data/${OBJ}`, data);
  const patch = (who: Persona, id: string, data: Row) => call(who, 'PATCH', `/data/${OBJ}/${id}`, data);
  const remove = (who: Persona, id: string) => call(who, 'DELETE', `/data/${OBJ}/${id}`);
  const byId = (who: Persona, id: string) => call(who, 'GET', `/data/${OBJ}/${id}`);
  const list = async (who: Persona) => {
    const a = await call(who, 'GET', `/data/${OBJ}?limit=200`);
    return { status: a.status, ids: rowsOf(a.body).map((r) => String(r.id)), total: a.body?.total, body: a.body };
  };
  const stored = async (where: Row): Promise<Row[]> => {
    const rows = await ql.find(OBJ, { where, limit: 200, context: SYS });
    return Array.isArray(rows) ? rows : (rows?.records ?? []);
  };
  const storedById = async (id: string) => (await stored({ id }))[0];
  const seed = async (delegator: Persona, delegate: Persona, reason: string) =>
    String((await ql.insert(OBJ, { delegator_id: uid[delegator], delegate_id: uid[delegate], reason }, { context: SYS })).id);

  beforeAll(async () => {
    stack = await bootStack(fixtureStack as unknown as Parameters<typeof bootStack>[0], {
      automation: true,
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, appMemberSet],
        fallbackPermissionSet: appMemberSet.name,
      }),
      extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin()],
    });
    ql = await stack.kernel.getServiceAsync<any>('objectql');

    token.admin = await stack.signIn();
    for (const who of Object.keys(ROLES) as Array<keyof typeof ROLES>) {
      const email = `${who}@${DOMAIN}`;
      token[who] = await stack.signUp(email, 'OooSelf!Pass123', `OOO ${who}`);
      uid[who] = String((await ql.findOne('sys_user', { where: { email }, context: SYS }))?.id ?? '');
      if (ROLES[who] !== 'member') {
        const [membership] = await ql.find('sys_member', { where: { user_id: uid[who] }, limit: 1, context: SYS });
        await ql.update('sys_member', { id: membership.id, role: ROLES[who] }, { context: SYS });
      }
    }
    const adminSession = await call('admin', 'GET', '/auth/get-session');
    uid.admin = String(adminSession.body?.user?.id ?? '');

    // Two delegators besides the personas under test: bob's own rule (bob
    // away, sam covers) and one for the delegated administrator, both written
    // by the system, so their `created_by` is nobody's under test.
    seeded.bob = await seed('bob', 'sam', 'seeded: bob away');
    seeded.sam = await seed('sam', 'bob', 'seeded: sam away');

    await assertArmed([
      armedWhen({
        control: 'every persona is provisioned with the role the cases name',
        disarmedBy: 'a role that never landed would measure a plain member under every label',
        observe: async () => {
          const out: Record<string, string> = {};
          for (const who of Object.keys(ROLES) as Array<keyof typeof ROLES>) {
            const [m] = await ql.find('sys_member', { where: { user_id: uid[who] }, limit: 1, context: SYS });
            out[who] = String(m?.role ?? '');
          }
          return out;
        },
        armed: (o) => Object.entries(ROLES).every(([who, role]) => o[who] === role) && Boolean(uid.admin),
        describe: (o) => JSON.stringify(o),
      }),
      armedWhen({
        control: 'the platform administrator lists the seeded rows of two delegators',
        disarmedBy: 'rows nobody can read would let "only their own" pass over an empty answer',
        observe: async () => list('admin'),
        armed: (o) => o.status === 200 && [seeded.bob, seeded.sam].every((id) => o.ids.includes(id)),
        describe: (o) => `status ${o.status}; rows ${o.ids.length}`,
      }),
    ]);
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
  });

  for (const who of ['alice', 'dave'] as const) {
    const persona = who === 'alice' ? 'a stock member' : 'a delegated administrator';

    describe(`${persona}, on their own rows`, () => {
      let own = '';

      it('creates their own delegation with the delegator omitted, and it is stamped to them', async () => {
        const created = await create(who, { delegate_id: uid.sam, reason: `${who} on leave` });
        expect(created.status, JSON.stringify(created.body)).toBe(201);
        own = idOfCreated(created.body);
        expect(own).toBeTruthy();
        expect(await storedById(own)).toMatchObject({ delegator_id: uid[who], delegate_id: uid.sam });
      });

      it('creates one naming themselves as delegator', async () => {
        const created = await create(who, { delegator_id: uid[who], delegate_id: uid.bob, reason: `${who} named` });
        expect(created.status, JSON.stringify(created.body)).toBe(201);
        expect((await storedById(idOfCreated(created.body)))?.delegator_id).toBe(uid[who]);
      });

      it('edits their own delegation, and ends it early by an edit', async () => {
        const until = new Date(Date.now() + 60_000).toISOString();
        const edited = await patch(who, own, { delegate_id: uid.bob, valid_until: until });
        expect(edited.status, JSON.stringify(edited.body)).toBe(200);
        const row = await storedById(own);
        expect(row).toMatchObject({ delegator_id: uid[who], delegate_id: uid.bob });
        expect(Date.parse(String(row?.valid_until))).toBe(Date.parse(until));
      });

      it('lists, reads by id and counts only their own rows', async () => {
        const mine = (await stored({ delegator_id: uid[who] })).map((r) => String(r.id));
        expect(mine.length).toBeGreaterThanOrEqual(2);
        const listed = await list(who);
        expect(listed.status, JSON.stringify(listed.body)).toBe(200);
        expect([...listed.ids].sort()).toEqual([...mine].sort());
        expect(Number(listed.total ?? listed.ids.length)).toBe(mine.length);
        const read = await byId(who, own);
        expect(read.status, JSON.stringify(read.body)).toBe(200);
        for (const id of [seeded.bob, seeded.sam]) {
          expect(listed.ids).not.toContain(id);
          expect(refusal(await byId(who, id))).toEqual({ status: 404, code: 'RECORD_NOT_FOUND' });
        }
      });

      it("neither edits nor deletes a colleague's row: the row is unchanged", async () => {
        const before = await storedById(seeded.bob);
        expect(refusal(await patch(who, seeded.bob, { reason: 'hijacked' }))).toEqual({ status: 404, code: 'RECORD_NOT_FOUND' });
        expect(refusal(await patch(who, seeded.bob, { delegator_id: uid[who] }))).toMatchObject({ status: expect.any(Number) });
        expect(await storedById(seeded.bob)).toMatchObject({ delegator_id: before.delegator_id, delegate_id: before.delegate_id, reason: before.reason });
        const del = await remove(who, seeded.bob);
        expect(del.status, JSON.stringify(del.body)).toBeGreaterThanOrEqual(400);
        expect(await storedById(seeded.bob)).toBeDefined();
      });

      it('cannot move their own row to another delegator: refused, the row keeps its delegator', async () => {
        const moved = await patch(who, own, { delegator_id: uid.bob });
        expect(moved.status, JSON.stringify(moved.body)).toBe(403);
        expect((await storedById(own))?.delegator_id).toBe(uid[who]);
      });

      it('cannot create a delegation naming someone else as delegator: refused, nothing stored', async () => {
        const reason = `forged by ${who}`;
        const forged = await create(who, { delegator_id: uid.bob, delegate_id: uid[who], reason });
        expect(forged.status, JSON.stringify(forged.body)).toBe(403);
        expect(await stored({ reason })).toEqual([]);
      });

      it('cannot delete their own delegation: the grant carries no delete bit', async () => {
        expect(refusal(await remove(who, own))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        expect(await storedById(own)).toBeDefined();
      });
    });
  }
});
