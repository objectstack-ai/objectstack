import { test, expect, type Page } from '@playwright/test';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { CONSOLE_BASE, waitForReactMount } from './helpers';

/**
 * objectstack#29155 — the Console's Service Worker, on the production build.
 *
 * 1. After one load, an offline reload shows the Console shell (the document
 *    comes from the worker), and data calls fail visibly as offline: the
 *    sign-in screen's "Cannot connect to server" panel, and a direct API
 *    request rejects instead of answering from a cache.
 * 2. A new build is picked up within one navigation: once the server switches
 *    to a "next" build (new document, new worker build id), the next
 *    navigation runs that document, and the new worker deletes the old
 *    build's cache when it activates.
 *
 * The build is served here the way the framework CLI serves it, not by
 * `vite preview`: the document carries `<base href>` for the mount, so the
 * router keeps every route under the worker's scope. Under `vite preview`
 * there is no `<base>`, the router's basename is `/`, and the app moves to
 * `/login`, outside the scope, where no worker of the Console can answer.
 *
 * 3. Signed in, an offline reload names the missing network in place and the
 *    page opens by itself once it is back (objectstack#48244).
 *
 * Chromium only: the CI lane runs `--project=chromium`.
 */

const CACHE_PREFIX = 'objectui-console::';
const DIST = path.resolve(import.meta.dirname, '../apps/console/dist');

interface ConsoleServer {
  origin: string;
  /** The `service-worker.js` build id as emitted. */
  build: string;
  /** Switch to a "next" build: a marked document and a worker with a new build id. */
  deploy(): void;
  close(): Promise<void>;
}

