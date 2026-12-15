// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { ObjectFieldGroupSchema, ObjectSchema } from './object.zod';
import { ObjectMasterDetailFormPropsSchema } from '../ui/component.zod';

/**
 * `fieldGroups[].initialRows` (#41374) — how many blank lines the related list
 * a group places starts with on the parent's create form. A whole number of at
 * least 1, no default, and only on a group with `relatedList`. The
 * `object-master-detail-form` details entry carries the same key, which the
 * console fills from the placing group.
 */
describe('ObjectFieldGroupSchema.initialRows', () => {
  const placing = { key: 'lines', label: 'Lines', relatedList: 'order_line' };

  it('accepts a whole number of at least 1 on a group that places a related list, and keeps it', () => {
    expect(ObjectFieldGroupSchema.parse({ ...placing, initialRows: 1 }).initialRows).toBe(1);
    expect(ObjectFieldGroupSchema.parse({ ...placing, initialRows: 3 }).initialRows).toBe(3);
  });

  it('adds no default: an absent count stays absent', () => {
    expect('initialRows' in ObjectFieldGroupSchema.parse(placing)).toBe(false);
  });

  it.each([0, -1, 1.5])('refuses %s, at initialRows', (initialRows) => {
    const res = ObjectFieldGroupSchema.safeParse({ ...placing, initialRows });
    expect(res.success).toBe(false);
    expect(res.error!.issues.map((i) => i.path)).toEqual([['initialRows']]);
  });

  it("refuses the string spelling '1'", () => {
    const res = ObjectFieldGroupSchema.safeParse({ ...placing, initialRows: '1' });
    expect(res.success).toBe(false);
    expect(res.error!.issues[0]!.code).toBe('invalid_type');
    expect(res.error!.issues[0]!.path).toEqual(['initialRows']);
  });

  it('refuses initialRows on a group of fields, at initialRows', () => {
    const res = ObjectFieldGroupSchema.safeParse({ key: 'basic', label: 'Basic', initialRows: 1 });
    expect(res.success).toBe(false);
    const issue = res.error!.issues[0]!;
    expect(issue.code).toBe('custom');
    expect(issue.path).toEqual(['initialRows']);
    // The same group without the count parses: the refusal is about the pair.
    expect(ObjectFieldGroupSchema.safeParse({ key: 'basic', label: 'Basic' }).success).toBe(true);
  });

  it('locates the refusal under the object, at fieldGroups[i].initialRows', () => {
    const res = ObjectSchema.safeParse({
      name: 'sales_order',
      fields: { customer: { type: 'text', label: 'Customer' } },
      fieldGroups: [
        { key: 'basic', label: 'Basic', fields: ['customer'], initialRows: 1 },
        { key: 'lines', label: 'Lines', relatedList: 'sales_order_line', initialRows: 1 },
      ],
    });
    expect(res.success).toBe(false);
    const paths = res.error!.issues.map((i) => i.path.join('.'));
    expect(paths).toContain('fieldGroups.0.initialRows');
    expect(paths).not.toContain('fieldGroups.1.initialRows');
  });
});

describe('object-master-detail-form details[].initialRows', () => {
  const props = (initialRows: unknown) => ({ objectName: 'sales_order', details: [{ childObject: 'sales_order_line', initialRows }] });

  it('accepts a whole number of at least 1 and keeps it', () => {
    const out = ObjectMasterDetailFormPropsSchema.parse(props(2));
    expect(out.details![0]!.initialRows).toBe(2);
  });

  it.each([0, 1.5, '1'])('refuses %s, at details.0.initialRows', (initialRows) => {
    const res = ObjectMasterDetailFormPropsSchema.safeParse(props(initialRows));
    expect(res.success).toBe(false);
    expect(res.error!.issues.map((i) => i.path.join('.'))).toEqual(['details.0.initialRows']);
  });
});
