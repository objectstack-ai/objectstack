// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * dispatch-gates.data — the hand-written tables `dispatch-gates.mjs` reads, as DATA and nothing else.
 *
 * The gate ROSTER is not here, and never was anywhere: which paths feed which `check:*` families is
 * derived from `.github/workflows/*.yml`, the composite actions they `uses:`, `package.json` and the
 * gate scripts' own sources, on every run of the engine beside this file. What IS hand-written is
 * below: the marker grammar vocabularies, the ledgers (whole-tree residue, compound anchors, governed
 * reads, escapable literals), the change-kind roster (convention-triggered gates, named by the KIND
 * of change rather than by a path), the model-tier globs, the tier ladder words and the generated-module
 * sources (a git-ignored module's committed inputs). Each table keeps the docblock that governs it; a
 * row's reason is part of the row.
 *
 * ⛔ No logic. A row that needs a function names it — a predicate by its key (`matches`, `except`),
 * a tier by its name (`tier`) — and the engine resolves the name at load, refusing one it does not
 * know. A new gate family under a kind is one row here, still only on the maintainer's words.
 *
 * ⛔ Not a watch surface. No gate family resolves to this file and no gate imports it, so the paths
 * its rows spell are never read as a population; the engine declares its own inherited population
 * from what it OPENS, which is why moving these rows here moved no derivation.
 */
/**
 * The THREE population markers' grammar, in ONE spelling, and the reading of
 * whether the reason one of them captures is WHOLE (#18422).
 *
 * ## The defect this exists for
 *
 * Every population marker below captured its reason with `(\S.*)$` under the
 * `m` flag, so the capture ends at the FIRST NEWLINE. A reason an author wraps
 * across two or three comment lines — which is what a comment that long looks
 * like in every file in this tree — was captured as line ONE, and nothing
 * refused it: `wholeTreePopulationRefusal` checks that a reason EXISTS and that
 * a root walk BACKS it, never that it is whole. Measured on card #17472: a
 * three-line reason rendered to the seat as "…and the verdict is", a sentence
 * that simply stops. The failure mode is the expensive kind — a truncated
 * reason reads as a complete sentence that merely ends oddly, and the reason is
 * the ONE thing a seat reads off that row when deciding whether a family
 * belongs on its card.
 *
 * ## The contract: the reason is WHOLE, or the declaration is RED
 *
 * A declaration OWNS the line it is written on and nothing else. It is
 * terminated by a blank line, a blank comment line, a non-comment line, EOF, or
 * another `dispatch-gates:` declaration. A comment line immediately below it,
 * in the SAME comment form, carrying text that is not a new `dispatch-gates:`
 * key, is read as a CONTINUATION of the reason — and a continued reason is
 * refused, naming the file and the line that continues it.
 *
 * ⛔ The remedy is NOT a marker that consumes a comment BLOCK. Nothing in the
 * text can tell a wrapped reason from an unrelated comment written under the
 * declaration, so a block-consuming marker would silently make the next
 * paragraph part of a seat-facing reason — the same class of defect pointed the
 * other way, and the coin toss this file refuses everywhere else. Refusing is
 * decidable; swallowing is a guess. Measured over the tree at the time of
 * writing: 27 declarations across 25 gate files, 26 of them already writing the
 * whole reason on one line (up to 1215 characters of it), and exactly one
 * wrapped — so the one-line spelling is what this convention already IS, and
 * the refusal names the one declaration that was being cut.
 *
 * ## Why the grammar is built here rather than written out three times
 *
 * The continuation reading has to agree with the capture about what a marker
 * line IS, down to the comment form. Two spellings of one grammar drift
 * silently — the exact failure `declaredNoCheckFamiliesReason`'s docblock
 * prices one level up — so the pattern each marker uses and the pattern the
 * continuation reading uses come out of this one function. Group 1 is the
 * comment form (`//` or `#`), group 2 is the reason; the form is captured
 * rather than discarded because a `#` line under a `//` declaration is not a
 * comment in the same language and cannot be continuing it.
 */
export const POPULATION_MARKER_KEYS = Object.freeze(['no-path-population', 'whole-tree-population', 'wide-population']);

/**
 * The COMMENT FORMS a `dispatch-gates:` declaration may be written in, in ONE
 * roster — and the HEAD every marker pattern below is built out of it: the
 * indent, the form, and the key that follows it.
 *
 * ## The defect the roster was widened for (#18661)
 *
 * The alternation listed `//` and `#` and nothing else, so a declaration
 * written in the file's own BLOCK-comment idiom parsed as NOTHING: not
 * refused, not printed, not counted. Measured on `origin/main` 95b21b33be,
 * `declaredNoPathPopulation` read `null` over both of this tree's block-form
 * declarations — `scripts/symbol-anchors.mjs` (a slash-star opener) and
 * `scripts/release-verify-npm.mjs` (a star-prefixed line inside a docblock) —
 * and both families sat in the residue's `undetermined` bucket with `hints=0`,
 * the exact bucket the marker exists to split them out of. A dropped
 * declaration printed IDENTICALLY to one nobody ever wrote, which is the one
 * shape neither side will go and check: its author believes they explained the
 * emptiness, its reader believes nobody ever did.
 *
 * ## Two KINDS of form, because they answer the wholeness question differently
 *
 * `line` — `//` and `#`. Each line is its OWN comment. The line under a
 *   declaration is a SEPARATE comment, and nothing in the text says whether it
 *   belongs to the reason or is an unrelated remark. So the declaration owns
 *   its line, and a comment line under it is refused as a CUT (#18422) —
 *   unchanged here, byte for byte, and `populationReasonCutRefusal`'s text
 *   still states it.
 *
 * `block` — a slash-star opener (one star or two) and the star-prefixed
 *   CONTINUATION lines inside it. The whole comment is ONE comment and its
 *   internal newlines are FORMATTING, not comment boundaries, so a reason that
 *   wraps is decidable rather than a guess: inside a block, the next
 *   star-prefixed line is a continuation BY CONSTRUCTION. What the block form
 *   therefore cannot do is cross any of the three places a block-comment author
 *   signals a new thought — each one pinned in the self-test:
 *
 *     the CLOSING delimiter       the comment is over
 *     a blank star-only line      the author ended the paragraph
 *     the next star-@tag line     the docblock's tag section begins
 *
 *   plus the two the line forms already carry: another `dispatch-gates:` key,
 *   and EOF. A line INSIDE the block carrying text with no star prefix is none
 *   of the five — it is reason text this walk cannot read — so it is recorded
 *   as a CUT and refused, the same direction and for the same reason the line
 *   forms are refused in.
 *
 * ⚠️ The residual asymmetry, named here rather than left to be found: a second
 * sentence written on the very next star line, with no blank line between it
 * and the declaration, IS swallowed into the reason. That is OVER-inclusion,
 * and it reaches the seat as a reason that says too much — visible on the row.
 * The truncation #18422 refused is UNDER-inclusion, and reaches the seat as a
 * sentence that merely ends oddly — invisible. The block idiom's own paragraph
 * break is the text that separates the two, and it is what a block-comment
 * author already writes; the line forms have no such text, which is why they
 * refuse instead.
 *
 * ## One alternation, one roster
 *
 * The form alternation is the half a reader has to be able to change in ONE
 * place: a form this roster does not list parses as nothing at all, silently,
 * and widening it in one builder while the other kept its own copy would fix
 * half the markers and leave the other half reading exactly as they did. Both
 * builders below and the continuation reading come out of this roster. Group 1
 * of every pattern is the form, because the reading has to know a `#` line is
 * not continuing a `//` one — and now also which KIND of form it is reading.
 *
 * ⚠️ Order is load-bearing: the two-star opener is listed BEFORE the one-star
 * opener, so a `/**` docblock opener captures whole instead of matching `/*`
 * and stranding its second star in front of the key.
 *
 * ⛔ Every example in the docblocks below is written with the docblock's OWN
 * star prefix AND the example's own form — two openers on one line. That is
 * not decoration: exactly ONE opener is what this grammar and the
 * unparsed-form probe both accept, so a two-opener line is documentation to
 * both of them and can never be read as a live declaration about this file.
 */
export const MARKER_COMMENT_FORMS = Object.freeze([
  Object.freeze({ label: '//', kind: 'line', open: '\\/\\/' }),
  Object.freeze({ label: '#', kind: 'line', open: '#' }),
  Object.freeze({ label: '/**', kind: 'block', open: '\\/\\*\\*' }),
  Object.freeze({ label: '/*', kind: 'block', open: '\\/\\*' }),
  Object.freeze({ label: '*', kind: 'block', open: '\\*' }),
]);

/**
 * The marker keys whose files are NOT JavaScript, and the comment forms those
 * files really have (#18662).
 *
 * The roster above is the set of idioms a `dispatch-gates:` declaration may be
 * written in across this tree; it is not a claim that every one of them is a
 * comment in every LANGUAGE a declaration is read out of. `no-check-families`
 * is read out of workflow YAML, where `#` is the only comment there is: a
 * `//` or slash-star line in a workflow is document content, and reading a
 * declaration off one would be reading it off text the workflow's own parser
 * never treats as a remark. So the alternation this key's pattern is built
 * from is the roster FILTERED to the forms its language has — never a second
 * roster, and never a second pattern.
 *
 * A key absent from this table gets the whole roster, which is the answer for
 * every marker read out of a JavaScript or shell source.
 *
 * ⛔ This table may only ever NARROW: it names a subset of the labels in
 * `MARKER_COMMENT_FORMS`, and a label that is not one of them throws below
 * rather than silently contributing nothing to the alternation — a form set
 * that quietly emptied would make every declaration of that key parse as
 * nothing at all, which is precisely the #18661 failure one level up.
 */
export const MARKER_KEY_FORMS = Object.freeze({
  'no-check-families': Object.freeze(['#']),
});

/**
 * The REASON-TAIL markers — the keys whose grammar is head + `-- <reason>`,
 * with nothing between the key and the separator (#18662).
 *
 * The three population keys were the whole roster until this card, and the
 * builder is still spelled `populationMarkerPattern` because `population*` is
 * what this machinery is CALLED everywhere it is exported
 * (`populationReasonContinuation`, `populationReasonCutRefusal`) and a rename
 * would move the names a reader greps for without moving a single behaviour.
 * ⚠️ The ROSTER, not the name, is the authority on which keys it serves:
 * `no-check-families` has exactly this grammar and is built here rather than
 * out of the fourth hand-written copy of the pattern it used to be — which is
 * what left its reason outside the #18422 wholeness reading for two cards.
 */
export const REASON_TAIL_MARKER_KEYS = Object.freeze([...POPULATION_MARKER_KEYS, 'no-check-families']);

/**
 * The PATH-LIST markers' grammar, in one spelling, for the same reason the
 * reason-only markers have one (#18673).
 *
 * A path-list declaration names files BEFORE its reason —
 * `dispatch-gates: <key> <path> [<path> ...] -- <reason>` — so it cannot come
 * out of `populationMarkerPattern`, whose tail is a bare reason. What it CAN
 * share is the head: the indent, the comment form and the key. Group 1 is the
 * comment form, group 2 the path list, group 3 the reason.
 *
 * The `--` is SPACE-delimited on both sides here (never `[ \t]*`), because a
 * path may legitimately contain one and a bare separator would split it.
 *
 * ⚠️ `local-env` shares this grammar with a list of ENVIRONMENT NAMES in the
 * path position (#20278). The grammar is LIST-then-reason and never reads what
 * the list holds; each key's own reader does (`declaredLocalEnv` refuses a
 * token that is not an env name). The roster keeps its name for the reason
 * `REASON_TAIL_MARKER_KEYS` states: a rename would move what a reader greps for
 * without moving a behaviour, and a third builder would be the copy of this
 * pattern the refusal below forbids.
 */
export const PATH_LIST_MARKER_KEYS = Object.freeze(['inherited-population', 'self-test-reads', 'local-env']);

/**
 * The WHOLE-TREE RESIDUE ledger (#15312) — the families whose own source sweeps
 * the repository root, that this derivation can place on NO card, and that are
 * deliberately not in the whole-tree bucket above.
 *
 * ## The defect
 *
 * `check:driver-memory-census` counts a `vi.mock` of a frozen driver package as
 * a module binding wherever in the tree it is written, and names no path
 * literal anywhere in its source — so this derivation scored it `undetermined`
 * for every card and no `--commands` harvest could contain it. A seat derived
 * its family, ran 57 of them with 53 green, and CI's lint job then failed on
 * the one gate the derivation could not offer. The gate was right; what was
 * missing was a way for a seat to be TOLD about it before the push, which is
 * exactly what the whole-tree channel above exists to be. It now declares.
 *
 * ⚠️ Fixing that one gate is not the fix. The question worth answering is
 * "which gates does CI run that no derivation can name", mechanically, so the
 * NEXT one reds here rather than in CI a cycle later. This table and the live
 * case in `--self-test` are that answer for the class the card names.
 *
 * ## The population, and why the closure subtraction is load-bearing
 *
 * A family is IN it when three things hold at once: its own source carries a
 * recognised repo-root walk (`repoRootWalkSpelling` — the same predicate that
 * vouches for a whole-tree declaration), it declares NEITHER marker, and no
 * path in the tree OUTSIDE the gate's own file closure can place it. That last
 * subtraction is not a detail: every family matches the card that edits the
 * gate itself, through the identity key, so counting that as "the derivation
 * can name it" would score this whole population green on a card nobody files.
 *
 * ## Why this class and not "every gate CI runs"
 *
 * The wider question was MEASURED for this card rather than guessed at: on
 * cd1f8ee96, of the 186 gate scripts CI runs, 44 are named by no derivation at
 * all. The bulk of them are SUBTREE walkers — seeded at `packages`, `apps`,
 * `examples` through a runtime constant no source scan reads — whose remedy is
 * the ordinary `ROOT_DIR_WATCH_HINTS` declaration, one per-gate judgement each.
 * A table that swallowed all 44 would be forty rows nobody revisits, which is
 * the shape `artifactRosterLines` refuses for its own members. So this holds
 * the class the card named, the rest is a filed follow-up, and the boundary is
 * STATED here rather than left to be inferred from what the table happens to
 * contain.
 *
 * ## Maintaining this table
 *
 * A member this table does not list reds `check:pm-dispatch-gates`, and there
 * are exactly two honest repairs. If the gate really does read the whole tree,
 * give it the `whole-tree-population` marker: it then leaves this population by
 * DECLARING, which is the outcome this table exists to push toward. If it does
 * not, add a row saying what it reads INSTEAD, so a reader can check the claim
 * against the gate. ⛔ Never a row that only says "not whole-tree" — that is
 * the reason-less opt-out both markers refuse, and it reads exactly like a
 * placeholder nobody will revisit. A listed family that stops being a member
 * reds too: a stale exclusion is an exclusion nobody is measuring any more.
 */
export const ROOT_WALK_RESIDUE_LEDGER = [
  [
    'scripts/check-skill-frame-freshness.mjs --self-test',
    'lint.yml runs the SELF-TEST HALF and never the scan — its step is named that, and the step comment states why '
      + '(the pnpm script would drag the scan in with it). The repo-root default parameter belongs to the scan half '
      + 'CI does not schedule, so a whole-tree row for this family would advertise work no workflow performs.',
  ],
  // ⚖️ `scripts/check-console-intercept-disarm.mjs` and its `--self-test` LEFT this
  // population under #29353 and their two rows are gone with them — a listed
  // family that stops being a member reds here. They left BY PATH: the gate now
  // declares what its scan opens, a package-root `package.json` and vitest
  // config under each workspace glob, as `ROOT_DIR_WATCH_HINTS` in its own
  // source, and its scan reds when that declaration drifts from
  // `pnpm-workspace.yaml`. The rows had stated the population right and drawn
  // the wrong conclusion from it: an EDITED package-root config moves the gate
  // as surely as a new package does, so a card editing one learned of the gate
  // only from CI (PR #29345 paid one fix round).
  // ⚖️ `check:pm-half-states` LEFT this population under #16904's D2 and its row
  // is gone with it — a listed family that stops being a member reds here, and
  // a stale exclusion is an exclusion nobody measures. It is now placeable BY
  // PATH, and truthfully: `check-half-states.mjs`'s self-test reads a sibling
  // source as program text — `scripts/pm/check-prior-rulings.mjs` — to pin
  // that the prior-ruling line's writer still prints the key the patrol greps.
  // So a card touching that sibling really does owe this gate, which is the
  // opposite of the #15753 placement this row was written about: that one came
  // from a noise-floor constant and said the opposite of what the constant
  // declares, while this literal is exactly what the self-test reads.
  // ⚖️ `scripts/symbol-anchors.mjs --self-test` LEFT this population under
  // #18661 and its row is gone with it — a listed family that stops being a
  // member reds here, and a stale exclusion is an exclusion nobody measures.
  // It left through the OUTCOME this table exists to push toward: it DECLARES.
  // The declaration was there the whole time — a `no-path-population` marker
  // written in that file's own block-comment idiom, in a form the marker
  // grammar did not list, so it read back `null` and the family arrived here
  // looking like a gate whose emptiness nobody had examined. This row was the
  // price of that silence: a hand-written exclusion, carrying by hand the
  // reading the gate's own source already carried, for a family that was never
  // a member of this population at all. Widening the form set (see
  // `MARKER_COMMENT_FORMS`) is what let the declaration be read; deleting the
  // row is the other half of the same landing.
];

/**
 * Every COMPOUND-name declaration the self-test anchor matches, tree-wide, and
 * whether that match is what the anchor MEANT.
 *
 * ## The defect this ledger answers
 *
 * `SELF_TEST_DECL` decides "this is a self-test" from the declaration's NAME.
 * A name is not a role, so the anchor also fires on production code whose name
 * merely spells self-test — and when it does, `maskSelfTests` blanks that
 * production body, and `extractWatchHints` never sees the paths in it. The
 * failure direction is SILENCE: a hint that is never extracted cannot be
 * missed, so a gate family quietly stops being derived for a file it really
 * opens.
 *
 * The specimen that opened this is `maskSelfTests` itself, six lines above:
 * `mask` + `Self` + `Test` + `s` matches, so this module's masker blanks its own
 * body whenever the module scans itself.
 *
 * ## The census, re-derived on this tree
 *
 * 346 code-position matches over the tracked JS/TS corpus (recounted on
 * 60d2e0fdf3, objectstack#40122), 22 of them under `ui/` since the objectui
 * import (objectstack#25803). 309 are the bare
 * `selfTest`; the remaining 43 carry compound names over 33 distinct spellings,
 * and they are the rows below. 32 are genuine self-test batteries — the
 * anchor firing on them is the anchor working. ELEVEN are production code:
 *
 *   scripts/check-self-test-wired.mjs             carriesSelfTest
 *   scripts/check-self-test-workflow-commands.mjs runSelfTest
 *   scripts/check-step-collectors.mjs             selfTestTargets
 *   scripts/check-step-collectors.mjs             selfTestDiscoveries
 *   scripts/measure-durability-swallow-family.mjs selfTestMode
 *   scripts/measure-self-test-floor.mjs           selfTestDefs
 *   scripts/pm/dispatch-gates.mjs                 selfTestOnlyCallables
 *   scripts/pm/dispatch-gates.mjs                 maskSelfTests
 *   scripts/pm/dispatch-gates.mjs                 selfTestCaseLines
 *   scripts/pm/dispatch-gates.mjs                 selfTestOnlyInvocation
 *   scripts/pm/dispatch-gates.mjs                 declaredSelfTestReads
 *
 * Every one of them is a gate that REASONS ABOUT self-tests, which is why they
 * cluster: a tool that finds, spawns, counts or masks other scripts' self-tests
 * names its functions after the thing it handles, and the anchor cannot tell
 * "runs a self-test" from "is one".
 *
 * ## What it costs today: nothing, MEASURED, and that is the whole point
 *
 * Neutralising each of the ten one at a time and re-extracting moves no hint
 * in any of the six files. The claim is therefore live rather than recalled —
 * and it is exactly the kind of claim that stops being true without anything
 * going red, which is what the pin in this module's self-test exists to catch.
 *
 * The same measurement, redone over the table's current 26 genuine rows,
 * is still NOT zero, and that asymmetry is what makes the classification
 * load-bearing rather than decorative: `fixtureSelfTest` drops
 * `packages/spec/spec-changes.json` and `prePushIsArmedSelfTest` drops
 * `.githooks/pre-push`, both fixture paths in `scripts/check-regen-pending.mjs`,
 * both correctly refused. So "no
 * compound-name match may contribute a hint" is FALSE as a blanket invariant;
 * the invariant holds only over the accidental half, and only a classification
 * can name that half.
 *
 * ## ⛔ Why the anchor is NOT narrowed, and why nothing is special-cased
 *
 * The obvious repairs were both refuted by the census rather than judged:
 *
 *   - **Narrowing the name pattern is impossible.** `runSelfTest` is a GENUINE
 *     entry point in `scripts/check-turbo-task-graph.mjs`, reached only from
 *     that file's `--self-test` guard, and ACCIDENTAL in
 *     `scripts/check-self-test-workflow-commands.mjs`, where it is exported and
 *     spawns other scripts' self-tests from the gate body. One spelling, both
 *     classes. No predicate over the name can separate them, so any narrowing
 *     that excludes the accidental one also unmasks a real self-test battery and
 *     readmits its fixture paths as hints — the fabricated-lead family this
 *     whole masker exists to refuse, traded for a silence that costs nothing.
 *   - **Special-casing this module's own path fixes four rows of ten.** The
 *     other six live in five other files, so the objection that a rename
 *     "fixes one instance and leaves the class" applies to it too, one file
 *     wider — and it would make the tool's self-scan differ from every other
 *     scan, which is a hazard of its own.
 *
 * ⇒ What ships is neither. The anchor keeps firing on all 43, the mask keeps
 * blanking all 43, and the cost of the eleven accidental ones is MEASURED on
 * every run instead of asserted in prose. Silence was the defect; the remedy is
 * noise on the day it starts costing something.
 *
 * ## Maintaining this table
 *
 * A compound-name declaration this table does not list reds
 * `check:pm-dispatch-gates`. Classify it and add a row: `accidental: false` if
 * it is a self-test battery (its fixtures SHOULD be masked away), `true` if it
 * is production code the anchor caught by accident — in which case the pin then
 * measures, and keeps measuring, that masking it costs no hint. ⛔ Do not
 * "repair" a red by renaming the function to dodge the anchor: the row is the
 * record, and the next accidental name is the one nobody will notice.
 *
 * The TOTAL / GENUINE / ACCIDENTAL counts stated above are pinned the same
 * way (#15310): `--self-test` computes them fresh from this table and checks
 * the docblock's own prose against that computation, never against a second
 * hand-typed constant. Prose that drifts from the table reds there, instead
 * of drifting further unnoticed the way it had — twice — by the time #15310
 * measured it.
 */
export const COMPOUND_ANCHOR_LEDGER = [
  ['packages/lint/scripts/check-doc-formula-expressions.mjs', 'specSelfTest', false],
  ['packages/lint/scripts/check-doc-formula-expressions.mjs', 'fieldRuleSelfTest', false],
  // #34764: the skill-evals runner's `--self-test` battery (its row labels are the roster), reached
  // only from the CLI's `--self-test` branch and the package suite. Genuine: its fixture paths are masked.
  ['packages/qa/scenarios/src/skill-evals/self-test.ts', 'runSelfTest', false],
  // #41854: the perf-100k fixture's self-test helper (a case passes when its input is refused), reached
  // only from that script's `--self-test` branch. Genuine: its fixture literals are masked.
  ['scripts/qa/perf-100k.mjs', 'selfTestRefuses', false],
  // #26076: the ADR index generator's battery, reached from its `--self-test` guard and run again
  // (never exited on) by its report-only `--report` mode, so a broken generator warns in CI instead
  // of going quiet. A battery, so its fixture filenames are masked away as hints — genuine.
  ['scripts/adr-index.mjs', 'runSelfTest', false],
  ['scripts/audits/14744-before-update-per-row-value-census.mjs', 'runSelfTest', false],
  ['scripts/check-comment-mask-corpus.mjs', 'runSelfTestCases', false],
  ['scripts/check-doc-authoring.mjs', 'selfTestRule3', false],
  ['scripts/check-doc-authoring.mjs', 'selfTestPackagesProse', false],
  ['scripts/check-durability-degradation-log-level.mjs', 'checkSelfTestFloor', false],
  ['scripts/check-durability-degradation-log-level.mjs', 'selfTestReadSeams', false],
  ['scripts/check-platform-checklist.mjs', 'selfTestTrapVocabulary', false],
  ['scripts/check-platform-checklist.mjs', 'selfTestProvisioningUse', false],
  ['scripts/check-platform-checklist.mjs', 'selfTestUnreferencedRecipes', false],
  ['scripts/check-platform-checklist.mjs', 'selfTestMetaCallSpelling', false],
  ['scripts/check-platform-checklist.mjs', 'selfTestLineCitationBinding', false],
  ['scripts/check-platform-checklist.mjs', 'selfTestSymbolAnchors', false],
  ['scripts/check-platform-checklist.mjs', 'selfTestPlannedStatus', false],
  ['scripts/check-regen-pending.mjs', 'fixtureSelfTest', false],
  ['scripts/check-regen-pending.mjs', 'prePushIsArmedSelfTest', false],
  ['scripts/check-regen-pending.mjs', 'decisionTableSelfTest', false],
  ['scripts/check-turbo-task-graph.mjs', 'runSelfTest', false],
  ['scripts/check-workspace-manifest-cycles.mjs', 'runSelfTest', false],
  // #40369: the blocker-grade module's battery, reached only from label-write's `--self-test`. Genuine: its fixture paths are masked.
  ['scripts/pm/label-write.blocker-grade.mjs', 'blockerGradeSelfTest', false],
  // The fleet-roster, card-pick, round-open and seat-probe batteries, reached only from each file's `selfTest()`,
  // which runs them under an empty seat-number table. Genuine: their fixture paths are masked.
  ['scripts/pm/card-pick.mjs', 'selfTestBody', false],
  ['scripts/pm/fleet-roster.mjs', 'selfTestBody', false],
  ['scripts/pm/round-open.mjs', 'selfTestBody', false],
  ['scripts/pm/seat-probe.mjs', 'selfTestBody', false],
  ['ui/scripts/__tests__/helpers/child-verdict.ts', 'selfTestCases', false],
  ['ui/scripts/check-comment-mask-corpus.mjs', 'runSelfTestCases', false],
  ['ui/scripts/check-pre-install-import-graph.mjs', 'runSelfTest', false],
  // The own-answer module's battery rows, reached only from `selfTest()` in
  // `ui/scripts/check-skill-eval-tokens.mjs`. Genuine: its fixture paths are masked.
  ['ui/scripts/skill-eval-own-answer.mjs', 'ownAnswerSelfTestCases', false],
  ['scripts/check-self-test-wired.mjs', 'carriesSelfTest', true],
  ['scripts/check-self-test-workflow-commands.mjs', 'runSelfTest', true],
  ['scripts/check-step-collectors.mjs', 'selfTestTargets', true],
  ['scripts/check-step-collectors.mjs', 'selfTestDiscoveries', true],
  ['scripts/measure-durability-swallow-family.mjs', 'selfTestMode', true],
  ['scripts/measure-self-test-floor.mjs', 'selfTestDefs', true],
  ['scripts/pm/dispatch-gates.mjs', 'selfTestOnlyCallables', true],
  ['scripts/pm/dispatch-gates.mjs', 'maskSelfTests', true],
  ['scripts/pm/dispatch-gates.mjs', 'selfTestCaseLines', true],
  ['scripts/pm/dispatch-gates.mjs', 'selfTestOnlyInvocation', true],
  ['scripts/pm/dispatch-gates.mjs', 'declaredSelfTestReads', true],
];

/**
 * The governed reads this tree carries, pinned — a FLOOR the next card lowers,
 * never a list this derivation reads (#18673).
 *
 * Three rows at the landing of this card, measured by `governedReadCensus`:
 *
 *   scripts/check-commit-card-trailers.mjs   .claude/agents/os-dev.md      undeclared
 *   scripts/pm/check-expected-skips.mjs      .claude/skills/pm-dispatch/SKILL.md   DECLARED
 *   scripts/pm/check-settings-deny-roster.mjs  .claude/settings.json       undeclared
 *
 * ## Why the two undeclared rows are not declared HERE
 *
 * Both are already MATCHED for the file they read, through a key this card did
 * not add: each spells its governed path in its MODULE BODY as well as in its
 * self-test, so `extractWatchHints` sees it and the derivation names the family
 * for a card touching it — measured, both ways, at this landing. They cost
 * nothing today, and declaring them would widen this PR onto two gates it was
 * not dispatched to. They are listed so the next reader inherits the
 * measurement rather than re-deriving it.
 *
 * ## What each column makes fail
 *
 * A row whose READ disappears reds (the census no longer finds it) — which is
 * what makes the pin on this class unsatisfiable by deleting the read. A NEW
 * governed read reds until it is classified here. A row whose `declared` flag
 * changes reds, in both directions: a declaration added is a floor to lower,
 * a declaration deleted is this card's defect coming back.
 *
 * ## The fourth row: a gate whose SUBJECT is a published skill
 *
 * `scripts/check-skill-top-level-keys.mjs` reconciles the top-level key
 * enumeration in the published platform skill against the stack schema, so
 * the governed file is its input, not a fixture; it spells that path in its
 * module body and is MATCHED for it the same way the two undeclared rows
 * above are, so `declared` is false for the same reason.
 *
 * ## The fifth row: the mailbox doorbell's spelling pin
 *
 * `scripts/pm/record-recognisers.mjs` reads the seven doorbell keys off the
 * pm-dispatch references' `project-forms.md` in its self-test, to pin each
 * key's template verbatim in the protocol text — a population claim on a file
 * a card can edit, the `check-expected-skips` shape exactly. It is DECLARED
 * (`self-test-reads`), so a card touching that file derives
 * `check:pm-record-recognisers`.
 *
 * ## The sixth row: the review claim line's spelling pin
 *
 * The same self-test reads the pm-dispatch references' `contract-review.md`
 * to pin the `Contract-review-claim:` template and its two-hour lapse verbatim
 * in the rule text — the same population claim, on a second governed file. The
 * one `self-test-reads` line names both paths, so a card touching either file
 * derives `check:pm-record-recognisers`.
 *
 * ## The seventh row: the claim template's `Thread session:` pin
 *
 * The same self-test reads pm-dispatch `SKILL.md` to pin the claim template's
 * one `Thread session:` line against the reader that lists a card thread on
 * its seat's roster — the same population claim, on a third governed file,
 * named on the same `self-test-reads` line.
 *
 * ## The eighth row: a generator whose INPUT is a published skill
 *
 * `scripts/gen-mcp-ask-skill.mjs` renders the mcp package's committed
 * `ask-skill.generated.ts` from the published ask-data skill, so the governed
 * file is its input, not a fixture — the fourth row's shape. It spells that
 * path in its module body and has no self-test, so `declared` is false: there
 * is no `self-test-reads` line for it to carry. No family runs it, so the
 * census's DERIVED case has no family to place it under; what holds the
 * module equal to the skill is the mcp package's single-source pin test,
 * which reads the skill and is re-run by an edit to it through that
 * package's cross-package test inputs, not by a gate family.
 *
 * ## The ninth row: the pending-retry rule line's spelling pin
 *
 * `scripts/pm/close-cards.mjs` reads the pm-dispatch references'
 * `triage-duties.md` in its self-test, to pin the rule line that names the
 * `--pending-post` seat post, the `--retry-pending` retry each round and the
 * pending-alert hours — the fifth row's population claim, on a governed file a
 * card can edit. Its self-test literal is relative to the module and sits in a
 * masked body, so it is MATCHED instead through `TRIAGE_DUTIES_PATH`, the same
 * path spelled in its module body — the first rows' shape, so `declared` is
 * false: a `self-test-reads` line would be a thirteenth row on the marker
 * census the self-test names, a gate this fix was not dispatched to.
 */
export const GOVERNED_READ_FLOOR = Object.freeze([
  Object.freeze({ script: 'scripts/check-commit-card-trailers.mjs', file: '.claude/agents/os-dev.md', declared: false }),
  Object.freeze({
    script: 'scripts/check-skill-top-level-keys.mjs',
    file: 'skills/objectstack-platform/SKILL.md',
    declared: false,
  }),
  Object.freeze({
    script: 'scripts/gen-mcp-ask-skill.mjs',
    file: 'skills/objectstack-ask/SKILL.md',
    declared: false,
  }),
  Object.freeze({
    script: 'scripts/pm/check-expected-skips.mjs',
    file: '.claude/skills/pm-dispatch/SKILL.md',
    declared: true,
  }),
  Object.freeze({
    script: 'scripts/pm/check-settings-deny-roster.mjs',
    file: '.claude/settings.json',
    declared: false,
  }),
  Object.freeze({
    script: 'scripts/pm/record-recognisers.mjs',
    file: '.claude/skills/pm-dispatch/references/project-forms.md',
    declared: true,
  }),
  Object.freeze({
    script: 'scripts/pm/record-recognisers.mjs',
    file: '.claude/skills/pm-dispatch/references/contract-review.md',
    declared: true,
  }),
  Object.freeze({
    script: 'scripts/pm/record-recognisers.mjs',
    file: '.claude/skills/pm-dispatch/SKILL.md',
    declared: true,
  }),
  Object.freeze({
    script: 'scripts/pm/close-cards.mjs',
    file: '.claude/skills/pm-dispatch/references/triage-duties.md',
    declared: false,
  }),
]);

/**
 * ⛔ SHRINK-ONLY. The gates whose declared population is a bare top-level word
 * the tree HAS, and which have not declared the subtree spelling for it.
 *
 * It is a DEBT list, not an exception list, and the same property makes it safe
 * that makes `KNOWN_IMPORT_UNSAFE` safe (#10665): every entry has one remedy —
 * declare the subtree spelling beside the literal, the `ROOT_DIR_WATCH_HINTS`
 * idiom — and no entry records a judgement anyone has to re-make later. There
 * is no supported route in the other direction: a family this rule newly
 * reaches is a FAILURE with that one remedy, never a new line in here. An entry
 * whose gate has since taken the escape fails as STALE and names itself, which
 * is what stops the list from rotting into an allowlist nobody re-reads.
 *
 * Both halves are asserted in this file's self-test, against the live tree,
 * and `check:pm-dispatch-gates` runs that self-test on every pull request. So a
 * gate written tomorrow that spells a bare root word fails at AUTHORING time
 * rather than landing invisible — which is the half of this class the six
 * historical instances could not fix, because each of them was archaeology.
 *
 * ⚠️ Spelling rule for a new row: it must not become a watch hint of THIS file.
 * `extractWatchHints` reads any quoted span carrying a separator, so a family
 * keyed by a direct script path (`node scripts/check-x.mjs`) would enter this
 * file's own declared population as a path it does not read — the same trap
 * `DEFAULT_BASE_REF` is assembled in two halves to avoid. Spell such a row so
 * it carries no separator, or join it at runtime. A self-test case below holds
 * this, so the rule fails rather than needing to be remembered.
 */
export const ESCAPABLE_LITERAL_LEDGER_ROWS = Object.freeze([
]);

/**
 * Gates that fire on what a change IS, keyed by a mechanically-detectable
 * convention. Everything else in this script is derived at runtime and lists
 * nothing; this table is the one exception, and it is bounded on purpose.
 *
 * ## Why these cannot be derived like the rest
 *
 * The path derivation matches a gate when the gate's own source names a
 * directory that covers your file. Every gate here computes its population
 * instead of naming it, so no source carries a literal to match:
 *
 *   - the two type-check gates — one lints a glob set that lives in the shared
 *     ESLint config, the other walks the workspace members — sit permanently
 *     in the "undetermined" bucket;
 *   - the three test-file RATCHETS (`check:query-options-erasure`,
 *     `check:engine-double-contract`, `check:where-matcher`) each walk the tree
 *     for `*.test.*` files and reconcile the count against a baseline JSON. For
 *     two of the three, what the source names is that baseline — an artifact
 *     roster, never the population — so those two score `silent` for every card
 *     in the tree, and they HAVE hints, so the "undetermined" bucket never sees
 *     them either. Before this entry named them they were printed in NEITHER
 *     half of the output for every card in the tree.
 *
 *     ⛔ Their hint sets are NOT transcribed here, and a freshly re-measured
 *     copy must not be put back. The copy that used to sit here listed all
 *     three sets and read as measured; by the time anyone re-derived it,
 *     exactly one of its five claims — the `check:engine-double-contract` row —
 *     was still true. It named a git ref as a hint for two of the rows, a class
 *     `isNonPathNamespace` refuses (this file's own self-test pins that
 *     refusal); it gave `check:query-options-erasure` a one-hint set its source
 *     has since outgrown; and it drew the conclusion below from both. Not one
 *     of those drifts touched THIS file, so nothing here could have reported
 *     them. `--residue` prints every family's live `names:` set and re-derives
 *     it on every run: that is the authority for this question, and a reader
 *     who wants the sets should run it rather than trust a paragraph.
 *
 *     ⚠ `check:where-matcher` is the exception to the paragraph above, and it
 *     stays in this entry anyway. Since #13231 its source declares its
 *     `*.test.ts` population as a literal, so the ORDINARY path derivation
 *     MATCHES it for a test file under `packages/` and it is no longer silent.
 *     That is the shape the `check:cross-package-test-inputs` measurement in
 *     the deletion criterion below describes, and it is answered the same way:
 *     the declaration is set-equal to that gate's own walk, which is rooted at
 *     `packages/`, so it reaches no test file outside that root, while the KIND
 *     reaches every one — and the KIND reaches a card dispatched BEFORE its
 *     code exists, which no path derivation can. Two routes to one gate is
 *     redundancy, not a defect; the KIND is the load-bearing one. That gate's
 *     own source says the same thing in the docblock above its literal, so
 *     neither side of the pair asserts it alone.
 *
 *     Every membership claim in the two paragraphs above is re-derived in
 *     `--self-test` against the live tree rather than restated here, so a tree
 *     that moves one turns a case RED instead of leaving this prose quietly
 *     false — which is the failure this entry has now paid for twice;
 *   - `check:i18n` walks `packages/` at runtime for files NAMED
 *     `i18n-extract.config.ts` and re-extracts each owning package's bundles.
 *     Its source names only three hints (measured, post-#9144): the shared
 *     walk module (SURFACE_MODULE) and the two metadata-registry coupling
 *     constants below — none of them the OWNING-PACKAGE population this entry
 *     answers for. So it still matches nothing on an ordinary object/field
 *     edit AND, having hints, never reaches the "undetermined" bucket either:
 *     before this entry existed, an edit to
 *     `packages/services/service-messaging/src/objects/` — which regenerates
 *     that package's four bundles — printed the gate in NEITHER half of the
 *     output. A gate the derivation cannot mention at all is the one shape
 *     this script must not produce; it cost a PR a CI round.
 *
 * No per-card gate list derived from paths can ever name these, however the
 * derivation improves.
 *
 * ## Why a named table and not a wider heuristic
 *
 * The tempting generalisation — scan every discovered check script for
 * `*.test.ts`-shaped literals and call those the test-sensitive gates — was
 * measured against this tree and names 22 families, because a script's source
 * mentions test paths in its fixtures, its self-test and its comments.
 * "Mentions a test file" is not "counts test files", and 22 leads is the same
 * as none. So the pair is written down, and the cost of writing it down is paid
 * back by the two properties below.
 *
 * ## Why the two ratchets below joined this entry (#8632)
 *
 * `check:engine-double-contract` and `check:where-matcher` were handed to the
 * PM's judgment in this file's closing prose instead of being derived. Three
 * measured instances, all of them CI rounds, say that boundary was in the wrong
 * place — and the deciding evidence is not the incidents but a structural
 * identity with an entry that was already here.
 *
 * All three ratchets discover their population the same way: a walk collecting
 * `*.test.*` files (`scripts/check-engine-double-contract.mjs`, `walk` at ~line
 * 342, `/\.(test|spec)\.(ts|tsx|mts)$/`; `scripts/check-where-matcher-
 * conformance.mjs`, corpus walk at ~line 562, `/\.test\.ts$/`), reconciled
 * against a shrink-only baseline. `check:query-options-erasure` has sat in this
 * entry for exactly that reason. Naming one of three and calling the other two a
 * judgment call was an inconsistency in this table, not a considered line.
 *
 * The noise objection recorded on the card — a path-level trigger fires on test
 * files that contain no fake engine at all — is real and is answered by what
 * these gates cost to run rather than by narrowing the trigger. Each is a
 * whole-tree shrink-only ratchet: one invocation answers for the entire tree,
 * needs no build, and prints the offending file and line when it fails. A seat
 * that runs one needlessly loses seconds; a seat that is never prompted loses a
 * CI round, which is what all three instances did. The trigger deliberately does
 * NOT read the file's contents to confirm a double is present: a card is
 * dispatched BEFORE its code exists, so the double the gate will object to is
 * usually not on disk at derivation time — the second instance added one to a
 * file that already had one, the first added the file itself.
 *
 * This is the shape the "22 leads" note rejects a heuristic for, and it survives
 * that objection because the trigger is the gates' own population test, mirrored
 * (`isTestFilePath`), not a guess at which scripts look test-flavoured.
 *
 * ## What the two i18n entries still refuse to list
 *
 * Neither `matches` enumerates anything. The first walks for the packages that
 * own a bundle, the second for the tree's metadata form modules, and both walks
 * are the GATE'S OWN, imported from `scripts/i18n-bundle-surface.mjs` rather
 * than mirrored here. That import is the fix for a defect this file used to
 * carry in its own comment: `findI18nBundlePackages` was a hand-written copy
 * described as mirroring `findConfigs` "exactly", which is a second contract
 * with no way to report the day it stopped agreeing. What is written down here
 * is the KIND, not its population, so a tenth package growing a bundle — or an
 * eighteenth form module — is matched by the next run with nothing to update.
 *
 * ## Why the SECOND i18n entry exists (#9116)
 *
 * The owning-package entry answers for one of a bundle's two producers. The
 * `objects` half is enumerated by the config's own package, so the owning
 * package is the trigger surface. The `metadataForms` half is registry-driven
 * and identical for every stack, so exactly ONE package commits that baseline
 * (`platform-objects`; every other config passes `--no-metadata-forms`) while
 * its source sits in `packages/spec`, which owns no extract config and which
 * the gate's walk never reaches.
 *
 * Measured, and paid for once: PR #9113 added two form entries in
 * `packages/spec/src/data/`, four `platform-objects` metadata-form bundles
 * moved, `check:i18n` reddened on CI, and the dev's diff-derived gate union
 * could not have named the family — the path derivation misses it for the
 * reason stated above, and the owning-package entry does not cover
 * `packages/spec`. Cost: one CI round trip plus a patch commit. The invariant
 * the card states is the one this entry restores — a gate a diff can move must
 * be derivable FROM that diff; `undetermined` is an honest unknown, not a
 * standing blind spot on a known edge.
 *
 * Its applicability is read, never assumed: `metadataFormsSurfaceIsExtracted`
 * asks the configs' own documented flags whether any package still commits that
 * baseline. The day the last one opts out, no form module can move a committed
 * bundle and this entry stops firing on its own.
 *
 * ## Why there is no THIRD i18n entry, for the type-registry edge (#9144)
 *
 * `walkMetadataForms` has a second edge the SECOND entry above does not reach:
 * `DEFAULT_METADATA_TYPE_REGISTRY` (packages/spec/src/kernel/metadata-plugin.
 * zod.ts) supplies `metadataForms.<type>.label`/`.description` for EVERY
 * registry entry, including form-less types, and `METADATA_FORM_REGISTRY`
 * itself (packages/spec/src/system/metadata-form-registry.ts, the map, not
 * the `*.metadata-form.ts` leaves it points at) decides which types get section/field
 * labels at all. Editing either moves the same bundles PR #9113 paid for —
 * but unlike the `.metadata-form.ts` leaves, neither file carries a filename the
 * `.metadata-form.ts` convention (or any convention) distinguishes, so a KIND entry
 * here would need to invent one for exactly two files.
 *
 * That is not the same shape as the two entries above: this is not a
 * runtime-enumerated population at all, it is two SPECIFIC, KNOWN files —
 * the shape `SURFACE_MODULE` and `check-type-check-coverage.mjs`'s
 * `ROOT_PROGRAM_COUPLED_SCRIPT` already use. So it is closed there instead:
 * `check-i18n-bundles.mjs` declares both paths as bare module-body coupling
 * constants (`METADATA_TYPE_REGISTRY_MODULE` / `METADATA_FORM_REGISTRY_
 * MODULE`), which the ORDINARY path-literal derivation now reads directly off
 * that gate's own source — no `CHANGE_KIND_GATES` entry, no `matches`
 * function, nothing here to keep in sync. See that pair's doc comment in
 * check-i18n-bundles.mjs for the full reasoning, and this file's own
 * self-test for the live pins that keep the constants honest as the coupling
 * they are: manual, per-file, and silently rottable if nothing watched it.
 *
 * ## Why the ROOT-program entry does not weaken the ledger's discipline (#9873)
 *
 * `check-type-check-coverage.mjs` states, in its own source, the very thesis
 * the card for this entry was filed to argue: "The root program is everything
 * outside packages/apps/examples, so no list here can ever be complete -- add a
 * constant when a coupling has actually been measured, the way this one was."
 * That is a deliberate policy, written by the gate's author before the card
 * existed, and the entry below is a proposal against it. So it owes an answer
 * rather than a shrug.
 *
 * The answer is that the two lists answer different questions, and only one of
 * them is a measurement.
 *
 * The gate's ledger records MAGNITUDE. `ROOT_PROGRAM_COUPLED_SCRIPT` does not
 * merely say "this file is in the program" — it carries a measured claim, that
 * the file accounts for 29 of that entry's 80 errors, and the ledger note
 * spends that number. A rule that manufactured such constants automatically
 * really would register couplings nobody had measured, and the refusal is
 * right. This entry adds no constant, moves no count and asserts no magnitude:
 * the ledger keeps exactly the one measured coupling it has today, with every
 * reference to it intact.
 *
 * This table records RELEVANCE — which gate a seat is told to run before it
 * pushes. That claim needs no measurement to be true, because it is already
 * settled by a file the repo maintains for another purpose entirely: a path is
 * in the root program when the root tsconfig does not exclude it. Nothing here
 * is kept in sync by hand, so there is no second contract to rot, and the
 * measured-couplings rule the gate states about ITS list is untouched.
 *
 * What leaving the two questions merged cost, once, in the expensive direction:
 * PR #9853 added a single file under a directory this entry now covers, derived
 * its gate union with this script at final head, ran both gates the run named
 * and reported them green — then CI failed the type-debt ratchet with 19 new
 * errors from that one file. The gate worked exactly as designed. Nobody could
 * know to run it, and the repair most available at that point is the one the
 * gate's own text calls maintainer-only.
 *
 * ⚠ Its known limit, stated here rather than discovered later: `exclude` drops
 * files only from tsc's INITIAL WALK, so sources under an excluded directory
 * that a root script IMPORTS are pulled into the program anyway — the root's
 * DEBT note recorded 4 of its 80 errors arriving exactly that way, from the
 * showcase example, before the root graduated. A path-shaped trigger cannot see an import graph,
 * so a card editing only such a file is still not sent here. That is
 * deliberately NOT closed on this card: the direction is the safe one (this
 * entry under-covers rather than over-covers), and closing it means resolving
 * the program INCLUDING imports, which is a different tool than a path
 * predicate and a different card's scope.
 *
 * ## How these entries stay honest
 *
 * - Every `name` here is resolved against the families actually discovered in
 *   the workflows at runtime. A gate that is renamed, retired or dropped from
 *   CI does not silently stop being suggested — the run prints it as STALE and
 *   says to fix this table. A hand-written list that reports its own rot is a
 *   different object from one that quietly ages.
 * - Every `name` here is an INVOCATION, not a script. One check script can be
 *   wired into CI under two package scripts that answer different questions, and
 *   a rationale that names the script instead of the invocation sends a seat to
 *   a command which cannot reproduce the failure it describes.
 *   `check:type-check-coverage` and `check:type-check-debt` are one file
 *   (`scripts/check-type-check-coverage.mjs`); only the second passes
 *   `--re-measure`, which is the half a new test file's type errors move. This
 *   entry named the first while explaining the second, so a dev seat ran it in
 *   good faith, reported the union green, and CI found four new type errors.
 *   Swept over this tree when that was fixed: the workflows discover 96
 *   families resolving to 73 distinct script files, and 8 of those files are
 *   reached by more than one family — 7 of the 8 in the other shape, a `check:`
 *   script beside a direct `node scripts/check-x.mjs` step in a second
 *   workflow, which `derive` discovers as its own family and prints with its
 *   own runnable invocation. The pair below is the only one where two ROOT
 *   SCRIPTS differ by a flag, so this is a one-off today and what generalises
 *   is the rule, not the fix.
 * - Prose in a `why` is a MODULE-BODY string, so it is scanned for watch hints
 *   like any other literal — comment masking cannot reach it. The ratchet
 *   entry's remedy command therefore spells its `--filter` values unquoted (and
 *   says to quote them for the shell): measured, the shell-quoted spelling adds
 *   both of its glob filter values (the two `./packages` globs, one flat and
 *   one nested) to THIS file's own hint set as hints. That spelling is now
 *   LOAD-BEARING rather than
 *   merely tidy: it used to be inert as well, because `hintCovers` refused a
 *   hint that COLLAPSED to a bare top-level directory, and since #9626 that
 *   refusal reads the hint as written — `packages/*` carries a separator, so
 *   quoting it here would make this file's own prose match every card under
 *   `packages/`. Leave the filter values unquoted. A gate list that fabricates
 *   hints out of its own explanations is the failure this whole script is
 *   written against, and this is the one place in the tree where the trade is
 *   live rather than hypothetical.
 * - Every `name` here is checked against the LIVE workflows by the self-test,
 *   not only by the run that happens to print it. The STALE branch reports rot
 *   to whoever is looking at the output; the self-test case makes the same rot
 *   fail CI, because this table's names are the one enumerable list in the file
 *   and an enumerable list is one a guard can hold.
 * - Each entry is deletable, with a stated criterion:
 *   - test-file entry: when a gate on it grows a discoverable path literal,
 *     the ordinary derivation names it and its line becomes redundant. For the
 *     three ratchets that means a literal naming their POPULATION — the baseline
 *     path each already carries is their own output, and a card editing a
 *     baseline matches through it today without making the gate derivable for
 *     anybody else.
 *
 *     ⚠ "A literal naming their POPULATION" is the whole of that criterion,
 *     and one gate in this kind now fails it while READING as satisfied.
 *     Measured on this tree (#11199, the day PR #12300 landed): of the 2773
 *     tracked test files, the hint route names `check:cross-package-test-
 *     inputs` for 2760 of them — 99.5%, against 0–3.3% for its five siblings
 *     in this same kind — because #12300 taught `hintCovers` to read a glob in
 *     a non-final segment and the deep `packages` glob for TypeScript files
 *     came back to life. (That glob is not spelled here: its own wildcard
 *     closes a block comment.) The hint
 *     is neither this gate's population nor even its own literal: it is
 *     INHERITED from the declaration table the gate imports, where it is ONE
 *     package's declared turbo `inputs` glob (`@objectstack/core`'s, wide
 *     because a single pin test there walks the whole repo with `git
 *     ls-files`). It is a row the gate JUDGES, not a population the gate
 *     DECLARES — so it narrows the day that package's declaration narrows,
 *     which is the direction the gate's own repair advice pushes. And even at
 *     99.5% it reaches no test file outside `packages/**` (10 tracked today,
 *     all under `examples/**`), none with a `.tsx` suffix (3 today, all in
 *     client-react), and none under `apps/**` the day one arrives — while
 *     the KIND reaches every one of them, because the trigger really is "a
 *     test file's content changed, full stop". Both routes are kept (two
 *     routes to one gate is redundancy, not a defect); the KIND is the
 *     load-bearing one. The residue and the inheritance are pinned in the
 *     self-test, so the next reader re-points a red case instead of
 *     re-deriving this paragraph.
 *   - i18n entry: when `check-i18n-bundles.mjs` stops discovering its targets
 *     at runtime and names its POPULATION in its own source — a literal each
 *     owning package path starts with — the path half matches and this entry
 *     is redundant. Growing more prerequisite paths does not qualify; that is
 *     what it already has.
 *   - metadata-form entry: when every extract config passes
 *     `--no-metadata-forms`, no form module can move a committed bundle. That
 *     day the entry stops firing by itself (its `matches` reads the flags), so
 *     delete it only once the opt-out is the permanent shape rather than a
 *     transient one.
 *   - error-code entry: when the vocabulary gate's own source declares the
 *     population it walks in a form this derivation can read — which today
 *     means the bare-root ledger row for it moving off REFUSE-WIDE to a
 *     recorded subtree spelling — the ordinary path match names it and this
 *     entry is redundant. ⛔ Growing the gate's own SHAPES table does NOT
 *     qualify: more stamp positions make the gate see more, and change nothing
 *     about whether a dispatch brief can NAME it. ⛔ Nor does this predicate
 *     going quiet on a given card: it reads content, so silence about a file
 *     nobody can read yet is not evidence in either direction.
 *   - status entry: on the same criterion as the error-code entry. The
 *     conformance gate's source would have to declare the population it walks
 *     in a form this derivation can read, and that means its bare-root ledger
 *     row moving off REFUSE-WIDE, which takes a ruling. ⛔ Growing the gate's
 *     derivation rules does NOT qualify, and ⛔ neither does this predicate
 *     going quiet on a card, for the reason given above.
 *   - durability-seam entry: when the durability guard's own source declares
 *     the population its log-level rule walks in a form this derivation can
 *     read, the ordinary path match names it and this entry is redundant. Today
 *     that population is the bare package root, so it would take a ruling that
 *     moves that root off the wide-population channel. ⛔ Growing the guard's
 *     DURABILITY_CRITICAL_CALLEES does NOT qualify: the predicate already reads
 *     that table, so a new callee widens this entry's net and does nothing to
 *     let a path name the gate. ⛔ Neither does this predicate going quiet on a
 *     card, for the reason given under the error-code entry.
 *   - root-program entry: when the gate's own source names its root population
 *     in a form this derivation can read — a positive literal, or a generated
 *     manifest of the resolved program — the ordinary path match names it and
 *     this entry is redundant. Growing more measured coupling constants does
 *     NOT qualify: each names one file, and this entry exists for the files
 *     that have no constant yet, which is every new one.
 *   - gate-script entry: when BOTH gates it names declare the population they
 *     judge in a form this derivation can read, the ordinary path match names
 *     them and this entry is redundant. Neither can today, and the reasons
 *     differ, so the criterion is met only when both move:
 *     `bare-root-worklist` walks every family's own files and declares nothing
 *     (deliberately — recognising its species needs a heuristic over constant
 *     NAMES, and #10705 refused to put one on the path that derives every PR's
 *     gate list, which is why this entry names the gate rather than importing
 *     its verdicts); `check:pm-dispatch-gates` declares three tracked FILES,
 *     an artifact roster this tool itself flags as "the shape that reads as a
 *     clearance and is not", so it reaches a card by gate-script identity
 *     alone. ⛔ Growing more roster entries does NOT qualify — that is what it
 *     already has. ⛔ Nor does either gate happening to go quiet: three of the
 *     five measured instances involved a green that proved nothing, because a
 *     sweep that cannot see your file is not evidence about your file.
 *   - ui-scripts-suite entry: when a workflow runs the `ui/scripts/__tests__`
 *     suite as a step of its own, under an invocation the discovery reads, the
 *     row can name that family instead of standing in for a CI job — and when
 *     the `Test UI` job stops running the suite at all, the binding goes STALE
 *     by itself. ⛔ A path predicate that narrows the four roots to the files
 *     each test "really" reads does NOT qualify: that map is a second thing
 *     that goes stale, and the run is cheap enough not to need one (measured
 *     below).
 *   - spec-migration-entry entry: when a workflow runs the cli
 *     migrate-meta-engine-guidance test as a step of its own, under an
 *     invocation the discovery reads, the row can name that family instead of
 *     standing in for the Test Core job; and when the job stops running the
 *     package test task, or the test file is moved or deleted, the binding goes
 *     STALE by itself. ⛔ Widening it to every cli test that imports the
 *     published migrations subpath does NOT qualify as a repair of anything:
 *     that import is a syntactic reach, not a reading of the entries' prose
 *     (see `SPEC_MIGRATION_ENTRY_ROOTS`).
 *   - spec-export-origins entry: when a workflow runs the spec package's
 *     export-origins pin as a step of its own, under an invocation the
 *     discovery reads, the row can name that family instead of standing in for
 *     the Test Core job; and when the job stops running the package test task,
 *     or the pin is moved or deleted, the binding goes STALE by itself. ⛔
 *     Widening it to the whole `packages/spec/scripts` suite does NOT qualify
 *     as a repair: that run does not fit a dev container's foreground cap (see
 *     `SPEC_EXPORT_ORIGINS_PIN_ROOTS`).
 *   - the ten key-set entries (field-schema, object-reference, served-type,
 *     report-inspector, served-row, dashboard-widget-options, datasource-pool,
 *     chart-axis, chart-axis-presentation, index-console):
 *     each is deletable on its own, when its pin's table or
 *     count moves next to the schema (the spec package's own suite then reds
 *     on the key it was not told about), or when a workflow runs its test as a
 *     step of its own under an invocation the discovery reads; and when the
 *     job stops running the test task, or a pinned test file is moved or
 *     deleted, its binding goes STALE by itself. ⛔ Widening one to every test
 *     that reads a schema's shape does NOT qualify as a repair: the others
 *     check that a key they read is declared, which a new key cannot red, and
 *     only these pin a whole set (see `SERVED_KEY_SET_PINS`). ⛔ Nor does
 *     falling back to a path match on the declaring files: four in five edits
 *     there leave the key set alone, and each would owe a closure build for
 *     nothing.
 *   - population-net entries (#31257, fifteen): when the gate's own source
 *     declares a population this derivation can MATCH (a subtree it really
 *     walks, beside a filter the derivation reads), the ordinary path match
 *     names it and the entry is redundant. ⛔ Re-deciding a REFUSE-WIDE row to
 *     make a path match possible does NOT qualify (it takes a ruling), and ⛔
 *     neither does the net going quiet on a card: the net is the gate's own
 *     first filter, so a quiet net is a quiet gate, not a cleared one.
 *
 *
 *   Delete an entry the day its criterion is met, not before.
 *
 * ## Why the ui-scripts-suite entry stands in for a CI JOB (#26318)
 *
 * The 180 test files under `ui/scripts/__tests__/` (178 that run, 2 skipped)
 * belong to no package and run
 * only inside the 16 `Test UI` shards, as the "always-on" files the affected-test
 * selector adds to every run because no package owns them. They pin facts a
 * change under ui package source, the Console app, the objectui skill bundle or
 * `ui/scripts` itself moves — turbo build inputs, the skill-examples floor, the
 * SchemaRenderer channel keys — and no derived family named them: measured on
 * PR #26274's head 1ef5c482, three reds there were that PR's own and had passed
 * every derived local gate.
 *
 * Every other gate in this table is a family the workflows run, resolved by
 * name. This one cannot be: the only step that runs the suite is the `Test UI`
 * job's vitest line, which carries a shard and the selector's filter list, and
 * no workflow spells a narrower invocation. So its gate declares the job and the
 * runner prefix it narrows (`ciJob`, `ciRunner`), and the engine's
 * `ciJobRunsRunner` resolves it against the live workflows the same way a family
 * is resolved: a job renamed or a runner respelled renders it STALE, and the
 * census guard in the self-test reds on the PR that does it.
 *
 * It names the WHOLE suite, never an affected subset: a subset map is a second
 * list that rots. Measured at 6390fe52 on a 4-vCPU container, after the seven
 * @objectstack packages the job builds: 178 files passing in 284 s and 286 s
 * (two runs; the card's "about a minute" was read elsewhere), nearly all of it
 * module import — so a subset would save minutes, not a CI round trip, and the
 * reach it would have to model is the tree itself: by a static scan of each
 * file and the helpers it imports, 165 of the 180 read ui package source, 141
 * the ui apps, 16 the objectui skill bundle and 170 ui/scripts. What it does not see is
 * stated rather than hidden: a ui path outside the four roots (a ui package's
 * tests outside `src`, its `package.json`, a root config) is not named here,
 * though CI's `Test UI` job still schedules the suite for it — the full battery
 * on `main` remains the backstop for that, as it is for the selector's own
 * misses.
 */
export const CHANGE_KIND_ROWS = [
  {
    kind: 'adds or edits a test file',
    matches: 'test-file',
    gates: [
      {
        name: 'check:query-options-erasure',
        why: 'its test-surface ceiling counts sites in *.test/*.spec files, so new test code moves it',
      },
      {
        name: 'check:type-check-coverage',
        why: "the STRUCTURAL half: a package whose test files sit outside every tsc program accounting for it must carry a TEST_DEBT entry, so a new test file no tsconfig reaches moves this one. It re-measures no count — the ratchet is the invocation below",
      },
      {
        name: 'check:type-check-debt',
        why: "the RATCHET half, and the invocation CI runs for it: `--re-measure` re-runs tsc per ledger entry and fails when a count drifts up, so a new test file that does not typecheck cleanly moves it. Needs the workspace closure BUILT — on an unbuilt worktree it refuses outright, and that throw means NOT MEASURED, never `not applicable to me`. Build first, exactly as lint.yml does: pnpm exec turbo run build --filter=./packages/* --filter=./packages/*/* (quote the filter values for your shell)",
      },
      {
        name: 'check:engine-double-contract',
        why: 'it walks every *.test.* file for fake engine doubles and fails when one declares delete()/update() without routing through assertEngineDeleteDispatch/assertEngineUpdateDispatch, against a shrink-only per-file baseline. A new double, or a new test file carrying one, moves it — and so does a delegating pass-through seam wrapping a real engine, which is the reading that missed it twice. Repair by fixing the double, never by raising the baseline. Cheap and whole-tree: one run answers for the whole repo and names the file and line',
      },
      {
        name: 'check:cross-package-test-inputs',
        why: "it walks packages/, apps/ and examples/ for tests that read or import OUTSIDE their own package, and fails when turbo.json's `inputs` for that package does not declare what the test really reads — so a new test, or a new cross-package read in an existing one, moves it. Listed as a KIND rather than by path (#10542): its walk covers 5263 tracked files to judge the 2611 test files among them, so a subtree declaration would name it at 49.6% precision, while the kind names it at the granularity it actually judges. Repair by declaring the input in turbo.json, never by moving the fixture",
      },
      {
        name: 'check:where-matcher',
        why: 'it walks every *.test.ts file for hand-written WHERE matchers and fails on a NEW silently-wrong one (a combinator read as a field name), against a shrink-only baseline. It rides the same test code as the double gate — one new fake engine tripped both, one round apart, because these steps run sequentially inside the ESLint job and the first failure aborts the rest. Conforming by REFUSING the unsupported shape is the convention most of the discovered matchers already follow; the suite cannot notice this class, which is why the gate exists',
      },
    ],
  },
  {
    kind: 'edits a file in a package that owns an i18n-extract.config.ts',
    matches: 'i18n-bundle-package',
    gates: [
      {
        name: 'check:i18n',
        why: "it re-extracts every owning package's translation bundles and fails on drift, so any edit that changes what the extractor emits (an object definition, a label, the config itself) moves it — regenerate with `node scripts/check-i18n-bundles.mjs --write`",
      },
      {
        name: 'check:i18n-stale-fill',
        why: "REVISING an existing source string (a label, description or help text) is the move `check:i18n` cannot see: the extractor's merge fills gaps only, so the regeneration rewrites `en` and LEAVES the previous source text in every translated locale — in sync by key, green gate, superseded draft served forever (#11671). This ratchet fails when a NEW leaf goes stale that way. It needs no build. If your revision stranded a leaf, re-translate it and commit the bundle; regenerating does NOT fix it, because a present-but-stale string is not a gap",
      },
    ],
  },
  {
    kind: 'edits a metadata form module (a *.metadata-form.ts the Studio form registry collects)',
    matches: 'metadata-form-module',
    gates: [
      {
        name: 'check:i18n',
        why: "the metadataForms half of the bundles is registry-driven, so a form's sections, field labels, helpText or placeholder are extracted into ONE package's committed bundles — platform-objects today — and a form edit drifts them from a package your diff never touches. This is the edge PR #9113 paid a CI round for. Same repair as the entry above: regenerate with `node scripts/check-i18n-bundles.mjs --write` and commit the moved bundles",
      },
      {
        name: 'pnpm --filter @objectstack/lint exec vitest run src/validate-predicate-path-refs.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/lint/src/validate-predicate-path-refs.test.ts',
        why: "its shipped-corpus case walks every predicate the forms in the spec's METADATA_FORM_REGISTRY ship (a field's visibleWhen or requiredWhen, a section's), resolves each `data.` path against its metadata type's schema, and pins the shipped predicate count and the single-quoted comparison count. So a form module that adds, drops or rewrites one predicate moves it, from a package your diff never touches: it is a lint test, no check family runs it, and CI runs it only inside the Test Core shards' package test task. A card that added two hook-form predicates learned of the moved counts a CI round later and had to amend its claim by hand. The test imports the registry through `@objectstack/spec/system`, which the lint test config does not alias to source, so build the spec first or a stale dist answers for your edit: pnpm --filter @objectstack/spec build . One positional file, no bare `--`. Repair by moving the pinned counts with the predicates the form now ships, or by fixing a predicate whose path no longer resolves",
      },
    ],
  },
  {
    kind: 'adds or edits a GATE SCRIPT (a file some discovered check family runs)',
    matches: 'gate-script',
    gates: [
      {
        name: 'scripts/pm/bare-root-worklist.mjs --self-test',
        why: 'a gate whose population is spelled as a BARE top-level word (a separator-less string such as the one naming the package root) builds no watch hint at all, so it lands unnameable by every dispatch brief — and this self-test refuses the tree until a verdict for it is RECORDED. That obligation is a ledger row, not a command, so no amount of running the families you were given surfaces it: four devs learned it from red CI instead, twice within one hour, each AFTER reporting. Three directions bite, which is why an EDIT counts and not only an add: FRESH (a new invisible population, unjudged), STALE (a recorded verdict whose row you renamed or removed), CONTRADICTED (you declared a hint on a gate whose recorded verdict says the population cannot be spelled). The remedy is the one the failure text names: REFUSE-WIDE, REFUSE-UNSPELLABLE, or the subtree-glob idiom beside the constant. ⛔ Declaring a root the gate does not really read is the costlier error, and ⛔ the map is shrink-only, so a new row is never a remedy for a stale one',
      },
      {
        name: 'check:pm-dispatch-gates',
        why: 'the SECOND obligation of the same shape, in this tool, and the one it cannot name for you: a gate that declares a bare top-level word the tree HAS joins the escapable-literal species, and this gate refuses the tree until the literal is either respelled or recorded. It reaches your card by gate-script IDENTITY only — its own declared literals are an artifact roster rather than a population — so a card that merely INCURS the obligation is never named by the path derivation, which is measured, not suspected. Two remedies and which is right depends on what your gate actually READS: it really does walk that root, so declare the subtree spelling beside the literal; or it does not, so respell the literal to say what the predicate means. ⛔ Do not reach for the first by default, and ⛔ the ledger is shrink-only',
      },
    ],
  },
  {
    kind: 'adds or edits TypeScript in the ROOT tsc program (outside the directories tsconfig.json excludes)',
    matches: 'root-ts-program',
    gates: [
      {
        name: 'typecheck:root',
        why: 'nothing else type-checks this program: it belongs to no package, so the turbo typecheck never reads a file here, and the root has no ledger entry left to absorb an error. lint.yml runs this script in the Type Check source-gates lane, and one new error reds that lane. The repair is to make the file typecheck, never to add an exclude or bring back a DEBT entry. It needs no build: the program reads no package dist. The program carries lib ES2022 and types node, so `process`, `console` and the `node:*` builtins resolve without a reference line',
      },
    ],
  },
  {
    kind: 'adds or edits a file carrying an ADR-0112 error or notice CODE (judged from CONTENT — no path derivation can name this gate)',
    matches: 'error-code-literal',
    gates: [
      {
        name: 'check:dispatcher-error-vocabulary',
        why: 'it sweeps the non-test TypeScript sources under the package root for every site that stamps an error code, and reports each value the registered vocabulary (StandardErrorCode joined with ERROR_CODE_LEDGER) does not contain — so a code arriving through a quoted literal, a SCREAMING_SNAKE constant, a typeof reference to one, or a template moves it. This is the gate no path derivation can name: it computes its own population from a bare top-level root, which the bare-root ledger records as REFUSE-WIDE at 39% of the tracked tree, so it scores the same quiet silence for every card and #12843 paid a CI round trip for that silence. It needs NO build — a source scan, one pass, whole tree, and it names the file and line. Repair by REGISTERING the code where the vocabulary is declared, never by widening a consumer to tolerate it; reconciliation runs BOTH ways, so a table row whose site is gone fails too, and a pending-registration row whose code has since been registered fails as the discharge it is. ⚠ This lead is deliberately WIDE — it fires on a file that merely carries a code-shaped value, not only one that adds a new one — because the wasted run is one cheap gate and the miss is a CI round trip',
      },
      {
        name: 'check:error-code-provenance',
        why: "the vocabulary gate's population-disjoint sibling: it reads the SAME stamp sites in every package's non-test src, keeps only the codes the vocabulary DOES register, and fails when the stamping package's own owner key in the ADR-0112 ledger does not list the code and no PROVENANCE_WAIVERS entry names the owner that holds it instead. So a registered code stamped in a package that never stamped it before moves it, and so does a constant BOUND to one (a constant is read at its definition, whatever its name, even one that is only ever compared against). No path derivation names it: its only declared literals are the ledger file, so the derivation files it under the artifact rosters and scores it silent for every card, and PR #31214 paid a CI round trip for that silence on a scenarios-package constant. It needs NO build, being one source scan over the whole tree, and it names the package, the code and the site. Repair by listing the code under the stamping package's owner key, or by not stamping it (compare against the catalogue's spelling instead of holding it in a constant); a waiver is a recorded ruling, never a quick fix. ⚠ The lead is this entry's predicate, wide for the vocabulary gate's reason: at fe97d85b it reached all 162 files holding one of the gate's 513 registered-code sites",
      },
    ],
  },
  {
    kind: 'adds or edits a file carrying a CLI command-id literal outside the CLI package, or a CLI command module or manifest (judged from CONTENT — no path derivation can name this gate)',
    matches: 'cli-command-literal',
    gates: [
      {
        name: 'check:cli-command-ids',
        why: "every quoted run that opens with a CLI binary name and a space (a command id such as the migrate-apply one, and just as much the Portuguese word for administrators after that binary name in a translated message) in non-test source outside the CLI package must resolve to a real oclif command id or topic; and every module the CLI emits under its commands directory must default-export a command class. So a new or edited literal anywhere in package source moves it, and so does renaming, adding or deleting a command module. No path derivation names it: the literal population is a `src/` path SEGMENT in any package, a shape no subtree spelling covers, and its only declared root is `scripts/**`, so it scored silent for package source and for the commands directory alike, and PR #30734 paid a CI round trip for that silence on a pt-BR string fragment. It needs NO build, about 22 seconds, and it names the file, the line and the literal. Repair by spelling the real command id (or, for prose that merely starts with the binary's word, rephrasing so the binary name is not the first thing in the quotes); the exemption ledger is for a checker's own fixtures and filed real defects, never a quick fix. Derived by CONTENT rather than for every diff: the gate is unconditional in CI but not cheap enough to name on a card that cannot move it",
      },
    ],
  },
  {
    kind: 'edits a file an ADR anchors by symbol, or moves or deletes a file an ADR anchors at all (read from the ADR corpus — no path derivation can name this gate)',
    matches: 'adr-anchored-file',
    gates: [
      {
        name: 'check:adr-symbol-anchors',
        why: "every `path#Symbol` anchor in docs/adr/** must still resolve to a declaration (or a literal) of that name in that file, and every file-level anchor to a tracked file. So removing or renaming an anchored declaration reds it, and so does moving or deleting any anchored file, from a diff that never touches an ADR. No path derivation names it for those diffs: its declared population is docs/adr/** alone, and PR #30749 paid a CI round trip and a landing tier for that silence when it retired a constant ADR-0012 anchored. It needs NO build, about 7 seconds, and it names the record, the line and the anchor. Repair by re-anchoring the ADR where the mechanism now lives, or by keeping the symbol; ⚠ if the ADR SENTENCE has become untrue, that is its own card, and ⛔ an `anchor-exempt` marker is MAINTAINER-ONLY. ⚠ The symbol limb fires on any edit of a symbol-anchored file, not only one that removes the declaration, because the wasted run is one cheap gate and the miss is a CI round trip",
      },
    ],
  },
  {
    kind: 'edits, moves or deletes a file a spec liveness ledger row names (read from packages/spec/liveness — the path-filtered CI trigger the derivation reads names no consumer file outside its globs)',
    matches: 'liveness-cited-file',
    gates: [
      {
        name: 'check:liveness',
        why: "every ledger row's evidence, producer and proof citation must resolve: the cited file must exist, a cited line must be inside it, a cited symbol must still be declared there, and the file must still name the key the row is about. So a diff that deletes a cited file, moves it, or turns it into a re-export that no longer names the key reds the gate from outside packages/spec, where the path-filtered CI trigger and the derivation that reads it name the gate only for that workflow's own globs. A diff that moved a renderer verdict three rows cited into another package paid a CI round trip for that silence. It needs NO build, being a source audit of the spec registry against the ledger, and it names the type, the row and the citation. Repair by repointing the row at the file that now carries the consumer (and the line or symbol with it), never by deleting a row whose key is still live. ⚠ The lead reads every path-shaped token in the ledger text, notes and cross-repo pointers included, so it fires on a few files the gate does not resolve: the wasted run is one gate and the miss is a CI round trip",
      },
    ],
  },
  {
    kind: 'adds or edits a file that binds an HTTP STATUS to an error response (judged from CONTENT — no path derivation can name this gate)',
    matches: 'http-status-emit',
    gates: [
      {
        name: 'check:error-status-conformance',
        why: 'it derives every (code, HTTP status) pair the non-test TypeScript sources under the package root can emit (an error class declaring both, the four-argument sendError door, a code-and-status or status-and-body terminal, an assignment pair on one error) and reconciles that set in BOTH directions with the statuses the error catalog and the error-handling page publish. So a status added, changed or removed at an emit site moves it, and so does a status constant another file resolves. This is a gate no path derivation can name: it walks a bare top-level root that the bare-root ledger records as REFUSE-WIDE, so it scores the same quiet silence for every card, and PR #22311 paid a CI round trip for that silence (#22320). It needs NO build, being a source scan in one pass over the whole tree, and it names the code, the status and the emit site. Repair by DOCUMENTING the status on that code entry (an exception line when the code already publishes another status), or by correcting the emit site when the status is the defect. ⛔ Never by admitting the code to the unpinned baseline, which is ⛔ MAINTAINER-ONLY under the #8435 convention. ⚠ This lead fires on any file that binds a status value, not only one that changes it, for the trade the vocabulary entry above states: the wasted run is one cheap gate and the miss is a CI round trip',
      },
    ],
  },
  {
    kind: 'adds or edits a file holding a catch clause and a durability-critical callee the durability guard declares (judged from CONTENT — no path derivation can name this gate)',
    matches: 'durability-seam',
    gates: [
      {
        name: 'check:durability-log-level',
        why: 'it walks every non-test TypeScript source under the package root for a catch whose try calls an operation it declares durability-critical (a write, a DDL step, a store initialisation: the names in its DURABILITY_CRITICAL_CALLEES table, which this lead reads rather than copies), and fails when that catch logs below error without rethrowing or handing the failure to the caller. A counter-guarded summary that reaches error only through an optional call fails it too, and so does a declared propagation site that no longer excuses anything. This is a gate no path derivation can name for most of that population: its log-level walk is the bare package root, which the wide-population ruling keeps out of every matched column, and the only roots it spells are the three its read-seam rule walks, so it scored silent for every other card and PR #23567 paid a CI round trip for that silence (#23584). It needs NO build, being one AST pass over the whole tree in about six seconds, and it names the file, the catch line and the guarded callee. Repair by logging at error with the CONSEQUENCE and the FIX in the first line, by rethrowing, or by handing the failure to the caller through a callee its propagation vocabulary declares, which the checker then proves every path out of the catch reaches. ⛔ Never by `logger.error?.(…)`, which prints nothing against a sink with no error, and ⛔ never by baselining correct code: an entry in its shrink-only baseline means a real unfixed degradation. ⚠ This lead fires on any file holding both a catch clause and a declared callee name, not only one whose seam changed, for the trade the vocabulary entry above states: the wasted run is one cheap gate and the miss is a CI round trip',
      },
    ],
  },
  {
    kind: 'edits a file the ui/scripts/__tests__ suite reads (anywhere in the ui tree, or the objectui skill bundle)',
    matches: 'ui-scripts-suite-input',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run scripts/',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "the 178 test files under ui/scripts/__tests__ belong to no package and run only in CI's 16 Test UI shards, where the affected-test selector adds them to every run, so no package suite and no check family covers them: they pin turbo build inputs, the skill-examples floor, the SchemaRenderer channel keys and the other facts a change anywhere in the ui tree or under skills/objectui moves. The whole suite, never a subset: measured at about five minutes on a 4-vCPU container (284 s and 286 s, 178 files passing, import-bound), against the CI round trip of about 25 minutes it saves. It needs the seven @objectstack packages Test UI builds first, or about twenty files red on an import of a missing dist — build them exactly as the job does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . Positional filter, no bare `--`, from the repo root: ui/scripts/vitest-invocation-guard.mjs refuses every other spelling",
      },
    ],
  },
  {
    kind: "reaches a plugin init-time service lookup or a providesServices declaration (the init-service gate's own pre-filter over non-test package TypeScript, read from CONTENT)",
    matches: 'init-service-lookup',
    gates: [
      {
        name: 'check:init-service-contract',
        why: "every init()-time service lookup (getService and its two siblings) a plugin unit makes must name a service its own declarations order ahead of it, against the providers the whole tree declares in providesServices. So adding a lookup, dropping a dependency, or removing or renaming a provider moves it. Its population is a whole root, so it printed in the declared-WIDE block and no card was handed it (#31257); this row reaches it through a population net, the gate's own walk plus its own first filter, measured against the gate's own pass (217 of 4498 files; its --list names 31, none missed). It needs NO build, about 3 seconds. Repair by declaring the provider in dependencies or optionalDependencies, or by moving the lookup to start() or a ready hook; never by deleting the declaration that made it pass",
      },
    ],
  },
  {
    kind: "reaches a settings read or a hook emit before the settings bind window (the settings bind-window gate's own pre-filter over non-test package TypeScript, read from CONTENT)",
    matches: 'settings-bind-read',
    gates: [
      {
        name: 'check:settings-bind-window',
        why: "a plugin may not read the settings service from a hook that fires before settings binds, and the pinned list of pre-bind hooks is re-derived from every trigger() site. So a new settings read, a new early emit, or a provider change moves it. Its population is a whole root, so it printed in the declared-WIDE block and no card was handed it (#31257); this row reaches it through a population net, the gate's own walk plus its own first filter, measured against the gate's own pass (657 of 4498 files; its --list names 11, none missed). ⚠ It follows a hook name through an import, and the net reads the judged file only. It needs NO build, about 4 seconds. Repair by reading settings from a phase at or after the bind, or by declaring the settings provider; the shrink-only ledger is not a quick fix",
      },
    ],
  },
  {
    kind: "reaches a startup-time service-registry probe, an open capability registry or a providesServices declaration (the startup-registry gate's own pre-filter over non-test package TypeScript, read from CONTENT)",
    matches: 'startup-registry-probe',
    gates: [
      {
        name: 'check:startup-registry-verdict',
        why: "a constructor or init() that probes the service registry (getService, tryGetService, hasService and kin) or enumerates an open capability registry may not record a final verdict the boot can still contradict, judged against the providers the whole tree declares. So a new probe, a new recorded verdict, or a provider change moves it. Its population is a whole root, so it printed in the declared-WIDE block and no card was handed it (#31257); this row reaches it through a population net, the gate's own walk plus its own first filter, measured against the gate's own pass (222 of 4498 files; its --list names 29, none missed). It needs NO build, about 4 seconds. Repair by deferring the verdict past the boot (or declaring the provider so it is final); a baseline row is a recorded debt, never a quick fix",
      },
    ],
  },
  {
    kind: "declares a logger-shaped sink or calls a log channel (the optional-error-sink gate's own CHANNEL_PREFILTER over non-test package TypeScript, read from CONTENT)",
    matches: 'optional-error-sink',
    gates: [
      {
        name: 'check:optional-error-sink',
        why: "every sink type that declares an optional `error` channel must also guarantee a `warn` fallback, so a degraded durability report cannot be printed into silence; the baseline is shrink-only and a baselined sink that turned green fails as stale. So a new or reshaped logger type moves it. Its population is a whole root, so it printed in the declared-WIDE block and no card was handed it (#31257); this row reaches it through a population net, the gate's own walk plus its own first filter, measured against the gate's own pass (1070 of 4498 files, the gate's own pre-filter is that wide; its --list names 204, none missed). It needs NO build, about 5 seconds. Repair by making `warn` required beside the optional `error`, or `error` required; never by baselining a new sink",
      },
    ],
  },
  {
    kind: "calls defineActionDescriptor (the resume-authority gate's own pre-filter over shipped package and example TypeScript, read from CONTENT)",
    matches: 'action-descriptor',
    gates: [
      {
        name: 'check:resume-authority-declared',
        why: "every defineActionDescriptor() literal that can pause a flow must declare its resumeAuthority, and the scan must find at least one descriptor. So a new or edited descriptor moves it. Its population is a whole root, so it printed in the declared-WIDE block and no card was handed it (#31257); this row reaches it through a population net, the gate's own walk plus its own first filter, measured against the gate's own pass (19 of 4691 files; its --list names 16, none missed). It needs NO build, about 1 second. Repair by declaring resumeAuthority on the descriptor",
      },
    ],
  },
  {
    kind: "adds or edits a route module or a response writer: a -routes.ts file, a named off-convention module, a dispatcher domain, or any non-test package TypeScript calling .json( (the route-envelope gate's own discovery, read from the PATH and CONTENT)",
    matches: 'route-response-writer',
    gates: [
      {
        name: 'check:route-envelope',
        why: "every module that answers REST must be declared in its MODULES table with the envelope it writes, and every Hono or Express response writer its walk discovers outside that table fails as NOT DECLARED; the dispatcher domains are enumerated exhaustively. So a new route module, a new writer or a reshaped body moves it, and so does one the table names going away. Its population is a whole root, so it printed in the declared-WIDE block and no card was handed it (#31257); this row reaches it through a population net, the gate's own walk plus its own first filter, measured against the gate's own pass (160 of 4498 files; all 56 files the MODULES table names are inside it). It needs NO build, about 4 seconds. Repair by declaring the module (or the writer) with the envelope it really writes; the closed non-conforming list only shrinks",
      },
    ],
  },
  {
    kind: "calls a guarded verify stand-in helper, or edits the verify package source that declares them (the verify stand-in gate's own census pre-filter, read from CONTENT)",
    matches: 'verify-stand-in-call',
    gates: [
      {
        name: 'check:verify-stand-in',
        why: "every exported verify helper whose first parameter is a published stand-in interface must be classified (guarded in eslint.config.mjs VERIFY_STAND_IN_CHECKS, or exempt with a reason), and no call site of a guarded helper may erase the driver argument's type with an assertion. So a new helper in packages/verify/src, or a new or edited call site anywhere in packages or examples, moves it. Its population is a whole root, so it printed in the declared-WIDE block and no card was handed it (#31257); this row reaches it through a population net, the gate's own walk plus its own first filter, measured against the gate's own pass (83 of 12003 files: the guarded names, read from the ESLint config the gate imports, plus the verify source). It needs NO build, about 2 seconds. Repair by passing a driver that satisfies the stand-in without a cast, or by classifying a new helper",
      },
    ],
  },
  {
    kind: "mounts a wildcard route (a quoted pattern ending in /*, the wildcard gate's own pre-filter over non-test package TypeScript, read from CONTENT)",
    matches: 'wildcard-mount',
    gates: [
      {
        name: 'check:wildcard-fallthrough',
        why: "every handler mounted on a wildcard namespace must be declared in its MOUNTS table as yielding (it takes next and calls it), exempt with a reason, or ratcheted against an issue, and a declared mount that is gone fails as stale. So a new or edited wildcard mount moves it. Its population is a whole root, so it printed in the declared-WIDE block and no card was handed it (#31257); this row reaches it through a population net, the gate's own walk plus its own first filter, measured against the gate's own pass (143 of 4498 files; its --list names 7, none missed). It needs NO build, about 2 seconds. Repair by yielding to the next handler, or by declaring the mount; never by leaving one unaudited",
      },
    ],
  },
  {
    kind: "names a live test database URL (OS_TEST_MYSQL_URL or OS_TEST_POSTGRES_URL, the live-db gate's own marker for a live suite, read from CONTENT)",
    matches: 'live-db-suite',
    gates: [
      {
        name: 'check:live-db-isolation',
        why: "no live suite anywhere in packages, apps or examples may name its database or schema with a constant, because CI points every live leg at one shared server and every suite drops what it created; at least two live suites must be found. So a new live suite, or a renamed database in one, moves it. Its population is a whole root, so it printed in the declared-WIDE block and no card was handed it (#31257); this row reaches it through a population net, the gate's own walk plus its own first filter, measured against the gate's own pass (101 of 12010 files, test files included as the gate reads them; all 65 live suites inside it). It needs NO build, about 6 seconds. Repair by deriving the name from the test file, as the driver-sql matrix does",
      },
    ],
  },
  {
    kind: "reads a test-runner variable (TEST, VITEST or JEST_WORKER_ID) in product source under packages, apps or examples (judged by the runner-env gate's OWN reader, imported, read from CONTENT)",
    matches: 'runner-env-read',
    gates: [
      {
        name: 'check:runner-env-posture',
        why: "product source (under a src segment, not a test, not generated) must not branch on a test-runner variable. This row asks the gate's own isProductSource and findRunnerEnvReads, imported rather than copied, so it fires exactly on a file the gate would flag. Its population is a whole root, so it printed in the declared-WIDE block and no card was handed it (#31257); this row reaches it through a population net, the gate's own walk plus its own first filter, measured against the gate's own pass. It needs NO build, about 9 seconds. Repair by injecting the behaviour the test needs instead of sniffing the runner",
      },
    ],
  },
  {
    kind: "adds or edits non-test source under packages/rest/src (the meta-type gate's whole population, read from the PATH)",
    matches: 'meta-type-route-source',
    gates: [
      {
        name: 'check:meta-type-normalized',
        why: "no decision in the REST package may be made on the RAW /meta/:type route param, because the plural spelling is canonical and a raw comparison is the authorization bypass it already was three times. So any non-test source there moves it. Its population is one directory, but its declared-WIDE reason is the test-file filter no glob spells, so it printed in the declared-WIDE block and no card was handed it (#31257); this row names that whole population by path: 56 files, the gate's own count. It needs NO build, under a second. Repair by normalising once with RestServer.metaTypeSingular and comparing that local",
      },
    ],
  },
  {
    kind: "adds, edits, moves or deletes a sql-driver seam module directly under the driver-sql package source (the tenant gate's own directory listing, read from the PATH)",
    matches: 'sql-driver-seam-module',
    gates: [
      {
        name: 'check:tenant-chokepoint',
        why: "every read query builder in the SQL drivers must route through applyTenantScope, and the gate judges the three driver files plus every sql-driver-*.ts module it LISTS from the driver-sql source directory at run time. Its watch hints spell the modules that exist, so a NEW seam module (the next split of the driver) printed in the artifact-roster block and no card was handed it (#31257); this row names the listed population by path (36 modules). It needs NO build, about 1 second. Repair by routing the builder through applyTenantScope, or by recording the unscoped one where the gate says",
      },
    ],
  },
  {
    kind: "reads both authorization grant tables in non-test package TypeScript (the authz-resolver gate's own question, read from CONTENT)",
    matches: 'grant-table-reader',
    gates: [
      {
        name: 'check:authz-resolver',
        why: "request-context grant aggregation must live only in the shared core resolver: any non-test package file that queries every grant table (sys_user_position and sys_user_permission_set) and is not allow-listed with a reason fails as a possible duplicate resolver. So a new file reading both tables moves it. It printed in the artifact-roster block: it spells the files it already knows, and the walk that finds the next one is a whole root, so no card touching an unlisted file was handed it (#31257); this row reaches it through a population net, the gate's own walk plus its own first filter (62 of 4489 files name both tables). It needs NO build, about 2 seconds. Repair by delegating to resolveAuthzContext; an ALLOW entry needs a reason a reader can check",
      },
    ],
  },
  {
    kind: "stamps a lowercase error code in package TypeScript (judged by the error-code-casing gate's OWN reader, imported, read from CONTENT)",
    matches: 'lowercase-error-code',
    gates: [
      {
        name: 'check:error-code-casing',
        why: "an error code in a code position (an emission, assignment, comparison, union member or fallback) must be SCREAMING_SNAKE (ADR-0112). This row asks the gate's own findViolations, imported rather than copied, so it fires exactly on a file the gate would flag (today 4 files, all on its exempt list). It printed in the artifact-roster block: it spells the files it already knows, and the walk that finds the next one is a whole root, so no card touching an unlisted file was handed it (#31257); this row reaches it through a population net, the gate's own walk plus its own first filter. It needs NO build, about 13 seconds. Repair by spelling the code in upper case; the exempt list is for files that are not error surfaces, never a quick fix",
      },
    ],
  },
  {
    kind: "declares a class, or casts through any, in package source (the object-def param-keys gate's own subjects, read from CONTENT)",
    matches: 'object-def-class',
    gates: [
      {
        name: 'check:object-def-param-keys',
        why: "an object-definition parameter must declare every key read off it, an override may not narrow the base class's inline parameter type, and neither may escape through an index signature or an opaque annotation. Its corpus is every tracked .ts under a package src, so a class anywhere (a base or an override, in any package) or an `as any` cast read moves it. It printed in the artifact-roster block: it spells the files it already knows, and the walk that finds the next one is a whole root, so no card touching an unlisted file was handed it (#31257); this row reaches it through a population net, the gate's own walk plus its own first filter (1248 of 4236 files; its --list names 244, none missed). It needs NO build, about 7 seconds. Repair by declaring the key on the parameter type (and on every override); the arm-C ledger is a maintainer's call",
      },
    ],
  },
  {
    kind: "takes away a claim a published README makes (a fenced import or member call newly written in a published document, a manifest field or workspace glob that moves the documents or their type entries, or a claimed name a reached package's source stops declaring — read from the DIFF against the merge base)",
    matches: 'published-readme-claim',
    gates: [
      {
        name: 'check:published-readme-exports',
        why: "every name a published README's fenced code imports from this repo's scope, and every member it calls on a value built from one, must exist in the BUILT type entry that import resolves to. So a README edit that writes a new claim moves it, and so does a removed or renamed declaration of a claimed name in the imported package or its workspace dependencies, or a manifest that changes what is published or where the types are. It printed in the artifact-roster block and no card was handed it (#31292, the family #31257 left): its reach is the built types of 68 packages, so a path net would name it for nearly every card. This row reaches it through the names the 129 documents claim, matched against the declarations the diff removes, measured against the gate's own reader (364 claims, none missed; 17 of the last 500 commits on main derive it, against 303 that touched a reached package's TypeScript). ⚠ It needs the packages BUILT: on an unbuilt tree it exits 3, PREREQUISITE NOT MET, and that exit means NOT MEASURED, never green. Build first, exactly as lint.yml does: pnpm exec turbo run build --filter=./packages/* --filter=./packages/*/* (quote the filter values for your shell). Repair the README to name what the package really exports, or keep the export; the baseline is MAINTAINER-ONLY",
      },
    ],
  },
  {
    kind: 'adds, edits or deletes an ADR-0087 migration entry under packages/spec/src/migrations/entries (the generated registry the published migrations subpath serves, read from the PATH)',
    matches: 'spec-migration-entry',
    gates: [
      {
        name: 'pnpm --filter @objectstack/cli exec vitest run test/migrate-meta-engine-guidance.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/cli/test/migrate-meta-engine-guidance.test.ts',
        why: "it spawns `os migrate meta --all` once and holds the block the terminal prints for EVERY semantic entry in the registry (surface, why: from `reason`, verify: from `acceptanceCriteria`) to carry no tracker number, so an entry whose prose cites one, or a new entry in any family, moves it. It is a cli test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task, and a card editing entry text learned of a red one a CI round later, after a fully green local ledger. It reads the entries through the PUBLISHED migrations subpath, which the cli test config does not alias to source, so build the cli dependency closure first or a stale spec dist answers for your edit: pnpm --filter '@objectstack/cli^...' build . Repair the entry's prose to state the lesson in words; ADR ids stay",
      },
    ],
  },
  {
    kind: "edits the spec package's exports map (packages/spec/package.json), its source (packages/spec/src/**) or its export-origins artifact: the inputs the spec package's own export-origins pin reads, read from the PATH",
    matches: 'spec-export-origins-input',
    gates: [
      {
        name: 'pnpm --filter @objectstack/spec exec vitest run scripts/export-origins.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/spec/scripts/export-origins.test.ts',
        why: "its entry-coverage case holds a hand-written entry table equal to the TypeScript entries the spec manifest's exports map publishes, and its runtime-parity case imports every entry module and holds its runtime export names to the committed export-origins artifact, so an entry added to or removed from the exports map, or an export added to or removed from an entry module, reds it until the table or the artifact moves with it. It is a spec package test, and no check family runs it: check:export-origins re-derives the artifact from source and never reads the hand-written table. CI runs it only inside the Test Core shards' package test task, and a card that added an entry to the exports map learned of the missing table row a CI round later, after a fully green local ledger. It needs NO build: the test imports the entry modules from source and reads the manifest and the artifact as files, about seven seconds. ⚠ The source tree imports the generated migration registry, which install writes; after editing a migration entry regenerate it first with pnpm --filter @objectstack/spec gen:migration-registry . One positional file, no bare `--`. Repair by moving the entry table in the test with the exports map, or by regenerating the artifact (pnpm --filter @objectstack/spec gen:export-origins) when an entry's exports moved",
      },
    ],
  },
  {
    kind: "changes FieldSchema's KEY SET (a key added, removed or renamed in the schema or in the protection fields it spreads, read from the DIFF against the merge base)",
    matches: 'field-schema-key-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/driver-sql exec vitest run src/builtin-column-collision.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/drivers/driver-sql/src/builtin-column-collision.test.ts',
        why: "it holds FIELD_KEY_STORAGE_CLASS equal to Object.keys(FieldSchema.shape), both directions, so every key added, removed or renamed in the schema reds it until the driver classifies the key as storage or presentation. It is a driver-sql test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task, and two cards adding a field key learned of it a CI round later, after a fully green local ledger. Its vitest config aliases every spec namespace to SOURCE and the test imports nothing else from the workspace, so it needs NO build and reads your edit as written. Repair by classifying the key in FIELD_KEY_STORAGE_CLASS (a changeset entry for the driver is owed with it)",
      },
    ],
  },
  {
    kind: "changes FieldSchema's or ObjectSchema's KEY SET, or one of the nested key sets the same test classifies (InlineGridColumnSchema, ListColumnSchema, ColumnPrefixSchema, ColumnSummaryConfigSchema, or the lookupAutofill pair declared inline in FieldSchema): a key added, removed or renamed in any of them or in the protection fields both top-level schemas spread, read from the DIFF against the merge base",
    matches: 'object-reference-key-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/metadata-core exec vitest run src/object-schema-fls-references.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/metadata-core/src/object-schema-fls-references.test.ts',
        why: "it holds FIELD_REFERENCE_POSITIONS equal to FieldSchema's declared keys, and OBJECT_REFERENCE_POSITIONS equal to ObjectSchema's (less `fields`, the projection itself), both directions, and five nested tables the same way (INLINE_COLUMN_POSITIONS for the inline grid column, LIST_COLUMN_POSITIONS, COLUMN_PREFIX_POSITIONS and COLUMN_SUMMARY_POSITIONS for the list column and its prefix and summary, LOOKUP_AUTOFILL_PAIR_POSITIONS for a lookupAutofill pair), so a key added, removed or renamed in any of those schemas reds it until the field-level-security scrub says whether the key can name another field. It is a metadata-core test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/metadata-core^...' build . Repair by classifying the key in the table for its schema (a changeset entry for the package is owed with it)",
      },
    ],
  },
  {
    kind: "changes the top-level KEY SET of a metadata type the protocol's property-count pins count (action, agent, app, dashboard, dataset, field, flow, hook, object, page, position, report, skill or tool: a key added, removed or renamed in the type's schema or in the protection fields or override declaration it spreads), or the member list of the `view` union (an arm added, removed or renamed in VIEW_METADATA_MEMBERS), read from the DIFF against the merge base",
    matches: 'served-type-key-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/metadata-protocol exec vitest run src/protocol.meta-types-degenerate-derivation.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/metadata-protocol/src/protocol.meta-types-degenerate-derivation.test.ts',
        why: "its CARD_PROPERTY_COUNTS control counts the top-level properties the protocol serves for thirteen metadata types, and a sibling case counts `action`'s, so a key added to or removed from one of those schemas, or from the protection fields or override declaration they spread, moves a count by one and reds it until the pin is moved with a line naming the key; a sibling control holds `view` to a three-arm union, so an arm added to or removed from the union's member record reds it the same way. A rename moves no count, and the row still names the test for one: the question it answers is the key set, read the same way for every pin. It is a metadata-protocol test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config aliases only the sdui-parser, so the spec and six other workspace packages are read from their BUILT dist and a stale one answers for your edit: build the closure first, pnpm --filter '@objectstack/metadata-protocol^...' build . Repair by moving that type's count and its comment line in the test",
      },
    ],
  },
  {
    kind: "changes ReportSchema's OWN key set (a key added, removed or renamed in the schema itself, read from the DIFF against the merge base; the protection fields and override declaration it spreads are not this row, because the pin excludes them by reading them from the spec)",
    matches: 'report-inspector-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/inspectors/ReportDefaultInspector.joinedClearsRefused-29195.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "its coverage case holds a maximal report fixture plus a named exclusion list (the protection fields and the override declaration, read from the spec, and two keys named in the test) equal to the top-level properties of ReportSchema's JSON Schema, so a key added, removed or renamed in ReportSchema itself reds it until the key joins the fixture with a valid non-joined value or the exclusions with its reason. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the key to the test's MAXIMAL fixture or to its EXCLUDED set with the reason",
      },
    ],
  },
  {
    kind: "changes the KEY SET of a served repeater row the protocol's unauthorable-columns pins hold whole (PageComponentSchema, the `page.regions[].components` row, or DashboardWidgetSchema, the `dashboard.widgets` row: a key added, removed or renamed, tombstones included), or the member list of the `view` union (VIEW_METADATA_MEMBERS), or RETIRES a key in place, or restores one, in PageComponentSchema or in a shape `dashboard` serves, in whichever file it is declared (the value becomes or stops being a `retiredKey` call), read from the DIFF against the merge base",
    matches: 'served-row-key-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/metadata-protocol exec vitest run src/protocol.meta-types-unauthorable-columns.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/metadata-protocol/src/protocol.meta-types-unauthorable-columns.test.ts',
        why: "its control counts the pre-strip `page.regions[].components` row at a fixed number of columns (the live ones plus the two tombstones) and holds the served row equal to a named list of the live ones, holds the `dashboard.widgets` row equal to a named list both before and after the strip, and holds `view` to a three-arm union. It also holds what the strip removes from `dashboard`, at every depth, equal to a closed list, so a key retired in place there, or in PageComponentSchema, reds it with no key set moved. So a key added to, removed from or renamed in PageComponentSchema or DashboardWidgetSchema, or an arm added to or removed from the `view` union, reds it until the count or the list moves with the key. It is a metadata-protocol test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config aliases only the sdui-parser, so the spec and the other workspace packages are read from their BUILT dist and a stale one answers for your edit: build the closure first, pnpm --filter '@objectstack/metadata-protocol^...' build . Repair by moving the count or the named column list in the test, with the key",
      },
    ],
  },
  {
    kind: "changes DashboardWidgetOptionsSchema's KEY SET (a key added, removed or renamed in the widget options schema, read from the DIFF against the merge base)",
    matches: 'dashboard-widget-options-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-dashboard/src/__tests__/dashboard-widget-options-census.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "its census holds every key DashboardWidgetOptionsSchema declares to the accepted widget option keys (CONSUMED_WIDGET_OPTION_KEYS, from the sdui-parser) and every accepted key back to the schema, both directions, so a key added to or removed from the widget options schema reds it until the renderer accepts the key or stops accepting it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by accepting the key in CONSUMED_WIDGET_OPTION_KEYS (or dropping it there), with the read site that justifies it",
      },
    ],
  },
  {
    kind: "changes the KEY SET of DatasourceSchema's inline `pool` block (a key added, removed or renamed in the pool object, read from the DIFF against the merge base)",
    matches: 'datasource-pool-key-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/service-datasource exec vitest run src/__tests__/datasource-pool-support.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/services/service-datasource/src/__tests__/datasource-pool-support.test.ts',
        why: "it holds the pool block's declared keys equal to a literal list, in order, and partitions them into the keys the mongodb arm reads and the keys it refuses as unread, so a key added to, removed from or renamed in the pool object reds it until the list and the partition move with it. ⚠ The list is ordered and this row reads a set: a reorder alone also reds it and does not derive this row. It is a service-datasource test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config aliases core, metadata-core, objectql, platform-objects/system and two drivers to source, NOT the spec package, so the test reads the BUILT spec dist and a stale dist answers for your edit: build the closure first, pnpm --filter '@objectstack/service-datasource^...' build . Repair by moving the literal list and classifying the key as read or unread for each driver",
      },
    ],
  },
  {
    kind: "changes ChartAxisSchema's KEY SET (a key added, removed or renamed in the chart axis schema a chart config's x and y axes use, read from the DIFF against the merge base)",
    matches: 'chart-axis-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-charts/src/normalizeChartSchema.specAxisKeys-7690.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds a hand-kept sample of one value per axis key equal to ChartAxisSchema's declared keys, and the chart normalizer's output axis equal to them too, so a key added to, removed from or renamed in the axis schema reds it until the sample carries the key and the normalizer forwards it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the key to this test's SAMPLE and forwarding it in the chart normalizer; its sibling normalizeChartSchema.xAxisPresentationGate-10516.test.ts keeps a SAMPLE of its own over the same keys (the chart-axis presentation row names it), so add the key there too",
      },
    ],
  },
  {
    kind: "changes ChartAxisSchema's KEY SET as the x-axis presentation gate holds it (a key added, removed or renamed in the chart axis schema, `field` aside, read from the DIFF against the merge base)",
    matches: 'chart-axis-presentation-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-charts/src/normalizeChartSchema.xAxisPresentationGate-10516.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds a hand-kept sample of one value per presentation key equal to ChartAxisSchema's declared keys less `field` (the data key the x axis hoists), and drives each key through the chart normalizer's x axis, so a key added to, removed from or renamed in the axis schema reds it until its sample carries the key and the normalizer keeps the x-axis object for it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the key to this test's SAMPLE and keeping it in the chart normalizer's x axis; its sibling normalizeChartSchema.specAxisKeys-7690.test.ts keeps a SAMPLE of its own over the same keys (the chart-axis row names it), so add the key there too",
      },
    ],
  },
  {
    kind: "changes IndexSchema's KEY SET (a key added, removed or renamed in the object index schema `object.indexes[]` uses, read from the DIFF against the merge base)",
    matches: 'index-console-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/EmbeddedItemEditor.indexFallback.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the console index editor's fallback properties equal to IndexSchema's authorable keys (every declared key some probe value parses), so a key added to the index schema reds it until the editor offers a control for it, and a removed or renamed one reds it until the control goes. ⚠ A key retired in place (a tombstone) leaves the declared set alone and still reds it, and this row reads the declared set, so it does not derive on a retirement alone. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the key's control to the console's index schema properties (or removing it)",
      },
    ],
  },
  {
    kind: "changes TemplateManifestSchema's KEY SET (a key added, removed or renamed in its own `.extend()` literal, a key added to or dropped from its `.omit()` list, or a key added, removed or renamed in CreatePackageRequestSchema, the request it omits from and extends, read from the DIFF against the merge base)",
    matches: 'template-manifest-key-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/cli exec vitest run test/package-publish-uncarried-manifest-keys.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/cli/test/package-publish-uncarried-manifest-keys.test.ts',
        why: "its partition case holds the publish command's five key buckets (sent, warned about as uncarried, refused, scaffold-only, retired) equal to Object.keys(TemplateManifestSchema.shape), so a key the manifest gains (in the template's own extension, through the request it extends, or by leaving the omit list) reds it until publish classifies the key, and a key it loses reds it until the bucket drops it. It is a cli test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/cli^...' build . Repair by placing the key in exactly one bucket, with the publish behaviour that justifies it",
      },
    ],
  },
  {
    kind: "changes EmailServiceConfigSchema's KEY SET (a key added, removed or renamed in the email service config, read from the DIFF against the merge base)",
    matches: 'email-config-key-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/plugin-email exec vitest run src/capability-arg.config-parity.contract.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/plugins/plugin-email/src/capability-arg.config-parity.contract.test.ts',
        why: "it holds the keys resolveEmailCapabilityArg reads off config.email equal to Object.keys(EmailServiceConfigSchema.shape), both directions, and spells the declared list literally, so a key added to, removed from or renamed in the schema reds it until the resolver reads the key and the list moves with it. It is a plugin-email test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/plugin-email^...' build . Repair by reading the key in the resolver (or declaring the key the resolver reads), then moving the literal list",
      },
    ],
  },
  {
    kind: "changes CloneFlowRequestSchema's KEY SET (a key added, removed or renamed in the flow clone request body, read from the DIFF against the merge base)",
    matches: 'clone-flow-request-key-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/runtime exec vitest run src/domains/automation-flow-clone-custom-package.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/runtime/src/domains/automation-flow-clone-custom-package.test.ts',
        why: "it holds Object.keys(CloneFlowRequestSchema.shape) equal to a literal list of the body keys the clone route sends, so a key added to, removed from or renamed in the request reds it until the route and the list move with it. It is a runtime test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config aliases every spec namespace to SOURCE, but the other workspace packages it imports resolve through their built dist: build the closure first, pnpm --filter '@objectstack/runtime^...' build . Repair by carrying the key through the clone route, then moving the list",
      },
    ],
  },
  {
    kind: "changes the KEY SET of an engine option schema (BaseEngineOptionsSchema, or the `.extend()` literal of EngineQueryOptionsSchema, EngineUpdateOptionsSchema, EngineDeleteOptionsSchema, EngineCountOptionsSchema or EngineAggregateOptionsSchema: a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'engine-option-key-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/objectql exec vitest run src/engine-unknown-option.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/objectql/src/engine-unknown-option.test.ts',
        why: "its drift pin holds each engine method's legal option set (ENGINE_OPTION_KEY_SETS) to its schema's shape less the named tombstones, plus a named list of documented extras, both directions, so a key added to an option schema (or to the base every one extends) reds it until the engine's gate accepts the key, and a key removed reds it until the gate drops it. It is a objectql test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/objectql^...' build . Repair by adding the key to the engine's legal set for that method (or to the test's tombstones with its retirement)",
      },
    ],
  },
  {
    kind: "changes ExplainOperationSchema's VALUE SET as the controlled-by-parent write member's VERB_ROWS table holds it (a verb added, removed or renamed in the explain operation enum, read from the DIFF against the merge base)",
    matches: 'explain-verb-rows-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/plugin-security exec vitest run src/controlled-by-parent-write-member.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/plugins/plugin-security/src/controlled-by-parent-write-member.test.ts',
        why: "it holds the explain operation enum's options equal to the keys of VERB_ROWS (the controlled-by-parent write member's row per verb), so a verb added to, removed from or renamed in the enum reds it until the table carries the verb. It is a plugin-security test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/plugin-security^...' build . Repair by adding the verb's row to the table, with the behaviour it pins",
      },
    ],
  },
  {
    kind: "changes ExplainOperationSchema's VALUE SET as the controlled-by-parent write explain's VERB_CLASS table holds it (a verb added, removed or renamed in the explain operation enum, read from the DIFF against the merge base)",
    matches: 'explain-verb-class-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/plugin-security exec vitest run src/explain-controlled-by-parent-write.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/plugins/plugin-security/src/explain-controlled-by-parent-write.test.ts',
        why: "it holds the explain operation enum's options equal to the keys of VERB_CLASS (the verb classes the controlled-by-parent write explain answers), so a verb added to, removed from or renamed in the enum reds it until the table carries the verb. It is a plugin-security test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/plugin-security^...' build . Repair by adding the verb's row to the table, with the behaviour it pins",
      },
    ],
  },
  {
    kind: "changes ExplainOperationSchema's VALUE SET as the read-absent explain's DOORS table holds it (a verb added, removed or renamed in the explain operation enum, read from the DIFF against the merge base)",
    matches: 'explain-door-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/plugin-security exec vitest run src/explain-read-absent-every-write-verb.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/plugins/plugin-security/src/explain-read-absent-every-write-verb.test.ts',
        why: "it holds the explain operation enum's options equal to the keys of DOORS (the write door each verb is explained through), so a verb added to, removed from or renamed in the enum reds it until the table carries the verb. It is a plugin-security test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/plugin-security^...' build . Repair by adding the verb's row to the table, with the behaviour it pins",
      },
    ],
  },
  {
    kind: "changes what the console registry-inputs parity holds whole of ComponentPropsMap (the map's own block list: a block added, removed or renamed; or the KEY SET of one of the 42 props schemas its blocks map to that the pin holds, the list view entry's spread ListViewSchema shape and the shared emptyProps literal included: a key added, removed or renamed), read from the DIFF against the merge base",
    matches: 'registry-inputs-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run apps/console/src/__tests__/registry-inputs-spec-parity.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it partitions ComponentPropsMap's blocks into judged, propless and ledgered, so a block added to or removed from the map reds it until the gate accounts for it; for every block registered with declared inputs it holds the registered inputs to the top-level keys the block's spec props schema declares, so a key added there reds the block's case until the registry publishes an input for it; and it holds every block ledgered as retired upstream (element:filter, element:form) or as an empty spec shape (record:approvals and the emptyProps blocks) to no authorable key, so a live key added to one of those reds it until the block is judged. Measured: a block added to the map reds it, and so does one key added to each of the 42 schemas the pin holds (the element:form, record:approvals and emptyProps ones each on its own). Three blocks the map carries stay out, each measured green on its own probe: the inline ai:suggestion shape, element:image and element:metadata_viewer (all three are in the test's EXPECTED_WITHOUT_INPUTS, which no key reaches); the four retiredComponentProps blocks are a z.never with no key set. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by publishing the key as an input in the block's registration, or by justifying it in the test's unpublished set; for a block added to or removed from the map, by judging it or ledgering it with its reason",
      },
    ],
  },
  {
    kind: "changes the KEY SET of the `doc` navigation arm (DocNavItemSchema's own members, or BaseNavItemSchema, the base it spreads: a key added, removed or renamed), or the ARM LIST of the navigation item union (an arm added, removed or respelled), read from the DIFF against the merge base",
    matches: 'nav-doc-arm-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/types/src/__tests__/navigation-spec-parity.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the ui navigation mirror's `doc` arm keys equal to Object.keys(DocNavItemSchema.shape), so a key added to, removed from or renamed in the doc arm, or in the base item every arm spreads, reds it until the mirror's arm moves with it; and it holds the spec union's discriminator list equal to its triaged type list, so an arm added to the union reds it until the new type is triaged. The arm list is read as the union's array elements, a set: a reorder (which that ordered equality also reds) derives nothing, and an edit inside an arm's own text (a chained extend's describe) derives it wide. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the key to the mirror's doc arm, or by triaging the new type's renderer path before adding it to the triaged list",
      },
    ],
  },
  {
    kind: "changes the KEY SET of BaseNavItemSchema, the base every non-separator navigation arm spreads, or of SeparatorNavItemSchema, or the ARM LIST of the navigation item union, as the nav target editor holds them (a key or an arm added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'nav-target-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/inspectors/nav-target.navEntryTypes-11790.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the editor's NAV_ENTRY_TYPES equal to the spec union's discriminator list, so an arm added to the union reds it until the editor offers the type (with a target sample), and it requires a carried value for every key the non-separator arms share, so a key added to the base they spread reds it until the editor carries the key across a change of type; and it holds the retyped separator's keys equal to the spec separator arm's, which the editor keeps in a hand list, so a key added to SeparatorNavItemSchema reds it too. The base is read through the doc arm, the one arm with a row: a key added to the doc arm's own members derives it too, wide (the shared set does not move), never quiet. The arm list is read as a set: a reorder derives nothing. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the type to NAV_ENTRY_TYPES and its target sample, the key to the editor's carried base values, or the separator key to the editor's separator list",
      },
    ],
  },
  {
    kind: "changes the KEY SET of the per-app translation groups (the object literal appTranslationDataShape returns, which is TranslationDataSchema's shape: a group added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'translation-groups-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/previews/TranslationPreview.categories-11765.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it reads the groups from Object.keys(TranslationDataSchema.shape) and holds a hand-kept fixture with one spec-valid entry per group equal to them, so a group added to, removed from or renamed in the translation data shape reds it until the fixture carries the group. The groups are read as a set: a reorder (which the preview's card order, read in the schema order, also reds) derives nothing. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the group's spec-valid fixture entry (its data, its sample key and its row)",
      },
    ],
  },
  {
    kind: "changes BulkActionOperationSchema's VALUE SET (an operation added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'bulk-operation-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/types/src/__tests__/bulk-action-spec-parity.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the ui BulkActionOperation union equal to the spec enum's options, verbatim, so an operation added to, removed from or renamed in the enum reds it until the ui union moves with it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by moving the ui union",
      },
    ],
  },
  {
    kind: "changes ColumnSummarySchema's VALUE SET (an aggregation added, removed or renamed in the list column summary enum, read from the DIFF against the merge base)",
    matches: 'column-summary-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-grid/src/__tests__/summary-spec-parity.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds every value of the column summary enum to an aggregation useColumnSummary computes, so a value added to the enum reds it until the grid implements it (it would render a blank footer cell). It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by implementing the aggregation in useColumnSummary",
      },
    ],
  },
  {
    kind: "changes ColumnSummarySchema's VALUE SET as the grid's spec-symbol probe holds it (an aggregation added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'column-summary-symbol-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-grid/src/__tests__/spec-symbol-batch7.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds every value of the column summary enum to a label and aggregation in the grid's SUPPORTED_SUMMARY_TYPES, and every supported type to the enum, so a value added to or removed from the enum reds it until the renderer's set moves with it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by implementing the aggregation in the grid's summary set",
      },
    ],
  },
  {
    kind: "changes the FieldType VALUE SET (a field type added, removed or renamed in the field type enum, read from the DIFF against the merge base)",
    matches: 'field-type-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/previews/field-types.spec-parity-11909.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the metadata-admin field-type catalog, its pickers and both designer tables to the field type enum's values, so a type added to, removed from or renamed in the enum reds it until each of them carries the type. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the type to the catalog, a picker category and both designer tables",
      },
    ],
  },
  {
    kind: "changes the FieldType VALUE SET as the analytics measure result-type table holds it (a field type added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'field-type-measure-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/service-analytics exec vitest run src/__tests__/measure-result-type.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/services/service-analytics/src/__tests__/measure-result-type.test.ts',
        why: "it holds FIELD_TYPE_VERDICTS (the result-type bucket each field type lands in) equal to the field type enum's options, both directions, so a type added to, removed from or renamed in the enum reds it until the table gives the type a bucket. It is a service-analytics test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/service-analytics^...' build . Repair by giving the type a bucket in FIELD_TYPE_VERDICTS, one that agrees with the spec's aggregate compatibility table",
      },
    ],
  },
  {
    kind: "changes the FieldType VALUE SET as the cli generators' vocabulary pin holds it (a field type added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'field-type-vocabulary-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/cli exec vitest run src/commands/generate-field-type-vocabulary.pin.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/cli/src/commands/generate-field-type-vocabulary.pin.test.ts',
        why: "it requires an entry for every field type enum member in each generator vocabulary (the TS type map, the SQL column map and the migration switch), so a type added to the enum reds it until every generator maps it. It is a cli test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/cli^...' build . Repair by adding the type to each generator's table, spelling the default out where the default is the right answer",
      },
    ],
  },
  {
    kind: "changes ChartTypeSchema's VALUE SET as the dashboard widget dispatch holds it (a chart type added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'chart-type-dispatch-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-dashboard/src/__tests__/widget-dispatch-spec-parity.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds every chart type the enum declares to a route in widgetDispatch, so a type added to the enum reds it until the dispatch routes it (it would render the unknown-component panel). It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by routing the type in widgetDispatch",
      },
    ],
  },
  {
    kind: "changes ChartTypeSchema's VALUE SET as the chart renderer holds it (a chart type added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'chart-type-renderer-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-charts/src/__tests__/chart-type-spec-parity.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds every chart type the enum declares to a real branch of the chart renderer (series, single-value or tabular), so a type added to the enum reds it until the renderer classifies it (it would draw a silent empty plot). It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by classifying the type in the chart renderer",
      },
    ],
  },
  {
    kind: "changes ChartTypeSchema's VALUE SET as the object-chart families mirror holds it (a chart type added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'chart-type-families-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/types/src/__tests__/object-chart-families-11513.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the spec chart types outside the object-chart mirror's declared families equal to a named list, so a type added to or removed from the enum reds it until it is declared as a family or named as undeclared. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by measuring whether the new type draws, then declaring it in the mirror or naming it in the undeclared list",
      },
    ],
  },
  {
    kind: "changes the VALUE SET of ChartTypeSchema or ReportType as the report renderer holds them (a chart type or a report type added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'report-chart-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-report/src/__tests__/report-spec-parity.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds every chart type the enum declares to a branch of planReportChart, and every report type to its own presentation, so a value added to either enum reds it until the report renderer classifies it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by classifying the value in the report renderer",
      },
    ],
  },
  {
    kind: "changes ChartAggregateFunctionSchema's VALUE SET (an aggregate function added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'chart-aggregate-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-dashboard/src/__tests__/pivot-aggregation-spec-parity.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds every aggregate function the enum declares to one PivotTable.aggregate computes, so a function added to the enum reds it until the pivot implements it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by implementing the function in PivotTable.aggregate",
      },
    ],
  },
  {
    kind: "changes NotificationPositionSchema's VALUE SET as the toaster holds it (a position added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'notification-position-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/components/src/__tests__/toaster-position-spec-parity.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds every notification position the enum declares to a sonner position the toaster maps it onto, so a position added to the enum reds it until the toaster maps it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by mapping the position in the toaster",
      },
    ],
  },
  {
    kind: "changes the VALUE SET of NotificationTypeSchema or NotificationPositionSchema as the notification hook holds them (a type or a position added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'notification-hook-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/react/src/hooks/__tests__/animation-notification-spec-parity.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the notification types and positions the hook implements equal to the two enums' values, both ways, so a value added to, removed from or renamed in either enum reds it until the hook moves with it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by implementing the value in the hook",
      },
    ],
  },
  {
    kind: "changes the FieldType VALUE SET as the cli string-family width pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'field-type-string-width-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/cli exec vitest run src/commands/generate-string-family-width.pin.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/cli/src/commands/generate-string-family-width.pin.test.ts',
        why: "it reads every field type enum member and requires each one to take the width the SQL driver's createColumn switch creates for it (a case of its own, or the catch-all character family), so a type added to the enum reds it until the migration generator and the driver agree on its width. Measured: one value added to the enum reds it. It is a cli test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/cli^...' build . Repair by giving the type its width in the generator, or a case of its own in the driver's switch",
      },
    ],
  },
  {
    kind: "changes ChartAggregateFunctionSchema's VALUE SET as the lint react page props pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'chart-aggregate-lint-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/lint exec vitest run src/validate-react-page-props.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/lint/src/validate-react-page-props.test.ts',
        why: "it holds the chart aggregate enum's options equal to its own FUNCTIONS table (the test's, not the rule's), in order, so a function added to, removed from or renamed in the enum reds it until that table moves with it (a reorder reds it too, and derives nothing: the set is sorted). Measured: one value added to the enum reds it. lint's vitest config loads the spec from its BUILT dist (it externalises that dist, never aliases it to source). It is a lint test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/lint^...' build . Repair by moving the test's own FUNCTIONS table",
      },
    ],
  },
  {
    kind: "changes the FieldType VALUE SET as the objectql single-value blank pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'field-type-blank-arm-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/objectql exec vitest run src/validation/record-validator.single-value-blank.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/objectql/src/validation/record-validator.single-value-blank.test.ts',
        why: "it classifies every field type enum member the $empty table puts on the null_only arm, so a type added to the enum that lands there unclassified reds it until the validator says how a blank of it reads. Measured: one value added to the enum reds it. It is a objectql test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/objectql^...' build . Repair by classifying the type in the spec's value-type sets (packages/spec/src/data/field-value.zod.ts)",
      },
    ],
  },
  {
    kind: "changes the FieldType VALUE SET as the audit seal chain-field pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'field-type-audit-chain-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/plugin-audit exec vitest run src/audit-seal/audit-seal-chain-field-34164.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/plugins/plugin-audit/src/audit-seal/audit-seal-chain-field-34164.test.ts',
        why: "it runs one case per field type enum member the seal rules do not exclude, so a type added to the enum with no AUDIT_SEAL_TYPE_RULES entry reds it until the seal says how the type is sealed. Measured: one value added to the enum reds it. It is a plugin-audit test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config aliases the spec package to source, so your spec edit is read live, but its other workspace imports read their built dist: build the closure first, pnpm --filter '@objectstack/plugin-audit^...' build . Repair by adding the type's AUDIT_SEAL_TYPE_RULES entry",
      },
    ],
  },
  {
    kind: "changes the FieldType VALUE SET as the audit seal rules table holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'field-type-audit-rules-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/plugin-audit exec vitest run src/audit-seal/audit-seal-rules.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/plugins/plugin-audit/src/audit-seal/audit-seal-rules.test.ts',
        why: "it holds the keys of AUDIT_SEAL_TYPE_RULES equal to the field type enum's options, both sorted, so a type added to, removed from or renamed in the enum reds it until the table carries the type. Measured: one value added to the enum reds it. It is a plugin-audit test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config aliases the spec package to source, so your spec edit is read live, but its other workspace imports read their built dist: build the closure first, pnpm --filter '@objectstack/plugin-audit^...' build . Repair by adding the type's AUDIT_SEAL_TYPE_RULES entry",
      },
    ],
  },
  {
    kind: "changes the FieldType VALUE SET as the analytics aggregate refusal census holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'field-type-aggregate-refusal-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/service-analytics exec vitest run src/__tests__/aggregate-nontemporal-measure-refusal.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/services/service-analytics/src/__tests__/aggregate-nontemporal-measure-refusal.test.ts',
        why: "it counts every aggregate and field type pair the compatibility table refuses and holds the count, split by the card that enforced each part, to a pinned total, so a type added to the enum (which the table refuses for some aggregate) reds it until the census is re-read. Measured: one value added to the enum reds it. It is a service-analytics test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/service-analytics^...' build . Repair by classifying the type in the aggregate compatibility table and re-reading the census numbers",
      },
    ],
  },
  {
    kind: "changes ChartTypeSchema's VALUE SET as the object chart declared-families pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'chart-type-declared-families-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-charts/src/__tests__/object-chart-declared-families-11513.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it runs one case per spec chart type and requires each to be declared on the object chart face exactly when it draws a chart, so a chart type added to the enum reds it until the renderer draws it or the face leaves it out on purpose. Measured: one value added to the enum reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by drawing the family, or by keeping it off the face's declared families",
      },
    ],
  },
  {
    kind: "changes ChartTypeSchema's VALUE SET as the object chart specType routing pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'chart-type-routing-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-charts/src/__tests__/object-chart-spectype-routing-11520.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it requires a routed form for every spec chart type, so a chart type added to the enum reds it until the object chart routes it. Measured: one value added to the enum reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by routing the family in the object chart",
      },
    ],
  },
  {
    kind: "changes the FieldType VALUE SET as the detail inline-edit coverage pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'field-type-inline-edit-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-detail/src/__tests__/inlineEditTypeCoverage.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it requires every field type (the form widget map's and the spec enum's) to sit in exactly one inline-edit bucket and holds the buckets to a landed listing, so a type added to the enum reds it until the detail view decides how it edits inline. Measured: one value added to the enum reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by putting the type in one bucket and updating the landed listing",
      },
    ],
  },
  {
    kind: "changes NotificationTypeSchema's VALUE SET as the notification surfaces table holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'notification-surfaces-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/components/src/notifications/__tests__/notification-surfaces.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the notification display type enum's options equal to the keys of NOTIFICATION_PRESENTATIONS, both sorted, and presents one of every display type, so a type added to, removed from or renamed in the enum reds it until the table presents it. Measured: one value added to the enum reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the type's presentation",
      },
    ],
  },
  {
    kind: "changes ChartTypeSchema's VALUE SET as the dashboard add-widget picker holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'chart-type-widget-picker-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/previews/AddWidgetPicker.oneRegistry-26745.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the widget registry to exactly the spec chart types, holds the Add-widget menu and the Type select to those types less the three that draw as a plain number and are not offered (gauge, solid-gauge, bullet), and renders every spec type through the real dashboard renderer, so a chart type added to the enum reds it until the widget registry names, offers and renders it. Measured: one value added to the enum reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by registering the type's widget (its names in en and zh, and a renderer)",
      },
    ],
  },
  {
    kind: "changes the ARM LIST of HookBodySchema (an arm added, removed or respelled), the KEY SET of one of its two arms, ExpressionBodySchema or ScriptBodySchema, or an arm's `language` literal, as the action inspector's script-body census holds them (a key added, removed or renamed, or a language renamed, read from the DIFF against the merge base)",
    matches: 'script-body-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/inspectors/ActionDefaultInspector.scriptBodyLanguage-11921.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the inspector's BODY_KEYS_BY_LANGUAGE equal to the hook body union's arms, by language and by each arm's keys, both ways, so an arm or an arm key added, removed or renamed reds it until the inspector's table moves with it. Measured: one key added to each arm reds it, and so does one language literal renamed inside an arm (each arm's `language` value is read as a one-value set through a `within` step into its `z.literal`). It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by moving BODY_KEYS_BY_LANGUAGE (the language's entry, and the keys the inspector writes for it)",
      },
    ],
  },
  {
    kind: "changes the KEY SET of EndConfigSchema as the flow end-node inspector's message pin holds it (a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'end-message-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/inspectors/FlowNodeInspector.endMessage-9336.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the end node config's keys equal to exactly the pair the inspector edits (`outcome`, `message`), so a key added to, removed from or renamed in the schema reds it until the inspector says what it does with the key. Measured: one key added to the schema reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by deciding the key in the end-node inspector and moving the pinned pair",
      },
    ],
  },
  {
    kind: "changes the KEY SET of EndConfigSchema as the flow end-node inspector's output-variable pin holds it (a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'end-output-variable-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/inspectors/FlowNodeInspector.endOutputVariable-9335.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the end node config's keys equal to the pair the inspector edits, with no room for `outputVariable`, so a key added to, removed from or renamed in the schema reds it until the pin's verdict on the end node's key surface is re-read. Measured: one key added to the schema reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by deciding the key in the end-node inspector and moving the pinned pair",
      },
    ],
  },
  {
    kind: "changes the KEY SET of ApprovalNodeConfigSchema or DecisionConfigSchema as the flow node config panel's Chinese-label census holds them (a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'approval-config-zh-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/inspectors/flow-node-config.zhPanel-34818.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it serves the approval and the decision node configs' JSON Schemas through the flow config panel in zh-CN and requires every served string to read Chinese, so a key added to either schema reds it until the panel carries the key's Chinese label. Measured: one key added to each schema reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the key's zh-CN label to the flow node config panel's approval or decision strings",
      },
    ],
  },
  {
    kind: "changes InstalledPackageSourceSchema's VALUE SET as the package source column holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'package-source-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/packageSource-12790.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the console's PACKAGE_SOURCES equal to the installed package source enum's options, sorted, and to the `source` options on both stage branches of the served row, so a source added to, removed from or renamed in the enum reds it until the column lists it. Measured: one value added to the enum reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the source to PACKAGE_SOURCES, with its label",
      },
    ],
  },
  {
    kind: "changes ObjectAccessScopeSchema's VALUE SET as the permission matrix's record-scope pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'access-scope-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/PermissionMatrixEditor.recordScope-26187.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the permission matrix's OBJECT_ACCESS_SCOPES equal to the object access scope enum's options, IN ORDER, so a scope added to, removed from or renamed in the enum reds it until the matrix offers it (a reorder reds it too, and derives nothing: the set is sorted). Measured: one value added to the enum reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by moving OBJECT_ACCESS_SCOPES with the enum",
      },
    ],
  },
  {
    kind: "changes WidgetColorVariantSchema's VALUE SET as the color variant field's canonical swatch row holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'color-variant-swatch-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/color-variant-field.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the field's canonical swatch row equal to the widget color variant enum's options, IN ORDER, so a token added to, removed from or renamed in the enum reds it until the field offers it (a reorder reds it too, and derives nothing: the set is sorted). Measured: one value added to the enum reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the token to COLOR_VARIANTS' canonical row, in the spec's order",
      },
    ],
  },
  {
    kind: "changes WidgetColorVariantSchema's VALUE SET as the dataset widget's accent tables hold it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'color-variant-accent-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-dashboard/src/__tests__/DatasetWidget.colorVariant.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the dataset widget's accent class tables equal to the widget color variant enum's options, sorted, and renders every token distinguishably, so a token added to, removed from or renamed in the enum reds it until the widget has an accent for it. Measured: one value added to the enum reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the token's accent classes to the widget's tables",
      },
    ],
  },
  {
    kind: "changes the KEY SET of FieldOperatorsSchema (the filter `$` operators) as the filter condition builder's operator census holds it (a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'filter-operator-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/fields/src/widgets/__tests__/FilterConditionField.operators.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it requires every `$` operator the field operator schema declares to be emitted by some builder operator, or to be named unreachable, and every emitted one to be declared, so an operator added to the schema reds it until the builder can author it. Measured: one key added to the schema reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by teaching a builder operator to emit it, or naming it in KNOWN_UNREACHABLE with the reason",
      },
    ],
  },
  {
    kind: "changes PageComponentType's VALUE SET as the page designer's block palette holds it (a value added, removed or renamed), the KEY SET of one record:details section entry (RecordDetailsProps.sections[], a key added, removed or renamed) as the block inspector's section editor holds it, or the quick-actions bar's location VALUE SET (ACTION_LOCATIONS less RecordQuickActionsLocationSchema's exclude list) as its location field holds it, read from the DIFF against the merge base",
    matches: 'page-block-type-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/previews/__tests__/block-config.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it requires every spec page block type to be offered in BLOCK_TYPE_META or excluded in PALETTE_EXCLUSIONS, so a block type added to the enum reds it until the palette decides it; and it requires an item editor in the record:details inspector for every key one sections[] entry declares, bar its deferred nine, so a key added to the section entry reds it until the inspector authors it; and it holds the record:quick_actions location field's options equal to RecordQuickActionsLocationSchema's options, so a location added to ACTION_LOCATIONS (or dropped from the exclude list) reds it until the field offers it. Measured: one value added to the enum reds it, one key added to the section entry does, and one value added to ACTION_LOCATIONS does. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by offering the type in BLOCK_TYPE_META (it needs a renderer) or excluding it in PALETTE_EXCLUSIONS with the reason; for a section key, by adding its item editor (or deferring it in the test with the reason); for a location, by offering it in the bar's location field",
      },
    ],
  },
  {
    kind: "changes PageTypeSchema's VALUE SET as the page kind node-type channel holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'page-kind-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/components/src/__tests__/page-kind-node-type-channel-9642.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it requires every page kind the enum lists to be served by PageRenderer or short-circuited by PageView's interface-mode branch, exactly once, so a kind added to the enum reds it until the component registry answers it. Measured: one value added to the enum reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by registering the kind with PageRenderer, or routing it through PageView's interface-mode branch",
      },
    ],
  },
  {
    kind: "changes AggregationFunction's VALUE SET as the metric widget's unit table holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'aggregation-function-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-dashboard/src/__tests__/ObjectMetricWidget.countNotCurrency-10356.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the metric widget's CARRIES_FIELD_UNIT keys equal to the query aggregation function enum's options, both sorted, so a function added to, removed from or renamed in the enum reds it until the widget says whether its result carries the field's unit. Measured: one value added to the enum reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the function's row to CARRIES_FIELD_UNIT",
      },
    ],
  },
  {
    kind: "changes the KEY SET of GanttConfigSchema (the list view's `gantt` block) as the list view's block-reader pin holds it (a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'list-gantt-block-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-list/src/__tests__/ListView.readersRetired-6152.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it drives every key the spec declares on the list view's gantt block through the list view and requires each to reach the generated gantt node, so a key added to the block reds it until the list view's typed-total table carries it. Measured: one key added to the schema reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by carrying the key in the list view's gantt table",
      },
    ],
  },
  {
    kind: "changes the KEY SET of GanttConfigSchema or TimelineConfigSchema (the list view's `gantt` and `timeline` blocks) as the object view harness holds them (a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'view-gantt-timeline-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-view/src/__tests__/ObjectView.harness.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it drives every key the spec declares on the gantt and timeline blocks through the object view and requires each to reach the rendered node, so a key added to either block reds it until the object view carries it. Measured: one key added to each schema reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by carrying the key in the object view's gantt or timeline mapping",
      },
    ],
  },
  {
    kind: "changes the KEY SET of ObjectTreePropsSchema as the object tree's spec reading holds it (a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'object-tree-props-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/plugin-tree/src/ObjectTree.schemaTyped-8655.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the `object-tree` entry's keys in ComponentPropsMap equal to a literal list, sorted, so a key added to, removed from or renamed in the schema reds it until the tree's verdicts are re-read against the new key. Measured: one key added to the schema reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by re-reading the tree's verdicts for the key and moving the pinned list",
      },
    ],
  },
  {
    kind: "changes the KEY SET of ChartAxisSchema as the types chart axis config sample holds it (a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'chart-axis-config-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/types/src/__tests__/chart-axis-config-7690.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the keys of its FULL_AXIS sample equal to the chart axis schema's keys, sorted, so a key added to, removed from or renamed in the schema reds it until the sample (and the mirror it exercises) carries it. Measured: one key added to the schema reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the key to FULL_AXIS with a value the mirror accepts",
      },
    ],
  },
  {
    kind: "changes the KEY SET of ChartAxisSchema as the types object chart axis config sample holds it (a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'object-chart-axis-config-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/types/src/__tests__/object-chart-axis-config-10518.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the keys of its FULL_AXIS sample equal to the chart axis schema's keys, sorted, so a key added to, removed from or renamed in the schema reds it until the object chart sample carries it. Measured: one key added to the schema reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the key to FULL_AXIS with a value the object chart mirror accepts",
      },
    ],
  },
  {
    kind: "changes ChartAggregateFunctionSchema's VALUE SET as the types object chart aggregate list holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'chart-aggregate-legacy-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/types/src/__tests__/object-chart-legacy-axis-keys-retired-10608.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the object chart's aggregate function list equal to the options of the chart aggregate's `function`, which is the chart aggregate function enum, so a function added to, removed from or renamed in the enum reds it until the list moves with it. Measured: one value added to the enum reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by moving the object chart's aggregate function list",
      },
    ],
  },
  {
    kind: "changes the KEY SET of the list view protocol as the types unmirrored-keys census holds it (ListViewShapeSchema's own keys, or ObjectListViewSchema's chain over it: a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'list-view-protocol-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/types/src/__tests__/object-view-unmirrored-keys-7779.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it requires every live key of the object list view schema (the list view shape less and plus its user filters) to be declared by the ui list view mirror, so a key added to the shape reds it until the mirror declares, derives or buckets it. Measured: one key added to the shape, and one to the object list view's extension, each reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by declaring the key on the ui list view mirror, or bucketing it with its reason",
      },
    ],
  },
  {
    kind: "changes the KEY SET of RecordApprovalsProps (ComponentPropsMap's `record:approvals` row) as the types record panel arms pin holds it (a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'record-approvals-row-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/types/src/__tests__/record-panels-arms-12363.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the row's keys equal to the empty list and the ui arm's bag equal to the row, so a key added to the row reds it until the arm's bag declares it and the pin's empty list moves. Measured: one key added to the schema reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by declaring the key on the arm's bag and moving the pinned row",
      },
    ],
  },
  {
    kind: "changes the KEY SET of SelectOptionSchema as the types select option convergence pin holds it (a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'select-option-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/types/src/__tests__/select-option-tier1-convergence-7014.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the select option mirror's listed keys equal to the keys the spec's select option declares, so a key added to, removed from or renamed in the schema reds it until the mirror lists it. Measured: one key added to the schema reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by listing the key on the select option mirror",
      },
    ],
  },
  {
    kind: "changes the KEY SET of UserFilterFieldSchema as the types spec-symbol parity probe path holds it (a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'user-filter-field-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/types/src/__tests__/spec-symbol-parity.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the user filter field mirror's keys (which follow the spec's user filter field) equal to a literal list, sorted, so a key added to, removed from or renamed in the schema reds it until the probe path's list moves with it. Measured: one key added to the schema reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by moving the pinned list, after checking the probes below it still reach the field",
      },
    ],
  },
  {
    kind: "changes the KEY SET of TreeConfigSchema as the types tree view config readers pin holds it (a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'tree-config-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/types/src/__tests__/tree-view-config-readers-8253.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds the tree view's reader list equal to the tree config schema's keys, both ways, so a key added to, removed from or renamed in the schema reds it until the tree view reads it. Measured: one key added to the schema reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the key's reader to the tree view's list",
      },
    ],
  },
  {
    kind: "changes the VALUE SET of one of the three marketplace taxonomy enums (business function, industry, solution type) as the i18n taxonomy label tables hold them (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'marketplace-taxonomy-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/i18n/src/__tests__/marketplace-taxonomy-labels-31011.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds each locale's label group keys equal to its taxonomy enum's options, so a value added to, removed from or renamed in an enum reds it until every locale labels it. Measured: one value added to each enum reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by adding the value's label to every locale's group",
      },
    ],
  },
  {
    kind: "changes ExplainOperationSchema's VALUE SET as the dogfood explain write-door parity table holds it (a verb added, removed or renamed in the explain operation enum, read from the DIFF against the merge base)",
    matches: 'explain-door-parity-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/dogfood exec vitest run test/explain-write-door-parity.dogfood.test.ts',
        ciJob: 'Dogfood Regression Gate',
        ciRunner: 'node scripts/run-with-stall-guard.mjs',
        ciSubset: 'packages/qa/dogfood/test/explain-write-door-parity.dogfood.test.ts',
        why: "it holds the explain operation enum's options equal to the keys of its DOORS table, both sorted, and pins explain's verdict beside each door's, so a verb added to, removed from or renamed in the enum reds it until the table classifies the verb. Read, not run: the assertion is the same as plugin-security's read-absent door table, which one value added reds. It is a dogfood test, so no check family and no package test task covers it: CI runs it only inside the Dogfood Regression Gate shards, which run in the merge queue and on main, never on the PR, so its first red is a queue ejection. The dogfood suite boots the showcase app against the BUILT packages: build the closure first, pnpm --filter '@objectstack/dogfood^...' build , then run the one file, no bare `--`. Repair by adding the verb's row to DOORS, with the verdict it pins",
      },
    ],
  },
  {
    kind: "changes ExplainOperationSchema's VALUE SET as the dogfood controlled-by-parent explain table holds it (a verb added, removed or renamed in the explain operation enum, read from the DIFF against the merge base)",
    matches: 'explain-master-write-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/dogfood exec vitest run test/cbp-explain-master-write.dogfood.test.ts',
        ciJob: 'Dogfood Regression Gate',
        ciRunner: 'node scripts/run-with-stall-guard.mjs',
        ciSubset: 'packages/qa/dogfood/test/cbp-explain-master-write.dogfood.test.ts',
        why: "it holds the explain operation enum's options equal to the keys of its DOORS table, both sorted, so a verb added to, removed from or renamed in the enum reds it until the table classifies the verb against the master-detail write door. Read, not run: the assertion is the same as plugin-security's read-absent door table, which one value added reds. It is a dogfood test, so no check family and no package test task covers it: CI runs it only inside the Dogfood Regression Gate shards, which run in the merge queue and on main, never on the PR, so its first red is a queue ejection. The dogfood suite boots the showcase app against the BUILT packages: build the closure first, pnpm --filter '@objectstack/dogfood^...' build , then run the one file, no bare `--`. Repair by adding the verb's row to DOORS, with the verdict it pins",
      },
    ],
  },
  {
    kind: "changes the KEY SET of a spec schema the ui zod mirror parity pairs with a mirror that restates its keys (the form-view field entry's base shape and its extension, the props schemas of the flat object-* mirrors, the list view entry, the empty and approvals props) or ComponentPropsMap's block list, as its spec-only direction holds them (a key added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'zod-mirror-spec-only-key-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/types/src/__tests__/zod-mirror-parity.test.ts',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it pairs every objectui zod mirror with the spec schema of the same name and with the ComponentPropsMap row its `type` literal names, and requires every key the spec side declares to be declared or refused by the mirror or recorded in SPEC_ONLY_KEY_ROWS, and every row to name a key that is still spec-only, so a key added to a paired schema whose mirror restates its keys reds it, a recorded key removed from the form-view field entry reds it, and a block added to the map for a type a mirror already owns pairs a new mirror and reds it. Measured: one key added to each of the 48 spec schemas the pairs name reds it for exactly the ones rowed here (the mirrors that read their row by reference follow a new key and stay green), and one block added to the map for a mirror-owned type reds it. ⚠ A NEW pair formed by a spec export renamed to a mirror's name is not a key set and derives nothing. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by declaring the key on the mirror by reference, refusing it by name, or adding its SPEC_ONLY_KEY_ROWS row with the reason (and deleting the row of a key the spec dropped)",
      },
    ],
  },
  {
    kind: "changes InvitationStatus's VALUE SET as the client SDK's invitation vocabulary pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'invitation-status-client-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/client exec vitest run src/invitation-status-vocabulary.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/client/src/invitation-status-vocabulary.test.ts',
        why: "it holds the spec's invitation status options equal to the five values it spells, in order, so a status added, removed or renamed reds it until the SDK's typed methods and the pin agree. Measured: one value added to the enum reds it. It is a client test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/client^...' build . Repair by moving the pinned list with the enum (and the SDK methods typed from it)",
      },
    ],
  },
  {
    kind: "changes InvitationStatus's VALUE SET as the invitation screens' copy pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'invitation-status-screens-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/platform-objects exec vitest run src/identity/invitation-screens-copy.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/platform-objects/src/identity/invitation-screens-copy.test.ts',
        why: "it holds the invitation object's status select options equal to the spec enum's options, in order, each labelled, so a status added reds it until the object offers and labels it. Measured: one value added to the enum (with its label, which the object's typed label table requires) reds it. It is a platform-objects test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/platform-objects^...' build . Repair by giving the status its label and colour in the invitation object",
      },
    ],
  },
  {
    kind: "changes the VALUE SET of DataEventType or BulkDataEventType as the client realtime delivery pin holds them (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'data-event-type-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/client exec vitest run src/realtime-api-data-event-types.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/client/src/realtime-api-data-event-types.test.ts',
        why: "it delivers one event of every type each enum declares and requires the subscriber to see exactly the enum's options, so a type added to either enum reds it until the realtime client routes it. Measured: one value added to each enum reds it, one case each. It is a client test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/client^...' build . Repair by routing the type in the realtime client's subscribeData or subscribeBulkData",
      },
    ],
  },
  {
    kind: "changes DateGranularity's VALUE SET (TimeUpdateInterval reuses its options) as the memory driver's time granularity pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'date-granularity-memory-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/driver-memory exec vitest run src/memory-analytics-time-granularity.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/drivers/driver-memory/src/memory-analytics-time-granularity.test.ts',
        why: "it holds TimeUpdateInterval's options, which are DateGranularity's, equal to the driver's BUCKET_GRANULARITIES, so a granularity added reds it until the memory driver buckets it. Measured: one value added to DateGranularity reds it. ⚠ TimeUpdateInterval respelled to a list of its own moves no row (its declaration reads another enum's options, no literal). It is a driver-memory test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config aliases the spec package to source, but the rest of its closure is read BUILT and a stale dist answers for your edit: build the closure first, pnpm --filter '@objectstack/driver-memory^...' build . Repair by bucketing the granularity in the memory driver",
      },
    ],
  },
  {
    kind: "changes DateGranularity's VALUE SET (TimeUpdateInterval reuses its options) as the analytics bucket enumeration holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'date-granularity-echo-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/service-analytics exec vitest run src/__tests__/objectql-echo-bucket-enumeration.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/services/service-analytics/src/__tests__/objectql-echo-bucket-enumeration.test.ts',
        why: "it enumerates every granularity TimeUpdateInterval declares (DateGranularity's options) against the echo bucket shapes, so a granularity added reds its cases until the analytics service buckets it. Measured: one value added to DateGranularity reds it. It is a service-analytics test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/service-analytics^...' build . Repair by bucketing the granularity in the analytics service's echo path",
      },
    ],
  },
  {
    kind: "changes HookBodyCapability's VALUE SET as lint's action-body capability token pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'hook-capability-token-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/lint exec vitest run src/validate-action-body-capabilities.hook-and-tokens-37815.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/lint/src/validate-action-body-capabilities.hook-and-tokens-37815.test.ts',
        why: "it holds the capability enum's options equal to the gate tokens the action-body runner holds, both sorted, so a capability added reds it until the runner gates it. Measured: one value added to the enum reds it. It is a lint test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/lint^...' build . Repair by gating the capability in the runner",
      },
    ],
  },
  {
    kind: "changes AggregationMetricType's live VALUE SET (the first argument of its enumWithRetiredValues call) as lint's dataset measure aggregate pin holds it (a value added, removed, renamed or retired, read from the DIFF against the merge base)",
    matches: 'metric-type-lint-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/lint exec vitest run src/validate-dataset-measure-aggregates.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/lint/src/validate-dataset-measure-aggregates.test.ts',
        why: "it sweeps every metric type the enum declares, against every field type, through the cube doors' rules and the dataset measure aggregate check, so a metric type added reds it until lint's AGGREGATES table and the doors agree on it. Measured: one value added to the enum reds it. It is a lint test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/lint^...' build . Repair by classifying the metric type in lint's AGGREGATES table",
      },
    ],
  },
  {
    kind: "changes AggregationMetricType's live VALUE SET (the first argument of its enumWithRetiredValues call) as the analytics metric type coverage pin holds it (a value added, removed, renamed or retired, read from the DIFF against the merge base)",
    matches: 'metric-type-coverage-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/service-analytics exec vitest run src/metric-type-coverage.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/services/service-analytics/src/metric-type-coverage.test.ts',
        why: "it holds the SQL aggregate table's keys equal to the enum's options, both sorted, and compiles every option, so a metric type added reds it until the analytics service has its SQL. Measured: one value added to the enum reds it. It is a service-analytics test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/service-analytics^...' build . Repair by adding the metric type's SQL to the aggregate table",
      },
    ],
  },
  {
    kind: "changes ShareRecipientType's VALUE SET as lint's org-axis red-line partition holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'share-recipient-partition-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/lint exec vitest run src/validate-org-axis-red-lines.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/lint/src/validate-org-axis-red-lines.test.ts',
        why: "it requires the org-axis check's BU-tree and flat recipient lists to partition the enum's options exactly, so a recipient type added reds it until the check accounts for it. Measured: one value added to the enum reds it. It is a lint test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/lint^...' build . Repair by placing the recipient type in BU_TREE_RECIPIENTS or FLAT_RECIPIENTS",
      },
    ],
  },
  {
    kind: "changes ShareRecipientType's VALUE SET as plugin-sharing's field recipient pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'share-recipient-field-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/plugin-sharing exec vitest run src/field-recipient.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/plugins/plugin-sharing/src/field-recipient.test.ts',
        why: "it requires the share rule object's recipient select to store every member of the enum, so a recipient type added reds it until the select offers it. Measured: one value added to the enum reds it. It is a plugin-sharing test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/plugin-sharing^...' build . Repair by adding the member to the recipient select's options",
      },
    ],
  },
  {
    kind: "changes MetadataLockSchema's VALUE SET as the metadata-protocol lock resolution pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'metadata-lock-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/metadata-protocol exec vitest run src/protocol.lock-one-resolution.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/metadata-protocol/src/protocol.lock-one-resolution.test.ts',
        why: "it holds the lock enum's options equal to the four values it spells and walks every lock against every request scope, so a lock added reds it until the one resolution decides it. Measured: one value added to the enum reds it. It is a metadata-protocol test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/metadata-protocol^...' build . Repair by deciding the lock in the protocol's one lock resolution, and moving the pinned list",
      },
    ],
  },
  {
    kind: "changes MetadataTypeSchema's VALUE SET as objectql's package-scoped exact qualifier pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'metadata-type-package-read-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/objectql exec vitest run src/package-scoped-exact-qualifier.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/objectql/src/package-scoped-exact-qualifier.test.ts',
        why: "it splits every metadata type the enum declares outside the package-scoped read list into the classifications its cases name and requires each to land in one, so a metadata type added reds it until the qualifier's lists decide it. Measured: one value added to the enum reds it. It is a objectql test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/objectql^...' build . Repair by adding the type to the package-scoped read list or to the classification the test names",
      },
    ],
  },
  {
    kind: "changes SpecifierScopeSchema's VALUE SET as the settings object's organization-unique pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'specifier-scope-unique-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/platform-objects exec vitest run src/system/sys-setting.organization-unique.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/platform-objects/src/system/sys-setting.organization-unique.test.ts',
        why: "it holds the cascade layers the enum declares equal to the three it spells, and the settings object's scope options equal to them less the global rung, in order, so a layer added reds it until the object and the pin move with it. Measured: one value added to the enum reds it. It is a platform-objects test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/platform-objects^...' build . Repair by storing the layer in the settings object's scope options, and moving the pinned list",
      },
    ],
  },
  {
    kind: "changes SpecifierScopeSchema's VALUE SET as the settings object's scope options pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'specifier-scope-options-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/platform-objects exec vitest run src/system/sys-setting.scope-options.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/platform-objects/src/system/sys-setting.scope-options.test.ts',
        why: "it holds the settings object's scope options equal to the enum's options less the global rung, so a scope added reds it until the object offers it. Measured: one value added to the enum reds it. It is a platform-objects test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/platform-objects^...' build . Repair by offering the scope in the settings object's scope field",
      },
    ],
  },
  {
    kind: "changes ExecutionStatus's VALUE SET as plugin-approvals' dead-run sweep pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'execution-status-liveness-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/plugin-approvals exec vitest run src/run-status-liveness.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/plugins/plugin-approvals/src/run-status-liveness.test.ts',
        why: "it holds RUN_STATUS_LIVENESS's keys equal to the enum's options, both sorted, so a status added reds it until the sweep classifies it. Measured: one value added to the enum reds it. It is a plugin-approvals test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/plugin-approvals^...' build . Repair by classifying the status in RUN_STATUS_LIVENESS",
      },
    ],
  },
  {
    kind: "changes EmailProviderSchema's VALUE SET as plugin-email's provider parity holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'email-provider-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/plugin-email exec vitest run src/transports/spec-provider-parity.contract.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/plugins/plugin-email/src/transports/spec-provider-parity.contract.test.ts',
        why: "it holds the spec provider enum equal to EMAIL_TRANSPORT_PROVIDERS as sets and builds a transport for every provider, so a provider added reds it until plugin-email ships its transport. Measured: one value added to the enum reds it. It is a plugin-email test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/plugin-email^...' build . Repair by adding the provider's transport to EMAIL_TRANSPORT_PROVIDERS",
      },
    ],
  },
  {
    kind: "changes ValueDomainSchema's VALUE SET as service-settings' value domain pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'value-domain-settings-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/service-settings exec vitest run src/value-domains.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/services/service-settings/src/value-domains.test.ts',
        why: "it requires every member of the value domain vocabulary to be enforceable by the settings service and to carry a garbage probe in its table, so a domain added reds it until the service judges it. Measured: one value added to the enum (with the label, field-name and membership entries the spec's own typed tables require) reds it. It is a service-settings test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config aliases the spec package to source, but the rest of its closure is read BUILT and a stale dist answers for your edit: build the closure first, pnpm --filter '@objectstack/service-settings^...' build . Repair by teaching the settings service the domain",
      },
    ],
  },
  {
    kind: "changes UploadScopeSchema's VALUE SET as service-storage's upload scope vocabulary pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'upload-scope-value-set',
    gates: [
      {
        name: 'pnpm --filter @objectstack/service-storage exec vitest run src/upload-scope-vocabulary.test.ts',
        ciJob: 'Test Core',
        ciRunner: 'set -- pnpm turbo run test',
        ciSubset: 'packages/services/service-storage/src/upload-scope-vocabulary.test.ts',
        why: "it holds the file object's scope options and UPLOAD_SCOPES equal to the enum's options, in order, so a scope added reds it until the storage service and its file object carry it. Measured: one value added to the enum (with the label the file object's typed table requires) reds it. It is a service-storage test, so no check family and no spec package test covers it: CI runs it only inside the Test Core shards' package test task. Its vitest config does NOT alias the spec package to source, so the test reads the BUILT spec dist and a stale dist answers green for your edit: build the closure first, pnpm --filter '@objectstack/service-storage^...' build . Repair by adding the scope to UPLOAD_SCOPES and the file object's labelled options",
      },
    ],
  },
  {
    kind: "changes PluginRuntimeSchema's VALUE SET as the marketplace plugin runtime tier pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'plugin-runtime-tier-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/console/marketplace/__tests__/plugin-runtime-tier-3846.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it holds RUNTIME_FALLBACK's keys equal to the enum's options, both sorted, and requires a label for each, so a tier added reds it until the console labels it. Measured: one value added to the enum reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by giving the tier its label in RUNTIME_FALLBACK",
      },
    ],
  },
  {
    kind: "changes ValueDomainSchema's VALUE SET as the field inspector's value domain pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'value-domain-inspector-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/metadata-admin/inspectors/ObjectFieldInspector.valueDomain-7597.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it walks every member of the value domain vocabulary through the field inspector's value domain control, so a domain added reds it until the inspector labels and offers it. Measured: one value added to the enum (with the entries the spec's own typed tables require) reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by offering the domain in the field inspector's value domain control",
      },
    ],
  },
  {
    kind: "changes ActionType's live VALUE SET (ACTION_TYPE_VALUES, the list its enumWithRetiredValues call reads) as the studio actions panel's preset pin holds it (a value added, removed or renamed, read from the DIFF against the merge base)",
    matches: 'action-type-presets-value-set',
    gates: [
      {
        name: 'pnpm --dir ui exec vitest run packages/app-shell/src/views/studio-design/ObjectActionsPanel.presets-11861.test.tsx',
        ciJob: 'Test UI',
        ciRunner: 'pnpm --dir ui exec vitest run',
        why: "it runs one case per action type the enum declares and requires the preset module to hold an input exactly when the spec refuses the type without a target, so a type added reds it until the preset tables decide it. Measured: one value added to the list reds it. It is a ui test, so no package suite outside ui and no check family covers it: CI runs it only inside the Test UI shards. ui's vitest config aliases only the sdui-parser to source, so the test reads @objectstack/spec from its BUILT dist and a stale one answers for your edit: build the seven @objectstack packages the job builds first, exactly as it does: pnpm exec turbo run build --filter=@objectstack/spec... --filter=@objectstack/client... --filter=@objectstack/core... --filter=@objectstack/formula... --filter=@objectstack/lint... --filter=@objectstack/sdui-parser... --filter=@objectstack/types... . One positional file, no bare `--`, from the repo root. Repair by giving the type its row in the preset module's tables",
      },
    ],
  },
  {
    kind: 'changes the generated-artifact merge routing (a `merge=os-regen` line added, removed or edited in .gitattributes, read from the DIFF against the merge base) or edits scripts/pm/os-regen-merge.sh itself, or edits the driver table scripts/regen-artifacts.mjs that its self-test imports',
    matches: 'os-regen-merge-input',
    gates: [
      {
        name: 'bash scripts/pm/os-regen-merge.sh --self-test',
        ciJob: 'Lint · repo & tooling gates',
        ciRunner: 'bash scripts/pm/os-regen-merge.sh',
        why: "its self-test holds the script's OS_REGEN_CLASSES table equal to the `merge=os-regen` lines in .gitattributes (each routed pattern classed for step 2's merge-side selection), and pins the script's own behaviour on synthetic fixture repos, so a routing line added, removed or respelled without its table row, or an edit to the script, reds it. It also IMPORTS the driver table scripts/regen-artifacts.mjs and holds its `mixed:` rows equal to OS_REGEN_CLASSES both ways, with one NOT_DRIVER_MANAGED row and its generator present, so any edit to that table derives it too. No check family names it: lint.yml runs it as a bare `bash … --self-test` step in the repo & tooling job, and the family discovery reads only node scripts, so a card that added one routing line learned of it a CI round later, after a fully green local ledger. It needs no build, only git and a temp dir, and runs in seconds. Repair by adding the pattern's row to OS_REGEN_CLASSES (or removing it) in the same edit, and by keeping scripts/regen-artifacts.mjs's `mixed:` rows equal to those classes",
      },
    ],
  },
];

