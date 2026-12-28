// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #1871 — a `record.<field> == null` predicate must fire on INSERT when the
 * optional field is omitted entirely from the payload (key absent), the same
 * way it fires when the field is explicitly `null`. Before the fix the CEL
 * `record` scope on insert lacked the key, so `record.x == null` could not match.
 */
import { describe, it, expect } from 'vitest';
import { evaluateValidationRules } from './rule-validator';

const schema = {
  fields: {
    priority: { name: 'priority', label: 'Priority', type: 'text' },
    due_date: { name: 'due_date', label: 'Due', type: 'date' },
  },
  validations: [
    {
      name: 'urgent_needs_due',
      type: 'script',
      condition: 'record.priority == "urgent" && record.due_date == null',
      message: 'Urgent tasks require a due date',
      events: ['insert', 'update'],
    },
  ],
} as any;

describe('validation: `field == null` on insert with omitted field (#1871)', () => {
  it('fires when due_date is OMITTED from the insert payload', () => {
    expect(() => evaluateValidationRules(schema, { priority: 'urgent' }, 'insert', {}))
      .toThrow(/Urgent tasks require a due date/);
  });

  it('fires when due_date is explicitly null (already worked)', () => {
    expect(() => evaluateValidationRules(schema, { priority: 'urgent', due_date: null }, 'insert', {}))
      .toThrow(/Urgent tasks require a due date/);
  });

  it('does NOT fire when due_date is present', () => {
    expect(() => evaluateValidationRules(schema, { priority: 'urgent', due_date: '2026-01-01' }, 'insert', {}))
      .not.toThrow();
  });

  it('does NOT fire when priority is not urgent', () => {
    expect(() => evaluateValidationRules(schema, { priority: 'low' }, 'insert', {}))
      .not.toThrow();
  });
});

/**
 * [#44269] What the publish check credits: a `conditional`'s `when` that tests
 * the record's own field decides whether the branch runs at all, so an
 * operator on that field is never reached while it is empty. The check
 * (`validate-expressions.ts` in `@objectstack/lint`) accepts these rules
 * because of the readings below, and refuses the last two.
 */
describe('validation: a `conditional` whose `when` tests an own nullable field (#44269)', () => {
  const over = { name: 'over', type: 'script', condition: 'record.a < 1', message: 'A must be at least 1' };
  const quiet = { name: 'quiet', type: 'script', condition: 'false', message: 'never' };
  const verdict = (when: string, branches: Record<string, unknown>, data: Record<string, unknown>) => {
    const rule = { name: 'g', type: 'conditional', message: 'x', when, ...branches };
    try {
      evaluateValidationRules({ fields: { a: { type: 'number' } }, validations: [rule] } as any, data, 'insert', {});
      return 'saved';
    } catch (e) {
      const [field] = (e as { fields: Array<{ code: string; message: string; constraint?: { reason?: string } }> }).fields;
      return field!.constraint?.reason === 'unevaluable' ? 'unevaluable' : field!.message;
    }
  };

  for (const [when, branches] of [
    ['record.a != null', { then: over }],
    ['!isBlank(record.a)', { then: over }],
    ['record.a == null', { then: quiet, otherwise: over }],
  ] as const) {
    it(`\`${when}\`: an empty field is saved, 0 is refused by the rule itself`, () => {
      expect(verdict(when, branches, {})).toBe('saved');
      expect(verdict(when, branches, { a: null })).toBe('saved');
      expect(verdict(when, branches, { a: 0 })).toBe('A must be at least 1');
      expect(verdict(when, branches, { a: 5 })).toBe('saved');
    });
  }

  it('the other branch, and a test of the optional read, still reach the operator with null', () => {
    expect(verdict('record.a != null', { then: quiet, otherwise: over }, {})).toBe('unevaluable');
    expect(verdict('!isBlank(record.?a)', { then: over }, {})).toBe('unevaluable');
  });

  it('[#44585] in one predicate, a test of the optional read still reaches the operator with null; a plain one does not', () => {
    const inOne = (test: string) => ({ then: { name: 'one', type: 'script', condition: `${test} && record.a < 1`, message: 'A must be at least 1' } });
    for (const data of [{}, { a: null }]) {
      expect(verdict('true', inOne('!isBlank(record.?a)'), data)).toBe('unevaluable');
      expect(verdict('true', inOne('record.?a != null'), data)).toBe('unevaluable');
      expect(verdict('true', inOne('!isBlank(record.a)'), data)).toBe('saved');
    }
    // `!= null` has no overload for the optional, so that spelling faults on a filled field too.
    expect(verdict('true', inOne('record.?a != null'), { a: 5 })).toBe('unevaluable');
  });

  it('[#44585] a hop through a reference the `when` tests on the optional read is refused while it is empty', () => {
    const hop = { then: { name: 'hop', type: 'script', condition: "record.a.n == 'x'", message: 'never' } };
    expect(verdict('!isBlank(record.?a)', hop, {})).toBe('unevaluable');
    expect(verdict('!isBlank(record.a)', hop, {})).toBe('saved');
  });
});
