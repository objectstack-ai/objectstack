/**
 * A conflict that arrives after the host has left the form that began the save
 * asks nobody (objectstack#46694): not when the host has come back to the same
 * subject meanwhile, and not when it is gone and no dialog could be drawn.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useOccSave, type OccBatchOutcome, type OccSaveOutcome } from './occSave';

const base = { id: '1', updated_at: 'v1' };

/** A data source whose write is refused as stale once `answer` is called. */
function heldConflict() {
  let answer!: () => void;
  const gate = new Promise<void>((resolve) => { answer = resolve; });
  const refuse = async () => {
    await gate;
    throw Object.assign(new Error('stale'), { code: 'CONCURRENT_UPDATE', currentVersion: 'v2' });
  };
  return { dataSource: { update: refuse, batchTransaction: refuse }, answer: () => act(async () => { answer(); }) };
}

function mount() {
  let hook!: ReturnType<typeof useOccSave>;
  const Host = ({ subject }: { subject: string }) => { hook = useOccSave(subject); return <>{hook.conflictDialog}</>; };
  const view = render(<Host subject="a" />);
  return { hook: () => hook, show: (subject: string) => view.rerender(<Host subject={subject} />), unmount: view.unmount };
}

const doors = {
  'one record': (h: ReturnType<typeof useOccSave>, dataSource: unknown): Promise<OccSaveOutcome | OccBatchOutcome> =>
    h.saveWithOcc({ dataSource, objectName: 'device', recordId: '1', payload: { name: 'x' }, baseRecord: base }),
  'a batch': (h: ReturnType<typeof useOccSave>, dataSource: unknown): Promise<OccSaveOutcome | OccBatchOutcome> =>
    h.saveBatchWithOcc({
      dataSource, operations: [{ object: 'device', action: 'update', id: '1', data: { name: 'x' } }], baseRecords: [base],
    }),
};

describe.each(Object.entries(doors))('useOccSave: a late conflict of %s', (_name, save) => {
  it('asks while the host still shows what it saved', async () => {
    const { dataSource, answer } = heldConflict();
    const host = mount();
    void save(host.hook(), dataSource);
    await answer();
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
  });

  it('ends as cancelled when the host left the subject and came back', async () => {
    const { dataSource, answer } = heldConflict();
    const host = mount();
    const outcome = save(host.hook(), dataSource);
    host.show('b');
    host.show('a');
    await answer();
    await expect(outcome).resolves.toEqual({ status: 'cancelled' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('ends as cancelled when the host is gone', async () => {
    const { dataSource, answer } = heldConflict();
    const host = mount();
    const outcome = save(host.hook(), dataSource);
    host.unmount();
    await answer();
    await expect(outcome).resolves.toEqual({ status: 'cancelled' });
  });
});
