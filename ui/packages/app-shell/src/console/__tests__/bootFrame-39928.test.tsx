// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39928 — the static boot frame in `apps/console/index.html`.
 *
 * The frame is drawn by an inline classic script (`drawBootFrame`) because it
 * has to paint before the bundle loads, so it cannot import the route table it
 * mirrors. These tests run THAT script, extracted from the file that ships,
 * and hold it to the modules it copies:
 *
 * - the warm frame's slot kind equals `skeletonKindForPath` on every route row
 *   of `ROUTE_SKELETON_KINDS` (and the script's table names the same rows);
 * - the frame picks cold or warm, the sidebar state, and the app root's
 *   (and `/`'s and `/home`'s) kept landing kind, the way React's first frame
 *   will (`ConsoleBootShell`, `startingSidebarOpen`, `lastLandingKind`);
 * - each slot kind draws as many grey bars as `RouteMetadataSkeleton` does;
 * - the cold frame draws the cached deployment logo, else the ObjectOS mark,
 *   and its progress bar reads the slot `LoadingScreen` reads;
 * - no database glyph is left in the document or in `LoadingScreen`.
 *
 * Geometry is not visible here (happy-dom has no layout): the static frame's
 * sidebar, top bar and slot boxes are held equal to React's in Chromium by
 * `e2e/console-boot-frame-geometry.spec.ts`.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { en } from '@object-ui/i18n';
import { zh } from '@object-ui/i18n/locales';
import { ROUTE_SKELETON_KINDS, skeletonKindForPath, type SkeletonKind } from '../skeletonKindForPath';
import { LAST_LANDING_KIND_KEY } from '../lastLandingKind';
import { RouteMetadataSkeleton } from '../ConsoleBootShell';
import { ObjectOsMark } from '../../chrome/ObjectOsMark';
import { BOOT_PROGRESS_SLOT, BOOT_STEP, BOOT_WAKING_LINE_MS, bootProgressSlot, markBootProgress } from '../../chrome/LoadingScreen';

// Seeded from this file (happy-dom's `URL` is not node's, so no `new URL(rel, import.meta.url)`).
const HERE = dirname(fileURLToPath(import.meta.url));
const INDEX_HTML = readFileSync(resolve(HERE, '../../../../../apps/console/index.html'), 'utf8');
const LOADING_SCREEN = readFileSync(resolve(HERE, '../../chrome/LoadingScreen.tsx'), 'utf8');
const APP_TSX = readFileSync(resolve(HERE, '../../../../../apps/console/src/App.tsx'), 'utf8');

/** Every inline script body, comments stripped first (prose describes script tags). */
function scriptBodies(html: string): string[] {
  return [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '');
}

function scriptNamed(name: string): string {
  const found = scriptBodies(INDEX_HTML).filter((body) => body.includes(name));
  if (found.length !== 1) throw new Error(`expected exactly 1 inline \`${name}\` script in index.html, found ${found.length}`);
  return found[0];
}

const DRAW = scriptNamed('(function drawBootFrame()');

function setWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(max-width: 767px)' ? width < 768 : false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
}

/**
 * Run the shipped frame script at `url`. `base` is the mount the framework CLI
 * writes into the document's base element (`/_console/`); none is a console
 * served at the origin's root, as `vite` serves it.
 */
function drawAt(url: string, width = 1440, base?: string): HTMLElement {
  const parsed = new URL(url, 'http://console.test');
  vi.stubGlobal('location', { pathname: parsed.pathname, search: parsed.search, origin: parsed.origin });
  setWidth(width);
  document.head.querySelectorAll('base').forEach((node) => node.remove());
  if (base) {
    const tag = document.createElement('base');
    tag.setAttribute('href', base);
    document.head.appendChild(tag);
  }
  document.body.innerHTML = '<div id="boot-splash" aria-hidden="true"></div><div id="root"></div>';
  new Function(DRAW)();
  return document.getElementById('boot-splash')!;
}

