import { describe, it, expect } from 'vitest';
import {
  validateExpression,
  type ExprSchemaHint,
  introspectScope,
  expectedDialect,
  inferExpressionType,
  nearestName,
  CEL_STDLIB_FUNCTIONS,
} from './validate';
import { buildEnv, celEngine, firstUndeclaredReference, SCOPE_ROOTS } from './cel-engine';
import { compileCelToFilter } from './cel-to-filter';

describe('validateExpression (ADR-0032)', () => {
  describe('predicates (CEL)', () => {
    it('accepts a valid bare-CEL predicate', () => {
      const r = validateExpression('predicate', 'record.rating >= 4');
      expect(r.ok).toBe(true);
      expect(r.errors).toHaveLength(0);
    });

    it('rejects the #1491 brace-in-CEL form with a corrective message', () => {
      const r = validateExpression('predicate', '{record.rating} >= 4');
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toMatch(/map literal|bare reference|template brace/i);
      expect(r.errors[0].message).toContain('record.rating');
      expect(r.errors[0].source).toBe('{record.rating} >= 4');
    });

    it('rejects a CEL envelope placed in a template-only role', () => {
      const r = validateExpression('template', { dialect: 'cel', source: 'record.x' });
      expect(r.ok).toBe(false);
    });

    it('accepts an empty/absent expression (no-op)', () => {
      expect(validateExpression('predicate', '').ok).toBe(true);
      expect(validateExpression('predicate', null).ok).toBe(true);
    });

    // #1877 — a predicate calling an UNKNOWN function (e.g. `PRIOR()`, a typo'd
    // `isBlnk()`) must be rejected at build/registration, not silently accepted
    // and then no-op the flow at runtime. cel-js's type checker reports these as
    // `found no matching overload`; the engine surfaces them as an invalid CEL
    // predicate.
    it('rejects an unknown function call (#1877)', () => {
      const r = validateExpression('predicate', 'PRIOR(status) != "promoted"');
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toMatch(/invalid CEL predicate/i);
      expect(r.errors[0].message).toMatch(/overload|PRIOR/);
    });

    it('rejects an unknown function even when guarded by a short-circuit (#1877)', () => {
      const r = validateExpression('predicate', 'status == "promoted" && PRIOR(status) != "promoted"');
      expect(r.ok).toBe(false);
    });

    it('still accepts a registered stdlib function (isBlank)', () => {
      expect(validateExpression('predicate', '!isBlank(record.target_channels)').ok).toBe(true);
    });

    // #13594 — the RECEIVER/member-call form of an unknown function had NO pin
    // anywhere in this package. Every unknown-function pin written for #1877 —
    // the two above, plus `celEngine.compile`'s and the fault-classification
    // suite's — spells the call as a GLOBAL one (`PRIOR(...)`, `size(1)`). A
    // regression that lost only the receiver arm of cel-js's type check would
    // therefore have kept this whole suite green while `validateExpression`
    // passed a predicate the runtime then faults on, and on the ObjectUI action
    // surfaces that fault is fail-CLOSED and near-silent:
    // `ActionEngine.getActionsForLocation` and `DeclaredActionsBar` both
    // evaluate with `throwOnError: true` and HIDE the action — for every user,
    // including ones who hold the grant — leaving one deduped `console.warn` as
    // the only signal. A plausible-looking function name that does not exist is
    // exactly what a generator invents, so the half with no pin was the half an
    // AI-authored app is most likely to hit.
    //
    // MEASURED while writing these, on the source tree AND on the published
    // `@objectstack/formula@17.2.0` / `@marcbachmann/cel-js@8.0.0` that #13594
    // names: BOTH call forms are already rejected at this entry point, and
    // `upper('a')` is still clean. #13594's table (`validate.ok= true` for both)
    // did not reproduce here. The surface that does accept them is
    // `@objectstack/lint`'s `validate-visibility-predicates`, which stays
    // parse-only by a maintainer ruling and carries its own pin for that. These
    // cases exist so that measured verdict cannot quietly stop being true.
    it('rejects an unknown method in the receiver/member-call form (#13594)', () => {
      const r = validateExpression('predicate', "record.x.nosuchmethod('a')");
      expect(r.ok).toBe(false);
      expect(r.errors).toHaveLength(1);
      expect(r.errors[0].message).toMatch(/invalid CEL predicate/i);
      // cel-js names the RECEIVER's static type, not the source spelling, so the
      // author sees `dyn.nosuchmethod`. Pinned as the author sees it — the same
      // `found no matching overload` vocabulary the runtime fault uses, which is
      // what makes publish time and run time read as one system.
      expect(r.errors[0].message).toContain("found no matching overload for 'dyn.nosuchmethod(string)'");
      expect(r.errors[0].source).toBe("record.x.nosuchmethod('a')");
      expect(r.warnings).toHaveLength(0);
    });

    it('rejects an invented method on the canonical user root (#13594)', () => {
      // RE-POINTED, not deleted (batch #147 item 5, letter A). The structural
      // property is unchanged — `current_user` is a declared SCOPE_ROOT, so a
      // method call hung off it is NOT caught as an unbound root and only the
      // unknown call catches it — but the EXAMPLE had to move: `can` is a
      // registered receiver method now, so it is no longer invented. A plausible
      // neighbour that still is carries the case.
      const r = validateExpression('predicate', 'current_user.canApprove(record, "read")');
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toContain('found no matching overload');
      expect(r.errors[0].message).toContain('canApprove');
    });

    it('ACCEPTS `current_user.can(object, verb)` — the objectui#4421 predicate, now registered', () => {
      // The control that makes the re-pointing above a reading rather than a
      // move: the exact authored shape the card came from validates clean.
      // Until this landed the validator refused it while the publish gate for
      // view predicates accepted it — a gate and a runtime disagreeing about one
      // name (#13594). Both say the same thing about `can` now.
      const r = validateExpression('predicate', 'current_user.can(record, "read")');
      expect(r.ok).toBe(true);
      expect(r.errors).toHaveLength(0);
    });

    it('the global form rejects and the stdlib control stays clean (#13594)', () => {
      // Both directions in ONE case, deliberately. A pin asserting only the
      // rejection stays green under a change that rejects EVERY call — which
      // would close the hole by breaking every authored predicate instead.
      const bogus = validateExpression('predicate', 'totallyBogusFn(1,2)');
      expect(bogus.ok).toBe(false);
      expect(bogus.errors[0].message).toContain("found no matching overload for 'totallyBogusFn(int, int)'");

      const control = validateExpression('predicate', "upper('a')");
      expect(control.ok).toBe(true);
      expect(control.errors).toHaveLength(0);
      expect(control.warnings).toHaveLength(0);
    });
  });

  // #7073 — the trailer used to be undifferentiated: EVERY `celEngine.compile`
  // refusal, bounds included, ended with the dialect prescription
  // "`predicate`s are bare CEL (e.g. `record.rating >= 4`)". For a
  // syntactically perfect but over-budget expression that sentence is advice
  // that cannot succeed — the source IS bare CEL — and an author who follows
  // the last sentence they were handed (an LLM author above all) rewrites the
  // dialect and regresses.
  //
  // Both directions are pinned, deliberately. A test asserting only "the
  // bounds message changed" would stay green on a fix that ALSO stripped the
  // dialect trailer from genuine dialect faults, i.e. that shrank the refusal
  // surface while appearing to widen it.
  describe('bounds vs dialect: the prescription follows the fault class (#7073)', () => {
    /** 80-term conjunction — the escalation's `maxAstNodes` shape (#6833's fixture). */
    const OVER_AST_NODES = Array.from({ length: 80 }, (_, i) => `record.f${i} == ${i}`).join(' && ');
    /** 60-level parenthesis nest — `maxDepth`. Counts recursion that leaves no AST node. */
    const OVER_DEPTH = `${'('.repeat(60)}record.a${')'.repeat(60)} == 1`;
    /** 200-element list literal — `maxListElements`. */
    const OVER_LIST = `record.id in [${Array.from({ length: 200 }, (_, i) => `'u${i}'`).join(',')}]`;

    /** The byte-for-byte dialect trailer, per role. Must survive on dialect faults. */
    const dialectTrailer = (role: 'predicate' | 'value') =>
      ` — ${role}s are bare CEL (e.g. \`record.rating >= 4\`).`;

    describe.each([
      { name: 'maxAstNodes (80-term conjunction)', source: OVER_AST_NODES, limit: 'maxAstNodes' },
      { name: 'maxDepth (60-level nest)', source: OVER_DEPTH, limit: 'maxDepth' },
      { name: 'maxListElements (200-element list)', source: OVER_LIST, limit: 'maxListElements' },
    ])('an over-budget but valid CEL $name', ({ source, limit }) => {
      it('is refused, names the exceeded bound and its value, and never says "bare CEL"', () => {
        const r = validateExpression('predicate', source);
        expect(r.ok).toBe(false);
        expect(r.errors).toHaveLength(1);
        const { message } = r.errors[0];
        // The front half — cel-js's own reason — was always right; keep it.
        expect(message).toMatch(/^invalid CEL predicate:/);
        expect(message).toMatch(/Exceeded/);
        // The bound is NAMED with the platform's value for it.
        expect(message).toContain(`\`${limit}\` budget (limit `);
        // …and the prescription is a size prescription, not a dialect one.
        expect(message).toMatch(/SIZE fault, not a dialect mistake/);
        expect(message).toMatch(/Shrink it/);
        // ⛔ The defect itself: the dialect trailer must NOT reach this class.
        expect(message).not.toContain(dialectTrailer('predicate'));
        expect(message).not.toMatch(/bare CEL/);
      });

      it('applies to the `value` role too — one producer, all ~10 slots', () => {
        const r = validateExpression('value', source);
        expect(r.ok).toBe(false);
        expect(r.errors[0].message).toMatch(/^invalid CEL value:/);
        expect(r.errors[0].message).toMatch(/SIZE fault, not a dialect mistake/);
        expect(r.errors[0].message).not.toContain(dialectTrailer('value'));
      });
    });

    // The flipped pin. The refusal surface may never shrink: a genuine dialect
    // or syntax fault keeps the ADR-0032 §1d trailer, byte for byte.
    it.each([
      { name: 'an unterminated comparison', source: 'record.stage ==' },
      { name: 'a stray token', source: 'record.stage @@ "won"' },
      { name: 'a SQL-dialect predicate', source: "stage = 'won' AND rating >= 4" },
    ])('keeps the dialect trailer verbatim on $name', ({ source }) => {
      const r = validateExpression('predicate', source);
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toContain(dialectTrailer('predicate'));
      expect(r.errors[0].message).not.toMatch(/SIZE fault/);
    });

    it('keeps the #1491 braces hint on a brace fault (it outranks no bounds fault)', () => {
      const r = validateExpression('predicate', '{record.rating} >= 4');
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toMatch(/template brace was used inside a CEL expression/);
      expect(r.errors[0].message).not.toMatch(/SIZE fault/);
    });

    it('offers no split remedy without a caveat — combination semantics differ per slot', () => {
      // PR #6831's RLS sentence ("splitting the top-level `&&` widens the
      // grant") is TRUE for a security predicate and wrong-to-meaningless for a
      // formula value. This shared producer therefore ships the caveat, not the
      // slot-specific claim.
      const message = validateExpression('predicate', OVER_AST_NODES).errors[0].message;
      expect(message).toMatch(/changes how they combine at this authoring site/);
      expect(message).not.toMatch(/widen|grant|permission/i);
    });
  });

  // #13821 — the second leg of #7073. An unknown-function refusal is graded
  // `type` by the engine's own `check()`, so before this it fell through to
  // `bracesHint` (null, no brace) and out to the dialect trailer: "predicates
  // are bare CEL" handed to an author whose source already IS bare CEL and
  // parses fine. The guard itself was and stays correct — only the sentence the
  // author is told to act on was wrong.
  //
  // These assert the SPECIFIC prescription, not merely that an error fires; an
  // error already fired before the repair. And the `bounds` control below is
  // load-bearing: it proves a new class was routed rather than the shared tail
  // replaced for everyone.
  describe('unknown function vs dialect: the prescription follows the fault class (#13821)', () => {
    const dialectTrailer = (role: 'predicate' | 'value') =>
      ` — ${role}s are bare CEL (e.g. \`record.rating >= 4\`).`;

    it.each([
      { name: 'a receiver call', source: "record.x.nosuchmethod('a')", fn: 'nosuchmethod' },
      { name: 'a bare call', source: 'totallyBogusFn(1,2)', fn: 'totallyBogusFn' },
      { name: 'a call nested in a conjunction', source: "record.a == 1 && zzzznope(record.b)", fn: 'zzzznope' },
      { name: 'a receiver-only cel-js name used bare', source: "split(record.name, ',') == ['a']", fn: 'split' },
    ])('names the unresolvable function and points at the callable set — $name', ({ source, fn }) => {
      const r = validateExpression('predicate', source);
      expect(r.ok).toBe(false);
      expect(r.errors).toHaveLength(1);
      const { message } = r.errors[0];
      // The front half — cel-js's own vocabulary, matching the runtime fault — is kept.
      expect(message).toMatch(/^invalid CEL predicate: found no matching overload for /);
      // The prescription NAMES the function that did not resolve…
      expect(message).toContain(`\`${fn}\` is not a callable name here`);
      expect(message).toMatch(/NAME fault, not a dialect mistake/);
      // …and points at the callable set, via the introspection API that publishes it.
      expect(message).toContain('`introspectScope`');
      expect(message).toContain('`CEL_STDLIB_FUNCTIONS`');
      // ⛔ The defect itself: the dialect trailer must NOT reach this class.
      expect(message).not.toContain(dialectTrailer('predicate'));
      expect(message).not.toMatch(/bare CEL/);
    });

    it('applies to the `value` role too — one producer, all ~10 slots', () => {
      const r = validateExpression('value', 'nosuchfn(1)');
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toMatch(/^invalid CEL value:/);
      expect(r.errors[0].message).toContain('`nosuchfn` is not a callable name here');
      expect(r.errors[0].message).not.toContain(dialectTrailer('value'));
    });

    // ⛔ The message may never state how many functions the catalog holds: what
    // the catalog contains is being adjudicated separately, and a sentence
    // asserting a count would be falsified by that ruling without failing here.
    it('refers to the callable set without asserting its size', () => {
      const message = validateExpression('predicate', 'totallyBogusFn(1,2)').errors[0].message;
      expect(message).not.toMatch(/\b\d+\s+(?:functions|names|entries)\b/);
    });

    // did-you-mean is measured dangerous, so both directions are pinned. The
    // threshold is the whole safety argument; either case flipping is a
    // regression, not a tuning.
    describe('did-you-mean is thresholded (both measured cases pinned)', () => {
      it('suggests on a real typo: `isBlnk` → `isBlank`', () => {
        const message = validateExpression('predicate', 'isBlnk(record.name)').errors[0].message;
        expect(message).toContain('`isBlnk` is not a callable name here');
        expect(message).toContain('Did you mean `isBlank`?');
      });

      it('stays SILENT on a distant match: `can` must never be answered with `min`', () => {
        // `nearestName('can', CEL_STDLIB_FUNCTIONS)` is `'min'` — two edits on a
        // three-character name, a jump from a permission verb to a numeric
        // function. Worse than silence: an author who takes it writes
        // `min(object, verb)`.
        //
        // RE-POINTED from the receiver form to the BARE one (batch #147 item 5,
        // letter A). `can` is registered RECEIVER-ONLY now, so
        // `current_user.can(…)` type-checks and no longer reaches this arm —
        // while `can(object, verb)` still faults and still lands here, which is
        // precisely the case this hint's wording was written for: the name is
        // not callable HERE (it is one of the receiver-only names the catalog
        // does not advertise), and the catalog is still the wrong place to look
        // for a neighbour. The hazard is identical and the sentence is now
        // literally true instead of merely useful.
        const message = validateExpression('predicate', 'can(object, verb)').errors[0].message;
        expect(message).toContain('`can` is not a callable name here');
        expect(message).not.toMatch(/Did you mean/);
        expect(message).not.toMatch(/`min`/);
      });

      it('…and the receiver form it moved OFF is clean — the control for that move', () => {
        // Without this the case above would keep passing if `can` had never been
        // registered at all, which is the whole thing the re-pointing asserts.
        expect(validateExpression('predicate', 'current_user.can(object, verb)').ok).toBe(true);
      });

      it('leaves the shared `nearestName` budget alone — this class narrows locally', () => {
        // The hazard is this catalog's, not the heuristic's: field-name
        // suggestions keep the shared budget. If this ever stops answering
        // `'min'`, the local threshold is no longer the thing protecting the
        // message and the pin above has quietly become vacuous.
        expect(nearestName('can', CEL_STDLIB_FUNCTIONS)).toBe('min');
        expect(nearestName('isBlnk', CEL_STDLIB_FUNCTIONS)).toBe('isBlank');
      });
    });

    // The flipped pins. The refusal surface may never shrink, and this arm may
    // never speak for faults it cannot name.
    it('keeps the dialect trailer on a real function given arguments no overload accepts', () => {
      // Same cel-js message SHAPE, different fault: `upper` exists. Calling it
      // "not a callable name" would replace a useless sentence with a false one.
      const r = validateExpression('predicate', 'upper(1, 2)');
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toMatch(/found no matching overload for 'upper\(int, int\)'/);
      expect(r.errors[0].message).toContain(dialectTrailer('predicate'));
      expect(r.errors[0].message).not.toMatch(/NAME fault/);
    });

    it.each([
      { name: 'an operator type mismatch', source: "1 + 'a'" },
      { name: 'a ternary branch mismatch', source: "record.rating >= 4 ? 1 : 'x'" },
    ])('keeps the dialect trailer on a `type` fault that names no call — $name', ({ source }) => {
      const r = validateExpression('predicate', source);
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toContain(dialectTrailer('predicate'));
      expect(r.errors[0].message).not.toMatch(/NAME fault/);
    });

    it('leaves the `bounds` prescription untouched — a new class was routed, not the shared tail replaced', () => {
      const overBudget = Array.from({ length: 80 }, (_, i) => `record.f${i} == ${i}`).join(' && ');
      const message = validateExpression('predicate', overBudget).errors[0].message;
      expect(message).toMatch(/SIZE fault, not a dialect mistake/);
      expect(message).toMatch(/Shrink it/);
      expect(message).not.toMatch(/NAME fault/);
    });
  });

  // #14203 — the third leg of #7073 / #13821. A bare-callable stdlib name
  // written as a METHOD (`record.name.upper()`) is refused correctly and then
  // handed the dialect trailer, which cannot succeed: the source already IS
  // bare CEL and parses fine. #13821's arm stays silent here by design — the
  // name is right, so calling `upper` "not a callable name" would replace a
  // useless sentence with a false one — which left this class with no
  // prescription at all until now.
  //
  // The fence is catalog membership PLUS the environment's own record of the
  // receiver form, never the call shape alone. Each negative below is one class
  // that keying on shape alone would have swallowed, and the `upper(record.name)`
  // control makes the pair a pair: the prescription this arm hands out has to
  // type-check, or the repair is another sentence that cannot succeed.
  describe('receiver call vs dialect: a bare-callable name written as a method (#14203)', () => {
    const dialectTrailer = (role: 'predicate' | 'value') =>
      ` — ${role}s are bare CEL (e.g. \`record.rating >= 4\`).`;

    it.each([
      { name: "the card's own shape", source: 'record.name.upper()', fn: 'upper', spelling: 'upper(record.name)' },
      { name: 'a nested receiver chain', source: 'record.owner.name.lower()', fn: 'lower', spelling: 'lower(record.owner.name)' },
      { name: 'a call inside a conjunction', source: "record.a == 1 && record.name.upper() == 'X'", fn: 'upper', spelling: 'upper(record.name)' },
      { name: 'a non-string stdlib function', source: 'record.due.daysFromNow()', fn: 'daysFromNow', spelling: 'daysFromNow(record.due)' },
    ])('prescribes the bare call assembled from the SOURCE — $name', ({ source, fn, spelling }) => {
      const r = validateExpression('predicate', source);
      expect(r.ok).toBe(false);
      expect(r.errors).toHaveLength(1);
      const { message } = r.errors[0];
      // The front half — cel-js's own vocabulary, matching the runtime fault — is kept.
      expect(message).toMatch(/^invalid CEL predicate: found no matching overload for /);
      expect(message).toContain(`\`${fn}\` is callable bare, not as a method`);
      expect(message).toMatch(/CALL-SHAPE fault, not a dialect mistake/);
      // The spelling comes from the SOURCE: cel-js's message names the receiver's
      // TYPE (`dyn.upper()`), so `record.name` exists nowhere in the fault text.
      expect(message).toContain(`Write \`${spelling}\` instead.`);
      // ⛔ The defect itself: the dialect trailer must NOT reach this class…
      expect(message).not.toContain(dialectTrailer('predicate'));
      expect(message).not.toMatch(/bare CEL/);
      // …and this is not #13821's class, whose sentence would be false here.
      expect(message).not.toMatch(/NAME fault/);
    });

    it('applies to the `value` role too — one producer, all ~10 slots', () => {
      const r = validateExpression('value', 'record.name.lower()');
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toMatch(/^invalid CEL value:/);
      expect(r.errors[0].message).toContain('Write `lower(record.name)` instead.');
      expect(r.errors[0].message).not.toContain(dialectTrailer('value'));
    });

    // A prescription that cannot be DERIVED must not be invented — inventing one
    // would repeat, one level up, the defect this card is about. The receiver
    // still gets NAMED (the function and its call shape), just not spelled.
    it.each([
      { name: 'an indexed receiver', source: 'record.tags[0].upper()' },
      { name: 'a parenthesised expression', source: '(record.a + record.b).upper()' },
      { name: 'a string literal', source: "'literal'.upper()" },
      { name: 'a chain that starts with an index — the near-miss', source: 'record.x[0].name.upper()' },
    ])('falls back to the call SHAPE when the receiver is not a plain chain — $name', ({ source }) => {
      const message = validateExpression('predicate', source).errors[0].message;
      expect(message).toContain('`upper` is callable bare, not as a method');
      expect(message).toContain('Write `upper(…)` with the receiver as its first argument instead.');
      // ⛔ No fabricated spelling. `record.x[0].name.upper()` is the measured
      // near-miss: `name` is a plain chain, and it is not the receiver.
      expect(message).not.toMatch(/Write `[A-Za-z_$][\w$]*\([^…)]/);
      expect(message).not.toContain(dialectTrailer('predicate'));
    });

    // The exclusion is MEASURED, not remembered. Catalog membership alone would
    // answer `record.name.contains()` — an arity fault on a legitimate receiver
    // call — with "write `contains(record.name)`", which faults just as hard.
    it('pins the advertised names the environment ALSO registers as receiver methods', () => {
      const definitions = (
        buildEnv(() => new Date(0)) as unknown as {
          getDefinitions(): { functions: Array<{ name: string; receiverType: string | null }> };
        }
      ).getDefinitions().functions;
      const receiverRegistered = new Set(
        definitions.filter((fn) => fn.receiverType != null).map((fn) => fn.name),
      );
      expect(
        CEL_STDLIB_FUNCTIONS.filter((fn) => receiverRegistered.has(fn)).sort(),
        'a name crossing this line moves it between the two classes below — ' +
          'the arm keys on it, so re-derive both before making this green',
      ).toEqual(['contains', 'endsWith', 'matches', 'size', 'startsWith', 'string', 'trim']);
      // …and the arm's own class is real on the other side of the line.
      expect(receiverRegistered.has('upper')).toBe(false);
    });

    // ⛔ Negative, class 1: what must stay VALID. `split`/`map`/`getFullYear`
    // are correct ONLY after a dot, so they never reach this arm at all — and
    // the last row proves the prescription itself type-checks.
    it.each([
      ["record.name.split(',')", 'a receiver-ONLY name, correctly written as a method'],
      ['record.dates.map(d, d)', 'a comprehension macro'],
      ['record.created.getFullYear()', 'a receiver-only date accessor'],
      ["record.name.contains('x')", 'a BOTH-forms name, correctly written as a method'],
      ['record.name.trim()', 'the same, with no arguments'],
      ['upper(record.name)', 'THE PRESCRIPTION THIS ARM HANDS OUT — it must type-check'],
    ])('%s stays valid and never reaches this arm (%s)', (source) => {
      expect(validateExpression('predicate', source).ok).toBe(true);
    });

    // ⛔ Negative, class 2: a `type` fault this arm may not speak for keeps the
    // trailer it has today, byte for byte.
    it.each([
      { name: 'a BOTH-forms name faulting on ARITY, not on shape', source: 'record.name.contains()' },
      { name: 'the same for `startsWith`', source: 'record.name.startsWith()' },
      { name: 'the same for `matches`', source: 'record.n.matches()' },
      { name: 'a bare-callable name called BARE with wrong arguments', source: 'upper(1, 2)' },
      { name: 'an operator type mismatch — no call in it at all', source: "1 + 'a'" },
    ])('keeps the dialect trailer — $name', ({ source }) => {
      const r = validateExpression('predicate', source);
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toContain(dialectTrailer('predicate'));
      expect(r.errors[0].message).not.toMatch(/CALL-SHAPE fault/);
    });

    // ⛔ Negative, class 3: #13821's arm answers exactly the sources it answered
    // before, in both call forms.
    it.each([
      { name: 'an unknown METHOD', source: 'record.name.nosuchmethod()', fn: 'nosuchmethod' },
      { name: 'a receiver-only name used BARE', source: "split(record.name, ',')", fn: 'split' },
      { name: 'an unknown bare name', source: 'nosuchfn(record.name)', fn: 'nosuchfn' },
    ])("keeps #13821's unknown-name arm — $name", ({ source, fn }) => {
      const message = validateExpression('predicate', source).errors[0].message;
      expect(message).toContain(`\`${fn}\` is not a callable name here`);
      expect(message).toMatch(/NAME fault, not a dialect mistake/);
      expect(message).not.toMatch(/CALL-SHAPE fault/);
    });

    it('leaves the `bounds` prescription untouched — a class was routed, not the shared tail replaced', () => {
      const overBudget = Array.from({ length: 80 }, (_, i) => `record.f${i} == ${i}`).join(' && ');
      const message = validateExpression('predicate', overBudget).errors[0].message;
      expect(message).toMatch(/SIZE fault, not a dialect mistake/);
      expect(message).not.toMatch(/CALL-SHAPE fault/);
    });

    // ⛔ Same discipline as #13821's arm: what the catalog CONTAINS is being
    // adjudicated separately, so a sentence asserting a count would be falsified
    // by that ruling without failing here.
    it('points at the callable set without asserting its size', () => {
      const message = validateExpression('predicate', 'record.name.upper()').errors[0].message;
      expect(message).toContain('`introspectScope`');
      expect(message).toContain('`CEL_STDLIB_FUNCTIONS`');
      expect(message).not.toMatch(/\b\d+\s+(?:functions|names|entries)\b/);
    });
  });

  describe('templates', () => {
    it('accepts a valid {{ path }} template', () => {
      const r = validateExpression('template', 'Hot lead: {{ record.full_name }}');
      expect(r.ok).toBe(true);
    });

    it('flags single-brace {x} in a template and suggests {{ }}', () => {
      const r = validateExpression('template', 'Hi {record.name}');
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toMatch(/\{\{ record\.name \}\}|double braces/);
    });
  });

  describe('schema-aware field existence (v1)', () => {
    it('flags an unknown record field with a did-you-mean', () => {
      const r = validateExpression('predicate', 'record.raitng >= 4', { objectName: 'crm_lead', fields: ['rating', 'status'] });
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toMatch(/unknown field `raitng`/);
      expect(r.errors[0].message).toMatch(/did you mean `rating`/);
    });

    it('passes when fields exist', () => {
      const r = validateExpression('predicate', 'record.rating >= 4 && record.status == "new"', { fields: ['rating', 'status'] });
      expect(r.ok).toBe(true);
    });

    it('skips field checks when no schema is provided', () => {
      expect(validateExpression('predicate', 'record.anything > 1').ok).toBe(true);
    });
  });

  // #1928 — a bare top-level identifier is a silent bug in a `record`-scoped
  // site (formula field / validation predicate) but correct in a `flattened`
  // flow/automation condition. The validator must distinguish by `scope`.
  describe('bare-reference detection by scope (#1928)', () => {
    it('flags a bare field reference in a record-scoped predicate', () => {
      const r = validateExpression('predicate', 'lead_score != null && lead_score > 100', { scope: 'record' });
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toMatch(/bare reference `lead_score`/);
      expect(r.errors[0].message).toMatch(/record\.lead_score/);
    });

    it('flags a bare reference in a record-scoped value (formula) expression', () => {
      const r = validateExpression('value', '(budget == null ? 0 : budget) - (spent == null ? 0 : spent)', { scope: 'record' });
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toMatch(/bare reference `(budget|spent)`/);
    });

    it('accepts the record-qualified form in a record-scoped site', () => {
      const r = validateExpression('value', '(record.budget == null ? 0 : record.budget) - (record.spent == null ? 0 : record.spent)', { scope: 'record' });
      expect(r.ok).toBe(true);
    });

    it('does NOT flag bare references in a flattened (flow) condition', () => {
      // The record's fields are flattened to top-level for flow conditions, and
      // flow variables share that namespace, so bare refs are correct here.
      expect(validateExpression('predicate', 'status == "done" && previous.status != "done"', { scope: 'flattened' }).ok).toBe(true);
      expect(validateExpression('predicate', 'budget > 100000', { scope: 'flattened' }).ok).toBe(true);
      expect(validateExpression('predicate', 'expiring_deals.length > 0', { scope: 'flattened' }).ok).toBe(true);
    });

    it('defaults to flattened scope (no bare-ref flag) when scope is unset', () => {
      expect(validateExpression('predicate', 'status == "done"').ok).toBe(true);
    });

    it('does not flag a null-guard on a record-qualified field (no type false-positive)', () => {
      expect(validateExpression('predicate', 'record.lead_score != null && record.lead_score > 100', { scope: 'record' }).ok).toBe(true);
    });

    /**
     * ── #16412: a bare ref BEHIND a `SCOPE_ROOTS` name is judged ───────
     *
     * `firstUndeclaredReference` reads the ONE error cel-js's checker returns,
     * and acts only on `Unknown variable: X`. The strict env used to declare
     * `SCOPE_ROOTS` as `map` while the permissive compile env leaves the same
     * names `dyn`, so `data == 'x'` — a root, or an object field sharing a
     * root's name — compiled clean and then faulted `no such overload:
     * map<dyn, dyn> == string` HERE. That fault took the single error slot and
     * every bare reference behind it in the same source went unjudged: the
     * helper answered `null`, which is also the value meaning "every reference
     * is rooted", and this hard error was downgraded to silence.
     *
     * The roots are now `dyn` in both environments, so the class cannot arise.
     * These pin the VERDICT, not the mechanism: they go red if the strict env's
     * root declaration regresses to `map`, whatever the message then says.
     */
    describe('a bare ref behind a `SCOPE_ROOTS` name is still an error (#16412)', () => {
      it.each([
        ['data', "data == 'x' && status == 'qualified'"],
        ['config', "config != null && status == 'qualified'"],
        ['record', "record == 'x' && status == 'qualified'"],
        ['result', "result > 1 && status == 'qualified'"],
        ['item', "item == 'x' && status == 'qualified'"],
      ])('%s as the FIRST operand does not mask `status`', (_root, source) => {
        const r = validateExpression('predicate', source, { scope: 'record' });
        expect(r.ok).toBe(false);
        expect(r.errors).toHaveLength(1);
        expect(r.errors[0].message).toMatch(/bare reference `status`/);
        expect(r.errors[0].message).toMatch(/record\.status/);
      });

      it('gives the same verdict in both operand orders — the masking was POSITIONAL', () => {
        // The pre-fix asymmetry, and the whole reason the defect was invisible:
        // one order reported, the other published clean. Both must report now,
        // and the second is the control that was already correct.
        const masked = validateExpression('predicate', "data == 'x' && status == 'qualified'", { scope: 'record' });
        const control = validateExpression('predicate', "status == 'qualified' && data == 'x'", { scope: 'record' });
        expect(masked.ok).toBe(false);
        expect(control.ok).toBe(false);
        expect(masked.errors[0].message).toBe(control.errors[0].message);
      });

      it('reports the BARE name, never the root that used to mask it', () => {
        const r = validateExpression('predicate', "config != null && status == 'qualified'", { scope: 'record' });
        expect(r.errors[0].message).not.toMatch(/bare reference `config`/);
        expect(r.errors[0].message).toMatch(/bare reference `status`/);
      });

      it('the flattened did-you-mean reaches a typo behind a root name too', () => {
        // The same masking, one severity down: `validateExpression`'s flattened
        // arm never saw the typo, so a misspelled field shipped unwarned.
        const r = validateExpression('predicate', "config == 'y' && amont == 'x'", {
          objectName: 'crm_opportunity', fields: ['amount', 'status'], scope: 'flattened',
        });
        expect(r.ok).toBe(true);
        expect(r.warnings).toHaveLength(1);
        expect(r.warnings[0].message).toMatch(/`amont` is not a field/);
        expect(r.warnings[0].message).toMatch(/did you mean `amount`/);
      });

      /**
       * ⛔ The narrowing this helper is built on is NOT relaxed. Every source
       * here has every reference rooted, or is legitimate CEL the overload
       * message cannot be told apart from — none may start reporting. This is
       * the property a widening of the regex onto the overload message would
       * destroy, and it is the one most easily broken while closing a false
       * negative.
       */
      it.each([
        ['record.status == "x"', 'the canonical dotted spelling'],
        ['type(record.x) == string', 'legitimate CEL an overload-message widening would reject'],
        ['record.a + record.b > 1', 'arithmetic over two rooted members'],
        ['previous.status != record.status', 'two roots in one source'],
        ['parent.type == "grid" && record.status == "x"', 'a declared root, then a rooted term'],
        ['current_user.id != null', 'the ADR-0068 canonical user root'],
        ["record.tags.all(t, t != '')", 'a comprehension macro'],
        ['record.lines.exists(status, status.ok)', 'a macro variable shadowing a field name'],
        ['size(record.tags) > 0', 'a cel-js built-in'],
        ['record.?name.orValue("x") == "x"', 'optional chaining'],
      ])('%s stays clean (%s)', (source) => {
        const r = validateExpression('predicate', source, { scope: 'record' });
        expect(r.ok).toBe(true);
        expect(r.errors).toEqual([]);
      });
    });

    /**
     * ⛔ #16412 closes the `SCOPE_ROOTS` class ONLY. Every other first-error
     * class still masks what is behind it, and pinning that keeps the next
     * reader from mistaking a narrowed fix for a general one.
     *
     *  - a CEL TYPE name (`type`, `string`, `int`, …) is declared by CEL itself,
     *    so no declaration this package makes can reach it. Measured on the
     *    strict env: `type == 'grid' && …` faults `no such overload: type ==
     *    string` under BOTH a `map` and a `dyn` root declaration — byte-identical
     *    messages — which is why this row is out of the fix's reach by
     *    construction rather than by omission.
     *  - `has()` handed a non-select argument faults `has() invalid argument`.
     *    `@objectstack/lint`'s visibility rule masks `has(…)` spans at its own
     *    call site (#16118); nothing here does.
     */
    describe('the first-error classes #16412 does NOT close', () => {
      it.each([
        ["type == 'grid' && status == 'qualified'", 'a CEL type name — CEL declares it, not `SCOPE_ROOTS`'],
        ["string == 'x' && status == 'qualified'", 'the same class, another type name'],
        ['has(status) && other == "x"', 'the `has()` class — #16118 masks this at the lint call site'],
      ])('%s is still masked (%s)', (source) => {
        expect(firstUndeclaredReference(source)).toBeNull();
      });

      it('`type` is not a `SCOPE_ROOTS` member — read from the list, not copied', () => {
        // Reads the published baseline so the claim above cannot go stale
        // silently if the list ever gains the name.
        expect(SCOPE_ROOTS as readonly string[]).not.toContain('type');
      });

      /**
       * #16412's own five-row probe table, pinned whole rather than by its one
       * interesting row. Rows 1 and 5 are what the helper already got right and
       * must keep; rows 2 and 3 are the `has()` class, unchanged by this fix;
       * row 4 is the positional control that made the defect legible (rows 3
       * and 4 are the same two sub-expressions in the other order).
       */
      it.each([
        ['status == "qualified"', 'status'],
        ['has(status) && status == "qualified"', null],
        ['has(status) && other == "x"', null],
        ['other == "x" && has(status)', 'other'],
        ['has(record.status) && status == "qualified"', 'status'],
      ])('%s -> %s', (source, expected) => {
        expect(firstUndeclaredReference(source)).toBe(expected);
      });
    });
  });

  // #1928 tier 3 — flattened flow conditions reference fields bare, so a bare
  // ref is not an error. A bare NON-field that is a near-miss of a known field
  // is a likely typo → non-blocking warning (ok stays true).
  describe('flow-condition typo warnings (#1928 tier 3)', () => {
    const fields = ['stage', 'amount', 'status'] as const;

    it('warns (does not error) on a likely field typo in a flattened condition', () => {
      const r = validateExpression('predicate', 'stagee == "closed_won"', { objectName: 'crm_opportunity', fields, scope: 'flattened' });
      expect(r.ok).toBe(true);
      expect(r.errors).toHaveLength(0);
      expect(r.warnings).toHaveLength(1);
      expect(r.warnings[0].message).toMatch(/`stagee` is not a field/);
      expect(r.warnings[0].message).toMatch(/did you mean `stage`/);
    });

    it('does not warn on a correct bare field reference', () => {
      const r = validateExpression('predicate', 'stage == "closed_won" && previous.stage != "closed_won"', { objectName: 'crm_opportunity', fields, scope: 'flattened' });
      expect(r.ok).toBe(true);
      expect(r.warnings).toHaveLength(0);
    });

    it('does not warn on a flow variable that is far from any field name', () => {
      const r = validateExpression('predicate', 'expiring_deals.length > 0', { objectName: 'crm_opportunity', fields, scope: 'flattened' });
      expect(r.ok).toBe(true);
      expect(r.warnings).toHaveLength(0);
    });

    it('emits no warnings without a field list (nothing to compare against)', () => {
      const r = validateExpression('predicate', 'stagee == "x"', { scope: 'flattened' });
      expect(r.ok).toBe(true);
      expect(r.warnings).toHaveLength(0);
    });
  });

  // #1928 tier 4 — a text/boolean field used with an arithmetic or ordering
  // operator against a number faults at runtime (silent null). With per-field
  // types the validator surfaces this as a NON-blocking warning, and — the
  // design law — never flags a case the runtime tolerates (number/date fields,
  // equality, string concat, null-guards).
  describe('type-soundness warnings (#1928 tier 4)', () => {
    const schema = {
      objectName: 'crm_opportunity',
      fields: ['name', 'amount', 'is_active', 'due', 'priority', 'title'] as const,
      fieldTypes: {
        name: 'text', title: 'textarea', amount: 'currency',
        is_active: 'boolean', due: 'date', priority: 'select',
      },
      scope: 'record',
    } as const;

    it('warns (does not error) on a text field used in arithmetic against a number', () => {
      const r = validateExpression('value', 'record.name * 2', schema);
      expect(r.ok).toBe(true);
      expect(r.errors).toHaveLength(0);
      expect(r.warnings).toHaveLength(1);
      expect(r.warnings[0].message).toMatch(/type mismatch/i);
      expect(r.warnings[0].message).toMatch(/record\.name/);
      expect(r.warnings[0].message).toMatch(/evaluates to null/);
    });

    // [#29904] The caller declares a fail-closed site; there the fault is a
    // refused write, not a null, and the verdict is an error saying so.
    it('errors on the same comparison where the caller declares the site fail-closed (#29904)', () => {
      const r = validateExpression('predicate', 'record.name > 5', { ...schema, faultOutcome: 'fail-closed' });
      expect(r.ok).toBe(false);
      expect(r.warnings).toHaveLength(0);
      expect(r.errors).toHaveLength(1);
      // [#29926] Its own code: the fail-closed sentence is not the warning's.
      expect(r.errors[0]).toEqual({
        source: 'record.name > 5',
        message: expect.any(String),
        code: 'type-mismatch-fail-closed',
        params: { operands: 'string > int', operator: '>', held: 'text', reference: 'record.name' },
      });
      expect(r.errors[0].message).not.toMatch(/evaluates to null/);
      const bool = validateExpression('predicate', 'record.is_active > 0', { ...schema, faultOutcome: 'fail-closed' });
      expect(bool.errors.map((e) => e.code)).toEqual(['type-mismatch-fail-closed']);
      // The conversions the message names validate clean in this dialect.
      for (const fixed of ['size(record.name) > 5', 'double(record.name) > 5']) {
        const ok = validateExpression('predicate', fixed, { ...schema, faultOutcome: 'fail-closed' });
        expect([ok.errors, ok.warnings], fixed).toEqual([[], []]);
      }
    });

    // [#29926] The two other outcomes a caller can declare, each an error
    // under its own code, worded for what that runtime does.
    it('errors with the run-fails wording where the caller declares a flow condition (#29926)', () => {
      const flat = { ...schema, scope: 'flattened' as const, faultOutcome: 'run-fails' as const };
      const r = validateExpression('predicate', 'name > 5', flat);
      expect(r.warnings).toHaveLength(0);
      expect(r.errors.map((e) => [e.code, e.params])).toEqual([
        ['type-mismatch-run-fails', { operands: 'string > int', operator: '>', held: 'text', reference: 'name' }],
      ]);
      expect(r.errors[0].message).toContain('fails the run');
      expect(r.errors[0].message).toContain('the write that fired it still lands');
      expect(r.errors[0].message).not.toMatch(/evaluates to null|is refused/);
      for (const fixed of ['size(name) > 5', 'double(name) > 5']) {
        const ok = validateExpression('predicate', fixed, flat);
        expect([ok.errors, ok.warnings], fixed).toEqual([[], []]);
      }
    });

    // [#30250] A time-relative sweep's run is `run-fails` too (it binds a row
    // of the typed object), but no write fires it: the sweep starts one run per
    // row it finds. Its sentence names no write, under its own code.
    it('on a time-relative sweep says the run for that row fails and names no write (#30250)', () => {
      const sweep = { ...schema, scope: 'flattened' as const, faultOutcome: 'run-fails' as const, timeRelativeSweep: true };
      for (const [source, reference] of [['name > 5', 'name'], ['record.name > 5', 'record.name']] as const) {
        const r = validateExpression('predicate', source, sweep);
        expect(r.warnings, source).toHaveLength(0);
        expect(r.errors.map((e) => [e.code, e.params]), source).toEqual([
          ['type-mismatch-sweep-run-fails', { operands: 'string > int', operator: '>', held: 'text', reference }],
        ]);
        expect(r.errors[0].message, source).toContain(
          'a flow condition that cannot be evaluated fails the run: the time-relative sweep starts one run per row it ' +
            'finds, the run for this row stops at this condition and the work the flow exists to do is not done for that ' +
            'row, and nothing else happens',
        );
        expect(r.errors[0].message, source).not.toMatch(/still lands|write that fired|evaluates to null|is refused/);
      }
      // The key reads only with the `run-fails` outcome: with none declared the
      // warning is the same as without it.
      const w = validateExpression('predicate', 'name > 5', { ...schema, scope: 'flattened', timeRelativeSweep: true });
      expect(w.warnings.map((e) => e.code)).toEqual(['type-mismatch-run-may-fail']);
      // The date verdict's run-fails sentence names no write already: unchanged.
      const d = validateExpression('predicate', 'due + 1 > 3', sweep);
      expect(d.errors.map((e) => e.code)).toEqual(['date-arithmetic-run-fails']);
    });

    // [#29959] A flow condition reads the field bare AND as `record.<field>`
    // (`seedRunVariables` binds both to the trigger record), so the record
    // read gets the bare name's verdict: here the run-fails error.
    it('judges a flattened condition\'s record.<field> and previous.<field> reads as its bare name (#29959)', () => {
      const flat = { ...schema, scope: 'flattened' as const, faultOutcome: 'run-fails' as const };
      for (const [source, reference] of [
        ['record.name > 5', 'record.name'],
        ['previous.name * 2 > 1', 'previous.name'],
        ['record.is_active > 0', 'record.is_active'],
      ] as const) {
        const r = validateExpression('predicate', source, flat);
        expect(r.warnings, source).toHaveLength(0);
        expect(r.errors.map((e) => [e.code, (e.params as { reference?: string }).reference]), source).toEqual([['type-mismatch-run-fails', reference]]);
        expect(r.errors[0].message, source).toContain(`\`${reference}\``);
      }
      // Controls: a well-typed record read, a number field, and the
      // conversions the message names stay clean.
      for (const fixed of ['size(record.name) > 5', 'double(record.name) > 5', 'record.amount > 5', "record.name == 'x'", 'record.is_active == true']) {
        const ok = validateExpression('predicate', fixed, flat);
        expect([ok.errors, ok.warnings], fixed).toEqual([[], []]);
      }
    });

    // [#29959] A bare name the run binds as a flow variable (`flowVariables`)
    // holds the variable — `seedRunVariables` seeds it before the flattening,
    // which skips a bound name — so it is not typed as the field it shadows.
    // `record.<name>` still reads the field and keeps its verdict.
    it('does not type a bare name a flow variable holds, and keeps its record.<name> read typed (#29959)', () => {
      const flat = { ...schema, scope: 'flattened' as const, faultOutcome: 'run-fails' as const, flowVariables: ['name', 'is_active'] };
      for (const source of ['name > 5', 'is_active > 0', 'name * 2 > 1']) {
        const r = validateExpression('predicate', source, flat);
        expect([r.errors, r.warnings], source).toEqual([[], []]);
      }
      for (const [source, reference] of [['record.name > 5', 'record.name'], ['previous.is_active > 0', 'previous.is_active']] as const) {
        const r = validateExpression('predicate', source, flat);
        expect(r.errors.map((e) => [e.code, (e.params as { reference?: string }).reference]), source).toEqual([['type-mismatch-run-fails', reference]]);
      }
      // A field the hint does not name is judged as before, in the same source.
      const other = validateExpression('predicate', 'name > 5 && title > 5', { ...flat, flowVariables: ['name'] });
      expect(other.errors.map((e) => (e.params as { reference?: string }).reference)).toEqual(['title']);
      // The hint is the flattened scope's: a `record`-scoped site ignores it.
      expect(validateExpression('predicate', 'record.name > 5', { ...schema, flowVariables: ['name'] }).warnings.map((w) => w.code))
        .toEqual(['type-mismatch']);
    });

    // [#30025] Where the run can bind a bare name no reader sees (an open
    // binder node, a contract-less screen), a bare-name mismatch is not proven
    // to be the field's: it takes no declared outcome and is the run-may-fail
    // warning. A `record.<field>` read still is the field and keeps the error,
    // also when a bare mismatch comes first in the same source.
    it('drops a bare-name mismatch to the run-may-fail warning where bare names are unproven, keeping record.<field> refused (#30025)', () => {
      const flat = { ...schema, scope: 'flattened' as const, faultOutcome: 'run-fails' as const, bareNamesUnproven: true };
      for (const source of ['name > 5', 'is_active > 0', 'name * 2 > 1']) {
        const r = validateExpression('predicate', source, flat);
        expect(r.errors, source).toEqual([]);
        expect(r.warnings.map((w) => w.code), source).toEqual(['type-mismatch-run-may-fail']);
        expect(r.warnings[0].message, source).toContain('which this check cannot prove here');
      }
      for (const [source, reference] of [
        ['record.name > 5', 'record.name'],
        ['previous.is_active > 0', 'previous.is_active'],
        ['name > 5 && record.title > 5', 'record.title'],
      ] as const) {
        const r = validateExpression('predicate', source, flat);
        expect(r.warnings, source).toEqual([]);
        expect(r.errors.map((e) => [e.code, (e.params as { reference?: string }).reference]), source)
          .toEqual([['type-mismatch-run-fails', reference]]);
      }
      // Controls: the key absent is the error as before; a bare name the run
      // binds as a variable is still untyped; a `record`-scoped site ignores it.
      expect(validateExpression('predicate', 'name > 5', { ...flat, bareNamesUnproven: undefined }).errors.map((e) => e.code))
        .toEqual(['type-mismatch-run-fails']);
      const shadowed = validateExpression('predicate', 'name > 5', { ...flat, flowVariables: ['name'] });
      expect([shadowed.errors, shadowed.warnings]).toEqual([[], []]);
      expect(validateExpression('predicate', 'record.name > 5', { ...schema, faultOutcome: 'fail-closed' as const, bareNamesUnproven: true }).errors.map((e) => e.code))
        .toEqual(['type-mismatch-fail-closed']);
    });

    // [#29959] With no declared outcome a flattened condition is a flow's
    // that is not proven to bind the field: a warning, but one saying the run
    // fails on the fault, since a flow condition never reads null.
    it('warns with the run-may-fail wording on a flattened condition with no declared outcome (#29959)', () => {
      const flat = { ...schema, scope: 'flattened' as const };
      for (const source of ['name > 5', 'record.name > 5']) {
        const r = validateExpression('predicate', source, flat);
        expect(r.errors, source).toHaveLength(0);
        expect(r.warnings.map((w) => w.code), source).toEqual(['type-mismatch-run-may-fail']);
        expect(r.warnings[0].message, source).toContain('fails the run');
        expect(r.warnings[0].message, source).not.toMatch(/evaluates to null|still lands|is refused/);
      }
      // The record scope's warning keeps its own code and its true text there.
      expect(validateExpression('predicate', 'record.name > 5', schema).warnings.map((w) => w.code)).toEqual(['type-mismatch']);
    });

    it('errors with the skipped-advisory wording where the caller declares fail-open (#29926)', () => {
      const r = validateExpression('predicate', 'record.name > 5', { ...schema, faultOutcome: 'fail-open' });
      expect(r.warnings).toHaveLength(0);
      expect(r.errors.map((e) => e.code)).toEqual(['type-mismatch-fail-open']);
      expect(r.errors[0].message).toContain('the write proceeds');
      expect(r.errors[0].message).toContain('its advisory never fires');
      expect(r.errors[0].message).not.toMatch(/evaluates to null|is refused/);
    });

    it('warns on a text field ordered against a number', () => {
      const r = validateExpression('predicate', 'record.title >= 5', schema);
      expect(r.ok).toBe(true);
      expect(r.warnings).toHaveLength(1);
      expect(r.warnings[0].message).toMatch(/record\.title/);
    });

    it('warns on a boolean field used in arithmetic (always faults at runtime)', () => {
      const r = validateExpression('value', 'record.is_active + 1', schema);
      expect(r.ok).toBe(true);
      expect(r.warnings).toHaveLength(1);
      expect(r.warnings[0].message).toMatch(/boolean/i);
      expect(r.warnings[0].message).toMatch(/record\.is_active/);
    });

    it('does NOT warn on number/currency arithmetic with an int literal (#1930 runtime fix)', () => {
      // currency → dyn, so `amount / 100`, `amount * 2 - 50` never fault.
      expect(validateExpression('value', 'record.amount / 100', schema).warnings).toHaveLength(0);
      expect(validateExpression('value', 'record.amount * 2 - 50', schema).warnings).toHaveLength(0);
    });

    it('does NOT warn on a date field with an ORDERING comparison (they hydrate at runtime)', () => {
      // Ordering ops fault → the engine's string-hydration retry fires → they work.
      // (Equality `==`/`!=` does NOT — that is the #3183 silent-miss, covered in its
      // own block below; this tier-4 check leaves it to the #3183 guardrail.)
      expect(validateExpression('predicate', 'record.due <= daysFromNow(30)', schema).warnings).toHaveLength(0);
      expect(validateExpression('predicate', 'record.due >= today()', schema).warnings).toHaveLength(0);
    });

    it('does NOT warn on a select field ordered against a number (option values may be numeric codes)', () => {
      // select → dyn, so `priority >= 3` (a numeric-coded picklist) is not flagged.
      expect(validateExpression('predicate', 'record.priority >= 3', schema).warnings).toHaveLength(0);
    });

    it('does NOT warn on heterogeneous equality (runtime-safe, returns false)', () => {
      expect(validateExpression('predicate', 'record.name == 5', schema).warnings).toHaveLength(0);
      expect(validateExpression('predicate', 'record.name != 5', schema).warnings).toHaveLength(0);
    });

    it('does NOT warn on string concatenation or a null-guard', () => {
      expect(validateExpression('value', 'record.name + record.title', schema).warnings).toHaveLength(0);
      expect(validateExpression('predicate', 'record.amount != null && record.amount > 0', schema).warnings).toHaveLength(0);
    });

    it('does not run without field types', () => {
      // No fieldTypes → nothing to check.
      expect(validateExpression('value', 'record.name * 2', { objectName: 'crm_opportunity', fields: schema.fields, scope: 'record' }).warnings).toHaveLength(0);
    });
  });

  // #1928 tier 4 (flattened) — the same soundness check for bare-field flow /
  // automation conditions. Fields are bound bare (`status - 1`); flow variables
  // stay `dyn` and are never flagged.
  describe('type-soundness warnings — flattened flow conditions (#1928 tier 4)', () => {
    const schema = {
      objectName: 'crm_opportunity',
      fields: ['stage', 'amount', 'is_active', 'title'] as const,
      fieldTypes: { stage: 'select', amount: 'currency', is_active: 'boolean', title: 'text' },
      scope: 'flattened',
    } as const;

    it('warns on a bare text field used in arithmetic against a number', () => {
      const r = validateExpression('predicate', 'title - 1 > 0', schema);
      expect(r.ok).toBe(true);
      expect(r.warnings).toHaveLength(1);
      expect(r.warnings[0].message).toMatch(/type mismatch/i);
      // Bare form — not `record.title`.
      expect(r.warnings[0].message).toMatch(/`title`/);
      expect(r.warnings[0].message).not.toMatch(/record\.title/);
    });

    it('warns on a bare boolean field used in arithmetic', () => {
      const r = validateExpression('predicate', 'is_active + 1 > 0', schema);
      expect(r.ok).toBe(true);
      expect(r.warnings).toHaveLength(1);
      expect(r.warnings[0].message).toMatch(/boolean/i);
    });

    it('does NOT flag a flow variable (unlisted → dyn) or number/date fields', () => {
      // `expiring_count` is not a schema field → dyn → no fault.
      expect(validateExpression('predicate', 'expiring_count * 2 > 10', schema).warnings).toHaveLength(0);
      expect(validateExpression('predicate', 'amount / 100 > 5', schema).warnings).toHaveLength(0);
    });

    it('does NOT flag a correct bare condition, equality, or a select comparison', () => {
      expect(validateExpression('predicate', 'stage == "closed_won" && amount > 1000', schema).warnings).toHaveLength(0);
      expect(validateExpression('predicate', 'title == "VIP"', schema).warnings).toHaveLength(0);
    });
  });

  // #3306 — date arithmetic (`date − date + 1`, `date + n`) type-checks clean (the
  // operands are `dyn` at compile) but ALWAYS nulls at runtime and never recovers,
  // so — unlike the advisory text/bool warning — it is a HARD ERROR that blocks the
  // build. Only arithmetic is flagged; ordering / equality / concatenation of a
  // date field are runtime-tolerated and stay clean (the design law).
  describe('date-arithmetic errors (#3306)', () => {
    const schema = {
      objectName: 'hr_time_off_request',
      fields: ['start_date', 'end_date', 'hire_date', 'note'] as const,
      fieldTypes: { start_date: 'date', end_date: 'date', hire_date: 'datetime', note: 'text' },
      scope: 'record',
    } as const;

    it('errors on `date − date + n` — the shipped `time_off.days` bug', () => {
      const r = validateExpression('value', '(record.end_date - record.start_date) + 1', schema);
      expect(r.ok).toBe(false);
      expect(r.errors).toHaveLength(1);
      expect(r.errors[0].message).toMatch(/date arithmetic/i);
      expect(r.errors[0].message).toMatch(/daysBetween/);
    });

    it('errors even when the arithmetic is behind a `!= null` guard (the real template shape)', () => {
      // The `!= null` guard on a date field must not mask the inner arithmetic fault.
      const r = validateExpression(
        'value',
        'record.start_date != null && record.end_date != null ? (record.end_date - record.start_date) + 1 : null',
        schema,
      );
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toMatch(/date arithmetic/i);
    });

    it('errors on `date + n` (author meant `addDays`)', () => {
      expect(validateExpression('value', 'record.hire_date + 30', schema).ok).toBe(false);
    });

    it('does NOT flag runtime-tolerated date uses (ordering, string-literal, equality, concat)', () => {
      // Ordering vs a temporal fn → Timestamp<Timestamp overload; vs a string literal
      // → runtime string-lex (correct for ISO dates); equality → #3183; concat →
      // runtime string+string. None of these null at runtime, so none is flagged.
      for (const src of [
        'record.end_date < today()',
        'record.end_date <= daysFromNow(60)',
        'record.end_date < "2026-01-01"',
        'record.end_date == today()',
        '"Due: " + record.end_date',
        // `record.end_date - record.start_date` is no longer here: the runtime
        // holds a date field as its text and faults on it (#28944,
        // `validate-date-text-arithmetic.test.ts`).
      ]) {
        const r = validateExpression('value', src, schema);
        expect(r.errors, `should be clean: ${src}`).toHaveLength(0);
      }
    });

    it('accepts the catalog-correct rewrite that replaces the broken form', () => {
      const r = validateExpression(
        'value',
        'record.start_date != null && record.end_date != null ? daysBetween(record.start_date, record.end_date) + 1 : null',
        schema,
      );
      expect(r.ok).toBe(true);
      expect(r.errors).toHaveLength(0);
    });

    // [#30016] A flow condition's fault fails the run (`evaluateCondition`
    // throws on every flow), so the flow codes never say it reads null. The
    // grade stays an error at every site.
    it('in a flow condition says the run fails, and keeps the null sentence on a record-scoped rule (#30016)', () => {
      const flow = { ...schema, scope: 'flattened' } as const;
      const codeOf = (hint: object) => {
        const r = validateExpression('predicate', 'start_date + 1 > 3', { ...flow, ...hint });
        expect(r.warnings).toHaveLength(0);
        return r.errors.map((e) => [e.code, e.message] as const);
      };
      const [[provenCode, proven]] = codeOf({ faultOutcome: 'run-fails' });
      expect(provenCode).toBe('date-arithmetic-run-fails');
      expect(proven).toMatch(/this faults at runtime, and a flow condition that cannot be evaluated fails the run/);
      expect(proven).not.toMatch(/evaluates to null/);
      for (const hint of [{}, { faultOutcome: 'run-fails', bareNamesUnproven: true }]) {
        const [[code, message]] = codeOf(hint);
        expect(code).toBe('date-arithmetic-run-may-fail');
        expect(message).toMatch(/this faults wherever `start_date` holds the date when the condition runs, and a flow condition/);
        expect(message).not.toMatch(/evaluates to null/);
      }
      // A bare name a flow variable holds is not the field: no verdict.
      expect(codeOf({ faultOutcome: 'run-fails', flowVariables: ['start_date'] })).toEqual([]);
      // Control: a record-scoped site with no declared outcome (a formula
      // field, or a display condition, #40734) keeps its code and its
      // sentence names both; a fail-closed rule is #30250's.
      const field = validateExpression('value', 'record.start_date + 1', schema);
      expect(field.errors.map((e) => e.code)).toEqual(['date-arithmetic']);
      expect(field.errors[0].message).toMatch(/a formula field silently evaluates to null, and a display condition/);
    });

    // [#30250] On a fail-closed site (an `error` validation rule, a field
    // `requiredWhen` / `readonlyWhen`, an option `visibleWhen`, a hook
    // `condition`) a fault refuses the write: nothing reads null. The date
    // verdicts there take the fail-closed sentence under their own codes.
    it('on a fail-closed site says the write is refused, not that the field reads null (#30250)', () => {
      const closed = { ...schema, faultOutcome: 'fail-closed' } as const;
      for (const [source, code] of [
        ['record.start_date + 1 > 3', 'date-arithmetic-fail-closed'],
        ['record.end_date - record.start_date > duration("24h")', 'date-text-arithmetic-fail-closed'],
      ] as const) {
        const r = validateExpression('predicate', source, closed);
        expect(r.warnings, source).toHaveLength(0);
        expect(r.errors.map((e) => e.code), source).toEqual([code]);
        expect(r.errors[0].message, source).toContain(
          'this faults at runtime, and here an expression that cannot be evaluated fails closed: the write (or the ' +
            'operation a hook guards) is refused, not skipped (it does not read null).',
        );
        expect(r.errors[0].message, source).not.toMatch(/evaluates to null/);
      }
      // Controls: a formula field (no outcome) keeps the null sentence. An
      // advisory rule (`fail-open`) is #30494's, below.
      for (const [role, source, code] of [
        ['value', 'record.start_date + 1', 'date-arithmetic'],
        ['value', 'record.end_date - record.start_date', 'date-text-arithmetic'],
      ] as const) {
        const r = validateExpression(role, source, schema);
        expect(r.errors.map((e) => e.code), source).toEqual([code]);
        expect(r.errors[0].message, source).toContain('a formula field silently evaluates to null, and a display condition');
      }
    });

    // [#30494] On an advisory (`warning` / `info`) validation rule a fault
    // skips the rule and the write proceeds: nothing reads null. The date
    // verdicts there close on the `type-mismatch-fail-open` clause, under their
    // own codes. The grade stays an error.
    it('on an advisory rule says the rule is skipped and the write proceeds, not that the field reads null (#30494)', () => {
      const open = { ...schema, faultOutcome: 'fail-open' } as const;
      for (const [source, code] of [
        ['record.start_date + 1 > 3', 'date-arithmetic-fail-open'],
        ['record.end_date - record.start_date > duration("24h")', 'date-text-arithmetic-fail-open'],
      ] as const) {
        const r = validateExpression('predicate', source, open);
        expect(r.warnings, source).toHaveLength(0);
        expect(r.errors.map((e) => e.code), source).toEqual([code]);
        expect(r.errors[0].message, source).toContain(
          'this faults at runtime, and here the rule is advisory, so a rule that cannot be evaluated is skipped, not ' +
            'refused: the write proceeds, the rule is never applied (its advisory never fires), and the only trace is a ' +
            'log line saying it could not be evaluated.',
        );
        expect(r.errors[0].message, source).not.toMatch(/evaluates to null/);
      }
      // Control: the same predicates on a formula-field site (no outcome) keep
      // their codes and the null sentence.
      for (const [source, code] of [
        ['record.start_date + 1 > 3', 'date-arithmetic'],
        ['record.end_date - record.start_date > duration("24h")', 'date-text-arithmetic'],
      ] as const) {
        const r = validateExpression('predicate', source, schema);
        expect(r.errors.map((e) => e.code), source).toEqual([code]);
        expect(r.errors[0].message, source).toContain('a formula field silently evaluates to null, and a display condition');
      }
    });
  });

  describe('introspection', () => {
    it('reports the dialect + scope for a field role', () => {
      expect(expectedDialect('predicate')).toBe('cel');
      expect(expectedDialect('template')).toBe('template');
      const scope = introspectScope('predicate', { fields: ['rating'] });
      expect(scope.dialect).toBe('cel');
      expect(scope.fields).toContain('rating');
      expect(scope.roots).toContain('record');
      expect(scope.functions).toContain('daysFromNow');
    });

    /**
     * [commit e9b526597] The package must give ONE answer about what a root is.
     *
     * `introspectScope` is the roots list this package HANDS an author (and the
     * agent authoring tool); `firstUndeclaredReference` is the strict env that
     * JUDGES what an author wrote, off `cel-engine.ts`'s `SCOPE_ROOTS`. Nothing
     * kept the two in step, and they had drifted on exactly the root ADR-0068
     * D1 calls canonical: `current_user` was advertised here and read as a bare
     * field reference there — so the one spelling the ADR blesses was the one
     * spelling the validator refused, while its two aliases (`user`, `ctx`)
     * passed.
     *
     * Pinned as behaviour rather than as list equality: `SCOPE_ROOTS` is a
     * generous baseline and stays free to declare MORE than it advertises (it
     * carries `trigger`, `step`, `parent`, … for sites this introspection does
     * not describe). What it may never do again is advertise a root it then
     * faults on. Delete `'current_user'` from `SCOPE_ROOTS` and this goes red.
     */
    it('every root `introspectScope` advertises really resolves in the strict env (#6290)', () => {
      const advertised = introspectScope('predicate').roots;
      expect(advertised).toContain('current_user');
      const faulting = advertised.filter((root) => firstUndeclaredReference(`${root}.x`) !== null);
      expect(faulting).toEqual([]);
    });

    /**
     * [commit e9b526597] The same drift, seen from `checkRoleCatalog`'s side: its four
     * position-membership regexes accept `current_user` / `user` / `ctx.user`
     * as the user subject, so a role-catalog verdict on a `current_user`
     * predicate was only ever reachable at sites that do not run the
     * `record`-scope bare-ref check. All three spellings now reach it.
     */
    it('a role-catalog verdict is reachable through every ADR-0068 user spelling (#6290)', () => {
      for (const subject of ['current_user', 'user', 'ctx.user']) {
        const r = validateExpression('predicate', `'org_admni' in ${subject}.positions`, {
          scope: 'record',
          roleCatalog: ['org_admin', 'org_member'],
        });
        expect(r.ok).toBe(false);
        // The role typo is the finding — not a bare reference to the subject.
        expect(r.errors.map((e) => e.message).join('\n')).toContain('unknown role `org_admni`');
        expect(r.errors.map((e) => e.message).join('\n')).not.toContain('bare reference');
      }
    });
  });
});

