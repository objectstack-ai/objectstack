// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D4, D5] The background-run entrance: an AI service account's id in,
 * that account's envelope out — or a branded refusal, with no envelope behind it.
 *
 * Every refusal has its CONTROL in the same table: `u_bot` is admitted, and each
 * refusal case changes the one row its refusal reads. The person `u_mia` holds
 * the very same rows as the account, the kind aside, so a refusal of her id is
 * a refusal of the kind and of nothing else.
 */

import { describe, it, expect } from 'vitest';

import {
  AGENT_ACCOUNT_RUN_REFUSAL_CODE,
  AGENT_ACCOUNT_RUN_REFUSAL_STATUS,
  isAgentAccountRunRefusedError,
  resolveAgentAccountRunContext,
  type AgentAccountRunRefusalReason,
} from './agent-account-run-context.js';
import { isAuthzStoreUnavailableError } from './authz-store-unavailable.js';
import { bindCatalogFromTables } from './__tests__/security-catalog.testkit.js';

const NOW = Date.parse('2026-12-12T00:00:00.000Z');
const PAST = '2026-12-01T00:00:00.000Z';
const FUTURE = '2027-01-01T00:00:00.000Z';
const ORG = 'org_a';
const RUN = { agentId: 'ticket_triage', runId: 'run_1', nowMs: NOW };

type Tables = Record<string, Array<Record<string, unknown>>>;

function tables(): Tables {
  return {
    sys_user: [
      { id: 'u_bot', email: 'bot@agents.invalid', principal_kind: 'agent', accountable_user_id: 'u_mia' },
      { id: 'u_mia', email: 'mia@corp.example', principal_kind: 'human' },
    ],
    sys_member: [
      { user_id: 'u_bot', organization_id: ORG, role: 'member' },
      { user_id: 'u_mia', organization_id: ORG, role: 'member' },
    ],
    sys_user_permission_set: [
      { user_id: 'u_bot', permission_set: 'ticket_reader', organization_id: ORG },
      { user_id: 'u_mia', permission_set: 'ticket_reader', organization_id: ORG },
    ],
    sys_permission_set: [
      { id: 'ps_ticket', name: 'ticket_reader', system_permissions: JSON.stringify(['manage_users']) },
      { id: 'ps_everyone', name: 'everyone_reader' },
    ],
    sys_position: [{ id: 'pos_everyone', name: 'everyone' }],
    sys_position_permission_set: [{ position_id: 'pos_everyone', permission_set_id: 'ps_everyone' }],
  };
}

function makeQl(t: Tables = tables(), failOn?: string) {
  const reads: string[] = [];
  const matches = (row: Record<string, unknown>, where: any): boolean =>
    Object.entries(where ?? {}).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      if (v && typeof v === 'object' && '$in' in (v as any)) return (v as any).$in.includes(row[k]);
      if (v === null) return (row[k] ?? null) === null;
      return row[k] === v;
    });
  const ql = bindCatalogFromTables({
    async find(object: string, opts: any) {
      reads.push(object);
      if (object === failOn) throw new Error(`connection reset reading ${object}`);
      const rows = (t[object] ?? []).filter((r) => matches(r, opts?.where));
      return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
    },
  }, t);
  return Object.assign(ql, { reads });
}

/** The refusal, asserted on its envelope: the brand, the ADR-0112 code and status, and the reason. */
async function expectRefused(p: Promise<unknown>, reason: AgentAccountRunRefusalReason, accountId: string) {
  const err = await p.then(() => undefined, (e: unknown) => e);
  expect(isAgentAccountRunRefusedError(err), `refused (${reason})`).toBe(true);
  expect(err).toMatchObject({
    code: AGENT_ACCOUNT_RUN_REFUSAL_CODE,
    status: AGENT_ACCOUNT_RUN_REFUSAL_STATUS,
    reason,
    accountId,
  });
  expect(AGENT_ACCOUNT_RUN_REFUSAL_CODE).toBe('PERMISSION_DENIED');
  expect(AGENT_ACCOUNT_RUN_REFUSAL_STATUS).toBe(403);
}

