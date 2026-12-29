/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43735 — gallery sections on a `select` field stand in the order
 * the field declares its options, as the grid's groups and the server's sort
 * do. They stood in the order of the stored codes: high, low, urgent.
 */
import { describe, it, expect, vi } from 'vitest';
import type * as React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ObjectGallery } from '../ObjectGallery';
import { SchemaRendererProvider } from '@object-ui/react';

const objectSchema = {
  fields: {
    title: { type: 'text', label: 'Title' },
    team: { type: 'text', label: 'Team' },
    priority: {
      type: 'select',
      label: 'Priority',
      options: [
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' },
        { value: 'urgent', label: 'Urgent' },
      ],
    },
  },
};

const data = [
  { id: 't1', title: 'First card', team: 'b', priority: 'urgent' },
  { id: 't2', title: 'Second card', team: 'a', priority: null },
  { id: 't3', title: 'Third card', team: 'a', priority: 'high' },
  { id: 't4', title: 'Fourth card', team: 'a', priority: 'retired' },
  { id: 't5', title: 'Fifth card', team: 'b', priority: 'low' },
  { id: 't6', title: 'Sixth card', team: 'a', priority: 'urgent' },
];

type Level = { field: string; order?: 'asc' | 'desc' };

const sections = async (fields: Level[]): Promise<string[]> => {
  const dataSource = {
    find: vi.fn().mockResolvedValue(data),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn().mockResolvedValue(objectSchema),
  };
  const { container } = render(
    <SchemaRendererProvider
      dataSource={dataSource as unknown as React.ComponentProps<typeof SchemaRendererProvider>['dataSource']}
    >
      <ObjectGallery
        schema={{
          type: 'object-gallery',
          objectName: 'task',
          gallery: { titleField: 'title', visibleFields: ['team'] },
          grouping: { fields },
        } as never}
      />
    </SchemaRendererProvider>,
  );
  await waitFor(() => expect(screen.getByText('First card')).toBeInTheDocument());
  return Array.from(container.querySelectorAll('button'))
    .map((b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim())
    .filter((t) => /\d+$/.test(t));
};

describe('ObjectGallery: sections on an option field follow its declared order (objectstack#43735)', () => {
  it('ascending: the options as declared, then a value they do not list, then the empty section', async () => {
    expect(await sections([{ field: 'priority', order: 'asc' }])).toEqual(['Low1', 'High1', 'Urgent2', 'retired1', '(empty)1']);
  });

  it('descending: the options reversed, with the unlisted value and the empty section still last', async () => {
    expect(await sections([{ field: 'priority', order: 'desc' }])).toEqual(['Urgent2', 'High1', 'Low1', 'retired1', '(empty)1']);
  });

  it('a second level on an option field follows it inside each first-level section', async () => {
    const drawn = await sections([{ field: 'team', order: 'asc' }, { field: 'priority', order: 'asc' }]);
    expect(drawn).toHaveLength(6);
    const at = drawn.map((h) => (['Low', 'High', 'Urgent', 'retired', '(empty)'].find((label) => h.includes(label))));
    expect(at).toEqual(['High', 'Urgent', 'retired', '(empty)', 'Low', 'Urgent']);
  });

  it('CONTROL: a text field keeps the order of its labels', async () => {
    expect(await sections([{ field: 'team', order: 'desc' }])).toEqual(['b2', 'a4']);
  });
});
