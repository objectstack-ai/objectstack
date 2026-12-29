/**
 * `Create new "ACME"` opens the create form with ACME as the name
 * (objectstack#46632). It used to open empty, so the person typed it again.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ActionProvider } from '@object-ui/react';
import { LookupField } from './LookupField';

afterEach(() => { cleanup(); localStorage.clear(); });

/** The values the create form opens with after `Create new "ACME"`. */
async function openedWith(nameField: Record<string, unknown>, field: Record<string, unknown> = {}, schema: Record<string, unknown> = { nameField: 'title' }) {
  const ds = {
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(),
    getObjectSchema: vi.fn(async () => ({ name: 'account', ...schema, fields: { title: nameField, region: { type: 'text' } } })),
  };
  const onModal = vi.fn(async () => ({ success: false }));
  render(
    <ActionProvider onModal={onModal as any}>
      <LookupField field={{ name: 'account', label: 'Account', reference: 'account', ...field } as any}
        value={undefined} onChange={vi.fn()} readonly={false} dataSource={ds as any} {...({ dependentValues: { region: 'EMEA' } } as any)} />
    </ActionProvider>,
  );
  await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalled());
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Select/i })); });
  await act(async () => { fireEvent.change(await screen.findByRole('combobox'), { target: { value: ' ACME ' } }); });
  await act(async () => { fireEvent.click(await screen.findByText(/^Create new "\s*ACME\s*"$/)); });
  await waitFor(() => expect(onModal).toHaveBeenCalled());
  return (onModal.mock.calls[0] as any[])[0].initialValues;
}

describe('LookupField — Create new "NAME" (objectstack#46632)', () => {
  it('opens the form with the typed text as the name', async () => {
    expect(await openedWith({ type: 'text' })).toEqual({ title: 'ACME' });
  });

  it('beside the values the picker filters by', async () => {
    expect(await openedWith({ type: 'text' }, { dependsOn: ['region'] })).toEqual({ title: 'ACME', region: 'EMEA' });
  });

  it('not where a template of several fields makes the name', async () => {
    expect(await openedWith({ type: 'text' }, {}, { titleFormat: '{region} {title}' })).toBeUndefined();
  });

  it.each([
    ['a number the system gives', { type: 'autonumber' }],
    ['a formula', { type: 'formula' }],
    ['a text nobody may type', { type: 'text', readonly: true }],
    ['hidden', { type: 'text', hidden: true }],
    ['left out of the create form', { type: 'text', showOnCreate: false }],
    ['shown on a condition', { type: 'text', visibleWhen: "record.region == 'EMEA'" }],
  ])('not where the name is %s', async (_case, nameField) => {
    expect(await openedWith(nameField)).toBeUndefined();
  });
});
