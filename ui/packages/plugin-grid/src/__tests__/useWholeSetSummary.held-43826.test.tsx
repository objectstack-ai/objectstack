/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43826 — a grid the reader comes back to draws the footer figures
 * the data source still holds at once, and asks again behind them.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { announceActionWrite } from '@object-ui/core';
import { OpenRowEditsContext, RelatedReadersContext, createOpenRowEdits, createRelatedReaders } from '@object-ui/react';
import type { DataSource, HeldListAnswer, HeldListAsk } from '@object-ui/types';
import { useWholeSetSummary, type WholeSetSummaryInput } from '../useWholeSetSummary';

afterEach(cleanup);

/** The data source's held answers, as far as one question goes. */
function heldReads() {
  const held = new Map<string, HeldListAnswer>();
  const keyOf = (ask: HeldListAsk) => JSON.stringify([ask.resource, ask.request]);
  return {
    mark: () => ({ at: 0, writes: 0 }),
    hold: (ask: HeldListAsk, answer: HeldListAnswer) => { held.set(keyOf(ask), answer); },
    take: (ask: HeldListAsk) => held.get(keyOf(ask)),
    follow: vi.fn(),
    clear: () => held.clear(),
  };
}

function source() {
  const asks: { answer: (rows: unknown[]) => void; fail: (err: unknown) => void }[] = [];
  const queryGroupHeaders = vi.fn(() => new Promise((resolve, reject) => asks.push({ answer: resolve, fail: reject })));
  return { asks, dataSource: { queryGroupHeaders, heldListReads: heldReads() } as unknown as DataSource };
}

const input = (dataSource: DataSource, over: Partial<WholeSetSummaryInput> = {}): WholeSetSummaryInput => ({
  enabled: true,
  dataSource,
  objectName: 'plan_line',
  columns: [{ field: 'amount', summary: 'sum' }] as WholeSetSummaryInput['columns'],
  objectFields: { amount: { type: 'number' } } as WholeSetSummaryInput['objectFields'],
  objectFieldsPending: false,
  findParams: { $top: 25 },
  count: 300,
  reloadKey: '0',
  ...over,
});

/** One visit that was answered, then left. */
async function visit(s: ReturnType<typeof source>) {
  const first = renderHook(() => useWholeSetSummary(input(s.dataSource)));
  expect(first.result.current.status).toBe('pending');
  await waitFor(() => expect(s.asks).toHaveLength(1));
  await act(async () => s.asks[0].answer([{ count: 300, sum_amount: 40 }]));
  expect(first.result.current.row).toEqual({ count: 300, sum_amount: 40 });
  first.unmount();
}

describe('the footer figures on a return to the list', () => {
  it('are drawn at once and replaced when the answer differs', async () => {
    const s = source();
    await visit(s);
    const back = renderHook(() => useWholeSetSummary(input(s.dataSource)));
    expect(back.result.current).toEqual({ status: 'answered', row: { count: 300, sum_amount: 40 } });
    await waitFor(() => expect(s.asks).toHaveLength(2));
    await act(async () => s.asks[1].answer([{ count: 300, sum_amount: 55 }]));
    expect(back.result.current.row).toEqual({ count: 300, sum_amount: 55 });
  });

  it('stay when no answer comes, and go with a refusal', async () => {
    const s = source();
    await visit(s);
    const offline = renderHook(() => useWholeSetSummary(input(s.dataSource)));
    await waitFor(() => expect(s.asks).toHaveLength(2));
    await act(async () => s.asks[1].fail(new TypeError('Failed to fetch')));
    expect(offline.result.current.status).toBe('answered');
    offline.unmount();
    const refused = renderHook(() => useWholeSetSummary(input(s.dataSource)));
    await waitFor(() => expect(s.asks).toHaveLength(3));
    await act(async () => s.asks[2].fail({ httpStatus: 403 }));
    expect(refused.result.current.status).toBe('unavailable');
  });

  it('are not drawn for another question', async () => {
    const s = source();
    await visit(s);
    const filtered = renderHook(() => useWholeSetSummary(input(s.dataSource, { findParams: { $top: 25, $search: 'x' } })));
    expect(filtered.result.current.status).toBe('pending');
  });

  it('CONTROL: a data source that holds nothing asks on every visit, as before', async () => {
    const s = source();
    delete (s.dataSource as { heldListReads?: unknown }).heldListReads;
    await visit(s);
    const back = renderHook(() => useWholeSetSummary(input(s.dataSource)));
    expect(back.result.current.status).toBe('pending');
  });
});

describe("the footer figures when the assistant's turn is over (objectstack#44385)", () => {
  it('are asked for once more, and stay until the answer differs', async () => {
    const s = source();
    const list = createOpenRowEdits();
    const grid = renderHook(() => useWholeSetSummary(input(s.dataSource)), {
      wrapper: ({ children }) => <OpenRowEditsContext.Provider value={list}>{children}</OpenRowEditsContext.Provider>,
    });
    await waitFor(() => expect(s.asks).toHaveLength(1));
    await act(async () => s.asks[0].answer([{ count: 300, sum_amount: 40 }]));
    await act(async () => announceActionWrite());
    expect(s.asks).toHaveLength(1);
    await act(async () => announceActionWrite({ reread: true }));
    await waitFor(() => expect(s.asks).toHaveLength(2));
    expect(grid.result.current).toEqual({ status: 'answered', row: { count: 300, sum_amount: 40 } });
    await act(async () => s.asks[1].answer([{ count: 300, sum_amount: 55 }]));
    expect(grid.result.current.row).toEqual({ count: 300, sum_amount: 55 });
  });

  it('on a record page, are asked for once more when the page asks its parts (objectstack#45464)', async () => {
    const s = source();
    const readers = createRelatedReaders();
    const grid = renderHook(() => useWholeSetSummary(input(s.dataSource)), {
      wrapper: ({ children }) => <RelatedReadersContext.Provider value={readers}>{children}</RelatedReadersContext.Provider>,
    });
    await waitFor(() => expect(s.asks).toHaveLength(1));
    await act(async () => s.asks[0].answer([{ count: 300, sum_amount: 40 }]));
    // The rows are the list's to compare: no object is named for the figures.
    await act(async () => expect(await readers.readAgain()).toEqual([]));
    await waitFor(() => expect(s.asks).toHaveLength(2));
    expect(grid.result.current).toEqual({ status: 'answered', row: { count: 300, sum_amount: 40 } });
    await act(async () => s.asks[1].answer([{ count: 300, sum_amount: 55 }]));
    expect(grid.result.current.row).toEqual({ count: 300, sum_amount: 55 });
  });

  it.each([
    ['CONTROL: a grid that stands alone', null],
    ['a grid on a record page (objectstack#44608)', createOpenRowEdits({ ofRecordPage: true })],
  ])('%s, whose rows are not read again, does not ask', async (_, holder) => {
    const s = source();
    renderHook(() => useWholeSetSummary(input(s.dataSource)), {
      wrapper: ({ children }) => <OpenRowEditsContext.Provider value={holder}>{children}</OpenRowEditsContext.Provider>,
    });
    await waitFor(() => expect(s.asks).toHaveLength(1));
    await act(async () => s.asks[0].answer([{ count: 300, sum_amount: 40 }]));
    await act(async () => announceActionWrite({ reread: true }));
    expect(s.asks).toHaveLength(1);
  });
});
