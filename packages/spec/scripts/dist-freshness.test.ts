// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 40 — spawns the real producer once per single-cause fixture: the end-to-end cases run the real build-api-surface.ts in a sandbox tree holding one dist state each (both modes on the missing-dist one), and the rest are in-process; slowest CI reading 24.2 s (hourly run 38798542648) x 1.25, rounded up
//
// Pins the precondition `gen:api-surface` / `check:api-surface` now enforce
// (#7122), and the ORDER in which it is enforced.
//
// ## The dangerous direction, and why every case below is written against it
//
// This guard has exactly one direction worth arguing about: **saying fresh when
// stale**. A false red costs a `pnpm build` — the command the docblock has
// always told you to run. A false green costs a committed baseline that DELETES
// a live export, is self-consistent (the `--check` half compares it against the
// same stale dist and passes), and rides into an unrelated PR where nobody reads
// `api-surface/contracts.json`. #7122 measured that: `JobRunOutcome (interface)`
// vanished from the baseline while the export was live the whole time.
//
// So every case here is written so that a rule answering "fresh" unconditionally
// fails it, and the two `fresh: true` cases exist so that a rule answering
// "stale" unconditionally fails too — a guard nobody can get green is a guard the
// next person deletes rather than obeys.
//
// The freshness RULE itself is `distIsStale` in `scripts/check-regen-pending.mjs`,
// shared with `check:generated --fix` and the pre-commit hook. It is exercised
// here through the real predicate rather than a stub: what #7122 broke was the
// wiring, not the arithmetic, and a stubbed predicate would pass with the wiring
// still absent.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT_FINDINGS,
  EXIT_PREREQUISITE_NOT_MET,
  inspectDistFreshness,
  packageDirLabel,
  prerequisiteNotMetText,
} from './lib/dist-freshness';
import { declarationStamp } from '../../../scripts/check-regen-pending.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, '..');
const REPO_ROOT = path.resolve(PKG, '../..');
const TSX = path.join(PKG, 'node_modules', '.bin', 'tsx');

/** A throwaway `packages/spec`-shaped directory: `src/` plus `dist/`. */
let sandbox: string;

/** Write `rel` with `content`, creating parents, and stamp its mtime. */
function write(rel: string, content: string, mtimeEpochSeconds: number): string {
  const p = path.join(sandbox, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  fs.utimesSync(p, mtimeEpochSeconds, mtimeEpochSeconds);
  return p;
}

// Explicit stamps rather than sleeps, for the reason the sibling rule's test
// gives: mtime resolution and scheduling are not what this is about, and a test
// that races them is a test that gets `.skip`ped later.
const OLD = Math.floor(Date.now() / 1000) - 3600;
const NEW = Math.floor(Date.now() / 1000) - 60;

/**
 * The digest `--stamp` would write for `sandbox` as it stands right now.
 *
 * Asked of the rule's own reader rather than hardcoded, deliberately: the input
 * set includes turbo.json's `globalDependencies` and the repo-relative path of
 * every file, so a literal here would be a fixture that rots on the next
 * unrelated edit to either — and a rotted literal fails as `mismatch`, which
 * reads exactly like the refusal these cases are trying to distinguish from.
 *
 * Two steps, because `declarationStamp` computes `actual` only when there is a
 * recorded digest to compare it against (the ~30ms hash stays off the path where
 * no stamp exists): seed a syntactically valid placeholder, read what the
 * sources really hash to, then let the caller write that.
 */
function currentDigest(): string {
  write('dist/.build-input-hash-dts', `${'0'.repeat(64)}\n`, OLD);
  const { actual } = declarationStamp(sandbox);
  if (!actual) throw new Error('the sandbox digest could not be computed — the fixture is wrong');
  return actual;
}

// The caller's own re-run command. Passed rather than assumed since #7181: the
// wording used to name `api-surface` by hand, so the three gates that adopted
// this next each printed a fourth gate's name. `dist-freshness-adoption.test.ts`
// pins that each of them now prints its own.
const GEN_RERUN = 'pnpm --filter @objectstack/spec gen:api-surface';
const CHECK_RERUN = 'pnpm --filter @objectstack/spec check:api-surface';

beforeEach(() => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'os-dist-freshness-'));
});

