// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Studio report list's `type` column and the report form's `type` field
 * name a report's stored format: they read "Report format" / 报表格式, apart
 * from the report builder's "report type" (现状分析), which is a different
 * thing under a similar name.
 *
 * Pinned through the path a served header takes: the declared list layout
 * (`METADATA_LIST_REGISTRY.report`) localised by `resolveMetadataListLabels`
 * — the function `GET /meta` runs — against the bundle this package serves
 * (`MetadataFormsTranslations`, source-hash fallback applied). The form
 * field reads the same slot, so the form half is pinned on the same leaf.
 */
import { describe, it, expect } from 'vitest';
import { METADATA_LIST_REGISTRY, resolveMetadataListLabels } from '@objectstack/spec/system';
import { reportForm } from '@objectstack/spec/ui';
import { MetadataFormsTranslations } from './index.js';

const typeHeader = (locale: string): unknown => {
  const list = resolveMetadataListLabels(METADATA_LIST_REGISTRY.report, 'report', MetadataFormsTranslations, { locale });
  return list.columns.find((c) => c.field === 'type')?.label;
};

const typeField = () =>
  (reportForm.sections ?? []).flatMap((s) => s.fields ?? []).find((f: any) => typeof f === 'object' && f.field === 'type') as
    | { label?: string; helpText?: string }
    | undefined;

describe('the served report list column and form field name the stored format', () => {
  it('en: the served column heading reads "Report format"', () => {
    expect(typeHeader('en')).toBe('Report format');
  });

  it('zh-CN: the served column heading reads 报表格式', () => {
    expect(typeHeader('zh-CN')).toBe('报表格式');
  });

  it('the form field declares the same name, and its help names the four formats', () => {
    expect(typeField()?.label).toBe('Report format');
    expect(typeField()?.helpText).toBe('Report format: tabular, summary, matrix or joined.');
    const zh = (MetadataFormsTranslations['zh-CN'] as any).metadataForms.report.fields.type;
    expect(zh).toEqual({ label: '报表格式', helpText: '报表格式：表格、汇总、矩阵或联合' });
  });

  it('control: the builder-side wording is not what the column serves', () => {
    expect(typeHeader('zh-CN')).not.toBe('报表类型');
    expect(typeHeader('en')).not.toBe('Report type');
  });
});
