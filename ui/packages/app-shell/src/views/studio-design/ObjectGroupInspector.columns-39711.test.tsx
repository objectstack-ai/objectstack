// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39711 — Studio's group inspector offers a group's record-page column count
 * (`fieldGroups[].columns`): Auto (the key off), one or two. A group that
 * places a related table draws no fields, and the parse refuses `columns` on
 * it, so it offers none.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, within, fireEvent, cleanup } from '@testing-library/react';
import React from 'react';
import { MetadataCtx, type MetadataContextValue } from '@object-ui/react';
import { ObjectGroupInspector } from './ObjectGroupInspector';
import {
  canvasGroupColumns,
  groupColumnsFromSelect,
  groupColumnsSelectValue,
  readGroupColumns,
} from './groupColumnsControl';
import { t } from '../metadata-admin/i18n';

const draftWith = (group: Record<string, unknown>) => ({ fieldGroups: [group] });

afterEach(cleanup);

describe('ObjectGroupInspector — columns (#39711)', () => {
  it('a group of fields shows the columns control with its hint, reading the declared count', () => {
    render(
      <ObjectGroupInspector
        draft={draftWith({ key: 'device', label: 'Device', columns: 2 })}
        groupKey="device"
        onPatch={() => {}}
        onClose={() => {}}
      />,
    );
    const block = screen.getByTestId('group-columns');
    expect(within(block).getByText(t('engine.studio.designer.group.columnsOnRecordPage', 'en-US'))).toBeTruthy();
    expect(within(block).getByText(t('engine.studio.designer.group.columnsOnRecordPageHint', 'en-US'))).toBeTruthy();
    expect(within(block).getByText(t('engine.studio.designer.group.columnsTwo', 'en-US'))).toBeTruthy();
  });

  it('a group placing a related table offers no columns control', () => {
    render(
      <ObjectGroupInspector
        draft={draftWith({ key: 'lines', label: 'Lines', relatedList: 'order_line' })}
        groupKey="lines"
        onPatch={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByTestId('group-columns')).toBeNull();
  });
});

describe('groupColumnsControl helpers (#39711)', () => {
  it('reads only 1 or 2 off a stored group', () => {
    expect(readGroupColumns({ columns: 2 })).toBe(2);
    expect(readGroupColumns({ columns: 1 })).toBe(1);
    expect(readGroupColumns({ columns: 3 })).toBeUndefined();
    expect(readGroupColumns({ columns: '2' })).toBeUndefined();
    expect(readGroupColumns({})).toBeUndefined();
  });

  it('the canvas draws the declared count, else one column', () => {
    expect(canvasGroupColumns(2)).toBe(2);
    expect(canvasGroupColumns(1)).toBe(1);
    expect(canvasGroupColumns(undefined)).toBe(1);
  });

  it('the select value round-trips, with "" as Auto', () => {
    for (const v of [undefined, 1, 2] as const) {
      expect(groupColumnsFromSelect(groupColumnsSelectValue(v))).toBe(v);
    }
    expect(groupColumnsSelectValue(undefined)).toBe('');
  });
});

describe('placing a related table takes a declared columns count off (#39711)', () => {
  // A group that declares `columns` and holds no fields can be made a table
  // group. The schema refuses `columns` beside `relatedList`, and a table
  // group shows no columns control to take it off, so the placement itself
  // drops it, as it drops `fields`.
  const quote = { name: 'quote', label: 'Quote', fields: { name: { type: 'text', label: 'Name' } } };
  const quoteLine = {
    name: 'quote_line',
    label: 'Quote Line',
    fields: { quote: { type: 'master_detail', reference: 'quote', label: 'Quote', inlineEdit: 'grid' } },
  };
  const STORE: MetadataContextValue = {
    apps: [],
    objects: [quote, quoteLine],
    dashboards: [],
    reports: [],
    pages: [],
    loading: false,
    error: null,
    refresh: async () => {},
    invalidate: () => {},
    ensureType: async () => [],
    getItem: async () => null,
    getItemsByType: () => [],
    getTypeStatus: () => 'ready',
  };

  it('the patch that writes relatedList carries no columns', async () => {
    const onPatch = vi.fn();
    render(
      <MetadataCtx.Provider value={STORE}>
        <ObjectGroupInspector
          draft={{ ...quote, fieldGroups: [{ key: 'lines', label: 'Lines', columns: 2 }] }}
          objectName="quote"
          groupKey="lines"
          onPatch={onPatch}
          onClose={() => {}}
        />
      </MetadataCtx.Provider>,
    );
    fireEvent.keyDown(within(screen.getByTestId('group-related-table')).getByRole('combobox'), { key: 'ArrowDown' });
    fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: 'Quote Line (quote_line)' }));
    expect(onPatch.mock.calls.at(-1)![0].fieldGroups).toEqual([
      { key: 'lines', label: 'Lines', relatedList: 'quote_line' },
    ]);
  });
});
