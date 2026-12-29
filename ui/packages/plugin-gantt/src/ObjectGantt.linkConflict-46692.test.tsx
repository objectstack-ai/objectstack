/**
 * A link write keeps the links somebody else added or removed (objectstack#46692).
 *
 * The dependencies field holds a record's whole list, so a write built from the
 * list the chart read used to delete a link a colleague had stored since. The
 * data source below keeps versions the way the server does: a write that names
 * an old one is refused `409` with the record as it is now.
 */
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ObjectGantt } from './ObjectGantt';
import type { DataSource } from '@object-ui/types';
import { toast } from 'sonner';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

vi.mock('./GanttView', () => ({
  GanttView: ({ tasks, onDependencyCreate, onDependencyDelete }: any) => {
    const by = (id: string) => tasks.find((t: any) => String(t.id) === id);
    return (
      <div>
        {tasks.map((t: any) => <div key={t.id} data-testid="gantt-task">{t.title}</div>)}
        <output data-testid="links-of-T">{JSON.stringify(by('T')?.dependencies ?? [])}</output>
        {['A', 'B'].map((id) => (
          <React.Fragment key={id}>
            <button data-testid={`link-${id}`} onClick={() => onDependencyCreate(by(id), by('T'), 'fs')} />
            <button data-testid={`link-${id}-to-other`} onClick={() => onDependencyCreate(by(id), by('C'), 'fs')} />
            <button data-testid={`unlink-${id}`} onClick={() => onDependencyDelete(by(id), by('T'))} />
          </React.Fragment>
        ))}
        <button data-testid="link-C" onClick={() => onDependencyCreate(by('C'), by('T'), 'fs')} />
        <button data-testid="link-C-ss" onClick={() => onDependencyCreate(by('C'), by('T'), 'ss')} />
        <button data-testid="unlink-C" onClick={() => onDependencyDelete(by('C'), by('T'))} />
      </div>
    );
  },
}));

const SCHEMA: any = {
  type: 'gantt',
  gantt: { titleField: 'name', startDateField: 'start_date', endDateField: 'end_date', dependenciesField: 'deps' },
  data: { provider: 'object', object: 'tasks' },
};

const row = (id: string, deps: unknown, updated_at: string | undefined = 'v1') => ({
  id, name: id, start_date: '2024-01-01', end_date: '2024-01-05', deps, updated_at,
});

/** `beforeWrite(n)` runs before the n-th write is judged: the colleague's turn. */
function makeStore(deps: unknown, beforeWrite: (n: number, target: any) => void = () => {}, fields: any = {}) {
  const rows: Record<string, any> = { A: row('A', []), B: row('B', []), C: row('C', []), T: row('T', deps) };
  let writes = 0;
  const update = vi.fn(async (_o: string, id: string, patch: any, opts?: { ifMatch?: string }) => {
    writes += 1;
    beforeWrite(writes, rows[id]);
    if (opts?.ifMatch && opts.ifMatch !== rows[id].updated_at) {
      throw Object.assign(new Error('Record was modified by another user'), {
        name: 'ConcurrentUpdateError',
        code: 'CONCURRENT_UPDATE',
        currentVersion: rows[id].updated_at,
        currentRecord: { ...rows[id] },
      });
    }
    rows[id] = { ...rows[id], ...patch, updated_at: `mine${writes}` };
    return rows[id];
  });
  const ds = {
    find: vi.fn(async () => ({ data: Object.values(rows).map((r) => ({ ...r })) })),
    findOne: vi.fn(), create: vi.fn(), delete: vi.fn(), update,
    getObjectSchema: vi.fn().mockResolvedValue({ fields }),
  } as unknown as DataSource;
  return { ds, rows, update };
}

async function draw(ds: DataSource) {
  render(<ObjectGantt schema={SCHEMA} dataSource={ds} />);
  await waitFor(() => expect(screen.getAllByTestId('gantt-task')).toHaveLength(4));
}
const drawnLinks = () => JSON.parse(screen.getByTestId('links-of-T').textContent!);

