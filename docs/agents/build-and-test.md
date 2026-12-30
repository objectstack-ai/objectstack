# Build & Test — the explanations behind the rules

Companion to [`AGENTS.md` › Build & Test](../../AGENTS.md#build--test) and to
[Touched `packages/spec`?](../../AGENTS.md#touched-packagesspec-regenerate-its-artifacts-before-pushing). Every
paragraph below moved here verbatim out of `AGENTS.md` (ruling records 6417533492, letter A, and 7415367635, option B:
the mechanism prose moves, each rule stays as one executable sentence plus a pointer here, in `AGENTS.md` or, for the
SDUI manifest, in `ui/AGENTS.md`). `AGENTS.md` is the authority: it carries every rule, and where a paragraph below
reads as a rule, the sentence in `AGENTS.md` is the binding spelling. To pull a paragraph back, edit `AGENTS.md` (a
governed surface, Tier H) and delete it here in the same PR, so the text exists in exactly one place.

## Why a test the `tsconfig.json` misses is hidden

← [`AGENTS.md` › Build & Test](../../AGENTS.md#build--test)

`tsc --noEmit` reads that config, so a test it misses is hidden from the very check
  the `typecheck` script advertises. `check:type-check-coverage` fails both spellings
  per file: an `exclude` naming it, an `include` that never does.

## TS7006 piles: the missing `.js` extension

← [`AGENTS.md` › Build & Test](../../AGENTS.md#build--test)

under `moduleResolution: NodeNext` a relative import
  missing its `.js` extension does not resolve and every symbol it names becomes
  `any`.

## Why the cross-package gate needs a spelling it knows

← [`AGENTS.md` › Build & Test](../../AGENTS.md#build--test)

`pnpm check:cross-package-test-inputs` keeps CI's idea of a test's inputs equal to its
real inputs: a test whose reads escape its package is invisible to both
`turbo ls --affected` and the `test` task's input hashing, so a pin written to catch
cross-package drift sits green through exactly the drift it exists to catch. The gate
finds those tests by scanning source text, so it sees only the spellings it knows, and an
unrecognised one produces no flag — no declaration, silently.

## What the cross-package gate deliberately does not flag

← [`AGENTS.md` › Build & Test](../../AGENTS.md#build--test)

Two things it deliberately does not flag: a path that climbs out and lands in
`node_modules` (an installed dependency is not a repo source input), and a path that
climbs out and comes straight back in. What it does flag is judged on the **shallowest**
point a path reaches, not where it ends.

## What the fresh flag seeds

← [`AGENTS.md` › Build & Test](../../AGENTS.md#build--test)

`--fresh`: ephemeral tempdir (auto-deleted on exit) + `--seed-admin` (POSTs sign-up, prints creds — default
`admin@objectos.ai` / `admin123`, override via `--admin-email`/`--admin-password`). The seeded admin is auto-promoted to
**platform admin** (the system seed identity `usr_system` is skipped), so Setup/Studio are reachable on first login.

## Why the separator works for dev scripts and not for vitest

← [`AGENTS.md` › Build & Test](../../AGENTS.md#build--test)

pnpm forwards the `--` separator itself into the child's argv, so this spelling only works
where the receiving CLI tolerates a leading `--`.

## The shared vitest time limits

A test and a hook in a package under `packages/` run under 60 s, not under vitest's own 5 s and 10 s. The two
numbers live in one place, `SHARED_TEST_LIMITS` in `packages/qa/vitest-filter-preflight/src/shared-test-limits.ts`, and
a package-root config takes them by `export default withSharedTestLimits(defineConfig({ … }))` or by re-exporting
`vitest.preset.mts`. A limit that a package, a project, a suite,
a case or a hook sets for itself wins, also a lower one. `scripts/check-console-intercept-disarm.mjs` is red for a
config that takes neither the shared limits nor both limits of its own.

The higher limit does not hide a test that got slower: a case past 5 s and the hooks of a suite or a file past 10 s
print one report-only line in the run's log.

```
[slow-wait] vitest-test 6003ms (old limit 5000ms): src/x.test.ts > suite > case
```

## The SDUI manifest in CI

← [`ui/AGENTS.md` › Registry change](../../ui/AGENTS.md#registry-change-regenerate-the-committed-manifest)

CI's `Build & E2E UI` runs it too and fails
when the committed `sdui.manifest.json` differs, the merge queue's combined tree included, and the console build
ships that same tracked file in `packages/console/dist/`.

## The merge-queue speed budget

← [`AGENTS.md` › Build & Test](../../AGENTS.md#build--test)

The numbers in `scripts/ci/queue-budget.json` are the maintainer's: a 22-minute median and a 32-minute p90 alarm,
set against the `merge_group` baseline the file records. Every Monday `queue-duration-budget.yml` reads the last
7 days of queue runs with `scripts/ci/queue-duration.mjs`, whose header defines what one reading measures; an over
week files or refreshes the one speed-up card, and a week within budget writes nothing. A PR's own before/after
median stays advisory because a gate grading a duration reports and never reds a required job.

## What the `check:generated` wrapper encodes

← [`AGENTS.md` › Touched `packages/spec`?](../../AGENTS.md#touched-packagesspec-regenerate-its-artifacts-before-pushing)

Principles the wrapper encodes (its own output is the authority on detail):

- **`--fix` is deliberately narrow.** Regenerating the whole set on principle rewrites
  artifacts whose staleness you never saw, so a real semantic change lands silently
  inside a mechanical diff. Let the check say which are stale, regenerate those.
- **No `check:` script regenerates anything** — a gate that regenerates edits your
  working tree and reports nothing. Generation belongs to the **caller** (`pnpm build`,
  or the `check:authorable-surface` gate whose `--check` mode writes only the
  gitignored tree). Consequence: `check:docs` is not self-sufficient — run the `build`
  line first; `build-docs.ts` refuses loudly on a missing or stale tree.
- **The gate → generator ledger self-reconciles against `package.json`** on every run
  and on every PR (`--reconcile-only` in lint.yml's required typecheck job): a new
  `check:`/`gen:` script nobody classified fails its own PR instead of quietly dropping
  out of coverage.
- **`check:api-surface` and `check:exported-any` read the built `dist/*.d.ts`, not
  `src/`.** A stale `dist` makes the first report *other people's* exports as
  **removed** ("N breaking (removed/narrowed)") when nothing was removed at all —
  rebuild before you believe it, and before you file a bug about `main` being red.
- **The pure source audits** (`check:liveness`, `check:empty-state`,
  `check:skill-examples`, `check:exported-any`, `check:dual-source-exports`) have no
  generator — a failure there is a real finding to fix, never an artifact to
  regenerate; `check:generated` names them as deliberately not run, so its "all up to
  date" never reads as "everything passed". `check:exported-any` exists because the
  `api-surface/` snapshot records that an export *exists*, never what it *resolves to*
  — a recursive Zod schema annotated `z.ZodType<any>` compiles, validates, and silently
  throws the type away; annotate with the real type (`QueryAST` in
  `src/data/query.zod.ts` is the pattern). `check:dual-source-exports` asks whether a
  name on two entries is one declaration re-exported (fine) or two declarations sharing
  a name, with accepted cases in the shrink-only, hand-edited
  `dual-source-exports.baseline.json`.

Some generators have **no** gate at all. Nothing verifies `gen:openapi` and `gen:sbom`
are current, and `gen:migration-registry` writes gitignored output that install, build and
test regenerate; the wrapper reports each of them every run rather than staying silent.