/**
 * The roots whose change the `ui/scripts/__tests__` suite can see, in CI's own `paths:` language — the engine
 * matches them with `triggerListCovers`, the reader of every workflow trigger. They are the WHOLE ui tree and the
 * objectui skill bundle the suite reads through `ui/scripts/skill-bundle-root.mjs`, because the suite reads the
 * whole ui tree: `check-ui-root-lookups` scans every source under `ui/scripts`, `ui/packages` and `ui/apps` (a
 * package's own `scripts/` directory included), and the rest of the suite reads every other top-level ui
 * directory (`docs`, `e2e`, `examples`, `eslint-rules`, `patches`) and the ui root's manifests and configs
 * (`package.json`, `vitest.config.mts`, the tsconfigs, `eslint.config.js`, `.changeset`). A narrower list was
 * measured missing a new `ui/packages/<pkg>/scripts/*.mjs`, which reds `check-ui-root-lookups.test.ts`.
 * ⛔ Never narrow it back to the sub-trees a reader names today: the next reader of a ui path is one more
 * silent miss, and the cost of the width is one suite run on a card that touches ui at all. The bare `ui`
 * directory is listed beside its subtree because a dispatch surface is often given as that directory, and the
 * trigger language reads a directory only through a pattern's literal prefix.
 */
