// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37607 — the curated page, report and dashboard inspectors render
 * the bundled spec form through this console's `metadataForms` overlay (and
 * the view column inspector the `columns` row of the view form, #41738), and
 * that overlay named a select's rows but not its options: under zh-CN the page
 * Type, the page Record action and the report and dashboard Default Period
 * selects listed English choices beside Chinese labels.
 *
 * The option names now ride in the same overlay (`options: { <value>: … }`,
 * the slot `resolveMetadataFormLabels` reads). They are copied from the
 * platform's canonical zh-CN pack, the one `/api/v1/meta/types` localizes the
 * same forms with, so this file pins:
 *
 *  1. the copies cannot drift from the pack: each option map in
 *     `ZH_CN_SPEC_FORMS` equals the pack's map byte for byte, and every option
 *     each of these selects renders under zh-CN reads the pack's name (the
 *     dashboard's map lives in `./metadata-form-i18n.ts`, so it is pinned
 *     through the form it renders);
 *  2. the pack names options on no other row of these forms, so a new one is
 *     copied here rather than missed (the column's align, pinned and summary
 *     selects joined with #42078, the sort directions with #39768);
 *  3. per form, one zh-CN option name reaches the form the inspector renders;
 *  4. CONTROL: under en the same option keeps the spec's English.
 *
 * objectstack#39768 — the menu link's `target` values (`_self`, `_blank`) are
 * the ones a form option cannot hold, as its value has to start with a
 * lower-case letter. The Studio string table names them instead, and the last
 * block holds every language it carries to a name for each.
 */

// The column inspector's SchemaForm reaches these dynamic imports; their first
// load is paid at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import { describe, it, expect } from 'vitest';
import { METADATA_FORM_REGISTRY, type TranslationData } from '@objectstack/spec/system';
import { ChartTypeSchema, UrlNavItemSchema } from '@objectstack/spec/ui';
import { STUDIO_LANGUAGE_CODES, loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { CHART_TYPE_NAME_KEY, translateEnumOption } from './i18n.js';
import type { FormViewSpec } from './SchemaForm.js';
import { getPageForm } from './page-schema.js';
import { getReportForm } from './report-schema.js';
import { getDashboardForm } from './dashboard-schema.js';
import { getViewForm } from './view-schema.js';
import { getListColumnForm } from './inspectors/ViewColumnInspector.js';
import { ZH_CN_SPEC_FORMS } from './metadata-form-zh-cn.js';
import { localizeMetadataForm } from './metadata-form-i18n.js';

type FormsTable = NonNullable<TranslationData['metadataForms']>;

// The platform pack, read from the checkout's source (a data-only module whose
// one import is type-only). The specifier is built at run time so neither the
// type checker nor the bundler treats it as a dependency of this package.
const PLATFORM_PACK = new URL(
  '../../../../../../packages/platform-objects/src/apps/translations/zh-CN.metadata-forms.generated.ts',
  import.meta.url,
).href;
const { zhCNMetadataForms: platform } = (await import(/* @vite-ignore */ PLATFORM_PACK)) as {
  zhCNMetadataForms: FormsTable;
};

/**
 * The whole view form. `getViewForm` leaves out the rows the view inspector
 * draws itself, `data` among them; the generic form still draws that row.
 */
const getWholeViewForm = (locale: string) =>
  localizeMetadataForm(
    METADATA_FORM_REGISTRY.view as unknown as Record<string, unknown>,
    'view',
    locale,
  ) as unknown as FormViewSpec | undefined;

/** Every `[type, fieldPath, options]` row of a forms table that names options. */
function optionRows(table: FormsTable): Array<[string, string, Record<string, unknown>]> {
  const rows: Array<[string, string, Record<string, unknown>]> = [];
  for (const [type, entry] of Object.entries(table)) {
    for (const [path, field] of Object.entries((entry as any)?.fields ?? {})) {
      const options = (field as any)?.options;
      if (options && typeof options === 'object') rows.push([type, path, options]);
    }
  }
  return rows;
}

/** The option list of the field at `path` (dot path from the root of `form`). */
function optionsAt(form: FormViewSpec | undefined, path: string): Array<{ value: unknown; label?: unknown }> {
  const [head, ...rest] = path.split('.');
  for (const section of form?.sections ?? []) {
    for (const field of (section.fields ?? []) as any[]) {
      if (typeof field === 'string' || field?.field !== head) continue;
      let node = field;
      for (const seg of rest) node = (node?.fields ?? []).find((c: any) => typeof c !== 'string' && c?.field === seg);
      if (Array.isArray(node?.options)) return node.options;
    }
  }
  throw new Error(`no options at ${path}`);
}

const labelOf = (form: FormViewSpec | undefined, path: string, value: string) =>
  optionsAt(form, path).find((o) => o.value === value)?.label;

/**
 * The selects the platform pack names options for, on these forms: the
 * pack's path, the form the console renders it in, and the path in that form
 * (the column inspector's form is the `columns` row's children, so its path
 * drops the `columns.` head).
 */
const ROWS: Array<[type: string, path: string, form: (locale: string) => FormViewSpec | undefined, formPath: string]> = [
  ['page', 'type', getPageForm, 'type'],
  ['page', 'interfaceConfig.recordAction', getPageForm, 'interfaceConfig.recordAction'],
  ['report', 'dateRange.defaultRange', getReportForm, 'dateRange.defaultRange'],
  ['dashboard', 'dateRange.defaultRange', getDashboardForm, 'dateRange.defaultRange'],
  ['view', 'columns.prefix.type', getListColumnForm, 'prefix.type'],
  ['view', 'columns.align', getListColumnForm, 'align'],
  ['view', 'columns.pinned', getListColumnForm, 'pinned'],
  ['view', 'columns.summary', getListColumnForm, 'summary'],
  ['view', 'sort.order', getViewForm, 'sort.order'],
  ['page', 'interfaceConfig.sort.order', getPageForm, 'interfaceConfig.sort.order'],
  ['report', 'order.direction', getReportForm, 'order.direction'],
  ...([
    ['page', 'interfaceConfig.addRecord.position', getPageForm],
    ['report', 'chart.series.yAxis', getReportForm],
    ['report', 'chart.series.variant', getReportForm],
    ['report', 'chart.annotations.type', getReportForm],
    ['report', 'chart.annotations.axis', getReportForm],
    ['report', 'chart.annotations.style', getReportForm],
    ['view', 'data.provider', getWholeViewForm],
    ['view', 'kanban.summary.type', getViewForm],
    ['view', 'gantt.viewMode', getViewForm],
    ['view', 'gantt.summaryExtent', getViewForm],
    ['view', 'gallery.coverFit', getViewForm],
    ['view', 'gallery.cardSize', getViewForm],
    ['view', 'chart.chartType', getViewForm],
    ['view', 'addRecord.position', getViewForm],
  ] as const).map(([type, path, form]): (typeof ROWS)[number] => [type, path, form, path]),
];

describe('#37607 — curated inspectors name a select’s options under zh-CN', () => {
  it('the spec-forms table copies exactly the platform pack’s option maps, byte for byte', () => {
    const rows = optionRows(ZH_CN_SPEC_FORMS);
    expect(rows.map(([type, path]) => `${type}:${path}`).sort()).toEqual(
      [
        'page:type',
        'page:interfaceConfig.recordAction',
        'report:dateRange.defaultRange',
        'view:columns.prefix.type',
        'view:columns.align',
        'view:columns.pinned',
        'view:columns.summary',
        'view:sort.order',
        'page:interfaceConfig.sort.order',
        'report:order.direction',
        'page:interfaceConfig.addRecord.position',
        'report:chart.series.yAxis',
        'report:chart.series.variant',
        'report:chart.annotations.type',
        'report:chart.annotations.axis',
        'report:chart.annotations.style',
        'view:data.provider',
        'view:kanban.summary.type',
        'view:gantt.viewMode',
        'view:gantt.summaryExtent',
        'view:gallery.coverFit',
        'view:gallery.cardSize',
        'view:chart.chartType',
        'view:addRecord.position',
      ].sort(),
    );
    for (const [type, path, options] of rows) {
      const source = (platform as any)[type]?.fields?.[path]?.options;
      expect(source, `${type}.${path} has no options in the platform pack`).toBeDefined();
      expect(JSON.stringify(options), `${type}.${path}`).toBe(JSON.stringify(source));
    }
  });

  it('the platform pack names options on no other row of these forms', () => {
    const named = ['page', 'report', 'dashboard', 'view'].flatMap((type) =>
      optionRows({ [type]: (platform as any)[type] } as FormsTable).map(([t, path]) => `${t}:${path}`),
    );
    expect(named.sort()).toEqual(ROWS.map(([type, path]) => `${type}:${path}`).sort());
  });

  it.each(ROWS)('%s %s: every zh-CN option reads the platform pack’s name', (type, path, form, formPath) => {
    const source = (platform as any)[type].fields[path].options as Record<string, string>;
    const offered = optionsAt(form('zh-CN'), formPath);
    expect(offered.length).toBeGreaterThan(0);
    for (const option of offered) {
      expect(source[String(option.value)], `${type}.${path} option ${String(option.value)}`).toBeDefined();
      expect(option.label, `${type}.${path} option ${String(option.value)}`).toBe(source[String(option.value)]);
    }
  });

  it('one named zh-CN option per form', () => {
    expect(labelOf(getPageForm('zh-CN'), 'type', 'record')).toBe('记录页');
    expect(labelOf(getPageForm('zh-CN'), 'interfaceConfig.recordAction', 'drawer')).toBe('抽屉（右侧预览）');
    expect(labelOf(getReportForm('zh-CN'), 'dateRange.defaultRange', 'this_quarter')).toBe('本季度');
    expect(labelOf(getDashboardForm('zh-CN'), 'dateRange.defaultRange', 'last_30_days')).toBe('近 30 天');
    expect(labelOf(getListColumnForm('zh-CN'), 'prefix.type', 'badge')).toBe('徽标');
    expect(labelOf(getListColumnForm('zh-CN'), 'align', 'center')).toBe('居中');
    expect(labelOf(getListColumnForm('zh-CN'), 'pinned', 'left')).toBe('左侧');
    expect(labelOf(getListColumnForm('zh-CN'), 'summary', 'count_empty')).toBe('空值数');
    expect(labelOf(getViewForm('zh-CN'), 'sort.order', 'desc')).toBe('降序');
  });

  it('CONTROL — under en the same options keep the spec’s English', () => {
    expect(labelOf(getPageForm('en-US'), 'type', 'record')).toBe('Record page');
    expect(labelOf(getReportForm('en-US'), 'dateRange.defaultRange', 'this_quarter')).toBe('This quarter');
    expect(labelOf(getDashboardForm('en-US'), 'dateRange.defaultRange', 'last_30_days')).toBe('Last 30 days');
    expect(labelOf(getListColumnForm('en-US'), 'prefix.type', 'badge')).toBe('Badge');
    expect(labelOf(getListColumnForm('en-US'), 'align', 'center')).toBe('Center');
    expect(labelOf(getListColumnForm('en-US'), 'summary', 'count_empty')).toBe('Count empty');
    expect(labelOf(getViewForm('en-US'), 'sort.order', 'desc')).toBe('Descending');
  });
});

describe('#44768 / #44778 — the agent and page rows say what the platform pack says', () => {
  const own = ZH_CN_SPEC_FORMS as Record<string, any>;
  const pack = platform as Record<string, any>;

  it('the agent form is named 智能体, the definition a builder edits, and no row says 代理', () => {
    expect(own.agent.label).toBe('AI 智能体');
    expect(own.agent.label).toBe(pack.agent.label);
    expect(JSON.stringify(own.agent)).not.toContain('代理');
  });

  it('the page type help, the interface section and its config read as in the pack', () => {
    expect(own.page.sections.interface).toEqual(pack.page.sections.interface);
    for (const path of ['type', 'interfaceConfig', 'interfaceConfig.appearance']) {
      expect(own.page.fields[path], path).toEqual(pack.page.fields[path]);
    }
  });

  it('no page row names another product, the English page kind or an English visualization', () => {
    expect(JSON.stringify(own.page)).toContain('界面（列表页）');
    const strings: string[] = [];
    // Values only: a key such as `interfaceConfig` is the property's own name.
    JSON.stringify([own.page.sections, own.page.fields], (_key, v) => (typeof v === 'string' ? (strings.push(v), v) : v));
    expect(strings.length).toBeGreaterThan(30);
    expect(strings.filter((v) => /Airtable|\bInterface\b|grid|kanban|calendar/i.test(v))).toEqual([]);
  });
});

describe('#45707 — the rows of the nested settings read in Chinese, as the platform pack words them', () => {
  const rows = (fields: readonly unknown[] | undefined, prefix = ''): string[] =>
    (fields ?? []).flatMap((entry) => {
      const { field, fields: children } = entry as { field: string; fields?: unknown[] };
      return [`${prefix}${field}`, ...rows(children, `${prefix}${field}.`)];
    });

  it.each([
    ['page', 'interfaceConfig', getPageForm],
    ['page', 'aria', getPageForm],
    ['report', 'chart', getReportForm],
    ['view', 'data', getWholeViewForm],
    ['view', 'kanban', getViewForm],
    ['view', 'calendar', getViewForm],
    ['view', 'gantt', getViewForm],
    ['view', 'gallery', getViewForm],
    ['view', 'timeline', getViewForm],
    ['view', 'chart', getViewForm],
  ] as const)('%s: every row under `%s` is the pack’s row', (type, root, getForm) => {
    const declared = (getForm('en-US')?.sections ?? []).flatMap((s) => rows(s.fields as unknown[]));
    const nested = declared.filter((path) => path.startsWith(`${root}.`));
    expect(nested.length).toBeGreaterThan(2);
    for (const path of nested) {
      const pack = (platform as any)[type].fields[path];
      expect(pack?.label, `${type}.${path} is not in the platform pack`).toBeTruthy();
      expect((ZH_CN_SPEC_FORMS as any)[type].fields[path], `${type}.${path}`).toEqual(pack);
    }
  });
});

describe('#45707 — a chart type reads its name in every language of the string table', () => {
  it('names every type the spec declares, and no other', () => {
    expect(Object.keys(CHART_TYPE_NAME_KEY).sort()).toEqual([...ChartTypeSchema.options].sort());
  });

  it.each([...STUDIO_LANGUAGE_CODES])('%s: each its own name', async (language) => {
    const catalogue = await loadStudioCatalogue(language);
    for (const value of ChartTypeSchema.options) {
      const name = translateEnumOption('type', value, language, ChartTypeSchema.options);
      expect(name, `${language} ${value}`).not.toBe(value);
      expect(name, `${language} ${value}`).toBe(catalogue[CHART_TYPE_NAME_KEY[value] as keyof typeof catalogue]);
    }
  });

  it('CONTROL — another value of a `type` field keeps the words it had', () => {
    expect(translateEnumOption('type', 'autolaunched', 'en-US')).toBe('autolaunched');
  });

  it('a list that only shares a word with the charts does not read a chart’s name', () => {
    const annotation = ['line', 'region'];
    expect(translateEnumOption('type', 'line', 'en-US', annotation)).toBe('line');
    expect(translateEnumOption('type', 'line', 'zh-CN', annotation)).not.toBe(translateEnumOption('type', 'line', 'zh-CN', ChartTypeSchema.options));
  });
});

describe('#39768 — a menu link’s target reads its name in every language of the string table', () => {
  /** The values the link entry of the menu accepts, read from the spec. */
  const TARGETS = UrlNavItemSchema.shape.target.unwrap().options;

  it('the spec still declares the two values (control)', () => {
    expect([...TARGETS].sort()).toEqual(['_blank', '_self']);
  });

  it.each([...STUDIO_LANGUAGE_CODES])('%s names both, each its own name', async (language) => {
    const catalogue = await loadStudioCatalogue(language);
    const names = TARGETS.map((value) => translateEnumOption('target', value, language));
    for (const [i, value] of TARGETS.entries()) {
      expect(names[i], `${language} ${value}`).not.toBe(value);
      expect(Object.values(catalogue), `${language} ${value}`).toContain(names[i]);
    }
    expect(new Set(names).size).toBe(TARGETS.length);
  });

  it('the words, in English and Chinese', async () => {
    await loadStudioCatalogue('zh');
    expect(translateEnumOption('target', '_self', 'en-US')).toBe('Same tab');
    expect(translateEnumOption('target', '_blank', 'en-US')).toBe('New tab');
    expect(translateEnumOption('target', '_self', 'zh-CN')).toBe('当前标签页');
    expect(translateEnumOption('target', '_blank', 'zh-CN')).toBe('新标签页');
  });

  it('CONTROL — another value of a `target` field is shown as it is', () => {
    expect(translateEnumOption('target', 'approve_node', 'en-US')).toBe('approve_node');
  });
});
