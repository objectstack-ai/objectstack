/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #39711 — an object field group's declared column count
 * (`fieldGroups[].columns`, 1 or 2) on the record page.
 *
 * - The derivation carries it: the section's `columns` is the declared count
 *   (else the object-wide width, unchanged), and `fieldGroupColumns` says the
 *   group asked for it. A group that declares none carries no
 *   `fieldGroupColumns`, so its rendering is today's.
 * - The default record page's frameless face draws a declared group in that
 *   many columns whatever the page's cap: two under the field list's cap of 1
 *   (a two-column field list), one under the full page's cap of 3. The grid's
 *   container query still draws one column where the container is narrow.
 * - A wide field takes the whole row of a two-column group.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { DetailViewSection } from '@object-ui/types';
import { DetailSection } from '../DetailSection';
import { DefaultRecordPageContext, DetailsColumnCapContext, framelessSectionColumns } from '../defaultRecordPage';
import { createEmptyFieldTally, RecordFieldListContext, type RecordFieldList } from '../recordFieldList';
import { deriveFieldGroupDetailSections } from '../index';

afterEach(cleanup);

const repairOrder = {
  name: 'repair_order',
  fieldGroups: [
    { key: 'device', label: 'Device', columns: 2, fields: ['model', 'urgency', 'status', 'estimate', 'symptom'] },
    { key: 'notes', label: 'Notes', columns: 1, fields: ['note_a', 'note_b', 'note_c'] },
    { key: 'other', label: 'Other', fields: ['owner'] },
  ],
  fields: {
    model: { type: 'text', label: 'Model' },
    urgency: { type: 'select', label: 'Urgency', options: [{ value: 'high', label: 'High' }] },
    status: { type: 'text', label: 'Status' },
    estimate: { type: 'number', label: 'Estimate' },
    symptom: { type: 'textarea', label: 'Symptom' },
    note_a: { type: 'text', label: 'Note A' },
    note_b: { type: 'text', label: 'Note B' },
    note_c: { type: 'text', label: 'Note C' },
    owner: { type: 'text', label: 'Owner' },
  },
};

const data = {
  model: 'X-200',
  urgency: 'high',
  status: 'Open',
  estimate: 120,
  symptom: 'Does not power on',
  note_a: 'a',
  note_b: 'b',
  note_c: 'c',
  owner: 'Ada',
};

function sectionOf(key: string): DetailViewSection {
  const sections = deriveFieldGroupDetailSections(repairOrder)!;
  return sections.find((s) => s.name === key) as unknown as DetailViewSection;
}

function makeList(): RecordFieldList {
  return { showEmpty: false, toggleShowEmpty: vi.fn(), emptyFields: createEmptyFieldTally() };
}

function Page({ cap, children }: { cap: 1 | 3; children: React.ReactNode }) {
  return (
    <DefaultRecordPageContext.Provider value>
      <DetailsColumnCapContext.Provider value={cap}>
        <RecordFieldListContext.Provider value={makeList()}>{children}</RecordFieldListContext.Provider>
      </DetailsColumnCapContext.Provider>
    </DefaultRecordPageContext.Provider>
  );
}

const gridOf = (container: HTMLElement) => container.querySelector('[data-detail-field-row]')!.parentElement as HTMLElement;
const rowOf = (label: string) => screen.getByText(label, { exact: true }).closest('[data-detail-field-row]') as HTMLElement;

describe('deriveFieldGroupDetailSections carries a group\'s declared column count (#39711)', () => {
  it('a declared count sets columns and fieldGroupColumns; an undeclared group keeps the object-wide width', () => {
    const sections = deriveFieldGroupDetailSections(repairOrder)!;
    const byName = new Map(sections.map((s) => [s.name, s]));
    expect(byName.get('device')).toMatchObject({ columns: 2, fieldGroupColumns: 2 });
    expect(byName.get('notes')).toMatchObject({ columns: 1, fieldGroupColumns: 1 });
    const other = byName.get('other')!;
    expect('fieldGroupColumns' in other).toBe(false);
    // The object-wide width the derivation chose before #39711: the same for
    // every undeclared section, whatever the declared ones say.
    const withoutColumns = deriveFieldGroupDetailSections({
      ...repairOrder,
      fieldGroups: repairOrder.fieldGroups.map(({ columns: _c, ...g }) => g),
    })!;
    expect(other.columns).toBe(withoutColumns.find((s) => s.name === 'other')!.columns);
  });
});

describe('framelessSectionColumns with a declared count (#39711)', () => {
  it('the declared count decides in place of the cap and the field count', () => {
    expect(framelessSectionColumns(8, 1, 2)).toBe(2);
    expect(framelessSectionColumns(8, 3, 1)).toBe(1);
    expect(framelessSectionColumns(3, 3, 2)).toBe(2);
    // A lone field takes one column either way.
    expect(framelessSectionColumns(1, 3, 2)).toBe(1);
    // Undeclared: today's rule, unchanged.
    expect(framelessSectionColumns(8, 1)).toBe(1);
    expect(framelessSectionColumns(8, 3)).toBe(3);
  });
});

describe('the default record page draws a declared group in its count (#39711)', () => {
  it('columns: 2 under the field list cap of 1 draws a two-column field list, a wide field across the row', () => {
    const { container } = render(
      <Page cap={1}>
        <DetailSection section={sectionOf('device')} data={data} objectSchema={repairOrder as any} />
      </Page>,
    );
    const grid = gridOf(container);
    // Two columns where the container is wide enough, one below that.
    expect(grid.className.split(/\s+/)).toEqual(expect.arrayContaining(['grid-cols-1', '@xl:grid-cols-2']));
    // Still the field list: label-left rows with a hairline between them.
    expect(rowOf('Model').className).toContain('border-b');
    // The long-text field takes the whole row of the two columns.
    expect(rowOf('Symptom').className).toContain('@xl:col-span-2');
    expect(rowOf('Model').className).not.toContain('col-span-2');
  });

  it('columns: 1 on a full page (cap 3) keeps one column where the page would have laid out three', () => {
    const { container } = render(
      <Page cap={3}>
        <DetailSection section={sectionOf('notes')} data={data} objectSchema={repairOrder as any} />
      </Page>,
    );
    const classes = gridOf(container).className;
    expect(classes.split(/\s+/)).toContain('grid-cols-1');
    expect(classes).not.toMatch(/grid-cols-2|grid-cols-3/);
  });

  it('a group that declares none keeps today\'s rendering: one column under the cap of 1', () => {
    const { container } = render(
      <Page cap={1}>
        <DetailSection section={sectionOf('other')} data={data} objectSchema={repairOrder as any} />
      </Page>,
    );
    const classes = gridOf(container).className;
    expect(classes).not.toMatch(/grid-cols-2|grid-cols-3/);
  });
});
