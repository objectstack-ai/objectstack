// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48274] A reassign that states which hand-over it means, its own place or
 * the whole request, is refused when the approvers changed after the caller
 * read them, and the list stays as it is.
 *
 * An administrator who is also an approver opens a request; somebody else then
 * hands on the administrator's place. Reassigning from the page that still
 * shows the old list used to replace the WHOLE list with one person. A call
 * that states nothing is read as before.
 *
 * Driven through the real `ApprovalService` on a real `ObjectQL` over
 * `SqlDriver` (better-sqlite3, in-memory).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { validateActionParams, type ResolvedActionParam } from '@objectstack/spec/ui';
import { createMemoryI18n } from '@objectstack/core';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { ApprovalsTranslations } from './translations/index.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const ORG = 'org_a';
const as = (userId: string, permissions: string[] = []) =>
  ({ userId, tenantId: ORG, positions: [], permissions }) as any;
const ADMIN_1 = as('u_admin_1', ['organization_admin']);
const ADMIN_2 = as('u_admin_2', ['organization_admin']);
const USERS = ['u_sub', 'u_admin_1', 'u_admin_2', 'u_ann', 'u_ben', 'u_cho', 'u_dan', 'u_eve'];

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const objectDef = (name: string, fields: string[]) => ({
  name,
  label: name,
  fields: Object.fromEntries([
    ['id', { ...text('id'), primaryKey: true }],
    ...fields.map((f) => [f, text(f)]),
  ]),
});

/** The plugin's own object definitions, as its manifest registers them. */
async function packageObjects(): Promise<any[]> {
  let manifest: any;
  await new ApprovalsServicePlugin().init({
    getService: (name: string) => {
      if (name === 'manifest') return { register: (m: any) => { manifest = m; } };
      throw new Error(`no service '${name}'`);
    },
    logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
  } as any);
  return manifest.objects;
}

