// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41708] The judge of the caller's `expect` — the shape it hands the write
 * path. The end-to-end behaviour (match, stale write, race, field-level
 * security) is pinned in plugin-security's `update-expect-precondition.test.ts`
 * on a real engine; the PostgreSQL / MySQL half of the instant compare is
 * pinned in driver-sql's `sql-driver-41708-instant-ms-range-compare.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { judgeCallerUpdatePrecondition } from './update-precondition.js';

const SCHEMA = {
  name: 'qa_cas',
  fields: {
    subject: { type: 'text' },
    due_at: { type: 'datetime' },
    due_on: { type: 'date' },
    rating: { type: 'number' },
    score: { type: 'formula', expression: 'rating * 2' },
    total: { type: 'summary' },
  },
};

const judge = (expectMap: unknown, schema: unknown = SCHEMA) =>
  judgeCallerUpdatePrecondition('qa_cas', expectMap, true, schema, undefined, () => undefined);

describe('[#41708] judgeCallerUpdatePrecondition — the lowered shape', () => {
  it('lowers an instant on updated_at (provisioned, not declared) to the half-open range of its millisecond', () => {
    expect(judge({ updated_at: '2026-12-17T02:36:25.991Z' })).toEqual({
      updated_at: { $gte: '2026-12-17T02:36:25.991Z', $lt: '2026-12-17T02:36:25.992Z' },
    });
  });

  it('lowers created_at and a declared datetime field the same way; a number is read as epoch ms', () => {
    const t = Date.parse('2026-01-01T00:00:00.999Z');
    expect(judge({ created_at: '2026-01-01T00:00:00.999Z', due_at: t })).toEqual({
      created_at: { $gte: '2026-01-01T00:00:00.999Z', $lt: '2026-01-01T00:00:01.000Z' },
      due_at: { $gte: '2026-01-01T00:00:00.999Z', $lt: '2026-01-01T00:00:01.000Z' },
    });
  });

  it('a sub-millisecond string is floored to the millisecond the read presents', () => {
    expect(judge({ updated_at: '2026-12-17T02:36:25.991358Z' })).toEqual({
      updated_at: { $gte: '2026-12-17T02:36:25.991Z', $lt: '2026-12-17T02:36:25.992Z' },
    });
  });

  it('keeps null on an instant column as equality (the column is empty)', () => {
    expect(judge({ due_at: null })).toEqual({ due_at: null });
  });

  it('keeps every other type as equality — text, number, a date-only day, a stored summary', () => {
    expect(judge({ subject: 'a', rating: 3, due_on: '2026-02-01', total: 7 })).toEqual({
      subject: 'a', rating: 3, due_on: '2026-02-01', total: 7,
    });
  });

  it('refuses a value on an instant column that names no instant', () => {
    expect(() => judge({ updated_at: 'yesterday' })).toThrow(
      "update('qa_cas') option 'expect' compares an instant on 'updated_at', and the value given names none",
    );
  });

  it('refuses a formula field: there is no column to compare', () => {
    expect(() => judge({ score: 6 })).toThrow(
      "update('qa_cas') option 'expect' names 'score', which has no stored column to compare",
    );
  });

  it('with no field map (type-blind) still lowers the audit timestamps and admits any name', () => {
    expect(judge({ updated_at: '2026-12-17T02:36:25.991Z', anything: 1 }, { name: 'qa_cas' })).toEqual({
      updated_at: { $gte: '2026-12-17T02:36:25.991Z', $lt: '2026-12-17T02:36:25.992Z' },
      anything: 1,
    });
  });

  it('never mutates the map it was given', () => {
    const given = { updated_at: '2026-12-17T02:36:25.991Z' };
    judge(given);
    expect(given).toEqual({ updated_at: '2026-12-17T02:36:25.991Z' });
  });
});
