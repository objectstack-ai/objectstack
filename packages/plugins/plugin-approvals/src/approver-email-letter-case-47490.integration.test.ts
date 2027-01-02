// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47490] A person named by email is the person whose account carries that
 * address, whatever its letter case.
 *
 * Every place a slot is written from an authored or typed address asks one
 * look-up (`accountOfAddress`, `approval-service/person-address.ts`) and keeps
 * the ACCOUNT's own spelling, so whatever compares a slot by exact text (the
 * inbox, a decision, the excluded submitter) finds it:
 *
 *  - an approver (`user`, `field`, `expression`), a fallback approver, a
 *    reassign target, an SLA escalation's `escalateTo`;
 *  - an address no account carries is answered as before;
 *  - where the accounts an address could mean differ only in letter case and
 *    none is spelled as written, it names nobody, and the log says so.
 *
 * [#47530] The person an escalation only tells (its action `notify`) is the
 * one the messaging service delivers an address to (`accountIdByAddress`,
 * `@objectstack/core`), in any letter case too.
 *
 * On a real `ObjectQL` over `SqlDriver` (better-sqlite3, in-memory), whose
 * text comparison is exact.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysNotification } from '@objectstack/platform-objects';
import {
  createInboxChannel, INBOX_OBJECT, InboxMessage, MessagingService, NotificationPreference, NotificationReceipt,
} from '@objectstack/service-messaging';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { installDefaultOrganization, installMemberships, DEFAULT_ORGANIZATION_ID } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string) =>
  ({ userId, positions: [], permissions: [], tenantId: DEFAULT_ORGANIZATION_ID }) as any;

const USERS = [
  { id: 'u_sub', name: 'Sam Submitter', email: 'sam@example.com' },
  { id: 'u_mail', name: 'Mia Mail', email: 'mail@example.com' },
  { id: 'u_alice', name: 'Alice', email: 'alice@example.com' },
  { id: 'u_stand', name: 'Stan Stand-in', email: 'stan@example.com' },
  { id: 'u_accent', name: 'Jos\u00e9 Accent', email: 'jos\u00e9@example.com' },
  // Accounts the platform's own sign-up never writes: it stores lower case.
  { id: 'u_mixed', name: 'Max Mixed', email: 'Max.Mixed@Example.com' },
  { id: 'u_twin_1', name: 'Twin One', email: 'twin@example.com' },
  { id: 'u_twin_2', name: 'Twin Two', email: 'Twin@example.com' },
];
const STORED = 'mail@example.com';
const WRITTEN = 'Mail@Example.com';

const text = (name: string, extra = {}) => ({ name, label: name, type: 'text' as const, ...extra });
const sysUser = { name: 'sys_user', label: 'User', fields: { id: text('id', { primaryKey: true }), name: text('name'), email: text('email') } };
const deal = {
  name: 'crm_deal', label: 'Deal',
  fields: { id: text('id', { primaryKey: true }), title: text('title'), reviewer: text('reviewer'), guests: { name: 'guests', label: 'guests', type: 'tags' as const } },
};
const FLOW = { name: 'deal_review', label: 'Deal Review', nodes: [{ id: 'review', type: 'approval', label: 'Review' }], edges: [] };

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

