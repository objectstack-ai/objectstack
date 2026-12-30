/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * An import undo that goes on in the background is shown until it ends
 * (objectstack#45260).
 *
 * The undo route answers a long undo with `running: true` after a few seconds.
 * The wizard follows the job from there: how far the undo is, then its outcome,
 * read off the job. It does so for an undo it finds running too, started in
 * another tab or before the dialog was closed. An undo that was cut off says how
 * far it got and offers Undo again.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { subscribeDataChanges, type DataChange } from '@object-ui/react';
import { ImportWizard } from './ImportWizard';
import type { ImportJobProgressInfo, ImportJobSummaryInfo, ImportJobUndoResult } from '@object-ui/types';

const FIELDS = [{ name: 'name', label: 'Name', type: 'text' }];
const JOB_ID = 'imp_45260';
const WAIT = { timeout: 6000 };
const CLOSED_CASE = 'A closed case cannot be changed or deleted.';

const RUNNING: ImportJobUndoResult = {
  success: false, running: true, jobId: JOB_ID, object: 'contact', deleted: 7, restored: 0, failed: 0, failures: [],
};
const JOB: ImportJobSummaryInfo = {
  jobId: JOB_ID, object: 'contact', status: 'succeeded', total: 400, processed: 400,
  created: 400, updated: 0, skipped: 0, errors: 0, undoable: true,
};
const undoAt = (state: 'running' | 'interrupted' | 'finished', processed: number, failed = 0) => ({
  state, startedAt: '2026-12-25T03:00:00.000Z', total: 400, processed, deleted: processed - failed, restored: 0, failed,
});
const undoing = (processed: number): ImportJobSummaryInfo => ({ ...JOB, undoable: false, undo: undoAt('running', processed) });
const UNDONE: ImportJobSummaryInfo = {
  ...JOB, undoable: false, revertedAt: '2026-12-25T03:05:00.000Z', undo: undoAt('finished', 400),
};
const PARTLY: ImportJobSummaryInfo = { ...JOB, undoable: true, undo: undoAt('finished', 400, 1) };
const asProgress = (job: ImportJobSummaryInfo): ImportJobProgressInfo => ({
  ...job, percentComplete: 100,
  undo: job.undo && (job.undo.failed
    ? { ...job.undo, failures: [{ id: 'c1', action: 'delete', code: 'VALIDATION_FAILED', error: CLOSED_CASE }] }
    : job.undo),
});

const unsubscribes: Array<() => void> = [];
afterEach(() => {
  while (unsubscribes.length) unsubscribes.pop()!();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});
function recordChanges(): DataChange[] {
  const changes: DataChange[] = [];
  unsubscribes.push(subscribeDataChanges((change) => { changes.push(change); }));
  return changes;
}

/** Open the History list; `server.job` is the job as the server has it now. */
function openHistory(server: { job: ImportJobSummaryInfo; fails?: boolean }) {
  const ds = {
    listImportJobs: vi.fn(async () => { if (server.fails) throw new Error('offline'); return [server.job]; }),
    getImportJobProgress: vi.fn(async () => asProgress(server.job)),
    undoImportJob: vi.fn(async () => { server.job = undoing(7); return RUNNING; }),
  };
  vi.stubGlobal('confirm', vi.fn(() => true));
  render(<ImportWizard objectName="contact" fields={FIELDS} dataSource={ds} open onOpenChange={() => {}} />);
  fireEvent.click(screen.getByTestId('import-history-toggle'));
  return ds;
}
/** Wait until the element says `text`. */
const says = (testId: string, text: string) => waitFor(() => expect(screen.getByTestId(testId)).toHaveTextContent(text), WAIT);
const STATE = `import-history-undo-state-${JOB_ID}`;
const undoButton = () => screen.queryByTestId(`import-history-undo-${JOB_ID}`);

describe('ImportWizard: an import undo that runs in the background (objectstack#45260)', () => {
  it('History list: shows how far the undo is until the import reads as undone, and tells the open lists at the end', async () => {
    const server = { job: JOB };
    const ds = openHistory(server);
    const changes = recordChanges();
    fireEvent.click(await screen.findByTestId(`import-history-undo-${JOB_ID}`));

    await says(STATE, 'Undoing 7 of 400…');
    // Not an outcome: nothing is reported as left, and no second undo is offered.
    expect(screen.queryByTestId('import-history-undo-partial')).not.toBeInTheDocument();
    expect(undoButton()).not.toBeInTheDocument();
    const before = changes.length;

    server.job = undoing(150);
    await says(STATE, 'Undoing 150 of 400…');
    server.job = UNDONE;
    await says(`import-history-reverted-${JOB_ID}`, 'Undone');
    expect(screen.queryByTestId(STATE)).not.toBeInTheDocument();
    expect(screen.queryByTestId('import-history-undo-partial')).not.toBeInTheDocument();
    await waitFor(() => expect(changes.length).toBe(before + 1));
    expect(ds.undoImportJob).toHaveBeenCalledTimes(1);

    // Ended: nothing is read any more.
    const reads = ds.listImportJobs.mock.calls.length;
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- longer than one poll interval, to prove that nothing is read
    await act(async () => { await new Promise((r) => setTimeout(r, 2500)); });
    expect(ds.listImportJobs).toHaveBeenCalledTimes(reads);
  }, 20000);

  it('History list: follows an undo it did not start, over a read that fails, and lists the rows it left', async () => {
    const server: { job: ImportJobSummaryInfo; fails?: boolean } = { job: undoing(150) };
    const ds = openHistory(server);
    await says(STATE, 'Undoing 150 of 400…');
    server.fails = true;
    await waitFor(() => expect(ds.listImportJobs).toHaveBeenCalledTimes(2), WAIT);
    await says(STATE, 'Undoing 150 of 400…');
    expect(screen.queryByTestId('import-history-error')).not.toBeInTheDocument();

    server.fails = false;
    server.job = PARTLY;
    await says('import-history-undo-partial', '1 row was not undone. Undo again to retry only that row.');
    const notice = screen.getByTestId('import-history-undo-partial');
    expect(within(notice).getAllByRole('listitem').map((li) => li.textContent)).toEqual([CLOSED_CASE]);
    expect(undoButton()).toBeEnabled();
  }, 20000);

  it('History list: an undo that ends before the list is read again still lists the rows it left', async () => {
    const server = { job: JOB };
    const ds = openHistory(server);
    const changes = recordChanges();
    ds.undoImportJob.mockImplementation(async () => { server.job = PARTLY; return RUNNING; });
    fireEvent.click(await screen.findByTestId(`import-history-undo-${JOB_ID}`));

    await says('import-history-undo-partial', '1 row was not undone. Undo again to retry only that row.');
    expect(screen.getByTestId('import-history-undo-partial')).toHaveTextContent(CLOSED_CASE);
    expect(ds.getImportJobProgress).toHaveBeenCalledTimes(1);
    // Once for the answer, once for the end.
    await waitFor(() => expect(changes).toHaveLength(2));
    expect(undoButton()).toBeEnabled();
  }, 20000);

  it('History list: an undo that was cut off says how far it got and offers Undo again', async () => {
    openHistory({ job: { ...JOB, undo: undoAt('interrupted', 150) } });
    await says(STATE, 'Undo stopped at 150 of 400 rows. Undo again to go on.');
    expect(undoButton()).toBeEnabled();
  });

  it('cancelled-result screen: follows the undo it started until the import reads as undone', async () => {
    let job: ImportJobProgressInfo = { ...asProgress(JOB), status: 'running', processed: 200, percentComplete: 50, undoable: false };
    const ds = {
      createImportJob: vi.fn(async () => ({ jobId: JOB_ID, object: 'contact', status: 'pending', total: 400 })),
      getImportJobProgress: vi.fn(async () => job),
      getImportJobResults: vi.fn(async () => ({ ...job, results: [], resultsTruncated: false })),
      cancelImportJob: vi.fn(async () => { job = { ...asProgress(JOB), status: 'cancelled' }; }),
      undoImportJob: vi.fn(async () => { job = { ...asProgress(undoing(7)), status: 'cancelled' }; return RUNNING; }),
    };
    vi.stubGlobal('confirm', vi.fn(() => true));
    render(<ImportWizard objectName="contact" fields={FIELDS} dataSource={ds} open onOpenChange={() => {}} />);
    const evt = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: { getData: (type: string) => string } };
    evt.clipboardData = { getData: (type: string) => (type === 'text/plain' ? 'Name\nAda\nGrace' : '') };
    act(() => { window.dispatchEvent(evt); });
    const next = await screen.findByTestId('import-next-btn');
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    fireEvent.click(within(await screen.findByTestId('import-opt-background')).getByRole('checkbox'));
    fireEvent.click(screen.getByTestId('import-run-btn'));
    fireEvent.click(await screen.findByTestId('import-cancel-async', undefined, WAIT));
    fireEvent.click(await screen.findByTestId('import-cancelled-undo', undefined, WAIT));

    await says('import-cancelled-undo-state', 'Undoing 7 of 400…');
    expect(screen.queryByTestId('import-cancelled-undo')).not.toBeInTheDocument();
    job = { ...asProgress(UNDONE), status: 'cancelled' };
    await says('import-cancelled-reverted', 'Undone');
    expect(screen.queryByTestId('import-cancelled-undo-partial')).not.toBeInTheDocument();
  }, 20000);
});

