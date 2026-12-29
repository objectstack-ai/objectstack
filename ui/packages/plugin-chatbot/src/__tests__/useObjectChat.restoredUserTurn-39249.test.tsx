/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39249 — a restored user turn goes back into the API-mode store
 * as the parts it was first sent with.
 *
 * A host restores history as drawn messages. A user turn's files, model note
 * and local attachments ride `attachments`, `modelNote` and
 * `localAttachments`. The store is seeded from them with `userTurnParts`, the
 * same builder the send uses, so the bubble draws them again and the agent is
 * sent the turn again as it was first sent. CONTROL: a turn with only words
 * goes back as one text part, as before.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useObjectChat, type UseObjectChatOptions } from '../useObjectChat';
import { userTurnParts } from '../chat/userTurn';

const seeded: unknown[][] = [];
vi.mock('@ai-sdk/react', () => ({
  useChat: (opts: { messages?: unknown[] }) => {
    seeded.push(opts.messages ?? []);
    return {
      messages: opts.messages ?? [],
      status: 'ready',
      error: undefined,
      sendMessage: vi.fn(),
      regenerate: vi.fn(),
      stop: vi.fn(),
      setMessages: vi.fn(),
    };
  },
}));

const API = 'https://example.test/api/v1/ai/agents/ask/chat';
const WORDS = 'What does this form say?';
const NOTE = '(Files the user attached (1): form.png — sent as files with this message.)';
const IMAGE = { url: '/api/v1/storage/files/file_a', mediaType: 'image/png', filename: 'form.png', fileId: 'file_a' };

type Initial = NonNullable<UseObjectChatOptions['initialMessages']>;

describe('a restored user turn is seeded as it was sent (objectstack#39249)', () => {
  it('its words, files, note and local attachments go back as the send built them', () => {
    const restored: Initial = [
      {
        id: 'u1',
        role: 'user',
        content: WORDS,
        attachments: [IMAGE],
        modelNote: NOTE,
        localAttachments: [{ name: 'huge.zip', state: 'too_large' }],
      },
    ];
    const { result } = renderHook(() => useObjectChat({ api: API, conversationId: 'c1', initialMessages: restored }));
    const sent = userTurnParts(
      WORDS,
      [{
        type: 'file',
        mediaType: 'image/png',
        filename: 'form.png',
        url: IMAGE.url,
        providerMetadata: { objectstack: { fileId: 'file_a' } },
      }],
      { modelNote: NOTE, localAttachments: [{ name: 'huge.zip', state: 'too_large' }] },
    );
    expect((seeded.at(-1)![0] as { parts: unknown }).parts).toEqual(sent);

    const drawn = result.current.messages[0];
    expect(drawn.content).toBe(WORDS);
    expect(drawn.attachments).toEqual([IMAGE]);
    expect(drawn.modelNote).toBe(NOTE);
    expect(drawn.localAttachments).toEqual([{ name: 'huge.zip', state: 'too_large' }]);
  });

  it('CONTROL: a turn with only words goes back as one text part', () => {
    renderHook(() =>
      useObjectChat({ api: API, conversationId: 'c1', initialMessages: [{ id: 'u1', role: 'user', content: WORDS }] }),
    );
    expect((seeded.at(-1)![0] as { parts: unknown }).parts).toEqual([{ type: 'text', text: WORDS }]);
  });
});
