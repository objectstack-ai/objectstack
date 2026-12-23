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
 * GEOMETRY pin for objectstack#43776: in the action dialog, a word longer than
 * its line breaks inside its own field, in two columns and in one.
 *
 * ## The defect
 *
 * Setup's Register SAML Provider names attribute addresses in its help texts,
 * such as `http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress`.
 * Each field is a grid with no declared column, so its column was as wide as
 * that one word: the help text and the input ran over the field beside it, and
 * on a phone past the dialog's edge.
 *
 * ## Why a Playwright spec and not a vitest test
 *
 * jsdom and happy-dom have no layout engine. The bundling follows
 * `e2e/permission-field-panel-scroll.spec.ts`.
 *
 * ## What is real here and what is a fixture
 *
 * REAL: `ActionParamDialog` with the field widgets it loads, bundled from
 * source and mounted in Chromium, with `packages/components/src/index.css`
 * compiled for the classes on the page. FIXTURE: the params. Fonts are
 * Chromium's fallbacks, so the assertions are containment, not pixels.
 */

const REPO_ROOT = uiRoot();
const source = (rel: string) => path.join(REPO_ROOT, rel);

const DIALOG = source('packages/app-shell/src/views/ActionParamDialog.tsx');
const THEME_CSS = source('packages/components/src/index.css');

const ENTRY = '\0action-param-dialog:entry';

const ADDRESS = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress/of/the/person/who/signs/in';
/** An address with no place to break at, not even a slash. */
const WORD = 'averylongidentifierwithoutanybreak'.repeat(4);

/** Every way a param puts text on the dialog, each with a word too long for its line. */
const LONG: Record<string, unknown>[] = [
  { name: 'help', label: 'Email attribute', type: 'text', helpText: `Defaults to "email". Entra ID: ${ADDRESS}` },
  { name: 'plain', label: 'Plain', type: 'text', helpText: 'A short help text.' },
  { name: 'label', label: WORD, type: 'text', required: true },
  { name: 'value', label: 'Default value', type: 'text', defaultValue: ADDRESS, helpText: WORD },
  { name: 'area', label: 'Certificate', type: 'textarea', defaultValue: WORD, helpText: ADDRESS },
  { name: 'choice', label: 'Choice', type: 'select', options: [{ value: 'a', label: WORD }], defaultValue: 'a', helpText: ADDRESS },
  { name: 'flag', label: WORD, type: 'boolean', helpText: ADDRESS },
  { name: 'kept', label: WORD, type: 'text', carryOver: true, defaultValue: ADDRESS, helpText: ADDRESS },
  { name: 'lost', label: WORD, type: 'text', unresolvedField: `sys_sso_provider.${WORD}` },
];

interface Case {
  title: string;
  description: string;
  params: Record<string, unknown>[];
}

