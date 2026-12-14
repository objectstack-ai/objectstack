// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { toolForm } from '@objectstack/spec/ai';
// SchemaForm reaches `import('@objectstack/lint')` inside a function body
// (celAuthoring.ts); pay that load during collection, not inside a case's
// clock (check-test-source-alias).
import '@objectstack/lint';
import { SchemaForm, type FormFieldSpec, type FormViewSpec } from './SchemaForm';
import { t } from './i18n';

afterEach(cleanup);

/**
 * objectstack#40564 — the tool form draws `effect` only under a flow binding.
 *
 * `effect` is required on a flow binding and refused on an action binding
 * (ToolSchema's `refineToolRecord`), so the served form's row carries
 * `visibleWhen: "data.binding.type == 'flow'"` (the parse normalises it to a CEL
 * node). These cases pin the REAL row
 * from `@objectstack/spec` (not a copy), rendered without the binding widget:
 * the predicate reads `data.binding` off the draft whether or not that row is
 * drawn.
 *
 * A value left behind by a switch from a flow to an action is not dropped
 * (the retained-row rule, objectui#6499 / objectstack#38121): the row stays
 * drawn, marked as not in effect, and its one-click clear removes the key, so
 * the save never meets a refusal at a key the form no longer draws.
 */

const effectRow = toolForm.sections!.flatMap((s) => s.fields ?? []).find(
  (f) => typeof f === 'object' && f.field === 'effect',
) as FormFieldSpec;

const schema = {
  type: 'object',
  properties: {
    effect: { type: 'string', enum: ['read', 'write'], title: 'Effect' },
  },
};
const form: FormViewSpec = { type: 'simple', sections: [{ label: 'Binding', fields: [effectRow] }] };
const effectLabel = () => screen.queryByText('Effect', { selector: 'label' });

describe('tool form effect row (objectstack#40564)', () => {
  it('the served row is gated on the binding being a flow', () => {
    expect(effectRow.visibleWhen).toMatchObject({ source: "data.binding.type == 'flow'" });
  });

  it('is hidden before a binding is picked (the create form opens on none)', () => {
    render(<SchemaForm schema={schema} form={form} value={{}} onChange={() => {}} />);
    expect(effectLabel()).toBeNull();
  });

  it('is hidden under an action binding', () => {
    render(<SchemaForm schema={schema} form={form} value={{ binding: { type: 'action', name: 'escalate' } }} onChange={() => {}} />);
    expect(effectLabel()).toBeNull();
  });

  it('is drawn under a flow binding', () => {
    render(<SchemaForm schema={schema} form={form} value={{ binding: { type: 'flow', name: 'notify_owner' } }} onChange={() => {}} />);
    expect(effectLabel()).toBeInTheDocument();
    expect(screen.queryByTestId('schema-form-inactive-retained')).toBeNull();
  });

  it('a value left from a flow binding under an action stays drawn as not in effect, and its clear removes the key', () => {
    const onChange = vi.fn();
    render(
      <SchemaForm
        schema={schema}
        form={form}
        value={{ binding: { type: 'action', name: 'escalate' }, effect: 'read' }}
        onChange={onChange}
      />,
    );
    expect(effectLabel()).toBeInTheDocument();
    expect(screen.getByTestId('schema-form-inactive-retained')).toHaveTextContent(t('engine.form.inactiveRetained', 'en-US'));
    fireEvent.click(screen.getByRole('button', { name: t('engine.form.inactiveRetainedClear', 'en-US') }));
    const next = onChange.mock.calls.at(-1)![0] as Record<string, unknown>;
    expect(next).not.toHaveProperty('effect');
    expect(next.binding).toEqual({ type: 'action', name: 'escalate' });
  });
});