describe('inferExpressionType — coarse value-type of a formula', () => {
  // The host object's fields, so a bare `<field>` reference resolves the same as
  // `record.<field>` (a stored formula may be written either way).
  const fields = ['start_date', 'end_date', 'amount', 'rate', 'first', 'last', 'name', 'items'];

  it('infers number for a computed-number formula (the leave_days repro)', () => {
    // daysBetween(...): int, int + 1 → int → number. The exact case a "total
    // leave days" dashboard card needs a SUM measure derived for.
    expect(inferExpressionType('daysBetween(start_date, end_date) + 1', { fields })).toBe('number');
    expect(inferExpressionType('daysBetween(record.start_date, record.end_date) + 1')).toBe('number');
    expect(inferExpressionType('amount * 0.1', { fields })).toBe('number'); // dyn * double → double
    expect(inferExpressionType('round(amount)', { fields })).toBe('number');
    expect(inferExpressionType('len(items)', { fields })).toBe('number');
  });

  it('accepts the canonical Expression envelope as input', () => {
    expect(inferExpressionType({ dialect: 'cel', source: 'amount * 0.1' }, { fields })).toBe('number');
  });

  it('infers text / boolean / date for non-numeric formulas', () => {
    expect(inferExpressionType('upper(name)', { fields })).toBe('text');
    expect(inferExpressionType('rate >= 0.5', { fields })).toBe('boolean');
    expect(inferExpressionType('today()')).toBe('date');
  });

  it('is conservative — an ambiguous (dyn) result is unknown, never number', () => {
    // `first + last` could be string concatenation OR numeric addition; with two
    // untyped operands cel-js yields `dyn`, so we must NOT call it a number (else
    // a dataset would SUM a text formula). This is the safety property.
    expect(inferExpressionType('first + last', { fields })).toBe('unknown');
    expect(inferExpressionType('amount + rate', { fields })).toBe('unknown');
  });

  it('returns unknown for empty, absent, or un-type-checkable expressions', () => {
    expect(inferExpressionType('')).toBe('unknown');
    expect(inferExpressionType(null)).toBe('unknown');
    expect(inferExpressionType(undefined)).toBe('unknown');
    expect(inferExpressionType('no_such_fn(amount)', { fields })).toBe('unknown'); // no overload
    expect(inferExpressionType('undeclared_field + 1')).toBe('unknown'); // bare ref, no fields given
  });

  // ## The #16412 widening, pinned on BOTH sides
  //
  // `inferCelType` shares `buildScopedEnv` with `firstUndeclaredReference`, so
  // #16412's `SCOPE_ROOTS` `map` -> `dyn` move lands on THIS surface too — and
  // this one is published: `inferExpressionType` is re-exported from the package
  // root and read by `@objectstack/mcp` as `validate_expression.inferredType`.
  // `map` had no `==` / `<` / `+` overload, so a root used as a DIRECT OPERAND
  // failed to type-check at all and every such expression answered `'unknown'`;
  // `dyn` propagates, so the answer is now the truthful CEL type. That is a
  // WIDENING of a published answer — more expressions get a concrete type, none
  // changes from one concrete type to another — and it is pinned here so it
  // cannot drift back or drift further unnoticed.
  it('types a namespace root used as a direct operand (#16412 widening)', () => {
    // Every one of these answered `'unknown'` while the roots were `map`.
    expect(inferExpressionType('result + 1')).toBe('number');
    expect(inferExpressionType('record == "x"')).toBe('boolean');
    expect(inferExpressionType('data == "x" ? "a" : "b"')).toBe('text');
    expect(inferExpressionType('record > 1')).toBe('boolean');
    expect(inferExpressionType('record ? 1 : 2')).toBe('number');
    // It is a property of the DECLARATION, not of any one name, so it is uniform
    // across the published list — sampled across its distinct provenance groups.
    for (const root of ['config', 'item', 'event', 'input', 'user', 'parent', 'current_user']) {
      expect(inferExpressionType(`${root} + 1`)).toBe('number');
    }
  });

  it('moved nothing the root declaration does not govern (#16412 controls)', () => {
    // A root that is only the BASE of a member access never consults the changed
    // declaration: `record.amount` is `dyn` under `map` and under `dyn` alike.
    expect(inferExpressionType('record.amount > 100')).toBe('boolean');
    expect(inferExpressionType('record.amount + 1')).toBe('number');
    // The other direction, which a widening-only reading would miss: the
    // overloads `map` DID carry must not have narrowed to `unknown`.
    expect(inferExpressionType('size(record)')).toBe('number');
    expect(inferExpressionType('"a" in record')).toBe('boolean');
    expect(inferExpressionType('has(record.a)')).toBe('boolean');
    // `dyn` is undeclared-identifier-neutral — it changes what is legal ON a
    // declared root, never whether an UNdeclared name faults. This is the
    // property the whole #16412 change rests on, asserted on this surface.
    expect(inferExpressionType('undeclared_field + 1')).toBe('unknown');
    expect(inferExpressionType('undeclared_field == "x"')).toBe('unknown');
    // And a root alone is still not a provable type: `dyn` maps to `'unknown'`.
    expect(inferExpressionType('record')).toBe('unknown');
  });
});

