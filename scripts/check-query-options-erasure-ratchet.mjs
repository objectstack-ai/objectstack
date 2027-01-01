#!/usr/bin/env node
// check-query-options-erasure-ratchet — the #4918 guard, enforced.
//
// `eslint.config.mjs` bans erasing an engine query-options value to `any`
// (`query-options/no-any-erasure`, rationale on QUERY_OPTIONS_ANY_MESSAGE
// there). Two populations sit outside what `pnpm lint` can block on its own,
// and this script is what stops each of them from going dark:
//
//   • NON-TEST residual. The files that still hold pre-existing sites are
//     grandfathered by path in `scripts/query-options-erasure-baseline.json`.
//     An ESLint `ignores` entry silences the WHOLE file, so a new erasure added
//     to a listed file would ride the old entry in total silence — the exact
//     move the slot-lookup ratchet was written to stop (#4251). So the baseline
//     carries per-file COUNTS, measured here with the grandfathering lifted.
//
//   • TEST residual. The 08-03 triage scoped the blocking rule to non-test code:
//     an unknown share of the test sites are LEGITIMATE, because a test whose
//     subject is off-contract engine input has to erase the type to construct
//     input `tsc` would refuse. Those are held by one aggregate grow-never
//     number instead, so the surface is measured and cannot grow unnoticed
//     without a per-file ratchet going red on a legitimate rejection test.
//
//     ⚠️ #8210: driving this number down does NOT make `tsc` catch a malformed
//     options bag for every file it counts, and no other type-aware checker
//     fills the gap either — measured directly (see below), not assumed. At
//     the time of writing, 6 of the 9 packages holding test-surface sites
//     (`objectql`, `runtime`, `spec`, `drivers/driver-mongodb`,
//     `plugins/plugin-approvals`, `plugins/plugin-auth`) exclude `**/*.test.ts`
//     from their `tsconfig.json` — ~143 of the 240 counted sites sit in files
//     `pnpm --filter <pkg> typecheck` never reads at all (`drivers/driver-memory`, deleted since,
//     `drivers/driver-sql` and `drivers/driver-sqlite-wasm` hold the other ~97
//     and ARE type-checked). Re-derive the split any time with
//     `git log`-free measurement: run the two `measure()` calls below against
//     `QUERY_OPTIONS_TEST_GLOBS`, bucket the resulting files by whether their
//     package's `tsconfig.json` excludes `**/*.test.ts`.
//
//     ESLint does not fill the gap either — measured, not assumed: this
//     repo's ONE `eslint.config.mjs` never sets `parserOptions.project` (or
//     any other type-aware option) and never registers a
//     `@typescript-eslint/eslint-plugin` typed rule, so no ESLint pass here is
//     type-aware, over test files or non-test files alike. Positive control:
//     a `const opts: EngineAggregateOptions = { aggregations: [{ func: … }] }`
//     (wrong key — the declared one is `function`) planted in an excluded
//     `objectql` test file left BOTH `pnpm --filter @objectstack/objectql
//     typecheck` (exit 0) and `pnpm exec eslint --no-inline-config` on that
//     file (0 problems) silent. A second, independently measured instance:
//     PR #8406's patch round found `pnpm --filter @objectstack/lint typecheck`
//     structurally blind to 12 new TS2339s in `packages/lint` test files,
//     caught only by the TEST_DEBT hidden-layer measurement — same shape,
//     different package, same day.
//
//     What driving this number down DOES buy, honestly: it removes an `any`
//     that would otherwise blind whatever type-aware tool eventually DOES run
//     over the file (an editor's language service today; `tsc` itself on the
//     day a package's exclusion lifts), and it is the precondition for that
//     day rather than a substitute for it. Where a package's `tsconfig.json`
//     excludes `**/*.test.ts`, typing the options bag is real, low-cost
//     hygiene — it is just not, today, a compiler guard against a wrong key.
//
// It fails when:
//   • a non-test file NOT in the baseline reports a site (that already fails
//     `pnpm lint` — reported here too so one command explains the picture), or
//   • a baselined file's count INCREASES (new erasure hiding behind an old
//     entry — the invisible move), or
//   • a file was ADDED to the baseline relative to the merge base with main
//     (the grandfather list is not a mute button), or
//   • the aggregate TEST count rose above its ceiling (a new erasure).
//
// It is ONE-SIDED (#26444): a baselined file whose count DECREASED or that is
// clean/gone, and a TEST count below its ceiling, PASS and are reported —
// deleting or sweeping a file must not red a PR that never touched this gate.
// The cost is stated rather than hidden: a ceiling left above reality licenses
// that many new erasures until `--update` writes the lower number down, so the
// report names that headroom on every run, and `--update` is what closes it.
//
// And it REFUSES to report at all (exit 2) when a file in either population
// does not PARSE. ESLint's Node API returns a parse failure as a message
// carrying no rule id, so it matches neither count above: before #10123 such a
// file contributed zero sites and this gate printed `✓ … holds` and exited 0 —
// a clean verdict on a file it had never read, while `pnpm lint` failed loudly
// on the same input. scripts/eslint-fatal-guard.mjs carries the measurement and
// why a fatal is the measurement failing rather than a finding.
//
//   node scripts/check-query-options-erasure-ratchet.mjs [--update] [--self-test]
//
// The counts are produced by running ESLint itself over the real config with
// the relevant `ignores` lifted, and reports are matched by the rule's exact
// id. The counter therefore cannot drift from the rule: change the rule and
// this re-measures against it.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { requireDependency } from './import-prerequisite.mjs';
const { ESLint } = await requireDependency('eslint', () => import('eslint'), import.meta.url);

const {
  default: eslintConfig,
  QUERY_OPTIONS_RULE_ID,
  QUERY_OPTIONS_TEST_GLOBS,
  QUERY_OPTIONS_ANY_MESSAGE,
} = await requireDependency('../eslint.config.mjs', () => import('../eslint.config.mjs'), import.meta.url);
import {
  checkGuardAdoption,
  collectFatalMessages,
  guardAdoptionProblems,
  lintFilesStrict,
  lintFilesUnguarded,
  lintTextStrict,
  lintTextUnguarded,
} from './eslint-fatal-guard.mjs';
import {
  HEADROOM_CANARY_FILE,
  PARSER_STACK_SIZE_KB,
  STACK_FLAG,
  STACK_REARM_GUARD,
  canaryParseFailures,
  checkHeadroomAdoption,
  ensureStackHeadroom,
  formatCanaryFailure,
  osThreadStackKb,
  stackRearmPlan,
} from './eslint-stack-headroom.mjs';
import { isEntrypoint } from './invoked-as.mjs';

