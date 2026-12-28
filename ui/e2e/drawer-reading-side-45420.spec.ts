import { test, expect, type Browser, type Page } from '@playwright/test';
import { compile } from 'tailwindcss';
import { build, type Plugin, type Rollup } from 'vite';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { uiRoot } from '../scripts/ui-root.mjs';

/**
 * objectstack#45420, on REAL drawers in Chromium: a drawer opens from the end
 * of the page and the phone menu from its start, so in Arabic they stand on the
 * left and on the right, and the slide and the resize edge go with them. Which
 * edge a drawer stands at is a layout fact, and happy-dom lays nothing out.
 *
 * REAL: `NavigationOverlay`, `Sidebar`, the `sheet` renderer and `I18nProvider`
 * from source, bundled by Vite, and Tailwind compiled for the classes on the
 * page. The bundling follows `e2e/gantt-reading-direction-44633.spec.ts`.
 */

const REPO_ROOT = uiRoot();
const source = (rel: string) => path.join(REPO_ROOT, rel);

const THEME_CSS = source('packages/components/src/index.css');
const COMPONENTS = source('packages/components/src/index.ts');
const REACT = source('packages/react/src/index.ts');
const I18N = source('packages/i18n/src/index.ts');

const ENTRY = '\0drawer-reading-side:entry';

function workspaceSources(): Plugin {
  return {
    name: 'drawer-reading-side-workspace-src',
    enforce: 'pre',
    async resolveId(id, importer) {
      const m = /^@object-ui\/([a-z0-9-]+)(?:\/(.+))?$/.exec(id);
      if (!m) return null;
      const [, pkg, sub] = m;
      const target =
        pkg === 'types' && sub === 'zod'
          ? source('packages/types/src/zod/index.zod.ts')
          : source(`packages/${pkg}/src${sub ? `/${sub}` : ''}`);
      const resolved = await this.resolve(target, importer, { skipSelf: true });
      if (!resolved) throw new Error(`${id} did not resolve to a source file under ${target}`);
      return resolved;
    },
  };
}

function entry(): Plugin {
  const code = `
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from ${JSON.stringify(I18N)};
import { NavigationOverlay, Sidebar, SidebarContent, SidebarProvider, useSidebar } from ${JSON.stringify(COMPONENTS)};
import { SchemaRenderer } from ${JSON.stringify(REACT)};

const h = React.createElement;
const [language, face] = location.hash.slice(1).split('/');

function OpenMenu() {
  const { isMobile, setOpenMobile } = useSidebar();
  React.useEffect(() => { if (isMobile) setOpenMobile(true); }, [isMobile, setOpenMobile]);
  return null;
}

const sheet = (side) => h(SchemaRenderer, { schema: { type: 'sheet', title: 'Sheet', defaultOpen: true, content: [], ...(side && { side }) } });
const FACES = {
  record: () => h(NavigationOverlay, {
    isOpen: true, isOverlay: true, storageKey: 'drawer-width:lead', selectedRecord: { id: 'r1' }, mode: 'drawer', width: '480px', title: 'Lead',
    close: () => {}, setIsOpen: () => {}, mainContent: h('p', null, 'List'),
  }, () => h('p', null, 'Record')),
  menu: () => h(SidebarProvider, null, h(OpenMenu), h(Sidebar, null, h(SidebarContent, null, 'Menu'))),
  sheet: () => sheet(),
  'sheet left': () => sheet('left'),
  'sheet right': () => sheet('right'),
};

createRoot(document.getElementById('root')).render(
  h(I18nProvider, {
    config: { defaultLanguage: language, detectBrowserLanguage: false },
    persistLanguage: false,
  }, h(FACES[decodeURIComponent(face)])),
);
`;
  return {
    name: 'drawer-reading-side-entry',
    resolveId: (id) => (id === 'drawer-reading-side:entry' ? ENTRY : null),
    load: (id) => (id === ENTRY ? code : null),
  };
}

