/**
 * objectstack#43338 — the page load's session read while the server starts,
 * over the real client and one stubbed `fetch`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askBootSessionNow, BOOT_SESSION_BUDGET_MS, type BootSessionWait, readBootSession, SESSION_TRY_TIMEOUT_MS } from '../bootSession';
import { createAuthClient, TokenStorage } from '../createAuthClient';
import type { AuthClient } from '../types';

const SESSION = { user: { id: 'u_1', name: 'Ada' }, session: { id: 's_1', token: 'tok' } };
type Answer = 'hang' | { status: number; body?: unknown };

/** Answers `script` in turn, its last entry from then on; records when each ask came and with what. */
function clientOver(...script: Answer[]) {
  const asks: { at: number; bearer: boolean }[] = [];
  const t0 = Date.now();
  const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    asks.push({ at: Date.now() - t0, bearer: new Headers(init?.headers).has('authorization') });
    const next = script.length > 1 ? script.shift()! : script[0]!;
    if (next === 'hang') {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    return new Response(JSON.stringify(next.body ?? null), {
      status: next.status,
      headers: { 'content-type': 'application/json' },
    });
  });
  const client = createAuthClient({ baseURL: 'http://localhost/api/v1/auth', fetchFn: fetchFn as unknown as typeof fetch });
  return { client, asks };
}

async function settle(read: Promise<unknown>, ms: number): Promise<unknown> {
  let value: unknown = 'pending';
  void read.then((v) => { value = v; });
  await vi.advanceTimersByTimeAsync(ms);
  return value;
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  TokenStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  TokenStorage.clear();
});

describe('readBootSession (objectstack#43338)', () => {
  it('waits 1, 2, 4, then 8 s between tries, starts none past the budget, and keeps the token', async () => {
    TokenStorage.set('tok');
    const { client, asks } = clientOver({ status: 503 });
    expect(await settle(readBootSession(client, () => false), BOOT_SESSION_BUDGET_MS)).toBeNull();
    expect(asks.map((a) => a.at / 1000)).toEqual([0, 1, 3, 7, 15, 23, 31, 39, 47, 55]);
    expect(asks.every((a) => a.bearer)).toBe(true);
    expect(TokenStorage.get()).toBe('tok');
  });

  it('gives up a try that gets no answer and asks again', async () => {
    TokenStorage.set('tok');
    const { client, asks } = clientOver('hang', { status: 200, body: SESSION });
    const read = readBootSession(client, () => false);
    expect(await settle(read, SESSION_TRY_TIMEOUT_MS)).toBe('pending');
    expect(await settle(read, 1_000)).toMatchObject({ user: { id: 'u_1' } });
    expect(asks.map((a) => a.at)).toEqual([0, SESSION_TRY_TIMEOUT_MS + 1_000]);
  });

  it('a refused token beside a cookie read the server cannot answer is asked again, not dropped', async () => {
    TokenStorage.set('tok');
    const { client, asks } = clientOver({ status: 200 }, { status: 503 }, { status: 200, body: SESSION });
    expect(await settle(readBootSession(client, () => false), 1_000)).toMatchObject({ user: { id: 'u_1' } });
    expect(asks.map((a) => a.bearer)).toEqual([true, false, true]);
  });

  it('a caller that went away starts no further try', async () => {
    TokenStorage.set('tok');
    const { client, asks } = clientOver({ status: 503 });
    let gone = false;
    const read = readBootSession(client, () => gone);
    await vi.advanceTimersByTimeAsync(500);
    gone = true;
    expect(await settle(read, BOOT_SESSION_BUDGET_MS)).toBeNull();
    expect(asks).toHaveLength(1);
  });

  it('CONTROL: with no stored token the first answer stands', async () => {
    const { client, asks } = clientOver({ status: 503 });
    expect(await settle(readBootSession(client, () => false), 0)).toBeNull();
    expect(asks).toHaveLength(1);
  });

  it("CONTROL: an injected client's null is its own answer, asked once, and its token stays", async () => {
    TokenStorage.set('tok');
    const getSession = vi.fn().mockResolvedValue(null);
    expect(await readBootSession({ getSession } as unknown as AuthClient, () => false)).toBeNull();
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(TokenStorage.get()).toBe('tok');
  });

  // objectstack#48244
  it('reports offline only when the try failed AND the browser is offline, then the silent minute', async () => {
    TokenStorage.set('tok');
    vi.stubGlobal('navigator', { onLine: false });
    const { client } = clientOver({ status: 503 });
    const reports: unknown[] = [];
    const read = readBootSession(client, () => false, (failure) => reports.push(failure));
    await settle(read, 0);
    expect(reports).toEqual([{ kind: 'offline' }]);
    vi.stubGlobal('navigator', { onLine: true });
    expect(await settle(read, BOOT_SESSION_BUDGET_MS)).toBeNull();
    expect(reports[1]).toBeNull();
    expect(reports.at(-1)).toEqual({ kind: 'notAnswering', seconds: 55 });
  });

  it('a browser that says offline while the server answers reports nothing', async () => {
    TokenStorage.set('tok');
    vi.stubGlobal('navigator', { onLine: false });
    const { client } = clientOver({ status: 200, body: SESSION });
    const report = vi.fn();
    expect(await settle(readBootSession(client, () => false, report), 0)).toMatchObject({ user: { id: 'u_1' } });
    expect(report).not.toHaveBeenCalled();
  });

  it('asked to hurry, it asks at once and starts a fresh minute', async () => {
    TokenStorage.set('tok');
    const { client, asks } = clientOver({ status: 503 });
    const wait: BootSessionWait = {};
    const read = readBootSession(client, () => false, undefined, wait);
    expect(await settle(read, 50_000)).toBe('pending');
    askBootSessionNow(wait);
    expect(await settle(read, 50_000)).toBe('pending');
    expect(asks.map((a) => a.at / 1000).slice(-9)).toEqual([50, 51, 53, 57, 65, 73, 81, 89, 97]);
  });
});
