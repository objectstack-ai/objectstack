/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * objectstack#37802 — `FormSchema.fieldTabs` and the object-level
 * `ObjectSchema.fieldTabs` (`@objectstack/spec`, ADR-0085's Note of
 * 2026-11-27) share a key name and differ in shape: a form tab claims field
 * names in `fields`, a record-page field tab names field groups in `groups`.
 * An entry written in the other shape here is refused with a message that
 * names the object-level key (the spec's refusal names this one).
 */

import { describe, expect, it } from 'vitest';
import { FormSchema } from '../zod/form.zod';

const form = (fieldTabs: unknown) => ({
  type: 'form',
  fields: [{ name: 'body', label: 'Body', type: 'textarea' }],
  fieldTabs,
});

describe('FormSchema.fieldTabs — the object-level shape is refused by name', () => {
  it('still parses a form tab that lists fields', () => {
    expect(FormSchema.safeParse(form([{ key: 'content', fields: ['body'] }])).success).toBe(true);
  });

  it('refuses an entry that names groups instead of fields, naming ObjectSchema.fieldTabs', () => {
    const result = FormSchema.safeParse(form([{ key: 'content', groups: ['content'] }]));
    expect(result.success).toBe(false);
    if (!result.success) {
      // The missing `fields` is the one issue, and it names the object-level
      // key. (A `groups` list beside `fields` passes through the loose entry,
      // as it did before: refusing it would narrow this published parse.)
      expect(result.error.issues).toHaveLength(1);
      expect(result.error.issues[0].path).toEqual(['fieldTabs', 0, 'fields']);
      expect(result.error.issues[0].message).toContain('ObjectSchema.fieldTabs');
    }
  });
});
