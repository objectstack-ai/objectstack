import { test, expect, type Page } from '@playwright/test';
import { compile } from 'tailwindcss';
import { build, type Plugin, type Rollup } from 'vite';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { uiRoot } from '../scripts/ui-root.mjs';

/**
 * The line's dialog over the document's own (objectstack#46173), where only a
 * browser can tell: the second half of a double click lands on what the first
 * one uncovered, the buttons need room for their words, and the dialog keeps
 * its height from one line to the next.
 *
 * A Playwright spec because jsdom and happy-dom have no layout engine. The
 * bundling follows `e2e/line-grid-actions-in-view-46173.spec.ts`.
 *
 * REAL: `ModalForm` with its lines, the language packs and the field widgets,
 * bundled by Vite from their source files; the stylesheet is real Tailwind over
 * `packages/components/src/index.css`.
 *
 * FIXTURES: the objects and the lines are literals, and the data source records
 * what is saved. Fonts are Chromium's fallbacks.
 */

const REPO_ROOT = uiRoot();
const source = (rel: string) => path.join(REPO_ROOT, rel);

const THEME_CSS = source('packages/components/src/index.css');
// By path, never by package name: the e2e type-check program imports no workspace package.
const COMPONENTS = source('packages/components/src/index.ts');
const FIELDS = source('packages/fields/src/index.tsx');
const MODAL = source('packages/plugin-form/src/ModalForm.tsx');
const I18N = source('packages/i18n/src/index.ts');

interface Case {
  width: number;
  height?: number;
  lang?: string;
  /** The document is stored, with these lines; else it is a new one. */
  lines?: number;
}

const ENTRY = '\0line-dialog:entry';

