/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * Regression test: gallery cards must format visible fields with the
 * shared `getCellRenderer` pipeline so card output matches the record
 * detail page (status → Badge, currency → formatted, phone → tel:
 * link, etc.). Previously the gallery rendered values via a string-only
 * `formatFieldValue` helper which dropped all rich semantics.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { ObjectGallery } from '../ObjectGallery';
import { SchemaRendererProvider } from '@object-ui/react';

const objectSchema = {
  fields: {
    name: { type: 'text', label: 'Name' },
    status: {
      type: 'status',
      label: 'Status',
      options: [
        { value: 'active', label: 'Active', color: 'green' },
        { value: 'inactive', label: 'Inactive', color: 'gray' },
      ],
    },
    annual_revenue: { type: 'currency', label: 'Revenue', currency: 'USD' },
    phone: { type: 'phone', label: 'Phone' },
    website: { type: 'url', label: 'Website' },
  },
};

const data = [
  {
    id: 'a1',
    name: 'Acme Corp',
    status: 'active',
    annual_revenue: 5000000,
    phone: '+1-555-0100',
    website: 'https://acme.example.com',
  },
];

const mockDataSource = {
  find: vi.fn().mockResolvedValue(data),
  findOne: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  getObjectSchema: vi.fn().mockResolvedValue(objectSchema),
};

const renderGallery = (visibleFields: string[]) =>
  render(
    <SchemaRendererProvider dataSource={mockDataSource as any}>
      <ObjectGallery
        schema={{
          type: 'object-gallery',
          objectName: 'account',
          gallery: {
            titleField: 'name',
            visibleFields,
          },
        }}
      />
    </SchemaRendererProvider>,
  );

describe('ObjectGallery — shared cell renderers', () => {
  it('renders status as a Badge (not plain text)', async () => {
    renderGallery(['status']);
    await waitFor(() => expect(screen.getByText('Acme Corp')).toBeInTheDocument());
    const label = await screen.findByText('Active');
    // SelectCellRenderer wraps the option label in a <Badge>-flavored
    // span carrying the configured option color class. Since #2548 the
    // text sits in an inner `truncate` span (ellipsis for overlong
    // labels), so the Badge chrome lives on the closest wrapper.
    const badge =
      label.closest('[class*="rounded"], [class*="inline-flex"], [class*="border"]') ?? label;
    const cls = (badge as HTMLElement).className || '';
    expect(cls.length).toBeGreaterThan(0);
    // We don't pin the exact tailwind tokens, but the Badge always
    // applies rounded + inline-flex utilities.
    expect(cls).toMatch(/rounded|inline-flex|border/);
  });

  it('formats currency values with locale formatting', async () => {
    renderGallery(['annual_revenue']);
    await waitFor(() => expect(screen.getByText('Acme Corp')).toBeInTheDocument());
    // CurrencyCellRenderer outputs e.g. "$5,000,000.00".
    expect(await screen.findByText(/\$\s?5[,\u00A0]000[,\u00A0]000/)).toBeInTheDocument();
  });

  it('renders phone values as a tel: link', async () => {
    renderGallery(['phone']);
    await waitFor(() => expect(screen.getByText('Acme Corp')).toBeInTheDocument());
    const link = await screen.findByRole('link', { name: /555-0100/ });
    expect(link.getAttribute('href')).toMatch(/^tel:/);
  });

  it('renders url values as an anchor', async () => {
    renderGallery(['website']);
    await waitFor(() => expect(screen.getByText('Acme Corp')).toBeInTheDocument());
    const link = await screen.findByRole('link', { name: /acme/i });
    expect(link.getAttribute('href')).toBe('https://acme.example.com');
  });
});

/**
 * objectstack#37008 — a `formula` / `summary` row whose result is a number, an
 * amount or a percentage is a low-semantic row like a stored number: it carries
 * its label, and it reads in the format the related-list table gives the same
 * field. A phone related list draws its rows as these cards, so a money
 * formula read `12,000` with no label beside `Unit price 6,000.00`, where the
 * table read `Total 12,000.00`.
 *
 * Two halves, each pinned through the real gallery render: the LABEL (the
 * gate asks the formula cell's own face rule, `resolveFormulaValueType`) and
 * the FORMAT (`buildEnrichedField` hands the cell `returnType` and
 * `currencyConfig`, as the related-list table's builder does).
 */
