// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// ── #13517: this suite asks the SchemaRegistry for quiet, DECLARATIVELY ─────
//
// Measured on THIS suite (one full `pnpm --filter @objectstack/runtime test`,
// `origin/main` b1b7d6088a): 6,730 lines on the run's stdout, 1,155 of them
// `[Registry] …`. 4,760 of the rest are the structured logger's `<ts> INFO …`
// lines, which do not go through `console` at all and are NOT what this key
// reaches (#13986).
//
// ⚠️ Read the share honestly, because this suite is NOT the dogfood one.
// Against the console-carried population (1,957 lines) `[Registry]` is 1,155 —
// **59%**, the largest single family but a long way from dogfood's 94.9%. The
// remaining ~800 are a mixed tail this key cannot reach: `[sql-driver] while
// creating/syncing table …` column reports, `[HonoServerPlugin] Server
// stopped`, `Paged read of … is NOT deterministic`, `[action-audit] …` and
// `[Protocol] DB hydration skipped …`. So the declaration below is worth its
// line here, and it is also not the whole story here — quieting the rest is a
// different question about those specific call sites, not a log level.
//
// `OS_REGISTRY_LOG` is `@objectstack/objectql`'s OWN published seam for that
// verbosity (`SchemaRegistryOptions.logLevel` / `REGISTRY_LOG_LEVELS`,
// registry.ts) — at `warn` the registry's private `log()` returns before
// writing. What it does NOT silence is the diagnostics: the ADR-0005
// `[Registry] Collision` lines go through a bare `console.warn` that the level
// never gates, so a real shadowing still speaks here.
//
// ⛔ Two things this deliberately is NOT. It does not move the engine's
// SHIPPED default (still `'info'` at objectql's registry.ts:1265, unchanged
// for every production reader), and it does not make library code sniff
// `process.env.VITEST` — a library that behaves differently under a test
// runner would make every log reading in tests a reading of something other
// than production. The request lives HERE, in the harness, where the test
// author can see it.

import { configDefaults, defineConfig } from 'vitest/config';
import { memoryBackedTmpEnv } from '../../scripts/vitest-memory-tmp.mjs';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseCLI } from 'vitest/node';
import {
  exactAndGlobPopulations,
  runFilterPreflight,
  runProjectCliOverridePreflight,
} from '../qa/vitest-filter-preflight/src/index.js';
import { withSharedTestLimits } from '../qa/vitest-filter-preflight/src/shared-test-limits.js';

// #16466 -- two vitest projects, two turbo tasks. `repo` owns the tests that read
// outside this package (the list is vitest.repo-tests.json, which
// check:cross-package-test-inputs holds equal to its own scan); `local` owns
// every other test file. turbo hashes the wide `$TURBO_ROOT$` inputs on
// `test:repo` only, so `test` stays cacheable across changes elsewhere in the
// repo. `extends: true` keeps the root options (aliases included) on both.
const REPO_TESTS: string[] = JSON.parse(readFileSync(path.join(__dirname, 'vitest.repo-tests.json'), 'utf8'));

// Commit 08f5f0e5a / #17978 — say so when a path named on the command line will run no
// tests. Invoked HERE, at config load, and ⛔ deliberately NOT as a
// `test.reporters` entry: naming that option replaces vitest's own reporter
// defaulting instead of extending it, which measurably changes a healthy run's
// output and would drop the `github-actions` reporter in CI. The ONE shared
// transcription of vitest's `TestProject.filterFiles` carries both measurements,
// and it is imported by RELATIVE PATH rather than by its package name for a
// third measured reason recorded in its header. It reads the argv through
// vitest's own exported parser and writes nothing whatever unless a named path
// selects nothing.
//
// `local` takes a GLOB `include`, so its population is derived as a deliberate
// SUPERSET — every test file under this package, minus `REPO_TESTS` — which
// makes a false accusation structurally impossible and leaves drift able only
// to under-report. ⛔ Not a second run of vitest's own glob engine.
runFilterPreflight({
  argv: process.argv,
  root: __dirname,
  packageName: '@objectstack/runtime',
  populations: exactAndGlobPopulations({
    root: __dirname,
    exact: { repo: REPO_TESTS },
    globProject: 'local',
  }),
  parse: parseCLI,
});