// [#34946] A flow condition reads the run's row bare AND through `record.` /
// `previous.` (#29959), and the date-arithmetic verdict (#3306) judged only the
// bare name: `due_date + 1 > 5` was refused while `record.due_date + 1 > 5`
// passed with no finding, and both fault on the `YYYY-MM-DD` text on every run.
// The root read now takes the bare name's verdict, code and arm, naming the
// read as written.
describe('a flow condition\'s record.<field> / previous.<field> read takes the date-arithmetic verdict as its bare name does (#34946)', () => {
  /** A record-triggered flow's condition over a loan: the hint `@objectstack/lint` hands a start, edge or decision condition. */
  const fieldTypes = { title: 'text', borrow_date: 'date', due_date: 'date', picked_up_at: 'datetime' };
  const CONDITION: ExprSchemaHint = { scope: 'flattened', fields: Object.keys(fieldTypes), fieldTypes, faultOutcome: 'run-fails' };
  const errorsOf = (source: string, hint: ExprSchemaHint = CONDITION) => validateExpression('predicate', source, hint).errors;
  const codes = (source: string, hint: ExprSchemaHint = CONDITION) => errorsOf(source, hint).map((e) => e.code);
  const verdicts = (source: string, hint: ExprSchemaHint = CONDITION) =>
    errorsOf(source, hint).map((e) => ({ code: e.code, params: e.params }));
  /** What the run binds: the row under `record` (and `previous`), and its fields flattened bare. */
  const ROW = { title: 'Dune', borrow_date: '2026-11-16', due_date: '2026-11-30', picked_up_at: '2026-11-16T09:30:00.000Z' };
  // The engine's scope (`celScope`): bare names, `record` and `previous` all under `extra` (#35295).
  const run = (source: string) => celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, record: ROW, previous: ROW } });

  it('refuses date arithmetic on a date field through record. and previous. under the bare name\'s code, naming the read', () => {
    expect(verdicts('due_date + 1 > 5')).toEqual([{
      code: 'date-arithmetic-run-fails',
      params: { operands: 'google.protobuf.Timestamp + int', reference: 'due_date' },
    }]);
    expect(run('due_date + 1 > 5')).toMatchObject({ ok: false, error: { message: expect.stringContaining('no such overload') } });
    for (const root of ['record', 'previous'] as const) {
      const source = `${root}.due_date + 1 > 5`;
      const errors = errorsOf(source);
      expect(errors.map((e) => ({ code: e.code, params: e.params })), source).toEqual([{
        code: 'date-arithmetic-run-fails',
        params: { operands: 'google.protobuf.Timestamp + int', reference: `${root}.due_date` },
      }]);
      expect(errors[0].message, source).toContain(`date arithmetic \`google.protobuf.Timestamp + int\` — \`${root}.due_date\` is a date`);
      expect(errors[0].message, source).toContain('a flow condition that cannot be evaluated fails the run');
      // The run faults on the date-only text, exactly as the bare spelling does.
      expect(run(source), source).toMatchObject({ ok: false });
    }
  });

  it('CONTROL: a datetime field\'s root reads take exactly the bare name\'s verdict', () => {
    const [bare] = verdicts('picked_up_at + 1 > 5');
    expect(bare).toEqual({
      code: 'date-arithmetic-run-fails',
      params: { operands: 'google.protobuf.Timestamp + int', reference: 'picked_up_at' },
    });
    for (const root of ['record', 'previous'] as const) {
      const source = `${root}.picked_up_at + 1 > 5`;
      expect(verdicts(source), source).toEqual([{ ...bare, params: { ...bare.params, reference: `${root}.picked_up_at` } }]);
    }
  });

  it('takes the row\'s outcome arm: run-may-fail where none is declared, run-fails kept when bare names are unproven or shadowed', () => {
    const undeclared: ExprSchemaHint = { ...CONDITION, faultOutcome: undefined };
    expect(codes('due_date + 1 > 5', undeclared)).toEqual(['date-arithmetic-run-may-fail']);
    expect(codes('record.due_date + 1 > 5', undeclared)).toEqual(['date-arithmetic-run-may-fail']);
    expect(errorsOf('record.due_date + 1 > 5', undeclared)[0].message)
      .toContain('this faults wherever `record.due_date` holds the date when the condition runs');
    // A node that can bind a name no reader sees moves a bare name's arm, never a root read's.
    const unproven: ExprSchemaHint = { ...CONDITION, bareNamesUnproven: true };
    expect(codes('due_date + 1 > 5', unproven)).toEqual(['date-arithmetic-run-may-fail']);
    expect(codes('record.due_date + 1 > 5', unproven)).toEqual(['date-arithmetic-run-fails']);
    // A flow variable holding the bare name is not the field; the root read still is.
    const shadowed: ExprSchemaHint = { ...CONDITION, flowVariables: ['due_date'] };
    expect(codes('due_date + 1 > 5', shadowed)).toEqual([]);
    expect(codes('previous.due_date + 1 > 5', shadowed)).toEqual(['date-arithmetic-run-fails']);
  });

  it('CONTROL: an ordering against today() and the date-text shapes keep their verdicts, with no second finding', () => {
    for (const source of [
      'record.due_date < today()', 'previous.due_date < today()', 'date(record.due_date) < now()',
      // The rewrites the verdict prescribes (the changeset's FROM → TO).
      'daysBetween(record.due_date, today()) > 5', 'addDays(record.due_date, 1) < today()', 'addDays(previous.due_date, -7) < today()',
    ]) {
      expect(validateExpression('predicate', source, CONDITION), source).toEqual({ ok: true, errors: [], warnings: [] });
    }
    expect(codes('timestamp(record.borrow_date) < now()')).toEqual(['date-text-call-run-fails']);
    expect(codes('record.due_date - record.borrow_date > 3')).toEqual(['date-text-arithmetic-run-fails']);
    expect(codes("record.due_date - record.borrow_date > duration('24h')")).toEqual(['date-text-arithmetic-run-fails']);
    // The text/boolean mismatch the record-root pass already reported is unchanged.
    expect(codes('record.title > 5')).toEqual(['type-mismatch-run-fails']);
  });
});