afterEach(() => {
  fs.rmSync(sandbox, { recursive: true, force: true });
});

describe('inspectDistFreshness — the dist precondition gen:api-surface never enforced (#7122)', () => {
  it('refuses a dist whose declarations are OLDER than src — THE case', () => {
    // #7122 in miniature: the dist was built from a base 24 commits behind, so
    // `src/contracts/job-service.ts` (which declares JobRunOutcome) is newer
    // than every `.d.ts` describing it. Answering `fresh` here is what let the
    // generator write a baseline with that export deleted.
    write('dist/contracts/index.d.ts', 'export {};', OLD);
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', NEW);

    const verdict = inspectDistFreshness(sandbox, 'generate', GEN_RERUN);
    expect(verdict.fresh).toBe(false);
    if (verdict.fresh) return;
    expect(verdict.state).toBe('stale');
    // The label is DERIVED from `sandbox`, not a hardcoded `packages/spec` —
    // `sandbox` is a bare tmpdir with no `packages` path segment, so this
    // exercises the fallback-to-raw-path branch of `packageDirLabel` (#11250).
    // The `packages/<name>`-shaped branch is covered by its own case below.
    expect(verdict.message).toContain(`OLDER than ${packageDirLabel(sandbox)}/src`);
    expect(verdict.message).not.toContain('packages/spec');
  });

  it('refuses in --check mode too, so CI cannot pass against a stale dist either', () => {
    // The half that makes the phantom removal survive: the committed baseline is
    // compared against THE SAME stale dist and agrees with it. Refusing only in
    // the writing mode would leave the laundering path intact — a wrong baseline
    // already on disk would keep passing forever.
    write('dist/contracts/index.d.ts', 'export {};', OLD);
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', NEW);

    const verdict = inspectDistFreshness(sandbox, 'check', CHECK_RERUN);
    expect(verdict.fresh).toBe(false);
    if (verdict.fresh) return;
    // The two modes must not print the same damage: one WRITES a wrong baseline,
    // the other AGREES with one. A reader who is told the wrong story looks in
    // the wrong place.
    expect(verdict.message).toContain('FALSE GREEN');
    expect(verdict.message).toContain('pnpm --filter @objectstack/spec check:api-surface');
    expect(verdict.message).not.toContain('WRITE a baseline');
  });

  it('names the writing damage in generate mode, and prescribes the build', () => {
    // The build-remedy line now reads `package.json#name` (#11250) rather than
    // hardcoding `@objectstack/spec`, so THIS case seeds one — matching
    // `sandbox`'s own docblock, "a throwaway `packages/spec`-SHAPED directory" —
    // to keep asserting the spec-shaped remedy line. The non-spec-shaped case
    // below is what proves that name is genuinely read, not assumed.
    write('package.json', JSON.stringify({ name: '@objectstack/spec' }), NEW);
    write('dist/contracts/index.d.ts', 'export {};', OLD);
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', NEW);

    const verdict = inspectDistFreshness(sandbox, 'generate', GEN_RERUN);
    if (verdict.fresh) throw new Error('expected a refusal');
    expect(verdict.message).toContain('WRITE a baseline');
    expect(verdict.message).toContain('BREAKING');
    expect(verdict.message).toContain('pnpm --filter @objectstack/spec build');
    expect(verdict.message).toContain('gen:api-surface');
  });

  it('derives BOTH the cause label and the build-remedy package name from a NON-spec-shaped pkgDir (#11250)', () => {
    // Every case above runs against `sandbox` directly, which (bare tmpdir, no
    // `packages` path segment) already proves the label is not hardcoded — but
    // it never exercises the `packages/<name>` MATCHING branch of
    // `packageDirLabel`, and none of them give `pkgDir` a `package.json` naming
    // anything other than `@objectstack/spec`. So a build that quietly special-
    // cased "packages/spec" back in, or that only ever prints the one name
    // every other case's fixture happens to share, would still pass all of
    // them. This case is shaped like neither: a real `packages/widgets` path
    // segment, with its OWN unrelated `package.json#name`.
    const pkgDir = path.join(sandbox, 'packages', 'widgets');
    write('packages/widgets/package.json', JSON.stringify({ name: '@acme/widgets' }), NEW);
    write('packages/widgets/dist/index.d.ts', 'export {};', OLD);
    write('packages/widgets/src/index.ts', 'export const live = 1;', NEW);

    const verdict = inspectDistFreshness(pkgDir, 'generate', 'pnpm --filter @acme/widgets check:something');
    expect(verdict.fresh).toBe(false);
    if (verdict.fresh) return;
    expect(verdict.state).toBe('stale');
    expect(verdict.message).toContain('OLDER than packages/widgets/src');
    expect(verdict.message).toContain('pnpm --filter @acme/widgets build');
    expect(verdict.message).not.toContain('packages/spec');
    expect(verdict.message).not.toContain('@objectstack/spec');
  });

  it('names a nested package by its whole directory (#31112)', () => {
    // `packages/drivers/*` and `packages/services/*` sit one directory down. The
    // label used to take one path segment only and blamed the group directory,
    // which has no src and no dist.
    const pkgDir = path.join(sandbox, 'packages', 'drivers', 'driver-sql');
    write('packages/drivers/driver-sql/package.json', JSON.stringify({ name: '@objectstack/driver-sql' }), NEW);
    write('packages/drivers/driver-sql/dist/index.d.ts', 'export {};', OLD);
    write('packages/drivers/driver-sql/src/index.ts', 'export const live = 1;', NEW);

    const verdict = inspectDistFreshness(pkgDir, 'generate', GEN_RERUN);
    expect(verdict.fresh).toBe(false);
    if (verdict.fresh) return;
    expect(verdict.message).toContain('OLDER than packages/drivers/driver-sql/src');
    expect(verdict.message).not.toContain('packages/drivers/src');
  });

  it('falls back to the raw pkgDir for the build-remedy name when package.json is unreadable', () => {
    // `packageName`'s OTHER branch (#11250): a `pkgDir` with no `package.json`
    // at all (or one that fails to parse) must not throw out of a diagnostic
    // path. `sandbox` itself has none, so this reuses it directly rather than
    // constructing a second fixture.
    write('dist/contracts/index.d.ts', 'export {};', OLD);
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', NEW);

    const verdict = inspectDistFreshness(sandbox, 'generate', GEN_RERUN);
    expect(verdict.fresh).toBe(false);
    if (verdict.fresh) return;
    expect(verdict.message).toContain(`pnpm --filter ${packageDirLabel(sandbox)} build`);
  });

  it('reads a MISSING dist as its own condition, not as staleness', () => {
    // A missing dist and a stale one are different facts with different fixes to
    // suggest, and #7122's ruling asked for them to be distinguishable. A never
    // built tree is also the ONE state where the old code failed honestly — the
    // TypeScript program could not resolve a module symbol — so this must not
    // regress into something quieter.
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', NEW);

    const verdict = inspectDistFreshness(sandbox, 'generate', GEN_RERUN);
    expect(verdict.fresh).toBe(false);
    if (verdict.fresh) return;
    expect(verdict.state).toBe('missing');
    // Same fallback branch as above: `sandbox` has no `packages` segment, so
    // the label in the cause string is the raw sandbox path, not `packages/spec`.
    expect(verdict.message).toContain(`${packageDirLabel(sandbox)}/dist holds no .d.ts declarations`);
    expect(verdict.message).not.toContain('packages/spec');
  });

  it('reads a JS-only dist as missing — the OS_SKIP_DTS=1 shape on a virgin tree', () => {
    // `OS_SKIP_DTS=1 pnpm build` emits JS and skips the declarations entirely.
    // The dist directory exists and is newer than src, so "does dist exist" and
    // "is dist newer" both answer the wrong question; only the `.d.ts` predicate
    // sees that the artifact this generator reads was never produced.
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', OLD);
    write('dist/contracts/index.js', 'export {};', NEW);

    const verdict = inspectDistFreshness(sandbox, 'generate', GEN_RERUN);
    expect(verdict.fresh).toBe(false);
    if (verdict.fresh) return;
    expect(verdict.state).toBe('missing');
  });

  it('refuses the OS_SKIP_DTS=1 shape on an ALREADY-BUILT tree — the case dist/.build-input-hash cannot see', () => {
    // THE reason this guard reads mtimes instead of the content stamp #7122
    // suggested. `packages/spec`'s build runs the declaration pass only when
    // OS_SKIP_DTS is empty, but stamps `dist/.build-input-hash` either way — so
    // after `OS_SKIP_DTS=1 pnpm build` the stamp matches the sources exactly
    // while the `.d.ts` on disk predate them. check-dev-prereqs.mjs lists that as
    // a known false green and names this gate as the one it breaks.
    //
    // Fresh JS, fresh stamp, stale declarations: a stamp-based guard is GREEN
    // here. This one is red.
    //
    // Since #14985 the guard DOES consult a digest, so the fixture writes the
    // REAL one rather than a placeholder: `dist/.build-input-hash` holding the
    // exact hash of these sources is the strongest possible form of the shape,
    // and it must still be refused. What acquits is the sibling file an
    // OS_SKIP_DTS=1 build never writes, and this fixture deliberately has none.
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', NEW);
    write('dist/contracts/index.d.ts', 'export {};', OLD);
    write('dist/contracts/index.js', 'export {};', NEW);
    write('dist/.build-input-hash', `${currentDigest()}\n`, NEW);

    const verdict = inspectDistFreshness(sandbox, 'generate', GEN_RERUN);
    expect(verdict.fresh).toBe(false);
    if (verdict.fresh) return;
    expect(verdict.state).toBe('stale');
  });

  it('ACQUITS an mtime-stale tree whose declaration stamp matches the sources (#14985)', () => {
    // The false refusal this card was filed for, in miniature. A `git merge`
    // re-checks-out an UNCHANGED `src/**` file — bytes identical, mtime bumped —
    // and the build that follows is a turbo cache hit that rewrites nothing, so
    // every `dist/` mtime stays where the previous build left it. The mtime rule
    // alone calls that stale and prescribes a multi-minute rebuild of a dist
    // that is already exactly right.
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', NEW);
    write('dist/contracts/index.d.ts', 'export {};', OLD);
    write('dist/.build-input-hash-dts', `${currentDigest()}\n`, OLD);

    expect(inspectDistFreshness(sandbox, 'generate', GEN_RERUN)).toEqual({ fresh: true });
    expect(inspectDistFreshness(sandbox, 'check', CHECK_RERUN)).toEqual({ fresh: true });
  });

  it('and CONVICTS the same tree the moment a source byte actually changes', () => {
    // The half that makes the case above non-vacuous. If the acquittal were
    // keyed on the stamp's mere PRESENCE rather than on the digest, this would
    // stay green — and that is #7122's false green restored, one file over. The
    // stamp is written first and the source edited after, so the recorded digest
    // is genuinely stale rather than never-valid.
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', NEW);
    write('dist/contracts/index.d.ts', 'export {};', OLD);
    write('dist/.build-input-hash-dts', `${currentDigest()}\n`, OLD);
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean; at: number }', NEW);

    const verdict = inspectDistFreshness(sandbox, 'check', CHECK_RERUN);
    expect(verdict.fresh).toBe(false);
    if (verdict.fresh) return;
    expect(verdict.state).toBe('stale');
    // and it names the cause it actually measured, rather than sending the
    // reader after OS_SKIP_DTS — the wrong-cause half of #14985.
    expect(verdict.message).toContain('describe DIFFERENT sources');
    expect(verdict.message).toContain('now hashes to');
    expect(verdict.message).not.toContain('is absent or unreadable');
  });

  it('reports a stale dist with NO declaration stamp as exactly that — no evidence, not a diagnosis', () => {
    // The state every tree built before this stamp existed is in, and the one an
    // OS_SKIP_DTS=1 build leaves behind. The mtime verdict stands, but the
    // message may not claim a content change it never measured: `unstamped` is
    // "cannot tell", and saying so is what stops the next reader spending a
    // round on the wrong cause.
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', NEW);
    write('dist/contracts/index.d.ts', 'export {};', OLD);

    const verdict = inspectDistFreshness(sandbox, 'check', CHECK_RERUN);
    expect(verdict.fresh).toBe(false);
    if (verdict.fresh) return;
    expect(verdict.message).toContain('is absent or unreadable');
    expect(verdict.message).not.toContain('describe DIFFERENT sources');
  });

  it('ignores a declaration stamp that is not a digest at all', () => {
    // Absence of the freshness input is not licence to acquit (#4690), and
    // neither is a truncated write or a half-flushed file. Anything that is not
    // 64 hex characters is `unstamped`, which leaves the refusal standing.
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', NEW);
    write('dist/contracts/index.d.ts', 'export {};', OLD);
    write('dist/.build-input-hash-dts', 'not-a-digest\n', OLD);

    expect(inspectDistFreshness(sandbox, 'check', CHECK_RERUN).fresh).toBe(false);
  });

  it('finds the newest source at ANY depth, not just the top level', () => {
    // A walk that stopped one level down would call this fresh and hand the
    // generator a dist that predates the only edit in the tree.
    write('src/index.ts', 'export {};', OLD);
    write('dist/index.d.ts', 'export {};', OLD + 60);
    write('src/contracts/nested/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', NEW);

    expect(inspectDistFreshness(sandbox, 'generate', GEN_RERUN).fresh).toBe(false);
  });

  it('prescribes the CALLER of the moment, not a gate name baked into the wording (#7181)', () => {
    // The defect #7181 was filed on. `mode` used to select `${gen|check}:api-surface`
    // by hand, so every gate that adopted this primitive told its user to re-run
    // a gate they had not run — and following that instruction re-runs something
    // that was never refused, which reads as "the refusal cleared itself".
    //
    // Written with a name no gate in this repo has, so it cannot pass by
    // coincidence with any real caller's string.
    write('dist/contracts/index.d.ts', 'export {};', OLD);
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', NEW);

    const verdict = inspectDistFreshness(sandbox, 'check', 'pnpm run check:not-a-real-gate');
    if (verdict.fresh) throw new Error('expected a refusal');
    expect(verdict.message).toContain('pnpm run check:not-a-real-gate');
    expect(verdict.message).not.toContain('api-surface');
  });

  it('lets a dist NEWER than src through, in both modes', () => {
    // The state right after `pnpm --filter @objectstack/spec build`, and the
    // state CI is in when lint.yml runs `check:api-surface` after the build step.
    // If this direction were wrong the gate would be a permanent red on every
    // run, which is how a guard gets removed instead of obeyed.
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', OLD);
    write('dist/contracts/index.d.ts', 'export {};', NEW);

    expect(inspectDistFreshness(sandbox, 'generate', GEN_RERUN)).toEqual({ fresh: true });
    expect(inspectDistFreshness(sandbox, 'check', CHECK_RERUN)).toEqual({ fresh: true });
  });
});

