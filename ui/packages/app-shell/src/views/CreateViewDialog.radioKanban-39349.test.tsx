// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A Studio "单选" field can group a kanban.
 *
 * Studio stores a single-choice field as `type: 'radio'`. The view-config
 * normalizer did not know `radio` (nor `multiselect`, `checkboxes`), so it fell
 * to `'text'` and the kanban group-by pick dropped it: only the user and lookup
 * fields were offered, and the default was the first of them (创建人).
 *
 * What is pinned:
 *   - `radio`, `multiselect` and `checkboxes` derive the `select` category;
 *   - the kanban pick offers a radio field, and still offers a single
 *     user / lookup field and a boolean;
 *   - it does not offer a multi-valued field (`multiselect`, `checkboxes`, a
 *     `multiple` lookup): the board puts a card holding several values in one
 *     lane named by all of them, which `os validate` warns on;
 *   - the default is the first option-bearing field, ahead of a user field
 *     listed before it.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor, screen, within, act } from '@testing-library/react';
import { MetadataClient } from '@object-ui/data-objectstack';
import { deriveFieldOptions } from '@object-ui/plugin-view/core';

function wire() {
  return vi.fn(async () =>
    new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }));
}
let client: MetadataClient;

vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));

import { CreateViewDialog } from './CreateViewDialog';

const OPTS = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
];

/** The card's object: the user fields come first, as the system fields do. */
const TICKET = {
  name: 'ticket',
  label: 'Ticket',
  fields: {
    title: { type: 'text', label: 'Title' },
    created_by: { type: 'user', label: '创建人' },
    owner: { type: 'lookup', label: '负责人', reference: 'sys_user' },
    watchers: { type: 'lookup', label: '关注人', reference: 'sys_user', multiple: true },
    is_open: { type: 'boolean', label: '未关闭' },
    jinji_chengdu: { type: 'radio', label: '紧急程度', options: OPTS },
    zhuangtai: { type: 'radio', label: '状态', options: OPTS },
    biaoqian: { type: 'multiselect', label: '标签', options: OPTS },
    qudao: { type: 'checkboxes', label: '渠道', options: OPTS },
  },
};

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
const picker = () => screen.getByTestId('create-view-required-groupByField');

async function openKanban() {
  render(<CreateViewDialog open onOpenChange={() => {}} onCreate={vi.fn(() => true)} objectDef={TICKET} />);
  await waitFor(() => expect((screen.getByTestId('create-view-type-kanban') as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByTestId('create-view-type-kanban'));
  await settle();
}

async function laneLabels(): Promise<string[]> {
  await waitFor(() => expect(picker()).toBeEnabled());
  fireEvent.keyDown(picker(), { key: 'ArrowDown' });
  const listbox = await screen.findByRole('listbox');
  return within(listbox).getAllByRole('option').map((o) => o.textContent ?? '');
}

beforeEach(() => {
  cleanup();
  client = new MetadataClient({ baseUrl: 'http://localhost', fetch: wire() as unknown as typeof fetch });
});

describe('the spec choice types derive the select category', () => {
  it.each(['radio', 'multiselect', 'checkboxes'])('%s → select', (type) => {
    const [opt] = deriveFieldOptions({ fields: { f: { type, options: OPTS } } });
    expect(opt.type).toBe('select');
  });

  it('carries a declared `multiple` and leaves it off otherwise', () => {
    const opts = deriveFieldOptions({ fields: { one: { type: 'lookup' }, many: { type: 'lookup', multiple: true } } });
    expect(opts.find((o) => o.value === 'one')).not.toHaveProperty('multiple');
    expect(opts.find((o) => o.value === 'many')?.multiple).toBe(true);
  });
});

describe('a Studio 单选 field groups a kanban', () => {
  it('offers the radio fields and the single user / lookup / boolean fields, not the multi-valued ones', async () => {
    await openKanban();
    expect(await laneLabels()).toEqual([
      'console.objectView.selectField',
      '创建人',
      '负责人',
      '未关闭',
      '紧急程度',
      '状态',
    ]);
  });

  it('defaults to the first option-bearing field, not the user field listed before it', async () => {
    await openKanban();
    await waitFor(() => expect(picker()).toHaveTextContent('紧急程度'));
  });
});
