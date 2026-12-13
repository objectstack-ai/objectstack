// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { ObjectSchema } from '@objectstack/spec/data';
import { buildObjectSkeleton } from './skeletons';

// A new Studio object's title field is required, as `os generate object`
// declares it: an optional title lets a newcomer's first records save untitled.
describe('Studio object skeleton: the title field is required', () => {
  const skeleton = buildObjectSkeleton('repair_ticket', 'Repair Ticket', 'Name', 'private');

  it('declares `name` as a required text field', () => {
    const fields = skeleton.fields as Record<string, Record<string, unknown>>;
    expect(fields.name).toEqual({ type: 'text', label: 'Name', required: true });
  });

  it('stays a spec-valid object body', () => {
    expect(ObjectSchema.safeParse(skeleton).success).toBe(true);
  });
});
