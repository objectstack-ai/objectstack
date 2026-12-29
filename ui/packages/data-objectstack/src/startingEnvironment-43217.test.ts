/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43217 — an open page waits while its environment starts.
 *
 * The environment answers a request it did not execute with a declared 503
 * (`retryable: true` + `retryAfterSeconds`, objectstack#43216). The adapter
 * sends a READ (a GET, or a listed POST that only reads) again after that long, up to 60 s from the first try, and its
 * connection state reads `waking` meanwhile. A write, and a 503 that declares
 * nothing, reach the caller at once. Driven through the real client and a fake
 * fetch, with fake timers.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MetadataClient, ObjectStackAdapter, ENVIRONMENT_START_BUDGET_MS, type ConnectionStateEvent } from './index';
import { clearSharedDiscoveryCache } from './sharedDiscovery';
import { isResendableRead } from './startingEnvironment';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const ROWS = () => json({ success: true, data: { records: [{ id: '1' }], total: 1 } });
const DISCOVERY = () => json({ success: true, data: { name: 'fake', routes: {} } });
/** The flat `/data` envelope of the declared answer. */
const starting = (seconds = 5) =>
  json({ error: 'The environment is starting', code: 'SERVICE_UNAVAILABLE', retryable: true, retryStrategy: 'retry_after', retryAfterSeconds: seconds }, 503);
/** The nested envelope of the same answer. */
const startingNested = (seconds = 5) =>
  json({ success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'starting', retryable: true, retryAfterSeconds: seconds } }, 503);
const plain503 = () => json({ success: false, error: { code: 'DATABASE_UNAVAILABLE', message: 'no database' } }, 503);

const DATASET_QUERY = { dataset: 'sales', selection: { measures: ['count'] } } as never;

type Answer = (url: string, init?: RequestInit) => Response | Promise<Response>;

async function connected(options: { autoReconnect?: boolean } = {}) {
  let answer: Answer = ROWS;
  const sent: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    sent.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
    return answer(url, init);
  });
  answer = DISCOVERY;
  const adapter = new ObjectStackAdapter({ baseUrl: 'http://fake-43217.test', fetch, ...options });
  await adapter.connect();
  sent.length = 0;
  const events: ConnectionStateEvent[] = [];
  adapter.onConnectionStateChange((event) => events.push(event));
  return { adapter, sent, events, states: () => events.map((e) => e.state), answerWith: (a: Answer) => (answer = a) };
}

/** `answers` in turn, then the last one again. */
function inTurn(...answers: Array<() => Response>): Answer {
  let n = 0;
  return () => answers[Math.min(n++, answers.length - 1)]();
}

