/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39988 — on the record page a number, currency or percent value
 * reads on the left, and its in-place editor types it on the left too, so the
 * value does not jump across the row when the editor opens. The list grid's
 * editor keeps its column's side (`plugin-grid`'s
 * `inCellEditorAlign-39988`).
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DetailViewSection } from '@object-ui/types';
import { InlineEditProvider, RecordContextProvider, useInlineEdit } from '@object-ui/react';
import { DetailSection } from '../DetailSection';
import { DefaultRecordPageContext, DetailsColumnCapContext } from '../defaultRecordPage';
import { createEmptyFieldTally, RecordFieldListContext } from '../recordFieldList';

const OBJECT = 'specimen';
const objectSchema = {
  name: OBJECT,
  fields: {
    f_number: { type: 'number', label: 'Number' },
    f_currency: { type: 'currency', label: 'Currency', currency: 'USD' },
    f_percent: { type: 'percent', label: 'Percent' },
  },
};

const section = {
  title: 'Figures',
  fields: [
    { name: 'f_number', label: 'Number' },
    { name: 'f_currency', label: 'Currency' },
    { name: 'f_percent', label: 'Percent' },
  ],
} as unknown as DetailViewSection;

const record = {
  id: 'r1',
  f_number: 420,
  f_currency: 1299.95,
  f_percent: 0.75,
  updated_at: '2026-12-07T00:00:00.000Z',
};

function Section(props: { dataSource: unknown }) {
  const inline = useInlineEdit();
  return (
    <DetailSection
      section={section}
      data={{ ...record, ...(inline?.draft ?? {}) }}
      objectSchema={objectSchema}
      objectName={OBJECT}
      isEditing={inline?.editing ?? false}
      onFieldChange={inline?.setField}
      onEnterInlineEdit={vi.fn()}
      dataSource={props.dataSource}
    />
  );
}

function setup() {
  const dataSource = { update: vi.fn(async () => ({})) };
  return render(
    <RecordContextProvider
      objectName={OBJECT}
      recordId="r1"
      data={record}
      objectSchema={objectSchema as any}
      dataSource={dataSource as any}
      reread={vi.fn(async () => {})}
    >
      <InlineEditProvider canEdit>
        <DefaultRecordPageContext.Provider value>
          <DetailsColumnCapContext.Provider value={1}>
            <RecordFieldListContext.Provider
              value={{ showEmpty: true, toggleShowEmpty: vi.fn(), emptyFields: createEmptyFieldTally() }}
            >
              <Section dataSource={dataSource} />
            </RecordFieldListContext.Provider>
          </DetailsColumnCapContext.Provider>
        </DefaultRecordPageContext.Provider>
      </InlineEditProvider>
    </RecordContextProvider>,
  );
}

const rowOf = (label: string) =>
  screen.getByText(label, { exact: true }).closest('[data-detail-field-row]') as HTMLElement;

/** Whether anything from `el` up to (and including) `stop` right-aligns its content. */
function rightAlignedWithin(el: Element, stop: Element): boolean {
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (/(^|\s)(text-right|justify-end)(\s|$)/.test(node.getAttribute('class') ?? '')) return true;
    if (node === stop) break;
  }
  return false;
}

afterEach(cleanup);

describe('objectstack#39988 — a figure edited in place on the record page stays on the left', () => {
  for (const [name, label] of [['f_number', 'Number'], ['f_currency', 'Currency'], ['f_percent', 'Percent']] as const) {
    it(`${label}: the read face is on the left, and so is the text its editor types`, async () => {
      setup();
      const row = rowOf(label);
      const trigger = row.querySelector('[title="Click to edit"]') as HTMLElement;
      expect(trigger).toBeTruthy();
      expect(rightAlignedWithin(trigger, row), `${label}: read face`).toBe(false);
      fireEvent.click(trigger);
      const input = await waitFor(() => {
        const el = document.querySelector(`[data-field-in-place-editor="${name}"] input[data-in-cell-input]`) as HTMLInputElement | null;
        expect(el).toBeTruthy();
        return el!;
      });
      expect(input.type).toBe('number');
      expect(input.className, `${label}: editor`).not.toContain('text-right');
    });
  }
});
