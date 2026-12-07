// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stop of a chat turn (#40047): the success `data`, its closed outcome
 * set, and the route's error vocabulary.
 *
 * The producer (cloud `service-ai`) does not serve the route yet; these pins
 * hold the shape the console reads and the producer is built to. Imported
 * through the `./api` entry barrel, so a missing export reds here.
 */

import { describe, expect, it } from 'vitest';
import {
  AiTurnStopErrorSchema,
  AiTurnStopOutcomeSchema,
  StopAiTurnResponseSchema,
} from './index';

const STOPPED = { conversationId: 'conv_1', turnId: 'msg_user_1', outcome: 'stopped' };

describe('StopAiTurnResponseSchema', () => {
  it('admits each outcome and keeps every member', () => {
    for (const outcome of ['stopped', 'already_stopped', 'already_ended'] as const) {
      expect(StopAiTurnResponseSchema.safeParse({ ...STOPPED, outcome })).toEqual({
        success: true,
        data: { ...STOPPED, outcome },
      });
    }
  });

  it('refuses an outcome outside the closed set', () => {
    const parsed = StopAiTurnResponseSchema.safeParse({ ...STOPPED, outcome: 'cancelled' });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]).toMatchObject({ code: 'invalid_value', path: ['outcome'] });
    expect(AiTurnStopOutcomeSchema.options).toEqual(['stopped', 'already_stopped', 'already_ended']);
  });

  it('refuses a body without a required member', () => {
    for (const key of Object.keys(STOPPED) as Array<keyof typeof STOPPED>) {
      const { [key]: _dropped, ...rest } = STOPPED;
      const parsed = StopAiTurnResponseSchema.safeParse(rest);
      expect(parsed.success, key).toBe(false);
      expect(parsed.error?.issues[0]?.path, key).toEqual([key]);
    }
  });
});

describe('AiTurnStopErrorSchema', () => {
  it('admits the route and door codes', () => {
    for (const code of ['PERMISSION_DENIED', 'RESOURCE_NOT_FOUND', 'VALIDATION_ERROR', 'UNAUTHENTICATED', 'NOT_IMPLEMENTED', 'SERVICE_UNAVAILABLE', 'INTERNAL_ERROR']) {
      expect(AiTurnStopErrorSchema.safeParse({ code, message: 'refused' }).success, code).toBe(true);
    }
  });

  it('refuses a code outside its vocabulary', () => {
    const parsed = AiTurnStopErrorSchema.safeParse({ code: 'RATE_LIMITED', message: 'slow down' });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(['code']);
  });
});