/**
 * The five columns do not fit a phone (objectstack#39768): below `md` each import
 * is a block of its own, so its Undo or Cancel needs no sideways scroll. jsdom
 * lays nothing out; the classes that place each part are the pin.
 */
describe('ImportWizard: recent imports on a phone (objectstack#39768)', () => {
  it('puts the action beside the status and the result on a full line, and keeps the table from md up', async () => {
    openHistory({ job: JOB });
    const undo = await screen.findByTestId(`import-history-undo-${JOB_ID}`);
    const row = screen.getByTestId(`import-history-row-${JOB_ID}`);
    const [status, rows, result, time, action] = within(row).getAllByRole('cell');

    expect(row).toHaveClass('max-md:grid');
    expect(row.closest('table')!.tHead).toHaveClass('max-md:hidden');
    expect(status).toHaveTextContent('Succeeded');
    expect(action).toContainElement(undo);
    expect(action).toHaveClass('max-md:row-start-1', 'max-md:col-start-2');
    expect(result).toHaveClass('max-md:row-start-2', 'max-md:col-span-2');
    for (const cell of [rows, time]) expect(cell).toHaveClass('max-md:row-start-3');
    // The column's own header is not drawn there, so the count carries its name.
    expect(within(rows).getByText('Rows')).toHaveClass('md:hidden');
    // Nothing but `max-md:` classes were added: a table row keeps its display from md up.
    expect(row).not.toHaveClass('grid');
  });
});