// ── The real failure mode, end to end ────────────────────────────────────────
//
// A unit test on the rule cannot see the defect #7122 actually reported: the
// rule already existed (`check:generated --fix` and the pre-commit hook both
// consult it) and was simply never consulted on the path a person takes. What
// had to change is the WIRING, and only running the real script can show it.
//
// ## Why a sandbox rather than the real package
//
// `build-api-surface.ts` resolves every path from its own `__dirname`, so
// running it in place would rewrite the repo's tracked `api-surface/` shards —
// and making the real dist stale to drive the refusal would be destructive to
// whatever else is running. Each run therefore happens in a temp tree laid out
// like the repo (`<tmp>/packages/spec` beside `<tmp>/scripts`) that COPIES
// `scripts/` — so `__dirname` lands there — and symlinks the read-only inputs.
// No test-only seam is added to the gate: a seam is itself a place where the
// gate can differ from what CI runs (the same argument
// `build-schemas-check-mode.fixture.ts` makes for the same reason).
//
// ## Why the fixture dist is a set of trivial `.d.ts` files
//
// This is the laundering in miniature, and it is what makes these cases
// non-vacuous. The sandbox's declarations parse and resolve, so with a FRESH
// dist the script runs to completion and REWRITES the seeded baseline — the
// positive control below asserts exactly that. Which means that when the same
// tree with an OLD dist leaves the baseline untouched, the refusal is what
// stopped a write that would otherwise have happened: a baseline describing a
// build that no longer matches src. Measured against the pre-fix script, that
// run exited 0 and wrote the wrong shards.

