/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44918 — a gallery section on a choice field is headed by the
 * option's label, in the reader's language, as the card's cell and the grid's
 * group heading draw it. It was headed by the stored code: `in_progress`.
 *
 * objectstack#44921 — grouped by several fields, each level sorts in its own
 * `order`, as the grid's nested groups do. Every level took the first one's.
 *
 * objectstack#45140 — a section on a yes/no field is headed by the word the
 * grid's group heading draws (`grid.yes` / `grid.no`). It was headed `true`
 * or `false` in every language.
 */
import { describe, it, expect, vi } from 'vitest';
import type * as React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { SchemaRendererProvider } from '@object-ui/react';
import { ObjectGallery } from '../ObjectGallery';

const objectSchema = {
  fields: {
    title: { type: 'text', label: 'Title' },
    owner: { type: 'lookup', label: 'Owner', reference: 'person' },
    phase: { type: 'text', label: 'Phase' },
    team: { type: 'text', label: 'Team' },
    done: { type: 'boolean', label: 'Done' },
    // Declared out of alphabetical order, by code and by label, in both languages.
    status: {
      type: 'select',
      label: 'Status',
      options: [
        { value: 'todo', label: 'To Do' },
        { value: 'in_progress', label: 'In Progress' },
        { value: 'done', label: 'Done' },
      ],
    },
    priority: {
      type: 'select',
      label: 'Priority',
      options: [
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'urgent', label: 'Urgent' },
      ],
    },
  },
};

const zh = {
  crm: {
    // `fields` is what makes `crm` readable as an app's own translations.
    fields: { task: { status: '状态', priority: '优先级' } },
    fieldOptions: {
      task: {
        status: { todo: '待办', in_progress: '进行中', done: '已完成' },
        priority: { low: '低', medium: '中', urgent: '紧急' },
      },
    },
  },
};

type Row = { id: string; title: string; team?: string; done?: boolean | string | null; phase?: string | null; owner?: { id: string; name: string }; status?: string | null; priority?: string | null };
type Level = { field: string; order?: 'asc' | 'desc' };

const renderSections = async (rows: Row[], fields: Level[], language?: 'zh' | 'ko') => {
  const dataSource = {
    find: vi.fn().mockResolvedValue(rows),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn().mockResolvedValue(objectSchema),
  };
  const gallery = (
    <SchemaRendererProvider
      dataSource={dataSource as unknown as React.ComponentProps<typeof SchemaRendererProvider>['dataSource']}
    >
      <ObjectGallery
        schema={{
          type: 'object-gallery',
          objectName: 'task',
          gallery: { titleField: 'title', visibleFields: ['title'] },
          grouping: { fields },
        } as never}
      />
    </SchemaRendererProvider>
  );
  const { container, unmount } = render(language
    ? <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false, resources: { zh } }}>{gallery}</I18nProvider>
    : gallery);
  await waitFor(() => expect(screen.getAllByText(rows[0].title).length).toBeGreaterThan(0));
  const buttons = () => Array.from(container.querySelectorAll('button')).filter((b) => /\d+$/.test(b.textContent ?? ''));
  return {
    unmount,
    buttons,
    // The heading without its count, which is the last span.
    headings: () => buttons().map((b) => (b.querySelector('span')?.textContent ?? '').replace(/\s+/g, ' ').trim()),
  };
};

const rows: Row[] = [
  { id: 't1', title: 'Send the offer', status: 'done' },
  { id: 't2', title: 'Call the bank', status: 'in_progress' },
  { id: 't3', title: 'Order the parts', status: 'todo' },
];

describe('ObjectGallery: a section on a choice field is headed by its option label (objectstack#44918)', () => {
  it('a listed code reads as its label, in the order of the options', async () => {
    const { headings } = await renderSections(rows, [{ field: 'status', order: 'asc' }]);
    expect(headings()).toEqual(['To Do', 'In Progress', 'Done']);
  });

  it('in a Chinese console the headings are Chinese, and the order is the same', async () => {
    const { headings } = await renderSections(rows, [{ field: 'status', order: 'asc' }], 'zh');
    expect(headings()).toEqual(['待办', '进行中', '已完成']);
  });

  it('a code the options do not list shows as it is; an empty value keeps its word', async () => {
    const { headings } = await renderSections(
      [...rows, { id: 't4', title: 'Old card', status: 'on_hold' }, { id: 't5', title: 'New card', status: null }],
      [{ field: 'status', order: 'asc' }],
    );
    expect(headings()).toEqual(['To Do', 'In Progress', 'Done', 'on_hold', '(empty)']);
  });

  it('several levels in one heading: each part reads as its label', async () => {
    const { headings } = await renderSections(
      rows.map((row) => ({ ...row, priority: 'urgent' })),
      [{ field: 'status', order: 'asc' }, { field: 'priority', order: 'asc' }],
      'zh',
    );
    expect(headings()).toEqual(['待办 / 紧急', '进行中 / 紧急', '已完成 / 紧急']);
  });

  it('a section collapses by itself, and stays in its place', async () => {
    const { buttons, headings } = await renderSections(rows, [{ field: 'status', order: 'asc' }]);
    fireEvent.click(buttons()[1]);
    expect(screen.queryByText('Call the bank')).not.toBeInTheDocument();
    expect(screen.getAllByText('Send the offer').length).toBeGreaterThan(0);
    expect(headings()).toEqual(['To Do', 'In Progress', 'Done']);
  });
});

