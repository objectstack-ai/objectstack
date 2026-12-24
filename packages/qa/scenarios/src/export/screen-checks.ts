// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The screens of an app as a person meets them, checked in the browser the
 * screenshots already started (#43791): on the same booted, seeded app and in
 * the same signed-in session, after the shots, because the last check writes
 * rows.
 *
 *   - `screen-open:<app>.<entry>`: a menu entry's page opens, draws no error
 *     and is not empty ({@link openFailure}). An entry that opens no page of
 *     this app (a link, a component, an action) is not measured.
 *   - `screen-figure:<dashboard>.<widget>`: a metric tile shows the figure the
 *     card's seed makes ({@link tieFigure}, over `truth.ts`). A figure the
 *     seed alone does not decide (one bound to a date range, or read off a
 *     field the app computes from today's date) is not measured, by name. A
 *     dashboard none of whose figures could be compared fails
 *     `screen-figure:<dashboard>`: nothing on it was proven.
 *   - `screen-form:<object>`: the create form, opened with the list's New
 *     button, is filled in and saved, and the app then holds the new record;
 *     where the object has detail lines, with a line entered on the same form.
 *     Checked on the main object (the one the `list` shot shows) and, when
 *     that one has no detail lines, also on the menu's first object that does.
 *
 * The planning and the judging are pure and tested without a browser;
 * {@link playwrightScreens} is the browser half, reading the Console's own
 * test ids. A failure names what the screen said, so a fault of the platform
 * reads as one.
 */

import { resolveStackCollection } from '@objectstack/core';
import type { Page } from 'playwright-core';

import type { LoadedScenario } from '../loader.js';
import type { Filter, SeedRow } from '../schema.js';
import type { AppHarness } from '../runner/app.js';
import { failedChecks, menuEntries, type MenuEntry } from '../score/scenario-screens.js';
import type { CheckResult } from '../score/scenario-score.js';
import { evaluateTruth, TruthError } from '../truth.js';
import { pageRefusal, type PageReading, type ShotPlan } from './screenshots.js';

type Bag = Record<string, unknown>;
const isBag = (v: unknown): v is Bag => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const byName = (artifact: unknown, collection: string, name: string): Bag | undefined => resolveStackCollection(artifact, collection).find((i): i is Bag => isBag(i) && i.name === name);

// ── What the browser answers ────────────────────────────────────────────────

/** One page as it was drawn. */
export interface ScreenReading extends PageReading {
  /** Every error the page drew or raised: an error state's text, an uncaught exception, a 5xx answer. */
  errors: string[];
  /** The page drew an empty state ("no records"). */
  empty: boolean;
  /** The page's own text, the Console's frame left out. */
  text: string;
}

/** One metric tile of a dashboard. */
export interface DashboardTile {
  /** The widget's id, where the Console states it. */
  widget?: string;
  title: string;
  /** The figure as shown, the full one where the tile shortens it. */
  value: string;
}

/** What to type into a create form: a value per field, and one line per detail object. */
export interface FormPlan {
  object: string;
  values: Record<string, string>;
  lines: Array<{ object: string; required: string[]; values: Record<string, string> }>;
}

/** What filling and saving the form met. */
export interface FormReading {
  /** What stopped the form from being filled in or sent; empty when it was sent. */
  problems: string[];
  /** Every message the form or a toast showed after the save. */
  messages: string[];
}

/** The screen checks' half of a browser session. */
export interface ScreenSession {
  read(path: string): Promise<ScreenReading>;
  tiles(path: string): Promise<DashboardTile[]>;
  /** Open the object's list, press New, fill in the form and save it. */
  create(listPath: string, plan: FormPlan): Promise<FormReading>;
}

// ── The menu ────────────────────────────────────────────────────────────────

const seg = (s: string) => encodeURIComponent(s);

/** The Console path a menu entry opens under the app's own path, or `undefined` when it opens no page of this app. */
export function entryPath(base: string, { item, type }: Pick<MenuEntry, 'item' | 'type'>): string | undefined {
  const at = (key: string, make: (v: string) => string) => {
    const v = str(item[key]);
    return v === undefined ? undefined : `${base}/${make(seg(v))}`;
  };
  if (type === 'object') {
    const object = str(item.objectName);
    const view = str(item.viewName);
    if (object === undefined) return undefined;
    return `${base}/${seg(object)}${view === undefined ? '' : `/view/${seg(view.includes('.') || view === 'all' ? view : `${object}.${view}`)}`}`;
  }
  if (type === 'dashboard') return at('dashboardName', (v) => `dashboard/${v}`);
  if (type === 'page') return at('pageName', (v) => `page/${v}`);
  if (type === 'report') return at('reportName', (v) => `report/${v}`);
  if (type === 'doc') return at('doc', (v) => `docs/${v}`);
  return undefined;
}

/** Why a page is not a working screen, or `undefined` when it is one. `holdsRows`: the app holds rows the page is there to show. */
export function openFailure(page: ScreenReading, holdsRows: boolean): string | undefined {
  const refusal = pageRefusal(page);
  if (refusal !== undefined) return refusal;
  if (page.errors.length > 0) return `it shows an error: ${page.errors.join('; ')}`;
  if (page.text.trim() === '') return 'the screen is empty';
  if (page.empty && holdsRows) return 'the screen says there is nothing to show, over an object the app holds rows of';
  return undefined;
}

// ── The dashboard's figures ─────────────────────────────────────────────────

/** A figure the seed decides, or why it does not. */
export type TiedFigure = { value: number } | { untied: string };

const OPERATORS: Readonly<Record<string, Filter['op']>> = { $eq: 'eq', $ne: 'ne', $gt: 'gt', $gte: 'gte', $lt: 'lt', $lte: 'lte', $in: 'in' };

/** A `FilterCondition` as truth filters, or the part of it the truth evaluator does not read. */
function truthFilters(condition: unknown, out: Filter[]): string | undefined {
  if (condition === undefined || condition === null) return undefined;
  if (!isBag(condition)) return 'a filter that is not a condition object';
  for (const [field, want] of Object.entries(condition)) {
    if (field === '$and' && Array.isArray(want)) {
      for (const c of want) {
        const no = truthFilters(c, out);
        if (no !== undefined) return no;
      }
    } else if (field.startsWith('$')) return `the filter operator \`${field}\``;
    else if (!isBag(want)) out.push({ field, op: Array.isArray(want) ? 'in' : 'eq', value: want } as Filter);
    else {
      for (const [op, value] of Object.entries(want)) {
        if (OPERATORS[op] === undefined) return `the filter operator \`${op}\``;
        out.push({ field, op: OPERATORS[op], value } as Filter);
      }
    }
  }
  return undefined;
}

/** The object's fields the app computes from today's date, through other computed fields too: the seed's value of one is the card's day, not today's. */
function clockFields(object: Bag | undefined): Set<string> {
  const fields = isBag(object?.fields) ? object.fields : {};
  const sources = Object.entries(fields).flatMap(([name, def]) => (isBag(def) && (def.type === 'formula' || def.expression !== undefined || def.formula !== undefined) ? [[name, JSON.stringify([def.expression, def.formula])] as const] : []));
  const out = new Set(sources.filter(([, s]) => /\b(?:today|now|daysFromNow|daysAgo)\s*\(/.test(s)).map(([n]) => n));
  for (let grew = true; grew; ) {
    grew = false;
    for (const [name, s] of sources) {
      if (out.has(name) || ![...out].some((c) => new RegExp(`\\b${c}\\b`).test(s))) continue;
      out.add(name);
      grew = true;
    }
  }
  return out;
}

/**
 * The figure one metric widget must show, computed over the card's seed rows
 * by the evaluator that computes the card's own truths, or why the seed alone
 * does not decide it.
 */
export function tieFigure(artifact: unknown, dashboard: Bag, widget: Bag, seed: Readonly<Record<string, readonly SeedRow[]>>, refused: ReadonlySet<string> = new Set()): TiedFigure {
  const dataset = str(widget.dataset) === undefined ? undefined : byName(artifact, 'datasets', widget.dataset as string);
  if (dataset === undefined) return { untied: 'it is bound to no dataset the build declares' };
  const measureName = Array.isArray(widget.values) ? str(widget.values[0]) : undefined;
  const measure = Array.isArray(dataset.measures) ? dataset.measures.find((m): m is Bag => isBag(m) && m.name === measureName) : undefined;
  if (measure === undefined) return { untied: `the dataset \`${String(dataset.name)}\` declares no measure \`${measureName ?? ''}\`` };
  const bindings = isBag(widget.filterBindings) ? widget.filterBindings : {};
  if (dashboard.dateRange !== undefined && bindings.dateRange !== false) return { untied: "it follows the dashboard's date range, which moves with today's date" };
  for (const f of Array.isArray(dashboard.globalFilters) ? dashboard.globalFilters.filter(isBag) : []) {
    if (f.defaultValue !== undefined && bindings[String(f.name)] !== false) return { untied: `it follows the dashboard's filter \`${String(f.name)}\`` };
  }
  const object = String(dataset.object);
  const rows = seed[object];
  if (rows === undefined || rows.length === 0) return { untied: `the card seeds no \`${object}\` row` };
  if (rows.some((r) => refused.has(`${object}/${r.id}`))) return { untied: `the app refused a seed row of \`${object}\`` };

  const filter: Filter[] = [];
  for (const c of [dataset.filter, measure.filter, widget.filter]) {
    const no = truthFilters(c, filter);
    if (no !== undefined) return { untied: `the seed evaluator does not read ${no}` };
  }
  const kind = str(measure.aggregate);
  if (kind !== 'count' && kind !== 'sum' && kind !== 'avg' && kind !== 'min' && kind !== 'max') return { untied: `the seed evaluator does not compute \`${kind ?? 'a derived measure'}\`` };
  const field = str(measure.field);
  if (kind !== 'count' && field === undefined) return { untied: `the measure \`${measureName}\` names no field` };
  const clock = clockFields(byName(artifact, 'objects', object));
  for (const f of [...filter.map((x) => x.field), ...(kind === 'count' ? [] : [field!])]) {
    if (clock.has(f)) return { untied: `it reads \`${f}\`, which the app computes from today's date` };
    if (!rows.some((r) => r[f] !== undefined)) return { untied: `the seed states no \`${f}\`` };
  }
  try {
    const truth = evaluateTruth((kind === 'count' ? { kind, filter } : { kind, field: field!, filter }) as Parameters<typeof evaluateTruth>[0], rows);
    return truth.kind === 'scalar' ? { value: truth.value } : { untied: 'it is not one figure' };
  } catch (e) {
    if (e instanceof TruthError) return { untied: e.message };
    throw e;
  }
}

/** A figure as a tile writes it (`$124,240.00`, `1.2M`, `(300)`, `35%`): its value and half its last place, or `undefined` when it holds no number. */
export function readFigure(text: string): { value: number; within: number; percent: boolean } | undefined {
  const m = /(\d[\d,]*)(\.\d+)?\s*([KMB万亿])?(?![A-Za-z])/.exec(text);
  if (!m) return undefined;
  const scale = { K: 1e3, M: 1e6, B: 1e9, 万: 1e4, 亿: 1e8 }[m[3] ?? ''] ?? 1;
  const magnitude = Number(`${m[1]!.replace(/,/g, '')}${m[2] ?? ''}`);
  const negative = /[-−(]/.test(text.slice(0, m.index));
  return { value: (negative ? -magnitude : magnitude) * scale, within: 0.5 * 10 ** -(m[2] ? m[2].length - 1 : 0) * scale, percent: /[%％]/.test(text) };
}

/** Does the tile show `truth`, to the last place it writes? A percentage may be stored as a fraction. */
export function showsFigure(text: string, truth: number): boolean {
  const shown = readFigure(text);
  if (!shown) return false;
  const near = (t: number) => Math.abs(shown.value - t) <= shown.within + 1e-9;
  return near(truth) || (shown.percent && near(truth * 100));
}

/** Every title a tile of this widget may carry: its own text, in any locale, and its translations. */
function titlesOf(artifact: unknown, dashboard: string, widget: Bag): Set<string> {
  const out = new Set<string>();
  if (typeof widget.title === 'string') out.add(widget.title.trim());
  else if (isBag(widget.title)) for (const t of Object.values(widget.title)) if (typeof t === 'string') out.add(t.trim());
  for (const t of resolveStackCollection(artifact, 'translations')) {
    if (!isBag(t)) continue;
    for (const data of t.locale !== undefined ? [t] : Object.values(t)) {
      let at: unknown = data;
      for (const k of ['dashboards', dashboard, 'widgets', String(widget.id), 'title']) at = isBag(at) ? at[k] : undefined;
      if (typeof at === 'string') out.add(at.trim());
    }
  }
  return out;
}

/** One question's truth that is a single figure: what a passing tile is matched to, by name, in its detail. */
export interface CardTruth {
  question: string;
  object: string;
  value: number;
}

/** The card's own single-figure truths, as the loader computed them. */
export const cardTruths = (scenario: LoadedScenario): CardTruth[] =>
  scenario.card.run.questions.flatMap((q) => {
    const t = scenario.truths[q.id];
    return t?.kind === 'scalar' ? [{ question: q.id, object: q.object, value: t.value }] : [];
  });

/** Judge the dashboard's metric tiles against the seed: one check per figure, and one for the dashboard when none could be compared. */
export function gradeFigures(artifact: unknown, dashboardName: string, tiles: readonly DashboardTile[], seed: Readonly<Record<string, readonly SeedRow[]>>, refused?: ReadonlySet<string>, truths: readonly CardTruth[] = []): CheckResult[] {
  const dashboard = byName(artifact, 'dashboards', dashboardName) ?? {};
  const metrics = (Array.isArray(dashboard.widgets) ? dashboard.widgets : []).filter((w): w is Bag => isBag(w) && w.type === 'metric');
  const out: CheckResult[] = [];
  for (const [i, widget] of metrics.entries()) {
    const id = str(widget.id) ?? `widget ${i + 1}`;
    const check = `screen-figure:${dashboardName}.${id}`;
    const tied = tieFigure(artifact, dashboard, widget, seed, refused);
    if ('untied' in tied) {
      out.push({ check, pass: false, notMeasured: `the seed does not decide the figure \`${id}\`: ${tied.untied}` });
      continue;
    }
    const titles = titlesOf(artifact, dashboardName, widget);
    const tile = tiles.find((t) => t.widget === id) ?? tiles.find((t) => t.widget === undefined && titles.has(t.title.trim()));
    if (!tile) out.push({ check, pass: false, detail: `the dashboard draws no figure for \`${id}\` (the seed makes it ${tied.value})` });
    else if (showsFigure(tile.value, tied.value)) {
      const object = byName(artifact, 'datasets', String(widget.dataset))?.object;
      const asked = truths.find((t) => t.object === object && t.value === tied.value);
      out.push({ check, pass: true, detail: `shows ${tile.value}, and the seed makes it ${tied.value}${asked ? `, the card's own truth \`${asked.question}\`` : ''}` });
    }
    else out.push({ check, pass: false, detail: `the figure \`${id}\` shows ${tile.value || 'nothing'}, and the seed makes it ${tied.value}` });
  }
  if (out.every((c) => c.notMeasured !== undefined)) {
    out.push({
      check: `screen-figure:${dashboardName}`,
      pass: false,
      detail: metrics.length === 0 ? `the dashboard \`${dashboardName}\` has no metric figure to compare with the seed` : `none of the ${metrics.length} figure(s) of the dashboard \`${dashboardName}\` could be compared with the seed`,
    });
  }
  return out;
}

// ── The create form ─────────────────────────────────────────────────────────

/** A field's type and whether a create must state it, as the build declares it. */
const fieldsOf = (artifact: unknown, object: string): Array<[string, Bag]> => {
  const fields = byName(artifact, 'objects', object)?.fields;
  return isBag(fields) ? Object.entries(fields).filter((e): e is [string, Bag] => isBag(e[1])) : [];
};

/** The objects whose rows are detail lines of `object`: a required `master_detail` child edited inline on it, on its own field or through the master's field group. */
export function lineObjects(artifact: unknown, object: string): string[] {
  const groups = byName(artifact, 'objects', object)?.fieldGroups;
  const grouped = new Set((Array.isArray(groups) ? groups : []).filter((g): g is Bag => isBag(g) && Boolean(g.inlineEdit)).map((g) => g.relatedList));
  return resolveStackCollection(artifact, 'objects').flatMap((o) => {
    const child = isBag(o) ? str(o.name) : undefined;
    if (child === undefined) return [];
    const inline = fieldsOf(artifact, child).some(([, f]) => f.type === 'master_detail' && f.reference === object && (Boolean(f.inlineEdit) || grouped.has(child)));
    return inline ? [child] : [];
  });
}

/** A seed row's cells as a person would type them, a text that must stay unique told apart from the row it is copied from. */
function typed(artifact: unknown, object: string, row: SeedRow | undefined): Record<string, string> {
  const nameField = str(byName(artifact, 'objects', object)?.nameField);
  const out: Record<string, string> = {};
  for (const [name, def] of fieldsOf(artifact, object)) {
    const v = row?.[name];
    if (v === undefined || v === null) continue;
    const text = String(v);
    const own = typeof v === 'string' && !/^\d{4}-\d{2}-\d{2}/.test(v) && (def.unique === true || name === nameField || name === 'name');
    out[name] = !own ? text : text.includes('@') ? `check.${text}` : `${text}-9`;
  }
  return out;
}

/** What to type into the create form of `object`, from the card's first row of it and of each of its lines. */
export function planForm(artifact: unknown, object: string, seed: Readonly<Record<string, readonly SeedRow[]>>): FormPlan {
  return {
    object,
    values: typed(artifact, object, seed[object]?.[0]),
    lines: lineObjects(artifact, object).map((child) => ({
      object: child,
      required: fieldsOf(artifact, child).filter(([, f]) => f.required === true && f.reference !== object).map(([n]) => n),
      values: typed(artifact, child, seed[child]?.[0]),
    })),
  };
}

/** The objects whose create form is checked: the main one, and the menu's first with detail lines when the main one has none. */
export function formObjects(artifact: unknown, main: string, app: string): string[] {
  if (lineObjects(artifact, main).length > 0) return [main];
  const withLines = menuEntries(artifact).filter((e) => e.app === app && e.type === 'object').map((e) => String(e.item.objectName)).find((o) => lineObjects(artifact, o).length > 0);
  return withLines === undefined ? [main] : [main, withLines];
}

const idsOf = (rows: ReadonlyArray<Record<string, unknown>>): Set<unknown> => new Set(rows.map((r) => r.id));

/** Fill in and save one create form, and prove by the app's own rows that the record, and a line of each detail object, is there. */
async function checkForm(input: ScreenCheckInput, base: string, object: string): Promise<CheckResult> {
  const { app, artifact, scenario, session } = input;
  const check = `screen-form:${object}`;
  const plan = planForm(artifact, object, scenario.card.run.seed);
  const watched = [object, ...plan.lines.map((l) => l.object)];
  const before = new Map<string, Set<unknown>>();
  for (const o of watched) before.set(o, idsOf((await app.listRows(o)).rows));
  const form = await session.create(`${base}/${seg(object)}`, plan);
  const said = form.messages.length > 0 ? `; the screen said: ${form.messages.join('; ')}` : '';
  if (form.problems.length > 0) return { check, pass: false, detail: `the create form of \`${object}\` could not be filled in: ${form.problems.join('; ')}${said}` };
  const added: string[] = [];
  const missing: string[] = [];
  for (const o of watched) {
    const n = (await app.listRows(o)).rows.filter((r) => !before.get(o)!.has(r.id)).length;
    (n > 0 ? added : missing).push(`${n} \`${o}\``);
  }
  return missing.length === 0
    ? { check, pass: true, detail: `saved ${added.join(' with ')}` }
    : { check, pass: false, detail: `the create form of \`${object}\` was filled in and sent, and the app holds ${missing.join(' and ')} new row(s)${said}` };
}

// ── The run ─────────────────────────────────────────────────────────────────

export interface ScreenCheckInput {
  /** The card with its names namespaced, as the app was seeded from it. */
  scenario: LoadedScenario;
  artifact: unknown;
  plan: ShotPlan;
  /** The Console path of the app the plan opened: `/_console/apps/<app>`. */
  base: string;
  app: Pick<AppHarness, 'listRows'>;
  session: ScreenSession;
  /** The seed rows the app refused, `<object>/<id>`. */
  refused: ReadonlySet<string>;
}

/** One check, a page that threw (a timeout, a closed page) included: it is a failure that says so, never a check left out. */
async function attempt(check: string, run: () => Promise<CheckResult | CheckResult[]>): Promise<CheckResult[]> {
  try {
    const r = await run();
    return Array.isArray(r) ? r : [r];
  } catch (e) {
    return [{ check, pass: false, detail: `the browser could not finish: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}` }];
  }
}

/** Every browser check on one booted app: the menu, then the dashboard's figures, then the forms, which write. */
export async function checkScreens(input: ScreenCheckInput): Promise<CheckResult[]> {
  const { artifact, base, plan, scenario, session, refused } = input;
  const seed = scenario.card.run.seed;
  const out: CheckResult[] = [];
  for (const entry of menuEntries(artifact).filter((e) => e.app === plan.app)) {
    const check = `screen-open:${entry.app}.${entry.id}`;
    const path = entryPath(base, entry);
    if (path === undefined) {
      out.push({ check, pass: false, notMeasured: `menu entry \`${entry.id}\` (type \`${entry.type}\`) opens no page of this app` });
      continue;
    }
    out.push(
      ...(await attempt(check, async () => {
        const object = str(entry.item.objectName);
        // A named view may keep rows only for the person signed in; the bare list and a report show the app's.
        const holdsRows = entry.type === 'report' || (entry.item.viewName === undefined && entry.item.filters === undefined && (seed[object ?? ''] ?? []).some((r) => !refused.has(`${object}/${r.id}`)));
        const why = openFailure(await session.read(path), holdsRows);
        return why === undefined ? { check, pass: true } : { check, pass: false, detail: `menu entry \`${entry.id}\` opens ${path}: ${why}` };
      })),
    );
  }
  const dashboard = plan.shots.find((s) => s.kind === 'dashboard')?.view;
  if (dashboard !== undefined) out.push(...(await attempt(`screen-figure:${dashboard}`, async () => gradeFigures(artifact, dashboard, await session.tiles(`${base}/dashboard/${seg(dashboard)}`), seed, refused, cardTruths(scenario)))));
  const main = plan.shots.find((s) => s.kind === 'list')?.object;
  if (main === undefined) out.push({ check: 'screen-form', pass: false, detail: 'the app has no main object whose create form could be opened' });
  else for (const object of formObjects(artifact, main, plan.app!)) out.push(...(await attempt(`screen-form:${object}`, () => checkForm(input, base, object))));
  return out;
}

/** Why an app whose screens were checked in the browser is not offered: one line per failed check; empty when none failed. */
export function browserFailures(checks: readonly CheckResult[]): string[] {
  return failedChecks(checks).map((c) => `${c.check}: ${c.detail ?? 'failed'}`);
}

/** `screens 262 passed`; `screens 262 passed, 2 not measured (…)`: an exported app has none that failed. */
export function screensText(screens: readonly CheckResult[]): string {
  const unmeasured = screens.filter((c) => c.notMeasured !== undefined);
  return `screens ${screens.filter((c) => c.pass).length} passed${unmeasured.length > 0 ? `, ${unmeasured.length} not measured (${unmeasured.map((c) => c.notMeasured).join('; ')})` : ''}`;
}

// ── The real browser ────────────────────────────────────────────────────────

/** The Console's page area, without its frame (the menu, the banners, the bell). */
const PAGE_AREA = '[data-testid="console-route"]';
/** The test ids the Console's error states carry: `list-error-state`, `error-screen`, `object-grid-datasource-error`, `metric-error`, `route-not-found`, `app-no-access-empty-state`. */
const ERROR_ID = '(?:^|-)(?:error|not-found|no-access|access-denied|load-failed)(?:-|$)';
const EMPTY_ID = '(?:^|-)empty-state$';

export interface PlaywrightScreenOptions {
  page: Page;
  /** Open a path under the app's origin and wait until it is quiet, as a shot does. */
  visit(path: string): Promise<PageReading>;
}

/** {@link ScreenSession} over a signed-in Playwright page. */
export function playwrightScreens({ page, visit }: PlaywrightScreenOptions): ScreenSession {
  // Raised between two visits: what the page being read threw, and what the app answered with a server error.
  let raised: string[] = [];
  page.on('pageerror', (e) => raised.push(`uncaught ${e.message.split('\n')[0]}`));
  page.on('response', (r) => {
    if (r.status() >= 500) raised.push(`HTTP ${r.status()} from ${new URL(r.url()).pathname}`);
  });

  /** What the page area draws. Written as text: it runs in the page, and this package compiles without the DOM's types. */
  const area = (): Promise<{ errors: string[]; empty: boolean; text: string }> =>
    page.evaluate(`(() => {
      const root = document.querySelector('${PAGE_AREA}') || document.querySelector('main') || document.body;
      const shown = (e) => e.getClientRects().length > 0;
      const marked = [...root.querySelectorAll('[data-testid]')].filter(shown);
      const like = (re) => marked.filter((e) => new RegExp(re).test(e.getAttribute('data-testid')));
      const errors = like('${ERROR_ID}');
      return {
        errors: errors.filter((e) => !errors.some((o) => o !== e && o.contains(e))).map((e) => (e.innerText || e.getAttribute('data-testid')).replace(/\\s+/g, ' ').trim().slice(0, 200)),
        empty: like('${EMPTY_ID}').length > 0,
        text: root.innerText || '',
      };
    })()`);

  /** Put a value in the one control inside `cell`; answers what stopped it. */
  const fill = async (cell: ReturnType<Page['locator']>, name: string, value: string | undefined): Promise<string | undefined> => {
    const lookup = cell.locator('[data-testid^="lookup-trigger"]');
    if ((await lookup.count()) > 0) {
      await lookup.first().click();
      const option = page.locator('[role="option"]').first();
      const opened = await option.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false);
      if (!opened) {
        await page.keyboard.press('Escape');
        return `\`${name}\` offers no record to choose`;
      }
      await option.click();
      return undefined;
    }
    const select = cell.locator('select');
    const trigger = cell.locator('button[role="combobox"]');
    if ((await trigger.count()) > 0) {
      if ((await select.count()) > 0 && (await select.first().inputValue()) !== '') return undefined;
      await trigger.first().click();
      const option = page.locator('[role="option"]').first();
      const opened = await option.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false);
      if (!opened) return `\`${name}\` offers no option to choose`;
      await option.click();
      return undefined;
    }
    if ((await cell.locator('[role="switch"], [role="checkbox"], input[type="checkbox"]').count()) > 0) return undefined;
    const input = cell.locator('input:not([type="hidden"]), textarea').first();
    if ((await input.count()) === 0) return `\`${name}\` is required and offers no control to fill in`;
    if ((await input.inputValue()) !== '') return undefined;
    if (value === undefined) return `\`${name}\` is required, and the card's first row states no value for it`;
    const [y, m, d] = value.slice(0, 10).split('-');
    const mask = (await input.getAttribute('placeholder')) ?? '';
    await input.fill(/YYYY/.test(mask) ? mask.replace('YYYY', y ?? '').replace('MM', m ?? '').replace('DD', d ?? '') : value);
    await page.keyboard.press('Tab');
    return undefined;
  };

  return {
    async read(path) {
      raised = [];
      const reading = await visit(path);
      const drawn = await area();
      return { ...reading, errors: [...new Set([...drawn.errors, ...raised])], empty: drawn.empty, text: drawn.text };
    },

    async tiles(path) {
      await visit(path);
      return page.evaluate(`[...document.querySelectorAll('[data-testid="dataset-metric-heading"]')].map((h) => {
        const figure = h.nextElementSibling;
        const id = h.closest('[data-widget-id]');
        const title = h.querySelector('[data-testid="dataset-metric-title"]') || h;
        return { ...(id ? { widget: id.getAttribute('data-widget-id') } : {}), title: title.innerText, value: figure ? figure.getAttribute('title') || figure.innerText : '' };
      })`);
    },

    async create(listPath, plan) {
      const problems: string[] = [];
      await visit(listPath);
      const add = page.locator('[data-testid="object-view-new-button"]').first();
      if ((await add.count()) === 0) return { problems: ['its list offers no New button'], messages: [] };
      await add.click();
      const first = page.locator(`[data-testid^="field:${plan.object}."]`).first();
      const opened = await first.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true, () => false);
      if (!opened) return { problems: ['the New button opened no form'], messages: (await area()).errors };
      // The form is in a dialog or on a page of its own.
      const dialog = page.locator('[role="dialog"]').filter({ has: first });
      const form = (await dialog.count()) > 0 ? dialog.last() : page.locator(PAGE_AREA);

      const required = form.locator(`[data-testid^="field:${plan.object}."]:has([data-required-marker="true"])`);
      const names = await required.evaluateAll((els) => els.map((e) => (e as unknown as { getAttribute(n: string): string | null }).getAttribute('data-field') ?? ''));
      for (const name of names) {
        const no = await fill(form.locator(`[data-testid="field:${plan.object}.${name}"]`), name, plan.values[name]);
        if (no !== undefined) problems.push(no);
      }
      for (const line of plan.lines) {
        const grid = form.locator(`[data-md-collection="${line.object}"]`);
        if ((await grid.count()) === 0) {
          problems.push(`it has no place to enter its lines (\`${line.object}\`)`);
          continue;
        }
        if ((await grid.locator('[data-grid-cell^="0:"]').count()) === 0) await grid.locator('[data-testid="line-items-add"]').click();
        await grid.locator('[data-grid-cell^="0:"]').first().waitFor({ state: 'visible', timeout: 10_000 });
        for (const name of line.required) {
          const cell = grid.locator(`[data-grid-cell="0:${name}"]`);
          // A field the grid does not draw is the platform's to fill or to refuse by name.
          if ((await cell.count()) === 0) continue;
          const no = await fill(cell, `${line.object}.${name}`, line.values[name]);
          if (no !== undefined) problems.push(no);
          // Choosing a record can fill in the cells beside it (a product's price).
          await page.waitForTimeout(1_000);
        }
      }
      if (problems.length > 0) return { problems, messages: [] };
      // A form with detail lines also holds a hidden submit button of its own.
      await form.locator('[data-testid="md-form-submit"], button[type="submit"]').filter({ visible: true }).last().click();
      await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
      await page.waitForTimeout(1_500);
      const messages: string[] = await page.evaluate(`[...new Set([...document.querySelectorAll('[data-sonner-toast], [role="alert"], [id$="-form-item-message"], [data-testid$="-error"]')].filter((e) => e.getClientRects().length > 0).map((e) => e.innerText.replace(/\\s+/g, ' ').trim()).filter(Boolean))].slice(0, 8)`);
      return { problems, messages };
    },
  };
}