/** A repo-shaped temp tree whose `packages/spec` runs the real generator. */
function sandboxSpec(): { root: string; spec: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'os-api-surface-'));
  const spec = path.join(root, 'packages', 'spec');
  fs.mkdirSync(spec, { recursive: true });
  // The root scripts/ the guard's shared rule lives in, at its real relative
  // depth — `distIsStale` is imported as `../../../../scripts/…`.
  fs.symlinkSync(path.join(REPO_ROOT, 'scripts'), path.join(root, 'scripts'), 'dir');
  fs.cpSync(path.join(PKG, 'scripts'), path.join(spec, 'scripts'), { recursive: true });
  fs.symlinkSync(path.join(PKG, 'node_modules'), path.join(spec, 'node_modules'), 'dir');
  // The real exports map: the entry points, and therefore the `.d.ts` paths the
  // generator reads, are read from it.
  fs.copyFileSync(path.join(PKG, 'package.json'), path.join(spec, 'package.json'));
  return { root, spec };
}

/** Every `dist/**.d.ts` the exports map points the generator at. */
function declaredDts(spec: string): string[] {
  const pkg = JSON.parse(fs.readFileSync(path.join(spec, 'package.json'), 'utf8')) as {
    exports?: Record<string, { require?: { types?: string }; import?: { types?: string } }>;
  };
  const out: string[] = [];
  for (const [sub, val] of Object.entries(pkg.exports ?? {})) {
    if (!sub.startsWith('.')) continue;
    const dts = val?.require?.types ?? val?.import?.types;
    if (typeof dts === 'string' && dts.endsWith('.d.ts')) out.push(path.resolve(spec, dts));
  }
  return out;
}

