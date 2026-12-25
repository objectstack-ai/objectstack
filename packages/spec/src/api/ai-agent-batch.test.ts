// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The batch routes of a customer-built agent (card #42990).
 *
 * The producer is cloud's AI service, so these pins hold the contract to the
 * shapes the card states: a strict request of 1 to 500 ids, a preview, one
 * batch shape for the start, the read and the stop, a list without `problems`,
 * and reasons built from the run and background vocabularies.
 *
 * Imported through the `./api` entry barrel, so a missing export reds here.
 */

import { describe, expect, it } from 'vitest';
import {
  AiAgentBackgroundNotRunningReasonSchema,
  AiAgentBatchErrorSchema,
  AiAgentBatchesResponseSchema,
  AiAgentBatchPreviewSchema,
  AiAgentBatchProblemReasonSchema,
  AiAgentBatchQuerySchema,
  AiAgentBatchRefusalReasonSchema,
  AiAgentBatchRequestSchema,
  AiAgentBatchSchema,
  AiAgentRunFailureReasonSchema,
  AiAgentRunSkipReasonSchema,
} from './index';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `TK-${i + 1}`);

/** Every top-level member of `body` the schema refuses to do without. */
function requiredMembers(schema: { safeParse(v: unknown): { success: boolean } }, body: Record<string, unknown>): string[] {
  return Object.keys(body).filter((key) => {
    const { [key]: _dropped, ...rest } = body;
    return !schema.safeParse(rest).success;
  });
}

const preview = {
  object: 'ticket',
  total: 150,
  notReadable: 2,
  fields: ['summary', 'priority'],
  overwrites: 11,
  timeEstimate: { minSeconds: 600, maxSeconds: 1500, sampledRuns: 20 },
  averageCreditsPerRun: 3.25,
  expiresAfterSeconds: 86400,
};

const running = {
  id: 'bat_1',
  agentName: 'ticket_summarizer',
  object: 'ticket',
  fields: ['summary'],
  status: 'running',
  startedBy: { id: 'usr_7', name: 'Wei Zhang' },
  startedAt: '2026-12-22T06:00:00.000Z',
  expiresAt: '2026-12-23T06:00:00.000Z',
  total: 150,
  done: 40,
  failed: 1,
  skipped: 1,
  remaining: 108,
  running: 1,
};

const problems = [
  { runId: 'run_1', recordId: 'TK-3', status: 'failed', reason: 'model_rate_limited' },
  { runId: 'run_2', recordId: 'TK-9', status: 'skipped', reason: 'record_not_readable' },
];

const stopped = {
  ...running,
  status: 'stopped',
  endedAt: '2026-12-22T06:20:00.000Z',
  stoppedBy: { id: 'usr_8' },
  running: 0,
  remaining: 108,
  problems,
};

/** The 24 hours ran out: the host skipped the records left, and the batch is completed. */
const expired = {
  ...running,
  status: 'completed',
  endReason: 'expired',
  endedAt: '2026-12-23T06:00:00.000Z',
  skipped: 109,
  remaining: 0,
  running: 0,
};

describe('AiAgentBatchQuerySchema', () => {
  it('takes the run routes\' package, and refuses an empty one and a name outside the set (#43769)', () => {
    expect(AiAgentBatchQuerySchema.parse({ package: 'com.acme.support' })).toEqual({ package: 'com.acme.support' });
    expect(AiAgentBatchQuerySchema.parse({})).toEqual({});
    expect(AiAgentBatchQuerySchema.safeParse({ package: '' }).success).toBe(false);
    const r = AiAgentBatchQuerySchema.safeParse({ package: 'com.acme.support', packageId: 'x' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]).toMatchObject({ code: 'unrecognized_keys', keys: ['packageId'] });
  });
});

describe('AiAgentBatchRequestSchema', () => {
  it('takes 1 to 500 ids, and refuses none and 501', () => {
    const request = (n: number) => AiAgentBatchRequestSchema.safeParse({ object: 'ticket', recordIds: ids(n) }).success;
    expect([0, 1, 500, 501].map(request)).toEqual([false, true, true, false]);
  });

  it('requires both members, and refuses an empty object name and an empty id', () => {
    const body = { object: 'ticket', recordIds: ids(2) };
    expect(requiredMembers(AiAgentBatchRequestSchema, body)).toEqual(['object', 'recordIds']);
    expect(AiAgentBatchRequestSchema.safeParse({ ...body, object: '' }).success).toBe(false);
    expect(AiAgentBatchRequestSchema.safeParse({ ...body, recordIds: ['TK-1', ''] }).success).toBe(false);
  });

  it('is strict: a name outside the set fails the parse rather than being dropped', () => {
    const r = AiAgentBatchRequestSchema.safeParse({ object: 'ticket', recordIds: ids(1), dryRun: true });
    expect(r.error?.issues.map((i) => i.code)).toEqual(['unrecognized_keys']);
  });
});

