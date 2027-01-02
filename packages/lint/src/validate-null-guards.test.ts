// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #4763 — `has(x)` reads as a null guard and is not one. These tests pin the
// decision procedure itself; `validate-expressions.test.ts` pins the wiring
// into the gating rule (and with it the publish gate).

import { describe, it, expect } from 'vitest';

import { celEngine, parseCelToAst } from '@objectstack/formula';

import {
  enclosingGuardKeys,
  findUnguardedNullableHops,
  findUnguardedNullableOperands,
  nullableHopMessage,
  nullGuardMessage,
  NULL_GUARD_HINT,
  provenNonNullKeys,
} from './validate-null-guards.js';
import type { HopReference } from './validate-null-guards.js';

const nullableFields = new Set(['start_date', 'end_date', 'budget', 'spent', 'score']);
const find = (source: string) => findUnguardedNullableOperands(source, { nullableFields });

describe('findUnguardedNullableOperands — the `has()` trap (#4763)', () => {
  it('rejects the `has(a) && has(b) && a < b` shape and names both operands', () => {
    const findings = find(
      'has(record.start_date) && has(record.end_date) && record.end_date < record.start_date',
    );
    expect(findings.map((f) => f.operand).sort()).toEqual(['record.end_date', 'record.start_date']);
    expect(findings.every((f) => f.operator === '<')).toBe(true);
    // `has()` was present and still did not count — that is the whole point.
    expect(findings.every((f) => f.hasOnlyGuard)).toBe(true);
  });

  it('accepts the `!= null` form', () => {
    expect(
      find('record.start_date != null && record.end_date != null && record.end_date < record.start_date'),
    ).toEqual([]);
  });

  it('accepts a guard written on either side of the null literal', () => {
    expect(find('null != record.budget && record.budget > 100')).toEqual([]);
  });

  it('rejects an un-guarded ordering comparison against a literal', () => {
    const findings = find('record.score > 100');
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ operand: 'record.score', operator: '>', hasOnlyGuard: false });
  });

  it('rejects an un-guarded operand inside arithmetic', () => {
    const findings = find('record.spent != null && record.spent > record.budget * 1.2');
    expect(findings.map((f) => f.operand)).toEqual(['record.budget']);
    expect(findings[0].operator).toBe('*');
  });

  it('accepts arithmetic whose operands are all guarded', () => {
    expect(
      find('record.budget != null && record.spent != null && record.spent > record.budget * 1.2'),
    ).toEqual([]);
  });
});

describe('findUnguardedNullableOperands — what stays legal', () => {
  it('leaves `has()` over an UNDECLARED key alone (its legitimate use)', () => {
    // `churn_reason` is not in `nullableFields` here: not a declared field of
    // this object, so nothing about it is decidable and nothing is reported.
    expect(find('!has(record.churn_reason) || record.churn_reason == null')).toEqual([]);
    expect(find('has(record.some_transient_key)')).toEqual([]);
  });

  it('never flags equality — CEL evaluates a null equality cleanly to false', () => {
    expect(find("record.budget == null || record.budget != 0")).toEqual([]);
    expect(find("record.score == 100")).toEqual([]);
  });

  it('never flags a NON-nullable declared field', () => {
    expect(findUnguardedNullableOperands('record.amount > 100', { nullableFields: new Set() })).toEqual([]);
  });

  it('never flags a nested / cross-object path it cannot judge', () => {
    expect(find('record.account.budget > 100')).toEqual([]);
  });

  it('never flags a bare identifier (flow-variable shape)', () => {
    expect(find('budget > 100')).toEqual([]);
  });

  it('honours a guard reached through `||` short-circuit (`x == null || x < y`)', () => {
    expect(find('record.budget == null || record.budget > 100')).toEqual([]);
  });

  it('honours a guard reached through a ternary', () => {
    expect(find('record.budget == null ? false : record.budget > 100')).toEqual([]);
    expect(find('record.budget != null ? record.budget > 100 : false')).toEqual([]);
  });

  it('honours `!isBlank(x)` as a real guard', () => {
    expect(find('!isBlank(record.budget) && record.budget > 100')).toEqual([]);
  });

  it('does NOT let a guard leak backwards across `&&`', () => {
    // The comparison is evaluated BEFORE the guard, so the guard cannot save it.
    const findings = find('record.budget > 100 && record.budget != null');
    expect(findings.map((f) => f.operand)).toEqual(['record.budget']);
  });

  it('does NOT accept a guard that only one arm of a `||` proves', () => {
    const findings = find('(record.budget != null || record.score != null) && record.budget > 100');
    expect(findings.map((f) => f.operand)).toEqual(['record.budget']);
  });

  it('returns nothing for an unparseable source (syntax is another gate’s verdict)', () => {
    expect(find('record.budget >')).toEqual([]);
    expect(find('')).toEqual([]);
  });

  it('reports each operand/operator pair once, not per occurrence', () => {
    expect(find('record.budget > 1 && record.budget > 2')).toHaveLength(1);
  });
});

