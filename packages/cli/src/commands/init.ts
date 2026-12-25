// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { Args, Command, Flags } from '@oclif/core';
import { MAX_CUSTOMIZATION_BASE_NAMESPACE_LENGTH, PROTOCOL_MAJOR } from '@objectstack/spec/kernel';
import chalk from 'chalk';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  printHeader,
  printSuccess,
  printError,
  printStep,
  printKV,
  printInfo,
  formatZodErrors,
  printAuthoringAdvisories,
  printAuthoringRuleErrors,
  AUTHORING_ADVISORY_PRINT_LIMIT,
  isExitSignal,
} from '../utils/format.js';
import { validateScaffold } from '../utils/scaffold-validate.js';
import { makeDirectorySync } from '../utils/make-directory.js';
import { summarizeTree, describeEntry } from 'create-objectstack/created-summary';
import { GENERATOR_SCAFFOLD_TARGETS, barrelExportLine, barrelModuleSpecifier, scaffoldBinding } from './generate.js';

// ─── Version resolution ──────────────────────────────────────────────
//
// The CLI is published to npm together with every other `@objectstack/*`
// package in this monorepo, so they all share the same release version.
// We pin scaffolded dependencies to whatever version of the CLI is
// running, which guarantees the generated `package.json` resolves
// outside the workspace (and pins a tested, compatible matrix).

let cachedCliVersion: string | null = null;

export function getCliVersion(): string {
  if (cachedCliVersion) return cachedCliVersion;
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    // dist/commands/init.js → ../../package.json   (built layout)
    // src/commands/init.ts  → ../../package.json   (source layout, used by tests)
    const pkgPath = path.resolve(here, '..', '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    cachedCliVersion = String(pkg.version || '0.0.0');
  } catch {
    cachedCliVersion = '0.0.0';
  }
  return cachedCliVersion;
}

/**
 * The CLI's own version, EXACT (e.g. `18.0.0`, or `18.1.0-rc.2` in an RC
 * window) — never a `^`/`~` range. A breaking change may ship in a minor or a
 * patch on the v18 line, and the docs tell a project to pin exact versions.
 */
function pkgVersion(): string {
  return getCliVersion();
}

/**
 * Convert an npm package name into a valid ObjectStack namespace identifier.
 *
 * Namespace rules (from `ManifestSchema` in `@objectstack/spec`):
 *   - 2-20 chars, `^[a-z][a-z0-9_]{1,19}$`
 *   - Reserved: `base`, `system`, `sys`
 *
 * npm names allow hyphens/dots/scopes (e.g. `@acme/my-app`); identifiers don't.
 * We strip the scope, replace separators with `_`, lowercase, prefix a leading
 * digit, truncate, and pad short names so the result always satisfies the
 * regex. Reserved names get a `_app` suffix.
 *
 * The cap is `MAX_CUSTOMIZATION_BASE_NAMESPACE_LENGTH` (13), not the grammar's
 * 20: a longer namespace has no paired customization namespace (ADR-0146 D3),
 * so `os validate` on the fresh project would warn
 * `namespace-no-customization-pair` about objects its author never wrote.
 * `create-objectstack`'s `sanitizeNamespace()` restates the same rule, pinned
 * to the same constant, so both scaffolders agree.
 */
