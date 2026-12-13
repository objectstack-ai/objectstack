/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41073 — a phone card's body line for a reference field the view
 * shows no column for reads the referenced record's NAME, as the table does.
 *
 * The card draws the object's `highlightFields` whether or not a column shows
 * them (objectstack#37891), and the fetch asked for them in `$select`, but
 * `$expand` named only the shown columns. So a `Field.user` assignee that a
 * view leaves out of its columns (`sys_task`'s "Assigned to Me") arrived as
 * its bare id and the card drew it with the unresolved marker, while the wide
 * table, showing the field as a column, drew the name.
 *
 * The data source here answers as the server does: a reference named in
 * `$expand` comes back as the related record, any other as its bare id.
 *
 * CONTROL: a reference whose target the reader cannot see. Expanding it does
 * not name it (the server's expansion runs under the reader's own access and
 * keeps the bare id), and the reader's own read of the record answers
 * "not found", so the card keeps the restricted face the table draws, never
 * the id.
 */
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, cleanup, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';

beforeAll(() => {
  registerAllFields();
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as unknown as Element['scrollIntoView'];
  }
});

const ORIGINAL_INNER_WIDTH = window.innerWidth;
function setWidth(px: number) {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: px });
}
afterEach(() => {
  cleanup();
  setWidth(ORIGINAL_INNER_WIDTH);
});

const OBJECT = 'task_41073';
const USER_ID = '4lB0r8YsNS2DPxUGBPa2mkLUAbr';
const HIDDEN_ID = 'Zq9HiddenProjectId00000001';

const DEFINITION = {
  name: OBJECT,
  nameField: 'title',
  highlightFields: ['status', 'assignee_id', 'project_id'],
  fields: {
    id: { type: 'text' },
    title: { type: 'text', label: 'Title' },
    status: { type: 'text', label: 'Status' },
    due_at: { type: 'text', label: 'Due' },
    assignee_id: { type: 'user', reference: 'sys_user', label: 'Assignee' },
    project_id: { type: 'lookup', reference: 'hidden_project_41073', label: 'Project' },
  },
};

/** The server: an `$expand`ed reference comes back as its record; a target the reader cannot read is not expanded. */
function makeDataSource() {
  const find = vi.fn(async (objectName: string, params: { $expand?: string[] } = {}) => {
    if (objectName !== OBJECT) return { data: [], total: 0 };
    const expand = new Set(params.$expand ?? []);
    const row = {
      id: 't1',
      title: 'Call the venue',
      status: 'open',
      due_at: 'tomorrow',
      assignee_id: expand.has('assignee_id') ? { id: USER_ID, name: 'Ada Lovelace' } : USER_ID,
      project_id: HIDDEN_ID,
    };
    return { data: [row], total: 1, hasMore: false, pageSize: 50 };
  });
  const dataSource = {
    find,
    // The reader's own read of the hidden target answers "not found".
    findOne: vi.fn(async () => null),
    getObjectSchema: async (name: string) =>
      name === OBJECT ? structuredClone(DEFINITION) : { name, fields: { id: { type: 'text' }, name: { type: 'text' } } },
  };
  return dataSource;
}

async function phoneCard() {
  setWidth(390);
  const dataSource = makeDataSource();
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource as never}>
        <ObjectGrid
          schema={{
            type: 'object-grid',
            objectName: OBJECT,
            // "Assigned to Me": the view shows no assignee column.
            columns: ['title', 'status', 'due_at'].map((field) => ({ field })),
            pagination: { pageSize: 50 },
          } as never}
          dataSource={dataSource as never}
        />
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  await waitFor(() => expect(document.querySelector('[data-testid="grid-mobile-card"]')).not.toBeNull());
  const card = document.querySelector('[data-testid="grid-mobile-card"]') as HTMLElement;
  return { card, dataSource };
}

describe('the phone card names a reference no column shows (objectstack#41073)', () => {
  it('expands the highlighted user field and draws the user\'s name, not the id', async () => {
    const { card, dataSource } = await phoneCard();
    const params = dataSource.find.mock.calls.at(-1)?.[1] as { $expand?: string[] };
    expect(params.$expand ?? [], 'the card draws the highlighted reference, so the fetch expands it').toContain('assignee_id');
    await waitFor(() => expect(within(card).getByText('Ada Lovelace')).toBeInTheDocument());
    expect(card.textContent).not.toContain(USER_ID);
  });

  it('CONTROL: a reference whose target the reader cannot see keeps the restricted face, not the id', async () => {
    const { card } = await phoneCard();
    await waitFor(() => expect(within(card).getByText('Restricted record')).toBeInTheDocument());
    expect(card.textContent).not.toContain(HIDDEN_ID);
  });
});
