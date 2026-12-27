// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44083 — a list offers the company of its records as a column and
 * as a filter field once the organization has a second company, and never puts
 * it in a view by itself. Before that every list stays as it was.
 *
 * The object is served the way the data source serves it: the spec's own
 * injected columns, passed through the one shared rule.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { injectedSystemColumnDefs } from '@objectstack/spec/data';
import { applyOwningCompanyOffer, setSeveralCompanies } from '@object-ui/core';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { SchemaRendererProvider } from '@object-ui/react';

type Candidate = { value: string; label: string; type: string; referenceTo?: string };

const captured = vi.hoisted(() => ({ fields: [] as Candidate[][] }));
vi.mock('@object-ui/components', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/components')>();
  return {
    ...actual,
    FilterBuilder: (props: React.ComponentProps<typeof actual.FilterBuilder>) => {
      captured.fields.push((props.fields ?? []) as Candidate[]);
      return <actual.FilterBuilder {...props} />;
    },
  };
});

import { ListView } from '../ListView';
import { openAdvancedFilter } from './conditionPanels';

const DECLARED = { title: { type: 'text', label: 'Title' }, budget: { type: 'number', label: 'Budget' } };
const COMPANY = 'owning_company_id';
const COMPANY_LABEL = 'Owning Company';

function mount(props: Record<string, unknown> = {}) {
  const definition = {
    name: 'deal',
    fields: { ...injectedSystemColumnDefs({ name: 'deal', fields: DECLARED }), ...DECLARED },
  };
  const dataSource = {
    find: vi.fn().mockResolvedValue({ data: [{ id: 'r1', title: 'Big deal' }], total: 1 }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => applyOwningCompanyOffer(structuredClone(definition))),
  };
  render(
    <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
      <ListView
        schema={{ type: 'list-view', objectName: 'deal', viewType: 'grid', columns: [{ field: 'title' }] } as unknown as ListViewSchema}
        dataSource={dataSource}
        {...props}
      />
    </SchemaRendererProvider>,
  );
  return dataSource;
}

async function filterFields(): Promise<Candidate[]> {
  fireEvent.click(screen.getByRole('button', { name: /^filter/i }));
  await openAdvancedFilter();
  const latest = () => captured.fields[captured.fields.length - 1] ?? [];
  // `budget` is no column, so seeing it proves the definition loaded.
  await waitFor(() => expect(latest().some((f) => f.value === 'budget')).toBe(true));
  return latest().filter((f) => !f.value.includes('.'));
}

/** What 「Add column」 offers, in the order it offers it. */
async function addableColumns(): Promise<string> {
  fireEvent.click(await screen.findByRole('button', { name: /view settings/i }));
  fireEvent.click(await screen.findByTestId('options-add-column'));
  const page = await screen.findByTestId('options-page-fields');
  await waitFor(() => expect(page.textContent).toContain('Budget'));
  return page.textContent ?? '';
}

afterEach(() => {
  cleanup();
  captured.fields.length = 0;
  setSeveralCompanies(undefined);
});

describe('from the second company on', () => {
  it('the company is a filter field, after the business fields, and no column by itself', async () => {
    setSeveralCompanies(true);
    mount();
    const fields = await filterFields();
    const names = fields.map((f) => f.value);
    expect(names.slice(0, 2)).toEqual(['title', 'budget']);
    expect(fields.find((f) => f.value === COMPANY)).toMatchObject({ label: COMPANY_LABEL, referenceTo: 'sys_business_unit' });
    // The other hidden system columns stay hidden.
    for (const name of ['organization_id', 'owning_business_unit_id', 'queue']) expect(names, name).not.toContain(name);
    expect(screen.queryByRole('columnheader', { name: new RegExp(COMPANY_LABEL) })).toBeNull();
  });

  it('a reader can add it as a column, after the business fields', async () => {
    setSeveralCompanies(true);
    mount({ onAddedFieldsChange: vi.fn() });
    expect(await addableColumns()).toMatch(/Budget.*Owning Company/);
  });

  it('its filter lists companies, not departments', async () => {
    setSeveralCompanies(true);
    const dataSource = mount({
      initialFilters: { id: 'root', logic: 'and', conditions: [{ id: 'c1', field: COMPANY, operator: 'equals', value: '' }] },
    });
    await filterFields();
    fireEvent.click(within(document.body).getByTestId(`lookup-picker-${COMPANY}`));
    await waitFor(() => {
      const asked = dataSource.find.mock.calls.filter(([object]) => object === 'sys_business_unit');
      expect(asked.length).toBeGreaterThan(0);
      for (const [, params] of asked) expect(params.$filter).toMatchObject({ kind: 'company' });
    });
  });
});

describe('before the second company', () => {
  it.each([undefined, false])('no list names the company (answer %s)', async (answer) => {
    setSeveralCompanies(answer);
    mount();
    expect((await filterFields()).map((f) => f.value)).not.toContain(COMPANY);
    cleanup();
    mount({ onAddedFieldsChange: vi.fn() });
    expect(await addableColumns()).not.toContain(COMPANY_LABEL);
  });
});
