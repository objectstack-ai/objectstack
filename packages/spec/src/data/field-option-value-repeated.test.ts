// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A field's inline `options` carry each value once, the rule a shared
 * `picklist` has always been held to at registration. The refusal lives on
 * the field's schema door, so every door that parses a field map (an object,
 * an object extension; the metadata save, publish, `os build`,
 * `os validate`) refuses the repeat alike.
 *
 * Value rule, so the refusal is a full `safeParse` failure located at the
 * repeated entry's `value`, and every control is a full `safeParse` success.
 */

import { describe, expect, it } from 'vitest';
import { Field, FieldSchema } from './field.zod';
import { ObjectSchema } from './object.zod';
import { findRepeatedOptionValue } from './option-values-distinct';
import { ObjectStackDefinitionSchema } from '../stack.zod';

type Issue = { code: string; path: PropertyKey[]; message: string };

function repeatIssues(result: { success: boolean; error?: { issues: Issue[] } }): Issue[] {
  if (result.success) return [];
  return (result.error?.issues ?? []).filter((issue) => issue.message.includes('twice'));
}

describe('inline options with a repeated value', () => {
  it('a select whose options repeat a value is refused at the repeated entry', () => {
    const result = FieldSchema.safeParse({
      type: 'select',
      label: 'S',
      options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'a', label: 'A2' }],
    });
    expect(result.success).toBe(false);
    const issues = repeatIssues(result as never);
    expect(issues).toHaveLength(1);
    expect(issues[0].code).toBe('custom');
    expect(issues[0].path).toEqual(['options', 2, 'value']);
    expect(issues[0].message.split(':')[0]).toBe("This field's `options` would carry the value 'a' twice");
  });

  it.each(['radio', 'multiselect', 'checkboxes'] as const)('a %s field takes the same verdict', (type) => {
    const result = FieldSchema.safeParse({
      type,
      label: 'S',
      options: [{ value: 'x', label: 'X' }, { value: 'x', label: 'X again' }],
    });
    expect(repeatIssues(result as never).map((issue) => issue.path)).toEqual([['options', 1, 'value']]);
  });

  it('the card repro (an object with a repeated inline select value) is refused at the object door', () => {
    const result = ObjectSchema.safeParse({
      name: 'repairs_probe_dup',
      label: 'Dup',
      sharingModel: 'private',
      fields: {
        name: { type: 'text', label: 'Name' },
        s: { type: 'select', label: 'S', options: [{ value: 'a', label: 'A' }, { value: 'a', label: 'A2' }] },
      },
    });
    expect(result.success).toBe(false);
    expect((result as never as { error: { issues: Issue[] } }).error.issues).toHaveLength(1);
    expect(repeatIssues(result as never).map((issue) => issue.path)).toEqual([['fields', 's', 'options', 1, 'value']]);
  });

  it('the stack parse `os validate` / `os build` run refuses it too, in an object and in an object extension', () => {
    const repeated = { type: 'select', label: 'S', options: [{ value: 'a', label: 'A' }, { value: 'a', label: 'A2' }] };
    const result = ObjectStackDefinitionSchema.safeParse({
      manifest: { id: 'com.example.probe', name: 'Probe', version: '1.0.0', type: 'app' },
      objects: [{ name: 'probe', label: 'Probe', fields: { s: repeated } }],
      objectExtensions: [{ extend: 'probe', fields: { t: repeated } }],
    });
    expect(result.success).toBe(false);
    expect(repeatIssues(result as never).map((issue) => issue.path.slice(-4))).toEqual([
      ['s', 'options', 1, 'value'],
      ['t', 'options', 1, 'value'],
    ]);
  });

  it('the `Field.select` builder string form refuses two labels that derive one value', () => {
    expect(() => ObjectSchema.parse({
      name: 'probe',
      label: 'Probe',
      fields: { s: Field.select(['In Progress', 'in progress'], { label: 'S' }) },
    })).toThrow(/would carry the value 'in_progress' twice/);
  });

  it('controls: distinct values parse, the same label on two values parses', () => {
    expect(FieldSchema.safeParse({
      type: 'select',
      label: 'S',
      options: [{ value: 'a', label: 'Same' }, { value: 'b', label: 'Same' }],
    }).success).toBe(true);
    expect(FieldSchema.safeParse({
      type: 'select',
      label: 'S',
      options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }],
    }).success).toBe(true);
  });

  it('findRepeatedOptionValue names the first repeat in list order and skips value-less entries', () => {
    expect(findRepeatedOptionValue([{ value: 'a' }, {}, { value: 'b' }, { value: 'b' }, { value: 'a' }]))
      .toEqual({ value: 'b', firstIndex: 2, secondIndex: 3 });
    expect(findRepeatedOptionValue([{ value: 'a' }, null, { value: 'b' }])).toBeUndefined();
  });
});
