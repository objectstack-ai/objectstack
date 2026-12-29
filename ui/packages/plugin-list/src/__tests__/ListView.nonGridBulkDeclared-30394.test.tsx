/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#30394, objectstack#36496 — the NON-grid selection bar (kanban /
 * calendar / gallery / …), which ListView draws itself, draws what every grid
 * of the object draws: the object's actions placed at `selection`, labelled
 * from their declaration, in the order the object's `actionLayout.selection`
 * gives, then the built-in Delete where the object allows it. An action not
 * placed at `selection` draws nothing. The view lists nothing.
 *
 * The grid's half is pinned in plugin-grid's `resolveBulkActions.test.ts`;
 * this file pins the same rule on the bar ListView renders for every other view.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, screen, cleanup, fireEvent } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { SchemaRendererProvider } from '@object-ui/react';
import type { ListViewSchema } from '@object-ui/types';
import { ListView } from '../ListView';

const ROWS = [{ id: 'l1', name: 'Lead One' }, { id: 'l2', name: 'Lead Two' }];

function makeDataSource(
  objectName: string,
  opts: { actions?: unknown[]; actionLayout?: unknown; noSchema?: boolean } = {},
) {
  const ds: Record<string, unknown> = {
    find: vi.fn().mockResolvedValue(ROWS.map(r => ({ ...r }))),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
  if (!opts.noSchema) {
    ds.getObjectSchema = vi.fn().mockResolvedValue({
      name: objectName,
      fields: { id: { type: 'text' }, name: { type: 'text' } },
      ...(opts.actions ? { actions: opts.actions } : {}),
      ...(opts.actionLayout ? { actionLayout: opts.actionLayout } : {}),
    });
  }
  return ds;
}

/**
 * Stand in for the gallery renderer and select every row as soon as it mounts:
 * the bar only renders with a non-empty selection (the device
 * `ListView.bulkDeleteVisibleWhen.test.tsx` uses).
 */
function registerSelectingGallery() {
  ComponentRegistry.register('object-gallery', (props: any) => {
    const onRowSelect = props.onRowSelect;
    React.useEffect(() => {
      onRowSelect?.(ROWS);
    }, [onRowSelect]);
    return <div data-testid="gallery-stub" />;
  });
}

function renderGallery(objectName: string, ds: Record<string, unknown>) {
  const onBulkAction = vi.fn();
  const schema: ListViewSchema = {
    type: 'list-view',
    objectName,
    viewType: 'gallery',
    fields: ['name'],
  };
  render(
    <SchemaRendererProvider dataSource={ds as any}>
      <ListView schema={schema} dataSource={ds as any} onBulkAction={onBulkAction} />
    </SchemaRendererProvider>,
  );
  return { onBulkAction };
}

const barOrder = () =>
  Array.from(screen.getByTestId('bulk-actions-bar').querySelectorAll('[data-testid^="bulk-action-"]'))
    .map(el => el.getAttribute('data-testid'));

describe('ListView non-grid bulk bar draws the object\'s selection actions (objectstack#36496)', () => {
  let prevGallery: ReturnType<typeof ComponentRegistry.get>;

  beforeEach(() => {
    prevGallery = ComponentRegistry.get('object-gallery');
    registerSelectingGallery();
  });

  afterEach(() => {
    cleanup();
    if (prevGallery) ComponentRegistry.register('object-gallery', prevGallery);
    else ComponentRegistry.unregister('object-gallery');
  });

  it('draws each action placed at `selection` with its declared label, then Delete, and skips one placed elsewhere', async () => {
    const ds = makeDataSource('lead_a', {
      actions: [
        { name: 'qualify_lead', label: 'Qualify', locations: ['selection'] },
        { name: 'create_campaign', label: 'Campaign', locations: ['record'] },
      ],
    });
    const { onBulkAction } = renderGallery('lead_a', ds);

    await waitFor(() => expect(screen.getByTestId('bulk-actions-bar')).toBeInTheDocument());
    const qualify = await screen.findByTestId('bulk-action-qualify_lead');
    // The declaration's label, not the title-cased name (`Qualify Lead`).
    expect(qualify).toHaveTextContent('Qualify');
    expect(qualify).not.toHaveTextContent('Qualify Lead');
    expect(screen.queryByTestId('bulk-action-create_campaign')).toBeNull();
    expect(barOrder()).toEqual(['bulk-action-qualify_lead', 'bulk-action-delete']);

    // The action dispatches through the host by its name.
    fireEvent.click(qualify);
    expect(onBulkAction).toHaveBeenCalledWith('qualify_lead', ROWS);
  });

  it('orders the bar by the object\'s `actionLayout.selection`', async () => {
    const ds = makeDataSource('lead_b', {
      actions: [
        { name: 'qualify_lead', label: 'Qualify', locations: ['selection'] },
        { name: 'send_blast', label: 'Blast', locations: ['selection'] },
      ],
      actionLayout: { selection: { pinned: ['send_blast'] } },
    });
    renderGallery('lead_b', ds);

    await screen.findByTestId('bulk-action-send_blast');
    expect(barOrder()).toEqual(['bulk-action-send_blast', 'bulk-action-qualify_lead', 'bulk-action-delete']);
  });

  it('draws only Delete when the schema cannot be read', async () => {
    const ds = makeDataSource('lead_c', { noSchema: true });
    renderGallery('lead_c', ds);

    await waitFor(() => expect(screen.getByTestId('bulk-actions-bar')).toBeInTheDocument());
    expect(barOrder()).toEqual(['bulk-action-delete']);
  });
});
