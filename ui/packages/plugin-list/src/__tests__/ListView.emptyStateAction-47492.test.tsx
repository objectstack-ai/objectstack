// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47492 — `ListView`'s `emptyStateAction`: a node the host draws in
 * the empty state, after the add-record action. It is about a list that is
 * empty by itself, so a list the reader's own search emptied draws none. Not
 * passed, the empty state is the same markup as before the prop existed.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { ListView } from '../ListView';

afterEach(cleanup);

const ACTION = <button type="button" data-testid="host-action">Preview</button>;

async function mountEmpty(emptyStateAction?: ReactNode, search?: string) {
  const ds = {
    find: vi.fn().mockResolvedValue([]),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  } as unknown as DataSource;
  const schema = { type: 'list-view', objectName: 'tasks', viewType: 'grid', columns: ['name'] } as ListViewSchema;
  const { container } = render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={ds}>
        <ListView
          schema={schema}
          dataSource={ds}
          onAddRecord={vi.fn()}
          {...(search ? { initialSearchTerm: search } : {})}
          {...(emptyStateAction ? { emptyStateAction } : {})}
        />
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  await waitFor(() => expect(container.querySelector('[data-testid="empty-state"]')).not.toBeNull());
  return container.querySelector('[data-testid="empty-state"]') as HTMLElement;
}

describe('ListView’s emptyStateAction (objectstack#47492)', () => {
  it('is drawn in the add-record action’s row, after it', async () => {
    const state = await mountEmpty(ACTION);
    const add = state.querySelector('[data-testid="empty-state-add-record"]')!;
    const host = state.querySelector('[data-testid="host-action"]')!;
    expect(host.parentElement).toBe(add.parentElement);
    expect(add.nextElementSibling).toBe(host);
  });

  it('is not drawn while the reader’s own search is what emptied the list', async () => {
    const state = await mountEmpty(ACTION, 'nothing');
    expect(state.querySelector('[data-testid="empty-state-clear-search"]')).not.toBeNull();
    expect(state.querySelector('[data-testid="host-action"]')).toBeNull();
  });

  it('CONTROL — not passed, the add-record action draws bare, with no row around it', async () => {
    const state = await mountEmpty();
    const add = state.querySelector('[data-testid="empty-state-add-record"]')!;
    expect(add.parentElement!.className).not.toContain('flex-wrap');
    expect(state.querySelectorAll('button')).toHaveLength(1);
  });
});
