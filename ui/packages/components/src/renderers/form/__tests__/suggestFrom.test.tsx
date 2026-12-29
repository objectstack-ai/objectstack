/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `suggestFrom` honoured by the form renderer (objectstack#39156, renderer
 * fork ruled B, record 7878869573): a field's declared suggestion is written
 * into a CREATE form from its source field until the person edits it, as an
 * edit of the record; never on an edit form. The layouts that draw this
 * renderer (page, dialog, drawer; simple, tabbed, wizard) are pinned end to
 * end in `@object-ui/plugin-form`'s `suggestFrom.layouts.test.tsx`.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { loadHanRomanizer } from '@object-ui/react';
// Registers the renderers at module scope, NOT inside a `beforeAll`
// (object-ui/no-dynamic-import-in-test-hook).
import '../../../renderers';
// The renderers reach a dynamic `@object-ui/react-runtime` import; its first
// load is paid here, during collection, not inside a case's clock
// (`check:test-source-alias`).
import '@object-ui/react-runtime';
import { suggestFromPlans, suggestionFor } from '../suggestFrom';

const SUGGEST = { field: 'label', transform: 'slugify' } as const;

const FIELDS = [
  { name: 'label', label: 'Label', type: 'input', field: { name: 'label', type: 'text' } },
  { name: 'name', label: 'API name', type: 'input', field: { name: 'name', type: 'text', suggestFrom: SUGGEST } },
];

function formElement(opts: {
  fields?: unknown[];
  defaults?: Record<string, unknown>;
  previous?: Record<string, unknown>;
  onSubmit?: (data: Record<string, unknown>) => void;
  onDirtyChange?: (dirty: boolean) => void;
} = {}) {
  const Form = ComponentRegistry.get('form')!;
  return (
    <Form
      schema={{
        type: 'form',
        fields: opts.fields ?? FIELDS,
        defaultValues: opts.defaults ?? {},
        ...(opts.previous ? { previousValues: opts.previous } : {}),
        showSubmit: false,
        showCancel: false,
        onSubmit: opts.onSubmit,
        onDirtyChange: opts.onDirtyChange,
      }}
    />
  );
}

const input = (c: HTMLElement, name: string) =>
  c.querySelector(`input[name="${name}"]`) as HTMLInputElement;
const type = (c: HTMLElement, name: string, value: string) =>
  fireEvent.change(input(c, name), { target: { value } });

describe('form renderer — suggestFrom on a create form (objectstack#39156)', () => {
  it('suggests the target from the source as the person types, and submits it', async () => {
    const onSubmit = vi.fn();
    const onDirtyChange = vi.fn();
    const { container } = render(formElement({ onSubmit, onDirtyChange }));

    type(container, 'label', 'After Sales');
    expect(input(container, 'name').value).toBe('after_sales');
    type(container, 'label', 'After Sales Team');
    expect(input(container, 'name').value).toBe('after_sales_team');
    // An edit of the record: the form is dirty.
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).toEqual(
      expect.objectContaining({ label: 'After Sales Team', name: 'after_sales_team' }),
    );
  });

  it("stops at the person's first edit of the target", () => {
    const { container } = render(formElement());
    type(container, 'label', 'After Sales');
    expect(input(container, 'name').value).toBe('after_sales');

    type(container, 'name', 'support');
    type(container, 'label', 'Field Service');
    expect(input(container, 'name').value).toBe('support');
  });

  it('a target the person cleared stays cleared (clearing is an edit)', () => {
    const { container } = render(formElement());
    type(container, 'label', 'After Sales');
    type(container, 'name', '');
    type(container, 'label', 'Field Service');
    expect(input(container, 'name').value).toBe('');
  });

  it('never runs on an edit form (CONTROL)', () => {
    const stored = { id: 'q1', label: 'After Sales', name: 'after_sales' };
    const { container } = render(formElement({ defaults: stored, previous: stored }));
    type(container, 'label', 'Field Service');
    expect(input(container, 'name').value).toBe('after_sales');
  });

  it('keeps a target value the form opened with', () => {
    const { container } = render(formElement({ defaults: { name: 'custom_name' } }));
    type(container, 'label', 'After Sales');
    expect(input(container, 'name').value).toBe('custom_name');
  });

  it('a field that declares nothing is never written (CONTROL)', () => {
    const fields = [FIELDS[0], { ...FIELDS[1], field: { name: 'name', type: 'text' } }];
    const { container } = render(formElement({ fields }));
    type(container, 'label', 'After Sales');
    expect(input(container, 'name').value).toBe('');
  });

  it('suggests a Chinese source through its pinyin once the dictionary lands', async () => {
    const { container } = render(formElement());
    type(container, 'label', '维修中心');
    await loadHanRomanizer();
    await waitFor(() => expect(input(container, 'name').value).toBe('weixiu_zhongxin'));
  });
});