/** `@object-ui/<pkg>` to `packages/<pkg>/src`, and a subpath into that `src/`. */
function workspaceSources(): Plugin {
  return {
    name: 'line-dialog-workspace-src',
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

/** The page: a document in its dialog, as the case named by `window.__case` has it. */
function entry(): Plugin {
  const code = `
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import ${JSON.stringify(COMPONENTS)};
import { registerAllFields } from ${JSON.stringify(FIELDS)};
import { ModalForm } from ${JSON.stringify(MODAL)};
import { I18nProvider } from ${JSON.stringify(I18N)};

registerAllFields();
const h = React.createElement;
const c = window.__case;
window.__saved = [];
// Enough of them for the line's dialog to be as tall as the window lets it be, as the document's is.
const MORE = Array.from({ length: 16 }, (_, i) => 'more_' + i);
const OBJECTS = {
  quote: { name: 'quote', label: 'Quote', fields: { title: { type: 'text', label: 'Title' } } },
  quote_line: {
    name: 'quote_line', label: 'Quote line',
    fields: {
      name: { type: 'text', label: 'Name', required: true },
      days: { type: 'number', label: 'Days' },
      room: { type: 'text', label: 'Room' },
      remarks: { type: 'textarea', label: 'Remarks' },
      ...Object.fromEntries(MORE.map((name) => [name, { type: 'text', label: name }])),
      position: { type: 'number', label: 'Position' },
      quote: { type: 'master_detail', label: 'Quote', reference: 'quote' },
    },
  },
};
const stored = Array.from({ length: c.lines ?? 0 }, (_, i) => ({ id: 'l' + i, name: 'Line ' + (i + 1), days: i, position: i, quote: 'q1' }));
const dataSource = {
  getObjectSchema: async (name) => OBJECTS[name],
  find: async (name) => ({ data: name === 'quote_line' ? stored.map((r) => ({ ...r })) : [] }),
  findOne: async () => (c.lines ? { id: 'q1', title: 'First' } : null),
  batchTransaction: async (ops) => { window.__saved.push(ops.length); return { results: ops.map((_, i) => ({ id: 'r' + i })) }; },
  onMutation: () => () => {},
};
const subforms = [{ childObject: 'quote_line', relationshipField: 'quote', title: 'Lines', columns: [{ name: 'name' }], formFields: ['name', 'days', 'room', 'remarks', ...MORE] }];
function App() {
  const [open, setOpen] = React.useState(true);
  return h(ModalForm, {
    dataSource,
    schema: { objectName: 'quote', fields: ['title'], title: 'Quote', open, onOpenChange: setOpen, subforms, ...(c.lines ? { mode: 'edit', recordId: 'q1' } : { mode: 'create' }) },
  });
}
createRoot(document.getElementById('root')).render(
  h(I18nProvider, { config: { defaultLanguage: c.lang ?? 'en', detectBrowserLanguage: false } }, h(App)),
);
`;
  return {
    name: 'line-dialog-entry',
    resolveId: (id) => (id === 'line-dialog:entry' ? ENTRY : null),
    load: (id) => (id === ENTRY ? code : null),
  };
}

/** Bundle the page once, from source, to one ES module held in memory. */
async function bundlePage(): Promise<string> {
  const result = await build({
    configFile: false,
    root: REPO_ROOT,
    // Out of the tree: this run must leave nothing behind in the checkout.
    cacheDir: path.join(os.tmpdir(), 'objectui-line-dialog'),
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
        input: 'line-dialog:entry',
        output: { format: 'es', codeSplitting: false },
      },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rollup.RollupOutput[];
  const chunks = outputs.flatMap((o) => o.output).filter((o): o is Rollup.OutputChunk => o.type === 'chunk');
  if (chunks.length !== 1) throw new Error(`expected one bundled chunk, got ${chunks.length}`);
  return chunks[0].code;
}

/** The real theme sheet, compiled for the given class candidates. */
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

/** Compile the stylesheet until the page's class set stops growing. */
async function styleUntilStable(page: Page): Promise<void> {
  const compiled = new Set<string>();
  for (let round = 0; ; round++) {
    const candidates = await page.evaluate(() => [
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

async function mount(page: Page, c: Case): Promise<void> {
  await page.setViewportSize({ width: c.width, height: c.height ?? 800 });
  await page.setContent('<!doctype html><html><head><style>html,body{margin:0}</style></head><body><div id="root"></div></body></html>');
  await page.evaluate((value) => {
    (window as unknown as { __case: Case }).__case = value;
  }, c);
  await page.addScriptTag({ content: bundle, type: 'module' });
  await page.getByTestId('line-items').waitFor({ state: 'attached', timeout: 30_000 });
  await styleUntilStable(page);
}

const line = (page: Page) => page.getByTestId('md-row-form');
const nameField = (page: Page) => line(page).locator('[data-field="name"] input');

async function open(page: Page, row: number): Promise<void> {
  await page.getByTestId(`line-items-expand-${row}`).click();
  await nameField(page).waitFor();
  await styleUntilStable(page);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
}

/** Two presses in one place, `gap` ms apart, by position: a locator would wait for what it names. */
async function pressTwice(page: Page, at: { x: number; y: number }, gap = 150): Promise<void> {
  await page.mouse.move(at.x, at.y);
  for (const clickCount of [1, 2]) {
    if (clickCount === 2) await page.waitForTimeout(gap);
    await page.mouse.down({ clickCount });
    await page.mouse.up({ clickCount });
  }
}

const centre = async (page: Page, testid: string) => {
  const box = (await page.getByTestId(testid).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** The document is as it was: still open, with its lines, nothing saved, no line open and no question asked. */
async function expectDocumentUntouched(page: Page, lines: number): Promise<void> {
  // Past the time a second press has to do its harm.
  await page.waitForTimeout(400);
  await expect(line(page)).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByTestId('md-form-submit')).toBeVisible();
  await expect(page.locator('[data-testid^="line-items-expand-"]')).toHaveCount(lines);
  expect(await page.evaluate(() => (window as unknown as { __saved: number[] }).__saved)).toEqual([]);
}

test.describe("a line's dialog over its document (objectstack#46173)", () => {
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    bundle = await bundlePage();
  });

  for (const width of [390, 700, 1024]) {
    test(`${width} px: a double click on Apply does not reach the buttons of the document`, async ({ page }) => {
      await mount(page, { width });
      // A new document, tall enough to fill the window as the line's dialog does.
      for (let i = 0; i < 14; i++) {
        await page.getByTestId('line-items-add').click();
        await page.locator('[data-testid="line-items"] tbody tr').nth(i).locator('input').first().fill(`Line ${i + 1}`);
      }
      await open(page, 0);
      await nameField(page).fill('Changed');
      const at = await centre(page, 'md-row-apply');
      const under = await page.evaluate(({ x, y }) => {
        const hit = [...document.querySelectorAll('[role="dialog"]:not([data-testid="md-row-form"]) button')].find((b) => {
          const r = b.getBoundingClientRect();
          // Cancel or Create, not a line's icon scrolled away beneath the bar.
          return !!b.textContent && x > r.left && x < r.right && y > r.top && y < r.bottom;
        });
        return hit?.textContent;
      }, at);
      expect(under, 'the case is only one when a button of the document stands under Apply').toBeTruthy();
      await pressTwice(page, at);
      await expectDocumentUntouched(page, 14);
    });
  }

  test('a double click beside the line closes the line only, and a press a moment later is one again', async ({ page }) => {
    await mount(page, { width: 1280, lines: 3 });
    await open(page, 1);
    await pressTwice(page, { x: 12, y: 400 });
    await expectDocumentUntouched(page, 3);
    // The guard is over by now: the same press closes the unchanged document.
    await page.waitForTimeout(200);
    await page.mouse.click(12, 400);
    await expect(page.getByTestId('md-form-submit')).toHaveCount(0);
  });

  test('a press elsewhere right after a line closed goes where it was meant to', async ({ page }) => {
    await mount(page, { width: 1280, lines: 3 });
    await open(page, 1);
    await page.mouse.click(12, 400);
    const at = await centre(page, 'line-items-expand-0');
    await page.mouse.click(at.x, at.y);
    await expect(nameField(page)).toHaveValue('Line 1');
  });

  for (const key of ['Enter', 'Escape']) {
    test(`two quick presses of ${key} close the line and nothing more`, async ({ page }) => {
      await mount(page, { width: 1280, lines: 3 });
      await open(page, 1);
      await nameField(page).focus();
      await page.keyboard.press(key);
      await page.waitForTimeout(150);
      await page.keyboard.press(key);
      await expectDocumentUntouched(page, 3);
    });
  }

  test('a key held down closes the line and nothing more, however late it starts to repeat', async ({ page }) => {
    await mount(page, { width: 1280, lines: 3 });
    await open(page, 1);
    await nameField(page).focus();
    await page.keyboard.down('Escape');
    await page.waitForTimeout(700);
    // Down again without an up between: the browser reports a repeat.
    await page.keyboard.down('Escape');
    await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    await expectDocumentUntouched(page, 3);
  });

  test('the dialog keeps its distance to the sides of the window', async ({ page }) => {
    await mount(page, { width: 1280, lines: 3 });
    await open(page, 1);
    for (const width of [640, 700, 768, 800, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      // Its place follows the window with a transition.
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      const box = (await line(page).boundingBox())!;
      expect(Math.min(box.x, width - box.x - box.width), `at ${width} px`).toBeGreaterThanOrEqual(15);
    }
    // The whole screen on a phone.
    await page.setViewportSize({ width: 390, height: 800 });
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    expect(await line(page).boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 800 });
  });

  for (const lang of ['de', 'fr', 'ru']) {
    test(`${lang}: every button of the line is whole at every width`, async ({ page }) => {
      await mount(page, { width: 1280, lines: 3, lang });
      await open(page, 1);
      // The system's font, and a wide one where it is installed.
      for (const font of ['', '"DejaVu Sans", Verdana, sans-serif']) {
        await page.evaluate((f) => { document.body.style.fontFamily = f; }, font);
        for (const width of [320, 374, 375, 390, 640, 700, 767, 800, 1024, 1280]) {
          await page.setViewportSize({ width, height: 800 });
          const cut = await page.evaluate(async () => {
            // The dialog may still grow into its place, and a scaled box measures short.
            await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
            const dialog = document.querySelector('[data-testid="md-row-form"]')!.getBoundingClientRect();
            return [...document.querySelectorAll<HTMLElement>('[data-testid="md-row-form-actions"] button')]
              .filter((b) => b.offsetWidth > 0)
              .flatMap((b) => {
                const name = b.dataset.testid;
                const box = b.getBoundingClientRect();
                const { paddingLeft, paddingRight } = getComputedStyle(b);
                const said: string[] = [];
                if (box.left < dialog.left || box.right > dialog.right || box.bottom > dialog.bottom) said.push(`${name} leaves the dialog`);
                // The label and its icon, inside the padding: what runs over it on the left is in no scroll width.
                const all = document.createRange();
                all.selectNodeContents(b);
                const inner = all.getBoundingClientRect();
                if (inner.left < box.left + parseFloat(paddingLeft) - 0.5 || inner.right > box.right - parseFloat(paddingRight) + 0.5) said.push(`${name} runs over`);
                // And no word is broken to make it fit.
                const label = [...b.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)!;
                for (const word of label.textContent!.matchAll(/\S+/g)) {
                  const r = document.createRange();
                  r.setStart(label, word.index);
                  r.setEnd(label, word.index + word[0].length);
                  if (r.getClientRects().length > 1) said.push(`${name} breaks ${word[0]}`);
                }
                return said;
              });
          });
          expect(cut, `at ${width} px, font ${font || 'of the system'}`).toEqual([]);
        }
      }
    });
  }

  test('the dialog keeps its height while the form of the next line loads', async ({ page }) => {
    await mount(page, { width: 1280, lines: 3 });
    await open(page, 0);
    await page.evaluate(() => {
      const dialog = document.querySelector<HTMLElement>('[data-testid="md-row-form"]')!;
      const seen = [dialog.offsetHeight];
      (window as unknown as { __heights: number[] }).__heights = seen;
      new ResizeObserver(() => seen.push(dialog.offsetHeight)).observe(dialog);
    });
    await page.getByTestId('md-row-next').click();
    await expect(nameField(page)).toHaveValue('Line 2');
    await page.waitForTimeout(200);
    const heights = await page.evaluate(() => (window as unknown as { __heights: number[] }).__heights);
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
    // Let go again, so a shorter form is not held open.
    expect(await line(page).evaluate((el) => el.querySelector<HTMLElement>('form')!.closest<HTMLElement>('[style*="min-height"]'))).toBeNull();
  });
});