// This gate lints IN-PROCESS, so it does not inherit the `--stack-size` the
// root `lint` script puts on ESLint's CLI entry, and this repo's deepest file
// does not parse without it (#10449). Re-exec once, before any linting --
// including before `--self-test`, whose headroom assertion below is only a fact
// about the gate if the self-test runs on the same stack the gate does.
//
// Guarded IN PLACE rather than moved into main(): the ordering above is the
// whole point of the call, and leaving it at its original position in module
// order is what makes that ordering checkable by reading. `rearmWithStackHeadroom`
// re-execs and then calls `process.exit(status)`, so on an import path this line
// replaced the IMPORTER's process with a fresh run of this gate -- the loudest
// entry in the KNOWN_IMPORT_UNSAFE ledger, and the reason a `main()` extraction
// alone would not have been enough here.
if (isEntrypoint(import.meta.url)) {
  ensureStackHeadroom(fileURLToPath(import.meta.url));
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const BASELINE_PATH = 'scripts/query-options-erasure-baseline.json';
const LINT_TARGET = 'packages/**/*.{ts,tsx,mts,cts}';

const carriesRule = (entry) => entry?.rules?.[QUERY_OPTIONS_RULE_ID] !== undefined;

/**
 * The config with a chosen set of `ignores` entries dropped from the block that
 * carries the rule. Every other config entry passes through untouched, so the
 * run stays byte-identical to `pnpm lint` in all other respects.
 */
function measuringConfig(drop) {
  return eslintConfig.map((entry) =>
    carriesRule(entry)
      ? { ...entry, ignores: (entry.ignores ?? []).filter((p) => !drop.has(p)) }
      : entry,
  );
}

async function measure(drop, targets = [LINT_TARGET]) {
  const eslint = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: true,
    baseConfig: measuringConfig(drop),
    // Match the root `lint` script: this repo lints with --no-inline-config on
    // purpose, so an eslint-disable comment must not shrink a count here either.
    allowInlineConfig: false,
  });
  // Not `eslint.lintFiles`: a parse failure inside the population is the
  // measurement failing, not a file with nothing to report, and it matches
  // neither count below. The guard names the file and stops (#10123).
  const results = await lintFilesStrict(eslint, targets, {
    gate: 'check-query-options-erasure-ratchet',
    repoRoot,
  });
  const counts = {};
  const linted = new Set();
  for (const result of results) {
    const rel = relative(repoRoot, result.filePath).replace(/\\/g, '/');
    linted.add(rel);
    const hits = result.messages.filter((m) => m.ruleId === QUERY_OPTIONS_RULE_ID).length;
    if (hits > 0) counts[rel] = hits;
  }
  // Which lifted FILES the rule really ran on (#26444): linted, and with the rule
  // on in the config ESLint resolved for that file. The test globs in `drop` are
  // never a linted path, so only baselined files are looked up.
  const measured = new Set();
  for (const file of drop) {
    if (!linted.has(file)) continue;
    if (ruleIsOn(await eslint.calculateConfigForFile(resolve(repoRoot, file)))) measured.add(file);
  }
  return { counts, measured };
}

/** The rule is configured, and not to `off`, in a resolved per-file config. */
function ruleIsOn(resolved) {
  const setting = resolved?.rules?.[QUERY_OPTIONS_RULE_ID];
  const severity = Array.isArray(setting) ? setting[0] : setting;
  return severity !== undefined && severity !== 0 && severity !== 'off';
}

/**
 * DEAD-SCAN REFUSAL 1 (#26444): baselined files still ON DISK that the non-test
 * run did not measure, sorted. While the ratchet was two-sided, a file the run
 * lost — not linted, or linted with its ignore not really lifted — dropped out
 * of `current` and the DOWN direction redded. Now that drop would be a passing
 * report, so it is refused here. A deleted file is not on disk and a swept file
 * was measured, so both still pass. `exists` is injected for the self-test.
 */
function unmeasuredBaselined(baseline, measured, exists = (f) => existsSync(resolve(repoRoot, f))) {
  return Object.keys(baseline).filter((file) => exists(file) && !measured.has(file)).sort();
}

/**
 * DEAD-SCAN REFUSAL 2 (#26444): the test surface has no file keys to check, so
 * its dead scan is the aggregate falling to ZERO in one run while the ceiling
 * still holds sites — the shape of the test globs no longer being lifted, or the
 * rule going blind on test code. Two-sided, that fall redded; one-sided it would
 * be a passing report licensing the whole ceiling. A real sweep of the last test
 * site is still possible: `--update` records it, and the zero ceiling it writes
 * disarms this refusal. Returns the refusal text, or null.
 */
function testSurfaceCollapse({ testCeiling, testSites }) {
  if (!(testCeiling > 0) || testSites !== 0) return null;
  return (
    `check-query-options-erasure-ratchet: the test surface measured 0 site(s) against a ceiling of ` +
    `${testCeiling}. Every test-code erasure vanishing in one run is the shape of the test globs ` +
    'no longer being lifted or the rule no longer running on test code, and since the ratchet ' +
    'went one-sided (#26444) it would otherwise pass as a decrease. If the test surface really is ' +
    'swept, `pnpm check:query-options-erasure --update` records the zero.'
  );
}

const sum = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);
const sortKeys = (counts) =>
  Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));

/**
 * Every failure this gate can report, as a pure function of the four measured
 * facts. Kept pure so --self-test can drive it in BOTH directions without
 * needing a repo in a particular state — the comparison logic is the half of
 * this script that a green run over a clean tree cannot exercise at all.
 */
export function diffRatchet({ baseline, current, testCeiling, testSites, addedBaselineKeys }) {
  const errors = [];

  for (const [file, count] of Object.entries(current)) {
    const allowed = baseline[file];
    if (allowed === undefined) {
      errors.push(
        `${file}: NEW engine query-options erasure (${count} site(s)). Type the ` +
        `options (\`EngineQueryOptions\` / \`QueryAST\`) instead of erasing them to ` +
        `\`any\` — see eslint.config.mjs and issue #4918. This file is not ` +
        `grandfathered, and the baseline never grows.`,
      );
    } else if (count > allowed) {
      errors.push(
        `${file}: erasure count grew ${allowed} → ${count}. The file is grandfathered ` +
        `for its EXISTING sites only; new ones must carry the declared options type.`,
      );
    }
  }

  // The key set must only ever SHRINK. Counts alone cannot see the last move: a
  // genuinely-erasing NEW file added to the baseline matches its own count and
  // sails through, which would turn the grandfather list into a general-purpose
  // mute button.
  for (const file of addedBaselineKeys ?? []) {
    errors.push(
      `${file}: ADDED to the baseline. The grandfather list is not a mute button — it ` +
      `only ever shrinks. Type this file's query options instead; see issue #4918.`,
    );
  }

  if (testSites > testCeiling) {
    errors.push(
      `test surface grew ${testCeiling} → ${testSites} site(s). Tests are outside the ` +
      `blocking rule, not outside the count. Either type the options, or — if the ` +
      `input is DELIBERATELY off-contract (a test asserting the engine rejects an ` +
      `unknown option) — write \`as unknown as EngineQueryOptions\`, which names the ` +
      `contract being bypassed, keeps the rest of the call checked, and is not counted ` +
      `here. Raising this number is a reviewed edit, not a remedy. Note (#8210): in a ` +
      `package whose tsconfig excludes \`**/*.test.ts\`, typing the options here does ` +
      `NOT make \`tsc\` (or ESLint — neither is type-aware over this repo's test files) ` +
      `catch a wrong key; it removes an \`any\` and is a precondition for the day that ` +
      `exclusion lifts, not a compiler guard today.`,
    );
  }

  return errors;
}

/**
 * The decrease direction, as a REPORT rather than an error (#26444): a fall, a
 * clean/gone file and a test surface below its ceiling all PASS. Each line names
 * the headroom it leaves — the old number stays the ceiling until `--update`
 * writes the lower one down — which is the report `--update` exists for.
 */
export function ratchetDownReport({ baseline, current, testCeiling, testSites }) {
  const lines = [];
  for (const [file, allowed] of Object.entries(baseline)) {
    const now = current[file];
    if (now === undefined) {
      lines.push(
        `${file}: baselined file is clean/gone (was ${allowed}). Passing; ` +
        `\`pnpm check:query-options-erasure --update\` drops the entry.`,
      );
    } else if (now < allowed) {
      lines.push(
        `${file}: erasure count fell ${allowed} → ${now}. Passing; until ` +
        `\`pnpm check:query-options-erasure --update\` records it, ${allowed} stays this file's ceiling.`,
      );
    }
  }
  if (testSites < testCeiling) {
    lines.push(
      `test surface fell ${testCeiling} → ${testSites} site(s). Passing; until ` +
      `\`pnpm check:query-options-erasure --update\` records it, ${testCeiling} stays the ceiling ` +
      `and licenses ${testCeiling - testSites} new test-code erasure(s).`,
    );
  }
  return lines;
}