describe('form renderer — suggestFrom across a defaultValues reset (the wizard step boundary)', () => {
  const labelOnly = [FIELDS[0]];
  const nameOnly = [FIELDS[1]];

  it('a target drawn on a later step is suggested from the source answered earlier', () => {
    const { container, rerender } = render(formElement({ fields: labelOnly }));
    type(container, 'label', 'After Sales');
    // Next: the wizard feeds back its answers so far and draws the next step.
    rerender(formElement({ fields: nameOnly, defaults: { label: 'After Sales' } }));
    expect(input(container, 'name').value).toBe('after_sales');
  });

  it('a suggestion still follows after a boundary, and an edit made before one still holds', () => {
    const { container, rerender } = render(formElement());
    type(container, 'label', 'After Sales');
    // Next, then Back: the same form, reset to the answers so far.
    rerender(formElement({ fields: labelOnly, defaults: { label: 'After Sales', name: 'after_sales' } }));
    rerender(formElement({ defaults: { label: 'After Sales', name: 'after_sales' } }));
    type(container, 'label', 'Field Service');
    expect(input(container, 'name').value).toBe('field_service');

    type(container, 'name', '');
    rerender(formElement({ fields: labelOnly, defaults: { label: 'Field Service', name: '' } }));
    rerender(formElement({ defaults: { label: 'Field Service', name: '' } }));
    type(container, 'label', 'Billing');
    expect(input(container, 'name').value).toBe('');
  });
});

describe('suggestFromPlans / suggestionFor', () => {
  const target = (extra: Record<string, unknown>, carrier: Record<string, unknown> = { suggestFrom: SUGGEST }) =>
    ({ name: 'name', type: 'input', field: { name: 'name', ...carrier }, ...extra }) as never;

  it('plans a drawn, writable field declaring the slugify transform', () => {
    expect(suggestFromPlans([target({})])).toEqual([{ target: 'name', source: 'label' }]);
  });

  it('plans nothing for a hidden, read-only or disabled target, itself as source, or an unknown transform', () => {
    expect(suggestFromPlans([target({ hidden: true })])).toEqual([]);
    expect(suggestFromPlans([target({ readonly: true })])).toEqual([]);
    expect(suggestFromPlans([target({ disabled: true })])).toEqual([]);
    expect(suggestFromPlans([target({}, { suggestFrom: { field: 'name', transform: 'slugify' } })])).toEqual([]);
    expect(suggestFromPlans([target({}, { suggestFrom: { field: 'label', transform: 'titlecase' } })])).toEqual([]);
  });

  it('the suggestion is the slug, and nothing for a non-string source', () => {
    expect(suggestionFor('Sales Order')).toBe('sales_order');
    expect(suggestionFor('2024 plan')).toBe('n_2024_plan');
    expect(suggestionFor(undefined)).toBe('');
    expect(suggestionFor(42)).toBe('');
  });
});
