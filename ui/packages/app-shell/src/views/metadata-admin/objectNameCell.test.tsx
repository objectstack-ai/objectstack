// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Studio action list's Object Name column and the dataset list's Object
 * column named the object by its machine name while the object list named it
 * by its label. The cell now reads the object catalog and shows the label, in
 * the reader's language, and keeps the machine name off its tooltip.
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
  { name: 'bao_xiu', label: { 'zh-CN': '报修单', en: 'Repair ticket' } },
  { name: 'contract', label: 'Contract' },
  { name: 'unlabelled' },
];
const list = vi.fn(async (_type: string) => DOCS);
const client = { list, withPreviewDrafts: () => client };

vi.mock('./useMetadata', () => ({
  useMetadataClient: () => client,
}));

import { objectCell } from './objectCell';
import { ObjectValueCell } from './objectNameCell';
import { resolveResourceConfig } from './registry';
import { registerBuiltinAnchors } from './anchors';
import { FORM_LIST_COLUMNS } from '../studio-design/publicForm/formListColumns';

registerBuiltinAnchors();
beforeEach(() => list.mockClear());
afterEach(cleanup);

function renderCells(language: 'en' | 'zh', values: unknown[]) {
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      {values.map((value, i) => (
        <div key={i} data-testid={`cell-${i}`}>
          <ObjectValueCell value={value} />
        </div>
      ))}
    </I18nProvider>,
  );
}

describe('the action and dataset lists name an object by its label', () => {
  it('a zh reader reads the zh label, and the machine name nowhere', async () => {
    renderCells('zh', ['bao_xiu']);
    const named = await screen.findByText('报修单');
    expect(named).not.toHaveAttribute('title');
    expect(screen.queryByText('bao_xiu')).toBeNull();
  });

  it('an en reader reads the label in English; a plain string label reads as is', async () => {
    renderCells('en', ['bao_xiu', 'contract']);
    expect(await screen.findByText('Repair ticket')).toBeInTheDocument();
    expect(screen.getByText('Contract')).toBeInTheDocument();
  });

  it("the form list's Object column draws this cell (objectstack#47693)", () => {
    expect(FORM_LIST_COLUMNS.find((column) => column.key === 'object')?.render).toBe(objectCell);
  });

  it('every row of one list shares one catalog read', async () => {
    renderCells('zh', ['bao_xiu', 'bao_xiu', 'contract']);
    await waitFor(() => expect(screen.getAllByText('报修单')).toHaveLength(2));
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledWith('object');
  });

  it('CONTROL: an object with no label, one the catalog does not hold, or no object, keeps the old cell', async () => {
    renderCells('zh', ['unlabelled', 'gone', undefined]);
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(screen.getByTestId('cell-0')).toHaveTextContent('unlabelled');
    expect(screen.getByTestId('cell-1')).toHaveTextContent('gone');
    expect(screen.getByTestId('cell-2').querySelector('[title]')).toBeNull();
  });

  it('the action type registers the cell on the spec’s `objectName` column', () => {
    expect(resolveResourceConfig('action').listCells?.objectName?.render).toBeTypeOf('function');
  });

  it('the dataset type registers the cell on the spec’s `object` column, and nothing else', () => {
    const config = resolveResourceConfig('dataset', { label: 'Dataset', domain: 'ui' });
    expect(config.listCells?.object?.render).toBeTypeOf('function');
    // The rest stays the served entry's: label, domain, and no custom page.
    expect(config.label).toBe('Dataset');
    expect(config.domain).toBe('ui');
    expect(config.ListPage).toBeUndefined();
    expect(config.EditPage).toBeUndefined();
    expect(config.CreatePage).toBeUndefined();
    expect(config.anchors).toBeUndefined();
  });

  it('objectstack#40579 — the sharing-rule type registers the cell on the spec’s `object` column beside its own sharedWith cell', () => {
    const config = resolveResourceConfig('sharing_rule');
    expect(config.listCells?.object?.render).toBe(resolveResourceConfig('dataset').listCells?.object?.render);
    expect(config.listCells?.sharedWith?.render).toBeTypeOf('function');
  });

  it('the view type registers the cell on its `object` column', async () => {
    await import('../../services/builtinComponents');
    expect(resolveResourceConfig('view').listCells?.object?.render).toBe(objectCell);
  });

  it("the view type's Type column names the view type in the reader's language, a type with no name as stored", async () => {
    await import('../../services/builtinComponents');
    const cell = resolveResourceConfig('view').listCells?.type?.render;
    const draw = (item: Record<string, unknown>) => cell?.(undefined, item);
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
        <div data-testid="grid">{draw({ viewKind: 'list', config: { type: 'grid' } })}</div>
        <div data-testid="own">{draw({ type: 'my_type' })}</div>
        <div data-testid="none">{draw({})}</div>
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('grid')).toHaveTextContent('表格 / 列表'));
    expect(screen.getByTestId('own')).toHaveTextContent('my_type');
    expect(screen.getByTestId('none')).toHaveTextContent('—');
  });
});
