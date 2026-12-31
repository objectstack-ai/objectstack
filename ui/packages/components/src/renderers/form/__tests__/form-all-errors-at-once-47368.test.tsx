/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * One refused submit shows every error the browser can judge, under its field,
 * in one style, with a count beside the button (objectstack#47368).
 */

import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import '../../../renderers';
// Loaded here, outside any test's clock: the page renderer imports it on demand.
import '@object-ui/react-runtime';
import { FormErrorCount, FormErrorCountContext } from '../error-count';

beforeEach(() => {
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Submit = (data: Record<string, unknown>) => Promise<unknown>;

function formNode(fields: unknown[], onSubmit: Submit, extra: Record<string, unknown> = {}) {
  const Form = ComponentRegistry.get('form')!;
  return (
    <Form
      schema={{ type: 'form', mode: 'create', showSubmit: true, showCancel: false, submitLabel: 'Create', fields, onSubmit, ...extra }}
    />
  );
}

const row = (name: string) => document.querySelector<HTMLElement>(`[data-field="${name}"]`)!;
const box = (name: string) => row(name).querySelector<HTMLInputElement>('input')!;
const type = (name: string, text: string) => fireEvent.change(box(name), { target: { value: text } });
const create = () => fireEvent.click(screen.getByRole('button', { name: /create/i }));
const count = () => screen.queryByTestId('form-error-count')?.textContent ?? null;

const refusedByServer = (...fields: Array<{ field: string; message: string }>) =>
  Object.assign(new Error(fields.map((f) => f.message).join('; ')), {
    code: 'VALIDATION_FAILED',
    httpStatus: 400,
    details: { code: 'VALIDATION_FAILED', fields },
  });

const NAME = { name: 'name', label: 'Name', type: 'input', required: true };
const EMAIL = {
  name: 'email', label: 'Email', type: 'input', inputType: 'email',
  validation: { pattern: { value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, messageKey: 'validation.email' } },
};
const PHONE = { name: 'phone', label: 'Phone', type: 'input' };

describe('a refused submit shows every error at once', () => {
  it('an empty required field and a bad email in one submit, focus on the first, counted', async () => {
    const onSubmit = vi.fn();
    render(formNode([PHONE, NAME, EMAIL], onSubmit));
    expect(document.querySelector('form')!.noValidate).toBe(true);
    type('email', 'abc');
    expect(count()).toBeNull();
    create();

    await waitFor(() => expect(row('name').textContent).toContain('Name is required'));
    expect(row('email').textContent).toContain('Please enter a valid email address');
    expect(count()).toBe('Fields to fix: 2');
    await waitFor(() => expect(document.activeElement).toBe(box('name')));
    expect(onSubmit).not.toHaveBeenCalled();

    // Each fixed field leaves the count; the last one takes the line with it.
    type('name', 'Acme');
    await waitFor(() => expect(count()).toBe('Fields to fix: 1'));
    type('email', 'a@b.co');
    await waitFor(() => expect(count()).toBeNull());
    create();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  });

  it('a form of raw children keeps the browser as its judge', () => {
    render(formNode([], vi.fn(), { fields: undefined, children: [{ type: 'text', value: 'x' }] }));
    expect(document.querySelector('form')!.noValidate).toBe(false);
  });

  it.each([
    ['step', { inputType: 'number', step: 5 }, '7', 'Box does not accept 7. The nearest value it accepts is 5.'],
    ['whole number', { inputType: 'number', step: 1 }, '1.5', 'Box must be a whole number'],
    ['decimal places', { inputType: 'number', step: 0.01 }, '1.234', 'Decimal places allowed in Box: 2'],
    ['format', { inputType: 'text', pattern: '#[0-9a-f]{6}' }, 'red', 'Box format is invalid'],
    ['email', { inputType: 'email' }, 'abc', 'Please enter a valid email address'],
    ['web address', { inputType: 'url' }, 'abc', 'Please enter a valid URL'],
    ['unreadable number', { inputType: 'number' }, '1e', 'the text in this box is not a number'],
  ])('what the browser refused in its bubble is written under the field: %s', async (_name, attributes, text, message) => {
    const onSubmit = vi.fn();
    render(formNode([{ name: 'b', label: 'Box', type: 'input', ...attributes }], onSubmit));
    // Only the attributes under test: the DOM control carries them itself.
    for (const key of ['step', 'pattern'] as const) {
      const value = (attributes as Record<string, unknown>)[key];
      if (value !== undefined) box('b').setAttribute(key, String(value));
    }
    type('b', text);
    create();
    await waitFor(() => expect(row('b').textContent).toContain(message));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

it('an object’s own rules are the server’s: they all show on the next submit, in the same style', async () => {
  const onSubmit = vi.fn().mockRejectedValueOnce(refusedByServer(
    { field: 'phone', message: 'Phone must be 11 digits' },
    { field: 'code', message: 'Code must start with a letter' },
  ));
  const style = (name: string) => row(name).querySelector('p')!.className;
  render(formNode([NAME, PHONE, EMAIL, { name: 'code', label: 'Code', type: 'input' }], onSubmit));
  type('phone', '12345');
  type('email', 'abc@');
  type('code', '1');

  create();
  await waitFor(() => expect(row('name').textContent).toContain('Name is required'));
  expect(row('email').textContent).toContain('Please enter a valid email address');
  const clientStyle = style('name');
  // The count says what is shown: nothing here knows of the two rules yet.
  expect(count()).toBe('Fields to fix: 2');
  expect(row('phone').textContent).toBe('Phone');
  expect(onSubmit).not.toHaveBeenCalled();

  type('name', 'Acme');
  type('email', 'abc@example.com');
  create();
  await waitFor(() => expect(row('phone').textContent).toContain('Phone must be 11 digits'));
  expect(row('code').textContent).toContain('Code must start with a letter');
  expect([style('phone'), style('code')]).toEqual([clientStyle, clientStyle]);
  expect(count()).toBe('Fields to fix: 2');
  await waitFor(() => expect(document.activeElement).toBe(box('phone')));
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

describe('the server’s reasons beside the client’s', () => {
  const both = async (onSubmit: Submit) => {
    render(formNode([NAME, PHONE], onSubmit, { defaultValues: { name: 'Acme', phone: '12345' } }));
    create();
    await waitFor(() => expect(row('phone').textContent).toContain('Phone must be 11 digits'));
    type('name', '');
    create();
    await waitFor(() => expect(row('name').textContent).toContain('Name is required'));
  };
  const refusal = () => refusedByServer({ field: 'phone', message: 'Phone must be 11 digits' });

  it('a reason on an unchanged field stays while another field blocks the next submit', async () => {
    const onSubmit = vi.fn().mockRejectedValueOnce(refusal());
    await both(onSubmit);
    expect(row('phone').textContent).toContain('Phone must be 11 digits');
    expect(count()).toBe('Fields to fix: 2');
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('changing the field takes its old reason away for good', async () => {
    const onSubmit = vi.fn().mockRejectedValueOnce(refusal());
    await both(onSubmit);
    type('phone', '13800000000');
    await waitFor(() => expect(row('phone').textContent).not.toContain('11 digits'));
    create();
    await waitFor(() => expect(count()).toBe('Fields to fix: 1'));
    expect(row('phone').textContent).not.toContain('11 digits');
  });

  it('a kept reason never holds the submit once the rest is fixed', async () => {
    const onSubmit = vi.fn().mockRejectedValueOnce(refusal()).mockResolvedValue({});
    await both(onSubmit);
    type('name', 'Acme');
    create();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(count()).toBeNull());
    expect(row('phone').textContent).not.toContain('11 digits');
  });
});

describe('a host that draws the Save bar outside the form', () => {
  it('gets the count, and the form draws no line of its own', async () => {
    function Host({ mounted }: { mounted: boolean }) {
      const [n, setN] = React.useState(0);
      return (
        <>
          <FormErrorCountContext.Provider value={setN}>
            {mounted && formNode([NAME], vi.fn(), { showActions: false, id: 'f' })}
          </FormErrorCountContext.Provider>
          <footer><button type="submit" form="f">Create</button><FormErrorCount count={n} /></footer>
        </>
      );
    }
    const view = render(<Host mounted />);
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(count()).toBe('Fields to fix: 1'));
    expect(screen.getAllByTestId('form-error-count')).toHaveLength(1);
    expect(document.querySelector('footer')!.textContent).toContain('Fields to fix: 1');
    act(() => view.rerender(<Host mounted={false} />));
    expect(count()).toBeNull();
  });
});