describe('a read met by a starting environment is sent again (objectstack#43217)', () => {
  beforeEach(() => {
    clearSharedDiscoveryCache();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([['flat', starting], ['nested', startingNested]])(
    'the caller gets the 200 that follows two declared answers (%s envelope)',
    async (_name, answer) => {
      const { adapter, sent, states, answerWith } = await connected();
      answerWith(inTurn(answer, answer, ROWS));
      const read = adapter.find('task');

      await vi.advanceTimersByTimeAsync(4_999);
      expect(sent).toHaveLength(1);
      expect(adapter.getConnectionState()).toBe('waking');
      await vi.advanceTimersByTimeAsync(5_001);
      expect(sent).toHaveLength(3);
      expect((await read).data).toEqual([{ id: '1' }]);
      expect(states()).toEqual(['waking', 'connected']);
      expect(adapter.getEnvironmentStartFailure()).toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('past the budget the caller gets the last answer and the state says why', async () => {
    const { adapter, sent, events, states, answerWith } = await connected();
    answerWith(() => starting(5));
    const startedAt = Date.now();
    let failedAt = 0;
    const read = adapter.find('task').catch((err) => {
      failedAt = Date.now() - startedAt;
      return err;
    });

    await vi.advanceTimersByTimeAsync(120_000);
    expect(await read).toMatchObject({ httpStatus: 503, retryable: true, retryAfterSeconds: 5 });
    expect(failedAt).toBeGreaterThan(ENVIRONMENT_START_BUDGET_MS - 10_000);
    expect(failedAt).toBeLessThanOrEqual(ENVIRONMENT_START_BUDGET_MS);
    expect(sent).toHaveLength(12);
    expect(states()).toEqual(['waking', 'error']);
    expect(events[events.length - 1]?.error).toMatchObject({ name: 'ConnectionError', statusCode: 503 });
    expect(adapter.getEnvironmentStartFailure()).toEqual({ code: 'SERVICE_UNAVAILABLE' });
  });

  // These reads go past `@objectstack/client`, so the adapter builds their error itself.
  it.each<[string, (a: ObjectStackAdapter) => Promise<unknown>]>([
    ['a list that expands a lookup', (a) => a.find('task', { $expand: ['owner'] })],
    ['an object read by name', (a) => a.getObjectSchema('task').catch((err) => Promise.reject(err.details.originalError))],
  ])('past the budget the declared wait is still on the error of %s', async (_name, read) => {
    for (const answer of [starting, startingNested]) {
      const { adapter, answerWith } = await connected();
      answerWith(() => answer(60));
      await expect(read(adapter)).rejects.toMatchObject({
        status: 503,
        code: 'SERVICE_UNAVAILABLE',
        retryable: true,
        retryAfterSeconds: 60,
      });
    }
  });

  it('a wait longer than the budget is not started', async () => {
    const { adapter, sent, states, answerWith } = await connected();
    answerWith(() => starting(60));
    await expect(adapter.find('task')).rejects.toMatchObject({ httpStatus: 503 });
    expect(sent).toHaveLength(1);
    expect(states()).toEqual(['error']);
  });

  it.each<[string, (a: ObjectStackAdapter) => Promise<unknown>]>([
    ['POST /api/v1/data/task', (a) => a.create('task', { name: 'a' })],
    ['PATCH /api/v1/data/task/1', (a) => a.update('task', '1', { name: 'a' })],
    ['DELETE /api/v1/data/task/1', (a) => a.delete('task', '1')],
  ])('a write is never sent again, and leaves the state alone: %s', async (route, write) => {
    const { adapter, sent, states, answerWith } = await connected();
    answerWith(() => starting());
    const outcome = write(adapter).catch((err) => err);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(await outcome).toMatchObject({ httpStatus: 503 });
    expect(sent).toEqual([route]);
    expect(states()).toEqual([]);
  });

  it.each<[string, (a: ObjectStackAdapter) => Promise<unknown>]>([
    ['POST /api/v1/data/task/1/page', (a) => a.getRecordPage('task', '1', {})],
    ['POST /api/v1/data/task/query', (a) => a.getClient().data.query('task', {})],
    ['POST /api/v1/analytics/dataset/query', (a) => a.getClient().analytics.queryDataset(DATASET_QUERY)],
    ['POST /api/v1/analytics/dataset/query/batch', (a) => a.getClient().analytics.queryDatasetBatch([DATASET_QUERY])],
  ])('a POST that only reads is sent again, with its body: %s', async (route, read) => {
    const { adapter, sent, states, answerWith } = await connected();
    const bodies: unknown[] = [];
    let tries = 0;
    answerWith((_url, init) => {
      bodies.push(init?.body);
      return ++tries < 3 ? starting() : json({ success: true, data: { ok: true } });
    });
    const outcome = read(adapter);
    await vi.advanceTimersByTimeAsync(10_000);
    await outcome;
    expect(sent).toEqual([route, route, route]);
    expect(new Set(bodies).size).toBe(1);
    expect(typeof bodies[0]).toBe('string');
    expect(states()).toEqual(['waking', 'connected']);
  });

  it.each([
    'http://h/api/v1/data/task/query/export',
    'http://h/api/v1/data/task/1/clone',
    'http://h/api/v1/data/query',
    'http://h/api/v1/email/send',
    'http://h/api/settings/knowledge/index_status',
    'http://h/api/settings/knowledge/rebuild',
    'http://h/api/v1/approvals/requests/1/recall',
    'http://h/api/v1/data/task/batch?next=/api/v1/data/task/query',
  ])('any other POST is a write: %s', (url) => {
    expect(isResendableRead(url, { method: 'POST', body: '{}' })).toBe(false);
  });

  it.each(['http://h/api/v1/security/explain', '/api/v1/email/render'])('a POST of Studio that only reads: %s', (url) => {
    expect(isResendableRead(url, { method: 'POST', body: '{}' })).toBe(true);
  });

  it('a listed POST whose body can be read once is not sent again', () => {
    const url = 'http://h/api/v1/data/task/query';
    expect(isResendableRead(url, { method: 'POST', body: '{}' })).toBe(true);
    expect(isResendableRead(url, { method: 'POST', body: new Blob(['{}']) })).toBe(false);
    expect(isResendableRead(new Request(url, { method: 'POST', body: '{}' }))).toBe(false);
  });

  it.each([
    ['a 503 without the fields', plain503],
    ['a 503 with no JSON body', () => new Response('<html>', { status: 503 })],
    ['a 503 that says retryable and no wait', () => json({ error: 'x', code: 'X', retryable: true }, 503)],
    ['a 429 with a wait', () => json({ error: 'x', code: 'RATE_LIMIT_EXCEEDED', retryable: true, retryAfterSeconds: 5 }, 429)],
    ['a 401', () => json({ error: 'x', code: 'UNAUTHENTICATED' }, 401)],
    ['a 403', () => json({ error: 'x', code: 'PERMISSION_DENIED' }, 403)],
    ['a 400', () => json({ error: 'x', code: 'INVALID_FILTER' }, 400)],
  ])('%s reaches the caller at once', async (_name, answer) => {
    const { adapter, sent, states, answerWith } = await connected();
    answerWith(answer);
    await expect(adapter.find('task')).rejects.toBeDefined();
    expect(sent).toHaveLength(1);
    expect(states()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('with autoReconnect off nothing is sent again', async () => {
    const { adapter, sent, states, answerWith } = await connected({ autoReconnect: false });
    answerWith(() => starting());
    await expect(adapter.find('task')).rejects.toMatchObject({ httpStatus: 503 });
    expect(sent).toHaveLength(1);
    expect(states()).toEqual([]);
  });

  it('the state stays waking until the last waiting read is answered', async () => {
    const { adapter, states, answerWith } = await connected();
    const slow = inTurn(() => starting(5), () => starting(5), ROWS);
    const quick = inTurn(() => starting(5), ROWS);
    answerWith((url) => (url.includes('/slow') ? slow(url) : quick(url)));
    const both = Promise.all([adapter.find('slow'), adapter.find('quick')]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(adapter.getConnectionState()).toBe('waking');
    await vi.advanceTimersByTimeAsync(5_000);
    await both;
    expect(states()).toEqual(['waking', 'connected']);
  });

  it('a caller that aborts during the wait is released at once', async () => {
    const { adapter, sent, states, answerWith } = await connected();
    answerWith(() => starting());
    const abort = new AbortController();
    const request = (adapter as unknown as { fetchImpl: typeof fetch }).fetchImpl('http://fake-43217.test/api/v1/data/task', {
      signal: abort.signal,
    });
    const outcome = request.catch((err) => err);
    await vi.advanceTimersByTimeAsync(1_000);
    abort.abort();
    expect(await outcome).toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(1);
    expect(states()).toEqual(['waking', 'connected']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a later read that waits does not take a reported failure away; an answered one does', async () => {
    const { adapter, states, answerWith } = await connected();
    answerWith(() => starting(60));
    await adapter.find('task').catch(() => {});
    answerWith(inTurn(() => starting(5), ROWS));
    const read = adapter.find('other');
    await vi.advanceTimersByTimeAsync(4_000);
    expect(adapter.getConnectionState()).toBe('error');
    await vi.advanceTimersByTimeAsync(1_000);
    await read;
    expect(states()).toEqual(['error', 'connected']);
  });

  it('retryEnvironment waits with a fresh budget and says whether the environment answered', async () => {
    const { adapter, sent, states, answerWith } = await connected();
    answerWith(() => starting(60));
    await adapter.find('task').catch(() => {});
    sent.length = 0;

    expect(await adapter.retryEnvironment()).toBe(false);
    expect(adapter.getEnvironmentStartFailure()).toEqual({ code: 'SERVICE_UNAVAILABLE' });

    answerWith(inTurn(() => starting(5), DISCOVERY));
    const retried = adapter.retryEnvironment();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await retried).toBe(true);
    expect(sent).toEqual(Array(3).fill('GET /api/v1/discovery'));
    expect(states()).toEqual(['error', 'waking', 'error', 'waking', 'connected']);
  });
});

/**
 * objectstack#44285 — a host's own requests to the same server (the console's
 * `MetadataClient`) go through `sendRequest` with the host's fetch, and get the
 * same wait, the same budget and the same connection state.
 */
describe("a host's own request goes through the same loop (objectstack#44285)", () => {
  const LIST_TYPES = 'http://fake-43217.test/api/v1/meta';
  const TYPES = () => json({ types: ['object'], entries: [{ type: 'object' }] });

  beforeEach(() => {
    clearSharedDiscoveryCache();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function withHost(answer: Answer, options: { autoReconnect?: boolean } = {}) {
    const { adapter, sent, states } = await connected(options);
    const host = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => answer(String(input), init));
    const client = new MetadataClient({
      baseUrl: 'http://fake-43217.test',
      fetch: (input, init) => adapter.sendRequest(host, input, init),
    });
    return { adapter, host, client, adapterSent: sent, states };
  }

  it('a metadata read waits as asked, over the host fetch alone, with its request unchanged', async () => {
    const { adapter, host, client, adapterSent, states } = await withHost(inTurn(() => starting(5), startingNested, TYPES));
    const read = client.listTypes();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(host).toHaveBeenCalledTimes(1);
    expect(adapter.getConnectionState()).toBe('waking');
    await vi.advanceTimersByTimeAsync(5_001);
    expect(await read).toEqual([{ type: 'object' }]);
    expect(host.mock.calls).toEqual(
      Array(3).fill([LIST_TYPES, { method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-cache' }]),
    );
    expect(adapterSent).toEqual([]);
    expect(states()).toEqual(['waking', 'connected']);
  });

  it('an abort carried by a Request ends the wait at once', async () => {
    const { adapter } = await connected();
    const host = vi.fn(async () => starting(5));
    const stop = new AbortController();
    const outcome = adapter.sendRequest(host, new Request(LIST_TYPES, { signal: stop.signal })).catch((err) => err);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(adapter.getConnectionState()).toBe('waking');
    stop.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(await outcome).toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(host).toHaveBeenCalledTimes(1);
  });

  it('before the first connect a read is sent once and moves no state', async () => {
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://fake-43217.test', fetch: async () => json({}) });
    const states: string[] = [];
    adapter.onConnectionStateChange((e) => states.push(e.state));
    const host = vi.fn(async () => starting(5));
    expect((await adapter.sendRequest(host, LIST_TYPES)).status).toBe(503);
    expect(host).toHaveBeenCalledTimes(1);
    expect(states).toEqual([]);
  });

  it('it gives up within the same budget, and the state says why', async () => {
    const { adapter, host, client, states } = await withHost(() => starting(5));
    const outcome = client.list('object').catch((err) => err);
    await vi.advanceTimersByTimeAsync(ENVIRONMENT_START_BUDGET_MS);
    expect(await outcome).toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });
    expect(host).toHaveBeenCalledTimes(12);
    expect(states()).toEqual(['waking', 'error']);
    expect(adapter.getEnvironmentStartFailure()).toEqual({ code: 'SERVICE_UNAVAILABLE' });
  });

  it.each<[string, (c: MetadataClient) => Promise<unknown>]>([
    ['save', (c) => c.save('object', 'account', { name: 'account' })],
    ['reset', (c) => c.reset('object', 'account')],
    ['publish a package', (c) => c.publishPackageDrafts('com.acme.crm')],
  ])('a metadata write is sent once: %s', async (_name, write) => {
    const { host, client, states } = await withHost(() => starting());
    const outcome = write(client).catch((err) => err);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(await outcome).toMatchObject({ status: 503 });
    expect(host).toHaveBeenCalledTimes(1);
    expect(states()).toEqual([]);
  });

  it.each([
    ['a 503 without the fields', plain503, 503],
    ['a 403', () => json({ error: 'x', code: 'PERMISSION_DENIED' }, 403), 403],
    ['a 500', () => json({ error: 'x', code: 'INTERNAL_ERROR' }, 500), 500],
  ])('any other answer reaches the reader at once: %s', async (_name, answer, status) => {
    const { host, client } = await withHost(answer);
    await expect(client.listTypes()).rejects.toMatchObject({ status });
    expect(host).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('with autoReconnect off nothing is sent again', async () => {
    const { host, client, states } = await withHost(() => starting(), { autoReconnect: false });
    await expect(client.listTypes()).rejects.toMatchObject({ status: 503 });
    expect(host).toHaveBeenCalledTimes(1);
    expect(states()).toEqual([]);
  });

  it('a host that aborts during the wait is released at once', async () => {
    const { adapter, states } = await connected();
    const host = vi.fn(async () => starting());
    const abort = new AbortController();
    const outcome = adapter.sendRequest(host, LIST_TYPES, { signal: abort.signal }).catch((err) => err);
    await vi.advanceTimersByTimeAsync(1_000);
    abort.abort();
    expect(await outcome).toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(host).toHaveBeenCalledTimes(1);
    expect(states()).toEqual(['waking', 'connected']);
  });
});
