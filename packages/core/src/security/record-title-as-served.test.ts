// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import {
  recordTitleAsServed,
  recordTitleCandidates,
  recordTitleFieldOf,
  type RecordFieldAnswer,
} from './record-title-as-served.js';

const WHOLE: RecordFieldAnswer = { kind: 'unnarrowed' };
const only = (...fields: string[]): RecordFieldAnswer => ({ kind: 'narrowed', fields });

describe('recordTitleFieldOf', () => {
  it('answers the declared title field, the deprecated alias after it', () => {
    const fields = { code: {}, ref: {}, name: {} };
    expect(recordTitleFieldOf({ fields, nameField: 'code', displayNameField: 'ref' })).toBe('code');
    expect(recordTitleFieldOf({ fields, displayNameField: 'ref' })).toBe('ref');
  });

  it('falls back to the common names when the declared field is absent, or is the id', () => {
    expect(recordTitleFieldOf({ fields: { subject: {}, title: {} }, nameField: 'gone' })).toBe('title');
    expect(recordTitleFieldOf({ fields: { id: {}, label: {} }, nameField: 'id' })).toBe('label');
  });

  it('answers nothing for an object with no title field, or no schema', () => {
    expect(recordTitleFieldOf({ fields: { amount: {} } })).toBeUndefined();
    expect(recordTitleFieldOf(undefined)).toBeUndefined();
  });
});

describe('recordTitleAsServed', () => {
  const record = { id: 'r1', code: 'C-1', name: 'Acme', amount: 5 };

  it('names the record by its title field when the reader is served it', () => {
    expect(recordTitleAsServed(record, 'code', WHOLE)).toBe('C-1');
    expect(recordTitleAsServed(record, 'code', only('code'))).toBe('C-1');
  });

  it('never names it by a field the reader is not served: the next candidate, else no title', () => {
    expect(recordTitleAsServed(record, 'code', only('id', 'name'))).toBe('Acme');
    expect(recordTitleAsServed(record, 'code', only('id', 'amount'))).toBeUndefined();
    expect(recordTitleAsServed(record, 'code', only())).toBeUndefined();
  });

  it('gives no title when the reader has no field answer', () => {
    expect(recordTitleAsServed(record, 'code', { kind: 'withheld' })).toBeUndefined();
  });

  it('skips an empty value, and never answers the id', () => {
    expect(recordTitleAsServed({ ...record, code: '  ' }, 'code', WHOLE)).toBe('Acme');
    expect(recordTitleAsServed({ id: 'r1', name: null }, 'name', WHOLE)).toBeUndefined();
    expect(recordTitleAsServed({ id: 'r1' }, 'id', WHOLE)).toBeUndefined();
    expect(recordTitleAsServed(undefined, 'name', WHOLE)).toBeUndefined();
  });

  it('a field with no declared place in the order is never a title', () => {
    expect(recordTitleCandidates('code')).toEqual(['code', 'name', 'title', 'subject', 'label']);
    expect(recordTitleCandidates()).toEqual(['name', 'title', 'subject', 'label']);
    expect(recordTitleAsServed({ amount: 5 }, undefined, WHOLE)).toBeUndefined();
  });
});