describe('findUnguardedNullableOperands — one answer to "what parses" (#4812)', () => {
  // Until #4812 this module built its own bare cel-js `Environment`, with no
  // `limits`. It therefore parsed — and adjudicated — predicates the platform
  // rejects outright, holding the MORE permissive of two answers to "what can
  // be parsed". Routing through `@objectstack/formula`'s `parseCelToAst` makes
  // the two answers one.
  //
  // Note the direction, because #4812's issue body guessed the other one: the
  // hole was never "formula accepts something lint cannot parse, so lint
  // silently skips it". That is impossible by construction — `rewriteNullableTernary`
  // parses first and returns the source unchanged on failure, so it can never
  // make an unparseable source parseable (pinned in
  // `packages/formula/src/parse-cel-to-ast.test.ts`). The real divergence ran
  // the opposite way, and it was the bounds.

  /**
   * `record.budget > 100 && record.f0 + record.f1 + … + record.f299 > 0`.
   *
   * Two properties, and BOTH are load-bearing:
   *  - it is over `DEFAULT_LIMITS.maxAstNodes` (256) — 300 member accesses alone
   *    are 600 nodes — so the canonical entry will not parse it;
   *  - `record.budget > 100` is an ordering operator over an UNGUARDED nullable
   *    declared field, so a parse that DOES succeed yields exactly one finding.
   *
   * The second property is what makes the assertion below mean anything. A
   * first draft of this fixture guarded budget (`record.budget != null && …`)
   * and returned `[]` under both parses — passing because nothing was produced
   * rather than because the boundary moved. Reverse-verification caught it.
   */
  const overBounds =
    'record.budget > 100 && ' +
    Array.from({ length: 300 }, (_, i) => `record.f${i}`).join(' + ') +
    ' > 0';

  it('defers an over-bounds predicate to the gate that owns that verdict', () => {
    // The canonical entry cannot parse it — because the platform cannot either.
    expect(parseCelToAst(overBounds)).toBeNull();
    expect(find(overBounds)).toEqual([]);
  });

  it('would have judged that very predicate under the old limitless parse', () => {
    // The other half of the red/green line, asserted rather than asserted-about:
    // shrink the same shape to something within bounds and the unguarded
    // `record.budget > 100` IS reported. So the `[]` above is the bounds
    // boundary moving, not an empty walk over a tree with nothing in it.
    const sameShapeWithinBounds =
      'record.budget > 100 && ' +
      Array.from({ length: 10 }, (_, i) => `record.f${i}`).join(' + ') +
      ' > 0';
    expect(parseCelToAst(sameShapeWithinBounds)).not.toBeNull();
    expect(find(sameShapeWithinBounds).map((f) => f.operand)).toEqual(['record.budget']);
  });

  it('loses no coverage doing so — the bounds gate speaks, and loudly', () => {
    // The silence above is only correct because `validateExpression` runs at the
    // SAME call sites (`validate-expressions.ts` calls `check()` alongside
    // `checkNullGuards()`) and rejects this source with a blocking error. A
    // second, quieter finding about null guards on a predicate that can never be
    // published would be noise; once the author fixes the bounds fault the
    // null-guard verdict comes back.
    const compiled = celEngine.compile(overBounds);
    expect(compiled.ok).toBe(false);
    if (!compiled.ok) {
      expect(compiled.error.kind).toBe('bounds');
      expect(compiled.error.message).toMatch(/Exceeded maxAstNodes/i);
    }
  });

  it('still judges the same predicate once it is within bounds', () => {
    // Same shape, small enough to parse: the verdict is unchanged, so the only
    // thing #4812 moved is where the boundary sits — not what the rule decides.
    const withinBounds = 'record.f0 + record.f1 > 0 && record.budget > 100';
    expect(parseCelToAst(withinBounds)).not.toBeNull();
    expect(find(withinBounds).map((f) => f.operand)).toEqual(['record.budget']);
  });

  it('is verdict-neutral for the #3306 rewrite, which is why nothing else moved', () => {
    // The canonical entry hands this pass a rewritten AST (`cond ? dyn(x) : null`).
    // That cannot change a verdict here: the rewrite fires ONLY when exactly one
    // ternary branch is the `null` literal, and `truthGuards`/`falseGuards`
    // already prove nothing from a `null` branch — so the guard sets are
    // identical before and after, and `dyn(...)` is transparent to the operand
    // walk. Pinned on both outcomes rather than argued.
    expect(find('record.budget != null ? record.budget - 1 : null')).toEqual([]);
    // `record.owner` is not a declared nullable field here, so the condition
    // contributes nothing and the dyn-wrapped branch is the only thing judged.
    expect(find('record.owner == "acme" ? record.budget - 1 : null').map((f) => f.operand)).toEqual(
      ['record.budget'],
    );
  });
});

