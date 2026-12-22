import { test, expect, type Page } from '@playwright/test';
import { compile } from 'tailwindcss';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { uiRoot } from '../scripts/ui-root.mjs';

/**
 * GEOMETRY pin for the form field controls' phone touch floor (objectstack#29072).
 *
 * At 375×812 and 390×844 the create / edit form drew 40 px inputs, select and
 * lookup triggers, 32 px calendar days and 28 px date-picker buttons. The fix
 * gives each control `PHONE_TOUCH_HEIGHT` / `PHONE_TOUCH_SQUARE`, and the
 * calendar a 44 px cell below `sm`.
 *
 * ⚠️ A Playwright spec and not a vitest test for the reason
 * `record-path-phone-row.spec.ts` gives: jsdom has no layout engine. The
 * class-shape half sits beside the widgets in
 * `touchTarget.formControls-29072.test.tsx`.
 *
 * objectstack#42817 added the controls this fixture did not hold: the checkbox
 * and the switch, the location field's two boxes and its "Use my location"
 * button, the image field's upload button and the tag input. The checkbox and
 * the switch keep their drawing and take the tap on an `::after`, which no
 * bounding box reads, so theirs is measured by hit-testing the page.
 *
 * REAL, read out of the source at run time: the two tokens, the `Input` and
 * icon-`Button` base heights, and the calendar's cell-size classes (the
 * primitive's default and the date picker's override) — plus real Tailwind
 * compiled from the installed `tailwindcss` for exactly those candidates.
 * FIXTURE: the element tree.
 */

const REPO_ROOT = uiRoot();
const read = (rel: string) => readFileSync(path.join(REPO_ROOT, rel), 'utf8');

function grab(file: string, re: RegExp, mustContain: string[]): string {
  const m = read(file).match(re);
  if (!m) throw new Error(`${file}: nothing matched ${re}`);
  for (const token of mustContain) {
    if (!m[1].split(/\s+/).includes(token)) {
      throw new Error(`${file}: ${re} matched "${m[1]}", which does not carry "${token}".`);
    }
  }
  return m[1];
}

const WIDGETS = 'packages/fields/src/widgets';
const TOUCH = `${WIDGETS}/touchTarget.ts`;
const CLS = {
  height: grab(TOUCH, /PHONE_TOUCH_HEIGHT = '([^']+)'/, ['min-h-[44px]', 'sm:min-h-0']),
  square: grab(TOUCH, /PHONE_TOUCH_SQUARE = '([^']+)'/, ['min-w-[44px]', 'sm:min-w-0']),
  input: grab('packages/components/src/ui/input.tsx', /"(flex h-10 w-full[^"]+)"/, ['h-10']),
  iconButton: grab('packages/components/src/ui/button.tsx', /icon: "([^"]+)"/, ['h-10']),
  calendarRoot: grab('packages/components/src/ui/calendar.tsx', /"(bg-background group\/calendar p-3 [^"]+)"/, ['[--cell-size:2rem]']),
  pickerCell: grab(
    'packages/fields/src/widgets/date-picker/DatePickerField.tsx',
    /className="(\[--cell-size:[^"]+)"/,
    ['[--cell-size:2.75rem]', 'sm:[--cell-size:2rem]'],
  ),
  buttonBase: grab('packages/components/src/ui/button.tsx', /cva\(\s*"([^"]+)"/, ['inline-flex', 'items-center']),
  checkbox: grab('packages/components/src/ui/checkbox.tsx', /"(grid place-content-center peer [^"]+)"/, ['h-4', 'w-4']),
  switch: grab('packages/components/src/ui/switch.tsx', /"(peer inline-flex h-6 [^"]+)"/, ['h-6', 'w-11']),
  toggleRow: grab(`${WIDGETS}/BooleanField.tsx`, /const ROW_CLASS = '([^']+)'/, ['max-sm:relative']),
  tapArea: grab(`${WIDGETS}/BooleanField.tsx`, /const TAP_AREA_CLASS =\s*"([^"]+)"/, ['max-sm:after:absolute', 'max-sm:after:size-11']),
  locationRow: grab(`${WIDGETS}/LocationField.tsx`, /<div className="(flex flex-wrap items-center gap-2)"/, ['gap-2']),
  tagsBox: grab(`${WIDGETS}/TagsField.tsx`, /<div className=\{cn\('([^']+)', className\)/, ['flex-wrap', 'p-1.5']),
  tagsInput: grab(`${WIDGETS}/TagsField.tsx`, /const DRAFT_INPUT_CLASS =\s*'([^']+)'/, ['h-7', 'max-sm:-my-1.5']),
};

/**
 * Each control's own size, and the token it adds, read at the element that
 * writes them: a control that drops its token fails here by name instead of
 * being measured with a token the widget no longer carries.
 */
