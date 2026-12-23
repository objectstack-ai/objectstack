// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The screens a person uses, read from the built artifact without a browser
 * (#43791). Three questions, each answered by one failing or passing check per
 * item, so a finding names what to fix:
 *
 *   - `screen-action:…`: no action a person is offered asks them to type raw
 *     JSON. An action is offered to a person when it declares any location
 *     the spec lists (`ACTION_LOCATIONS`: a toolbar, a row, a record page, a
 *     selection), or when a menu, a page or a view names it. An action with no
 *     location that nothing names is an agent's own, and may keep its JSON
 *     parameter.
 *   - `screen-menu:…`: every menu entry points at something the build holds.
 *   - `screen-chinese:…`: every label, option, help text and message a user of
 *     a Chinese Console reads is Chinese ({@link isChineseText}).
 *
 * Their verdict stands beside the Build half and is never part of its figure:
 * a round scored before these checks existed stays comparable.
 *
 * ## What the artifact is read as
 *
 * An artifact built on an older protocol spells a location its own way
 * (`list_toolbar`, now `list`), so the platform's forward conversion
 * (`applyArtifactForwardConversions`, the one the runtime's artifact door
 * runs) goes first, and locations are read in today's words only. The list of
 * translatable texts is the platform's too (`collectExpectedEntries`, what
 * `os i18n check` asks a translator for): a text that walk does not name is
 * not judged here.
 *
 * ## Texts that are not judged
 *
 *   - what a dataset and its members say in `description`: the build prompt
 *     states those word for word, in English;
 *   - a flow's own label and its steps' labels: the builder's text, which no
 *     user of the app reads (its screens, notices, refusals and approvals are
 *     judged);
 *   - the package's name and description, which name the gallery listing, and
 *     the platform's own metadata forms.
 *
 * Deterministic: no model call, no network (the cost ruling on cloud#3600).
 */

import { resolveStackCollection } from '@objectstack/core';
import { collectExpectedEntries, type ExpectedEntry } from '@objectstack/lint';
import { applyArtifactForwardConversions } from '@objectstack/metadata-core';
import { resolveDocLocale, resolveLocaleAmong } from '@objectstack/spec/system';
import { ACTION_LOCATIONS, deriveViewContainerObject, expandViewContainer } from '@objectstack/spec/ui';

import type { BuildLabels } from './build-labels.js';
import { PLATFORM_OBJECT_PREFIX, type CheckResult } from './scenario-score.js';

type Bag = Record<string, unknown>;

const isBag = (v: unknown): v is Bag => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const nameOf = (v: unknown): string | undefined => (isBag(v) ? str(v.name) : undefined);
const quote = (s: string): string => `"${s.length > 60 ? `${s.slice(0, 57)}...` : s}"`;

/** An authored label as one text: the string, or the first text of an inline locale map. */
function textOf(v: unknown): string | undefined {
  if (typeof v === 'string') return str(v);
  return isBag(v) ? Object.values(v).map(str).find((t) => t !== undefined) : undefined;
}

/** The artifact in today's protocol words; an artifact already in them is returned as it is. */
function current(artifact: unknown): unknown {
  return applyArtifactForwardConversions(artifact).definition;
}

// ── Actions ─────────────────────────────────────────────────────────────────

/**
 * The parameter types the action dialog asks for with a JSON editor: each
 * holds a structure and declares no shape for it, so the Console draws the
 * raw text (`ui/packages/fields/src/field-type-alias.ts` maps all four to
 * `field:object`).
 */
export const RAW_JSON_PARAM_TYPES: ReadonlySet<string> = new Set(['json', 'composite', 'record', 'repeater']);

interface DeclaredAction {
  object?: string;
  name: string;
  action: Bag;
}

/** Every action the build declares, once each: a compiled artifact carries an object's action both on the object and in `actions`. */
function declaredActions(artifact: unknown): DeclaredAction[] {
  const out = new Map<string, DeclaredAction>();
  const add = (raw: unknown, object?: string) => {
    const name = nameOf(raw);
    if (name === undefined) return;
    const key = `${object ?? ''} ${name}`;
    if (!out.has(key)) out.set(key, { ...(object ? { object } : {}), name, action: raw as Bag });
  };
  for (const o of resolveStackCollection(artifact, 'objects')) if (isBag(o) && Array.isArray(o.actions)) for (const a of o.actions) add(a, nameOf(o));
  for (const a of resolveStackCollection(artifact, 'actions')) add(a, isBag(a) ? str(a.objectName) : undefined);
  return [...out.values()];
}

/** The collections whose items a person sees, where an action can be drawn by name or written in place. */
const DRAWN_COLLECTIONS = ['apps', 'pages', 'views', 'dashboards'] as const;

/**
 * What the drawn collections hold about actions: every name written under a key
 * that speaks of actions (`actions`, `rowActions`, `runAction`, `actionName`),
 * and every action written in place with its own `params`.
 */
function drawnActions(artifact: unknown): { names: Map<string, string>; inline: Array<{ where: string; action: Bag }> } {
  const names = new Map<string, string>();
  const inline: Array<{ where: string; action: Bag }> = [];
  const walk = (value: unknown, where: string, underAction: boolean): void => {
    if (typeof value === 'string') {
      if (underAction && !names.has(value)) names.set(value, where);
      return;
    }
    if (Array.isArray(value)) {
      for (const v of value) walk(v, where, underAction);
      return;
    }
    if (!isBag(value)) return;
    if (underAction && Array.isArray(value.params)) inline.push({ where, action: value });
    for (const [k, v] of Object.entries(value)) {
      const speaks = /action/i.test(k);
      // Below an action entry only the entry's own name names an action.
      if (speaks || typeof v === 'object') walk(v, where, speaks);
      else if (underAction && k === 'name') walk(v, where, true);
    }
  };
  for (const key of DRAWN_COLLECTIONS) {
    for (const item of resolveStackCollection(artifact, key)) walk(item, `${key.slice(0, -1)} \`${nameOf(item) ?? '(unnamed)'}\``, false);
  }
  return { names, inline };
}

/** Each parameter's type, a field-backed one's (`{ field }`) read off the field it is. */
function paramsOf(action: Bag, object: string | undefined, fieldType: (object: string, field: string) => string | undefined): Array<{ name: string; type?: string }> {
  if (!Array.isArray(action.params)) return [];
  return action.params.filter(isBag).map((p) => {
    const field = str(p.field);
    const on = str(p.objectOverride) ?? object;
    return {
      name: str(p.name) ?? field ?? '(unnamed)',
      type: str(p.type) ?? (field !== undefined && on !== undefined ? fieldType(on, field) : undefined),
    };
  });
}

/** One check per action a person is offered, failing once per parameter that asks for raw JSON. */
export function gradePersonActions(built: unknown): CheckResult[] {
  const artifact = current(built);
  const types = new Map<string, string>();
  for (const o of resolveStackCollection(artifact, 'objects')) {
    if (!isBag(o) || !isBag(o.fields)) continue;
    for (const [f, def] of Object.entries(o.fields)) if (isBag(def) && typeof def.type === 'string') types.set(`${nameOf(o)}.${f}`, def.type);
  }
  const drawn = drawnActions(artifact);
  const out: CheckResult[] = [];
  const judge = (id: string, label: string | undefined, where: string, params: Array<{ name: string; type?: string }>) => {
    const raw = params.filter((p) => p.type !== undefined && RAW_JSON_PARAM_TYPES.has(p.type));
    if (raw.length === 0) out.push({ check: `screen-action:${id}`, pass: true });
    for (const p of raw) {
      out.push({
        check: `screen-action:${id}.${p.name}`,
        pass: false,
        detail: `action \`${id}\`${label ? ` (${quote(label)})` : ''} is offered to a person ${where} and asks for raw JSON in its parameter \`${p.name}\` (type \`${p.type}\`)`,
      });
    }
  };
  for (const { object, name, action } of declaredActions(artifact)) {
    const locations = Array.isArray(action.locations) ? action.locations.filter((l): l is string => (ACTION_LOCATIONS as readonly unknown[]).includes(l)) : [];
    const named = drawn.names.get(name);
    if (locations.length === 0 && named === undefined) continue;
    const where = locations.length > 0 ? `at ${locations.map((l) => `\`${l}\``).join(', ')}` : `on the ${named}`;
    judge(name, textOf(action.label), where, paramsOf(action, object, (o, f) => types.get(`${o}.${f}`)));
  }
  for (const { where, action } of drawn.inline) judge(str(action.name) ?? `${where} (inline)`, textOf(action.label), `on the ${where}`, paramsOf(action, str(action.objectName), (o, f) => types.get(`${o}.${f}`)));
  return out;
}

// ── The menu ────────────────────────────────────────────────────────────────

/** Every list view the build declares: `{ object, name: '<object>.<key>', type }`, in declaration order, containers expanded by the spec's own composer. */
export function declaredListViews(artifact: unknown): Array<{ object: string; name: string; type: string }> {
  const out: Array<{ object: string; name: string; type: string }> = [];
  for (const raw of resolveStackCollection(artifact, 'views')) {
    if (typeof raw !== 'object' || raw === null) continue;
    const item = raw as Record<string, unknown>;
    if ('list' in item || 'listViews' in item) {
      // The platform's one spelling of a container's binding (a built container usually carries no `object` of its own).
      const object = deriveViewContainerObject(item);
      if (!object) continue;
      for (const v of expandViewContainer(object, item)) {
        if (v.viewKind !== 'list') continue;
        const type = (v.config as { type?: unknown } | undefined)?.type;
        out.push({ object, name: v.name, type: typeof type === 'string' ? type : 'grid' });
      }
    } else if (typeof item.type === 'string' && typeof item.name === 'string' && typeof item.object === 'string') {
      out.push({ object: item.object, name: item.name.includes('.') ? item.name : `${item.object}.${item.name}`, type: item.type });
    }
  }
  return out;
}

/** One entry of an app's menu, groups opened. */
export interface MenuEntry {
  app: string;
  /** The entry's `id`, else its place in the menu. */
  id: string;
  type: string;
  item: Record<string, unknown>;
}

/** Every entry of every app's menu, in menu order; a group is not an entry, its children are. */
export function menuEntries(artifact: unknown): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const app of resolveStackCollection(artifact, 'apps')) {
    if (!isBag(app)) continue;
    const walk = (items: unknown): void => {
      if (!Array.isArray(items)) return;
      for (const item of items) {
        if (!isBag(item)) continue;
        const type = str(item.type) ?? '(no type)';
        if (type !== 'group' && type !== 'separator') out.push({ app: nameOf(app) ?? '(unnamed app)', id: str(item.id) ?? `entry ${out.length + 1}`, type, item });
        walk(item.children);
      }
    };
    walk(app.navigation);
    if (Array.isArray(app.areas)) for (const area of app.areas) if (isBag(area)) walk(area.navigation);
  }
  return out;
}

/** What each menu entry type names, and the collection that must hold it. */
const MENU_TARGETS: Readonly<Record<string, ReadonlyArray<{ key: string; kind: string; collection: string }>>> = {
  object: [{ key: 'objectName', kind: 'object', collection: 'objects' }],
  dashboard: [{ key: 'dashboardName', kind: 'dashboard', collection: 'dashboards' }],
  page: [{ key: 'pageName', kind: 'page', collection: 'pages' }],
  report: [{ key: 'reportName', kind: 'report', collection: 'reports' }],
  doc: [
    { key: 'doc', kind: 'doc', collection: 'docs' },
    { key: 'book', kind: 'book', collection: 'books' },
  ],
};

/**
 * One check per menu entry that names something in the build: the entry's
 * object, dashboard, page, report, doc or book is there, and so are the list
 * view and the action it names. An entry that opens a platform object
 * (`sys_…`) names nothing this build can show, so it is not measured; a link
 * or a component entry names no build item and raises no check.
 */
export function gradeMenuTargets(built: unknown): CheckResult[] {
  const artifact = current(built);
  const names = (key: string) => new Set(resolveStackCollection(artifact, key).map(nameOf).filter((n): n is string => n !== undefined));
  const views = new Set(declaredListViews(artifact).map((v) => v.name));
  const actions = new Set(declaredActions(artifact).map((a) => a.name));
  // An object's own `listViews` are list views of it too.
  for (const o of resolveStackCollection(artifact, 'objects')) if (isBag(o) && isBag(o.listViews)) for (const k of Object.keys(o.listViews)) views.add(`${nameOf(o)}.${k}`);

  const out: CheckResult[] = [];
  for (const { app, id, type, item } of menuEntries(artifact)) {
    const missing: string[] = [];
    let targets = 0;
    let platform: string | undefined;
    for (const { key, kind, collection } of MENU_TARGETS[type] ?? []) {
      const target = str(item[key]);
      if (target === undefined) continue;
      targets++;
      if (names(collection).has(target)) continue;
      if (kind === 'object' && PLATFORM_OBJECT_PREFIX.test(target)) platform = target;
      else missing.push(`${kind} \`${target}\``);
    }
    const object = str(item.objectName);
    const view = str(item.viewName);
    if (type === 'object' && view !== undefined && platform === undefined) {
      targets++;
      if (view !== 'all' && !views.has(view.includes('.') ? view : `${object}.${view}`)) missing.push(`list view \`${view}\` of \`${object}\``);
    }
    const action = str(item.runAction) ?? (isBag(item.actionDef) ? str(item.actionDef.actionName) : undefined);
    if (action !== undefined) {
      targets++;
      if (!actions.has(action)) missing.push(`action \`${action}\``);
    }
    const check = `screen-menu:${app}.${id}`;
    if (missing.length > 0) out.push({ check, pass: false, detail: `menu entry \`${id}\` of app \`${app}\` opens ${missing.join(' and ')}, which the build does not declare` });
    else if (platform !== undefined) out.push({ check, pass: false, notMeasured: `menu entry \`${id}\` of app \`${app}\` opens the platform's own object \`${platform}\`, which no build declares` });
    else if (targets > 0) out.push({ check, pass: true });
  }
  return out;
}

