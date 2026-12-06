// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39710 — the Studio report list's 数据来源 column named the dataset
 * by its machine name (`bao_xiu_tongji`) while the report inspector named it
 * 「报修统计」. The cell now reads the dataset catalog and shows the label, in the
 * reader's language, with the machine name on its tooltip.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
// The anchors reach a dynamic `@object-ui/plugin-detail` import; its first
// load is paid at collection, never inside a case's clock
// (`check:test-source-alias`).
import '@object-ui/plugin-detail';

const DOCS = [
  { name: 'bao_xiu_tongji', label: { 'zh-CN': '报修统计', en: 'Repair stats' }, object: 'bao_xiu' },
  { name: 'unlabelled', object: 'bao_xiu' },
];
const list = vi.fn(async (_type: string) => DOCS);
const client = { list, withPreviewDrafts: () => client };

vi.mock('./useMetadata', () => ({
  useMetadataClient: () => client,
}));

import { DatasetValueCell } from './datasetNameCell';
import { resolveResourceConfig } from './registry';
import { registerBuiltinAnchors } from './anchors';

registerBuiltinAnchors();
beforeEach(() => list.mockClear());
afterEach(cleanup);

function renderCells(language: 'en' | 'zh', values: unknown[]) {
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      {values.map((value, i) => (
        <div key={i} data-testid={`cell-${i}`}>
          <DatasetValueCell value={value} />
        </div>
      ))}
    </I18nProvider>,
  );
}

describe('the report list names a dataset by its label (objectstack#39710)', () => {
  it('a zh reader reads 「报修统计」, the machine name on the tooltip', async () => {
    renderCells('zh', ['bao_xiu_tongji']);
    const named = await screen.findByText('报修统计');
    expect(named).toHaveAttribute('title', 'bao_xiu_tongji');
    expect(screen.queryByText('bao_xiu_tongji')).toBeNull();
  });

  it('an en reader reads the label in English', async () => {
    renderCells('en', ['bao_xiu_tongji']);
    expect(await screen.findByText('Repair stats')).toHaveAttribute('title', 'bao_xiu_tongji');
  });

  it('every row of one list shares one catalog read', async () => {
    renderCells('zh', ['bao_xiu_tongji', 'bao_xiu_tongji', 'unlabelled']);
    await waitFor(() => expect(screen.getAllByText('报修统计')).toHaveLength(2));
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledWith('dataset');
  });

  it('CONTROL: a dataset with no label, or one the catalog does not hold, keeps its machine name', async () => {
    renderCells('zh', ['unlabelled', 'gone']);
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(screen.getByTestId('cell-0')).toHaveTextContent('unlabelled');
    expect(screen.getByTestId('cell-1')).toHaveTextContent('gone');
  });

  it('the report type registers the cell on the spec’s `dataset` column', () => {
    expect(resolveResourceConfig('report').listCells?.dataset?.render).toBeTypeOf('function');
  });
});
