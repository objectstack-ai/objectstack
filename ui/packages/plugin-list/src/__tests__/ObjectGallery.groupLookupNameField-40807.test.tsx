/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40807, the follow-up to #38794 (`ObjectGallery.groupLookupLabel-38794.test.tsx`).
 *
 * N1: a gallery grouped by a lookup names each group by the TARGET object's
 * declared `nameField`, read off the target's definition the way the kanban
 * swimlanes and the server-grouped grid read it. A target that names records
 * by a key outside the name-ish ladder (`code` here) was labelled by the
 * record id.
 *
 * N2: only a reference field's cell is a referenced record. A structured cell
 * of another type (an address) carries no id; it was keyed `''` and folded
 * into "(empty)" beside the truly empty cards.
 */

import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ObjectGallery } from '../ObjectGallery';
import { SchemaRendererProvider } from '@object-ui/react';

const schemas: Record<string, unknown> = {
  task: {
    name: 'task',
    fields: {
      title: { type: 'text', label: 'Title' },
      project: { type: 'lookup', label: 'Project', reference: 'project' },
      site: { type: 'address', label: 'Site' },
    },
  },
  // The target names its records by `code`, a key no name-ish rung reads.
  project: {
    name: 'project',
    nameField: 'code',
    fields: { code: { type: 'text', label: 'Code' } },
  },
};

const hq = { street: '1 Main St', city: 'Springfield' };
const depot = { street: '9 Dock Rd', city: 'Shelbyville' };

const data = [
  { id: 't1', title: 'Ingest pipeline', project: { id: 'p1', code: 'DATA-PLATFORM' }, site: hq },
  { id: 't2', title: 'Warehouse schema', project: { id: 'p1', code: 'DATA-PLATFORM' }, site: hq },
  { id: 't3', title: 'App wireframes', project: { id: 'p2', code: 'MOBILE' }, site: depot },
  { id: 't4', title: 'Orphan', project: null, site: null },
];

const renderGallery = (field: string) => {
  const dataSource = {
    find: vi.fn().mockResolvedValue(data),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn((name: string) => Promise.resolve(schemas[name])),
  };
  const utils = render(
    <SchemaRendererProvider
      dataSource={dataSource as unknown as React.ComponentProps<typeof SchemaRendererProvider>['dataSource']}
    >
      <ObjectGallery
        schema={{
          type: 'object-gallery',
          objectName: 'task',
          gallery: { titleField: 'title' },
          grouping: { fields: [{ field, order: 'asc' }] },
        } as never}
      />
    </SchemaRendererProvider>,
  );
  return { ...utils, dataSource };
};

/** The group headers, in drawn order: each is a button carrying the label and its count. */
const headers = (container: HTMLElement): string[] =>
  Array.from(container.querySelectorAll('button'))
    .map((b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim())
    .filter((t) => /\d+$/.test(t));

describe('ObjectGallery — lookup groups by the target nameField, id-less object cells stay out of "(empty)" (objectstack#40807)', () => {
  it('N1: a lookup group is named by the target object\'s declared nameField, never by the record id', async () => {
    const { container, dataSource } = renderGallery('project');
    await waitFor(() => expect(headers(container)).toContain('DATA-PLATFORM2'));
    // The target's definition is the one read that names the groups.
    expect(dataSource.getObjectSchema).toHaveBeenCalledWith('project');
    const drawn = headers(container);
    expect(drawn).toEqual(['(empty)1', 'DATA-PLATFORM2', 'MOBILE1']);
    expect(drawn.some((h) => h.startsWith('p1') || h.startsWith('p2'))).toBe(false);
  });

  it('N2: an address cell is not a referenced record — one group per address, drawn by the field, apart from "(empty)"', async () => {
    const { container } = renderGallery('site');
    await waitFor(() => expect(screen.getByText('Ingest pipeline')).toBeInTheDocument());
    await waitFor(() => expect(headers(container)).toHaveLength(3));
    const drawn = headers(container);
    // Only the card with no address is empty.
    expect(drawn.filter((h) => h.startsWith('(empty)'))).toEqual(['(empty)1']);
    expect(drawn.find((h) => h.includes('1 Main St'))).toMatch(/Springfield.*2$/);
    expect(drawn.find((h) => h.includes('9 Dock Rd'))).toMatch(/Shelbyville.*1$/);
    expect(container.textContent ?? '').not.toContain('[object Object]');
  });
});
