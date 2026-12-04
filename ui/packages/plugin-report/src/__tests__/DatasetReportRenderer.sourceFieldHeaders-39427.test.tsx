// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39427 item 1 (and objectstack#39413 item 3) — a saved dataset
 * report heads the column of a member that declares no label with its source
 * field's label: `紧急程度` over `jinji_chengdu`, `预估费用` over a `sum`
 * measure that used to be headed by the aggregate word alone.
 *
 * CONTROLS: a row `count` (no field) keeps its built-in aggregate caption; an
 * authored label on the answer wins, and an answer whose columns are all
 * labelled issues no extra read at all.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { DatasetReportRenderer } from '../DatasetReportRenderer';
import { sourceFieldMembers } from '../sourceFieldHeaders';

const DATASET = {
  name: 'bao_xiu_tongji',
  object: 'bao_xiu_dan',
  dimensions: [
    { name: 'jinji_chengdu', field: 'jinji_chengdu', type: 'string' },
    { name: 'biaoti', field: 'title', label: '标题（自定义）', type: 'string' },
  ],
  measures: [
    { name: 'count', aggregate: 'count' },
    { name: 'yu_gu_feiyong', aggregate: 'sum', field: 'yu_gu_feiyong' },
  ],
};
const OBJECT = {
  name: 'bao_xiu_dan',
  fields: {
    jinji_chengdu: { type: 'text', label: '紧急程度' },
    yu_gu_feiyong: { type: 'currency', label: '预估费用' },
    title: { type: 'text', label: '标题' },
  },
};

function installMetaRouter() {
  const requested: string[] = [];
  global.fetch = vi.fn(async (input: unknown) => {
    const url = String(input);
    requested.push(url.replace(/\?.*$/, ''));
    const ds = /\/api\/v1\/meta\/dataset\/([^?]+)/.exec(url);
    if (ds && decodeURIComponent(ds[1]) === DATASET.name) return { ok: true, json: async () => ({ item: DATASET }) };
    const obj = /\/api\/v1\/meta\/object\/([^?]+)/.exec(url);
    if (obj && decodeURIComponent(obj[1]) === OBJECT.name) return { ok: true, json: async () => ({ item: OBJECT }) };
    return { ok: false, json: async () => ({}) };
  }) as any;
  return { requested };
}

const sourceOf = (result: unknown) => ({ queryDataset: vi.fn(async () => result) });

const unlabelledResult = {
  rows: [
    { jinji_chengdu: 'high', count: 3, yu_gu_feiyong: 1200 },
    { jinji_chengdu: 'low', count: 2, yu_gu_feiyong: 300 },
  ],
  fields: [
    { name: 'jinji_chengdu', type: 'string' },
    { name: 'count', type: 'number', builtinAggregate: 'count', aggregate: 'count' },
    { name: 'yu_gu_feiyong', type: 'number', builtinAggregate: 'sum', aggregate: 'sum' },
  ],
  object: 'bao_xiu_dan',
  dimensionFields: { jinji_chengdu: 'jinji_chengdu' },
};

const headers = () => Array.from(document.querySelectorAll('th')).map((th) => th.textContent?.trim());

function renderReport(result: unknown) {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <DatasetReportRenderer
        report={{ name: 'r', type: 'tabular', dataset: 'bao_xiu_tongji', rows: ['jinji_chengdu'], values: ['count', 'yu_gu_feiyong'] }}
        dataSource={sourceOf(result)}
      />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('DatasetReportRenderer — an unlabelled member is headed by its source field (objectstack#39427)', () => {
  it('heads the dimension and the field measure with the field labels; the row count keeps its caption', async () => {
    installMetaRouter();
    renderReport(unlabelledResult);
    await waitFor(() => expect(headers()).toContain('紧急程度'));
    expect(headers()).toEqual(['紧急程度', 'Count', '预估费用']);
    expect(document.body.textContent).not.toContain('jinji_chengdu');
  });

  it('CONTROL — an answer whose columns are all labelled reads no dataset definition', async () => {
    const { requested } = installMetaRouter();
    renderReport({
      ...unlabelledResult,
      fields: [
        { name: 'jinji_chengdu', type: 'string', label: 'Urgency' },
        { name: 'count', type: 'number', label: 'Tickets' },
        { name: 'yu_gu_feiyong', type: 'number', label: 'Estimated cost' },
      ],
    });
    await waitFor(() => expect(headers()).toEqual(['Urgency', 'Tickets', 'Estimated cost']));
    expect(requested.some((u) => u.includes('/meta/dataset/'))).toBe(false);
  });

  it('CONTROL — a failed definition read leaves the headers as the answer named them', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, json: async () => ({}) })) as any;
    renderReport(unlabelledResult);
    await waitFor(() => expect(headers()).toContain('jinji_chengdu'));
    expect(headers()).toEqual(['jinji_chengdu', 'Count', 'Sum']);
  });
});

describe('sourceFieldMembers', () => {
  it('joins unlabelled base-object members to their field labels; labelled, field-less and path members are left out', () => {
    const members = sourceFieldMembers(
      {
        ...DATASET,
        dimensions: [...DATASET.dimensions, { name: 'region', field: 'account.region', type: 'string' }],
      },
      OBJECT,
    );
    expect(members).toEqual({
      jinji_chengdu: { field: 'jinji_chengdu', label: '紧急程度' },
      yu_gu_feiyong: { field: 'yu_gu_feiyong', label: '预估费用' },
    });
  });
});