// [#36377] A flow condition that orders the BARE date name against a text
// literal before it does arithmetic on the field's `record.` / `previous.` read
// (`due_date > "2026-01-01" && record.due_date + 1 > 5`) was refused by no pass:
// the Timestamp typing met the ordering first and stood it down for the bare
// name and the record-root pass alike, and the record-root date-text pass stood
// down because the roots' own typing met date arithmetic first, a shape it read
// as answered elsewhere. The run faults on the `YYYY-MM-DD` text every time. The
// mixed spelling now takes the verdict, code and words its all-bare and
// all-root spellings take.
describe('a flow condition that orders the bare date name before date arithmetic on its record. / previous. read is refused (#36377)', () => {
  const fieldTypes = { title: 'text', borrow_date: 'date', due_date: 'date', picked_up_at: 'datetime' };
  const CONDITION: ExprSchemaHint = { scope: 'flattened', fields: Object.keys(fieldTypes), fieldTypes, faultOutcome: 'run-fails' };
  const errorsOf = (source: string, hint: ExprSchemaHint = CONDITION) => validateExpression('predicate', source, hint).errors;
  const codes = (source: string, hint: ExprSchemaHint = CONDITION) => errorsOf(source, hint).map((e) => e.code);
  const verdicts = (source: string, hint: ExprSchemaHint = CONDITION) =>
    errorsOf(source, hint).map((e) => ({ code: e.code, params: e.params, message: e.message }));
  const ROW = { title: 'Dune', borrow_date: '2026-11-16', due_date: '2026-11-30', picked_up_at: '2026-11-16T09:30:00.000Z' };
  // The engine's scope (`celScope`): bare names, `record` and `previous` all under `extra` (#35295).
  const run = (source: string) => celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, record: ROW, previous: ROW } });

  it('refuses the mixed spelling with exactly the verdict the all-root spelling gets, naming the root read', () => {
    for (const [root, field, op] of [
      ['record', 'due_date', '+ 1'], ['previous', 'due_date', '- 7'], ['record', 'picked_up_at', '+ 1'],
    ] as const) {
      const allRoot = `${root}.${field} > "2026-01-01" && ${root}.${field} ${op} > 5`;
      const mixed = `${field} > "2026-01-01" && ${root}.${field} ${op} > 5`;
      const expected = verdicts(allRoot);
      expect(expected.map((v) => v.code), allRoot).toEqual(['date-text-arithmetic-run-fails']);
      expect(expected[0].params, allRoot).toMatchObject({ reference: `${root}.${field}` });
      expect(verdicts(mixed), mixed).toEqual(expected);
      // Both fault on the field's text on every run.
      expect(run(mixed), mixed).toMatchObject({ ok: false });
    }
    // The all-bare spelling takes the same code, naming the bare name.
    expect(verdicts('due_date > "2026-01-01" && due_date + 1 > 5').map((v) => [v.code, v.params]))
      .toEqual([['date-text-arithmetic-run-fails', { operands: 'DateText + int', reference: 'due_date' }]]);
  });

  it('takes the row\'s outcome arm: run-may-fail where none is declared, run-fails kept when bare names are unproven', () => {
    const mixed = 'due_date > "2026-01-01" && record.due_date + 1 > 5';
    expect(codes(mixed, { ...CONDITION, faultOutcome: undefined })).toEqual(['date-text-arithmetic-run-may-fail']);
    expect(codes(mixed, { ...CONDITION, bareNamesUnproven: true })).toEqual(['date-text-arithmetic-run-fails']);
    // A flow variable holding the bare name leaves the bare ordering `dyn`, so the record-root pass meets the
    // root read's arithmetic first and answers it under `date-arithmetic`, as for `record.due_date + 1 > 5` alone.
    expect(codes(mixed, { ...CONDITION, flowVariables: ['due_date'] })).toEqual(['date-arithmetic-run-fails']);
  });

  it('CONTROL: the arithmetic first keeps its date-arithmetic verdict, and the prescribed rewrites stay clean', () => {
    expect(codes('record.due_date + 1 > 5 && due_date > "2026-01-01"')).toEqual(['date-arithmetic-run-fails']);
    for (const source of [
      'due_date > "2026-01-01" && record.due_date < today()',
      'due_date > "2026-01-01" && daysBetween(record.due_date, today()) > 5',
      'due_date > "2026-01-01" && addDays(previous.due_date, -7) < today()',
    ]) {
      expect(validateExpression('predicate', source, CONDITION), source).toEqual({ ok: true, errors: [], warnings: [] });
    }
  });

  it('the #30025 swap under unproven bare names hands a root read\'s date-arithmetic verdict the row\'s arm', () => {
    // The bare text mismatch is not proven the field's; the root read's date arithmetic is, and its answer wins.
    const unproven: ExprSchemaHint = { ...CONDITION, bareNamesUnproven: true };
    expect(verdicts('title > 5 && record.due_date + 1 > 5', unproven).map((v) => [v.code, v.params])).toEqual([[
      'date-arithmetic-run-fails',
      { operands: 'google.protobuf.Timestamp + int', reference: 'record.due_date' },
    ]]);
  });
});