export const UI_SCRIPTS_SUITE_ROOTS = Object.freeze([
  'ui',
  'ui/**',
  'skills/objectui/**',
]);

/**
 * The roots whose change the cli `migrate-meta-engine-guidance` test can see, in CI's own `paths:` language
 * (matched by `triggerListCovers`, as `UI_SCRIPTS_SUITE_ROOTS` is). The test reads every semantic entry of
 * the generated migration registry, and that registry is generated from the files under `entries/` (the
 * `GENERATED_MODULE_SOURCES` row below names the same directory), so a change there is what moves it. The
 * bare directory is listed beside its subtree because a dispatch surface is often given as that directory.
 *
 * ONE named test, not every cli test that imports the published migrations subpath. That import is a
 * reliable SYNTACTIC signal (ten cli test files carry it on this tree) but not a reading of the entries'
 * prose: the others import the chain to drive one conversion, a range or a write, and pin behaviour the
 * spec package's own tests already reach, while one of them is nightly-tier and never runs in the queue.
 * The guidance test is the one that holds every entry's printed text, which is what an entry edit moves,
 * and the one measured missing on a green local ledger. A second consumer earns its own row on its own
 * measured miss.
 */
export const SPEC_MIGRATION_ENTRY_ROOTS = Object.freeze([
  'packages/spec/src/migrations/entries',
  'packages/spec/src/migrations/entries/**',
]);

