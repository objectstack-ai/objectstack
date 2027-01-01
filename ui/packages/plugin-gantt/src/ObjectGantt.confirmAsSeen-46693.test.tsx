/**
 * A reschedule confirmed in a dialog does not write over dates a colleague
 * changed before it, also when the chart has read them behind the dialog
 * (objectstack#46693). Drives the real `GanttView` under `ObjectGantt`.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { notifyDataChanged } from '@object-ui/react';
import { ObjectGantt } from './ObjectGantt';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

type Row = Record<string, unknown>;

/** Two stored tasks, B after A; `theirs` is what a colleague saves. */
function makeStore() {
  const rows: Record<string, Row> = {
    a: { id: 'a', name: 'A', start: '2024-01-01', end: '2024-01-05', updated_at: 'a1' },
    b: { id: 'b', name: 'B', start: '2024-01-08', end: '2024-01-10', after: 'a', updated_at: 'b1' },
  };
  let version = 1;
  const theirs = (id: string, patch: Row) => {
    version += 1;
    rows[id] = { ...rows[id], ...patch, updated_at: `${id}${version}` };
  };
  const dataSource = {
    find: vi.fn(async () => ({ data: Object.values(rows).map((r) => ({ ...r })) })),
    getObjectSchema: vi.fn(async () => ({
      name: 'task',
      fields: { name: { type: 'text' }, start: { type: 'date' }, end: { type: 'date' }, after: { type: 'text' } },
    })),
    update: vi.fn(async (_o: string, id: string, patch: Row, opts?: { ifMatch?: string }) => {
      const row = rows[id];
      if (opts?.ifMatch && opts.ifMatch !== row.updated_at) {
        throw Object.assign(new Error('Record was modified by another user'), {
          name: 'ConcurrentUpdateError', code: 'CONCURRENT_UPDATE', currentVersion: row.updated_at, currentRecord: { ...row },
        });
      }
      theirs(id, patch);
      return { ...rows[id] };
    }),
    delete: vi.fn(),
  };
  return { dataSource, theirs, dates: (id: string) => [rows[id].start, rows[id].end] };
}

async function mount(s: ReturnType<typeof makeStore>, gantt: Row = {}) {
  const schema = {
    type: 'gantt', objectName: 'task', persistLayout: false,
    data: { provider: 'object', object: 'task' },
    gantt: { titleField: 'name', startDateField: 'start', endDateField: 'end', dependenciesField: 'after', ...gantt },
  };
  render(
    <div style={{ width: 1280, height: 600 }}>
      <ObjectGantt schema={schema as never} dataSource={s.dataSource as never} />
    </div>,
  );
  await screen.findByTestId('gantt-task-bar-b');
}

