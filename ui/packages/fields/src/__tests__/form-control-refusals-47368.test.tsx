/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the browser's own check stopped in these controls, said by the form
 * (objectstack#47368): text a number box cannot read, too many decimal places,
 * and a colour that is not a hex code. The form no longer asks the browser, so
 * without these an unreadable number would be saved as an empty one.
 */

import React from 'react';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import '@object-ui/components';

import { withFieldCarrier } from '../withFieldCarrier';
import { NumberField } from '../widgets/NumberField';
import { CurrencyField } from '../widgets/CurrencyField';
import { PercentField } from '../widgets/PercentField';
import { GeolocationField } from '../widgets/GeolocationField';
import { ColorField } from '../widgets/ColorField';
import { ObjectField } from '../widgets/ObjectField';
import { QuietHoursField } from '../widgets/QuietHoursField';

beforeAll(() => {
  const widgets = { number: NumberField, currency: CurrencyField, percent: PercentField, geolocation: GeolocationField, color: ColorField, json: ObjectField, 'quiet-hours': QuietHoursField };
  for (const [type, Widget] of Object.entries(widgets)) {
    ComponentRegistry.register(type, withFieldCarrier(Widget as never), { namespace: 'field', skipFallback: true });
  }
});
beforeEach(() => {
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderForm(
  type: string,
  { stored, meta, onSubmit }: { stored?: unknown; meta?: Record<string, unknown>; onSubmit: (data: Record<string, unknown>) => void },
) {
  const Form = ComponentRegistry.get('form')!;
  const record = stored === undefined ? undefined : { title: 'Deal', v: stored };
  return render(
    <Form
      schema={{
        type: 'form',
        mode: record ? 'edit' : 'create',
        showSubmit: true,
        showCancel: true,
        showReset: true,
        submitLabel: 'Save',
        defaultValues: record ?? { title: 'Deal', v: null },
        ...(record ? { previousValues: record } : {}),
        fields: [
          { name: 'title', label: 'Title', type: 'input', required: true },
          { name: 'v', label: 'Amount', type: `field:${type}`, field: { name: 'v', type, ...meta } },
        ],
        onSubmit,
      }}
    />,
  );
}

const row = () => document.querySelector<HTMLElement>('[data-field="v"]')!;
const boxes = () => [...row().querySelectorAll<HTMLInputElement>('input:not([type="color"])')];
const type = (text: string, at = 0) => fireEvent.change(boxes()[at], { target: { value: text } });
const save = () => fireEvent.click(screen.getByRole('button', { name: /save/i }));
const said = (text: string) => row().textContent!.split(text).length - 1;

describe('text a number box cannot read', () => {
  it.each(['number', 'currency', 'percent'])('%s: one message, the save refused, the stored value not cleared', async (kind) => {
    const onSubmit = vi.fn();
    renderForm(kind, { stored: 5, onSubmit });
    type('5e');
    await waitFor(() => expect(said('is not a number')).toBe(1));
    save();
    await waitFor(() => expect(screen.getByTestId('form-error-count')).toHaveTextContent('Fields to fix: 1'));
    expect(said('is not a number')).toBe(1);
    expect(boxes()[0]).toHaveAttribute('aria-invalid', 'true');
    expect(onSubmit).not.toHaveBeenCalled();

    type('6');
    await waitFor(() => expect(said('is not a number')).toBe(0));
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  });

  it('text corrected key by key takes the message away', async () => {
    renderForm('number', { stored: 5, onSubmit: vi.fn() });
    type('5e');
    save();
    await waitFor(() => expect(screen.getByTestId('form-error-count')).toBeInTheDocument());
    // As a browser runs it: React commits when the event ends, before the
    // form's validation of the same edit goes on.
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const before = env.IS_REACT_ACT_ENVIRONMENT;
    env.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      const box = boxes()[0];
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, '7');
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await waitFor(() => expect(screen.queryByTestId('form-error-count')).toBeNull());
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = before;
    }
    expect(said('is not a number')).toBe(0);
    expect(screen.queryByTestId('form-error-count')).toBeNull();
  });

  it('a reset that puts the stored number back withdraws the refusal', async () => {
    const onSubmit = vi.fn();
    renderForm('number', { stored: 5, onSubmit });
    type('5e');
    await waitFor(() => expect(said('is not a number')).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: /reset/i }));
    await waitFor(() => expect(said('is not a number')).toBe(0));
    expect(boxes()[0].value).toBe('5');
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ v: 5 });
  });

  it('two boxes in one field: one message, focus on the box it is about', async () => {
    const onSubmit = vi.fn();
    renderForm('geolocation', { stored: { latitude: 1, longitude: 2 }, onSubmit });
    type('2e', 1);
    // A browser keeps the unread text in the box; this DOM rewrites it.
    Object.defineProperty(boxes()[1], 'validity', { value: { badInput: true } });
    await waitFor(() => expect(said('is not a number')).toBe(1));
    save();
    await waitFor(() => expect(document.activeElement).toBe(boxes()[1]));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('decimal places', () => {
  it.each([
    ['number', { scale: 2 }, '1.234', 'Decimal places allowed in Amount: 2'],
    ['number', { scale: 0 }, '1.5', 'Amount must be a whole number'],
    ['percent', { scale: 1 }, '12.34', 'Decimal places allowed in Amount: 1'],
  ])('%s %o refuses %s under the field, after the box was left too', async (kind, meta, text, message) => {
    const onSubmit = vi.fn();
    renderForm(kind, { meta, onSubmit });
    type(text);
    fireEvent.blur(boxes()[0]);
    save();
    await waitFor(() => expect(row().textContent).toContain(message));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('a stored value over the limit nobody changed does not hold the save', async () => {
    const onSubmit = vi.fn();
    renderForm('number', { stored: 1.234, meta: { scale: 2 }, onSubmit });
    fireEvent.change(document.querySelector('[data-field="title"] input')!, { target: { value: 'New' } });
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  });

  it('a whole number is taken over a stored one that is not', async () => {
    const onSubmit = vi.fn();
    renderForm('number', { stored: 1.5, meta: { scale: 0 }, onSubmit });
    type('2');
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  });
});

it('a colour that is no hex code is refused under the field', async () => {
  const onSubmit = vi.fn();
  renderForm('color', { stored: '#ff0000', onSubmit });
  type('red');
  save();
  await waitFor(() => expect(row().textContent).toContain('Amount format is invalid'));
  expect(boxes()[0].value).toBe('red');
  expect(onSubmit).not.toHaveBeenCalled();
});

describe('a widget that marks its own control', () => {
  it('JSON that does not parse is not saved, and the stored value is not sent in its place', async () => {
    const onSubmit = vi.fn();
    renderForm('json', { stored: { a: 1 }, onSubmit });
    const text = row().querySelector('textarea')!;
    fireEvent.change(text, { target: { value: '{"a":' } });
    save();
    await waitFor(() => expect(screen.getByTestId('form-error-count')).toHaveTextContent('Fields to fix: 1'));
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(text, { target: { value: '{"a":2}' } });
    await waitFor(() => expect(screen.queryByTestId('form-error-count')).toBeNull());
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ v: { a: 2 } });
  });

  it('quiet hours with one time missing are not saved, and focus goes to the missing one', async () => {
    const onSubmit = vi.fn();
    renderForm('quiet-hours', { onSubmit });
    fireEvent.change(screen.getByTestId('quiet-hours-start'), { target: { value: '22:00' } });
    save();
    await waitFor(() => expect(screen.getByTestId('form-error-count')).toHaveTextContent('Fields to fix: 1'));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('quiet-hours-end')));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

/** objectstack#47742 — the box used to round a typed amount as the person left it, for Save. */
describe('an amount with more decimal places than its currency has', () => {
  const USD = { currency: 'USD' };

  // A browser counts steps from the `value` attribute, which React moves to the
  // typed text on blur, so its own verdict is gone by the time Save is pressed.
  it('is refused on Save, never rounded, and a corrected one is saved', async () => {
    const onSubmit = vi.fn();
    renderForm('currency', { stored: 5, meta: USD, onSubmit });
    type('10.999');
    fireEvent.blur(boxes()[0]);
    save();
    await waitFor(() => expect(said('Decimal places allowed in Amount: 2')).toBe(1));
    expect(boxes()[0]).toHaveValue(10.999);
    expect(onSubmit).not.toHaveBeenCalled();
    type('10.99');
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ v: 10.99 });
  });

  it('is judged by its own currency: no decimals in yen', async () => {
    const onSubmit = vi.fn();
    renderForm('currency', { meta: { currency: 'JPY' }, onSubmit });
    type('10.5');
    fireEvent.blur(boxes()[0]);
    save();
    await waitFor(() => expect(said('Amount must be a whole number')).toBe(1));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each([
    ['a third place in dinars', { currency: 'KWD' }],
    ['any while the record names no currency', { currencyConfig: { currencyMode: 'record', currencyField: 'code' } }],
  ])('takes %s', async (_what, meta) => {
    const onSubmit = vi.fn();
    renderForm('currency', { meta, onSubmit });
    type('1.234');
    fireEvent.blur(boxes()[0]);
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ v: 1.234 });
  });

  it('does not hold up the save of another field when the record stored it so', async () => {
    const onSubmit = vi.fn();
    renderForm('currency', { stored: 10.999, meta: USD, onSubmit });
    fireEvent.focus(boxes()[0]);
    fireEvent.blur(boxes()[0]);
    fireEvent.change(document.querySelector('[data-field="title"] input')!, { target: { value: 'Renamed' } });
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ title: 'Renamed', v: 10.999 });
  });
});
