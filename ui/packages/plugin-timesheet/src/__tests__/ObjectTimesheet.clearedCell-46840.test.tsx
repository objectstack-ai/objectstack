/**
 * objectstack#46840: clearing a cell deletes its record only at the version the
 * person has seen. The data source below keeps its records and judges `ifMatch`
 * as the server does: a stale one is refused with 409 `CONCURRENT_UPDATE` and
 * nothing is deleted.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { I18nProvider } from '@object-ui/i18n';
import { ObjectTimesheet } from '../ObjectTimesheet';

afterEach(cleanup);

// The week of Sunday 15 November 2026 (the runner's locale is en-US).
const WEDNESDAY = new Date(2026, 10, 18);
const SUN = 0;
const MON = 1;
const TUE = 2;

type Row = Record<string, unknown>;

const objectSchema = {
  name: 'time_entry',
  fields: {
    project: { name: 'project', type: 'text', label: 'Project' },
    work_date: { name: 'work_date', type: 'date', label: 'Date' },
    hours: { name: 'hours', type: 'number', label: 'Hours' },
  },
};

const view = {
  type: 'object-timesheet' as const,
  objectName: 'time_entry',
  timesheet: { rowFields: ['project'], dateField: 'work_date', valueField: 'hours' },
};

/** `versioned: false` is an object with no `updated_at`. */
function makeServer(rows: Row[], { versioned = true } = {}) {
  let clock = 0;
  const stamp = (r: Row): Row =>
    versioned ? { ...r, updated_at: new Date(Date.UTC(2026, 10, 18, 9, 0, clock++)).toISOString() } : { ...r };
  let store = rows.map(stamp);
  const write = (id: string, data: Row): Row => {
    store = store.map((r) => (r.id === id ? stamp({ ...r, ...data }) : r));
    return { ...store.find((r) => r.id === id) };
  };
  const ds = {
    getObjectSchema: vi.fn(async () => objectSchema),
    find: vi.fn(async () => ({ data: store.map((r) => ({ ...r })), total: store.length })),
    create: vi.fn(async (_object: string, data: Row) => {
      const record = stamp({ id: 'created', ...data });
      store.push(record);
      return { ...record };
    }),
    update: vi.fn(async (_object: string, id: string, data: Row) => write(id, data)),
    delete: vi.fn(async (_object: string, id: string, opts?: { ifMatch?: string }) => {
      const stored = store.find((r) => r.id === id);
      if (opts?.ifMatch !== undefined && opts.ifMatch !== stored?.updated_at) {
        throw Object.assign(new Error('Record was modified by another user'), { code: 'CONCURRENT_UPDATE' });
      }
      store = store.filter((r) => r.id !== id);
      return true;
    }),
  };
  return {
    ds,
    /** Somebody else's save, which this page has not read. */
    colleague: write,
    /** Somebody else's new entry, which this page has not read. */
    add: (row: Row) => void store.push(stamp(row)),
    has: (id: string) => store.some((r) => r.id === id),
  };
}

const cellAt = (day: number) => screen.getAllByTestId('timesheet-cell')[day] as HTMLInputElement;
const type = (day: number, text: string) => {
  fireEvent.change(cellAt(day), { target: { value: text } });
  fireEvent.blur(cellAt(day));
};

async function open(ds: ReturnType<typeof makeServer>['ds'], language?: string) {
  const grid = <ObjectTimesheet schema={view as any} dataSource={ds as any} initialDate={WEDNESDAY} />;
  render(language ? <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>{grid}</I18nProvider> : grid);
  await waitFor(() => expect(cellAt(MON).value).not.toBe(''));
}

const monday = { id: 'r1', project: 'Apollo', work_date: '2026-11-16', hours: 2 };
const tuesday = { id: 'r2', project: 'Apollo', work_date: '2026-11-17', hours: 3 };

