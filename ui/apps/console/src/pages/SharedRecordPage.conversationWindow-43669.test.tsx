// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43669 — a shared conversation draws no line for where the
 * assistant's view starts. The window is the owner's read of the conversation
 * by id and their live stream; no share route carries it. The stub puts it on
 * both share answers all the same, and the page still draws the messages alone.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import SharedRecordPage from './SharedRecordPage';

const TOKEN = 'tok_43669';
const conversationWindow = { firstMessageId: 'm3' };
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('a shared conversation shows its messages and no separator', async () => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes(`/share-links/${TOKEN}/resolve`)) {
      return json({
        success: true,
        data: {
          record: { id: 'conv-1', title: 'Shared chat', conversationWindow },
          link: { id: 'sl_1', token: TOKEN, object_name: 'ai_conversations', record_id: 'conv-1', permission: 'view', audience: 'anyone' },
          redactFields: [],
        },
      });
    }
    if (url.includes(`/share-links/${TOKEN}/messages`)) {
      return json({
        success: true,
        conversationWindow,
        data: [
          { id: 'm1', role: 'user', content: 'First question' },
          { id: 'm2', role: 'assistant', content: 'First answer' },
          { id: 'm3', role: 'user', content: 'Second question' },
        ],
      });
    }
    return new Response(null, { status: 404 });
  }));
  render(
    <MemoryRouter initialEntries={[`/s/${TOKEN}`]}>
      <Routes>
        <Route path="/s/:token" element={<SharedRecordPage />} />
      </Routes>
    </MemoryRouter>,
  );
  for (const words of ['First question', 'First answer', 'Second question']) expect(await screen.findByText(words)).toBeInTheDocument();
  expect(screen.queryByTestId('conversation-window-start')).toBeNull();
  expect(screen.queryByRole('separator')).toBeNull();
});
