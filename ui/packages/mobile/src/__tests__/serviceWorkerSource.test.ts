/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#29155 — the generated `'app-shell'` worker, run against a fake
 * worker global: cache versioning by build, the API-bypass rule, the HTML
 * entry's offline fallback, and the `push` / `notificationclick` handlers.
 */

import { describe, it, expect, vi } from 'vitest';
import { getServiceWorkerSource, SERVICE_WORKER_CACHE_URLS_MESSAGE } from '../serviceWorkerSource';

const ORIGIN = 'https://app.test';
const CONSOLE_SCOPE = `${ORIGIN}/_console/`;
let SCOPE = CONSOLE_SCOPE;

type Listener = (event: any) => void;
type NetworkAnswer = (url: string) => Response | Promise<Response>;

interface FakeRequest {
  url: string;
  method: string;
  mode: string;
  headers: Headers;
}

type RequestLike = string | { url: string; headers?: Headers };

function keyOf(input: RequestLike): string {
  return typeof input === 'string' ? new URL(input).href : input.url;
}

/** The request headers a cache entry is stored with: none for a URL string, as with a real `Request`. */
function headersOf(input: RequestLike): Headers {
  return typeof input === 'string' ? new Headers() : new Headers(input.headers);
}

interface CacheEntry {
  headers: Headers;
  res: Response;
}

/**
 * The Cache API's request match (Service Workers, "Query Cache"): the URL, then,
 * unless `ignoreVary`, every header the stored response names in `Vary` must
 * carry the same value on both requests.
 */
function varyMatches(entry: CacheEntry, query: RequestLike, ignoreVary = false): boolean {
  if (ignoreVary) return true;
  const vary = entry.res.headers.get('vary');
  if (!vary) return true;
  const asked = headersOf(query);
  return vary
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean)
    .every((h) => h !== '*' && asked.get(h) === entry.headers.get(h));
}

function basic(body: string, init: ResponseInit = {}): Response {
  const res = new Response(body, { status: 200, ...init });
  Object.defineProperty(res, 'type', { value: 'basic' });
  return res;
}

/** A fake worker global running the generated source. */
/**
 * What a `put` replaces. `'vary'` is the specification: only the entries its own
 * request matches, so a bare-URL put beside an `Origin` entry adds a twin.
 * `'url'` is Chromium's store, one entry per URL: a put overwrites whatever the
 * URL held, so two writers keying the same URL differently keep evicting each other.
 */
type PutModel = 'vary' | 'url';

