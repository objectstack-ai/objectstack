// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24468] A validation rule's `condition` reads ONE hop through a reference
 * field, and the validation-rule pass judges the hop's COLUMN against the
 * target's field index, as the field-formula pass does for a formula (#24410).
 *
 * ObjectQL's predicate read loads only the columns the target declares; a rule
 * naming one it does not declare has no verdict and refuses every write it
 * judges. So the build, `os validate` and the object save door refuse it,
 * naming the field and the target, under the existing `expression-invalid`
 * rule. The runtime half is `packages/objectql/src/engine-predicate-relationship.test.ts`.
 * Every fixture goes through `specValid`.
 */
import { describe, expect, it } from 'vitest';
import { ObjectStackSchema } from '@objectstack/spec';

import { applyInjectedSystemColumns } from '@objectstack/metadata-core';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { validateStackExpressions } from './validate-expressions.js';

const MANIFEST = { id: 'com.example.rule-hop', name: 'rule_hop', version: '1.0.0', type: 'app' } as const;

/** A fixture is only a fixture if the spec accepts it. */
function specValid(stack: Record<string, unknown>): Record<string, unknown> {
  const result = ObjectStackSchema.safeParse({ manifest: MANIFEST, ...stack });
  if (!result.success) {
    throw new Error(
      'fixture is not spec-valid: '
        + result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '),
    );
  }
  return result.data as unknown as Record<string, unknown>;
}

// `status` required: an operator on a nullable related field is a verdict of its own (#43493).
const account = { name: 'hop_account', label: 'Account', fields: { status: { type: 'text', label: 'Status', required: true } } };
const order = (condition: string, reference = 'hop_account') => ({
  name: 'hop_order',
  label: 'Order',
  fields: {
    amount: { type: 'number', label: 'Amount' },
    // Required: an optional one is refused for the hop itself (#41833), a verdict of its own.
    account: { type: 'lookup', label: 'Account', reference, required: true },
  },
  validations: [{ name: 'r', type: 'script', severity: 'error', message: 'x', condition }],
});

const WHERE = "object 'hop_order' · validation 'r'";

const errorsOf = (condition: string, reference?: string) =>
  validateStackExpressions(specValid({ objects: [account, order(condition, reference)] }))
    .filter((i) => i.where === WHERE && (i.severity ?? 'error') === 'error');

describe('[#24468] a validation rule reads one hop through a reference', () => {
  it('admits a read of a field the target declares', () => {
    expect(errorsOf("record.account.status == 'closed'")).toEqual([]);
  });

  it('refuses a read of a field the target does not declare, naming the field and the target', () => {
    const errors = errorsOf("record.account.region == 'north' && record.account.status == 'open'");
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toMatch(/^unknown field `region` on `hop_account`/);
    expect(errors[0].message).toContain('through the reference `record.account`');
    expect(errors[0].message).toContain("declare 'region' on 'hop_account' — not on 'hop_order', the object carrying this rule");
    expect(errors[0].source).toBe("record.account.region == 'north' && record.account.status == 'open'");
  });

  it('admits the primary key and a column the platform injects on the target', () => {
    expect(errorsOf("record.account.id != ''")).toEqual([]);
    expect(errorsOf('record.account.created_at != null')).toEqual([]);
  });

  it('does not judge a target the stack does not carry', () => {
    expect(errorsOf("record.account.region == 'north'", 'hop_elsewhere')).toEqual([]);
  });
});

/**
 * [#24512] A `conditional` rule's `when` is hydrated one hop by ObjectQL's
 * `checkConditional`, as a `condition` is by `checkPredicate`, so the same hop
 * checks judge it — at the top level and in a nested `conditional` — under the
 * same `expression-invalid` rule.
 */