/**
 * The roots whose change the spec package's export-origins pin can see, in CI's own `paths:` language (matched by
 * `triggerListCovers`, as `SPEC_MIGRATION_ENTRY_ROOTS` is). The pin reads three things: the exports map of the spec
 * manifest (its entry-coverage case holds a hand-written entry table equal to the TypeScript entries the map
 * publishes), the committed export-origins artifact, and the entry modules under `src` (its runtime-parity case
 * imports each one and holds its runtime export names to the artifact's). So the manifest, the artifact tree and the
 * whole source tree are its population; a narrower source glob is a second list of what an entry module re-exports,
 * and the run is about seven seconds. The bare package directory is reached through these patterns' literal prefix.
 *
 * ONE named test, not the package's whole scripts suite: measured at 389b4f9c on a shared 4-vCPU container, the
 * suite under `packages/spec/scripts` is 82 files and 630 s with two workers, past a dev container's foreground
 * cap, so a row naming it would be recorded NOT MEASURED and left to CI, which is the miss it exists to close. The
 * export-origins pin is the test measured missing on a green local ledger. A second scripts test earns its own row on
 * its own measured miss.
 */
export const SPEC_EXPORT_ORIGINS_PIN_ROOTS = Object.freeze([
  'packages/spec/package.json',
  'packages/spec/src/**',
  'packages/spec/export-origins/**',
]);