describe("findUnguardedNullableOperands — a flow's flattened bare names (#29026)", () => {
  // A record-triggered run spreads the record's fields to top level, nulls
  // included, so a bare `budget` IS `record.budget`. The caller names which
  // bare names are flattened fields; nothing else changes.
  const bareFields = new Set(['budget', 'score']);
  const findBare = (source: string, presumed?: ReadonlySet<string>) =>
    findUnguardedNullableOperands(source, { nullableFields, bareFields, ...(presumed ? { presumed } : {}) });

  it('rejects the unguarded bare comparison that failed the showcase run', () => {
    const findings = findBare('budget > 200000');
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ operand: 'budget', field: 'budget', operator: '>' });
  });

  it('accepts a bare `!= null` guard, and a guard on either spelling guards both', () => {
    expect(findBare('budget != null && budget > 200000')).toEqual([]);
    expect(findBare('record.budget != null && budget > 200000')).toEqual([]);
    expect(findBare('budget != null && record.budget > 200000')).toEqual([]);
    expect(findBare('budget == null || budget <= 200000')).toEqual([]);
  });

  it('still says `has()` does not guard a bare read', () => {
    const [finding] = findBare('has(record.budget) && budget > 1');
    expect(finding).toMatchObject({ operand: 'budget', hasOnlyGuard: true });
    expect(nullGuardMessage('edge', 'showcase_project', finding!, 'run-fails')).toContain(
      '`has(record.budget)` does not guard it',
    );
  });

  it('leaves a bare name the caller did not name alone (a variable, or not a field)', () => {
    // `spent` is nullable but not in `bareFields`: a declared variable of the
    // flow holds that name, and the variable wins over the flattened field.
    expect(findBare('spent > 1')).toEqual([]);
    // Without `bareFields` the gate is exactly what it was: no bare name judged.
    expect(find('budget > 200000')).toEqual([]);
  });

  it('does not read a comprehension or `cel.bind` variable as the field it shadows', () => {
    expect(findBare('[1, 2].exists(budget, budget > 1)')).toEqual([]);
    expect(findBare('cel.bind(score, 3, score > 1)')).toEqual([]);
    // …but the macro's receiver, and the bind's initialiser, are outside the binding.
    expect(findBare('[budget].exists(x, x > 1) && budget > 1').map((f) => f.operand)).toEqual(['budget']);
    expect(findBare('cel.bind(x, score + 1, x > 1)').map((f) => f.operand)).toEqual(['score']);
  });

  it('presumes what a gating predicate proved (`presumed`)', () => {
    const proved = provenNonNullKeys('budget != null && score != null', { bareFields });
    expect([...proved].sort()).toEqual(['record.budget', 'record.score']);
    expect(findBare('budget > 500000', proved)).toEqual([]);
    expect(findBare('record.score <= 3', proved)).toEqual([]);
    // Proved by only one arm of an `||` is not proved.
    const half = provenNonNullKeys('budget != null || score != null', { bareFields });
    expect(findBare('budget > 500000', half).map((f) => f.operand)).toEqual(['budget']);
  });

  it('proves nothing from a source that does not parse', () => {
    expect(provenNonNullKeys('budget != null &&', { bareFields }).size).toBe(0);
  });
});

