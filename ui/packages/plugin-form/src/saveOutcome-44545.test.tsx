/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44545 — what a person sees when the answer to a save is lost, when
 * others are saving, and when an earlier attempt turns out to be stored.
 *
 * The data source here only answers; how the adapter comes to those answers is
 * `data-objectstack/src/repeatableSave.test.ts`.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SaveAlreadyStoredError, SaveNotConfirmedError } from '@object-ui/core';
import { registerAllFields } from '@object-ui/fields';
import { SchemaRendererProvider } from '@object-ui/react';
import type { BatchTransactionOptions } from '@object-ui/types';
import { DrawerForm } from './DrawerForm';
import { LineItemsPanel } from './LineItemsPanel';
import { ModalForm } from './ModalForm';
import { MasterDetailForm } from './MasterDetailForm';

registerAllFields();
afterEach(cleanup);

type Op = { object: string; action?: string; id?: string; data?: Record<string, any> };
const echo = (ops: Op[]) => ({ results: ops.map((op, i) => ({ id: op.id ?? `new${i}`, ...op.data })) });
const refused = (code: string) => Object.assign(new Error(`${code} in English`), { httpStatus: 409, code });
/** As the adapter leaves it: nobody answered for these operations. */
const unanswered = (ops: Op[], { save }: BatchTransactionOptions): never => {
  save!.unconfirmed.push(ops as any);
  throw new SaveNotConfirmedError();
};
const click = (el: HTMLElement) => act(async () => { fireEvent.click(el); });
const change = (el: HTMLElement, value: string) => act(async () => { fireEvent.change(el, { target: { value } }); });

/** A batch that answers its calls with `answers`, in order, and records what came with them. */
function batchOf(...answers: Array<(ops: Op[], options: BatchTransactionOptions) => unknown>) {
  const keys: string[] = [];
  const batch = vi.fn(async (ops: Op[], options: BatchTransactionOptions) => {
    keys.push(options.save!.key);
    return answers[batch.mock.calls.length - 1](ops, options);
  });
  return { batch, keys };
}
const fails = (err: unknown) => () => { throw err; };

