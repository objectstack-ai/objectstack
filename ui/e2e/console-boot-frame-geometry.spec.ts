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
 *     answered (`get-session`), discovery and every read after it left
 *     unanswered, so the boot holds in `ConsoleBootShell` (the frame
 *     `RoutedBootFallback` draws on an app route once the session is known).
 *
 * Compared: the sidebar panel (from 768 px up), the top bar, the route slot,
 * and every grey bar inside the frame (the static `.bs-k` blocks against the
 * `Skeleton` primitive's `animate-pulse` blocks), in reading order. The bars
 * change with the skeleton components (`skeletons/`), so a change there fails
 * here first, which is the point.
 *
 * The app root, `/` and `/home` name no entry: from 768 px up both frames draw
 * the kind the last landing drew (`lastLandingKind`), so those cases keep one.
 *
 * The COLD frame is compared too, in the state that writes text: the waking
 * line a boot still at step 0 draws after 5 s (objectstack#42717). There one
 * page is read on both sides of React taking over, because that is what the
 * line must survive.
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
  /** Every grey bar on screen, in reading order (top, then left). */
  bars: Box[];
}

const VIEWPORTS = [
  { name: 'wide 1440', width: 1440, height: 900 },
  { name: 'narrow 1024', width: 1024, height: 768 },
  { name: 'phone 390', width: 390, height: 844 },
] as const;

/** The `localStorage` key `lastLandingKind` keeps the last landing's kind under. */
const LAST_LANDING_KIND_KEY = 'os:console:last-landing-kind';

const ROUTES: ReadonlyArray<{ name: string; path: string; kept?: string; desktopOnly?: boolean }> = [
  { name: 'object list', path: '/apps/crm/account' },
  { name: 'record', path: '/apps/crm/account/record/rec_1' },
  { name: 'dashboard', path: '/apps/crm/dashboard/sales' },
  { name: 'page', path: '/apps/crm/page/welcome' },
  { name: 'workbench home', path: '/apps/com.objectstack.workbench/component/workbench/home' },
  { name: 'app root, nothing kept', path: '/apps/crm' },
  { name: 'app root, page kept', path: '/apps/crm', kept: 'page' },
  { name: 'app root, workbench home kept', path: '/apps/crm', kept: 'workbench-home' },
  // A phone's `/home` keeps the cold frame (its root is its menu).
  { name: '/home, dashboard kept', path: '/home', kept: 'dashboard', desktopOnly: true },
  { name: '/, grid kept', path: '/', kept: 'grid', desktopOnly: true },
];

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
    (url) => url.pathname === `${CONSOLE_BASE}/` || url.pathname === `${CONSOLE_BASE}/home` || url.pathname.startsWith(`${CONSOLE_BASE}/apps/`),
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
    const bars = Array.from(frame.querySelectorAll('.bs-k'))
      .map(box)
      .filter((b): b is Box => b !== null && b[0] + b[2] > 0 && b[0] < window.innerWidth)
      .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    return { side: box(frame.querySelector('.bs-side')), bar: box(frame.querySelector('.bs-bar')), slot: box(frame.querySelector('.bs-main')), bars };
  });
}

async function reactBoxes(page: Page, path: string): Promise<Boxes> {
  await servedWithBaseHref(page);
  await page.route('**/api/**', (route) => {
    const url = route.request().url();
    if (url.includes('/auth/get-session')) return route.fulfill({ json: SESSION });
    // Two pre-render reads, answered "not served", which the boot tolerates.
    if (/\/(runtime\/config|auth\/me\/localization)\b/.test(url)) {
      return route.fulfill({ status: 404, json: {} });
    }
    // Everything else stays unanswered: the boot holds in its frame. Discovery
    // too: no answer is what a waking environment gives, and the frame waits for
    // it, while a 4xx there is a refusal, which draws the error block
    // (objectstack#42717).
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
    const bars = Array.from(shell.querySelectorAll('.animate-pulse'))
      .map(box)
      .filter((b): b is Box => b !== null && b[0] + b[2] > 0 && b[0] < window.innerWidth)
      .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    return {
      side: box(inner?.parentElement ?? null),
      bar: box(shell.querySelector('header')),
      slot: box(shell.querySelector('[data-testid="route-metadata-skeleton"]')),
      bars,
    };
  });
}

async function measure(
  browser: Browser,
  viewport: { width: number; height: number },
  path: string,
  kept: string | undefined,
  read: typeof staticBoxes,
) {
  const context = await browser.newContext({ viewport });
  if (kept) {
    await context.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [LAST_LANDING_KIND_KEY, kept] as const);
  }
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
      if (route.desktopOnly && viewport.width < 768) continue;
      test(`${viewport.name}: ${route.name}`, async ({ browser }) => {
        const react = await measure(browser, viewport, route.path, route.kept, reactBoxes);
        const drawn = await measure(browser, viewport, route.path, route.kept, staticBoxes);
        // The comparison is only worth something when React draws a slot.
        expect(react.slot, 'React drew no route slot').not.toBeNull();
        expectSameBox(drawn.side, react.side, 'sidebar');
        expectSameBox(drawn.bar, react.bar, 'top bar');
        expectSameBox(drawn.slot, react.slot, 'route slot');
        expect(react.bars.length, 'React drew no grey bar').toBeGreaterThan(0);
        expect(drawn.bars.length, `grey bars: static ${drawn.bars.length} vs React ${react.bars.length}`).toBe(react.bars.length);
        react.bars.forEach((expected, i) => expectSameBox(drawn.bars[i], expected, `grey bar ${i}`));
      });
    }
  }
});

