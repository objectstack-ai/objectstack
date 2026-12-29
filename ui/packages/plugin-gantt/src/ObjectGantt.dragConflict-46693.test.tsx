/**
 * Moving a bar does not write over dates somebody else has changed, and a
 * change of any other field does not refuse the move (objectstack#46693).
 */
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ObjectGantt } from './ObjectGantt';
import type { DataSource } from '@object-ui/types';
import { toast } from 'sonner';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

const answers = vi.hoisted(() => [] as unknown[]);

vi.mock('./GanttView', () => ({
  GanttView: ({ tasks, onTaskUpdate }: any) => (
    <div>
      {tasks.map((t: any) => (
        <div key={t.id}>
          <output data-testid="drawn">{`${t.data.start_date} ${t.data.end_date} ${t.progress}`}</output>
          <button data-testid="move" onClick={async () => { answers.push(await onTaskUpdate(t, { start: new Date(2024, 0, 8), end: new Date(2024, 0, 12, 23, 59) })); }} />
          <button data-testid="progress" onClick={() => onTaskUpdate(t, { progress: 60 })} />
        </div>
      ))}
    </div>
  ),
}));

const SCHEMA: any = {
  type: 'gantt',
  gantt: { titleField: 'name', startDateField: 'start_date', endDateField: 'end_date', progressField: 'done' },
  data: { provider: 'object', object: 'tasks' },
};

/** One stored task; `theirs` is what a colleague saves after the chart read it. */
function makeStore() {
  let row: any = { id: 'T', name: 'T', start_date: '2024-01-01', end_date: '2024-01-05', done: 10, closed: false, updated_at: 'v1' };
  let version = 1;
  const save = (patch: any) => {
    version += 1;
    row = { ...row, ...patch, updated_at: `v${version}` };
  };
  const update = vi.fn(async (_o: string, _id: string, patch: any, opts?: { ifMatch?: string }) => {
    if (opts?.ifMatch && opts.ifMatch !== row.updated_at) {
      throw Object.assign(new Error('Record was modified by another user'), {
        name: 'ConcurrentUpdateError', code: 'CONCURRENT_UPDATE', currentVersion: row.updated_at, currentRecord: { ...row },
      });
    }
    save(patch);
    return { ...row };
  });
  const ds = {
    find: vi.fn(async () => ({ data: [{ ...row }] })),
    findOne: vi.fn(), create: vi.fn(), delete: vi.fn(), update,
    getObjectSchema: vi.fn().mockResolvedValue({
      fields: { start_date: { type: 'date', uiReadonlyWhen: 'record.closed == true' }, end_date: { type: 'date' }, done: { type: 'number' } },
    }),
  } as unknown as DataSource;
  return { ds, update, theirs: save, stored: () => row };
}

async function draw(ds: DataSource) {
  render(<ObjectGantt schema={SCHEMA} dataSource={ds} />);
  await screen.findByTestId('drawn');
}
const drawn = () => screen.getByTestId('drawn').textContent;

describe('ObjectGantt edit of a bar somebody else changed', () => {
  beforeEach(() => {
    (toast.error as any).mockClear();
    answers.length = 0;
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('keeps their dates, draws them and says so', async () => {
    const s = makeStore();
    await draw(s.ds);
    s.theirs({ start_date: '2024-02-01', end_date: '2024-02-05' });
    fireEvent.click(screen.getByTestId('move'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect((toast.error as any).mock.calls[0][1]).toEqual({ description: 'This record was modified by someone else' });
    expect(s.stored()).toMatchObject({ start_date: '2024-02-01', end_date: '2024-02-05' });
    await waitFor(() => expect(drawn()).toBe('2024-02-01 2024-02-05 10'));
    // The view keeps no Undo for a change that was not written.
    expect(answers).toEqual([false]);
  });

  it('moves the bar when they changed another field', async () => {
    const s = makeStore();
    await draw(s.ds);
    s.theirs({ done: 40 });
    fireEvent.click(screen.getByTestId('move'));
    await waitFor(() => expect(s.stored()).toMatchObject({ start_date: '2024-01-08', end_date: '2024-01-12', done: 40 }));
    await waitFor(() => expect(answers).toEqual([true]));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('holds for the progress too', async () => {
    const s = makeStore();
    await draw(s.ds);
    s.theirs({ done: 90 });
    fireEvent.click(screen.getByTestId('progress'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(s.stored().done).toBe(90);
  });

  it('puts the bar back and says so where their change locked a date', async () => {
    const s = makeStore();
    await draw(s.ds);
    s.theirs({ closed: true });
    fireEvent.click(screen.getByTestId('move'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(s.update).toHaveBeenCalledTimes(1);
    expect(s.stored().start_date).toBe('2024-01-01');
    await waitFor(() => expect(drawn()).toBe('2024-01-01 2024-01-05 10'));
    expect(answers).toEqual([false]);
  });
});