async function bundlePage(): Promise<string> {
  const result = await build({
    configFile: false,
    root: REPO_ROOT,
    cacheDir: path.join(os.tmpdir(), 'objectui-drawer-reading-side'),
    logLevel: 'error',
    mode: 'production',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [workspaceSources(), entry()],
    build: {
      write: false,
      minify: false,
      target: 'es2022',
      modulePreload: false,
      reportCompressedSize: false,
      rollupOptions: {
        input: 'drawer-reading-side:entry',
        output: { format: 'es', codeSplitting: false },
      },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rollup.RollupOutput[];
  const chunks = outputs.flatMap((o) => o.output).filter((o): o is Rollup.OutputChunk => o.type === 'chunk');
  if (chunks.length !== 1) throw new Error(`expected one bundled chunk, got ${chunks.length}`);
  return chunks[0].code;
}

async function tailwindFor(candidates: string[]): Promise<string> {
  const requireFromComponents = createRequire(source('packages/components/package.json'));
  const twEntry = requireFromComponents.resolve('tailwindcss/index.css');
  const compiler = await compile(readFileSync(THEME_CSS, 'utf8'), {
    base: path.dirname(THEME_CSS),
    loadStylesheet: async (id: string, base: string) => {
      const file = id === 'tailwindcss' ? twEntry : path.resolve(base, id);
      return { path: file, base: path.dirname(file), content: readFileSync(file, 'utf8') };
    },
    loadModule: async (id: string) => {
      const file = requireFromComponents.resolve(id);
      const mod = await import(pathToFileURL(file).href);
      return { path: file, base: path.dirname(file), module: mod.default ?? mod };
    },
  });
  return compiler.build(candidates);
}

let bundle = '';
const compiled = new Set<string>();

/** Compile the stylesheet for every class now on the page. */
async function style(page: Page): Promise<void> {
  for (let round = 0; ; round++) {
    const candidates: string[] = await page.evaluate(() => [
      ...new Set(
        [...document.querySelectorAll('[class]')].flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/)).filter(Boolean),
      ),
    ]);
    if (round > 0 && candidates.every((cls) => compiled.has(cls))) break;
    if (round === 5) throw new Error('the page kept adding classes; the stylesheet never caught up');
    candidates.forEach((cls) => compiled.add(cls));
    const css = await tailwindFor([...compiled]);
    await page.evaluate((text) => {
      let sheet = document.getElementById('tailwind');
      if (!sheet) {
        sheet = document.createElement('style');
        sheet.id = 'tailwind';
        document.head.appendChild(sheet);
      }
      sheet.textContent = text;
    }, css);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
}

type Language = 'en' | 'ar';
type Face = 'record' | 'menu' | 'sheet' | 'sheet left' | 'sheet right';

async function open(browser: Browser, language: Language, face: Face): Promise<Page> {
  const viewport = face === 'menu' ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.route('http://localhost/drawer-reading-side', (route) =>
    route.fulfill({
      contentType: 'text/html',
      // The slide ends at once; where it starts from is still in the computed style.
      body: '<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>html,body{margin:0} *,*::before,*::after{animation-duration:0s!important;transition:none!important}</style></head><body><div id="root"></div></body></html>',
    }),
  );
  await page.goto(`http://localhost/drawer-reading-side#${language}/${face}`);
  await page.addScriptTag({ content: bundle, type: 'module' });
  await page.getByRole('dialog').waitFor({ state: 'attached', timeout: 30_000 });
  await style(page);
  return page;
}

/** The edge the drawer stands at, and the side its slide comes from. */
async function sideOf(browser: Browser, language: Language, face: Face) {
  const page = await open(browser, language, face);
  const seen = await page.getByRole('dialog').evaluate((drawer) => {
    const box = drawer.getBoundingClientRect();
    const near = (gap: number) => Math.abs(gap) <= 8;
    return {
      at: near(box.left) ? 'left' : near(window.innerWidth - box.right) ? 'right' : `neither (${box.left} to ${box.right})`,
      slidesFrom: { '100%': 'right', '-100%': 'left' }[getComputedStyle(drawer).getPropertyValue('--tw-enter-translate-x').trim()],
    };
  });
  await page.context().close();
  return seen;
}

const LEFT = { at: 'left', slidesFrom: 'left' };
const RIGHT = { at: 'right', slidesFrom: 'right' };

test.describe('drawers and the phone menu open from the reader’s side (objectstack#45420)', () => {
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    bundle = await bundlePage();
  });

  for (const [face, inEnglish, inArabic] of [
    ['record', RIGHT, LEFT],
    ['menu', LEFT, RIGHT],
    ['sheet', RIGHT, LEFT],
    // A side the author wrote stays the side they asked for (objectstack#45247).
    ['sheet left', LEFT, LEFT],
    ['sheet right', RIGHT, RIGHT],
  ] as const) {
    test(`${face}: from the ${inEnglish.at} in English, from the ${inArabic.at} in Arabic`, async ({ browser }) => {
      expect(await sideOf(browser, 'en', face)).toEqual(inEnglish);
      expect(await sideOf(browser, 'ar', face)).toEqual(inArabic);
    });
  }

  for (const [language, inward] of [['en', -1], ['ar', 1]] as const) {
    test(`${language}: the record drawer widens when its edge is dragged into the page`, async ({ browser }) => {
      const page = await open(browser, language, 'record');
      const drawer = page.getByRole('dialog');
      const edge = (await page.getByRole('separator').boundingBox())!;
      const before = (await drawer.boundingBox())!;
      const x = edge.x + edge.width / 2;
      // The handle lies on the drawer's edge toward the page.
      expect(Math.abs(x - (inward === 1 ? before.x + before.width : before.x))).toBeLessThanOrEqual(4);
      await page.mouse.move(x, 400);
      await page.mouse.down();
      await page.mouse.move(x + inward * 100, 400, { steps: 4 });
      await page.mouse.up();
      const after = (await drawer.boundingBox())!;
      expect(Math.abs(after.width - before.width - 100)).toBeLessThanOrEqual(4);
      await page.context().close();
    });
  }
});