describe('ObjectGallery — formula and summary results carry the label and format of their face (objectstack#37008)', () => {
  const lineSchema = {
    fields: {
      name: { type: 'text', label: 'Product' },
      unit_price: { type: 'currency', label: 'Unit price' },
      total_price: { type: 'formula', label: 'Total', returnType: 'currency', expression: 'quantity * unit_price' },
      // A roll-up is money by its `currencyConfig` alone (it has no `returnType`).
      amount_rollup: {
        type: 'summary',
        label: 'Rolled-up amount',
        currencyConfig: { currencyMode: 'dynamic' },
        summaryOperations: { object: 'line', field: 'amount', function: 'sum' },
      },
      // Control: a formula whose result is text stays unlabeled, as a text field does.
      tier_label: { type: 'formula', label: 'Tier', returnType: 'text', expression: "'Gold tier'" },
    },
  };

  const lineData = [
    { id: 'l1', name: 'Server rack', unit_price: 6000, total_price: 12000, amount_rollup: 12000, tier_label: 'Gold tier' },
  ];

  const renderLines = (visibleFields: string[]) => {
    const dataSource = {
      find: vi.fn().mockResolvedValue(lineData),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn().mockResolvedValue(lineSchema),
    };
    return render(
      <SchemaRendererProvider dataSource={dataSource as any}>
        <ObjectGallery
          schema={{
            type: 'object-gallery',
            objectName: 'line',
            gallery: { titleField: 'name', visibleFields },
          }}
        />
      </SchemaRendererProvider>,
    );
  };

  it('a `returnType: currency` formula row shows its label and the 2-decimal money format', async () => {
    renderLines(['unit_price', 'total_price']);
    await waitFor(() => expect(screen.getByText('Server rack')).toBeInTheDocument());
    // The stored currency beside it: the reference the formula row must match.
    expect(await screen.findByText('Unit price')).toBeInTheDocument();
    expect(screen.getByText('6,000.00')).toBeInTheDocument();
    expect(screen.getByText('Total')).toBeInTheDocument();
    expect(screen.getByText('12,000.00')).toBeInTheDocument();
    expect(screen.queryByText('12,000')).not.toBeInTheDocument();
  });

  it('a summary declaring its currency shows its label and the 2-decimal money format', async () => {
    renderLines(['amount_rollup']);
    await waitFor(() => expect(screen.getByText('Server rack')).toBeInTheDocument());
    expect(await screen.findByText('Rolled-up amount')).toBeInTheDocument();
    expect(screen.getByText('12,000.00')).toBeInTheDocument();
    expect(screen.queryByText('12,000')).not.toBeInTheDocument();
  });

  it('control: a formula whose result is text stays unlabeled', async () => {
    renderLines(['tier_label']);
    await waitFor(() => expect(screen.getByText('Server rack')).toBeInTheDocument());
    expect(await screen.findByText('Gold tier')).toBeInTheDocument();
    expect(screen.queryByText('Tier')).not.toBeInTheDocument();
  });
});

/**
 * objectstack#44374 — a phone related list draws its rows as these cards, and
 * a card read `H87` where the table read the unit's name, and a weight with no
 * unit at all where the table wrote it out. A unit field is one that declares
 * `unitMode: 'code'` or one a quantity points at.
 */
describe('ObjectGallery — a unit reads by its name, a quantity with its unit (objectstack#44374)', () => {
  const deliverySchema = {
    fields: {
      name: { type: 'text', label: 'Item' },
      unit: { type: 'text', label: 'Unit', unitConfig: { unitMode: 'code' } },
      weight: { type: 'number', label: 'Weight', scale: 2, unitConfig: { unitMode: 'record', unitField: 'weight_unit' } },
      weight_unit: { type: 'text', label: 'Weight unit' },
    },
  };
  const units = [
    { code: 'BOX', label: 'Box of 12', retired: false, organization_id: 'org_a' },
    { code: 'BOX', label: 'Box of 24', retired: false, organization_id: 'org_b' },
    { code: 'JIN', label: 'Jin', retired: false, organization_id: 'org_a' },
    { code: 'OLD', label: 'Old box', retired: true, organization_id: 'org_a' },
  ];
  const ORG_A = { id: 'org_a', name: 'Acme' };

  /** The one card drawn for `row`, its text on one line. */
  const cardText = async (row: Record<string, unknown>, titleField = 'name') => {
    const dataSource = {
      find: vi.fn(async (object: string) => (object === 'sys_unit' ? units : [])),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn().mockResolvedValue(deliverySchema),
    };
    const { container } = render(
      <SchemaRendererProvider dataSource={dataSource as any}>
        <ObjectGallery
          schema={{
            type: 'object-gallery',
            objectName: 'delivery_line',
            data: [{ id: 'd1', name: 'Tea', ...row }],
            gallery: { titleField, visibleFields: ['unit', 'weight', 'weight_unit'] },
          } as any}
        />
      </SchemaRendererProvider>,
    );
    return () => (container.textContent ?? '').replace(/\u00a0/g, ' ');
  };

  it.each([
    ['standard units', { unit: 'H87', weight: 8.4, weight_unit: 'KGM', organization_id: ORG_A }, /piece.*8\.40 kilogram.*kilogram$/],
    ['own units, expanded organization', { unit: 'BOX', weight: 15, weight_unit: 'JIN', organization_id: ORG_A }, /Box of 12.*15\.00 Jin.*Jin$/],
    ['own units, organization as text', { unit: 'BOX', weight: 15, weight_unit: 'JIN', organization_id: 'org_a' }, /Box of 12.*15\.00 Jin.*Jin$/],
    ["another organization's same code", { unit: 'BOX', weight: 15, weight_unit: 'JIN', organization_id: 'org_b' }, /Box of 24.*15\.00 JIN.*JIN$/],
    ['a retired unit and an unknown code', { unit: 'OLD', weight: 1, weight_unit: 'NOPE', organization_id: ORG_A }, /OLD.*1\.00 NOPE.*NOPE$/],
    ['an organization the row does not say, two rows for the code', { unit: 'BOX', weight: 15, weight_unit: 'JIN' }, /BOX.*15\.00 Jin.*Jin$/],
  ])('%s', async (_case, row, expected) => {
    const text = await cardText(row);
    await waitFor(() => expect(text()).toMatch(expected));
  });

  it('a unit field that titles the card reads by its name too', async () => {
    await cardText({ unit: 'H87', weight_unit: 'JIN', organization_id: ORG_A }, 'weight_unit');
    expect(await screen.findByRole('heading', { name: 'Jin' })).toBeInTheDocument();
  });
});
