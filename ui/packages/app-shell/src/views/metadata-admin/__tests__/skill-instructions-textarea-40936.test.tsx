// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40936 — a metadata-form row that DECLARES a textarea mounts a
 * textarea whatever its current value is.
 *
 * ## The defect
 *
 * The skill form declares `instructions` with `widget: 'textarea'`. The
 * builtin string branch of `FieldControl` chose its control from the VALUE
 * (`format: 'multiline'`, markdown media type, or more than 80 characters) and
 * never read the declared widget, because `textarea` is a passthrough hint with
 * no registered renderer. So a skill with no instructions yet got a one-line
 * `<input>`: the line breaks an author typed were stripped by the input itself
 * and the saved instructions ran together. A skill whose instructions were
 * already long got a `<textarea>` — the same row, two controls.
 *
 * ## What this file pins, all against the real spec form and the schema served
 * for the registered metadata type
 *
 *  - ⭐ the skill form's `instructions`, unset and empty: a `<textarea>`;
 *  - ⭐ multi-line instructions typed into it are written with their line
 *    breaks, and a short multi-line saved value opens in a `<textarea>` that
 *    still shows them;
 *  - every string row a registered form declares as a textarea (`widget:
 *    'textarea'`, or a `type` the form resolves to one) renders a `<textarea>`
 *    when unset — enumerated, never listed, with a floor so the walk cannot
 *    pass by finding nothing;
 *  - CONTROL: a string row that declares no widget keeps the value-driven
 *    control it had — an `<input>` when empty or short, a `<textarea>` when
 *    long — so the fix does not move other forms' undeclared fields.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@object-ui/plugin-detail';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { z } from 'zod';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';

import { SchemaForm } from '../SchemaForm';
import type { FormFieldSpec, FormViewSpec } from '../form-spec';
import '../register-builtins';

afterEach(cleanup);

type Json = Record<string, unknown>;

/** The schema a `/meta/types` row serves for `type`, derived from the registered spec schema. */
function servedSchema(type: string): Json {
  const zodSchema = getMetadataTypeSchema(type);
  expect(zodSchema, `no registered schema for ${type}`).toBeDefined();
  return z.toJSONSchema(zodSchema!, { unrepresentable: 'any' }) as Json;
}

/** The object node of a property: itself, or the object branch of a union. */
function objectNode(node: unknown): Json | undefined {
  if (!node || typeof node !== 'object') return undefined;
  const n = node as Json;
  if (n.properties && typeof n.properties === 'object') return n;
  for (const key of ['anyOf', 'oneOf']) {
    const branches = n[key];
    if (Array.isArray(branches)) {
      const hit = branches.find((b) => b && typeof b === 'object' && (b as Json).properties);
      if (hit) return hit as Json;
    }
  }
  return undefined;
}

/** The `type` values a form row may declare that the form resolves to a textarea. */
const TEXTAREA_TYPES = new Set(['textarea', 'markdown', 'html', 'richtext']);

const declaresTextarea = (f: FormFieldSpec): boolean =>
  f.widget === 'textarea' || (!f.widget && typeof f.type === 'string' && TEXTAREA_TYPES.has(f.type));

interface TextareaRow {
  type: string;
  /** Dotted path of the row, through the composites it sits in. */
  path: string;
  fieldSpec: FormFieldSpec;
  schema: Json;
}

/**
 * Every plain-string row a registered form declares as a textarea, top level
 * and inside `composite` groups. A row whose served schema is a union is left
 * out: which branch it draws depends on the value by design.
 */
function declaredTextareaRows(): TextareaRow[] {
  const rows: TextareaRow[] = [];
  const walk = (type: string, fields: FormFieldSpec[], parent: Json | undefined, prefix: string) => {
    for (const f of fields) {
      const prop = (parent?.properties as Json | undefined)?.[f.field] as Json | undefined;
      const path = prefix ? `${prefix}.${f.field}` : f.field;
      if (f.type === 'composite' && Array.isArray(f.fields)) {
        walk(type, f.fields as FormFieldSpec[], objectNode(prop), path);
        continue;
      }
      if (prop && prop.type === 'string' && declaresTextarea(f)) rows.push({ type, path, fieldSpec: f, schema: prop });
    }
  };
  for (const [type, form] of Object.entries(METADATA_FORM_REGISTRY)) {
    if (!getMetadataTypeSchema(type)) continue;
    const root = objectNode(servedSchema(type));
    for (const section of (form as { sections?: { fields?: FormFieldSpec[] }[] }).sections ?? []) {
      walk(type, section.fields ?? [], root, '');
    }
  }
  return rows;
}