/** A concrete path a route row matches: params filled, a splat both empty and deep. */
function samplesOf(route: string): string[] {
  if (route === '/') return [''];
  if (route === '*') return ['account/record/acc_1/unknown/deeper'];
  const filled = route
    .split('/')
    .map((part, i) => (part.startsWith(':') ? `x${i}_value` : part))
    .join('/');
  // The second spelling capitalises the first letter: react-router matches static segments case-insensitively.
  if (!filled.endsWith('/*')) return [filled, filled.replace(/^[a-z]/, (c) => c.toUpperCase())];
  const base = filled.slice(0, -2);
  return [base, `${base}/one`, `${base}/one/two`];
}

beforeEach(() => {
  localStorage.clear();
  delete (globalThis as Record<symbol, unknown>)[BOOT_PROGRESS_SLOT];
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('objectui.earlySessionCheck')];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.head.querySelectorAll('base').forEach((node) => node.remove());
  document.body.innerHTML = '';
  localStorage.clear();
  delete (globalThis as Record<symbol, unknown>)[BOOT_PROGRESS_SLOT];
});

describe('the static frame draws the slot kind skeletonKindForPath draws (objectstack#39928)', () => {
  it("the script's route table names exactly ROUTE_SKELETON_KINDS, row for row", () => {
    const rows = [...DRAW.matchAll(/\['([^']+)', '(grid|detail|page|dashboard|home|workbench-home)'\]/g)].map((m) => ({ path: m[1], kind: m[2] }));
    expect(rows).toEqual(ROUTE_SKELETON_KINDS.map(({ path, kind }) => ({ path, kind })));
  });

  it.each(ROUTE_SKELETON_KINDS.flatMap(({ path }) => samplesOf(path).map((sample) => [path, sample] as const)))(
    'row %s: /apps/crm/%s',
    (_row, sample) => {
      const frame = drawAt(`/console/apps/crm/${sample}`);
      expect(frame.getAttribute('data-frame')).toBe('warm');
      expect(frame.getAttribute('data-kind')).toBe(skeletonKindForPath(sample));
    },
  );

  it.each([
    ['account', '?form=new'],
    ['account', '?formObject=task&form=new'],
    ['', '?form=new'],
    ['page/welcome', '?form=new'],
    ['dashboard/pipeline', '?form=new'],
    ['account', '?recordId=acc_1'],
  ])('the record-form query: %s%s', (sub, search) => {
    const frame = drawAt(`/apps/crm/${sub}${search}`);
    expect(frame.getAttribute('data-kind')).toBe(skeletonKindForPath(sub, search));
  });

  it('draws the app root as `home` (the grid shape) when no landing kind is kept, or one this console never writes', () => {
    expect(drawAt('/apps/crm').getAttribute('data-kind')).toBe('home');
    // The grid skeleton's table: one header row.
    expect(document.querySelectorAll('#boot-splash .bs-thead')).toHaveLength(1);
    localStorage.setItem(LAST_LANDING_KIND_KEY, 'crm');
    expect(drawAt('/apps/crm').getAttribute('data-kind')).toBe('home');
    localStorage.setItem(LAST_LANDING_KIND_KEY, 'home');
    expect(drawAt('/apps/crm').getAttribute('data-kind')).toBe('home');
  });

  it.each(['grid', 'detail', 'page', 'dashboard', 'workbench-home'] as const)(
    'draws the app root as the kept landing kind %s from 768 px up, and `home` on a phone, whose root is its menu',
    (kept) => {
      localStorage.setItem(LAST_LANDING_KIND_KEY, kept);
      expect(drawAt('/apps/crm', 1440).getAttribute('data-kind')).toBe(kept);
      expect(drawAt('/apps/crm/', 768).getAttribute('data-kind')).toBe(kept);
      expect(drawAt('/apps/crm', 390).getAttribute('data-kind')).toBe('home');
      // Only the root: a route the URL names keeps its own kind.
      expect(drawAt('/apps/crm/account', 1440).getAttribute('data-kind')).toBe('grid');
    },
  );
});

describe('`/` and `/home` land in an app root, and draw its kept landing kind (objectstack#39928)', () => {
  it.each([
    ['/', undefined],
    ['/home', undefined],
    ['/home/', undefined],
    ['/_console', '/_console/'],
    ['/_console/', '/_console/'],
    ['/_console/home', '/_console/'],
  ] as const)('%s (base %s): the warm frame in the kept kind from 768 px up', (path, base) => {
    localStorage.setItem(LAST_LANDING_KIND_KEY, 'workbench-home');
    const frame = drawAt(path, 1440, base);
    expect(frame.getAttribute('data-frame')).toBe('warm');
    expect(frame.getAttribute('data-kind')).toBe('workbench-home');
    expect(frame.getAttribute('data-layout')).toBe('open');
    expect(drawAt(path, 1024, base).getAttribute('data-frame')).toBe('warm');
  });

  it.each([
    ['/_console/home', undefined, 'no base: the router reads `/_console/home`, not `/home`'],
    ['/_console2/home', '/_console/', 'outside the mount'],
    ['/homes', undefined, 'another route'],
    ['/docs/manual', undefined, 'another route'],
    ['/login', undefined, 'another route'],
  ] as const)('%s (base %s): the cold frame, %s', (path, base, _why) => {
    localStorage.setItem(LAST_LANDING_KIND_KEY, 'grid');
    expect(drawAt(path, 1440, base).getAttribute('data-frame')).toBe('cold');
  });

  it('stays cold with no landing kept, and on a phone', () => {
    expect(drawAt('/home', 1440).getAttribute('data-frame')).toBe('cold');
    localStorage.setItem(LAST_LANDING_KIND_KEY, 'page');
    expect(drawAt('/home', 390).getAttribute('data-frame')).toBe('cold');
  });
});

describe('each slot kind draws the grey bars RouteMetadataSkeleton draws (objectstack#39928)', () => {
  // Counts only: happy-dom has no layout. The boxes are compared in Chromium
  // by `e2e/console-boot-frame-geometry.spec.ts`.
  const SLOT_PATHS: Record<Exclude<SkeletonKind, 'home'>, string> = {
    grid: '/apps/crm/account',
    detail: '/apps/crm/account/record/acc_1',
    page: '/apps/crm/page/welcome',
    dashboard: '/apps/crm/dashboard/pipeline',
    'workbench-home': '/apps/crm/component/workbench/home',
  };
  it.each(Object.entries(SLOT_PATHS))('%s', (kind, path) => {
    const frame = drawAt(path);
    expect(frame.getAttribute('data-kind')).toBe(kind);
    const staticBars = frame.querySelectorAll('.bs-main .bs-k').length;
    const { container } = render(<RouteMetadataSkeleton kind={kind as SkeletonKind} />);
    expect(staticBars).toBe(container.querySelectorAll('.animate-pulse').length);
  });
});

describe('cold or warm, and the chrome it draws (objectstack#39928)', () => {
  it.each(['/', '/home', '/console/home', '/docs/manual', '/login', '/organizations'])('%s, no landing kept: the cold frame', (path) => {
    const frame = drawAt(path);
    expect(frame.getAttribute('data-frame')).toBe('cold');
    expect(frame.querySelector('.bs-side, .bs-bar, .bs-main')).toBeNull();
  });

  it('a wide window draws the sidebar expanded, unless the reader collapsed it there', () => {
    expect(drawAt('/apps/crm/account', 1440).getAttribute('data-layout')).toBe('open');
    expect(document.querySelector('.bs-side')).not.toBeNull();
    localStorage.setItem('os:console-sidebar:wide-open', 'false');
    expect(drawAt('/apps/crm/account', 1440).getAttribute('data-layout')).toBe('closed');
    expect(document.querySelector('.bs-side')).toBeNull();
  });

  it('a narrow window draws it collapsed, unless the reader kept it open there', () => {
    expect(drawAt('/apps/crm/account', 1024).getAttribute('data-layout')).toBe('closed');
    localStorage.setItem('os:pref:console.sidebar.keepOpen', JSON.stringify({ value: 'on', v: 1 }));
    expect(drawAt('/apps/crm/account', 1024).getAttribute('data-layout')).toBe('open');
  });

  it('a phone draws the top bar, except on a record page, which draws its own', () => {
    drawAt('/apps/crm/account', 390);
    expect(document.querySelector('.bs-bar')).not.toBeNull();
    expect(document.querySelector('.bs-side')).toBeNull();
    drawAt('/apps/crm/account/record/acc_1', 390);
    expect(document.querySelector('.bs-bar')).toBeNull();
    expect(document.getElementById('boot-splash')!.getAttribute('data-layout')).toBe('phone');
  });

  it('draws grey bars only: no text, no image, no colour of an app', () => {
    for (const path of ['/apps/crm/account', '/apps/crm/account/record/a1', '/apps/crm/dashboard/d1']) {
      const frame = drawAt(path);
      expect(frame.textContent).toBe('');
      expect(frame.querySelector('img, svg')).toBeNull();
    }
  });
});

describe('the cold frame: the mark and the progress bar (objectstack#39928)', () => {
  it('draws the ObjectOS mark when no deployment logo is cached, and nothing written', () => {
    const frame = drawAt('/home');
    const mark = frame.querySelector('.bs-mark');
    expect(mark?.tagName.toLowerCase()).toBe('svg');
    expect(frame.textContent).toBe('');
  });

  it('draws it shape for shape as LoadingScreen does, so React taking over changes no pixel', () => {
    const shapes = (svg: Element) =>
      [...svg.children].map((el) => ({
        tag: el.tagName.toLowerCase(),
        ...Object.fromEntries([...el.attributes].map((attr) => [attr.name, attr.value])),
      }));
    const drawn = drawAt('/home').querySelector('.bs-mark')!;
    const { container } = render(<ObjectOsMark variant="full" />);
    const react = container.querySelector('svg')!;
    expect(shapes(drawn)).toHaveLength(4);
    expect(shapes(drawn)).toEqual(shapes(react));
    expect(drawn.getAttribute('viewBox')).toBe(react.getAttribute('viewBox'));
    // The face's color, per theme: the frame's from its stylesheet, React's from its classes.
    expect(react.getAttribute('class')).toMatch(/(^| )text-\[#1C1C22\] dark:text-white( |$)/);
    expect(INDEX_HTML).toMatch(/\n {6}#boot-splash \.bs-mark \{[^}]*\bcolor: #1c1c22;/);
    expect(INDEX_HTML).toMatch(/:root\[data-boot-theme='dark'\] #boot-splash \.bs-mark \{\s*color: #fff;/);
  });

  it("draws the deployment's cached logo on the first frame", () => {
    localStorage.setItem('os:boot:logo-url', 'https://cdn.example.com/acme.svg');
    const mark = drawAt('/home').querySelector('.bs-mark');
    expect(mark?.tagName.toLowerCase()).toBe('img');
    expect(mark?.getAttribute('src')).toBe('https://cdn.example.com/acme.svg');
  });

  it("moves the bar on the session read and on the steps LoadingScreen marks, through LoadingScreen's own slot", async () => {
    let answer!: (value: unknown) => void;
    const body = new Promise((resolve) => {
      answer = resolve;
    });
    (globalThis as Record<symbol, unknown>)[Symbol.for('objectui.earlySessionCheck')] = { body };
    const bar = drawAt('/home').querySelector('.bs-progress')!;
    expect(bar.getAttribute('data-step')).toBe('0');

    answer(null);
    await body;
    await Promise.resolve();
    expect(bar.getAttribute('data-step')).toBe(String(BOOT_STEP.session));

    // The React side finds the slot the script created, and the bar follows it.
    expect(bootProgressSlot().step).toBe(BOOT_STEP.session);
    markBootProgress(BOOT_STEP.organizations);
    expect(bar.getAttribute('data-step')).toBe(String(BOOT_STEP.organizations));
    markBootProgress(BOOT_STEP.session);
    expect(bar.getAttribute('data-step'), 'a step never moves the bar back').toBe(String(BOOT_STEP.organizations));
    markBootProgress(BOOT_STEP.done);
    expect(bar.getAttribute('data-step')).toBe(String(BOOT_STEP.done));
  });

  it('a failed session read is still the step answered', async () => {
    const body = Promise.reject(new Error('get-session 500'));
    (globalThis as Record<symbol, unknown>)[Symbol.for('objectui.earlySessionCheck')] = { body };
    const bar = drawAt('/home').querySelector('.bs-progress')!;
    await body.catch(() => undefined);
    await Promise.resolve();
    expect(bar.getAttribute('data-step')).toBe(String(BOOT_STEP.session));
  });

  it("records when the frame first painted, the clock LoadingScreen's bar continues", async () => {
    drawAt('/home');
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    expect(typeof bootProgressSlot().shownAt).toBe('number');
  });

  it('the bar is hidden for the frame\'s first 300 ms, by the stylesheet, not by a script timer', () => {
    const css = [...INDEX_HTML.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
    const rule = css.match(/#boot-splash \.bs-progress \{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toContain('opacity: 0');
    expect(rule).toMatch(/animation: bs-reveal 0s linear 300ms forwards/);
  });
});

describe('the waking line in the static frame (objectstack#42717)', () => {
  /** Draws the cold frame with `lang` kept and lets `ms` pass from its first paint. */
  function drawAndWait(lang: string | null, ms: number) {
    vi.useFakeTimers();
    // Runs the frame callback at once: this frame's first paint is time 0 here.
    vi.stubGlobal('requestAnimationFrame', (paint: (at: number) => void) => (paint(0), 0));
    vi.spyOn(performance, 'now').mockReturnValue(0);
    if (lang !== null) localStorage.setItem('os:boot:lang', lang);
    const frame = drawAt('/home');
    vi.advanceTimersByTime(ms);
    return frame;
  }
  const shown = (frame: HTMLElement) => frame.querySelector('.bs-waking p')!.hasAttribute('data-shown');

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    ['en', en.console.wakingEnvironment],
    ['en-US', en.console.wakingEnvironment],
    ['zh', zh.console.wakingEnvironment],
    ['zh-CN', zh.console.wakingEnvironment],
    ['zh-Hans', zh.console.wakingEnvironment],
  ])("last boot in %s: the pack's own sentence at 5 s, not before", (lang, line) => {
    const frame = drawAndWait(lang, BOOT_WAKING_LINE_MS - 1);
    expect(frame.textContent).toBe('');
    vi.advanceTimersByTime(1);
    expect(frame.textContent).toBe(line);
    expect(shown(frame)).toBe(true);
    expect(bootProgressSlot().waking, 'React would draw the line late').toBe(true);
  });

  it.each([null, 'ja', 'zh-Hant', 'zh-TW'])('last boot in %s: no text, and React is still told the boot is waking', (lang) => {
    expect(drawAndWait(lang, 60_000).textContent).toBe('');
    expect(bootProgressSlot().waking).toBe(true);
  });

  it('draws none once a step has landed within 5 s', () => {
    const frame = drawAndWait('en', 4_000);
    markBootProgress(BOOT_STEP.session);
    vi.advanceTimersByTime(60_000);
    expect(frame.textContent).toBe('');
    expect(bootProgressSlot().waking).toBeUndefined();
  });

  it('says nothing to a later screen once React has replaced the frame', () => {
    const frame = drawAndWait('en', 3_000);
    frame.remove();
    vi.advanceTimersByTime(60_000);
    expect(bootProgressSlot().waking).toBeUndefined();
  });
});

describe('no database glyph on any boot or loading screen (objectstack#39928)', () => {
  // The lucide `database` icon: its top ellipse and its body path.
  const GLYPH = [/<ellipse cx="12" cy="5" rx="9" ry="3"/, /M3 5V19A9 3 0 0 0 21 19V5/];

  it('index.html draws none', () => {
    for (const glyph of GLYPH) expect(INDEX_HTML).not.toMatch(glyph);
  });

  it('LoadingScreen imports and draws none', () => {
    expect(LOADING_SCREEN).not.toMatch(/\bDatabase\b/);
  });

  it("the console's loading fallbacks draw none", () => {
    expect(APP_TSX).not.toMatch(/\bDatabase\b/);
  });
});

describe('the document leaves the mount to the server (objectstack#39928)', () => {
  it('spells no base tag, not even in a comment: the framework CLI writes its own only when none matches', () => {
    // `packages/cli/src/utils/console.ts` skips its injection when the
    // document matches this, and the router and the frame read that tag.
    expect(INDEX_HTML).not.toMatch(/<base\s/i);
  });
});
