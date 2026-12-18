// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { FieldSchema } from './field.zod';
import { ObjectSchema } from './object.zod';
import { SUGGEST_FROM_TRANSFORMS } from './field-suggest-from';
import { getMetadataTypeSchema } from '../kernel/metadata-type-schemas';
import { defineStack } from '../stack.zod';

// ---------------------------------------------------------------------------
// `suggestFrom: { field, transform }` on the TARGET field (ruling A on #39156,
// record 7382065140): a record create form suggests this field's value from
// another field of the same object through a closed transform, until the
// person edits it. Two doors judge it at parse, and each refusal is pinned
// here by its code, its path and the subject it names:
//
//  - field half (`FieldSchema`): a closed shape — a snake_case source and a
//    transform from the closed enum (`slugify` only); the declaring field is
//    a `text` field written by a person: not `readonly`, not `uiReadonly`,
//    not computed;
//  - sibling half (`ObjectSchema`): the source is a declared field of the
//    same object, and not the field itself.
//
// The adopters' own shape (a Setup object's `name` suggested from its
// `label`) parses clean at every door (the controls).
// ---------------------------------------------------------------------------

const SLUG = { field: 'label', transform: 'slugify' } as const;

type Issue = { code: string; path: PropertyKey[]; message: string };

/** The one issue a refused declaration must carry. */
function refusedOnce(result: { success: boolean; error?: { issues: Issue[] } }): Issue {
  expect(result.success, 'the declaration must NOT parse clean').toBe(false);
  expect(result.error!.issues).toHaveLength(1);
  return result.error!.issues[0]!;
}

/** A Setup-style object: display `label`, machine `name` suggested from it. */
const queue = (nameField: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  name: 'crm_queue',
  label: 'Queue',
  fields: {
    label: { type: 'text', label: 'Display Name', required: true },
    name: { type: 'text', label: 'API Name', required: true, suggestFrom: SLUG, ...nameField },
    description: { type: 'textarea', label: 'Description' },
    ...extra,
  },
});

describe('`suggestFrom` — field half (FieldSchema)', () => {
  it('accepts `{ field, transform: \'slugify\' }` on a written field and keeps it on the parse output (control)', () => {
    const parsed = FieldSchema.safeParse({ type: 'text', label: 'API Name', suggestFrom: SLUG });
    expect(parsed.success).toBe(true);
    expect((parsed as { data: { suggestFrom?: unknown } }).data.suggestFrom).toEqual(SLUG);
  });

  it('the transform vocabulary opens with `slugify` alone', () => {
    expect([...SUGGEST_FROM_TRANSFORMS]).toEqual(['slugify']);
  });

  it('refuses a transform outside the closed set, at `suggestFrom.transform`', () => {
    const issue = refusedOnce(
      FieldSchema.safeParse({ type: 'text', suggestFrom: { field: 'label', transform: 'titlecase' } }) as never,
    );
    expect([issue.code, issue.path]).toEqual(['invalid_value', ['suggestFrom', 'transform']]);
  });

  it('refuses a declaration with no transform, at `suggestFrom.transform`', () => {
    const issue = refusedOnce(FieldSchema.safeParse({ type: 'text', suggestFrom: { field: 'label' } }) as never);
    expect(issue.path).toEqual(['suggestFrom', 'transform']);
  });

  it('refuses a source that is not a field key, at `suggestFrom.field`', () => {
    const issue = refusedOnce(
      FieldSchema.safeParse({ type: 'text', suggestFrom: { field: 'Display Name', transform: 'slugify' } }) as never,
    );
    expect([issue.code, issue.path]).toEqual(['invalid_format', ['suggestFrom', 'field']]);
  });

  it('refuses an unknown key and names the declared one an alias means', () => {
    const issue = refusedOnce(
      FieldSchema.safeParse({ type: 'text', suggestFrom: { ...SLUG, from: 'label' } }) as never,
    );
    expect([issue.code, issue.path]).toEqual(['unrecognized_keys', ['suggestFrom']]);
    expect(issue.message).toContain('`from` → `field`');
  });

  it.each([
    ['formula', { type: 'formula', returnType: 'text', expression: 'record.label' }],
    ['summary', { type: 'summary', summaryOperations: { object: 'crm_item', field: 'amount', function: 'sum' } }],
    ['autonumber', { type: 'autonumber', autonumberFormat: 'Q-{0000}' }],
    ['an `expression`', { type: 'text', expression: 'record.label' }],
    ['`readonly`', { type: 'text', readonly: true }],
  ])('refuses the key on a field a person does not write: %s', (subject, field) => {
    const issue = refusedOnce(FieldSchema.safeParse({ label: 'API Name', ...field, suggestFrom: SLUG }) as never);
    expect([issue.code, issue.path]).toEqual(['custom', ['suggestFrom']]);
    expect(issue.message).toContain(subject.replace(/^an? /, ''));
  });

  // L2 S1 on PR #41877: `uiReadonly: true` leaves the field off the create
  // dialog and out of its payload, so a create-time suggestion is never shown
  // or saved. Its conditional twins (`readonlyWhen`, `uiReadonlyWhen`) are
  // per-record predicates parse cannot judge on a create, and stay accepted.
  it('refuses the key on a `uiReadonly` field: no create dialog offers it', () => {
    const issue = refusedOnce(
      FieldSchema.safeParse({ type: 'text', label: 'API Name', uiReadonly: true, suggestFrom: SLUG }) as never,
    );
    expect([issue.code, issue.path]).toEqual(['custom', ['suggestFrom']]);
    expect(issue.message).toContain('`suggestFrom` is not valid on a `uiReadonly` field');
  });

  it('keeps the conditional read-only predicates (control: `readonlyWhen`, `uiReadonlyWhen`)', () => {
    for (const key of ['readonlyWhen', 'uiReadonlyWhen']) {
      expect(
        FieldSchema.safeParse({ type: 'text', [key]: "record.status != 'draft'", suggestFrom: SLUG }).success,
        key,
      ).toBe(true);
    }
  });

  // L2 S2 on PR #41877: the slug a transform produces is a machine-name
  // string; a control that cannot hold it (a number box, a checkbox, a date
  // picker, a multi-line box) would make each create surface invent its own
  // rule. Opened on `text` only, widened when an object asks.
  it.each(['number', 'boolean', 'date', 'textarea', 'email'])(
    'refuses the key on a target whose type is not `text`: %s',
    (type) => {
      const issue = refusedOnce(FieldSchema.safeParse({ type, label: 'API Name', suggestFrom: SLUG }) as never);
      expect([issue.code, issue.path]).toEqual(['custom', ['suggestFrom']]);
      expect(issue.message).toContain(`\`suggestFrom\` is not valid on a \`${type}\` field`);
      expect(issue.message).toContain('only a `text` field');
    },
  );

  it('a field without the key is untouched by the field half (control: a `readonly` field still parses)', () => {
    expect(FieldSchema.safeParse({ type: 'text', readonly: true }).success).toBe(true);
  });
});

