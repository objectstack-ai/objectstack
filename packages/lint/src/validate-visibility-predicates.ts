// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Build-time conditional-visibility diagnostics (ADR-0089 D3b).
 *
 * ADR-0089 unifies the conditional-visibility predicate under the single
 * canonical key **`visibleWhen`** across data fields, view form sections/fields,
 * and page components. The deprecated spellings — `visibleOn` (view form) and
 * `visibility` (page component) — retired at 18 (#23543 F4): each is a spec
 * tombstone, refused by name with the prescription naming `visibleWhen`, so no
 * input this file is handed carries them (measured below, under "Input").
 *
 * ## Why there is no alias-KEY rule here any more (#6318, retired)
 *
 * This file used to carry a fourth rule, `visibility-alias-deprecated`, whose
 * whole job was to report the alias KEY. It was **unreachable on every real
 * input shape** and is gone. The measurement, re-run at retirement time:
 *
 * | alias site | rule fed the RAW authored object | rule fed the `normalized` tier |
 * |---|---|---|
 * | `views[].form.sections[]` | 1 finding | **0** |
 * | `views[].formViews.edit.sections[]` | 1 finding | **0** |
 * | `pages[].regions[].components[]` | 1 finding | **0** |
 *
 * The `normalized` tier is what all three commands hand this rule family
 * (`authoring-rules.ts`, `input: 'normalized'`), and the ADR-0087 D2 conversions
 * `view-visibleOn-to-visibleWhen` / `page-component-visibility-to-visibleWhen`
 * rename the key INSIDE `normalizeStackInput` — whose output *is* that tier. So
 * the key was always already gone. The one shape the rule did still fire on,
 * `views[].sections[]` (a view CONTAINER with top-level sections), is the shape
 * its own unit tests used and the one strict `ViewSchema` refuses outright:
 * "Unrecognized key(s) on this view container: `sections`". A green unit test
 * over a fixture production can never send — the #4984 / #6251 signature.
 *
 * **The surface is still guarded, and better.** Until 18 the same D2
 * conversion shouted through `warnConversionNotice` in `defineStack`, naming the
 * site and the conversion; since the keys retired at 18 the parse itself refuses
 * each by name, at its path, with the rename to `visibleWhen` (the spec
 * tombstones on `FormFieldSchema`, `FormSectionSchema` and `PageComponentSchema`).
 *
 * So no working app lost a signal when the rule went: authors were never hearing
 * this rule, and they heard the conversion notice, now the refusal. Retired under ADR-0049
 * (declared ≠ enforced) rather than re-anchored, because re-anchoring would have
 * had to change `runAuthoringRules`' external input contract — a `packages/lint`
 * public-API question that is the maintainer's to settle, not this file's.
 * `authoring-rule-input-tier.test.ts` (premise 3) holds the regression pins.
 *
 * The three rules that remain judge the predicate's **value**, which the fold
 * carries into `visibleWhen` intact — all three report normally on the
 * normalized tier, and none was affected by the retirement.
 *
 * An app navigation entry's `visible` is walked too, and judged only for what no
 * binding can repair.
 *
 * One advisory rule (`warning` — nothing is broken, a mis-rooted predicate just
 * never matches) plus SIX **gating** rules (`error` — the predicate can never
 * evaluate at all):
 *
 * - `visibility-predicate-syntax` (**error**, #6253) — a predicate the canonical
 *   CEL front end refuses as not being CEL (`country === "USA"` — `===` is not
 *   CEL). See the §Syntax block below for why this surface has to say it and who
 *   owns the verdict.
 * - `visibility-predicate-over-budget` (**error**, #7217) — a predicate the same
 *   front end refuses for its SIZE: flawless bare CEL that overruns a
 *   `DEFAULT_LIMITS` parse bound (`maxAstNodes` 256, `maxDepth` 32, …). Same
 *   verdict, same severity, different EDIT — see §Syntax for why that is worth
 *   its own id.
 * - `visibility-predicate-unknown-function` (**error**, #13594) — a predicate
 *   that PARSES perfectly and calls a function the CEL environment does not
 *   register (`current_user.canApprove(object, verb)`, `totallyBogusFn(1,2)`).
 *   See the §Function existence block below for the ruling that put it here, for
 *   why it was the first `check()` verdict this file adopted.
 * - `visibility-predicate-has-argument` (**error**, #25281) — a predicate that
 *   PARSES and hands `has()` an argument that is not a `.` field selection
 *   (`has(status)`, `has(record.items[0])`), which the engine refuses as
 *   `has() invalid argument` on every evaluation. See §`has()` argument shape
 *   below for the ruling and for why it is the second data-independent verdict
 *   this file adopts, and the last one §Function existence leaves room for.
 * - `visibility-predicate-type-fault` (**error**, #46879) — a predicate that
 *   PARSES and that the engine refuses for its types on every evaluation
 *   (`1 + 'a' == 2`, `type == 'grid'`, `record.?a > 1`). See §Type faults below
 *   for the ruling that revised §Function existence's point 2.
 * - `visibility-bare-identifier` (**error**, #6128 / #5149 requirement 3) — a
 *   predicate referencing a top-level identifier that no binding root can
 *   resolve (`status == 'active'` instead of `record.status == 'active'`). See
 *   the §Bare identifiers block below for the mechanism and the boundaries, and
 *   §The one position this rule does not judge for the metadata-form right-hand
 *   slot it stands down on (#7696).
 * - `visibility-root-mislayered` — a visibility predicate whose binding root does
 *   not match its layer (ADR-0089 D3, §Context). The check is **bidirectional**:
 *   - **runtime** view/page surfaces (`*.view.ts` / `*.page.ts`) bind
 *     `record` + `current_user` (pages also expose `page.<var>`), so a `data.`-rooted
 *     predicate here is a wrong-layer paste that silently never matches (but see
 *     §`data` under an `api` data source); and
 *   - **metadata-editing** forms — the row under edit — bind `data`, so a
 *     `record.`-rooted predicate there is the same bug in the other direction.
 *   That surface is reached two ways: a `*.metadata-form.ts` module, and a form view
 *   declaring `data: { provider: 'schema', schemaId }`, which is judged here on
 *   its own say-so whatever the caller passes (#7815). Only the first has a
 *   file, which is why the EMITTED prose names the surface and never a filename
 *   (#8042) — the `*.metadata-form.ts` mentions that remain below are the ones addressed
 *   to a file-aware CALLER of this function, where the filename is the point.
 *   The layer is read off the METADATA where the metadata declares it, and taken
 *   from the caller (`opts.layer`, default `'runtime'`) only where it does not —
 *   see §Which layer a site is on (#7815).
 *
 * Scope ([ADR-0159 D9]): every `forms[]` item, and a `views[]` entry that IS a
 * bare form view (the metadata-editing form shape), through the shared
 * `view-walk.ts` walk ({@link formItemSites}, {@link formViewSites}; a view
 * container holds lists only, and `listViews.<key>` is filtered out rather
 * than absent) — and `pages`, through the shared `walkPageComponents`
 * traversal. Data-field `visibleWhen` is already covered by
 * `validate-expressions` and is not re-checked here.
 *
 * The predicate family is read off the schema, not guessed: `visibleWhen` is the
 * canonical key on all three carriers (`FormFieldBaseSchema`, `FormSectionSchema`
 * and `PageComponentSchema`), and the only one: the view-side `visibleOn` and the
 * page-side `visibility` are retired tombstones since 18 (#23543 F4).
 *
 * ## Syntax — the one surface where "don't judge syntax" meant nobody judged it
 *
 * `visibility-predicate-syntax` exists because a policy that is right at three
 * call sites was wrong at this one. Both this rule and `validate-null-guards.ts`
 * used to skip a source `parseCelToAst` refuses, on the stated grounds that a
 * second syntax verdict must not be invented. That reasoning holds wherever
 * `validateExpression` (ADR-0032) runs over the same predicate — it does the
 * judging, and a duplicate would only disagree. It does NOT hold here:
 * `validate-expressions.ts` walks objects / flows / actions / sharingRules /
 * hooks and never `views` or `pages`, so on this surface "leave it to the gate
 * that owns it" resolved to no gate at all. `country === "USA"` — the spelling
 * `packages/spec/src/ui/view.test.ts` fixtures prove authors reach for — passed
 * the build with zero diagnostics, and then failed OPEN in the console for the
 * #5149 reason the whole family is about: eval faults, `evalFieldPredicate`
 * returns its fallback, the visibility fallback is `true`, and the element
 * renders unconditionally, pixel-identical to one carrying no predicate.
 * (Still so on a form section or field. A page component with a faulting
 * predicate is HIDDEN from every viewer since objectui#13299; measured in the
 * console for #46879.)
 *
 * Maintainer ruling (#6253, 2026-08-07): **blocking error**, at the same
 * severity every other predicate surface already applies to a syntax fault. No
 * warning tier and no documented exception for this surface — a warning that
 * does not fail CI is silence with extra steps.
 *
 * ### The verdict is still not ours (which is what the old policy was protecting)
 *
 * The policy's real content was "one answer to what parses", and that survives
 * intact: the verdict is `parseCelToAst`'s — the canonical front end, carrying
 * the #3306 rewrite and `DEFAULT_LIMITS` (#4812) — and this rule builds no
 * `Environment` and hand-rolls no tokenizer to second-guess it. What #6253 adds
 * is a REPORT of a verdict already reached, plus the corrective wording the raw
 * parser message lacks: cel-js says `Unexpected character: =` with a caret, which
 * names neither the operator the author actually typed nor the CEL spelling of
 * it. {@link NON_CEL_SPELLINGS} supplies that, and cannot change any verdict —
 * it is consulted only after the parse has already failed.
 *
 * The SYNTAX rule is still deliberately not routed through `validateExpression`
 * / `celEngine.compile`, and the reason is the one this file has always given —
 * quoted here as it stood, because #13594 supersedes exactly one clause of it
 * and leaves the rest standing:
 *
 * > Deliberately NOT `validateExpression` / `celEngine.compile`, though those
 * > are the ADR-0032 entries and the temptation is obvious. `compile()` is parse
 * > **+ type-check**, and the difference is not theoretical: measured, it
 * > rejects `type == 'grid'` with `no such overload: type == string`. That shape
 * > is this file's pinned blind spot (see the CEL-TYPE bullet below) — a
 * > deliberate, test-documented decision to stay conservative — and routing this
 * > rule through `compile()` would silently overturn it from the syntax branch,
 * > widening an `error`-level gate from "does not parse" to "does not
 * > type-check" on a surface whose predicates are overwhelmingly `dyn`. The
 * > ruling says syntax; the parse verdict is exactly syntax.
 *
 * Every sentence there is still true, and `visibility-predicate-syntax` still
 * gives the parse verdict and only the parse verdict. What changed is that ONE
 * verdict inside `compile()` turned out not to be a type-check at all — see
 * §Function existence.
 *
 * ## Function existence — the one `check()` verdict this file adopts (#13594)
 *
 * ### The evidence that reopened it
 *
 * objectui#4421: an authored `current_user.can(object, verb)` predicate passed
 * this gate CLEAN and then faulted at runtime on every surface. Measured
 * side-by-side, with controls, before the ruling:
 *
 * ```text
 * source                          this gate      validateExpression
 * totallyBogusFn(1,2)             CLEAN          ok=false
 * record.x.nosuchmethod('a')      CLEAN          ok=false
 * country === "USA"               syntax         ok=false   <- control: gate reached
 * status == 'active'              bare-ident     ok=true    <- control: gate reached
 * ```
 *
 * Two rows that FIRE are what make the two CLEAN rows a reading rather than a
 * blank run. The card was filed against `validateExpression`; that premise was
 * falsified twice over (published artifact and working tree) — the ADR-0032
 * validator has refused unknown calls since #1877 — and the hole was here, on
 * the one predicate surface `validate-expressions.ts` does not walk.
 *
 * ⚠️ **SINCE — `can` itself is no longer an example of this** (batch #147 item
 * 5, letter A). `@objectstack/formula` registers `can` RECEIVER-ONLY and answers
 * it from `EvalContext.permissions`, so `current_user.can(object, verb)` now
 * resolves here AND evaluates at runtime — publish acceptance and runtime
 * evaluability moved together, which is the property this arm exists to hold.
 * The paragraph above is kept as the RECORD of what the gate was measured to do
 * before the ruling, because that measurement is what the arm rests on; the
 * carriers that used to spell the shape with `can` are re-pointed onto
 * `canApprove` (⛔ not deleted) and read as a pair with the acceptance case
 * beside each of them. A bare `can(object, verb)` still faults, and this gate
 * still says nothing about it: the name exists, so that is a call-FORM fault,
 * exactly like `split` in refinement 3 below.
 *
 * ### The ruling
 *
 * Maintainer, 2026-08-31, on a censused premise (host-registered extra CEL
 * functions in the reachable corpus = **0**, positive control firing): this gate
 * is EXTENDED to report an unknown-function call as an `error`. It is a **scoped
 * supersession** of the parse-only ruling quoted above — superseded for function
 * existence, and for nothing else. The execution comment carries six refinements;
 * three of them are the boundaries below, verbatim.
 *
 * ### Why this is not the widening the old ruling forbade
 *
 * 1. **The oracle is the environment, not a curated list.**
 *    「oracle = 引擎实际注册集(cel-js `check()` 裁定),⛔ 不是 `CEL_STDLIB_FUNCTIONS` 常量。」
 *    The catalog advertises 35 names; the environment registers 72. A gate keyed
 *    on the catalog would refuse 37 functions that evaluate today — which is why
 *    this file asks `@objectstack/formula`'s `firstUnknownFunctionCall` and never
 *    reads a name list of its own. Same discipline as `firstUndeclaredReference`
 *    and `parseCelToAst`: the verdict is never ours (#4812).
 * 2. **Existence is not type-checking.** (Revised by §Type faults: this point
 *    is the record of what #13594 ruled, not of what the gate does now.)
 *    「只拒未知函数裁定,⛔ 不搬运 `check()` 的其他抱怨。」 A `dyn` predicate is
 *    refused only when it NAMES something that does not exist. `type(record.x)
 *    == string` still passes, `type == 'grid'` is still a blind spot, `upper(1,
 *    2)` is still not our business, and `1 + 'a'` is still nobody's. The blind
 *    spot narrows by exactly TWO axes and is pinned that way: function
 *    existence (this ruling) and the `has()` argument shape (ruling 6351260886
 *    on #25281, §`has()` argument shape below). Both are data-independent;
 *    neither reads a type that flows through the predicate.
 * 3. **It cannot be a false positive.** The validation environment and the
 *    runtime environment are the same builder (53 probes, 0 divergence), so a
 *    call this refuses is a call that WILL fault when evaluated. The old ruling's
 *    fear — an `error`-level gate rejecting predicates that work — needs a fault
 *    class that is data-dependent, and existence is not one.
 * 4. **No suggestion is offered.** 「不给 `nearestName` 建议。」 — the measured
 *    hazard was `nearestName('can', <the function set>)` answering `'min'`, two
 *    edits on a three-character name across an unrelated namespace. `can` is a
 *    registered name now, so that exact source no longer reaches this arm; the
 *    refinement is unchanged and the pins are re-pointed onto a name that still
 *    does. The engine's own wording ships verbatim and nothing is guessed on top
 *    of it.
 *
 * The fault this closes is the one metadata validation exists for, and the one
 * an AI author hits hardest: a plausible-looking function name that does not
 * exist is exactly what a generator invents, and on an action surface the
 * consequence is fail-CLOSED and nearly silent — the action vanishes for every
 * user, grant-holders included, behind one deduped `console.warn`.
 *
 * ### NOT MEASURED
 *
 * The census that supplied the premise reached objectstack, objectui and one
 * shipped host app. `cloud` and `objectos` — the two repos that carry host
 * configuration — and published third-party apps were unreachable, and objectui's
 * own template-function registry (`FormulaFunctions`) is a different engine
 * outside this gate's jurisdiction. If a host in one of those registers extra CEL
 * functions, its predicates are refused by this rule. That gap was declared to
 * the maintainer before the ruling and accepted with it.
 *
 * ### The refusal is one verdict and TWO edits (#7217)
 *
 * The canonical front end also refuses a source that overruns a
 * `DEFAULT_LIMITS` bound — valid CEL, merely too big — and `parseCelToAst`
 * returns the same `null` for it as for `===`. That collapse is deliberate on
 * the producer's side and right for a caller that only wants an AST; it is wrong
 * for a caller whose job is to REPORT, and until #7217 this gate was the caller
 * paying for it: an 80-clause conjunction was announced as "not valid CEL" and
 * handed the dialect prescription ("write `==` not `===`, `&&` not `and` …"),
 * which is advice that cannot succeed on a source already spelled in bare CEL.
 * An author who follows the last sentence they were given — an LLM author above
 * all — rewrites operators that were never wrong and returns with the same
 * over-budget predicate.
 *
 * So the two classes are separated **in the explanation, never in the verdict**.
 * The red/green boundary is still exactly what the canonical front end accepts:
 * {@link celRefusal} asks `parseCelToAstWithReason`, which `parseCelToAst` is
 * literally implemented as (same env, same limits, reason discarded), so no
 * source changes colour. Identical inputs are refused before and after; one
 * class of them is told the truth about why, under its own id
 * (`visibility-predicate-over-budget`) for the reason the RLS gate split
 * `rls-predicate-over-budget` off `rls-predicate-unparseable` in #6778 /
 * PR #6831: the consequence is identical, the FIX is not, and `--json` consumers
 * and allowlists key on the id. #7073 / PR #7209 made the same correction at
 * ADR-0032's shared producer, which this gate deliberately does not go through
 * (that is the paragraph above) — hence the same defect had to be fixed here too.
 *
 * ## `has()` argument shape — the second data-independent verdict (#25281)
 *
 * ### The gap
 *
 * `has(status)` and `has(record.items[0])` published clean through this gate
 * and then faulted on every evaluation, so the console drew the guarded element
 * for every user. Nothing here judged them: the #16118 mask below removes every
 * `has(…)` call before the bare-identifier check sees the source, and the one
 * `check()` verdict §Function existence adopted reads only the call template.
 * The engine refuses both as `has() invalid argument` at `compile` and at
 * `evaluate`, whatever the record holds.
 *
 * ### The ruling
 *
 * Ruling 6351260886 on #25281, letter A (a ruling under the maintainer's
 * delegation, reversible on one word): this gate refuses, as an `error`, a
 * `has()` call whose single argument is not a `.` field selection. It is a
 * scoped extension BESIDE
 * #13594, not a revision of it: that ruling's approved scope — function
 * existence, no general type checking, `dyn` untouched — stands in full.
 *
 * ### Why it is the same kind of verdict as function existence
 *
 * The CEL definition gives the macro one form, `has(e.f)`, and says `f` must
 * syntactically be an identifier; only the select notation is supported. A
 * bare name and an index are not field selections, and no binding, scope or
 * value makes them evaluate. So the refusal is a fact about the SOURCE, decided
 * before any type is known — the property that admitted function existence
 * ("It cannot be a false positive", point 3 above) — and it reads nothing about
 * the types flowing through the predicate.
 *
 * ### How the verdict is decided
 *
 * On the canonical AST this file already walks for the #16118 mask: a `has`
 * call with exactly one argument whose node is not `.`. That is the engine's
 * verdict by construction — `rewriteIndexedHas` (#25267) lowers every `.`
 * selection over an indexed or call receiver, so after it the engine refuses
 * exactly the arguments that are not `.` — and the equivalence is pinned
 * against `celEngine.compile` in both directions in this file's suite. A call
 * with no argument or with several is not this arm's; the engine refuses it
 * under another message.
 *
 * ### What it reports
 *
 * One finding per predicate, for the first such call, quoting the engine's
 * wording and the argument as written. The hint names the spelling the
 * definition admits and nothing else — `has(<root>.x)` or `'x' in <root>` for a
 * bare name, with the root this layer binds; `size(e) > i` for an index as the
 * last step (`'k' in e` when the index is a string key) — and repeats no
 * null-guard advice, which is `validate-null-guards`' to give. On a
 * metadata-editing form it is `data.x != null` instead (#47957): the reader of
 * that form knows none of those spellings.
 *
 * ### What it does NOT change
 *
 * `has(e.f)` for any `e`, including the indexed and call receivers #25267
 * lowers; every `dyn` predicate; `type(record.x) == string`; the #16118 mask, which stays load-bearing so a
 * refused `has(status)` yields ONE finding (this one) and `has(status) &&
 * status == 'x'` keeps its bare-identifier finding on the unwrapped occurrence;
 * what the console draws on a fault.
 *
 * ## Type faults — point 2 of §Function existence, revised (#46879)
 *
 * The ruling on #13594 (comment 5479573383, 2026-08-31), point 3:
 * 「范围纪律:只查**函数存在性**,不引入一般类型检查 —— 该面谓词以 `dyn` 为主的现状不动」.
 *
 * The maintainer's ruling 8281038699 on #47796 (2027-01-01, letter A) revises
 * that point for this surface, and nothing else in it: on a page component's, a
 * form section's and a form field's `visibleWhen`, a type fault the engine's
 * compile check refuses is an `error`. 6351260886 (§`has()` argument shape) is
 * untouched. An app navigation entry's `visible` takes the same verdict.
 *
 * What the old point protected still holds: a `dyn` operand is never refused.
 * `compile` refuses only where both kinds of value are known from the source,
 * so `type(record.x) == string` and `record.a + 'x' == 'ax'` stay accepted, and
 * `type == 'grid'`, `1 + 'a'`, `upper(1, 2)` and `record.?a > 1` are refused.
 * The one family `compile` refuses and the engine still answers (a bare type
 * name `==` / `!=` a time, a constant) is accepted. A function handed an optional
 * read with no default (`isBlank(record.?a)`) is refused although a predicate
 * around it may answer for some records (#48174), and its finding says so.
 *
 * ⚠️ A metadata-editing form (`{ provider: 'schema', schemaId }`) is not judged
 * here. The ruling's ground is that the engine can never evaluate the source, and
 * the console does not read that form with the engine: its own small reader
 * (`metadata-admin/predicate.ts`) answers `data.type in ['text', 1]`, which the
 * engine refuses. So that layer keeps the verdicts it had before. `visibility-engine-refusal.ts`
 * decides, and its note says how.
 *
 * ## Bare identifiers — the gap between two gates that both wave it through
 *
 * `visibility-bare-identifier` exists because #5149 Repro 1 measured a predicate
 * written with bare field names (`status == 'active'`) passing **every** gate the
 * platform has and then failing OPEN on a form in the console: the identifier resolves to
 * nothing, `evalFieldPredicate` returns its `fallback`, and for visibility that
 * fallback is `true` — so a predicate that never works is pixel-identical to no
 * predicate at all. The maintainer's 2026-08-06 ruling on #5149 kept fail-open
 * and closed the silence from both ends instead: warn-once at runtime
 * (objectui#3541, requirement 2) and refuse the metadata at build time (this
 * rule, requirement 3).
 *
 * The two gates that already exist each miss it for a structural reason, and
 * BOTH reasons must stay written down or this rule reads like a duplicate and
 * gets merged away:
 *
 * - **ADR-0032's identifier gate** (`validate-expressions.ts`) resolves bare
 *   refs on `record`-scoped sites — but its traversal covers objects, flows,
 *   actions, sharing rules and hooks. It never walks `views` or `pages`, so a
 *   view form field's `visibleWhen` is outside it entirely.
 * - **ADR-0089 D3b** (the two rules above, same file) walks exactly this
 *   surface — but it judges the *root* of a predicate that HAS one
 *   (`data.` in a runtime view, `record.` in a metadata form). A predicate with
 *   no root at all matches neither direction and falls through clean.
 *
 * ### How the verdict is decided (two oracles, neither of them ours)
 *
 * The declaredness verdict comes from `@objectstack/formula`'s
 * `firstUndeclaredReference` — the same strict-environment check
 * `validateExpression` uses for the `record`-scoped bare-ref error, so "what
 * resolves" has one answer across the platform. This rule builds no
 * `Environment` of its own: that is the #4812 lesson (a private parse front end
 * silently answers a different question), and the AST it does read comes from
 * `parseCelToAst`, the canonical entry.
 *
 * cel-js reports every undeclared top-level identifier — a bare value AND the
 * ROOT of a dotted path nobody binds (`foo.x`). The AST is walked only to say
 * which of the two the author wrote, so the finding can speak the right
 * sentence; the verdict is the checker's for both.
 *
 * ### Unbound namespace roots (#22212)
 *
 * Until #22212 every receiver-position name was DECLARED before the check, so
 * `has(record.duplicate_of_type) && foo.duplicate_of_type == 'crm_lead'`
 * published clean while the console's engine answered `Unknown variable: foo`
 * and fell open — the same failure the bare spelling of that predicate gated
 * on. The reason recorded for the exclusion was that the set of legal roots was
 * not trustworthy enough to gate on (#6146: `current_user` documented but
 * unbound). That doubt is about MEMBERS of the set — whether a documented root
 * really binds — and this rule still adjudicates none of them. What it judges
 * now is only the COMPLEMENT of a set that is generous by contract:
 *
 * - the checker declares `@objectstack/formula`'s `SCOPE_ROOTS`, a published
 *   "never faults" baseline whose own contract is that a root missing from it
 *   is a false build error, so every root any surface binds must be in it;
 * - plus {@link VIEW_PAGE_EXTRA_ROOTS} (`current_user`, `page`).
 *
 * Measured against what the renderers bind, objectui `main` at the time of
 * #22212: a form field gets `record` + `previous` + the host's predicate scope
 * (`current_user`, `user`, `ctx`, `os`, `features` — `buildExpressionScope`); a
 * page component additionally `page` and the data-source adapter `data`; the
 * metadata-admin form `data` + the same identity roots. Every one is in the
 * union, so a root outside it binds on NO layer — the same "no reading under
 * which it was going to work" bar the bare spelling meets. Wrong-but-BOUND
 * roots (`data.` on a runtime view, `record.` on a metadata form) are still the
 * two ADR-0089 rules' to judge, at `warning`.
 *
 * ### What this rule deliberately does NOT reject
 *
 * - **Comprehension-macro variables.** `record.tags.all(t, t != '')` binds `t`
 *   inside the macro body; the AST reports it as a top-level id, the strict
 *   checker does not. Measured, not assumed — which is exactly why the verdict
 *   is the checker's and not a hand-rolled AST scan.
 * - **Shapes that are legal only under a SPARSE binding (#4953).** That issue
 *   measured the same evaluator giving opposite verdicts on a total vs sparse
 *   record: `has(record.a)` is `true`/`false` and `record.a != null` is
 *   `false`/FAULT depending on which one the surface binds. This rule is immune
 *   to that fork by construction — it never asks whether a KEY is present on a
 *   bound root, only whether the identifier has a root at all, and a rootless
 *   identifier resolves under neither binding. `has(record.x)`,
 *   `record.x != null` and every other guard idiom stay green here, whichever
 *   way #4953 is eventually settled. The exclusion a `has()` argument earns is
 *   keyed to that ARGUMENT's occurrence, never to its name: the same identifier
 *   written bare elsewhere in the predicate is reported exactly as it would be
 *   with no guard beside it (#16118). Whether the argument is one `has()`
 *   accepts at all is §`has()` argument shape's verdict, not this rule's.
 * - **A predicate the canonical front end will not parse.** `parseCelToAst`
 *   returns `null` there, so the declaredness check has no AST to reason about
 *   and this rule gives no BARE-IDENTIFIER verdict on it. That is a division of
 *   labour, not silence: since #6253 the same source is reported by
 *   `visibility-predicate-syntax` — or, since #7217, by
 *   `visibility-predicate-over-budget` when the refusal was a size fault — and
 *   the rules are mutually exclusive by construction: a predicate that parses
 *   cannot be a refusal, and one that does not parse yields no identifiers to
 *   judge. A single broken predicate therefore produces exactly one finding,
 *   never two.
 * - **Nested composite / repeater sub-fields** (`fields[].fields[]`,
 *   `view.zod.ts:1477`). The traversal stops at a section's direct fields. A
 *   sub-field of a repeater row is evaluated against a binding this rule cannot
 *   cite a spec sentence for, and an `error`-level gate must not judge a
 *   convention it cannot name.
 * - **A field whose name collides with a CEL TYPE** — `type`, `int`, `string`,
 *   `bool`, `double`, `bytes`, `list`, `map`, `timestamp`, `duration`,
 *   `null_type`. CEL declares those identifiers itself (they denote type
 *   values), so bare `type == 'grid'` reaches the checker as a type-overload
 *   error rather than an unknown variable, and only the latter is a verdict
 *   here. It cannot be closed by reading the overload message instead:
 *   `type(record.x) == string` is legitimate CEL over the very same names. A
 *   measured blind spot in the safe direction — a missed catch, never a false
 *   build error — pinned by a test so it reads as a decision.
 *
 *   The blind spot is this rule's, not the gate's: since #46879 `type == 'grid'`
 *   is refused by `visibility-predicate-type-fault` (§Type faults), and
 *   `type(record.x) == string` still type-checks clean.
 *
 * ### The one position this rule does not judge (#7696)
 *
 * A bare word on the RIGHT of `==` / `!=`, on a **metadata-editing form**
 * (`{ provider: 'schema', schemaId }`), is not judged here — see
 * `predicate-rhs-position.ts` for the mechanism and
 * `validate-predicate-path-refs.ts`'s §One position, one prescription for the
 * argument. The short form: on that surface the console's evaluator hands the
 * right side to its literal parser and never resolves it (objectui#4049), so
 * this rule's prescription — write `<root>.<word>` — is not a fix but a second
 * defect, and the SAME publish gate refuses it at `error` under
 * `predicate-rhs-path-shaped`. Telling an author to write a spelling the gate
 * refuses is the harm #7696 was filed about, and it is loudest here because
 * this is the finding that BLOCKS.
 *
 * The stand-down is narrow in all three directions that matter:
 *
 * - **Per identifier, not per predicate.** `status == active` is still refused
 *   over `status`; only names occurring *solely* in a right-hand slot are let
 *   through.
 * - **Only where the replacement fires.** A runtime `*.view.ts` / `*.page.ts`
 *   predicate goes to real CEL, where a path on the right is legal and a bare
 *   word there really is a dropped root — `record.status == active` keeps its
 *   `error`, with the same hint it always had.
 * - **Never a silence.** The condition is the same `schemaIdOf` test
 *   `validatePredicatePathRefs` walks on, so every token this rule stops
 *   reporting is reported by that one — as a `warning`, which is the severity
 *   #7659 already argued for a spelling that renders correctly today.
 *
 * ## Which layer a site is on (#7815)
 *
 * `opts.layer` is the layer for sites whose binding environment the metadata
 * does **not** state. A form view that declares `data: { provider: 'schema',
 * schemaId }` states it: that data source is what makes the console's
 * metadata-admin evaluator the thing that renders the surface, and that
 * evaluator binds the row under edit as `data`. So such a site is judged at
 * `metadata` whatever the caller's default is, and every other site (a plain
 * runtime view, every page component) takes `opts.layer`.
 *
 * This is plumbing, not a change to `visibility-root-mislayered`, which was
 * always correct for the layer it was told. What was wrong is that at the
 * **runtime publish gate** (`authoring-rules.ts` → `validateVisibilityPredicates(stack)`,
 * no options) nobody told it: every schema-bound form was judged at the
 * `'runtime'` default, so a correctly `data.`-rooted form drew the advisory
 * telling its author to write `record.`, and `visibility-bare-identifier`'s hint
 * prescribed `record.<word>` on a surface that binds no `record` at all. An
 * advisory that is wrong on correct metadata, at the publish door, for a whole
 * surface class — and nothing goes red, which is what made it survive.
 *
 * Derived per SITE rather than per stack because one stack carries both kinds
 * (each form declares its own `data`),
 * and it is derived from the same `schemaIdOf` call that decides `literalRhs`,
 * so the layer verdict and the right-hand-slot stand-down can never disagree
 * about which surface they are on — the reason `schemaIdOf` is shared in the
 * first place (`predicate-rhs-position.ts`).
 *
 * ⚠️ Acceptance is untouched by the derivation. `visibility-root-mislayered` is
 * `warning` in BOTH directions, so what moves is which advisories an author
 * hears; the three `error` ids fire on exactly the inputs they fired on before,
 * and only the ROOT quoted inside two of their hints changes (`record.x` →
 * `data.x` on a schema-bound form, which is the fix, not a side effect).
 * `runtime-gate.test.ts` pins that error/advisory boundary as a property.
 *
 * ## `data` under an `api` data source (#45680)
 *
 * On a page element whose `dataSource` is `{ provider: 'api', … }`, and on every
 * element nested in it, `data` is the value that binding selects
 * (`PageComponentSchema.visibleWhen`; the console publishes it to the element's
 * subtree). There `data.` is the documented root, so the runtime half of
 * `visibility-root-mislayered` stands down, for exactly that subtree. An element
 * beside it, and one under an OBJECT data source, keeps the advisory.
 *
 * ## One tab of a `page:tabs` (#47847)
 *
 * `properties.items[].visibleWhen` shows or hides one tab, and the console hides
 * the tab from every viewer when it cannot be evaluated. It is judged for what
 * no binding can repair, with the component's ids and wording: syntax, an
 * unregistered function, a refused `has()` argument and a type fault. Size is
 * `validate-page-predicate-bounds.ts`' verdict, which reads this slot already.
 *
 * The judgments about names stop at the component. The tab's evaluator binds
 * more (`PageTabsProps.items[].visibleWhen`): the record's own fields are there
 * as bare names, so `status == 'open'` answers, and `data` is the record. And
 * `record.a == 1 || page.x != ''` answers on some records with no variable `x`.
 * A text holding `${` is not judged either: the console still reads that older
 * spelling, and it works.
 *
 * ## A `page.NAME` the page does not declare (#28725)
 *
 * `page` is a declared root on a page component (`VIEW_PAGE_EXTRA_ROOTS`), so
 * `visibility-bare-identifier` never questions what is read THROUGH it. The
 * console binds `page` to the page's variable store and nothing else
 * (`buildNodeEvaluationScope` → `PageVariablesProvider`): the store is seeded
 * from the declarations alone, and its only writers — a bound element
 * (`usePageVariableBinding`, by a declaration's `source`) and the dashboard
 * filter bar (its own declared filters) — write declared names. So a member
 * of `page` that no `variables[].name` declares is never present: the read
 * faults and the component is hidden from every viewer, with nothing said to its
 * author. `visibility-page-variable-undeclared`
 * refuses it, located at the component, naming the first such read.
 *
 * Judged from the same AST the `has()` check reads (no second parse), on page
 * components only — a view declares no variables, so there is no list to
 * resolve against. Every stand-down is a missed catch, never a false error:
 * an index read (`page['x']`) is not judged, and neither is any predicate in
 * which a comprehension binds `page` as its own loop variable
 * (`[1].exists(page, page > 0)`), since `page.x` there is not the page's.
 */

import {
  collectCelRootIdentifiers,
  firstUndeclaredReference,
  firstUnknownFunctionCall,
  parseCelToAst,
  parseCelToAstWithReason,
  SCOPE_ROOTS,
} from '@objectstack/formula';
import type { CelAstNode, CelBoundsOverrun, UnknownFunctionCall } from '@objectstack/formula';

import { collectionEntries } from './collection-entries.js';
import { subjectCollection } from './subject-reads.js';
import type { UserTextParams } from './finding-user-text.js';
import { walkPageComponents } from './page-walk.js';
import { COMPREHENSION_MACROS, bareRhsOnlyIdentifiers, schemaIdOf } from './predicate-rhs-position.js';
import { formItemName, formItemSites, formViewSites, type ViewSite } from './view-walk.js';
import { engineRefusal, type EngineRefusal } from './visibility-engine-refusal.js';

export const VISIBILITY_ROOT_MISLAYERED = 'visibility-root-mislayered';
export const VISIBILITY_BARE_IDENTIFIER = 'visibility-bare-identifier';
export const VISIBILITY_PREDICATE_SYNTAX = 'visibility-predicate-syntax';
/**
 * Valid CEL that overruns a `DEFAULT_LIMITS` parse bound (`maxAstNodes` 256,
 * `maxDepth` 32, `maxListElements` 64, …) — #7217. A separate id from
 * {@link VISIBILITY_PREDICATE_SYNTAX} for the reason `rls-predicate-over-budget`
 * is a separate id from `rls-predicate-unparseable` (#6778 / PR #6831): the
 * consequence is identical, the FIX is not, and `--json` consumers key on the id.
 */
export const VISIBILITY_PREDICATE_OVER_BUDGET = 'visibility-predicate-over-budget';
/**
 * A predicate calling a function the CEL environment does not register —
 * #13594, the scoped supersession of this file's parse-only ruling (see the
 * module note's §Function existence). A separate id from
 * {@link VISIBILITY_PREDICATE_SYNTAX} for the same reason `over-budget` is one:
 * the source parses perfectly, so the dialect prescription cannot succeed on it
 * and `--json` consumers key on the id.
 */
export const VISIBILITY_PREDICATE_UNKNOWN_FUNCTION = 'visibility-predicate-unknown-function';
/**
 * A predicate handing `has()` an argument that is not a `.` field selection —
 * `has(status)`, `has(record.items[0])` — which the engine refuses as
 * `has() invalid argument` (#25281, ruling 6351260886; see the module note's
 * §`has()` argument shape). A separate id for the reason `unknown-function` is
 * one: the source parses, and the fix is a different edit.
 */
export const VISIBILITY_PREDICATE_HAS_ARGUMENT = 'visibility-predicate-has-argument';
/**
 * A page component predicate reading `page.NAME` where the page declares no
 * variable `NAME` — #28725; see the module note's §A `page.NAME` the page does
 * not declare. A separate id because the fix is a different edit: declare the
 * variable, or correct the name.
 */
export const VISIBILITY_PAGE_VARIABLE_UNDECLARED = 'visibility-page-variable-undeclared';
/**
 * A predicate the engine refuses for its types on every evaluation:
 * `1 + "x" > 2`, `record.?total > 1` (#46879; see §Type faults, and
 * `visibility-engine-refusal.ts` for the verdict).
 */
export const VISIBILITY_PREDICATE_TYPE_FAULT = 'visibility-predicate-type-fault';

export type VisibilitySeverity = 'error' | 'warning';

/**
 * Which binding environment the linted surface belongs to (ADR-0089 §Context):
 * - `runtime`  — `*.view.ts` / `*.page.ts`; binds `record` + `current_user` (+ `page`).
 * - `metadata` — metadata-editing forms (a `*.metadata-form.ts` module, or a form view
 *   declaring `data: { provider: 'schema', schemaId }`); binds `data` (the row
 *   under edit).
 */
export type VisibilityLayer = 'runtime' | 'metadata';

/** Options for {@link validateVisibilityPredicates}. */
export interface VisibilityOptions {
  /**
   * Binding layer for the sites whose layer the metadata does not state.
   * Defaults to `'runtime'`.
   *
   * A form view that declares `data: { provider: 'schema', schemaId }` DOES
   * state it — the metadata-admin evaluator renders that surface and binds the
   * row under edit as `data` — so such a site is judged at `'metadata'`
   * regardless of this option (#7815; see the module note §Which layer a site is
   * on). Pass `'metadata'` to cover the forms that do not carry that data source
   * either, which is what a file-aware caller linting a `*.metadata-form.ts` does.
   */
  layer?: VisibilityLayer;
}

export interface VisibilityFinding {
  /**
   * `warning` for the ADR-0089 D3b advisory (`visibility-root-mislayered`);
   * `error` for the rules that gate — `visibility-predicate-syntax`,
   * `visibility-predicate-over-budget`, `visibility-predicate-unknown-function`,
   * `visibility-predicate-has-argument`, `visibility-predicate-type-fault`
   * (#46879), `visibility-page-variable-undeclared` (#28725) and `visibility-bare-identifier` (see module note).
   */
  severity: VisibilitySeverity;
  /** Diagnostic rule id, e.g. `visibility-root-mislayered`. */
  rule: string;
  /** Human-readable location, e.g. `view "contact_form"`. */
  where: string;
  /** Config path, e.g. `views[2].sections[0].fields[3]`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
  /**
   * The names this finding's user-facing sentence interpolates, set at the
   * `visibility-root-mislayered` push site only (the advisory the publish door
   * returns); the sentence is `validate-visibility-predicates.user-text.ts`
   * (`AuthoringFinding.userTextParams`).
   */
  userTextParams?: UserTextParams;
}

/**
 * The element's owning surface, as the user sentence names it: the form, view
 * or page, by the name the finding's `where` already shows.
 */
interface VisibilitySubject {
  surface: 'form' | 'view' | 'page';
  name: string;
}

type AnyRec = Record<string, unknown>;

/**
 * [#47847] The console evaluates a bare text that holds this with its older
 * reader, not as CEL, so the engine's refusal of it says nothing about a slot
 * inside a component's `properties`.
 */
export const LEGACY_TEMPLATE_HOLE = '${';

/**
 * The canonical predicate key (ADR-0089), and the one read.
 *
 * ## Input — why the retired spellings are not read (#23543 F4)
 *
 * `checkElement` used to read `visibleWhen ?? visibleOn ?? visibility`, for a
 * caller handing this export a raw authored object. Both aliases retired at 18
 * as spec tombstones. The doors that PARSE first — `os validate`, `os build`,
 * `os verify` (`judgeAuthorTimeRules`), `defineStack`, and the metadata save
 * door, which parses the `view` body (a 422 on refusal) before its runtime rule
 * pass — refuse either key by name, so a body they hand this rule cannot carry
 * one. `os lint` is the one door that hands this rule an UNPARSED stack (its
 * `'lint'` run reads the normalized stack on both tiers): there a predicate
 * written under a retired key is nobody's verdict, by design — the parsing
 * doors refuse the key itself, and `os lint` reports no refused shape. Reading
 * the limbs would only judge the value of a key the spec refuses — the
 * consumer-side alias tolerance the retirement ends.
 */
const CANONICAL = 'visibleWhen';

/** Extract the CEL source from a predicate value (string, or `{ source }` envelope). */
function predicateSource(v: unknown): string | undefined {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && typeof (v as AnyRec).source === 'string') {
    return (v as AnyRec).source as string;
  }
  return undefined;
}

/**
 * Does the predicate read a member THROUGH `root`? Asked of the canonical AST,
 * which has no brackets left in it, so `(data).x`, `data['x']` and
 * `data.exists(…)` are the one read they are to the engine, and a `data.x`
 * inside a string literal is none.
 *
 * `ast` is `null` for a source the front end refused. The text answers there:
 * such a predicate has its own `error`, and the root is still worth naming
 * beside it.
 */
function usesRoot(source: string, ast: unknown, root: string): boolean {
  if (ast) return readsThroughRoot(ast, root);
  // `<root>` as a leading identifier followed by a property access. The leading
  // `(^|[^.\w$])` guard excludes a nested access like `foo.data` (a field named
  // `data`) or `my_record.x` (an identifier that merely ends in `record`).
  return new RegExp(`(^|[^.\\w$])${root}\\.\\w`).test(source);
}

/**
 * The AST half of {@link usesRoot}. A comprehension that binds `root` as its
 * own loop variable (`record.lines.exists(data, data.qty > 1)`) is judged by
 * its receiver alone: inside the body the name is the variable's.
 */
function readsThroughRoot(node: unknown, root: string): boolean {
  if (Array.isArray(node)) return node.some((child) => readsThroughRoot(child, root));
  if (!isNode(node)) return false;
  const args = node.args;
  if (Array.isArray(args)) {
    if (node.op === 'rcall' && typeof args[0] === 'string' && COMPREHENSION_MACROS.has(args[0])) {
      const bound = Array.isArray(args[2]) ? args[2][0] : undefined;
      if (isNode(bound) && bound.op === 'id' && bound.args === root) {
        return isRootId(args[1], root) || readsThroughRoot(args[1], root);
      }
    }
    if (isRootId(receiverOf(node.op, args), root)) return true;
  }
  return readsThroughRoot(args, root);
}

function isRootId(node: unknown, root: string): boolean {
  return isNode(node) && node.op === 'id' && node.args === root;
}

// ── `visibility-predicate-syntax` (#6253) /
//    `visibility-predicate-over-budget` (#7217) ──────────────────────

/**
 * `source` with every string literal blanked out — same length, so nothing else
 * shifts. The spelling scan below must never read INSIDE a literal, because the
 * two things are independent: `record.msg == 'a === b'` parses fine and never
 * reaches this code at all, while `record.msg == 'x' and record.n > 1` fails on
 * `and` and would otherwise be blamed on the `===`-free string beside it. Only
 * the hint could ever be wrong that way — the verdict is already in — but a hint
 * naming the wrong token is worse than no hint.
 *
 * The alternation is unambiguous by construction (`[^'\\]` and `\\.` cannot both
 * match at one position), so this scans linearly — the same ReDoS discipline
 * `@objectstack/formula`'s `validate.ts` states for its own scanners.
 */
function withoutStringLiterals(source: string): string {
  return source.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, (lit) => ' '.repeat(lit.length));
}

/**
 * Non-CEL operator spellings an author — or a model fluent in JavaScript, SQL and
 * Python — reaches for, each with the CEL token that means the same thing.
 *
 * Every row is MEASURED to fail the canonical parse; none is a guess. None can
 * change a verdict either: the table is consulted only once `parseCelToAst` has
 * already refused the source, so its whole effect is on the wording of a finding
 * that was going to be emitted regardless.
 *
 * Order matters — `===` and `!==` contain shorter operators, so they match first
 * and the bare `=` row last.
 *
 * Deliberately absent, though both are measured to fail the parse and both are
 * still reported (with the front end's own diagnostic): `??`, because CEL has no
 * null-coalescing operator to swap in, and SQL's `IN (…)`, because the CEL
 * spelling changes the list literal too (`('a','b')` → `['a','b']`). A
 * "write X instead of Y" hint that is only half the fix sends the author round a
 * second lap, which is the opposite of self-correcting.
 */
const NON_CEL_SPELLINGS: ReadonlyArray<{
  wrote: string;
  cel: string;
  example: string;
  re: RegExp;
}> = [
  { wrote: '===', cel: '==', example: "record.country == 'USA'", re: /===/ },
  { wrote: '!==', cel: '!=', example: "record.country != 'USA'", re: /!==/ },
  { wrote: '<>', cel: '!=', example: "record.country != 'USA'", re: /<>/ },
  { wrote: 'and', cel: '&&', example: "record.a == 1 && record.b == 2", re: /(?<![.\w$])and(?![\w$])/i },
  { wrote: 'or', cel: '||', example: "record.a == 1 || record.b == 2", re: /(?<![.\w$])or(?![\w$])/i },
  { wrote: 'not', cel: '!', example: '!record.archived', re: /(?<![.\w$])not(?![\w$])/i },
  // Assignment where a comparison was meant. Last, and fenced off from every
  // operator that legitimately contains `=` (`==`, `!=`, `<=`, `>=`).
  { wrote: '=', cel: '==', example: "record.status == 'open'", re: /(?<![=!<>])=(?!=)/ },
];

/** What the canonical front end refused, and the corrective wording for it. */
interface CelSyntaxFault {
  kind: 'syntax';
  /** The front end's own one-line diagnostic, quoted rather than paraphrased. */
  detail: string;
  /** The recognised non-CEL spelling, when the source contains one. */
  token: { wrote: string; cel: string; example: string } | null;
}

/** Valid CEL the front end refused only for being too big (#7217). */
interface CelBoundsFault {
  kind: 'bounds';
  /** WHICH bound, its platform value, and the front end's own summary line. */
  overrun: CelBoundsOverrun;
}

/**
 * The two classes of refusal this file reports, kept apart because the EDIT
 * they call for is different — which is the whole of #7217.
 */
type CelRefusal = CelSyntaxFault | CelBoundsFault;

/**
 * The predicate as it appears in a message — whitespace flattened, long sources
 * elided. [#22161] Capped so the verdict stays one line: the `path` locates the
 * whole predicate, the quote only shows where the fault sits.
 */
function quoteSource(source: string): string {
  const flat = source.replace(/\s+/g, ' ').trim();
  return flat.length > 72 ? `${flat.slice(0, 69)}...` : flat;
}

/**
 * [#22161] What a predicate that can never evaluate does, as the one clause each
 * verdict below ends with. The console falls OPEN on a form section or field and
 * CLOSED on a page component (#46879, measured in the console); each rule id's
 * `os explain` entry (`rule-explanations.ts`) says so.
 */
const NEVER_EVALUATES = 'so it never evaluates and the element always renders';
const NEVER_EVALUATES_ON_PAGE = 'so it never evaluates and the component is hidden from every viewer';

/**
 * [#28663] What a syntax verdict says depends on the surface it is read on, in
 * exactly two places: what a faulting predicate DOES there, and the example the
 * remedy line spells. A form element falls open (it renders); a page component
 * falls closed, and so does an app
 * navigation entry falls closed — the console's nav gate hides the entry from
 * every viewer — and binds no `record`, so a `record.`-rooted example would
 * prescribe a read that resolves to nothing there.
 */
interface SyntaxSurface {
  /** The clause the verdict ends with. */
  consequence: string;
  /** A predicate that parses on this surface, quoted in the remedy line. */
  example: string;
  /**
   * [#28726, folded under #28725] The over-budget remedy line, given the root
   * the site's layer binds. It differs per surface for the reason `example`
   * does: an element collapses onto a field of its row and can precompute into
   * a formula field, while a nav entry binds no `record`, so neither rewrite is
   * one its author can make there.
   */
  overBudgetHint: (root: string) => string;
  /**
   * [#47957] The root this surface binds, where it is not `record`: the
   * {@link NON_CEL_SPELLINGS} examples are spelled on `record`.
   */
  exampleRoot?: string;
}

const ELEMENT_SURFACE: SyntaxSurface = {
  consequence: NEVER_EVALUATES,
  example: "record.status == 'open'",
  // [#22161] One remedy line; that it is a SIZE fault and not a dialect
  // mistake, and why logic this large belongs on the record, are
  // `os explain visibility-predicate-over-budget`.
  overBudgetHint: (root) =>
    `Make the predicate smaller: collapse an \`||\` chain into \`${root}.f in ['a', 'b', …]\`, or precompute ` +
    'the heavy part into a formula/rollup field on the object and test that one field',
};

/**
 * [#47957] The remedies on a metadata-editing form. The console reads that form
 * with its own small reader (`metadata-admin/predicate.ts`), not the engine: a
 * path compared with a literal by `==` or `!=`, `path in ['a', 'b']`, a path
 * alone, `!`, `&&`, `||` and parentheses. It reads no function (`has()` and
 * `size()` included), no index and no `'x' in path`, and shows the element when
 * it meets one, so no remedy here may name one. The form edits metadata, so there
 * is no object to precompute a formula field on either. `predicate.test.ts`
 * beside that reader runs each spelling advised here through it.
 */
const METADATA_FORM_SURFACE: SyntaxSurface = {
  consequence: NEVER_EVALUATES,
  example: "data.type == 'grid'",
  exampleRoot: 'data',
  overBudgetHint: (root) =>
    `Make the predicate smaller: collapse an \`||\` chain into \`${root}.f in ['a', 'b', …]\``,
};

/** The same remedies on a page component, which the console hides on a fault. */
const PAGE_SURFACE: SyntaxSurface = { ...ELEMENT_SURFACE, consequence: NEVER_EVALUATES_ON_PAGE };

/** [#47847] And on one tab of a `page:tabs`, hidden on a fault, header and panel. */
const TAB_SURFACE: SyntaxSurface = {
  ...ELEMENT_SURFACE,
  consequence: 'so it never evaluates and the tab is hidden from every viewer',
};

const NAV_SURFACE: SyntaxSurface = {
  consequence: 'so it never evaluates and the entry is hidden from every viewer',
  // The spec's own example on the nav `visible` key (`app.zod.ts`).
  example: "'org_admin' in current_user.positions",
  // [#22161] One remedy line of at most 200 characters, so one example; the
  // single-permission-check alternative is `os explain` for this id. `exists`
  // over the viewer's positions is the nav-shaped collapse of the usual
  // `'a' in current_user.positions || …` chain.
  overBudgetHint: () =>
    'Make the predicate smaller: collapse an `||` chain into one list test, e.g. ' +
    "`current_user.positions.exists(p, p in ['a', 'b', …])`",
};

/**
 * The one `visibility-predicate-syntax` finding, for every surface that carries
 * a predicate (#6253; app navigation since #28663). One builder, so the id's
 * wording cannot drift between a page component and a nav entry: only the
 * {@link SyntaxSurface} differs.
 */
function syntaxFinding(
  source: string,
  refusal: CelSyntaxFault,
  where: string,
  path: string,
  surface: SyntaxSurface,
): VisibilityFinding {
  return {
    severity: 'error',
    rule: VISIBILITY_PREDICATE_SYNTAX,
    where,
    path,
    message:
      `visibility predicate is not valid CEL — ${refusal.detail} ` +
      `(predicate: \`${quoteSource(source)}\`), ${surface.consequence}`,
    // [#22161] One remedy line; the other-language spellings CEL does not
    // parse are `os explain visibility-predicate-syntax`.
    hint: refusal.token
      ? `\`${refusal.token.wrote}\` is not a CEL operator — CEL spells it ` +
        `\`${refusal.token.cel}\`. Replace \`${refusal.token.wrote}\` with ` +
        `\`${refusal.token.cel}\`, e.g. ` +
        `\`${refusal.token.example.replace(/record\./g, `${surface.exampleRoot ?? 'record'}.`)}\`.`
      : `Visibility predicates are bare CEL, e.g. \`${surface.example}\`: fix the syntax ` +
        `error the verdict quotes`,
  };
}

/**
 * The one `visibility-predicate-over-budget` finding (#7217; app navigation
 * since #28726), built once for the reason {@link syntaxFinding} is: the
 * verdict sentence cannot drift between a page component and a nav entry, and
 * only the {@link SyntaxSurface}'s consequence clause and remedy line differ.
 * `root` is the root the site's layer binds, quoted in an element's remedy.
 */
function overBudgetFinding(
  refusal: CelBoundsFault,
  where: string,
  path: string,
  surface: SyntaxSurface,
  root: string,
): VisibilityFinding {
  // [#22161] The bound names its own limit, so the front end's summary line
  // is echoed only when it does not; the predicate is not echoed at all —
  // it is over budget by definition, and the `path` locates it.
  const named = refusal.overrun.limit && refusal.overrun.limitValue !== null;
  return {
    severity: 'error',
    rule: VISIBILITY_PREDICATE_OVER_BUDGET,
    where,
    path,
    message:
      `visibility predicate is syntactically valid CEL but overruns ${boundName(refusal.overrun)}` +
      `${named ? '' : ` (${refusal.overrun.summary})`}, ${surface.consequence}`,
    hint: surface.overBudgetHint(root),
  };
}

/** The rule id of each {@link EngineRefusal}. */
const ENGINE_REFUSAL_RULE: Readonly<Record<EngineRefusal['kind'], string>> = {
  'unknown-function': VISIBILITY_PREDICATE_UNKNOWN_FUNCTION,
  'has-argument': VISIBILITY_PREDICATE_HAS_ARGUMENT,
  type: VISIBILITY_PREDICATE_TYPE_FAULT,
};

/**
 * The one `visibility-predicate-type-fault` finding, for every surface (#46879).
 * `root` is a root the surface binds, for the optional-read remedy.
 */
function typeFaultFinding(
  refusal: Extract<EngineRefusal, { kind: 'type' }>,
  where: string,
  path: string,
  consequence: string,
  example: string,
  root: string,
): VisibilityFinding {
  return {
    severity: 'error',
    rule: VISIBILITY_PREDICATE_TYPE_FAULT,
    where,
    path,
    // The engine's words can be long, and with them the `path` is enough to
    // find the predicate, so it is not quoted ([#22161] one short line).
    // [#48174] A refused call fails where it is reached, and the predicate may answer without it.
    message: refusal.call
      ? `visibility predicate hands a function an optional value, \`${refusal.call.name}\`, which the engine refuses, `
        + consequence.replace('it never evaluates and', 'where it needs that call')
      : `visibility predicate is refused by the engine: ${refusal.detail}, ${consequence}`,
    hint: refusal.call ? refusal.call.remedy : refusal.optional
      ? '`a.?b` is an optional read, not a value: write a plain read behind a guard, e.g. '
        + `\`has(${root}.total) && ${root}.total != null && ${root}.total > 1\``
      : `Compare and combine values of one type only, e.g. \`${example}\``,
  };
}

/**
 * The finding for a navigation entry's `visible` that parses and that the engine
 * refuses on every evaluation (#46879). The remedies name what an entry binds:
 * the viewer, and `data` beside a `dataSource`.
 */
function navEngineRefusalFinding(source: string, refusal: EngineRefusal, where: string, path: string): VisibilityFinding {
  const said = (what: string) =>
    `visibility predicate ${what} (predicate: \`${quoteSource(source)}\`), ${NAV_SURFACE.consequence}`;
  const finding = { severity: 'error' as const, rule: ENGINE_REFUSAL_RULE[refusal.kind], where, path };
  switch (refusal.kind) {
    case 'unknown-function':
      return {
        ...finding,
        message: said(`calls unregistered \`${refusal.name}\``),
        hint: `Call a function in \`CEL_STDLIB_FUNCTIONS\`, or test the viewer, e.g. \`${NAV_SURFACE.example}\``,
      };
    case 'has-argument':
      return {
        ...finding,
        message: said('passes `has()` something other than a field selection'),
        hint: '`has()` takes a field after a dot, e.g. `has(data.total)`',
      };
    case 'type':
      return typeFaultFinding(refusal, where, path, NAV_SURFACE.consequence, NAV_SURFACE.example, 'data');
  }
}

/**
 * The canonical front end's refusal of `source`, or `null` when it parses.
 *
 * Two things are deliberately NOT done here (see the module note's §Syntax):
 * this function neither parses with an environment of its own nor reaches for
 * `celEngine.compile` / `validateExpression`, which would widen the gate from
 * "does not parse" to "does not type-check".
 *
 * ## Why `parseCelToAstWithReason` is NOT that widening (#7217)
 *
 * The verdict is still `parseCelToAst`'s, by construction and not by
 * convention: `parseCelToAst` IS `parseCelToAstWithReason` with the reason
 * thrown away (`cel-engine.ts`: `const parsed = parseCelToAstWithReason(source);
 * return parsed.ok ? parsed.ast : null;`). Identical env, identical limits,
 * identical accept/reject set — so swapping the entrance moves no source across
 * the red/green boundary, which is exactly the property the paragraph above is
 * protecting and exactly what `compile()` would have broken. What the sister
 * entrance adds is the one bit `null` cannot carry: WHICH refusal it was.
 *
 * That bit matters here because `parseCelToAst` collapses "this is not CEL" and
 * "this is CEL, and too big" into one `null` (documented as deliberate on the
 * producer's side, and right for a caller that only needs an AST). A reporter is
 * the caller it is wrong for: until #7217 an 80-clause conjunction — flawless
 * bare CEL, merely past `maxAstNodes` — was announced as "not valid CEL" and
 * prescribed the dialect, i.e. told the author to change the one thing that was
 * never wrong. An author who obeys the last sentence they were handed (an LLM
 * author above all) rewrites the operators and comes back with the same
 * over-budget predicate. Same defect family as #7073 at the producer and
 * #6778 / PR #6831 on the RLS side.
 */
export function celRefusal(source: string): CelRefusal | null {
  // A blank predicate is not a fault at all. The front end answers `empty` for a
  // whitespace-only source, and without this the rule would report
  // `visibleWhen: '   '` — which is "no predicate", exactly what the author
  // meant, and what `validateExpression` itself short-circuits on. Kept as an
  // explicit guard as well as a handled `kind`, so the intent is readable at
  // both ends.
  if (!source.trim()) return null;
  // The verdict, from the one entry that owns it (#4812) — reached through the
  // reason-carrying sister entrance, which answers the SAME parse question.
  const parsed = parseCelToAstWithReason(source);
  if (parsed.ok || parsed.kind === 'empty') return null;
  // Valid CEL, over budget. The bound and its value come from the front end's
  // own structured overrun, never from re-reading its prose (#6223).
  if (parsed.kind === 'bounds') return { kind: 'bounds', overrun: parsed.overrun };
  // A genuine syntax fault: unchanged from #6253, deliberately. The MESSAGE
  // comes from the same package's parse-only classifier — `compile()` would
  // answer a wider question, and re-throwing the parse ourselves would be the
  // private front end #4812 removed.
  const identifiers = collectCelRootIdentifiers(source);
  const detail = identifiers.ok
    // Unreachable while both entries parse the same source through the same env
    // under the same limits. Kept as a truthful fallback rather than a `!`
    // assertion, so a future divergence degrades to a vaguer message instead of
    // throwing inside a linter.
    ? 'the expression could not be parsed'
    : identifiers.error.split('\n')[0].trim();
  const scannable = withoutStringLiterals(source);
  return { kind: 'syntax', detail, token: NON_CEL_SPELLINGS.find((s) => s.re.test(scannable)) ?? null };
}

/**
 * The exceeded bound named in prose, with the platform's value for it.
 *
 * `limit` is `null` only for a bounds fault `@objectstack/formula` cannot NAME
 * (unreachable on cel-js 8.0.0, where `Parser#limitExceeded` always phrases it
 * `Exceeded <key> (<n>)`). Degrade honestly there rather than guess a key, which
 * would send the author to shorten the wrong axis — the same choice the RLS gate
 * makes on the same field.
 */
function boundName(overrun: CelBoundsOverrun): string {
  return overrun.limit && overrun.limitValue !== null
    ? `the \`${overrun.limit}\` budget (platform limit ${overrun.limitValue})`
    : "one of the platform's parse budgets";
}

// ── `visibility-bare-identifier` (#6128) ────────────────────────────

/**
 * Binding roots this surface exposes BEYOND the generous set
 * `@objectstack/formula`'s strict environment already declares (`record`,
 * `previous`, `data`, `parent`, `user`, `ctx`, … — `cel-engine.ts` SCOPE_ROOTS,
 * which errs toward declaring more precisely because a missing root is a false
 * build error while an extra one is only a missed catch).
 *
 * Both entries are read off the schema rather than chosen here:
 * `view.zod.ts:1416` / `:1510` state the runtime form binding as
 * `record` + `current_user`, and `page.zod.ts:143` adds page state as
 * `page.<var>` for a page component. The runtime side binds `record` +
 * `previous` + a caller-supplied extra scope (objectui
 * `packages/core/src/evaluator/fieldRules.ts` `evalFieldPredicate`), so the
 * union — not either list alone — is the safe set for an `error`-level gate.
 *
 * `current_user` is declared here even though #6146 measured it as
 * documented-but-unbound at both ends: whether that root RESOLVES is that
 * issue's verdict to give, and this rule must not pre-empt it by reporting a
 * spelling the spec currently tells authors to write.
 */
const VIEW_PAGE_EXTRA_ROOTS = ['current_user', 'page'] as const;

type AnyNode = { op?: string; args?: unknown };

function isNode(v: unknown): v is AnyNode & CelAstNode {
  return !!v && typeof v === 'object' && typeof (v as AnyNode).op === 'string';
}

/**
 * Every identifier the source uses in a **receiver position** — `a.b`, `a?.b`,
 * `a['b']`, `a.exists(…)`. The author is treating each of these as a namespace.
 *
 * [#22212] This set no longer DECLARES anything — it CLASSIFIES. It used to be
 * declared before the strict check, which narrowed the rule to bare VALUE
 * references and left every unbound namespace (`foo.duplicate_of_type`) to
 * publish clean while the console's engine refused it with `Unknown variable:
 * foo` and fell open. The verdict is now the checker's alone, against the
 * roots it already declares plus {@link VIEW_PAGE_EXTRA_ROOTS}; this set only
 * decides which of the two sentences the finding speaks — a name the author
 * wrote as a namespace gets the unbound-ROOT wording, any other the
 * bare-identifier one. See §Unbound namespace roots in the module note for why
 * the checker's root set is now a sound basis for an `error`.
 */
function namespaceRoots(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const child of node) namespaceRoots(child, out);
    return;
  }
  if (!isNode(node)) return;
  const args = node.args;
  if (Array.isArray(args)) {
    const receiver = receiverOf(node.op, args);
    if (isNode(receiver) && receiver.op === 'id' && typeof receiver.args === 'string') {
      out.add(receiver.args);
    }
  }
  namespaceRoots(args, out);
}

/**
 * What a member read or a receiver-style call is made on, or `undefined` for
 * any other node. `.` / `.?` / `[]` hold the receiver first; `rcall` (such as
 * `record.tags.all(t, …)`) holds the method NAME first and the receiver second.
 */
function receiverOf(op: string | undefined, args: readonly unknown[]): unknown {
  if (op === 'rcall') return args[1];
  return op === '.' || op === '.?' || op === '[]' ? args[0] : undefined;
}

/**
 * The literal that stands in for a masked `has(…)` call. Padded to the call's
 * own width so the rewrite is length-preserving — the source handed to the
 * checker keeps every other token at its original offset, and the spans stay
 * valid whatever order they are applied in.
 */
const HAS_MASK = 'true';

/**
 * Half-open `[start, end)` source spans of every `has(…)` call in `ast`.
 * Returns `false` — meaning "do not rewrite anything" — if any span is missing
 * or does not line up with the source, so an AST shape this has not measured
 * costs coverage rather than producing a wrong span.
 *
 * A `has()` call is not descended into: the whole call, its ARGUMENT included,
 * is what gets masked, which is precisely the exclusion a `has()` argument
 * earns (it is a select target, not a bare value).
 */
function hasCallSpans(node: unknown, source: string, out: Array<[number, number]>): boolean {
  if (Array.isArray(node)) {
    for (const child of node) if (!hasCallSpans(child, source, out)) return false;
    return true;
  }
  if (!isNode(node)) return true;
  const args = node.args;
  if (node.op === 'call' && Array.isArray(args) && args[0] === 'has') {
    const { start, end } = node as { start?: unknown; end?: unknown };
    if (!Number.isInteger(start) || !Number.isInteger(end)) return false;
    const from = start as number;
    const to = end as number;
    if (from < 0 || to > source.length || to - from < HAS_MASK.length) return false;
    if (!source.slice(from, to).startsWith('has')) return false;
    out.push([from, to]);
    return true;
  }
  return hasCallSpans(args, source, out);
}

/**
 * `source` with every `has(…)` call replaced by a `true` literal of the same
 * width, or `source` unchanged when it carries none (or carries one this cannot
 * locate exactly).
 *
 * This is what keeps the `has()` exclusion keyed to the OCCURRENCE rather than
 * to the NAME (#16118). Two facts make the rewrite necessary:
 *
 *  - A `has()` argument is a legitimate select target, so the occurrence that
 *    IS the argument must earn no bare-identifier verdict — including the
 *    `has(x)` spelling, where the argument is not a select at all.
 *  - `firstUndeclaredReference` reads the FIRST error cel-js's checker reports
 *    and acts only on `Unknown variable: X`. A bare `has(x)` fails that check
 *    with `has() invalid argument` instead, and a first error of a different
 *    class masked every undeclared reference BEHIND it in the same predicate —
 *    the same name and any other. `has(x) && x == 'q'` and
 *    `has(x) && y == 'q'` both published clean.
 *
 * Masking the call before the checker sees it removes both at once: the
 * argument occurrence is gone, and every other occurrence is judged exactly as
 * it would be with no guard written at all.
 *
 * The direction is safe by construction: the rewrite only DELETES source, so
 * every name the checker can now report is an identifier written outside a
 * `has()` call in the original. It cannot invent one. The rest of the predicate
 * reaches the checker byte-identical, so the shapes the checker owns —
 * comprehension-macro variables above all — keep the verdict they have without
 * a guard.
 */
function maskHasCalls(source: string, ast: unknown): string {
  const spans: Array<[number, number]> = [];
  if (!hasCallSpans(ast, source, spans) || spans.length === 0) return source;
  let masked = source;
  for (const [from, to] of spans) {
    masked = masked.slice(0, from) + HAS_MASK.padEnd(to - from, ' ') + masked.slice(to);
  }
  return masked;
}

// ── `visibility-predicate-has-argument` (#25281) ────────────────────

/**
 * A `has()` call whose one argument is not a `.` field selection — what the
 * engine refuses as `has() invalid argument` — and how the author wrote it:
 *
 * - `bare`  — a name alone (`has(status)`);
 * - `index` — an index as the LAST step (`has(record.items[0])`);
 * - `other` — anything else that is not a selection (`has(record.?a)`,
 *   `has(f(x))`, `has(record.a == 1)`, a literal).
 */
interface RefusedHasArgument {
  kind: 'bare' | 'index' | 'other';
  /** The argument as written. */
  argument: string;
  /** `bare`: the name. */
  name?: string;
  /** `index`: the indexed receiver and the index, as written. */
  receiver?: string;
  index?: string;
  /** `index`: the index is a string literal (`e['k']`), so it names a map key. */
  stringKey?: string;
  /** `other`, written `e.?f`: the receiver and the field. */
  optional?: { receiver: string; field: string };
}

/** The source text `node` spans, or `undefined` when the AST carries no usable span. */
function spanText(node: unknown, source: string): string | undefined {
  if (!isNode(node)) return undefined;
  const { start, end } = node as { start?: unknown; end?: unknown };
  if (!Number.isInteger(start) || !Number.isInteger(end)) return undefined;
  const from = start as number;
  const to = end as number;
  if (from < 0 || to > source.length || to <= from) return undefined;
  return source.slice(from, to);
}

/**
 * The first `has()` call in `ast`, in source order, whose single argument is
 * not a `.` field selection — or `null` when every `has()` takes one.
 *
 * The test is the one the module note's §`has()` argument shape states: the
 * canonical AST (`parseCelToAst`, the tree {@link hasCallSpans} already walks)
 * keeps the authored `has(…)` call, and the engine refuses exactly the one-
 * argument calls whose argument node is not `.` — after `rewriteIndexedHas`
 * lowers every `.` selection over an indexed or call receiver, no `.` argument
 * is refused and every other one is. `validate-visibility-predicates.test.ts`
 * pins that equivalence against `celEngine.compile`. A call with no argument or
 * with several is not this arm's: the engine refuses it under another message,
 * and nothing here names a shape for it.
 */
function firstRefusedHasArgument(node: unknown, source: string): RefusedHasArgument | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = firstRefusedHasArgument(child, source);
      if (found) return found;
    }
    return null;
  }
  if (!isNode(node)) return null;
  const args = node.args;
  if (node.op === 'call' && Array.isArray(args) && args[0] === 'has'
    && Array.isArray(args[1]) && args[1].length === 1) {
    const arg: unknown = args[1][0];
    if (isNode(arg) && arg.op !== '.') {
      const argument = spanText(arg, source) ?? 'its argument';
      const parts: unknown[] = Array.isArray(arg.args) ? arg.args : [];
      if (arg.op === 'id' && typeof arg.args === 'string') {
        return { kind: 'bare', argument, name: arg.args };
      }
      if (arg.op === '[]') {
        const index = parts[1];
        const stringKey = isNode(index) && index.op === 'value' && typeof index.args === 'string'
          ? index.args
          : undefined;
        return {
          kind: 'index',
          argument,
          receiver: spanText(parts[0], source),
          index: spanText(index, source),
          stringKey,
        };
      }
      if (arg.op === '.?' && typeof parts[1] === 'string') {
        const receiver = spanText(parts[0], source);
        if (receiver) return { kind: 'other', argument, optional: { receiver, field: parts[1] } };
      }
      return { kind: 'other', argument };
    }
  }
  return firstRefusedHasArgument(args, source);
}

/**
 * The corrective line for a refused `has()` argument: the spelling the CEL
 * definition admits (`has(e.f)`, `f` an identifier), or the test the author
 * was reaching for. Null-guard advice is `validate-null-guards`' to give and is
 * not repeated here.
 */
function hasArgumentHint(refused: RefusedHasArgument, root: string): string {
  if (refused.kind === 'bare' && refused.name) {
    const name = refused.name;
    // A name the surface binds as a namespace (`record`, `current_user`, …)
    // is the root itself: the fix names a field OF it, never `record.record`.
    // Read off the root LIST, not the declaredness oracle, which also declares
    // CEL's own type names (`type`, `string`, …) — see `SCOPE_ROOTS`.
    const roots: readonly string[] = [...SCOPE_ROOTS, ...VIEW_PAGE_EXTRA_ROOTS];
    if (roots.includes(name)) {
      return `\`has()\` tests a field of \`${name}\`, never \`${name}\` itself: write ` +
        `\`has(${name}.<field>)\` or \`'<field>' in ${name}\``;
    }
    return `\`has()\` tests a field on a namespace: write \`has(${root}.${name})\` or \`'${name}' in ${root}\``;
  }
  if (refused.kind === 'index' && refused.receiver && refused.index) {
    return refused.stringKey !== undefined
      ? `\`has()\` cannot test a bracketed key: write \`'${refused.stringKey}' in ${refused.receiver}\``
      : `\`has()\` cannot test an element: write \`size(${refused.receiver}) > ${refused.index}\``;
  }
  if (refused.optional) {
    const { receiver, field } = refused.optional;
    return `\`has()\` takes a plain selection: write \`has(${receiver}.${field})\``;
  }
  return `\`has()\` takes one field selection, e.g. \`has(${root}.<field>)\`, never a call, literal or operator`;
}

/** A path the metadata-editing form's reader resolves: dotted names on a root it binds. */
const METADATA_FORM_PATH = /^(?:data|current_user|user|ctx|os)(?:\.[A-Za-z_$][\w$]*)*$/;

/**
 * [#47957] The corrective line for a refused `has()` argument on a
 * metadata-editing form. That form's reader knows no `has()`, no `size()`, no
 * index and no `'x' in path` ({@link METADATA_FORM_SURFACE}), so every line
 * {@link hasArgumentHint} writes would leave the element on every draft. The
 * presence test it does read is `path != null`, false for a missing key and for
 * a stored null. Where the argument names no field the line shows the form only.
 */
function metadataFormHasArgumentHint(refused: RefusedHasArgument): string {
  const write = (path: string) => `This form does not read \`has()\`: write \`${path} != null\``;
  const { name, receiver, stringKey, optional } = refused;
  if (name !== undefined) {
    if (name === 'data' || name === 'current_user' || name === 'user') return write(`${name}.<field>`);
    return write((SCOPE_ROOTS as readonly string[]).includes(name) || name === 'page' ? 'data.<field>' : `data.${name}`);
  }
  const selected = optional
    ? `${optional.receiver}.${optional.field}`
    : receiver !== undefined && stringKey !== undefined ? `${receiver}.${stringKey}` : undefined;
  if (selected !== undefined && METADATA_FORM_PATH.test(selected)) return write(selected);
  return 'This form reads neither `has()` nor another call, and no index: test a field by its name, e.g. '
    + '`data.<field> != null`';
}

/**
 * The first identifier in `source` that no binding root can resolve — a bare
 * value or, since #22212, the root of a namespace nobody binds — or `null` when
 * every reference resolves. See the module note for why this is two oracles
 * (the canonical AST to classify how a name was written, the shared
 * strict-environment checker for the verdict) and for the shapes it
 * deliberately leaves alone.
 *
 * The source reaching the checker is {@link maskHasCalls}'s rewrite, not the
 * author's bytes: a `has(…)` argument is excluded per OCCURRENCE, and every
 * other occurrence of the same name is judged as if no guard were written.
 *
 * `literalRhs` is set for a METADATA-EDITING form, where the console's
 * evaluator hands the right of `==` / `!=` to its literal parser and never
 * resolves it (objectui#4049). A bare word there is not a dropped root — it is
 * a literal, possibly missing its quotes — and `predicate-rhs-path-shaped`
 * (#7659) is the rule that says so, with the two spellings this surface
 * actually accepts. Standing down here is what makes that ONE finding instead
 * of two that prescribe opposite fixes (#7696). It is fed through the DECLARED
 * list rather than post-filtering the verdict — the conservative direction: a
 * name added there can only remove a finding, never invent one. A DOTTED chain
 * on the right stands down the same way ({@link rhsChainRoots}).
 */
function firstUnboundReference(source: string, literalRhs: boolean): UnboundReference | null {
  const ast = parseCelToAst(source);
  // Not parseable through the canonical front end (syntax fault, or over
  // DEFAULT_LIMITS) — not this rule's verdict to give.
  if (!ast) return null;
  const rooted = new Set<string>();
  namespaceRoots(ast, rooted);
  const literalSlot = literalRhs ? [...bareRhsOnlyIdentifiers(ast), ...rhsChainRoots(ast)] : [];
  const name = firstUndeclaredReference(maskHasCalls(source, ast), [
    ...VIEW_PAGE_EXTRA_ROOTS,
    ...literalSlot,
  ]);
  return name === null ? null : { name, rooted: rooted.has(name) };
}

/** The first reference no binding root resolves, and how the author wrote it. */
interface UnboundReference {
  name: string;
  /** `true` when the author used it as a namespace (`name.x`), not as a value. */
  rooted: boolean;
}

/**
 * [#22212] Roots of a DOTTED chain in the right-hand slot of `==` / `!=` —
 * `data.type == foo.bar` yields `foo`. Fed to the declared list on a
 * metadata-editing form only, for #7696's reason one step further: there a
 * path on the right is `predicate-rhs-path-shaped`'s `error` arm, which
 * prescribes a quoted literal, and an unbound-root finding prescribing a
 * different root for the same token would send the author between two fixes.
 * Over-approximate on purpose (any occurrence on the right counts, macro
 * bodies included): a name added here can only remove a finding.
 */
function rhsChainRoots(node: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(node)) {
    for (const child of node) rhsChainRoots(child, out);
    return out;
  }
  if (!isNode(node)) return out;
  const args = node.args;
  if ((node.op === '==' || node.op === '!=') && Array.isArray(args) && args.length === 2) {
    let cur: unknown = args[1];
    let dotted = false;
    while (isNode(cur) && (cur.op === '.' || cur.op === '.?' || cur.op === '[]') && Array.isArray(cur.args)) {
      dotted = true;
      cur = cur.args[0];
    }
    if (dotted && isNode(cur) && cur.op === 'id' && typeof cur.args === 'string') out.add(cur.args);
  }
  rhsChainRoots(args, out);
  return out;
}

/**
 * The root an author on this layer should have written. Runtime view/page
 * surfaces bind the live record as `record`; a metadata-editing form binds the
 * row under edit as `data` (ADR-0089 D3, §Context) — whether that form was
 * authored as a `*.metadata-form.ts` module or published as a schema-bound form view.
 */
const CANONICAL_ROOT_BY_LAYER: Record<VisibilityLayer, string> = {
  runtime: 'record',
  metadata: 'data',
};

/**
 * Per-layer mis-rooted-predicate description. The `runtime` layer forbids the
 * metadata-editing-form root (`data.`); the `metadata` layer forbids the runtime
 * record-surface root (`record.`) — ADR-0089 D3 spells out both directions.
 */
const MISLAYER_BY_LAYER: Record<
  VisibilityLayer,
  { forbiddenRoot: string; message: (outcome: string) => string; hint: string }
> = {
  runtime: {
    forbiddenRoot: 'data',
    message: (outcome) =>
      'visibility predicate is rooted at `data.`, the root a metadata-editing form binds, so on ' +
      `this runtime view/page surface it never matches and ${outcome}`,
    hint:
      'Runtime record surfaces bind `record` + `current_user` (pages also ' +
      "expose `page.<var>`, and `data` on and inside an element with an `api` data source). " +
      "Use e.g. `record.status == 'open'` instead of `data.status == 'open'`.",
  },
  metadata: {
    forbiddenRoot: 'record',
    message: (outcome) =>
      'visibility predicate is rooted at `record.`, the root a runtime view/page surface binds, so ' +
      `on this metadata-editing form it never matches and ${outcome}`,
    hint:
      'Metadata-editing forms bind `data` (the row under edit). Use e.g. ' +
      "`data.type == 'grid'` instead of `record.type == 'grid'`.",
  },
};

/**
 * [#28725] The first `page.NAME` / `page.?NAME` member read whose `NAME` is not
 * in `declared`, in source order, or `null` when every one resolves — or when a
 * comprehension anywhere in the predicate binds `page` as its loop variable
 * (then `page.x` is not the page's, and the predicate is not judged).
 */
function firstUndeclaredPageRead(ast: unknown, declared: ReadonlySet<string>): string | null {
  const reads: string[] = [];
  let shadowed = false;
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    if (!isNode(node)) return;
    const args = node.args;
    if (node.op === 'rcall' && Array.isArray(args) && typeof args[0] === 'string' && COMPREHENSION_MACROS.has(args[0])) {
      const bound = Array.isArray(args[2]) ? args[2][0] : undefined;
      if (isNode(bound) && bound.op === 'id' && bound.args === 'page') shadowed = true;
    }
    if ((node.op === '.' || node.op === '.?') && Array.isArray(args) && typeof args[1] === 'string') {
      const receiver = args[0];
      if (isNode(receiver) && receiver.op === 'id' && receiver.args === 'page') reads.push(args[1]);
    }
    visit(args);
  };
  visit(ast);
  if (shadowed) return null;
  return reads.find((name) => !declared.has(name)) ?? null;
}

/** [#28725] The names a page's `variables` list declares. */
function declaredPageVariables(page: AnyRec): Set<string> {
  const names = new Set<string>();
  if (!Array.isArray(page.variables)) return names;
  for (const v of page.variables) {
    if (v && typeof v === 'object' && typeof (v as AnyRec).name === 'string') names.add((v as AnyRec).name as string);
  }
  return names;
}

/**
 * Inspect one element carrying a visibility predicate. Emits the mis-layered-root
 * finding (when the effective predicate's binding root does not match `layer`),
 * the syntax / over-budget finding, the unknown-function finding (#13594), the
 * `has()` argument finding (#25281), and the bare-identifier finding.
 *
 * There is no alias-KEY step here: `visibility-alias-deprecated` was retired
 * under #6318 (see the module note for the per-site measurement and for the D2
 * conversion notice that guards the surface instead).
 */
function checkElement(
  el: AnyRec,
  where: string,
  subject: VisibilitySubject,
  path: string,
  layer: VisibilityLayer,
  findings: VisibilityFinding[],
  literalRhs = false,
  pageVariables?: ReadonlySet<string>,
  bindsApiData = false,
  onTab = false,
): void {
  // (1) mis-layered binding root — check the effective predicate (canonical wins)
  // against the root expected for this layer.
  //
  // Canonical key only: the alias limbs went with the retired keys (#23543 F4,
  // see `CANONICAL`).
  const raw = el[CANONICAL];
  const source = predicateSource(raw);
  const refusal = source ? celRefusal(source) : null;
  const ast = source && !refusal ? parseCelToAst(source) : null;
  const rule = MISLAYER_BY_LAYER[layer];
  const onPage = subject.surface === 'page';
  const outcome = onPage ? 'the component is hidden from every viewer' : 'the element always renders';
  // [#47957] The console reads this form with its own small reader, so its
  // remedies are spelled for that reader.
  const onMetadataForm = layer === 'metadata' && !onPage;
  const surface = onTab ? TAB_SURFACE : onPage ? PAGE_SURFACE : onMetadataForm ? METADATA_FORM_SURFACE : ELEMENT_SURFACE;
  // [#45680] `data` is bound here when an `api` data source binds it — see the
  // module note, §`data` under an `api` data source.
  const bound = bindsApiData && rule.forbiddenRoot === 'data';
  if (source && !bound && usesRoot(source, ast, rule.forbiddenRoot)) {
    findings.push({
      severity: 'warning',
      rule: VISIBILITY_ROOT_MISLAYERED,
      where,
      path,
      message: rule.message(outcome),
      hint: rule.hint,
      // `root` selects the sentence: `data` on a runtime surface, `record` on
      // a metadata-editing form.
      userTextParams: { surface: subject.surface, name: subject.name, root: rule.forbiddenRoot },
    });
  }

  // (2) #6253 — the canonical CEL front end refuses the source outright. GATES,
  // at the severity every other predicate surface already applies to a syntax
  // fault (ADR-0032 via `validateExpression`); this surface is the one that had
  // no such gate, so a `===` shipped clean and then never evaluated in the console.
  //
  // #7217 splits the refusal in two — same verdict, two different edits. A
  // predicate that is flawless CEL and merely over a `DEFAULT_LIMITS` bound gets
  // a SIZE finding under its own id; only a genuine dialect/syntax fault keeps
  // the wording (and the id) #6253 shipped.
  // A tab's size is `validatePagePredicateBounds`' finding (#47847).
  if (source && refusal?.kind === 'bounds' && !onTab) {
    findings.push(overBudgetFinding(refusal, where, path, surface, CANONICAL_ROOT_BY_LAYER[layer]));
  }
  if (source && refusal?.kind === 'syntax') {
    findings.push(syntaxFinding(source, refusal, where, path, surface));
  }

  // (3) #13594 — the predicate calls a function the CEL environment does not
  // register. GATES, by the ruling quoted in the module note's §Function
  // existence. Reached only when the front end ACCEPTED the source: a refusal
  // has no type verdict to read, and the two arms above already own it.
  //
  // Independent of (4) rather than exclusive with it, and that is a change to
  // the one-finding property this file used to state flatly. The exclusivity
  // that mattered is intact — (2) and (4) still cannot both fire, because a
  // source with no AST yields no identifiers to judge. What (3) adds is a
  // verdict about a DIFFERENT token with a DIFFERENT fix: in `bogusFn(status)`
  // the call name and the rootless value are two real defects, and an author who
  // is told about only one comes back with the other. Suppressing either would
  // be the silence #5149 is about, so both are reported and the property is
  // restated per RULE PAIR instead of per predicate.
  //
  // The finding carries NO "did you mean" suggestion, and the hint says nothing
  // about why — ruling refinement 2, 「不给 `nearestName` 建议。」 The hazard was
  // measured on `can`: `nearestName('can', <the function set>)` answers `min`,
  // two edits on a three-character name, jumping from a permission verb to a
  // numeric function. An author who takes it (an LLM author above all, following
  // the last sentence it was handed) writes `min(object, verb)` and is further
  // from working than before it asked. (`can` is a registered receiver method
  // since batch #147 item 5, so that source no longer reaches here; the hazard
  // CLASS is unchanged — short names land two edits from an unrelated catalog
  // entry — and the pins are re-pointed onto one that still does.) The engine's
  // own wording ships verbatim and nothing is guessed on top of it.
  const unknownCall: UnknownFunctionCall | null =
    source && !refusal ? firstUnknownFunctionCall(source) : null;
  if (source && unknownCall) {
    findings.push({
      severity: 'error',
      rule: VISIBILITY_PREDICATE_UNKNOWN_FUNCTION,
      where,
      path,
      // The prose carries no tracker id: a runtime string reaches authors and
      // operators who cannot resolve one (`check:doc-authoring`). The anchors —
      // #5149 for the fail-open half, objectui#4421 for the fail-closed half —
      // are in the comment above and in the module note, where the reader who
      // CAN resolve them is.
      // [#22161] One verdict sentence: the name, the engine's own wording, and
      // this surface's outcome. What the other surfaces do is this id's
      // `os explain` entry.
      message:
        `visibility predicate calls unregistered \`${unknownCall.name}\` (${unknownCall.detail}), ` +
        surface.consequence,
      // [#22161] One remedy line that still names the NAME fault (the
      // dialect prescription cannot succeed here); why re-spelling will not
      // fix it is `os explain visibility-predicate-unknown-function`.
      hint: onMetadataForm
        ? 'This form reads no function: compare a field with a literal, e.g. '
          + "`data.type == 'grid'`, `data.type in ['grid', 'list']` or `data.type != null`"
        : `A NAME fault, not a dialect one: call a function in \`CEL_STDLIB_FUNCTIONS\` (what ` +
        `\`introspectScope\` lists), or precompute the value into a formula field and test that`,
    });
  }

  // (3b) #25281 — a `has()` whose argument is not a `.` field selection. GATES,
  // by ruling 6351260886, quoted in the module note's §`has()` argument shape:
  // the engine refuses the call (`has() invalid argument`) whatever the data,
  // so the predicate never evaluates. Reached only
  // when the front end ACCEPTED the source, like (3).
  //
  // Independent of (3) and (4), for the reason (3) gives: a different token,
  // a different fix. Two facts keep it from doubling up with (4). The #16118
  // mask still removes the `has()` argument occurrence before the bare-
  // identifier check, so `has(status)` alone is ONE finding — this one, which
  // carries the prescription — and `has(status) && status == 'x'` keeps its
  // bare-identifier finding on the unwrapped `status` beside it. And (3)
  // cannot fire on the same call: the engine phrases this refusal outside the
  // call template `firstUnknownFunctionCall` reads.
  const refusedHas = ast && source ? firstRefusedHasArgument(ast, source) : null;
  if (source && refusedHas) {
    findings.push({
      severity: 'error',
      rule: VISIBILITY_PREDICATE_HAS_ARGUMENT,
      where,
      path,
      // The engine's own wording, quoted; no tracker id (`check:doc-authoring`).
      message:
        `visibility predicate passes \`${quoteSource(refusedHas.argument)}\` to \`has()\`, which takes only a ` +
        `field selection (has() invalid argument), ${surface.consequence}`,
      // One remedy line, the spelling the CEL definition admits; why the
      // engine refuses the shape is `os explain visibility-predicate-has-argument`.
      hint: onMetadataForm
        ? metadataFormHasArgumentHint(refusedHas)
        : hasArgumentHint(refusedHas, CANONICAL_ROOT_BY_LAYER[layer]),
    });
  }

  // (3d) #46879 — the engine refuses the source for its types on every
  // evaluation. GATES, by ruling 8281038699 (module note §Type faults). Only the
  // `type` kind: (3) and (3b) own the other two, with their own remedies. Not on
  // a metadata-editing form, which the console does not read with the engine.
  const engineSays = source && !refusal && layer !== 'metadata' ? engineRefusal(source) : null;
  if (engineSays?.kind === 'type') {
    const root = CANONICAL_ROOT_BY_LAYER[layer];
    findings.push(typeFaultFinding(
      engineSays,
      where,
      path,
      surface.consequence,
      `${root}.status == 'open'`,
      root,
    ));
  }

  // (3c) #28725 — a page component reading a `page.NAME` the page does not
  // declare. GATES: `page` binds the declared variables and nothing else, so
  // the read faults and the component is hidden (module note §A `page.NAME` the
  // page does not declare). Only on a page component — the one caller that
  // passes the page's declared names — and only on a source the front end
  // accepted, from the AST (3b) already holds.
  const undeclaredRead = ast && pageVariables ? firstUndeclaredPageRead(ast, pageVariables) : null;
  if (source && undeclaredRead !== null) {
    findings.push({
      severity: 'error',
      rule: VISIBILITY_PAGE_VARIABLE_UNDECLARED,
      where,
      path,
      message:
        `visibility predicate reads \`page.${undeclaredRead}\`, but this page declares no variable ` +
        `\`${undeclaredRead}\`, so the read never resolves and ${outcome}`,
      hint:
        `Declare it in the page's \`variables\` (\`{ name: '${undeclaredRead}', type: … }\`), or read a ` +
        'variable the page declares',
    });
  }

  // (4) #6128 — a reference no binding root can resolve. Unlike (1) this one
  // GATES: a mis-rooted predicate is at least a statement about a namespace
  // someone binds somewhere, while a bare identifier resolves nowhere, on no
  // layer, under neither a total nor a sparse record (#4953) — so there is no
  // reading of the metadata under which it was going to work.
  //
  // Skipped when (2) fired — in EITHER of its arms (#7217): the declaredness
  // check needs an AST, and a source the front end refused has none, whether it
  // was refused for its dialect or for its size. Written as an explicit `else`
  // rather than relying on `firstBareIdentifier`'s own null-AST guard, so the
  // one-finding-per-broken-predicate property is visible at the call site
  // instead of depending on a callee's internals.
  //
  // #7696 — and skipped for the ONE position where this rule's prescription is
  // not available: a bare word on the right of `==` / `!=` on a
  // metadata-editing form. There the console parses the right side as a
  // literal, so `<root>.<word>` is not a fix but a second defect (a path on the
  // right, which `predicate-rhs-path-shaped` refuses at `error`), and this
  // rule's own bar — "there is no reading under which it was going to work" —
  // is false, because the literal reading works today. `literalRhs` is set only
  // where that replacement rule actually fires, so the token is never silenced,
  // only diagnosed once.
  //
  // #47847 — and not on a tab, where the record's fields are bound bare.
  if (source && !refusal && !onTab) {
    const unbound = firstUnboundReference(source, literalRhs);
    if (unbound?.rooted) {
      // [#22212] The same failure through a namespace: `foo.x` resolves to
      // nothing exactly as bare `x` does, because nothing on any layer binds
      // `foo` — the engine answers `Unknown variable: foo`. Same id, same gate; only the sentence and the fix differ, since
      // the author DID write a namespace, just not one that exists.
      const root = CANONICAL_ROOT_BY_LAYER[layer];
      findings.push({
        severity: 'error',
        rule: VISIBILITY_BARE_IDENTIFIER,
        where,
        path,
        message:
          `visibility predicate reads through \`${unbound.name}.\`, a namespace this surface does not ` +
          `bind, ${surface.consequence}`,
        // [#22161] One remedy line; which namespaces each surface binds is
        // `os explain visibility-bare-identifier`.
        hint:
          `Root the path at a namespace this surface binds — e.g. \`${root}.<field>\` instead of ` +
          `\`${unbound.name}.<field>\``,
      });
    } else if (unbound) {
      const bare = unbound.name;
      const root = CANONICAL_ROOT_BY_LAYER[layer];
      findings.push({
        severity: 'error',
        rule: VISIBILITY_BARE_IDENTIFIER,
        where,
        path,
        message:
          `visibility predicate references \`${bare}\` as a bare identifier, which resolves to ` +
          `nothing on this surface, ${surface.consequence}`,
        // [#22161] One remedy line; which namespaces each surface binds is
        // `os explain visibility-bare-identifier`.
        hint: `Write \`${root}.${bare}\` instead of \`${bare}\``,
      });
    }
  }
}

/** [#45680] Does this page element declare the API binding, `dataSource: { provider: 'api', … }`? */
function hasApiDataSource(component: AnyRec): boolean {
  const dataSource = component.dataSource;
  return !!dataSource && typeof dataSource === 'object' && (dataSource as AnyRec).provider === 'api';
}

/** [#47847] The items of a `page:tabs` whose `visibleWhen` the console reads as CEL. */
function tabItems(component: AnyRec): Array<{ item: AnyRec; index: number }> {
  const props = component.properties as AnyRec | null | undefined;
  if (component.type !== 'page:tabs' || !props || typeof props !== 'object' || !Array.isArray(props.items)) return [];
  return props.items.flatMap((item: unknown, index: number) => {
    const source = isFieldObject(item) ? celPredicateSource(item[CANONICAL]) : undefined;
    return source === undefined || source.includes(LEGACY_TEMPLATE_HOLE) ? [] : [{ item: item as AnyRec, index }];
  });
}

/** A section field entry is either a bare field name or `{ field, visibleWhen, … }`. */
function isFieldObject(entry: unknown): entry is AnyRec {
  return !!entry && typeof entry === 'object' && !Array.isArray(entry);
}

/**
 * Validate conditional-visibility predicates across authored views and pages.
 *
 * Every rule here judges the predicate's **VALUE**, which survives both the
 * ADR-0087 D2 alias fold and the Zod parse intact — so the registered
 * `normalized` tier sees exactly what a `parsed` one would. (It is registered
 * `normalized` for the tier's surviving reason, not the retired one: a
 * normalized-tier finding still reaches the author when an unrelated schema
 * error elsewhere would have stopped the parse. See `AuthoringRuleInputTier`.)
 *
 * Returns findings (empty = clean). `visibility-root-mislayered` is advisory
 * (`warning`); `visibility-predicate-syntax` (#6253),
 * `visibility-predicate-over-budget` (#7217),
 * `visibility-predicate-unknown-function` (#13594),
 * `visibility-predicate-has-argument` (#25281),
 * `visibility-predicate-type-fault` (#46879),
 * `visibility-page-variable-undeclared` (#28725) and
 * `visibility-bare-identifier` (#6128) are `error` and the caller is expected to
 * fail the build on them.
 *
 * The binding-root check is layer-directional (ADR-0089 D3). A form view that
 * declares `data: { provider: 'schema', schemaId }` is judged at `metadata` on
 * its own say-so (#7815); for every other site pass `opts.layer = 'metadata'`
 * when linting a `*.metadata-form.ts` metadata-editing form (so a `record.`-rooted
 * predicate is flagged), or leave it at the `'runtime'` default for `*.view.ts` /
 * `*.page.ts` surfaces (so a `data.`-rooted predicate is flagged). The syntax and
 * bare-identifier checks are layer-agnostic — but the ROOT their hints prescribe
 * is not, which is the second half of what #7815 fixes. The unknown-function
 * check (#13594) is layer-agnostic in both halves: it prescribes a NAME, and the
 * environment registers the same names on every layer.
 */
export function validateVisibilityPredicates(
  stack: AnyRec,
  opts: VisibilityOptions = {},
): VisibilityFinding[] {
  // The layer for every site that does not state its own — see §Which layer a
  // site is on.
  const declaredLayer: VisibilityLayer = opts.layer ?? 'runtime';
  const findings: VisibilityFinding[] = [];

  // ── Forms: every form's sections / groups, and their fields ──
  //
  // [ADR-0159 D9] A form is a `forms[]` item; a `views[]` entry that is a bare
  // form view (the metadata-editing form shape) is judged beside them.
  const formSites: Array<{ site: ViewSite; where: string; subject: VisibilitySubject }> = [];
  for (const site of formItemSites(stack)) {
    const name = formItemName(site);
    formSites.push({ site, where: `form "${name}"`, subject: { surface: 'form', name } });
  }
  for (const { rec: view, path: viewPath } of collectionEntries(subjectCollection(stack, 'views'), 'views')) {
    // A container names itself with `name`, or binds with `object` — and an
    // artifact-emitted one may carry neither, so the path is the last resort.
    const viewName = typeof view.name === 'string' ? view.name
      : typeof view.object === 'string' ? view.object
        : viewPath;
    for (const site of formViewSites(view, viewPath)) {
      formSites.push({
        site,
        where: site.surface ? `view "${viewName}" · ${site.surface}` : `view "${viewName}"`,
        subject: { surface: 'view', name: viewName },
      });
    }
  }
  {
    for (const { site, where, subject: viewSubject } of formSites) {
      // A `{ provider: 'schema', schemaId }` data source is a METADATA-EDITING
      // form — the surface the console renders through its own predicate
      // evaluator, whose right-hand slot is a literal slot (objectui#4049).
      // That is exactly the set `validatePredicatePathRefs` judges, so it is
      // exactly the set where standing the bare-identifier verdict down for a
      // right-hand word leaves a finding behind rather than a silence (#7696).
      // A runtime `*.view.ts` predicate goes to real CEL, where a path on the
      // right is perfectly legal and a bare word there really is a dropped
      // root — so it is not in this set and its refusal is untouched.
      //
      // #7815 — and the same fact is what puts the site on the METADATA layer.
      // One `schemaIdOf` call feeds both so the two verdicts cannot drift: the
      // surface whose right-hand slot is a literal slot is exactly the surface
      // whose row under edit is bound as `data`, because both are consequences
      // of the one evaluator rendering it. `opts.layer` governs every OTHER site
      // (a plain runtime view, and every page component below).
      const schemaBound = schemaIdOf(site.view) !== undefined;
      const literalRhs = schemaBound;
      const layer: VisibilityLayer = schemaBound ? 'metadata' : declaredLayer;
      // `sections` (canonical) and `groups` (legacy alias → sections) both hold
      // FormSection objects with an optional visibility predicate + `fields`.
      for (const bucket of ['sections', 'groups'] as const) {
        const sections = Array.isArray(site.view[bucket]) ? (site.view[bucket] as unknown[]) : [];
        for (let s = 0; s < sections.length; s++) {
          const sec = sections[s];
          if (!sec || typeof sec !== 'object') continue;
          const secPath = `${site.path}.${bucket}[${s}]`;
          checkElement(sec as AnyRec, where, viewSubject, secPath, layer, findings, literalRhs);

          const secFields = Array.isArray((sec as AnyRec).fields) ? ((sec as AnyRec).fields as unknown[]) : [];
          for (let f = 0; f < secFields.length; f++) {
            const entry = secFields[f];
            if (isFieldObject(entry)) {
              checkElement(entry, where, viewSubject, `${secPath}.fields[${f}]`, layer, findings, literalRhs);
            }
          }
        }
      }
    }
  }

  // ── Pages: every component, through the SHARED walk ─────────────────
  //
  // `walkPageComponents` (#3583) is the one traversal that knows where page
  // components actually live: `regions[].components[]`, the slotted-page
  // `slots.<slot>` map (single component OR array), and the sub-trees hidden in
  // the untyped `properties` bag (`page:tabs` / `page:accordion`
  // `items[].children`, `page:card` `footer`). It also skips
  // source-authored (`html` / `react` / `jsx`) pages, whose `regions` are a
  // derived cache the author never wrote — reporting a gating error against
  // that cache would be a build failure over metadata nobody authored.
  //
  // Taken rather than hand-rolled for the reason that file states in its own
  // header: duplicating this walk has already produced one dead rule. A
  // hand-rolled `regions[].components[]` loop is exactly the copy that misses
  // slots and nested children — and `visibility-bare-identifier` GATES, so
  // `authoring-rules.ts`'s standard applies: partial coverage is not a stricter
  // check, it is a coin flip.
  for (const { rec: page, path: pagePath } of collectionEntries(subjectCollection(stack, 'pages'), 'pages')) {
    const pageName = typeof page.name === 'string' ? page.name : undefined;
    const where = `page "${pageName ?? pagePath}"`;
    const pageSubject: VisibilitySubject = { surface: 'page', name: pageName ?? pagePath };
    // #28725 — what `page.NAME` can resolve to on this page.
    const pageVariables = declaredPageVariables(page);
    // [#45680] The path prefix under which every element nested in an element
    // with an `api` data source lies. The walk yields a container before what is
    // in it, so the prefix is there when the nested element comes.
    const apiSubtrees: string[] = [];
    for (const { component, path } of walkPageComponents(page, pagePath)) {
      const ownApiData = hasApiDataSource(component);
      if (ownApiData) apiSubtrees.push(`${path}.properties.`);
      const bindsApiData = ownApiData || apiSubtrees.some((prefix) => path.startsWith(prefix));
      // No per-site layer here: a component's data source does not make the page
      // a metadata-editing form, so `opts.layer` is the only answer available
      // (#7815).
      checkElement(component, where, pageSubject, path, declaredLayer, findings, false, pageVariables, bindsApiData);

      // [#47847] The condition of each tab — module note, §One tab of a `page:tabs`.
      // `runtime` always: a tab binds the record, whatever the caller's layer.
      for (const tab of tabItems(component)) {
        checkElement(
          tab.item, `${where} · page:tabs`, pageSubject, `${path}.properties.items[${tab.index}].visibleWhen`,
          'runtime', findings, false, undefined, true, true,
        );
      }
    }
  }

  // ── Apps: every navigation entry's `visible` (#28663) ────────────────
  //
  // What no binding can repair: the front end's refusal, syntax (#28663) and
  // over-budget (#28726), and since #46879 what the engine refuses on every
  // evaluation (`visibility-engine-refusal.ts`), at the same severity as
  // everywhere else. Such a `visible` never evaluates, and the console's nav
  // gate falls CLOSED on a fault, so the entry vanishes for every viewer with
  // nothing said to its author. The family's other judgments are not run here,
  // and that is measured, not skipped: they judge references against the roots
  // a view or page binds (`record`, `current_user`, `page`), while a nav entry
  // binds `current_user`, `user`, `ctx.user`, `os.user`, `features` (and `data`
  // beside a `dataSource`) — so `features.cloudManaged != true`, which the
  // console evaluates, would be refused as an unbound root.
  for (const { rec: app, path: appPath } of collectionEntries(subjectCollection(stack, 'apps'), 'apps')) {
    const appName = typeof app.name === 'string' ? app.name : appPath;
    walkNavPredicates(app.navigation, `${appPath}.navigation`, appName, findings);
    for (const { rec: area, path: areaPath } of collectionEntries(app.areas, `${appPath}.areas`)) {
      walkNavPredicates(area.navigation, `${areaPath}.navigation`, appName, findings);
    }
  }

  return findings;
}

/**
 * [#28663] A nav entry's `visible`, or a tab's `visibleWhen` (#47847), as CEL source, or `undefined` when it is not
 * a CEL predicate. A bare string is CEL by the spec's shorthand
 * (`EvaluatedExpressionInputSchema`) and the console reads it so since #27457;
 * a `{ dialect: 'cel', source }` envelope is the parse's own spelling of the
 * same. An envelope of any other dialect — or of none — is the console's legacy
 * reading, not CEL, so this rule has no verdict on it; a boolean is not a
 * predicate at all.
 */
function celPredicateSource(v: unknown): string | undefined {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && (v as AnyRec).dialect === 'cel' && typeof (v as AnyRec).source === 'string') {
    return (v as AnyRec).source as string;
  }
  return undefined;
}

/**
 * Walk one navigation list — `navigation` or an area's `navigation` — and the
 * `children` of every entry in it (a `group` and an `object` entry both carry
 * them), judging each entry's `visible`. The finding is located at the key
 * (`….visible`) because a nav entry's predicate key is not the family's
 * `visibleWhen`, so the element path alone would not say which key to fix.
 */
function walkNavPredicates(
  items: unknown,
  basePath: string,
  appName: string,
  findings: VisibilityFinding[],
): void {
  if (!Array.isArray(items)) return;
  for (let i = 0; i < items.length; i++) {
    const nav = items[i];
    if (!nav || typeof nav !== 'object' || Array.isArray(nav)) continue;
    const entry = nav as AnyRec;
    const navPath = `${basePath}[${i}]`;
    const source = celPredicateSource(entry.visible);
    const refusal = source ? celRefusal(source) : null;
    const engineSays = source && !refusal ? engineRefusal(source) : null;
    if (source && (refusal || engineSays)) {
      const label = typeof entry.id === 'string' ? entry.id
        : typeof entry.label === 'string' ? entry.label
          : `#${i}`;
      const where = `app "${appName}" · nav "${label}"`;
      // [#28726] Both arms of the one refusal: a nav `visible` that is valid
      // CEL but over a `DEFAULT_LIMITS` bound faults in the console exactly as
      // a syntax error does (measured: `[bounds] Exceeded maxAstNodes (256)`,
      // the entry withheld), so it gets the id a page predicate of that size
      // gets, with the nav consequence.
      if (engineSays) findings.push(navEngineRefusalFinding(source, engineSays, where, `${navPath}.visible`));
      else if (refusal) findings.push(refusal.kind === 'bounds'
        ? overBudgetFinding(refusal, where, `${navPath}.visible`, NAV_SURFACE, 'record' /* unused: the nav remedy names no row root */)
        : syntaxFinding(source, refusal, where, `${navPath}.visible`, NAV_SURFACE));
    }
    walkNavPredicates(entry.children, `${navPath}.children`, appName, findings);
  }
}
