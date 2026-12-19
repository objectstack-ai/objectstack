// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42000] A validation rule predicate reading `previous` unguarded, on a rule
 * that runs on insert, where the rule validator binds `previous` to null: the
 * read faults with `No such key` and an `error` rule rejects the create as
 * unevaluable. Refused at authoring, once per read, beside the null guard.
 */

import { describe, expect, it } from 'vitest';

import { runAuthoringRules } from './authoring-rules.js';
import { validateStackExpressions } from './validate-expressions.js';

const fields = {
  status: { type: 'text', label: 'Status' },
  title: { type: 'text', label: 'Title', required: true },
  n: { type: 'number', label: 'N', required: true },
  amount: { type: 'number', label: 'Amount' },
};
const withRule = (rule: Record<string, unknown>) => ({
  objects: [{ name: 'crm_task', label: 'Task', fields, validations: [{ name: 'r', type: 'script', message: 'bad', ...rule }] }],
});
const allFindings = (rule: Record<string, unknown>) => validateStackExpressions(withRule(rule));
const insertFindings = (rule: Record<string, unknown>) =>
  allFindings(rule).filter((i) => i.message.includes('but the rule runs on `insert`, where `previous` is null'));

describe('[#42000] a validation rule reading `previous` unguarded on insert', () => {
  for (const [title, rule, read] of [
    ['an equality, on the default events', { condition: "previous.status == 'x'" }, '`previous.status`'],
    ['an equality, on `insert` alone', { condition: "previous.status != 'x'", events: ['insert'] }, '`previous.status`'],
    ['an ordering over a required column', { condition: 'previous.n > 5' }, '`previous.n`'],
    ['arithmetic over a required column', { condition: 'previous.n + 1 > record.n' }, '`previous.n`'],
    ['an index read', { condition: "previous['status'] == 'x'" }, '`previous.status`'],
    ['a guard that reads through the null itself', { condition: "previous.status != null && previous.status == 'x'" }, '`previous.status`'],
    ['a `cross_field` rule', { type: 'cross_field', condition: 'record.n < previous.n', fields: ['n'] }, '`previous.n`'],
  ] as const) {
    it(`⭐ LIT: refuses ${title}, once, naming the read`, () => {
      const found = allFindings(rule);
      expect(found).toHaveLength(1);
      expect(found[0]!.message).toContain('but the rule runs on `insert`, where `previous` is null');
      expect(found[0]!.message).toContain(read);
      expect(found[0]).toMatchObject({ severity: 'error', path: 'objects[0].validations[0].condition' });
    });
  }

  it('⭐ LIT: a `conditional` rule is judged in its `when` and in a branch its `when` does not guard', () => {
    const found = insertFindings({
      type: 'conditional',
      when: "previous.status == 'open'",
      then: { name: 'inner', type: 'script', message: 'm', condition: "previous.title != record.title" },
    });
    expect(found.map((f) => f.path)).toEqual(['objects[0].validations[0].when', 'objects[0].validations[0].then.condition']);
  });

  it('on insert AND update the fix is a guard; on insert alone it is to drop the read', () => {
    const mixed = insertFindings({ condition: "previous.status == 'x'" })[0]!.message;
    expect(mixed).toContain('`previous != null && previous.status …`');
    expect(mixed).toContain('the insert is rejected as unevaluable');
    const insertOnly = insertFindings({ condition: "previous.status == 'x'", events: ['insert'] })[0]!.message;
    expect(insertOnly).toContain('`previous` is always null');
    expect(insertOnly).not.toContain('previous != null &&');
  });

  it('an advisory rule is told the runtime skips it on insert, not that the write is rejected', () => {
    const message = insertFindings({ condition: "previous.status == 'x'", severity: 'warning' })[0]!.message;
    expect(message).toContain('the rule is skipped on every insert');
    expect(message).not.toContain('rejected');
  });

  it('`os validate` refuses it through the authoring registry, as the object save door does', () => {
    const found = runAuthoringRules('validate', { normalized: withRule({ condition: 'previous.n > 5' }) })
      .filter((f) => f.message.includes('but the rule runs on `insert`'));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'error', rule: 'expression-invalid' });
  });

  it('a nullable column ordered off `previous` keeps the null guard\'s single finding, which names the insert guard', () => {
    const found = allFindings({ condition: 'previous.amount > 5' });
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain('previous != null && previous.amount != null');
  });

  for (const [title, rule] of [
    ['the read on `update` alone', { condition: "previous.status == 'x' && previous.n > 5", events: ['update'] }],
    ['`previous != null &&` first', { condition: "previous != null && previous.status == 'x' && previous.n > 5" }],
    ['`previous == null ||` first', { condition: "previous == null || previous.n > record.n" }],
    ['the guarded branch of `?:`', { condition: "previous != null ? previous.n > 5 : false" }],
    ['a `has()` guard', { condition: "has(previous.status) && previous.status == 'x'" }],
    ['an optional read', { condition: "previous.?status.orValue('x') == 'x'" }],
    ['a test of `previous` itself', { condition: 'previous == null' }],
    ['a `conditional` branch its `when` guards', { type: 'conditional', when: 'previous != null', then: { name: 'inner', type: 'script', message: 'm', condition: 'previous.n > record.n' } }],
    ['the `otherwise` branch under `previous == null`', { type: 'conditional', when: 'previous == null', otherwise: { name: 'inner', type: 'script', message: 'm', condition: "previous.status == 'x'" } }],
    ['`record` alone', { condition: 'record.n > 5' }],
  ] as const) {
    it(`CONTROL: ${title} earns no finding`, () => {
      expect(allFindings(rule)).toEqual([]);
    });
  }
});
