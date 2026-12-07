// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The turn end: the `data-turn-end` part an ask turn ends with, the same
 * object on the turn's last stored message, and the chat request's `resume`
 * that carries a stopped turn on. All three shapes are closed.
 *
 * The refusal legs assert the issue zod answers and its path, not a bare
 * failure: a shape that degraded to a loose object would still fail on a
 * missing key.
 */

import { describe, expect, it } from 'vitest';
import { TURN_END_PART_TYPE, TurnEndSchema } from './index';
import { AiChatRequestSchema, AiConversationMessageSchema } from '../api/protocol.zod';

const END = {
  reason: 'time_limit',
  wrapUp: true,
  resumable: true,
  resumesLeft: 2,
  turnId: 'msg_user_1',
};

/** The first issue's code and path, or `undefined` when the parse succeeds. */
function firstIssue(schema: { safeParse(v: unknown): { success: boolean; error?: { issues: Array<{ code: string; path: PropertyKey[]; keys?: string[] }> } } }, value: unknown) {
  const result = schema.safeParse(value);
  if (result.success) return undefined;
  const [issue] = result.error!.issues;
  return { code: issue.code, path: issue.path, keys: issue.keys };
}

describe('TurnEndSchema', () => {
  it('rides the data part the console chat selects by name', () => {
    expect(TURN_END_PART_TYPE).toBe('data-turn-end');
  });

  it('admits a resumable wrap-up and a finished answer, and keeps every key', () => {
    expect(TurnEndSchema.safeParse(END)).toEqual({ success: true, data: END });
    const answered = { reason: 'answered', wrapUp: false, resumable: false, resumesLeft: 0, turnId: 't1' };
    expect(TurnEndSchema.safeParse(answered)).toEqual({ success: true, data: answered });
  });

  it('admits the stopped mark a stopped turn is stored with, and leaves it out of a turn that was not', () => {
    const stopped = { reason: 'stopped', wrapUp: false, resumable: false, resumesLeft: 0, turnId: 't1', stopped: true };
    expect(TurnEndSchema.safeParse(stopped)).toEqual({ success: true, data: stopped });
    expect(TurnEndSchema.parse(END)).not.toHaveProperty('stopped');
    expect(firstIssue(TurnEndSchema, { ...END, stopped: 'yes' })).toMatchObject({ code: 'invalid_type', path: ['stopped'] });
  });

  it('refuses an unknown key, never drops it', () => {
    expect(firstIssue(TurnEndSchema, { ...END, canResume: true })).toMatchObject({ code: 'unrecognized_keys', keys: ['canResume'] });
  });

  it('refuses a missing key: every field is stated', () => {
    for (const key of Object.keys(END) as Array<keyof typeof END>) {
      const { [key]: _dropped, ...rest } = END;
      expect(firstIssue(TurnEndSchema, rest), key).toMatchObject({ path: [key] });
    }
  });

  it('refuses a negative or fractional resume count, an empty reason and an empty turn id', () => {
    expect(firstIssue(TurnEndSchema, { ...END, resumesLeft: -1 })).toMatchObject({ code: 'too_small', path: ['resumesLeft'] });
    expect(firstIssue(TurnEndSchema, { ...END, resumesLeft: 1.5 })).toMatchObject({ path: ['resumesLeft'] });
    expect(firstIssue(TurnEndSchema, { ...END, reason: '' })).toMatchObject({ code: 'too_small', path: ['reason'] });
    expect(firstIssue(TurnEndSchema, { ...END, turnId: '' })).toMatchObject({ code: 'too_small', path: ['turnId'] });
  });
});

describe('AiChatRequestSchema.resume', () => {
  const messages = [{ role: 'user', content: 'what changed in the policy?' }];

  it('admits a resume naming the turn, and keeps it', () => {
    const parsed = AiChatRequestSchema.safeParse({ messages, turnId: 'msg_user_1', resume: { turnId: 'msg_user_1' } });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.resume).toEqual({ turnId: 'msg_user_1' });
  });

  it('refuses a resume with no turn, an empty turn or an unknown key', () => {
    expect(firstIssue(AiChatRequestSchema, { messages, resume: {} })).toMatchObject({ path: ['resume', 'turnId'] });
    expect(firstIssue(AiChatRequestSchema, { messages, resume: { turnId: '' } })).toMatchObject({ code: 'too_small', path: ['resume', 'turnId'] });
    expect(firstIssue(AiChatRequestSchema, { messages, resume: { turnId: 't1', seq: 1 } })).toMatchObject({ code: 'unrecognized_keys', path: ['resume'] });
  });
});

describe('AiConversationMessageSchema.turnEnd', () => {
  const message = { role: 'assistant', content: 'Partial answer: three of five policies read.', turnId: 'msg_user_1' };

  it('admits the turn end on the turn\'s last message, null, or none', () => {
    expect(AiConversationMessageSchema.safeParse({ ...message, turnEnd: END }).data?.turnEnd).toEqual(END);
    expect(AiConversationMessageSchema.safeParse({ ...message, turnEnd: null }).success).toBe(true);
    expect(AiConversationMessageSchema.safeParse(message).success).toBe(true);
  });

  it('parses the stored turn end through the same closed shape as the part', () => {
    expect(firstIssue(AiConversationMessageSchema, { ...message, turnEnd: { ...END, extra: 1 } })).toMatchObject({ code: 'unrecognized_keys', path: ['turnEnd'] });
  });
});
