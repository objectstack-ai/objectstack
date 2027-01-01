// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { ApprovalDisplay } from './approval-service/approval-display.js';

/** The title field {@link ApprovalDisplay} answers for an object declared as `schema`. */
const titleFieldOf = (schema: unknown) =>
  ApprovalDisplay.prototype.resolveDisplayField.call({ engine: { getSchema: () => schema } } as unknown as ApprovalDisplay, 'deal');

describe('the field that titles the records of an object', () => {
  it('is the declared title field, the deprecated alias after it', () => {
    const fields = { code: {}, ref: {}, name: {} };
    expect(titleFieldOf({ fields, nameField: 'code', displayNameField: 'ref' })).toBe('code');
    expect(titleFieldOf({ fields, displayNameField: 'ref' })).toBe('ref');
  });

  it('is a common name when the declared field is absent, or is the id', () => {
    expect(titleFieldOf({ fields: { subject: {}, title: {} }, nameField: 'gone' })).toBe('title');
    expect(titleFieldOf({ fields: { id: {}, label: {} }, nameField: 'id' })).toBe('label');
  });

  it('is none for an object with no title field, or no schema', () => {
    expect(titleFieldOf({ fields: { amount: {} } })).toBeUndefined();
    expect(titleFieldOf(undefined)).toBeUndefined();
  });
});

it('the free-text search asks the fields a title is picked from, in the same order', () => {
  const candidates = ApprovalDisplay.titleCandidates('code');
  expect(candidates).toEqual(['code', 'name', 'title', 'subject', 'label']);
  expect(ApprovalDisplay.titleCandidates()).toEqual(candidates.slice(1));
  candidates.forEach((field, i) => {
    const record = Object.fromEntries(candidates.slice(i).map((f) => [f, `the ${f}`]));
    expect(ApprovalDisplay.pickTitle(record, 'code')).toBe(`the ${field}`);
  });
});