describe('[#24512] a `conditional` rule\'s `when` reads one hop through a reference', () => {
  const WHEN_WHERE = "object 'hop_order' · validation 'gate' when";
  const NESTED_WHERE = "object 'hop_order' · validation rule 'outer' then → 'gate' when-predicate";
  const gate = (when: string) => ({
    name: 'gate', type: 'conditional', severity: 'error', message: 'x', when,
    then: { name: 'cap', type: 'script', severity: 'error', message: 'y', condition: 'record.amount != null && record.amount > 100' },
  });
  const withRule = (rule: Record<string, unknown>) => ({ ...order('true'), validations: [rule] });
  const errorsAt = (rule: Record<string, unknown>) =>
    validateStackExpressions(specValid({ objects: [account, withRule(rule)] }))
      .filter((i) => (i.severity ?? 'error') === 'error');
  const outer = (when: string) => ({
    name: 'outer', type: 'conditional', severity: 'error', message: 'x', when: 'record.amount != null', then: gate(when),
  });

  it('admits a `when` reading a field the target declares, top level and nested', () => {
    expect(errorsAt(gate("record.account.status == 'active'"))).toEqual([]);
    expect(errorsAt(outer("record.account.status == 'active'"))).toEqual([]);
  });

  it('refuses a `when` reading a field the target does not declare, naming the slot, the field and the target', () => {
    for (const [rule, where] of [[gate("record.account.region == 'north'"), WHEN_WHERE], [outer("record.account.region == 'north'"), NESTED_WHERE]] as const) {
      const errors = errorsAt(rule);
      expect(errors.map((e) => e.where)).toEqual([where]);
      expect(errors[0].message).toMatch(/^unknown field `region` on `hop_account`/);
      expect(errors[0].message).toContain('through the reference `record.account`');
    }
  });

  it('refuses a `when` reading a second hop, naming the slot', () => {
    for (const [rule, where] of [[gate("record.account.owner.email == 'x'"), WHEN_WHERE], [outer("record.account.owner.email == 'x'"), NESTED_WHERE]] as const) {
      const errors = errorsAt(rule);
      expect(errors.map((e) => e.where)).toEqual([where]);
      expect(errors[0].message).toContain('read through more than one relationship hop');
    }
  });

  it('refuses a `when` reading the reference both through it and as a value, naming the guard', () => {
    const errors = errorsAt(gate("record.account != null && record.account.status == 'active'"));
    expect(errors.map((e) => e.where)).toEqual([WHEN_WHERE]);
    expect(errors[0].message).toContain('is read BOTH through the relationship');
    expect(errors[0].message).toContain('`conditional` rule whose `when` is `record.account != null`');
  });

  it('CONTROL — the guard spelling reads the stored id and is admitted', () => {
    expect(errorsAt(gate('record.account != null'))).toEqual([]);
  });
});

/**
 * [#41833] A validation rule reading THROUGH a nullable reference. ObjectQL
 * resolves the hop before it evaluates the predicate, so on a write where the
 * reference is empty the write is refused ("no single related record")
 * whichever operator reads it — an optional lookup the object declares, and a
 * reference the platform injects (`owner_id`, `organization_id`) alike. The
 * build refuses it, located on the predicate's slot; the guard the engine
 * honours is an enclosing `conditional` whose `when` proves the reference set.
 * The runtime half is `engine-predicate-relationship.test.ts` (#20007); the
 * door half is `runtime-authoring-gate.nullable-hop-guard.test.ts` in
 * `@objectstack/metadata-protocol`.
 */
