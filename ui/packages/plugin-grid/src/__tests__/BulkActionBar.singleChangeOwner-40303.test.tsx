/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40303 — one selected record on a list page offers the record's
 * own actions plus the built-in Change Owner the bulk face offers, so ticking
 * one row instead of two does not take the action away.
 */
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { I18nProvider } from '@object-ui/react';
import { BulkActionBar } from '../components/SelectionBar';
import { CHANGE_OWNER_BULK_ACTION } from '../components/BulkActionBar';

afterEach(cleanup);

const renderBar = (ui: React.ReactElement) =>
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      {ui}
    </I18nProvider>,
  );

const exposedNames = () =>
  within(screen.getByTestId('bulk-actions-bar'))
    .queryAllByRole('button')
    .map((b) => b.getAttribute('data-testid'))
    .filter((id) => id !== 'bulk-selection-clear' && id !== 'selection-actions-more');

const row = { id: '7' };
const menu = (extra: Record<string, unknown> = {}) => ({
  row,
  canEdit: true,
  onEdit: () => {},
  canDelete: true,
  onDelete: () => {},
  ...extra,
});

describe('selection bar — one record keeps Change Owner (objectstack#40303)', () => {
  it('offers Edit, Change Owner and Delete, and runs Change Owner on the one row', () => {
    const onAction = vi.fn();
    renderBar(
      <BulkActionBar
        selectedRows={[row]}
        actions={['delete', CHANGE_OWNER_BULK_ACTION]}
        onAction={onAction}
        singleRowMenu={menu()}
      />,
    );
    expect(exposedNames()).toEqual([
      'selection-action-edit',
      `selection-action-${CHANGE_OWNER_BULK_ACTION}`,
      'selection-action-delete',
    ]);
    const button = screen.getByTestId(`selection-action-${CHANGE_OWNER_BULK_ACTION}`);
    expect(button).toHaveTextContent('Change Owner');
    fireEvent.click(button);
    expect(onAction).toHaveBeenCalledWith(CHANGE_OWNER_BULK_ACTION, [row]);
  });

  it('draws no Change Owner where the bulk face does not offer it', () => {
    renderBar(
      <BulkActionBar selectedRows={[row]} actions={['delete']} onAction={() => {}} singleRowMenu={menu()} />,
    );
    expect(exposedNames()).toEqual(['selection-action-edit', 'selection-action-delete']);
  });

  it('moves Change Owner behind More when the record has three actions of its own', async () => {
    const onAction = vi.fn();
    renderBar(
      <BulkActionBar
        selectedRows={[row]}
        actions={[CHANGE_OWNER_BULK_ACTION]}
        onAction={onAction}
        singleRowMenu={menu({ rowActionDefs: [{ name: 'share', label: 'Share' }, { name: 'clone', label: 'Clone' }] })}
      />,
    );
    expect(exposedNames()).toEqual(['row-action-inline-share', 'row-action-inline-clone', 'selection-action-edit']);
    expect(screen.queryByTestId(`selection-action-${CHANGE_OWNER_BULK_ACTION}`)).toBeNull();
    fireEvent.pointerDown(screen.getByTestId('selection-actions-more'), { button: 0, pointerType: 'mouse' });
    const item = await screen.findByTestId(`selection-menu-${CHANGE_OWNER_BULK_ACTION}`);
    expect(item).toHaveTextContent('Change Owner');
    fireEvent.click(item);
    expect(onAction).toHaveBeenCalledWith(CHANGE_OWNER_BULK_ACTION, [row]);
  });
});