/** What a cold frame draws: its mark, its bar, and the waking line with how it is written. */
interface ColdFrame {
  mark: Box;
  bar: Box;
  line: Box;
  text: string;
  type: { color: string; fontFamily: string; fontSize: string; fontWeight: string; lineHeight: string; letterSpacing: string };
  /** `performance.now()` since the frame's first paint. */
  age: number;
}

const COLD = { mark: '#boot-splash .bs-mark', bar: '#boot-splash .bs-progress', line: '#boot-splash .bs-waking p' };
const REACT_COLD = { mark: '[data-boot-mark]', bar: '[data-boot-progress]', line: '[data-boot-waking]' };

async function coldFrame(page: Page, at: typeof COLD): Promise<ColdFrame> {
  // The line fades in over 300 ms; its box and colour do not move meanwhile.
  await page.waitForFunction((line) => (document.querySelector(line)?.textContent ?? '') !== '', at.line);
  return page.evaluate((selectors) => {
    const box = (selector: string): [number, number, number, number] => {
      const r = document.querySelector(selector)!.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height];
    };
    const line = document.querySelector(selectors.line)!;
    const { color, fontFamily, fontSize, fontWeight, lineHeight, letterSpacing } = getComputedStyle(line);
    const slot = (globalThis as unknown as Record<symbol, { shownAt: number }>)[Symbol.for('objectui.bootProgress')];
    return {
      mark: box(selectors.mark),
      bar: box(selectors.bar),
      line: box(selectors.line),
      text: line.textContent ?? '',
      // The quotes around a family name differ between the two stylesheets, not the font.
      type: { color, fontFamily: fontFamily.replace(/["']/g, ''), fontSize, fontWeight, lineHeight, letterSpacing },
      age: performance.now() - slot.shownAt,
    };
  }, at);
}

test.describe('Console cold boot frame: the waking line survives React taking over (objectstack#42717)', () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== 'chromium', 'one engine is enough for a box comparison');
  });

  const CASES = [
    { viewport: VIEWPORTS[0], lang: 'en', theme: 'light', text: 'Waking up your environment — the first open can take about half a minute…' },
    { viewport: VIEWPORTS[0], lang: 'zh-Hans', theme: 'dark', text: '环境正在唤醒，首次打开可能需要半分钟…' },
    { viewport: VIEWPORTS[2], lang: 'en', theme: 'dark', text: 'Waking up your environment — the first open can take about half a minute…' },
    { viewport: VIEWPORTS[2], lang: 'zh-Hans', theme: 'light', text: '环境正在唤醒，首次打开可能需要半分钟…' },
  ] as const;

  for (const { viewport, lang, theme, text } of CASES) {
    test(`${viewport.name}: ${lang}, ${theme}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport });
      await context.addInitScript(([bootLang, bootTheme]) => {
        window.localStorage.setItem('os:boot:lang', bootLang);
        window.localStorage.setItem('objectui-locale', bootLang);
        window.localStorage.setItem('object-ui-theme', bootTheme);
      }, [lang, theme] as const);
      try {
        const page = await context.newPage();
        await servedWithBaseHref(page);
        // A sleeping environment: nothing answers, the session read included,
        // and React mounts only once that one has.
        let wakeSession!: () => void;
        const sessionAwake = new Promise<void>((resolve) => {
          wakeSession = resolve;
        });
        await page.route('**/api/**', async (route) => {
          const url = route.request().url();
          if (/\/(runtime\/config|auth\/me\/localization)\b/.test(url)) return route.fulfill({ status: 404, json: {} });
          if (!url.includes('/auth/get-session')) return undefined;
          await sessionAwake;
          return route.fulfill({ json: SESSION });
        });
        await page.goto(`${CONSOLE_BASE}/home`);
        await page.waitForSelector(COLD.bar);
        const before = await page.locator(COLD.mark).boundingBox();
        expect(await page.locator(COLD.line).textContent(), 'text on a frame that has just been drawn').toBe('');

        const drawn = await coldFrame(page, COLD);
        expect(drawn.text).toBe(text);
        expect(drawn.age, 'the line came before 5 s').toBeGreaterThanOrEqual(4_999);
        expect(drawn.mark, 'the line moved the mark').toEqual([before!.x, before!.y, before!.width, before!.height]);
        expect(drawn.line[1] - (drawn.bar[1] + drawn.bar[3]), 'the gap under the bar').toBe(16);
        expect(drawn.line[0]).toBeGreaterThanOrEqual(0);
        expect(drawn.line[0] + drawn.line[2]).toBeLessThanOrEqual(viewport.width);

        wakeSession();
        await page.waitForSelector(REACT_COLD.mark);
        await expect(page.locator('#boot-splash')).toHaveCount(0);
        const react = await coldFrame(page, REACT_COLD);
        expect(react.text).toBe(drawn.text);
        expect(react.type).toEqual(drawn.type);
        expectSameBox(drawn.mark, react.mark, 'mark');
        expectSameBox(drawn.bar, react.bar, 'progress bar');
        expectSameBox(drawn.line, react.line, 'waking line');
      } finally {
        await context.close();
      }
    });
  }
});
