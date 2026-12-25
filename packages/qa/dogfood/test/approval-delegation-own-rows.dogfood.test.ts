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
//   5. the organization owner (default posture) and the platform administrator
//      list every row, and on another person's row they may end it early (an
//      earlier end, and nothing else) or delete it: any other change is refused
//      whole, `403 FORBIDDEN` from the write guard, and the row is unchanged.
//      Neither declares for someone else (ruling 5173240116);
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
import { resolveAuthzContext } from '@objectstack/core';
import { defineStack, defineFlow } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { assertArmed, armedWhen } from './armed.js';

const OBJ = 'sys_approval_delegation';
const SHEET = 'oooself_sheet';
const SYS = { isSystem: true } as const;
const DOMAIN = 'oooself.verify.test';
const NOW = Date.now();
const DEPLOYMENT_WORDING = '本人以外は変更できません';

const sheet = ObjectSchema.create({
  name: SHEET,
  label: 'OOO Self-Service Sheet',
  pluralLabel: 'OOO Self-Service Sheets',
  sharingModel: 'private',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    // The person the request is routed to, by user id: a `field` approver.
    approver: Field.lookup('sys_user', { label: 'Approver' }),
  },
});

const flow = defineFlow({
  name: `${SHEET}_flow`,
  label: 'OOO self-service flow',
  description: `Fires on insert of ${SHEET} and opens one approval step on the user its approver field names.`,
  type: 'autolaunched',
  status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'On Create', config: { objectName: SHEET, triggerType: 'record-after-create' } },
    {
      id: 'gate',
      type: 'approval',
      label: 'Gate',
      config: { approvers: [{ type: 'field', value: 'approver' }], behavior: 'first_response' },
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
  /** Never a delegator, so a route that reaches her stops there. */
  cara: 'member',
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
  const seed = async (delegator: Persona, delegate: Persona, reason: string, window: Row = {}) =>
    String((await ql.insert(OBJ, { delegator_id: uid[delegator], delegate_id: uid[delegate], reason, ...window }, { context: SYS })).id);
  /** The authorization context the REST door builds for a persona, for the engine's predicate door. */
  const contextOf = async (who: Persona) => {
    const authService = await stack.kernel.getServiceAsync<any>('auth');
    const api = authService?.api ?? (await authService?.getApi?.());
    return resolveAuthzContext({
      userAuthGates: undefined,
      apiKeyLifecycle: undefined,
      ql,
      headers: new Headers({ authorization: `Bearer ${token[who]}` }),
      getSession: async (h: any) => api?.getSession?.({ headers: h }),
    });
  };
  /** A moment `days` from the start of the run, as the wire spells it. */
  const iso = (days: number) => new Date(NOW + days * 86_400_000).toISOString();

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
    // away, sam covers) and sam's own (sam away, bob covers), both written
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
        expect(refusal(await patch(who, seeded.bob, { delegator_id: uid[who] }))).toEqual({ status: 404, code: 'RECORD_NOT_FOUND' });
        expect(await storedById(seeded.bob)).toMatchObject({ delegator_id: before.delegator_id, delegate_id: before.delegate_id, reason: before.reason });
        expect(refusal(await remove(who, seeded.bob))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        expect(await storedById(seeded.bob)).toBeDefined();
      });

      it('cannot move their own row to another delegator: refused, the row keeps its delegator', async () => {
        // The own-row policy's write check refuses it before the write guard is asked.
        expect(refusal(await patch(who, own, { delegator_id: uid.bob }))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        expect((await storedById(own))?.delegator_id).toBe(uid[who]);
      });

      it('cannot create a delegation naming someone else as delegator: refused, nothing stored', async () => {
        const reason = `forged by ${who}`;
        // The write guard (plugin-approvals, unchanged) refuses it.
        expect(refusal(await create(who, { delegator_id: uid.bob, delegate_id: uid[who], reason }))).toEqual({ status: 403, code: 'FORBIDDEN' });
        expect(await stored({ reason })).toEqual([]);
      });

      it('cannot delete their own delegation: the grant carries no delete bit', async () => {
        expect(refusal(await remove(who, own))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        expect(await storedById(own)).toBeDefined();
      });
    });
  }

  describe('the organization owner and the platform administrator', () => {
    it('the organization owner lists every row, the members\' and the seeded ones', async () => {
      const all = (await stored({})).map((r) => String(r.id));
      const listed = await list('owen');
      expect(listed.status, JSON.stringify(listed.body)).toBe(200);
      expect([...listed.ids].sort()).toEqual([...all].sort());
      expect(new Set((await stored({})).map((r) => String(r.delegator_id))).size).toBeGreaterThanOrEqual(3);
    });

    it('the organization owner creates their own delegation, and changes every part of it', async () => {
      const created = await create('owen', { delegate_id: uid.sam, reason: 'owen on leave' });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const own = idOfCreated(created.body);
      expect((await storedById(own))?.delegator_id).toBe(uid.owen);
      const edited = await patch('owen', own, { delegate_id: uid.bob, valid_from: iso(1), valid_until: iso(9), reason: 'moved' });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      const later = await patch('owen', own, { valid_until: iso(20) });
      expect(later.status, JSON.stringify(later.body)).toBe(200);
      expect(await storedById(own)).toMatchObject({ delegate_id: uid.bob, reason: 'moved' });
      expect(Date.parse(String((await storedById(own))?.valid_until))).toBe(Date.parse(iso(20)));
    });

    it('the platform administrator lists every row and creates their own', async () => {
      const created = await create('admin', { delegate_id: uid.sam, reason: 'admin on leave' });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect((await storedById(idOfCreated(created.body)))?.delegator_id).toBe(uid.admin);
      const all = (await stored({})).map((r) => String(r.id));
      const listed = await list('admin');
      expect(listed.status, JSON.stringify(listed.body)).toBe(200);
      expect([...listed.ids].sort()).toEqual([...all].sort());
    });

    for (const who of ['owen', 'admin'] as const) {
      const label = who === 'owen' ? 'the organization owner' : 'the platform administrator';

      it(`${label} changes nothing else on a member's delegation: each refused, the row unchanged`, async () => {
        const id = await seed('sam', 'alice', `seeded: for ${who}`, { valid_from: iso(1), valid_until: iso(10) });
        const before = await storedById(id);
        const changes: Array<[string, Row]> = [
          ['the delegate', { delegate_id: uid.cara }],
          ['the start', { valid_from: iso(2) }],
          ['the reason', { reason: 'edited' }],
          ['a later end', { valid_until: iso(11) }],
          ['a cleared end', { valid_until: null }],
          ['an unreadable end', { valid_until: 'soon' }],
          ['an earlier end with the delegate', { valid_until: iso(5), delegate_id: uid.cara }],
          ['the delegator', { delegator_id: uid[who] }],
        ];
        for (const [what, data] of changes) {
          const answer = await patch(who, id, data);
          expect(refusal(answer), `${what}: ${JSON.stringify(answer.body)}`).toEqual({ status: 403, code: 'FORBIDDEN' });
          expect(answer.body?.userMessage ?? answer.body?.error?.userMessage, what)
            .toBe(BUILTIN_OPERATION_MESSAGES.en.approval_delegation_not_delegator);
          expect(await storedById(id), what).toEqual(before);
        }
      });

      it(`${label} ends a member's delegation early, and deletes it`, async () => {
        const id = await seed('sam', 'alice', `seeded: to end by ${who}`, { valid_until: iso(10) });
        const ended = await patch(who, id, { valid_until: iso(5) });
        expect(ended.status, JSON.stringify(ended.body)).toBe(200);
        const row = await storedById(id);
        expect(row).toMatchObject({ delegator_id: uid.sam, delegate_id: uid.alice, reason: `seeded: to end by ${who}` });
        expect(Date.parse(String(row?.valid_until))).toBe(Date.parse(iso(5)));
        const del = await remove(who, id);
        expect(del.status, JSON.stringify(del.body)).toBe(200);
        expect(await storedById(id)).toBeUndefined();
      });

      it(`${label} ends a member's delegation through the End Delegation action`, async () => {
        const id = await seed('sam', 'alice', `seeded: action by ${who}`, { valid_until: iso(10) });
        const end = (valid_until: string) =>
          call(who, 'POST', `/actions/${OBJ}/end_delegation`, { recordId: id, params: { valid_until } });
        expect((await end(iso(11))).status).toBe(403);
        expect(Date.parse(String((await storedById(id))?.valid_until))).toBe(Date.parse(iso(10)));
        const ended = await end(iso(5));
        expect(ended.status, JSON.stringify(ended.body)).toBe(200);
        expect(Date.parse(String((await storedById(id))?.valid_until))).toBe(Date.parse(iso(5)));
      });

      it(`${label} writing by a predicate over their own row and a member's is refused whole`, async () => {
        const reason = `predicate by ${who}`;
        const mine = idOfCreated((await create(who, { delegate_id: uid.sam, reason })).body);
        const theirs = await seed('bob', 'sam', reason);
        const before = [await storedById(mine), await storedById(theirs)];
        const attempt = ql.update(OBJ, { delegate_id: uid.cara }, {
          where: { reason }, multi: true, context: await contextOf(who),
        });
        await expect(attempt).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
        expect([await storedById(mine), await storedById(theirs)]).toEqual(before);
      });

      it(`${label} reads the refusal in their own language, in the deployment's wording where it has one`, async () => {
        const id = await seed('sam', 'alice', `seeded: wording for ${who}`);
        // The deployment's own wording, in one locale, in the service the plugin reads.
        const i18n = await stack.kernel.getServiceAsync<any>('i18n');
        i18n.loadTranslations('ja-JP', { errors: { approval_delegation_not_delegator: DEPLOYMENT_WORDING } });
        const wordingIn = async (locale: string) =>
          ql.update(OBJ, { id, reason: 'edited' }, { context: { ...(await contextOf(who)), locale } })
            .then(() => 'not refused', (e: any) => e.userMessage);
        expect(await wordingIn('zh-CN')).toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'].approval_delegation_not_delegator);
        expect(await wordingIn('ja-JP')).toBe(DEPLOYMENT_WORDING);
      });

      it(`${label} importing over their own row and a member's: each row is judged as theirs, the member's refused`, async () => {
        const mine = idOfCreated((await create(who, { delegate_id: uid.sam, reason: `import by ${who}` })).body);
        const theirs = await seed('bob', 'sam', 'seeded: import target', { valid_until: iso(10) });
        const before = await storedById(theirs);
        const load = (rows: Row[]) => call(who, 'POST', `/data/${OBJ}/import`, {
          format: 'json', writeMode: 'update', matchFields: ['id'], rows,
        });
        const answer = await load([{ id: mine, reason: 'imported' }, { id: theirs, reason: 'imported' }]);
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(answer.body.results.map((r: Row) => ({ ok: r.ok, code: r.code })), JSON.stringify(answer.body))
          .toEqual([{ ok: true, code: undefined }, { ok: false, code: 'FORBIDDEN' }]);
        expect((await storedById(mine))?.reason).toBe('imported');
        expect(await storedById(theirs)).toEqual(before);
      });

      it(`${label} still declares for nobody else: refused, nothing stored`, async () => {
        const reason = `forged by ${who}`;
        const forged = await create(who, { delegator_id: uid.bob, delegate_id: uid.sam, reason });
        expect(refusal(forged)).toEqual({ status: 403, code: 'FORBIDDEN' });
        expect(await stored({ reason })).toEqual([]);
      });
    }
  });

  describe('an external member gets nothing', () => {
    it('lists nothing, reads nothing by id, and creates nothing', async () => {
      expect(refusal(await call('ext', 'GET', `/data/${OBJ}`))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      expect(refusal(await byId('ext', seeded.bob))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      const reason = 'external on leave';
      const created = await create('ext', { delegate_id: uid.sam, reason });
      expect(refusal(created)).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      expect(await stored({ reason })).toEqual([]);
    });
  });

  describe('a member-created delegation reroutes the approvals opened after it', () => {
    it('a request opened afterwards on the delegator goes to the delegate', async () => {
      // Alice's earlier rows name backups who have rules of their own (a
      // route follows them); this one names cara, who has none.
      for (const r of await stored({ delegator_id: uid.alice })) await ql.delete(OBJ, { where: { id: r.id }, context: SYS });
      const created = await create('alice', { delegate_id: uid.cara, reason: 'alice away, cara covers' });
      expect(created.status, JSON.stringify(created.body)).toBe(201);

      const sheetRow = await call('sam', 'POST', `/data/${SHEET}`, { name: 'needs approval', approver: uid.alice });
      expect(sheetRow.status, JSON.stringify(sheetRow.body)).toBe(201);
      const [request] = await ql.find('sys_approval_request', {
        where: { object_name: SHEET, record_id: idOfCreated(sheetRow.body), status: 'pending' }, context: SYS,
      });
      expect(request, 'the flow opened a pending request').toBeTruthy();
      const raw = request.pending_approvers;
      const pending = (Array.isArray(raw) ? raw : typeof raw === 'string' && raw.startsWith('[') ? JSON.parse(raw) : [raw]).map(String);
      expect(pending).toEqual([uid.cara]);
    });
  });
});