describe('[#41833] a validation rule reads through a nullable reference', () => {
  const optional = (validations: unknown[], required = false) => ({
    name: 'nh_order',
    label: 'Order',
    fields: {
      amount: { type: 'number', label: 'Amount' },
      account: { type: 'lookup', label: 'Account', reference: 'hop_account', ...(required ? { required: true } : {}) },
    },
    validations,
  });
  const script = (name: string, condition: string, severity = 'error') => ({ name, type: 'script', severity, message: 'x', condition });
  const findings = (validations: unknown[], required = false) =>
    validateStackExpressions(specValid({ objects: [account, optional(validations, required)] }))
      .filter((i) => (i.severity ?? 'error') === 'error');
  const hopFindings = (validations: unknown[], required = false) =>
    findings(validations, required).filter((i) => i.message.includes('no related record to read'));

  it('⭐ LIT — an unguarded hop is refused whichever operator reads it, at the rule\'s slot', () => {
    for (const condition of ["record.account.status > 'a'", "record.account.status == 'closed'"]) {
      const errors = findings([script('r', condition)]);
      expect(errors, condition).toHaveLength(1);
      expect(errors[0]).toMatchObject({ where: "object 'nh_order' · validation 'r'", path: 'objects[1].validations[0].condition', source: condition });
      expect(errors[0]!.message).toContain("reads 'status' through `record.account`");
      expect(errors[0]!.message).toContain('no single related record');
      expect(errors[0]!.message).toContain('make it the `then` of a `conditional` rule whose `when` is `record.account != null`');
      expect(errors[0]!.message).toContain('make `account` required');
    }
  });

  it('⭐ LIT — a hop through a reference the platform injects, with only the `conditional` repair', () => {
    for (const field of ['owner_id', 'organization_id']) {
      const errors = hopFindings([script('r', `record.${field}.name > 'a'`)]);
      expect(errors, field).toHaveLength(1);
      expect(errors[0]!.message).toContain(`through \`record.${field}\``);
      expect(errors[0]!.message).toContain('a reference the platform injects');
      expect(errors[0]!.message).not.toContain('required: true`)');
    }
  });

  it('⭐ LIT — a `conditional` rule\'s `when` that hops, and an advisory rule with its skip', () => {
    const when = hopFindings([{ name: 'gate', type: 'conditional', severity: 'error', message: 'x', when: "record.account.status == 'open'", then: script('cap', 'record.amount != null && record.amount > 100') }]);
    expect(when.map((e) => [e.where, e.path])).toEqual([["object 'nh_order' · validation 'gate' when", 'objects[1].validations[0].when']]);
    const advisory = hopFindings([script('soft', "record.account.status == 'closed'", 'warning')]);
    expect(advisory).toHaveLength(1);
    expect(advisory[0]!.message).toContain('it is advisory, so the write proceeds');
  });

  it('⭐ CONTROL — the guard the engine honours: `then` under `!= null`, `otherwise` under `== null`, down a nested chain', () => {
    expect(findings([{ name: 'g', type: 'conditional', severity: 'error', message: 'x', when: 'record.account != null', then: script('inner', "record.account.status > 'a'") }])).toEqual([]);
    expect(findings([{
      name: 'g', type: 'conditional', severity: 'error', message: 'x', when: 'record.account == null',
      then: script('none', 'record.amount != null && record.amount > 1'), otherwise: script('some', "record.account.status > 'a'"),
    }])).toEqual([]);
    expect(findings([{
      name: 'outer', type: 'conditional', severity: 'error', message: 'x', when: 'record.account != null',
      then: { name: 'mid', type: 'conditional', severity: 'error', message: 'x', when: "record.account.status == 'open'", then: script('deep', "record.account.status != 'x'") },
    }])).toEqual([]);
  });

  it('⭐ LIT — the guard on the other branch, a `has()` test, or a guard on another field guards nothing', () => {
    const other = script('other', 'record.amount != null && record.amount > 1');
    for (const [when, branch] of [['record.account != null', 'otherwise'], ['has(record.account)', 'then'], ['record.amount != null', 'then']] as const) {
      const rule = { name: 'g', type: 'conditional', severity: 'error', message: 'x', when, then: other, [branch]: script('inner', "record.account.status > 'a'") };
      expect(hopFindings([rule]), `${when} / ${branch}`).toHaveLength(1);
    }
  });

  it('⭐ CONTROL — a required reference is never empty on a write that reaches the rule', () => {
    expect(findings([script('r', "record.account.status > 'a'")], true)).toEqual([]);
  });

  it('the in-predicate test is answered by the traversal-conflict finding alone, not twice', () => {
    const errors = findings([script('r', "record.account != null && record.account.status > 'a'")]);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain('is read BOTH through the relationship');
  });
});

/**
 * [#43493] An ordering or arithmetic operator on a nullable field of the
 * referenced record. The engine hydrates the related row with the empty column
 * as `null`, the operator has no overload for it, and the write is refused as
 * unevaluable, exactly as on an own field. `os build` and the two object doors
 * give one verdict; the doors read the target as the registry serves it.
 */
