/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43597: a record that lacks a start or an end is listed, never
 * drawn on today, and no edit writes a date the user did not give.
 *
 * Its own file because it drives the REAL `GanttView` under `ObjectGantt`: the
 * shared harness replaces `GanttView`, and what is measured here is what the
 * pair draws and what reaches `dataSource.update`.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { ObjectGantt } from './ObjectGantt';

type Row = Record<string, unknown>;

const FIELDS = {
  id: { type: 'text' },
  name: { type: 'text' },
  start: { type: 'date' },
  end: { type: 'date' },
  after: { type: 'text' },
  parent: { type: 'text' },
  owner: { type: 'text' },
};

const DATED: Row = { id: 'a', name: 'Dated', start: '2024-01-01', end: '2024-01-05' };
const UNDATED: Row = { id: 'n', name: 'No dates' };

async function mount(rows: Row[], gantt: Row = {}) {
  const dataSource = {
    find: vi.fn().mockResolvedValue({ data: rows }),
    getObjectSchema: vi.fn().mockResolvedValue({ name: 'task', fields: FIELDS }),
    update: vi.fn().mockResolvedValue({}),
    delete: vi.fn(),
  };
  const schema = {
    type: 'gantt',
    objectName: 'task',
    persistLayout: false,
    data: { provider: 'object', object: 'task' },
    gantt: {
      titleField: 'name',
      startDateField: 'start',
      endDateField: 'end',
      dependenciesField: 'after',
      parentField: 'parent',
      ...gantt,
    },
  };
  const { container } = render(
    <div style={{ width: 1280, height: 600 }}>
      <ObjectGantt schema={schema as never} dataSource={dataSource as never} />
    </div>,
  );
  await waitFor(() =>
    expect(container.querySelector('[data-testid^="gantt-row-title-"], [data-testid="resource-workload"]')).toBeTruthy(),
  );
  const at = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const bar = (id: string) =>
    at(`gantt-task-bar-${id}`) ?? at(`gantt-milestone-${id}`) ?? at(`gantt-summary-bar-${id}`);
  const listed = (id: string) => [at(`gantt-row-start-${id}`)?.textContent, at(`gantt-row-end-${id}`)?.textContent];
  const written = () => dataSource.update.mock.calls.map(([, id, patch]) => [id, patch]);
  return { container, at, bar, listed, written };
}

const settle = () => act(async () => {});

/** Open the row's inline editor, fill the given inputs, press Enter. */
async function editRow(
  view: Awaited<ReturnType<typeof mount>>,
  id: string,
  values: { title?: string; start?: string; end?: string },
) {
  fireEvent.doubleClick(view.at(`gantt-row-title-${id}`)!);
  const dates = view.container.querySelectorAll<HTMLInputElement>('input[type="date"]');
  const title = view.container.querySelector<HTMLInputElement>('input.w-full:not([type="date"])')!;
  const seeds = [dates[0].value, dates[1].value];
  if (values.title !== undefined) fireEvent.change(title, { target: { value: values.title } });
  if (values.start !== undefined) fireEvent.change(dates[0], { target: { value: values.start } });
  if (values.end !== undefined) fireEvent.change(dates[1], { target: { value: values.end } });
  fireEvent.keyDown(title, { key: 'Enter' });
  await settle();
  return seeds;
}

async function drag(el: HTMLElement, by: number) {
  const pointer = (type: string, clientX: number) =>
    new PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 10, button: 0, isPrimary: true });
  await act(async () => { el.dispatchEvent(pointer('pointerdown', 100)); });
  await act(async () => { window.dispatchEvent(pointer('pointermove', 100 + by)); });
  await act(async () => { window.dispatchEvent(pointer('pointerup', 100 + by)); });
}

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
});
afterEach(cleanup);

