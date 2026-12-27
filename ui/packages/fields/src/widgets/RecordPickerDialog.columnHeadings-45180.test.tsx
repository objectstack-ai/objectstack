// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45180 — the record picker heads its columns, and names its
 * filters, the way a list does: the author's own column label, else the
 * field's translation, else the label the field declares, else its name.
 */

import * as React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import type { DataSource } from '@object-ui/types';
import { RecordPickerDialog, type RecordPickerDialogProps } from './RecordPickerDialog';
import { deriveFilterColumns, deriveLookupColumns } from './deriveLookupColumns';
import { getCellRenderer } from '../index';

const FIELDS = {
  name: { type: 'text', label: '名称' },
  weight: { type: 'number', label: '重量' },
  shelf: { type: 'text', label: { en: 'Shelf', 'zh-CN': '货架' } },
  weight_unit: { type: 'text' },
};

const ROWS = [{ id: 'r1', name: 'Bolt', weight: 3, shelf: 'A1', weight_unit: 'kg' }];
const dataSource = { find: vi.fn(async () => ({ data: ROWS, total: 1 })) } as unknown as DataSource;

beforeEach(() => localStorage.clear());
afterEach(cleanup);

/** The dialog in `language`; `bundle` translates fields of the object `parts`. */
function open(language: string, props: Partial<RecordPickerDialogProps>, bundle?: Record<string, string>) {
  const instance = createI18n({ defaultLanguage: language, detectBrowserLanguage: false });
  if (bundle) instance.addResourceBundle(language, 'translation', { shop: { fields: { parts: bundle } } }, true, true);
  return render(
    <I18nProvider instance={instance}>
      <RecordPickerDialog
        open
        onOpenChange={() => {}}
        dataSource={dataSource}
        objectName="parts"
        onSelect={() => {}}
        cellRenderer={getCellRenderer}
        fieldsMeta={FIELDS}
        {...props}
      />
    </I18nProvider>,
  );
}

const heads = () => screen.getAllByRole('columnheader').map((head) => head.textContent);
async function expectHeads(...expected: string[]) {
  await waitFor(() => expect(heads()).toEqual(expected));
}

describe('the record picker heads a column as a list does', () => {
  it('a column written as a field name reads the label the field declares, in the reader language, else the name', async () => {
    open('zh', { columns: ['name', 'weight', 'shelf', 'weight_unit'] });
    await expectHeads('名称', '重量', '货架', 'Weight Unit');
  });

  it("the field's translation wins over the label it declares", async () => {
    open('ja', { columns: ['name', 'weight'] }, { weight: '重さ' });
    await expectHeads('名称', '重さ');
  });

  it("the author's own column label wins over both", async () => {
    open('ja', { columns: [{ field: 'weight', label: '正味' }] }, { weight: '重さ' });
    await expectHeads('正味');
  });

  it('a column the picker derives itself carries the declared label only as the fallback', async () => {
    open('ja', { columns: deriveLookupColumns({ fields: { weight: FIELDS.weight } }, { displayField: 'weight' }) }, { weight: '重さ' });
    await expectHeads('重さ');
  });

  it('the one column of a picker with no columns is headed the same way', async () => {
    open('zh', {});
    await expectHeads('名称');
  });
});

describe('the filters of the picker carry the same names', () => {
  const named = (bar: ReturnType<typeof vi.fn>) =>
    (bar.mock.lastCall![0].filterColumns as Array<{ label?: string }>).map((column) => column.label);

  it('from the typed columns', async () => {
    const renderFilterBar = vi.fn(() => null);
    const columns = [{ field: 'weight', type: 'number' }, { field: 'name', label: '品名', type: 'text' }];
    open('ja', { columns, filterColumns: deriveFilterColumns(columns), renderFilterBar }, { weight: '重さ' });
    await waitFor(() => expect(named(renderFilterBar)).toEqual(['重さ', '品名']));
  });

  it("from the field's own limits", async () => {
    const renderFilterBar = vi.fn(() => null);
    open('zh', { lookupFilters: [{ field: 'weight', operator: 'gt', value: 1 }], renderFilterBar });
    await waitFor(() => expect(named(renderFilterBar)).toEqual(['重量']));
  });
});