describe('a flow condition that orders a date against a number in one spelling and adds to its text in the other answers the ordering first (#40706)', () => {
  const fieldTypes = { due_date: 'date', amount: 'number' };
  const CONDITION: ExprSchemaHint = { scope: 'flattened', fields: Object.keys(fieldTypes), fieldTypes, faultOutcome: 'run-fails' };
  const verdicts = (source: string, hint: ExprSchemaHint = CONDITION) =>
    validateExpression('predicate', source, hint).errors
      .map((e) => ({ code: e.code, operator: (e.params as { readonly operator?: string } | undefined)?.operator }));
  const ROW = { due_date: '2026-11-30', amount: 5 };
  const run = (source: string) => celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, record: ROW, previous: ROW } });
  // The literal-first, all-root spelling: the ordering is the first fault, and the run meets it first.
  const LITERAL_ROOT = 'record.due_date > 5 && record.due_date + 1 > 0';

  it('the all-root spelling answers the ordering (the reference the other spellings are held to)', () => {
    expect(verdicts(LITERAL_ROOT)).toEqual([{ code: 'date-number-ordering-run-fails', operator: '>' }]);
    expect(run(LITERAL_ROOT)).toMatchObject({ ok: false });
  });

  it('a number FIELD read by its bare name beside root reads: the ordering, not the date-text arithmetic behind it', () => {
    const source = 'record.due_date > amount && record.due_date + 1 > 0';
    expect(verdicts(source)).toEqual(verdicts(LITERAL_ROOT));
    expect(run(source)).toMatchObject({ ok: false });
  });

  it('the bare date name ordered against the literal, then the root read\'s arithmetic: the ordering', () => {
    const source = 'due_date > 5 && record.due_date + 1 > 0';
    expect(verdicts(source)).toEqual(verdicts(LITERAL_ROOT));
    expect(verdicts(source)).toEqual(verdicts('due_date > 5 && due_date + 1 > 0'));
    expect(run(source)).toMatchObject({ ok: false });
  });

  it('the bare date name ordered against the bare number field, then the root read\'s arithmetic: the ordering', () => {
    const source = 'due_date > amount && record.due_date + 1 > 0';
    expect(verdicts(source)).toEqual(verdicts(LITERAL_ROOT));
    expect(run(source)).toMatchObject({ ok: false });
  });

  it('CONTROL: where the date-text fault comes first it still answers, in any spelling', () => {
    for (const source of ['record.due_date + 1 > 0 && due_date > 5', 'due_date - record.due_date > 5']) {
      expect(verdicts(source).map((v) => v.code), source).not.toContain('date-number-ordering-run-fails');
    }
    expect(verdicts('due_date - record.due_date > amount').map((v) => v.code))
      .toEqual(['date-text-arithmetic-run-fails']);
  });
});