/** Baseline keys that are not present at the merge base with `main`. */
function baselineKeysAddedSinceMergeBase(baselineKeys) {
  try {
    const git = (...args) =>
      execFileSync('git', args, {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    let base;
    for (const ref of ['origin/main', 'main']) {
      try { base = git('merge-base', 'HEAD', ref); break; } catch { /* try the next ref */ }
    }
    if (!base) return null;
    const previous = JSON.parse(git('show', `${base}:${BASELINE_PATH}`));
    const known = new Set(Object.keys(previous.nonTest ?? {}));
    return { base: base.slice(0, 7), added: baselineKeys.filter((f) => !known.has(f)) };
  } catch {
    // No git, a shallow clone without the base, or the baseline is new on this
    // branch (`git show` fails). Reported by the caller rather than passed over
    // — a check that cannot run must not read as a check that passed.
    return null;
  }
}

// ---------------------------------------------------------------------------
// --self-test

// ── Guard-adoption fixtures (#10458) ──────────────────────────────────────
//
// checkGuardAdoption() reads THIS FILE, so its fixtures cannot be written the
// obvious way. `stripComments` deliberately keeps string literals — a gate's
// signal usually IS a string — so a contiguous `lintFilesStrict` + `(` inside
// a fixture would satisfy this gate's own call test after its real calls were
// gone, and a contiguous `.lintFiles` + `(` would report this gate as
// unguarded outright. Both call shapes are therefore spelled with a `+`: the
// runtime string is what the check sees, the source text is not a decoy. Do
// not "tidy" them into single literals.
const FIXTURE_CALL_STRICT = 'const results = await lintFilesStrict' + '(eslint, [TARGET], { gate: G });';
const FIXTURE_CALL_RAW = 'const results = await eslint.lintFiles' + '([TARGET]);';
const FIXTURE_IMPORT = "import { lintFilesStrict } from './eslint-fatal-guard.mjs';";
const FIXTURE_IMPORT_TEXT = "import { lintTextStrict } from './eslint-fatal-guard.mjs';";
const FIXTURE_PROSE = '// on the same input. scripts/eslint-fatal-guard.mjs carries the measurement and';
const FIXTURE_COUNT = 'const sites = (await eslint.lintText' + '(code)).messages.filter(matches).length;';
const FIXTURE_CALL_TEXT_STRICT = 'const [r] = await lintTextStrict' + '(eslint, code, { gate: G });';
const FIXTURE_CALL_TEXT_DECLARED = "const [r] = await lintTextUnguarded" + "(eslint, code, { why: 'ground truth' });";

const NO_IMPORT = 'does not import scripts/eslint-fatal-guard.mjs';
const NOT_ARMED = 'Importing the guard does not arm it';
const RAW_CALL = 'directly, so a parse failure in its population';
const BARE_TEXT = 'A counted lintText result discards a parse failure';

/**
 * The adoption check in both directions, over sources written here.
 *
 * The live-tree assertion below can only prove the direction today's tree is
 * in, and both gates are adopted today — so on its own it is exactly the shape
 * #4690 warns about: a check that has only ever been green. The reject side is
 * asserted positively here, and each case is a real regression someone could
 * land: `[name, source lines, the problems it must produce]`.
 */
const GUARD_ADOPTION_CASES = [
  // The positive control. A zero-hit result over the other five means nothing
  // without a case that is supposed to come back clean and does.
  ['imports the guard and calls it', [FIXTURE_PROSE, FIXTURE_IMPORT, FIXTURE_CALL_STRICT], []],
  // The measured reproduction: the real import line deleted, the docblock left
  // exactly as it was. Against the raw text this came back CLEAN and the
  // self-test printed "both gates still routed through it".
  // (FIXTURE_COUNT is a bare `lintText` count, so it now trips #10599's test
  // too — the fixture really does carry both defects, and a case that under-
  // states what its own source does is a case nobody can re-derive.)
  ['a docblock mention is not an import', [FIXTURE_PROSE, FIXTURE_COUNT], [NO_IMPORT, BARE_TEXT]],
  // "A guard imported once is not a guard still called" — the docblock's own
  // thesis, which nothing used to assert.
  ['imports the guard and never calls it', [FIXTURE_PROSE, FIXTURE_IMPORT, FIXTURE_COUNT], [NOT_ARMED, BARE_TEXT]],
  // The same sentence one step further: commenting the call out leaves the
  // identifier in the text.
  ['a commented-out call is not a call', [FIXTURE_IMPORT, '// ' + FIXTURE_CALL_STRICT], [NOT_ARMED]],
  // Back to unguarded ESLint: both problems, because it is both.
  // (the case NAME avoids the raw call shape too — a decoy is a decoy in a
  // label as much as in a fixture, and this one did red the gate once.)
  ['went back to unguarded ESLint', [FIXTURE_IMPORT, FIXTURE_CALL_RAW], [NOT_ARMED, RAW_CALL]],
  // The mask's other direction. Over-masking costs recall; UNDER-masking
  // fabricates a finding out of prose (#9367), and this check must not.
  ['a commented-out raw call is not a raw call',
    [FIXTURE_IMPORT, FIXTURE_CALL_STRICT, '// was: ' + FIXTURE_CALL_RAW], []],

  // ── The lintText half (#10599) ─────────────────────────────────────────
  //
  // THE REPRODUCTION. Against the checker as #10458 left it this source came
  // back with ZERO problems: it imports the guard, it still calls
  // lintFilesStrict() for the first population, and it never touches
  // `.lintFiles(` — so all three tests passed while the SECOND population,
  // counted out of `eslint.lintText()`, went entirely unguarded.
  ['a guarded call plus a second population measured through lintText',
    [FIXTURE_IMPORT, FIXTURE_CALL_STRICT, FIXTURE_COUNT], [BARE_TEXT]],
  // The negative control that makes the ban a rule rather than a spelling
  // preference: the counted call routed through the guard is CLEAN.
  ['a counted lintText routed through the guard is guarded',
    [FIXTURE_IMPORT, FIXTURE_CALL_STRICT, FIXTURE_CALL_TEXT_STRICT], []],
  // And the declared non-measurement — the shape this gate's own ground-truth
  // fixtures use, which must not be a finding or the ban is unusable.
  ['a declared non-measurement is not a finding',
    [FIXTURE_IMPORT, FIXTURE_CALL_STRICT, FIXTURE_CALL_TEXT_DECLARED], []],
  // A gate whose whole population is text is ARMED without ever calling
  // lintFilesStrict(). Reporting that one unguarded would be a false positive
  // of this card's own making.
  ['armed through lintTextStrict alone', [FIXTURE_IMPORT_TEXT, FIXTURE_CALL_TEXT_STRICT], []],
  // The mask, on the new test too: prose about a bare call is not a bare call.
  ['a commented-out lintText is not a lintText',
    [FIXTURE_IMPORT, FIXTURE_CALL_STRICT, '// was: ' + FIXTURE_COUNT], []],
];

// ── Guard-closure fixtures (#10625) ───────────────────────────────────────
//
// Every case above is one file's text, which is exactly the bound this set
// exists to close: a gate that moved its counting into a sibling module
// presents a gate file with no banned shape in it, and passes all four tests
// on whatever strict call it kept. Measured against the checker as #10599 left
// it, the first case below came back with ZERO problems.
//
// TWO decoy disciplines apply here, and they are NOT the same rule:
//
//   • CALL shapes still take the `+` split. The bans read `stripComments`,
//     which keeps string literals (#10598), so a contiguous `.lintFiles` + `(`
//     in this file is a decoy in the live-tree scan of this very gate.
//   • SPECIFIERS do not, and must not be "made consistent" with them. The
//     closure walk is literal-AWARE — an import spelling inside a string is
//     skipped, which is the only reason scripts/invoked-as.mjs (which writes
//     `await import(${…})` into a template) is not read as a computed import
//     of its own. The `a specifier inside a string is not an import` case
//     below is that behaviour asserted, and it needs the specifier spelled
//     contiguously to mean anything.
const FAKE_GATE = 'scripts/__closure_fixture_gate__.mjs';
const FAKE_HELPER = 'scripts/__closure_fixture_helper__.mjs';
const FAKE_DEEPER = 'scripts/__closure_fixture_deeper__.mjs';
const FIXTURE_IMPORT_HELPER = "import { measure } from './__closure_fixture_helper__.mjs';";
const FIXTURE_IMPORT_DEEPER = "import { count } from './__closure_fixture_deeper__.mjs';";
const FIXTURE_DELEGATE = 'const second = await measure(eslint, code);';
const FIXTURE_IMPORT_FILES_DECLARED = "import { lintFilesUnguarded } from './eslint-fatal-guard.mjs';";
const FIXTURE_CALL_FILES_DECLARED =
  "const [r] = await lintFilesUnguarded" + "(eslint, [TARGET], { why: 'ground truth' });";

/** A gate that is itself guarded, and hands a second population to a helper. */
const DELEGATING_GATE = [FIXTURE_IMPORT, FIXTURE_CALL_STRICT, FIXTURE_IMPORT_HELPER, FIXTURE_DELEGATE];

const VIA_CLOSURE = "is in the gate's local import closure";

/**
 * The closure walk in both directions, over synthetic file TREES.
 *
 * `[name, files, expected]`, where `files` maps a repo-relative path to its
 * source lines and each `expected` entry is the list of needles ONE problem
 * must carry — the file it names and which test fired, because a case that
 * only counts problems cannot tell a right answer from a coincidence.
 */
const GUARD_CLOSURE_CASES = [
  // THE REPRODUCTION. Zero problems before this card.
  ['the counted call moved one import out',
    { [FAKE_GATE]: DELEGATING_GATE, [FAKE_HELPER]: [FIXTURE_CALL_RAW] },
    [[FAKE_HELPER, RAW_CALL, VIA_CLOSURE]]],
  // …and the same move with the other method, which is #10599's hole one
  // indirection further out.
  ['a second population counted through lintText, one import out',
    { [FAKE_GATE]: DELEGATING_GATE, [FAKE_HELPER]: [FIXTURE_COUNT] },
    [[FAKE_HELPER, BARE_TEXT, VIA_CLOSURE]]],
  // The positive control. A zero-hit result over the reject cases means
  // nothing without a helper that is supposed to come back clean and does.
  ['a guarded helper is guarded',
    { [FAKE_GATE]: DELEGATING_GATE, [FAKE_HELPER]: [FIXTURE_IMPORT, FIXTURE_CALL_STRICT] },
    []],
  // The declaration, one import out: the shape scripts/eslint-stack-headroom.mjs
  // uses for its canary. Without this the only way to keep a legitimate raw
  // call green is a hand-kept exemption list, which is the thing a derived
  // closure was chosen to avoid.
  ['a declared non-measurement in a helper is not a finding',
    { [FAKE_GATE]: DELEGATING_GATE,
      [FAKE_HELPER]: [FIXTURE_IMPORT_FILES_DECLARED, FIXTURE_CALL_FILES_DECLARED] },
    []],
  // Transitive, not one level: the walk is what makes the population derived,
  // and a one-level walk would just move the same bound to the second hop.
  ['a raw call two imports out',
    { [FAKE_GATE]: DELEGATING_GATE,
      [FAKE_HELPER]: [FIXTURE_IMPORT_DEEPER, 'export const measure = count;'],
      [FAKE_DEEPER]: [FIXTURE_CALL_RAW] },
    [[FAKE_DEEPER, RAW_CALL]]],
  // The guard module is not in anyone's closure. It holds the raw calls BY
  // DESIGN, and — the trap — its own `lintFilesStrict(` definition would
  // answer an armed test that is supposed to be about a call somewhere else.
  ['the guard module itself is never scanned',
    { [FAKE_GATE]: [FIXTURE_IMPORT, FIXTURE_CALL_STRICT],
      'scripts/eslint-fatal-guard.mjs': [FIXTURE_CALL_RAW, FIXTURE_COUNT] },
    []],
  // The mask, on the WALK rather than on the bans: a commented-out import
  // does not put a file in the closure, so the raw call in it is not this
  // gate's problem. Under-masking here fabricates a finding out of prose.
  ['a commented-out import does not reach the helper',
    { [FAKE_GATE]: [FIXTURE_IMPORT, FIXTURE_CALL_STRICT, '// ' + FIXTURE_IMPORT_HELPER],
      [FAKE_HELPER]: [FIXTURE_CALL_RAW] },
    []],
  // The literal direction of the same question — the scripts/invoked-as.mjs
  // shape, which is in BOTH gates' real closures today.
  ['a specifier inside a string is not an import',
    { [FAKE_GATE]: [FIXTURE_IMPORT, FIXTURE_CALL_STRICT,
      'const template = ' + JSON.stringify(FIXTURE_IMPORT_HELPER) + ';'],
    [FAKE_HELPER]: [FIXTURE_CALL_RAW] },
    []],
  // Where the walk STOPS being decidable, it says so rather than reporting a
  // closure it cannot claim to have walked. This is the one bound that the
  // three cards before this one each discovered the expensive way.
  ['a computed specifier is reported, not passed over',
    { [FAKE_GATE]: [FIXTURE_IMPORT, FIXTURE_CALL_STRICT, 'const m = await import(specifier);'] },
    [[FAKE_GATE, 'cannot resolve']]],
  // A closure member that is not there at all: the walk's own blind spot,
  // reported for the same reason a missing GATE is.
  ['an unresolvable import is reported',
    { [FAKE_GATE]: [FIXTURE_IMPORT, FIXTURE_CALL_STRICT, FIXTURE_IMPORT_HELPER] },
    [[FAKE_HELPER, 'unreadable']]],
  // `path.resolve` clamps at `/`, so an import walking out of the repo used to
  // come back as a file at the top of it. The bans cannot cover what is not in
  // the tree, so the honest answer is to name it.
  ['an import that leaves the repository is reported',
    { [FAKE_GATE]: [FIXTURE_IMPORT, FIXTURE_CALL_STRICT, "import { x } from '../../outside.mjs';"] },
    [[FAKE_GATE, 'outside the repository']]],
  // A cycle must terminate and must report the raw call exactly once.
  ['a cycle in the closure terminates',
    { [FAKE_GATE]: DELEGATING_GATE,
      [FAKE_HELPER]: [FIXTURE_CALL_RAW, "import { gate } from './__closure_fixture_gate__.mjs';"] },
    [[FAKE_HELPER, RAW_CALL]]],
];

// Returned by `selfTest()` only after its verdict is printed. The dispatch
// refuses anything else: a `return` that leaves the function above that line
// prints nothing and still exits 0 — a self-test that never finished, reported
// as one that passed (#13798).
const SELF_TEST_VERDICT = 'check-query-options-erasure-ratchet self-test reached its verdict';

// ── The self-test's own battery roster and floor (#13489) ──────────────────
//
// `failures.length === 0` used to be this self-test's ONLY success condition, so
// "every case held" and "the cases never ran" printed the same line. Closed the
// way PR #13487 validated on check-doc-authoring: what is pinned is the
// registered NAMES, not a number. Every section opens with `battery('<name>')`,
// every assertion is attributed to the battery most recently opened, and the
// floor requires the OPENED set to equal the DECLARED set with each battery at
// or above its own count.
//
// ⛔ A pinned TOTAL is not the repair: a battery dropping from 9 cases to 3
// keeps a total "right" the moment a sibling grows.
//
// The counts are a FLOOR, not an equality — adding cases is ordinary work and
// must not red. A battery BELOW its floor means cases stopped running; the
// remedy is to find what stopped registering.
const SELF_TEST_BATTERIES = Object.freeze({
  '1. The rule, in both directions, over synthetic sources': 48,
  '2. The ratchet comparison, in both directions.': 15,
  '3. The fatal-parse guard, in both directions (#10123).': 38,
  '5. Parser headroom: the population\'s deepest file must actually PARSE.': 8,
  '6. A dead scan is refused, not reported as a decrease (#26444).': 8,
});

// DELETING an entry silences that battery's floor exactly as effectively as
// zeroing it, so the roster's own size is pinned too.
const SELF_TEST_BATTERY_FLOOR = 5;

// The key an assertion is filed under when no battery is open. It is not a
// declared battery, so it reds by the same set difference rather than silently
// inflating whichever battery happened to run last.
const UNATTRIBUTED_BATTERY = '(no battery open)';

async function selfTest() {
  // The battery ledger this self-test's floor is evaluated against (#13489).
  // `battery()` opens a battery; every assertion below is attributed to the one
  // most recently opened, so a section that stops running stops registering and
  // names ITSELF at the floor rather than going quiet.
  const seen = new Map();
  let openBattery = null;
  const battery = (name) => {
    openBattery = name;
  };
  const registerCase = () => {
    const b = openBattery ?? UNATTRIBUTED_BATTERY;
    seen.set(b, (seen.get(b) ?? 0) + 1);
  };
  const failures = [];
  const assert = (cond, msg) => { registerCase(); if (!cond) failures.push(msg); };

  // ── 1. The rule, in both directions, over synthetic sources. ──────────────
  //
  // A gate that has only ever been green cannot be told apart from a gate that
  // matches nothing (#4690), so every shape is proved to REPORT and its
  // canonical counterpart proved to stay SILENT.
  const drop = new Set([...QUERY_OPTIONS_TEST_GLOBS]);
  const eslint = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: true,
    baseConfig: measuringConfig(drop),
    allowInlineConfig: false,
  });
  // Counted, therefore guarded (#10599). A fixture that stops parsing yields
  // zero messages matching the rule — which is precisely what the `silent`
  // cases below assert — so an unguarded count here reads a TYPO as proof the
  // rule is correctly quiet. Measured on this tree, the `argument 1, object
  // literal` report fixture with its closing paren removed:
  //
  //   parses  → hits()=1, fatalErrorCount=0
  //   typo    → hits()=0, fatalErrorCount=1, "Parsing error: ')' expected."
  //
  // The fatal is now a self-test FAILURE naming the fixture, not a zero.
  const hits = async (code, filePath = 'packages/objectql/src/__selftest__.ts') => {
    registerCase();
    const [result] = await lintTextStrict(eslint, code, {
      filePath,
      warnIgnored: false,
      gate: 'self-test fixture',
      repoRoot,
      onFatal: (report) => { failures.push(report); return []; },
    });
    return (result?.messages ?? []).filter((m) => m.ruleId === QUERY_OPTIONS_RULE_ID).length;
  };

  battery('1. The rule, in both directions, over synthetic sources');
  const reports = [
    ['argument 1, object literal', "await e.find('o', { where: {}, orderBy: [] } as any);"],
    ['argument 1, identifier', 'await e.findOne(t, query as any);'],
    ['argument 2, member expression', 'await d.find(o, ast, ctx.input.options as any);'],
    ['count()', "await e.count('o', { where: {} } as any);"],
    ['aggregate()', "await e.aggregate('o', { aggregations: [] } as any);"],
    ['angle-bracket assertion', "await e.find('o', <any>opts);"],
    [
      'laundered chain — `as any as Contract` erases exactly as `as any` does',
      "await e.find('o', { direction: 'desc' } as any as EngineQueryOptions);",
    ],
    [
      'split declaration — the shape #4674 global search actually used',
      "const opts: any = { where: w }; await e.find('o', opts);",
    ],
    ['orderBy one level down', "await e.find('o', { ...(a.orderBy ? { orderBy: a.orderBy as any } : {}) });"],
    ['orderBy as a string key', "const q = { 'orderBy': sort as any };"],
  ];
  for (const [name, code] of reports) {
    assert((await hits(code)) >= 1, `expected a report for ${name}: ${code}`);
  }

  const silent = [
    ['typed options need no assertion', "await e.find('o', { where: {}, orderBy: [{ field: 'a', order: 'desc' }] });"],
    ['a typed local', "const opts: EngineQueryOptions = { where: w }; await e.find('o', opts);"],
    [
      'the deliberate spelling is the sanctioned escape',
      "await e.find('o', { nope: 1 } as unknown as EngineQueryOptions);",
    ],
    ['Array.prototype.find — callback at index 0', 'rows.find((r) => r.id === id as any);'],
    ['a cast RESULT is not an options erasure', "const rows = (await e.find('o', { where: w })) as any;"],
    ['argument 0 is the object name, never options', 'await e.find(name as any, { where: w });'],
    ['an unrelated `orderBy` on a non-any assertion', "const q = { orderBy: sort as SortNode[] };"],
    ['a computed key that merely spells orderBy', 'const q = { [orderBy]: sort as any };'],
    ['an `: any` local that never reaches a query', 'const opts: any = { where: w }; use(opts);'],
    ['a shadowed inner binding that is typed', 'const opts: any = 1; { const opts: EngineQueryOptions = q; e.find(o, opts); }'],
  ];
  for (const [name, code] of silent) {
    assert((await hits(code)) === 0, `expected NO report for ${name}: ${code}`);
  }

  // The grandfathering channel is real: the same source is silent on a
  // baselined path and loud on a path that is not baselined.
  {
    const baselined = Object.keys(
      JSON.parse(readFileSync(resolve(repoRoot, BASELINE_PATH), 'utf8')).nonTest,
    )[0];
    const code = "await e.find('o', { where: {} } as any);";
    assert(
      baselined === undefined || (await hits(code, baselined)) === 0,
      `a baselined path must be silent under the blocking config (${baselined})`,
    );
    assert(
      (await hits(code, 'packages/objectql/src/__selftest_not_baselined__.ts')) >= 1,
      'a non-baselined path must report',
    );
  }

  // The test-glob exclusion is real, and it is what the ratchet lifts.
  {
    const code = "await e.find('o', { where: {} } as any);";
    const blocking = new ESLint({
      cwd: repoRoot,
      overrideConfigFile: true,
      baseConfig: eslintConfig,
      allowInlineConfig: false,
    });
    // Counted, and the assertion below is `=== 0` — same reason as hits().
    const [result] = await lintTextStrict(blocking, code, {
      filePath: 'packages/objectql/src/__selftest__.test.ts',
      warnIgnored: false,
      gate: 'self-test fixture (blocking config)',
      repoRoot,
      onFatal: (report) => { failures.push(report); return []; },
    });
    const blocked = (result?.messages ?? []).filter((m) => m.ruleId === QUERY_OPTIONS_RULE_ID).length;
    assert(blocked === 0, 'a *.test.ts path must NOT be blocked by the rule (first cut is non-test)');
    assert(
      (await hits(code, 'packages/objectql/src/__selftest__.test.ts')) >= 1,
      'the same *.test.ts path MUST be counted once the ratchet lifts the test globs',
    );
  }

  assert(
    /4674/.test(QUERY_OPTIONS_ANY_MESSAGE) && /as unknown as/.test(QUERY_OPTIONS_ANY_MESSAGE),
    'the rule message must carry the #4674 cost and the sanctioned deliberate spelling',
  );

  // ── 2. The ratchet comparison, in both directions. ────────────────────────
  battery('2. The ratchet comparison, in both directions.');
  const base = { 'a.ts': 2, 'b.ts': 1 };
  const cases = [
    ['identical + ceiling met is clean', { baseline: base, current: { ...base }, testCeiling: 10, testSites: 10, addedBaselineKeys: [] }, 0],
    ['a new file fails', { baseline: base, current: { ...base, 'c.ts': 1 }, testCeiling: 10, testSites: 10, addedBaselineKeys: [] }, 1],
    ['growth in a baselined file fails', { baseline: base, current: { 'a.ts': 3, 'b.ts': 1 }, testCeiling: 10, testSites: 10, addedBaselineKeys: [] }, 1],
    ['a fall passes (one-sided)', { baseline: base, current: { 'a.ts': 1, 'b.ts': 1 }, testCeiling: 10, testSites: 10, addedBaselineKeys: [] }, 0],
    ['a cleaned/gone file passes (one-sided)', { baseline: base, current: { 'a.ts': 2 }, testCeiling: 10, testSites: 10, addedBaselineKeys: [] }, 0],
    ['growth still fails beside a fall elsewhere', { baseline: base, current: { 'a.ts': 1, 'b.ts': 2 }, testCeiling: 10, testSites: 10, addedBaselineKeys: [] }, 1],
    ['a key added to the baseline fails', { baseline: base, current: { ...base }, testCeiling: 10, testSites: 10, addedBaselineKeys: ['b.ts'] }, 1],
    ['test-surface growth fails', { baseline: base, current: { ...base }, testCeiling: 10, testSites: 11, addedBaselineKeys: [] }, 1],
    ['test-surface shrink passes (one-sided)', { baseline: base, current: { ...base }, testCeiling: 10, testSites: 9, addedBaselineKeys: [] }, 0],
  ];
  for (const [name, input, expected] of cases) {
    const got = diffRatchet(input).length;
    assert(got === expected, `diffRatchet: ${name} — expected ${expected} error(s), got ${got}`);
  }
  // The decrease direction's REPORT: every passing decrease prints one line.
  const downCases = [
    ['identical reports nothing', { baseline: base, current: { ...base }, testCeiling: 10, testSites: 10 }, 0],
    ['a fall is reported', { baseline: base, current: { 'a.ts': 1, 'b.ts': 1 }, testCeiling: 10, testSites: 10 }, 1],
    ['a cleaned/gone file is reported', { baseline: base, current: { 'a.ts': 2 }, testCeiling: 10, testSites: 10 }, 1],
    ['a test-surface shrink is reported', { baseline: base, current: { ...base }, testCeiling: 10, testSites: 9 }, 1],
    ['growth is not a decrease', { baseline: base, current: { 'a.ts': 3, 'b.ts': 1 }, testCeiling: 10, testSites: 11 }, 0],
  ];
  for (const [name, input, expected] of downCases) {
    const got = ratchetDownReport(input).length;
    assert(got === expected, `ratchetDownReport: ${name} — expected ${expected} line(s), got ${got}`);
  }
  assert(
    ratchetDownReport({ baseline: {}, current: {}, testCeiling: 10, testSites: 7 })[0]?.includes('licenses 3 new'),
    'ratchetDownReport: a test-surface shrink must name the headroom the stale ceiling licenses',
  );

  // ── 6. A dead scan is refused, not reported as a decrease (#26444). ──────
  battery('6. A dead scan is refused, not reported as a decrease (#26444).');
  {
    const onDisk = () => true;
    assert(unmeasuredBaselined(base, new Set(), onDisk).length === 2,
      'an EMPTY measurement with every baselined file still on disk must refuse every one');
    assert(unmeasuredBaselined(base, new Set(['a.ts']), onDisk).join(',') === 'b.ts',
      'a partial measurement must refuse only the file it lost');
    assert(unmeasuredBaselined(base, new Set(['a.ts']), (f) => f !== 'b.ts').length === 0,
      'a DELETED baselined file must not be refused — it is a decrease, and decreases pass');
    assert(unmeasuredBaselined(base, new Set(['a.ts', 'b.ts']), onDisk).length === 0,
      'a measured file must not be refused, whatever its count now');
    assert(testSurfaceCollapse({ testCeiling: 10, testSites: 0 }) !== null,
      'an EMPTY test surface under a non-zero ceiling must refuse');
    assert(testSurfaceCollapse({ testCeiling: 10, testSites: 1 }) === null,
      'a test surface that fell but still reads sites is a decrease, not a dead scan');
    assert(testSurfaceCollapse({ testCeiling: 0, testSites: 0 }) === null,
      'a ceiling --update already wrote down to zero must not refuse');
    assert(ruleIsOn({ rules: { [QUERY_OPTIONS_RULE_ID]: [2] } }) && !ruleIsOn({ rules: { [QUERY_OPTIONS_RULE_ID]: [0] } })
      && !ruleIsOn({ rules: {} }),
      'ruleIsOn must read a resolved severity: on for 2, off for 0 and for an absent rule');
  }

  // ── 3. The fatal-parse guard, in both directions (#10123). ───────────────
  //
  // ESLint does not throw on a file that will not parse: it returns the failure
  // as a message with no rule id, which matches neither count this gate keeps.
  // Before the guard such a file contributed zero sites and the gate printed
  // `✓ … holds`, so the harm is a QUIET GREEN — a case showing the guard silent
  // on today's (parseable) corpus would prove nothing at all. Both directions
  // are therefore driven through real ESLint output, and the fixture is a file
  // that genuinely does not parse rather than a hand-built message object.
  battery('3. The fatal-parse guard, in both directions (#10123).');
  {
    const [broken] = await lintTextUnguarded(eslint, 'export const x = (', {
      filePath: 'packages/objectql/src/__selftest_unparseable__.ts',
      warnIgnored: false,
      why: 'ground truth: what raw ESLint returns for a file that will not parse. '
        + 'Routing this through the guard would prove the guard with the guard.',
    });
    assert(
      (broken?.messages ?? []).some((m) => m.fatal),
      'ESLint must report an unparseable file as a fatal message — the premise of the guard',
    );
    assert(
      (broken?.messages ?? []).filter((m) => m.ruleId === QUERY_OPTIONS_RULE_ID).length === 0,
      'and that message must match no counted rule, which is exactly why it needs its own check',
    );

    const fatals = collectFatalMessages([broken], repoRoot);
    assert(fatals.length === 1, `the guard must collect the fatal (collected ${fatals.length})`);
    assert(
      fatals[0]?.file.endsWith('__selftest_unparseable__.ts') && /Parsing error/i.test(fatals[0]?.message ?? ''),
      `the collected fatal must name the file and the parse error (got ${JSON.stringify(fatals[0])})`,
    );

    const [parses] = await lintTextUnguarded(eslint, 'export const x = 1;', {
      filePath: 'packages/objectql/src/__selftest_parses__.ts',
      warnIgnored: false,
      why: 'ground truth, the other direction: the guard must stay silent on this one, '
        + 'so it has to reach collectFatalMessages() unfiltered.',
    });
    assert(
      collectFatalMessages([parses], repoRoot).length === 0,
      'a file that parses must produce no fatal — the guard must not fire on a healthy tree',
    );

    // The call site the gates actually use: it must refuse to hand back results
    // for a population it could not measure, and say which file broke.
    let reported = null;
    const refused = await lintFilesStrict({ lintFiles: async () => [broken] }, [LINT_TARGET], {
      gate: 'self-test',
      repoRoot,
      onFatal: (report) => { reported = report; return 'refused'; },
    });
    assert(refused === 'refused', 'lintFilesStrict must not return results when a file did not parse');
    assert(
      (reported ?? '').includes('__selftest_unparseable__.ts') && /Parsing error/i.test(reported ?? ''),
      `the failure text must name the file and the parse error (got: ${reported})`,
    );

    let fired = false;
    const passed = await lintFilesStrict({ lintFiles: async () => [parses] }, [LINT_TARGET], {
      gate: 'self-test',
      repoRoot,
      onFatal: () => { fired = true; },
    });
    assert(
      !fired && Array.isArray(passed) && passed.length === 1,
      'lintFilesStrict must pass the results through when every file parsed',
    );

    // The lintText twin, both ways (#10599). The source ban below is only
    // worth having if the spelling it forces actually guards, and a
    // pass-through that never checked would satisfy every source test in this
    // file while doing nothing — the exact shape #10123 was.
    {
      let textReported = null;
      let forwarded = null;
      const stubBroken = { lintText: async (_code, options) => { forwarded = options; return [broken]; } };
      const textRefused = await lintTextStrict(stubBroken, 'irrelevant', {
        filePath: 'packages/objectql/src/__selftest_unparseable__.ts',
        warnIgnored: false,
        gate: 'self-test',
        repoRoot,
        onFatal: (report) => { textReported = report; return 'refused'; },
      });
      assert(textRefused === 'refused', 'lintTextStrict must not return results when the text did not parse');
      assert(
        (textReported ?? '').includes('__selftest_unparseable__.ts') && /Parsing error/i.test(textReported ?? ''),
        `lintTextStrict's failure text must name the file and the parse error (got: ${textReported})`,
      );
      // The guard's own options must not reach ESLint: it rejects unknown keys,
      // so a leak here is a crash at every call site, not a silent oddity.
      assert(
        forwarded !== null
          && Object.keys(forwarded).sort().join(',') === 'filePath,warnIgnored',
        `lintTextStrict must forward only lintText's own options (forwarded ${JSON.stringify(forwarded)})`,
      );

      let textFired = false;
      const stubClean = { lintText: async () => [parses] };
      const textPassed = await lintTextStrict(stubClean, 'irrelevant', {
        gate: 'self-test',
        repoRoot,
        onFatal: () => { textFired = true; },
      });
      assert(
        !textFired && Array.isArray(textPassed) && textPassed.length === 1,
        'lintTextStrict must pass the results through when the text parsed',
      );

      // And the declaration is a declaration: an undeclared escape is a throw,
      // not a quiet pass. An escape hatch nobody has to name is just the bare
      // call with extra steps.
      let threw = null;
      try {
        await lintTextUnguarded(stubClean, 'irrelevant', { filePath: 'x.ts' });
      } catch (err) { threw = err; }
      assert(
        threw instanceof TypeError && /requires `why`/.test(threw?.message ?? ''),
        `lintTextUnguarded must refuse an undeclared call (threw: ${threw?.message ?? 'nothing'})`,
      );

      // The `lintFiles` twin, same bargain (#10625). It exists because the
      // bans now reach a gate's whole import closure, and the closure module
      // that lints raw for a real reason needs the same way to say so a gate
      // has. If it can be called without naming one, it is not a declaration.
      let filesThrew = null;
      try {
        await lintFilesUnguarded({ lintFiles: async () => [parses] }, [LINT_TARGET], {});
      } catch (err) { filesThrew = err; }
      assert(
        filesThrew instanceof TypeError && /requires `why`/.test(filesThrew?.message ?? ''),
        `lintFilesUnguarded must refuse an undeclared call (threw: ${filesThrew?.message ?? 'nothing'})`,
      );
      const declared = await lintFilesUnguarded({ lintFiles: async () => [broken] }, [LINT_TARGET], {
        why: 'self-test: proves a declared call passes the fatal STRAIGHT through',
      });
      assert(
        Array.isArray(declared) && declared.length === 1 && declared[0] === broken,
        'lintFilesUnguarded must return what ESLint returned, fatals and all — it adds no behaviour',
      );
    }

    // A guard imported once is not a guard still called — proved in both
    // directions over the fixtures above, because the live-tree call that
    // follows can only ever confirm the direction this tree is already in.
    for (const [name, lines, expected] of GUARD_ADOPTION_CASES) {
      const problems = guardAdoptionProblems('scripts/__adoption_fixture__.mjs', lines.join('\n'));
      assert(
        problems.length === expected.length && expected.every((e) => problems.some((p) => p.includes(e))),
        `guard adoption, ${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(problems)}`,
      );
    }

    // The same sentence about the FILES the tests are applied to (#10625).
    // Every case above is one file's text; a measurement moved into a sibling
    // module is invisible to all four of them, so the population is walked
    // rather than listed — and that walk gets asserted in both directions for
    // the same reason the tests themselves do.
    for (const [name, files, expected] of GUARD_CLOSURE_CASES) {
      const problems = checkGuardAdoption('/__fixture_root__', {
        gates: [FAKE_GATE],
        readFile: (file) => {
          const lines = files[file];
          if (lines === undefined) throw new Error(`ENOENT: ${file}`);
          return lines.join('\n');
        },
      });
      assert(
        problems.length === expected.length &&
          expected.every((needles) => problems.some((p) => needles.every((n) => p.includes(n)))),
        `guard closure, ${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(problems)}`,
      );
    }

    // And the live tree. This is also the only coverage of the OTHER gate's
    // call site: `pnpm check:slot-lookup` ships a `--self-test` of its own
    // (#12052) but does not repeat this adoption walk, and CI runs this one
    // ahead of either gate.
    for (const problem of checkGuardAdoption(repoRoot)) assert(false, problem);
  }

  // -- 5. Parser headroom: the population's deepest file must actually PARSE. --
  //
  // The fatal guard above makes an unparseable file LOUD. This makes it not
  // happen. Both gates lint in-process, so neither inherits the `--stack-size`
  // the root `lint` script puts on ESLint's CLI entry, and #10449 is what that
  // gap costs: `packages/spec/src/migrations/registry.ts` stopped parsing on
  // the default V8 stack, so both gates started failing on a file the author
  // never touched -- INTERMITTENTLY, because the verdict depends on the other
  // files in the same run, which is what let every red be re-run away as a
  // flake for a day.
  //
  // ⭐ Why this asserts a PARSE and not a number. `registry.ts` is an ADR-0087
  // D3 forever artifact that gains a step per breaking protocol major, so its
  // AST depth only ever rises. A pinned depth or a pinned minimum stack would
  // be true today and quietly wrong at the next major -- the same defect
  // arriving a fourth time. Asking "does the file the gate must read still read
  // at the headroom the gate actually has" re-measures the real question every
  // run and cannot expire.
  //
  // And it is an EARLY warning, not a restatement of the gate: measured on the
  // tree that filed #10449, this single-file parse failed 10/10 runs at the
  // default stack while the gates' own whole-population runs failed 2/14. The
  // narrow scope is the worst case, so this trips a full margin before the
  // population run starts reddening other people's PRs.
  battery('5. Parser headroom: the population\'s deepest file must actually PARSE.');
  {
    assert(
      stackRearmPlan({ execArgv: [], env: {}, flagSupported: true }).rearm === true,
      'a plain run must re-exec itself with parser headroom',
    );
    assert(
      stackRearmPlan({ execArgv: [STACK_FLAG], env: {}, flagSupported: true }).rearm === false,
      'a run that already carries --stack-size must not re-exec again',
    );
    assert(
      stackRearmPlan({ execArgv: [], env: { [STACK_REARM_GUARD]: '1' }, flagSupported: true }).rearm === false,
      'the guard variable must stop a second re-exec -- otherwise a rearm is a spawn loop',
    );
    assert(
      stackRearmPlan({ execArgv: [], env: {}, flagSupported: false }).rearm === false,
      'a node that rejects the flag must degrade, not spawn a child that cannot start',
    );

    // The flag is on THIS process, so what follows is measured with the
    // headroom rather than merely alongside a flag on some command line.
    assert(
      process.execArgv.some((a) => a.startsWith('--stack-size')),
      `this self-test is running without --stack-size (execArgv: ${JSON.stringify(process.execArgv)}). ` +
      'ensureStackHeadroom() did not re-exec, so the parse proved below is not the one the gate gets.',
    );

    // Above the OS thread stack V8 runs off the real stack and SIGSEGVs instead
    // of throwing a clean RangeError, so headroom that crosses it converts a
    // loud gate into a crash. Read the real limit rather than pinning one.
    const osStackKb = osThreadStackKb();
    if (osStackKb !== null) {
      assert(
        PARSER_STACK_SIZE_KB < osStackKb,
        `PARSER_STACK_SIZE_KB (${PARSER_STACK_SIZE_KB}) is not below this machine's ` +
        `thread stack (ulimit -s = ${osStackKb} KB). At or above it V8 SIGSEGVs instead of ` +
        'throwing, which turns every parse failure into an unexplained crash.',
      );
    }

    const canaryFatals = await canaryParseFailures(eslint, { repoRoot });
    assert(canaryFatals.length === 0, formatCanaryFailure(canaryFatals));

    // Importing the headroom module is not arming it, and a gate that quietly
    // stopped arming it looks exactly like one that never lost the flag.
    for (const problem of checkHeadroomAdoption(repoRoot)) assert(false, problem);
  }

  // A missing config block must ABORT, never report clean.
  assert(eslintConfig.some(carriesRule), 'the config must carry the query-options rule');

  // ── The floor: every declared battery RAN, and ran its cases (#13489) ───
  //
  // Evaluated after every battery has had its chance and BEFORE the verdict, so
  // the success line below can only be printed by a run in which the set of
  // batteries that registered assertions EQUALS the set declared. A set
  // difference names WHICH battery stopped; a count says only that something did.
  const floorFailure = (message) => {
    failures.push(message);
  };
  const declaredBatteries = Object.keys(SELF_TEST_BATTERIES);
  let floorBreached = false;
  if (declaredBatteries.length < SELF_TEST_BATTERY_FLOOR) {
    floorBreached = true;
    floorFailure(
      `SELF_TEST_BATTERIES declares ${declaredBatteries.length} batteries, below the pinned ` +
        `${SELF_TEST_BATTERY_FLOOR} — a battery deleted from the roster takes its own floor with it.`,
    );
  }
  for (const [name, count] of seen) {
    if (declaredBatteries.includes(name)) continue;
    floorBreached = true;
    floorFailure(
      `self-test battery "${name}" registered ${count} case(s) but is not declared in ` +
        'SELF_TEST_BATTERIES — an assertion attributed to no declared battery is one nothing floors.',
    );
  }
  for (const name of declaredBatteries) {
    const count = seen.get(name) ?? 0;
    if (count >= SELF_TEST_BATTERIES[name]) continue;
    floorBreached = true;
    floorFailure(
      count === 0
        ? `self-test battery "${name}" DID NOT RUN — 0 cases registered, ${SELF_TEST_BATTERIES[name]} pinned. ` +
          'The verdict below would have claimed those cases hold.'
        : `self-test battery "${name}" registered ${count} case(s), below its pinned floor of ` +
          `${SELF_TEST_BATTERIES[name]} — cases that used to run no longer do.`,
    );
  }
  if (floorBreached) {
    floorFailure(
      'A battery at or below its floor means cases STOPPED RUNNING — the battery is the bug, not the ' +
        'number. Find what stopped registering (an early return, a deleted block, a guard that now ' +
        'skips) and restore it.',
    );
  }
  if (failures.length > 0) {
    console.error(`✗ self-test (${failures.length} failure(s)):\n`);
    for (const f of failures) console.error(`  • ${f}`);
    process.exit(1);
  }
  console.log(
    `✓ self-test: ${reports.length} reporting shape(s), ${silent.length} silent counterpart(s), ` +
    `grandfathering + test-glob channels proved in both directions, ${cases.length} ratchet case(s), ` +
    `fatal-parse guard proved both ways over real ESLint output, every counted lint call in both ` +
    `gates AND in the closures they import routed through it (adoption proved both ways over ` +
    `${GUARD_ADOPTION_CASES.length} synthetic gate source(s), files AND text, and the closure walk ` +
    `over ${GUARD_CLOSURE_CASES.length} synthetic tree(s)), ` +
    `and ${HEADROOM_CANARY_FILE} parses at --stack-size=${PARSER_STACK_SIZE_KB} through this gate's own channel.`,
  );

  return SELF_TEST_VERDICT;
}

