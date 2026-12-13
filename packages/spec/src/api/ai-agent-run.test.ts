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
  AiAgentRunRequestSchema,
  AiAgentRunResponseSchema,
  AiAgentRunSchema,
  AiAgentRunsQuerySchema,
  AiAgentRunsResponseSchema,
} from './index';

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

  it('refuses a run without who started it or what it wrote', () => {
    const { startedBy: _s, ...noStarter } = run;
    expect(AiAgentRunSchema.safeParse(noStarter).success).toBe(false);
    const { writeBack: _w, ...noOutcome } = run;
    expect(AiAgentRunSchema.safeParse(noOutcome).success).toBe(false);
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
    expect(AiAgentRunsQuerySchema.safeParse({ limit: '20', status: 'failed' }).success).toBe(false);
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