describe('a reassign that states which hand-over it means (#48274)', () => {
  let engine: ObjectQL;
  let svc: ApprovalService;
  const told: string[][] = [];

  const open = async (key: string, approvers = ['u_admin_1', 'u_ben', 'u_cho'].map((value) => ({ type: 'user', value }))): Promise<any> => {
    await engine.insert('crm_deal', { id: `D_${key}`, title: key, organization_id: ORG }, { context: SYSTEM } as any);
    return svc.openNodeRequest({
      object: 'crm_deal', recordId: `D_${key}`, runId: `run_${key}`, nodeId: 'review', flowName: 'deal_review',
      config: { approvers, behavior: 'unanimous' } as any,
      submitterId: 'u_sub', record: { id: `D_${key}`, title: key }, organizationId: ORG,
    }, as('u_sub'));
  };
  const stored = async (id: string) => {
    const [row]: any[] = await engine.find('sys_approval_request', { where: { id }, context: SYSTEM });
    return { pending: row.pending_approvers, status: row.status, updated: row.updated_at, config: row.node_config_json };
  };
  const moves = async (id: string): Promise<any[]> => engine.find('sys_approval_action', {
    where: { request_id: id, action: 'reassign' }, context: SYSTEM,
  });
  const refusal = (call: Promise<unknown>): Promise<any> => call.then(
    () => { throw new Error('the call was taken'); }, (err) => err,
  );

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [
      objectDef('sys_user', ['name', 'email']),
      objectDef('sys_member', ['user_id', 'organization_id', 'role', 'valid_until']),
      objectDef('crm_deal', ['title']),
      ...(await packageObjects()),
    ]) engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    await engine.syncSchemas();
    for (const id of USERS) {
      await engine.insert('sys_user', { id, name: id, email: `${id}@example.com`, organization_id: ORG }, { context: SYSTEM } as any);
      await engine.insert('sys_member', {
        id: `m_${id}`, user_id: id, organization_id: ORG, role: id.startsWith('u_admin') ? 'admin' : 'member', valid_until: null,
      }, { context: SYSTEM } as any);
    }
    const i18n = createMemoryI18n();
    for (const [locale, data] of Object.entries(ApprovalsTranslations)) i18n.loadTranslations(locale, data as Record<string, unknown>);
    svc = new ApprovalService({
      engine: engine as any,
      logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} } as any,
      i18nServiceSource: () => i18n,
    });
    svc.attachMessaging({
      emit: async (input: any) => { if (input.topic === 'approval.reassigned') told.push(input.audience); },
    } as any);
  }, 60_000);

  afterAll(async () => { await engine?.destroy(); });

  /** Open a request `u_admin_1` is on, then have the other administrator hand that place to `u_dan`. */
  const openAndMove = async (key: string): Promise<string> => {
    const { id } = await open(key);
    await svc.reassign(id, { actorId: 'u_admin_2', from: 'u_admin_1', to: 'u_dan' }, ADMIN_2);
    told.length = 0;
    return id;
  };
  const SEEN = ['u_admin_1', 'u_ben', 'u_cho'];

  it('own place: refused once the place was handed on, and the other approvers stay', async () => {
    const id = await openAndMove('moved');
    const before = await stored(id);
    expect(before.pending).toBe('u_dan,u_ben,u_cho');

    const err = await refusal(svc.reassign(id, { actorId: 'u_admin_1', to: 'u_eve', handOver: 'own_place' }, ADMIN_1));

    // `INVALID_STATE` is the prefix the REST door answers 409 on.
    expect(String(err.message)).toMatch(/^INVALID_STATE: /);
    expect(await stored(id)).toEqual(before);
    expect(await moves(id)).toHaveLength(1);
    expect(told).toEqual([]);
  });

  it('own place: still held, it moves that place alone, whatever else changed on the list', async () => {
    const { id } = await open('held');
    await svc.reassign(id, { actorId: 'u_admin_2', from: 'u_ben', to: 'u_dan' }, ADMIN_2);
    await svc.reassign(id, { actorId: 'u_admin_1', to: 'u_eve', handOver: 'own_place' }, ADMIN_1);
    expect((await stored(id)).pending).toBe('u_eve,u_dan,u_cho');
  });

  it('whole request: takes every place when the list is the one the caller was shown, in any order', async () => {
    const { id } = await open('whole');
    await svc.reassign(
      id, { actorId: 'u_admin_2', to: 'u_eve', handOver: 'whole_request', seenApprovers: [...SEEN].reverse() }, ADMIN_2,
    );
    expect((await stored(id)).pending).toBe('u_eve');
    expect((await moves(id)).map((m) => m.reassign_from).sort()).toEqual([...SEEN].sort());
  });

  it('whole request: refused when the list changed after the caller saw it, or the caller holds a place by now', async () => {
    const id = await openAndMove('whole_stale');
    const before = await stored(id);
    const stale = await refusal(svc.reassign(
      id, { actorId: 'u_admin_2', to: 'u_eve', handOver: 'whole_request', seenApprovers: SEEN }, ADMIN_2,
    ));
    const { id: other } = await open('whole_holder');
    const holder = await refusal(svc.reassign(other, { actorId: 'u_admin_1', to: 'u_eve', handOver: 'whole_request' }, ADMIN_1));
    for (const err of [stale, holder]) expect(String(err.message)).toMatch(/^INVALID_STATE: /);
    expect(await stored(id)).toEqual(before);
    expect((await stored(other)).pending).toBe(SEEN.join(','));
  });

  it('whole request: the system takes every place too, and nobody else may', async () => {
    const { id } = await open('system');
    const err = await refusal(svc.reassign(id, { actorId: 'u_ben', to: 'u_eve', handOver: 'whole_request' }, as('u_ben')));
    expect(String(err.message)).toMatch(/^FORBIDDEN: /);
    await svc.reassign(id, { actorId: 'u_dan', to: 'u_eve', handOver: 'whole_request', seenApprovers: SEEN }, SYSTEM);
    expect((await stored(id)).pending).toBe('u_eve');
    expect(await moves(id)).toHaveLength(3);
  });

  it('own place: an approver who is no administrator gets the same answer, and without the key the 403 of before', async () => {
    const { id } = await open('former');
    await svc.reassign(id, { actorId: 'u_ben', to: 'u_dan' }, as('u_ben'));
    const before = await stored(id);
    const stated = await refusal(svc.reassign(id, { actorId: 'u_ben', to: 'u_eve', handOver: 'own_place' }, as('u_ben')));
    const bare = await refusal(svc.reassign(id, { actorId: 'u_ben', to: 'u_eve' }, as('u_ben')));
    expect(String(stated.message)).toMatch(/^INVALID_STATE: /);
    expect(String(bare.message)).toMatch(/^FORBIDDEN: /);
    expect(await stored(id)).toEqual(before);
  });

  it('a call that states nothing is read as before: the whole request changes hands', async () => {
    const id = await openAndMove('bare');
    await svc.reassign(id, { actorId: 'u_admin_1', to: 'u_eve' }, ADMIN_1);
    expect((await stored(id)).pending).toBe('u_eve');
  });

  it('a statement that cannot be read, or says it twice, is refused', async () => {
    const { id } = await open('unreadable');
    const before = await stored(id);
    for (const said of [
      { handOver: 'mine' },
      { handOver: 'own_place', from: 'u_admin_1' },
      { handOver: 'own_place', seenApprovers: SEEN },
      { seenApprovers: SEEN },
      { handOver: 'whole_request', seenApprovers: 'u_ben' },
    ]) {
      const err = await refusal(svc.reassign(id, { actorId: 'u_admin_1', to: 'u_eve', ...said } as any, ADMIN_1));
      expect(String(err.message), JSON.stringify(said)).toMatch(/^VALIDATION_FAILED: /);
    }
    expect(await stored(id)).toEqual(before);
  });

  it('the refusal speaks to the person in their language and shows no id', async () => {
    const id = await openAndMove('language');
    const call = (locale?: string) => refusal(svc.reassign(
      id, { actorId: 'u_admin_1', to: 'u_eve', handOver: 'own_place' }, { ...ADMIN_1, ...(locale ? { locale } : {}) },
    ));
    const [english, chinese] = [await call(), await call('zh-CN')];
    for (const err of [english, chinese]) {
      expect(typeof err.userMessage).toBe('string');
      expect(err.userMessage).not.toMatch(/u_|INVALID_STATE/);
    }
    expect(english.userMessage).not.toMatch(/[\u4e00-\u9fff]/);
    expect(chinese.userMessage).toMatch(/[\u4e00-\u9fff]/);
  });
});

describe('the declared Reassign action, as the action door judges what it is sent (#48274)', () => {
  const declared: any[] = (SysApprovalRequest as any).actions.find((a: any) => a.name === 'approval_reassign').params;
  const params = declared.map((p): ResolvedActionParam => ({
    name: p.name ?? p.field, type: p.type ?? 'lookup', multiple: false, required: p.required === true,
  }));
  const refused = (bag: Record<string, unknown>) => validateActionParams(params, bag).map((issue) => issue.param);

  it('admits the two statements, and still refuses every key it does not declare', () => {
    expect(refused({ to: 'u_eve', handOver: 'whole_request', seenApprovers: ['u_ann'] })).toEqual([]);
    expect(refused({ to: 'u_eve', from: 'u_ann', hand_over: 'own_place', onlyWaitingSlot: true }).sort())
      .toEqual(['from', 'hand_over', 'onlyWaitingSlot']);
  });

  it('asks a person for neither: the dialog hides both, and neither is required', () => {
    for (const name of ['handOver', 'seenApprovers']) {
      const param = declared.find((p) => p.name === name);
      expect(param.visible?.source ?? param.visible).toBe('false');
      expect(param.required).not.toBe(true);
    }
  });
});
