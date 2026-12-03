// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39249 — a reloaded user turn draws as it did live.
 *
 * The conversation store keeps a user turn's `content` as the text the agent
 * read (the words, the model note and one `[Attached file …]` line per file
 * joined) and, since cloud#5401, the turn as sent beside it
 * (`AiMessageSchema.parts`). Pinned, through the real `toUIMessages`, message
 * cache and `hydratedMessagesToChatMessages`, and the real `ChatbotEnhanced`:
 *
 *  - server history with parts: the bubble draws the words and the image, not
 *    the note or the reference line, and the restored turn keeps the note for
 *    the agent;
 *  - stored parts are rebuilt, never copied: a file part with no `fileId` or an
 *    address the bubble may not draw is left out;
 *  - cache restore: the live turn is cached with its files and note and draws
 *    the same bubble;
 *  - CONTROL: a turn stored before cloud#5401 (no parts) draws its `content`
 *    as before.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, within } from '@testing-library/react';
import { ChatbotEnhanced, uiMessageToChatMessage } from '@object-ui/plugin-chatbot';
import { hydratedMessagesToChatMessages } from '../aiChatHydration';
import { sanitizeChatMessagesForCache, toUIMessages } from '../../../hooks/useChatConversation';

afterEach(cleanup);

const WORDS = 'What does this form say?';
const NOTE = '(Files the user attached (1): form.png — sent as files with this message.)';
const FILE_URL = '/api/v1/storage/files/file_a';
const REFERENCE = '[Attached file "form.png", fileId file_a]';
const STORED_CONTENT = `${WORDS}\n\n${NOTE}\n\n${REFERENCE}`;
const IMAGE_PART = {
  type: 'file',
  mediaType: 'image/png',
  filename: 'form.png',
  url: FILE_URL,
  providerMetadata: { objectstack: { fileId: 'file_a' } },
};
const NOTE_PART = { type: 'text', text: `\n\n${NOTE}`, providerMetadata: { objectstack: { modelNote: true } } };

function drawUserTurn(messages: unknown[]): HTMLElement {
  const { container } = render(<ChatbotEnhanced messages={messages as never} />);
  return container.querySelector('.is-user') as HTMLElement;
}

describe('a reloaded user turn draws as it did live (objectstack#39249)', () => {
  it('server history with parts: the words and the image, not the note or the reference line', () => {
    const [restored] = hydratedMessagesToChatMessages(
      toUIMessages([
        {
          id: 'u1',
          role: 'user',
          content: STORED_CONTENT,
          parts: [{ type: 'text', text: WORDS }, NOTE_PART, IMAGE_PART],
        },
      ] as never),
    );
    expect(restored.content).toBe(WORDS);
    expect(restored.attachments).toEqual([
      { url: FILE_URL, mediaType: 'image/png', filename: 'form.png', fileId: 'file_a' },
    ]);
    expect(restored.modelNote).toBe(NOTE);

    const turn = drawUserTurn([restored]);
    expect(within(turn).getByRole('img', { name: 'form.png' })).toHaveAttribute('src', FILE_URL);
    expect(turn).toHaveTextContent(WORDS);
    expect(turn).not.toHaveTextContent('Files the user attached');
    expect(turn).not.toHaveTextContent('Attached file');
  });

  it('stored parts are rebuilt, never copied', () => {
    const [restored] = toUIMessages([
      {
        id: 'u1',
        role: 'user',
        content: STORED_CONTENT,
        parts: [
          { type: 'text', text: WORDS, extra: 'dropped' },
          { ...IMAGE_PART, providerMetadata: {} },
          { ...IMAGE_PART, url: 'javascript:alert(1)' },
          { type: 'tool-call', toolName: 'x' },
        ],
      },
    ] as never);
    expect(restored.parts).toEqual([{ type: 'text', text: WORDS }]);
  });

  it('cache restore: the live turn is cached with its files and note', () => {
    const live = uiMessageToChatMessage({ id: 'u1', role: 'user', parts: [IMAGE_PART, { type: 'text', text: WORDS }, NOTE_PART] } as never);
    const cached = JSON.parse(JSON.stringify(sanitizeChatMessagesForCache([live])));
    const [restored] = hydratedMessagesToChatMessages(cached);
    expect(restored.content).toBe(WORDS);
    expect(restored.attachments).toEqual(live.attachments);
    expect(restored.modelNote).toBe(NOTE);
    const turn = drawUserTurn([restored]);
    expect(within(turn).getByRole('img', { name: 'form.png' })).toHaveAttribute('src', FILE_URL);
    expect(turn).not.toHaveTextContent('Files the user attached');
  });

  it('CONTROL: a turn stored before cloud#5401 draws its content as before', () => {
    const [restored] = hydratedMessagesToChatMessages(
      toUIMessages([{ id: 'u1', role: 'user', content: 'Plain question' }] as never),
    );
    expect(restored.content).toBe('Plain question');
    expect(restored.attachments).toBeUndefined();
    expect(restored.modelNote).toBeUndefined();
  });
});
