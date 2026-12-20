// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// A joined report's block heading and caption
// (`reports.<name>.blocks.<block_name>.label` / `.description`) are authored,
// user-visible labels served through `translateReport`, so without this walk
// `os i18n extract` scaffolded no key for them and `os i18n check` measured a
// debt of zero while a zh-CN user read them in English.
//
// A master-detail field's inline grid heading (`inlineTitle`) and a lookup's
// related-list title (`relatedListTitle`) were walked here too until 19.1
// retired both (#41414): the titles are the PARENT's now
// (`objects.<parent>._sections.<group>.label`,
// `objects.<parent>._relatedLists.<list>.label`), so no field key is walked.

import { describe, it, expect } from 'vitest';
import { collectExpectedEntries, extractTranslations } from '../src/utils/i18n-bundle-extract.js';
import { computeI18nCoverage } from '../src/utils/i18n-coverage.js';
import { TranslationDataSchema } from '@objectstack/spec/system';

const config = () => ({
  objects: [
    {
      name: 'invoice_line',
      label: 'Invoice Line',
      fields: {
        invoice: { type: 'master_detail', label: 'Invoice', reference: 'invoice' },
        amount: { type: 'currency', label: 'Amount' },
      },
    },
  ],
  reports: [
    {
      name: 'task_overview',
      label: 'Task Overview',
      type: 'joined',
      blocks: [
        { name: 'open_block', label: 'Open Tasks', description: 'Still in flight', type: 'summary', dataset: 'tasks', values: ['n'] },
        // No label: the renderer falls back to the block's machine name.
        { name: 'done_block', type: 'summary', dataset: 'tasks', values: ['n'] },
      ],
    },
  ],
});

const byKey = () => new Map(collectExpectedEntries(config()).map((e) => [e.path.join('.'), e]));

describe('i18n extract — joined report blocks', () => {
  it('walks each block\'s label and description under the report', () => {
    const keys = [...byKey().keys()].filter((k) => k.startsWith('reports.task_overview.blocks.')).sort();
    expect(keys).toEqual([
      'reports.task_overview.blocks.done_block.description',
      'reports.task_overview.blocks.done_block.label',
      'reports.task_overview.blocks.open_block.description',
      'reports.task_overview.blocks.open_block.label',
    ]);
  });

  it('seeds authored text and records an unwritten string without demanding it', () => {
    const entries = byKey();
    expect(entries.get('reports.task_overview.blocks.open_block.label'))
      .toMatchObject({ sourceValue: 'Open Tasks', inline: 'Open Tasks', source: 'report' });
    expect(entries.get('reports.task_overview.blocks.open_block.description'))
      .toMatchObject({ sourceValue: 'Still in flight', source: 'report' });
    const unwritten = entries.get('reports.task_overview.blocks.done_block.label');
    expect(unwritten?.sourceValue).toBeUndefined();
    expect(unwritten?.inline).toBeUndefined();
  });
});

describe('i18n extract — the retired FK layout titles (#41414)', () => {
  it('walks no `inlineTitle` / `relatedListTitle` key on a child field', () => {
    const keys = [...byKey().keys()];
    expect(keys.filter((k) => /\.(inlineTitle|relatedListTitle)$/.test(k))).toEqual([]);
  });
});

describe('i18n extract + check — block slots', () => {
  it('`TranslationDataSchema` accepts a bundle written at the extracted paths', () => {
    const out = extractTranslations(config(), { locales: ['zh-CN'] });
    const zh = out.bundles['zh-CN'] as any;
    expect(zh?.reports?.task_overview?.blocks?.open_block?.label).toBeDefined();
    expect(zh?.objects?.invoice_line?.fields?.invoice?.inlineTitle).toBeUndefined();
    expect(TranslationDataSchema.safeParse({ reports: zh.reports, objects: zh.objects }).success).toBe(true);
  });

  it('reports an untranslated block heading, and clears them once translated', () => {
    const coverage = (translations: unknown[]) => computeI18nCoverage({
      ...config(),
      i18n: { supportedLocales: ['en', 'zh-CN'] },
      translations,
    } as any).issues.filter((i) => i.locale === 'zh-CN').map((i) => i.key);

    const before = coverage([{ 'zh-CN': { reports: { task_overview: { label: '任务概览' } } } }]);
    expect(before).toContain('reports.task_overview.blocks.open_block.label');
    expect(before).toContain('reports.task_overview.blocks.open_block.description');
    // Nothing authored ⇒ nothing to translate.
    expect(before).not.toContain('reports.task_overview.blocks.done_block.label');

    const after = coverage([{
      'zh-CN': {
        reports: { task_overview: { label: '任务概览', blocks: { open_block: { label: '未完成任务', description: '仍在进行中' } } } },
      },
    }]);
    expect(after).not.toContain('reports.task_overview.blocks.open_block.label');
    expect(after).not.toContain('reports.task_overview.blocks.open_block.description');
  });
});
