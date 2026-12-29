/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#38794: a gallery grouped by a lookup names each group by the
 * referenced record, not "[object Object]". The lookup cell is the expanded
 * record; it is keyed by its id (two related records that share a name stay
 * two groups) and named by the shared referenced-record ladder, the one the
 * grid's group headers read. Measured on the showcase before the fix: one
 * "[object Object]" group holding every card.
 */

import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ObjectGallery } from '../ObjectGallery';
import { SchemaRendererProvider } from '@object-ui/react';

const objectSchema = {
  fields: {
    title: { type: 'text', label: 'Title' },
    status: { type: 'text', label: 'Status' },
    project: { type: 'lookup', label: 'Project', reference: 'project' },
  },
};

const data = [
  { id: 't1', title: 'Ingest pipeline', status: 'open', project: { id: 'p1', name: 'Data Platform' } },
  { id: 't2', title: 'Warehouse schema', status: 'open', project: { id: 'p1', name: 'Data Platform' } },
  { id: 't3', title: 'App wireframes', status: 'done', project: { id: 'p2', name: 'Mobile App' } },
  { id: 't4', title: 'Twin name', status: 'done', project: { id: 'p3', name: 'Mobile App' } },
  { id: 't5', title: 'Orphan', status: 'done', project: null },
];

const renderGallery = (field: string) => {
  const dataSource = {
    find: vi.fn().mockResolvedValue(data),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn().mockResolvedValue(objectSchema),
  };
  return render(
    <SchemaRendererProvider
      dataSource={dataSource as unknown as React.ComponentProps<typeof SchemaRendererProvider>['dataSource']}
    >
      <ObjectGallery
        schema={{
          type: 'object-gallery',
          objectName: 'task',
          gallery: { titleField: 'title', visibleFields: ['status'] },
          grouping: { fields: [{ field, order: 'asc' }] },
        } as never}
      />
    </SchemaRendererProvider>,
  );
};

/** The group headers, in drawn order: each is a button carrying the label and its count. */
const headers = (container: HTMLElement): string[] =>
  Array.from(container.querySelectorAll('button'))
    .map((b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim())
    .filter((t) => /\d+$/.test(t));

describe('ObjectGallery — a lookup grouping names the referenced record (objectstack#38794)', () => {
  it('one group per referenced record, named by it, ordered by name, never "[object Object]"', async () => {
    const { container } = renderGallery('project');
    await waitFor(() => expect(screen.getByText('Ingest pipeline')).toBeInTheDocument());
    const text = container.textContent ?? '';
    expect(text).not.toContain('[object Object]');
    const drawn = headers(container);
    expect(drawn.filter((h) => h.startsWith('Data Platform'))).toEqual(['Data Platform2']);
    // Keyed by id: the two "Mobile App" projects stay two groups.
    expect(drawn.filter((h) => h.startsWith('Mobile App'))).toEqual(['Mobile App1', 'Mobile App1']);
    expect(drawn.filter((h) => h.startsWith('(empty)'))).toEqual(['(empty)1']);
    expect(drawn.indexOf('Data Platform2')).toBeLessThan(drawn.indexOf('Mobile App1'));
  });

  it('CONTROL — a scalar grouping keeps its stored value as the label', async () => {
    const { container } = renderGallery('status');
    await waitFor(() => expect(screen.getByText('Ingest pipeline')).toBeInTheDocument());
    expect(headers(container)).toEqual(['done3', 'open2']);
  });
});