describe('nullGuardMessage', () => {
  it('names the rule, the operand and the `!= null` fix', () => {
    const [finding] = find('has(record.end_date) && record.end_date < 5');
    const msg = nullGuardMessage("validation rule 'end_after_start'", 'showcase_project', finding);
    expect(msg).toContain("validation rule 'end_after_start'");
    expect(msg).toContain('record.end_date');
    expect(msg).toContain('showcase_project');
    expect(msg).toContain('`<`');
    expect(msg).toContain('has(record.end_date)` does not guard it');
    expect(msg).toContain(NULL_GUARD_HINT);
  });

  it("names a flow condition's real outcome: the run fails and the write lands (#29026)", () => {
    const [finding] = find('record.budget > 5');
    const msg = nullGuardMessage("flow 'f' · edge 'e2' condition", 'showcase_project', finding!, 'run-fails');
    expect(msg).toContain('the flow run fails at this condition');
    expect(msg).not.toContain('the write is rejected');
    expect(msg).toContain(NULL_GUARD_HINT);
  });

  it('names the guard that holds on an insert for a `previous.` operand, and only for one (#29491)', () => {
    const fullGuard = '`previous != null && previous.budget != null`';
    const [prior] = find('previous.budget > 5');
    for (const outcome of ['fail-closed', 'run-fails'] as const) {
      const msg = nullGuardMessage("validation rule 'r'", 'showcase_project', prior!, outcome);
      // The shared sentence stays verbatim, and the clause follows it.
      expect(msg).toContain(`${NULL_GUARD_HINT} On an insert \`previous\` is itself null`);
      expect(msg).toContain(`guard it with ${fullGuard}.`);
    }
    const [current] = find('record.budget > 5');
    expect(nullGuardMessage("validation rule 'r'", 'showcase_project', current!)).not.toContain('previous');
    const [bare] = findUnguardedNullableOperands('budget > 5', { nullableFields, bareFields: new Set(['budget']) });
    expect(nullGuardMessage('edge', 'showcase_project', bare!, 'run-fails')).not.toContain('previous');

    // The guard it names passes this gate, and is the one that evaluates on
    // an insert, where `previous` is bound to null: the `!= null` test alone
    // faults there.
    expect(find('previous != null && previous.budget != null && previous.budget > 5')).toEqual([]);
    const onInsert = (source: string) =>
      celEngine.evaluate({ dialect: 'cel', source }, { record: { budget: 1 }, extra: { previous: null } });
    expect(onInsert('previous != null && previous.budget != null && previous.budget > 5')).toMatchObject({ ok: true, value: false });
    expect(onInsert('previous.budget != null && previous.budget > 5').ok).toBe(false);
  });

  it('closes with the runtime rejection wording verbatim (one voice, two gates)', () => {
    // Lifted from `unevaluableRuleError` in
    // packages/objectql/src/validation/rule-validator.ts — if that text moves,
    // this assertion is the tripwire.
    expect(NULL_GUARD_HINT).toBe(
      "Guard it with '!= null'" +
        " — 'has(x)' does NOT do that: a declared field holding null is still PRESENT, so has(x) is true.",
    );
  });
});

/**
 * [#44585] A null test spelled on the optional read `record.?a`. Each refused
 * predicate below is run on the engine too: with `a` holding null it faults,
 * and the plain spelling beside it answers `false`.
 */
