// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39927 — the route skeleton's slow-load line: nothing before the
 * threshold, 「Still loading」 past it, the retry wording only while the data
 * adapter is in its retry window, and an error state with Retry once that
 * window is spent. Driven through the real `ObjectStackAdapter` over a fake
 * server: a read that is merely slow, and a read the server does not answer.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { AdapterCtx } from '@object-ui/react';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { RouteMetadataSkeleton } from '../console/ConsoleBootShell.js';
import { ROUTE_SLOW_LOAD_MS } from './RouteSlowLoadLine.js';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

let serverNo = 0;

/** A connected adapter over a fake server whose data reads `refuse` or answer. */
async function connectedAdapter(maxReconnectAttempts: number) {
  const server = { refuse: false };
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/v1/discovery')) return json({ success: true, data: { name: 'fake', routes: {} } });
    if (server.refuse) throw new TypeError('Failed to fetch');
    return json({ success: true, data: { records: [], total: 0 } });
  });
  // A fresh origin per adapter: discovery is cached per base URL.
  const adapter = new ObjectStackAdapter({ baseUrl: `http://fake-39927-${serverNo++}.test`, fetch, maxReconnectAttempts });
  await adapter.connect();
  return { adapter, server };
}

function renderSkeleton(adapter: unknown) {
  return render(
    <AdapterCtx.Provider value={adapter as never}>
      <RouteMetadataSkeleton kind="grid" />
    </AdapterCtx.Provider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the route skeleton past the slow-load threshold (objectstack#39927)', () => {
  it('says nothing before the threshold and 「Still loading」 past it, for a read that is only slow', async () => {
    const { adapter } = await connectedAdapter(3);
    renderSkeleton(adapter);
    act(() => { vi.advanceTimersByTime(ROUTE_SLOW_LOAD_MS - 1); });
    expect(screen.queryByTestId('route-slow-load-line')).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    const line = screen.getByTestId('route-slow-load-line');
    expect(line.hasAttribute('data-retrying')).toBe(false);
    expect(line.textContent).toBe('Still loading');
    // The skeleton stays under the line.
    expect(screen.getByTestId('route-metadata-skeleton').querySelector('[data-skeleton-shape="grid"]')).not.toBeNull();
  });

  it('uses the retry wording only while the adapter is in its retry window, after a read the server did not answer', async () => {
    const { adapter, server } = await connectedAdapter(3);
    renderSkeleton(adapter);
    act(() => { vi.advanceTimersByTime(ROUTE_SLOW_LOAD_MS); });
    expect(screen.getByTestId('route-slow-load-line').hasAttribute('data-retrying')).toBe(false);

    server.refuse = true;
    await act(async () => { await expect(adapter.find('task')).rejects.toBeInstanceOf(TypeError); });
    expect(adapter.getConnectionState()).toBe('reconnecting');
    const line = screen.getByTestId('route-slow-load-line');
    expect(line.hasAttribute('data-retrying')).toBe(true);
    expect(line.textContent).toBe('Loading slowly, retrying…');

    // The next answered read closes the window: back to the neutral line.
    server.refuse = false;
    await act(async () => { await adapter.find('task'); });
    expect(screen.getByTestId('route-slow-load-line').hasAttribute('data-retrying')).toBe(false);
  });

  it('gives way to an error state with Retry once the retry window is spent, not an endless skeleton', async () => {
    const { adapter, server } = await connectedAdapter(1);
    renderSkeleton(adapter);
    act(() => { vi.advanceTimersByTime(ROUTE_SLOW_LOAD_MS); });
    server.refuse = true;
    await act(async () => { await expect(adapter.find('task')).rejects.toBeInstanceOf(TypeError); });
    await act(async () => { await expect(adapter.find('task')).rejects.toBeInstanceOf(TypeError); });
    expect(adapter.getConnectionState()).toBe('error');
    expect(screen.getByTestId('route-load-failed').getAttribute('role')).toBe('alert');
    expect(screen.queryByTestId('route-slow-load-line')).toBeNull();
    expect(screen.getByTestId('route-metadata-skeleton').querySelector('[data-skeleton-shape]')).toBeNull();

    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, reload } });
    try {
      act(() => { screen.getByTestId('route-load-failed-retry').click(); });
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });

  it('a retry window opened before the threshold draws nothing until the threshold', async () => {
    const { adapter, server } = await connectedAdapter(3);
    renderSkeleton(adapter);
    server.refuse = true;
    await act(async () => { await expect(adapter.find('task')).rejects.toBeInstanceOf(TypeError); });
    expect(screen.queryByTestId('route-slow-load-line')).toBeNull();
    act(() => { vi.advanceTimersByTime(ROUTE_SLOW_LOAD_MS); });
    expect(screen.getByTestId('route-slow-load-line').hasAttribute('data-retrying')).toBe(true);
  });

  it('with no adapter yet (the first connection) says only 「Still loading」', () => {
    render(<RouteMetadataSkeleton kind="page" />);
    act(() => { vi.advanceTimersByTime(ROUTE_SLOW_LOAD_MS); });
    expect(screen.getByTestId('route-slow-load-line').textContent).toBe('Still loading');
  });
});