describe('#47490 — a person named by email is found in any letter case', () => {
  let engine: ObjectQL;
  let svc: ApprovalService;
  let now = Date.parse('2026-10-01T09:00:00.000Z');
  let warnings: string[] = [];

  const rowOf = async (id: string) =>
    ((await engine.find('sys_approval_request', { where: { id }, limit: 1, context: SYSTEM } satisfies EngineQueryOptions)) as any[])[0];
  const actionsOf = async (id: string) =>
    (await engine.find('sys_approval_action', { where: { request_id: id }, context: SYSTEM } satisfies EngineQueryOptions)) as any[];
  const slateOf = async (id: string) => String((await rowOf(id)).pending_approvers ?? '');
  const inboxOf = async (userId: string) =>
    ((await svc.listRequests({ approverId: userId, status: 'pending' } as any, asUser(userId))) as any[]).map((r) => r.id);
  const open = async (key: string, approvers: any[], config: Record<string, unknown> = {}, record: Record<string, unknown> = {}) => {
    const data = { id: `D_${key}`, title: key, ...record };
    await engine.insert('crm_deal', data, { context: SYSTEM } as any);
    const row: any = await svc.openNodeRequest({
      object: 'crm_deal', recordId: data.id, runId: `run_${key}`, nodeId: 'review',
      flowName: FLOW.name, flowLabel: FLOW.label, nodeLabel: 'Review',
      config: { approvers, behavior: 'first_response', ...config } as any,
      submitterId: 'u_sub', record: data,
    }, asUser('u_sub'));
    return row.id as string;
  };

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [sysUser, deal, SysNotification, InboxMessage, NotificationReceipt, NotificationPreference, ...(await packageObjects())]) {
      engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine as any);
    for (const u of USERS) await engine.insert('sys_user', u, { context: SYSTEM } as any);
    await installMemberships(engine as any, USERS.map((u) => u.id));

    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(now += 1000) },
      automation: {
        resume: async () => ({ status: 'completed' }),
        cancelRun: async () => undefined,
        getRun: async (runId: string) => ({ id: runId, status: 'paused' }),
        getFlow: async () => FLOW,
      } as any,
      logger: { warn: (m: string) => { warnings.push(m); }, info: () => {}, error: () => {}, debug: () => {} } as any,
    });
  });
  beforeEach(() => { warnings = []; });
  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('opening: the slot holds the account\'s own spelling, the request is in the inbox, and the person decides it', async () => {
    const id = await open('open', [{ type: 'user', value: WRITTEN }]);
    expect(await slateOf(id)).toBe(STORED);
    expect((await rowOf(id)).pending_approver_labels).toBe('Mia Mail');
    expect(warnings).toEqual([]);
    expect(await inboxOf('u_mail')).toContain(id);

    await svc.decideNode(id, { decision: 'approve', actorId: 'u_mail' }, asUser('u_mail'));
    expect((await rowOf(id)).status).toBe('approved');
    // Their own slot, so the history names no other person's (#47389).
    expect((await actionsOf(id)).find((a) => a.action === 'approve')).toMatchObject({
      actor_id: 'u_mail', acted_as: STORED, acted_as_label: '',
    });
  });

  it('an account stored in mixed case is found by any spelling, and keeps its own on the slot', async () => {
    for (const [n, value] of ['max.mixed@example.com', 'MAX.MIXED@EXAMPLE.COM', 'Max.Mixed@Example.com'].entries()) {
      const id = await open(`mixed${n}`, [{ type: 'user', value }]);
      expect(await slateOf(id)).toBe('Max.Mixed@Example.com');
      expect(await inboxOf('u_mixed')).toContain(id);
    }
  });

  it('`field` and `expression` approvers: each address is the account\'s, and two spellings of one are one slot', async () => {
    const field = await open('field', [{ type: 'field', value: 'reviewer' }], {}, { reviewer: `${WRITTEN},u_alice,${STORED}` });
    expect(await slateOf(field)).toBe(`${STORED},u_alice`);
    const expression = await open('expr', [{ type: 'expression', value: `'${WRITTEN}'` }]);
    expect(await slateOf(expression)).toBe(STORED);
    expect(warnings).toEqual([]);
  });

  it('a fallback approver', async () => {
    const id = await open('fallback', [{ type: 'user', value: 'nobody@example.com' }], {
      onEmptyApprovers: 'fallback', fallbackApprovers: [{ type: 'user', value: WRITTEN }],
    });
    expect(await slateOf(id)).toBe(STORED);
    expect(await inboxOf('u_mail')).toContain(id);
  });

  it('a reassign target: stored in the account\'s spelling on the slate and on the trail, and decided by the person', async () => {
    const id = await open('reassign', [{ type: 'user', value: 'u_alice' }]);
    await svc.reassign(id, { actorId: 'u_alice', to: WRITTEN }, asUser('u_alice'));
    expect(await slateOf(id)).toBe(STORED);
    expect((await actionsOf(id)).find((a) => a.action === 'reassign')).toMatchObject({ reassign_from: 'u_alice', reassign_to: STORED });
    expect(await inboxOf('u_mail')).toContain(id);
    await svc.decideNode(id, { decision: 'approve', actorId: 'u_mail' }, asUser('u_mail'));
    expect((await rowOf(id)).status).toBe('approved');
  });

  it('a reassign to an address already on the slate in another spelling is refused as already pending', async () => {
    const id = await open('again', [{ type: 'user', value: 'u_alice' }, { type: 'user', value: STORED }]);
    await expect(svc.reassign(id, { actorId: 'u_alice', to: WRITTEN }, asUser('u_alice')))
      .rejects.toThrow(`VALIDATION_FAILED: '${WRITTEN}' is already a pending approver`);
    expect(await slateOf(id)).toBe(`u_alice,${STORED}`);
    // The sentence for the person names them, whichever spelling was typed.
    await expect(svc.reassign(id, { actorId: 'u_alice', to: WRITTEN }, asUser('u_alice')))
      .rejects.toMatchObject({ userMessage: expect.stringContaining('Mia Mail') });
  });

  it('a user id in another letter case, on a store that ignores it: the slate holds the account\'s own id', async () => {
    const original = engine.find;
    const find = original.bind(engine);
    engine.find = (async (object: string, options?: any) => {
      const asked = options?.where?.id;
      if (object !== 'sys_user' || typeof asked !== 'string') return find(object, options);
      const meant = USERS.find((u) => u.id.toLowerCase() === asked.toLowerCase());
      return find(object, { ...options, where: { ...options.where, id: meant?.id ?? asked } });
    }) as typeof engine.find;
    try {
      const id = await open('idcase', [{ type: 'user', value: 'u_alice' }, { type: 'user', value: 'u_stand' }], { excludeSubmitter: true });
      await expect(svc.reassign(id, { actorId: 'u_alice', to: 'U_Stand' }, asUser('u_alice')))
        .rejects.toThrow("VALIDATION_FAILED: 'U_Stand' is already a pending approver");
      await expect(svc.reassign(id, { actorId: 'u_alice', to: 'U_Sub' }, asUser('u_alice')))
        .rejects.toThrow("cannot reassign to 'U_Sub' — it names the request's submitter");
      expect(await slateOf(id)).toBe('u_alice,u_stand');
      await svc.reassign(id, { actorId: 'u_alice', to: 'U_Mail' }, asUser('u_alice'));
      expect(await slateOf(id)).toBe('u_mail,u_stand');
      expect((await actionsOf(id)).find((a) => a.action === 'reassign')).toMatchObject({ reassign_from: 'u_alice', reassign_to: 'u_mail' });
      expect(await inboxOf('u_mail')).toContain(id);

      const late = await open('idcaselate', [{ type: 'user', value: 'u_alice' }], {
        escalation: { timeoutHours: 1, action: 'reassign', escalateTo: 'U_Mail', notifySubmitter: false },
      });
      now += 2 * 3_600_000;
      await svc.runEscalations();
      expect(await slateOf(late)).toBe('u_mail');
    } finally {
      engine.find = original;
    }
  });

  it('an SLA escalation\'s `escalateTo`', async () => {
    const id = await open('escalate', [{ type: 'user', value: 'u_alice' }], {
      escalation: { timeoutHours: 1, action: 'reassign', escalateTo: WRITTEN, notifySubmitter: false },
    });
    now += 2 * 3_600_000;
    await svc.runEscalations();
    expect(await slateOf(id)).toBe(STORED);
    expect(await inboxOf('u_mail')).toContain(id);
  });

  it('a delegation of that person moves the slot, and one that routes back leaves their own spelling', async () => {
    const delegation = (delegate_id: string) => engine.insert('sys_approval_delegation', {
      id: `del_${delegate_id}`, delegator_id: 'u_mail', delegate_id, organization_id: DEFAULT_ORGANIZATION_ID,
      valid_from: '2026-01-01T00:00:00.000Z', valid_until: '2027-01-01T00:00:00.000Z',
    }, { context: SYSTEM } as any);
    const drop = (delegate_id: string) => engine.delete('sys_approval_delegation', { where: { id: `del_${delegate_id}` }, context: SYSTEM } as any);

    await delegation('u_stand');
    const moved = await open('ooo', [{ type: 'user', value: WRITTEN }]);
    await drop('u_stand');
    expect(await slateOf(moved)).toBe('u_stand');
    expect(await inboxOf('u_stand')).toContain(moved);

    await delegation('u_gone');
    const back = await open('oooback', [{ type: 'user', value: WRITTEN }]);
    await drop('u_gone');
    expect(await slateOf(back)).toBe(STORED);

    await delegation('STAN@example.com');
    const byAddress = await open('oooaddr', [{ type: 'user', value: WRITTEN }]);
    await drop('STAN@example.com');
    expect(await slateOf(byAddress)).toBe('stan@example.com');
    expect(await inboxOf('u_stand')).toContain(byAddress);
  });

  it('a delegate named by address who is away too: the slot goes on to their own delegate, and a loop ends', async () => {
    const away = (delegator_id: string, delegate_id: string) => engine.insert('sys_approval_delegation', {
      id: `del_chain_${delegator_id}`, delegator_id, delegate_id, organization_id: DEFAULT_ORGANIZATION_ID,
      valid_from: '2026-01-01T00:00:00.000Z', valid_until: '2027-01-01T00:00:00.000Z',
    }, { context: SYSTEM } as any);
    for (const [key, first, second, slate] of [
      ['on', WRITTEN, 'u_mixed', 'u_mixed'],
      ['loop', WRITTEN, 'u_stand', STORED],
      // Back to the first approver, named by address: the last delegate keeps it, as by id.
      ['loop_by_email', 'u_mail', 'Stan@example.com', 'u_mail'],
      ['self', WRITTEN, WRITTEN, STORED],
    ] as const) {
      await away('u_stand', first);
      await away('u_mail', second);
      try {
        const id = await open(`chain_${key}`, [{ type: 'user', value: 'u_stand' }]);
        expect(await slateOf(id), key).toBe(slate);
        expect(await inboxOf(slate === STORED ? 'u_mail' : slate), key).toContain(id);
      } finally {
        for (const delegator of ['u_stand', 'u_mail']) {
          await engine.delete('sys_approval_delegation', { where: { id: `del_chain_${delegator}` }, context: SYSTEM } as any);
        }
      }
    }
  });

  it('[#47530] `field` and `expression` approvers named by address: a delegation of that person moves the slot too', async () => {
    const collected = async (key: string, approver: any, record = {}) => {
      const id = await open(key, [approver], {}, record);
      return { id, slate: await slateOf(id) };
    };
    const kinds: Array<[string, any, Record<string, unknown>]> = [
      ['field', { type: 'field', value: 'reviewer' }, { reviewer: WRITTEN }],
      ['expression', { type: 'expression', value: `'${WRITTEN}'` }, {}],
    ];
    const row = (delegate_id: string) => ({
      id: 'del_named', delegator_id: 'u_mail', delegate_id, organization_id: DEFAULT_ORGANIZATION_ID,
      valid_from: '2026-01-01T00:00:00.000Z', valid_until: '2027-01-01T00:00:00.000Z',
    });
    for (const [kind, approver, record] of kinds) {
      for (const [delegate, slate] of [['u_stand', 'u_stand'], ['u_gone', STORED], ['TWIN@example.com', STORED]] as const) {
        await engine.insert('sys_approval_delegation', row(delegate), { context: SYSTEM } as any);
        try {
          const out = await collected(`named_${kind}_${delegate.slice(0, 4)}`, approver, record);
          expect(out.slate, `${kind}, away for ${delegate}`).toBe(slate);
          expect(await inboxOf(slate === STORED ? 'u_mail' : slate)).toContain(out.id);
        } finally {
          await engine.delete('sys_approval_delegation', { where: { id: 'del_named' }, context: SYSTEM } as any);
        }
      }
    }
  });

  it('[#47530] while the accounts cannot be read, a slot stays as written, and a link for it still decides as the person', async () => {
    const original = engine.find;
    const find = original.bind(engine);
    engine.find = (async (object: string, options?: any) => {
      if (object === 'sys_user' && options?.where?.email !== undefined) throw new Error('locked');
      return find(object, options);
    }) as typeof engine.find;
    let id: string;
    try {
      id = await open('unread', [{ type: 'user', value: WRITTEN }]);
      expect(await slateOf(id)).toBe(WRITTEN);
    } finally {
      engine.find = original;
    }
    const { approve } = await svc.issueActionTokens(id, WRITTEN);
    expect(await svc.redeemActionToken(approve)).toMatchObject({ ok: true });
    expect((await rowOf(id)).status).toBe('approved');
  });

  it('[#47530] an escalation that only tells `escalateTo` reaches the inbox of the person, in any letter case', async () => {
    const quiet: any = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
    const messaging = new MessagingService({ logger: quiet, getData: () => engine as any });
    messaging.registerChannel(createInboxChannel({ getData: () => engine as any }));
    const told = async () => ((await engine.find(INBOX_OBJECT, {
      where: { topic: 'approval.sla_breached' }, fields: ['user_id'], context: SYSTEM,
    } satisfies EngineQueryOptions)) as any[]).map((r) => r.user_id).sort();
    const tell = (key: string, escalateTo: string) => open(key, [{ type: 'user', value: 'u_alice' }], {
      escalation: { timeoutHours: 1, action: 'notify', escalateTo, notifySubmitter: false },
    });
    const id = await tell('tell', WRITTEN);
    // An account that is itself stored in mixed case.
    await tell('tellmixed', 'max.mixed@example.com');
    svc.attachMessaging(messaging as any);
    try {
      now += 2 * 3_600_000;
      await svc.runEscalations();
    } finally {
      svc.attachMessaging(undefined as any);
    }
    expect(await told()).toEqual(['u_alice', 'u_alice', 'u_mail', 'u_mixed']);
    expect(await slateOf(id)).toBe('u_alice');
  });

  it('[#47530] what a notice may name is asked for the person it is delivered to', async () => {
    const { display } = svc as any;
    // This store registers no grant objects: nobody holds a grant.
    const original = engine.find;
    const find = original.bind(engine);
    engine.find = (async (object: string, options?: any) =>
      (engine.registry.getObject(object) ? find(object, options) : [])) as typeof engine.find;
    try {
      for (const [address, userId] of [[WRITTEN, 'u_mail'], ['Twin@example.com', 'u_twin_2'], ['TWIN@example.com', 'u_twin_1']]) {
        expect((await display.recipientContext(address, DEFAULT_ORGANIZATION_ID))?.userId, address).toBe(userId);
      }
      expect(await display.recipientContext('Nobody@example.com', DEFAULT_ORGANIZATION_ID)).toBeUndefined();
    } finally {
      engine.find = original;
    }
  });

  it('a step that keeps its submitter out keeps them out under every spelling of their address', async () => {
    const id = await open('submitter', [{ type: 'user', value: 'Sam@Example.com' }, { type: 'user', value: 'u_alice' }], { excludeSubmitter: true });
    expect(await slateOf(id)).toBe('u_alice');
    await expect(svc.reassign(id, { actorId: 'u_alice', to: 'SAM@example.com' }, asUser('u_alice'))).rejects.toThrow(/VALIDATION_FAILED/);
    expect(await slateOf(id)).toBe('u_alice');
  });

  it('a person the record keeps from approving is kept out by any spelling, as they are asked by any', async () => {
    const id = await open('excluded', [{ type: 'user', value: 'MAX.mixed@example.com' }, { type: 'user', value: 'u_alice' }],
      { excludeUsersInFields: ['reviewer'] }, { reviewer: 'max.mixed@example.com' });
    expect(await slateOf(id)).toBe('u_alice');
    await expect(svc.reassign(id, { actorId: 'u_alice', to: 'max.mixed@EXAMPLE.com' }, asUser('u_alice'))).rejects.toThrow(/VALIDATION_FAILED/);
    expect(await slateOf(id)).toBe('u_alice');
  });

  it('spaces around an address are not part of it', async () => {
    const id = await open('spaces', [{ type: 'user', value: ` ${WRITTEN} ` }]);
    expect(await slateOf(id)).toBe(STORED);
    expect(await inboxOf('u_mail')).toContain(id);
  });

  it('which account is meant is judged by its address as text, whatever the store\'s own comparison takes for equal', async () => {
    // A store may compare text more loosely than letter by letter (accents, case).
    const loose = (value: unknown) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const original = engine.find;
    const find = original.bind(engine);
    engine.find = (async (object: string, options?: any) => {
      const email = options?.where?.email;
      if (object !== 'sys_user' || typeof email !== 'string') return find(object, options);
      const all = (await find('sys_user', { fields: ['id', 'email'], context: SYSTEM } satisfies EngineQueryOptions)) as any[];
      return all.filter((u) => loose(u.email) === loose(email)).slice(0, options.limit);
    }) as typeof engine.find;
    try {
      const id = await open('loose', [
        { type: 'user', value: 'jose@example.com' }, { type: 'user', value: 'JOS\u00c9@example.com' },
        { type: 'user', value: 'Twin@example.com' }, { type: 'user', value: 'TWIN@example.com' },
      ]);
      // Another account's address is not this one's, and an exact spelling still picks its own of two.
      expect(await slateOf(id)).toBe('Twin@example.com');
      await expect(svc.reassign(id, { actorId: 'u_twin_2', to: 'jose@example.com' }, asUser('u_twin_2')))
        .rejects.toThrow('it names no user in this request\'s organization.');
      const own = await open('looseown', [{ type: 'user', value: 'Jos\u00e9@Example.com' }]);
      expect(await slateOf(own)).toBe('jos\u00e9@example.com');
    } finally {
      engine.find = original;
    }
  });

  it('an address with spaces around it keeps out whom it would ask', async () => {
    // A list field holds each value as written; only a text of several is split and trimmed.
    for (const [key, value] of Object.entries({ asstored: ` ${STORED} `, othercase: ` ${WRITTEN} ` })) {
      const data = { id: `D_out_${key}`, title: key, reviewer: 'x', guests: [value] };
      await engine.insert('crm_deal', data, { context: SYSTEM } as any);
      const asked = { type: 'field', value: 'guests' };
      const row: any = await svc.openNodeRequest({
        object: 'crm_deal', recordId: data.id, runId: `run_out_${key}`, nodeId: 'review', flowName: FLOW.name,
        config: { approvers: [asked, { type: 'user', value: value }, { type: 'user', value: 'u_alice' }], behavior: 'first_response', excludeUsersInFields: ['guests'] } as any,
        submitterId: 'u_sub', record: data,
      }, asUser('u_sub'));
      expect(await slateOf(row.id), key).toBe('u_alice');
    }
  });

  it('an address no account carries is answered as before: no slot, a warning, and the empty slate\'s own route', async () => {
    const id = await open('none', [{ type: 'user', value: 'nobody@example.com' }]);
    expect(await slateOf(id)).toBe('');
    expect(warnings.some((w) => w.includes("'user:nobody@example.com' expanded to nobody"))).toBe(true);
    const held = await open('noneheld', [{ type: 'user', value: 'u_alice' }]);
    await expect(svc.reassign(held, { actorId: 'u_alice', to: 'Nobody@example.com' }, asUser('u_alice')))
      .rejects.toThrow("cannot reassign to 'Nobody@example.com'");
    // Contained in another account's address is not carried by it.
    const part = await open('part', [{ type: 'user', value: 'IL@example.com' }]);
    expect(await slateOf(part)).toBe('');
  });

  describe('two accounts whose addresses differ only in letter case', () => {
    it('an address spelled as one of them names that one', async () => {
      const id = await open('twin', [{ type: 'user', value: 'Twin@example.com' }]);
      expect(await slateOf(id)).toBe('Twin@example.com');
      expect(warnings).toEqual([]);
      expect(await inboxOf('u_twin_2')).toContain(id);
      expect(await inboxOf('u_twin_1')).not.toContain(id);
    });

    it('any other spelling names neither: no slot is opened, and the log says why', async () => {
      const id = await open('twinopen', [{ type: 'user', value: 'TWIN@example.com' }, { type: 'user', value: 'u_alice' }]);
      expect(await slateOf(id)).toBe('u_alice');
      expect(warnings.some((w) => w.includes("'TWIN@example.com' is carried by 2 accounts"))).toBe(true);
      expect(await inboxOf('u_twin_1')).not.toContain(id);
      expect(await inboxOf('u_twin_2')).not.toContain(id);
    });

    it('[#47530] nor does an escalation: the slate stays, and the timeline says so', async () => {
      const id = await open('twinesc', [{ type: 'user', value: 'u_alice' }], {
        escalation: { timeoutHours: 1, action: 'reassign', escalateTo: 'TWIN@example.com', notifySubmitter: false },
      });
      now += 2 * 3_600_000;
      await svc.runEscalations();
      expect(await slateOf(id)).toBe('u_alice');
      expect((await actionsOf(id)).find((a) => a.action === 'escalate')?.comment).toContain('The pending approvers were kept');
    });

    it('nor does a reassign: it is refused in the words every unresolved target gets, and nothing moves', async () => {
      const id = await open('twinre', [{ type: 'user', value: 'u_alice' }]);
      await expect(svc.reassign(id, { actorId: 'u_alice', to: 'TWIN@example.com' }, asUser('u_alice')))
        .rejects.toThrow("cannot reassign to 'TWIN@example.com' — it names no user in this request's organization.");
      expect(await slateOf(id)).toBe('u_alice');
      expect(warnings.some((w) => w.includes("'TWIN@example.com' is carried by 2 accounts"))).toBe(true);
    });
  });
});