/**
 * Where each served metadata type's top-level keys are declared, as DATA, for the key-set rows (`SERVED_KEY_SET_PINS`
 * names them): the engine's `changesServedKeySet` reads each declaration's members at the merge base and in the
 * working tree, and a row fires when they differ for a type its pin holds. A row with a `type` is that type's own
 * declaration; a row with a `spread` is a member object the declarations spread, and which types spread it is read
 * from their own members, live, so it is never a second list to keep. Most types are the second argument of the
 * `strictObject` call their lazy body makes (the first is the strictness options); `object` is `ObjectSchemaBase`,
 * the strict object `ObjectSchema` assigns its methods onto; `action` is the body of the `actionObject` factory the
 * schema refines. A spread reads as one member (`...` and its name, or its source text when the operand is not a bare
 * name: a cast, a conditional, an inline literal), so a new spread in a shape is a change, and the spread object's own
 * members are judged on its own row. The self-test holds every spread ANY row here declares (a type's, a nested
 * schema's, or one member object spread inside another) to a row of its own, and the engine follows a spread through
 * a spread row it reaches. ⚠ Where that holds: the dispatch-gates self-test runs on a PR only when the PR changes a
 * path in its lint.yml read set, which the declaring spec files are not, so a PR that only adds an unwatched spread
 * to a shape is green on its own checks (the row it edits still derives its pin for that diff, the spread being a
 * new member); the census first reds on main's push run, or the scheduled run, after it lands, and that red is the
 * lane's to fix. A member object nobody watches cannot STAY in a shape quietly; it can land once.
 *
 * A row with a `schema` is a NESTED key set some test outside the spec package holds whole: a schema declared inside
 * a served type's shape, or the member record of the `view` union (whose arm count two tests pin). A named nested
 * schema is read like a type, its own `strictObject` (or `z.object`) literal. A schema declared INLINE (no binding of
 * its own) is read through `within`: the enclosing declaration, then one step per level naming the member and the
 * call inside that member's value whose literal is the key set. The `lookupAutofill` pair is that case: it has no
 * name, it is the `strictObject` inside FieldSchema's `lookupAutofill` member, so its row is FieldSchema's
 * declaration plus that one step, and a key added to the pair moves the pair's row and not FieldSchema's (whose
 * members are unchanged), while a key added to FieldSchema moves FieldSchema's and not the pair's. The datasource
 * `pool` block is the same shape and is read the same way, so the inline case is one mechanism, not a row-specific
 * reader. The `view` arm count is read from VIEW_METADATA_MEMBERS, the record the union maps VIEW_METADATA_BRANCHES
 * over: its `satisfies` clause over the branch type refuses a missing and an excess key, so in a tree that type-checks
 * the record's keys ARE the arms (the self-test holds the two lists equal on the live tree). A schema nested one level
 * further than any row reads is outside this table, and a change there derives
 * nothing: the rows are the measured population (`SERVED_KEY_SET_PINS` says how it was found), never every schema.
 *
 * The same rows read schemas no metadata type nests (a publish manifest, a service config, a request body, the
 * engine's option bags) and the VALUE sets of enums. Nothing new addresses them: a `call` of `extend` or `omit` names
 * one literal of a chained declaration (the template manifest is the create-package request less an omit list plus an
 * extension, so it is three rows: the request's own literal, the `.omit()` literal, whose KEYS are the keys dropped,
 * and the `.extend()` literal), and a `call` of `z.enum` reads its array literal's elements (`arrayLiteralElements`),
 * so a value added, removed or renamed moves the row exactly as a key does. The same reader takes a union's arm list:
 * the navigation item union's row names `z.discriminatedUnion` and its second argument, so each arm (a schema name, or
 * an arm's whole chained text) is one element, and an arm added, removed or respelled moves the row; a reorder does
 * not (the set is sorted), and an edit inside a chained arm's own text does (wide, never quiet). A base the declaration
 * names but does not spread (`Base.extend({ … })`) is its own row, held by the same pin, never followed. ⚠ A reorder
 * of the union's arms derives nothing, and it is a miss, not a quiet green: the doc arm's test holds the discriminators
 * in ORDER (an ordered equality with its triaged list), so a reorder reds it. `declaredKeySet` sorts every row, so no
 * row here can read an order (the pool row and the translation groups have the same property). A call names one
 * literal, and the CHAIN that literal sits in is read beside it (`declaredChainLinks`): every link before or after
 * the row's call that is not key-neutral (a describe, a refine, the unknown-key policy and optionality are), each by
 * its name and its literal's members, so a link added to the chain (an `.omit()` appended after a `z.object(…)`, a
 * second `.omit()` or a `.pick()` in the manifest chain) moves the row, and a key added to a link no row reads does
 * too. A literal an arrow function returns is read the same way: the translation groups' row names the arrow as its
 * `call` (`=> ` followed by the literal's parenthesis), and an arrow re-spaced so that text no longer matches reads
 * null, wide, never quiet: every `call` row's search stops at the end of its own declaration, so it cannot land on a
 * later declaration's call of the same spelling (the live file has a second `=> (` arrow after this one).
 *
 * Fourteen types, the thirteen `CARD_PROPERTY_COUNTS` counts in the metadata-protocol test plus `action`, whose count
 * the same file pins in a case of its own; the self-test holds each type's expanded key count equal to the number its
 * pin spells, so a type that joins the pin without a row here reds it. Field's history, measured at a73edb3c: over the
 * month to that commit, 48 first-parent commits on main touched `field.zod.ts` and 9 changed the key set (each moved the
 * driver-sql table, which pins the set both ways); replayed over all 48, the reader fires on exactly those 9. A path
 * match would have named the suites 48 times for those 9. All fourteen, measured at 02ed8408: 69 first-parent commits
 * on main since 2026-11-16 touched a declaring file here (68 replayed; the oldest one's parent lies past the clone's
 * depth), and the reader fired the served pin on exactly the 12 that moved a count the metadata-protocol test spells
 * (skill, field five times, object twice, action twice, flow, hook), on no other; a path match would have named that
 * test 68 times for those 12.
 */
