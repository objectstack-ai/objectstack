// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41184 — the email template subject stays a one-line input at
 * any length.
 *
 * ## The defect
 *
 * The builtin string branch of `FieldControl` turns a row that declares no
 * widget into a `<textarea>` once its value is longer than 80 characters. The
 * renderer honours a declared single-line row since the renderer half of this
 * card, but the `email_template` form's `subject` row declared nothing, so an
 * 81-character subject still opened a multi-line box that accepts line breaks
 * mail clients do not show as written.
 *
 * ## What this file pins, against the real spec form and the schema served
 * for the registered `email_template` type
 *
 *  - ⭐ an 81-character subject draws in an `<input>` that holds the whole value;
 *  - CONTROL: the same form with the subject row's declaration taken away
 *    still draws that value in a `<textarea>`, so the input above comes from
 *    the form's declaration and not from a renderer that no longer reads length.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@object-ui/plugin-detail';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { z } from 'zod';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';

import { SchemaForm } from '../SchemaForm';
import type { FormFieldSpec, FormViewSpec } from '../form-spec';
import '../register-builtins';

afterEach(cleanup);

type Json = Record<string, unknown>;

/** The schema a `/meta/types` row serves for `email_template`, derived from the registered spec schema. */
function servedSchema(): Json {
  const zodSchema = getMetadataTypeSchema('email_template');
  expect(zodSchema, 'no registered schema for email_template').toBeDefined();
  return z.toJSONSchema(zodSchema!, { unrepresentable: 'any' }) as Json;
}

/** The control the form mounted for the top-level field `name`. */
function control(container: HTMLElement, name: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(`[id="mdf-${name}"]`);
  expect(el, `no control with id mdf-${name}`).not.toBeNull();
  return el!;
}

/** The real form with the subject row reduced to its field name: what a row that declares nothing looks like. */
function withUndeclaredSubject(form: FormViewSpec): FormViewSpec {
  const copy = structuredClone(form) as unknown as { sections: { fields: (FormFieldSpec | string)[] }[] };
  let found = 0;
  for (const section of copy.sections) {
    section.fields = section.fields.map((f) => {
      if (typeof f === 'object' && f.field === 'subject') {
        found += 1;
        return { field: 'subject', required: f.required } as FormFieldSpec;
      }
      return f;
    });
  }
  expect(found, 'the email_template form has one subject row').toBe(1);
  return copy as unknown as FormViewSpec;
}

describe('the email template subject is a one-line input at any length (objectstack#41184)', () => {
  const form = METADATA_FORM_REGISTRY.email_template as unknown as FormViewSpec;
  const schema = servedSchema() as never;
  const LONG = 'x'.repeat(81);
  const STORED = { name: 'crm.welcome', label: 'Welcome', bodyHtml: '<p>Hi</p>', subject: LONG };

  it('⭐ an 81-character subject draws in a one-line input that holds the whole value', () => {
    const { container } = render(<SchemaForm schema={schema} form={form} value={STORED} onChange={vi.fn()} />);
    const el = control(container, 'subject') as HTMLInputElement;
    expect(el.tagName).toBe('INPUT');
    expect(el.value).toBe(LONG);
  });

  it('CONTROL: with the subject row declaring nothing, the same 81-character subject draws in a textarea', () => {
    const { container } = render(
      <SchemaForm schema={schema} form={withUndeclaredSubject(form)} value={STORED} onChange={vi.fn()} />,
    );
    expect(control(container, 'subject').tagName).toBe('TEXTAREA');
  });
});
