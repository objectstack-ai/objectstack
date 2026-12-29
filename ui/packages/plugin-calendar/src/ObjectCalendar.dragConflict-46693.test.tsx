/**
 * Moving an event does not write over dates somebody else has changed, and a
 * change of any other field does not refuse the move (objectstack#46693).
 *
 * The drop goes through the month grid's real handlers, as in
 * `ObjectCalendar.markedRefusalToast.test.tsx`.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { toast } from '@object-ui/components';
import { ObjectCalendar } from './ObjectCalendar';

const TITLE = 'Site visit';

/**
 * Anchor both the record and the drop target inside the CURRENT month, so the
 * month grid `ObjectCalendar` opens on always contains them — day 1 and day 8
 * are in every month's grid, whatever today's date is when the suite runs.
 */
const today = new Date();
const dayInThisMonth = (d: number) =>
  new Date(today.getFullYear(), today.getMonth(), d, 9, 0, 0, 0);
const SOURCE_DAY = dayInThisMonth(1);
const TARGET_DAY = dayInThisMonth(8);

/**
 * The current-month grid cell of a day, found by its day number rather than
 * by its spoken label, so a render under a non-`en` `I18nProvider` (whose
 * resolved locale spells the label differently) finds it too.
 */
const monthCell = (d: Date): HTMLElement => {
  const cells = screen.getAllByRole('gridcell').filter(
    (cell) => !cell.className.includes('opacity-50') && cell.firstElementChild?.textContent === String(d.getDate()),
  );
  expect(cells).toHaveLength(1);
  return cells[0];
};

const THEIR_DAY = dayInThisMonth(15);

const schema = {
  type: 'object-calendar',
  objectName: 'visit',
  calendar: { startDateField: 'starts_at', titleField: 'name' },
} as never;

/** One stored visit; `theirs` is what a colleague saves after the calendar read it. */
function makeStore() {
  let row: Record<string, unknown> = { id: 'v1', name: TITLE, starts_at: SOURCE_DAY.toISOString(), locked: false, updated_at: 'v1' };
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
  const dataSource = {
    getObjectSchema: vi.fn(async () => ({
      name: 'visit',
      fields: { name: { type: 'text' }, starts_at: { type: 'datetime', uiReadonlyWhen: 'record.locked == true' }, locked: { type: 'boolean' } },
    })),
    find: vi.fn(async () => ({ value: [{ ...row }] })),
    update,
  };
  return { dataSource, update, theirs: save, stored: () => row };
}

/** jsdom has no DataTransfer round-trip; carry the payload in a synthetic one. */
function performDnd(source: Element, target: Element) {
  const store: Record<string, string> = {};
  const dataTransfer = {
    effectAllowed: '' as string,
    dropEffect: '' as string,
    setData: (k: string, v: string) => {
      store[k] = v;
    },
    getData: (k: string) => store[k] ?? '',
    setDragImage: () => {},
    types: ['text/plain'],
  };
  fireEvent.dragStart(source, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
  fireEvent.dragEnd(source, { dataTransfer });
}

async function mountAndMove(store: ReturnType<typeof makeStore>, theirs?: Record<string, unknown>) {
  render(<ObjectCalendar schema={schema} dataSource={store.dataSource as never} />);
  const pill = await screen.findByLabelText(TITLE);
  if (theirs) store.theirs(theirs);
  performDnd(pill, monthCell(TARGET_DAY));
  await waitFor(() => expect(store.update).toHaveBeenCalled());
}

beforeEach(() => {
  vi.spyOn(toast, 'error').mockImplementation(() => 'toast-id' as never);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('ObjectCalendar move of an event somebody else changed', () => {
  it('keeps their date, draws it and says so', async () => {
    const s = makeStore();
    const changed = vi.fn();
    window.addEventListener('objectui:related-changed', changed);
    await mountAndMove(s, { starts_at: THEIR_DAY.toISOString() });
    await waitFor(() => expect(toast.error).toHaveBeenCalledExactlyOnceWith('This record was modified by someone else'));
    window.removeEventListener('objectui:related-changed', changed);
    // The list that owns the events, where there is one, reads them again.
    expect(changed).toHaveBeenCalledTimes(1);
    expect(s.stored().starts_at).toBe(THEIR_DAY.toISOString());
    await waitFor(() => expect(within(monthCell(THEIR_DAY)).getByLabelText(TITLE)).toBeInTheDocument());
  });

  it('moves the event when they changed another field', async () => {
    const s = makeStore();
    await mountAndMove(s, { note: 'theirs' });
    await waitFor(() => expect(s.stored().starts_at).toBe(TARGET_DAY.toISOString()));
    expect(s.stored().note).toBe('theirs');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('keeps a move they made while the event was being dragged', async () => {
    const s = makeStore();
    const events = () => <ObjectCalendar schema={schema} dataSource={s.dataSource as never} data={[{ ...s.stored() }]} />;
    const view = render(events());
    const pill = await screen.findByLabelText(TITLE);
    await waitFor(() => expect(pill).toHaveAttribute('draggable', 'true'));
    const held: Record<string, string> = {};
    const dataTransfer = { setData: (k: string, v: string) => { held[k] = v; }, getData: (k: string) => held[k] ?? '' };
    fireEvent.dragStart(pill, { dataTransfer });
    s.theirs({ starts_at: THEIR_DAY.toISOString() });
    view.rerender(events());
    await waitFor(() => expect(within(monthCell(THEIR_DAY)).getByLabelText(TITLE)).toBeInTheDocument());
    fireEvent.drop(monthCell(TARGET_DAY), { dataTransfer });
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(s.stored().starts_at).toBe(THEIR_DAY.toISOString());
  });

  it('puts the event back where their change locked the date', async () => {
    const s = makeStore();
    await mountAndMove(s, { locked: true });
    await waitFor(() => expect(within(monthCell(SOURCE_DAY)).getByLabelText(TITLE)).toBeInTheDocument());
    expect(s.update).toHaveBeenCalledTimes(1);
    expect(s.stored().starts_at).toBe(SOURCE_DAY.toISOString());
  });
});