function bootWorker(
  source: string,
  options: {
    network?: NetworkAnswer;
    caches?: Record<string, Record<string, string>>;
    put?: PutModel;
    userAgent?: string;
  } = {},
) {
  const listeners = new Map<string, Listener[]>();
  // cache name -> URL -> the entries stored under that URL (more than one only through Vary).
  const store = new Map<string, Map<string, CacheEntry[]>>();
  for (const [name, entries] of Object.entries(options.caches ?? {})) {
    store.set(
      name,
      new Map(Object.entries(entries).map(([url, body]) => [url, [{ headers: new Headers(), res: basic(body) }]])),
    );
  }

  let online = true;
  const network = options.network ?? ((url: string) => basic(`network:${url}`));
  const requested: string[] = [];
  const fetchImpl = vi.fn(async (input: RequestLike) => {
    const url = keyOf(input);
    requested.push(url);
    if (!online) throw new TypeError('Failed to fetch');
    return network(url);
  });

  type MatchOptions = { ignoreVary?: boolean; cacheName?: string };
  // Every object `match` gave the worker, to tell it from the one the worker answers with.
  const matched: Response[] = [];
  const lookup = (entries: Map<string, CacheEntry[]> | undefined, req: RequestLike, opts: MatchOptions) => {
    const hit = entries?.get(keyOf(req))?.find((entry) => varyMatches(entry, req, opts.ignoreVary))?.res.clone();
    if (hit) matched.push(hit);
    return hit;
  };
  const store1 = (entries: Map<string, CacheEntry[]>, req: RequestLike, res: Response) => {
    const kept =
      options.put === 'url' ? [] : (entries.get(keyOf(req)) ?? []).filter((entry) => !varyMatches(entry, req));
    entries.set(keyOf(req), [...kept, { headers: headersOf(req), res }]);
  };

  const cacheFor = (name: string) => {
    if (!store.has(name)) store.set(name, new Map());
    const entries = store.get(name)!;
    return {
      match: async (req: RequestLike, opts: MatchOptions = {}) => lookup(entries, req, opts),
      put: async (req: RequestLike, res: Response) => store1(entries, req, res.clone()),
      addAll: async (reqs: RequestLike[]) => {
        for (const req of reqs) {
          const res = await fetchImpl(req);
          if (!res.ok) throw new TypeError(`addAll: ${keyOf(req)} answered ${res.status}`);
          store1(entries, req, res);
        }
      },
    };
  };
  const caches = {
    open: async (name: string) => cacheFor(name),
    keys: async () => [...store.keys()],
    delete: async (name: string) => store.delete(name),
    match: async (req: RequestLike, opts: MatchOptions = {}) => {
      const names = opts.cacheName ? [opts.cacheName] : [...store.keys()];
      for (const name of names) {
        const hit = lookup(store.get(name), req, opts);
        if (hit) return hit;
      }
      return undefined;
    },
  };

  const windows: any[] = [];
  const self = {
    location: new URL(`${SCOPE}service-worker.js`),
    navigator: { userAgent: options.userAgent ?? '' },
    registration: { scope: SCOPE, showNotification: vi.fn(async () => {}) },
    skipWaiting: vi.fn(async () => {}),
    clients: {
      claim: vi.fn(async () => {}),
      matchAll: vi.fn(async () => windows),
      openWindow: vi.fn(async () => null),
    },
    addEventListener: (type: string, fn: Listener) => {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
  };

  new Function('self', 'caches', 'fetch', source)(self, caches, fetchImpl);

  async function dispatch(type: string, extra: Record<string, unknown> = {}) {
    const pending: Promise<unknown>[] = [];
    let response: Promise<Response> | undefined;
    const event = {
      ...extra,
      waitUntil: (p: Promise<unknown>) => pending.push(p),
      respondWith: (p: Promise<Response>) => {
        response = p;
      },
    };
    for (const fn of listeners.get(type) ?? []) fn(event);
    const answer = response ? await response.catch((error: unknown) => error) : undefined;
    await Promise.all(pending);
    // A waitUntil registered while the answer resolved.
    await Promise.all(pending);
    return { answered: response !== undefined, answer, event };
  }

  return {
    self,
    store,
    windows,
    fetchImpl,
    requested,
    matched,
    setOnline: (value: boolean) => {
      online = value;
    },
    install: () => dispatch('install'),
    activate: () => dispatch('activate'),
    fetch: (url: string, init: Partial<Omit<FakeRequest, 'headers'>> & { headers?: HeadersInit } = {}) =>
      dispatch('fetch', {
        request: { url: new URL(url, SCOPE).href, method: 'GET', mode: 'cors', ...init, headers: new Headers(init.headers) },
      }),
    message: (data: unknown) => dispatch('message', { data }),
    push: (data: unknown) =>
      dispatch('push', {
        data:
          data === undefined
            ? null
            : { json: () => (typeof data === 'string' ? JSON.parse(data) : data), text: () => String(data) },
      }),
    click: (route: unknown) => {
      const notification = { data: { route }, close: vi.fn() };
      return dispatch('notificationclick', { notification }).then((r) => ({ ...r, notification }));
    },
  };
}

function appShell(build: string, extra: Record<string, unknown> = {}) {
  return getServiceWorkerSource({
    strategy: 'app-shell',
    build,
    cacheName: 'objectui-console',
    precache: ['./assets/index-AbC12345.js', './assets/index-XyZ98765.css'],
    notifications: true,
    ...extra,
  });
}

const cacheOf = (build: string) => `objectui-console::/_console/::${build}`;

describe('getServiceWorkerSource — options contract', () => {
  it("keeps the default worker as it was: API network-first with a cached fallback, no push handlers", () => {
    const source = getServiceWorkerSource();
    expect(source).toContain('const CACHE = "objectui-shell-v1";');
    expect(source).toContain('// Network-first for API');
    expect(source).not.toContain("addEventListener('push'");
    expect(source).not.toContain("addEventListener('notificationclick'");
  });

  it("refuses 'app-shell' without a build, a build under 'offline-first', and an unknown strategy", () => {
    expect(() => getServiceWorkerSource({ strategy: 'app-shell' })).toThrow(/needs `build`/);
    expect(() => getServiceWorkerSource({ strategy: 'app-shell', build: '  ' })).toThrow(/needs `build`/);
    expect(() => getServiceWorkerSource({ build: 'b1' })).toThrow(/read only by the 'app-shell' strategy/);
    expect(() => getServiceWorkerSource({ strategy: 'other' as never, build: 'b1' })).toThrow(/unknown strategy/);
  });

  it('emits source that parses', () => {
    expect(() => new Function(appShell('b1'))).not.toThrow();
    expect(() => new Function(getServiceWorkerSource({ notifications: true }))).not.toThrow();
  });
});

describe("'app-shell' worker — cache versioning by build", () => {
  it('precaches the HTML entry and the entry assets into a cache named after the scope and the build', async () => {
    const sw = bootWorker(appShell('b1'));
    await sw.install();
    expect([...sw.store.keys()]).toEqual([cacheOf('b1')]);
    expect([...sw.store.get(cacheOf('b1'))!.keys()].sort()).toEqual([
      SCOPE,
      `${SCOPE}assets/index-AbC12345.js`,
      `${SCOPE}assets/index-XyZ98765.css`,
    ]);
    expect(sw.self.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it("activation deletes every older cache of this app and nothing else, then claims the app's windows", async () => {
    const sw = bootWorker(appShell('b2'), {
      caches: {
        [cacheOf('b1')]: { [`${SCOPE}assets/old-Aa111111.js`]: 'old' },
        [cacheOf('b0')]: { [SCOPE]: 'older' },
        'objectui-console::/other-app/::b1': { [`${ORIGIN}/other-app/`]: 'other app' },
        'someone-elses-cache': { [`${ORIGIN}/x`]: 'x' },
      },
    });
    await sw.install();
    await sw.activate();
    expect([...sw.store.keys()].sort()).toEqual(
      [cacheOf('b2'), 'objectui-console::/other-app/::b1', 'someone-elses-cache'].sort(),
    );
    expect(sw.self.clients.claim).toHaveBeenCalledTimes(1);
  });
});

describe("'app-shell' worker — the API bypass rule", () => {
  it('never answers, reads or writes an API request, even with that URL in its cache', async () => {
    const api = `${ORIGIN}/api/v1/data/account`;
    const sw = bootWorker(appShell('b1'), { caches: { [cacheOf('b1')]: { [api]: 'stale private data' } } });
    for (const mode of ['cors', 'navigate', 'same-origin']) {
      const { answered } = await sw.fetch(api, { mode });
      expect(answered, `mode ${mode}`).toBe(false);
    }
    // A cross-origin API server is bypassed by both rules.
    expect((await sw.fetch('https://api.example.com/api/v1/auth/session')).answered).toBe(false);
    expect([...sw.store.get(cacheOf('b1'))!.keys()]).toEqual([api]);
    expect(sw.fetchImpl).not.toHaveBeenCalled();
  });

  it('leaves non-GET requests, other origins and paths outside its scope to the network', async () => {
    const sw = bootWorker(appShell('b1'));
    expect((await sw.fetch(`${SCOPE}assets/a-Bb222222.js`, { method: 'POST' })).answered).toBe(false);
    expect((await sw.fetch('https://tiles.example.com/1/2/3.png')).answered).toBe(false);
    expect((await sw.fetch(`${ORIGIN}/forms/abc`, { mode: 'navigate' })).answered).toBe(false);
    expect(sw.fetchImpl).not.toHaveBeenCalled();
    expect(sw.store.size).toBe(0);
  });

  it('bypasses the API prefix on its own, at a root mount where /api/ is inside the scope', async () => {
    SCOPE = `${ORIGIN}/`;
    try {
      const sw = bootWorker(appShell('b1'));
      for (const mode of ['cors', 'navigate']) {
        expect((await sw.fetch(`${ORIGIN}/api/v1/data/account`, { mode })).answered, `mode ${mode}`).toBe(false);
      }
      // The control: a file under the same root mount is answered.
      expect((await sw.fetch(`${ORIGIN}/favicon.svg`)).answered).toBe(true);
    } finally {
      SCOPE = CONSOLE_SCOPE;
    }
  });

  it('honours a custom API prefix', async () => {
    const sw = bootWorker(appShell('b1', { apiPrefix: '/_console/rpc/' }));
    expect((await sw.fetch(`${SCOPE}rpc/call`)).answered).toBe(false);
  });
});

describe("'app-shell' worker — HTML entry and assets", () => {
  it('serves navigations from the network while online, and the cached entry offline', async () => {
    let html = '<html>build b1</html>';
    const sw = bootWorker(appShell('b1'), {
      network: (url) => basic(url === SCOPE || url.startsWith(`${SCOPE}apps/`) ? html : `asset ${url}`),
    });
    await sw.install();

    // A deploy changes the document: the next navigation runs it, no stale shell.
    html = '<html>build b2</html>';
    const online = await sw.fetch(`${SCOPE}apps/crm`, { mode: 'navigate' });
    expect(await (online.answer as Response).text()).toBe('<html>build b2</html>');

    sw.setOnline(false);
    const offline = await sw.fetch(`${SCOPE}apps/crm/account`, { mode: 'navigate' });
    expect(await (offline.answer as Response).text()).toBe('<html>build b1</html>');
  });

  it('a navigation offline with no cached entry fails as a network error', async () => {
    const sw = bootWorker(appShell('b1'));
    sw.setOnline(false);
    const { answered, answer } = await sw.fetch(SCOPE, { mode: 'navigate' });
    expect(answered).toBe(true);
    expect(answer).toBeInstanceOf(TypeError);
  });

  it('answers hashed assets cache-first and caches them on fetch', async () => {
    const sw = bootWorker(appShell('b1'));
    const chunk = `${SCOPE}assets/route-login-Cc333333.js`;
    const first = await sw.fetch(chunk);
    expect(await (first.answer as Response).text()).toBe(`network:${chunk}`);
    sw.setOnline(false);
    const second = await sw.fetch(chunk);
    expect(await (second.answer as Response).text()).toBe(`network:${chunk}`);
    expect(sw.requested.filter((u) => u === chunk)).toHaveLength(1);
  });

  it('answers other files in scope network-first, with the cached copy offline', async () => {
    let logo = 'logo v1';
    const sw = bootWorker(appShell('b1'), { network: () => basic(logo) });
    await sw.fetch(`${SCOPE}favicon.svg`);
    logo = 'logo v2';
    expect(await ((await sw.fetch(`${SCOPE}favicon.svg`)).answer as Response).text()).toBe('logo v2');
    sw.setOnline(false);
    expect(await ((await sw.fetch(`${SCOPE}favicon.svg`)).answer as Response).text()).toBe('logo v2');
  });

  it('caches only the in-scope, non-API files a page posts', async () => {
    const sw = bootWorker(appShell('b1'));
    await sw.message({
      type: SERVICE_WORKER_CACHE_URLS_MESSAGE,
      urls: [
        `${SCOPE}assets/lazy-Dd444444.js`,
        `${ORIGIN}/api/v1/auth/get-session`,
        'https://cdn.example.com/font.woff2',
        `${ORIGIN}/elsewhere.js`,
        42,
      ],
    });
    expect([...sw.store.get(cacheOf('b1'))!.keys()]).toEqual([`${SCOPE}assets/lazy-Dd444444.js`]);
  });
});

describe("'app-shell' worker — cache hits under `Vary: Origin`", () => {
  // A module script request carries `Origin`, and a server (vite preview, for
  // one) may answer `Vary: Origin`. The page's requests and the message
  // handler's bare-URL refetch must still read one entry per file.
  const PAGE = { headers: { Origin: ORIGIN } };
  const varyOrigin = (url: string) => basic(`network:${url}`, { headers: { Vary: 'Origin' } });

  it.each<PutModel>(['vary', 'url'])(
    'a reload fetches nothing it holds: each page load and its cache-urls post fetch every asset once (put model %s)',
    async (put) => {
      const sw = bootWorker(appShell('b1'), { network: varyOrigin, put });
      const chunks = [`${SCOPE}assets/studioBuilder-Ee555555.js`, `${SCOPE}assets/vendor-Ff666666.js`];
      const perLoad: number[] = [];
      for (const load of [1, 2, 3]) {
        const before = sw.requested.length;
        // A load: the page's module requests, then `cacheLoadedResources` posting what it loaded.
        for (const chunk of chunks) {
          const { answer } = await sw.fetch(chunk, PAGE);
          expect(await (answer as Response).text(), `load ${load}`).toBe(`network:${chunk}`);
        }
        await sw.message({ type: SERVICE_WORKER_CACHE_URLS_MESSAGE, urls: chunks });
        perLoad.push(sw.requested.length - before);
      }
      expect(perLoad).toEqual([chunks.length, 0, 0]);
      // One entry per file, however many loads and writers touched it.
      expect(chunks.map((c) => sw.store.get(cacheOf('b1'))!.get(c)!.length)).toEqual([1, 1]);
    },
  );

  it("the message handler's refetch skips what the page already cached, and the page reads what it cached", async () => {
    const sw = bootWorker(appShell('b1'), { network: varyOrigin });
    const loaded = `${SCOPE}assets/index-Gg777777.js`;
    const posted = `${SCOPE}assets/lazy-Hh888888.js`;

    await sw.fetch(loaded, PAGE);
    await sw.message({ type: SERVICE_WORKER_CACHE_URLS_MESSAGE, urls: [loaded, posted] });
    expect(sw.requested).toEqual([loaded, posted]);

    sw.setOnline(false);
    const { answer } = await sw.fetch(posted, PAGE);
    expect(await (answer as Response).text()).toBe(`network:${posted}`);
    expect(sw.store.get(cacheOf('b1'))!.get(loaded)).toHaveLength(1);
  });

  it('answers another in-scope file offline from the copy the message handler cached by URL', async () => {
    const sw = bootWorker(appShell('b1'), { network: varyOrigin });
    const icon = `${SCOPE}favicon.svg`;
    await sw.message({ type: SERVICE_WORKER_CACHE_URLS_MESSAGE, urls: [icon] });
    sw.setOnline(false);
    const { answer } = await sw.fetch(icon, PAGE);
    expect(await (answer as Response).text()).toBe(`network:${icon}`);
  });
});

describe('a script answered from the cache', () => {
  // https://crbug.com/587018903, fixed in Chromium 161: a cached script answered
  // as the cached object itself can fail after its body arrived. The defect needs
  // the browser's own garbage collection, so this pins the shape that avoids it.
  // It can go with `fresh()` once Chrome 161 is the oldest version we support.
  const chrome = (version: number) =>
    `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}.0.0.0 Safari/537.36`;
  const script = () =>
    basic('export default 1', {
      status: 203,
      statusText: 'Kept',
      headers: { 'Content-Type': 'text/javascript', 'X-Build': 'b1' },
    });
  const places = [
    { from: 'a hashed asset', source: () => appShell('b1'), path: 'assets/lazy-Jj121212.js', online: true },
    { from: 'another file in scope, offline', source: () => appShell('b1'), path: 'extra.js', online: false },
    { from: "the 'offline-first' worker's shell", source: () => getServiceWorkerSource(), path: 'app.js', online: true },
  ];

  async function answerFromCache({ source, path, online }: (typeof places)[number], userAgent: string) {
    const sw = bootWorker(source(), { network: script, userAgent });
    const url = `${SCOPE}${path}`;
    await sw.fetch(url);
    expect(sw.matched).toHaveLength(0);
    sw.setOnline(online);
    const answer = (await sw.fetch(url)).answer as Response;
    expect(sw.matched).toHaveLength(1);
    return { answer, cached: sw.matched[0] };
  }

  it.each(places.flatMap((place) => [159, 160].map((version) => ({ ...place, version }))))(
    'is a new Response with the cached body, status and headers in Chrome $version: $from',
    async ({ version, ...place }) => {
      const { answer, cached } = await answerFromCache(place, chrome(version));
      expect(answer).not.toBe(cached);
      expect({ status: answer.status, statusText: answer.statusText, headers: [...answer.headers] }).toEqual({
        status: 203,
        statusText: 'Kept',
        headers: [
          ['content-type', 'text/javascript'],
          ['x-build', 'b1'],
        ],
      });
      expect(await answer.text()).toBe('export default 1');
    },
  );

  it.each([
    ['Chrome 161', chrome(161)],
    ['Firefox', 'Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0'],
    ['Safari', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'],
    ['Chrome on iOS', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/160.0.0.0 Mobile/15E148 Safari/604.1'],
    ['a browser that names no version', ''],
  ])('is the cached object itself in %s, which keeps its compiled code', async (_browser, userAgent) => {
    for (const place of places) {
      const { answer, cached } = await answerFromCache(place, userAgent);
      expect(answer, place.from).toBe(cached);
    }
  });

  // The 'offline-first' worker caches every answer to a GET, these two kinds included.
  // A test cannot make an opaque answer; `Response.error()` has its status 0.
  const redirected = () => {
    const res = basic('export default 1');
    // `clone()` drops the mark, so each copy gets it again.
    const mark = (r: Response): Response =>
      Object.defineProperties(r, { redirected: { value: true }, clone: { value: () => mark(new Response('export default 1')) } });
    return mark(res);
  };
  it.each([
    ["another origin's file with status 0", () => Response.error()],
    ['an answer after a redirect', redirected],
  ])('is the cached object itself for %s, in Chrome 159 too', async (_kind, network) => {
    const sw = bootWorker(getServiceWorkerSource(), { network, userAgent: chrome(159) });
    const url = 'https://cdn.example.com/lib.js';
    await sw.fetch(url, { mode: 'no-cors' });
    const { answer } = await sw.fetch(url, { mode: 'no-cors' });
    expect(sw.matched).toHaveLength(1);
    expect(answer).toBe(sw.matched[0]);
  });

  it('keeps an answer without a body: status 204 in Chrome 159', async () => {
    const network = () => new Response(null, { status: 204 });
    const sw = bootWorker(getServiceWorkerSource(), { network, userAgent: chrome(159) });
    await sw.fetch(`${SCOPE}none`);
    const answer = (await sw.fetch(`${SCOPE}none`)).answer as Response;
    expect(answer).not.toBe(sw.matched[0]);
    expect([answer.status, answer.body]).toEqual([204, null]);
  });
});

describe('notification handlers', () => {
  it('shows a push payload with its route, and tolerates a missing or non-JSON payload', async () => {
    const sw = bootWorker(appShell('b1'));
    await sw.push({ title: 'Approval needed', body: 'Deal #42', route: '/apps/crm/deal/42', tag: 'deal-42' });
    expect(sw.self.registration.showNotification).toHaveBeenLastCalledWith('Approval needed', {
      body: 'Deal #42',
      tag: 'deal-42',
      data: { route: '/apps/crm/deal/42' },
    });
    await sw.push(undefined);
    expect(sw.self.registration.showNotification).toHaveBeenLastCalledWith('', { data: { route: null } });
  });

  it('a click focuses an open app window at the route', async () => {
    const sw = bootWorker(appShell('b1'));
    const focused = { focus: vi.fn(async () => {}) };
    const win = { url: `${SCOPE}apps/crm`, navigate: vi.fn(async () => focused), focus: vi.fn() };
    sw.windows.push({ url: `${ORIGIN}/other/`, navigate: vi.fn(), focus: vi.fn() }, win);
    const { notification } = await sw.click('/apps/crm/deal/42?tab=history');
    expect(notification.close).toHaveBeenCalled();
    expect(win.navigate).toHaveBeenCalledWith(`${SCOPE}apps/crm/deal/42?tab=history`);
    expect(focused.focus).toHaveBeenCalled();
    expect(sw.self.clients.openWindow).not.toHaveBeenCalled();
  });

  it('a click opens a window at the route when none is open, or when the open one is not controlled', async () => {
    const sw = bootWorker(appShell('b1'));
    await sw.click('/apps/crm/deal/42');
    expect(sw.self.clients.openWindow).toHaveBeenLastCalledWith(`${SCOPE}apps/crm/deal/42`);

    sw.windows.push({ url: SCOPE, navigate: vi.fn(async () => Promise.reject(new TypeError('not controlled'))) });
    await sw.click('/');
    expect(sw.self.clients.openWindow).toHaveBeenLastCalledWith(SCOPE);

    await sw.click(null);
    expect(sw.self.clients.openWindow).toHaveBeenLastCalledWith(SCOPE);
  });

  it.each([
    ['climbs out of the scope', '/../api/v1/data/user'],
    ['climbs out encoded', '/%2e%2e/%2e%2e/admin'],
    ['is protocol-relative', '//evil.example.com/phish'],
    ['is an absolute URL', 'https://evil.example.com/'],
    ['has a backslash', '/\\evil.example.com'],
    ['has a control character', '/apps\n/crm'],
    ['is relative', 'apps/crm'],
    ['is not a string', 42],
  ])('refuses a route that %s: no window opens or moves', async (_label, route) => {
    const sw = bootWorker(appShell('b1'));
    const win = { url: SCOPE, navigate: vi.fn(async () => null), focus: vi.fn() };
    sw.windows.push(win);
    const { notification } = await sw.click(route);
    expect(notification.close).toHaveBeenCalled();
    expect(win.navigate).not.toHaveBeenCalled();
    expect(sw.self.clients.openWindow).not.toHaveBeenCalled();
  });
});