describe('[#43493] an operator on a nullable field of the referenced record', () => {
  const invoice = {
    name: 'hn_invoice', label: 'Invoice', sharingModel: 'private',
    fields: { amount: { type: 'number', label: 'Amount' }, floor: { type: 'number', label: 'Floor', required: true } },
  };
  const payment = (validations: unknown[], reference = 'hn_invoice') => ({
    name: 'hn_payment', label: 'Payment', sharingModel: 'private',
    fields: {
      total: { type: 'number', label: 'Total', required: true },
      paid_at: { type: 'datetime', label: 'Paid at', required: true },
      invoice: { type: 'lookup', label: 'Invoice', reference, required: true },
      draft: { type: 'lookup', label: 'Draft', reference },
    },
    validations,
  });
  const script = (condition: string) => ({ name: 'cap', type: 'script', severity: 'error', message: 'x', condition });
  const gated = (when: string, condition: string) => ({ name: 'g', type: 'conditional', severity: 'error', message: 'x', when, then: script(condition) });
  type Verdict = { rule?: string; severity?: string; where: string; path?: string; message: string };
  const served = applyInjectedSystemColumns(invoice);
  const doors: Array<[string, (rule: unknown, reference?: string) => Verdict[]]> = [
    ['os build', (rule, reference) => {
      const stack = { objects: [invoice, payment([rule], reference)] };
      return runAuthoringRules('build', { normalized: stack, parsed: stack }).filter((f) => f.rule === 'expression-invalid');
    }],
    ['the object door', (rule, reference) => runRuntimeAuthoringRules({
      type: 'object', item: payment([rule], reference), context: { objects: [served] },
    }).errors],
    ['the object_extension door', (rule, reference) => runRuntimeAuthoringRules({
      type: 'object_extension', item: { extend: 'hn_payment', validations: [rule] },
      context: { objects: [served, applyInjectedSystemColumns(payment([], reference))] },
    }).errors],
  ];

  for (const [door, judge] of doors) {
    it(`⭐ LIT — ${door}: refused under the own-field rule and level, naming the target object and the guard`, () => {
      for (const [rule, operand] of [
        [script('record.total > record.invoice.amount'), 'record.invoice.amount'],
        [gated('record.draft != null', 'record.total > record.draft.amount'), 'record.draft.amount'],
        [script('record.invoice.amount * 2 > 10'), 'record.invoice.amount'],
      ] as const) {
        const errors = judge(rule);
        expect(errors.map((e) => [e.rule, e.severity]), JSON.stringify(errors)).toEqual([['expression-invalid', 'error']]);
        expect(errors[0]!.message).toContain(`\`${operand}\`, which 'hn_invoice' declares as nullable`);
        expect(errors[0]!.message).toContain(`\`${operand} != null && ...\``);
      }
    });

    it(`⭐ CONTROL — ${door}: the guard it names, a required field and a stamped column pass`, () => {
      for (const rule of [
        script('record.invoice.amount != null && record.total > record.invoice.amount'),
        gated('record.draft != null', 'record.draft.amount != null && record.total > record.draft.amount'),
        gated('record.invoice.amount != null', 'record.total > record.invoice.amount'),
        script('record.total > record.invoice.floor'),
        script('record.paid_at < record.invoice.created_at'),
      ]) expect(judge(rule), JSON.stringify(rule)).toEqual([]);
    });

    it(`⭐ CONTROL — ${door}: a target it cannot resolve is not judged`, () => {
      expect(judge(script('record.total > record.invoice.amount'), 'hn_elsewhere')
        .filter((e) => e.message.includes('declares as nullable'))).toEqual([]);
    });
  }
});

/**
 * [#44269] An operator on the object's OWN nullable field, in a branch the
 * enclosing `conditional`'s `when` reaches only where that field is set. The
 * engine runs `then` on a true `when` and `otherwise` on any other answer, so
 * the operand is never null there and the rule has no finding. A `when` that
 * proves nothing about the field leaves the refusal in place. The runtime half
 * is `rule-null-omitted.test.ts` in `@objectstack/objectql`.
 */