/** The control the form mounted for the top-level field `name`. */
function control(container: HTMLElement, name: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(`[id="mdf-${name}"]`);
  expect(el, `no control with id mdf-${name}`).not.toBeNull();
  return el!;
}

describe('a form row that declares a textarea mounts one whatever its value (objectstack#40936)', () => {
  const form = METADATA_FORM_REGISTRY.skill as unknown as FormViewSpec;
  const schema = servedSchema('skill') as never;
  const STORED = { name: 'nl_probe', label: 'NL probe', tools: ['query_records'] };

  it.each([
    ['unset', STORED],
    ['empty', { ...STORED, instructions: '' }],
  ])('⭐ a skill with %s instructions draws its instructions row as a textarea', (_case, value) => {
    const { container } = render(<SchemaForm schema={schema} form={form} value={value} onChange={vi.fn()} />);
    expect(control(container, 'instructions').tagName).toBe('TEXTAREA');
  });

  it('⭐ multi-line instructions keep their line breaks: written as typed, and drawn again on reopen', () => {
    const onChange = vi.fn();
    const typed = 'Rule one.\nRule two.';
    const { container, unmount } = render(
      <SchemaForm schema={schema} form={form} value={STORED} onChange={onChange} />,
    );
    fireEvent.change(control(container, 'instructions'), { target: { value: typed } });
    expect(onChange).toHaveBeenCalledTimes(1);
    const saved = onChange.mock.calls[0][0] as Json;
    expect(saved.instructions).toBe(typed);
    unmount();

    // Reopened with the saved value — shorter than the old 80-character
    // threshold, so the value alone would still have picked a one-line input.
    const reopened = render(<SchemaForm schema={schema} form={form} value={saved} onChange={vi.fn()} />);
    const el = control(reopened.container, 'instructions');
    expect(el.tagName).toBe('TEXTAREA');
    expect((el as HTMLTextAreaElement).value).toBe(typed);
  });

  it('every string row a registered form declares as a textarea draws one when unset', () => {
    const rows = declaredTextareaRows();
    const paths = rows.map((r) => `${r.type}.${r.path}`);
    // Floor: the row the card names, a second row on its form, and rows on other forms
    // (one declared by `widget`, one by `type`).
    expect(paths).toEqual(expect.arrayContaining([
      'skill.instructions',
      'skill.description',
      'agent.instructions',
      'object.description',
    ]));
    for (const row of rows) {
      const key = row.fieldSpec.field;
      const { container, unmount } = render(
        <SchemaForm
          schema={{ type: 'object', properties: { [key]: row.schema } } as never}
          form={{ type: 'simple', sections: [{ fields: [row.fieldSpec] }] } as unknown as FormViewSpec}
          value={{}}
          onChange={vi.fn()}
        />,
      );
      expect(control(container, key).tagName, `${row.type}.${row.path}`).toBe('TEXTAREA');
      unmount();
    }
  });

  it.each([
    ['empty', undefined, 'INPUT'],
    ['short', 'Acme', 'INPUT'],
    ['long', 'x'.repeat(81), 'TEXTAREA'],
  ])('CONTROL: a string row that declares no widget keeps its value-driven control when %s', (_case, note, tag) => {
    const { container } = render(
      <SchemaForm
        schema={{ type: 'object', properties: { note: { type: 'string' } } } as never}
        form={{ type: 'simple', sections: [{ fields: [{ field: 'note' }] }] } as unknown as FormViewSpec}
        value={note === undefined ? {} : { note }}
        onChange={vi.fn()}
      />,
    );
    expect(control(container, 'note').tagName).toBe(tag);
  });
});

describe('the email template subject row is a single-line input (objectstack#41041)', () => {
  const form = METADATA_FORM_REGISTRY.email_template as unknown as FormViewSpec;
  const schema = servedSchema('email_template') as never;
  const STORED = { name: 'crm.welcome', label: 'Welcome', bodyHtml: '<p>Hi</p>' };

  it('the email template form declares no textarea for its subject', () => {
    const paths = declaredTextareaRows().map((r) => `${r.type}.${r.path}`);
    expect(paths).not.toContain('email_template.subject');
    // The walk still reaches this form: its plain-text body stays a declared textarea.
    expect(paths).toContain('email_template.bodyText');
  });

  it.each([
    ['unset', STORED],
    ['empty', { ...STORED, subject: '' }],
    ['short', { ...STORED, subject: 'Welcome, {{user.name}}' }],
  ])('a template with %s subject draws its subject row as a one-line input', (_case, value) => {
    const { container } = render(<SchemaForm schema={schema} form={form} value={value} onChange={vi.fn()} />);
    const el = control(container, 'subject');
    expect(el.tagName).toBe('INPUT');
    expect(el.getAttribute('type') ?? 'text').toBe('text');
  });
});

