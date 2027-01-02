// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48053] A reassign that names an approver who is no longer on the list is
 * refused, and the list stays as it is.
 *
 * Two administrators hand over the same approver, one after the other. The
 * second call names somebody the first one already took off the list. It used
 * to fall to the administrator rescue, which replaces the WHOLE list: two
 * approvers the call never named lost their place. A call that names nobody
 * keeps the rescue.
 *
 * Driven through the real `ApprovalService` on a real `ObjectQL` over
 * `SqlDriver` (better-sqlite3, in-memory).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createMemoryI18n } from '@objectstack/core';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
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

describe('a reassign that names an approver who has left the list (#48053)', () => {
  let engine: ObjectQL;
  let svc: ApprovalService;
  const told: string[][] = [];

  const open = async (key: string, approvers = ['u_ann', 'u_ben', 'u_cho'].map((value) => ({ type: 'user', value }))): Promise<any> => {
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

  it('two administrators hand over the same approver: the second is refused and the list keeps the others', async () => {
    const { id } = await open('twice');
    await svc.reassign(id, { actorId: 'u_admin_1', from: 'u_ann', to: 'u_dan' }, ADMIN_1);
    const before = await stored(id);
    expect(before.pending).toBe('u_dan,u_ben,u_cho');
    told.length = 0;

    const err = await refusal(svc.reassign(id, { actorId: 'u_admin_2', from: 'u_ann', to: 'u_eve' }, ADMIN_2));

    // `INVALID_STATE` is the prefix the REST door answers 409 on.
    expect(String(err.message)).toMatch(/^INVALID_STATE: /);
    expect(await stored(id)).toEqual(before);
    expect((await moves(id)).map((m) => [m.actor_id, m.reassign_from, m.reassign_to]))
      .toEqual([['u_admin_1', 'u_ann', 'u_dan']]);
    expect(told).toEqual([]);
  });

  it('the refusal speaks to the administrator in their language and shows no id', async () => {
    const { id } = await open('language');
    const english = await refusal(svc.reassign(id, { actorId: 'u_admin_1', from: 'u_eve', to: 'u_dan' }, ADMIN_1));
    const chinese = await refusal(svc.reassign(
      id, { actorId: 'u_admin_1', from: 'u_eve', to: 'u_dan' }, { ...ADMIN_1, locale: 'zh-CN' },
    ));
    for (const err of [english, chinese]) {
      expect(typeof err.userMessage).toBe('string');
      expect(err.userMessage).not.toContain('u_eve');
    }
    expect(english.userMessage).not.toMatch(/[\u4e00-\u9fff]/);
    expect(chinese.userMessage).toMatch(/[\u4e00-\u9fff]/);
  });

  it('a system caller that names somebody who has left is refused too', async () => {
    const { id } = await open('system');
    const before = await stored(id);
    const err = await refusal(svc.reassign(id, { actorId: 'u_eve', from: 'u_eve', to: 'u_dan' }, SYSTEM));
    expect(String(err.message)).toMatch(/^INVALID_STATE: /);
    expect(await stored(id)).toEqual(before);
  });

  it('an approver, who may move only their own place, still gets FORBIDDEN', async () => {
    const { id } = await open('approver');
    const err = await refusal(svc.reassign(id, { actorId: 'u_ben', from: 'u_eve', to: 'u_dan' }, as('u_ben')));
    expect(String(err.message)).toMatch(/^FORBIDDEN: /);
    expect(err.userMessage).toBeUndefined();
  });

  it.each([
    ['an administrator', { actorId: 'u_admin_1' }, ADMIN_1],
    ['the system', { actorId: 'u_sys' }, SYSTEM],
  ])('%s who names nobody still hands the whole request to one person', async (_who, input, context) => {
    const { id } = await open(`whole_${input.actorId}`);
    await svc.reassign(id, { ...input, to: 'u_dan' }, context);
    expect((await stored(id)).pending).toBe('u_dan');
  });

  it.each(['', '  '])('a blank `from` (%j) counts as none: the whole request is handed over', async (from) => {
    const { id } = await open(`blank_${from.length}`);
    await svc.reassign(id, { actorId: 'u_admin_1', from, to: 'u_dan' }, ADMIN_1);
    expect((await stored(id)).pending).toBe('u_dan');
  });

  it('a request that waits on a position nobody holds is still rescued', async () => {
    const { id } = await open('unstaffed', [{ type: 'position', value: 'sales_manager' }]);
    await svc.reassign(id, { actorId: 'u_admin_1', to: 'u_dan' }, ADMIN_1);
    expect((await stored(id)).pending).toBe('u_dan');
  });
});
