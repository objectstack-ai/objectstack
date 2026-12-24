/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44918 — a gallery section on a choice field is headed by the
 * option's label, in the reader's language, as the card's cell and the grid's
 * group heading draw it. It was headed by the stored code: `in_progress`.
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
    team: { type: 'text', label: 'Team' },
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
    fieldOptions: {
      task: {
        status: { todo: '待办', in_progress: '进行中', done: '已完成' },
        priority: { low: '低', medium: '中', urgent: '紧急' },
      },
    },
  },
};

type Row = { id: string; title: string; team?: string; status?: string | null; priority?: string | null };
type Level = { field: string; order?: 'asc' | 'desc' };

const renderSections = async (rows: Row[], fields: Level[], language?: 'zh') => {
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
  const { container } = render(language
    ? <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false, resources: { zh } }}>{gallery}</I18nProvider>
    : gallery);
  await waitFor(() => expect(screen.getAllByText(rows[0].title).length).toBeGreaterThan(0));
  const buttons = () => Array.from(container.querySelectorAll('button')).filter((b) => /\d+$/.test(b.textContent ?? ''));
  return {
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
