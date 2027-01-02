/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45528: a field's `nullLabel` is drawn where the record holds
 * `null`, on each detail surface that hand-copies field metadata, and a row
 * that reads a word is not folded away as an empty one.
 *
 * The viewport is pinned to desktop: `RelatedList` swaps its table for a
 * gallery under `useIsMobile()` (objectui#8399).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';

import '@object-ui/components';
import type { DetailViewSection, HighlightField } from '@object-ui/types';
import { DetailSection } from '../DetailSection';
import { emptySectionsFoldCount, isFoldableEmptySection } from '../EmptySectionsFold';
import { hasCellValue, recordFieldValue } from '../emptiness';
import { HeaderHighlight } from '../HeaderHighlight';
import { RecordDetailPanel } from '../RecordDetailPanel';
import { RelatedList } from '../RelatedList';

// `RecordDetailPanel` mounts `DetailView`, whose `useRecordEditable` probes
// `POST /api/v1/security/explain`; one double at module scope (objectui#7439).
vi.stubGlobal(
  'fetch',
  vi.fn(async () => ({ ok: true, json: async () => ({ record: { visible: true } }) })),
);

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(cleanup);

const FIELDS = {
  credit_limit: { type: 'currency', label: 'Credit Limit', nullLabel: 'Unlimited' },
  // The control: no word, so an empty value keeps its placeholder.
  revenue: { type: 'currency', label: 'Revenue' },
};

const RECORD = { id: 'r1', credit_limit: null, revenue: null };

const words = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-slot="empty-value"]')).map((el) => el.textContent);

/** The word for the declared field, the dash for the control. */
function expectDeclaredFaces(container: HTMLElement) {
  expect(words(container)).toEqual(['Unlimited', '—']);
}

describe('the authored nullLabel reaches the detail cells (objectstack#45528)', () => {
  it('DetailSection: through the enrichment key list, from the object schema', () => {
    const section = {
      title: 'S',
      fields: [{ name: 'credit_limit' }, { name: 'revenue' }],
    } as unknown as DetailViewSection;
    const { container } = render(
      <DetailSection section={section} data={RECORD} objectSchema={{ fields: FIELDS }} />,
    );
    expectDeclaredFaces(container);
  });

  it('HeaderHighlight: the header chips share the enrichment key list', () => {
    const fields: HighlightField[] = [
      { name: 'credit_limit', label: 'Credit Limit' },
      { name: 'revenue', label: 'Revenue' },
    ];
    const { container } = render(
      <HeaderHighlight fields={fields} data={RECORD} objectSchema={{ fields: FIELDS }} />,
    );
    // The strip leaves out a value-less chip; one that reads a word stays.
    expect(words(container)).toEqual(['Unlimited']);
  });

  it('RecordDetailPanel: through the panel\'s own field build', async () => {
    const { container } = render(
      <RecordDetailPanel
        record={RECORD}
        objectName="deal"
        recordId="r1"
        objectSchema={{ fields: FIELDS }}
      />,
    );
    await waitFor(() => expect(container.textContent).toContain('Unlimited'));
    expectDeclaredFaces(container);
  });

  it('RelatedList: through the related table\'s cell bag', async () => {
    const dataSource = {
      getObjectSchema: vi.fn(async () => ({ name: 'deal', fields: { name: { type: 'text', label: 'Name' }, ...FIELDS } })),
      find: vi.fn(async () => ({ data: [{ ...RECORD, name: 'Tower' }], total: 1 })),
    };
    const { container } = render(
      <RelatedList
        title="Deals"
        type="table"
        api="deal"
        objectName="deal"
        referenceField="parent"
        parentId="P-1"
        dataSource={dataSource as any}
      />,
    );
    await waitFor(() => expect(container.querySelector('table')).not.toBeNull());
    await waitFor(() => expect(container.textContent).toContain('Tower'));
    // The control's column is all empty, so the list drops it; the column whose
    // empty value reads a word stays.
    expect(words(container.querySelector('tbody') as HTMLElement)).toEqual(['Unlimited']);
  });
});

describe('a row that reads a word is not an empty row (objectstack#45528)', () => {
  const sectionOf = (title: string, names: string[]) =>
    ({ title, fields: names.map((name) => ({ name })) }) as unknown as DetailViewSection;

  it('emptySectionsFoldCount and isFoldableEmptySection count it as content', () => {
    const limits = sectionOf('Limits', ['credit_limit']);
    const other = sectionOf('Other', ['revenue']);
    expect(isFoldableEmptySection(limits, RECORD, FIELDS)).toBe(false);
    expect(isFoldableEmptySection(other, RECORD, FIELDS)).toBe(true);
    expect(emptySectionsFoldCount([limits, other], RECORD, FIELDS)).toBe(0);
    // An absent value is not known to be empty by choice: it folds as before.
    expect(emptySectionsFoldCount([limits, other], { id: 'r1' }, FIELDS)).toBe(2);
  });

  it('DetailSection keeps it where its empty rows are hidden', () => {
    const names = ['a', 'b', 'c', 'revenue', 'credit_limit'];
    const text = (label: string) => ({ type: 'text', label });
    const fields = { ...FIELDS, a: text('A'), b: text('B'), c: text('C') };
    const { container } = render(
      <DetailSection section={sectionOf('S', names)} data={{ ...RECORD, a: 'x' }} objectSchema={{ fields }} />,
    );
    expect(container).toHaveTextContent('credit_limit');
    expect(words(container)).toEqual(['Unlimited']);
    expect(container).toHaveTextContent('Show 3 empty fields');
  });

  it('a value beside the word is never copied: the value is still empty', () => {
    expect(hasCellValue(recordFieldValue(RECORD, { name: 'credit_limit' }))).toBe(false);
    expect(recordFieldValue(RECORD, { name: 'credit_limit' })).toBeNull();
    expect(recordFieldValue({}, { name: 'credit_limit' })).toBeUndefined();
    expect(recordFieldValue(RECORD, { name: 'credit_limit', value: 5 })).toBe(5);
  });
});

describe('an empty owner reads its word on the record page (objectstack#48380)', () => {
  const fields = {
    a: { type: 'text', label: 'A' },
    b: { type: 'text', label: 'B' },
    c: { type: 'text', label: 'C' },
    name: { type: 'text', label: 'Name' },
    owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner', nullLabel: '无人' },
  };
  const section = { title: 'S', fields: Object.keys(fields).map((name) => ({ name })) } as unknown as DetailViewSection;
  const draw = (owner: Record<string, unknown>, defs: Record<string, unknown> = fields) =>
    render(<DetailSection section={section} data={{ id: 't1', name: 'Ticket', a: null, b: null, c: null, ...owner }} objectSchema={{ fields: defs }} />).container;

  it('the line stays in view beside the folded empty fields', () => {
    const container = draw({ owner_id: null });
    expect(words(container)).toEqual(['无人']);
    expect(container).toHaveTextContent('Show 3 empty fields');
  });

  it('without the word the line is folded, as before', () => {
    const { nullLabel: _word, ...plain } = fields.owner_id;
    const container = draw({ owner_id: null }, { ...fields, owner_id: plain });
    expect(words(container)).toEqual([]);
    expect(container).toHaveTextContent('Show 4 empty fields');
  });

  it('an owner the reader may not read is never called nobody', () => {
    expect(draw({ owner_id: 'u_hidden' })).not.toHaveTextContent('无人');
    expect(draw({})).not.toHaveTextContent('无人');
  });
});
