/**
 * A drag does not write over somebody else's move of the same card, and a
 * change of any other field does not refuse it (objectstack#46693).
 *
 * The board is driven through its real `onDragEnd`, as in
 * `ObjectKanban.rejectedMoveRollback.test.tsx`.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, act, cleanup, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { registerAllFields } from '@object-ui/fields';
import { toast } from '@object-ui/components';
import type { DataSource, ObjectKanbanSchema } from '@object-ui/types';
import { notifyDataChanged } from '@object-ui/react';
import { ObjectKanban } from './ObjectKanban';

// Pay the board's lazy chunk at import time rather than racing it against a
// `findBy` budget (AGENTS.md §测试纪律); specifier byte-identical to `./index`'s
// so the component's own `React.lazy` factory resolves from the ESM cache.
import './KanbanImpl';

// `vi.hoisted` so the mock factory — hoisted above every import — can reach this
// box. A plain `const` would still be in its TDZ when `@dnd-kit/core` is first
// requested by `KanbanImpl`.
const dnd = vi.hoisted(() => ({
  onDragStart: undefined as undefined | ((event: unknown) => void),
  onDragEnd: undefined as undefined | ((event: unknown) => void),
}));

// Capture the board's real `onDragEnd` while still rendering the real provider,
// so `@dnd-kit/sortable`'s hooks keep reading the same context instance.
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>();
  const ReactMod = await import('react');
  const CapturingDndContext = (props: Record<string, unknown>) => {
    dnd.onDragStart = props.onDragStart as (event: unknown) => void;
    dnd.onDragEnd = props.onDragEnd as (event: unknown) => void;
    return ReactMod.createElement(actual.DndContext, props as never);
  };
  return { ...actual, DndContext: CapturingDndContext };
});

registerAllFields();

const objectDef = {
  name: 'task',
  fields: {
    title: { type: 'text', label: 'Title' },
    status: {
      type: 'picklist',
      label: 'Status',
      options: [
        { value: 'backlog', label: 'Backlog' },
        { value: 'in_progress', label: 'In Progress' },
        { value: 'in_review', label: 'In Review' },
      ],
      uiReadonlyWhen: 'record.closed == true',
    },
    closed: { type: 'boolean', label: 'Closed' },
    reason: { type: 'text', label: 'Reason', requiredWhen: 'has(record.status) && record.status == "in_progress" && record.asks == true' },
    asks: { type: 'boolean', label: 'Asks' },
  },
};

const CARD = 'Fix the widget';

const schema = {
  type: 'object-kanban',
  objectName: 'task',
  groupBy: 'status',
  cardTitle: 'title',
  columns: [
    { id: 'backlog', title: 'Backlog' },
    { id: 'in_progress', title: 'In Progress' },
    { id: 'in_review', title: 'In Review' },
  ],
} satisfies ObjectKanbanSchema;

/** One stored card; `theirs` is what a colleague saves after the board read it. */
function makeStore(status = 'backlog') {
  let row: Record<string, unknown> = { id: 't1', title: CARD, status, closed: false, updated_at: 'v1' };
  let version = 1;
  const save = (patch: Record<string, unknown>) => {
    version += 1;
    row = { ...row, ...patch, updated_at: `v${version}` };
  };
  const update = vi.fn(async (_o: string, _id: string, patch: Record<string, unknown>, opts?: { ifMatch?: string }) => {
    if (opts?.ifMatch && opts.ifMatch !== row.updated_at) {
      throw Object.assign(new Error('Record was modified by another user'), {
        name: 'ConcurrentUpdateError', code: 'CONCURRENT_UPDATE', currentVersion: row.updated_at, currentRecord: { ...row },
      });
    }
    save(patch);
    return { ...row };
  });
  const find = vi.fn(async () => ({ value: [{ ...row }] }));
  const dataSource = { getObjectSchema: vi.fn(async () => objectDef), find, update } as unknown as DataSource;
  return { dataSource, update, find, theirs: save, stored: () => row };
}