describe('a null test on the optional read guards nothing (#44585)', () => {
  const nullableFields = new Set(['a']);
  const find = (source: string) => findUnguardedNullableOperands(source, { nullableFields });
  const onEmpty = (source: string) => celEngine.evaluate({ dialect: 'cel', source }, { record: { a: null } });

  it.each([
    ['!isBlank(record.?a) && record.a > 1', '!isBlank(record.a) && record.a > 1'],
    ['isBlank(record.?a) ? false : record.a > 1', 'isBlank(record.a) ? false : record.a > 1'],
    ['record.?a != null && record.a > 1', 'record.a != null && record.a > 1'],
    ['null != record.?a && record.a > 1', 'null != record.a && record.a > 1'],
    ['!(record.?a == null || record.a <= 1)', '!(record.a == null || record.a <= 1)'],
  ])('refuses `%s`; `%s` passes', (optional, plain) => {
    expect(onEmpty(optional).ok).toBe(false);
    expect(find(optional)).toEqual([expect.objectContaining({ operand: 'record.a', field: 'a', optionalTest: true })]);
    expect(onEmpty(plain)).toMatchObject({ ok: true, value: false });
    expect(find(plain)).toEqual([]);
  });

  it('CONTROL: a plain test beside the optional one guards; `orValue` is no guard, and its default is judged (#46878)', () => {
    expect(find('!isBlank(record.?a) && record.a != null && record.a > 1')).toEqual([]);
    expect(find('record.?a.orValue(0) > 1')).toEqual([expect.objectContaining({ operand: 'record.a', operator: '>' })]);
  });

  it('an operator on the optional read itself is still found: it faults on every record', () => {
    expect(onEmpty('record.?a > 1').ok).toBe(false);
    expect(find('record.?a > 1')).toEqual([{ operand: 'record.a', field: 'a', operator: '>', hasOnlyGuard: false, optionalRead: true }]);
  });

  it('marks a negated operand as well as the optional test (#41981)', () => {
    expect(find('!isBlank(record.?a) && record.a - 1 > 0 && -record.a < 0')).toContainEqual(
      { operand: 'record.a', field: 'a', operator: '-', hasOnlyGuard: false, optionalTest: true, negated: true },
    );
  });

  it('names the plain spelling, and only where the optional one was written', () => {
    const message = (source: string) => nullGuardMessage("validation rule 'r'", 'qa_order', find(source)[0]!);
    expect(message('!isBlank(record.?a) && record.a > 1')).toContain(
      'A null test spelled `record.?a` does not guard it: the optional read is not null or blank when the field is empty. Test `record.a`.',
    );
    expect(message('record.a > 1')).not.toContain('.?');
  });

  it('[#46194] never advises `!= null` for an operator on the optional read, and names both ways out; `.orValue()` is not one (#46878)', () => {
    const message = (source: string) => nullGuardMessage("validation rule 'r'", 'qa_order', find(source)[0]!);
    for (const source of ['record.?a > 1', '1 < record.?a', '-record.?a < 0']) {
      expect(message(source), source).not.toContain(NULL_GUARD_HINT);
      expect(message(source), source).toContain('the plain read `record.a` behind its guard: `has(record.a) && record.a != null && (…)`');
      expect(message(source), source).toContain('`coalesce(record.a, <default>)`');
      expect(message(source), source).toContain('`record.?a.orValue(<default>)` does not repair it');
    }
    // `has(previous.a)` is false on an insert, so the `previous` clause is not owed.
    expect(message('previous.?a > 1')).toContain('`has(previous.a) && previous.a != null && (…)`');
    expect(message('previous.?a > 1')).not.toContain('On an insert');
    expect(find('has(previous.a) && previous.a != null && previous.a > 1')).toEqual([]);
    // Still found and still dropped where it was before.
    expect(find('record.a != null && record.?a > 1')).toEqual([]);
  });

  it('[#46194] a plain read keeps its message byte for byte, beside an optional read of the same field too', () => {
    const plain =
      "validation rule 'r' applies `>` to `record.a`, which 'qa_order' declares as nullable (no `required: true`, no " +
      '`defaultValue`). At runtime the operand is null, CEL has no `>` overload for null, and the whole predicate aborts — ' +
      'so the rule enforces nothing and the write is rejected fail-closed (a predicate that cannot evaluate refuses the ' +
      'write rather than being skipped). The predicate compares a value that is null. ' + NULL_GUARD_HINT;
    const messages = (source: string) => find(source).map((f) => nullGuardMessage("validation rule 'r'", 'qa_order', f));
    expect(messages('record.a > 1')).toEqual([plain]);
    expect(messages('record.?a > 1 || record.a > 1')).toEqual([expect.stringContaining('an optional read'), plain]);
  });

  it('proves nothing in a flow start condition either', () => {
    expect([...provenNonNullKeys('!isBlank(record.?a)', {})]).toEqual([]);
    expect([...provenNonNullKeys('!isBlank(record.a)', {})]).toEqual(['record.a']);
  });
});