describe('[ADR-0165 D4] the entrance admits an AI service account as itself', () => {
  it('answers the account\'s envelope: the account, the agent kind, no onBehalfOf, never isSystem', async () => {
    const ctx = await resolveAgentAccountRunContext(makeQl(), { accountId: 'u_bot', ...RUN });
    expect(ctx.userId).toBe('u_bot');
    expect(ctx.principalKind).toBe('agent');
    expect(ctx.onBehalfOf).toBeUndefined();
    expect(Object.keys(ctx)).not.toContain('onBehalfOf');
    expect(ctx.isSystem).toBe(false);
    expect(ctx.tenantId).toBe(ORG);
    expect(ctx.accessible_org_ids).toEqual([ORG]);
    // Its own grants, as the key's resolver reads them: no everyone anchor and
    // no system permission, though its set carries one (the ceiling's job).
    expect(ctx.permissions).toContain('ticket_reader');
    expect(ctx.permissions).not.toContain('everyone_reader');
    expect(ctx.positions).not.toContain('everyone');
    expect(ctx.systemPermissions).toEqual([]);
    // No session, no key, no OAuth client.
    expect(ctx.accessToken).toBeUndefined();
    expect(ctx.oauthScopes).toBeUndefined();
  });

  it('[ADR-0165 D5] names the agent and the run, and neither is the account', async () => {
    const ctx = await resolveAgentAccountRunContext(makeQl(), { accountId: 'u_bot', ...RUN });
    expect(ctx.performedBy).toEqual({ agentId: 'ticket_triage', runId: 'run_1' });
    expect(Object.values(ctx.performedBy ?? {})).not.toContain('u_bot');
  });

  it('a ban whose expiry has passed no longer holds: the account is admitted', async () => {
    const t = tables();
    t.sys_user[0] = { ...t.sys_user[0], banned: true, ban_expires: PAST };
    const ctx = await resolveAgentAccountRunContext(makeQl(t), { accountId: 'u_bot', ...RUN });
    expect(ctx.userId).toBe('u_bot');
  });

  it('a membership whose validity window has closed is not counted beside the current one', async () => {
    const t = tables();
    t.sys_member.push({ user_id: 'u_bot', organization_id: 'org_old', role: 'member', valid_until: PAST });
    const ctx = await resolveAgentAccountRunContext(makeQl(t), { accountId: 'u_bot', ...RUN });
    expect(ctx.tenantId).toBe(ORG);
  });

  it('a membership the store answers as organizationId is read as the resolver reads it, not as retired', async () => {
    const t = tables();
    t.sys_member[0] = { user_id: 'u_bot', organizationId: ORG, role: 'member' };
    const ctx = await resolveAgentAccountRunContext(makeQl(t), { accountId: 'u_bot', ...RUN });
    expect(ctx.tenantId).toBe(ORG);
  });
});

