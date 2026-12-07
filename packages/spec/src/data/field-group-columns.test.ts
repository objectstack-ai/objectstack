// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { ObjectFieldGroupSchema, ObjectSchema } from './object.zod';
import { deriveFieldGroupLayout } from './field-group-layout';

/**
 * `fieldGroups[].columns` (#39711) — how many columns a group lays its fields
 * out in on the record page: 1 or 2, no default. These pins hold the accepted
 * set, the refusals (a value outside it, a string spelling, and the key on a
 * group that places a related list), the absent case staying absent after
 * the parse, and the derivation carrying a declared value to the renderers.
 */
describe('ObjectFieldGroupSchema.columns', () => {
  it('accepts 1 and 2, and keeps the value through the parse', () => {
    expect(ObjectFieldGroupSchema.parse({ key: 'specs', label: 'Specs', columns: 2 }).columns).toBe(2);
    expect(ObjectFieldGroupSchema.parse({ key: 'notes', label: 'Notes', columns: 1 }).columns).toBe(1);
  });

  it('adds no default: an absent count stays absent', () => {
    const out = ObjectFieldGroupSchema.parse({ key: 'specs', label: 'Specs' });
    expect('columns' in out).toBe(false);
  });

  it.each([0, 3, 4, 1.5])('refuses %s, at columns', (columns) => {
    const res = ObjectFieldGroupSchema.safeParse({ key: 'specs', label: 'Specs', columns });
    expect(res.success).toBe(false);
    expect(res.error!.issues.map((i) => i.path)).toEqual([['columns']]);
  });

  it("refuses the string spelling '2'", () => {
    const res = ObjectFieldGroupSchema.safeParse({ key: 'specs', label: 'Specs', columns: '2' });
    expect(res.success).toBe(false);
    expect(res.error!.issues[0]!.code).toBe('invalid_type');
    expect(res.error!.issues[0]!.path).toEqual(['columns']);
  });

  it('refuses columns on a group that places a related list, at columns', () => {
    const res = ObjectFieldGroupSchema.safeParse({ key: 'lines', label: 'Lines', relatedList: 'order_line', columns: 2 });
    expect(res.success).toBe(false);
    const issue = res.error!.issues[0]!;
    expect(issue.code).toBe('custom');
    expect(issue.path).toEqual(['columns']);
    // The same group without the count parses: the refusal is about the pair.
    expect(ObjectFieldGroupSchema.safeParse({ key: 'lines', label: 'Lines', relatedList: 'order_line' }).success).toBe(true);
  });

  it('locates the related-list refusal under the object, at fieldGroups[i].columns', () => {
    const res = ObjectSchema.safeParse({
      name: 'repair_order',
      fields: { model: { type: 'text', label: 'Model' } },
      fieldGroups: [
        { key: 'basic', label: 'Basic', fields: ['model'], columns: 2 },
        { key: 'lines', label: 'Lines', relatedList: 'repair_line', columns: 1 },
      ],
    });
    expect(res.success).toBe(false);
    const paths = res.error!.issues.map((i) => i.path.join('.'));
    expect(paths).toContain('fieldGroups.1.columns');
    expect(paths).not.toContain('fieldGroups.0.columns');
  });
});

describe('deriveFieldGroupLayout — columns', () => {
  const def = {
    name: 'repair_order',
    fieldGroups: [
      { key: 'device', label: 'Device', columns: 2, fields: ['model', 'urgency'] },
      { key: 'fault', label: 'Fault', columns: 1, fields: ['symptom'] },
      { key: 'other', label: 'Other', fields: ['status'] },
    ],
    fields: {
      model: { type: 'text' },
      urgency: { type: 'select' },
      symptom: { type: 'textarea' },
      status: { type: 'select' },
      note: { type: 'text' },
    },
  };

  it('carries a declared count, and none for a group that declared none or the ungrouped bucket', () => {
    const sections = deriveFieldGroupLayout(def)!;
    expect(sections.map((s) => [s.key, s.columns])).toEqual([
      ['device', 2],
      ['fault', 1],
      ['other', undefined],
      [undefined, undefined],
    ]);
    expect('columns' in sections[2]!).toBe(false);
    expect('columns' in sections[3]!).toBe(false);
  });

  it('drops a value the parse would refuse, on un-parsed metadata', () => {
    const sections = deriveFieldGroupLayout({
      ...def,
      fieldGroups: [{ key: 'device', label: 'Device', columns: 3, fields: ['model'] }],
    })!;
    expect('columns' in sections[0]!).toBe(false);
  });
});
