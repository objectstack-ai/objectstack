// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

import { useConversationList } from '../useConversationList';

const API_BASE = 'http://ai.test/api/v1/ai';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('useConversationList', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses conversation detail messages as the title fallback for placeholder titles', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          conversations: [
            {
              id: 'conv-a',
              title: '新对话',
              updatedAt: '2025-01-01T00:00:00.000Z',
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          id: 'conv-a',
          title: '新对话',
          updatedAt: '2025-01-01T00:00:00.000Z',
          messages: [
            {
              role: 'user',
              content: [{ type: 'text', text: 'How many users are in the system?' }],
            },
          ],
        }),
      );

    const { result } = renderHook(() =>
      useConversationList({ userId: 'u1', apiBase: API_BASE }),
    );

    await waitFor(() =>
      expect(result.current.conversations[0]?.preview).toBe('How many users are in the system?'),
    );

    expect(result.current.conversations[0]?.title).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(
      `${API_BASE}/conversations/conv-a`,
      // The authenticated fetch hands the wire a `Headers` (the bearer, when one is stored).
      { credentials: 'include', headers: expect.any(Headers) },
    );
  });
});

describe('useConversationList selectBackfillRows (objectstack#37959)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads details only for the rows the caller selects, and fills their previews', async () => {
    const rows = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, updatedAt: `2025-01-0${i + 1}T00:00:00.000Z` }));
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/conversations?limit=')) return jsonResponse({ conversations: rows });
      const id = url.split('/conversations/')[1];
      return jsonResponse({ id, messages: [{ role: 'user', content: `Question ${id}` }] });
    });

    const { result } = renderHook(() =>
      useConversationList({
        userId: 'u1',
        apiBase: API_BASE,
        selectBackfillRows: (sorted) => sorted.filter((row) => row.id === 'b' || row.id === 'd'),
      }),
    );

    await waitFor(() => expect(result.current.conversations.find((r) => r.id === 'b')?.preview).toBe('Question b'));
    const details = fetchMock.mock.calls.map((c) => String(c[0])).filter((url) => url.includes('/conversations/'));
    expect(details.sort()).toEqual([`${API_BASE}/conversations/b`, `${API_BASE}/conversations/d`]);
    expect(result.current.conversations.map((r) => r.id)).toEqual(['d', 'c', 'b', 'a']);
    expect(result.current.conversations.find((r) => r.id === 'c')?.preview).toBeUndefined();
  });
});

// objectstack#35081 — the list route records the app a conversation was
// started in (`packageId` on the row) and lists one app's conversations when
// asked (`?packageId=`); the hook carries both.
describe('useConversationList — the app a conversation was started in (objectstack#35081)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(async () =>
      jsonResponse({
        conversations: [
          { id: 'in-crm', title: 'Open deals', packageId: 'app.crm', updatedAt: '2025-01-02T00:00:00.000Z' },
          { id: 'no-app', title: 'At home', updatedAt: '2025-01-01T00:00:00.000Z' },
          { id: 'blank-app', title: 'Blank', packageId: '', updatedAt: '2024-12-31T00:00:00.000Z' },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("each row carries the app the list route recorded, and a row with none carries no app", async () => {
    const { result } = renderHook(() => useConversationList({ userId: 'u1', apiBase: API_BASE }));
    await waitFor(() => expect(result.current.conversations).toHaveLength(3));
    const byId = Object.fromEntries(result.current.conversations.map((row) => [row.id, row]));
    expect(byId['in-crm'].packageId).toBe('app.crm');
    expect(byId['no-app']).not.toHaveProperty('packageId');
    expect(byId['blank-app']).not.toHaveProperty('packageId');
  });

  it('asks the list route for one app with `packageId`, and for every conversation without it', async () => {
    const { rerender } = renderHook(
      ({ packageId }: { packageId?: string }) => useConversationList({ userId: 'u1', apiBase: API_BASE, packageId }),
      { initialProps: { packageId: 'app.crm' } as { packageId?: string } },
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const first = new URL(String(fetchMock.mock.calls[0][0]));
    expect(first.pathname).toBe('/api/v1/ai/conversations');
    expect(first.searchParams.get('packageId')).toBe('app.crm');
    expect(first.searchParams.get('limit')).toBe('50');

    rerender({ packageId: undefined });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const second = new URL(String(fetchMock.mock.calls[1][0]));
    expect(second.searchParams.has('packageId')).toBe(false);
    expect(second.searchParams.get('limit')).toBe('50');
  });

  // The whole request, byte for byte: the query is typed from the published list request
  // (`ListAiConversationsRequest`), and typing it moves nothing on the wire.
  it.each([
    [{}, 'limit=50'],
    [{ packageId: '' }, 'limit=50'],
    [{ packageId: 'app.crm' }, 'limit=50&packageId=app.crm'],
    [{ limit: 20, packageId: 'com.acme.policy' }, 'limit=20&packageId=com.acme.policy'],
  ])('with %j asks for exactly `?%s`', async (options, query) => {
    renderHook(() => useConversationList({ userId: 'u1', apiBase: API_BASE, ...options }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE}/conversations?${query}`);
    expect(init.method).toBeUndefined();
    expect(init.credentials).toBe('include');
    expect(init.body).toBeUndefined();
    expect(new Headers(init.headers).has('Content-Type')).toBe(false);
  });
});