describe('[#44269] an own nullable field an enclosing `conditional` proves set', () => {
  const order = (validations: unknown[]) => ({
    name: 'on_order', label: 'Order', sharingModel: 'private',
    fields: {
      a: { type: 'number', label: 'A' },
      b: { type: 'number', label: 'B' },
      s: { type: 'text', label: 'S' },
    },
    validations,
  });
  const script = (condition: string) => ({ name: 'in', type: 'script', severity: 'error', message: 'x', condition });
  const gate = (when: string, then: unknown, otherwise?: unknown) =>
    ({ name: 'g', type: 'conditional', severity: 'error', message: 'x', when, then, ...(otherwise ? { otherwise } : {}) });
  const OVER = script('record.a > 1');
  const QUIET = script("record.s == 'never'");
  type Verdict = { rule?: string; severity?: string; path?: string; message: string };
  const doors: Array<[string, (rule: unknown) => Verdict[]]> = [
    ...(['validate', 'build'] as const).map((command): [string, (rule: unknown) => Verdict[]] => [`os ${command}`, (rule) => {
      const stack = specValid({ objects: [order([rule])] });
      return runAuthoringRules(command, { normalized: stack, parsed: stack }).filter((f) => f.rule === 'expression-invalid');
    }]),
    ['the object door', (rule) => runRuntimeAuthoringRules({ type: 'object', item: order([rule]), context: { objects: [] } }).errors],
    ['the object_extension door', (rule) => runRuntimeAuthoringRules({
      type: 'object_extension', item: { extend: 'on_order', validations: [rule] },
      context: { objects: [applyInjectedSystemColumns(order([]))] },
    }).errors],
  ];

  for (const [door, judge] of doors) {
    for (const [title, rule] of [
      ['`then` under `!= null`', gate('record.a != null', OVER)],
      ['`otherwise` under `== null`', gate('record.a == null', QUIET, OVER)],
      ['`then` under `!isBlank()`', gate('!isBlank(record.a)', OVER)],
      ['`then` under a test joined by `&&`', gate("record.s == 'x' && record.a != null", OVER)],
      ['two levels down, proven by the outer `when`', gate('record.a != null', gate("record.s == 'x'", OVER))],
      ['two levels down, a proof from each', gate('record.a != null', gate('record.b == null', QUIET, script('record.a > record.b')))],
      ['the inner `when` itself', gate('record.a != null', gate('record.a > 5', QUIET))],
    ] as const) {
      it(`⭐ CONTROL: ${door} accepts ${title}`, () => {
        expect(judge(rule)).toEqual([]);
      });
    }

    for (const [title, rule, slots] of [
      ['a `when` that tests another field', gate('record.b != null', OVER), ['then.condition']],
      ['`otherwise` under `!= null`', gate('record.a != null', QUIET, OVER), ['otherwise.condition']],
      ['`then` under `== null`', gate('record.a == null', OVER), ['then.condition']],
      ['a test under `||`', gate("record.a != null || record.s == 'x'", OVER), ['then.condition']],
      ['a `has()` test', gate('has(record.a)', OVER), ['then.condition']],
      ['a `when` that is itself unguarded', gate('record.a > 0', OVER), ['when', 'then.condition']],
      ['an inner `conditional` under an outer one, neither proving it', gate("record.s == 'x'", gate('record.b != null', OVER)), ['then.then.condition']],
      ['a test of the optional read, true for a null field', gate('!isBlank(record.?a)', OVER), ['then.condition']],
      ['a test of `previous.a` for `record.a`', gate('previous != null && previous.a != null', OVER), ['then.condition']],
      ['a test of `record.a` for `previous.a`', gate('record.a != null', script('previous.a > 1')), ['then.condition']],
    ] as const) {
      it(`⭐ LIT: ${door} still refuses under ${title}`, () => {
        // [#48015] The call on the optional read is refused beside it, in its own words.
        const errors = judge(rule).filter((e) => !e.message.includes('`isBlank()` cannot be applied to one'));
        expect(errors.map((e) => e.path?.replace(/^.*validations\[0\]\./, '')), JSON.stringify(errors)).toEqual(slots);
        for (const e of errors) {
          expect([e.rule, e.severity]).toEqual(['expression-invalid', 'error']);
          expect(e.message).toContain('declares as nullable');
        }
      });
    }

    it(`⭐ LIT: ${door} takes no proof from a \`when\` that does not parse`, () => {
      const errors = judge(gate('record.a != != null', OVER));
      expect(errors, JSON.stringify(errors)).toHaveLength(2);
      expect(errors.filter((e) => e.message.includes('declares as nullable'))).toHaveLength(1);
    });
  }
});

/**
 * [#44585] A null test spelled on the optional read `record.?a`. It is true for
 * an empty field, so the rule reaches the operator, or the hop, with nothing to
 * read and the engine refuses the save. The runtime half is
 * `rule-null-omitted.test.ts` in `@objectstack/objectql`.
 */