const cardsIn = (title: string) =>
  within(screen.getByRole('list', { name: `${title} cards` })).queryAllByRole('listitem').map((el) => el.getAttribute('aria-label') ?? '');

async function mount(dataSource: DataSource, data?: Array<Record<string, unknown>>) {
  render(<ObjectKanban schema={schema} dataSource={dataSource} {...(data ? { data } : {})} />);
  await screen.findByText(CARD);
  await waitFor(() => expect(cardsIn('Backlog')).toEqual([CARD]));
}
const drop = (lane: string) => act(async () => { dnd.onDragEnd!({ active: { id: 't1' }, over: { id: lane } }); });

beforeEach(() => {
  dnd.onDragEnd = undefined;
  vi.spyOn(toast, 'error').mockImplementation(() => 'toast-id' as never);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('ObjectKanban drag of a card somebody else changed', () => {
  it('keeps their move, draws it and says so', async () => {
    const s = makeStore();
    await mount(s.dataSource);
    s.theirs({ status: 'in_review' });
    await drop('in_progress');
    expect(s.stored().status).toBe('in_review');
    expect(toast.error).toHaveBeenCalledExactlyOnceWith('This record was modified by someone else');
    await waitFor(() => expect(cardsIn('In Review')).toEqual([CARD]));
    expect(cardsIn('In Progress')).toEqual([]);
  });

  it('asks the list that owns the cards to read them again', async () => {
    const s = makeStore();
    await mount(s.dataSource, [{ ...s.stored() }]);
    const changed = vi.fn();
    window.addEventListener('objectui:related-changed', changed);
    s.theirs({ status: 'in_review' });
    await drop('in_progress');
    window.removeEventListener('objectui:related-changed', changed);
    expect(changed.mock.calls.map(([e]) => (e as CustomEvent).detail)).toEqual([{ objectName: 'task', recordId: 't1' }]);
  });

  it('moves the card when they changed another field', async () => {
    const s = makeStore();
    await mount(s.dataSource);
    s.theirs({ title: 'Renamed' });
    await drop('in_progress');
    expect(s.stored()).toMatchObject({ status: 'in_progress', title: 'Renamed' });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('moves the card twice in a row without reading in between', async () => {
    const s = makeStore();
    await mount(s.dataSource, [{ ...s.stored() }]);
    await drop('in_progress');
    await drop('in_review');
    expect(s.stored().status).toBe('in_review');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('does not refuse a lane named in another letter case than the stored value', async () => {
    const s = makeStore('Backlog');
    await mount(s.dataSource, [{ ...s.stored(), status: 'Backlog' }].map((r) => ({ ...r })));
    s.theirs({ title: 'Renamed' });
    await drop('in_progress');
    expect(s.stored().status).toBe('in_progress');
  });

  it.each([
    ['another lane', 'in_progress', 1],
    ['the lane it came from', 'backlog', 0],
    ['the lane they moved it to', 'in_review', 0],
  ])('keeps a move they made while the card was held, dropped on %s', async (_name, lane, said) => {
    const s = makeStore();
    const board = () => <ObjectKanban schema={schema} dataSource={s.dataSource} data={[{ ...s.stored() }]} />;
    const view = render(board());
    await waitFor(() => expect(cardsIn('Backlog')).toEqual([CARD]));
    act(() => { dnd.onDragStart!({ active: { id: 't1' } }); });
    s.theirs({ status: 'in_review' });
    view.rerender(board());
    await waitFor(() => expect(cardsIn('In Review')).toEqual([CARD]));
    await drop(lane);
    expect(s.stored().status).toBe('in_review');
    expect(toast.error).toHaveBeenCalledTimes(said);
    await waitFor(() => expect(cardsIn('In Review')).toEqual([CARD]));
  });

  it('draws the lane they moved a held card to when the write fails', async () => {
    const s = makeStore();
    await mount(s.dataSource);
    act(() => { dnd.onDragStart!({ active: { id: 't1' } }); });
    s.theirs({ status: 'in_review' });
    act(() => { notifyDataChanged({ objectName: 'task' }); });
    await waitFor(() => expect(cardsIn('In Review')).toEqual([CARD]));
    s.update.mockRejectedValueOnce(Object.assign(new Error('no'), { status: 500 }));
    s.find.mockImplementation(() => new Promise(() => {}));
    await drop('in_progress');
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(cardsIn('In Review')).toEqual([CARD]);
  });

  it('writes nothing when their change locked the lane field while the card was held', async () => {
    const s = makeStore();
    const board = () => <ObjectKanban schema={schema} dataSource={s.dataSource} data={[{ ...s.stored() }]} />;
    const view = render(board());
    await waitFor(() => expect(cardsIn('Backlog')).toEqual([CARD]));
    act(() => { dnd.onDragStart!({ active: { id: 't1' } }); });
    s.theirs({ closed: true });
    view.rerender(board());
    await drop('in_progress');
    expect(s.update).not.toHaveBeenCalled();
    expect(cardsIn('Backlog')).toEqual([CARD]);
  });

  it('does not ask for a required field they filled in while the card was held', async () => {
    const s = makeStore();
    s.theirs({ asks: true });
    const board = () => <ObjectKanban schema={schema} dataSource={s.dataSource} data={[{ ...s.stored() }]} />;
    const view = render(board());
    await waitFor(() => expect(cardsIn('Backlog')).toEqual([CARD]));
    await act(async () => { await Promise.resolve(); });
    act(() => { dnd.onDragStart!({ active: { id: 't1' } }); });
    s.theirs({ reason: 'Theirs' });
    view.rerender(board());
    await drop('in_progress');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(s.stored()).toMatchObject({ status: 'in_progress', reason: 'Theirs' });
  });

  it('asks only for the required field they left empty while the card was held', async () => {
    const s = makeStore();
    s.theirs({ asks: true, reason: null, other: null });
    const other = { ...objectDef.fields.reason, label: 'Other' };
    vi.mocked(s.dataSource.getObjectSchema).mockResolvedValue({ ...objectDef, fields: { ...objectDef.fields, other } });
    const board = () => <ObjectKanban schema={schema} dataSource={s.dataSource} data={[{ ...s.stored() }]} />;
    const view = render(board());
    await waitFor(() => expect(cardsIn('Backlog')).toEqual([CARD]));
    await act(async () => { await Promise.resolve(); });
    act(() => { dnd.onDragStart!({ active: { id: 't1' } }); });
    s.theirs({ reason: 'Theirs' });
    view.rerender(board());
    await drop('in_progress');
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Mine' } });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Move card' })); });
    await waitFor(() => expect(s.stored()).toMatchObject({ status: 'in_progress', reason: 'Theirs', other: 'Mine' }));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('keeps a move they made while the required-fields dialog was open', async () => {
    const s = makeStore();
    s.theirs({ asks: true });
    const board = () => <ObjectKanban schema={schema} dataSource={s.dataSource} data={[{ ...s.stored() }]} />;
    const view = render(board());
    await waitFor(() => expect(cardsIn('Backlog')).toEqual([CARD]));
    await act(async () => { await Promise.resolve(); });
    await drop('in_progress');
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Started' } });
    s.theirs({ status: 'in_review' });
    view.rerender(board());
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Move card' })); });
    await waitFor(() => expect(toast.error).toHaveBeenCalledExactlyOnceWith('This record was modified by someone else'));
    expect(s.stored().status).toBe('in_review');
    expect(s.stored().reason).toBeUndefined();
  });

  it('puts the card back where their change locked the lane field', async () => {
    const s = makeStore();
    await mount(s.dataSource);
    s.theirs({ closed: true });
    await drop('in_progress');
    expect(s.stored().status).toBe('backlog');
    expect(s.update).toHaveBeenCalledTimes(1);
    expect(cardsIn('Backlog')).toEqual([CARD]);
  });
});
