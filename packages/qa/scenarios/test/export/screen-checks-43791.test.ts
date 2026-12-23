// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #43791: the browser checks the exporter makes beside its screenshots, judged
 * over what a browser answers (a double here; the real one is
 * `playwrightScreens`, driven by hand against a booted build), and the
 * exporter offering an app only when every screen check passed.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { exportGallery, scratchProjectDir, type ExportOptions } from '../../src/export/exporter.js';
import { runnerArgv } from '../../src/export/refresh.js';
import { cardTruths, checkScreens, entryPath, formObjects, gradeFigures, lineObjects, openFailure, planForm, screensText, showsFigure, tieFigure, type DashboardTile, type FormPlan, type ScreenReading, type ScreenSession } from '../../src/export/screen-checks.js';
import { planShots, type CaptureScreenshots } from '../../src/export/screenshots.js';
import { loadScenarios, readCapabilityAreas } from '../../src/loader.js';
import { namespacedScenario } from '../../src/runner/namespace.js';
import { CARD_ID, crmArtifact, FakeApp, runCrm, tempDir, writeRecord } from './fixture.js';
import { noShots, openScreens, SCREENS_PASS } from './screens-double.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCENARIOS_DIR = resolve(HERE, '../../../../../docs/qa/scenarios');
const { cards } = loadScenarios(SCENARIOS_DIR, { areas: readCapabilityAreas(resolve(SCENARIOS_DIR, '../platform-checklist/areas')), library: 'open' });
const original = cards.find((c) => c.card.id === 'order_to_cash')!;
const scenario = namespacedScenario(original);
const seed = scenario.card.run.seed;
const build = JSON.parse(readFileSync(resolve(SCENARIOS_DIR, 'builds/order_to_cash.json'), 'utf8')) as Record<string, unknown>;
const DASHBOARD = 'demoorder_receivables_aging_report';
const BASE = '/_console/apps/demoorder_main_app';

/** What the present build's dashboard showed in a real browser over this seed. */
const TILES: DashboardTile[] = [
  { title: 'Open Balance', value: '$124,240.00' },
  { title: 'Open Invoices', value: '29' },
  { title: 'Over 90 Days Past Due', value: '$29,350.00' },
  { title: 'Billed in Period', value: '0' },
  { title: 'Orders Booked in Period', value: '0' },
];

const reading = (over: Partial<ScreenReading> = {}): ScreenReading => ({ status: 200, notFound: [], errors: [], empty: false, text: 'Orders', ...over });

describe('openFailure', () => {
  it('a page with content passes, and so does an empty list of an object with no rows', () => {
    expect(openFailure(reading(), true)).toBeUndefined();
    expect(openFailure(reading({ empty: true }), false)).toBeUndefined();
  });
  it('an error, a blank page, a not-found view and an empty list over rows fail, each saying what was seen', () => {
    expect(openFailure(reading({ errors: ['HTTP 500 from /api/v1/data/x'] }), true)).toBe('it shows an error: HTTP 500 from /api/v1/data/x');
    expect(openFailure(reading({ text: ' \n ' }), true)).toBe('the screen is empty');
    expect(openFailure(reading({ notFound: ['object-not-found'] }), true)).toContain('object-not-found');
    expect(openFailure(reading({ empty: true }), true)).toContain('nothing to show');
  });
});

describe('entryPath', () => {
  it.each([
    [{ type: 'object', item: { objectName: 'a_order' } }, '/x/a_order'],
    [{ type: 'object', item: { objectName: 'a_order', viewName: 'open' } }, '/x/a_order/view/a_order.open'],
    [{ type: 'dashboard', item: { dashboardName: 'd' } }, '/x/dashboard/d'],
    [{ type: 'page', item: { pageName: 'p' } }, '/x/page/p'],
    [{ type: 'report', item: { reportName: 'r' } }, '/x/report/r'],
    [{ type: 'doc', item: { doc: 'g' } }, '/x/docs/g'],
    [{ type: 'url', item: { url: 'https://example.com' } }, undefined],
  ])('%j opens %s', (entry, path) => expect(entryPath('/x', entry)).toBe(path));
});