// #18788 — the same narrowing, the same failure direction, a different input.
// `projects` also swallows a CLI TIMEOUT OVERRIDE: vitest 4.1.11 carries only a
// closed twenty-name allowlist into a project config, `hookTimeout` and
// `teardownTimeout` are not on it, and a run naming one silently uses the
// DEFAULT budget and reports a pass that MEASURED NOTHING. That flag is the
// instrument this repo's own prior art reaches for to witness a cold load
// leaving a clocked window, so the green it returns in a `projects` package is
// indistinguishable from one that passed. The run is REFUSED instead, loudly,
// naming the spellings that DO bite here — ⛔ never forwarded into the projects
// below; the shared module's header carries the measured table, the three
// routes and why this is the one. Every package that declares `projects` calls
// this, and `test/config-wiring-sweep.test.ts` spawns a real vitest child per
// package to prove the refusal is a behaviour rather than a spelling.
runProjectCliOverridePreflight({
  argv: process.argv,
  packageName: '@objectstack/runtime',
  parse: parseCLI,
});

// #36646 (ruling record 7511834794) — THE FILE-LEVEL SLICE ARRIVES AS AN ENV VAR.
// `scripts/partition-test-shards.mjs` slices this package (`FILE_SHARDED_PACKAGES`),
// and Test Core runs each slice as `OS_TEST_SHARD=k/n turbo run test` — the
// carrier `packages/cli/vitest.config.ts` documents (#19278): vitest reads no
// shard variable of its own, and the value reaches this process only because
// `turbo.json` declares `OS_TEST_SHARD` on `@objectstack/runtime#test`, which
// also puts the slice in that task's hash. Unset (every local run, the
// whole-package leg) it is `undefined`, and the run is unsharded as before.
//
// Only the `local` project is sliced. `test:repo` runs the `repo` project, and
// its turbo task declares no `OS_TEST_SHARD`, so strict env mode strips the
// variable there and that task runs whole; ci.yml's slice leg runs `test:repo`
// on exactly one slice (`SLICE_REPO_TASK_INDEX` in the partitioner, whose
// `--self-test` reads it back), so the repo project runs once per run, not
// once per slice and not never. Spread for the reason the CLI's config gives
// (`shard` is a CLI option, not an `InlineConfig` key), and NOT typed with the
// CLI's `satisfies`: neither of this package's tsconfig programs compiles this
// file, so a type assertion here would be checked by nothing. `shard` is a
// run-level option, so it sits in the ROOT block, unlike the per-project
// options below: measured on vitest 4.1.12, `vitest run --project local
// src/observability/` ran its 5 files whole, 3 at `OS_TEST_SHARD=1/2` and the
// other 2 at `2/2`. The partitioner's `--self-test` looks for the read in code
// position, at its use site in the `test` block below.

