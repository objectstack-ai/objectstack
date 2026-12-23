/**
 * The `form` renderer's Reset button (objectstack#27247): `showReset` draws it
 * in the action bar, `resetLabel` names it, and pressing it — or any reset
 * button naming the form by `id` from outside it — restores the values the
 * form opened with, without a submit.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
// Module-scope import (not `beforeAll`) — objectui#3010/#3021.
import '../../../renderers';
import '@object-ui/react-runtime'; // the barrel's one lazy import, loaded here rather than inside a case

type Rec = Record<string, unknown>;

function renderForm(schema: Rec, after?: React.ReactNode, domProps: Rec = {}) {
  const Form = ComponentRegistry.get('form')!;
  return render(
    <>
      <Form
        schema={{
          type: 'form',
          fields: [{ name: 'title', label: 'Title', type: 'input' }],
          defaultValues: { title: 'Opening' },
          ...schema,
        }}
        {...domProps}
      />
      {after}
    </>,
  );
}

const titleInput = () => screen.getByLabelText('Title') as HTMLInputElement;

describe('form renderer — showReset (objectstack#27247)', () => {
  afterEach(cleanup);

  it('draws no Reset button unless showReset is set', () => {
    const { container } = renderForm({});
    expect(container.querySelector('button[type="reset"]')).toBeNull();
  });

  it('restores the opening values and submits nothing', async () => {
    const onSubmit = vi.fn();
    renderForm({ showReset: true, resetLabel: 'Start over', onSubmit });
    fireEvent.change(titleInput(), { target: { value: 'Edited' } });
    expect(titleInput().value).toBe('Edited');

    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));

    await waitFor(() => expect(titleInput().value).toBe('Opening'));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('a reset button outside the form reaches it through the form id', async () => {
    // The `id` arrives the way `SchemaRenderer` delivers a node's DOM props —
    // beside `schema` — which is how the drawer and modal forms get theirs.
    renderForm(
      { showActions: false },
      <button type="reset" form="f-27247">Outside</button>,
      { id: 'f-27247' },
    );
    fireEvent.change(titleInput(), { target: { value: 'Edited' } });
    fireEvent.click(screen.getByRole('button', { name: 'Outside' }));
    await waitFor(() => expect(titleInput().value).toBe('Opening'));
  });
});

/** `ui/e2e/form-controls-phone-touch.spec.ts` measures the sizes; jsdom has no layout engine. */
describe('form renderer — the action bar on a phone (objectstack#42965)', () => {
  afterEach(cleanup);

  it('Cancel, Reset and Submit each carry the 44 px phone height', () => {
    renderForm({ showCancel: true, showReset: true, cancelLabel: 'Cancel', resetLabel: 'Reset', submitLabel: 'Update' });
    for (const name of ['Cancel', 'Reset', 'Update']) {
      expect(screen.getByRole('button', { name }).className.split(' ')).toEqual(expect.arrayContaining(['min-h-[44px]', 'sm:min-h-0']));
    }
  });
});
