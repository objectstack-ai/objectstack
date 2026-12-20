// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42437 — a catalog read past the module cache's lifetime, from a
 * host that passes `refreshAfter`, answers from the catalog held at once and
 * refreshes it in the background once `refreshAfter` settles: opening a record
 * after a pause sends the catalog read after the record's first read, not
 * beside it.
 *
 *   (a) past the lifetime, the held catalog answers on mount, and no request
 *       leaves while `refreshAfter` is pending;
 *   (b) once it settles the refresh leaves, and its answer replaces the shown
 *       catalog in this mount;
 *   (c) a `refreshAfter` that rejects still lets the refresh leave;
 *   CONTROL: without `refreshAfter`, a read past the lifetime asks first, as
 *   it always has (the shown list is the fallback until it answers).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useAgents, __resetAgentsCatalog } from '../useAgents';

const drainTasks = () => act(() => new Promise<void>((r) => setTimeout(r, 20)));

let fetchMock: ReturnType<typeof vi.fn>;
let catalog: string[];

beforeEach(() => {
  __resetAgentsCatalog();
  // Frames paint at once: this file is about the lifetime, not the frame.
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(performance.now());
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  catalog = ['ask'];
  fetchMock = vi.fn(async () =>
    new Response(JSON.stringify({ success: true, data: { agents: catalog.map((name) => ({ name, label: name })) } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Read the catalog once, then move past the cache's 30 s lifetime. */
async function heldPastLifetime() {
  vi.useFakeTimers({ toFake: ['Date'] });
  const first = renderHook(() => useAgents({ apiBase: '/api/v1/ai' }));
  await waitFor(() => expect(first.result.current.agents.map((a) => a.name)).toEqual(['ask']));
  first.unmount();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() + 60_000);
  catalog = ['ask', 'build'];
}

describe('useAgents refreshes a held catalog after refreshAfter (objectstack#42437)', () => {
  it('(a) answers the held catalog at once and (b) refreshes once refreshAfter settles', async () => {
    await heldPastLifetime();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { result } = renderHook(() => useAgents({ apiBase: '/api/v1/ai', refreshAfter: () => gate }));
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.agents.map((a) => a.name)).toEqual(['ask']);
    await drainTasks();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => { release(); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.agents.map((a) => a.name)).toEqual(['ask', 'build']));
  });

  it('(c) a refreshAfter that rejects still lets the refresh leave', async () => {
    await heldPastLifetime();
    const { result } = renderHook(() =>
      useAgents({ apiBase: '/api/v1/ai', refreshAfter: () => Promise.reject(new Error('gone')) }));
    await waitFor(() => expect(result.current.agents.map((a) => a.name)).toEqual(['ask', 'build']));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('a catalog inside its lifetime answers from the cache and asks nothing, refreshAfter or not', async () => {
    const first = renderHook(() => useAgents({ apiBase: '/api/v1/ai' }));
    await waitFor(() => expect(first.result.current.agents).toHaveLength(1));
    const refreshAfter = vi.fn(() => Promise.resolve());
    const second = renderHook(() => useAgents({ apiBase: '/api/v1/ai', refreshAfter }));
    await waitFor(() => expect(second.result.current.agents).toHaveLength(1));
    await drainTasks();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(refreshAfter).not.toHaveBeenCalled();
  });

  it('CONTROL: without refreshAfter, a read past the lifetime asks first', async () => {
    await heldPastLifetime();
    const { result } = renderHook(() => useAgents({ apiBase: '/api/v1/ai' }));
    expect(result.current.agents).toEqual([]);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.agents.map((a) => a.name)).toEqual(['ask', 'build']));
  });
});