describe('ObjectGallery: each grouping level sorts in its own direction (objectstack#44921)', () => {
  const choices: Row[] = [
    { id: 'c1', title: 'Card 1', status: 'todo', priority: 'medium' },
    { id: 'c2', title: 'Card 2', status: 'in_progress', priority: 'low' },
    { id: 'c3', title: 'Card 3', status: 'todo', priority: 'urgent' },
    { id: 'c4', title: 'Card 4', status: 'in_progress', priority: 'medium' },
  ];
  const texts: Row[] = [
    { id: 'x1', title: 'Card 1', team: 'North', phase: '1' },
    { id: 'x2', title: 'Card 2', team: 'South', phase: '1' },
    { id: 'x3', title: 'Card 3', team: 'North', phase: '10' },
    { id: 'x4', title: 'Card 4', team: 'South', phase: null },
    { id: 'x5', title: 'Card 5', team: 'North', phase: '2' },
  ];
  const drawn = async (data: Row[], fields: Level[]) => {
    const { headings, unmount } = await renderSections(data, fields);
    const found = headings();
    unmount();
    return found;
  };

  it('choice fields, ascending then descending', async () => {
    expect(await drawn(choices, [{ field: 'status', order: 'asc' }, { field: 'priority', order: 'desc' }]))
      .toEqual(['To Do / Urgent', 'To Do / Medium', 'In Progress / Medium', 'In Progress / Low']);
  });

  it('choice fields, descending then ascending', async () => {
    expect(await drawn(choices, [{ field: 'status', order: 'desc' }, { field: 'priority', order: 'asc' }]))
      .toEqual(['In Progress / Low', 'In Progress / Medium', 'To Do / Medium', 'To Do / Urgent']);
  });

  it('text fields, ascending then descending', async () => {
    expect(await drawn(texts, [{ field: 'team', order: 'asc' }, { field: 'phase', order: 'desc' }]))
      .toEqual(['North / 10', 'North / 2', 'North / 1', 'South / 1', 'South / (empty)']);
  });

  it('text fields, descending then ascending', async () => {
    expect(await drawn(texts, [{ field: 'team', order: 'desc' }, { field: 'phase', order: 'asc' }]))
      .toEqual(['South / (empty)', 'South / 1', 'North / 1', 'North / 2', 'North / 10']);
  });

  it('a level with no direction set sorts ascending, whatever the level before it says', async () => {
    expect(await drawn(texts, [{ field: 'team', order: 'desc' }, { field: 'phase' }]))
      .toEqual(['South / (empty)', 'South / 1', 'North / 1', 'North / 2', 'North / 10']);
  });

  it('two records of one name: the sections of each stay together', async () => {
    const [first, second] = [{ id: 'p1', name: 'Ana' }, { id: 'p2', name: 'Ana' }];
    expect(await drawn([
      { id: 'o1', title: 'Card 1', owner: first, team: 'North' },
      { id: 'o2', title: 'Card 2', owner: second, team: 'East' },
      { id: 'o3', title: 'Card 3', owner: first, team: 'South' },
    ], [{ field: 'owner', order: 'asc' }, { field: 'team', order: 'asc' }]))
      .toEqual(['Ana / North', 'Ana / South', 'Ana / East']);
  });

  it('one level sorts as before, on a choice field and on a text field', async () => {
    expect(await drawn(rows, [{ field: 'status', order: 'desc' }])).toEqual(['Done', 'In Progress', 'To Do']);
    expect(await drawn(texts, [{ field: 'phase', order: 'asc' }])).toEqual(['(empty)', '1', '2', '10']);
    expect(await drawn(texts, [{ field: 'phase', order: 'desc' }])).toEqual(['10', '2', '1', '(empty)']);
  });
});

describe('ObjectGallery: a section on a yes/no field is headed by the word the grid draws (objectstack#45140)', () => {
  const tasks: Row[] = [
    { id: 'd1', title: 'Send the offer', done: true, team: 'false' },
    { id: 'd2', title: 'Call the bank', done: false, team: 'true' },
    { id: 'd3', title: 'Order the parts', done: null, team: 'North' },
  ];

  it.each([
    ['with no provider, in English', undefined, ['(empty)', 'No', 'Yes']],
    ['in Chinese', 'zh', ['(empty)', '否', '是']],
    // The one language where the grid's word is not the word of `common.no`.
    ['in Korean', 'ko', ['(empty)', '아니요', '예']],
  ] as const)('%s: both values read as words, in their place, and an empty value keeps its word', async (_name, language, expected) => {
    const { headings } = await renderSections(tasks, [{ field: 'done', order: 'asc' }], language);
    expect(headings()).toEqual(expected);
  });

  it('a value the server sends as text reads as the same word', async () => {
    const { headings } = await renderSections(
      tasks.map((row) => ({ ...row, done: row.done === null ? null : String(row.done) })),
      [{ field: 'done', order: 'desc' }],
    );
    expect(headings()).toEqual(['Yes', 'No', '(empty)']);
  });

  it('a text field that holds the letters true or false is left as written', async () => {
    const { headings } = await renderSections(tasks, [{ field: 'team', order: 'asc' }], 'zh');
    expect(headings()).toEqual(['false', 'North', 'true']);
  });
});
