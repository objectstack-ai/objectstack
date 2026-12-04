// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39249 — a turn with attachments: the user's bubble is given the
 * person's words and the turn's files, and the agent still gets what it
 * needs.
 *
 * ## Real subjects
 *
 * As in `AiChatPage.attachmentsUpload-32749.test.tsx`: the full-page chat with
 * the REAL `ChatPane` send path, `useChatConversation` and `useObjectChat`
 * transport and mapper. Pinned: the user message in the chat POST (what the
 * agent gets) and the user message `ChatbotEnhanced` is handed to draw (what
 * the bubble gets). Stand-ins: the agent catalog, `ChatbotEnhanced` (a
 * recorder), the upload adapter and the spreadsheet parser.
 *
 * What the agent needs, measured on the chat route (cloud `c3ed329`,
 * `chat-files/chat-file-parts.ts` and `chat-file-turn.ts`): each file part
 * becomes a reference line and a read status the server writes itself, so a
 * file that was sent needs no words from the console. A file that was NOT
 * sent never reaches the server, and a spreadsheet is never uploaded, so
 * those still ride the turn as its model note.
 *
 * Pins:
 *  - an image and no words: the turn carries the file part and no text part;
 *    the bubble gets no text and the image;
 *  - words and a PDF: the PDF is not sent (the chat takes images and
 *    spreadsheets only); the agent gets it as a not-read line, the bubble the
 *    words and the PDF as not sent;
 *  - files not sent: the agent gets the not-read lines in a marked model note;
 *    the bubble gets the words and each file with why, not the note;
 *  - a spreadsheet: the brief rides the model note; the bubble gets the words
 *    and the sheet as read in the page;
 *  - CONTROL: a turn with no attachment carries one text part, as typed.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import React from 'react';
import type { UploadAdapter } from '@object-ui/types';
import type { ChatbotEnhancedMessage } from '@object-ui/plugin-chatbot';

interface SentPart {
  type: string;
  text?: string;
  mediaType?: string;
  filename?: string;
  url?: string;
  providerMetadata?: { objectstack?: { fileId?: string; modelNote?: boolean } };
  data?: unknown;
}
interface SentBody {
  messages?: Array<{ role: string; parts: SentPart[] }>;
}

const state = {
  pane: undefined as
    | { onSendMessage?: (text: string, files?: File[]) => void; messages?: ChatbotEnhancedMessage[] }
    | undefined,
  sent: [] as SentBody[],
  uploads: [] as string[],
  minted: 0,
};

const parseSpreadsheetFile = vi.fn(async (_file: File) => [
  ['merchant', 'amount'],
  ['Taxi', '42'],
]);

vi.mock('@object-ui/plugin-grid', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  parseSpreadsheetFile: (file: File) => parseSpreadsheetFile(file),
}));
vi.mock('@object-ui/plugin-chatbot', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useAiModels: () => ({ models: [], defaultModelId: undefined }),
    useHitlInChat: () => ({ decide: vi.fn(), decisions: {} }),
    ChatbotEnhanced: (props: typeof state.pane) => {
      state.pane = props;
      return <div data-testid="pane" />;
    },
  };
});
vi.mock('@object-ui/plugin-chatbot/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-chatbot/core')>()),
  useAgents: () => ({
    agents: [{ name: 'build', label: 'Build', capabilities: ['build'] }],
    isLoading: false,
    loading: false,
    error: undefined,
    refetch: vi.fn(),
  }),
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' } }),
}));
vi.mock('../../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: [] }),
}));
vi.mock('../../../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => null,
}));
vi.mock('../../../hooks/useCanAuthorMetadata', () => ({ useCanAuthorMetadata: () => true }));
vi.mock('../ConversationsSidebar', () => ({ ConversationsSidebar: () => null }));


import { I18nProvider } from '@object-ui/i18n';
import { UploadProvider } from '@object-ui/fields';
import { AiChatPage } from '../AiChatPage';

window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

/** The storage adapter: answers a stored file per upload, and fails `broken.png`. */
const uploadAdapter: UploadAdapter = {
  name: 'test-storage',
  async upload(file) {
    const name = (file as File).name;
    state.uploads.push(name);
    if (name === 'broken.png') throw new Error('Upload completion failed (500)');
    const fileId = `file-${name}`;
    return {
      url: `/api/v1/storage/files/${fileId}`,
      name,
      size: file.size,
      mimeType: file.type,
      meta: { fileId },
    };
  },
};

function dataStreamResponse(): Response {
  return new Response('data: {"type":"start"}\n\ndata: {"type":"finish"}\n\ndata: [DONE]\n\n', {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
  });
}

function installFetch(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const json = (body: unknown) =>
        new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (/\/agents\/[^/]+\/chat$/.test(url) && method === 'POST') {
        state.sent.push(JSON.parse(String(init?.body ?? '{}')));
        return dataStreamResponse();
      }
      if (/\/conversations$/.test(url) && method === 'POST') {
        state.minted += 1;
        return json({ id: `conv-${state.minted}`, messages: [] });
      }
      const one = /\/conversations\/([^/?]+)$/.exec(url);
      if (one && method === 'GET') return json({ id: decodeURIComponent(one[1]), messages: [] });
      return json({ success: true, data: [] });
    }),
  );
}

function mountPage(): void {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <UploadProvider adapter={uploadAdapter}>
        <MemoryRouter initialEntries={['/ai/build']}>
          <Routes>
            <Route path="/ai/:agent/:conversationId" element={<AiChatPage />} />
            <Route path="/ai/:agent" element={<AiChatPage />} />
          </Routes>
        </MemoryRouter>
      </UploadProvider>
    </I18nProvider>,
  );
}

