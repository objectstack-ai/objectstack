/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42428 — the list's record link tells its host when the reader
 * is about to open the record (`RelatedRecordActionsValue.anticipateRecordOpen`),
 * so the host can start the record page's first read before the click:
 *
 *   - a primary press says `press`; a modifier or non-primary press (a new
 *     tab, whose page reads for itself) says nothing;
 *   - a mouse entering says `hover` and leaving says `leave`; a touch or pen
 *     pointer says neither;
 *   - CONTROLs: a host without the member, and a row that opens nothing, are
 *     drawn and clicked as before.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, RelatedRecordActionsProvider } from '@object-ui/react';

registerAllFields();

const rows = [
  { id: 'r1', name: 'Alice' },
  { id: 'r2', name: 'Bob' },
];

function makeHost(overrides: Record<string, unknown> = {}) {
  return {
    resolve: () => ({}),
    recordHref: (objectName: string, recordId: string | number) =>
      objectName === 'test_object' ? `/apps/demo/${objectName}/record/${encodeURIComponent(String(recordId))}` : null,
    openRecord: vi.fn(),
    anticipateRecordOpen: vi.fn(),
    ...overrides,
  } as any;
}

function renderGrid(host: any) {
  const schema: any = {
    type: 'object-grid' as const,
    objectName: 'test_object',
    columns: [{ field: 'name', label: 'Name', link: true }],
    data: { provider: 'value', items: rows },
  };
  return render(
    <ActionProvider>
      <RelatedRecordActionsProvider value={host}>
        <ObjectGrid schema={schema} />
      </RelatedRecordActionsProvider>
    </ActionProvider>,
  );
}

async function linkOf(name: string): Promise<HTMLElement> {
  await waitFor(() => expect(screen.getByText('Name')).toBeInTheDocument());
  const cells = await screen.findAllByTestId('link-cell');
  return cells.find((cell) => cell.textContent === name) as HTMLElement;
}

describe('[#42428] the record link anticipates its open', () => {
  it('a primary press says press, for its own row', async () => {
    const host = makeHost();
    renderGrid(host);
    const bob = await linkOf('Bob');
    expect(bob.tagName).toBe('A');
    fireEvent.pointerDown(bob, { button: 0, pointerType: 'mouse' });
    expect(host.anticipateRecordOpen.mock.calls).toEqual([['test_object', 'r2', 'press']]);
  });

  it('a modifier or non-primary press says nothing', async () => {
    const host = makeHost();
    renderGrid(host);
    const alice = await linkOf('Alice');
    fireEvent.pointerDown(alice, { button: 0, metaKey: true, pointerType: 'mouse' });
    fireEvent.pointerDown(alice, { button: 0, ctrlKey: true, pointerType: 'mouse' });
    fireEvent.pointerDown(alice, { button: 1, pointerType: 'mouse' });
    expect(host.anticipateRecordOpen).not.toHaveBeenCalled();
  });

  it('a mouse entering says hover and leaving says leave; touch says neither', async () => {
    const host = makeHost();
    renderGrid(host);
    const alice = await linkOf('Alice');
    fireEvent.pointerEnter(alice, { pointerType: 'mouse' });
    fireEvent.pointerLeave(alice, { pointerType: 'mouse' });
    fireEvent.pointerEnter(alice, { pointerType: 'touch' });
    fireEvent.pointerLeave(alice, { pointerType: 'touch' });
    expect(host.anticipateRecordOpen.mock.calls).toEqual([
      ['test_object', 'r1', 'hover'],
      ['test_object', 'r1', 'leave'],
    ]);
  });

  it('CONTROL: a host without the member draws the same anchor and a press throws nothing', async () => {
    const host = makeHost({ anticipateRecordOpen: undefined });
    renderGrid(host);
    const alice = await linkOf('Alice');
    expect(alice).toHaveAttribute('href', '/apps/demo/test_object/record/r1');
    expect(() => fireEvent.pointerDown(alice, { button: 0, pointerType: 'mouse' })).not.toThrow();
  });
});