describe('[#44585] a null test on the optional read is no guard at any door', () => {
  const target = { name: 'or_invoice', label: 'Invoice', sharingModel: 'private', fields: { n: { type: 'text', label: 'N', required: true } } };
  const order = (validations: unknown[], requiredWhen?: string) => ({
    name: 'or_order', label: 'Order', sharingModel: 'private',
    fields: {
      a: { type: 'number', label: 'A' },
      s: { type: 'text', label: 'S', ...(requiredWhen ? { requiredWhen } : {}) },
      inv: { type: 'lookup', label: 'Invoice', reference: 'or_invoice' },
    },
    validations,
  });
  const script = (condition: string, severity = 'error') => ({ name: 'in', type: 'script', severity, message: 'x', condition });
  const gate = (when: string, then: unknown, otherwise?: unknown) =>
    ({ name: 'g', type: 'conditional', severity: 'error', message: 'x', when, then, ...(otherwise ? { otherwise } : {}) });
  const HOP = script("record.inv.n == 'x'");
  const served = applyInjectedSystemColumns(target);
  type Verdict = { rule?: string; severity?: string; message: string };
  const doors: Array<[string, (rule: unknown) => Verdict[]]> = [
    ...(['validate', 'build'] as const).map((command): [string, (rule: unknown) => Verdict[]] => [`os ${command}`, (rule) => {
      const stack = specValid({ objects: [target, order([rule])] });
      return runAuthoringRules(command, { normalized: stack, parsed: stack }).filter((f) => f.rule === 'expression-invalid');
    }]),
    ['the object door', (rule) => runRuntimeAuthoringRules({ type: 'object', item: order([rule]), context: { objects: [served] } }).errors],
    ['the object_extension door', (rule) => runRuntimeAuthoringRules({
      type: 'object_extension', item: { extend: 'or_order', validations: [rule] },
      context: { objects: [served, applyInjectedSystemColumns(order([]))] },
    }).errors],
  ];

  for (const [door, judge] of doors) {
    it.each([
      ['a test in the same predicate', script('!isBlank(record.?a) && record.a > 1'), script('!isBlank(record.a) && record.a > 1'), 'a'],
      ['an advisory rule', script('!isBlank(record.?a) && record.a > 1', 'warning'), script('!isBlank(record.a) && record.a > 1', 'warning'), 'a'],
      ['a `when` over an operator', gate('!isBlank(record.?a)', script('record.a > 1')), gate('!isBlank(record.a)', script('record.a > 1')), 'a'],
      ['a `when` over a read through the reference', gate('!isBlank(record.?inv)', HOP), gate('!isBlank(record.inv)', HOP), 'inv'],
      ['the `otherwise` of `isBlank`', gate('isBlank(record.?inv)', script("record.s == 'never'"), HOP), gate('isBlank(record.inv)', script("record.s == 'never'"), HOP), 'inv'],
    ])(`${door} refuses %s and names the plain spelling, which passes`, (_title, optional, plain, field) => {
      const found = judge(optional);
      expect(found.map((e) => [e.rule, e.severity]), JSON.stringify(found)).toEqual(Array(2).fill(['expression-invalid', 'error']));
      // [#48015] The call itself is refused too: `isBlank()` takes no optional value.
      const errors = found.filter((e) => !e.message.includes('`isBlank()` cannot be applied to one'));
      expect(errors).toHaveLength(1);
      expect(errors[0]!.message).toContain(`A null test spelled \`record.?${field}\` does not guard it`);
      expect(errors[0]!.message).toContain(`Test \`record.${field}\`.`);
      expect(judge(plain)).toEqual([]);
    });
  }

  it('a field `requiredWhen` and a hook condition take the same verdict', () => {
    const at = (test: string) => validateStackExpressions(specValid({
      objects: [target, order([], `${test} && record.a > 1`)],
      hooks: [{ name: 'or_hook', object: 'or_order', events: ['beforeUpdate'], condition: `${test} && record.a > 1`, body: { language: 'js', source: 'return;' } }],
    })).filter((i) => i.message.includes('declares as nullable'));
    expect(at('!isBlank(record.?a)')).toHaveLength(2);
    expect(at('!isBlank(record.a)')).toEqual([]);
  });
});
