import { test, expect, type Browser, type Page } from '@playwright/test';
import { CONSOLE_BASE } from './helpers';

/**
 * objectstack#39928 — on a warm start the FIRST painted frame is the console's
 * shell skeleton, and React's first frame (`ConsoleBootShell`) draws the same
 * boxes, so React taking over moves nothing.
 *
 * The first frame is drawn by an inline script in `apps/console/index.html`
 * before any bundle arrives. Nothing here hard-codes a number: each case reads
 * the boxes React draws and requires the static frame's boxes to equal them.
 *
 *   - STATIC: the production document with every script chunk blocked, so what
 *     is on screen is the document's own frame and nothing React could draw.
 *   - REACT: the same URL with the bundle loaded and a signed-in session
 *     answered (`get-session`), every read after it left unanswered, so the
 *     boot holds in `ConsoleBootShell` (the frame `RoutedBootFallback` draws
 *     on an app route once the session is known).
 *
 * Compared: the sidebar panel (from 768 px up), the top bar, and the route
 * slot. The slot's inner bars change with the skeleton components
 * (`skeletons/`), so a change there fails here first, which is the point.
 *
 * jsdom has no layout, so this lives in Playwright; the route-table half
 * (which slot kind each URL draws) is pinned in
 * `packages/app-shell/src/console/__tests__/bootFrame-39928.test.tsx`.
 */

type Box = [number, number, number, number];
interface Boxes {
  side: Box | null;
  bar: Box | null;
  slot: Box | null;
}

const VIEWPORTS = [
  { name: 'wide 1440', width: 1440, height: 900 },
  { name: 'narrow 1024', width: 1024, height: 768 },
  { name: 'phone 390', width: 390, height: 844 },
] as const;

const ROUTES = [
  { name: 'object list', path: '/apps/crm/account' },
  { name: 'record', path: '/apps/crm/account/record/rec_1' },
  { name: 'dashboard', path: '/apps/crm/dashboard/sales' },
  { name: 'page', path: '/apps/crm/page/welcome' },
] as const;

const NOW = new Date().toISOString();
const SESSION = {
  user: { id: 'u_boot', name: 'Boot Probe', email: 'boot@example.test', emailVerified: true, image: null, createdAt: NOW, updatedAt: NOW, role: 'user' },
  session: { id: 's_boot', userId: 'u_boot', token: 'boot', expiresAt: new Date(Date.now() + 864e5).toISOString(), createdAt: NOW, updatedAt: NOW, activeOrganizationId: null },
};

/**
 * The document as the framework CLI serves it: with `<base href>` for the
 * mount. `vite preview` serves it without one, so the router's basename is `/`
 * and `/console/apps/...` is not an app route to React (it draws the splash,
 * never `ConsoleBootShell`), while the static frame reads the URL and draws the
 * shell: the two would be compared on different routes. The same reason
 * `console-service-worker.spec.ts` gives for serving the build itself.
 */
async function servedWithBaseHref(page: Page) {
  await page.route(
    (url) => url.pathname.startsWith(`${CONSOLE_BASE}/apps/`),
    async (route) => {
      if (route.request().resourceType() !== 'document') return route.fallback();
      const response = await route.fetch();
      const html = (await response.text()).replace('<head>', `<head>\n    <base href="${CONSOLE_BASE}/">`);
      return route.fulfill({ status: response.status(), contentType: 'text/html; charset=utf-8', body: html });
    },
  );
}

async function staticBoxes(page: Page, path: string): Promise<Boxes> {
  await servedWithBaseHref(page);
  await page.route('**/*.js', (route) => route.abort());
  await page.goto(`${CONSOLE_BASE}${path}`);
  await page.waitForSelector('#boot-splash[data-frame="warm"]');
  return page.evaluate(() => {
    const frame = document.getElementById('boot-splash')!;
    const box = (el: Element | null): Box | null => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 ? [r.x, r.y, r.width, r.height] : null;
    };
    return { side: box(frame.querySelector('.bs-side')), bar: box(frame.querySelector('.bs-bar')), slot: box(frame.querySelector('.bs-main')) };
  });
}

async function reactBoxes(page: Page, path: string): Promise<Boxes> {
  await servedWithBaseHref(page);
  await page.route('**/api/**', (route) => {
    const url = route.request().url();
    if (url.includes('/auth/get-session')) return route.fulfill({ json: SESSION });
    // The pre-render reads: answered "not served", which the boot tolerates.
    if (/\/(runtime\/config|discovery|auth\/me\/localization)\b/.test(url)) {
      return route.fulfill({ status: 404, json: {} });
    }
    // Everything after the session stays unanswered: the boot holds in its frame.
    return undefined;
  });
  await page.goto(`${CONSOLE_BASE}${path}`);
  await page.waitForSelector('[data-boot-shell] [data-testid="route-metadata-skeleton"]');
  return page.evaluate(() => {
    const shell = document.querySelector('[data-boot-shell]')!;
    const box = (el: Element | null): Box | null => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.x >= 0 ? [r.x, r.y, r.width, r.height] : null;
    };
    // The panel is the fixed container around shadcn's `data-sidebar="sidebar"`.
    const inner = shell.querySelector('[data-sidebar="sidebar"]');
    return {
      side: box(inner?.parentElement ?? null),
      bar: box(shell.querySelector('header')),
      slot: box(shell.querySelector('[data-testid="route-metadata-skeleton"]')),
    };
  });
}

async function measure(browser: Browser, viewport: { width: number; height: number }, path: string, read: typeof staticBoxes) {
  const context = await browser.newContext({ viewport });
  try {
    return await read(await context.newPage(), path);
  } finally {
    await context.close();
  }
}

function expectSameBox(actual: Box | null, expected: Box | null, what: string) {
  if (expected === null) {
    expect(actual, `${what}: React draws none, the static frame drew ${JSON.stringify(actual)}`).toBeNull();
    return;
  }
  expect(actual, `${what}: React draws ${JSON.stringify(expected)}, the static frame none`).not.toBeNull();
  actual!.forEach((value, i) => expect(Math.abs(value - expected[i]), `${what}[${i}]: static ${JSON.stringify(actual)} vs React ${JSON.stringify(expected)}`).toBeLessThanOrEqual(1));
}

test.describe('Console warm boot frame: static boxes equal React first frame (objectstack#39928)', () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== 'chromium', 'one engine is enough for a box comparison; the cases are many');
  });

  for (const viewport of VIEWPORTS) {
    for (const route of ROUTES) {
      test(`${viewport.name}: ${route.name}`, async ({ browser }) => {
        const react = await measure(browser, viewport, route.path, reactBoxes);
        const drawn = await measure(browser, viewport, route.path, staticBoxes);
        // The comparison is only worth something when React draws a slot.
        expect(react.slot, 'React drew no route slot').not.toBeNull();
        expectSameBox(drawn.side, react.side, 'sidebar');
        expectSameBox(drawn.bar, react.bar, 'top bar');
        expectSameBox(drawn.slot, react.slot, 'route slot');
      });
    }
  }
});
