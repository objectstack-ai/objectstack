/**
 * The save-conflict dialog says which fields the other person changed, and
 * loads their version in place of the user's input (objectstack#47371).
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from './ObjectForm';
import { useOccSave } from './occSave';

registerAllFields();

const READ = {
  id: 'r1', name: 'Zhang', visitors: 2, note: 'old', host: { id: 'u1', name: 'Li' }, secret: 1,
  updated_at: '2026-07-30 10:00:00.000', updated_by: 'u1',
};
const NOW = {
  id: 'r1', name: 'Wang', visitors: 5, note: 'old', host: 'u1', total: 9,
  updated_at: '2026-07-30 10:05:00.000', updated_by: 'u2',
};
const objectSchema = {
  name: 'visit',
  fields: {
    name: { type: 'text', label: 'Name' },
    visitors: { type: 'number', label: 'Visitors' },
    note: { type: 'text', label: 'Note' },
    host: { type: 'lookup', reference: 'sys_user', label: 'Host' },
    secret: { type: 'number', label: 'Secret' },
    total: { type: 'number', label: 'Total' },
    updated_by: { type: 'lookup', reference: 'sys_user', label: 'Updated by' },
  },
};
const conflict = (currentRecord: unknown = NOW) =>
  Object.assign(new Error('stale'), { code: 'CONCURRENT_UPDATE', currentVersion: NOW.updated_at, currentRecord });

function mountHook() {
  let hook!: ReturnType<typeof useOccSave>;
  const Host = () => { hook = useOccSave(); return <>{hook.conflictDialog}</>; };
  render(<Host />);
  return () => hook;
}
const source = (update: any) => ({ update, getObjectSchema: async () => objectSchema });
const changes = () => screen.queryByTestId('conflict-their-changes')?.textContent;

describe('the fields the other person changed', () => {
  it('are named by label: not an expanded lookup, a server-owned column, or a field one record lacks', async () => {
    const hook = mountHook();
    void hook().saveWithOcc({
      dataSource: source(async () => { throw conflict(); }), objectName: 'visit', recordId: 'r1', payload: { note: 'x' }, baseRecord: READ,
    });
    await screen.findByRole('alertdialog');
    expect(changes()).toBe('They changed: Name, Visitors');
    expect(screen.queryByRole('button', { name: 'Load their version' })).toBeNull();
  });

  it('do not include what this form itself saved before', async () => {
    const hook = mountHook();
    const update = vi.fn()
      .mockResolvedValueOnce({ ...READ, name: 'Wang', updated_at: '2026-07-30 10:01:00.000' })
      .mockRejectedValueOnce(conflict());
    const args = { dataSource: source(update), objectName: 'visit', recordId: 'r1', payload: { name: 'Wang' }, baseRecord: READ };
    await act(async () => { await hook().saveWithOcc(args); });
    void hook().saveWithOcc(args);
    await screen.findByRole('alertdialog');
    expect(changes()).toBe('They changed: Visitors');
  });

  it('are left out when the 409 carries no record', async () => {
    const hook = mountHook();
    void hook().saveWithOcc({
      dataSource: source(async () => { throw conflict(null); }), objectName: 'visit', recordId: 'r1', payload: {}, baseRecord: READ,
    });
    await screen.findByRole('alertdialog');
    expect(changes()).toBeUndefined();
  });

  it('are named for the record a refused batch stopped at', async () => {
    const hook = mountHook();
    const refused = Object.assign(new Error('stale'), {
      code: 'CONCURRENT_UPDATE',
      details: { currentVersion: NOW.updated_at, currentRecord: NOW, failedOperation: { index: 1 } },
    });
    void hook().saveBatchWithOcc({
      dataSource: { ...source(vi.fn()), batchTransaction: async () => { throw refused; } },
      operations: [
        { object: 'gate', action: 'update', id: 'g1', data: {} },
        { object: 'visit', action: 'update', id: 'r1', data: {} },
      ],
      baseRecords: [{ id: 'g1', updated_at: 'v1' }, READ],
    });
    await screen.findByRole('alertdialog');
    expect(changes()).toBe('They changed: Name, Visitors');
  });
});

describe('Load their version', () => {
  it.each(['simple', 'tabbed', 'wizard', 'modal', 'drawer'])('%s: the form shows the stored record, writes nothing, and saves on top of it next', async (formType) => {
    let stored: Record<string, unknown> = READ;
    const update = vi.fn(async (_o: string, _id: string, data: any, opts?: { ifMatch?: string }) => {
      if (opts?.ifMatch !== NOW.updated_at) { stored = NOW; throw conflict(); }
      return { ...stored, ...data };
    });
    const onSuccess = vi.fn();
    const sections = [{ name: 'main', label: 'Main', fields: ['name', 'note'] }];
    render(
      <ObjectForm
        schema={{
          type: 'object-form', formType, objectName: 'visit', mode: 'edit', recordId: 'r1', onSuccess,
          open: true, ...(formType === 'simple' ? { fields: ['name', 'note'] } : { sections }),
        } as any}
        dataSource={{ ...source(update), findOne: async () => stored } as any}
      />,
    );
    const input = (name: string) => document.querySelector(`input[name="${name}"]`) as HTMLInputElement;
    const submit = () => fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(input('note')?.value).toBe('old'));
    fireEvent.change(input('note'), { target: { value: 'mine' } });
    submit();
    fireEvent.click(await screen.findByRole('button', { name: 'Load their version' }));
    await waitFor(() => expect(input('name').value).toBe('Wang'));
    expect(input('note').value).toBe('old');
    expect(onSuccess).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);

    fireEvent.change(input('note'), { target: { value: 'after' } });
    submit();
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(update.mock.calls[1][3]).toEqual({ ifMatch: NOW.updated_at });
  });
});