export const SERVED_KEY_SET_DECLARATIONS = Object.freeze([
  Object.freeze({ type: 'action', path: 'packages/spec/src/ui/action.zod.ts', declares: 'actionObject', call: 'strictObject', argument: 1 }),
  Object.freeze({ type: 'agent', path: 'packages/spec/src/ai/agent.zod.ts', declares: 'AgentSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ type: 'app', path: 'packages/spec/src/ui/app.zod.ts', declares: 'AppSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ type: 'dashboard', path: 'packages/spec/src/ui/dashboard.zod.ts', declares: 'DashboardSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ type: 'dataset', path: 'packages/spec/src/ui/dataset.zod.ts', declares: 'DatasetSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ type: 'field', path: 'packages/spec/src/data/field.zod.ts', declares: 'FieldSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ type: 'flow', path: 'packages/spec/src/automation/flow.zod.ts', declares: 'FlowSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ type: 'hook', path: 'packages/spec/src/data/hook.zod.ts', declares: 'HookSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ type: 'object', path: 'packages/spec/src/data/object.zod.ts', declares: 'ObjectSchemaBase', call: 'strictObject', argument: 1 }),
  Object.freeze({ type: 'page', path: 'packages/spec/src/ui/page.zod.ts', declares: 'PageSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ type: 'position', path: 'packages/spec/src/identity/position.zod.ts', declares: 'PositionSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ type: 'report', path: 'packages/spec/src/ui/report.zod.ts', declares: 'ReportSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ type: 'skill', path: 'packages/spec/src/ai/skill.zod.ts', declares: 'SkillSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ type: 'tool', path: 'packages/spec/src/ai/tool.zod.ts', declares: 'ToolSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ spread: 'MetadataProtectionFields', path: 'packages/spec/src/kernel/metadata-protection.zod.ts', declares: 'MetadataProtectionFields', call: null, argument: 0 }),
  Object.freeze({ spread: 'OverrideDeclarationFields', path: 'packages/spec/src/kernel/override-declaration.zod.ts', declares: 'OverrideDeclarationFields', call: null, argument: 0 }),
  Object.freeze({ schema: 'InlineGridColumnSchema', path: 'packages/spec/src/data/field.zod.ts', declares: 'InlineGridColumnSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({
    schema: 'FieldSchema.lookupAutofill',
    path: 'packages/spec/src/data/field.zod.ts',
    declares: 'FieldSchema',
    call: 'strictObject',
    argument: 1,
    within: Object.freeze([Object.freeze({ member: 'lookupAutofill', call: 'strictObject', argument: 1 })]),
  }),
  Object.freeze({ schema: 'ListColumnSchema', path: 'packages/spec/src/ui/view.zod.ts', declares: 'ListColumnSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ColumnPrefixSchema', path: 'packages/spec/src/ui/view.zod.ts', declares: 'ColumnPrefixSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ColumnSummaryConfigSchema', path: 'packages/spec/src/ui/view.zod.ts', declares: 'ColumnSummaryConfigSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'VIEW_METADATA_MEMBERS', path: 'packages/spec/src/ui/view.zod.ts', declares: 'VIEW_METADATA_MEMBERS', call: null, argument: 0 }),
  Object.freeze({ schema: 'PageComponentSchema', path: 'packages/spec/src/ui/page.zod.ts', declares: 'PageComponentSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'DashboardWidgetSchema', path: 'packages/spec/src/ui/dashboard.zod.ts', declares: 'DashboardWidgetSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ChartAxisSchema', path: 'packages/spec/src/ui/chart.zod.ts', declares: 'ChartAxisSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'IndexSchema', path: 'packages/spec/src/data/object.zod.ts', declares: 'IndexSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'DashboardWidgetOptionsSchema', path: 'packages/spec/src/ui/dashboard.zod.ts', declares: 'DashboardWidgetOptionsSchema', call: 'z.object', argument: 0 }),
  Object.freeze({
    schema: 'DatasourceSchema.pool',
    path: 'packages/spec/src/data/datasource.zod.ts',
    declares: 'DatasourceSchema',
    call: 'strictObject',
    argument: 1,
    within: Object.freeze([Object.freeze({ member: 'pool', call: 'strictObject', argument: 1 })]),
  }),
  // Whole-set pins over schemas no metadata type nests (a publish manifest, a service config, a request body, the
  // engine's option bags) and the VALUE sets of enums held whole (a `z.enum` row reads its array literal's elements).
  Object.freeze({ schema: 'TemplateManifestSchema', path: 'packages/spec/src/marketplace/template-manifest.zod.ts', declares: 'TemplateManifestSchema', call: 'extend', argument: 0 }),
  Object.freeze({ schema: 'TemplateManifestSchema.omit', path: 'packages/spec/src/marketplace/template-manifest.zod.ts', declares: 'TemplateManifestSchema', call: 'omit', argument: 0 }),
  Object.freeze({ schema: 'CreatePackageRequestSchema', path: 'packages/spec/src/marketplace/package.zod.ts', declares: 'CreatePackageRequestSchema', call: 'z.object', argument: 0 }),
  Object.freeze({ schema: 'EmailServiceConfigSchema', path: 'packages/spec/src/system/email-config.zod.ts', declares: 'EmailServiceConfigSchema', call: 'z.object', argument: 0 }),
  Object.freeze({ schema: 'CloneFlowRequestSchema', path: 'packages/spec/src/api/automation-api.zod.ts', declares: 'CloneFlowRequestSchema', call: 'z.object', argument: 0 }),
  Object.freeze({ schema: 'BaseEngineOptionsSchema', path: 'packages/spec/src/data/data-engine.zod.ts', declares: 'BaseEngineOptionsSchema', call: 'z.object', argument: 0 }),
  Object.freeze({ schema: 'EngineQueryOptionsSchema', path: 'packages/spec/src/data/data-engine.zod.ts', declares: 'EngineQueryOptionsSchema', call: 'extend', argument: 0 }),
  Object.freeze({ schema: 'EngineUpdateOptionsSchema', path: 'packages/spec/src/data/data-engine.zod.ts', declares: 'EngineUpdateOptionsSchema', call: 'extend', argument: 0 }),
  Object.freeze({ schema: 'EngineDeleteOptionsSchema', path: 'packages/spec/src/data/data-engine.zod.ts', declares: 'EngineDeleteOptionsSchema', call: 'extend', argument: 0 }),
  Object.freeze({ schema: 'EngineCountOptionsSchema', path: 'packages/spec/src/data/data-engine.zod.ts', declares: 'EngineCountOptionsSchema', call: 'extend', argument: 0 }),
  Object.freeze({ schema: 'EngineAggregateOptionsSchema', path: 'packages/spec/src/data/data-engine.zod.ts', declares: 'EngineAggregateOptionsSchema', call: 'extend', argument: 0 }),
  Object.freeze({ schema: 'ExplainOperationSchema', path: 'packages/spec/src/security/explain.zod.ts', declares: 'ExplainOperationSchema', call: 'z.enum', argument: 0 }),
  // The list view entry of ComponentPropsMap is ListViewPageProps: its own literal, which spreads ListViewSchema's shape
  // (ListViewSchema is ListViewShapeSchema with refinements chained, so the spread row reads that literal).
  Object.freeze({ spread: 'ListViewSchema.shape', path: 'packages/spec/src/ui/view.zod.ts', declares: 'ListViewShapeSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ListViewPageProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ListViewPageProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ElementRecordPickerPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ElementRecordPickerPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ElementTextInputPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ElementTextInputPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'DocNavItemSchema', path: 'packages/spec/src/ui/app.zod.ts', declares: 'DocNavItemSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ spread: 'BaseNavItemSchema.shape', path: 'packages/spec/src/ui/app.zod.ts', declares: 'BaseNavItemSchema', call: 'z.object', argument: 0 }),
  Object.freeze({ schema: 'NavigationItemSchema', path: 'packages/spec/src/ui/app.zod.ts', declares: 'NavigationItemSchema', call: 'z.discriminatedUnion', argument: 1 }),
  Object.freeze({ schema: 'SeparatorNavItemSchema', path: 'packages/spec/src/ui/app.zod.ts', declares: 'SeparatorNavItemSchema', call: 'strictObject', argument: 1 }),
  // The per-app translation groups: TranslationDataSchema's shape is the object literal this arrow returns. `call`
  // names the arrow as text followed by the literal's parenthesis, the way callArgumentAt matches any call.
  Object.freeze({ schema: 'appTranslationDataShape', path: 'packages/spec/src/system/translation.zod.ts', declares: 'appTranslationDataShape', call: '=> ', argument: 0 }),
  Object.freeze({ schema: 'BulkActionOperationSchema', path: 'packages/spec/src/ui/bulk-action.zod.ts', declares: 'BulkActionOperationSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'ColumnSummarySchema', path: 'packages/spec/src/ui/view.zod.ts', declares: 'ColumnSummarySchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'FieldType', path: 'packages/spec/src/data/field-types.ts', declares: 'FIELD_TYPES', call: null, argument: 0 }),
  Object.freeze({ schema: 'ChartTypeSchema', path: 'packages/spec/src/ui/chart.zod.ts', declares: 'ChartTypeSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'ChartAggregateFunctionSchema', path: 'packages/spec/src/ui/chart.zod.ts', declares: 'ChartAggregateFunctionSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'ReportType', path: 'packages/spec/src/ui/report.zod.ts', declares: 'ReportType', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'NotificationPositionSchema', path: 'packages/spec/src/ui/notification.zod.ts', declares: 'NotificationPositionSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'NotificationTypeSchema', path: 'packages/spec/src/ui/notification.zod.ts', declares: 'NotificationTypeSchema', call: 'z.enum', argument: 0 }),
  // The rest of ComponentPropsMap's props schemas, each the strict literal its declaration passes as the second argument:
  // a key added to one reds the registry-inputs parity (and, for the blocks it judges, the flat-props refusal census).
  Object.freeze({ schema: 'PageHeaderProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'PageHeaderProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'PageTabsProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'PageTabsProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'PageCardProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'PageCardProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'PageContainerProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'PageContainerProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'PageAccordionProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'PageAccordionProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'RecordDetailsProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'RecordDetailsProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'RecordRelatedListProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'RecordRelatedListProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'RecordHighlightsProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'RecordHighlightsProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'RecordActivityProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'RecordActivityProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'RecordChatterProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'RecordChatterProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'RecordPathProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'RecordPathProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'RecordReferenceRailProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'RecordReferenceRailProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'RecordAlertProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'RecordAlertProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'RecordQuickActionsProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'RecordQuickActionsProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'RecordHistoryProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'RecordHistoryProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'RecordLineItemsProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'RecordLineItemsProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'RecordApprovalsProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'RecordApprovalsProps', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ElementTextPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ElementTextPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ElementNumberPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ElementNumberPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ElementButtonPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ElementButtonPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ElementFilterPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ElementFilterPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ElementDefinitionListPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ElementDefinitionListPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ElementRepeaterPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ElementRepeaterPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ActionButtonPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ActionButtonPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ActionGroupPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ActionGroupPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ActionMenuPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ActionMenuPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ActionIconPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ActionIconPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ObjectGridPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ObjectGridPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ObjectMetricPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ObjectMetricPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ObjectKanbanPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ObjectKanbanPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ObjectCalendarPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ObjectCalendarPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ObjectFormPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ObjectFormPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ObjectMasterDetailFormPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ObjectMasterDetailFormPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ObjectMapPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ObjectMapPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ObjectGanttPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ObjectGanttPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ObjectTreePropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ObjectTreePropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ObjectTimelinePropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ObjectTimelinePropsSchema', call: 'strictObject', argument: 1 }),
  // The ui/ re-measure (by run): the remaining schemas and enums a ui test holds whole. The list view shape is read
  // twice, as the spread row above (ListViewPageProps spreads it) and as a schema a pin holds directly.
  Object.freeze({ schema: 'ListViewShapeSchema', path: 'packages/spec/src/ui/view.zod.ts', declares: 'ListViewShapeSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ObjectListViewSchema', path: 'packages/spec/src/ui/view.zod.ts', declares: 'ObjectListViewSchema', call: 'extend', argument: 0 }),
  Object.freeze({ schema: 'GanttConfigSchema', path: 'packages/spec/src/ui/view.zod.ts', declares: 'GanttConfigSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'TimelineConfigSchema', path: 'packages/spec/src/ui/view.zod.ts', declares: 'TimelineConfigSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'TreeConfigSchema', path: 'packages/spec/src/ui/view.zod.ts', declares: 'TreeConfigSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'UserFilterFieldSchema', path: 'packages/spec/src/ui/view.zod.ts', declares: 'UserFilterFieldSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'SelectOptionSchema', path: 'packages/spec/src/data/field.zod.ts', declares: 'SelectOptionSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'FieldOperatorsSchema', path: 'packages/spec/src/data/filter.zod.ts', declares: 'FieldOperatorsSchema', call: 'z.object', argument: 0 }),
  Object.freeze({ schema: 'EndConfigSchema', path: 'packages/spec/src/automation/builtin-node-config.zod.ts', declares: 'EndConfigSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ApprovalNodeConfigSchema', path: 'packages/spec/src/automation/approval.zod.ts', declares: 'ApprovalNodeConfigSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'HookBodySchema', path: 'packages/spec/src/data/hook-body.zod.ts', declares: 'HookBodySchema', call: 'z.discriminatedUnion', argument: 1 }),
  Object.freeze({ schema: 'ExpressionBodySchema', path: 'packages/spec/src/data/hook-body.zod.ts', declares: 'ExpressionBodySchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'ScriptBodySchema', path: 'packages/spec/src/data/hook-body.zod.ts', declares: 'ScriptBodySchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'PageComponentType', path: 'packages/spec/src/ui/page.zod.ts', declares: 'PageComponentType', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'PageTypeSchema', path: 'packages/spec/src/ui/page.zod.ts', declares: 'PageTypeSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'AggregationFunction', path: 'packages/spec/src/data/query.zod.ts', declares: 'AggregationFunction', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'WidgetColorVariantSchema', path: 'packages/spec/src/ui/dashboard.zod.ts', declares: 'WidgetColorVariantSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'ObjectAccessScopeSchema', path: 'packages/spec/src/security/permission.zod.ts', declares: 'ObjectAccessScopeSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'InstalledPackageSourceSchema', path: 'packages/spec/src/kernel/package-registry.zod.ts', declares: 'InstalledPackageSourceSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'MarketplaceBusinessFunctionSchema', path: 'packages/spec/src/marketplace/taxonomy.zod.ts', declares: 'MarketplaceBusinessFunctionSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'MarketplaceIndustrySchema', path: 'packages/spec/src/marketplace/taxonomy.zod.ts', declares: 'MarketplaceIndustrySchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'MarketplaceSolutionTypeSchema', path: 'packages/spec/src/marketplace/taxonomy.zod.ts', declares: 'MarketplaceSolutionTypeSchema', call: 'z.enum', argument: 0 }),
  // The registry-inputs parity's own population: ComponentPropsMap's block list (the literal after the `=`, its keys
  // quoted block types), the two blocks it ledgers as retired upstream or empty that a live key reds, and the one
  // literal every emptyProps block shares (a key added there gives all nine an authoring surface at once).
  Object.freeze({ schema: 'ComponentPropsMap', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ComponentPropsMap', call: null, argument: 0 }),
  Object.freeze({ schema: 'ElementFormPropsSchema', path: 'packages/spec/src/ui/component.zod.ts', declares: 'ElementFormPropsSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ schema: 'emptyProps', path: 'packages/spec/src/ui/component.zod.ts', declares: 'emptyProps', call: 'strictObject', argument: 1 }),
  // One record:details section entry: the inline strictObject in RecordDetailsProps's `sections` member.
  Object.freeze({
    schema: 'RecordDetailsProps.sections',
    path: 'packages/spec/src/ui/component.zod.ts',
    declares: 'RecordDetailsProps',
    call: 'strictObject',
    argument: 1,
    within: Object.freeze([Object.freeze({ member: 'sections', call: 'strictObject', argument: 1 })]),
  }),
  Object.freeze({ schema: 'DecisionConfigSchema', path: 'packages/spec/src/automation/schemaless-node-config.zod.ts', declares: 'DecisionConfigSchema', call: 'strictObject', argument: 1 }),
  // The ui zod mirror parity's spec-only direction: the spec sides whose mirror restates its keys (measured by run). The
  // form-view field entry is its base's `shape` literal (the first `const shape` binding in view.zod.ts, held to the
  // entry's keys by a live census in the self-test) plus the one key the `.extend()` adds.
  Object.freeze({ schema: 'FormFieldBaseSchema', path: 'packages/spec/src/ui/view.zod.ts', declares: 'shape', call: null, argument: 0 }),
  Object.freeze({ schema: 'FormFieldSchema', path: 'packages/spec/src/ui/view.zod.ts', declares: 'FormFieldSchema', call: 'extend', argument: 0 }),
  // The hook body union's discriminators: each arm's `language` literal, one value, read through a `within` step.
  Object.freeze({
    schema: 'ExpressionBodySchema.language',
    path: 'packages/spec/src/data/hook-body.zod.ts',
    declares: 'ExpressionBodySchema',
    call: 'strictObject',
    argument: 1,
    within: Object.freeze([Object.freeze({ member: 'language', call: 'z.literal', argument: 0 })]),
  }),
  Object.freeze({
    schema: 'ScriptBodySchema.language',
    path: 'packages/spec/src/data/hook-body.zod.ts',
    declares: 'ScriptBodySchema',
    call: 'strictObject',
    argument: 1,
    within: Object.freeze([Object.freeze({ member: 'language', call: 'z.literal', argument: 0 })]),
  }),
  // The enums no row read before the enum census (measured by run): each one a value added reds a holder of.
  Object.freeze({ schema: 'InvitationStatus', path: 'packages/spec/src/identity/organization.zod.ts', declares: 'InvitationStatus', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'DataEventType', path: 'packages/spec/src/api/data-event-types.ts', declares: 'DATA_EVENT_TYPES', call: null, argument: 0 }),
  Object.freeze({ schema: 'BulkDataEventType', path: 'packages/spec/src/api/data-event-types.ts', declares: 'BULK_DATA_EVENT_TYPES', call: null, argument: 0 }),
  Object.freeze({ schema: 'DateGranularity', path: 'packages/spec/src/data/query.zod.ts', declares: 'DateGranularity', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'HookBodyCapability', path: 'packages/spec/src/data/hook-body.zod.ts', declares: 'HookBodyCapability', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'AggregationMetricType', path: 'packages/spec/src/data/analytics.zod.ts', declares: 'AggregationMetricType', call: 'enumWithRetiredValues', argument: 0 }),
  Object.freeze({ schema: 'ShareRecipientType', path: 'packages/spec/src/security/sharing.zod.ts', declares: 'ShareRecipientType', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'MetadataLockSchema', path: 'packages/spec/src/kernel/metadata-protection.zod.ts', declares: 'MetadataLockSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'MetadataTypeSchema', path: 'packages/spec/src/kernel/metadata-plugin.zod.ts', declares: 'MetadataTypeSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'SpecifierScopeSchema', path: 'packages/spec/src/system/settings-manifest.zod.ts', declares: 'SpecifierScopeSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'ExecutionStatus', path: 'packages/spec/src/automation/execution.zod.ts', declares: 'ExecutionStatus', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'EmailProviderSchema', path: 'packages/spec/src/system/email-config.zod.ts', declares: 'EmailProviderSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'ValueDomainSchema', path: 'packages/spec/src/shared/value-domain.zod.ts', declares: 'ValueDomainSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'UploadScopeSchema', path: 'packages/spec/src/api/storage.zod.ts', declares: 'UploadScopeSchema', call: 'z.enum', argument: 0 }),
  Object.freeze({ schema: 'PluginRuntimeSchema', path: 'packages/spec/src/kernel/manifest.zod.ts', declares: 'PluginRuntimeSchema', call: 'enum', argument: 0 }),
  // ActionType's live values and the action locations are const arrays the enums read (the array after the `=`); the
  // quick-actions location enum is the location enum less an `.exclude()` list, its own row.
  Object.freeze({ schema: 'ActionType', path: 'packages/spec/src/ui/action.zod.ts', declares: 'ACTION_TYPE_VALUES', call: null, argument: 0 }),
  Object.freeze({ schema: 'ActionLocationSchema', path: 'packages/spec/src/ui/action-locations.ts', declares: 'ACTION_LOCATIONS', call: null, argument: 0 }),
  Object.freeze({ schema: 'RecordQuickActionsLocationSchema', path: 'packages/spec/src/ui/action.zod.ts', declares: 'RecordQuickActionsLocationSchema', call: 'exclude', argument: 0 }),
]);

/**
 * The whole-set pins outside the spec package, keyed by the change-kind predicate each `CHANGE_KIND_ROWS` row names
 * (the engine binds one predicate per key): `types` are the served types whose key set the row's test holds whole,
 * `schemas` the nested key sets it holds whole (a `SERVED_KEY_SET_DECLARATIONS` row's `schema`), and
 * `throughSpreads` says whether a change to a member object those declarations spread is a change the test sees.
 *
 * A pin is here when a key ADDED to the type reds it: a table both ways, a count, or a fixture held equal to the
 * property list. Found the way the field pins were, measured at e69fa46d over every tracked test outside
 * `packages/spec` (the spec package's own suite is owed by any change to it): each spelling that enumerates one of the
 * fourteen schemas' keys (`Object.keys` of the shape, a shape-keys helper, `z.toJSONSchema` of the schema or a ui
 * helper wrapping it, the served `/meta/types` properties), then each hit read. Four hold a whole set: driver-sql's
 * storage table (field), metadata-core's reference tables (field and object), the metadata-protocol counts (all
 * fourteen) and the ui report inspector's coverage case (report, which excludes the two spread objects by reading
 * them from the spec, hence `throughSpreads: false`). The rest check that a key they read is declared, or that a
 * spelling is absent (the lint declared-key guards, the ui accept sets, the position row builder), or compare two
 * derivations of one schema (the MCP authoring contract); a new key cannot red them, so they are not pins.
 *
 * The NESTED pins, measured at 4cb162bf over the 14746 tracked test files outside `packages/spec`, by search, not from
 * a list: the files that import the spec package and enumerate a schema's keys (`Object.keys` of a shape or a JSON
 * Schema `properties` map, a declared-keys or shape-keys helper, `.keyof()`, or the length of an `anyOf` or `options`
 * list) were narrowed to the assertions that compare such an enumeration whole (an equality, a count, or a filter that
 * must come back empty). What was READ, and so what this table claims: every such KEY-enumeration hit under
 * `packages/`, and under `ui/` only the files named here (an enum's `.options` held whole was not part of that search;
 * the next paragraph says what of it is measured). The rest of the `ui/` half was re-measured BY RUN, not by reading
 * (the ui re-measure paragraph below says how and what a green there means). In the class this table serves (a schema nested in a metadata type's declaration, or a served
 * union's member list, held whole so a key ADDED reds it), the rows read eleven key sets and one arm count:
 * metadata-core's five nested reference tables (the inline grid column, the list column and its prefix and summary, the
 * lookupAutofill pair), metadata-protocol's three-arm `view` controls (in the property-count test and the
 * unauthorable-columns test), the unauthorable-columns test's two repeater rows (the page component row and the
 * dashboard widget row), the ui dashboard census of the widget options, service-datasource's pool block, the two ui
 * chart normalizer tests that each keep a sample over ChartAxisSchema's keys (the axis keys test and the x-axis
 * presentation gate, a chart config's axes), and the console index editor's fallback properties (IndexSchema's
 * authorable keys, under `object.indexes[]`; a live census in the self-test holds that fallback list equal to the
 * IndexSchema row's keys less the retired ones). The action inspector's script-body census
 * (`ActionDefaultInspector.scriptBodyLanguage-11921.test.tsx`) is rowed under the next paragraphs: its two arm key
 * sets, the hook body union's arm list, and each arm's language literal (a `within` step into the arm's `z.literal(…)`,
 * read as a one-value set, so a language renamed moves its row). NOT in this
 * table: the TOMBSTONE sets the unauthorable-columns test holds whole. A key retired in place keeps its name in the
 * literal and changes only its VALUE (a `retiredKey(…)` call), so no key set moves; the member-value reader in
 * `dispatch-gates.tombstone-sets.mjs` carries those, on the same `served-row-key-set` row. The ui spec-parity battery and the whole-set pins over schemas no metadata type nests are outside
 * this class and are rowed under the next paragraph.
 *
 * The pins OUTSIDE that class, measured at e4a02bee: the non-metadata whole-set pins are read (each test's assertion
 * compares the schema's keys or the enum's options whole, so a key or a value added reds it): the cli publish
 * partition (the template manifest), plugin-email's config parity, the runtime clone route, objectql's engine option
 * drift pin, and the three plugin-security tests that hold the explain verbs to a table each. The ui spec-parity half
 * was PROBED, not read: one key (or value) added to each of 43 spec schemas the 37 `*spec-parity*` files and the two
 * app-shell censuses the card names import, the spec dist rebuilt, and those files run; a row is here for each file
 * that went red on a probe: the console registry-inputs parity (the list view, record picker and text input props), the
 * navigation mirror's doc arm, and nine enum value-set holders (bulk operations, column summaries, field types, chart
 * types three times, the report types, chart aggregates, notification positions twice, notification types). ⚠ What a
 * green there means is narrow: green FOR THE KEY PROBED, mostly because the ui mirror derives from the spec schema and
 * follows a new key by construction; a schema a file reads that took no probe is unmeasured. The two app-shell
 * censuses' greens measured nothing. The nav target editor's probe landed on the doc arm's own keys, while the editor
 * holds the keys the non-separator arms share (the spread base), the union's arm list and the separator arm's own
 * keys. All three are rowed now, from the test source: the arm list is the union's own row, held by the doc arm's pin
 * (its file holds the discriminators equal to a triaged list) and by the editor's pin, which reads the base through
 * the doc arm that spreads it and the separator arm (which spreads no base) through its own row. The translation
 * preview holds a fixture equal to `TranslationDataSchema.shape`, whose second argument is the call
 * `appTranslationDataShape()`: the probe landed on that call, not a literal, which is why it read green. The arrow's
 * returned literal IS addressable, by naming the arrow as the row's call, so its row reads the per-app groups (a
 * group reordered, which the preview's card order also reds, derives nothing; the set is sorted). The list view entry
 * of ComponentPropsMap is ListViewPageProps, whose own literal spreads the list view's shape: its row reads its own
 * keys, and the shape is a spread row it reaches. Rowed from the test source, outside the probe:
 * four more value-set holders that compare an enum's options whole, the analytics measure result-type table and the
 * cli generator vocabulary pin (FieldType), the object-chart families mirror (ChartTypeSchema) and the grid's
 * spec-symbol probe (ColumnSummarySchema). The value-set POPULATION, measured at d64541cf over the tracked test files
 * outside `packages/spec`, `packages/` included, by search and then by run: every file that enumerates one of the
 * nine enums rowed here (its `.options`, `enumOptions(…)`, or `Object.keys` / `Object.values` of it, under any import
 * alias) is 81 files. The five explain-verb files are set aside (three rowed, two dogfood, both rowed too), and the bulk operation,
 * notification position and report type enums are enumerated only by files already rowed. Each of the other 76 was
 * run on the unchanged tree (all green) and again with one value added to FieldType, ChartTypeSchema,
 * ChartAggregateFunctionSchema, NotificationTypeSchema and ColumnSummarySchema each and the spec dist rebuilt. 22
 * went red: the 11 already rowed, and 11 more, rowed here (six package tests: the cli string
 * family width pin, lint's react page props aggregate list, objectql's single-value blank classifier, plugin-audit's
 * seal chain-field cases and its seal rules table, analytics' aggregate refusal census; five ui tests: the object
 * chart declared-families and specType routing pins, the detail inline-edit coverage, the notification surfaces
 * table, the add-widget picker). The other 54 stayed green (two of them, the bulk operation and toaster position
 * pins, are rowed holders of enums the run left alone): the rest iterate the values without holding the set (a value
 * the code handles by default passes them). ⚠ What that green means is narrow: green FOR THE VALUE PROBED; a value of
 * another shape (one the code's default does not cover) can still red a file this census left unrowed. ⚠ Both
 * searches (this one and the key-enumeration one above) started from the enums and schemas that HAVE a row: a test
 * that holds whole the options of an enum no row reads was searched by neither. The ENUM CENSUS closes that, measured at
 * a92f1ed9: the tracked tests outside `packages/spec` that import the spec (4404 files) were searched for an
 * enumeration of a spec export (`.options`, `enumOptions(…)`, `.enum`, under any import alias or namespace), which
 * names 50 enums; the 31 no row read are held by 58 files. All 58 were run green on the clean tree, then again with one
 * value added to each of the 31 but one (InstalledPackageAtEitherStageSchema is a union, its one holder already rowed
 * on the package source pin), through a value list's own literal: a `z.enum`, the first argument of `enumWithRetiredValues`,
 * the const array an enum reads (TimeUpdateInterval through DateGranularity's, the quick-actions locations through
 * ACTION_LOCATIONS); where the spec or a platform object keys a typed table by the enum, the probe gave it its entry
 * too, as a real edit must, or the module refuses at load and masks every importer) and the spec dist
 * rebuilt. 22 went red, attributed by the probe value each failure names: 21 rowed here, one pin each (the client's
 * invitation vocabulary and realtime event delivery, the invitation screens' copy, the memory driver's and the
 * analytics echo's granularities, lint's capability tokens, dataset metric types and org-axis recipient partition,
 * analytics' metric type coverage, plugin-sharing's recipient select, the lock resolution, objectql's package-scoped
 * qualifier, the settings object's two scope pins, the approvals dead-run sweep, the email provider parity, the
 * settings service's and the field inspector's value domains, the upload scope vocabulary, the plugin runtime tier
 * labels and the studio action presets), and the page block config (already rowed) now also holds the quick-actions
 * locations. The other 36 stayed green (the metadata serializer's tsc case failed on the probe run only because the
 * JS-only rebuild had no declarations; its type-list case passed). ⚠ Green FOR THE VALUE PROBED, as above.
 * ⚠ TimeUpdateInterval is read through DateGranularity's row: its declaration reads that enum's options, no literal,
 * so a TimeUpdateInterval respelled to a list of its own moves no row. A holder that enumerates an enum some other way
 * (a hand-copied list, a type-level `Record`) was not searched.
 *
 * The ui ZOD MIRROR PARITY (`zod-mirror-parity`), measured at a92f1ed9 by run: its spec-only direction pairs every
 * objectui zod mirror with the spec export of the same name (ten pairs) and with the ComponentPropsMap row its `type`
 * literal names (forty-seven), and requires every spec-side key the mirror neither declares nor refuses to carry a
 * SPEC_ONLY_KEY_ROWS row. One key added to each of the 48 spec schemas those pairs name, in one batch (the assertion
 * lists every missing key by mirror and key, so a batch hides nothing there), reddened it for 11 of them: the form-view
 * field entry's base shape, the props rows of the flat object-* mirrors (calendar, form, gantt, grid, kanban, map,
 * tree), the list view entry, the approvals props and the literal every emptyProps block shares; one key added to the
 * entry's `.extend()` reddened it too, and so did a block added to the map for a type a mirror already owns. All of them
 * are rowed on its pin, not through spreads (a key added to the list view's shape, which the entry spreads, stayed
 * green). The rest stayed green: their mirrors read the row by reference. ⚠ A pair FORMED by a new spec export named
 * like a mirror is not a key set and derives nothing.
 *
 * The ui RE-MEASURE, at cb8d8539, by run: one key (or value) added to each of 110 spec declarations (every schema or
 * enum a tracked `ui/` test enumerates whole by the key-enumeration search, and the props schemas of ComponentPropsMap),
 * the seven @objectstack packages the Test UI job builds rebuilt (the client without declarations in the one batch whose
 * aggregation probe its types refused), and the 270 ui test files that
 * import the spec and enumerate one of them run, with the probes in three batches and once on the clean tree (all
 * green clean, so every red is a probe's). 46 files went red. 19 were rowed already (each derived before this
 * measure, dropped with that reading; the registry-inputs parity among them, its schema list grown from three to the
 * 39 props schemas a probe reds it on, and to 43 after the one-schema probes below). 24 more are rowed here, one pin each: the package source set, the zh approval
 * panel, the record-scope matrix, the widget colour variant twice (the swatch field and the dataset widget accent),
 * the script-body census, the end node's message and output variable, the marketplace taxonomy labels, the filter
 * operator table, the page block config and the page kind channel, the metric widget's aggregation functions, the list
 * view's gantt block and the object view's gantt and timeline arms, the tree props and tree config readers, the chart
 * axis config twice and the legacy aggregate retirement, the list view protocol mirror, the record approvals arm, the
 * select option convergence and the user filter field symbol parity. 3 are NOT rowed: `flat-props-refusal-10872` went
 * red only because the probe spelled one name into the page component node AND a props schema (its cases need a key
 * in both, a collision a real edit seldom makes, not a whole set); `object-gantt-properties-bag-10859-b6` went red by
 * the same collision; re-probed at a92f1ed9 one schema at a time (a key added to ObjectGanttPropsSchema, to
 * GanttConfigSchema, to PageComponentSchema, each with the spec dist rebuilt) it stayed green each time: it derives
 * its per-key cases from the spec row by construction, so it is not a whole-set pin and is not rowed;
 * `zod-mirror-parity` is rowed, by run (the paragraph below). ⚠ Green there means
 * green FOR THE KEY PROBED. ⚠ A red file was attributed to the schema whose probe reddened it, and what ELSE it holds
 * whole was not read in that pass; a batch probe can also hide a red behind an earlier one in the same loop (the
 * registry parity's ledger case stops at its first failing block). The L2 review of this measure read two files that
 * hold a second set, and a one-schema probe each, on the merge base's spec, settled every member the registry parity
 * holds: the zh panel's case also holds DecisionConfigSchema and the block inspector's section editor one
 * record:details section entry (a `within` step into RecordDetailsProps), both red on a key added and both rowed on
 * their pins; the registry parity also partitions ComponentPropsMap's block list (red on a block added: the map's own
 * literal is rowed), and holds the blocks it ledgers as retired upstream or as an empty spec shape to no authorable
 * key, so a live key added to element:form, to record:approvals or to the literal every emptyProps block shares reds
 * it (each red on its own probe, each rowed on the pin). Three of the map's blocks stay out, each green on its own
 * probe: the inline ai:suggestion shape, element:image and element:metadata_viewer, all three in the test's
 * EXPECTED_WITHOUT_INPUTS (registered with no inputs list, so no key reaches a direction); the four blocks whose row
 * is retiredComponentProps are a z.never with no key set to read. The two parity files whose suite reads the spec's DECLARATION files
 * (`page-nav-misc`, `report-chart-query`) stayed green under probes of the navigation area, app context selector,
 * global filter, dashboard widget, chart type and action param schemas on a dist built with declarations: they derive
 * their sets from the spec by construction. The two dogfood tests that hold the explain verbs are rowed from their
 * source, not run: they run only in the queue's Dogfood Regression Gate, and that is the job their binding names.
 * NOT in this table: the export-NAME parities (`auth`, `share-filter-sort`, `offline-nav`), which compare spec export
 * names, not a key set.
 */
export const SERVED_KEY_SET_PINS = Object.freeze({
  'field-schema-key-set': Object.freeze({ types: Object.freeze(['field']), throughSpreads: true }),
  'object-reference-key-set': Object.freeze({
    types: Object.freeze(['field', 'object']),
    schemas: Object.freeze(['InlineGridColumnSchema', 'FieldSchema.lookupAutofill', 'ListColumnSchema', 'ColumnPrefixSchema', 'ColumnSummaryConfigSchema']),
    throughSpreads: true,
  }),
  'served-type-key-set': Object.freeze({
    types: Object.freeze(['action', 'agent', 'app', 'dashboard', 'dataset', 'field', 'flow', 'hook', 'object', 'page', 'position', 'report', 'skill', 'tool']),
    schemas: Object.freeze(['VIEW_METADATA_MEMBERS']),
    throughSpreads: true,
  }),
  'report-inspector-key-set': Object.freeze({ types: Object.freeze(['report']), throughSpreads: false }),
  'served-row-key-set': Object.freeze({
    types: Object.freeze([]),
    schemas: Object.freeze(['PageComponentSchema', 'DashboardWidgetSchema', 'VIEW_METADATA_MEMBERS']),
    throughSpreads: true,
  }),
  'dashboard-widget-options-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['DashboardWidgetOptionsSchema']), throughSpreads: true }),
  'datasource-pool-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['DatasourceSchema.pool']), throughSpreads: true }),
  'chart-axis-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ChartAxisSchema']), throughSpreads: true }),
  'chart-axis-presentation-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ChartAxisSchema']), throughSpreads: true }),
  'index-console-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['IndexSchema']), throughSpreads: true }),
  'template-manifest-key-set': Object.freeze({
    types: Object.freeze([]),
    schemas: Object.freeze(['TemplateManifestSchema', 'TemplateManifestSchema.omit', 'CreatePackageRequestSchema']),
    throughSpreads: true,
  }),
  'email-config-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['EmailServiceConfigSchema']), throughSpreads: true }),
  'clone-flow-request-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['CloneFlowRequestSchema']), throughSpreads: true }),
  'engine-option-key-set': Object.freeze({
    types: Object.freeze([]),
    schemas: Object.freeze(['BaseEngineOptionsSchema', 'EngineQueryOptionsSchema', 'EngineUpdateOptionsSchema', 'EngineDeleteOptionsSchema', 'EngineCountOptionsSchema', 'EngineAggregateOptionsSchema']),
    throughSpreads: true,
  }),
  'explain-verb-rows-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ExplainOperationSchema']), throughSpreads: true }),
  'explain-verb-class-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ExplainOperationSchema']), throughSpreads: true }),
  'explain-door-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ExplainOperationSchema']), throughSpreads: true }),
  'registry-inputs-key-set': Object.freeze({
    types: Object.freeze([]),
    schemas: Object.freeze([
      'ListViewPageProps', 'ElementRecordPickerPropsSchema', 'ElementTextInputPropsSchema', 'PageHeaderProps',
      'PageTabsProps', 'PageCardProps', 'PageContainerProps', 'PageAccordionProps', 'RecordDetailsProps',
      'RecordRelatedListProps', 'RecordHighlightsProps', 'RecordActivityProps', 'RecordChatterProps',
      'RecordPathProps', 'RecordReferenceRailProps', 'RecordAlertProps', 'RecordQuickActionsProps',
      'RecordHistoryProps', 'RecordLineItemsProps', 'ElementTextPropsSchema', 'ElementNumberPropsSchema',
      'ElementButtonPropsSchema', 'ElementFilterPropsSchema', 'ElementDefinitionListPropsSchema',
      'ElementRepeaterPropsSchema', 'ActionButtonPropsSchema', 'ActionGroupPropsSchema', 'ActionMenuPropsSchema',
      'ActionIconPropsSchema', 'ObjectGridPropsSchema', 'ObjectMetricPropsSchema', 'ObjectKanbanPropsSchema',
      'ObjectCalendarPropsSchema', 'ObjectFormPropsSchema', 'ObjectMasterDetailFormPropsSchema',
      'ObjectMapPropsSchema', 'ObjectGanttPropsSchema', 'ObjectTreePropsSchema', 'ObjectTimelinePropsSchema',
      'RecordApprovalsProps', 'ElementFormPropsSchema', 'emptyProps', 'ComponentPropsMap',
    ]),
    throughSpreads: true,
  }),
  'nav-doc-arm-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['DocNavItemSchema', 'NavigationItemSchema']), throughSpreads: true }),
  'nav-target-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['DocNavItemSchema', 'NavigationItemSchema', 'SeparatorNavItemSchema']), throughSpreads: true }),
  'translation-groups-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['appTranslationDataShape']), throughSpreads: true }),
  'bulk-operation-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['BulkActionOperationSchema']), throughSpreads: true }),
  'column-summary-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ColumnSummarySchema']), throughSpreads: true }),
  'column-summary-symbol-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ColumnSummarySchema']), throughSpreads: true }),
  'field-type-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['FieldType']), throughSpreads: true }),
  'field-type-measure-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['FieldType']), throughSpreads: true }),
  'field-type-vocabulary-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['FieldType']), throughSpreads: true }),
  'chart-type-dispatch-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ChartTypeSchema']), throughSpreads: true }),
  'chart-type-renderer-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ChartTypeSchema']), throughSpreads: true }),
  'chart-type-families-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ChartTypeSchema']), throughSpreads: true }),
  'report-chart-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ChartTypeSchema', 'ReportType']), throughSpreads: true }),
  'chart-aggregate-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ChartAggregateFunctionSchema']), throughSpreads: true }),
  'notification-position-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['NotificationPositionSchema']), throughSpreads: true }),
  'notification-hook-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['NotificationTypeSchema', 'NotificationPositionSchema']), throughSpreads: true }),
  'field-type-string-width-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['FieldType']), throughSpreads: true }),
  'chart-aggregate-lint-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ChartAggregateFunctionSchema']), throughSpreads: true }),
  'field-type-blank-arm-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['FieldType']), throughSpreads: true }),
  'field-type-audit-chain-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['FieldType']), throughSpreads: true }),
  'field-type-audit-rules-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['FieldType']), throughSpreads: true }),
  'field-type-aggregate-refusal-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['FieldType']), throughSpreads: true }),
  'chart-type-declared-families-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ChartTypeSchema']), throughSpreads: true }),
  'chart-type-routing-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ChartTypeSchema']), throughSpreads: true }),
  'field-type-inline-edit-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['FieldType']), throughSpreads: true }),
  'notification-surfaces-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['NotificationTypeSchema']), throughSpreads: true }),
  'chart-type-widget-picker-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ChartTypeSchema']), throughSpreads: true }),
  // The ui/ re-measure and the two dogfood explain holders (measured by run, or read where the job is the queue's).
  'script-body-key-set': Object.freeze({
    types: Object.freeze([]),
    schemas: Object.freeze(['HookBodySchema', 'ExpressionBodySchema', 'ScriptBodySchema', 'ExpressionBodySchema.language', 'ScriptBodySchema.language']),
    throughSpreads: true,
  }),
  'end-message-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['EndConfigSchema']), throughSpreads: true }),
  'end-output-variable-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['EndConfigSchema']), throughSpreads: true }),
  'approval-config-zh-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ApprovalNodeConfigSchema', 'DecisionConfigSchema']), throughSpreads: true }),
  'package-source-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['InstalledPackageSourceSchema']), throughSpreads: true }),
  'access-scope-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ObjectAccessScopeSchema']), throughSpreads: true }),
  'color-variant-swatch-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['WidgetColorVariantSchema']), throughSpreads: true }),
  'color-variant-accent-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['WidgetColorVariantSchema']), throughSpreads: true }),
  'filter-operator-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['FieldOperatorsSchema']), throughSpreads: true }),
  'page-block-type-value-set': Object.freeze({
    types: Object.freeze([]),
    schemas: Object.freeze(['PageComponentType', 'RecordDetailsProps.sections', 'ActionLocationSchema', 'RecordQuickActionsLocationSchema']),
    throughSpreads: true,
  }),
  'page-kind-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['PageTypeSchema']), throughSpreads: true }),
  'aggregation-function-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['AggregationFunction']), throughSpreads: true }),
  'list-gantt-block-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['GanttConfigSchema']), throughSpreads: true }),
  'view-gantt-timeline-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['GanttConfigSchema', 'TimelineConfigSchema']), throughSpreads: true }),
  'object-tree-props-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ObjectTreePropsSchema']), throughSpreads: true }),
  'chart-axis-config-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ChartAxisSchema']), throughSpreads: true }),
  'object-chart-axis-config-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ChartAxisSchema']), throughSpreads: true }),
  'chart-aggregate-legacy-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ChartAggregateFunctionSchema']), throughSpreads: true }),
  'list-view-protocol-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ListViewShapeSchema', 'ObjectListViewSchema']), throughSpreads: true }),
  'record-approvals-row-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['RecordApprovalsProps']), throughSpreads: true }),
  'select-option-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['SelectOptionSchema']), throughSpreads: true }),
  'user-filter-field-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['UserFilterFieldSchema']), throughSpreads: true }),
  'tree-config-key-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['TreeConfigSchema']), throughSpreads: true }),
  'marketplace-taxonomy-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['MarketplaceBusinessFunctionSchema', 'MarketplaceIndustrySchema', 'MarketplaceSolutionTypeSchema']), throughSpreads: true }),
  'explain-door-parity-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ExplainOperationSchema']), throughSpreads: true }),
  'explain-master-write-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ExplainOperationSchema']), throughSpreads: true }),
  // The ui zod mirror parity's spec-only direction (by run). throughSpreads false: the list view entry spreads the list
  // view's shape, whose keys the paired mirror reads by reference (a key added there stayed green).
  'zod-mirror-spec-only-key-set': Object.freeze({
    types: Object.freeze([]),
    schemas: Object.freeze([
      'FormFieldBaseSchema', 'FormFieldSchema', 'ComponentPropsMap', 'emptyProps', 'ListViewPageProps', 'ObjectCalendarPropsSchema',
      'ObjectFormPropsSchema', 'ObjectGanttPropsSchema', 'ObjectGridPropsSchema', 'ObjectKanbanPropsSchema', 'ObjectMapPropsSchema',
      'ObjectTreePropsSchema', 'RecordApprovalsProps',
    ]),
    throughSpreads: false,
  }),
  // The enum census (by run): the holders a value added reds, of enums no row read before.
  'invitation-status-client-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['InvitationStatus']), throughSpreads: true }),
  'invitation-status-screens-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['InvitationStatus']), throughSpreads: true }),
  'data-event-type-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['DataEventType', 'BulkDataEventType']), throughSpreads: true }),
  'date-granularity-memory-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['DateGranularity']), throughSpreads: true }),
  'date-granularity-echo-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['DateGranularity']), throughSpreads: true }),
  'hook-capability-token-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['HookBodyCapability']), throughSpreads: true }),
  'metric-type-lint-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['AggregationMetricType']), throughSpreads: true }),
  'metric-type-coverage-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['AggregationMetricType']), throughSpreads: true }),
  'share-recipient-partition-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ShareRecipientType']), throughSpreads: true }),
  'share-recipient-field-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ShareRecipientType']), throughSpreads: true }),
  'metadata-lock-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['MetadataLockSchema']), throughSpreads: true }),
  'metadata-type-package-read-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['MetadataTypeSchema']), throughSpreads: true }),
  'specifier-scope-unique-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['SpecifierScopeSchema']), throughSpreads: true }),
  'specifier-scope-options-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['SpecifierScopeSchema']), throughSpreads: true }),
  'execution-status-liveness-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ExecutionStatus']), throughSpreads: true }),
  'email-provider-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['EmailProviderSchema']), throughSpreads: true }),
  'value-domain-settings-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ValueDomainSchema']), throughSpreads: true }),
  'upload-scope-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['UploadScopeSchema']), throughSpreads: true }),
  'plugin-runtime-tier-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['PluginRuntimeSchema']), throughSpreads: true }),
  'value-domain-inspector-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ValueDomainSchema']), throughSpreads: true }),
  'action-type-presets-value-set': Object.freeze({ types: Object.freeze([]), schemas: Object.freeze(['ActionType']), throughSpreads: true }),
});

