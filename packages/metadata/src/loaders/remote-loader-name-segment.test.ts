// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * THE RULE: `RemoteLoader` sends `type` and `name` each as exactly one encoded
 * path segment under its configured base URL, so an item name can only
 * address its own item on the configured server. A `type` or `name` that
 * cannot be one segment (empty, a whole `.` or `..`) is refused before any
 * request: a miss for a read, a thrown refusal for a write.
 *
 * The only double is the wire — a recording `fetch` — so the URL asserted is
 * the one the real loader builds.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { RemoteLoader } from './remote-loader.js';

const BASE = 'https://metadata.invalid/api';
const TYPE = 'object';

/** A name carrying every reserved character a path segment cannot hold literally. */
const RESERVED_NAME = 'a/b?c=1#d%2e e';
const RESERVED_SEGMENT = 'a%2Fb%3Fc%3D1%23d%252e%20e';

interface Recorded {
  url: string;
  method: string;
}

function recordingFetch(): { calls: Recorded[]; fetch: ReturnType<typeof vi.fn> } {
  const calls: Recorded[] = [];
  const fetch = vi.fn(async (input: unknown, init?: { method?: string }) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ url: String(input), method });
    if (method === 'HEAD') return new Response(null, { status: 200 });
    return new Response(JSON.stringify(method === 'GET' ? { name: 'x' } : {}), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetch);
  return { calls, fetch };
}

/** Drives every by-name door once and answers what each returned. */
async function everyDoor(loader: RemoteLoader, type: string, name: string) {
  const load = await loader.load(type, name);
  const exists = await loader.exists(type, name);
  const stat = await loader.stat(type, name);
  const save = await loader.save(type, name, { name }).then(
    (result) => ({ ok: true as const, result }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  return { load, exists, stat, save };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RemoteLoader sends type and name each as exactly one encoded path segment', () => {
  it('an ordinary name is requested at the same URL as before, on every door', async () => {
    const { calls } = recordingFetch();
    const loader = new RemoteLoader(BASE, 'token');

    const { save } = await everyDoor(loader, TYPE, 'account');

    const itemUrl = `${BASE}/${TYPE}/account`;
    expect(calls).toEqual([
      { url: itemUrl, method: 'GET' },
      { url: itemUrl, method: 'HEAD' },
      { url: itemUrl, method: 'HEAD' },
      { url: itemUrl, method: 'PUT' },
    ]);
    expect(save.ok && save.result.path).toBe(itemUrl);
  });

  it('a name with reserved characters is one encoded segment on every door and in the reported path', async () => {
    const { calls } = recordingFetch();
    const loader = new RemoteLoader(BASE);

    const { save } = await everyDoor(loader, TYPE, RESERVED_NAME);

    const itemUrl = `${BASE}/${TYPE}/${RESERVED_SEGMENT}`;
    expect(calls.map((call) => call.url)).toEqual([itemUrl, itemUrl, itemUrl, itemUrl]);
    expect(calls.map((call) => call.method)).toEqual(['GET', 'HEAD', 'HEAD', 'PUT']);
    expect(save.ok && save.result.path).toBe(itemUrl);
    // The encoded segment round-trips to exactly the name it was built from.
    expect(decodeURIComponent(new URL(itemUrl).pathname.split('/').pop()!)).toBe(RESERVED_NAME);
  });

  it('a type with reserved characters is one encoded segment, by name and for the collection', async () => {
    const { calls } = recordingFetch();
    const loader = new RemoteLoader(BASE);

    await loader.load('a/b?c', 'account');
    await loader.loadMany('a/b?c');

    expect(calls.map((call) => call.url)).toEqual([
      `${BASE}/a%2Fb%3Fc/account`,
      `${BASE}/a%2Fb%3Fc`,
    ]);
  });

  it.each(['..', '.', ''])('a name of %j is refused before any request: a miss for reads, a refusal for a write', async (name) => {
    const { fetch } = recordingFetch();
    const loader = new RemoteLoader(BASE, 'token');

    const { load, exists, stat, save } = await everyDoor(loader, TYPE, name);

    expect(fetch).not.toHaveBeenCalled();
    expect(load).toEqual({ data: null });
    expect(exists).toBe(false);
    expect(stat).toBeNull();
    expect(save.ok).toBe(false);
    expect(!save.ok && save.error).toBeInstanceOf(Error);
  });

  it.each(['..', '.', ''])('a type of %j is refused before any request, by name and for the collection', async (type) => {
    const { fetch } = recordingFetch();
    const loader = new RemoteLoader(BASE);

    const { load, exists, stat, save } = await everyDoor(loader, type, 'account');
    const many = await loader.loadMany(type);
    const names = await loader.list(type);

    expect(fetch).not.toHaveBeenCalled();
    expect(load).toEqual({ data: null });
    expect(exists).toBe(false);
    expect(stat).toBeNull();
    expect(save.ok).toBe(false);
    expect(many).toEqual([]);
    expect(names).toEqual([]);
  });

  it('a name that is dots inside a longer segment is an ordinary name, sent as one segment', async () => {
    const { calls } = recordingFetch();
    const loader = new RemoteLoader(BASE);

    await loader.load(TYPE, '...');
    await loader.load(TYPE, 'v1.2');

    expect(calls.map((call) => call.url)).toEqual([`${BASE}/${TYPE}/...`, `${BASE}/${TYPE}/v1.2`]);
  });
});