describe('MasterDetailForm: a save that was neither stored nor refused (#44545)', () => {
  const button = () => screen.getByTestId('md-form-submit') as HTMLButtonElement;
  const ref = () => document.querySelector('input[name="ref"]') as HTMLInputElement;

  async function open(mode: 'create' | 'edit', batchTransaction: unknown) {
    const onSuccess = vi.fn();
    const ds: any = {
      getObjectSchema: vi.fn(async (o: string) => (o === 'po'
        ? { name: 'po', fields: { ref: { type: 'text', label: 'Ref' } } }
        : { name: 'po_line', fields: { qty: { type: 'number', label: 'Qty' }, po: { type: 'master_detail', label: 'PO', reference: 'po' } } })),
      findOne: vi.fn(async () => ({ id: 'po1', ref: 'PO-1' })),
      find: vi.fn(async (o: string) => ({ data: o === 'po_line' ? [{ id: 'l1', qty: 1, po: 'po1' }] : [] })),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      batchTransaction,
    };
    render(
      <MasterDetailForm
        schema={{
          objectName: 'po',
          mode,
          ...(mode === 'edit' ? { recordId: 'po1' } : {}),
          fields: ['ref'],
          onSuccess,
          details: [{ childObject: 'po_line', relationshipField: 'po', columns: [{ name: 'qty', label: 'Qty', type: 'number' }] }],
        } as any}
        dataSource={ds}
      />,
    );
    await waitFor(() => expect(ref()).toBeTruthy());
    if (mode === 'edit') await waitFor(() => expect(ref().value).toBe('PO-1'));
    await waitFor(() => expect(button().disabled).toBe(false));
    return { ds, onSuccess };
  }

  it('says that it is asking while the answer is looked for, then ends as saved', async () => {
    let answer!: () => void;
    const { batch } = batchOf((ops, { onConfirming }) => {
      onConfirming!();
      return new Promise((resolve) => { answer = () => resolve(echo(ops)); });
    });
    const { onSuccess } = await open('create', batch);
    await change(ref(), 'A');
    await click(button());
    await waitFor(() => expect(screen.getByTestId('save-confirming').textContent).toBe('Confirming whether it was saved'));
    expect(button().disabled).toBe(true);
    await act(async () => { answer(); });
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('save-confirming').textContent).toBe('');
  });

  it('unconfirmed: keeps what was entered, and "Check again" sends the same save, also after an edit', async () => {
    const { batch, keys } = batchOf(fails(new SaveNotConfirmedError()), fails(new SaveNotConfirmedError()), echo);
    const { onSuccess } = await open('create', batch);
    await change(ref(), 'A');
    await click(button());
    await waitFor(() => expect(button().textContent).toBe('Check again'));
    expect(screen.getByRole('alert').textContent).toContain('Press "Check again": if it was not saved, it will be saved now');
    expect(ref().value).toBe('A');

    await click(button());
    await waitFor(() => expect(batch).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(button().disabled).toBe(false));
    await change(ref(), 'B');
    await click(button());
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(new Set(keys).size).toBe(1);
    expect(batch.mock.calls[2][0][0].data).toMatchObject({ ref: 'B' });
  });

  it('a new document already stored by an earlier attempt: offers it, and goes on with its record', async () => {
    const { batch } = batchOf(fails(new SaveAlreadyStoredError([{ id: 'o1', ref: 'A' }])));
    const { onSuccess } = await open('create', batch);
    await change(ref(), 'B');
    await click(button());
    const openSaved = await screen.findByTestId('md-form-open-saved');
    expect(screen.queryByTestId('md-form-submit')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('already saved, without your latest changes');
    await click(openSaved);
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith({ id: 'o1', ref: 'A' }, { openSaved: true }));
    expect(batch).toHaveBeenCalledTimes(1);
  });

  it('an edit already stored by an earlier attempt: reads the document again and saves nothing', async () => {
    const { batch, keys } = batchOf(fails(new SaveAlreadyStoredError([{ id: 'po1' }])), echo);
    const { ds, onSuccess } = await open('edit', batch);
    await change(ref(), 'B');
    await click(button());
    const openSaved = await screen.findByTestId('md-form-open-saved');
    ds.findOne.mockResolvedValue({ id: 'po1', ref: 'PO-1a' });
    await click(openSaved);
    await waitFor(() => expect(ref()?.value).toBe('PO-1a'));
    expect(batch).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();

    // What is saved from there is another save.
    await waitFor(() => expect(button().disabled).toBe(false));
    await change(ref(), 'B');
    await click(button());
    await waitFor(() => expect(batch).toHaveBeenCalledTimes(2));
    expect(keys[1]).not.toBe(keys[0]);
  });

  it.each([
    ['ERR_TRANSACTION_BUSY', 'Others are saving'],
    ['ERR_TRANSACTION_TIME_LIMIT', 'Too large to save in one go, so this was not saved'],
  ])('%s: says it in words, and keeps Save', async (code, words) => {
    const { batch } = batchOf(fails(refused(code)));
    await open('create', batch);
    await change(ref(), 'A');
    const label = button().textContent;
    await click(button());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(words));
    await waitFor(() => expect(button().textContent).toBe(label));
    expect(ref().value).toBe('A');
    expect(screen.getByTestId('save-confirming').textContent).toBe('');
  });

  it.each([
    ['BATCH_TOO_LARGE', 'so this was not saved'],
    ['UNAUTHORIZED', 'UNAUTHORIZED in English'],
  ])('%s after an attempt nobody could confirm: says why, and that the attempt before may be stored', async (code, words) => {
    const { batch, keys } = batchOf(unanswered, fails(refused(code)), echo);
    await open('create', batch);
    await change(ref(), 'A');
    await click(button());
    await waitFor(() => expect(button().textContent).toBe('Check again'));
    await change(ref(), 'B');
    await click(button());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(words));
    expect(screen.getByTestId('save-confirming').textContent).toBe('An earlier attempt may already have been saved.');
    expect(button().textContent).toBe('Check again');
    await click(button());
    await waitFor(() => expect(batch).toHaveBeenCalledTimes(3));
    expect(new Set(keys).size).toBe(1);
  });

  it('says that it is asking from the moment "Check again" is pressed', async () => {
    let answer!: () => void;
    const { batch } = batchOf(unanswered, (ops) => new Promise((resolve) => { answer = () => resolve(echo(ops)); }));
    await open('create', batch);
    await change(ref(), 'A');
    await click(button());
    await waitFor(() => expect(button().textContent).toBe('Check again'));
    await click(button());
    await waitFor(() => expect(screen.getByTestId('save-confirming').textContent).toBe('Confirming whether it was saved'));
    await act(async () => { answer(); });
  });

  it('every change taken back after an attempt nobody could confirm: reads the document again instead of ending as saved', async () => {
    const { batch } = batchOf(unanswered);
    const { ds, onSuccess } = await open('edit', batch);
    await change(ref(), 'B');
    await click(button());
    await waitFor(() => expect(button().textContent).toBe('Check again'));
    await change(ref(), 'PO-1');
    ds.findOne.mockResolvedValue({ id: 'po1', ref: 'B' });
    await click(button());
    await waitFor(() => expect(ref()?.value).toBe('B'));
    expect(batch).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();
    await waitFor(() => expect(button().disabled).toBe(false));
    expect(button().textContent).not.toBe('Check again');
  });

  it('where asking again can no longer tell: points to the list, and Save starts another save', async () => {
    const { batch, keys } = batchOf(fails(new SaveNotConfirmedError(undefined, { canAskAgain: false })), fails(refused('UNAUTHORIZED')), echo);
    const { onSuccess } = await open('create', batch);
    await change(ref(), 'A');
    const label = button().textContent;
    await click(button());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Check the list before you try again'));
    await waitFor(() => expect(button().disabled).toBe(false));
    expect(button().textContent).toBe(label);
    await click(button());
    await waitFor(() => expect(batch).toHaveBeenCalledTimes(2));
    expect(keys[1]).not.toBe(keys[0]);
    // That one was refused: the first may be stored all the same.
    await waitFor(() => expect(screen.getByTestId('save-confirming').textContent).toBe('An earlier attempt may already have been saved.'));
    expect(button().textContent).toBe(label);
    await click(button());
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('save-confirming').textContent).toBe('');
  });
});