/**
 * [#41833] The decision procedure for a hop through a nullable reference: the
 * engine resolves every one-hop read before it evaluates the predicate, and
 * refuses the write with the reference empty ("no single related record")
 * whichever operator reads it. Only an enclosing `conditional`'s `when` guards.
 */
describe('findUnguardedNullableHops — a hop through a nullable reference (#41833)', () => {
  const nullableReferences = new Map([['parent', { nullable: true, injected: false }], ['owner_id', { nullable: true, injected: true }]]);
  const hops = (source: string, presumed?: Set<string>) =>
    findUnguardedNullableHops(source, { nullableReferences, ...(presumed ? { presumed } : {}) });

  it('finds the hop whichever operator reads it — ordering, equality, `has()`', () => {
    for (const source of ["record.parent.name > 'a'", "record.parent.name == 'x'", "record.parent.name != 'x'", 'has(record.parent.name)']) {
      expect(hops(source), source).toEqual([{ field: 'parent', columns: ['name'], injected: false }]);
    }
  });

  it('names every column read through the reference, and an injected one as injected', () => {
    expect(hops("record.parent.name == 'x' && record.parent.kind == 'y'")).toEqual([{ field: 'parent', columns: ['kind', 'name'], injected: false }]);
    expect(hops("record.owner_id.name > 'a'")).toEqual([{ field: 'owner_id', columns: ['name'], injected: true }]);
  });

  it('CONTROL — a reference the index does not carry (required, or no reference at all) is not judged', () => {
    expect(hops("record.account.name > 'a'")).toEqual([]);
  });

  it('CONTROL — a guard the enclosing `when` proves on this branch', () => {
    expect(hops("record.parent.name > 'a'", new Set(['record.parent']))).toEqual([]);
    expect(hops("record.parent.name > 'a' && record.owner_id.name == 'x'", new Set(['record.parent']))).toEqual([
      { field: 'owner_id', columns: ['name'], injected: true },
    ]);
  });

  it('leaves a reference read as a value too, or more than one hop deep, to the traversal checks', () => {
    expect(hops("record.parent != null && record.parent.name > 'a'")).toEqual([]);
    expect(hops("record.parent.owner.email == 'x'")).toEqual([]);
  });

  it('answers nothing for a source that does not parse', () => {
    expect(hops('record.parent.name >')).toEqual([]);
  });
});

/**
 * [#43493] The operator null guard one hop out. Every row below was measured on
 * the engine with the reference set and the related `amount` empty: the found
 * ones refused the write as unevaluable, the silent ones judged or saved it.
 */