describe('[ADR-0165 D4] the entrance refuses, and answers no envelope', () => {
  it('a person\'s id, holding the same rows as the account', async () => {
    await expectRefused(resolveAgentAccountRunContext(makeQl(), { accountId: 'u_mia', ...RUN }), 'not_an_agent_account', 'u_mia');
  });

  it('a row written before the kind column existed, which is a person', async () => {
    const t = tables();
    t.sys_user[0] = { id: 'u_bot', email: 'bot@agents.invalid' };
    await expectRefused(resolveAgentAccountRunContext(makeQl(t), { accountId: 'u_bot', ...RUN }), 'not_an_agent_account', 'u_bot');
  });

  it('an id no row answers', async () => {
    await expectRefused(resolveAgentAccountRunContext(makeQl(), { accountId: 'u_ghost', ...RUN }), 'not_an_agent_account', 'u_ghost');
  });

  it('a suspended account: its ban is in force, with no expiry or one still ahead', async () => {
    for (const ban of [{ banned: true }, { banned: true, ban_expires: FUTURE }, { banned: 1, ban_expires: 'not a date' }]) {
      const t = tables();
      t.sys_user[0] = { ...t.sys_user[0], ...ban };
      await expectRefused(resolveAgentAccountRunContext(makeQl(t), { accountId: 'u_bot', ...RUN }), 'suspended', 'u_bot');
    }
  });

  it('a retired account: no membership at all, or none still inside its validity window', async () => {
    const none = tables();
    none.sys_member = none.sys_member.filter((m) => m.user_id !== 'u_bot');
    await expectRefused(resolveAgentAccountRunContext(makeQl(none), { accountId: 'u_bot', ...RUN }), 'retired', 'u_bot');

    const lapsed = tables();
    lapsed.sys_member[0] = { ...lapsed.sys_member[0], valid_until: PAST };
    await expectRefused(resolveAgentAccountRunContext(makeQl(lapsed), { accountId: 'u_bot', ...RUN }), 'retired', 'u_bot');
  });

  it('an account a store holds in two organizations, which no door writes', async () => {
    const t = tables();
    t.sys_member.push({ user_id: 'u_bot', organization_id: 'org_b', role: 'member' });
    await expectRefused(resolveAgentAccountRunContext(makeQl(t), { accountId: 'u_bot', ...RUN }), 'organization_ambiguous', 'u_bot');
  });

  it('[ADR-0165 D5] a run naming the account as its own agent: the performer is never the subject', async () => {
    const ql = makeQl();
    await expectRefused(
      resolveAgentAccountRunContext(ql, { ...RUN, accountId: 'u_bot', agentId: 'u_bot' }),
      'agent_is_account',
      'u_bot',
    );
    // Refused on the input alone: no store was read.
    expect(ql.reads).toEqual([]);
  });

  it('suspension stops a run in flight at its next call: the ban is read on every call', async () => {
    const t = tables();
    const ql = makeQl(t);
    await expect(resolveAgentAccountRunContext(ql, { accountId: 'u_bot', ...RUN })).resolves.toMatchObject({ userId: 'u_bot' });
    t.sys_user[0] = { ...t.sys_user[0], banned: true };
    await expectRefused(resolveAgentAccountRunContext(ql, { accountId: 'u_bot', ...RUN }), 'suspended', 'u_bot');
  });

  it('retirement stops a run in flight at its next call: the membership is read on every call', async () => {
    const t = tables();
    const ql = makeQl(t);
    await expect(resolveAgentAccountRunContext(ql, { accountId: 'u_bot', ...RUN })).resolves.toMatchObject({ userId: 'u_bot' });
    t.sys_member = t.sys_member.filter((m) => m.user_id !== 'u_bot');
    await expectRefused(resolveAgentAccountRunContext(ql, { accountId: 'u_bot', ...RUN }), 'retired', 'u_bot');
  });

  it('a store read that fails is the branded outage, never a refusal or an envelope', async () => {
    for (const object of ['sys_user', 'sys_member', 'sys_user_permission_set']) {
      const err = await resolveAgentAccountRunContext(makeQl(tables(), object), { accountId: 'u_bot', ...RUN })
        .then(() => undefined, (e: unknown) => e);
      expect(isAuthzStoreUnavailableError(err), object).toBe(true);
      expect(err, object).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    }
  });

  it('no engine: nothing can be established, so nothing is entered', async () => {
    const err = await resolveAgentAccountRunContext(undefined, { accountId: 'u_bot', ...RUN }).then(() => undefined, (e: unknown) => e);
    expect(isAuthzStoreUnavailableError(err)).toBe(true);
  });

  it('a run with no agent or no run id is not entered: the attribution is not optional', async () => {
    for (const input of [
      { accountId: 'u_bot', agentId: '', runId: 'run_1' },
      { accountId: 'u_bot', agentId: 'ticket_triage', runId: '  ' },
      { accountId: '', agentId: 'ticket_triage', runId: 'run_1' },
    ]) {
      await expect(resolveAgentAccountRunContext(makeQl(), input)).rejects.toBeInstanceOf(TypeError);
    }
  });
});

describe('[ADR-0165 D6] the entrance stamps the chain the run continues', () => {
  it('a run no chain started starts one: rooted at itself, length 1, its runId and agentId performedBy\'s', async () => {
    const ctx = await resolveAgentAccountRunContext(makeQl(), { accountId: 'u_bot', ...RUN });
    expect(ctx.agentChain).toEqual({ rootRunId: 'run_1', runId: 'run_1', agentId: 'ticket_triage', length: 1 });
    expect(ctx.agentChain?.runId).toBe(ctx.performedBy?.runId);
    expect(ctx.agentChain?.agentId).toBe(ctx.performedBy?.agentId);
  });

  it('a run a chained write started continues it: the same root, one more run, this run as the nearest', async () => {
    const chain = { rootRunId: 'run_0', runId: 'run_prev', agentId: 'ticket_summary', length: 2 };
    const ctx = await resolveAgentAccountRunContext(makeQl(), { accountId: 'u_bot', ...RUN, chain });
    expect(ctx.agentChain).toEqual({ rootRunId: 'run_0', runId: 'run_1', agentId: 'ticket_triage', length: 3 });
    // The message's chain is read, never written.
    expect(chain).toEqual({ rootRunId: 'run_0', runId: 'run_prev', agentId: 'ticket_summary', length: 2 });
  });

  it('a chain handed back malformed is refused before any read, never replaced by a fresh one', async () => {
    const ql = makeQl();
    for (const chain of [{ rootRunId: 'run_0', runId: 'run_prev', agentId: 'a', length: 0 }, { runId: 'run_prev', agentId: 'a', length: 1 }, 'run_0']) {
      await expect(
        resolveAgentAccountRunContext(ql, { accountId: 'u_bot', ...RUN, chain: chain as never }),
      ).rejects.toBeInstanceOf(TypeError);
    }
    expect(ql.reads).toEqual([]);
  });
});