describe('a timestamp() call ordered against a number field read through record roots takes the record-root outcome (#40820 N2)', () => {
  const fieldTypes = { picked_up_at: 'datetime', due_date: 'date', amount: 'number', title: 'text' };
  const fields = Object.keys(fieldTypes);
  const UNPROVEN: ExprSchemaHint = { scope: 'flattened', fields, fieldTypes, faultOutcome: 'run-fails', bareNamesUnproven: true };
  const codes = (source: string, hint: ExprSchemaHint) => {
    const r = validateExpression('predicate', source, hint);
    return { errors: r.errors.map((e) => e.code), warnings: r.warnings.map((w) => w.code) };
  };
  const ROW = { picked_up_at: '2026-11-30T00:00:00Z', due_date: '2026-11-30', amount: 5, title: 'x' };
  const run = (source: string) => celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, record: ROW, previous: ROW } });

  it('read through record roots only, the call takes the run-fails outcome where bare names are unproven, as the field read does', () => {
    const source = 'timestamp(record.picked_up_at) > record.amount';
    expect(codes(source, UNPROVEN).errors).toEqual(['date-number-ordering-run-fails']);
    expect(codes(source, UNPROVEN)).toEqual(codes('record.picked_up_at > record.amount', UNPROVEN));
    expect(run(source)).toMatchObject({ ok: false });
  });

  it('CONTROL: a bare number name keeps run-may-fail where bare names are unproven (a variable there may hold a date)', () => {
    for (const source of ['timestamp(picked_up_at) > amount', 'timestamp(record.picked_up_at) > amount']) {
      expect(codes(source, UNPROVEN).errors, source).toEqual(['date-number-ordering-run-may-fail']);
    }
  });

  it('a bare name inside the call takes run-fails beside a record-root number: whatever it holds, the call faults or answers a timestamp', () => {
    expect(codes('timestamp(picked_up_at) > record.amount', UNPROVEN).errors).toEqual(['date-number-ordering-run-fails']);
  });
});