describe('findUnguardedNullableHops — an operator on a nullable field of the referenced record (#43493)', () => {
  const target = { object: 'qa_invoice', nullableFields: new Set(['amount']) };
  const references = new Map<string, HopReference>([
    ['invoice', { nullable: false, injected: false, target }],
    ['draft', { nullable: true, injected: false, target }],
    ['elsewhere', { nullable: false, injected: false }],
  ]);
  const judge = (source: string, ...presumed: string[]) =>
    findUnguardedNullableHops(source, { nullableReferences: references, presumed: new Set(presumed) });
  const found = (source: string, ...presumed: string[]) =>
    judge(source, ...presumed).map((f) => ('operand' in f ? `${f.operand.operator} ${f.operand.operand}` : `hop ${f.field}`));

  it.each([
    ['record.total > record.invoice.amount', ['> record.invoice.amount']],
    ['record.invoice.amount + 1 > 5', ['+ record.invoice.amount']],
    ['-record.invoice.amount < 0', ['- record.invoice.amount']],
    ["record.total > record.invoice['amount']", ['> record.invoice.amount']],
    ['has(record.invoice.amount) && record.total > record.invoice.amount', ['> record.invoice.amount']],
    ['record.total > 1 && record.total > record.invoice.amount || record.invoice.amount != null', ['> record.invoice.amount']],
  ])('finds %s', (source, expected) => {
    expect(found(source)).toEqual(expected);
  });

  it.each([
    'record.invoice.amount != null && record.total > record.invoice.amount',
    "record.invoice['amount'] != null && record.total > record.invoice.amount",
    '!isBlank(record.invoice.amount) && record.total > record.invoice.amount',
    'record.invoice.amount == null || record.total > record.invoice.amount',
    'record.total == record.invoice.amount',
    'record.total > coalesce(record.invoice.amount, 0)',
    'record.total > record.invoice.floor',
  ])('CONTROL — a guard, an operator with a null answer, or a field the target always fills: %s', (source) => {
    expect(found(source)).toEqual([]);
  });

  it('CONTROL — an enclosing `when` that proves the field; one that proves the reference alone does not', () => {
    expect(found('record.total > record.invoice.amount', 'record.invoice.amount')).toEqual([]);
    expect(found('record.total > record.draft.amount', 'record.draft')).toEqual(['> record.draft.amount']);
  });

  it('stays silent where the target object is not at hand', () => {
    expect(found('record.total > record.elsewhere.amount')).toEqual([]);
  });

  it('leaves the reads the engine refuses whole, and the optional spelling no `!= null` repairs, alone', () => {
    expect(found('record.total > record.invoice.owner.rank')).toEqual([]);
    expect(found('record.invoice != null && record.total > record.invoice.amount')).toEqual([]);
    expect(found('record.total > record.invoice.?amount')).toEqual([]);
    expect(found('record.total > previous.invoice.amount')).toEqual([]);
  });

  it('an unproven nullable reference earns its own finding besides, and the message names both guards', () => {
    const all = judge('record.total > record.draft.amount');
    expect(found('record.total > record.draft.amount')).toEqual(['hop draft', '> record.draft.amount']);
    const both = nullableHopMessage("validation rule 'r'", 'qa_pay', all[1]!, 'fail-closed');
    expect(both).toContain("applies `>` to `record.draft.amount`, which 'qa_invoice' declares as nullable");
    expect(both).toContain('`record.draft.amount != null && ...`');
    expect(both).toContain('whose `when` is `record.draft != null`');
    const one = nullableHopMessage("validation rule 'r'", 'qa_pay', judge('record.total > record.invoice.amount')[0]!, 'fail-closed');
    expect(one).toContain('`record.invoice.amount != null && ...`');
    expect(one).not.toContain('conditional');
  });
});