const settle = () => act(async () => {});
const pointer = (type: string, clientX: number) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 100, pointerType: 'mouse', button: 0, isPrimary: true });
/** 110 pixels are one day at this width. */
async function dragDays(id: string, days: number) {
  act(() => { screen.getByTestId(`gantt-task-bar-${id}`).dispatchEvent(pointer('pointerdown', 800)); });
  act(() => { window.dispatchEvent(pointer('pointermove', 800 + days * 110)); });
  act(() => { window.dispatchEvent(pointer('pointerup', 800 + days * 110)); });
  await settle();
}
/** Stores the next write, runs `after`, and answers it only when the returned function is called. */
function holdAnswer(s: ReturnType<typeof makeStore>, after: () => void = () => {}) {
  let answer!: () => void;
  const held = new Promise<void>((resolve) => { answer = resolve; });
  const write = s.dataSource.update.getMockImplementation()!;
  s.dataSource.update.mockImplementationOnce(async (...args) => {
    const saved = await write(...args);
    after();
    await held;
    return saved;
  });
  return () => act(async () => { answer(); });
}
const confirm = async (testId: string) => {
  fireEvent.click(screen.getByTestId(testId));
  await settle();
};

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
  vi.mocked(toast.error).mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('ObjectGantt reschedule confirmed after a colleague moved a task', () => {
  it('keeps their dates of a task the dragged one pushes', async () => {
    const s = makeStore();
    await mount(s);
    s.theirs('b', { start: '2024-01-20', end: '2024-01-22' });
    await dragDays('a', 5);
    expect(s.dates('a')).toEqual(['2024-01-06', '2024-01-10']);
    expect(toast.error).not.toHaveBeenCalled();
    await confirm('gantt-conflict-confirm');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(s.dates('b')).toEqual(['2024-01-20', '2024-01-22']);
  });

  it('closes the dialog of a drag that was refused', async () => {
    const s = makeStore();
    await mount(s);
    s.theirs('b', { start: '2024-01-20', end: '2024-01-22' });
    await dragDays('b', -5);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('gantt-conflict-dialog')).toBeNull();
    expect(s.dates('b')).toEqual(['2024-01-20', '2024-01-22']);
  });

  it('keeps their dates of the dragged task when they move it behind the dialog', async () => {
    const s = makeStore();
    await mount(s);
    // The chart reads again after the drag's own write, and finds their dates.
    const read = s.dataSource.find.getMockImplementation()!;
    s.dataSource.find.mockImplementationOnce(async () => {
      s.theirs('b', { start: '2024-01-20', end: '2024-01-22' });
      return read();
    });
    await dragDays('b', -5);
    expect(screen.getByTestId('gantt-conflict-dialog')).toBeTruthy();
    expect(s.dates('b')).toEqual(['2024-01-20', '2024-01-22']);
    await confirm('gantt-conflict-confirm');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(s.dates('b')).toEqual(['2024-01-20', '2024-01-22']);
  });

  it('keeps the dragged task where they put it back to behind the dialog', async () => {
    const s = makeStore();
    await mount(s);
    const read = s.dataSource.find.getMockImplementation()!;
    s.dataSource.find.mockImplementationOnce(async () => {
      s.theirs('b', { start: '2024-01-08', end: '2024-01-10' });
      return read();
    });
    await dragDays('b', -5);
    await confirm('gantt-conflict-confirm');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(s.dates('b')).toEqual(['2024-01-08', '2024-01-10']);
  });

  it('keeps their dates when the chart read them before the drag was answered', async () => {
    const s = makeStore();
    await mount(s);
    const answer = holdAnswer(s, () => s.theirs('b', { start: '2024-01-20', end: '2024-01-22' }));
    await dragDays('b', -5);
    const reads = s.dataSource.find.mock.calls.length;
    act(() => { notifyDataChanged({ objectName: 'task' }); });
    await waitFor(() => expect(s.dataSource.find.mock.calls.length).toBeGreaterThan(reads));
    await settle();
    await answer();
    await confirm('gantt-conflict-confirm');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(s.dates('b')).toEqual(['2024-01-20', '2024-01-22']);
  });

  it.each([['at once', false], ['late', true]])('pushes back a task dragged by hours over date fields, the drag answered %s', async (_name, late) => {
    const s = makeStore();
    s.theirs('a', { end: '2024-01-02' });
    s.theirs('b', { start: '2024-01-04', end: '2024-01-05' });
    const bands = [{ label: 'Day', start: '00:00', end: '12:00' }, { label: 'Night', start: '12:00', end: '00:00' }];
    await mount(s, { timeSegments: { bands } });
    // Half days: B lands at noon, and the field keeps only the day.
    const answer = late ? holdAnswer(s) : undefined;
    await dragDays('b', -1.5);
    expect(s.dates('b')[0]).toBe('2024-01-02');
    if (answer) {
      expect(screen.getByTestId('gantt-conflict-confirm')).toBeDisabled();
      await answer();
    }
    await confirm('gantt-conflict-confirm');
    await waitFor(() => expect(s.dates('b')[0]).toBe('2024-01-03'));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('pushes the dragged task back when nobody else changed it', async () => {
    const s = makeStore();
    await mount(s);
    await dragDays('b', -5);
    expect(s.dates('b')).toEqual(['2024-01-03', '2024-01-05']);
    await confirm('gantt-conflict-confirm');
    expect(s.dates('b')).toEqual(['2024-01-06', '2024-01-08']);
    expect(toast.error).not.toHaveBeenCalled();
  });
});
