/**
 * A child saved meanwhile moves a roll-up total of the record, and with it the
 * record's version. That is no change anybody made to the record, so the save
 * goes through and nobody is asked (objectstack#48347).
 */
import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from './ObjectForm';
import { useOccSave } from './occSave';

registerAllFields();

const objectSchema = {
  name: 'job',
  fields: {
    name: { type: 'text', label: 'Name' },
    note: { type: 'text', label: 'Note' },
    hours: { type: 'summary', label: 'Hours' },
    updated_by: { type: 'lookup', reference: 'sys_user', label: 'Updated by' },
  },
};
const V1 = '2026-07-30 10:00:00.000';
const V2 = '2026-07-30 10:05:00.000';
const READ = { id: 'j1', name: 'Site', note: 'old', hours: 3, updated_by: 'u1', updated_at: V1 };
const BOOKED = { ...READ, hours: 5, updated_by: null, updated_at: V2 };
const RENAMED = { ...BOOKED, name: 'Yard' };

/** A server holding `stored`: a write at another version is refused with the record as it is. */
function server(stored: Record<string, unknown>) {
  const refuse = (version: unknown) => {
    if (version === stored.updated_at) return;
    throw Object.assign(new Error('stale'), { code: 'CONCURRENT_UPDATE', currentVersion: stored.updated_at, currentRecord: stored });
  };
  return {
    getObjectSchema: async () => objectSchema,
    findOne: async () => READ,
    update: vi.fn(async (_o: string, _id: string, data: any, opts?: { ifMatch?: string }) => {
      refuse(opts?.ifMatch);
      return { ...stored, ...data, updated_at: '2026-07-30 10:06:00.000' };
    }),
    batchTransaction: vi.fn(async (operations: any[]) => {
      operations.forEach((op, index) => {
        if (op.object !== 'job') return;
        try { refuse(op.expectedVersion); } catch (e: any) {
          throw Object.assign(new Error('stale'), {
            code: 'CONCURRENT_UPDATE',
            details: { currentVersion: e.currentVersion, currentRecord: e.currentRecord, failedOperation: { index } },
          });
        }
      });
      return { results: operations.map((op) => ({ id: op.id, ...op.data })) };
    }),
  };
}

describe('the edit form', () => {
  it.each(['simple', 'tabbed', 'wizard', 'modal', 'drawer'])('%s: saves without asking when a total alone moved', async (formType) => {
    const dataSource = server(BOOKED);
    const onSuccess = vi.fn();
    const sections = [{ name: 'main', label: 'Main', fields: ['name', 'note'] }];
    render(
      <ObjectForm
        schema={{
          type: 'object-form', formType, objectName: 'job', mode: 'edit', recordId: 'j1', onSuccess,
          open: true, ...(formType === 'simple' ? { fields: ['name', 'note'] } : { sections }),
        } as any}
        dataSource={dataSource as any}
      />,
    );
    const note = () => document.querySelector('input[name="note"]') as HTMLInputElement;
    await waitFor(() => expect(note()?.value).toBe('old'));
    fireEvent.change(note(), { target: { value: 'mine' } });
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(dataSource.update.mock.calls.map((call) => call[3])).toEqual([{ ifMatch: V1 }, { ifMatch: V2 }]);
    expect(dataSource.update.mock.calls[1][2]).toEqual({ note: 'mine' });
  });
});

function mountHook() {
  let hook!: ReturnType<typeof useOccSave>;
  const Host = () => { hook = useOccSave(); return <>{hook.conflictDialog}</>; };
  render(<Host />);
  return () => hook;
}

describe('a single record', () => {
  it('still asks when another field changed beside the total', async () => {
    const dataSource = server(RENAMED);
    const hook = mountHook();
    void hook().saveWithOcc({ dataSource, objectName: 'job', recordId: 'j1', payload: { note: 'x' }, baseRecord: READ });
    await screen.findByRole('alertdialog');
    expect(screen.getByTestId('conflict-their-changes')).toHaveTextContent('They changed: Name');
    expect(dataSource.update).toHaveBeenCalledTimes(1);
  });
});

describe('a batch', () => {
  const operations = (action: 'update' | 'delete') => [
    { object: 'entry', action: 'update' as const, id: 'e1', data: { hours: 1 } },
    { object: 'job', action, id: 'j1', ...(action === 'update' ? { data: { note: 'x' } } : {}) },
  ];
  const baseRecords = [{ id: 'e1', updated_at: V1 }, READ];

  it('goes out again with the refused update alone at the new version', async () => {
    const dataSource = server(BOOKED);
    const hook = mountHook();
    let outcome: any;
    await act(async () => { outcome = await hook().saveBatchWithOcc({ dataSource, operations: operations('update'), baseRecords }); });
    expect(outcome.status).toBe('saved');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(dataSource.batchTransaction.mock.calls.map(([ops]) => ops.map((op) => op.expectedVersion))).toEqual([[V1, V1], [V1, V2]]);
  });

  it.each<[string, 'update' | 'delete', Record<string, unknown>]>([
    ['another field changed', 'update', RENAMED],
    ['the record is to be deleted', 'delete', BOOKED],
  ])('still asks when %s', async (_what, action, stored) => {
    const dataSource = server(stored);
    const hook = mountHook();
    void hook().saveBatchWithOcc({ dataSource, operations: operations(action), baseRecords });
    await screen.findByRole('alertdialog');
    expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1);
  });
});