describe('`suggestFrom` — sibling half (ObjectSchema)', () => {
  it('accepts a source that is another declared field of the object (control)', () => {
    expect(ObjectSchema.safeParse(queue()).success).toBe(true);
    expect(ObjectSchema.safeParse(queue({ suggestFrom: { field: 'description', transform: 'slugify' } })).success)
      .toBe(true);
  });

  it('refuses a field that names itself, at `fields.FIELD.suggestFrom.field`', () => {
    const issue = refusedOnce(ObjectSchema.safeParse(queue({ suggestFrom: { field: 'name', transform: 'slugify' } })) as never);
    expect([issue.code, issue.path]).toEqual(['custom', ['fields', 'name', 'suggestFrom', 'field']]);
    expect(issue.message).toContain("`suggestFrom.field: 'name'`");
    expect(issue.message).toContain('field itself');
  });

  it('refuses a source the object does not declare, at `fields.FIELD.suggestFrom.field`', () => {
    const issue = refusedOnce(ObjectSchema.safeParse(queue({ suggestFrom: { field: 'title', transform: 'slugify' } })) as never);
    expect([issue.code, issue.path]).toEqual(['custom', ['fields', 'name', 'suggestFrom', 'field']]);
    expect(issue.message).toContain('declares no field `title`');
  });

  it('carries the field half into the object, located under the field', () => {
    const issue = refusedOnce(ObjectSchema.safeParse(queue({ readonly: true })) as never);
    expect([issue.code, issue.path]).toEqual(['custom', ['fields', 'name', 'suggestFrom']]);
  });

  it('the registered `object` type schema (the save door) refuses the same way', () => {
    const schema = getMetadataTypeSchema('object')!;
    expect(schema.safeParse(queue()).success).toBe(true);
    const issue = refusedOnce(schema.safeParse(queue({ suggestFrom: { field: 'title', transform: 'slugify' } })) as never);
    expect([issue.code, issue.path]).toEqual(['custom', ['fields', 'name', 'suggestFrom', 'field']]);
  });
});

describe('`suggestFrom` — defineStack', () => {
  const manifest = { id: 'com.example.suggestfrom', name: 'suggest-from-test', version: '1.0.0', type: 'app' as const };
  const build = (stack: unknown) => defineStack(stack as Parameters<typeof defineStack>[0]);

  it('builds a stack whose object declares it (control)', () => {
    expect(() => build({ manifest, objects: [queue()] })).not.toThrow();
  });

  it('refuses a stack whose object names an undeclared source, with the schema envelope', () => {
    let refusal: { code?: string; status?: number; message?: string } | undefined;
    try {
      build({ manifest, objects: [queue({ suggestFrom: { field: 'title', transform: 'slugify' } })] });
    } catch (error) {
      refusal = error as typeof refusal;
    }
    expect(refusal, 'expected defineStack to REFUSE this stack, and it accepted it').toBeDefined();
    expect([refusal!.code, refusal!.status]).toEqual(['STACK_SCHEMA_INVALID', 422]);
    expect(refusal!.message).toContain("`suggestFrom.field: 'title'`");
  });
});