/** Sends one turn; answers the user message that left, and the one the bubble was handed. */
async function send(text: string, files: File[]) {
  mountPage();
  await waitFor(() => expect(state.pane?.onSendMessage).toBeTypeOf('function'), { timeout: 4000 });
  await act(async () => {
    state.pane!.onSendMessage!(text, files);
  });
  await waitFor(() => expect(state.sent.length).toBe(1), { timeout: 4000 });
  const user = [...(state.sent[0].messages ?? [])].reverse().find((m) => m.role === 'user');
  const parts = user?.parts ?? [];
  await waitFor(() => expect(state.pane?.messages?.some((m) => m.role === 'user')).toBe(true), { timeout: 4000 });
  const bubble = [...(state.pane?.messages ?? [])].reverse().find((m) => m.role === 'user')!;
  const textParts = parts.filter((p) => p.type === 'text');
  return {
    parts,
    words: textParts.filter((p) => !p.providerMetadata?.objectstack?.modelNote).map((p) => p.text ?? '').join(''),
    note: textParts.filter((p) => p.providerMetadata?.objectstack?.modelNote === true).map((p) => p.text ?? '').join(''),
    bubble,
  };
}

function file(name: string, type: string, size?: number): File {
  const f = new File(['bytes'], name, { type });
  if (size !== undefined) Object.defineProperty(f, 'size', { value: size });
  return f;
}

const storedUrl = (fileId: string) => new URL(`/api/v1/storage/files/${fileId}`, window.location.href).href;

beforeEach(() => {
  state.pane = undefined;
  state.sent = [];
  state.uploads = [];
  state.minted = 0;
  parseSpreadsheetFile.mockClear();
  window.localStorage.clear();
  window.sessionStorage.clear();
  installFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AiChatPage — the bubble gets the words and the files, the agent what it needs (objectstack#39249)', () => {
  it('an image and no words: one file part and no text; the bubble gets the image and no text', async () => {
    const turn = await send('', [file('receipt.png', 'image/png')]);

    expect(turn.parts).toEqual([
      {
        type: 'file',
        mediaType: 'image/png',
        filename: 'receipt.png',
        url: storedUrl('file-receipt.png'),
        providerMetadata: { objectstack: { fileId: 'file-receipt.png' } },
      },
    ]);
    expect(turn.bubble.content).toBe('');
    expect(turn.bubble.attachments).toEqual([
      { url: storedUrl('file-receipt.png'), mediaType: 'image/png', filename: 'receipt.png', fileId: 'file-receipt.png' },
    ]);
    expect(turn.bubble.localAttachments).toBeUndefined();
  });

  it('words and a PDF: the PDF is not sent; the agent is told so, the bubble shows it as not sent', async () => {
    const turn = await send('Fill a claim from this', [file('invoice.pdf', 'application/pdf')]);

    expect(turn.parts.filter((p) => p.type === 'file')).toEqual([]);
    expect(turn.words).toBe('Fill a claim from this');
    expect(turn.note).toMatch(/cannot be read yet, were not uploaded, and their content was not read: invoice\.pdf/);
    expect(turn.bubble.content).toBe('Fill a claim from this');
    expect(turn.bubble.attachments ?? []).toEqual([]);
    expect(turn.bubble.localAttachments).toEqual([{ name: 'invoice.pdf', state: 'unsupported' }]);
  });

  it('files not sent: the agent gets the not-read lines as a model note; the bubble gets each file with why', async () => {
    const turn = await send('Read these', [
      file('huge.jpg', 'image/jpeg', 10 * 1024 * 1024 + 1),
      file('notes.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
      file('broken.png', 'image/png'),
      file('ok.png', 'image/png'),
    ]);

    expect(turn.parts.filter((p) => p.type === 'file').map((p) => p.filename)).toEqual(['ok.png']);
    expect(turn.words).toBe('Read these');
    expect(turn.note).toMatch(/over the 10 MB cap, were not uploaded, and their content was not read: huge\.jpg/);
    expect(turn.note).toMatch(/cannot be read yet, were not uploaded, and their content was not read: notes\.docx/);
    expect(turn.note).toMatch(/failed to upload, and their content was not read: broken\.png/);
    expect(turn.note).not.toContain('ok.png');

    expect(turn.bubble.content).toBe('Read these');
    expect(turn.bubble.attachments?.map((a) => a.filename)).toEqual(['ok.png']);
    expect(turn.bubble.localAttachments).toEqual([
      { name: 'huge.jpg', state: 'too_large' },
      { name: 'notes.docx', state: 'unsupported' },
      { name: 'broken.png', state: 'upload_failed' },
    ]);
  });

  it('a spreadsheet: the brief rides the model note; the bubble gets the words and the sheet', async () => {
    const turn = await send('Build an app from this', [file('claims.csv', 'text/csv')]);

    expect(turn.words).toBe('Build an app from this');
    expect(turn.note).toContain('[Attached spreadsheet claims.csv');
    expect(turn.note).toContain('Headers: merchant | amount');
    expect(turn.bubble.content).toBe('Build an app from this');
    expect(turn.bubble.localAttachments).toEqual([{ name: 'claims.csv', state: 'read_in_page' }]);
  });

  it('CONTROL: a turn with no attachment carries one text part, as typed', async () => {
    const turn = await send('Hello there', []);
    expect(turn.parts).toEqual([{ type: 'text', text: 'Hello there' }]);
    expect(turn.bubble.content).toBe('Hello there');
    expect(turn.bubble.attachments).toBeUndefined();
  });
});
