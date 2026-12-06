// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39711 — Studio's group inspector offers a group's record-page column count
 * (`fieldGroups[].columns`): Auto (the key off), one or two. A group that
 * places a related table draws no fields, and the parse refuses `columns` on
 * it, so it offers none.
 */
import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import React from 'react';
import { ObjectGroupInspector } from './ObjectGroupInspector';
import {
  canvasGroupColumns,
  groupColumnsFromSelect,
  groupColumnsSelectValue,
  readGroupColumns,
} from './groupColumnsControl';
import { t } from '../metadata-admin/i18n';

const draftWith = (group: Record<string, unknown>) => ({ fieldGroups: [group] });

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
    expect(within(block).getByText(t('engine.studio.designer.group.columnsLabel', 'en-US'))).toBeTruthy();
    expect(within(block).getByText(t('engine.studio.designer.group.columnsHint', 'en-US'))).toBeTruthy();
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