// ── The language ────────────────────────────────────────────────────────────

/** Text that is not words in any language: template slots, links, addresses and machine names. */
const NOT_WORDS = /\{\{[^}]*\}\}|\$?\{[^}]*\}|https?:\/\/\S+|\S+@\S+\.\S+|\b[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+\b/g;
/** A run of Latin letters that is a code (`SKU`, `ID`, `USD`) or a unit (`kg`, `cm`), which Chinese text writes as it is. */
const CODE_OR_UNIT = /^(?:[A-Z]{1,5}s?|[a-z]{1,2})$/;

/**
 * Is this text Chinese? It is when it has more Chinese characters than English
 * words, or no English word at all, where an all-capital code (`SKU`, `ID`,
 * `USD`), a short unit (`kg`), a template slot, a link and a machine name are
 * not words.
 *
 * So `客户编号 (SKU)`, `Stripe 付款`, `USD` and `%` are Chinese text, and
 * `Order Date`, `No` and `新建 Sales Order` are not.
 */
export function isChineseText(text: string): boolean {
  const bare = text.replace(NOT_WORDS, ' ');
  const words = (bare.match(/[A-Za-z]+(?:['’][A-Za-z]+)?/g) ?? []).filter((w) => !CODE_OR_UNIT.test(w)).length;
  const han = (bare.match(/\p{Script=Han}/gu) ?? []).length;
  return words === 0 || han > words;
}

/** The locale a Chinese user's Console runs in. */
const CHINESE = 'zh-CN';

/** Is this entry the prompt's own English, the builder's, or the platform's: text the check does not judge (the header lists them). */
function notJudged({ path }: Pick<ExpectedEntry, 'path'>): boolean {
  const [group] = path;
  const last = path[path.length - 1];
  if (group === 'metadataForms' || group === 'packages') return true;
  if (group === 'datasets') return last === 'description';
  return group === 'flows' && last === 'label' && (path.length === 3 || path[2] === 'nodes');
}

/** What the build's translations say in Chinese, by address. */
function chineseBundle(artifact: unknown): (path: readonly string[]) => string | undefined {
  const byLocale = new Map<string, Bag[]>();
  const add = (locale: string, data: unknown) => {
    if (isBag(data)) byLocale.set(locale, [...(byLocale.get(locale) ?? []), data]);
  };
  for (const t of resolveStackCollection(artifact, 'translations')) {
    if (!isBag(t)) continue;
    // A `translation` item carries its locale beside its groups; a bundle is keyed by locale.
    if (typeof t.locale === 'string') add(t.locale, t);
    else for (const [locale, data] of Object.entries(t)) add(locale, data);
  }
  const locale = resolveLocaleAmong(CHINESE, [...byLocale.keys()]);
  const bundles = locale === undefined ? [] : byLocale.get(locale)!;
  return (path) => {
    for (const b of bundles) {
      let at: unknown = b;
      for (const seg of path) at = isBag(at) ? at[seg] : undefined;
      if (str(at) !== undefined) return at as string;
    }
    return undefined;
  };
}

/** The text a Chinese user reads at one entry: its Chinese translation, else what the item itself says, else the name the Console falls back to. */
function shownInChinese(entry: ExpectedEntry, bundle: (path: readonly string[]) => string | undefined): string | undefined {
  const translated = bundle(entry.path) ?? (entry.fallbackPath ? bundle(entry.fallbackPath) : undefined);
  if (translated !== undefined) return translated;
  if (entry.inlineLocales) {
    const tags = Object.keys(entry.inlineLocales);
    const tag = resolveLocaleAmong(CHINESE, tags) ?? resolveLocaleAmong('en', tags) ?? tags[0];
    if (tag !== undefined) return entry.inlineLocales[tag];
  }
  return entry.inline ?? entry.sourceValue;
}

/** Every translatable text of a build in today's words, and what its Chinese translations say by address. */
function buildTexts(artifact: unknown): { entries: ExpectedEntry[]; bundle: (path: readonly string[]) => string | undefined } {
  // The walk reads plain collections; a multi-package artifact carries them per package.
  const stack: Bag = { ...(isBag(artifact) ? artifact : {}) };
  for (const key of ['objects', 'objectExtensions', 'actions', 'apps', 'dashboards', 'pages', 'views', 'forms', 'datasets', 'picklists', 'reports', 'permissions', 'positions', 'capabilities', 'books', 'mappings', 'flows', 'hooks']) {
    const items = resolveStackCollection(artifact, key);
    if (items.length > 0) stack[key] = items;
  }
  return { entries: collectExpectedEntries(stack), bundle: chineseBundle(artifact) };
}

/**
 * What the build calls each of its objects and dataset measures: its own label
 * (every language of an inline one), an object's plural label, and the Chinese
 * translation of each. The graders read an answer's citation by them
 * (`build-labels.ts`). `undefined` when the build labels none.
 */
export function buildLabelsOf(built: unknown): BuildLabels | undefined {
  const { entries, bundle } = buildTexts(current(built));
  const objects: Record<string, string[]> = {};
  const measures: Record<string, string[]> = {};
  for (const e of entries) {
    const [group, name, ...rest] = e.path;
    const at = rest.join('.');
    const [into, key] =
      group === 'objects' && (at === 'label' || at === 'pluralLabel') ? [objects, name!] : group === 'datasets' && rest.length === 3 && rest[0] === 'measures' && rest[2] === 'label' ? [measures, `${name}.${rest[1]}`] : [];
    if (into === undefined) continue;
    const said = [e.inline, ...Object.values(e.inlineLocales ?? {}), bundle(e.path)].map(str).filter((t): t is string => t !== undefined);
    if (said.length > 0) into[key!] = [...new Set([...(into[key!] ?? []), ...said])];
  }
  return Object.keys(objects).length + Object.keys(measures).length > 0 ? { objects, measures } : undefined;
}

/**
 * One check per text a Chinese user of the app reads, failing where it is not
 * Chinese. The detail names the text's address (`objects.<object>.fields.<field>.label`)
 * and what the screen says there.
 */
export function gradeChineseTexts(built: unknown): CheckResult[] {
  const artifact = current(built);
  const { entries, bundle } = buildTexts(artifact);
  const out = new Map<string, CheckResult>();
  const judge = (address: string, text: string | undefined) => {
    const check = `screen-chinese:${address}`;
    if (text === undefined || out.has(check)) return;
    out.set(check, isChineseText(text) ? { check, pass: true } : { check, pass: false, detail: `\`${address}\` reads ${quote(text)}` });
  };
  for (const entry of entries) if (!notJudged(entry)) judge(entry.path.join('.'), shownInChinese(entry, bundle));
  for (const doc of resolveStackCollection(artifact, 'docs')) {
    if (nameOf(doc) === undefined) continue;
    const zh = resolveDocLocale(doc as Parameters<typeof resolveDocLocale>[0], CHINESE);
    judge(`docs.${nameOf(doc)}.label`, str(zh.label) ?? nameOf(doc));
  }
  return [...out.values()];
}

// ── The verdict ─────────────────────────────────────────────────────────────

/** The parts of the screens verdict, in the order it states them. */
export const SCREEN_PARTS = ['actions', 'menu', 'chinese'] as const;
export type ScreenPart = (typeof SCREEN_PARTS)[number];

/** What the build's screens were judged on: every check of a part, or why the part was not judged. */
export interface ScreensScore {
  actions: CheckResult[];
  menu: CheckResult[];
  /** The language checks; one not-measured check when the build was not asked for Chinese. */
  chinese: CheckResult[];
}

/** Why the language is not judged on a build whose prompt did not ask for it. */
export const CHINESE_NOT_ASKED = 'the build was not asked for Chinese (`--lang zh`)';

/**
 * Judge the screens of one built artifact. `chinese`: judge the language too;
 * a run judges it only when it asked the author for Chinese, the gallery
 * exporter always.
 */
export function scoreScreens(artifact: unknown, opts: { chinese: boolean }): ScreensScore {
  return {
    actions: gradePersonActions(artifact),
    menu: gradeMenuTargets(artifact),
    chinese: opts.chinese ? gradeChineseTexts(artifact) : [{ check: 'screen-chinese', pass: false, notMeasured: CHINESE_NOT_ASKED }],
  };
}

/** The checks that failed: measured, and not a pass. */
export const failedChecks = (checks: readonly CheckResult[]): CheckResult[] => checks.filter((c) => !c.pass && c.notMeasured === undefined);

/** How many failures of one part a line names before it counts the rest. */
const NAMED = 12;

/** One line per part that failed, naming its items; a long list is cut and counted, never cut silently. */
export function screenFailures(score: ScreensScore): string[] {
  const lead: Record<ScreenPart, string> = {
    actions: 'asked a person for raw JSON',
    menu: 'menu entries that open nothing',
    chinese: 'texts that are not Chinese',
  };
  const out: string[] = [];
  for (const part of SCREEN_PARTS) {
    const failed = failedChecks(score[part]);
    if (failed.length === 0) continue;
    const rest = failed.length - NAMED;
    out.push(`${lead[part]} (${failed.length}): ${failed.slice(0, NAMED).map((c) => c.detail ?? c.check).join('; ')}${rest > 0 ? `; and ${rest} more` : ''}`);
  }
  return out;
}