/**
 * The globs that MANDATE a model tier for any card whose file surface touches
 * them, as DATA. This is the one list in this file besides CHANGE_KIND_GATES,
 * and it is here for the same reason: it is enumerable, so a guard can hold it.
 *
 * ## Why a tier is derived here at all (#8640)
 *
 * Gate families used to be hand-recalled per card; this script exists because
 * recall expires. The model tier had the same shape and had not been fixed: the
 * PM recalled the mandatory roots and wrote free prose into the claim comment's
 * `Container & model` line. Measured incident: a card whose surface included
 * `.claude/skills/pm-dispatch/references/review-checklist.md` (since renamed `l1-review-checklist.md`) was claimed as
 * "not under the fable-mandatory roots" and dispatched at opus. One
 * misclassification sentence flowed unchecked from claim to dispatch to model
 * choice, and only a downstream seat's skepticism caught it — at PR time, after
 * the work was done, when the compensation available was a re-review rather
 * than a re-dispatch. Nothing mechanical had compared the recorded surface
 * against the mandatory globs, because nothing mechanical could: the globs
 * lived only in prose.
 *
 * So the invariant this section installs is narrow and total: a mandatory path
 * anywhere in the surface ⇒ the output cannot say otherwise. `deriveTier`
 * refuses to return a result whose parts contradict each other and `tierLines`
 * refuses to render one, in the same shape as the residue partition guard —
 * a derivation that cannot complete exits non-zero rather than printing a wrong
 * answer.
 *
 * ## What this derivation CANNOT promise, stated where it cannot be missed
 *
 * The mandatory-tier policy has two clauses and only the first is a question
 * about paths:
 *
 *   - clause ①, encoded below: a card editing the PM lane's PROTOCOL-SEMANTIC
 *     surfaces is `CONTRACT_REVIEW_TIER` — the pm-dispatch SKILL.md main file, every
 *     file carrying an enforced copy of the decision frame (the COPIES table
 *     of check:skill-frame-sync), the dev-agent definition, and — since the
 *     maintainer's 2026-09-10 ruling (「必须 fable的还包括对外发布的skills」) —
 *     the whole published catalog `skills/**`, which ships verbatim to third
 *     parties (`npx skills add objectstack-ai/objectstack/skills`,
 *     `npm create objectstack`). Narrowed from "the whole skill tree,
 *     references included" by the maintainer's 2026-08-20 ruling
 *     (「接受你的建议」— fable 当审计师用,不当施工队用): references-only
 *     surfaces carry NO path mandate any more (default-tier execution,
 *     compensated by the skills seat's review at CONTRACT_REVIEW_TIER). Still
 *     a file-surface predicate, and exactly what this script takes as argv;
 *   - clause ②, NOT encoded and deliberately not: a card that changes contract
 *     accept/reject behaviour or widens the public surface is built at the
 *     default tier and REVIEWED. WHETHER that review is owed is keyed by
 *     SURFACE, never by lane — the three contract faces of the PM skill's
 *     contract-review reference (a published schema, governed rules text, the
 *     `Clause-②: yes` declaration). The key was a seat on 2026-09-10, the
 *     served tier on 2026-09-16 and the lane on 2026-09-17; the surface has
 *     held it since 2026-09-21 (#19496 R5). The TIER the review is served at
 *     follows the face that made it owed (ruling record 6159870311 on #23352,
 *     letter B′ with C; `reviewFace` in `record-recognisers.mjs` holds the
 *     mapping): a published schema or governed rules text ⇒
 *     `CONTRACT_REVIEW_TIER` — in-seat when the seat's served tier is that
 *     tier, otherwise by the at-tier review subagent the seat spawns — and
 *     the declaration alone ⇒ `TIER_DEFAULT`, the lane seat's own review of
 *     record. A clause-② hit no longer moves the card to another lane:
 *     build and review stay with the seat that claimed it, as `--tier` says.
 *     Clause ② itself is judged
 *     from the card's CONTENT — what the change
 *     does to the contract — and a path cannot answer it. An ordinary-looking
 *     surface (one package's source file) is the NORMAL shape of a clause-②
 *     card. The closest a path can honestly get is SUSPICION:
 *     SUSPECT_TIER_GLOBS below marks the contract surface itself — its test
 *     files excepted, because tests do not ship — and `--tier` prints a hint
 *     for it — never a verdict. The enforcement lives one step later, in the
 *     PM skill's enqueue gate over the PR's ACTUAL diff.
 *
 * A path derivation that pretended to cover clause ② would produce the failure
 * this whole file is written against, one level up: a "no mandate" line read as
 * a clearance. So the no-mandate output says which clause it checked and which
 * it cannot reach, every time, rather than leaving the reader to remember there
 * were two. The output is a FLOOR, never a ceiling.
 *
 * The sanctioned exits from a mandate — the one-line-class mechanical-edit
 * downgrade (a card CONTENT judgment, like clause ②), the measured quota
 * exemption (the mandated tier EXHAUSTED ⇒ the default tier, never lower — a
 * tier that is RETIRED is not exhausted and is a maintainer ruling instead,
 * ⛔ never a seat's reading) and the proactive low-headroom downgrade — are
 * claim-time judgments, not properties of the file surface. This tool states the mandate; the seat records any exit and
 * its reason in the claim comment. ONE exit is path-shaped, and so it IS
 * encoded: the one-line-class downgrade does not exist for a surface under
 * `skills/**` — the 2026-09-10 ruling's 必须, because a closed enumeration
 * beats a per-line "is this mechanical" call on a catalog third parties
 * install — nor under `docs/adr/**`, whose 2026-10-25 order says 都需要 —
 * so those entries carry `oneLineExit: false` and `tierLines` refuses to
 * offer the exit for any card whose surface hits one of them.
 *
 * ## Why the globs are matched with `hintCovers`, asymmetry included
 *
 * Same matcher as the gate half, so there is one path-comparison rule in this
 * file rather than two — and so a glob gets the segment-boundary semantics for
 * free: a declared surface of `.claude/skills/pm-disp` is not an ancestor of
 * `.claude/skills/pm-dispatch/SKILL.md`, though it is a string prefix of it.
 *
 * `hintCovers` also matches in the other direction — an input that is an
 * ANCESTOR of the glob (a surface declared as `.claude/skills`) counts as a
 * hit. For gate matching that direction is a fabricated lead; here it is the
 * correct one, because the error costs are not the same in the two halves. An
 * over-matched gate pastes a wrong command into a prompt; an under-mandated
 * tier crosses a maintainer guardrail and is only visible afterwards. A surface
 * declared as a directory that CONTAINS a mandatory root may well touch it, so
 * the derivation errs toward the mandate. Both directions are pinned in the
 * self-test.
 *
 * ## Keeping this list from rotting
 *
 * Two guards, both live. Every declared glob must name a path that EXISTS in
 * this tree — a renamed skill root would otherwise leave dead data that
 * mandates nothing while reading as protection, which is the incident class
 * itself. And two globs that cover one path with DIFFERENT tiers is a
 * derivation this file cannot complete honestly (nothing here orders tiers), so
 * it throws rather than picking one.
 *
 * ## One measured side effect of putting a path in a MODULE BODY
 *
 * Comment masking cannot reach a module-body string, so these globs — and the
 * suspect glob below — are watch hints of this file's own source. Re-measured
 * on c48d46d70a over 6840 tracked files: `extractWatchHints` yields 9 hints
 * here, and the four globs of these two tables cover 1026 files between them
 * (1023 of that is the suspect glob's contract surface). The `skills/**`
 * entry (2026-09-10) adds one hint and the 47 tracked files under `skills/`
 * (`git ls-files skills` on ebf9a489), one of which — the published PM
 * skill — the table already covered. That skill was deleted on 2026-09-10
 * (maintainer, verbatim: 「发布版 skills/objectstack-pm-dispatch 删」) and its
 * own entry left with it — a dead glob is refused by the self-test — so the
 * catalog is covered by `skills/**` alone and a catalog file hits exactly ONE
 * entry; the frame-copy half of clause ① now names the internal copy only.
 *
 * They stay inert against a gate that RESOLVES to this file, because no check
 * family does — `check:pm-dispatch-gates` resolves to `check-dispatch-gates.mjs`
 * and matches this file through that file's one constant. If the tool is ever
 * wired as its own gate (a shape `check-dispatch-gates.mjs`'s header measures
 * and refuses), this hint would start printing that gate as MATCHED for every
 * card editing the PM skill — a fabricated lead the refusal recorded there is
 * what prevents.
 *
 * They are inert against a gate that IMPORTS this module for a second reason
 * now, and that one is structural rather than remembered: the module's own
 * `inherited-population` declaration (top of the module body, #11556) names the
 * single population a follower inherits, and these globs are not in it. That
 * closes the class rather than these four literals — a tier glob added tomorrow
 * inherits nothing without someone widening the declaration, and the declaration
 * cannot be widened to a path this file does not spell.
 *
 * The authority for the policy is the maintainer ruling quoted in the PM
 * dispatch skill (2026-08-10 three-tier ruling, clause ① of its 强制条款, as
 * narrowed to protocol semantics by the 2026-08-20 ruling quoted there,
 * widened to the published `skills/**` catalog by the 2026-09-10 ruling, and
 * to ADR text, `docs/adr/**`, by the 2026-10-25 order quoted in its row).
 * This table is a machine-readable copy of ONE predicate from it, not a second
 * statement of the policy: when they disagree, the skill wins and this table is
 * the thing to fix. The frame-copy half of the predicate is DEFINED by another
 * gate's table — check:skill-frame-sync's COPIES — and the self-test pins this
 * table as covering every file listed there, so a copy added to that gate
 * cannot silently fall out of the mandate.
 */
