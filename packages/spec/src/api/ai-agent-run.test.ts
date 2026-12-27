// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The run routes of a customer-built agent (ADR-0164 D4, D6; card #40905).
 *
 * The producer (cloud#5687, cloud#5688) has not landed, so these pins hold the
 * contract to the rules ADR-0164 states, not to a producer's bodies: a draft run
 * never writes, whether a run writes is never defaulted, a run record carries no
 * reply, and each refusal has its reason.
 *
 * Imported through the `./api` entry barrel, so a missing export reds here.
 */

import { describe, expect, it } from 'vitest';
import {
  AGENT_DRAFT_RUN_WRITES_MESSAGE,
  AiAgentRunErrorSchema,
  AiAgentRunAllowanceDetailsSchema,
  AiAgentRunFailureReasonSchema,
  makeAiAgentRunErrorSchema,
  AiAgentRunRequestSchema,
  AiAgentRunResponseSchema,
  AiAgentRunQuerySchema,
  AiAgentRunSchema,
  AiAgentRunsQuerySchema,
  AiAgentRunsResponseSchema,
  AiAgentWebSearchAvailabilitySchema,
  AiAgentWebSearchUnavailableCauseSchema,
} from './index';
import { TokenUsageSchema } from '../ai/index';

const run = {
  id: 'run_8f2a',
  agentName: 'ticket_summarizer',
  version: 'published',
  definitionVersion: '3',
  object: 'support_ticket',
  recordId: 'T-1024',
  field: 'ai_summary',
  startedBy: { id: 'usr_1', name: 'Ada' },
  startedAt: '2026-12-12T02:41:00.000Z',
  endedAt: '2026-12-12T02:41:04.200Z',
  durationMs: 4200,
  status: 'succeeded',
  dryRun: false,
  writeBack: 'written',
} as const;

describe('AiAgentRunRequestSchema', () => {
  it('takes a published run that writes and a preview of either version', () => {
    expect(AiAgentRunRequestSchema.safeParse({ recordId: 'T-1', dryRun: false }).success).toBe(true);
    expect(AiAgentRunRequestSchema.safeParse({ recordId: 'T-1', dryRun: true, version: 'published' }).success).toBe(true);
    expect(AiAgentRunRequestSchema.safeParse({ recordId: 'T-1', dryRun: true, version: 'draft' }).success).toBe(true);
  });

  it('refuses a draft run that would write, naming the rule', () => {
    const r = AiAgentRunRequestSchema.safeParse({ recordId: 'T-1', dryRun: false, version: 'draft' });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain(AGENT_DRAFT_RUN_WRITES_MESSAGE);
  });

  it('never defaults whether a run writes: dryRun is required', () => {
    expect(AiAgentRunRequestSchema.safeParse({ recordId: 'T-1' }).success).toBe(false);
    expect(AiAgentRunRequestSchema.safeParse({ recordId: 'T-1', version: 'draft' }).success).toBe(false);
  });

  it('refuses an empty record id and an unknown version', () => {
    expect(AiAgentRunRequestSchema.safeParse({ recordId: '', dryRun: true }).success).toBe(false);
    expect(AiAgentRunRequestSchema.safeParse({ recordId: 'T-1', dryRun: true, version: 'latest' }).success).toBe(false);
  });
});

describe('AiAgentRunSchema', () => {
  it('parses a written run and a failed run whose write was refused', () => {
    expect(AiAgentRunSchema.safeParse(run).success).toBe(true);
    expect(AiAgentRunSchema.safeParse({
      ...run,
      status: 'failed',
      writeBack: 'refused',
      error: { code: 'FIELD_NOT_ACCESSIBLE', message: 'You cannot edit AI summary' },
    }).success).toBe(true);
  });

  it('parses a draft preview with no published version', () => {
    const { definitionVersion: _omit, ...rest } = run;
    expect(AiAgentRunSchema.safeParse({ ...rest, version: 'draft', dryRun: true, writeBack: 'preview' }).success).toBe(true);
  });

  it('carries no reply: a record is not a second read path (ADR-0164 point 7)', () => {
    const parsed = AiAgentRunSchema.parse({ ...run, reply: 'record content' });
    expect(parsed).not.toHaveProperty('reply');
    expect(Object.keys(AiAgentRunSchema.shape)).not.toContain('reply');
  });

  it('bounds the failure sentence, the one free-text field (ADR-0164 point 7)', () => {
    const failed = { ...run, status: 'failed', writeBack: 'none' };
    expect(AiAgentRunSchema.safeParse({ ...failed, error: { code: 'INTERNAL_ERROR', message: 'x'.repeat(500) } }).success).toBe(true);
    expect(AiAgentRunSchema.safeParse({ ...failed, error: { code: 'INTERNAL_ERROR', message: 'x'.repeat(501) } }).success).toBe(false);
  });

  it('requires field: an agent without a writeBack is refused before it runs (F6, ruling 7652931504)', () => {
    const { field: _f, ...noField } = run;
    expect(AiAgentRunSchema.safeParse({ ...noField, dryRun: true, writeBack: 'preview' }).success).toBe(false);
  });

  it('refuses a run without what it wrote', () => {
    const { writeBack: _w, ...noOutcome } = run;
    expect(AiAgentRunSchema.safeParse(noOutcome).success).toBe(false);
  });
});

describe('AiAgentRunSchema.error.reason (objectstack#42135)', () => {
  const failed = { ...run, status: 'failed', writeBack: 'none', error: { code: 'PERMISSION_DENIED', message: 'm' } } as const;

  it('takes one closed word per failure sentence the hosted producer writes', () => {
    expect(AiAgentRunFailureReasonSchema.options).toHaveLength(32);
    for (const reason of AiAgentRunFailureReasonSchema.options) {
      expect(AiAgentRunSchema.safeParse({ ...failed, error: { ...failed.error, reason } }).success, reason).toBe(true);
    }
  });

  it('names how the model provider answered, and keeps model_failed as the fallback (objectstack#42608)', () => {
    const modelWords = AiAgentRunFailureReasonSchema.options.filter((reason) => reason.startsWith('model_'));
    expect(modelWords).toEqual([
      'model_key_invalid',
      'model_rate_limited',
      'model_payment_required',
      'model_unavailable',
      'model_failed',
    ]);
    for (const reason of modelWords) {
      expect(AiAgentRunSchema.parse({ ...failed, error: { code: 'SERVICE_UNAVAILABLE', message: 'm', reason } }).error?.reason).toBe(reason);
    }
  });

  it('is optional: a run with no word still parses, message is its fallback', () => {
    expect(AiAgentRunSchema.parse(failed).error).toEqual({ code: 'PERMISSION_DENIED', message: 'm' });
  });

  it('names a final answer that does not fit the write-back target (objectstack#42636), with nothing written', () => {
    const invalid = { ...failed, error: { code: 'WRITE_BACK_ANSWER_INVALID', message: '"score" is outside its range', reason: 'write_back_answer_invalid' } };
    expect(AiAgentRunSchema.parse(invalid).error?.reason).toBe('write_back_answer_invalid');
    expect(AiAgentRunsResponseSchema.parse({ runs: [invalid] }).runs[0].error?.reason).toBe('write_back_answer_invalid');
  });

  it('refuses a word outside the closed set, and a word that is not a string', () => {
    for (const reason of ['busy', 'PERMISSION_DENIED', '', 7]) {
      expect(AiAgentRunSchema.safeParse({ ...failed, error: { ...failed.error, reason } }).success, String(reason)).toBe(false);
    }
  });
});

describe('AiAgentRunResponseSchema / AiAgentRunsResponseSchema', () => {
  it('the run answer hands the reply to the caller; the list does not', () => {
    expect(AiAgentRunResponseSchema.safeParse({ run, reply: 'Three sentences.' }).success).toBe(true);
    expect(AiAgentRunResponseSchema.safeParse({ run: { ...run, status: 'failed', writeBack: 'none' } }).success).toBe(true);
    const list = AiAgentRunsResponseSchema.parse({ runs: [{ ...run, reply: 'x' }], nextCursor: 'c2' });
    expect(list.runs[0]).not.toHaveProperty('reply');
  });

  it('the list query takes limit 1 to 100 and a cursor', () => {
    expect(AiAgentRunsQuerySchema.parse({ limit: '20', cursor: 'c2' })).toEqual({ limit: 20, cursor: 'c2' });
    expect(AiAgentRunsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(AiAgentRunsQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    // The parameter set is closed: an unknown name fails the parse, it is not dropped.
    expect(AiAgentRunsQuerySchema.safeParse({ limit: '20', agent: 'other' }).success).toBe(false);
  });

  it('the list query takes the server-side filters the panel sends (#40917), each a closed set', () => {
    expect(AiAgentRunsQuerySchema.parse({ trigger: 'background', status: 'skipped' })).toEqual({ trigger: 'background', status: 'skipped' });
    expect(AiAgentRunsQuerySchema.parse({ trigger: 'test_panel', writeBack: 'written' })).toEqual({ trigger: 'test_panel', writeBack: 'written' });
    expect(AiAgentRunsQuerySchema.parse({ chainRootRunId: 'run_8f2c' })).toEqual({ chainRootRunId: 'run_8f2c' });
    expect(AiAgentRunsQuerySchema.parse({ trigger: 'batch', status: 'failed' })).toEqual({ trigger: 'batch', status: 'failed' });
    expect(AiAgentRunsQuerySchema.safeParse({ trigger: 'record_create' }).success).toBe(false);
    expect(AiAgentRunsQuerySchema.safeParse({ status: 'cancelled' }).success).toBe(false);
    expect(AiAgentRunsQuerySchema.safeParse({ writeBack: 'partial' }).success).toBe(false);
    expect(AiAgentRunsQuerySchema.safeParse({ chainRootRunId: '' }).success).toBe(false);
  });
});

describe('several write-back fields (#41535, ADR-0164 D6 Note of 2026-12-16)', () => {
  it('a run record names every field, field staying the first; a record without fields still parses', () => {
    const several = { ...run, fields: ['ai_summary', 'priority', 'score'] };
    expect(AiAgentRunSchema.parse(several).fields).toEqual(['ai_summary', 'priority', 'score']);
    expect(AiAgentRunSchema.safeParse(run).success).toBe(true);
    expect(AiAgentRunSchema.safeParse({ ...run, fields: [] }).success).toBe(false);
  });

  it('the run answer hands each field\'s value to the caller, beside reply; the list never carries values', () => {
    const answered = AiAgentRunResponseSchema.parse({
      run: { ...run, fields: ['ai_summary', 'priority', 'score', 'urgent'] },
      reply: 'Summary.',
      values: { ai_summary: 'Summary.', priority: 'high', score: 7, urgent: true },
    });
    expect(answered.values).toEqual({ ai_summary: 'Summary.', priority: 'high', score: 7, urgent: true });
    expect(AiAgentRunResponseSchema.safeParse({ run, reply: 'x' }).success).toBe(true);
    expect(AiAgentRunResponseSchema.safeParse({ run, values: { priority: ['high'] } }).success).toBe(false);
    const listed = AiAgentRunsResponseSchema.parse({ runs: [{ ...run, values: { ai_summary: 'x' } }] });
    expect('values' in (listed.runs[0] as object)).toBe(false);
  });
});

describe('the run and runs routes take a package (ADR-0150 D3/D4, objectstack#42502)', () => {
  it('the runs query takes package beside its filters, and stays closed', () => {
    expect(AiAgentRunsQuerySchema.parse({ package: 'com.acme.support', limit: '20' }))
      .toEqual({ package: 'com.acme.support', limit: 20 });
    expect(AiAgentRunsQuerySchema.parse({ limit: '20' })).not.toHaveProperty('package');
    expect(AiAgentRunsQuerySchema.safeParse({ package: '' }).success).toBe(false);
    expect(AiAgentRunsQuerySchema.safeParse({ package: 'com.acme.support', packageId: 'x' }).success).toBe(false);
  });

  it('the run route publishes a query shape: package only, closed', () => {
    expect(AiAgentRunQuerySchema.parse({ package: 'com.acme.support' })).toEqual({ package: 'com.acme.support' });
    expect(AiAgentRunQuerySchema.parse({})).toEqual({});
    expect(AiAgentRunQuerySchema.safeParse({ package: '' }).success).toBe(false);
    // The parameter set is closed: an unknown name fails the parse (400), it is not dropped.
    expect(AiAgentRunQuerySchema.safeParse({ package: 'com.acme.support', dryRun: 'true' }).success).toBe(false);
    expect(AiAgentRunQuerySchema.safeParse({ version: 'draft' }).success).toBe(false);
  });
});

describe('AiAgentRunSchema — a background run (ADR-0165, #40917)', () => {
  const background = {
    ...run,
    id: 'run_9a01',
    trigger: 'record_create',
    startedBy: { id: 'usr_ai_1', name: 'Ticket summarizer AI' },
    chainRootRunId: 'run_9a01',
  } as const;

  it('parses a background run with its trigger kind, its account and its chain root', () => {
    const parsed = AiAgentRunSchema.parse(background);
    expect(parsed.trigger).toBe('record_create');
    expect(parsed.startedBy?.id).toBe('usr_ai_1');
    expect(parsed.chainRootRunId).toBe('run_9a01');
  });

  it('parses a run a batch started: a background run, its account the subject (#42990)', () => {
    const parsed = AiAgentRunSchema.parse({ ...background, trigger: 'batch' });
    expect(parsed.trigger).toBe('batch');
    expect(parsed.startedBy?.id).toBe('usr_ai_1');
  });

  it('parses a run with no trigger kind: a producer that predates background runs records test-panel runs only', () => {
    expect(AiAgentRunSchema.safeParse(run).success).toBe(true);
    expect(AiAgentRunSchema.parse(run).trigger).toBeUndefined();
  });

  it('parses a skipped run with each reason ADR-0165 D3 and D6 name, and the host\'s', () => {
    for (const skipReason of [
      'no_account', 'account_suspended', 'account_retired', 'agent_disabled', 'agent_inactive', 'agent_changed',
      'paused', 'record_not_readable', 'condition_not_met', 'field_locked', 'expired', 'same_agent', 'chain_cap',
      'rate', 'free_plan', 'no_seat', 'budget_exhausted', 'agent_credit_limit', 'agent_run_cap',
      'web_search_unavailable', 'check_unavailable', 'not_configured',
    ]) {
      const skipped = { ...background, status: 'skipped', writeBack: 'none', skipReason };
      expect(AiAgentRunSchema.safeParse(skipped).success, skipReason).toBe(true);
    }
  });

  it('parses a run skipped before the entrance, and a run still running, with no subject (#41708)', () => {
    const { startedBy: _s, ...noSubject } = background;
    for (const skipReason of ['agent_inactive', 'condition_not_met', 'expired', 'agent_run_cap']) {
      expect(AiAgentRunSchema.safeParse({ ...noSubject, status: 'skipped', writeBack: 'none', skipReason }).success, skipReason).toBe(true);
    }
    const { endedAt: _e, durationMs: _d, ...open } = noSubject as Record<string, unknown>;
    expect(AiAgentRunSchema.safeParse({ ...open, status: 'running', writeBack: 'none' }).success).toBe(true);
  });

  it('parses a run skipped with no account bound, which has no subject', () => {
    const { startedBy: _s, ...noSubject } = background;
    expect(AiAgentRunSchema.safeParse({ ...noSubject, status: 'skipped', writeBack: 'none', skipReason: 'no_account' }).success).toBe(true);
  });

  it('refuses a trigger kind or a skip reason outside the closed sets', () => {
    expect(AiAgentRunSchema.safeParse({ ...background, trigger: 'record_write' }).success).toBe(false);
    expect(AiAgentRunSchema.safeParse({ ...background, trigger: 'schedule' }).success).toBe(false);
    expect(AiAgentRunSchema.safeParse({ ...background, status: 'skipped', writeBack: 'none', skipReason: 'busy' }).success).toBe(false);
  });
});

describe('AiAgentRunErrorSchema', () => {
  it('parses each named refusal with its standard code', () => {
    const cases = [
      { code: 'RESOURCE_CONFLICT', httpStatus: 409, details: { reason: 'agent_disabled' } },
      { code: 'RESOURCE_NOT_FOUND', httpStatus: 404, details: { reason: 'draft_not_found' } },
      { code: 'VALIDATION_ERROR', httpStatus: 422, details: { reason: 'draft_skill_unresolved', skills: ['ticket_reader'] } },
      { code: 'VALIDATION_ERROR', httpStatus: 422, details: { reason: 'draft_outside_bounds', violations: ['surface build'] } },
      { code: 'RESOURCE_CONFLICT', httpStatus: 409, details: { reason: 'agent_has_no_write_back' } },
      { code: 'VALIDATION_ERROR', httpStatus: 422, details: { reason: 'record_not_of_write_back_object' } },
      { code: 'RESOURCE_CONFLICT', httpStatus: 409, details: { reason: 'web_search_unavailable' } },
    ];
    for (const c of cases) {
      expect(AiAgentRunErrorSchema.safeParse({ message: 'refused', ...c }).success, c.details.reason).toBe(true);
    }
  });

  it('parses the door\'s answers, which carry no details', () => {
    for (const [code, httpStatus] of [['UNAUTHENTICATED', 401], ['PERMISSION_DENIED', 403], ['NOT_IMPLEMENTED', 501], ['ROUTE_NOT_FOUND', 404]] as const) {
      expect(AiAgentRunErrorSchema.safeParse({ code, message: 'x', httpStatus }).success, code).toBe(true);
    }
  });

  it('refuses a code outside the route vocabulary and an unnamed reason', () => {
    expect(AiAgentRunErrorSchema.safeParse({ code: 'DATABASE_ERROR', message: 'x' }).success).toBe(false);
    expect(AiAgentRunErrorSchema.safeParse({ code: 'RESOURCE_CONFLICT', message: 'x', details: { reason: 'agent_busy' } }).success).toBe(false);
  });

  it('names the refusal of an agent without a writeBack, preview only included (F6, ruling 7652931504)', () => {
    const parsed = AiAgentRunErrorSchema.parse({ code: 'RESOURCE_CONFLICT', message: 'x', httpStatus: 409, details: { reason: 'agent_has_no_write_back' } });
    expect(parsed.code).toBe('RESOURCE_CONFLICT');
    expect(parsed.httpStatus).toBe(409);
    expect(parsed.details?.reason).toBe('agent_has_no_write_back');
  });
});

describe('makeAiAgentRunErrorSchema: a host\'s allowance refusal (objectstack#41765)', () => {
  const HostRunError = makeAiAgentRunErrorSchema(['ACME_ALLOWANCE_EXHAUSTED', 'ACME_FREE_QUOTA_EXHAUSTED'] as const);
  const spentWeek = {
    code: 'ACME_ALLOWANCE_EXHAUSTED',
    message: '本周的 AI 额度已用完，将于 2026-12-21 重置；如需立即继续可购买额度包。',
    category: 'rate_limit',
    details: {
      messageEn: 'Your AI allowance for this week is used up. It resets on 2026-12-21, or buy a credit pack to continue now.',
      upgrade: false,
      topUp: true,
      resetsTonight: false,
      resetsAt: '2026-12-21T09:30:00.000Z',
    },
  };

  it('parses the allowance refusal with a registered code, as chat answers it', () => {
    const parsed = HostRunError.parse(spentWeek);
    expect(parsed.code).toBe('ACME_ALLOWANCE_EXHAUSTED');
    expect(parsed.details).toEqual(spentWeek.details);
    // Free's shape: no topUp, the next step is an upgrade.
    const free = { ...spentWeek, code: 'ACME_FREE_QUOTA_EXHAUSTED', details: { messageEn: 'x', upgrade: true, resetsTonight: false, resetsAt: '2026-12-21T09:30:00.000Z' } };
    expect(HostRunError.safeParse(free).success).toBe(true);
  });

  it('still parses every answer the run contract names', () => {
    expect(HostRunError.safeParse({ code: 'RESOURCE_CONFLICT', message: 'x', details: { reason: 'agent_disabled' } }).success).toBe(true);
    expect(HostRunError.safeParse({ code: 'UNAUTHENTICATED', message: 'x' }).success).toBe(true);
  });

  it('refuses a details with neither a named reason nor the allowance fields', () => {
    for (const details of [{}, { note: 'spent' }, { messageEn: 'spent' }, { resetsAt: '2026-12-21T09:30:00.000Z' }]) {
      expect(HostRunError.safeParse({ ...spentWeek, details }).success, JSON.stringify(details)).toBe(false);
      expect(HostRunError.safeParse({ ...spentWeek, code: 'QUOTA_EXCEEDED', details }).success, JSON.stringify(details)).toBe(false);
    }
    expect(HostRunError.safeParse({ ...spentWeek, details: { ...spentWeek.details, resetsAt: 'next Monday' } }).success).toBe(false);
  });

  it('refuses a code the host did not register, and the allowance details on a standard code', () => {
    expect(HostRunError.safeParse({ ...spentWeek, code: 'OTHER_ALLOWANCE_EXHAUSTED' }).success).toBe(false);
    expect(HostRunError.safeParse({ ...spentWeek, code: 'QUOTA_EXCEEDED' }).success).toBe(false);
    // A registered allowance code is always the allowance refusal: it carries its details.
    expect(HostRunError.safeParse({ code: 'ACME_ALLOWANCE_EXHAUSTED', message: 'x' }).success).toBe(false);
  });

  it('leaves AiAgentRunErrorSchema as it was: no host code, no allowance details', () => {
    expect(AiAgentRunErrorSchema.safeParse(spentWeek).success).toBe(false);
    expect(AiAgentRunErrorSchema.safeParse({ ...spentWeek, code: 'QUOTA_EXCEEDED' }).success).toBe(false);
  });

  it('refuses, at construction, a caller code that is not the host\'s own: empty, mis-spelled, a run-contract or a standard code', () => {
    for (const code of ['', 'acme_allowance_exhausted', 'Acme-Allowance', 'QUOTA_EXCEEDED', 'ROUTE_NOT_FOUND', 'RATE_LIMIT_EXCEEDED']) {
      expect(() => makeAiAgentRunErrorSchema([code]), JSON.stringify(code)).toThrow(TypeError);
    }
    expect(() => makeAiAgentRunErrorSchema(['ACME_ALLOWANCE_EXHAUSTED'])).not.toThrow();
  });

  it('declares the allowance details on their own schema', () => {
    expect(AiAgentRunAllowanceDetailsSchema.safeParse(spentWeek.details).success).toBe(true);
    expect(AiAgentRunAllowanceDetailsSchema.safeParse({ reason: 'agent_disabled' }).success).toBe(false);
  });
});

describe('AiAgentRunSchema.webSearches (cloud#5791)', () => {
  it('parses a run with its search count, zero included', () => {
    expect(AiAgentRunSchema.parse({ ...run, webSearches: 3 }).webSearches).toBe(3);
    expect(AiAgentRunSchema.parse({ ...run, webSearches: 0 }).webSearches).toBe(0);
  });

  it('parses a run recorded before the count, which has none', () => {
    expect(AiAgentRunSchema.parse(run).webSearches).toBeUndefined();
  });

  it('refuses a negative or fractional count', () => {
    expect(AiAgentRunSchema.safeParse({ ...run, webSearches: -1 }).success).toBe(false);
    expect(AiAgentRunSchema.safeParse({ ...run, webSearches: 1.5 }).success).toBe(false);
  });

  it('counts searches only: the queries and results are not part of the record (ADR-0164 point 7)', () => {
    const parsed = AiAgentRunSchema.parse({ ...run, webSearches: 1, webSearchQueries: ['acme corp'], webSearchResults: ['…'] });
    expect(parsed).not.toHaveProperty('webSearchQueries');
    expect(parsed).not.toHaveProperty('webSearchResults');
    expect(Object.keys(AiAgentRunSchema.shape).filter((k) => k.startsWith('webSearch'))).toEqual(['webSearches']);
  });
});

describe('AiAgentRunSchema token usage', () => {
  const usage = { promptTokens: 1200, completionTokens: 300, totalTokens: 1500 };

  it('parses a run with its token usage, zero included', () => {
    expect(AiAgentRunSchema.parse({ ...run, ...usage })).toMatchObject(usage);
    expect(AiAgentRunSchema.parse({ ...run, promptTokens: 10, completionTokens: 0, totalTokens: 10 }).completionTokens).toBe(0);
  });

  it('parses a run that recorded no usage: the counts stay absent, never zero', () => {
    const parsed = AiAgentRunSchema.parse(run);
    expect(parsed.promptTokens).toBeUndefined();
    expect(parsed.completionTokens).toBeUndefined();
    expect(parsed.totalTokens).toBeUndefined();
  });

  it('reuses the names of the token usage record', () => {
    expect(Object.keys(AiAgentRunSchema.shape).filter((k) => k.endsWith('Tokens')).sort())
      .toEqual(Object.keys(TokenUsageSchema.shape).sort());
  });

  it.each(['promptTokens', 'completionTokens', 'totalTokens'])('refuses a negative or fractional %s', (key) => {
    expect(AiAgentRunSchema.safeParse({ ...run, [key]: -1 }).success).toBe(false);
    expect(AiAgentRunSchema.safeParse({ ...run, [key]: 1.5 }).success).toBe(false);
  });
});

describe('AiAgentRunSchema.creditsUsed', () => {
  it('parses a run with its credit cost, fractional and zero included', () => {
    expect(AiAgentRunSchema.parse({ ...run, creditsUsed: 4.125 }).creditsUsed).toBe(4.125);
    expect(AiAgentRunSchema.parse({ ...run, creditsUsed: 0 }).creditsUsed).toBe(0);
  });

  it('parses a run that recorded no cost: the field stays absent, never zero', () => {
    expect(AiAgentRunSchema.parse(run).creditsUsed).toBeUndefined();
  });

  it('refuses a negative cost', () => {
    expect(AiAgentRunSchema.safeParse({ ...run, creditsUsed: -0.001 }).success).toBe(false);
  });
});

describe('AiAgentWebSearchAvailabilitySchema', () => {
  const unavailable = (cause: string) => ({
    asks: true,
    available: false,
    cause,
    message: 'Web search cannot run for this agent here.',
  });

  /** Every issue path of a parse, the arms of a union included, dot-joined. */
  const issuePaths = (r: { error?: { issues: readonly unknown[] } }): string[] => {
    const out: string[] = [];
    const walk = (issues: readonly unknown[]) => {
      for (const raw of issues) {
        const issue = raw as { path: PropertyKey[]; errors?: unknown[][] };
        out.push(issue.path.map(String).join('.'));
        for (const arm of issue.errors ?? []) walk(arm);
      }
    };
    walk(r.error?.issues ?? []);
    return out;
  };

  it('takes an available answer, with or without the agent asking', () => {
    expect(AiAgentWebSearchAvailabilitySchema.safeParse({ asks: true, available: true }).success).toBe(true);
    expect(AiAgentWebSearchAvailabilitySchema.safeParse({ asks: false, available: true }).success).toBe(true);
  });

  it('takes each cause the producer answers', () => {
    for (const cause of ['setting_off', 'setting_unreadable', 'provider_unsupported']) {
      expect(AiAgentWebSearchAvailabilitySchema.safeParse(unavailable(cause)).success, cause).toBe(true);
    }
    expect(AiAgentWebSearchUnavailableCauseSchema.options).toEqual([
      'setting_off',
      'setting_unreadable',
      'provider_unsupported',
    ]);
  });

  it('refuses a cause outside the closed set', () => {
    const r = AiAgentWebSearchAvailabilitySchema.safeParse(unavailable('quota_exhausted'));
    expect(r.success).toBe(false);
    expect(issuePaths(r)).toContain('cause');
  });

  it('refuses an answer without available', () => {
    const r = AiAgentWebSearchAvailabilitySchema.safeParse({ asks: true, cause: 'setting_off', message: 'Off.' });
    expect(r.success).toBe(false);
    expect(issuePaths(r)).toContain('available');
  });

  it('refuses an unavailable answer that does not say why', () => {
    expect(AiAgentWebSearchAvailabilitySchema.safeParse({ asks: true, available: false }).success).toBe(false);
    expect(AiAgentWebSearchAvailabilitySchema.safeParse({ asks: true, available: false, cause: 'setting_off' }).success)
      .toBe(false);
  });
});