/** `@object-ui/<pkg>` to `packages/<pkg>/src`, and a subpath into that `src/`. */
function workspaceSources(): Plugin {
  return {
    name: 'action-param-dialog-workspace-src',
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

/** The dialog alone, open on `window.__case`. */
function entry(): Plugin {
  const code = `
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { ActionParamDialog } from ${JSON.stringify(DIALOG)};

const state = { open: true, ...window.__case, resolve: () => {} };
createRoot(document.getElementById('root')).render(
  React.createElement(ActionParamDialog, { state, onOpenChange: () => {} }),
);
`;
  return {
    name: 'action-param-dialog-entry',
    resolveId: (id) => (id === 'action-param-dialog:entry' ? ENTRY : null),
    load: (id) => (id === ENTRY ? code : null),
  };
}

/** Bundle the dialog once, from source, to one ES module held in memory. */
async function bundleDialog(): Promise<string> {
  const result = await build({
    configFile: false,
    root: REPO_ROOT,
    // Out of the tree: this run must leave nothing behind in the checkout.
    cacheDir: path.join(os.tmpdir(), 'objectui-action-param-dialog'),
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
        input: 'action-param-dialog:entry',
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

/** Open the dialog, with its opening animation off, so it is measured at rest. */
async function mount(page: Page, c: Case, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.setContent(
    '<!doctype html><html><head><style>html,body{margin:0}*{animation:none!important;transition:none!important}</style></head><body><div id="root"></div></body></html>',
  );
  await page.evaluate((value) => {
    (window as unknown as { __case: Case }).__case = value;
  }, c);
  await page.addScriptTag({ content: bundle, type: 'module' });
  // Every widget is loaded: no placeholder is left.
  await page.locator('[data-testid="action-param-body"] input').first().waitFor({ state: 'attached', timeout: 30_000 });
  await expect(page.locator('[data-testid="action-param-body"] .animate-pulse')).toHaveCount(0);
  const classes = await page.evaluate(() => [
    ...new Set([...document.querySelectorAll('[class]')].flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/)).filter(Boolean)),
  ]);
  await page.addStyleTag({ content: await tailwindFor(classes) });
  await page.evaluate(() => document.fonts?.ready);
}

interface Reading {
  /** What passes the edge of its field, or of the dialog: "field: text or tag, by N px". */
  outside: string[];
  /** Left edges of the fields: one per column. */
  columns: number;
  fields: number;
}

async function read(page: Page): Promise<Reading> {
  return page.evaluate(() => {
    const outside: string[] = [];
    const over = (r: DOMRect, box: DOMRect) => Math.round(Math.max(r.right - box.right, box.left - r.left));
    const check = (root: Element, box: DOMRect, name: string) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const isText = node.nodeType === Node.TEXT_NODE;
        const el = isText ? node.parentElement! : (node as Element);
        // Text for screen readers is one pixel wide; a control clips its own value.
        if (el.closest('.sr-only, svg, select, [aria-hidden="true"]') || (isText && el.closest('button[role="combobox"], textarea'))) continue;
        const range = document.createRange();
        range.selectNode(node);
        const rects = isText ? [...range.getClientRects()] : node instanceof Element ? [node.getBoundingClientRect()] : [];
        const by = Math.max(0, ...rects.filter((r) => r.width > 0).map((r) => over(r, box)));
        if (by > 1) outside.push(`${name}: ${isText ? node.textContent!.slice(0, 40) : (node as Element).tagName}, by ${by} px`);
      }
    };
    const dialog = document.querySelector('[role="dialog"]')!;
    const fields = [...document.querySelector('[data-testid="action-param-body"]')!.children];
    fields.forEach((field, i) => check(field, field.getBoundingClientRect(), field.getAttribute('data-field') ?? `#${i}`));
    check(dialog, dialog.getBoundingClientRect(), 'dialog');
    return {
      outside,
      columns: new Set(fields.map((f) => Math.round(f.getBoundingClientRect().left))).size,
      fields: fields.length,
    };
  });
}

test.beforeAll(async () => {
  // Bundling the dialog's module graph is the slow part; once per worker.
  test.setTimeout(300_000);
  bundle = await bundleDialog();
});

test.describe('a long word in the action dialog breaks inside its own field (objectstack#43776)', () => {
  test.setTimeout(120_000);

  for (const { width, params, columns } of [
    { width: 1440, params: LONG, columns: 2 },
    { width: 390, params: LONG, columns: 1 },
    // Few params: the narrow dialog, one column on a wide window too.
    { width: 1440, params: LONG.slice(0, 3), columns: 1 },
  ]) {
    test(`${params.length} params, ${width} px window, ${columns} column(s)`, async ({ page }) => {
      await mount(page, { title: `Register ${WORD}`, description: `See ${ADDRESS}`, params }, width);
      const r = await read(page);
      expect(r.fields).toBe(params.length);
      expect(r.columns).toBe(columns);
      expect(r.outside).toEqual([]);
    });
  }
});
