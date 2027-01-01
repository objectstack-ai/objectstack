// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { recordTitleAsServed, type RecordFieldAnswer } from './record-title-as-served.js';

const WHOLE: RecordFieldAnswer = { kind: 'unnarrowed' };
const only = (...fields: string[]): RecordFieldAnswer => ({ kind: 'narrowed', fields });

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

  it('tries the title field, then name, title, subject and label, and no other field', () => {
    const order = ['code', 'name', 'title', 'subject', 'label'];
    const full = Object.fromEntries(['amount', ...order].map((f) => [f, `the ${f}`]));
    expect(order.map((_, i) => recordTitleAsServed(full, 'code', only('amount', ...order.slice(i))))).toEqual(order.map((f) => `the ${f}`));
    expect(recordTitleAsServed(full, 'code', only('amount'))).toBeUndefined();
    expect(recordTitleAsServed({ amount: 5 }, undefined, WHOLE)).toBeUndefined();
  });
});