describe('closing the overlay over a save that got no answer (#44545)', () => {
  it.each<[string, React.ComponentType<any>]>([['ModalForm', ModalForm], ['DrawerForm', DrawerForm]])('%s asks first, for Cancel too, and says that it may be stored', async (_name, Overlay) => {
    let refuse!: () => void;
    const { batch } = batchOf(unanswered, () => new Promise((_resolve, reject) => { refuse = () => reject(refused('BATCH_TOO_LARGE')); }));
    const onOpenChange = vi.fn();
    const ds: any = {
      getObjectSchema: vi.fn(async (o: string) => (o === 'po'
        ? { name: 'po', fields: { ref: { type: 'text', label: 'Ref' } } }
        : { name: 'po_line', fields: { qty: { type: 'number', label: 'Qty' }, po: { type: 'master_detail', label: 'PO', reference: 'po' } } })),
      find: vi.fn(async () => ({ data: [] })),
      batchTransaction: batch,
    };
    render(
      <Overlay
        schema={{
          objectName: 'po', mode: 'create', open: true, onOpenChange, fields: ['ref'], title: 'New PO', confirmOnDiscard: false,
          subforms: [{ childObject: 'po_line', relationshipField: 'po', columns: [{ name: 'qty', label: 'Qty', type: 'number' }] }],
        }}
        dataSource={ds}
      />,
    );
    const submit = await screen.findByTestId('md-form-submit') as HTMLButtonElement;
    await waitFor(() => expect(submit.disabled).toBe(false));
    await change(await waitFor(() => { const el = document.querySelector('input[name="ref"]') as HTMLInputElement; expect(el).toBeTruthy(); return el; }), 'A');
    await click(submit);
    await waitFor(() => expect(submit.textContent).toBe('Check again'));

    for (const leave of [() => click(screen.getByTestId('md-form-cancel')), () => act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }); })]) {
      await leave();
      const asked = await screen.findByRole('alertdialog');
      expect(asked.textContent).toContain('This may already have been saved. Before you enter it again, check the list.');
      expect(onOpenChange).not.toHaveBeenCalled();
      await click(screen.getByRole('button', { name: 'Keep editing' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    }
    await click(screen.getByTestId('md-form-cancel'));
    await click(await screen.findByRole('button', { name: 'Close anyway' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);

    // Nor does it close while the same save is sent again.
    onOpenChange.mockClear();
    await click(submit);
    await waitFor(() => expect(batch).toHaveBeenCalledTimes(2));
    await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }); });
    await screen.findByRole('alertdialog');
    expect(onOpenChange).not.toHaveBeenCalled();
    await click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    // A refusal does not say what became of the attempt before it.
    await act(async () => { refuse(); });
    await waitFor(() => expect((screen.getByTestId('md-form-cancel') as HTMLButtonElement).disabled).toBe(false));
    await click(screen.getByTestId('md-form-cancel'));
    await screen.findByRole('alertdialog');
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe('LineItemsPanel: the same save (#44545)', () => {
  const amount = () => screen.getAllByLabelText('Amount')[0] as HTMLInputElement;

  it('checks again with the same save, and reads the lines again when they were already stored', async () => {
    const { batch, keys } = batchOf(fails(new SaveNotConfirmedError()), fails(new SaveAlreadyStoredError([{ id: 'l1' }])));
    let stored = 10;
    const ds: any = {
      getObjectSchema: vi.fn().mockResolvedValue(null),
      find: vi.fn(async () => ({ data: [{ id: 'l1', amount: stored }] })),
      batchTransaction: batch,
    };
    render(
      <SchemaRendererProvider dataSource={ds}>
        <LineItemsPanel
          schema={{ childObject: 'po_line', relationshipField: 'po', parentObject: 'po', parentId: 'p1', columns: [{ name: 'amount', label: 'Amount', type: 'number' }] } as any}
        />
      </SchemaRendererProvider>,
    );
    await waitFor(() => expect(amount().value).toBe('10'));
    // The empty line is out of the flow: its row holds it, or the page's frame scrolls past its content.
    expect(screen.getByTestId('save-confirming').parentElement!.className.split(' ')).toContain('relative');
    await change(amount(), '15');
    await click(screen.getByRole('button', { name: 'Save' }));
    const again = await screen.findByRole('button', { name: 'Check again' });
    expect(screen.getByRole('alert').textContent).toContain('will not be saved twice');

    await change(amount(), '16');
    await click(again);
    const openSaved = await screen.findByRole('button', { name: 'Open saved version' });
    expect(keys[1]).toBe(keys[0]);
    stored = 15;
    await click(openSaved);
    await waitFor(() => expect(amount().value).toBe('15'));
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lines of another record are another save, also after one nobody could confirm', async () => {
    const { batch, keys } = batchOf(fails(new SaveNotConfirmedError()), echo);
    const ds: any = {
      getObjectSchema: vi.fn().mockResolvedValue(null),
      find: vi.fn(async (_object: string, query: any) => ({ data: [{ id: `line of ${query.$filter.po}`, amount: query.$filter.po === 'p1' ? 10 : 20 }] })),
      batchTransaction: batch,
    };
    const panel = (parentId: string) => (
      <SchemaRendererProvider dataSource={ds}>
        <LineItemsPanel
          schema={{ childObject: 'po_line', relationshipField: 'po', parentObject: 'po', parentId, columns: [{ name: 'amount', label: 'Amount', type: 'number' }] } as any}
        />
      </SchemaRendererProvider>
    );
    const view = render(panel('p1'));
    await waitFor(() => expect(amount().value).toBe('10'));
    await change(amount(), '15');
    await click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Check again' });

    view.rerender(panel('p2'));
    await waitFor(() => expect(amount().value).toBe('20'));
    await change(amount(), '25');
    await click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(batch).toHaveBeenCalledTimes(2));
    expect(keys[1]).not.toBe(keys[0]);
    expect(batch.mock.calls[1][0]).toMatchObject([{ id: 'line of p2' }]);
  });
});
