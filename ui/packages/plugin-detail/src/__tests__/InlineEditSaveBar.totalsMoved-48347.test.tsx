/**
 * Inline edit of a record whose roll-up total moved meanwhile: the save goes
 * through, and a real change is still asked about (objectstack#48347).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { InlineEditProvider, RecordContextProvider, useInlineEdit } from '@object-ui/react';
import { InlineEditSaveBar } from '../InlineEditSaveBar';

const objectSchema = {
  name: 'job',
  fields: { name: { type: 'text' }, note: { type: 'text' }, hours: { type: 'summary' } },
};
const READ = { id: 'j1', name: 'Site', note: 'old', hours: 3, updated_at: 'v1' };
const BOOKED = { ...READ, hours: 5, updated_by: null, updated_at: 'v2' };

function Edit() {
  const inline = useInlineEdit()!;
  return <button onClick={() => { inline.enter('note'); inline.setField('note', 'mine'); }}>edit</button>;
}

function save(stored: Record<string, unknown>) {
  const update = vi.fn(async (_o: string, _id: string, _data: unknown, opts?: { ifMatch?: string }) => {
    if (opts?.ifMatch !== stored.updated_at) {
      throw { code: 'CONCURRENT_UPDATE', currentVersion: stored.updated_at, currentRecord: stored };
    }
  });
  const refresh = vi.fn();
  render(
    <RecordContextProvider objectName="job" recordId="j1" data={READ} objectSchema={objectSchema}>
      <InlineEditProvider canEdit>
        <Edit />
        <InlineEditSaveBar dataSource={{ update }} objectName="job" recordId="j1" data={READ} refresh={refresh} />
      </InlineEditProvider>
    </RecordContextProvider>,
  );
  fireEvent.click(screen.getByText('edit'));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  return { update, refresh };
}

describe('InlineEditSaveBar, a total moved meanwhile', () => {
  it('saves on the version the refusal names, without the dialog', async () => {
    const { update, refresh } = save(BOOKED);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(update.mock.calls.map((call) => call[3])).toEqual([{ ifMatch: 'v1' }, { ifMatch: 'v2' }]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('asks when another field changed beside the total', async () => {
    const { update } = save({ ...BOOKED, name: 'Yard' });
    await screen.findByRole('alertdialog');
    expect(update).toHaveBeenCalledTimes(1);
  });
});
