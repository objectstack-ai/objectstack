// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The conversation window: the `data-conversation-window` part a chat turn that
 * cut history sends, and the same object on the read of one conversation. The
 * shape is closed in both places.
 *
 * The refusal legs assert the issue zod answers and its path, not a bare
 * failure. The conversation strips undeclared keys, so its accepted leg
 * asserts the parsed value: an undeclared field would parse green and come
 * back gone.
 */

import { describe, expect, it } from 'vitest';
import { CONVERSATION_WINDOW_PART_TYPE, ConversationWindowSchema } from './index';
import { AiConversationSchema } from '../api/protocol.zod';

const WINDOW = { firstMessageId: 'msg_31' };

/** The first issue's code, path and keys, or `undefined` when the parse succeeds. */
function firstIssue(schema: { safeParse(v: unknown): { success: boolean; error?: { issues: Array<{ code: string; path: PropertyKey[]; keys?: string[] }> } } }, value: unknown) {
  const result = schema.safeParse(value);
  if (result.success) return undefined;
  const [issue] = result.error!.issues;
  return { code: issue.code, path: issue.path, keys: issue.keys };
}

describe('ConversationWindowSchema', () => {
  it('rides the data part a chat selects by name', () => {
    expect(CONVERSATION_WINDOW_PART_TYPE).toBe('data-conversation-window');
  });

  it('admits the id of the first message the assistant sees, and keeps it', () => {
    expect(ConversationWindowSchema.safeParse(WINDOW)).toEqual({ success: true, data: WINDOW });
  });

  it('refuses an unknown key, never drops it', () => {
    expect(firstIssue(ConversationWindowSchema, { ...WINDOW, turns: 30 })).toMatchObject({ code: 'unrecognized_keys', path: [], keys: ['turns'] });
  });

  it('refuses a missing, null or empty id', () => {
    expect(firstIssue(ConversationWindowSchema, {})).toMatchObject({ code: 'invalid_type', path: ['firstMessageId'] });
    expect(firstIssue(ConversationWindowSchema, { firstMessageId: null })).toMatchObject({ code: 'invalid_type', path: ['firstMessageId'] });
    expect(firstIssue(ConversationWindowSchema, { firstMessageId: '' })).toMatchObject({ code: 'too_small', path: ['firstMessageId'] });
  });
});

describe('AiConversationSchema.conversationWindow', () => {
  const conversation = {
    id: 'c1',
    messages: [{ id: 'msg_1', role: 'user', content: 'q1' }, { id: 'msg_31', role: 'user', content: 'q31' }],
    createdAt: '2026-12-23T00:00:00Z',
    updatedAt: '2026-12-23T00:00:00Z',
  };

  it('keeps the window, and the stored row id it names', () => {
    const parsed = AiConversationSchema.parse({ ...conversation, conversationWindow: WINDOW });
    expect(parsed.conversationWindow).toEqual(WINDOW);
    expect(parsed.messages.map((message) => message.id)).toEqual(['msg_1', 'msg_31']);
  });

  it('is optional: a conversation that was not cut carries no key', () => {
    expect(AiConversationSchema.parse(conversation)).not.toHaveProperty('conversationWindow');
  });

  it('refuses null: absent is the only spelling of "nothing was cut"', () => {
    expect(firstIssue(AiConversationSchema, { ...conversation, conversationWindow: null })).toMatchObject({ code: 'invalid_type', path: ['conversationWindow'] });
  });

  it('parses through the same closed shape as the part', () => {
    expect(firstIssue(AiConversationSchema, { ...conversation, conversationWindow: { ...WINDOW, turns: 30 } })).toMatchObject({ code: 'unrecognized_keys', path: ['conversationWindow'] });
  });
});
