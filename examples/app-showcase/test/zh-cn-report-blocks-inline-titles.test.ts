// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Under zh-CN, the showcase's two authored headings that had no translation
 * slot are served translated:
 *
 *  - the joined report `showcase_task_overview` — its title was translated
 *    while its block headings ("Open Tasks", "Completed Tasks") stayed English;
 *  - the inline line-item grids on the invoice and expense-report create forms,
 *    headed ("Line Items", "Expense Lines") by the label of the parent's field
 *    group that places them. Until 19.1 the heading was the child field's
 *    `inlineTitle`; #41414 retired it, so the key is the parent's
 *    `_sections.<group>.label` and the console reads it like any section.
 *
 * The joined report reaches the console as the served document (the renderer
 * draws `block.label` off `GET /meta/report`), so that pin is the translator
 * applied to the app's own report with the app's own bundle. The grid
 * headings are pinned as the placing group and its bundle key.
 */
import { describe, expect, it } from 'vitest';
import { translateMetadataDocument, type TranslationBundle } from '@objectstack/spec/system';
import { TaskOverviewReport } from '../src/ui/reports/index.js';
import { Invoice } from '../src/data/objects/invoice.object.js';
import { ExpenseReport } from '../src/data/objects/expense-report.object.js';
import { ShowcaseTranslationBundle } from '../src/system/translations/index.js';

const bundle = ShowcaseTranslationBundle as unknown as TranslationBundle;
const zh = { locale: 'zh-CN' };

describe('showcase under zh-CN — authored headings with a slot of their own', () => {
  it('serves the joined report\'s block headings translated, under its translated title', () => {
    const out = translateMetadataDocument('report', TaskOverviewReport, bundle, zh);
    expect(out.label).toBe('任务概览（联合）');
    expect(out.blocks.map((b: { name: string; label: unknown }) => [b.name, b.label])).toEqual([
      ['open_block', '未完成任务'],
      ['done_block', '已完成任务'],
    ]);
  });

  it('heads the invoice and expense-report inline grids by the placing group, translated at its section key', () => {
    const zhObjects = (ShowcaseTranslationBundle as any)['zh-CN'].objects;
    for (const [parent, child, label, zhLabel] of [
      [Invoice, 'showcase_invoice_line', 'Line Items', '发票明细'],
      [ExpenseReport, 'showcase_expense_line', 'Expense Lines', '费用明细'],
    ] as const) {
      const group = (parent.fieldGroups ?? []).find((g: { relatedList?: string }) => g.relatedList === child);
      expect(group, `${parent.name} places ${child}`).toMatchObject({ key: 'lines', label });
      expect(zhObjects[parent.name]._sections.lines.label).toBe(zhLabel);
    }
  });

  it('leaves the authored English in place for a locale the bundle does not carry', () => {
    const out = translateMetadataDocument('report', TaskOverviewReport, bundle, { locale: 'en' });
    expect(out.blocks.map((b: { label: unknown }) => b.label)).toEqual(['Open Tasks', 'Completed Tasks']);
  });
});