const SENTINEL = '{ "sentinel": "not regenerated" }\n';

/** Seed `src/`, the declared `dist/*.d.ts`, and a recognisable baseline. */
function seed(spec: string, { distMtime, srcMtime }: { distMtime: number; srcMtime: number }): void {
  fs.mkdirSync(path.join(spec, 'src'), { recursive: true });
  fs.writeFileSync(path.join(spec, 'src/index.ts'), 'export const live = 1;\n');
  fs.utimesSync(path.join(spec, 'src/index.ts'), srcMtime, srcMtime);

  for (const dts of declaredDts(spec)) {
    fs.mkdirSync(path.dirname(dts), { recursive: true });
    fs.writeFileSync(dts, 'export {};\n');
    fs.utimesSync(dts, distMtime, distMtime);
  }

  fs.mkdirSync(path.join(spec, 'api-surface'), { recursive: true });
  fs.writeFileSync(path.join(spec, 'api-surface/root.json'), SENTINEL);
}

function runGenerator(spec: string, args: string[]) {
  return spawnSync(TSX, ['scripts/build-api-surface.ts', ...args], {
    cwd: spec,
    encoding: 'utf8',
    env: { ...process.env, OS_SKIP_DTS: '' },
  });
}

const baseline = (spec: string): string =>
  fs.readFileSync(path.join(spec, 'api-surface/root.json'), 'utf8');