describe('ObjectGantt undated records: what is drawn (objectstack#43597)', () => {
  it('lists a record with no dates without a bar, and dashes for its dates', async () => {
    const view = await mount([DATED, UNDATED]);
    expect(view.bar('a')).toBeTruthy();
    expect(view.at('gantt-row-title-n')).toBeTruthy();
    expect(view.bar('n')).toBeNull();
    expect(view.at('gantt-undated-row-n')).toBeTruthy();
    expect(view.listed('n')).toEqual(['—', '—']);
  });

  it('draws no bar for a record with one date, and lists the date it has', async () => {
    const view = await mount([
      DATED,
      { id: 's', name: 'Start only', start: '2024-01-01' },
      { id: 'e', name: 'End only', end: '2024-01-05' },
    ]);
    expect(view.bar('s')).toBeNull();
    expect(view.bar('e')).toBeNull();
    // The dated row carries the same two days, so the cells must read alike.
    const [start, end] = view.listed('a');
    expect(view.listed('s')).toEqual([start, '—']);
    expect(view.listed('e')).toEqual(['—', end]);
  });

  it('does not stretch the axis to today', async () => {
    const alone = (await mount([DATED])).bar('a')!.style;
    const expected = [alone.left, alone.width];
    cleanup();
    const beside = (await mount([DATED, UNDATED])).bar('a')!.style;
    expect([beside.left, beside.width]).toEqual(expected);
  });

  it('draws a parent over its dated children only', async () => {
    const view = await mount([
      { id: 'p', name: 'Parent' },
      { ...DATED, parent: 'p' },
      { ...UNDATED, parent: 'p' },
    ]);
    expect(view.bar('p')!.style.width).toBe(view.bar('a')!.style.width);
    expect(view.listed('p')).toEqual(view.listed('a'));
  });

  it("keeps a parent's own dates when no child has any", async () => {
    const view = await mount([{ ...DATED, id: 'p' }, { ...UNDATED, parent: 'p' }]);
    expect(view.bar('p')).toBeTruthy();
    expect(view.listed('p')).not.toContain('—');
  });

  it('draws no bar for a parent when neither it nor a child has dates', async () => {
    const view = await mount([DATED, { id: 'p', name: 'Parent' }, { ...UNDATED, parent: 'p' }]);
    expect(view.bar('p')).toBeNull();
    expect(view.listed('p')).toEqual(['—', '—']);
  });

  it('opens around today when no record has dates', async () => {
    const view = await mount([UNDATED]);
    expect(view.at('gantt-row-title-n')).toBeTruthy();
    expect(view.bar('n')).toBeNull();
  });

  it('puts no load on a resource for an undated record, and still lists the resource', async () => {
    const view = await mount(
      [{ ...DATED, owner: 'Ann' }, { ...UNDATED, owner: 'Bo' }],
      { resourceView: true, assigneeField: 'owner' },
    );
    expect(view.at('resource-row-Bo')).toBeTruthy();
    const loads = (owner: string) =>
      [...view.container.querySelectorAll(`[data-testid^="resource-cell-${owner}-"]`)].map((c) => c.getAttribute('data-load'));
    expect(loads('Ann').length).toBeLessThan(10);
    expect(loads('Ann')).toContain('1');
    expect(new Set(loads('Bo'))).toEqual(new Set(['0']));
  });
});

describe('ObjectGantt undated records: what is written (objectstack#43597)', () => {
  it('renaming one writes the name and no date', async () => {
    const view = await mount([DATED, UNDATED]);
    const seeds = await editRow(view, 'n', { title: 'Renamed' });
    expect(seeds).toEqual(['', '']);
    expect(view.written()).toEqual([['n', { name: 'Renamed' }]]);
  });

  it('typing both dates writes the two days typed', async () => {
    const view = await mount([DATED, UNDATED]);
    await editRow(view, 'n', { start: '2024-01-02', end: '2024-01-04' });
    expect(view.written()).toEqual([['n', expect.objectContaining({ start: '2024-01-02', end: '2024-01-04' })]]);
  });

  it('typing one date writes that one', async () => {
    const view = await mount([DATED, UNDATED]);
    await editRow(view, 'n', { end: '2024-01-04' });
    const [[, patch]] = view.written() as Array<[string, Row]>;
    expect(patch).toMatchObject({ end: '2024-01-04' });
    expect(patch).not.toHaveProperty('start');
  });

  it('renaming a record with one date keeps that date and adds no other', async () => {
    const view = await mount([DATED, { id: 'e', name: 'End only', end: '2024-01-09' }]);
    const seeds = await editRow(view, 'e', { title: 'Renamed' });
    expect(seeds).toEqual(['', '2024-01-09']);
    const [[, patch]] = view.written() as Array<[string, Row]>;
    expect(patch).toMatchObject({ name: 'Renamed' });
    expect(patch).not.toHaveProperty('start');
    expect(patch.end ?? '2024-01-09').toBe('2024-01-09');
  });

  it('undoing a rename restores the name and writes no date', async () => {
    const view = await mount([DATED, UNDATED]);
    await editRow(view, 'n', { title: 'Renamed', start: '2024-01-02', end: '2024-01-04' });
    fireEvent.click(view.at('gantt-undo')!);
    await settle();
    expect(view.written().at(-1)).toEqual(['n', { name: 'No dates' }]);
  });

  it('auto-schedule finds nothing to move on an undated successor', async () => {
    const view = await mount([{ ...DATED, start: '2030-01-01', end: '2030-01-05' }, { ...UNDATED, after: 'a' }]);
    fireEvent.click(view.at('gantt-auto-schedule')!);
    await settle();
    expect(document.querySelector('[data-testid="gantt-autoschedule-confirm"]')).toBeNull();
    expect(view.written()).toEqual([]);
  });

  it("dragging a parent's bar moves only the dates its records have", async () => {
    const view = await mount([
      { ...DATED, id: 'p' },
      { ...DATED, parent: 'p' },
      { ...UNDATED, parent: 'p' },
      { id: 's', name: 'Start only', start: '2024-01-02', parent: 'p' },
    ]);
    await drag(view.bar('p')!, 300);
    const patches = Object.fromEntries(view.written() as Array<[string, Row]>);
    expect(Object.keys(patches).sort()).toEqual(['a', 'p', 's']);
    expect(Object.keys(patches.a).sort()).toEqual(['end', 'start']);
    expect(Object.keys(patches.s)).toEqual(['start']);
    expect(patches.s.start).not.toBe('2024-01-02');
  });
});
