/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * Unit tests for RecordDetailDrawer — the drill-to-record surface for table /
 * list widgets. Verifies field selection (system fields hidden, whitelist
 * honored), label + value formatting (shared with the table cells), title
 * resolution, and the drawer/dialog target switch.
 */
import { describe, it, expect, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { SchemaRendererProvider } from '@object-ui/react';
import { RecordDetailDrawer } from '../RecordDetailDrawer';

const opportunitySchema = {
  fields: {
    name: { type: 'text', label: 'Name' },
    amount: { type: 'currency', label: 'Amount', defaultCurrency: 'USD' },
    stage: {
      type: 'select',
      label: 'Stage',
      options: [
        { value: 'won', label: 'Won', color: 'green' },
        { value: 'lost', label: 'Lost', color: 'red' },
      ],
    },
    created_at: { type: 'datetime', label: 'Created' },
  },
};

describe('RecordDetailDrawer', () => {
  it('renders nothing when no record is selected', () => {
    const { container } = render(
      <RecordDetailDrawer record={null} objectName="opportunity" onClose={vi.fn()} />,
    );
    expect(container.querySelector('[data-testid="record-detail-body"]')).toBeNull();
  });

  it('shows business fields with labels and formatted values, hiding system fields', () => {
    render(
      <RecordDetailDrawer
        record={{ id: 'opp-1', name: 'Acme Renewal', amount: 1500, stage: 'won' }}
        objectName="opportunity"
        objectSchema={opportunitySchema}
        onClose={vi.fn()}
      />,
    );

    // Field labels rendered
    expect(screen.getByText('Amount')).toBeInTheDocument();
    expect(screen.getByText('Stage')).toBeInTheDocument();

    // Currency formatting via the shared renderer (USD inferred from schema)
    expect(screen.getByText(/1,500/)).toBeInTheDocument();

    // Select option label resolved ("won" → "Won")
    expect(screen.getByText('Won')).toBeInTheDocument();

    // System field `id` is not shown as its own row
    expect(screen.queryByText('Id')).toBeNull();
  });

  it('titles the drawer with the record display name', () => {
    render(
      <RecordDetailDrawer
        record={{ id: 'opp-1', name: 'Acme Renewal', amount: 1500 }}
        objectName="opportunity"
        objectSchema={opportunitySchema}
        onClose={vi.fn()}
      />,
    );
    // Title (SheetTitle) + the name field value both read "Acme Renewal"
    expect(screen.getAllByText('Acme Renewal').length).toBeGreaterThanOrEqual(1);
  });

  it('honors an explicit field whitelist (and order)', () => {
    render(
      <RecordDetailDrawer
        record={{ id: 'opp-1', name: 'Acme', amount: 1500, stage: 'won' }}
        objectName="opportunity"
        objectSchema={opportunitySchema}
        fields={['stage']}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('Stage')).toBeInTheDocument();
    // amount was not whitelisted
    expect(screen.queryByText('Amount')).toBeNull();
  });

  it('falls back to record keys when no object schema is available', () => {
    render(
      <RecordDetailDrawer
        record={{ id: 'r1', title: 'Untitled task', priority: 'high' }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId('record-detail-body')).toBeInTheDocument();
    expect(screen.getByText('high')).toBeInTheDocument();
    // _-prefixed / system keys stay hidden
    expect(screen.queryByText('Id')).toBeNull();
  });

  it('renders as a dialog when target="dialog"', () => {
    render(
      <RecordDetailDrawer
        record={{ id: '1', name: 'Acme' }}
        objectName="opportunity"
        target="dialog"
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

/*
 * objectstack#44732 (ADR-0158 R1 display) — the drawer draws a quantity with
 * its unit and a unit code by its name, as a record page does.
 */
describe('RecordDetailDrawer: a quantity and its unit (objectstack#44732)', () => {
  const schema = {
    fields: {
      name: { type: 'text', label: 'Material' },
      weight: { type: 'number', label: 'Weight', scale: 2, unitConfig: { unitMode: 'record', unitField: 'weight_unit' } },
      weight_unit: { type: 'text', label: 'Weight unit' },
      pieces: { type: 'number', label: 'Pieces' },
    },
  };
  const UNITS = [
    { code: 'BOX', label: 'Box of 12', decimal_places: 3, retired: false, organization_id: 'org_a' },
    { code: 'CRATE', label: 'Crate B', retired: false, organization_id: 'org_b' },
  ];
  it.each([
    ["the organization's own unit, its places capped by the field's", { weight_unit: 'BOX' }, ['4.50 Box of 12', 'Box of 12', '3']],
    ["another organization's unit keeps its code", { weight_unit: 'CRATE' }, ['4.50 CRATE', 'CRATE', '3']],
  ])('%s', async (_case, record, expected) => {
    const find = vi.fn(async (object: string) => ({ data: object === 'sys_unit' ? UNITS : [] }));
    render(
      <SchemaRendererProvider dataSource={{ find } as any}>
        <RecordDetailDrawer
          record={{ id: 'm1', name: 'Cups', weight: 4.5, pieces: 3, organization_id: 'org_a', ...record }}
          objectName="material"
          objectSchema={schema}
          onClose={vi.fn()}
        />
      </SchemaRendererProvider>,
    );
    await act(async () => {
      await Promise.all(find.mock.results.map((read) => read.value));
    });
    expect(find).toHaveBeenCalledWith('sys_unit', expect.anything());
    const values = [...screen.getByTestId('record-detail-body').querySelectorAll('dd')].map((dd) =>
      (dd.textContent ?? '').replace(/\u00a0/g, ' '),
    );
    expect(values).toEqual(['Cups', ...expected]);
  });
  it('a quantity with a fixed unit shows that unit', () => {
    render(
      <RecordDetailDrawer
        record={{ id: 'm1', load: 12 }}
        objectName="material"
        objectSchema={{ fields: { load: { type: 'number', label: 'Load', scale: 1, unitConfig: { unitMode: 'fixed', unit: 'KGM' } } } }}
        onClose={vi.fn()}
      />,
    );
    const value = screen.getByTestId('record-detail-body').querySelector('dd');
    expect((value?.textContent ?? '').replace(/\u00a0/g, ' ')).toBe('12.0 kilogram');
  });
});

describe('RecordDetailDrawer: a field is named as the table names its column (objectstack#45180)', () => {
  const partSchema = {
    fields: {
      weight: { type: 'number', label: '重量' },
      shelf: { type: 'text', label: { en: 'Shelf', 'zh-CN': '货架' } },
      weight_unit: { type: 'text' },
    },
  };

  /** The names the drawer shows in `language`; `bundle` translates fields of the object `parts`. */
  function namesIn(language: string, bundle?: Record<string, string>) {
    const instance = createI18n({ defaultLanguage: language, detectBrowserLanguage: false });
    if (bundle) instance.addResourceBundle(language, 'translation', { shop: { fields: { parts: bundle } } }, true, true);
    render(
      <I18nProvider instance={instance}>
        <RecordDetailDrawer
          record={{ id: 'p-1', weight: 3, shelf: 'A1', weight_unit: 'kg' }}
          objectName="parts"
          objectSchema={partSchema}
          onClose={vi.fn()}
        />
      </I18nProvider>,
    );
    return [...screen.getByTestId('record-detail-body').querySelectorAll('dt')].map((dt) => dt.textContent);
  }

  it('by the label the field declares, in the reader language, else by its name', () => {
    expect(namesIn('zh')).toEqual(['重量', '货架', 'Weight Unit']);
  });

  it('by its translation before the declared label', () => {
    expect(namesIn('ja', { weight: '重さ' })).toEqual(['重さ', 'Shelf', 'Weight Unit']);
  });
});