describe('a record read ordered against a number ahead of a bare date\'s arithmetic answers the ordering (#40820)', () => {
  const fieldTypes = { due_date: 'date', amount: 'number' };
  const CONDITION: ExprSchemaHint = { scope: 'flattened', fields: Object.keys(fieldTypes), fieldTypes, faultOutcome: 'run-fails' };
  const verdicts = (source: string) =>
    validateExpression('predicate', source, CONDITION).errors
      .map((e) => ({ code: e.code, operator: (e.params as { readonly operator?: string } | undefined)?.operator }));
  const ROW = { due_date: '2026-11-30', amount: 5 };
  const run = (source: string) => celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, record: ROW, previous: ROW } });

  it('the root-first, bare-second spelling answers as the all-root and all-bare spellings do', () => {
    const source = 'record.due_date > 5 && due_date + 1 > 0';
    expect(verdicts(source)).toEqual([{ code: 'date-number-ordering-run-fails', operator: '>' }]);
    expect(verdicts(source)).toEqual(verdicts('record.due_date > 5 && record.due_date + 1 > 0'));
    expect(verdicts(source)).toEqual(verdicts('due_date > 5 && due_date + 1 > 0'));
    expect(verdicts('record.due_date > amount && due_date + 1 > 0')).toEqual(verdicts(source));
    expect(run(source)).toMatchObject({ ok: false });
  });

  it('a bare date ordered against a record-read number field, then arithmetic on the bare date: the ordering, as its siblings', () => {
    const source = 'due_date > record.amount && due_date + 1 > 0';
    expect(verdicts(source)).toEqual([{ code: 'date-number-ordering-run-fails', operator: '>' }]);
    expect(verdicts(source)).toEqual(verdicts('record.due_date > record.amount && due_date + 1 > 0'));
    expect(run(source)).toMatchObject({ ok: false });
  });

  it('the arm each flow takes: a flow with no declared outcome and one whose bare names are unproven', () => {
    const fields = Object.keys(fieldTypes);
    const codesAt = (source: string, hint: ExprSchemaHint) => validateExpression('predicate', source, hint).errors.map((e) => e.code);
    const UNDECLARED: ExprSchemaHint = { scope: 'flattened', fields, fieldTypes };
    const UNPROVEN: ExprSchemaHint = { ...CONDITION, bareNamesUnproven: true };
    expect(codesAt('record.due_date > 5 && due_date + 1 > 0', UNDECLARED)).toEqual(['date-number-ordering-run-may-fail']);
    // The ordering reads the record root, which binds the field whatever the bare names hold.
    expect(codesAt('record.due_date > 5 && due_date + 1 > 0', UNPROVEN)).toEqual(['date-number-ordering-run-fails']);
    expect(codesAt('record.due_date > 5 && due_date + 1 > 0', UNPROVEN)).toEqual(codesAt('record.due_date > 5', UNPROVEN));
  });

  it('CONTROL: a record read whose own fault is no date ordering keeps the bare text arithmetic its code, as before', () => {
    const types = { title: 'text', due_date: 'date', borrow_date: 'date' };
    const hint: ExprSchemaHint = { scope: 'flattened', fields: Object.keys(types), fieldTypes: types, faultOutcome: 'run-fails' };
    const codesOf = (source: string) => validateExpression('predicate', source, hint).errors.map((e) => e.code);
    expect(codesOf('record.title > 5 && due_date - borrow_date > 3')).toEqual(['date-text-arithmetic-run-fails']);
  });

  it('CONTROL: where the bare arithmetic comes first it still answers the arithmetic', () => {
    for (const source of ['due_date + 1 > 0 && record.due_date > 5', 'due_date + 1 > 0']) {
      expect(verdicts(source).map((v) => v.code), source).toEqual(['date-arithmetic-run-fails']);
    }
  });
});

/**
 * [#46194] An operator on an optional read was refused already, in the
 * engine's words alone (`no such overload: optional<dyn> > int`). The refusal
 * now names the author's own field and the spellings that work.
 */