export function sanitizeNamespace(name: string): string {
  const max = MAX_CUSTOMIZATION_BASE_NAMESPACE_LENGTH;
  let s = name.replace(/^@[^/]+\//, '');           // drop npm scope
  s = s.toLowerCase().replace(/[^a-z0-9]+/g, '_'); // separators → _
  s = s.replace(/^_+|_+$/g, '');                   // trim underscores
  if (!s) s = 'app';
  if (/^[0-9]/.test(s)) s = 'a' + s;               // must start with a letter
  if (s.length < 2) s = (s + '_app').slice(0, max);
  if (s.length > max) s = s.slice(0, max).replace(/_+$/, '');
  if (['base', 'system', 'sys'].includes(s)) s = (s + '_app').slice(0, max);
  return s;
}

/**
 * Convert an npm package name into the last segment of a reverse-domain
 * package id.
 *
 * `manifest.id` and `manifest.namespace` are derived from the same project name
 * under CONTRADICTORY rules, which is why this cannot call
 * {@link sanitizeNamespace}: a namespace is snake_case by rule
 * (`^[a-z][a-z0-9_]{1,19}$`), an id segment admits hyphens and refuses
 * underscores (`MANIFEST_ID_PATTERN`, `@objectstack/spec/kernel`). `os init
 * my-app` sanitizes to the namespace `my_app`, and the id this scaffold used to
 * interpolate it into — `com.example.my_app` — is refused by the schema the
 * scaffold must satisfy on its very first `os validate`.
 *
 * No length cap: unlike a namespace, an id segment has none.
 *
 * Held against the real pattern by `init-manifest-id.test.ts`.
 */
export function manifestIdSlug(name: string): string {
  let s = name.replace(/^@[^/]+\//, '');          // drop npm scope
  s = s.toLowerCase().replace(/[^a-z0-9]+/g, '-'); // separators → -
  s = s.replace(/^-+|-+$/g, '');                   // trim hyphens
  // A segment must OPEN with a letter, so an empty or digit-leading name takes
  // a literal prefix instead of producing a silently invalid id.
  if (!/^[a-z]/.test(s)) s = `app-${s}`.replace(/-+$/, '');
  return s;
}

/**
 * Native dependencies the scaffold pulls in (transitively) that need their
 * build scripts to run at install time. pnpm 10+ blocks dependency build
 * scripts by default; without this allowlist `better-sqlite3` (used by the
 * default standalone SQLite store, via knex) ships uncompiled and `serve`
 * fails with "Could not locate the bindings file".
 *
 * Why each entry is here: `better-sqlite3` is the native SQLite driver, an
 * `optionalDependencies` entry of `@objectstack/driver-sql` (and of this
 * package, for its own sqlite tooling); `esbuild` is what compiles
 * `objectstack.config.ts` when the CLI loads it through `bundle-require`.
 *
 * Current pnpm reads this from `pnpm-workspace.yaml`, NOT the `pnpm` field in
 * package.json (that field is now ignored and emits a deprecation warning).
 * npm/yarn/bun build native modules by default and ignore this file.
 */
export const SCAFFOLD_BUILT_DEPENDENCIES = ['better-sqlite3', 'esbuild'];

/**
 * Third-party peer ranges that resolve outside what their declaring package
 * states, keyed `<declaring package>><peer>` — pnpm's scoped `allowedVersions`
 * spelling, so each entry widens exactly one declaration and nothing else.
 *
 * An entry belongs here only while `pnpm install` on a brand-new scaffold
 * reports that skew and the skew is measured harmless: that report is the first
 * thing a newcomer sees, on the one screen where they are deciding whether this
 * project is solid, and there is nothing they did to cause it. An entry whose
 * skew is gone retires at once — a suppression with no skew behind it leaves
 * the NEXT real skew pre-silenced.
 *
 * EMPTY today, so `renderPnpmWorkspaceYaml` emits no `peerDependencyRules`
 * block at all. Every entry this map has carried is retired, each read on the
 * better-auth `1.7.12` pin off the lockfile's `peerDependencies` blocks and
 * the published manifests:
 *
 *  - RETIRED: `better-auth>better-sqlite3` (`'13'`). better-auth used to peer
 *    an optional `better-sqlite3@^12.0.0` while the tree resolves 13.x (1.7.3
 *    still declared it). `better-auth@1.7.12` declares no better-sqlite3 peer
 *    at all, so there is nothing left to widen. The CLI's own 13.x declaration
 *    is held by `test/better-sqlite3-peer-declaration.pin.test.ts`.
 *
 *  - RETIRED: `@better-auth/core`, `/oauth-provider`, `/scim` and `/sso`, each
 *    `>@better-auth/utils` (`'0.5.0'`). The four used to peer an EXACT
 *    `@better-auth/utils@0.4.2` while the tree resolves 0.5.0. At 1.7.12 all
 *    four peer `^0.4.2 || ^0.5.0`, which the resolved 0.5.0 satisfies.
 *
 *  - RETIRED (#3653): `@better-auth/scim>better-call` — the rc.1-era scim pin
 *    peered an exact `better-call@1.3.7` against the host's 1.4.0. Stable
 *    scim peers better-call exactly at the version the tree resolves: the
 *    string `1.4.4` on the 1.7.12 pin today.
 *
 * `allowedVersions` suppresses the report ONLY; it moves no resolution, so a
 * retirement leaves the lockfile a scaffold resolves unchanged.
 */
export const SCAFFOLD_ALLOWED_PEER_VERSIONS: Record<string, string> = {};

/**
 * Lowest pnpm that can actually install this scaffold, declared as
 * `engines.pnpm` in the generated `package.json`.
 *
 * The rendered `pnpm-workspace.yaml` declares an explicit empty `packages: []`
 * (see `renderPnpmWorkspaceYaml` below). It did not always, and that history is
 * why this floor is reachable at all: while the key was omitted, pnpm 10.0–10.4
 * refused the file outright — `pnpm install` exited 1 with "ERROR packages
 * field missing or empty" before resolving a single dependency — and those
 * versions parse `pnpm-workspace.yaml` BEFORE they read `engines`, so no floor
 * value could ever be consulted on that band.
 *
 * Declaring the floor does not repair the versions below it — it makes them
 * report a cause the user can act on instead of a workspace error about a file
 * they did not write. Measured on the rendered shape, one clean install per
 * pnpm version, each with its own store:
 *
 *   pnpm 9.15.9, 10.0.0,    refused as ERR_PNPM_UNSUPPORTED_ENGINE — "Your
 *   10.4.0, 10.5.0–10.14.0  pnpm version is incompatible with PROJECT.
 *                           Expected version: >=10.15". With the key omitted,
 *                           9.x and 10.0–10.4 printed the raw workspace error
 *                           here instead, naming a file the user never wrote.
 *   pnpm >= 10.15.0         installs; unchanged by this declaration.
 *
 * ⚠️ So this floor, not the workspace file, is now what stops pnpm 10.0–10.4:
 * with the floor lowered they install (measured, exit 0). Admitting them is a
 * support decision rather than an edit — measured on 10.0.0 and 10.4.0, they
 * read neither the build allowlist nor the peer rules out of
 * `pnpm-workspace.yaml` ("The following dependencies have build scripts that
 * were ignored: better-sqlite3, esbuild"), so a scaffold installed there is
 * quietly missing its native builds. Do not move this floor as a side effect;
 * whether to admit that band at all is #11048.
 *
 * `engines.pnpm` rather than a `packageManager` stamp, on purpose. npm, yarn
 * and bun ignore `engines.pnpm` entirely, so the scaffold keeps working for all
 * four package managers `objectstack init` can hand off to (see
 * `detectPackageManager`). `packageManager: "pnpm@x.y.z"` would instead declare
 * the project pnpm-only — corepack-driven yarn refuses to run in such a project
 * — and pin one exact version that goes stale on every pnpm release. Those two
 * reasons carry the choice on their own: the third one recorded when the stamp
 * was rejected ("it buys nothing on 10.0–10.4") was measured against the
 * keyless file, and the explicit `packages:` key retires it.
 */
export const SCAFFOLD_PNPM_RANGE = '>=10.15';

// ─── Shared emission policy ──────────────────────────────────────────
//
// The third-party ranges and the `tsconfig.json` an emitted project carries,
// declared ONCE for both scaffolders in this package.
//
// ## Why these are constants and not literals in each template
//
// Restating them is the defect. Measured on the tree, the TypeScript range a
// scaffolded project installs was written in SIX places across three
// scaffolders and had split into THREE values:
//
//   os init             `^5.3.0`   (three write points in this file)
//   os create           `^5.8.0`   (two write points in create.ts)
//   create-objectstack  `^6.0.0`   (its bundled template's package.json)
//
// The split is not recent and nobody caused it deliberately. Read off `git
// log -G` over the three files, as of 2026-09-05:
//
//   338e68d2564  2026-02-07  `^5.3.0` and `^5.8.0` written in the SAME commit
//                            — 210 days apart and counting
//   dbb54e12f0c  2026-05-25  the bundled template lands, also at `^5.3.0`
//                            — so this is still a TWO-value tree
//   eaff01425b7  2026-07-14  that template's line moves `^5.3.0` → `^6.0.0`
//                            — the third value, 53 days old
//
// ⚠️ And the move that made the third value recorded no reasoning about
// TypeScript at all. #2907's commit message documents the `@objectstack/*`
// version sync and nothing else, and in that same one-file diff the five
// `@objectstack/*` ranges move `^6.0.0` → `^14.0.0` while the `typescript`
// line moves ONTO the `^6.0.0` those lines are vacating. Whatever the intent
// was, no statement of it exists — which is the point: an unrecorded value is
// what a restatement decays into, and it decayed on the value that decides
// whether a new project type-checks at all.
//
// The control for that reading is in this same file: `SCAFFOLD_PNPM_RANGE`
// and `renderPnpmWorkspaceYaml()` are IMPORTED by the other scaffolder rather
// than restated, and they have not drifted across any of the five emissions.
// Same files, same authors, same window — the restated values split, the
// imported ones did not. That is the whole argument for this block.
//
// ## The surviving values, and why they are these
//
// `^5.3.0` over `^5.8.0`: **`TypeScript 5.3+` is already a recorded decision**
// on two live doc pages — `content/docs/getting-started/index.mdx` ("ObjectStack
// works with TypeScript 5.3+, but the project itself is built and tested
// against TypeScript 6.x") and `content/docs/deployment/troubleshooting.mdx`
// ("TypeScript 5.3.0 or later for full type inference support"). `^5.8.0`
// matches no statement anywhere. It is also the value three of the five
// emissions already carried, and it is measured rather than assumed: TypeScript
// 5.3.3 type-checks every shape these two commands emit with results identical
// to 6.0.3 (measured against this repo's own `@objectstack/spec` build, on the
// `skipLibCheck` configuration the scaffold actually emits).
//
// `^4.0.0` over `^4.0.18`: no recorded decision exists for either, both were
// written in the same 2026-02-07 commit, and `^4.0.18` claims a PATCH-level
// floor nothing justifies while being strictly the narrower of the two. (The
// vitest range has since moved twice: to `~4.0.0` when `^4.0.0` stopped
// installing on npm 10, then to `~4.1.12` for a security advisory on
// `@vitest/mocker`. Neither was a support decision; the comment on
// `SCAFFOLD_VITEST_RANGE` holds the reading.)
//
// ⚠️ Neither choice changes what a scaffolded project INSTALLS. Measured
// against the registry: `^5.3.0` and `^5.8.0` both resolve to typescript
// 5.9.3, and `^4.0.0` and `^4.0.18` both resolve to vitest 4.1.11. What
// changes is the floor each project DECLARES — and a floor is a support
// promise, so the one that survives is the one the docs already make.
//
// `create-objectstack` — the third scaffolder, and the one that CANNOT reach
// these constants by import. The dependency edge already runs the other way
// (`create-objectstack` is a `workspace:*` dependency of this package, and this
// file imports its `created-summary` renderer), so a reverse import is a cycle
// — and it publishes as a two-dependency `npx` package that must not pull the
// CLI's ~50-package closure. Its emission is a committed template file copied
// byte-for-byte, with no renderer to route through a constant. That is the
// whole reason its `typescript` line drifted to `^6.0.0` while these two held.
//
// It is unified anyway, by GENERATION rather than by import:
// `scripts/sync-scaffold-emission-policy.mjs` reads the `SCAFFOLD_*` constants
// out of THIS file and stamps them into every bundled template's
// `package.json`; `create-objectstack`'s `build` runs it, and
// `pnpm check:scaffold-emission-policy` reddens the moment the inlined values
// disagree with the source. ⛔ So a value below is read by a script as well as
// by a compiler: keep the `export const NAME = '<value>';` spelling on one
// line, and add the row to that script's `POLICY_STAMPS` if a new constant has
// to reach the templates too.
//
// ⚠️ Unifying it moved a scaffolded project's DECLARED floor from `^6.0.0` to
// `^5.3.0` (both resolve to typescript 5.9.3 or later at install time; the
// floor is the support promise). The repo's own devDependency is `^6.0.3`, and
// that is deliberately NOT this value: `content/docs/getting-started/index.mdx`
// states both halves in one sentence — "ObjectStack works with TypeScript 5.3+,
// but the project itself is built and tested against TypeScript 6.x".

/** The TypeScript range every scaffolded project declares. */
export const SCAFFOLD_TYPESCRIPT_RANGE = '^5.3.0';

/**
 * The vitest range a scaffolded project declares when its template tests.
 *
 * `~4.1.12`: the floor is the first 4.x release outside GHSA-qxg6-89mg-rqv8,
 * which affects `@vitest/mocker` from 2.1.0-beta.7 up to the fix in 4.1.12.
 * vitest depends on its own `@vitest/mocker` at the exact same version, so the
 * vitest floor IS the mocker floor. The tilde admits patch releases only, as
 * the previous `~4.0.0` did, because both npm 10 failures recorded below
 * arrived with a new minor's peer graph. ⛔ Never move the floor back below
 * 4.1.12 to get around a future npm 10 failure: no 4.0.x fix exists, and
 * `test/scaffold-npm-overrides.test.ts` pins the floor.
 *
 * The range installs on npm 10, the npm Node 22 bundles, only TOGETHER with
 * the npm override — see {@link SCAFFOLD_NPM_OVERRIDES}, built from this
 * constant, so the declared range and the override cannot disagree. vitest
 * 4.1.12 itself peers `@vitest/browser-webdriverio ^4.1.11`, whose only match,
 * 4.1.11, peers `vitest: 4.1.11` exactly, and npm 10's arborist crashes on
 * that set. Measured 2026-10-22, each manifest in an empty directory with a
 * fresh `--cache`, the `@objectstack/*` ranges resolving to the published
 * 18.0.0 (blank template, `os init -t plugin`, `os create plugin`):
 *
 *   `~4.1.12` + override   npm 10.9.4, 10.9.9,   exit 0; one vitest and one
 *                          11.21.1               `@vitest/mocker`, both 4.1.12;
 *                                                `npm audit` lists no vitest or
 *                                                `@vitest/*` entry
 *   `~4.1.12`, no override npm 10.9.9            exit 1, `Cannot read properties
 *                                                of null (reading 'edgesOut')`
 *   `~4.0.0` + override    npm 10.9.9, 11.21.1   exit 0 on vitest and
 *                                                `@vitest/mocker` 4.0.18, which
 *                                                `npm audit` reports
 *
 * The install does not depend on where vitest's `latest` tag points: `latest`
 * is 5.0.5, outside this range, and the range installs. The override routes
 * every `vitest` edge in the npm graph to this range, the optional peers deep
 * in the closure included.
 *
 * ⛔ Not the 5.x line, although `^5.0.5` + override installed on the same
 * matrix and cleared the advisory too. vitest 5 declares `engines.node`
 * `^22.12.0 || ^24.0.0 || >=26.0.0`, narrower than the `>=22.0.0` the CLI and
 * `create-objectstack` declare, and this repo's own suites run vitest 4.
 * Moving a scaffold to a new major is its own change.
 * ⛔ Not a shipped `.npmrc` with `legacy-peer-deps` either, which changes peer
 * resolution for every npm user of the scaffold.
 *
 * The re-check before moving this: `npm install` of each emitted manifest in
 * an empty directory with a fresh `--cache`, on the newest npm 10 and on npm
 * 11, then `npm audit` of the installed tree.
 */
export const SCAFFOLD_VITEST_RANGE = '~4.1.12';

/**
 * The npm `overrides` SELECTOR that routes `uuid` out of GHSA-w5hq-g745-h8pq,
 * and the range it routes to ({@link SCAFFOLD_UUID_OVERRIDE_RANGE}).
 *
 * The advisory affects `uuid` below 11.1.1 (and 12.0.0 and 13.0.0, fixed in
 * 12.0.1 and 13.0.1). A scaffold reaches it through ONE edge:
 * `@objectstack/cli`, `@objectstack/runtime`, `@objectstack/plugin-auth` and
 * `@objectstack/verify` depend on `@objectstack/rest`, which depends on
 * `exceljs ^4.4.0`, which depends on `uuid ^8.3.0`. exceljs
 * 4.4.0 is its newest release, and its only later one, `4.4.1-prerelease.0`,
 * declares `uuid ^8.3.0` too, so no exceljs upgrade leaves the 8.x line.
 *
 * Why the scaffold and not `@objectstack/rest` itself: npm reads `overrides`
 * only from the ROOT manifest of an install. Measured 2026-10-22, each manifest
 * in an empty directory with a fresh `--cache`: the published
 * `@objectstack/rest` 18.0.0 repacked with `"overrides": { "uuid": "^11.1.1" }`
 * and installed as a dependency still resolves `uuid` 8.3.2 on npm 10.9.9 and
 * 11.21.1, and `npm audit` reports the same 3 entries as the unmodified
 * package. The monorepo's own `pnpm-workspace.yaml` override (the same
 * selector and range as here) has the same limit: it never reaches an npm
 * consumer. This block reaches the projects the scaffolders create, and no
 * other npm consumer of `@objectstack/rest`.
 *
 * The selector is `uuid@<12.0.0`, not a bare `uuid`, so that it rewrites only
 * edges that can resolve below the fix, and it stops at the major boundary so
 * that a later advisory on the 11.x line moves the range alone. It also leaves
 * a project free to add a newer `uuid` of its own. Measured on a consumer of
 * the published `@objectstack/rest` 18.0.0, npm 10.9.9 and 11.21.1: with this
 * selector, a later `npm install uuid@14` exits 0, declares `^14.0.3`, and
 * exceljs keeps `uuid` 11.1.1; with a bare `uuid` key it exits 1 with
 * `EOVERRIDE`. A spec-less `npm install uuid` exits 1 with `EOVERRIDE:
 * Override for uuid@* conflicts with direct dependency` under either key,
 * because npm reads it as `uuid@*`, which meets `<12.0.0`. Naming the major is
 * the fix, the same cost the `vitest` entry carries.
 *
 * Safe at runtime because exceljs calls exactly one `uuid` export, `v4()`, with
 * no arguments (`lib/xlsx/xform/sheet/cf-ext/cf-rule-ext-xform.js`), and
 * `uuid` 11 keeps it. The monorepo's own suites already run exceljs on `uuid`
 * 11.1.1 through the workspace override.
 */
export const SCAFFOLD_UUID_OVERRIDE_SELECTOR = 'uuid@<12.0.0';

/**
 * The `uuid` range {@link SCAFFOLD_UUID_OVERRIDE_SELECTOR} routes to: the
 * `legacy-11` line from its first release outside GHSA-w5hq-g745-h8pq, the
 * same target as the workspace override, so a scaffold resolves the `uuid` the
 * monorepo's own exceljs suites run on.
 *
 * Measured 2026-10-22, each manifest in an empty directory with a fresh
 * `--cache`, the `@objectstack/*` ranges resolving to the published 18.0.0
 * (blank template, `os init -t app`, `-t plugin` and `-t empty`):
 *
 *   without the entry   npm 10.9.9, 11.21.1   exit 0, `uuid` 8.3.2; `npm
 *                                             audit` reports 9 moderate entries,
 *                                             all GHSA-w5hq-g745-h8pq
 *   with the entry      npm 10.9.9, 11.21.1   exit 0, `uuid` 11.1.1; `npm
 *                                             audit` lists no `uuid` entry
 *
 * `os create plugin` has no `@objectstack/rest` in its closure and audits
 * clean either way; the entry is inert there. Under the entry, exceljs's
 * buffered write (with a rule that calls `v4()`), its streaming
 * `WorkbookWriter`, its buffered load and `@objectstack/rest`'s own
 * `parseXlsxToRows` ran on the installed tree, on both npm versions.
 *
 * The re-check that lets this go: `npm ls uuid --all` in an emitted `-t app`
 * install WITHOUT the entry, on the newest npm 10 and on npm 11. When no path
 * resolves a `uuid` inside the advisory's range, delete it here, in
 * {@link SCAFFOLD_NPM_OVERRIDES}, and its `POLICY_STAMPS` row together.
 */
export const SCAFFOLD_UUID_OVERRIDE_RANGE = '^11.1.1';

/**
 * The npm `overrides` block every STANDALONE scaffold emits: `os init`'s three
 * templates, `os create plugin` outside the monorepo, and — by generation, not
 * import — `create-objectstack`'s bundled template (the `overrides.vitest` and
 * `overrides.uuid@<12.0.0` rows in `scripts/sync-scaffold-emission-policy.mjs`'s
 * `POLICY_STAMPS`).
 *
 * It carries two entries with two reasons. `uuid` is the advisory route on
 * {@link SCAFFOLD_UUID_OVERRIDE_SELECTOR}. The rest of this comment is about
 * `vitest`.
 *
 * Why the `vitest` entry exists. vitest 4.1.12 (published 2026-10-15) peers
 * `@vitest/browser-webdriverio ^4.1.11`, and that package's only match, 4.1.11,
 * peers `vitest: 4.1.11` exactly — a peer set that contradicts itself. A
 * scaffold reaches it through its own root vitest, now that the range is
 * `~4.1.12`, and, in a template that declares no vitest, through OPTIONAL
 * `vitest` peers deeper in the closure (better-auth peers vitest optionally),
 * which npm 10 resolves to vitest's newest 4.x. Re-measured 2026-10-22 against
 * the published 18.0.0 with the range at `~4.1.12`: WITHOUT this block, `os
 * init -t app`, `-t plugin` and `os create plugin` each exit 1 on npm 10.9.9
 * with the crash below; WITH it, those three and `-t empty` exit 0 on npm
 * 10.9.9 and 11.21.1 (the full matrix is on `SCAFFOLD_VITEST_RANGE`). The
 * first reading, 2026-10-16, each manifest in an empty directory with a fresh
 * `--cache`, against the published `18.0.0-next.2`, with the range at `~4.0.0`:
 *
 *   without the override   npm 10.9.9   `os init -t app`, `-t plugin` and
 *                                       `-t empty` all exit 1 with `Cannot
 *                                       read properties of null (reading
 *                                       'edgesOut')`; `os create plugin` (no
 *                                       `@objectstack/cli` in its closure)
 *                                       exits 0
 *   with the override      npm 10.9.9   all four exit 0
 *                          npm 11.21.1  all four exit 0
 *
 * So the override goes on EVERY template, not only the ones that declare
 * vitest: `-t app` and `-t empty` declare none and crashed all the same,
 * because what they share is `@objectstack/cli`. Where a manifest does declare
 * vitest, the override equals that declaration — npm refuses an override that
 * differs from the direct dependency's own spec (`EOVERRIDE`).
 *
 * The cost, measured on an emitted `-t app` (npm 10.9.9, re-measured with the
 * range at `~4.1.12`): a later bare `npm install -D vitest` is refused with
 * `EOVERRIDE: Override for vitest@* conflicts with direct dependency`; `npm
 * install -D vitest@~4.1.12` (this range) installs. Loud and self-describing, where the alternative was a
 * project that could not install at all. pnpm ignores npm's `overrides` field,
 * so pnpm users see no change.
 *
 * ⛔ Not `"$vitest"`: it needs a direct dependency to point at (two of the
 * three `os init` templates have none), and where it does apply, npm stops
 * hoisting `@objectstack/metadata-core` and nests copies of it (measured on the
 * bundled template) — a duplicated module is a duplicated `instanceof` identity.
 *
 * The re-check that lets this go: the same empty-directory install of an
 * emitted `-t app` manifest WITHOUT this block, on the newest npm 10 and on npm
 * 11. When both exit 0, delete it here and its `POLICY_STAMPS` row together.
 */
export const SCAFFOLD_NPM_OVERRIDES: Readonly<Record<string, string>> = Object.freeze({
  vitest: SCAFFOLD_VITEST_RANGE,
  [SCAFFOLD_UUID_OVERRIDE_SELECTOR]: SCAFFOLD_UUID_OVERRIDE_RANGE,
});

/** The `@types/node` range a scaffolded project declares. */
export const SCAFFOLD_TYPES_NODE_RANGE = '^22.0.0';

/** The zod range a scaffolded project declares when it authors schemas. */
export const SCAFFOLD_ZOD_RANGE = '^4.3.6';

/**
 * The compiler options every STANDALONE scaffold carries in full, because it
 * extends nothing.
 *
 * `bundler` is what resolves the `exports` subpaths (`@objectstack/spec/data`,
 * `/contracts`, `/kernel`) the templates import; two scaffolders that disagree
 * about `moduleResolution` is a support question nobody can answer. The
 * `--in-repo` placement of `os create` does NOT use these — it inherits its
 * module semantics from the repo config it extends.
 */
export const SCAFFOLD_TSCONFIG_COMPILER_OPTIONS = {
  target: 'ES2022',
  module: 'ESNext',
  moduleResolution: 'bundler',
  strict: true,
  esModuleInterop: true,
  skipLibCheck: true,
} as const;

/**
 * Render the `tsconfig.json` a standalone scaffold receives.
 *
 * `rootDir` and `include` are the only things the emitted shapes differ on:
 * `os create plugin` compiles `src/` alone, while `os init`'s three templates
 * also compile the `objectstack.config.ts` at the project root. Measured before
 * this renderer existed, four of the five emitted `tsconfig.json` files were
 * already byte-identical and the fifth differed only in those two keys — so
 * nothing here is a new decision. (Five because `os create example` was one of
 * them; it was retired in #16483, and the measurement is left as it was taken.)
 */
export function renderScaffoldTsconfig(
  options: { rootDir: string; include: string[] },
): Record<string, unknown> {
  return {
    compilerOptions: {
      ...SCAFFOLD_TSCONFIG_COMPILER_OPTIONS,
      outDir: 'dist',
      rootDir: options.rootDir,
      declaration: true,
    },
    include: options.include,
    exclude: ['dist', 'node_modules'],
  };
}

/** `include` for a scaffold whose root `objectstack.config.ts` is compiled too. */
export const SCAFFOLD_TSCONFIG_INCLUDE_WITH_ROOT_CONFIG = ['*.ts', 'src/**/*'];

/** `include` for a scaffold that compiles `src/` alone. */
export const SCAFFOLD_TSCONFIG_INCLUDE_SRC_ONLY = ['src/**/*'];

/**
 * Render the `package.json` written into a freshly scaffolded project.
 *
 * Exported so the shape is asserted directly rather than re-declared by a test
 * that only claims to mirror it — a hand-copied mirror silently stops tracking
 * this function the moment a field is added here.
 */
export function renderScaffoldPackageJson(
  projectName: string,
  template: { scripts: Record<string, string>; dependencies: Record<string, string>; devDependencies: Record<string, string> },
): Record<string, unknown> {
  return {
    name: projectName,
    version: '0.1.0',
    private: true,
    type: 'module',
    // Not a build-script allowlist (that lives in pnpm-workspace.yaml, which
    // current pnpm reads instead of the package.json `pnpm` field) — this is
    // the minimum pnpm that accepts that file at all.
    engines: { pnpm: SCAFFOLD_PNPM_RANGE },
    scripts: template.scripts,
    dependencies: template.dependencies,
    devDependencies: template.devDependencies,
    // Every template, whether or not it declares vitest itself — without it
    // npm 10 cannot install any of them, and `npm audit` reports the `uuid`
    // advisory exceljs pulls in (see SCAFFOLD_NPM_OVERRIDES).
    overrides: { ...SCAFFOLD_NPM_OVERRIDES },
  };
}

/**
 * Render the `pnpm-workspace.yaml` that allowlists native build scripts and
 * declares the known-benign peer skews.
 * Declares an explicit empty `packages: []`: a workspace root with no member
 * packages, which is what a single-package scaffold is — the file stays purely
 * a settings file. Spelling the key out is what lets pnpm 10.0–10.4 (and 9.x)
 * parse the file at all; they read it before `engines` and refuse a file
 * without the key outright. ⛔ Never `packages: ['.']`: that declares the
 * project root a workspace MEMBER, i.e. a monorepo root, which this is not —
 * and it is the shape an AI reader would take as licence to add member packages
 * to a scaffolded app.
 *
 * The allowlist is emitted TWICE, under two keys that no single pnpm version
 * range reads both of. Measured against a scaffold of this exact shape, one
 * clean install per pnpm version, each with its own store:
 *
 *   pnpm 10.0.0 – 10.25.0   honour `onlyBuiltDependencies`; `allowBuilds`
 *                           alone leaves the builds unrun (a warning, exit 0).
 *   pnpm 10.26.0 – 10.34.x  honour either key.
 *   pnpm 11.x               honour `allowBuilds` ONLY. With
 *                           `onlyBuiltDependencies` alone, `pnpm install`
 *                           exits 1 with ERR_PNPM_IGNORED_BUILDS — byte for
 *                           byte the same failure as approving nothing at
 *                           all, because pnpm 11 turned an unapproved build
 *                           script from a warning into a hard error.
 *
 * Emitting only the older key is what made a freshly scaffolded project fail
 * its very first `pnpm install` for every user on pnpm 11. Both lists come
 * from the same `builtDeps` argument, so the two populations can never be
 * granted different build permission.
 *
 * ## One comment line per block — the reasons live here, not in the file
 *
 * The rendered file is the first thing a newcomer opens beside a README that
 * calls the project a clean slate, and none of the measurements behind it is
 * that reader's decision. So each block carries ONE comment line naming its
 * reason, and everything else is kept beside the value it explains:
 *
 *   packages: []            this docblock (above) and `SCAFFOLD_PNPM_RANGE`.
 *   onlyBuiltDependencies,  this docblock (the per-pnpm-version table above)
 *   allowBuilds             and `SCAFFOLD_BUILT_DEPENDENCIES` (why each
 *                           package needs its build).
 *   peerDependencyRules     `SCAFFOLD_ALLOWED_PEER_VERSIONS`: one measured
 *                           paragraph per entry and the retired entries.
 *                           Emitted only while that map is non-empty; it is
 *                           empty today, so the block is absent.
 *
 * The file carried 57 comment lines here, and 66 in the template, until the
 * maintainer asked for it to stay minimal with the rationale moved into the
 * scaffolder source (#22162). A later change to any value meets its reason in
 * this file, which is where the change is made.
 *
 * `packages/create-objectstack/src/templates/blank/pnpm-workspace.yaml`, the
 * other scaffold path, ships these exact bytes: that package cannot import this
 * renderer (see the shared emission policy block above), so
 * `test/scaffold-workspace-consistency.test.ts` holds the two files equal and
 * holds the comment budget, and an edit to one is made to both.
 */
export function renderPnpmWorkspaceYaml(
  builtDeps: string[] = SCAFFOLD_BUILT_DEPENDENCIES,
  allowedPeerVersions: Record<string, string> = SCAFFOLD_ALLOWED_PEER_VERSIONS,
): string {
  const peerEntries = Object.entries(allowedPeerVersions);

  // One comment line per block, directly above its key and inside 80 columns
  // (held by test/scaffold-workspace-consistency.test.ts). The reasons behind
  // each line live in the docblocks named above, not in the user's file.
  return [
    '# Older pnpm needs this key; empty because this project is not a monorepo.',
    'packages: []',
    '',
    '# Build-script approvals for pnpm 10.0–10.25, which do not read allowBuilds.',
    'onlyBuiltDependencies:',
    ...builtDeps.map((d) => `  - ${d}`),
    '',
    '# The same approvals for pnpm 10.26 and later; pnpm 11 reads only this key.',
    'allowBuilds:',
    ...builtDeps.map((d) => `  ${d}: true`),
    // No rules, no header: a bare `peerDependencyRules:` would advertise a
    // declaration that is not there.
    ...(peerEntries.length === 0 ? [] : [
      '',
      '# Upstream peer ranges measured harmless; this only silences the warning.',
      'peerDependencyRules:',
      '  allowedVersions:',
      ...peerEntries.map(([k, v]) => `    '${k}': '${v}'`),
    ]),
    '',
  ].join('\n');
}

// ─── Wired barrels (#20215) ──────────────────────────────────────────

/**
 * Every directory `os generate` writes into, with the `defineStack` key its
 * barrel is wired under — DERIVED from the generator roster, so `os init` and
 * `os g` cannot disagree about where a type lives or what it is collected as,
 * and a generator added later is wired by every template that wires the rest.
 *
 * ## The defect (#20215)
 *
 * The `app` and `plugin` configs imported `./src/objects` alone. `os g view`,
 * `action`, `flow`, `dashboard`, `app` and `skill` each wrote a scaffold and a
 * barrel that nothing imported, and `os validate` then exited 0 with
 * `UI: 0 Apps` and `Logic: 0 Flows` — the road step "a scaffolded project
 * validates" held only because nothing generated was ever looked at.
 *
 * ## Why the templates wire every barrel, and `os g` never edits a config
 *
 * The alternative was `os g` inserting an import and a key into the config it
 * finds. That is a config EDITOR, and a config is the author's file: reordered,
 * split across variables, `.js` / `.mjs`, fed from `packages[]`. Wiring every
 * barrel here, once, changes no file the author has touched, and a project
 * this command did not shape still hears whether a scaffold arrived — `os g`
 * loads the config after writing and says so (see `utils/scaffold-wiring.ts`).
 * The measurement behind the choice is recorded on the pull request that made
 * it.
 */
export const SCAFFOLD_WIRED_BARRELS: readonly { type: string; dir: string; stackKey: string }[] =
  GENERATOR_SCAFFOLD_TARGETS.map((t) => ({ type: t.type, dir: t.defaultDir, stackKey: t.stackKey }));

/**
 * The union of the capability tokens the scaffolds need to run — today the
 * `flow` scaffold's pair. Declared by every template that wires the `flows`
 * barrel: without `triggers` or without `automation` a record-change flow
 * makes `defineStack` refuse the config (#20332: the trigger installs into the
 * automation service, so neither token alone installs it), and the first
 * `os g flow` would break the project.
 */
export const SCAFFOLD_WIRED_REQUIRES: readonly string[] = [
  ...new Set(GENERATOR_SCAFFOLD_TARGETS.flatMap((t) => t.requires)),
];

/**
 * The import lines, one per wired barrel, bound under its stack key, and the
 * one helper the collection keys read them through.
 *
 * ## Why `exportsOf` and not `Object.values`
 *
 * `Object.values(barrel)` is the idiom the example apps use, and it is right
 * for a barrel that exports something. For an EMPTY barrel it does not
 * type-check: with no export to infer from, TypeScript takes the element type
 * from `defineStack`'s own collection type, whose name-keyed map branch makes
 * `name` optional, and the list it then infers is assignable to neither
 * branch — measured, `tsc --noEmit` refused the `actions`, `flows`,
 * `dashboards` and `apps` keys of a fresh project (TS2322), while `views` and
 * `skills`, which have no map form, passed. `exportsOf` takes its element type
 * from the barrel alone: `never[]` while the barrel exports nothing, and the
 * exported type once it does, so a fresh project passes its own `typecheck`
 * and a filled one is checked exactly as strictly as before.
 */
function renderWiredImports(): string {
  return [
    ...SCAFFOLD_WIRED_BARRELS.map((b) => `import * as ${b.stackKey} from '${barrelModuleSpecifier(`${b.dir}/index.ts`)}';`),
    '',
    '// Every value a barrel exports, as the list a stack key takes: typed by what',
    '// the barrel exports, and an empty list while it exports nothing yet.',
    'const exportsOf = <M extends object>(barrel: M): M[keyof M][] => Object.values(barrel);',
  ].join('\n');
}

/**
 * The capability tokens an APP project opts in to beyond what the scaffolds
 * need: `approvals`, which the Workbench's 审批 menu entry (gated on the
 * approvals service) and a flow's `approval` step read. Without it a fresh
 * project's Workbench reads 首页 · 任务 · 备忘, unlike a hosted environment.
 * The blank template (`create-objectstack`) declares the same token.
 */
export const SCAFFOLD_APP_REQUIRES: readonly string[] = ['approvals'];

/** The `requires` entry and the collection keys inside `defineStack({ … })`. */
function renderWiredStackKeys(appRequires: readonly string[] = []): string {
  const requires = [...SCAFFOLD_WIRED_REQUIRES, ...appRequires].map((t) => `'${t}'`).join(', ');
  return [
    `  // What the files \`objectstack generate\` writes need in order to run. A`,
    `  // flow that starts on a record change is fired by 'triggers' and run by`,
    `  // 'automation': without either one this config stops loading once it`,
    `  // holds such a flow. Both can go if this project will never hold a flow.`,
    ...(appRequires.includes('approvals')
      ? [`  // 'approvals' is what the Workbench's 审批 menu and a flow's approval step read.`]
      : []),
    `  requires: [${requires}],`,
    '',
    `  // Every directory \`objectstack generate\` writes into is wired here: its`,
    `  // index.ts exports what the directory holds, and each list below hands`,
    `  // those exports to the stack. \`objectstack generate view NAME\` adds a file`,
    `  // and one export line, and the view is part of this stack with no edit to`,
    `  // this file. A directory that is not wired here is never loaded, and`,
    `  // \`objectstack validate\` neither counts nor checks what it holds. The one`,
    `  // exception is a package this project holds: a folder in \`packages\` named`,
    `  // after the id its index.ts declares is loaded with no line here.`,
    ...SCAFFOLD_WIRED_BARRELS.map((b) => `  ${b.stackKey}: exportsOf(${b.stackKey}),`),
  ].join('\n');
}

/**
 * The barrel `os init` writes for a wired directory its template puts nothing
 * in. `export {}` makes it a module, so the config's `import * as` resolves to
 * an empty namespace and `exportsOf` to `[]` — a key `os validate` counts at
 * zero rather than an import that fails.
 */
function renderEmptyWiredBarrel(stackKey: string, type: string): string {
  // An app package holds at most one app (ADR-0019 D3), so "`os g app` writes
  // one here" is advice the generator refuses once the directory has an app —
  // and the `app` and blank starters ship one. Same advice as the starter
  // app's own comment (`src/apps/main.app.ts` below).
  if (type === 'app') {
    return `// The ${stackKey} in this directory. A package whose manifest type is 'app'
// holds at most one app: \`objectstack generate app NAME\` writes it here while
// there is none, and adds its export line below. Once there is one, put another
// object in the Console by adding a navigation entry for it to that app (a
// 'group' entry with children nests them) rather than a second app, or replace
// that app. objectstack.config.ts hands every export of this file to the stack,
// so an app exported here is part of it, and an app file this index does not
// export is never loaded.
export {};
`;
  }
  return `// The ${stackKey} in this directory. \`objectstack generate ${type} NAME\` writes one
// here and adds its export line below. objectstack.config.ts hands every
// export of this file to the stack, so a ${type} exported here is part of it,
// and a ${type} file this index does not export is never loaded.
export {};
`;
}

/**
 * The renderers of the empty wired barrels, which {@link writeTemplateSrcFiles}
 * writes only where no file exists. `os init` without a name scaffolds into
 * the current directory, which may already hold a `src/views/index.ts` of the
 * author's; the config wires whatever that file exports, so keeping it loses
 * nothing, and overwriting it would. Keyed by renderer rather than by path, so
 * a barrel a template writes WITH content (`src/objects/index.ts`) keeps the
 * write it always had.
 */
const EMPTY_WIRED_BARRELS = new WeakSet<(name: string, namespace: string) => string>();

/**
 * The export lines a wired barrel carries after its empty header, keyed by the
 * barrel's renderer. {@link writeTemplateSrcFiles} APPENDS these, one per line
 * the file lacks, to a barrel that already exists instead of overwriting it —
 * what `objectstack generate` does to a barrel it finds — so an author's own
 * `src/views/index.ts` keeps every export it had and still wires the
 * template's view.
 */
const WIRED_BARREL_EXPORTS = new WeakMap<
  (name: string, namespace: string) => string,
  (name: string, namespace: string) => string[]
>();

/**
 * The barrel of the wired directory for `type`, written as the empty one
 * {@link renderEmptyWiredBarrel} renders followed by `exports` — the bytes
 * `os init` would write and then `os g <type>` would append to, so a template
 * that ships a scaffold of its own wires it exactly the way the generator
 * would have.
 */
function wiredBarrelExporting(
  type: string,
  exports: (name: string, namespace: string) => string[],
): (name: string, namespace: string) => string {
  const barrel = SCAFFOLD_WIRED_BARRELS.find((b) => b.type === type);
  if (!barrel) throw new Error(`os init: no generator writes '${type}', so there is no barrel to wire it in`);
  const render = (name: string, namespace: string) =>
    renderEmptyWiredBarrel(barrel.stackKey, barrel.type)
    + exports(name, namespace).map((line) => `${line}\n`).join('');
  WIRED_BARREL_EXPORTS.set(render, exports);
  return render;
}

// ─── The starter app and list view (#32212) ──────────────────────────
//
// A project with objects and no app boots with its objects served over REST
// and MCP and nothing of its own in the Console, which lists an object only
// where an app's navigation names it — so the dev banner's Console link opened
// on the platform's apps alone. The `app` template therefore ships what
// `os g app main --object <its object>` and `os g view <its object>` write,
// and the `plugin` template the list view alone (see its entry for why).
//
// Both reference the object through an import of its own module (`.name`),
// never as a typed-out string: a rename of the object moves the references
// with it. That is the shape `create-objectstack`'s blank starter uses for the
// same files, so the two scaffolders do not teach two ways to bind an object.

/**
 * The binding the starter object is declared and exported under: the one
 * `os g object <namespace>_item` would write ({@link scaffoldBinding}), so
 * `os init` and `os generate` name an object one way.
 */
function starterObjectBinding(namespace: string): string {
  return scaffoldBinding('object', `${namespace}_item`);
}

/** The object a template's starter files bind: its module and binding name. */
function starterObjectImport(namespace: string): string {
  return `import { ${starterObjectBinding(namespace)} } from '${barrelModuleSpecifier(`../objects/${namespace}_item.object.ts`)}';`;
}

/**
 * The starter object's barrel, `src/objects/index.ts`: the line
 * `os g object <namespace>_item` would append, read off the generator rather
 * than restated (#32393), so the barrel re-exports the object by name exactly
 * as every barrel line `os g object` writes beside it does.
 */
function starterObjectExport(namespace: string): string {
  return `${barrelExportLine('object', `${namespace}_item`, barrelModuleSpecifier(`${namespace}_item.object.ts`)).line}\n`;
}

/**
 * The comment above the starter object's declaration. The object is written
 * in the style `os g object` writes (#32393): `Field.*` builders, and the
 * binding exported by name and only by name, the way every starter file is
 * (maintainer ruling 7690621767); `scaffold-object-declaration-shape.test.ts`
 * holds every `*.object.ts` door to that one shape.
 */
function starterObjectExportsNote(importers: readonly string[]): string {
  return [
    '// Exported by name, the binding src/objects/index.ts re-exports, the way',
    '// `objectstack generate object` exports each object it writes. The same',
    `// name is the one ${importers.length === 1 ? 'this file imports' : 'these files import'}:`,
    ...importers.map((file) => `//   ${file}`),
  ].join('\n');
}

/** The plural label the starter app and list view show the starter object under. */
function starterObjectPlural(namespace: string): string {
  return `${toTitleCase(namespace)} Items`;
}

/**
 * The list view `os g view <namespace>_item` writes for the starter object,
 * with `fields` as its columns (every field the object declares, as the
 * generator lists them) and `note` as the comment saying where it is opened.
 */
function renderStarterListView(namespace: string, fields: readonly string[], note: readonly string[]): string {
  const object = starterObjectBinding(namespace);
  return `import * as UI from '@objectstack/spec/ui';
${starterObjectImport(namespace)}

/**
 * ${toTitleCase(`${namespace}_item`)} Views
 */
${note.map((line) => `// ${line}`.trimEnd()).join('\n')}
export const ${scaffoldBinding('view', `${namespace}_item`)}: UI.View = {
  // A views container is registered under the object it binds to: \`object\`
  // is its identity, so it declares no \`name\` or \`label\` of its own. The
  // label people see is the list view's, below.
  object: ${object}.name,
  list: {
    label: 'All ${starterObjectPlural(namespace)}',
    type: 'grid',
    columns: [
${fields.map((field) => `      { field: '${field}' },`).join('\n')}
    ],
    sort: [{ field: '${fields[0]}', order: 'asc' }],
    pagination: { pageSize: 25 },
  },
};
`;
}

/** The views barrel line `os g view <namespace>_item` appends. */
function starterViewExport(namespace: string): string {
  return barrelExportLine('view', `${namespace}_item`, barrelModuleSpecifier(`${namespace}_item.view.ts`)).line;
}

/**
 * `srcFiles` plus an empty barrel for every wired directory the template does
 * not already write an `index.ts` into.
 */
function withWiredBarrels(
  srcFiles: Record<string, (name: string, namespace: string) => string>,
): Record<string, (name: string, namespace: string) => string> {
  const out = { ...srcFiles };
  for (const b of SCAFFOLD_WIRED_BARRELS) {
    const barrel = `${b.dir}/index.ts`;
    if (barrel in out) continue;
    const render = () => renderEmptyWiredBarrel(b.stackKey, b.type);
    EMPTY_WIRED_BARRELS.add(render);
    out[barrel] = render;
  }
  return out;
}

export const TEMPLATES: Record<string, {
  description: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
  configContent: (name: string, namespace: string) => string;
  srcFiles: Record<string, (name: string, namespace: string) => string>;
}> = {
  app: {
    description: 'Full application with objects',
    get dependencies() {
      const v = pkgVersion();
      // No driver is listed on purpose. `@objectstack/runtime` already depends
      // on driver-sql / driver-sqlite-wasm / driver-memory, and every script
      // here runs through the CLI, which carries them too — so naming one was
      // redundant. Naming `driver-memory` specifically also read as an
      // endorsement: it is the LAST-RESORT rung of the dev step-down (native
      // better-sqlite3 → wasm SQLite → mingo), not the driver a new app should
      // start on. `objectstack dev` resolves sqlite by default.
      return {
        '@objectstack/spec': v,
        '@objectstack/runtime': v,
        '@objectstack/objectql': v,
      };
    },
    get devDependencies() {
      return {
        '@objectstack/cli': pkgVersion(),
        'typescript': SCAFFOLD_TYPESCRIPT_RANGE,
        'vitest': SCAFFOLD_VITEST_RANGE,
      };
    },
    scripts: {
      dev: 'objectstack dev',
      // `serve` is production mode and boots from the compiled artifact
      // (dist/objectstack.json). Compile first so `pnpm start` works straight
      // after `pnpm install` without a separate build step.
      start: 'objectstack compile && objectstack serve',
      build: 'objectstack compile',
      // The dev loop's one cloud step: build, publish a dev version, install it
      // into the organization's environment and wait until it is live.
      deploy: 'objectstack deploy',
      validate: 'objectstack validate',
      lint: 'objectstack lint',
      test: 'vitest run',
      typecheck: 'tsc --noEmit',
    },
    configContent: (name: string, namespace: string) => `import { defineStack } from '@objectstack/spec';
${renderWiredImports()}

// This file is a MODULE, and the whole module is the stack: the default
// export below is the base, and every NAMED export is merged onto it as a
// top-level stack key under its own name. A helper exported from here is
// therefore read as a stack key and the build refuses it — keep helpers in a
// sibling module and import them. Only names the stack schema declares
// (onEnable, functions, the collections) belong here as named exports.
export default defineStack({
  manifest: {
    id: 'com.example.${manifestIdSlug(name)}',
    namespace: '${namespace}',
    version: '0.1.0',
    type: 'app',
    name: '${toTitleCase(name)}',
    description: '${toTitleCase(name)} application built with ObjectStack',
    // Protocol compatibility range: the metadata-protocol major this app is
    // authored against. The runtime checks it before it loads anything, so a
    // runtime outside the range refuses this app at the boundary with the
    // exact migration command instead of crashing later. Scaffolding stamped
    // it to match the ObjectStack version you installed — change it when you
    // deliberately move to a new protocol major, not to silence a mismatch.
    // Guide: https://objectstack.ai/docs/upgrading
    engines: { protocol: '^${PROTOCOL_MAJOR}' },
  },

${renderWiredStackKeys(SCAFFOLD_APP_REQUIRES)}
});
`,
    srcFiles: withWiredBarrels({
      // The starter test the `test` script runs (#35218); the plugin template's
      // `package.test.ts` is the same shape and says why one has to ship.
      'app.test.ts': () => `import { describe, expect, it } from 'vitest';
import stack from '${barrelModuleSpecifier('objectstack.config.ts')}';
import * as objects from '${barrelModuleSpecifier('src/objects/index.ts')}';

// Importing objectstack.config.ts runs defineStack(), which checks the
// definition against the ObjectStack protocol and throws on anything the
// protocol refuses, so a definition the platform would refuse fails this file
// before any test in it runs.
//
// The test below reads what the app declares. To test what the engine does
// with a record (a required field refused, the rule a hook enforces, who sees
// which rows), add @objectstack/verify and boot the stack with bootStack; the
// objectstack-project skill shows how.
describe('this app', () => {
  it('is an app that hands every object in src/objects to the stack', () => {
    expect(stack.manifest?.type).toBe('app');

    // An object src/objects/index.ts exports is loaded only when the config
    // hands it to the stack. One the config drops is never loaded, and
    // \`objectstack validate\` neither counts nor checks it.
    const loaded = (stack.objects ?? []).map((object) => object.name);
    for (const object of Object.values(objects)) {
      expect(loaded).toContain(object.name);
    }
  });
});
`,
      'src/objects/index.ts': (_name, namespace) => starterObjectExport(namespace),
      'src/objects/__name___item.object.ts': (_name, namespace) => `import { ObjectSchema, Field } from '@objectstack/spec/data';

${starterObjectExportsNote(['src/apps/main.app.ts', `src/views/${namespace}_item.view.ts`])}
export const ${starterObjectBinding(namespace)} = ObjectSchema.create({
  name: '${namespace}_item',
  label: '${toTitleCase(namespace)} Item',
  fields: {
    // Each field through a \`Field.*\` builder (Field.textarea, Field.select,
    // Field.lookup, …), the way \`objectstack generate object\` writes them.
    name: Field.text({
      label: 'Name',
      required: true,
    }),
    description: Field.textarea({
      label: 'Description',
    }),
    status: Field.select({
      label: 'Status',
      options: [
        { label: 'Draft', value: 'draft' },
        { label: 'Active', value: 'active' },
        { label: 'Archived', value: 'archived' },
      ],
      defaultValue: 'draft',
    }),
  },

  // Field groups: the Details sections of an item's record page and of its
  // create and edit form, top to bottom in this order; a section's \`fields\`
  // list names its fields in display order. That placement is what displays
  // \`description\` and \`status\`. \`objectstack validate\` and
  // \`objectstack lint\` report a field that nothing displays or reads
  // (\`field-no-consumers\`) once the project holds a view, flow, dashboard or
  // anything else that could read it, so list each field you add in a section
  // too. Field groups versus a view's own form sections:
  // https://objectstack.ai/docs/ui/field-grouping-and-order
  fieldGroups: [
    { key: 'details', label: 'Details', fields: ['name', 'description', 'status'] },
  ],

  // Org-wide default (OWD): who can see records they don't own. 'private' is
  // owner-only until access is widened by a permission grant or a sharing
  // rule. Declaring it is required, deliberately: \`objectstack build\`
  // refuses an object that declares no OWD, so the baseline is always an
  // authored decision rather than an accident. The other values, and how to
  // widen access safely: https://objectstack.ai/docs/permissions/sharing-rules
  sharingModel: 'private',
});
`,
      // The starter app: what the Console lists beside the platform's own
      // apps, with the starter object as its one navigation entry. The bytes
      // `os g app main --object <namespace>_item` writes, the object bound by
      // import instead of by its typed-out name.
      'src/apps/index.ts': wiredBarrelExporting('app', () => [
        barrelExportLine('app', 'main', barrelModuleSpecifier('main.app.ts')).line,
      ]),
      'src/apps/main.app.ts': (name, namespace) => `import * as UI from '@objectstack/spec/ui';
${starterObjectImport(namespace)}

/**
 * Starter App
 */
// This project's app: what the Console lists beside the platform's own apps,
// and what puts an object in the Console's navigation. An object no app lists
// is still served over REST and MCP, but the Console has no route to it. A
// package whose manifest type is 'app' holds at most one app, so this is the
// one: to put another object in the Console, add a navigation entry for it
// below (a 'group' entry with children nests them) rather than a second app,
// and give it a list view — \`objectstack generate view OBJECT\` writes one.
//
// The object is referenced through its import, never as a typed-out name, so
// renaming it moves this entry with it. When you delete the starter object,
// delete its entry below too.
export const ${scaffoldBinding('app', 'main')}: UI.App = {
  name: '${namespace}_starter_app',
  label: '${toTitleCase(name)}',
  navigation: [
    {
      id: \`\${${starterObjectBinding(namespace)}.name}_nav\`,
      type: 'object',
      label: '${starterObjectPlural(namespace)}',
      objectName: ${starterObjectBinding(namespace)}.name,
    },
  ],
};
`,
      // The starter object's list view: what the app's entry above opens.
      'src/views/index.ts': wiredBarrelExporting('view', (_name, namespace) => [starterViewExport(namespace)]),
      'src/views/__name___item.view.ts': (_name, namespace) => renderStarterListView(
        namespace,
        ['name', 'description', 'status'],
        [
          `The list the Console opens from the \`${starterObjectPlural(namespace)}\` entry of`,
          'src/apps/main.app.ts. Every column names a field the object declares: a',
          'column naming a field it lacks renders blank. The object is referenced',
          'through its import, so renaming it moves this view with it. When you',
          'delete the starter object, delete this file and its export line in',
          'src/views/index.ts too.',
        ],
      ),
    }),
  },

  plugin: {
    description: 'Metadata package: declarative objects another stack loads',
    get dependencies() {
      return {
        '@objectstack/spec': pkgVersion(),
      };
    },
    get devDependencies() {
      return {
        '@objectstack/cli': pkgVersion(),
        'typescript': SCAFFOLD_TYPESCRIPT_RANGE,
        'vitest': SCAFFOLD_VITEST_RANGE,
      };
    },
    scripts: {
      build: 'objectstack compile',
      validate: 'objectstack validate',
      lint: 'objectstack lint',
      test: 'vitest run',
      typecheck: 'tsc --noEmit',
    },
    configContent: (name: string, namespace: string) => `import { defineStack } from '@objectstack/spec';
${renderWiredImports()}

// This file is a MODULE, and the whole module is the stack: the default
// export below is the base, and every NAMED export is merged onto it as a
// top-level stack key under its own name. A helper exported from here is
// therefore read as a stack key and the build refuses it — keep helpers in a
// sibling module and import them. Only names the stack schema declares
// (onEnable, functions, the collections) belong here as named exports.
export default defineStack({
  manifest: {
    id: 'com.example.plugin-${manifestIdSlug(name)}',
    namespace: '${namespace}',
    version: '0.1.0',
    type: 'plugin',
    name: '${toTitleCase(name)} Plugin',
    description: 'ObjectStack Plugin: ${toTitleCase(name)}',
    // Protocol compatibility range: the metadata-protocol major this plugin
    // is authored against. The runtime checks it before it loads anything, so
    // a runtime outside the range refuses this plugin at the boundary with
    // the exact migration command instead of crashing later. Scaffolding
    // stamped it to match the ObjectStack version you installed — change it
    // when you deliberately move to a new protocol major, not to silence a
    // mismatch.
    // Guide: https://objectstack.ai/docs/upgrading
    engines: { protocol: '^${PROTOCOL_MAJOR}' },
  },

${renderWiredStackKeys()}
});
`,
    srcFiles: withWiredBarrels({
      'src/objects/index.ts': (_name, namespace) => starterObjectExport(namespace),
      'src/objects/__name___item.object.ts': (_name, namespace) => `import { ObjectSchema, Field } from '@objectstack/spec/data';

${starterObjectExportsNote([`src/views/${namespace}_item.view.ts`])}
export const ${starterObjectBinding(namespace)} = ObjectSchema.create({
  name: '${namespace}_item',
  label: '${toTitleCase(namespace)} Item',
  fields: {
    // Each field through a \`Field.*\` builder (Field.textarea, Field.select,
    // Field.lookup, …), the way \`objectstack generate object\` writes them.
    name: Field.text({
      label: 'Name',
      required: true,
    }),
  },
  // Org-wide default (OWD): who can see records they don't own. 'private' is
  // owner-only until access is widened by a permission grant or a sharing
  // rule. Declaring it is required, deliberately: \`objectstack build\`
  // refuses an object that declares no OWD, so the baseline is always an
  // authored decision rather than an accident. The other values, and how to
  // widen access safely: https://objectstack.ai/docs/permissions/sharing-rules
  sharingModel: 'private',
});
`,
      // The starter object's list view, and no app (#32212). A view travels
      // with its object: a host that lists the object in its own navigation
      // opens this list. Navigation is the host's to compose — an app shipped
      // here would land in the app switcher of every stack that loads the
      // package — and this template has no `dev` or `start` script, so there
      // is no Console of its own for an app to fill.
      'src/views/index.ts': wiredBarrelExporting('view', (_name, namespace) => [starterViewExport(namespace)]),
      'src/views/__name___item.view.ts': (_name, namespace) => renderStarterListView(
        namespace,
        ['name'],
        [
          'The list a host opens for this object: a stack that loads this package',
          'and names the object in its app navigation shows these columns. Every',
          'column names a field the object declares: a column naming a field it',
          'lacks renders blank. The object is referenced through its import, so',
          'renaming it moves this view with it.',
        ],
      ),
      // The starter test the `test` script above runs (#25175). Without a test
      // file, `vitest run` exits 1 with "No test files found", so a fresh
      // project failed its own `npm test`. It loads the package's stack —
      // `defineStack`'s strict parse, the protocol's own refusal path — and
      // asserts what a host receives: a `plugin` that hands every object the
      // `src/objects` barrel exports to the stack. It deliberately boots no
      // engine: that needs `@objectstack/verify` declared and a vitest config
      // for the boot's timeout and logs, and the comment points the author at
      // the documented harness for that step instead.
      // `test/scaffold-test-script-passes.test.ts` runs it in a sandbox, and
      // `test/scaffold-emission-typechecks.test.ts` type-checks it.
      'package.test.ts': () => `import { describe, expect, it } from 'vitest';
import stack from '${barrelModuleSpecifier('objectstack.config.ts')}';
import * as objects from '${barrelModuleSpecifier('src/objects/index.ts')}';

// This package is the stack objectstack.config.ts exports: what another stack
// receives when it loads the package. Importing that file runs defineStack(),
// which checks the definition against the ObjectStack protocol and throws on
// anything the protocol refuses, so a definition another stack would refuse
// fails this file before any test in it runs.
//
// The test below reads what the package declares. To test what the engine
// does with a record, such as refusing an item saved without its required
// name, boot the stack with @objectstack/verify:
// https://objectstack.ai/docs/protocol/kernel/plugin-spec#plugin-testing
describe('this package', () => {
  it('is a plugin that hands every object in src/objects to the stack', () => {
    expect(stack.manifest?.type).toBe('plugin');

    // An object src/objects/index.ts exports is loaded only when the config
    // hands it to the stack. One the config drops is never loaded, and
    // \`objectstack validate\` neither counts nor checks it.
    const loaded = (stack.objects ?? []).map((object) => object.name);
    for (const object of Object.values(objects)) {
      expect(loaded).toContain(object.name);
    }
  });
});
`,
    }),
  },

  empty: {
    description: 'Minimal project: a config file and one starter test',
    get dependencies() {
      return {
        '@objectstack/spec': pkgVersion(),
      };
    },
    get devDependencies() {
      return {
        '@objectstack/cli': pkgVersion(),
        'typescript': SCAFFOLD_TYPESCRIPT_RANGE,
        'vitest': SCAFFOLD_VITEST_RANGE,
      };
    },
    scripts: {
      build: 'objectstack compile',
      validate: 'objectstack validate',
      lint: 'objectstack lint',
      test: 'vitest run',
      typecheck: 'tsc --noEmit',
    },
    configContent: (name: string, namespace: string) => `import { defineStack } from '@objectstack/spec';

// This file is a MODULE, and the whole module is the stack: the default
// export below is the base, and every NAMED export is merged onto it as a
// top-level stack key under its own name. A helper exported from here is
// therefore read as a stack key and the build refuses it — keep helpers in a
// sibling module and import them. Only names the stack schema declares
// (onEnable, functions, the collections) belong here as named exports.
export default defineStack({
  manifest: {
    id: 'com.example.${manifestIdSlug(name)}',
    namespace: '${namespace}',
    version: '0.1.0',
    type: 'app',
    name: '${toTitleCase(name)}',
    description: '',
    // Protocol compatibility range: the metadata-protocol major this app is
    // authored against. The runtime checks it before it loads anything, so a
    // runtime outside the range refuses this app at the boundary with the
    // exact migration command instead of crashing later. Scaffolding stamped
    // it to match the ObjectStack version you installed — change it when you
    // deliberately move to a new protocol major, not to silence a mismatch.
    // Guide: https://objectstack.ai/docs/upgrading
    engines: { protocol: '^${PROTOCOL_MAJOR}' },
  },
});
`,
    // The starter test the `test` script runs (#35218): the bundled template's
    // CI runs `pnpm test`, and a `test` script with no test file fails (see the
    // plugin template's `package.test.ts`). It reads the definition only; the
    // comment points at `bootStack` for tests that need the engine.
    srcFiles: {
      'project.test.ts': () => `import { describe, expect, it } from 'vitest';
import stack from '${barrelModuleSpecifier('objectstack.config.ts')}';

// Importing objectstack.config.ts runs defineStack(), which checks the
// definition against the ObjectStack protocol and throws on anything the
// protocol refuses, so a definition the platform would refuse fails this file
// before any test in it runs.
//
// The test below reads what the project declares. To test what the engine
// does with a record (a required field refused, the rule a hook enforces, who
// sees which rows), add @objectstack/verify and boot the stack with bootStack;
// the objectstack-project skill shows how.
describe('this project', () => {
  it('declares an app with a namespace', () => {
    expect(stack.manifest?.type).toBe('app');
    expect(stack.manifest?.namespace).toBeTruthy();
  });
});
`,
    },
  },
};

function toTitleCase(str: string): string {
  return str.replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function printWarning(msg: string) {
  console.log(chalk.yellow(`  ⚠ ${msg}`));
}

/**
 * Print the closing "Created files" summary from a walk of the FINISHED
 * project directory, not from a list accumulated while writing the
 * template. A list built during the copy phase is printed before `<pm>
 * install` runs and so can never name `pnpm-lock.yaml`, `package-lock.json`,
 * `node_modules/`, or anything else the package manager writes — the exact
 * gap this replaces (measured: a fresh `init` omitted a 138 KB
 * `pnpm-lock.yaml` and a 575 MB `node_modules/` from its own "Created
 * files" list). Reuses `create-objectstack`'s `created-summary.ts` (see its
 * header for the reachability measurement that made a hand-accumulated
 * list untenable for that scaffolder) instead of a second copy of the same
 * renderer — the two scaffold paths already drifted once (closed by commit 6d441e41f) from
 * carrying separate implementations of the same list.
 *
 * Called once, after the install attempt (success OR failure) has run its
 * course, so it always reports the real state of disk at that point rather
 * than a promise: on a failed install it shows whatever partial state the
 * failure left behind instead of silently disappearing.
 */
function printCreatedFilesSummary(targetDir: string, wasEmpty: boolean) {
  const entries = summarizeTree(targetDir);
  if (entries.length === 0) return;

  console.log(chalk.bold(wasEmpty ? '  Created files:' : '  Project contents:'));
  if (!wasEmpty) {
    console.log(chalk.dim('    (the directory already had contents; this lists all of it)'));
  }

  const width = Math.min(44, Math.max(...entries.map((e) => e.path.length)) + 2);
  for (const entry of entries) {
    const note = describeEntry(entry);
    const pad = note ? entry.path.padEnd(width) : entry.path;
    console.log(chalk.green(`    + ${pad}${note ? chalk.dim(note) : ''}`));
  }
  console.log('');
}

/**
 * Write a template's `srcFiles` into `targetDir` and return the relative paths
 * written, in creation order.
 *
 * File paths use `__name__` as a placeholder for the NAMESPACE (not the npm
 * name) so generated identifiers stay snake_case even when the project name
 * contains hyphens (`my-app` → namespace `my_app` → `src/objects/my_app_item.object.ts`).
 *
 * Exported so the scaffold pin test generates projects through the real
 * emitter instead of a copy of it. A test that re-implemented this loop could
 * drift from it silently, and the drift would land in exactly the class the
 * pin exists to catch: a shipped template the CLI's own rules refuse.
 */
export function writeTemplateSrcFiles(
  srcFiles: Record<string, (name: string, namespace: string) => string>,
  targetDir: string,
  projectName: string,
  namespace: string,
): string[] {
  const written: string[] = [];
  for (const [filePath, contentFn] of Object.entries(srcFiles)) {
    const resolvedPath = filePath.replace(/__name__/g, namespace);
    const fullPath = path.join(targetDir, resolvedPath);
    const dir = path.dirname(fullPath);

    // An empty wired barrel is written only where none exists (#20215): see
    // EMPTY_WIRED_BARRELS for the author's file this would overwrite.
    if (EMPTY_WIRED_BARRELS.has(contentFn) && fs.existsSync(fullPath)) continue;

    // A wired barrel that carries the template's own export lines is, where a
    // barrel already exists, APPENDED to rather than overwritten: the author's
    // exports stay, and each line of the template's the file lacks is added,
    // so the template's scaffold is still wired (see WIRED_BARREL_EXPORTS).
    const exportLines = WIRED_BARREL_EXPORTS.get(contentFn);
    if (exportLines && fs.existsSync(fullPath)) {
      const before = fs.readFileSync(fullPath, 'utf8');
      const present = new Set(before.split(/\r?\n/));
      const missing = exportLines(projectName, namespace).filter((line) => !present.has(line));
      if (missing.length > 0) {
        const separator = before === '' || before.endsWith('\n') ? '' : '\n';
        fs.writeFileSync(fullPath, `${before}${separator}${missing.map((line) => `${line}\n`).join('')}`);
        written.push(resolvedPath);
      }
      continue;
    }

    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    fs.writeFileSync(fullPath, contentFn(projectName, namespace));
    written.push(resolvedPath);
  }
  return written;
}

/**
 * Detect the package manager that invoked this CLI by inspecting
 * `npm_config_user_agent` (set by every modern PM). Falls back to `npm`,
 * which is universally available and the safest default for `npx`-style
 * invocations.
 */
export function detectPackageManager(env: NodeJS.ProcessEnv = process.env): 'npm' | 'pnpm' | 'yarn' | 'bun' {
  const ua = env.npm_config_user_agent || '';
  if (ua.startsWith('pnpm')) return 'pnpm';
  if (ua.startsWith('yarn')) return 'yarn';
  if (ua.startsWith('bun')) return 'bun';
  return 'npm';
}

/**
 * npm's hard ceiling on a package name, the scope included.
 *
 * Exported because `os create` does NOT validate the same string this file
 * does: it composes its argument into a scoped name
 * (`@objectstack/plugin-<name>`) and has to measure the COMPOSED string
 * against this limit. Restating the number over there is exactly how the two
 * scaffolders came to disagree in the first place.
 */
export const NPM_PACKAGE_NAME_MAX_LENGTH = 214;

/**
 * Validate that `name` is a usable npm package name AND a safe directory
 * segment. Mirrors the subset of rules used by `npm init`/`create-vite`.
 *
 * Exported for `os create`, which took none of this and therefore accepted
 * names npm refuses — `os create plugin "My App"` wrote `./plugin-My App/`
 * carrying `name: "@objectstack/plugin-My App"`, while `os init "My App"`
 * refused the same input before touching the disk. The rule set is shared
 * rather than copied so a rule added here reaches both scaffolders; the one
 * check `create` needs and `init` cannot (the length of the composed scoped
 * name) lives next to the composition, in `create.ts`.
 */
export function validateProjectName(name: string): string | null {
  if (!name) return 'Project name is required';
  if (name.length > NPM_PACKAGE_NAME_MAX_LENGTH) {
    return `Project name must be ≤ ${NPM_PACKAGE_NAME_MAX_LENGTH} characters`;
  }
  if (/[A-Z]/.test(name)) return 'Project name must be lowercase';
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) {
    return 'Project name must start with a lowercase letter or digit and contain only [a-z0-9._-]';
  }
  if (name.includes('/') || name.includes('\\') || name === '.' || name === '..') {
    return 'Project name must not contain path separators';
  }
  return null;
}

export default class Init extends Command {
  static override id = 'init';

  static override description = 'Initialize a new ObjectStack project';

  static override args = {
    name: Args.string({
      description: 'Project name. When provided, a new directory with this name is created; otherwise the current directory is used.',
      required: false,
    }),
  };

  static override flags = {
    template: Flags.string({
      char: 't',
      // The word `plugin` names two different artifacts in this CLI and only one
      // of them is a template here: `-t plugin` writes a METADATA PACKAGE
      // (declarative objects, compiled), while `os create plugin` writes a
      // KERNEL CODE plugin (TypeScript implementing `Plugin`). The flag
      // spellings are published surface and unchanged (#16484); the nouns are
      // what tell the two apart. See the chooser in
      // content/docs/deployment/cli.mdx under `os init`.
      description: 'Template: app, plugin (a metadata package), empty',
      default: 'app',
    }),
    install: Flags.boolean({ description: 'Install dependencies', default: true, allowNo: true }),
    'package-manager': Flags.string({
      char: 'p',
      description: 'Package manager to use for install (auto-detected from npm_config_user_agent)',
      options: ['npm', 'pnpm', 'yarn', 'bun'],
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Init);

    printHeader('Init');

    const startCwd = process.cwd();
    const template = TEMPLATES[flags.template];

    // Every refusal in this command renders its sentence ONCE: the `✗` line it
    // prints itself, with the hint under it, and then `this.exit(2)`. It used to
    // end in `this.error(<the same sentence>)`, which hands oclif's entry point
    // the sentence to render a second time as an `Error:` block on stderr — one
    // refusal read twice across two streams. `this.exit(n)` raises the same
    // signal and renders nothing, and `2` is the status `this.error` raised, so
    // the exit status is unchanged. That is the split `isReportedError` guards
    // (`utils/format.ts`): one rendering per refusal.
    if (!template) {
      printError(`Unknown template: ${flags.template}`);
      console.log(chalk.dim(`  Available: ${Object.keys(TEMPLATES).join(', ')}`));
      this.exit(2);
    }

    // Resolve target directory + project name.
    //
    // If a name is supplied, scaffold into ./<name>/ (created if missing).
    // This matches `npm create`, `pnpm create`, `vite`, etc. — the user's
    // confusion in the bug report came from `init my-app` overwriting the
    // current directory while the printed summary said "Project: my-app".
    //
    // If no name is supplied, scaffold into the current directory and use
    // its basename as the project name.
    let targetDir: string;
    let projectName: string;
    if (args.name) {
      const nameError = validateProjectName(args.name);
      if (nameError) {
        printError(nameError);
        this.exit(2);
      }
      projectName = args.name;
      targetDir = path.resolve(startCwd, args.name);
      if (fs.existsSync(targetDir)) {
        const entries = fs.readdirSync(targetDir).filter((e) => e !== '.git');
        if (entries.length > 0) {
          const msg = `Target directory ${targetDir} is not empty`;
          printError(msg);
          console.log(chalk.dim('  Choose a different name or remove the existing directory first.'));
          this.exit(2);
        }
      } else {
        // Bounded (#23858): a target that can never be made — this command
        // run inside `/proc` — is refused at once with the OS's code and the
        // path. Node's recursive mkdir looped on it, printing nothing.
        makeDirectorySync(targetDir);
      }
    } else {
      targetDir = startCwd;
      projectName = path.basename(startCwd);
      const nameError = validateProjectName(projectName);
      if (nameError) {
        printError(`Current directory name "${projectName}" is not a valid project name. ${nameError}`);
        console.log(chalk.dim('  Re-run with an explicit name: `objectstack init my-app`'));
        this.exit(2);
      }
    }

    // Check for existing config
    if (fs.existsSync(path.join(targetDir, 'objectstack.config.ts'))) {
      printError(`objectstack.config.ts already exists in ${targetDir}`);
      console.log(chalk.dim('  Use `objectstack generate` to add metadata to an existing project'));
      this.exit(2);
    }

    // Convert the npm-name (which allows hyphens, dots, scopes) into a
    // valid ObjectStack namespace identifier. Threaded into every template
    // function so object names use `${namespace}_${shortName}` form and
    // satisfy `defineStack()` validation.
    const namespace = sanitizeNamespace(projectName);

    printKV('Project', projectName);
    printKV('Namespace', namespace);
    printKV('Template', `${flags.template} — ${template.description}`);
    printKV('Directory', targetDir);
    console.log('');

    // Read BEFORE the first write. The named-arg branch above refuses a
    // non-empty target, but the no-name branch scaffolds into whatever the
    // current directory already is — the closing summary is a walk of that
    // directory, so it must know whether it is entitled to call what it
    // finds "Created files" (mirrors create-objectstack's own `targetWasEmpty`).
    let targetWasEmpty = true;
    try {
      targetWasEmpty = fs.readdirSync(targetDir).filter((e) => e !== '.git').length === 0;
    } catch {
      // targetDir does not exist — treated as empty (defensive; both
      // branches above already create or verify it before this point).
    }

    let installSucceeded = false;
    let installAttempted = false;
    // Resolved before the install branch, not inside it: the Next-steps block
    // below names this package manager whether or not an install ran. Resolved
    // only under `--install`, a `--no-install` run kept a literal `'npm'` and
    // printed `npm install` even for `--package-manager pnpm` or a pnpm-invoked
    // run — the hardcoded answer `create-objectstack`'s Next steps are pinned
    // against (`scaffold-next-steps-pm.test.ts`).
    const chosenPm: 'npm' | 'pnpm' | 'yarn' | 'bun' =
      (flags['package-manager'] as 'npm' | 'pnpm' | 'yarn' | 'bun' | undefined) ?? detectPackageManager();

    try {
      // 1. Create package.json if missing
      const pkgPath = path.join(targetDir, 'package.json');
      if (!fs.existsSync(pkgPath)) {
        const pkg = renderScaffoldPackageJson(projectName, template);
        fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
      } else {
        printInfo('package.json already exists, skipping');
      }

      // 1b. Create pnpm-workspace.yaml so pnpm compiles the native deps the
      // standalone store needs (see SCAFFOLD_BUILT_DEPENDENCIES). Harmless for
      // npm/yarn/bun, which ignore this file and build native modules anyway.
      // Use an exclusive write ('wx') rather than exists()-then-write so the
      // "don't clobber an existing file" check is atomic (no TOCTOU race).
      const pnpmWorkspacePath = path.join(targetDir, 'pnpm-workspace.yaml');
      try {
        fs.writeFileSync(pnpmWorkspacePath, renderPnpmWorkspaceYaml(), { flag: 'wx' });
      } catch (err: any) {
        if (err?.code !== 'EEXIST') throw err;
      }

      // 2. Create objectstack.config.ts
      const configContent = template.configContent(projectName, namespace);
      fs.writeFileSync(path.join(targetDir, 'objectstack.config.ts'), configContent);

      // 3. Create tsconfig.json if missing
      const tsconfigPath = path.join(targetDir, 'tsconfig.json');
      if (!fs.existsSync(tsconfigPath)) {
        // The shared emission policy, not a second copy of it — every option
        // below used to be restated here and again in `create.ts`.
        const tsconfig = renderScaffoldTsconfig({
          rootDir: '.',
          include: SCAFFOLD_TSCONFIG_INCLUDE_WITH_ROOT_CONFIG,
        });
        fs.writeFileSync(tsconfigPath, JSON.stringify(tsconfig, null, 2) + '\n');
      }

      // 4. Create src files (see `writeTemplateSrcFiles` for the `__name__`
      //    placeholder rule and why the loop is exported).
      writeTemplateSrcFiles(template.srcFiles, targetDir, projectName, namespace);

      // 5. Create .gitignore if missing
      const gitignorePath = path.join(targetDir, '.gitignore');
      if (!fs.existsSync(gitignorePath)) {
        fs.writeFileSync(gitignorePath, `node_modules/\ndist/\n*.tsbuildinfo\n`);
      }

      // Install dependencies
      if (flags.install) {
        printStep(`Installing dependencies with ${chosenPm}...`);
        installAttempted = true;
        const { execSync } = await import('child_process');
        try {
          execSync(`${chosenPm} install`, { stdio: 'inherit', cwd: targetDir });
          installSucceeded = true;
        } catch {
          printWarning(`Dependency installation with ${chosenPm} failed. Run \`${chosenPm} install\` manually in ${targetDir}.`);
        }
      }

      // Created-files summary — printed HERE, after the install attempt has
      // run its course (whether it succeeded or failed), so it can name what
      // `<pm> install` wrote. See `printCreatedFilesSummary` for why.
      printCreatedFilesSummary(targetDir, targetWasEmpty);

      // Self-test the scaffold so we catch template regressions before the
      // user discovers them by running `objectstack dev`. Only runs when deps
      // are present — `defineStack()` validation lives in `@objectstack/spec`.
      //
      // This used to check only that the rendered config LOADED and carried a
      // `manifest.namespace`, which is how the CLI shipped a `-t app` template
      // its own author-time rules refused: `init` printed `✓ Scaffold
      // validated`, and the documented next command — `npm run dev` — died on
      // `security-owd-unset` before the dev server ever started. The self-test
      // now runs the same rule set `dev` reaches through `os compile`
      // (`SCAFFOLD_RULE_COMMAND`), so a template that cannot compile fails
      // HERE, at generation time, in CI, instead of at a user's first `dev`.
      // It is a shift-left, not a new bar: same registry, same command tier.
      if (installSucceeded) {
        printStep('Validating scaffold...');
        let scaffoldRejected = false;
        try {
          const report = await validateScaffold(targetDir);

          // [#11642] The SAME printer `os build` renders its advisories with
          // — this block was a byte-for-byte copy of it, cap included — so the
          // two cannot drift, and the remainder now gets named here too.
          //
          // ⛔ …but with NO pointer, and that is the point of the third
          // argument. `os build`'s notice ends "re-run with --json for the
          // full list"; `os init` declares no `--json` flag at all (see
          // `static override flags` above), so offering it here would name a
          // remedy that does not exist and send the author to a dead end.
          // Stating the remainder without a pointer is the honest form.
          printAuthoringAdvisories(report.advisories, AUTHORING_ADVISORY_PRINT_LIMIT, null);

          if (report.schemaError) {
            printError('Scaffold validation failed: rendered config does not satisfy the protocol schema');
            formatZodErrors(report.schemaError);
            scaffoldRejected = true;
          } else if (report.errors.length > 0) {
            // Report every failing rule at once, like `os validate` / `os build`.
            printError(
              `Scaffold validation failed: author-time rules rejected the generated project (${report.errors.length} issue${report.errors.length > 1 ? 's' : ''})`,
            );
            // [#11642] Same printer as `os build` / `os validate`, and again
            // with no `--json` pointer — this command has no such flag. The
            // remedy this site DOES have is the line printed below: a scaffold
            // its own generator's rules reject is a CLI bug, so the action is
            // to report it, not to read a longer list.
            printAuthoringRuleErrors(report.errors, { remedy: null });
            scaffoldRejected = true;
          } else {
            printSuccess(
              `Scaffold validated (namespace: ${report.namespace}; ${report.ruleCount} author-time rules passed)`,
            );
          }
        } catch (err: any) {
          printError(`Scaffold validation failed: ${err.message || err}`);
          scaffoldRejected = true;
        }

        if (scaffoldRejected) {
          console.log(chalk.dim('  This is a CLI bug — please report it at https://github.com/objectstack-ai/objectstack/issues'));
          this.exit(2);
        }
      }

      if (!installAttempted || installSucceeded) {
        printSuccess('Project initialized!');
        console.log('');
        console.log(chalk.bold('  Next steps:'));
        if (targetDir !== startCwd) {
          console.log(chalk.dim(`    cd ${path.relative(startCwd, targetDir) || '.'}`));
        }
        const runCmd = chosenPm === 'npm' ? 'npx objectstack' : `${chosenPm} exec objectstack`;
        if (!installAttempted) {
          console.log(chalk.dim(`    ${chosenPm} install            # Install dependencies`));
        }
        console.log(chalk.dim(`    ${runCmd} validate   # Check configuration`));
        console.log(chalk.dim(`    ${runCmd} dev        # Start development server`));
        console.log(chalk.dim(`    ${runCmd} generate   # Add objects, views, etc.`));
        console.log('');
      } else {
        // Install failed — surface clear remediation instead of pretending success.
        printError('Project scaffolded, but dependency installation failed.');
        console.log('');
        console.log(chalk.bold('  To finish setup:'));
        if (targetDir !== startCwd) {
          console.log(chalk.dim(`    cd ${path.relative(startCwd, targetDir) || '.'}`));
        }
        console.log(chalk.dim(`    ${chosenPm} install`));
        console.log('');
        this.exit(2);
      }

    } catch (error: any) {
      // The two refusals above (scaffold self-test, dependency install) already
      // printed their `✗` line and raised the exit signal with `this.exit(2)`.
      // Re-reporting it here printed the refusal a second time.
      if (isExitSignal(error)) throw error;
      printError(error.message || String(error));
      this.exit(2);
    }
  }
}