describe('ObjectTimesheet: clearing a cell somebody else has changed (objectstack#46840)', () => {
  it('keeps the record, shows its value of now and says why, until the cell is edited', async () => {
    const { ds, colleague, has } = makeServer([monday, tuesday]);
    await open(ds);
    colleague('r1', { hours: 5 });
    // A change of theirs to another cell is neither lost nor flagged.
    colleague('r2', { hours: 4 });
    type(MON, '');

    await waitFor(() => expect(cellAt(MON).value).toBe('5'));
    expect(has('r1')).toBe(true);
    expect(cellAt(TUE).value).toBe('4');
    const notes = screen.getAllByTestId('timesheet-cell-error');
    expect(notes).toHaveLength(1);
    expect(cellAt(MON).closest('td')?.contains(notes[0])).toBe(true);
    expect(notes[0].textContent).toBe('Not saved: This record was modified by someone else');
    // Written out: a hover title or screen-reader text alone tells a phone nothing.
    expect(notes[0].classList.contains('sr-only')).toBe(false);

    // Leaving the cell or pressing Enter in it unedited writes nothing.
    fireEvent.blur(cellAt(MON));
    fireEvent.keyDown(cellAt(MON), { key: 'Enter' });
    expect(ds.delete).toHaveBeenCalledTimes(1);
    expect(ds.update).not.toHaveBeenCalled();

    // The person has seen the value now, so a second clear is theirs to make.
    fireEvent.change(cellAt(MON), { target: { value: '' } });
    expect(screen.queryByTestId('timesheet-cell-error')).toBeNull();
    fireEvent.blur(cellAt(MON));
    await waitFor(() => expect(has('r1')).toBe(false));
  });

  it('says it in the language of the page', async () => {
    const { ds, colleague } = makeServer([monday, tuesday]);
    await open(ds, 'zh-Hans');
    colleague('r1', { hours: 5 });
    // The Chinese week starts on Monday.
    type(SUN, '');
    await waitFor(() => expect(screen.getByTestId('timesheet-cell-error').textContent).toBe('未保存：该记录已被他人修改'));
  });

  it('says it on a cell the change has locked', async () => {
    const { ds, colleague, has } = makeServer([{ ...monday, approved: false }]);
    ds.getObjectSchema.mockResolvedValue({
      ...objectSchema,
      fields: {
        ...objectSchema.fields,
        hours: { ...objectSchema.fields.hours, uiReadonlyWhen: 'record.approved == true' },
        approved: { name: 'approved', type: 'boolean', label: 'Approved' },
      },
    } as any);
    await open(ds);
    colleague('r1', { approved: true });
    type(MON, '');
    const locked = await screen.findByTestId('timesheet-cell-readonly');
    expect(locked.textContent).toBe('2');
    expect(locked.closest('td')?.contains(screen.getByTestId('timesheet-cell-error'))).toBe(true);
    expect(has('r1')).toBe(true);
  });

  it('keeps the row drawn when the change has moved its only record out of it', async () => {
    const { ds, colleague, has } = makeServer([monday]);
    await open(ds);
    colleague('r1', { work_date: '2026-12-01' });
    type(MON, '');
    await waitFor(() => expect(screen.getByTestId('timesheet-week-total').textContent).toBe('0'));
    expect(screen.getAllByTestId('timesheet-row')).toHaveLength(1);
    expect(screen.getByTestId('timesheet-cell-error').textContent).toContain('modified by someone else');
    expect(has('r1')).toBe(true);
  });

  it('judges the value the person saw, not one read again under the emptied cell', async () => {
    const { ds, colleague, has } = makeServer([monday, tuesday]);
    await open(ds);
    fireEvent.change(cellAt(TUE), { target: { value: '' } });
    colleague('r2', { hours: 4 });
    // Any write in the grid reads the week again; the other cell is still being edited.
    type(MON, '6');
    await waitFor(() => expect(screen.getByTestId('timesheet-week-total').textContent).toBe('10'));
    expect(cellAt(TUE).value).toBe('');
    fireEvent.blur(cellAt(TUE));
    await waitFor(() => expect(cellAt(TUE).value).toBe('4'));
    expect(screen.getByTestId('timesheet-cell-error').textContent).toContain('modified by someone else');
    expect(has('r2')).toBe(true);
  });

  it('does not delete an entry that came into an empty cell under the typing', async () => {
    const { ds, add, has } = makeServer([monday]);
    await open(ds);
    fireEvent.change(cellAt(TUE), { target: { value: '7' } });
    add(tuesday);
    type(MON, '6');
    await waitFor(() => expect(screen.getByTestId('timesheet-week-total').textContent).toBe('9'));
    type(TUE, '');
    await waitFor(() => expect(cellAt(TUE).value).toBe('3'));
    expect(ds.delete).not.toHaveBeenCalled();
    expect(has('r2')).toBe(true);
  });
});

describe('ObjectTimesheet: clearing the person’s own entry (objectstack#46840)', () => {
  it('deletes a value typed just before, on the version its write was answered with', async () => {
    const { ds, has } = makeServer([monday, tuesday]);
    await open(ds);
    // The week is not read again before the clear.
    ds.find.mockImplementation(() => new Promise(() => {}));
    type(MON, '6');
    await waitFor(() => expect(cellAt(MON).disabled).toBe(false));
    expect(ds.update).toHaveBeenCalledWith('time_entry', 'r1', { hours: 6 });
    type(MON, '');
    await waitFor(() => expect(has('r1')).toBe(false));
    expect(screen.queryByTestId('timesheet-cell-error')).toBeNull();
  });

  it('deletes an entry created just before', async () => {
    const { ds, has } = makeServer([monday]);
    await open(ds);
    ds.find.mockImplementation(() => new Promise(() => {}));
    type(TUE, '4');
    await waitFor(() => expect(has('created')).toBe(true));
    await waitFor(() => expect(cellAt(TUE).disabled).toBe(false));
    type(TUE, '');
    await waitFor(() => expect(has('created')).toBe(false));
    expect(ds.delete.mock.calls[0][2]?.ifMatch).toEqual(expect.any(String));
  });

  it('sends no version for an object without `updated_at`', async () => {
    const { ds, has } = makeServer([monday, tuesday], { versioned: false });
    await open(ds);
    type(MON, '');
    await waitFor(() => expect(has('r1')).toBe(false));
    expect(ds.delete.mock.calls).toEqual([['time_entry', 'r1']]);
  });

  it('keeps the emptied cell and the server’s words on any other refusal', async () => {
    const { ds, has } = makeServer([monday, tuesday]);
    ds.delete.mockRejectedValueOnce(new Error('An approved entry cannot be deleted'));
    await open(ds);
    type(MON, '');
    const alert = await screen.findByTestId('timesheet-cell-error');
    expect(alert.textContent).toBe('Not saved: An approved entry cannot be deleted');
    expect(alert.classList.contains('sr-only')).toBe(true);
    expect(cellAt(MON).value).toBe('');
    expect(cellAt(MON).title).toBe('Not saved: An approved entry cannot be deleted');
    expect(has('r1')).toBe(true);
  });
});
