// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** `clone` on a field: whether a copy of a record takes the value (#48461). */

import { describe, expect, it } from 'vitest';
import { FieldSchema } from './field.zod';
import { ObjectSchema } from './object.zod';

describe('Field.clone', () => {
  it('parses off and on, and stays absent when not authored', () => {
    for (const clone of [false, true]) {
      const parsed = FieldSchema.safeParse({ name: 'asked_at', type: 'datetime', clone });
      expect(parsed.success && parsed.data.clone).toBe(clone);
    }
    const untouched = FieldSchema.safeParse({ name: 'asked_at', type: 'datetime' });
    expect(untouched.success && !('clone' in untouched.data)).toBe(true);
  });

  it('is accepted beside `required`, with or without a default: a copy is asked for the value again', () => {
    for (const rest of [{}, { defaultValue: 'mail' }]) {
      const parsed = FieldSchema.safeParse({ name: 'source', type: 'text', required: true, clone: false, ...rest });
      expect(parsed.success).toBe(true);
    }
  });

  it('refuses a value that is not a boolean', () => {
    const parsed = FieldSchema.safeParse({ name: 'asked_at', type: 'datetime', clone: 'never' });
    expect(parsed.success ? [] : parsed.error.issues.map((i) => [i.code, i.path])).toEqual([['invalid_type', ['clone']]]);
  });

  it('survives on an object field', () => {
    const object = ObjectSchema.create({
      name: 'ticket', label: 'Ticket', fields: { asked_at: { type: 'datetime', label: 'Asked At', clone: false } },
    } as never);
    expect((object.fields as Record<string, { clone?: boolean }>).asked_at.clone).toBe(false);
  });
});