/** The `type` values a form row may declare that the form resolves to a single-line text input. */
const SINGLE_LINE_TYPES = new Set(['text', 'email', 'url', 'phone', 'password', 'formula', 'summary', 'autonumber']);

const declaresSingleLine = (f: FormFieldSpec): boolean =>
  f.widget === 'text' || (!f.widget && typeof f.type === 'string' && SINGLE_LINE_TYPES.has(f.type));

describe('a form row that declares a single-line input is never made multi-line by its length (objectstack#41184)', () => {
  const LONG = 'x'.repeat(81);

  /** Render one string row with `fieldSpec` holding `value`, and return its control's tag. */
  function tagFor(fieldSpec: FormFieldSpec, value: unknown, schema: Json = { type: 'string' }): string {
    const key = fieldSpec.field;
    const { container, unmount } = render(
      <SchemaForm
        schema={{ type: 'object', properties: { [key]: schema } } as never}
        form={{ type: 'simple', sections: [{ fields: [fieldSpec] }] } as unknown as FormViewSpec}
        value={value === undefined ? {} : { [key]: value }}
        onChange={vi.fn()}
      />,
    );
    const tag = control(container, key).tagName;
    unmount();
    return tag;
  }

  it.each([
    ['type: text', { field: 'note', type: 'text' }],
    ['widget: text', { field: 'note', widget: 'text' }],
    ['type: url', { field: 'note', type: 'url' }],
  ])('⭐ a row declaring %s draws an 81-character value in a one-line input', (_case, fieldSpec) => {
    expect(tagFor(fieldSpec as FormFieldSpec, LONG)).toBe('INPUT');
  });

  it('⭐ the one-line input holds the whole 81-character value, and an edit writes it as typed', () => {
    const onChange = vi.fn();
    const { container } = render(
      <SchemaForm
        schema={{ type: 'object', properties: { note: { type: 'string' } } } as never}
        form={{ type: 'simple', sections: [{ fields: [{ field: 'note', type: 'text' }] }] } as unknown as FormViewSpec}
        value={{ note: LONG }}
        onChange={onChange}
      />,
    );
    const el = control(container, 'note') as HTMLInputElement;
    expect(el.tagName).toBe('INPUT');
    expect(el.value).toBe(LONG);
    fireEvent.change(el, { target: { value: `${LONG}y` } });
    expect((onChange.mock.calls[0][0] as Json).note).toBe(`${LONG}y`);
  });

  it('a declared single-line row whose stored value already holds a line break keeps a textarea, so an edit cannot drop it', () => {
    expect(tagFor({ field: 'note', type: 'text' } as FormFieldSpec, 'line one\nline two')).toBe('TEXTAREA');
  });

  it('CONTROL: an undeclared row with the same 81-character value still draws a textarea', () => {
    expect(tagFor({ field: 'note' } as FormFieldSpec, LONG)).toBe('TEXTAREA');
  });

  // A row may still draw a picker of its own (an icon row draws the icon picker), so the walk
  // asserts the one thing this card owns: an 81-character value never makes the row a textarea.
  it('no plain-string row a registered form declares single-line draws an 81-character value in a textarea', () => {
    const rows: { path: string; fieldSpec: FormFieldSpec; schema: Json }[] = [];
    const walk = (type: string, fields: FormFieldSpec[], parent: Json | undefined, prefix: string) => {
      for (const f of fields) {
        const prop = (parent?.properties as Json | undefined)?.[f.field] as Json | undefined;
        const path = prefix ? `${prefix}.${f.field}` : `${type}.${f.field}`;
        if (f.type === 'composite' && Array.isArray(f.fields)) {
          walk(type, f.fields as FormFieldSpec[], objectNode(prop), path);
          continue;
        }
        if (prop && prop.type === 'string' && declaresSingleLine(f)) rows.push({ path, fieldSpec: f, schema: prop });
      }
    };
    for (const [type, form] of Object.entries(METADATA_FORM_REGISTRY)) {
      if (!getMetadataTypeSchema(type)) continue;
      const root = objectNode(servedSchema(type));
      for (const section of (form as { sections?: { fields?: FormFieldSpec[] }[] }).sections ?? []) {
        walk(type, section.fields ?? [], root, '');
      }
    }
    // Floor: rows on several forms, so the walk cannot pass by finding nothing.
    expect(rows.map((r) => r.path)).toEqual(expect.arrayContaining([
      'object.label',
      'hook.name',
      'flow.successMessage',
      'app.defaultAgent',
    ]));
    for (const row of rows) {
      expect(tagFor(row.fieldSpec, LONG, row.schema), row.path).not.toBe('TEXTAREA');
    }
  });
});
