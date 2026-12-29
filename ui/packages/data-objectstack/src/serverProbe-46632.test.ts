/** @vitest-environment happy-dom */
/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * While the connection is lost, the adapter asks the server by itself whether
 * it is back (objectstack#46632), so "Connection Error" ends without a request
 * of the page's own.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ObjectStackAdapter } from './index';
import { clearSharedDiscoveryCache } from './sharedDiscovery';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let visibility: DocumentVisibilityState;
beforeEach(() => {
  clearSharedDiscoveryCache();
  vi.useFakeTimers();
  // No spread: the waits are the declared ones.
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A connected adapter whose server then stops answering; `asked` counts its own questions. */
async function lost({ autoReconnect = true } = {}) {
  const server = { up: true, health: 200, hangs: false };
  const asked = vi.fn();
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/v1/health')) {
      asked();
      if (server.hangs) {
        return new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
      }
      if (server.up) return json({ status: 'ok' }, server.health);
    }
    if (!server.up) throw new TypeError('Failed to fetch');
    if (url.includes('/discovery')) return json({ success: true, data: { name: 'fake', routes: {} } });
    return json({ success: true, data: { records: [], total: 0 } });
  });
  const adapter = new ObjectStackAdapter({ baseUrl: 'http://test.local', fetch, autoReconnect, maxReconnectAttempts: 1 });
  await adapter.connect();
  server.up = false;
  await adapter.find('task').catch(() => undefined);
  return { adapter, server, asked };
}
const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

describe('the adapter asks a lost server whether it is back (objectstack#46632)', () => {
  it('asks after 2, 4 and 8 seconds, then every 15', async () => {
    const { adapter, asked } = await lost();
    const at: number[] = [];
    for (let second = 1; second <= 60; second++) {
      const before = asked.mock.calls.length;
      await pass(1);
      if (asked.mock.calls.length > before) at.push(second);
    }
    expect(at).toEqual([2, 6, 14, 29, 44, 59]);
    expect(adapter.getConnectionState()).toBe('error');
  });

  it.each([[200], [404], [503]])('ends the outage at the first answer (%i), and asks no more', async (status) => {
    const { adapter, server, asked } = await lost();
    await pass(6);
    server.up = true;
    server.health = status;
    await pass(8);
    expect(adapter.getConnectionState()).toBe('connected');
    const questions = asked.mock.calls.length;
    await pass(120);
    expect(asked).toHaveBeenCalledTimes(questions);
  });

  it('asks nothing while the connection is up', async () => {
    const { adapter, server, asked } = await lost();
    server.up = true;
    await adapter.find('task');
    expect(adapter.getConnectionState()).toBe('connected');
    await pass(120);
    expect(asked).not.toHaveBeenCalled();
  });

  it('keeps silent in a hidden tab, and asks at once when it is shown', async () => {
    const { adapter, server, asked } = await lost();
    visibility = 'hidden';
    await pass(120);
    expect(asked).not.toHaveBeenCalled();
    server.up = true;
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await pass(0);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(adapter.getConnectionState()).toBe('connected');
  });

  it('asks at once when the browser is online again', async () => {
    const { adapter, server } = await lost();
    server.up = true;
    window.dispatchEvent(new Event('online'));
    await pass(0);
    expect(adapter.getConnectionState()).toBe('connected');
  });

  it('has one question out at a time, and gives up one that hangs', async () => {
    const { server, asked } = await lost();
    server.hangs = true;
    await pass(2);
    window.dispatchEvent(new Event('online'));
    await pass(9);
    expect(asked).toHaveBeenCalledTimes(1);
    await pass(5);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('asks nothing without autoReconnect', async () => {
    const { asked } = await lost({ autoReconnect: false });
    await pass(120);
    expect(asked).not.toHaveBeenCalled();
  });
});