describe('build-api-surface.ts refuses a stale dist end to end (#7122)', () => {
  let tree: { root: string; spec: string };

  beforeEach(() => {
    tree = sandboxSpec();
  });

  afterEach(() => {
    fs.rmSync(tree.root, { recursive: true, force: true });
  });

  it('POSITIVE CONTROL: a fresh dist runs to completion and rewrites the baseline', () => {
    // Without this case every assertion below could hold because the sandbox
    // cannot reach the write path at all, and the guard would be untested.
    seed(tree.spec, { distMtime: NEW, srcMtime: OLD });

    const run = runGenerator(tree.spec, []);
    expect(run.status).toBe(0);
    expect(baseline(tree.spec)).not.toBe(SENTINEL);
  });

  it('gen: refuses on a stale dist and writes NOTHING', () => {
    // The whole issue: the same tree the positive control just wrote from,
    // aged. Pre-fix this exited 0 and committed a baseline missing every export
    // added since that build — each one reading as a BREAKING removal.
    seed(tree.spec, { distMtime: OLD, srcMtime: NEW });

    const run = runGenerator(tree.spec, []);
    expect(run.status).toBe(EXIT_PREREQUISITE_NOT_MET);
    expect(run.stderr).toContain('OLDER than packages/spec/src');
    expect(run.stderr).toContain('pnpm --filter @objectstack/spec build');
    expect(baseline(tree.spec)).toBe(SENTINEL);
  });

  it('--check refuses on the same stale dist, so CI cannot pass against it either', () => {
    // Step 2 of the laundering. If `--check` still ran here it would compare the
    // committed baseline against the same stale dist, agree with it, and report
    // the public API unchanged — the green that carries the phantom removal all
    // the way to main.
    seed(tree.spec, { distMtime: OLD, srcMtime: NEW });

    const run = runGenerator(tree.spec, ['--check']);
    expect(run.status).toBe(EXIT_PREREQUISITE_NOT_MET);
    expect(run.stderr).toContain('FALSE GREEN');
    expect(run.stdout).not.toContain('unchanged');
  });

  it('refuses a MISSING dist in both modes, naming the build rather than a phantom removal', () => {
    seed(tree.spec, { distMtime: OLD, srcMtime: NEW });
    fs.rmSync(path.join(tree.spec, 'dist'), { recursive: true, force: true });

    for (const args of [[], ['--check']]) {
      const run = runGenerator(tree.spec, args);
      expect(run.status).toBe(EXIT_PREREQUISITE_NOT_MET);
      expect(run.stderr).toContain('no .d.ts declarations');
    }
    expect(baseline(tree.spec)).toBe(SENTINEL);
  });
});