// ---------------------------------------------------------------------------
// main

async function main() {
  if (!eslintConfig.some(carriesRule)) {
    console.error(
      `check-query-options-erasure-ratchet: no config block carries \`${QUERY_OPTIONS_RULE_ID}\`.\n` +
      'The rule was renamed or removed without updating QUERY_OPTIONS_RULE_ID — refusing\n' +
      'to report "clean" for a rule that is no longer being measured.',
    );
    process.exit(2);
  }

  const update = process.argv.includes('--update');
  const baselineFile = JSON.parse(readFileSync(resolve(repoRoot, BASELINE_PATH), 'utf8'));
  const baseline = baselineFile.nonTest ?? {};
  const testCeiling = baselineFile.testSurface?.sites;

  if (typeof testCeiling !== 'number' && !update) {
    console.error(
      `check-query-options-erasure-ratchet: ${BASELINE_PATH} has no numeric ` +
      '`testSurface.sites`. Refusing to report clean with half the surface unmeasured.',
    );
    process.exit(2);
  }

  // Two runs, one per population. The split is done by ESLint against the very
  // globs the rule uses, so there is no second definition of "is this a test
  // file" for the two halves to drift apart on.
  const nonTestRun = await measure(new Set(Object.keys(baseline)));
  const nonTest = sortKeys(nonTestRun.counts);
  const everything = sortKeys(
    (await measure(new Set([...Object.keys(baseline), ...QUERY_OPTIONS_TEST_GLOBS]))).counts,
  );
  const testOnly = sortKeys(
    Object.fromEntries(Object.entries(everything).filter(([file]) => !(file in nonTest))),
  );
  const testSites = sum(testOnly);

  if (update) {
    const next = {
      ...baselineFile,
      nonTest,
      testSurface: { ...(baselineFile.testSurface ?? {}), sites: testSites },
    };
    writeFileSync(resolve(repoRoot, BASELINE_PATH), JSON.stringify(next, null, 2) + '\n');
    console.log(
      `query-options-erasure baseline updated: ${sum(nonTest)} non-test site(s) in ` +
      `${Object.keys(nonTest).length} file(s); test surface ${testSites} site(s) in ` +
      `${Object.keys(testOnly).length} file(s).`,
    );
    process.exit(0);
  }

  const unmeasured = unmeasuredBaselined(baseline, nonTestRun.measured);
  if (unmeasured.length > 0) {
    console.error(
      `check-query-options-erasure-ratchet: ${unmeasured.length} baselined file(s) are still on disk ` +
      `but the rule did not run on them this time:\n${unmeasured.map((f) => `  ${f}`).join('\n')}\n` +
      'Either ESLint did not lint them or their `ignores` entry was not lifted. Since the ratchet\n' +
      'went one-sided (#26444) a file that drops out of the measurement would otherwise pass as a\n' +
      'decrease — refusing rather than reporting a sweep that never happened.',
    );
    process.exit(2);
  }
  const collapse = testSurfaceCollapse({ testCeiling, testSites });
  if (collapse !== null) {
    console.error(collapse);
    process.exit(2);
  }

  const monotonicity = baselineKeysAddedSinceMergeBase(Object.keys(baseline));
  const errors = diffRatchet({
    baseline,
    current: nonTest,
    testCeiling,
    testSites,
    addedBaselineKeys: monotonicity?.added ?? [],
  });
  const down = ratchetDownReport({ baseline, current: nonTest, testCeiling, testSites });
  if (down.length > 0) {
    console.log(`↓ query-options-erasure ratchet: ${down.length} decrease(s) (passing, reported):`);
    for (const line of down) console.log(`  • ${line}`);
  }

  if (errors.length > 0) {
    console.error(`✗ query-options-erasure ratchet (${errors.length} problem(s)):\n`);
    for (const e of errors) console.error(`  • ${e}`);
    console.error(
      `\nUnswept: ${sum(nonTest)} non-test site(s) in ${Object.keys(nonTest).length} file(s), ` +
      `plus ${testSites} in test code. Sweeping is a separate batch — part of the residual ` +
      `needs a boundary type WRITTEN (objectql's \`hookContext.input.options\`, the metadata ` +
      `loader's query bag), not the assertion deleted. See issue #4918.`,
    );
    process.exit(1);
  }

  console.log(
    `✓ query-options-erasure ratchet holds: ${sum(nonTest)} unswept non-test site(s) in ` +
    `${Object.keys(nonTest).length} file(s), none new, and every file measured parsed. ` +
    `Every other non-test file under packages/ is covered by \`pnpm lint\`.`,
  );
  console.log(
    `  test surface: ${testSites} site(s) in ${Object.keys(testOnly).length} file(s) — ` +
    `${testSites === testCeiling ? 'at the ceiling' : `under the ceiling of ${testCeiling}`}, outside the blocking rule by the #4918 triage (a rejection test must be able ` +
    `to build off-contract input).`,
  );
  console.log(
    monotonicity
      ? `  baseline key set verified against ${monotonicity.base}: no files added.`
      : `  NOT verified: could not read the baseline at the merge base with main (no git, ` +
        `shallow clone, or the baseline is new here), so "no files added" is unchecked this run.`,
  );
}

// The dispatch, behind the same predicate. This module exports `diffRatchet`, `ratchetDownReport`,
// `measure` and the baseline helpers; unguarded, importing one of them ran two
// full ESLint passes over packages/** inside the importer.
if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    if ((await selfTest()) !== SELF_TEST_VERDICT) {
      console.error(
        '\n✗ check-query-options-erasure-ratchet self-test: selfTest() returned without reaching its verdict,\n'
          + 'so no success line was printed. Exiting 0 here would report a self-test\n'
          + 'that never finished as a self-test that passed.\n',
      );
      process.exit(1);
    }
    process.exit(0);
  }
  await main();
}