export default withSharedTestLimits(defineConfig({
  resolve: {
    // ARRAY form, not the object form: only the array form accepts a RegExp
    // `find`, and the `@objectstack/platform-objects` entries below have to be
    // anchored (see their note). The pre-existing string entries keep the
    // prefix-match semantics they had as object keys — Vite normalizes an alias
    // object into exactly this list, in this order, first match wins — so this
    // conversion changes no resolution, it only makes room for a regex.
    alias: [
      // Subpath before the bare package: a string `find` prefix-replaces, so
      // without this entry `@objectstack/core/logger` (imported by the built
      // client, see route-ledger.conformance.test.ts) resolves to the garbage
      // path `…/core/src/index.ts/logger`.
      { find: '@objectstack/core/logger', replacement: path.resolve(__dirname, '../core/src/logger.ts') },
      { find: '@objectstack/core/egress', replacement: path.resolve(__dirname, '../core/src/egress.ts') },
      { find: /^@objectstack\/core\/document-text$/, replacement: path.resolve(__dirname, '../core/src/document-text.ts') },
      { find: '@objectstack/core', replacement: path.resolve(__dirname, '../core/src/index.ts') },
      // #7828 / PR #8128: action-execution-destructive.test.ts reads the REAL
      // `sys_*` identity declarations to prove that today's platform objects
      // are excluded before `actionLooksDestructive` ever runs on them. That
      // import resolved through `exports` to `platform-objects/dist` — a build
      // artifact — so all 66 pins were a verdict about build state rather than
      // about the declarations in the checkout (`pnpm check:test-source-alias`,
      // #7668/#7778).
      //
      // ANCHORED regexes, array form, deliberately — the same correction
      // `@objectstack/spec` gets in packages/qa/downstream-contract (PR #8129).
      // A bare `@objectstack/platform-objects` string entry matches by PREFIX,
      // so with a FILE replacement it also swallows the `/identity` subpath and
      // resolves it to `…/platform-objects/src/index.ts/identity` — `ENOTDIR`,
      // at run time, from a config that reads as correct.
      //
      // One rule for every namespace rather than an enumeration of the ones
      // reached today, so it cannot go stale as tests reach new subpaths.
      // `/plugin` is listed ahead of it because it is the one exported subpath
      // that is a FILE (`src/plugin.ts`) and not a namespace directory: the
      // namespace rule would send it to `src/plugin/index.ts`, which does not
      // exist — and which `check:test-source-alias` cannot catch, since that
      // path still reads as pointing at source.
      {
        find: /^@objectstack\/platform-objects\/plugin$/,
        replacement: path.resolve(__dirname, '../platform-objects/src/plugin.ts'),
      },
      {
        find: /^@objectstack\/platform-objects\/([a-z-]+)$/,
        replacement: path.join(path.resolve(__dirname, '..'), 'platform-objects/src/$1/index.ts'),
      },
      {
        find: /^@objectstack\/platform-objects$/,
        replacement: path.resolve(__dirname, '../platform-objects/src/index.ts'),
      },
      { find: '@objectstack/rest', replacement: path.resolve(__dirname, '../rest/src/index.ts') },
      // The clone door's target rule (`domains/new-similar-target.ts`) walks the
      // dependency closure with `resolvePackageClosure`, the one walk the save
      // door's publish gate uses; its tests judge the source, never `dist/`.
      { find: /^@objectstack\/lint\/runtime$/, replacement: path.resolve(__dirname, '../lint/src/runtime.ts') },
      // [#29603] The package root: a served view read imports it lazily for the
      // form-layout warnings (metadata-protocol's `loadFormLayoutLint`), and
      // `meta-write-org-scope.test.ts` pays that load at module top, as the files
      // importing `src/lint-root-preload.testkit.ts` do (#29627). All of them
      // resolve here, so the read judges the lint rule in the checkout, never `dist/`.
      { find: /^@objectstack\/lint$/, replacement: path.resolve(__dirname, '../lint/src/index.ts') },
      // The MCP bridge (`domains/mcp.ts`) reads "this field declares options"
      // through `@objectstack/formula`'s `declaresOptions`; its tests judge the
      // predicate in the checkout, never `dist/`.
      { find: /^@objectstack\/formula$/, replacement: path.resolve(__dirname, '../formula/src/index.ts') },
      // #9457: ONE anchored rule for every `@objectstack/spec` namespace, in
      // place of the hand-maintained list of the twelve subpaths tests happened
      // to reach on the day it was written. That list had gone stale in three
      // places — `cloud`, `integration` and `studio` are published subpath
      // exports with no entry — and a bare string `find` matches by PREFIX with
      // a FILE replacement, so `@objectstack/spec/cloud` resolved to the
      // garbage path `…/spec/src/index.ts/cloud` and died with `ENOTDIR` inside
      // whichever module happened to import it. Measured before this change:
      // `MetadataPlugin._parseAndRegisterArtifact` (`await
      // import('@objectstack/spec/cloud')`) took every artifact-loading test in
      // this package down with an error naming the metadata plugin rather than
      // this table — the diagnostic distance is the real defect, the missing
      // subpath is only its trigger.
      //
      // `@objectstack/spec`'s export map is UNIFORM: every published namespace
      // is `src/<ns>/index.ts`, and it has no FILE-shaped subpath of the kind
      // `@objectstack/platform-objects/plugin` is (which is exactly why the
      // rule above it needs a hand-written entry and this one does not). So one
      // rule covers all fifteen and cannot go stale as tests reach new
      // namespaces — the same shape `packages/qa/downstream-contract` (PR
      // #8129), `service-knowledge`, `service-settings` and `plugin-audit`
      // already carry.
      //
      // What the enumeration recorded, kept because the reasons outlive it:
      // `automation` carries the declared effect `AppPlugin` reads off a bundle
      // function (#4396); `identity` is reached through
      // `@objectstack/platform-objects` (`sys-user.object.ts`) by
      // notifications.hono.integration.test.ts; `security` is reached
      // transitively via `@objectstack/types` ([ADR-0105 D1] tenancy posture).
      // None of the three is a reason to keep listing namespaces by hand.
      //
      // `src/spec-subpath-alias-coverage.pin.test.ts` pins the RULE rather than
      // any one subpath: it derives the population from spec's published
      // `exports` map, so a subpath this rule stops covering fails there.
      {
        find: /^@objectstack\/spec\/([a-z-]+)$/,
        replacement: path.join(path.resolve(__dirname, '..'), 'spec/src/$1/index.ts'),
      },
      { find: /^@objectstack\/spec$/, replacement: path.resolve(__dirname, '../spec/src/index.ts') },
      // [ADR-0131 D10] `organization-ownership-boot-guard.turso-remote.kernel.test.ts`
      // boots the guard over the Turso REMOTE face: the face's schema-sync count
      // is the pin's subject, so the driver is the checkout's source.
      { find: /^@objectstack\/driver-turso$/, replacement: path.resolve(__dirname, '../drivers/driver-turso/src/index.ts') },
      // Subpath BEFORE the bare package, same prefix-match reason: `./node` is a
      // published subpath served by a FILE (`types/src/node.ts` — the node-only slice
      // the root export deliberately excludes), so the bare entry would resolve it to
      // `…/types/src/index.ts/node`. Same published-subpath rule pins it.
      { find: /^@objectstack\/types\/node$/, replacement: path.resolve(__dirname, '../types/src/node.ts') },
      { find: /^@objectstack\/types\/slug-han$/, replacement: path.resolve(__dirname, '../types/src/slug-han.ts') },
      { find: '@objectstack/types', replacement: path.resolve(__dirname, '../types/src/index.ts') },
      // Dev-only: app-plugin.jobs.test.ts drives the REAL CronJobAdapter, so
      // the #4567 regression (croner rejecting the expression envelope) is
      // reproduced by the actual scheduler rather than by a double.
      { find: '@objectstack/service-job', replacement: path.resolve(__dirname, '../services/service-job/src/index.ts') },
      // Dev-only: kernel-stop-writers-before-database.test.ts stops a kernel that
      // holds the REAL `AuditPlugin`, so what its `destroy()` still writes is the
      // checkout's. Anchored: the package publishes only its root entry.
      {
        find: /^@objectstack\/plugin-audit$/,
        replacement: path.resolve(__dirname, '../plugins/plugin-audit/src/index.ts'),
      },
      // Dev-only: packages-knowledge-source-gate.test.ts drives the package
      // duplicate and the `/meta` save over the REAL `KnowledgeServicePlugin`
      // (ADR-0161 K4, guard two), so the verdict each door words is the
      // service's in the checkout, never a built copy of it. Anchored: the pin
      // imports only the root entry.
      {
        find: /^@objectstack\/service-knowledge$/,
        replacement: path.resolve(__dirname, '../services/service-knowledge/src/index.ts'),
      },
      // Dev-only: src/security/request-execution-context.conformance.test.ts
      // drives the REAL settings door (`SettingsServicePlugin`'s context
      // resolver) as one row of ruling record 6227928430's conformance test, so
      // the row reads the door in the checkout, never a built copy of it.
      // Anchored: the package publishes only its root entry.
      {
        find: /^@objectstack\/service-settings$/,
        replacement: path.resolve(__dirname, '../services/service-settings/src/index.ts'),
      },
      // Dev-only: the same conformance test drives the REAL storage door (the
      // download authorizer `StorageServicePlugin` binds) as its next row, so
      // the row reads the door in the checkout, never a built copy of it.
      // Anchored: the package publishes only its root entry.
      {
        find: /^@objectstack\/service-storage$/,
        replacement: path.resolve(__dirname, '../services/service-storage/src/index.ts'),
      },
      // Dev-only: app-plugin.disabled-seed.test.ts drives the REAL
      // `sys_packages` → registry rehydration (#5047), so the empty-env seed
      // regression is proven against the actual hydration code rather than a
      // re-implementation of it.
      {
        find: '@objectstack/service-package',
        replacement: path.resolve(__dirname, '../services/service-package/src/index.ts'),
      },
      // Dev-only: mcp-record-context-tools-bridge.test.ts drives the `/mcp`
      // route over the REAL MCP runtime and the REAL record-context executor
      // (ADR-0160 D4), so the pack the door hands over is judged by the
      // executor in the checkout, never a built copy of it. Anchored: each
      // pin imports only the root entry.
      { find: /^@objectstack\/mcp$/, replacement: path.resolve(__dirname, '../mcp/src/index.ts') },
      {
        find: /^@objectstack\/service-record-context$/,
        replacement: path.resolve(__dirname, '../services/service-record-context/src/index.ts'),
      },
      // src/domains/i18n-legacy-tag-reads-package-copy.test.ts serves the
      // `/i18n` routes over the REAL `I18nServicePlugin` (its `FileI18nAdapter`
      // and authored-translation sync), so the bundle a legacy locale tag reads
      // is the adapter's in the checkout, never a built copy of it. Anchored:
      // the pin imports only the root entry.
      {
        find: /^@objectstack\/service-i18n$/,
        replacement: path.resolve(__dirname, '../services/service-i18n/src/index.ts'),
      },
    ],
  },
  test: {
    // The file-level slice, when Test Core runs one — see the section above
    // `export default` for why it is spread and sits here.
    ...{ shard: process.env.OS_TEST_SHARD },
    // Each project re-declares the root block's test options: a ROOT-level
    // value is inert for a project run (measured on vitest 4.1.10, see
    // check-registry-log-declared / check-console-intercept-disarm).
    //
    // Each project's `env` also moves `os.tmpdir()` onto /dev/shm when it is
    // writable (#27306; scripts/vitest-memory-tmp.mjs): the package-lifecycle
    // integration tests keep their SQLite databases in an `mkdtemp` under it.
    // Measured on the 51 test files that do, beside four `dd … conv=fsync`
    // writers on the same disk: 25 of 685 cases timed out across 7 files
    // (package revert, uninstall, duplicate-adopt, list-commits) and the run
    // took 501 s, against all green in 102 s idle; with TMPDIR there, under the
    // same writers, all green in 110 s. Assertions and budgets are untouched.
    projects: [
      {
        extends: true,
        test: {
          name: 'local',
          include: ['src/**/*.test.ts'],
          exclude: [...configDefaults.exclude, ...REPO_TESTS],
          globals: true, environment: 'node',
          // #13517: quiet the registry's per-item registration chatter — the
          // engine's own `OS_REGISTRY_LOG` seam, not a change to its shipped
          // default. Enforced by scripts/check-registry-log-declared.mjs.
          // TMPDIR on a memory-backed directory (#27306): see the note above
          // `projects`.
          env: { OS_REGISTRY_LOG: 'warn', ...memoryBackedTmpEnv() },
          // A late console.* must not redden a green suite (#10374); see the root
          // block. A ROOT-level value is inert for a project run, so it is
          // declared here as well (scripts/check-console-intercept-disarm.mjs).
          disableConsoleIntercept: true,
        },
      },
      {
        extends: true,
        test: {
          name: 'repo',
          include: REPO_TESTS,
          globals: true, environment: 'node',
          // #13517: quiet the registry's per-item registration chatter — the
          // engine's own `OS_REGISTRY_LOG` seam, not a change to its shipped
          // default. Enforced by scripts/check-registry-log-declared.mjs.
          // TMPDIR on a memory-backed directory (#27306): see the note above
          // `projects`.
          env: { OS_REGISTRY_LOG: 'warn', ...memoryBackedTmpEnv() },
          // A late console.* must not redden a green suite (#10374); see the root
          // block. A ROOT-level value is inert for a project run, so it is
          // declared here as well (scripts/check-console-intercept-disarm.mjs).
          disableConsoleIntercept: true,
        },
      },
    ],
    // A late console.* must not redden a green suite (#10374): vitest's worker
    // forwards console output over RPC and discards the promise, and a write
    // landing after teardown's rpcDone() snapshot is rejected into an unhandled
    // error — a fully green run that exits 1. Disarming removes the mechanism.
    // Mechanism + measured costs: examples/app-showcase/vitest.config.ts.
    // Enforced repo-wide by scripts/check-console-intercept-disarm.mjs.
    disableConsoleIntercept: true,
    // #13517: quiet the registry's per-item registration chatter — the
    // engine's own `OS_REGISTRY_LOG` seam, not a change to its shipped
    // default. Header docblock carries the measurement and the rationale,
    // including the tail this key does NOT reach in this package.
    env: { OS_REGISTRY_LOG: 'warn' },
    globals: true,
    environment: 'node',
  },
}));