describe('the dashboard’s figures against the seed', () => {
  const grade = (tiles: DashboardTile[], artifact: unknown = build) => gradeFigures(artifact, DASHBOARD, tiles, seed, new Set(), cardTruths(scenario));

  it('passes each figure the seed decides, one of them the card’s own truth, and names the ones it does not decide', () => {
    const got = grade(TILES);
    expect(got.filter((c) => c.pass).map((c) => [c.check, c.detail])).toEqual([
      [`screen-figure:${DASHBOARD}.total_open_balance`, "shows $124,240.00, and the seed makes it 124240, the card's own truth `open_receivables`"],
      [`screen-figure:${DASHBOARD}.open_invoices`, 'shows 29, and the seed makes it 29'],
    ]);
    expect(got.filter((c) => !c.pass).map((c) => c.notMeasured)).toEqual([
      'the seed does not decide the figure `over_90`: it reads `aging_bucket`, which the app computes from today\'s date',
      "the seed does not decide the figure `billed_in_period`: it follows the dashboard's date range, which moves with today's date",
      "the seed does not decide the figure `orders_in_period`: it follows the dashboard's date range, which moves with today's date",
    ]);
  });

  it('fails a wrong figure and a missing tile, stating what the seed makes it', () => {
    const failed = grade([{ title: 'Open Balance', value: '$124,241.00' }]).filter((c) => !c.pass && c.notMeasured === undefined);
    expect(failed.map((c) => c.detail)).toEqual([
      'the figure `total_open_balance` shows $124,241.00, and the seed makes it 124240',
      'the dashboard draws no figure for `open_invoices` (the seed makes it 29)',
    ]);
  });

  it('finds a tile by its widget id first, whatever its title', () => {
    expect(grade([{ widget: 'open_invoices', title: '未结发票', value: '29' }]).find((c) => c.check.endsWith('open_invoices'))?.pass).toBe(true);
  });

  it('a dashboard none of whose figures could be compared fails: nothing on it was proven', () => {
    const dashboards = (build.dashboards as Array<{ widgets: Array<{ id: string }> }>).map((d) => ({ ...d, widgets: d.widgets.filter((w) => w.id === 'over_90') }));
    const got = grade(TILES, { ...build, dashboards });
    expect(got.slice(-1)[0]).toMatchObject({ check: `screen-figure:${DASHBOARD}`, pass: false, detail: expect.stringContaining('none of the 1 figure(s)') });
    expect(got.slice(-1)[0]?.notMeasured).toBeUndefined();
  });

  it('does not tie a figure over a refused row, an unread operator or a field the seed does not state', () => {
    const dataset = (over: object) => ({ objects: [], datasets: [{ name: 'd', object: 'o', measures: [{ name: 'm', aggregate: 'sum', field: 'v' }], ...over }] });
    const widget = { id: 'w', type: 'metric', dataset: 'd', values: ['m'] };
    const rows = { o: [{ id: '1', v: 2, s: 'a' }, { id: '2', v: 3, s: 'b' }] } as unknown as typeof seed;
    expect(tieFigure(dataset({}), {}, widget, rows)).toEqual({ value: 5 });
    expect(tieFigure(dataset({ filter: { s: 'a' } }), {}, widget, rows)).toEqual({ value: 2 });
    expect(tieFigure(dataset({ filter: { s: { $in: ['a', 'b'] } } }), {}, { ...widget, filter: { v: { $gte: 3 } } }, rows)).toEqual({ value: 3 });
    expect(tieFigure(dataset({}), {}, widget, rows, new Set(['o/2']))).toEqual({ untied: 'the app refused a seed row of `o`' });
    expect(tieFigure(dataset({ filter: { s: { $contains: 'a' } } }), {}, widget, rows)).toEqual({ untied: expect.stringContaining('`$contains`') });
    expect(tieFigure(dataset({ filter: { t: 'a' } }), {}, widget, rows)).toEqual({ untied: 'the seed states no `t`' });
  });

  it.each([
    ['$124,240.00', 124240, true],
    ['124.2K', 124240, true],
    ['12.4万', 124240, true],
    ['¥-300', -300, true],
    ['(300)', -300, true],
    ['35%', 0.35, true],
    ['29', 29, true],
    ['29', 30, false],
    ['$124,240.01', 124240, false],
    ['—', 0, false],
  ])('%s shows %d: %s', (text, truth, yes) => expect(showsFigure(text, truth)).toBe(yes));
});

