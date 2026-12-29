/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#35892 — the list page's condition row for a host that is not a
 * `ListView` (a record page's related tab): a host element the record page
 * hands to `plugin-detail`'s slot, never a registered node type; controlled by
 * the host through React props. It
 * is the list page's own row, so its field lists follow the list page's rules,
 * a filter reaches the host as the query node the list page sends, and its
 * 「Discard」 is the list page's button.
 */

import { describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import type { FilterBuilderRowGroup } from '@object-ui/components';
import { ListConditionsBlock } from '../ListConditionsBlock';
import { ConditionDiscardButton } from '../ListConditionControls';
import { ListConditionsBlock as ListConditionsFromIndex } from '../../index';

const OBJECT = {
  name: 'quote',
  fields: {
    name: { type: 'text', label: 'Name' },
    amount: { type: 'currency', label: 'Amount' },
    status: {
      type: 'select',
      label: 'Status',
      options: [
        { value: 'draft', label: 'Draft' },
        { value: 'sent', label: 'Sent' },
      ],
    },
    secret_note: { type: 'text', label: 'Secret', hidden: true },
  },
};
const EMPTY: FilterBuilderRowGroup = { id: 'root', logic: 'and', conditions: [] };

function Host(props: Partial<React.ComponentProps<typeof ListConditionsBlock>>) {
  return (
    <ListConditionsBlock
      objectName="quote"
      objectDef={OBJECT}
      shownFields={['name', 'amount', 'status']}
      sort={[]}
      onSortChange={() => {}}
      filters={EMPTY}
      onFiltersChange={() => {}}
      {...props}
    />
  );
}

describe('list-conditions (objectstack#35892)', () => {
  it('is exported for the record page, and is no registered node type a page could carry', () => {
    expect(ListConditionsFromIndex).toBe(ListConditionsBlock);
    expect(ComponentRegistry.has('list-conditions')).toBe(false);
  });

  it('draws the list page\'s Sort and Filter, and no view switch, view settings or search', () => {
    render(<Host />);
    expect(screen.getByTestId('condition-chips')).toBeInTheDocument();
    expect(screen.getAllByTestId('condition-sort').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('condition-add-filter').length).toBeGreaterThan(0);
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByTestId('view-switcher')).toBeNull();
  });

  it('hands the host the filter as the query node the list page sends, finished rows only', () => {
    const onFiltersChange = vi.fn();
    const draft: FilterBuilderRowGroup = {
      id: 'root',
      logic: 'and',
      conditions: [{ id: 'r1', field: 'status', operator: 'in', value: ['draft'] }],
    };
    render(<Host filters={draft} onFiltersChange={onFiltersChange} />);
    fireEvent.click(screen.getByTestId('filter-chip-remove-status'));
    expect(onFiltersChange).toHaveBeenCalledWith(expect.objectContaining({ conditions: [] }), undefined);
  });

  it('filters by a field of the related record, as the list page does (objectstack#43834)', async () => {
    const onFiltersChange = vi.fn();
    const defs: Record<string, unknown> = {
      account: { name: 'account', fields: { industry: { type: 'select', label: 'Industry', options: [{ value: 'tech', label: 'Technology' }] } } },
    };
    render(
      <Host
        objectDef={{ fields: { ...OBJECT.fields, account: { type: 'lookup', label: 'Account', reference: 'account' } } }}
        dataSource={{ find: vi.fn(), getObjectSchema: async (name: string) => defs[name] } as never}
        onFiltersChange={onFiltersChange}
      />,
    );
    fireEvent.click(screen.getByTestId('condition-add-filter'));
    fireEvent.click(await screen.findByRole('button', { name: 'Fields of Account' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Account › Industry' }));
    fireEvent.click(await screen.findByTestId('filter-panel-values-option-tech'));
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ conditions: [expect.objectContaining({ field: 'account.industry', operator: 'in', value: ['tech'] })] }),
      ['account', '=', { industry: { $in: ['tech'] } }],
    );
  });

  it('draws 「Discard」 only while the host passes it, and it is the list page\'s button', () => {
    const onDiscard = vi.fn();
    const { rerender } = render(<Host />);
    expect(screen.queryByTestId('condition-discard')).toBeNull();
    rerender(<Host onDiscard={onDiscard} />);
    fireEvent.click(screen.getByTestId('condition-discard'));
    expect(onDiscard).toHaveBeenCalledTimes(1);
    const { container } = render(<ConditionDiscardButton onDiscard={() => {}} data-testid="list-page-discard" />);
    const listPage = container.querySelector('[data-testid="list-page-discard"]')!;
    const block = screen.getByTestId('condition-discard');
    for (const cls of ['h-6', 'text-sm', 'font-normal', 'text-muted-foreground']) {
      expect(listPage.classList.contains(cls)).toBe(true);
      expect(block.classList.contains(cls)).toBe(true);
    }
  });

  it('collapses its labels to icons by the row\'s own width: the empty Sort button keeps an accessible name', () => {
    render(<Host />);
    const sort = screen.getAllByTestId('condition-sort')[0];
    expect(sort.getAttribute('aria-label')).toBeTruthy();
    expect(screen.getByTestId('condition-chips').className).toContain('@container/conditions');
  });
});