describe('an operator on an optional read names both ways out (#46194)', () => {
  type Role = 'predicate' | 'value';
  const only = (source: string, schema?: ExprSchemaHint, role: Role = 'predicate', code = 'cel-optional-read') => {
    const { ok, errors } = validateExpression(role, source, schema);
    expect(ok, source).toBe(false);
    expect(errors, source).toHaveLength(1);
    expect(errors[0]!.code, source).toBe(code);
    return errors[0]!.message;
  };
  const evaluates = (source: string, record: Record<string, unknown>) =>
    celEngine.evaluate({ dialect: 'cel', source }, { record, extra: { previous: null } });

  /**
   * The contract: each spelling the message names, taken word for word out of
   * the message, passes this check and evaluates on the engine, on every row of
   * its shape. A new shape or operator is one entry in a table here.
   */
  describe('every prescribed spelling passes the check and evaluates on every row', () => {
    interface Shape { written: string; plain: string; rows: (value: unknown) => Array<Record<string, unknown>>; guarded: boolean }
    const SHAPES: Record<string, Shape> = {
      plain: { written: 'record.?a', plain: 'record.a', guarded: true, rows: () => [{}] },
      'nested, both steps optional': { written: 'record.?b.?c', plain: 'record.b.c', guarded: true, rows: () => [{}, { b: null }, { b: {} }] },
      'nested, the first step alone': { written: 'record.?b.c', plain: 'record.b.c', guarded: true, rows: () => [{}, { b: null }, { b: {} }] },
      'nested, the last step alone': { written: 'record.b.?c', plain: 'record.b.c', guarded: true, rows: () => [{}, { b: null }, { b: {} }] },
      'three steps': { written: 'record.?b.?c.?d', plain: 'record.b.c.d', guarded: true, rows: () => [{}, { b: null }, { b: {} }, { b: { c: null } }, { b: { c: {} } }] },
      'a quoted key': { written: 'record[?"a"]', plain: 'record.a', guarded: true, rows: () => [{}] },
      indexed: { written: 'record.?t[0]', plain: 'record.t[0]', guarded: false, rows: () => [{}, { t: null }, { t: [] }] },
      'indexed, the index optional': { written: 'record.t[?0]', plain: 'record.t[0]', guarded: false, rows: () => [{}, { t: null }, { t: [] }] },
      'a field of an indexed row': { written: 'record.t[0].?q', plain: 'record.t[0].q', guarded: false, rows: () => [{}, { t: null }, { t: [] }, { t: [null] }, { t: [{}] }] },
    };
    /** The row whose read holds `value`, null included. */
    const holding = (shape: Shape, value: unknown): Record<string, unknown> =>
      shape.plain
        .replace('[0]', '.0').split('.').slice(1)
        .reduceRight<unknown>((inner, key) => (key === '0' ? [inner] : { [key]: inner }), value) as Record<string, unknown>;

    /** `X` is the read. `value`: what it holds on a filled row. */
    interface Op { source: string; value: unknown; fallback: string; boolean: boolean }
    const OPS: Op[] = [
      ...['>', '>=', '<', '<='].flatMap((op): Op[] => [
        { source: `X ${op} 1`, value: 5, fallback: '0', boolean: true },
        { source: `1 ${op} X`, value: 5, fallback: '0', boolean: true },
      ]),
      ...['==', '!='].flatMap((op): Op[] => [
        { source: `X ${op} 1`, value: 5, fallback: '0', boolean: true },
        { source: `1 ${op} X`, value: 5, fallback: '0', boolean: true },
      ]),
      ...['+', '-', '*', '/', '%'].flatMap((op): Op[] => [
        { source: `X ${op} 2`, value: 5, fallback: '1', boolean: false },
        { source: `2 ${op} X`, value: 5, fallback: '1', boolean: false },
        { source: `X ${op} 2 > 1`, value: 5, fallback: '1', boolean: true },
      ]),
      { source: '-X', value: 5, fallback: '0', boolean: false },
      { source: '-X > 2', value: 5, fallback: '0', boolean: true },
      { source: 'X in [1, 5]', value: 5, fallback: '0', boolean: true },
      { source: '1 in X', value: [1], fallback: '[]', boolean: true },
      { source: '!X', value: true, fallback: 'false', boolean: true },
      { source: 'X && true', value: true, fallback: 'false', boolean: true },
      { source: 'true && X', value: true, fallback: 'false', boolean: true },
      { source: 'X || false', value: true, fallback: 'false', boolean: true },
      { source: 'false || X', value: true, fallback: 'false', boolean: true },
      { source: 'X ? true : false', value: true, fallback: 'false', boolean: true },
      { source: 'X ? 1 : 2', value: true, fallback: 'false', boolean: false },
      { source: "record.n == 'z' || X > 1", value: 5, fallback: '0', boolean: true },
      { source: '[1].exists(i, i > X)', value: 5, fallback: '0', boolean: true },
      { source: '[1].map(i, i * X).size() > 0', value: 5, fallback: '0', boolean: true },
    ];
    const CASES = Object.entries(SHAPES).flatMap(([name, shape]) =>
      (['predicate', 'value'] as Role[]).map((role) => ({ name, shape, role })));

    it.each(CASES)('$name, $role', ({ shape, role }) => {
      for (const { source, value, fallback, boolean } of OPS) {
        // A predicate is a boolean; anything else is a value's shape alone.
        if (role === 'predicate' && !boolean) continue;
        const authored = source.replace('X', shape.written);
        const message = only(authored, undefined, role);
        const guard = /behind its guard: `([^`]*)`/.exec(message)?.[1];
        const defaulted = /read a default, `([^`]*)`/.exec(message)?.[1];
        expect(guard !== undefined, authored).toBe(shape.guarded);
        expect(defaulted, authored).toBeDefined();
        if (!shape.guarded) expect(message, authored).not.toContain(`\`${shape.plain}\``);

        const empty = shape.rows(value).map((row) => ({ n: 'y', ...row }));
        const stored = { n: 'y', ...holding(shape, null) };
        const filled = { n: 'y', ...holding(shape, value) };
        const accepted = (prescribed: string) =>
          expect(validateExpression(role, prescribed), prescribed).toEqual({ ok: true, errors: [], warnings: [] });
        const answers = (prescribed: string, row: Record<string, unknown>) => {
          const result = evaluates(prescribed, row);
          expect(result.ok, `${prescribed} on ${JSON.stringify(row)}`).toBe(true);
          if (boolean) expect(typeof (result as { value: unknown }).value, prescribed).toBe('boolean');
          return (result as { value: unknown }).value;
        };

        if (guard) {
          const prescribed = guard.replace('…', source.replace('X', shape.plain)).replace('<default>', boolean ? 'false' : '0');
          accepted(prescribed);
          for (const row of [...empty, stored]) expect([false, 0n, 0], prescribed).toContain(answers(prescribed, row));
          // On a filled row the guard is out of the way.
          expect(answers(prescribed, filled), prescribed).toEqual(answers(source.replace('X', shape.plain), filled));
        }
        const prescribed = source.replace('X', defaulted!.replace('<default>', fallback));
        accepted(prescribed);
        // [#47965] The default stands in for a missing value and for a stored null, and for no other.
        const withFallback = source.replace('X', `(${fallback})`);
        for (const row of [...empty, stored]) expect(answers(prescribed, row), `${prescribed} on ${JSON.stringify(row)}`).toEqual(answers(withFallback, row));
        expect(answers(prescribed, filled), prescribed).toEqual(answers(source.replace('X', shape.plain), filled));
      }
    });

    it.each(Object.entries(SHAPES))('a null test, %s', (_name, shape) => {
      for (const [source, onEmpty] of [['X != null', false], ['null != X', false], ['X == null', true], ['null == X', true]] as const) {
        const authored = source.replace('X', shape.written);
        const message = only(authored);
        const prescribed = /(?:Test the plain read|null default), `([^`]*)`/.exec(message)![1]!;
        expect(validateExpression('predicate', prescribed), prescribed).toEqual({ ok: true, errors: [], warnings: [] });
        for (const row of [...shape.rows(5), holding(shape, null)]) expect(evaluates(prescribed, row), prescribed).toMatchObject({ ok: true, value: onEmpty });
        expect(evaluates(prescribed, holding(shape, 5)), prescribed).toMatchObject({ ok: true, value: !onEmpty });
        // The test guards what follows it, as its author meant.
        const use = onEmpty ? `${prescribed} || ${shape.plain} > 1` : `${prescribed} && ${shape.plain} > 1`;
        for (const row of [...shape.rows(5), holding(shape, null)]) expect(evaluates(use, row), use).toMatchObject({ ok: true, value: onEmpty });
      }
    });

    it('a name a macro binds, inside its body, and the result of a `map()` in a predicate', () => {
      const rows = [{ items: [] }, { items: [{}] }, { items: [{ q: null }] }, { items: [{ q: 5 }] }];
      for (const body of ['record.items.exists(x, BODY)', 'record.items.filter(x, BODY).size() > 0', 'record.items.map(x, BODY).size() > 0']) {
        const [read, plain] = body.includes('map') ? ['x.?q * 2', 'x.q * 2'] : ['x.?q > 1', 'x.q > 1'];
        const guard = /behind its guard: `([^`]*)`/.exec(only(body.replace('BODY', read)))![1]!;
        const prescribed = body.replace('BODY', guard.replace('…', plain).replace('<default>', '0'));
        expect(validateExpression('predicate', prescribed).errors, prescribed).toEqual([]);
        for (const row of rows) expect(evaluates(prescribed, row).ok, `${prescribed} on ${JSON.stringify(row)}`).toBe(true);
      }
    });

    it('`previous`, on an insert too, where it is null', () => {
      const message = only('previous.?b.?c > 1');
      const guard = /behind its guard: `([^`]*)`/.exec(message)![1]!.replace('…', 'previous.b.c > 1');
      const defaulted = /read a default, `([^`]*)`/.exec(message)![1]!.replace('<default>', '0');
      for (const source of [guard, `${defaulted} > 1`]) expect(evaluates(source, {}), source).toMatchObject({ ok: true, value: false });
    });
  });

  it.each([
    ['record.?a > 1', '>'],
    ['record.?a in [1, 2]', 'in'],
    ['-record.?a > 2', '-'],
    ['!record.?a', '!'],
    ['record.?a ? true : false', '?:'],
  ])('names the read and the operator of `%s`, not the dialect', (source, operator) => {
    const message = only(source);
    expect(message).toContain(`\`record.?a\` is an optional read, and \`${operator}\` cannot be applied to one`);
    expect(message).not.toContain('are bare CEL');
  });

  it('names both reads when both sides are optional, and one read once', () => {
    const both = only('record.?a > record.?b');
    expect(both).toContain('`coalesce(record.?a.orValue(null), <default>)`');
    const second = /The same holds for `record\.\?b`: `([^`]*)`, or `coalesce\(record\.\?b\.orValue\(null\), <default>\)`\./.exec(both)![1]!;
    const first = /behind its guard: `([^`]*)`/.exec(both)![1]!;
    const prescribed = first.replace('…', second.replace('…', 'record.a > record.b'));
    for (const row of [{}, { a: 1 }, { b: 1 }, { a: null, b: null }]) expect(evaluates(prescribed, row)).toMatchObject({ ok: true, value: false });
    expect(evaluates(prescribed, { a: 2, b: 1 })).toMatchObject({ ok: true, value: true });
    expect(only('record.?a > record.?a')).not.toContain('The same holds');
  });

  it('where the source compiles to a query filter, names the plain read alone, and only where the condition then lowers', () => {
    const schema: ExprSchemaHint = { scope: 'record', filterCompiled: true };
    const lowers = (source: string) => compileCelToFilter(source, { variables: {} }).ok;
    for (const [source, plain] of [['record.?a > 1', 'record.a > 1'], ['1 < record.?a', '1 < record.a'], ["record.?a in ['x']", "record.a in ['x']"], ["record.n == 'z' || record.?a > 1", "record.n == 'z' || record.a > 1"]] as const) {
      const message = only(source, schema);
      expect(lowers(/behind its guard: `([^`]*)`/.exec(message)![1]!.replace('…', plain)), source).toBe(true);
      expect(message).not.toMatch(/orValue|has\(/);
    }
    expect(only('record.?a != null', schema)).toContain('Test the plain read, `record.a != null`.');
    for (const source of ['record.?b.?c > 1', '!record.?a', 'record.?a + 1 > 2', 'record.?t[0] > 1', 'record.?b.?c != null']) {
      const message = only(source, schema);
      expect(message, source).toContain('it does not compile with the plain read either');
      expect(message, source).not.toMatch(/orValue|has\(|behind its guard/);
    }
    expect(lowers('record.a == false')).toBe(true);
  });

  it('a read through a reference: the null test alone where the site resolves it, and no spelling where it does not', () => {
    const fieldTypes = { r: 'lookup' };
    const hint: ExprSchemaHint = { scope: 'record', fieldTypes };
    for (const role of ['predicate', 'value'] as const) {
      const message = only('record.?r.name == 1', { ...hint, traversalHydration: true }, role);
      expect(message).toContain(`\`record.r.name != null ${role === 'value' ? '? (…) : <default>' : '&& (…)'}\``);
      expect(message).toContain('`coalesce(record.?r.name.orValue(null), <default>)`');
      // CONTROL: `has(record.r)` would be a read of the reference as a value too.
      expect(validateExpression(role, 'has(record.r) && record.r.name != null', { ...hint, traversalHydration: true }).ok).toBe(false);
    }
    // Nothing resolves `r` here, nor `previous.r` anywhere.
    for (const message of [only('record.?r.name == 1', hint), only('previous.?r.name == 1', { ...hint, traversalHydration: true })]) {
      expect(message).toMatch(/Compare `(record|previous)\.r` itself with an id\./);
      expect(message).not.toMatch(/orValue|has\(|behind its guard/);
    }
    expect(only('record.?r == 1', hint)).toContain('`has(record.r) && record.r != null && (…)`');
  });

  it('a brace inside quoted text is not the fault: the optional read is (it answered `cel-template-brace` before)', () => {
    for (const source of ["record.?a == '{x}'", "record.?a == 'Dear {name}'"]) {
      expect(only(source)).toContain('`record.?a` is an optional read');
    }
    // CONTROL: with no optional read, and with a real brace, the braces hint stands.
    for (const source of ["1 + 'a' == '{x}'", '{record.a} > record.?b']) {
      expect(validateExpression('predicate', source).errors[0]!.code, source).toBe('cel-template-brace');
    }
  });

  it('CONTROL: a type fault that is no operator on an optional read keeps its trailer, an optional read beside it or not', () => {
    for (const source of [
      "1 + 'a' > 2", 'optional.of(1) > 1', "record.?a.orValue(0) > 1 && 1 + 'a' > 2",
      // The engine blames the first operator, which has no optional operand: no hint on the second.
      "1 + 'a' > 2 && record.?a > 1", "(1 + 'a') > record.?a",
    ]) {
      const message = only(source, undefined, 'predicate', 'invalid-cel');
      expect(message, source).toContain(' — predicates are bare CEL (e.g. `record.rating >= 4`).');
      expect(message, source).not.toContain('is an optional read');
    }
  });
});

/**
 * [#47569] A sharing rule's condition may hold a yes/no field alone, so a finding
 * about another part of it is not told that the whole does not compile.
 */
describe('a finding beside a yes/no field alone, in a condition that compiles to a query filter (#47569)', () => {
  const sharing = (source: string) => validateExpression('predicate', source, {
    objectName: 'deal', scope: 'record', filterCompiled: true,
    fields: ['active', 'title', 'score', 'due_date'],
    fieldTypes: { active: 'boolean', title: 'text', score: 'number', due_date: 'date' },
  }).errors.map((e) => e.message).join('\n');

  it('an optional read names the guard that works', () => {
    expect(sharing('record.active && record.?score > 1')).toContain('behind its guard: `record.score != null && (…)`');
    expect(sharing('record.title && record.?score > 1')).toContain('it does not compile with the plain read either');
  });

  it('a date ordered against a number says what the filter does', () => {
    expect(sharing('record.active && record.due_date > 5')).toContain('this condition compiles to a query filter');
    expect(sharing('record.title && record.due_date > 5')).toContain('cannot lower this one');
  });
});
