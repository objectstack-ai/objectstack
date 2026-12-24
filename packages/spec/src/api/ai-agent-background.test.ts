// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The background routes of a customer-built agent (ADR-0165 D3, D4, D6;
 * card #40917).
 *
 * The producer (cloud's AI service) has not landed, so these pins hold the
 * contract to the rules ADR-0165 states: one not-running reason in a closed
 * set, a refusal by the cap or the rate on the status and never one by bound 1,
 * a write that names at least one thing and nothing else, and each refusal of
 * a write with its reason.
 *
 * Imported through the `./api` entry barrel, so a missing export reds here.
 */

import { describe, expect, it } from 'vitest';
import {
  AiAgentBackgroundErrorSchema,
  AiAgentBackgroundNotRunningReasonSchema,
  AiAgentBackgroundRefusalReasonSchema,
  AiAgentBackgroundSchema,
  AiAgentBackgroundUpdateRequestSchema,
  AiAgentBackgroundWriteBackAccessSchema,
} from './index';

const account = {
  id: 'usr_ai_1',
  name: 'Ticket summarizer AI',
  email: 'ai-ticket-summarizer@acme.example',
  owner: { id: 'usr_7', name: 'Wei Zhang' },
  permissionSets: [{ name: 'ticket_read', label: 'Ticket read' }, { name: 'ticket_summary_write' }],
  state: 'ok',
} as const;

const running = {
  agentName: 'ticket_summarizer',
  account,
  switch: { enabled: true, changedBy: { id: 'usr_7', name: 'Wei Zhang' }, changedAt: '2026-12-15T05:40:00.000Z' },
  lastRun: { id: 'run_9a01', startedAt: '2026-12-15T06:02:00.000Z', status: 'succeeded' },
  runsLast24Hours: 37,
  canChange: true,
} as const;

describe('AiAgentBackgroundSchema', () => {
  it('parses a running agent: no not-running reason', () => {
    const parsed = AiAgentBackgroundSchema.parse(running);
    expect(parsed.notRunningReason).toBeUndefined();
    expect(parsed.account?.permissionSets).toHaveLength(2);
  });

  it('parses an agent with no account bound and a switch never changed', () => {
    const r = AiAgentBackgroundSchema.safeParse({
      agentName: 'ticket_summarizer',
      account: null,
      switch: { enabled: false },
      notRunningReason: 'no_account',
      canChange: false,
    });
    expect(r.success).toBe(true);
  });

  it('requires the account member, null when unbound, so absence is never read as "none bound"', () => {
    const { account: _a, ...noAccount } = running;
    expect(AiAgentBackgroundSchema.safeParse(noAccount).success).toBe(false);
  });

  it('requires canChange: the panel derives no administrator predicate of its own', () => {
    const { canChange: _c, ...noAnswer } = running;
    expect(AiAgentBackgroundSchema.safeParse(noAnswer).success).toBe(false);
  });

  it('takes every not-running reason in the closed set, and refuses one outside it', () => {
    for (const notRunningReason of AiAgentBackgroundNotRunningReasonSchema.options) {
      expect(AiAgentBackgroundSchema.safeParse({ ...running, notRunningReason }).success, notRunningReason).toBe(true);
    }
    expect(AiAgentBackgroundSchema.safeParse({ ...running, notRunningReason: 'quota' }).success).toBe(false);
  });

  it('lists the reasons in the order an administrator removes them (the first that holds is answered)', () => {
    expect(AiAgentBackgroundNotRunningReasonSchema.options).toEqual([
      'not_configured', 'free_plan', 'agent_disabled', 'agent_inactive', 'no_trigger',
      'no_account', 'account_suspended', 'account_retired', 'no_seat', 'paused',
    ]);
  });

  it('shows a refusal by the cap or the rate, and never one by bound 1 (ADR-0165 D6)', () => {
    const refusal = { at: '2026-12-15T05:58:00.000Z', runId: 'run_8f30', recordId: 'TK-10477', chainRootRunId: 'run_8f2c' };
    expect(AiAgentBackgroundSchema.safeParse({ ...running, lastRefusal: { ...refusal, bound: 'chain_cap' } }).success).toBe(true);
    expect(AiAgentBackgroundSchema.safeParse({ ...running, lastRefusal: { ...refusal, bound: 'rate' } }).success).toBe(true);
    expect(AiAgentBackgroundSchema.safeParse({ ...running, lastRefusal: { ...refusal, bound: 'same_agent' } }).success).toBe(false);
  });

  it('takes each reading of the write-back grants, and parses an answer from a host that made no check', () => {
    for (const writeBackAccess of AiAgentBackgroundWriteBackAccessSchema.options) {
      expect(AiAgentBackgroundSchema.safeParse({ ...running, writeBackAccess }).success, writeBackAccess).toBe(true);
    }
    expect(AiAgentBackgroundWriteBackAccessSchema.options).toEqual(['ok', 'cannot_read_object', 'cannot_edit_field']);
    // An older host omits the slot: the answer still parses, and nothing is claimed.
    expect(AiAgentBackgroundSchema.parse(running).writeBackAccess).toBeUndefined();
    expect(AiAgentBackgroundSchema.safeParse({ ...running, writeBackAccess: 'cannot_write' }).success).toBe(false);
  });

  it('takes each account state, and refuses an unknown one', () => {
    for (const state of ['ok', 'suspended', 'retired', 'no_seat']) {
      expect(AiAgentBackgroundSchema.safeParse({ ...running, account: { ...account, state } }).success, state).toBe(true);
    }
    expect(AiAgentBackgroundSchema.safeParse({ ...running, account: { ...account, state: 'banned' } }).success).toBe(false);
  });
});

describe('AiAgentBackgroundUpdateRequestSchema', () => {
  it('takes a binding, a switch, or both', () => {
    expect(AiAgentBackgroundUpdateRequestSchema.safeParse({ accountId: 'usr_ai_1' }).success).toBe(true);
    expect(AiAgentBackgroundUpdateRequestSchema.safeParse({ enabled: false }).success).toBe(true);
    expect(AiAgentBackgroundUpdateRequestSchema.safeParse({ accountId: 'usr_ai_1', enabled: true }).success).toBe(true);
  });

  it('refuses an empty write: at least one member is required', () => {
    const r = AiAgentBackgroundUpdateRequestSchema.safeParse({});
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain('at least one of accountId or enabled is required');
  });

  it('is strict: a name outside the set fails the parse rather than being dropped', () => {
    expect(AiAgentBackgroundUpdateRequestSchema.safeParse({ enabled: true, runAs: 'usr_7' }).success).toBe(false);
    expect(AiAgentBackgroundUpdateRequestSchema.safeParse({ accountId: '' }).success).toBe(false);
  });
});

describe('AiAgentBackgroundErrorSchema', () => {
  it('parses each named refusal of a write with its standard code', () => {
    const cases = [
      { code: 'RESOURCE_NOT_FOUND', httpStatus: 404, details: { reason: 'account_not_found' } },
      { code: 'VALIDATION_ERROR', httpStatus: 422, details: { reason: 'account_not_agent' } },
      { code: 'RESOURCE_CONFLICT', httpStatus: 409, details: { reason: 'account_suspended' } },
      { code: 'RESOURCE_CONFLICT', httpStatus: 409, details: { reason: 'account_retired' } },
      { code: 'RESOURCE_CONFLICT', httpStatus: 409, details: { reason: 'account_bound_elsewhere' } },
      { code: 'RESOURCE_CONFLICT', httpStatus: 409, details: { reason: 'free_plan' } },
    ];
    for (const c of cases) {
      expect(AiAgentBackgroundErrorSchema.safeParse({ message: 'refused', ...c }).success, c.details.reason).toBe(true);
    }
  });

  it('names the agent an account already serves only when the host says which, and only by name and label', () => {
    const elsewhere = { code: 'RESOURCE_CONFLICT', message: 'bound elsewhere', httpStatus: 409 } as const;
    const named = AiAgentBackgroundErrorSchema.parse({
      ...elsewhere,
      details: { reason: 'account_bound_elsewhere', boundAgent: { name: 'invoice_triage', label: 'Invoice triage' } },
    });
    expect(named.details?.boundAgent).toEqual({ name: 'invoice_triage', label: 'Invoice triage' });
    // A caller who may not read the other agent gets the reason alone.
    expect(AiAgentBackgroundErrorSchema.parse({ ...elsewhere, details: { reason: 'account_bound_elsewhere' } }).details?.boundAgent)
      .toBeUndefined();
    expect(
      AiAgentBackgroundErrorSchema.safeParse({ ...elsewhere, details: { reason: 'account_bound_elsewhere', boundAgent: { label: 'x' } } }).success,
    ).toBe(false);
  });

  it('answers the first refusal that holds: an account bound elsewhere ranks after its own state and before the plan', () => {
    const options = AiAgentBackgroundRefusalReasonSchema.options;
    expect(options.indexOf('account_bound_elsewhere')).toBe(options.indexOf('account_retired') + 1);
    expect(options.indexOf('free_plan')).toBe(options.indexOf('account_bound_elsewhere') + 1);
  });

  it("parses the door's answers and a non-administrator's refusal, which carry no details", () => {
    for (const [code, httpStatus] of [['UNAUTHENTICATED', 401], ['PERMISSION_DENIED', 403], ['NOT_IMPLEMENTED', 501], ['ROUTE_NOT_FOUND', 404]] as const) {
      expect(AiAgentBackgroundErrorSchema.safeParse({ code, message: 'x', httpStatus }).success, code).toBe(true);
    }
  });

  it('parses the refusal of a name two packages hold, which names no reason (#44632)', () => {
    const shared = {
      code: 'RESOURCE_CONFLICT',
      httpStatus: 409,
      message: 'The agent "ticket_summarizer" is held by 2 packages in this environment and the caller names no package.',
    };
    expect(AiAgentBackgroundErrorSchema.parse(shared)).toEqual(shared);
    expect(AiAgentBackgroundErrorSchema.safeParse({ ...shared, details: {} }).success).toBe(false);
  });

  it('refuses a code outside the route vocabulary and an unnamed reason', () => {
    expect(AiAgentBackgroundErrorSchema.safeParse({ code: 'DATABASE_ERROR', message: 'x' }).success).toBe(false);
    expect(AiAgentBackgroundErrorSchema.safeParse({ code: 'RESOURCE_CONFLICT', message: 'x', details: { reason: 'account_busy' } }).success).toBe(false);
  });
});