describe('enclosingGuardKeys — what an enclosing `conditional` proves on each branch (#41833)', () => {
  it('`then` under `!= null`, `otherwise` under `== null`', () => {
    expect([...enclosingGuardKeys([{ whenSource: 'record.parent != null', branch: 'then' }])]).toEqual(['record.parent']);
    expect([...enclosingGuardKeys([{ whenSource: 'record.parent == null', branch: 'otherwise' }])]).toEqual(['record.parent']);
  });

  it('CONTROL — the other branch, `has()` and a hop test prove nothing', () => {
    expect([...enclosingGuardKeys([{ whenSource: 'record.parent != null', branch: 'otherwise' }])]).toEqual([]);
    expect([...enclosingGuardKeys([{ whenSource: 'has(record.parent)', branch: 'then' }])]).toEqual([]);
    // [#43493] A hop test proves the related field, never the reference.
    expect([...enclosingGuardKeys([{ whenSource: 'record.parent.id != null', branch: 'then' }])]).toEqual(['record.parent.id']);
  });

  it('holds every level down the chain together', () => {
    const keys = enclosingGuardKeys([
      { whenSource: 'record.parent != null', branch: 'then' },
      { whenSource: 'record.owner_id == null', branch: 'otherwise' },
    ]);
    expect([...keys].sort()).toEqual(['record.owner_id', 'record.parent']);
  });

  it('[#44269] a test of the optional read `record.?a` proves nothing, a plain one still does', () => {
    const keys = (whenSource: string) => [...enclosingGuardKeys([{ whenSource, branch: 'then' }])];
    expect(keys('!isBlank(record.?a)')).toEqual([]);
    expect(keys('record.?a != null')).toEqual([]);
    expect([...enclosingGuardKeys([{ whenSource: 'isBlank(record.?a)', branch: 'otherwise' }])]).toEqual([]);
    expect(keys('!isBlank(record.a)')).toEqual(['record.a']);
    // Each root is its own key.
    expect(keys('previous.a != null')).toEqual(['previous.a']);
  });
});

describe('nullableHopMessage (#41833)', () => {
  const declared = { field: 'parent', columns: ['name'], injected: false };
  it('names the reference, the refusal, and both repairs for a declared reference', () => {
    const m = nullableHopMessage("validation rule 'r'", 'qa_order', declared, 'fail-closed');
    expect(m).toContain("validation rule 'r' reads 'name' through `record.parent`");
    expect(m).toContain('no single related record');
    expect(m).toContain('make it the `then` of a `conditional` rule whose `when` is `record.parent != null`');
    expect(m).toContain('make `parent` required (`required: true`)');
  });

  it('offers no `required` repair for an injected reference, and names the skip for an advisory rule', () => {
    const m = nullableHopMessage("validation rule 'r'", 'qa_order', { field: 'owner_id', columns: ['name'], injected: true }, 'fail-open');
    expect(m).toContain('a reference the platform injects');
    expect(m).not.toContain('required: true`)');
    expect(m).toContain('it is advisory, so the write proceeds');
  });

  // [#41950] Which repair keeps today's behaviour flips with the outcome, and
  // `required` also refuses writes the rule never sees.
  const conditionalAccepts = /the `conditional` starts accepting that write, with the rule skipped/i;
  const conditionalKeeps = /The `conditional` keeps today's behaviour, where that write proceeds/;
  const requiredKeeps = "`required: true` keeps today's refusal of an empty `parent`";
  const requiredStarts = '`required: true` starts refusing it';
  const requiredReach = 'where this rule does not run (another event, a branch its `when` does not pick, an inactive rule)';

  it.each([
    ['fail-closed', conditionalAccepts, conditionalKeeps, requiredKeeps, requiredStarts],
    ['fail-open', conditionalKeeps, conditionalAccepts, requiredStarts, requiredKeeps],
  ] as const)('%s, declared: says what each repair does to the empty-reference write, and the reach of `required`', (outcome, conditional, notConditional, required, notRequired) => {
    const m = nullableHopMessage("validation rule 'r'", 'qa_order', declared, outcome);
    expect(m).toMatch(conditional);
    expect(m).not.toMatch(notConditional);
    expect(m).toContain(required);
    expect(m).not.toContain(notRequired);
    expect(m).toContain(requiredReach);
  });

  it.each([
    ['fail-closed', conditionalAccepts, conditionalKeeps],
    ['fail-open', conditionalKeeps, conditionalAccepts],
  ] as const)('%s, injected: says what the `conditional` does, and never offers `required` in any wording', (outcome, conditional, notConditional) => {
    const m = nullableHopMessage("validation rule 'r'", 'qa_order', { field: 'owner_id', columns: ['name'], injected: true }, outcome);
    expect(m).toMatch(conditional);
    expect(m).not.toMatch(notConditional);
    expect(m).not.toMatch(/requir/i);
  });
});