export const MANDATORY_TIER_GLOB_ROWS = [
  {
    glob: '.claude/skills/pm-dispatch/SKILL.md',
    tier: 'CONTRACT_REVIEW_TIER',
    why: 'clause ① of the model-tiering ruling (narrowed to protocol semantics, 2026-08-20): the PM dispatch skill MAIN file is the lane\'s own operating protocol and a wrong edit propagates to every later dispatch — references/** dropped out of the path mandate that day',
  },
  {
    glob: '.claude/agents/os-dev.md',
    tier: 'CONTRACT_REVIEW_TIER',
    why: 'clause ① (2026-08-20 narrowing): the dev-agent definition is protocol semantics — every dispatched dev runs under it, and receives the decision frame the PM pastes into its prompt at dispatch time rather than carrying a copy of its own',
  },
  {
    glob: 'skills/**',
    tier: 'CONTRACT_REVIEW_TIER',
    why: 'clause ① (2026-09-10 ruling, verbatim 「必须 fable的还包括对外发布的skills」): the published catalog ships verbatim to third parties by `npx skills add objectstack-ai/objectstack/skills` and `npm create objectstack`, so a wrong edit is installed elsewhere before anyone here reads it — and no one-line exemption applies under this root',
    // The one-line-class mechanical-edit exit is a card-CONTENT judgment
    // everywhere else; here the ruling closes it by PATH (a closed enumeration
    // beats a per-line call on an installed catalog), so it is data, not prose.
    oneLineExit: false,
  },
  {
    glob: 'docs/adr/**',
    tier: 'CONTRACT_REVIEW_TIER',
    why: 'the 2026-10-25 order (marchtian, verbatim 「adr 这种任务都需要 fable extra，重新处理并立skills 卡片」): an ADR binds every later card cut from it until a superseding ADR says otherwise, and lands only by the maintainer\'s hand, so a drafting error is paid by the maintainer and again by each implementation card — 都需要 leaves no one-line exemption, and the same order fixes the effort floor at xhigh (the PM skill states it beside clause ①)',
    // 都需要 closes the one-line-class exit by PATH, the same shape as the
    // skills/** row; the effort floor is skill text, since this table carries a
    // tier and the dispatch-gates freeze admits no new printed line.
    oneLineExit: false,
  },
];

/**
 * The globs that make a surface a clause-② SUSPECT — a HINT, never a verdict.
 *
 * Clause ② is judged from a card's CONTENT; no path predicate can decide it
 * (the docblock above MANDATORY_TIER_GLOBS says why pretending otherwise would
 * recreate the incident class this file exists against). What a path CAN say
 * is where such cards normally land: `packages/spec/src/**` is the contract
 * surface itself — the error-code ledger and the `*.zod.ts` contract schemas
 * live there, and the measured incident shape (a below-tier dispatch flipping
 * accept-to-reject behaviour in the ledger, the same hole passed three times
 * in one day) sat exactly under it. So `--tier` prints a suspicion line for
 * these paths: judge the tier from the card content as best you can, and
 * whichever tier is dispatched, the PR's ACTUAL diff passes the clause-②
 * enqueue gate before the card may enqueue — the diff is a fact; the card's
 * semantics were a prediction. The gate itself lives in the PM skill
 * (入队与落地); this output only points at it.
 *
 * ## Test files are EXCEPTED, by a predicate this file imports (#19936)
 *
 * The enqueue gate's path limb reads this surface, and the review rule it
 * guards (the skill's contract-review reference) owes an at-tier review for
 * `packages/spec/src/**` NON-TEST files only. Without an exception the two
 * disagreed on a test-only diff: the limb demanded an at-tier record that the
 * review rule forbade spawning an agent to write, so an off-tier seat's
 * test-only spec PR could never enqueue. The maintainer's ruling (director
 * batch #219 item 1, letter A, comment 5805897677) settled it toward the review
 * rule: a published-contract change owes the record; a test-only change does
 * not, because tests do not ship.
 *
 * So an entry may carry `except`, a predicate over a path its glob covers, and
 * `deriveTier` drops a path it answers true for BEFORE recording a suspicion.
 * The predicate is `isTestPath`, imported from `check-undeclared-dep-imports.mjs`
 * and never respelled, as the ruling orders ("the repo's own test-file
 * predicate, not a new spelling"). Chosen over the repo's other test predicates
 * on measurement, not taste: that gate's own question is which files under a
 * package's `src/` are published source and which are its tests — the ruling's
 * question exactly; it covers the four shapes the ruling names (`*.test.ts`,
 * `*.pin.test.ts`, anything under `__tests__/`, fixtures under a test
 * directory); and it excepts no directory word a contract domain carries. A
 * census predicate that treats `qa/` as a test directory would drop
 * `packages/spec/src/qa/testing.zod.ts`, a real contract schema — pinned.
 *
 * A subtraction fails SILENT, so this one is held live: the self-test reds if
 * the exception drops any tracked `*.zod.ts` (the package's `files[]` ships
 * every `*.zod.ts` under `src/` verbatim), and if the predicate stops being
 * the imported one. The call hands it the repo-relative path although it was
 * written for package-relative ones; for this glob that is exact, because no
 * segment of `packages/spec/src/` is a test-directory name. ⛔ The exception
 * narrows the SUSPICION only: MANDATORY_TIER_GLOBS carries none, and an input
 * that CONTAINS the contract surface (a directory surface such as
 * `packages/spec`) is still a suspect, since the predicate answers no for it.
 */
export const SUSPECT_TIER_GLOB_ROWS = [
  {
    glob: 'packages/spec/src/**',
    why: 'the contract surface (error-code ledger, *.zod.ts contract schemas) — the normal landing zone of a clause-② card',
    except: 'test-path',
    exceptWhy: 'a test file ships nothing, so a test-only diff changes no published contract and owes no at-tier record (the review rule already reads non-test files only)',
  },
];

/** The tier floor for a card with no mandate — the ruling's 最低下限. */
export const TIER_FLOOR = 'sonnet';

/** The default judgment tier for a card with no mandate — the ruling's 默认判断档. */
export const TIER_DEFAULT = 'opus';

/**
 * Tier family words a maintainer ruling has RETIRED — none today.
 *
 * ⛔ Not a tier table and ⛔ not an ordering — a RETIRED-SPELLING guard, the
 * same shape as the retired clause-② keys pinned further down. The self-test
 * asserts no rendering contains one, so the day a ceiling is written down by
 * hand again it reds instead of quietly outliving the harness that served it.
 *
 * EMPTY is this list's correct steady state, ⛔ not a disabled guard. A word
 * enters it only on the maintainer's explicit ruling that names a retirement
 * and leaves it only on a ruling that brings the tier back — the conditions
 * {@link CONTRACT_REVIEW_TIER}'s docblock states; the one entry this list held
 * was written on a session's quota refusal, which is none of those. Because an
 * empty list clears every rendering for free, the self-test proves the guard
 * on a MUTATED copy — a list naming a word the ladder really prints has to red
 * — so the green above it is measured rather than vacuous.
 */
export const RETIRED_TIER_WORDS = Object.freeze([]);

/**
 * ## A GENERATED, git-ignored module is reached through its committed SOURCES (#22554)
 *
 * `packages/spec/src/migrations/registry.ts` left git under ruling B on #22554:
 * it is generated whole, on install and at build, from `registry.ts.template`
 * and the per-entry files under `entries/`, and git never sees it. So the hint a
 * gate's import yields — `packages/spec/src/migrations/registry`, or the
 * module's full path where a gate spells it — names a file no card can touch.
 * A card that changes what the module CONTAINS edits its sources instead, and
 * with nothing here such a card derived none of the families that import the
 * registry: the silent under-derivation #12514 repaired, back by another door.
 *
 * Each row names a generated module and its committed sources. The module's
 * hint, spelled with or without a `MODULE_SPECIFIER_EXTENSIONS` extension,
 * covers a source FILE or anything under a source DIRECTORY, and nothing more:
 * not a sibling, not the generator, not the package manifest. The engine's
 * `generatedModuleSources` finds a row and `hintCovers` applies it; the rows
 * themselves are data, here, like every other declared table the engine reads.
 *
 * DECLARED rather than derived, and why. That a module is generated and
 * git-ignored IS derivable from the tree (an untracked path `git check-ignore`
 * covers). WHICH files it is generated from is written in one place only, its
 * turbo task's `inputs` — and those also name the package manifest and the
 * generator script, so reading them would hand every card that touches the spec
 * manifest the registry's families: a widening this file prices per pair, and
 * not the mapping ruled. So the sources are a declared row, and the self-test
 * proves every row against the tree on each run — the module untracked and
 * ignored by a TRACKED ignore file, every source tracked — so a row that stops
 * being true reds instead of quietly matching nothing.
 */
export const GENERATED_MODULE_SOURCES = Object.freeze([
  Object.freeze({
    module: 'packages/spec/src/migrations/registry.ts',
    sources: Object.freeze([
      'packages/spec/src/migrations/registry.ts.template',
      'packages/spec/src/migrations/entries',
    ]),
  }),
]);
