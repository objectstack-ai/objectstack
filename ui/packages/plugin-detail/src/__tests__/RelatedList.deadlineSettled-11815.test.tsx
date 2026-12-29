/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#11815 — a related list judges each CHILD row's declared deadline
 * against that row (never the parent record), and asks the server for the
 * fields its `settledWhen` reads when no column shows them.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import * as React from 'react';
import { formatDate } from '@object-ui/fields';
import { RelatedList } from '../RelatedList';

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});

/** Capture the schema `RelatedList` hands to `SchemaRenderer` (the data-table). */
const h = vi.hoisted(() => ({ schema: null as any }));
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    SchemaRenderer: (props: any) => {
      h.schema = props.schema;
      return null;
    },
  };
});

const OBJECT = 'task';
const daysAgo = (n: number): string => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
};

const FIELDS = {
  title: { type: 'text', label: 'Title' },
  status: { type: 'text', label: 'Status' },
  project_id: { type: 'text', label: 'Project' },
  due_date: { type: 'date', label: 'Due', dueLike: true, settledWhen: "record.status == 'done'" },
};
const ROWS = [
  { id: 't1', title: 'Open', status: 'open', due_date: daysAgo(5), project_id: 'p1' },
  { id: 't2', title: 'Done', status: 'done', due_date: daysAgo(5), project_id: 'p1' },
];

const makeDataSource = () => ({
  getObjectSchema: vi.fn(async () => ({ name: OBJECT, fields: FIELDS })),
  find: vi.fn(async () => ({ data: ROWS, total: ROWS.length })),
});

beforeEach(() => {
  h.schema = null;
});
afterEach(cleanup);

const renderList = (ds: ReturnType<typeof makeDataSource>) =>
  render(
    <RelatedList
      title="Tasks"
      type="table"
      api={OBJECT}
      objectName={OBJECT}
      referenceField="project_id"
      parentId="p1"
      dataSource={ds as any}
      columns={['title', 'due_date']}
    />,
  );

const drawCell = (row: Record<string, unknown>) => {
  const col = (h.schema?.columns ?? []).find((c: any) => c.accessorKey === 'due_date');
  const { container } = render(<>{col.cell(row.due_date, row)}</>);
  const span = container.querySelector('span.tabular-nums') as HTMLElement | null;
  return {
    text: span?.textContent ?? '',
    title: span?.getAttribute('title') ?? '',
    red: !!span?.className.includes('text-red-600'),
  };
};

describe('RelatedList — each child row is judged on its own (objectui#11815)', () => {
  it("an open row's declared deadline reads overdue, a done row's reads neutral", async () => {
    const ds = makeDataSource();
    renderList(ds);
    await waitFor(() => expect((h.schema?.columns ?? []).some((c: any) => c.accessorKey === 'due_date')).toBe(true));
    // A table cell paints the absolute face and carries the relative phrase as
    // its tooltip (objectstack#26344), so the verdict reads in both.
    const absolute = formatDate(ROWS[0].due_date, undefined, { locale: 'en-US' });
    expect(drawCell(ROWS[0])).toEqual({ text: absolute, title: 'Overdue 5d', red: true });
    expect(drawCell(ROWS[1])).toEqual({ text: absolute, title: '5 days ago', red: false });
  });

  it("asks for the settledWhen's operand when no column shows it", async () => {
    const ds = makeDataSource();
    renderList(ds);
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    const selects = ds.find.mock.calls.filter(([api]: any[]) => api === OBJECT).map(([, p]: any[]) => p?.$select);
    expect(selects.length).toBeGreaterThan(0);
    for (const sel of selects) expect(sel).toEqual(expect.arrayContaining(['id', 'title', 'due_date', 'status']));
  });
});