/** `session`: what `get-session` answers; without one the server has no API at all. */
async function serveConsole(session?: unknown): Promise<ConsoleServer> {
  const index = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  const worker = fs.readFileSync(path.join(DIST, 'service-worker.js'), 'utf8');
  const build = /const BUILD = "([^"]+)";/.exec(worker)?.[1] ?? '';
  let next = false;

  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (session && pathname.startsWith('/api/')) {
      const body = pathname.endsWith('/get-session')
        ? session
        : pathname.endsWith('/discovery')
          ? { success: true, data: { version: 'v1', services: {} } }
          : undefined;
      res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(body ?? {}));
      return;
    }
    if (!pathname.startsWith(`${CONSOLE_BASE}/`)) {
      res.writeHead(404).end();
      return;
    }
    const rel = pathname.slice(CONSOLE_BASE.length + 1);
    if (rel === 'service-worker.js') {
      const body = next ? worker.replace(`const BUILD = "${build}";`, `const BUILD = "${build}-next";`) : worker;
      res.writeHead(200, { 'content-type': 'text/javascript' }).end(body);
      return;
    }
    const file = path.join(DIST, rel);
    if (rel && file.startsWith(DIST) && fs.existsSync(file) && fs.statSync(file).isFile() && !rel.endsWith('.html')) {
      const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'application/octet-stream';
      res.writeHead(200, { 'content-type': type }).end(fs.readFileSync(file));
      return;
    }
    if (rel.startsWith('assets/')) {
      res.writeHead(404).end();
      return;
    }
    // The SPA document, with the `<base>` the CLI injects.
    const head = `<head>\n    <base href="${CONSOLE_BASE}/">${next ? '<meta name="e2e-build" content="next">' : ''}`;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(index.replace('<head>', head));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    build,
    deploy: () => {
      next = true;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/**
 * The console files the browser fetches for this page, as it sees them. Not the
 * page's own resource timing list: the page fills the worker's cache from that
 * list, so a file missing there would be missing here too (objectstack#46181).
 */
function recordConsoleFiles(page: Page): ReadonlySet<string> {
  const files = new Set<string>();
  page.on('requestfinished', (request) => {
    if (new URL(request.url()).pathname.startsWith(`${CONSOLE_BASE}/assets/`)) files.add(request.url());
  });
  return files;
}

/**
 * Waits until the worker controls the page and holds every console file the page loaded.
 *
 * The cache read is asynchronous, so it is polled with `expect.poll` around
 * `page.evaluate`, which awaits the page's promise. `page.waitForFunction` does
 * not await one: a predicate that returns a promise counts as truthy at once,
 * so the wait passed before a single lazy chunk was cached (objectstack#40029).
 */
async function waitForShellCached(page: Page, files: ReadonlySet<string>) {
  await page.waitForFunction(() => navigator.serviceWorker?.controller != null, undefined, { timeout: 30_000 });
  await expect
    .poll(
      () =>
        page.evaluate(
          async ({ prefix, loaded }) => {
            const name = (await caches.keys()).find((key) => key.startsWith(prefix));
            if (!name || loaded.length === 0) return ['no cache yet'];
            const cache = await caches.open(name);
            const missing: string[] = [];
            for (const url of loaded) if (!(await cache.match(url, { ignoreVary: true }))) missing.push(url);
            return missing;
          },
          { prefix: CACHE_PREFIX, loaded: [...files] },
        ),
      { message: 'every console file this load fetched is in the worker cache', timeout: 30_000, intervals: [250] },
    )
    .toEqual([]);
}

test.describe('Console service worker', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'measured on chromium, the CI E2E project');

  let server: ConsoleServer;
  test.beforeEach(async () => {
    server = await serveConsole();
    expect(server.build, 'the emitted worker names its build').toBeTruthy();
  });
  test.afterEach(async () => {
    await server.close();
  });

  test('after one load, an offline reload shows the shell and data calls fail as offline', async ({
    page,
    context,
  }) => {
    const files = recordConsoleFiles(page);
    await page.goto(`${server.origin}${CONSOLE_BASE}/`);
    await waitForReactMount(page);
    await expect(page).toHaveURL(new RegExp(`${CONSOLE_BASE}/`));
    // "One load" is the signed-out screen up, not only the shell: that screen's
    // chunks load lazily (zod left the first load, objectstack#40029), so the
    // cache check below must see them among the files this load fetched.
    await expect(page.getByTestId('login-card').or(page.getByTestId('auth-server-unreachable'))).toBeVisible({
      timeout: 30_000,
    });
    await waitForShellCached(page, files);

    await context.setOffline(true);
    const document = await page.reload();
    expect(document?.fromServiceWorker(), 'the offline document is the worker-cached shell').toBe(true);
    await waitForReactMount(page);

    // The shell renders; its data read fails and says so.
    await expect(page.getByTestId('auth-server-unreachable')).toBeVisible({ timeout: 30_000 });

    // The API is network-only: offline, a data call rejects instead of
    // answering from the worker's cache, and nothing under /api/ was cached.
    const apiAnswer = await page.evaluate(() =>
      fetch('/api/v1/auth/get-session').then(
        (res) => `answered ${res.status}`,
        (error: Error) => error.name,
      ),
    );
    expect(apiAnswer).toBe('TypeError');
    const cachedApi = await page.evaluate(async (prefix) => {
      const hits: string[] = [];
      for (const key of await caches.keys()) {
        if (!key.startsWith(prefix)) continue;
        for (const req of await (await caches.open(key)).keys()) {
          if (new URL(req.url).pathname.startsWith('/api/')) hits.push(req.url);
        }
      }
      return hits;
    }, CACHE_PREFIX);
    expect(cachedApi, 'the worker cached an API response').toEqual([]);

    await context.setOffline(false);
  });

  test('signed in, an offline reload says there is no network, in place, and recovers by itself', async ({
    page,
    context,
  }) => {
    const signedIn = await serveConsole({
      user: { id: 'u_1', name: 'Ada', email: 'ada@example.com' },
      session: { id: 's_1', userId: 'u_1', token: 'tok', expiresAt: '2099-01-01T00:00:00.000Z' },
    });
    try {
      const files = recordConsoleFiles(page);
      await page.addInitScript(() => localStorage.setItem('auth-session-token', 'tok'));
      const home = `${signedIn.origin}${CONSOLE_BASE}/home`;
      await page.goto(home);
      await waitForReactMount(page);
      await waitForShellCached(page, files);

      await context.setOffline(true);
      await page.reload();
      await expect(page.getByText('No network connection')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
      await expect(page).toHaveURL(home);

      await context.setOffline(false);
      await expect(page.getByText('No network connection')).toBeHidden({ timeout: 10_000 });
      await expect(page).toHaveURL(home);
    } finally {
      await signedIn.close();
    }
  });

  test('a new build is picked up within one navigation, and its worker drops the old cache', async ({ page }) => {
    const files = recordConsoleFiles(page);
    await page.goto(`${server.origin}${CONSOLE_BASE}/`);
    await waitForReactMount(page);
    await waitForShellCached(page, files);
    expect(await page.evaluate(() => caches.keys())).toContain(`${CACHE_PREFIX}${CONSOLE_BASE}/::${server.build}`);

    server.deploy();
    await page.goto(`${server.origin}${CONSOLE_BASE}/login`);
    await expect(page.locator('meta[name="e2e-build"]')).toHaveAttribute('content', 'next');
    await waitForReactMount(page);

    // The new worker installs, takes over and deletes the old build's cache.
    await page.waitForFunction(
      async ({ prefix, build }) => {
        const keys = (await caches.keys()).filter((key) => key.startsWith(prefix));
        return keys.length === 1 && keys[0].endsWith(`::${build}-next`);
      },
      { prefix: CACHE_PREFIX, build: server.build },
      { timeout: 30_000, polling: 250 },
    );
  });
});
