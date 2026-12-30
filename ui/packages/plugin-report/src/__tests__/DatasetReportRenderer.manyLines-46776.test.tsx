// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46776 — a long report draws its first lines at once and all the
 * others right after. Nothing is left out for good: every line, the total, the
 * export and the printed page.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { notifyDataChanged } from '@object-ui/react';
import { DatasetReportRenderer } from '../DatasetReportRenderer';

const LINES = 1_000;
const REPORT = { name: 'stock', type: 'summary', dataset: 'stock', rows: ['item'], values: ['quantity'] };
const answerOf = (count: number) => ({
  rows: Array.from({ length: count }, (_, i) => ({ item: `Item ${i + 1}`, quantity: i })),
  totals: [{ dimensions: [], rows: [{ quantity: 499_500 }] }],
});
const sourceOf = (answer: unknown) => ({ queryDataset: vi.fn(async () => answer) });
const drawn = () => Array.from(document.querySelectorAll('tbody tr'));
const firstCells = () => drawn().map((tr) => tr.querySelector('td')!.textContent);

/** The frames the page asks for, run by hand: what is on the screen before the next one can be read. */
let frames: FrameRequestCallback[] = [];
/**
 * The first lines are on the screen before the effect that asks for the next
 * frame has run. That effect also listens for a print, in the same go: once a
 * frame is asked for, both are there.
 */
const frameAsked = () => waitFor(() => expect(frames).not.toHaveLength(0));
const nextFrame = async () => {
  await frameAsked();
  const due = frames;
  frames = [];
  act(() => due.forEach((run) => run(0)));
};

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  // The probe for the labels of the object an answer names: not what is tried here.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ item: { fields: {} } }) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a report of many lines', () => {
  it('draws the first lines, says that more come, then draws them all with the total last', async () => {
    render(<DatasetReportRenderer report={REPORT as never} dataSource={sourceOf(answerOf(LINES))} />);
    await waitFor(() => expect(drawn()).toHaveLength(100));
    expect(firstCells().at(-1)).toBe('Item 100');
    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true');
    // A total under a part of the lines, or a file of them, would be wrong.
    expect(screen.queryByTestId('dataset-report-total-row')).toBeNull();
    expect(screen.queryByTestId('report-export')).toBeNull();

    await nextFrame();
    await screen.findByTestId('dataset-report-total-row');
    expect(firstCells()).toEqual([...Array.from({ length: LINES }, (_, i) => `Item ${i + 1}`), 'Total']);
    expect(screen.getByRole('table')).not.toHaveAttribute('aria-busy');
    expect(await screen.findByTestId('report-export')).toBeInTheDocument();
  });

  it('a page printed before that has every line', async () => {
    render(<DatasetReportRenderer report={REPORT as never} dataSource={sourceOf(answerOf(LINES))} />);
    await waitFor(() => expect(drawn()).toHaveLength(100));
    await frameAsked();
    act(() => void window.dispatchEvent(new Event('beforeprint')));
    expect(drawn()).toHaveLength(LINES + 1);
  });

  it('a drawing again of the same answer keeps every line', async () => {
    const source = sourceOf(answerOf(LINES));
    const { rerender } = render(<DatasetReportRenderer report={REPORT as never} dataSource={source} />);
    await waitFor(() => expect(drawn()).toHaveLength(100));
    await nextFrame();
    await screen.findByTestId('dataset-report-total-row');
    rerender(<DatasetReportRenderer report={{ ...REPORT } as never} dataSource={source} className="again" />);
    expect(drawn()).toHaveLength(LINES + 1);
  });

  it('rows read again after a record changed never fall back to the first lines', async () => {
    const answers = [answerOf(LINES), answerOf(LINES + 1)];
    const queryDataset = vi.fn(async () => ({ ...answers.shift()!, object: 'stock_ledger' }));
    render(<DatasetReportRenderer report={REPORT as never} dataSource={{ queryDataset }} />);
    await waitFor(() => expect(drawn()).toHaveLength(100));
    await nextFrame();
    await screen.findByTestId('report-export');
    const seen: number[] = [];
    const watch = new MutationObserver(() => seen.push(drawn().length));
    watch.observe(document.body, { childList: true, subtree: true });

    await act(async () => notifyDataChanged({ objectName: 'stock_ledger', recordId: '1' }));
    await waitFor(() => expect(drawn()).toHaveLength(LINES + 2));
    watch.disconnect();
    expect(queryDataset).toHaveBeenCalledTimes(2);
    expect(Math.min(...seen)).toBeGreaterThan(LINES);
    expect(screen.getByTestId('report-export')).toBeInTheDocument();
  });

  it('another selection draws its own first lines first', async () => {
    const queryDataset = vi.fn(async () => answerOf(LINES));
    const { rerender } = render(<DatasetReportRenderer report={REPORT as never} dataSource={{ queryDataset }} />);
    await waitFor(() => expect(drawn()).toHaveLength(100));
    await nextFrame();
    await screen.findByTestId('dataset-report-total-row');
    rerender(<DatasetReportRenderer report={{ ...REPORT, runtimeFilter: { item: 'x' } } as never} dataSource={{ queryDataset }} />);
    await waitFor(() => expect(drawn()).toHaveLength(100));
    await nextFrame();
    await screen.findByTestId('dataset-report-total-row');
    expect(drawn()).toHaveLength(LINES + 1);
  });

  it('a report of up to a hundred lines is drawn at once', async () => {
    render(<DatasetReportRenderer report={REPORT as never} dataSource={sourceOf(answerOf(100))} />);
    await screen.findByTestId('dataset-report-total-row');
    expect(drawn()).toHaveLength(101);
    expect(screen.getByRole('table')).not.toHaveAttribute('aria-busy');
  });

  it('a phone draws its lines the same way, and has the whole table to print', async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 });
    try {
      render(<DatasetReportRenderer report={REPORT as never} dataSource={sourceOf(answerOf(LINES))} />);
      await waitFor(() => expect(document.querySelectorAll('[data-testid=report-phone-detail]')).toHaveLength(100));
      expect(drawn()).toHaveLength(0);
      await nextFrame();
      await screen.findByTestId('report-phone-total');
      expect(document.querySelectorAll('[data-testid=report-phone-detail]')).toHaveLength(LINES);
      expect(drawn()).toHaveLength(LINES + 1);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
    }
  });
});
