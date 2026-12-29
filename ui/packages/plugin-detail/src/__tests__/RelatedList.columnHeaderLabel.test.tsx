/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `RelatedList` translates a column's DISPLAY TEXT into the adapter's
 * vocabulary before delivery (objectui#5351) — the header counterpart of the
 * identity stamp objectui#5022 put in the same function.
 *
 * objectui#5022 moved IDENTITY resolution here and deliberately left the header
 * alone, because `data-table` still read `header: col.header || col.label`. The
 * 2026-08-20 ruling retired that alias, so the other half of the translation has
 * to move here with it. Without it, every `record_related_list` block whose
 * columns are authored the spec way (`{ field, label }` — the shape
 * `ListColumnSchema` declares, and the shape `record-related-list.tsx` passes
 * straight through as `columns`) would arrive HEADERLESS: live cells under a
 * blank title. That is a different failure from #5120's blank-cells-under-a-live
 * -header, which is why the two were filed as separate cards.
 *
 * Pinned through the REAL `data-table`, because a schema-level assertion cannot
 * see it: the column object looks complete at every RelatedList read site — it
 * always did, which is what made the identity half silent too.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { RelatedList } from '../RelatedList';

/**
 * Desktop, pinned rather than inherited (objectui#8399). `RelatedList` reads
 * `useIsMobile` (breakpoint 768): above it a `type="table"` list renders a real
 * `data-table`, below it an `object-gallery` card layout with no headers, no
 * cells and no sort.
 *
 * Every case here reads a rendered column HEADER.
 *
 * happy-dom's ambient `innerWidth` is 1024, so the desktop branch was inherited
 * here rather than chosen.
 */
beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});

const fields = {
  status: {
    type: 'select',
    label: 'SchemaLabel',
    options: [
      { value: 'planned', label: 'Planned' },
      { value: 'running', label: 'Running' },
    ],
  },
  // A label is optional on a field.
  note: { type: 'text' },
};

const rows = [
  { id: 't1', status: 'planned', extra: 'x', note: 'Call back' },
  { id: 't2', status: 'running' },
];

const makeDS = () => ({
  find: vi.fn(async () => rows),
  getObjectSchema: vi.fn(async () => ({ name: 'task', fields })),
});

function renderList(columns: any[]) {
  return render(
    <RelatedList
      title="Tasks"
      type="table"
      api="task"
      objectName="task"
      columns={columns}
      data={rows}
      dataSource={makeDS() as any}
    />,
  );
}

/** Every rendered header cell's text, in order. */
const headers = () =>
  Array.from(document.querySelectorAll('thead th')).map((th) => (th.textContent ?? '').trim());

describe('RelatedList — the spec `label` reaches the adapter as `header` (#5351)', () => {
  it('renders the header of a fully spec-spelled column', async () => {
    renderList([{ field: 'status', label: 'Status' }]);
    await waitFor(() => expect(screen.getByText('Status')).toBeInTheDocument());
    expect(headers()).toEqual(['Status']);
  });

  it('renders the header of a legacy `name` + `label` column', async () => {
    // `name` is objectui-side legacy that `columnIdentity` still folds; the
    // header translation is independent of which identity spelling was used.
    renderList([{ name: 'status', label: 'Status' }]);
    await waitFor(() => expect(screen.getByText('Status')).toBeInTheDocument());
    expect(headers()).toEqual(['Status']);
  });

  it('renders the header of an adapter-spelled column unchanged', async () => {
    renderList([{ accessorKey: 'status', header: 'Status' }]);
    await waitFor(() => expect(screen.getByText('Status')).toBeInTheDocument());
    expect(headers()).toEqual(['Status']);
  });

  it('never overwrites an author-supplied `header` with a divergent `label`', async () => {
    renderList([{ field: 'status', label: 'ignored', header: 'Status' }]);
    await waitFor(() => expect(screen.getByText('Status')).toBeInTheDocument());
    expect(headers()).toEqual(['Status']);
    expect(screen.queryByText('ignored')).not.toBeInTheDocument();
  });

  it('gives a column without a text of its own the label of its field, in both forms', async () => {
    // This case held the opposite until objectstack#39768: an object column that
    // names no text drew an empty header. The spec calls a column's `label` an
    // OVERRIDE, and the string form of the same column shows the field's label.
    const { unmount } = renderList([{ field: 'status' }]);
    await waitFor(() => expect(headers()).toEqual(['SchemaLabel']));
    unmount();
    renderList(['status']);
    await waitFor(() => expect(headers()).toEqual(['SchemaLabel']));
  });

  it('shows the name of a field that has no label, in both forms', async () => {
    renderList(['note', { field: 'note' }]);
    await waitFor(() => expect(headers()).toEqual(['note', 'note']));
    expect(screen.getAllByText('Call back')).toHaveLength(2);
  });

  it('leaves blank a header authored blank, and one of a column that is no field', async () => {
    renderList([{ field: 'status', label: '' }, { accessorKey: 'status', header: '' }, { accessorKey: 'extra' }, 'status']);
    // The string entry is the control: the object's fields have been read.
    await waitFor(() => expect(headers()).toEqual(['', '', '', 'SchemaLabel']));
  });
});

/**
 * objectstack#39768 — at 390 px the buttons left the title so little of its line
 * that it read "Li…". happy-dom lays nothing out, so the case reads the class
 * that lets the buttons take a row of their own below the phone breakpoint; the
 * measured pictures are with the card.
 */
describe('RelatedList — the head on a phone', () => {
  it('lets the buttons take a row of their own, on a phone only', async () => {
    renderList(['status']);
    const head = document.querySelector('[data-related-list-head]')!;
    const line = Array.from(head.querySelectorAll('*')).find((el) => el.className.includes?.('justify-between'))!;
    expect(line).toHaveClass('max-sm:flex-wrap');
    expect(line).not.toHaveClass('flex-wrap');
    // More buttons than one row holds take the next, instead of leaving the screen.
    expect(line.lastElementChild).toHaveClass('max-sm:flex-wrap', 'max-sm:shrink');
  });
});
