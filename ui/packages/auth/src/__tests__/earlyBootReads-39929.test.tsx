/**
 * objectstack#39929 — `createAuthenticatedFetch` adopts a parse-time boot read
 * only when it is the same question, once.
 *
 * The slot is filled by hand here, in the shape `index.html`'s
 * `startEarlyBootReads` leaves it; the console's
 * `apps/console/src/__tests__/earlyBootReads-39929.test.ts` runs the shipped
 * script itself against this module.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuthenticatedFetch } from '../createAuthenticatedFetch';
import { EARLY_BOOT_READS_SLOT, EARLY_READ_TTL_MS, type EarlyBootRead, type EarlyBootReadsSlot } from '../earlyBootReads';

const TOKEN = 'tok_1';
const PATH = '/api/v1/meta/app';
const URL_ABS = () => new URL(PATH, window.location.href).href;

const fetchStub = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('"network"'));

function slot(): EarlyBootReadsSlot {
  return (globalThis as Record<symbol, unknown>)[EARLY_BOOT_READS_SLOT] as EarlyBootReadsSlot;
}

/** One parse-time read, asked exactly as the console would ask it unless `over` says otherwise. */
function fill(over: Partial<EarlyBootRead> = {}): EarlyBootRead {
  const read: EarlyBootRead = {
    url: URL_ABS(),
    headers: { Accept: 'application/json', Authorization: `Bearer ${TOKEN}`, 'Accept-Language': 'en' },
    response: Promise.resolve(new Response('"parse"')),
    startedAt: performance.now(),
    ...over,
  };
  (globalThis as Record<symbol, unknown>)[EARLY_BOOT_READS_SLOT] = { reads: [read] };
  return read;
}

async function ask(init?: RequestInit, input: RequestInfo | URL = PATH): Promise<string> {
  const res = await createAuthenticatedFetch()(input, init);
  return res.json();
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchStub);
  fetchStub.mockClear();
  localStorage.clear();
  localStorage.setItem('auth-session-token', TOKEN);
  document.documentElement.lang = 'en';
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  delete (globalThis as Record<symbol, unknown>)[EARLY_BOOT_READS_SLOT];
});

describe('the same question is adopted, once', () => {
  it('answers from the parse-time read and sends nothing', async () => {
    fill();
    expect(await ask({ headers: { 'Content-Type': 'application/json' } })).toBe('parse');
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('a second ask goes to the network', async () => {
    fill();
    await ask();
    expect(await ask()).toBe('network');
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it('the adopted response still passes the wrapper: a rotated token is kept', async () => {
    fill({ response: Promise.resolve(new Response('"parse"', { headers: { 'set-auth-token': 'tok_2' } })) });
    await ask();
    expect(localStorage.getItem('auth-session-token')).toBe('tok_2');
  });
});

describe('any difference is a different question, asked over the network', () => {
  const cases: Array<[string, () => void, RequestInit | undefined]> = [
    ['another session', () => fill({ headers: { Authorization: 'Bearer other', 'Accept-Language': 'en' } }), undefined],
    ['another language', () => fill({ headers: { Authorization: `Bearer ${TOKEN}`, 'Accept-Language': 'zh-Hans' } }), undefined],
    ['a tenant header on one side only', () => fill({ headers: { Authorization: `Bearer ${TOKEN}`, 'Accept-Language': 'en', 'X-Tenant-ID': 'org_1' } }), undefined],
    ['another URL', () => fill({ url: URL_ABS() + '?package=x' }), undefined],
    ['a write', () => fill(), { method: 'POST', body: '{}' }],
    ['a conditional read', () => fill(), { headers: { 'If-None-Match': 'W/"1"' } }],
    ['a cache mode of its own', () => fill(), { cache: 'no-store' }],
    ['no cookies', () => fill(), { credentials: 'omit' }],
    ['past its time', () => fill({ startedAt: performance.now() - EARLY_READ_TTL_MS - 1 }), undefined],
  ];
  it.each(cases)('%s', async (_name, arrange, init) => {
    arrange();
    expect(await ask(init)).toBe('network');
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it('another session user than the one the read was asked for', async () => {
    fill({ userId: 'u_1' });
    localStorage.setItem('auth-session-user-id', 'u_2');
    expect(await ask()).toBe('network');
  });

  it('a read that failed is asked again', async () => {
    const failed = Promise.reject(new TypeError('Failed to fetch'));
    failed.catch(() => undefined);
    fill({ response: failed });
    expect(await ask()).toBe('network');
  });

  it('a mismatch spends the read: nobody else takes an answer it would not have got', async () => {
    fill({ headers: { Authorization: 'Bearer other' } });
    await ask();
    expect(slot().reads).toHaveLength(0);
  });
});

describe('the taker keeps its own abort', () => {
  it('an aborted taker rejects instead of waiting on the parse-time read', async () => {
    let resolve!: (res: Response) => void;
    fill({ response: new Promise<Response>((r) => (resolve = r)) });
    const ctrl = new AbortController();
    const pending = createAuthenticatedFetch()(PATH, { signal: ctrl.signal });
    ctrl.abort();
    await expect(pending).rejects.toBeTruthy();
    resolve(new Response('"parse"'));
    expect(fetchStub).not.toHaveBeenCalled();
  });
});

describe('a URL the console asks before the script could', () => {
  it('is recorded while the script waits, and only then', async () => {
    (globalThis as Record<symbol, unknown>)[EARLY_BOOT_READS_SLOT] = { reads: [], waiting: true, asked: [] };
    await ask();
    expect(slot().asked).toEqual([URL_ABS()]);
    slot().waiting = false;
    await ask(undefined, '/api/v1/meta/object');
    expect(slot().asked).toEqual([URL_ABS()]);
  });
});