describe('AiAgentBatchPreviewSchema', () => {
  it('parses a preview whole, and requires every member but the average', () => {
    expect(AiAgentBatchPreviewSchema.parse(preview)).toEqual(preview);
    expect(requiredMembers(AiAgentBatchPreviewSchema, preview)).toEqual(
      ['object', 'total', 'notReadable', 'fields', 'overwrites', 'timeEstimate', 'expiresAfterSeconds'],
    );
    expect(requiredMembers(
      { safeParse: (timeEstimate) => AiAgentBatchPreviewSchema.safeParse({ ...preview, timeEstimate }) },
      preview.timeEstimate,
    )).toEqual(['minSeconds', 'maxSeconds', 'sampledRuns']);
  });

  it('refuses a count that is not a count', () => {
    expect(AiAgentBatchPreviewSchema.safeParse({ ...preview, total: -1 }).success).toBe(false);
    expect(AiAgentBatchPreviewSchema.safeParse({ ...preview, overwrites: 1.5 }).success).toBe(false);
  });
});

describe('AiAgentBatchSchema', () => {
  it('parses a running batch, a stopped one and one the host ended early whole', () => {
    expect(AiAgentBatchSchema.parse(expired)).toEqual(expired);
    expect(AiAgentBatchSchema.parse(running)).toEqual(running);
    expect(AiAgentBatchSchema.parse(stopped)).toEqual(stopped);
  });

  it('names the package of its agent when there is one, on the list too (#43769)', () => {
    const held = { ...running, packageId: 'com.acme.support' };
    expect(AiAgentBatchSchema.parse(held)).toEqual(held);
    expect(AiAgentBatchSchema.parse(running)).not.toHaveProperty('packageId');
    expect(AiAgentBatchesResponseSchema.parse({ batches: [held, running] }).batches).toEqual([held, running]);
  });

  it('requires what the contract does not mark optional', () => {
    expect(requiredMembers(AiAgentBatchSchema, stopped)).toEqual([
      'id', 'agentName', 'object', 'fields', 'status', 'startedAt', 'expiresAt',
      'total', 'done', 'failed', 'skipped', 'remaining', 'running',
    ]);
  });

  it('takes each status of the batch and of a problem, and refuses another', () => {
    for (const status of ['running', 'completed', 'stopped']) {
      expect(AiAgentBatchSchema.safeParse({ ...running, status }).success, status).toBe(true);
    }
    expect(AiAgentBatchSchema.safeParse({ ...running, status: 'failed' }).success).toBe(false);
    const withProblem = (status: string) => AiAgentBatchSchema.safeParse({ ...running, problems: [{ ...problems[0], status }] }).success;
    expect(['failed', 'skipped', 'succeeded', 'running'].map(withProblem)).toEqual([true, true, false, false]);
  });

  it('names a problem with every skip and failure word, and refuses any other word', () => {
    const withReason = (reason?: string) => AiAgentBatchSchema.safeParse({ ...running, problems: [{ ...problems[0], reason }] }).success;
    const words = [...AiAgentRunSkipReasonSchema.options, ...AiAgentRunFailureReasonSchema.options];
    for (const word of words) expect(withReason(word), word).toBe(true);
    expect([...AiAgentBatchProblemReasonSchema.options].sort()).toEqual([...words].sort());
    expect(new Set(words).size, 'a word the two vocabularies share').toBe(words.length);
    expect(withReason(undefined)).toBe(true);
    expect(withReason('batch_running')).toBe(false);
  });
});

describe('AiAgentBatchesResponseSchema', () => {
  it('reads a longer list than today\'s 20, so a host that lists more does not fail this client', () => {
    const list = (n: number) => AiAgentBatchesResponseSchema.safeParse({ batches: Array.from({ length: n }, () => running) }).success;
    expect([0, 20, 21].map(list)).toEqual([true, true, true]);
  });

  it('carries no problems: the read of one batch does', () => {
    const { batches } = AiAgentBatchesResponseSchema.parse({ batches: [stopped] });
    const { problems: _problems, ...listed } = stopped;
    expect(batches).toEqual([listed]);
  });
});

describe('AiAgentBatchErrorSchema', () => {
  const conflict = (reason: string) =>
    AiAgentBatchErrorSchema.safeParse({ code: 'RESOURCE_CONFLICT', message: 'refused', httpStatus: 409, details: { reason } }).success;

  it('names a conflict with its own four words and every not-running reason but no_trigger', () => {
    const background = AiAgentBackgroundNotRunningReasonSchema.options.filter((word) => word !== 'no_trigger');
    const words = ['not_published', 'no_write_back', 'object_mismatch', 'batch_running', ...background];
    for (const word of words) expect(conflict(word), word).toBe(true);
    expect([...AiAgentBatchRefusalReasonSchema.options].sort()).toEqual([...words].sort());
    expect(conflict('no_trigger')).toBe(false);
    expect(conflict('agent_changed')).toBe(false);
  });

  it('parses each refusal the routes and the door answer without a reason, and refuses a code outside the set', () => {
    for (const [code, httpStatus] of [
      ['VALIDATION_ERROR', 400],
      ['UNAUTHENTICATED', 401],
      ['PERMISSION_DENIED', 403],
      ['RESOURCE_NOT_FOUND', 404],
      ['ROUTE_NOT_FOUND', 404],
      ['NOT_IMPLEMENTED', 501],
      ['SERVICE_UNAVAILABLE', 503],
    ] as const) {
      expect(AiAgentBatchErrorSchema.safeParse({ code, message: 'x', httpStatus }).success, code).toBe(true);
    }
    expect(AiAgentBatchErrorSchema.safeParse({ code: 'QUOTA_EXCEEDED', message: 'x' }).success).toBe(false);
  });
});