grab(`${WIDGETS}/BooleanField.tsx`, /(<div className=\{cn\(ROW_CLASS, PHONE_TOUCH_SQUARE\)\}>\s*<Checkbox)/, ['PHONE_TOUCH_SQUARE)}>']);
grab(`${WIDGETS}/BooleanField.tsx`, /(<div className=\{cn\(ROW_CLASS, PHONE_TOUCH_SQUARE\)\}>\s*<Switch)/, ['PHONE_TOUCH_SQUARE)}>']);
grab(`${WIDGETS}/LocationField.tsx`, /(cn\('w-32', PHONE_TOUCH_HEIGHT)/, ['PHONE_TOUCH_HEIGHT']);
grab(`${WIDGETS}/LocationField.tsx`, /(cn\('h-8 w-8 shrink-0', PHONE_TOUCH_SQUARE\))/, ['PHONE_TOUCH_SQUARE)']);
grab(`${WIDGETS}/ImageField.tsx`, /(cn\('w-full', PHONE_TOUCH_HEIGHT\))/, ['PHONE_TOUCH_HEIGHT)']);
grab(`${WIDGETS}/TagsField.tsx`, /(cn\(DRAFT_INPUT_CLASS, PHONE_TOUCH_HEIGHT\))/, ['PHONE_TOUCH_HEIGHT)']);

/** Tailwind-merge's effect on an `Input` whose className names its own sizes. */
const without = (cls: string, re: RegExp) => cls.split(/\s+/).filter((t) => !re.test(t)).join(' ');

const mergedCalendarRoot = CLS.calendarRoot
  .split(/\s+/)
  .filter((t) => !t.startsWith('[--cell-size:'))
  .join(' ');

/** A form column at phone width (the dialog body's 16 px gutters) holding the controls. */
const fixture = () =>
  '<div style="padding:0 16px">' +
  `<input id="input" class="${CLS.input} ${CLS.height}" />` +
  `<div style="position:relative;margin-top:8px"><input class="${CLS.input} ${CLS.height}" />` +
  `<button id="dateTrigger" class="h-7 w-7 ${CLS.square}" style="position:absolute;right:4px;top:0"></button></div>` +
  `<button id="browse" class="${CLS.iconButton} ${CLS.square}"></button>` +
  // The calendar: the primitive's root class merged with the date picker's
  // override the way `cn` merges them (tailwind-merge keeps the LATER
  // `[--cell-size:…]`); seven day cells in one row.
  `<div id="calendar" class="${mergedCalendarRoot} ${CLS.pickerCell}" style="display:inline-block">` +
  '<div id="week" style="display:flex">' +
  Array.from({ length: 7 }, (_, i) => `<button class="size-(--cell-size)">${i + 1}</button>`).join('') +
  '</div></div>' +
  // objectstack#42817, stacked the way a form stacks its rows. The image field
  // sits against the switch, so an area that spills over is hit there.
  `<div class="${CLS.toggleRow} ${CLS.square}"><button id="checkbox" class="${CLS.checkbox} ${CLS.tapArea}"></button></div>` +
  `<div class="${CLS.toggleRow} ${CLS.square}"><button id="switch" class="${CLS.switch} ${CLS.tapArea}"></button></div>` +
  `<button id="upload" class="${CLS.buttonBase} h-10 px-4 w-full ${CLS.height}">Upload image</button>` +
  `<div class="${CLS.locationRow}">` +
  `<input id="latitude" class="${without(CLS.input, /^w-/)} w-32 ${CLS.height}" />` +
  `<input id="longitude" class="${without(CLS.input, /^w-/)} w-32 ${CLS.height}" />` +
  `<button id="locate" class="${CLS.buttonBase} h-8 w-8 shrink-0 ${CLS.square}"></button></div>` +
  `<div class="${CLS.tagsBox}"><span id="tag">Renewal</span>` +
  `<input id="tagInput" class="${without(CLS.input, /^(h-|p[xy]?-|border|bg-|w-|focus-visible:ring-2)/)} w-full ${CLS.tagsInput} ${CLS.height}" /></div>` +
  '</div>';

let css = '';
test.beforeAll(async () => {
  const twEntry = fileURLToPath(import.meta.resolve('tailwindcss/index.css'));
  const compiler = await compile('@import "tailwindcss";', {
    base: path.dirname(twEntry),
    loadStylesheet: async (id: string, base: string) => {
      const file = id === 'tailwindcss' ? twEntry : path.resolve(base, id);
      return { path: file, base: path.dirname(file), content: readFileSync(file, 'utf8') };
    },
  });
  css = compiler.build(
    [...Object.values(CLS), 'h-7 w-7 size-(--cell-size) h-10 px-4 w-full w-32 h-8 w-8 shrink-0'].join(' ').split(/\s+/).filter(Boolean),
  );
  if (!css.includes('@media')) throw new Error('Tailwind produced no media queries — `sm:` would be inert.');
});

type Box = { w: number; h: number; right: number };
async function measure(page: Page, width: number) {
  await page.setViewportSize({ width, height: 812 });
  await page.setContent(`<style>html,body{margin:0}${css}</style>${fixture()}`, { waitUntil: 'load' });
  return page.evaluate(() => {
    const box = (sel: string) => {
      const r = document.querySelector(sel)!.getBoundingClientRect();
      return { w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100, right: Math.round(r.right) };
    };
    const days = Array.from(document.querySelectorAll('#week button')).map((b) => {
      const r = b.getBoundingClientRect();
      return { w: r.width, h: r.height, right: r.right };
    });
    return {
      input: box('#input'),
      dateTrigger: box('#dateTrigger'),
      browse: box('#browse'),
      calendar: box('#calendar'),
      days,
      docScroll: document.documentElement.scrollWidth,
      added: Object.fromEntries(
        ['upload', 'latitude', 'longitude', 'locate', 'tagInput', 'checkbox', 'switch'].map((id) => [id, box(`#${id}`)]),
      ),
      // The tap area of the two controls whose drawing is smaller than it: the
      // 44 px square at the row's left edge, probed one pixel inside each corner
      // and one pixel outside each edge.
      taps: ['checkbox', 'switch'].map((id) => {
        const el = document.getElementById(id)!;
        const row = el.parentElement!.getBoundingClientRect();
        const hit = (x: number, y: number) => document.elementFromPoint(x, y) === el;
        const [l, t] = [row.left, row.top];
        return {
          id,
          rowHeight: row.height,
          inside: [hit(l + 1, t + 1), hit(l + 43, t + 1), hit(l + 1, t + 43), hit(l + 43, t + 43)],
          outside: [hit(l - 1, t + 22), hit(l + 45, t + 22), hit(l + 22, t - 1), hit(l + 22, t + 45)],
        };
      }),
    };
  }) as Promise<{
    input: Box; dateTrigger: Box; browse: Box; calendar: Box; days: Box[]; docScroll: number;
    added: Record<string, Box>;
    taps: { id: string; rowHeight: number; inside: boolean[]; outside: boolean[] }[];
  }>;
}

test.describe('form field controls at phone width (objectstack#29072)', () => {
  for (const width of [375, 390]) {
    test(`every control is at least 44 px at ${width}px, and the calendar fits the form`, async ({ page }) => {
      const r = await measure(page, width);
      expect(r.input.h, 'text input height').toBeGreaterThanOrEqual(44);
      expect(r.dateTrigger.h, 'date-picker button height').toBeGreaterThanOrEqual(44);
      expect(r.dateTrigger.w, 'date-picker button width').toBeGreaterThanOrEqual(44);
      expect(r.browse.h, 'browse-all button height').toBeGreaterThanOrEqual(44);
      expect(r.browse.w, 'browse-all button width').toBeGreaterThanOrEqual(44);
      for (const d of r.days) {
        expect(d.w, 'calendar day width').toBeGreaterThanOrEqual(44);
        expect(d.h, 'calendar day height').toBeGreaterThanOrEqual(44);
      }
      // A week of 44 px days plus the calendar's padding stays inside the form
      // column: no horizontal page scroll.
      expect(r.calendar.right, 'calendar ends past the form column').toBeLessThanOrEqual(width - 16);
      expect(r.docScroll, 'the page scrolls sideways').toBeLessThanOrEqual(width);
    });

    test(`the location, image and tag controls are 44 px at ${width}px, and the checkbox and switch take a 44 px tap (objectstack#42817)`, async ({ page }) => {
      const r = await measure(page, width);
      for (const id of ['upload', 'latitude', 'longitude', 'locate', 'tagInput']) {
        expect(r.added[id].h, `${id} height`).toBeGreaterThanOrEqual(44);
        expect(r.added[id].w, `${id} width`).toBeGreaterThanOrEqual(44);
      }
      // Drawn as before; only what answers a tap is larger.
      expect([r.added.checkbox.w, r.added.checkbox.h]).toEqual([16, 16]);
      expect([r.added.switch.w, r.added.switch.h]).toEqual([44, 24]);
      for (const tap of r.taps) {
        expect(tap.rowHeight, `the ${tap.id} row does not hold its tap area`).toBeGreaterThanOrEqual(44);
        expect(tap.inside, `${tap.id}: a corner of the 44 px square does not hit it`).toEqual([true, true, true, true]);
        expect(tap.outside, `${tap.id}: the tap area reaches past its row`).toEqual([false, false, false, false]);
      }
    });
  }

  test('from sm up the primitives keep their own heights', async ({ page }) => {
    const r = await measure(page, 1024);
    expect(r.input.h).toBe(40);
    expect(r.dateTrigger.h).toBe(28);
    expect(r.browse.h).toBe(40);
    for (const d of r.days) expect(d.h).toBe(32);
    const sizes = Object.fromEntries(Object.entries(r.added).map(([id, b]) => [id, b.h]));
    expect(sizes).toEqual({ upload: 40, latitude: 40, longitude: 40, locate: 32, tagInput: 28, checkbox: 16, switch: 24 });
    expect(r.added.locate.w).toBe(32);
    // No tap area beyond the drawing: the row is the control's own height.
    expect(r.taps.map((t) => t.rowHeight)).toEqual([16, 24]);
  });
});