// ── The exit code the refusal answers with (#19227) ──────────────────────────
//
// Until this card the five dist-reading gates refused with `process.exit(1)` —
// a real finding's code — while `scripts/import-prerequisite.mjs:250` declared
// `EXIT_PREREQUISITE_NOT_MET = 3` for these exact two words. The consumer that
// makes the difference concrete is `scripts/pm/dispatch-gates.mjs --ran`: it
// derives its NOT-MEASURED class from the recorded code and counts every other
// non-kill code as a family that RAN.
//
// These pins are the spec-side half of keeping one vocabulary. The root-side
// half is that module's own `--self-test`, which asserts the same 3 there; the
// value is hand-carried between the two (the reason is in the constant's
// docblock), so BOTH pins have to exist or the two declarations can fork in
// silence.
describe('the prerequisite exit code, and the refusal text that explains it (#19227)', () => {
  it('is 3, the number this repo already means by PREREQUISITE NOT MET', () => {
    expect(EXIT_PREREQUISITE_NOT_MET).toBe(3);
  });

  it("is distinct from a finding's — the whole point, and the half a machine reads", () => {
    expect(EXIT_FINDINGS).toBe(1);
    expect(EXIT_PREREQUISITE_NOT_MET).not.toBe(EXIT_FINDINGS);
    expect(EXIT_PREREQUISITE_NOT_MET).not.toBe(0);
  });

  it('agrees with the root frame that declares it, read from that module', async () => {
    // The drift check, against the authority rather than against a copy of it.
    // `packages/spec` already declares `scripts/**` in CROSS_PACKAGE_TEST_INPUTS,
    // so this read is inside a declared radius.
    //
    // ⚠️ The cast goes through `unknown` because `scripts/import-prerequisite.d.mts`
    // is PARTIAL BY DESIGN — its own header says the exit-code constants are
    // deliberately omitted from the mirror — so tsc sees a namespace without
    // them. That is exactly why the two `typeof` assertions are here rather
    // than implied: without them the cast would make a vanished export read as
    // `undefined` on both sides of a comparison nobody would notice.
    const frame = (await import('../../../scripts/import-prerequisite.mjs')) as unknown as {
      EXIT_PREREQUISITE_NOT_MET?: number;
      EXIT_FINDINGS?: number;
    };
    expect(typeof frame.EXIT_PREREQUISITE_NOT_MET).toBe('number');
    expect(typeof frame.EXIT_FINDINGS).toBe('number');
    expect(EXIT_PREREQUISITE_NOT_MET).toBe(frame.EXIT_PREREQUISITE_NOT_MET);
    expect(EXIT_FINDINGS).toBe(frame.EXIT_FINDINGS);
  });

  it('carries the fleet phrase, so it greps beside its siblings', () => {
    // `check-dts-closure`, `check-dual-build-cjs-loads`, `check-i18n-bundles`,
    // `check-i18n-coverage` and `check-closing-target-claim` all print
    // `<gate>: PREREQUISITE NOT MET — …`. A reader who learned the phrase from
    // one of those must find this one with the same grep.
    write('dist/contracts/index.d.ts', 'export {};', OLD);
    write('src/contracts/job-service.ts', 'export interface JobRunOutcome { ok: boolean }', NEW);

    const verdict = inspectDistFreshness(sandbox, 'check', 'pnpm run check:example');
    expect(verdict.fresh).toBe(false);
    if (verdict.fresh) throw new Error('unreachable: the sandbox dist is stale');

    const text = prerequisiteNotMetText('check:example', verdict);
    expect(text).toContain('check:example: PREREQUISITE NOT MET');
    // The verdict's own words are passed through, not paraphrased.
    expect(text).toContain(verdict.message);
    // And the sentence a number alone cannot carry.
    expect(text).toContain('Nothing was measured');
    expect(text).toContain(`Exit code ${EXIT_PREREQUISITE_NOT_MET}`);
    expect(text).toContain(`distinct from a finding's ${EXIT_FINDINGS}`);
  });

  it('wraps a caller-composed refusal the same way — the partial-dist arm', () => {
    // `check:skill-examples` refuses a self-package whose `.d.ts` was never
    // emitted, which the mtime rule reads as fresh, so that refusal is not an
    // `inspectDistFreshness` verdict at all. Same trailer, one source.
    const text = prerequisiteNotMetText('check:skill-examples [spec]', {
      headline: 'a self-package on this surface has no declarations',
      detail: '\n  - packages/client-react/dist/index.d.ts (missing)',
    });
    expect(text).toContain('check:skill-examples [spec]: PREREQUISITE NOT MET');
    expect(text).toContain('a self-package on this surface has no declarations');
    expect(text).toContain('packages/client-react/dist/index.d.ts (missing)');
    expect(text).toContain('Nothing was measured');
  });
});