describe('the create form', () => {
  // The build's master-detail is entered inline through the sales order's field group.
  it('checks the main object, and the first in the menu with detail lines when the main one has none', () => {
    expect(lineObjects(build, 'demoorder_sales_order')).toEqual(['demoorder_order_line']);
    expect(lineObjects(build, 'demoorder_account')).toEqual([]);
    expect(formObjects(build, 'demoorder_account', 'demoorder_main_app')).toEqual(['demoorder_account', 'demoorder_sales_order']);
    expect(formObjects(build, 'demoorder_sales_order', 'demoorder_main_app')).toEqual(['demoorder_sales_order']);
  });

  it('types what the card’s first row states, its name told apart, and a line with every field a line requires', () => {
    const plan = planForm(build, 'demoorder_sales_order', seed);
    expect(plan.values).toMatchObject({ order_date: seed.demoorder_sales_order![0]!.order_date, name: `${String(seed.demoorder_sales_order![0]!.name)}-9` });
    expect(plan.lines).toMatchObject([{ object: 'demoorder_order_line', required: ['product', 'quantity', 'unit_price'] }]);
  });
});

describe('checkScreens — one booted app', () => {
  async function run(over: Partial<ScreenSession> = {}, saves = true) {
    const app = new FakeApp();
    for (const [object, rows] of Object.entries(seed)) app.rows[object] = rows.map((r) => ({ ...r }));
    const events: string[] = [];
    const session = openScreens({
      read: async (path) => {
        events.push(`read ${path}`);
        return reading();
      },
      tiles: async (path) => {
        events.push(`tiles ${path}`);
        return TILES;
      },
      create: async (path, plan: FormPlan) => {
        events.push(`create ${path}`);
        if (saves) for (const o of [plan.object, ...plan.lines.map((l) => l.object)]) app.rows[o]!.push({ id: `new-${o}` });
        return { problems: [], messages: saves ? [] : ['Credit limit exceeded'] };
      },
      ...over,
    });
    const plan = planShots(original, build);
    const checks = await checkScreens({ scenario, artifact: build, plan, base: BASE, app, session, refused: new Set() });
    return { checks, events, failed: checks.filter((c) => !c.pass && c.notMeasured === undefined) };
  }

  it('opens every menu entry, reads the dashboard, then fills in the forms, which write, last', async () => {
    const { checks, events, failed } = await run();
    expect(failed).toEqual([]);
    expect(checks.filter((c) => c.check.startsWith('screen-open:') && c.pass)).toHaveLength(10);
    expect(events.slice(-3)).toEqual([`tiles ${BASE}/dashboard/${DASHBOARD}`, `create ${BASE}/demoorder_account`, `create ${BASE}/demoorder_sales_order`]);
    expect(checks.slice(-1)[0]).toEqual({ check: 'screen-form:demoorder_sales_order', pass: true, detail: 'saved 1 `demoorder_sales_order` with 1 `demoorder_order_line`' });
    expect(screensText(checks)).toMatch(/^screens 14 passed, 3 not measured \(/);
  });

  it('a menu entry that shows an error fails by name', async () => {
    const { failed } = await run({ read: async (path) => reading(path.endsWith('/demoorder_payment') ? { errors: ['Could not load records'] } : {}) });
    expect(failed.map((c) => c.detail)).toEqual([`menu entry \`nav_payments\` opens ${BASE}/demoorder_payment: it shows an error: Could not load records`]);
  });

  it('a form that was sent and saved nothing fails, quoting what the screen said', async () => {
    const { failed } = await run({}, false);
    expect(failed.map((c) => c.detail)).toEqual([
      'the create form of `demoorder_account` was filled in and sent, and the app holds 0 `demoorder_account` new row(s); the screen said: Credit limit exceeded',
      'the create form of `demoorder_sales_order` was filled in and sent, and the app holds 0 `demoorder_sales_order` and 0 `demoorder_order_line` new row(s); the screen said: Credit limit exceeded',
    ]);
  });

  it('a form that could not be filled in, and a browser that gave up, are failures and never left out', async () => {
    const { failed } = await run({
      tiles: async () => Promise.reject(new Error('Timeout 30000ms exceeded.\nCall log:')),
      create: async () => ({ problems: ['it has no place to enter its lines (`demoorder_order_line`)'], messages: [] }),
    });
    expect(failed.map((c) => c.detail)).toEqual([
      'the browser could not finish: Timeout 30000ms exceeded.',
      expect.stringContaining('could not be filled in: it has no place to enter its lines'),
      expect.stringContaining('could not be filled in'),
    ]);
  });
});

describe('the exporter offers an app only when its screens pass', () => {
  async function setup() {
    const fx = await runCrm();
    const runs = tempDir('runs');
    writeRecord(runs, fx.record);
    const opts = (over: Partial<ExportOptions> = {}): ExportOptions => ({ runsDir: runs, outDir: tempDir('out'), cards: [fx.scenario], recordings: [fx.recording], guard: () => ({ eligible: true, reasons: [] }), screenshots: noShots, ...over });
    /** Rewrite the build that is about to ship; the record, made before, still says every half passed. */
    const ship = (artifact: unknown) => writeFileSync(join(scratchProjectDir(fx.work, fx.scenario.card), 'dist', 'objectstack.json'), JSON.stringify(artifact));
    return { opts, ship };
  }

  it('a Chinese app whose screens pass is exported, and its page says so', async () => {
    const { opts } = await setup();
    const o = opts();
    const s = await exportGallery(o);
    expect(s.refused).toEqual([]);
    expect(readFileSync(join(o.outDir, 'apps', CARD_ID, 'README.md'), 'utf8')).toMatch(/the screens a person uses, checked in the build and in a browser: \d+ checks passed/);
  });

  it('⛔ an app with English labels or a JSON parameter is refused by name, whatever its record says, and no browser is started', async () => {
    const { opts, ship } = await setup();
    const artifact = crmArtifact(true) as { objects: Array<Record<string, unknown>> };
    artifact.objects[0]!.label = 'Account';
    (artifact.objects[1]!.actions as Array<Record<string, unknown>>)[0] = { name: 'democrm_create_contact', label: '新建联系人', locations: ['list'], params: [{ name: 'lines', label: '明细', type: 'json' }] };
    ship(artifact);
    let started = false;
    const s = await exportGallery(opts({ screenshots: async (i) => ((started = true), noShots(i)) }));
    expect(s.exported).toEqual([]);
    expect(s.refused[0]!.reasons).toEqual([
      'the screens a person uses did not pass on the build',
      expect.stringMatching(/raw JSON \(1\): action `democrm_create_contact`.*`lines`/),
      expect.stringContaining('`objects.democrm_account.label` reads "Account"'),
    ]);
    expect(started).toBe(false);
  });

  it('⛔ a failed browser check refuses the app; a not-measured one does not, and is named', async () => {
    const { opts } = await setup();
    const shots = (screens: Awaited<ReturnType<CaptureScreenshots>>['screens']): CaptureScreenshots => async (input) => {
      mkdirSync(join(input.dir, 'screenshots'), { recursive: true });
      return { shots: [], skipped: [], ...(screens ? { screens } : {}) };
    };
    const bad = await exportGallery(opts({ screenshots: shots([...SCREENS_PASS, { check: 'screen-form:x', pass: false, detail: 'nothing was saved' }]) }));
    expect(bad.refused[0]!.reasons).toEqual(['the screens a person uses did not pass in the browser', 'screen-form:x: nothing was saved']);
    const good = await exportGallery(opts({ screenshots: shots([...SCREENS_PASS, { check: 'f', pass: false, notMeasured: 'the figure `f` moves' }]) }));
    expect(good.exported).toHaveLength(1);
    expect(screensText(good.exported[0]!.screens)).toContain('1 not measured (the figure `f` moves)');
  });

  it('⛔ a browser check that did not run is not a pass: a new app is refused with that reason', async () => {
    const { opts } = await setup();
    for (const screenshots of [false, (async () => ({ shots: [], skipped: [] })) as CaptureScreenshots] as const) {
      const s = await exportGallery(opts({ screenshots }));
      expect(s.exported).toEqual([]);
      expect(s.refused[0]!.reasons[0]).toMatch(/were not checked in a browser.*a check that did not run is not a pass/);
    }
  });

  it('the gallery refresh asks for the apps in Chinese, the only ones the exporter offers', () => {
    const argv = runnerArgv({ cards: ['order_to_cash'], version: '19.0.0', runsDir: 'r', workDir: 'w', recording: 'f' } as Parameters<typeof runnerArgv>[0]);
    expect(argv.slice(argv.indexOf('--lang'), argv.indexOf('--lang') + 2)).toEqual(['--lang', 'zh']);
  });
});
