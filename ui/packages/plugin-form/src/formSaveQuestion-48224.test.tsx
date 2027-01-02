/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The host's question before a record form saves (objectstack#48224): a save it
 * asks about waits for the answer, one answer writes once, the other writes
 * nothing and goes back to the field the host named with the input in place.
 * Driven as a person does: type, press the form's own button, answer.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { AlertDialogAction, AlertDialogCancel, AlertDialogTitle } from '@object-ui/components';
import { registerAllFields } from '@object-ui/fields';
import { FormSaveQuestionContext, ObjectForm, type FormSaveQuestionHost, type FormSaveQuestionProps } from './index';

registerAllFields();

const Content = ({ onSave, onReturn }: FormSaveQuestionProps) => (
  <>
    <AlertDialogTitle>Sure?</AlertDialogTitle>
    <AlertDialogCancel onClick={onReturn}>Back</AlertDialogCancel>
    <AlertDialogAction onClick={onSave}>Go</AlertDialogAction>
  </>
);
const asks = () => vi.fn<FormSaveQuestionHost['ask']>(async () => ({ Content, returnToField: 'reason' }));

const STORED = { id: 'd1', name: 'Kick-off', reason: 'Leave' };

async function submitted(formType: 'modal' | 'simple', mode: 'create' | 'edit', ask: FormSaveQuestionHost['ask'] | null, inPage = false) {
  const ds = {
    getObjectSchema: vi.fn(async () => ({ name: 'thing', fields: { name: { type: 'text', label: 'Name' }, reason: { type: 'text', label: 'Reason' } } })),
    findOne: vi.fn(async () => STORED),
    find: vi.fn(async () => ({ data: [] })),
    create: vi.fn(async () => ({ id: 'n1' })),
    update: vi.fn(async () => STORED),
  };
  const onSuccess = vi.fn();
  const schema = { type: 'object-form', formType, objectName: 'thing', mode, recordId: mode === 'edit' ? 'd1' : undefined, fields: ['name', 'reason'], open: true, ...(inPage ? {} : { onSuccess }) };
  const form = <ObjectForm schema={schema as never} dataSource={ds as never} />;
  const view = render(ask ? <FormSaveQuestionContext.Provider value={{ ask }}>{form}</FormSaveQuestionContext.Provider> : form);
  const name = await waitFor(() => {
    const el = document.body.querySelector<HTMLInputElement>('input[name="name"]');
    expect(el).not.toBeNull();
    if (mode === 'edit') expect(el!.value).toBe('Kick-off');
    return el!;
  });
  fireEvent.change(name, { target: { value: 'Typed' } });
  fireEvent.click(screen.getByRole('button', { name: mode === 'edit' ? 'Update' : 'Create' }));
  return { ds, onSuccess, view, writes: () => ds.create.mock.calls.length + ds.update.mock.calls.length };
}
const field = (name: string) => document.body.querySelector<HTMLInputElement>(`input[name="${name}"]`);

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => undefined); });

describe.each(['modal', 'simple'] as const)('the question before a save, on a %s form', (formType) => {
  it.each(['create', 'edit'] as const)('%s: waits for the answer, then writes once', async (mode) => {
    const ask = asks();
    const { writes, onSuccess } = await submitted(formType, mode, ask);
    fireEvent.click(await screen.findByRole('button', { name: 'Go' }));
    expect(ask).toHaveBeenCalledWith({
      objectName: 'thing',
      mode,
      values: mode === 'create' ? expect.objectContaining({ name: 'Typed' }) : { name: 'Typed' },
      before: mode === 'create' ? null : expect.objectContaining(STORED),
    });
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(writes()).toBe(1);
  });

  it.each(['create', 'edit'] as const)('%s: going back writes nothing, keeps the input and focuses the named field', async (mode) => {
    const { writes, onSuccess } = await submitted(formType, mode, asks());
    const back = await screen.findByRole('button', { name: 'Back' });
    expect(writes()).toBe(0);
    fireEvent.click(back);
    await waitFor(() => expect(document.activeElement).toBe(field('reason')));
    expect(screen.queryByText('Sure?')).toBeNull();
    expect(field('name')!.value).toBe('Typed');
    expect(writes()).toBe(0);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('Escape goes back too', async () => {
    const { writes } = await submitted(formType, 'create', asks());
    fireEvent.keyDown(await screen.findByRole('button', { name: 'Back' }), { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(field('reason')));
    expect(writes()).toBe(0);
  });

  it('a form torn down with the question open writes nothing', async () => {
    const { writes, view } = await submitted(formType, 'create', asks());
    await screen.findByText('Sure?');
    view.unmount();
    await Promise.resolve();
    expect(writes()).toBe(0);
  });

  it.each([
    ['no host', null],
    ['a host with no question for it', () => null],
    ['a host that fails', async () => { throw new Error('offline'); }],
  ])('%s: the save goes out at once', async (_name, ask) => {
    const { writes } = await submitted(formType, 'create', ask);
    await waitFor(() => expect(writes()).toBe(1));
    expect(screen.queryByText('Sure?')).toBeNull();
  });
});

// It clears itself after a save, since nothing else says what follows one.
describe('the question before a save, on a create form placed on a page', () => {
  it('going back keeps what was typed', async () => {
    const { writes } = await submitted('simple', 'create', asks(), true);
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
    await waitFor(() => expect(document.activeElement).toBe(field('reason')));
    expect(field('name')!.value).toBe('Typed');
    expect(writes()).toBe(0);
  });

  it('a save still clears it', async () => {
    const { writes } = await submitted('simple', 'create', asks(), true);
    fireEvent.click(await screen.findByRole('button', { name: 'Go' }));
    await waitFor(() => expect(writes()).toBe(1));
    await waitFor(() => expect(field('name')!.value).toBe(''));
  });
});