describe('ObjectGantt link write against a record somebody else changed', () => {
  beforeEach(() => {
    (toast.error as any).mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('sends the version the chart read', async () => {
    const { ds, rows, update } = makeStore([]);
    await draw(ds);
    fireEvent.click(screen.getByTestId('link-C'));
    await waitFor(() => expect(rows.T.deps).toEqual(['C']));
    expect(update.mock.calls).toEqual([['tasks', 'T', { deps: ['C'] }, { ifMatch: 'v1' }]]);
  });

  it('sends no version for a record that carries none', async () => {
    const { ds, rows, update } = makeStore([]);
    rows.T.updated_at = undefined;
    await draw(ds);
    fireEvent.click(screen.getByTestId('link-C'));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]).toEqual(['tasks', 'T', { deps: ['C'] }]);
  });

  it('adds the link to the list as it is now, keeping one a colleague added', async () => {
    const { ds, rows, update } = makeStore([], (n, t) => {
      if (n === 1) Object.assign(t, { deps: ['A'], updated_at: 'v2' });
    });
    await draw(ds);
    fireEvent.click(screen.getByTestId('link-C'));
    await waitFor(() => expect(drawnLinks()).toHaveLength(2));
    expect(rows.T.deps).toEqual(['A', 'C']);
    expect(update.mock.calls[1]).toEqual(['tasks', 'T', { deps: ['A', 'C'] }, { ifMatch: 'v2' }]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('removes only the link that was removed, and does not bring back one a colleague removed', async () => {
    const { ds, rows } = makeStore(['A', 'C'], (n, t) => {
      if (n === 1) Object.assign(t, { deps: ['B', 'C'], updated_at: 'v2' });
    });
    await draw(ds);
    fireEvent.click(screen.getByTestId('unlink-C'));
    await waitFor(() => expect(rows.T.deps).toEqual(['B']));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('changes only the type of the link, keeping one a colleague added', async () => {
    const { ds, rows } = makeStore(['C'], (n, t) => {
      if (n === 1) Object.assign(t, { deps: ['C', 'A'], updated_at: 'v2' });
    });
    await draw(ds);
    fireEvent.click(screen.getByTestId('link-C-ss'));
    await waitFor(() => expect(rows.T.updated_at).toBe('mine2'));
    expect(rows.T.deps).toHaveLength(2);
    expect(JSON.stringify(rows.T.deps)).toContain('"type":"ss"');
    expect(JSON.stringify(rows.T.deps)).toContain('A');
  });

  it('writes nothing more when the colleague already made the same change', async () => {
    const { ds, rows, update } = makeStore([], (n, t) => {
      if (n === 1) Object.assign(t, { deps: ['C'], updated_at: 'v2' });
    });
    await draw(ds);
    fireEvent.click(screen.getByTestId('link-C'));
    await waitFor(() => expect(ds.find).toHaveBeenCalledTimes(2));
    expect(update).toHaveBeenCalledTimes(1);
    expect(rows.T.updated_at).toBe('v2');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('writes nothing and says so when the colleague removed the link whose type was changed', async () => {
    const { ds, rows, update } = makeStore(['C'], (n, t) => {
      if (n === 1) Object.assign(t, { deps: [], updated_at: 'v2' });
    });
    await draw(ds);
    fireEvent.click(screen.getByTestId('link-C-ss'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledTimes(1);
    expect(rows.T.deps).toEqual([]);
    await waitFor(() => expect(drawnLinks()).toEqual([]));
  });

  it('sends the change once more only: a second stale answer writes nothing and says so', async () => {
    const { ds, rows, update } = makeStore([], (n, t) => {
      Object.assign(t, { deps: n === 1 ? ['A'] : ['A', 'B'], updated_at: `theirs${n}` });
    });
    await draw(ds);
    fireEvent.click(screen.getByTestId('link-C'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect((toast.error as any).mock.calls[0]).toEqual([
      'Save failed — the change was rolled back',
      { description: 'This record was modified by someone else' },
    ]);
    expect(update).toHaveBeenCalledTimes(2);
    expect(rows.T.deps).toEqual(['A', 'B']);
    await waitFor(() => expect(drawnLinks()).toHaveLength(2)); // theirs, without C
  });

  it('writes nothing more when the refusal carries no dependencies field', async () => {
    const { ds, update } = makeStore([]);
    update.mockRejectedValueOnce(Object.assign(new Error('stale'), {
      code: 'CONCURRENT_UPDATE', currentVersion: 'v2', currentRecord: { id: 'T' },
    }));
    await draw(ds);
    fireEvent.click(screen.getByTestId('link-C'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('writes nothing more when the refusal names no version', async () => {
    const { ds, update } = makeStore([]);
    update.mockRejectedValueOnce(Object.assign(new Error('stale'), {
      code: 'CONCURRENT_UPDATE', currentVersion: null, currentRecord: row('T', ['A'], 'v2'),
    }));
    await draw(ds);
    fireEvent.click(screen.getByTestId('link-C'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('writes nothing more when the record as it is now is locked by hand', async () => {
    const locked = { deps: { type: 'text', uiReadonlyWhen: { dialect: 'cel', source: 'record.name == "Closed"' } } };
    const { ds, rows, update } = makeStore([], (n, t) => {
      if (n === 1) Object.assign(t, { name: 'Closed', updated_at: 'v2' });
    }, locked);
    await draw(ds);
    fireEvent.click(screen.getByTestId('link-C'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledTimes(1);
    expect(rows.T.deps).toEqual([]);
  });

  it("draws the colleague's link when the second write fails for another reason", async () => {
    const { ds, rows, update } = makeStore([], (n, t) => {
      if (n === 1) Object.assign(t, { deps: ['A'], updated_at: 'v2' });
      if (n === 2) throw new Error('403');
    });
    await draw(ds);
    fireEvent.click(screen.getByTestId('link-C'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledTimes(2);
    expect(rows.T.deps).toEqual(['A']);
    await waitFor(() => expect(drawnLinks()).toHaveLength(1));
  });

  describe('edits made before the first answer', () => {
    it.each([
      ['link A, B, C', [], ['link-A', 'link-B', 'link-C'], ['A', 'B', 'C']],
      ['unlink A, unlink B, link C', ['A', 'B'], ['unlink-A', 'unlink-B', 'link-C'], ['C']],
    ])('%s: all three are drawn at once and stored, without a message', async (_name, start, presses, end) => {
      let answer!: () => void;
      const held = new Promise<void>((resolve) => { answer = resolve; });
      const { ds, rows, update } = makeStore(start);
      const judge = update.getMockImplementation()!;
      update.mockImplementation(async (...args) => { await held; return judge(...args); });
      await draw(ds);
      for (const id of presses) fireEvent.click(screen.getByTestId(id));
      expect(drawnLinks()).toHaveLength(end.length);
      answer();
      await waitFor(() => expect(rows.T.deps).toEqual(end));
      await waitFor(() => expect(ds.find).toHaveBeenCalledTimes(2));
      expect(update).toHaveBeenCalledTimes(3);
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('the second edit is refused too when a colleague locked the record', async () => {
      const locked = { deps: { type: 'text', uiReadonlyWhen: "record.name == 'Closed'" } };
      const { ds, rows, update } = makeStore([], (n, t) => {
        if (n === 1) Object.assign(t, { name: 'Closed', updated_at: 'v2' });
      }, locked);
      await draw(ds);
      fireEvent.click(screen.getByTestId('link-A'));
      fireEvent.click(screen.getByTestId('link-B'));
      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
      expect(update).toHaveBeenCalledTimes(1);
      expect(rows.T.deps).toEqual([]);
    });

    it.each([
      ['removed', ['B'], ['B', 'A']],
      ['retyped', ['B', { id: 'C', type: 'ff' }], ['B', { id: 'C', type: 'ff' }, 'A']],
    ])('the second edit does not write over the link a colleague %s', async (_how, theirs, end) => {
      const { ds, rows } = makeStore(['B', 'C'], (n, t) => {
        if (n === 1) Object.assign(t, { deps: theirs, updated_at: 'v2' });
      });
      await draw(ds);
      fireEvent.click(screen.getByTestId('link-A'));
      fireEvent.click(screen.getByTestId('link-C-ss'));
      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
      expect((toast.error as any).mock.calls[0][1]).toEqual({ description: 'This record was modified by someone else' });
      expect(rows.T.deps).toEqual(end);
    });

    it('unlinks a link of its own that the first answer brought in', async () => {
      const { ds, rows } = makeStore([], (n, t) => {
        if (n === 1) Object.assign(t, { deps: ['B', 'A'], updated_at: 'v2' });
      });
      await draw(ds);
      fireEvent.click(screen.getByTestId('link-A'));
      fireEvent.click(screen.getByTestId('unlink-A'));
      await waitFor(() => expect(rows.T.deps).toEqual(['B']));
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('a write that gets no answer does not hold the links of another bar', async () => {
      const { ds, rows, update } = makeStore([]);
      update.mockImplementationOnce(() => new Promise(() => {}));
      await draw(ds);
      fireEvent.click(screen.getByTestId('link-A'));
      fireEvent.click(screen.getByTestId('link-B-to-other'));
      await waitFor(() => expect(rows.C.deps).toEqual(['B']));
      expect(drawnLinks()).toHaveLength(1);
    });

    it('a refused edit goes back alone and is not written by the next one', async () => {
      const { ds, rows, update } = makeStore([], (n) => {
        if (n === 1) throw new Error('500');
      });
      await draw(ds);
      fireEvent.click(screen.getByTestId('link-A'));
      fireEvent.click(screen.getByTestId('link-B'));
      expect(drawnLinks()).toHaveLength(2);
      await waitFor(() => expect(rows.T.deps).toEqual(['B']));
      await waitFor(() => expect(drawnLinks()).toHaveLength(1));
      expect(update).toHaveBeenCalledTimes(2);
      expect(toast.error).toHaveBeenCalledTimes(1);
    });
  });
});
