// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * dist-freshness.ts — the precondition `build-api-surface.ts` had written down
 * in prose and enforced nowhere (#7122).
 *
 * ## The failure this refuses
 *
 * `gen:api-surface` reads the BUILT `dist/*.d.ts`. Its docblock has always said
 * "run after `pnpm --filter @objectstack/spec build`", and nothing checked it.
 * On a stale dist the generator does not fail — it emits a plausible baseline
 * with every export added since the last build MISSING, and by that generator's
 * own rule a removed export is a BREAKING change:
 *
 *   1. stale dist  ⇒  `gen:api-surface` writes a baseline missing a live export;
 *   2. `check:api-surface` then compares that baseline against THE SAME stale
 *      dist and passes;
 *   3. the deletion rides into an unrelated PR where no reviewer reads
 *      `api-surface/contracts.json`, and the next honest regeneration re-adds
 *      the line — reading as an ADDITION rather than as a repair.
 *
 * Green at every step. #7122 measured it: a dist built from a base 24 commits
 * behind `origin/main` deleted `JobRunOutcome (interface)` from
 * `api-surface/contracts.json` while `JobRunOutcome` was a live export the whole
 * time. #4687 is the same trap landing unnoticed, caught only by diffing the
 * generated files against `main`. AGENTS.md §9 records the class.
 *
 * So the answer is a REFUSAL, in both modes, and a wrong baseline is worse than
 * no baseline. `--check` is included deliberately: a check that reports "surface
 * unchanged" against a build nobody made is a FALSE GREEN on exactly the export
 * change the gate exists to catch, and it is the step that lets CI agree with a
 * laundered removal.
 *
 * ## Why the guard lives in the GENERATOR and not in its callers
 *
 * It already lived in two callers and neither covers the path #7122 took:
 * `check:generated --fix` refuses `readsDist` generators on a stale dist, and
 * `scripts/check-regen-pending.mjs` refuses them at pre-commit. Running
 * `pnpm --filter @objectstack/spec gen:api-surface` (or `check:api-surface`)
 * directly — which is what the reporter did, what AGENTS.md tells you to do
 * after changing an export, and what lint.yml runs — reaches neither.
 *
 * `build-docs.ts` already made this exact move one artifact over (#4723): it
 * carries `schemaTreeIsStale` itself "so EVERY caller is covered rather than
 * this one". Same shape, same reason.
 *
 * ## Why the mtime rule CONVICTS, and what may acquit
 *
 * #7122 suggested REPLACING the mtime rule with the content stamp that
 * `scripts/check-dev-prereqs.mjs` writes. Measured, that swap is wrong FOR THIS
 * CONSUMER, in the dangerous direction, and it stays rejected:
 *
 *   - `dist/.build-input-hash` is written by `packages/spec`'s build
 *     unconditionally, INCLUDING under `OS_SKIP_DTS=1` — that build emits JS,
 *     leaves whatever `.d.ts` was there before, and stamps anyway.
 *     check-dev-prereqs.mjs lists this as a known FALSE GREEN and names this
 *     gate as the one it breaks; AGENTS.md §"Added or removed a `packages/spec`
 *     export?" says the same in the other direction ("skips exactly the artifact
 *     the gate inspects, and the check passes locally while failing in CI").
 *   - `distIsStale` keys on `dist/**` + `.d.ts` mtimes against `src/**` + `.ts`
 *     — the artifact this generator actually consumes — so it catches the
 *     `OS_SKIP_DTS=1` shape as well as #7122's rebase-behind-the-dist shape,
 *     and it sees the hand-edited dist and the toolchain change no digest can.
 *   - It is also the rule the other three consumers already read, so this adds
 *     no second notion of "is packages/spec/dist current"; a second copy drifts,
 *     and the direction it drifts in is the one that writes a confident wrong
 *     baseline (#4675).
 *
 * What mtimes cannot see is a rewrite that left the BYTES alone, and #14985
 * measured the cost of that blind spot. A `git merge` re-checks-out an unchanged
 * `src/**` file, bumping its mtime; the build that follows correctly does not
 * run (turbo's cache hashes content — measured `>>> FULL TURBO`, 56ms) and
 * rewrites nothing; every `dist/` mtime stays where the previous build left it,
 * and this guard refuses a dist that is exactly current. The remedy on offer was
 * a full rebuild, minutes long and under the shared verify lock, of an artifact
 * that needed none — and the refusal named `OS_SKIP_DTS` as the cause, which it
 * was not.
 *
 * So the mtime rule keeps its power to CONVICT and gains one way to be answered:
 * `dist/.build-input-hash-dts`, a sibling stamp written only by a build that
 * really emitted declarations (`--stamp` skips it under `OS_SKIP_DTS=1`). When
 * its digest equals the inputs on disk, the declarations demonstrably describe
 * these sources. That evidence may only ACQUIT — absent or unreadable leaves the
 * refusal standing — so the change cannot turn a pass into a refusal, and #7122's
 * shape still convicts because its stamp is the other file.
 *
 * The `dist/.build-input-hash` stamp's own strength — content, not mtime (#5864)
 * — is unchanged and still guards `pnpm dev`; it is simply not the file this
 * reads.
 *
 * ## Why the caller names ITSELF, and why that is not a third `mode` (#7181)
 *
 * #7181 adopted this in three more dist-reading gates and asked whether `mode`
 * wants a third value. Measured against the code, it does not: `mode` is read in
 * exactly two places, and only one of them is about semantics.
 *
 *   - the DAMAGE sentence — "writing a wrong baseline" vs "agreeing with one".
 *     Those are the only two things a dist reader does, and all four call sites
 *     land in one of them (`check:dual-source-exports --update` regenerates a
 *     tracked baseline and is `generate`-shaped; the rest are `check`-shaped).
 *   - the RE-RUN command, which used to be spelled `${gen|check}:api-surface` by
 *     hand. That is not a semantic difference at all — it is the caller's own
 *     name, and hardcoding it made three adopted gates print a fourth gate's.
 *
 * A third value would therefore have to mean "check-shaped, but print a different
 * command", i.e. text wearing a semantic label — and it would still be wrong for
 * the fifth caller. So the name is a REQUIRED argument instead: the compiler makes
 * every new caller state how to re-run itself, and there is no default to inherit
 * the wrong gate's identity from. `--update` above is the reason it is a full
 * command string rather than an npm script name — that path is not reachable
 * through one.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  bundlesAreStale,
  declarationStamp,
  distIsStale,
} from '../../../../scripts/check-regen-pending.mjs';

/** What the generator is about to do, so the refusal can name the real damage. */
export type DistReadMode = 'generate' | 'check';

/**
 * A `packages/<path>` display label for `pkgDir`, derived from the path
 * itself rather than assumed — the refusal text used to hardcode
 * `packages/spec` unconditionally, which misnamed the stale package for
 * every non-spec caller (#11250; `check:skill-examples` became the first
 * real one, adopting this for `packages/client` / `packages/client-react`
 * in #10969).
 *
 * Finds the LAST `packages` path segment and takes EVERYTHING after it. The
 * workspace nests some packages one directory down (`packages/drivers/*`,
 * `packages/services/*`), and taking only the next segment named the group
 * directory: a stale `packages/drivers/driver-sql` would be reported as
 * `packages/drivers`, a path that holds no `src` and no `dist` (#31112).
 *
 * "Last", so a path with an ancestor directory also named `packages`
 * (`.../packages/foo/packages/bar`) still names the package itself (`bar`)
 * rather than the misleading earlier match.
 *
 * Falls back to the raw `pkgDir` when the shape doesn't match at all (no
 * `packages` segment, or nothing after it) — a raw path is uglier than a
 * clean label, but it is still the TRUE location, whereas a hardcoded
 * `packages/spec` from a `pkgDir` this rule failed to parse would be a wrong
 * one dressed as a right one.
 */
export function packageDirLabel(pkgDir: string): string {
  const segments = pkgDir.split(/[\\/]+/).filter(Boolean);
  const idx = segments.lastIndexOf('packages');
  if (idx === -1 || idx === segments.length - 1) return pkgDir;
  return `packages/${segments.slice(idx + 1).join('/')}`;
}

/**
 * The package's own declared `package.json#name` — what `pnpm --filter`
 * actually resolves against, which is why the build-remedy line needs THIS
 * and not `packageDirLabel` above (a directory label like `packages/client`
 * is not a valid `--filter` argument; the published name is
 * `@objectstack/client`).
 *
 * Read defensively: a missing or unparsable `package.json` falls back to the
 * directory label. That fallback command will not resolve either, but it is
 * no worse than the pre-fix behaviour (which unconditionally printed
 * `@objectstack/spec` regardless of `pkgDir`) and it stays legible rather
 * than throwing out of a diagnostic path.
 */
function packageName(pkgDir: string): string {
  try {
    const parsed = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as {
      name?: unknown;
    };
    if (typeof parsed.name === 'string' && parsed.name.length > 0) return parsed.name;
  } catch {
    // Falls through to the directory-label fallback below — unreadable or
    // unparsable package.json is not fatal to a diagnostic message.
  }
  return packageDirLabel(pkgDir);
}

export type DistFreshness =
  | { fresh: true }
  | { fresh: false; state: 'missing' | 'stale'; message: string };

/**
 * Does `dist` hold any declaration at all?
 *
 * Only ever used to pick the right SENTENCE — "missing" and "stale" are one
 * refusal with two causes and two different fixes to suggest. The freshness
 * verdict itself is never decided here; that stays in the one shared rule.
 *
 * A dist with JS and no `.d.ts` is the `OS_SKIP_DTS=1`-on-a-virgin-tree shape,
 * and it reads as missing rather than stale because that is what it is.
 */
function hasFileMatching(dir: string, pred: (name: string) => boolean, depth = 0): boolean {
  if (depth > 12 || !existsSync(dir)) return false;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const child = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (hasFileMatching(child, pred, depth + 1)) return true;
    } else if (pred(entry.name)) return true;
  }
  return false;
}

function hasDeclarations(dir: string): boolean {
  return hasFileMatching(dir, (name) => name.endsWith('.d.ts'));
}

/**
 * The precondition, as data: may this run read `<pkgDir>/dist` and believe it?
 *
 * Returns the verdict rather than exiting so the rule and its wording can be
 * driven from a test in both directions — a guard only ever observed green is
 * indistinguishable from one that matches nothing (#4690).
 *
 * @param mode  what this run would do with the dist — see `DistReadMode`.
 * @param rerun the exact command that re-runs THIS caller after the build, e.g.
 *   `pnpm --filter @objectstack/spec check:exported-any`. Required on purpose:
 *   a default would hand a new caller the previous gate's identity, which is the
 *   defect #7181 was filed for (three gates printing `check:api-surface`).
 */
export function inspectDistFreshness(
  pkgDir: string,
  mode: DistReadMode,
  rerun: string,
): DistFreshness {
  if (!distIsStale(pkgDir)) return { fresh: true };

  const state: 'missing' | 'stale' = hasDeclarations(join(pkgDir, 'dist')) ? 'stale' : 'missing';

  const damage =
    mode === 'generate'
      ? `Regenerating now would WRITE a baseline describing a build that no longer matches src:\n` +
        `   every export added since that build reads as a REMOVAL, and this generator's own rule\n` +
        `   calls a removed export a BREAKING change. The wrong baseline is then self-consistent —\n` +
        `   the checking half compares it against the same stale dist and passes (#7122, #4687).`
      : `A verdict now would be computed against a build that no longer matches src, so this\n` +
        `   check would reach its conclusion without ever reading the declarations under test —\n` +
        `   a FALSE GREEN on exactly the change it exists to catch (#7122).`;

  const label = packageDirLabel(pkgDir);
  // Which of the three stale causes this is. Recomputed rather than threaded out
  // of `distIsStale` because the boolean is the rule's whole contract and the
  // wording is this file's; the second digest costs ~30ms and is spent only on
  // the refusal path — the one that used to prescribe a multi-minute rebuild.
  const stamp = state === 'stale' ? declarationStamp(pkgDir) : { state: 'unstamped' as const };
  const digests =
    'recorded' in stamp && stamp.recorded && stamp.actual
      ? `\n   recorded ${stamp.recorded.slice(0, 16)}… · ${label}/src now hashes to ${stamp.actual.slice(0, 16)}…`
      : '';
  const cause =
    state === 'missing'
      ? `${label}/dist holds no .d.ts declarations — the package is not built (or was built\n` +
        `   with OS_SKIP_DTS=1, which emits JS and skips exactly the artifact this reads).`
      : stamp.state === 'mismatch'
        ? `${label}/dist/**/*.d.ts describe DIFFERENT sources than the ones on disk. The last\n` +
          `   build that emitted declarations recorded a build-input digest in\n` +
          `   ${label}/dist/.build-input-hash-dts, and ${label}/src no longer hashes to it — so this\n` +
          `   is a real content change, not a timestamp artefact.${digests}`
        : stamp.state === 'unstamped'
          ? `${label}/dist/**/*.d.ts is OLDER than ${label}/src, and ${label}/dist/.build-input-hash-dts\n` +
            `   is absent or unreadable, so there is nothing to check that timestamp against. Either\n` +
            `   this dist predates that stamp, or the build that wrote it ran with OS_SKIP_DTS=1 and\n` +
            `   never emitted declarations. One real build settles it and records the stamp, after\n` +
            `   which a re-checkout that only bumps mtimes stops being refused.`
          : // `match` while still refusing: the freshness rule and this wording
            // read the tree at two different instants, so a build that landed
            // between them arrives here. Say only what was measured — claiming
            // a missing stamp that is right there is the wrong-cause defect
            // #14985 was filed for, one branch over.
            `${label}/dist/**/*.d.ts is OLDER than ${label}/src, while\n` +
            `   ${label}/dist/.build-input-hash-dts matches those sources. The tree moved between the\n` +
            `   two readings — most likely a build finished alongside this one. Re-run this check.`;

  return {
    fresh: false,
    state,
    message:
      `\n❌ ${cause}\n\n` +
      `   ${damage}\n\n` +
      `   Build first, then re-run:\n\n` +
      `     pnpm --filter ${packageName(pkgDir)} build\n` +
      `     ${rerun}\n\n` +
      `   (Build THAT package directly — a repo-wide \`pnpm build\` may be a turbo cache hit that\n` +
      `   rewrites nothing. And do NOT use OS_SKIP_DTS=1 for this one — AGENTS.md §9 names it as\n` +
      `   the flag that emits JS and skips exactly the declarations this reads.)`,
  };
}

/**
 * The same precondition for the OTHER half of `dist` — the emitted JS bundles.
 *
 * ## Why this is a second axis and not a second copy
 *
 * `inspectDistFreshness` above measures `dist/**\/*.d.ts`. `dist/<entry>/index.mjs`
 * is a different artifact produced by a different pass, and the two can disagree
 * in BOTH directions (the rule's own docblock in
 * `scripts/check-regen-pending.mjs` has the measurement):
 *
 *   - `BUILD_DTS=true tsup` refreshes declarations and re-emits no bundle, so a
 *     `.d.ts`-fresh tree can hold bundles older than the edit under test;
 *   - `OS_SKIP_DTS=1` emits fresh bundles and skips declarations, so a
 *     `.d.ts`-stale tree can hold bundles that are exactly current.
 *
 * A bundle reader that asked the `.d.ts` question would therefore be capable of
 * believing a stale bundle (direction one) while refusing a current one
 * (direction two). So the axes are separate — but they live in ONE home, this
 * file, so the next bundle-reading gate finds them together rather than
 * inventing a third notion of "is packages/spec/dist current".
 *
 * ## Why the refusal, and not a skip
 *
 * #10199's gate asserts that a declared browser-reachable entry links no zod. On
 * an unbuilt or stale tree the honest answer is NOT MEASURED, and the two
 * failure shapes are the ones #4690 named: a missing `dist` makes "no zod link
 * found" and "no bundle read" the same green, and a stale `dist` makes the
 * verdict describe a build that predates the import someone just added — a false
 * green on precisely the change the gate exists to catch. Both are refusals.
 *
 * @param mode  what this run would do with the bundles — see `DistReadMode`.
 * @param rerun the exact command that re-runs THIS caller after the build.
 */
export function inspectBundleFreshness(
  pkgDir: string,
  mode: DistReadMode,
  rerun: string,
): DistFreshness {
  if (!bundlesAreStale(pkgDir)) return { fresh: true };

  const state: 'missing' | 'stale' = hasFileMatching(
    join(pkgDir, 'dist'),
    (name) => name.endsWith('.mjs') || name.endsWith('.js'),
  )
    ? 'stale'
    : 'missing';

  const damage =
    mode === 'generate'
      ? `Regenerating now would WRITE a ledger describing bundles that no longer match src.`
      : `A verdict now would be computed against bundles that no longer match src, so this\n` +
        `   check would reach its conclusion without ever reading the module graph under test —\n` +
        `   NOT MEASURED reported as if it were measured and clean (#4690).`;

  const label = packageDirLabel(pkgDir);
  const cause =
    state === 'missing'
      ? `${label}/dist holds no .mjs/.js bundles — the package is not built. This gate reads\n` +
        `   the module a consumer's import actually loads, so there is nothing here to read.`
      : `${label}/dist's .mjs/.js bundles are OLDER than ${label}/src (or than\n` +
        `   tsup.config.ts, which decides the entries, the externals and whether entries are\n` +
        `   self-contained). The bundles on disk predate the sources.`;

  return {
    fresh: false,
    state,
    message:
      `\n❌ ${cause}\n\n` +
      `   ${damage}\n\n` +
      `   Build first, then re-run:\n\n` +
      `     pnpm --filter ${packageName(pkgDir)} build\n` +
      `     ${rerun}\n\n` +
      `   (OS_SKIP_DTS=1 is fine for THIS gate — it still emits every bundle this reads. It is\n` +
      `   the .d.ts-reading gates next door that it blinds.)`,
  };
}

// ── The exit code a dist-precondition refusal answers with (#19227) ──────────

/**
 * PREREQUISITE NOT MET — the code every refusal composed here exits with.
 *
 * ## Why this constant exists at all
 *
 * The five gates that adopted the precondition above all spelled their refusal
 * `process.exit(1)` — the number a REAL FINDING uses. At the only place a
 * caller looks, "this tree is wrong" and "I could not read the tree" were the
 * same reading, and the cost is not cosmetic: `scripts/pm/dispatch-gates.mjs
 * --ran` derives its NOT-MEASURED class from the recorded exit code and counts
 * anything else as a family that RAN, so a gate that refused before its first
 * `.d.ts` read was reconciled as coverage the round did not have.
 *
 * ## Why 3, and why the value is hand-carried rather than imported
 *
 * 3 is this repo's declared vocabulary for these two words:
 * `scripts/import-prerequisite.mjs:250` declares
 * `export const EXIT_PREREQUISITE_NOT_MET = 3` and argues the case at length in
 * its own docblock — that file is the authority, and it is NOT re-decided here.
 *
 * It is not IMPORTED from there for two measured reasons, and neither is a
 * preference:
 *
 *   - that module is a dependency LOADER. Its frame (`requireDependency`,
 *     `requireDefaultExport`) answers "can this gate import the package it
 *     names?"; a stale `dist` is a different prerequisite reached a different
 *     way, so adopting the frame would drag in machinery that has nothing to
 *     say here while adopting none of the part that fits.
 *   - `scripts/import-prerequisite.d.mts` is PARTIAL BY DESIGN and declares
 *     only the two loaders — its own header says the exit-code constants are
 *     deliberately omitted — so a TypeScript consumer importing this name gets
 *     TS2305 until that declaration mirror is extended, which is a root-tree
 *     edit outside this change's surface.
 *
 * What keeps the two in step is a pin on each side: that module's `--self-test`
 * asserts `EXIT_PREREQUISITE_NOT_MET === 3`, and `dist-freshness.test.ts` pins
 * this one to the same value and to being distinct from `EXIT_FINDINGS`. ⛔ Do
 * not "simplify" either pin away — a second declaration whose value nothing
 * asserts is how the vocabulary forks.
 */
export const EXIT_PREREQUISITE_NOT_MET = 3;

/**
 * A gate's real verdict, named here only so the refusal text can say which code
 * it is distinct FROM. Mirrors `scripts/import-prerequisite.mjs`'s constant of
 * the same name; ⛔ nothing in this file ever exits with it.
 */
export const EXIT_FINDINGS = 1;

/**
 * The refusal a dist-reading gate prints, in the shape the rest of the fleet
 * already prints it.
 *
 * `<gate>: PREREQUISITE NOT MET — …` is not decoration: `check-dts-closure`,
 * `check-dual-build-cjs-loads`, `check-i18n-bundles`, `check-i18n-coverage` and
 * `check-closing-target-claim` all emit that exact phrase, so a reader (or a
 * `grep` over a CI log) finds this refusal beside its siblings instead of
 * having to know that `packages/spec` words the same event differently. The
 * verdict's own `message` — the cause, the damage and the two-line build remedy
 * — is passed through BYTE FOR BYTE; this only wraps it.
 *
 * The closing paragraph is the half the number alone cannot carry: a reader who
 * sees a non-zero code and no sentence has no way to learn that nothing was
 * measured, which is the whole defect #19227 names.
 *
 * The second argument arm exists because one adopter's build prerequisite is
 * not an `inspectDistFreshness` verdict at all: `check:skill-examples` ALSO
 * refuses a self-package whose `.d.ts` was never emitted, which the mtime rule
 * reads as fresh. Same event, same remedy, same code — so it gets the same
 * wrapper rather than a second trailer nobody keeps in step.
 *
 * @param gate    this gate's own name, e.g. `check:exported-any` — the caller's
 *   identity, for the same reason `inspectDistFreshness` takes `rerun`: a
 *   default would hand a new caller the previous gate's name (#7181).
 * @param refusal the refusing verdict from `inspectDistFreshness` /
 *   `inspectBundleFreshness`, or a caller-composed `{ headline, detail }`.
 */
export function prerequisiteNotMetText(
  gate: string,
  refusal: Extract<DistFreshness, { fresh: false }> | { headline: string; detail: string },
): string {
  const headline =
    'headline' in refusal
      ? refusal.headline
      : refusal.state === 'missing'
        ? 'this gate reads built output, and there is none to read'
        : 'this gate reads built output, and what is on disk predates the sources';
  const detail = 'headline' in refusal ? refusal.detail : refusal.message;
  return (
    `\n${gate}: PREREQUISITE NOT MET — ${headline}\n` +
    `${detail}\n\n` +
    `   Nothing was measured: this gate refused before reading a single declaration, so this\n` +
    `   result says NOTHING about what it gates. It is NOT a finding, and it is not evidence\n` +
    `   that anything in the tree is wrong.\n` +
    `   (Exit code ${EXIT_PREREQUISITE_NOT_MET}, distinct from a finding's ${EXIT_FINDINGS} — capture it BEFORE any pipe:\n` +
    `   \`<command> > /tmp/gate.log 2>&1; echo "EXIT=$?"\`. Piped, \`$?\` is the LAST command's\n` +
    `   status, and \`head\`/\`tail\` essentially never fail — that is the false green.)`
  );
}
