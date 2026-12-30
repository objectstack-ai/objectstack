// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * cross-package-test-inputs -- the DECLARATION TABLE of which packages' tests
 * read outside their own directory, and the repo-relative globs they read.
 *
 * The table itself is documented on the export below. This header is about
 * where the table LIVES, which is a separate decision and a measured one.
 *
 * ## Why a plain module, and not the gate that acts on it (#11511)
 *
 * Three scripts read this table's consequences and two of them read the table
 * itself:
 *
 *   scripts/check-cross-package-test-inputs.mjs   the gate (Layers A and B)
 *   scripts/check-ci-filter-parity.mjs            Layer C, reads this table
 *
 * It used to live inside the first of those, exported for the second. That is
 * a gate acting as a library, and `scripts/pm/dispatch-gates.mjs` cannot follow
 * it: the derivation follows a gate's first-party imports one level, but
 * deliberately NEVER into a module that is itself a discovered gate file. So
 * the parity gate -- whose population this table literally IS -- derived
 * nothing for a card that edits it. Measured on 589758d22, as the (gate, file)
 * pairs the derivation would have named:
 *
 *   scripts/check-ci-filter-parity.mjs      1 pair  ->  3253  (+3252, honest)
 *
 * Moving the table to a module no workflow invokes makes that lead derivable
 * through the EXISTING follow, with no rule change in the derivation -- the
 * shape `scripts/workspace-enumerator.mjs` and `scripts/i18n-bundle-surface.mjs`
 * already have.
 *
 * ## ⛔ THIS MODULE DECLARES A PATH POPULATION -- KEEP PURE HELPERS OUT OF IT
 *
 * The inverse of `workspace-enumerator.mjs`'s rule, and it is the reason this
 * file and `scripts/glob-match.mjs` are two files rather than one.
 *
 * The follow appends a followed module's watch hints to EVERY importer, whole,
 * regardless of which binding the importer actually named. The globs below are
 * a population: measured on 589758d22 they cover 3253 of the repo's 6603
 * tracked files. `scripts/check-examples-live-imports.mjs` wants one string
 * predicate and nothing else -- its own subject is `examples/` -- so if the
 * predicates lived here it would inherit all 3253:
 *
 *   check:examples-live-imports          241 pairs  ->  3346  (+3105, fabricated)
 *
 * That is the exact trade dispatch-gates already refuses on provenance, rebuilt
 * one file further out by a tidy-up. A fabricated lead is pasted into every
 * dispatch prompt whose surface brushes it and the dev who runs it cannot tell
 * it from a real one, which is why it is refused even though it is cheaper than
 * the pairs this file gladly hands the parity gate. The predicates therefore
 * live in `scripts/glob-match.mjs`, which declares no population at all and
 * pins that property against its own bytes.
 *
 * The rule for the next author, in one line: a binding that is a PREDICATE goes
 * in glob-match.mjs, a binding that is a DECLARATION goes here, and neither
 * file grows the other's kind.
 *
 * ## Inert on import
 *
 * No CLI, no top-level statement that runs anything -- `check:entry-guard`'s
 * second rule, which exists because importing a gate for its exports used to
 * run the gate (#10610, and the hand-copied `globToRegExp` that defect caused).
 * A file of declarations satisfies it by construction; keep it that way.
 */

/**
 * Packages whose test suites read files outside their own directory, with the
 * repo-relative globs they really read. Keep a glob as NARROW as the evidence
 * allows and no narrower: too wide only costs cache invalidation, too narrow
 * silently restores the #7802 blind spot for that package.
 *
 * Every entry names the test that justifies it, so the next person can check
 * the radius against the code rather than trusting the glob.
 *
 * A rationale may cite a sibling path as an EXAMPLE only when that path is
 * structurally unable to change status. The mention-shape entries below all
 * reach for `check-nul-bytes.mjs`, which is load-bearing rather than habit:
 * no test has a reason to READ a gate script, so "named rather than read"
 * stays true of it for as long as the sentence exists. A path under active
 * test does not qualify -- `sync-template-versions.mjs` was cited that way
 * until #9763 taught the collector to see the split-segment read that
 * `template-version-stamps.test.ts` had been making all along, and every
 * sentence naming it went false at once, in copies that had to be retired one
 * at a time. Cite the invariant example, or name no sibling at all.
 *
 * `heldBy` is that sentence made CHECKABLE for the globs the roster cannot see
 * (#10566). Most globs are held mechanically: some path the tests name lands
 * inside them, and `globHolderVerdict()` finds it. A read whose path this
 * detector cannot NAME -- a loop variable, a `git ls-files` result, an argument
 * it cannot fold -- holds a live radius while naming nothing, so those globs
 * name the escaping test that reads them instead. The witness is checked rather
 * than prose: the named test must still be one of this package's escaping
 * tests, so a glob whose only holder stops reading outside the package fails BY
 * NAME instead of sitting declared and unheld.
 *
 * READ BY TWO GATES, never copied into either. `check-cross-package-test-inputs`
 * drives Layers A and B from it; `scripts/check-ci-filter-parity.mjs` asserts
 * for Layer C that every glob declared here is reachable by ci.yml's `filter`
 * job. Both import THIS table rather than hold a copy -- a second copy of the
 * declarations would be the very defect those gates exist to close, one file
 * further out. Importing this module runs nothing; see the header.
 */
export const CROSS_PACKAGE_TEST_INPUTS = {
  '@objectstack/spec': {
    globs: [
      // api-methods-batch-conformance.test.ts + system/constants/platform-object-names.test.ts
      'packages/**/*.object.ts',
      // src/identity/position-delegatable-enforcer.pin.test.ts reads the lint rule sources
      'packages/lint/src/**',
      // scripts/root-index.test.ts reads the index; scripts/category-title.test.ts and
      // scripts/file-description.test.ts walk the whole references tree by category.
      'content/docs/references/**',
      // scripts/dist-freshness.test.ts stages a fixture around the root scripts dir
      'scripts/**',
      // `serve.ts` is named in a comment rather than read, the same shape as
      // `check-nul-bytes.mjs` / the realtime protocol page below, and settled
      // the same way: the literal collector takes quoted paths without parsing,
      // so a mention forces a declaration, and declaring the file is cheaper
      // than rewording prose to dodge the scanner.
      // scripts/publish-smoke-port-collision.test.ts cites it for the
      // measurement that justifies its whole existence — `serve.ts` auto-shifts
      // off a busy port whenever `flags.dev` is set, which is the only reason
      // publish-smoke.sh cannot trust the port it asked for. One file, not the
      // commands tree: the test reads publish-smoke.sh and nothing else.
      'packages/cli/src/commands/serve.ts',
      // scripts/liveness/evidence.test.ts resolves the evidence paths the
      // liveness ledgers cite, so those files' existence is a spec input.
      'packages/runtime/src/**',
      'packages/objectql/src/validation/**',
      'packages/metadata-protocol/src/**',
      'packages/plugins/plugin-audit/src/**',
      // Both of these were read all along and declared by nobody -- they are
      // what #9763's reconstruction found the first time it ran, not radii this
      // package grew. Each is spelled ascent-relative, which is exactly the
      // spelling the flat literal regex below cannot start a match on:
      //   src/api/error-catalog-docs.test.ts reads the error-catalog page as
      //     `resolve(__dirname, '../../../../content/docs/api/error-catalog.mdx')`
      //     and asserts it documents every `StandardErrorCode`. Per-page rather
      //     than `content/docs/**` for the reason the @objectstack/cli entry
      //     gives: docs are edited far more often than any package here.
      //   scripts/strictness-ledger.test.ts reads the audit ledger as
      //     `resolve(SPEC, '../../docs/audits/...')` and ratchets it against the
      //     schema files it inventories, so the ledger IS an input to the ratchet.
      'content/docs/api/error-catalog.mdx',
      'docs/audits/2026-07-unknown-key-strictness-ledger.md',
      // src/ui/setup-paths-in-runtime-text.pin.test.ts reads the showcase
      // `.env`'s home-currency comment, outside the trees declared here
      // (#39381 via the #39768 sweep).
      'examples/app-showcase/.env',
      // src/shared/retired-key-migrate-sentence.test.ts judges two corpora
      // (#10848, maintainer-ruled): this ONE governed `.claude` markdown
      // file — the retirement playbook that teaches authors the
      // prescription sentence the pin holds — plus every `skills/**/*.md`
      // file, declared separately below since that root has its own holder
      // too. One file for THIS entry, not `.claude/**`.
      '.claude/skills/spec-property-retirement/SKILL.md',
      // Two holders. scripts/export-list.test.ts ends in a corpus gate over
      // the PUBLISHED skill references — it enumerates `skills/` and reads
      // every `<skill>/references/_index.md`, asserting none of their
      // `Exports:` rows names a machine constant (#12201). The artifacts are
      // what a customer agent actually loads, so they are the population
      // that gate must judge; checking the generator's output in memory
      // instead would re-assert the rule and see nothing about what is
      // checked in.
      //
      // `packages/spec/src/shared/retired-key-migrate-sentence.test.ts` also
      // reads this root (`PUBLISHED_SKILLS_ROOT`, line 102 as measured) as the
      // second corpus for its widened population (#10848, see the `.claude`
      // entry above) — "plus every `.md` file under `skills/`" (line 92 as
      // measured), emitted as `skills:`-prefixed entries (lines 484-485 as
      // measured).
      //
      // The whole subtree rather than `skills/*/references/_index.md`: the test
      // reads the DIRECTORY too (a new skill dir changes its verdict), and a
      // glob that names only files does not cover a directory listing —
      // `coversDirectory` is the check, and it is why the narrower spelling was
      // tried first and rejected by this gate.
      'skills/**',
      // src/system/compliance-families-retirement.test.ts is the #15513
      // tree-scoped absence pin (ADR-0049 whole-family retirement). It walks
      // FIVE repo roots -- `packages`, `examples`, `skills`, `content`,
      // `scripts` -- seeded off `import.meta.url` and descending with
      // `readdirSync(dir)` on a LOOP VARIABLE, so the escape verdict resolves
      // and no name does; every glob below that no roster path holds names
      // the pin in `heldBy`. The declaration is what puts the pin into
      // `turbo ls --affected` and the `test` task's cache key for a
      // resurrection anywhere inside the radius -- the half the retirement
      // playbook mandates (its ⭐ 半径按包申报一次 rule, #15566) and the
      // #14477 pin lacked (#15528).
      //
      // ⛔ Per EXTENSION under `packages/`, never `packages/**`: the
      // dispatch-gates self-test pins that no cross-package hint reaches
      // `packages/client-react`'s `realtime-hooks.test.tsx`, and a bare
      // `packages/**` was the one entry that covered a `.tsx` file (the
      // `@objectstack/core` entry above records the measurement). The pin's
      // scanner skips `.tsx` for the same reason -- extensions and globs widen
      // together or not at all; a typed `.tsx` import of a retired name fails
      // `tsc` in its own package, which is the enforced channel there.
      // `packages/**/*.ts` and `*.mts` subsume this entry's narrower `.ts`
      // globs above, which are left as the tests that declared them spelled
      // them. `content/**` is declared whole (the pin scans its JSON / MD /
      // MDX / YAML too; it subsumes the two `content/docs/...` rows above).
      // `examples/` is declared per NON-CODE extension only: every example is
      // a workspace package with its own `typecheck` (`tsc --noEmit`), so a
      // typed resurrection there fails `tsc` in its own package, and the pin
      // scans only JSON / MD / MDX / YAML under it. ⛔ Not `examples/**` — that
      // glob covers the CRM example's smoke test, and the dispatch-gates
      // self-test pins that no cross-package hint reaches a test file outside
      // `packages/**` (its `OUTSIDE_PACKAGES` specimen; the path is not spelled
      // here for the reason the `@objectstack/types` entry gives — a quoted
      // whole path in this module becomes the very hint the case refuses);
      // a `.json` / `.md` glob cannot match a `.ts` path. `skills/**` and
      // `scripts/**` were already declared by the tests named at their rows.
      'packages/**/*.ts',
      'packages/**/*.mts',
      'packages/**/*.cts',
      'packages/**/*.js',
      'packages/**/*.mjs',
      'packages/**/*.cjs',
      'packages/**/*.json',
      'packages/**/*.md',
      'packages/**/*.mdx',
      'packages/**/*.yaml',
      'packages/**/*.yml',
      'examples/**/*.json',
      'examples/**/*.md',
      'examples/**/*.mdx',
      'examples/**/*.yaml',
      'examples/**/*.yml',
      'content/**',
      // src/data/currency-mode-family-closure.pin.test.ts (#20126) is the
      // currency-mode family's closure pin. Its rule B also scans example CODE,
      // for a comment that cites the date record for currency: one family site
      // was such a comment in a showcase dataset, and `tsc` never judges a
      // comment, so the non-code reasoning above does not reach it. Declared as
      // each app's `src/` tree only, ⛔ never `examples/**/*.ts` -- that glob
      // covers the CRM example's smoke test, the dispatch-gates specimen above.
      // Stated rather than discovered: the glob does reach the two translation
      // tests that live inside the todo app's `src/` tree. The pin's site table
      // quotes the showcase dataset's path, which holds this glob on the roster.
      'examples/*/src/**/*.ts',
    ],
    heldBy: {
      // The two repo-wide `*.object.ts` walkers. Each seeds a recognised
      // expression and then descends with `readdirSync(dir)` on a LOOP
      // VARIABLE, so the escape verdict resolves and the NAME does not -- the
      // trade `pathExpression` documents. Measured: no path on this package's
      // roster matches this glob, so these two tests are all that hold it.
      'packages/**/*.object.ts': [
        'packages/spec/src/data/api-methods-batch-conformance.test.ts',
        'packages/spec/src/system/constants/platform-object-names.test.ts',
      ],
      // The #15513 absence pin's walk radius (see the globs' comment above):
      // one witness per glob no literal path on this package's roster holds.
      // src/ui/view-data-api-provider-retirement.test.ts (the view-level
      // `api` data-source retirement) walks the SAME five roots with the same
      // per-extension rule, so it is the second witness on every row, and
      // src/conversions/conversion-conflict-channel-retirement.test.ts (the
      // conversion-conflict channel's retirement) the third, for the same reason.
      // src/ui/view-form-slots-retirement.test.ts (the view container's form
      // slots and the form view item, ADR-0159 D7) walks the same five roots
      // and judges a narrower population, so it is a further witness on the
      // rows of the extensions it reads and on no other: under `packages/`
      // what a package teaches (Markdown and YAML), under `examples/` every
      // non-code extension.
      'packages/**/*.mts': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
      ],
      'packages/**/*.cts': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
      ],
      'packages/**/*.js': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
      ],
      'packages/**/*.mjs': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
      ],
      'packages/**/*.cjs': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
      ],
      'packages/**/*.json': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
        // The template-manifest retirement's absence walk: every
        // `objectstack.manifest.json` under `packages/` and `examples/`.
        'packages/spec/src/marketplace/template-manifest-inert-keys-retirement.test.ts',
      ],
      'packages/**/*.md': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
        'packages/spec/src/ui/view-form-slots-retirement.test.ts',
      ],
      'packages/**/*.mdx': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
        'packages/spec/src/ui/view-form-slots-retirement.test.ts',
      ],
      'packages/**/*.yaml': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
        'packages/spec/src/ui/view-form-slots-retirement.test.ts',
      ],
      'packages/**/*.yml': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
        'packages/spec/src/ui/view-form-slots-retirement.test.ts',
      ],
      'examples/**/*.json': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
        'packages/spec/src/ui/view-form-slots-retirement.test.ts',
        // The template-manifest retirement's absence walk: every
        // `objectstack.manifest.json` under `packages/` and `examples/`.
        'packages/spec/src/marketplace/template-manifest-inert-keys-retirement.test.ts',
      ],
      'examples/**/*.md': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
        'packages/spec/src/ui/view-form-slots-retirement.test.ts',
      ],
      'examples/**/*.mdx': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
        'packages/spec/src/ui/view-form-slots-retirement.test.ts',
      ],
      'examples/**/*.yaml': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
        'packages/spec/src/ui/view-form-slots-retirement.test.ts',
      ],
      'examples/**/*.yml': [
        'packages/spec/src/system/compliance-families-retirement.test.ts',
        'packages/spec/src/ui/view-data-api-provider-retirement.test.ts',
        'packages/spec/src/conversions/conversion-conflict-channel-retirement.test.ts',
        'packages/spec/src/ui/view-form-slots-retirement.test.ts',
      ],
    },
  },
  '@objectstack/core': {
    // src/security/operation-private-keys.pin.test.ts asks `git ls-files` for
    // every authored source file under `packages/` -- tracked plus untracked --
    // and reads the ones a fixed-string prefilter says mention its two symbols.
    //
    // ⛔ `.ts` and NOT `.tsx`, and this half of that boundary is load-bearing in
    // the same way the `@objectstack/types` entry below is. That pin's scanner
    // used to match `.ts` and `.tsx` while this glob covered only `.ts`, so it
    // judged a population neither scoping layer re-runs it for -- the #7802
    // shape, one extension wide. It was repaired by narrowing the SCANNER to
    // this glob, never by widening this glob to the scanner: these globs are
    // inherited as watch hints by `check:cross-package-test-inputs`, and the
    // dispatch-gates self-test pins that no hint of that family reaches
    // the `realtime-hooks.test.tsx` file in `packages/client-react`. Measured on
    // b548e438d, by adding a `.tsx` glob here and re-deriving that family's
    // hints: the case flipped from true to false with the added glob itself as
    // the covering hint. ⇒ Extensions and glob widen together or not at all,
    // and that pin's header carries the measurement of what the boundary costs.
    //
    // src/security/vouched-reference-callers.pin.test.ts runs the census gate
    // of the vouched-reference mark, a root script, with `--ts-only`: the same
    // `packages/` `.ts` surface as this glob. The census's other extensions,
    // and its `examples/` and `apps/` roots, are judged by its bare run in the
    // lint step, never by this pin. The census imports `js-comment-mask.mjs`
    // (which code is prose) and `invoked-as.mjs` (whether its dispatch runs),
    // so an edit to either moves the pin's verdict and re-runs it.
    globs: [
      'packages/**/*.ts',
      'scripts/check-vouch-for-reference-callers.mjs',
      'scripts/js-comment-mask.mjs',
      'scripts/invoked-as.mjs',
    ],
    heldBy: {
      // The pin names only the census; these two are the census's own relative
      // imports, loaded by the spawned child, so no path the pin quotes lands
      // in them and the pin itself is what holds them.
      'scripts/js-comment-mask.mjs': [
        'packages/core/src/security/vouched-reference-callers.pin.test.ts',
        // [#31898] The API-key client-facts census imports the separator
        // itself to tell a seam call from prose and quoted text.
        'packages/core/src/security/credential-use-client-doors.pin.test.ts',
      ],
      'scripts/invoked-as.mjs': ['packages/core/src/security/vouched-reference-callers.pin.test.ts'],
    },
  },
  '@objectstack/types': {
    // src/driver-error-classification.callers.test.ts is the #13440 gate: it
    // walks every `.ts` source under `packages/` and fails any call of
    // `isMissingTableError` that does not name the object being read.
    //
    // ⛔ `.ts` and NOT the `packages/**` subtree, which is what this entry said
    // first. These globs are inherited as watch hints by
    // `check:cross-package-test-inputs`, and the dispatch-gates self-test pins
    // that no hint of that family reaches
    // the `realtime-hooks.test.tsx` file in `packages/client-react` -- its live
    // specimen for a test class the hint route cannot reach. Named in two
    // halves deliberately: literals in this module are inherited as that
    // family's watch hints, and a quoted whole path here would hand it the very
    // hint the entry must not have. `packages/**` was the only
    // entry in this table that covered a `.tsx` file, so it turned that case
    // red. The scanner was narrowed to match: extensions and glob widen
    // together or not at all, and that test's header carries the measurement.
    //
    // The radius stops inside `packages/` on purpose: the test anchors its repo
    // root by ARITHMETIC off this package's own manifest rather than by walking
    // to a workspace-root marker file, so it names no root-level path and this
    // entry adds no new top-level root for `check-ci-filter-parity.mjs` to want
    // in ci.yml's `crosspkg:` filter. Its own header records that trade.
    //
    // src/studio-review-links.callers.test.ts (#36895) walks the same `.ts`
    // population for hand-built Studio addresses, and reads the one skill eval
    // that quotes the server's draft review links, to hold each quoted link
    // equal to what this package builds. That file sits under the published
    // skills root, which ci.yml's `crosspkg:` filter already covers whole.
    //
    // src/platform-env-names.pin.test.ts reads the environment names of the same
    // `.ts` population, with comments blanked by the one separator it imports.
    globs: [
      'packages/**/*.ts',
      'skills/objectstack-mcp-build/evals/draft-door-procedure.json',
      'scripts/js-comment-mask.mjs',
    ],
  },
  '@objectstack/organizations': {
    // src/no-framework-dependents.pin.test.ts is ADR-0132 D3's mechanical half.
    // This package and the commercial multi-org runtime share ONE package name;
    // which class a deployment mounts is decided by the manifest that declares
    // that name, and the one thing that would break it is a FRAMEWORK package
    // taking `@objectstack/organizations` as its own dependency — which would
    // put the ungated copy inside the tree a commercial app links, reachable by
    // a bare import that never consults the app's manifest. So the pin reads
    // every workspace package manifest and fails on any such declaration.
    //
    // The radius is the MANIFESTS and nothing else: the pin parses
    // `package.json` and never opens a source file, so a glob over
    // `packages/**` would put this suite on every source edit in the repo for a
    // read it does not make. It stays inside `packages/` on purpose — `apps/`
    // and `examples/` are HOSTS, and a host declaring the runtime it wants to
    // mount is the supported wiring rather than the hazard — so this entry adds
    // no new top-level root for `check-ci-filter-parity.mjs` to want in ci.yml.
    globs: ['packages/**/package.json'],
    heldBy: {
      // The pin seeds a recognised `findUp(pnpm-workspace.yaml)` expression and
      // then descends with `readdirSync(dir)` on a LOOP VARIABLE, so the escape
      // verdict resolves and the NAME does not — the trade `pathExpression`
      // documents. Measured: no literal path on this package's roster matches
      // this glob, so the pin is all that holds it.
      'packages/**/package.json': [
        'packages/plugins/organizations/src/no-framework-dependents.pin.test.ts',
        // src/open-only-wall-acceptance.test.ts reads the SAME manifests for its
        // own reason -- the structural half of clause 3 walks the composition's
        // transitive workspace closure out of them -- and holds this glob in its
        // own right since #18871 reseeded it to the recognised `findUp` spelling.
        // Until then its hand-rolled walk produced no escape, so the radius it
        // depends on was held entirely by the pin above: correct by coincidence,
        // and silently wrong the day that pin stopped reading manifests.
        'packages/plugins/organizations/src/open-only-wall-acceptance.test.ts',
      ],
    },
  },
  '@objectstack/cli': {
    // src/commands/serve-verify-security-parity.contract.test.ts diffs
    // cli's serve.ts against verify's harness.ts.
    // It also pins plugin-security's permission-set test as a third witness.
    //
    // src/commands/serve-multi-node-cap-advisory.pin.test.ts reads the
    // multi-node gate's own `ResolvedMultiNodeVerdict` declaration: serve.ts
    // mirrors that shape by hand (the CLI has no static dependency on the
    // cluster package), and the pin exists to fail when the two drift. It only
    // does that if a producer-only change re-runs cli's tests, which is exactly
    // what this declaration buys.
    //
    // The `examples/` globs are the showcase modules two i18n tests import LIVE
    // across the workspace boundary, each named per file because the two read
    // DIFFERENT namespaces and are not interchangeable:
    //   test/i18n-section-coverage.test.ts dynamically imports `contact.view`,
    //     `contact.object` (whose `fieldGroups` lay out the contact's forms
    //     since #36553) and `semantic-zoo.object` and asserts `toEqual` over an exhaustive
    //     hardcoded `_sections` key list, so any newly NAMED section in either
    //     module goes red -- this is what PR #8742 broke in queue build
    //     31825946401, where the merge queue was the first signal.
    //   test/i18n-tab-coverage.test.ts dynamically imports `task-triage.page`
    //     and asserts the same way over `_tabs`, so it moves with that page's
    //     filter-only presets and is untouched by `_sections` edits.
    // Per-file rather than `examples/app-showcase/**`: the modules above have no
    // relative imports of their own, so the read set IS the file set, and the
    // wider glob would put cli's suite on every showcase edit. Adding a live
    // import outside these paths fails `check:examples-live-imports`, which
    // matches each coupling target against these globs -- so narrowing here
    // cannot quietly reopen the blind spot.
    //
    // The `content/docs` globs are hand-written prose three e2e tests pin, to
    // enforce the #6730 ruling that the NDJSON exception "stays declared, not just
    // implemented" -- the declaration has to be findable in the page a script
    // author actually meets, so the page IS an input. All three were invisible to
    // this gate until #8995 taught the detector their seed spelling, and the miss
    // is not theoretical: PR #8983 reworded `deployment/index.mdx` to "one compact
    // JSON document per line", which every fact survived but the literal
    // `/one\s+per\s+line/i` pin did not. Undeclared, cli was outside the affected
    // set, so PR CI was green and the merge queue was the first signal -- it
    // dequeued the PR and took two unrelated PRs down as batch collateral.
    //   test/cloud-login-json-ndjson.e2e.test.ts reads deployment/cli.mdx and
    //     deployment/index.mdx.
    //   test/login-json-ndjson.e2e.test.ts reads deployment/cli.mdx and
    //     permissions/authentication.mdx (the page describing the device flow).
    //   test/login-json-noninteractive.e2e.test.ts reads deployment/cli.mdx.
    // Per-page rather than `content/docs/**`: docs are edited far more often than
    // any package here, and a subtree glob would put cli's e2e suite on every
    // documentation PR.
    //
    // The three pages added for #14824 are read by
    // test/create-plugin-docs-parity.test.ts, which holds the `plugin` template's
    // emitted file set equal to the tree each page PRINTS. They are the only
    // statement of that template's shape -- it emits no `objectstack.config.ts`,
    // so `ManifestSchema` does not govern it and the manifest sweep cannot see
    // it. The coupling runs both ways and so must the re-run: a template that
    // grows a file must redden the pages that no longer list it, and a page
    // rewrite must redden if it drops or invents one. Undeclared, a
    // documentation-only PR would leave cli outside the affected set and the
    // merge queue would be the first signal -- the shape the three e2e pages
    // above were declared for.
    //
    // The two pages added for #15818 are read by
    // test/scaffold-emission-policy.e2e.test.ts, which holds the TypeScript range
    // BOTH scaffolders emit equal to the floor those pages promise a reader
    // ("ObjectStack works with TypeScript 5.3+", "TypeScript 5.3.0 or later").
    // That promise is what settled which of three restated ranges survived the
    // extraction, so the pin is the only thing that keeps the emitted value and
    // the documented one from parting again. Same both-ways coupling as the
    // #14824 trio: a range moved in `init.ts` must redden the pages that still
    // promise the old floor, and a page rewritten to a new floor must redden
    // until the scaffolders follow.
    //
    // `connector-mcp-plugin.ts` is read by test/serve-capability-identity.test.ts,
    // which pins that the connector still registers the name the #7652 repro uses
    // rather than importing the class. It surfaced with the three above and has the
    // same shape of blind spot. The gate could not name it until #9763: the test
    // spells the path ASCENT-RELATIVE (`resolve(HERE, '../../connectors/...')`),
    // which the flat literal regex cannot start a match on. The collector now
    // reconstructs it, so this glob is held by the read rather than by this
    // comment — it was the one entry that already documented the hole, as a fact
    // about itself rather than as the general gap it turned out to be.
    //
    // `check-nul-bytes.mjs` is the one entry no test READS -- it is named in a
    // comment in login-json-noninteractive.e2e.test.ts. The literal collector takes
    // quoted paths without parsing, so a mention forces a declaration; that is the
    // designed trade (over-collection can only widen a radius, never narrow one),
    // and declaring one rarely-touched file is cheaper than teaching the scanner to
    // tell prose from code, or than rewording a comment to dodge a scanner.
    //
    // `js-comment-mask.mjs` is the first entry declared for an IMPORT rather than
    // a file read, and it now has TWO importers:
    // src/commands/serve-verify-security-parity.contract.test.ts (#10453,
    // adopting #9367's conversion) and
    // src/commands/serve-audit-registration.contract.test.ts (#9863) both import
    // `maskComments` from it to separate code from prose in the boot paths they
    // scan. This gate did NOT demand the declaration WHEN THIS ENTRY WAS
    // WRITTEN -- its literal collector recognised path-shaped reads, and a
    // relative import specifier that escapes the package was not one of the
    // spellings it knew. It IS one now: #10452 taught the collector to read
    // escaping relative specifiers and to RESOLVE them, so this pair is a
    // declaration the gate DEMANDS, not a hand-maintained courtesy. Measured on
    // the four entries #12932 added below -- one escaping import each and
    // nothing else that escapes -- this gate went red on every one of them
    // until the pair was declared, naming the repo-relative path the specifier
    // resolves to and the test that imports it. Declared by hand FIRST because
    // the coupling is real whatever the collector saw: those scans' verdicts are
    // a function of this module's masking behaviour, so a change to it has to
    // re-run cli's suite. The undetected-import spelling is filed separately as
    // #10452; widening a radius by hand is never the reason not to file it.
    //
    // Its `.d.mts` sibling is declared for BOTH reasons this roster records. It
    // is named in that test's prose, and the literal collector takes quoted
    // paths without parsing, so a mention forces a declaration (the
    // `check-nul-bytes.mjs` entry above settles that trade the same way:
    // declaring the file beats rewording a comment to dodge a scanner). It is
    // also a real input rather than only a mention -- it is what gives
    // `maskComments` its type, so cli's `tsc --noEmit` verdict is a function of
    // it. Measured, not assumed: this file arriving on main is exactly what
    // turned that test's `@ts-expect-error` into a TS2578 and took the
    // typecheck lanes red on a branch that never touched it.
    globs: [
      'packages/verify/src/**',
      'packages/plugins/plugin-security/src/**',
      'packages/services/service-cluster/src/**',
      'packages/connectors/connector-mcp/src/connector-mcp-plugin.ts',
      'examples/app-showcase/src/ui/views/contact.view.ts',
      'examples/app-showcase/src/data/objects/contact.object.ts',
      'examples/app-showcase/src/data/objects/semantic-zoo.object.ts',
      'examples/app-showcase/src/ui/pages/task-triage.page.ts',
      // test/documented-transaction-hook.test.ts runs section 6's example.
      'content/docs/api/error-handling-server.mdx',
      'content/docs/deployment/cli.mdx',
      // src/commands/serve-auth-trusted-app-schemes.contract.test.ts holds the
      // OS_TRUSTED_APP_SCHEMES row beside OS_TRUSTED_ORIGINS on this page (#29972).
      'content/docs/deployment/environment-variables.mdx',
      'content/docs/deployment/index.mdx',
      'content/docs/deployment/troubleshooting.mdx',
      'content/docs/getting-started/index.mdx',
      'content/docs/getting-started/build-with-claude-code.mdx',
      'content/docs/permissions/authentication.mdx',
      'content/docs/plugins/index.mdx',
      'content/docs/protocol/kernel/index.mdx',
      'content/docs/protocol/kernel/plugin-spec.mdx',
      'scripts/check-nul-bytes.mjs',
      // This gate's OWN script, the third entry of the mention shape on this
      // package: test/scaffold-workspace-consistency.test.ts quotes it while
      // explaining where its cross-package read is declared. Settled the way
      // check-nul-bytes.mjs above is — the literal collector takes quoted paths
      // without parsing, so a mention forces a declaration, and declaring one
      // rarely-touched file is cheaper than rewording prose to dodge a scanner.
      'scripts/check-cross-package-test-inputs.mjs',
      'scripts/js-comment-mask.mjs',
      'scripts/js-comment-mask.d.mts',
      // The #12964 trio, the second import-shaped coupling on this package.
      // test/unbuilt-workspace-lead.test.ts imports `unbuiltWorkspaceLines`
      // from `cli-unbuilt-workspace-lead.mjs` -- the decision `bin/run-dev.js`
      // makes when oclif's "command not found" is really a workspace package
      // with no build output -- and asserts the exact two lines it renders, so
      // that module's behaviour IS this suite's verdict.
      //
      // All three entries, for three distinct reasons this roster records:
      //   - the `.mjs` is the import, and the only one this gate demanded;
      //   - the `.d.mts` is a real input to the typecheck verdict, exactly as
      //     the js-comment-mask sibling above is. Measured on this card rather
      //     than assumed: without it that test is TS7016 ("Could not find a
      //     declaration file"), which lands in @objectstack/cli's ledgered
      //     hidden test layer, whose note says the first new error in it must
      //     go red rather than be absorbed;
      //   - `cli-build-prerequisite.mjs` is what the `.mjs` delegates BOTH
      //     halves of its answer to -- `looksLikeStaleWorkspaceDist` decides
      //     whether to speak at all, and `workspaceBuildFix` renders the remedy
      //     that test pins CHARACTER FOR CHARACTER. A change there moves this
      //     suite's verdict without touching either file above it.
      'scripts/cli-unbuilt-workspace-lead.mjs',
      'scripts/cli-unbuilt-workspace-lead.d.mts',
      'scripts/cli-build-prerequisite.mjs',
      // And THIS file, for the mention shape a fourth time on this package: the
      // test above names it while saying where its three cross-package inputs
      // are declared. Settled the way `check-nul-bytes.mjs` is — the literal
      // collector takes quoted paths without parsing, so a mention forces a
      // declaration, and declaring one rarely-touched file is cheaper than
      // rewording prose to dodge a scanner.
      'scripts/cross-package-test-inputs.mjs',
      // `check-cli-examples-parity.mjs` is the mention shape again, from
      // test/docs-cli-enumeration-parity.test.ts (#17723): that pin's header
      // states WHY it does not extend this sibling gate --- `os lint` declares no
      // `examples`, and an example set and a flag set are different populations,
      // so an examples-parity check is structurally blind to a missing flag. The
      // sentence is the gate's own stated reason, and it has to name what it is
      // about. Settled the way `check-nul-bytes.mjs` above is: declaring one
      // rarely touched file is cheaper than rewording prose to dodge a scanner,
      // and over-collection can only widen a radius, never narrow one.
      'scripts/check-cli-examples-parity.mjs',
      // `nightly-tiers.mjs` is the mention shape a FIFTH time, and the one entry
      // that was already HALF declared: turbo.json has carried it (and its
      // `.d.mts`) in this task's `inputs` all along, because `vitest-tiers.ts`
      // imports it and it decides which files the `test` task collects at all.
      // What was missing was the row here, and nothing forced it until a test
      // named the path in prose --- test/create-example-retired-docs-parity.test.ts,
      // explaining which tier its sibling pin runs in. Settled the way
      // `check-nul-bytes.mjs` above is, and it costs nothing in practice: the file
      // is already a real input to this package's verdict.
      'scripts/nightly-tiers.mjs',
      // `translation.zod.ts` is the second entry no test READS -- named in a
      // comment in test/i18n-section-coverage.test.ts, which describes it as the
      // DECLARATION face of the schema that test asserts against. It appears
      // here only now because that file had no `fs` read at all, so it never
      // reached the scan before #10452 relaxed the pre-filter to admit
      // import-only escapes; the flat literal collector then took the quoted
      // path exactly as it always has. Settled the same way as
      // `check-nul-bytes.mjs` above -- declaring one file beats teaching the
      // scanner to tell prose from code, and this one costs nothing in practice:
      // `@objectstack/spec` is a real dependency of this package, so the graph
      // already re-runs these tests on any spec change.
      'packages/spec/src/system/translation.zod.ts',
      // The blank template's rendered `pnpm-workspace.yaml`, READ by
      // test/scaffold-workspace-consistency.test.ts (#10499). Two scaffold
      // paths write that file into a new user's project — this package's
      // `renderPnpmWorkspaceYaml()` and create-objectstack's literal
      // template — and each package's own ratchets are package-local, so
      // neither could ever fail for the other's regression. The consistency
      // test compares the two RENDERED outputs, which makes the template file
      // a real input to this package's verdict: a template-only diff changes
      // what that test measures. Without this declaration such a diff reaches
      // neither layer — `turbo ls --affected` would still pick cli up (it
      // depends on create-objectstack for the shared `created-summary`
      // renderer), but `@objectstack/cli#test` would hash the same and replay
      // a cached green over the divergence, which is #7802's Layer B exactly.
      // One file, not `packages/create-objectstack/**`: the test reads that
      // template and nothing else across the boundary.
      'packages/create-objectstack/src/templates/blank/pnpm-workspace.yaml',
      // The on-ramp's ENTRY POINT and the template it ships, the second pair of
      // that same shape (#16485). test/scaffold-emission-policy.e2e.test.ts
      // SPAWNS `bin/create-objectstack.js` into a throwaway directory and reads
      // the `package.json` it emits, then compares the third-party ranges and
      // `engines.pnpm` against the five this package renders. Three scaffolders
      // emit a new project's manifest and only two of them can import the
      // `SCAFFOLD_*` constants — the third reaches them by generation — so a
      // diff to either of these files is exactly the divergence that pin exists
      // to catch, and without the declaration `@objectstack/cli#test` hashes the
      // same and replays a cached green over it.
      'packages/create-objectstack/bin/create-objectstack.js',
      'packages/create-objectstack/src/templates/blank/package.json',
      // The CI workflow that same template ships, READ by
      // test/scaffold-ci-script-parity.test.ts (#16350). That pin DERIVES the
      // scripts a scaffolded project must declare from this workflow's `pnpm
      // <script>` steps, so a step added or renamed there changes what the pin
      // requires of `init.ts`'s three template maps — the divergence #16330
      // created (`lint` added on the template side only) is exactly what it
      // catches, and without the declaration `@objectstack/cli#test` would hash
      // the same across a workflow-only diff and replay a cached green over it.
      'packages/create-objectstack/src/templates/blank/.github/workflows/ci.yml',
      // The generator that ties those two to this package's own constants, and
      // the third entry of the mention shape on this package — settled the way
      // check-nul-bytes.mjs above is. It earns the declaration on the merits
      // too: it is what makes the bundled template equal `SCAFFOLD_*`, so a
      // change to it changes what that pin measures.
      'scripts/sync-scaffold-emission-policy.mjs',
      // The two files that hold the COLUMN authority the CLI's migration
      // generators mirror, READ by
      // src/commands/generate-multiple-json-column.pin.test.ts (#14829). That
      // pin asserts a `multiple: true` field gets a JSON column from both
      // `os generate migration` formats because `SqlDriver.createColumn`
      // short-circuits on the flag ABOVE its per-type switch, and
      // `fieldHasColumn` mirrors that decision for the drift differ. Source-read
      // rather than imported: `createColumn` is `protected` and needs a knex
      // table builder, so driving it would mean a live driver and a built
      // `dist`, while the SHAPE of its decision — flag first, type second — is
      // exactly what has to stay true and is legible in the source.
      //
      // The declaration is the whole point of the pin, not paperwork around it:
      // if the driver moves that rule and cli's suite does not re-run, the two
      // sides drift again in silence, which is the #14829 defect returning by
      // the cache. Two files rather than `packages/drivers/driver-sql/src/**`:
      // the pin reads these two and nothing else across the boundary, and that
      // package's `src` is edited often enough that the subtree glob would put
      // cli's whole suite on every driver commit.
      'packages/drivers/driver-sql/src/sql-driver.ts',
      'packages/drivers/driver-sql/src/schema-drift.ts',
      // The facade form of that first file (#30147). The codemod
      // (split by #30139 and #30363) left `createColumn` and the
      // other members those pins slice on the class as one-call stubs and moved
      // their bodies into `sql-driver-*.ts` facet modules, and the top-level
      // declarations into the leaf. The five generate-* pins read `SqlDriver`
      // through `sql-driver-split-source.mjs`, which follows each stub to the
      // module it names, so every one of those modules is now read, by a path
      // built out of the stub's own text -- the shape this scan cannot name,
      // hence the witnesses below. A glob rather than the modules by name: the
      // set is the codemod's section table, and a module it adds is read on the
      // day it is written. It also covers the package's `sql-driver-*.test.ts`
      // files, and that costs no re-run the suite does not already make:
      // `@objectstack/cli#test` depends on `build`, which depends on `^build`,
      // and driver-sql's `build` hashes `$TURBO_DEFAULT$` (every tracked file in
      // the package, tests included).
      'packages/drivers/driver-sql/src/sql-driver-*.ts',
      // The reader itself and its types, the import-shaped coupling the
      // `cli-unbuilt-workspace-lead` trio above has: what it returns IS the text
      // those pins judge, and the `.d.mts` is an input to the typecheck verdict.
      'scripts/sql-driver-split-source.mjs',
      'scripts/sql-driver-split-source.d.mts',
      // `field.zod.ts` is the third entry no test READS -- named in the header
      // of src/commands/generate-field-type-vocabulary.pin.test.ts, which cites
      // it as the file `git log -S` was run over to establish that the ghost
      // field types that pin removes never existed on the spec side either.
      // It appears here only now because #14828 gave that pin its first
      // cross-package READ (the two driver files above), which is what brings a
      // file into the scan at all; the flat literal collector then took the
      // quoted path out of the prose exactly as it always has. Settled the same
      // way as `translation.zod.ts` above -- declaring one file beats teaching
      // the scanner to tell prose from code, and it costs nothing in practice
      // for the same reason: `@objectstack/spec` is a real dependency of this
      // package. It is also the honest declaration rather than a shrug, because
      // that file DEFINES the `FieldType` enum the pin asserts totality over --
      // a member added there is exactly the change that must re-run this suite.
      'packages/spec/src/data/field.zod.ts',
      // The blank starter's config and its `src/` tree, the third pair of the
      // two-scaffolder shape above (#20333). The starter cannot import the
      // wiring `os init` renders (the dependency edge runs the other way), so
      // its config and barrels are a static COPY of that render, and
      // test/create-objectstack-wiring-parity.test.ts holds the copy to it:
      // every expected line is read off `TEMPLATES.app` and the two exported
      // rosters. test/create-objectstack-stack-reach.test.ts drives the
      // on-ramp's `bin/` into a project and counts what `os validate` loads,
      // the starter's own object included. A template-only diff therefore
      // changes what both measure, and without these globs
      // `@objectstack/cli#test` would hash the same and replay a cached green
      // over the drift the parity pin exists to catch. `src/**` rather than
      // the barrels by name: the pin reaches them through a join over the
      // roster, which is why the glob carries a witness below.
      'packages/create-objectstack/src/templates/blank/objectstack.config.ts',
      'packages/create-objectstack/src/templates/blank/src/**',
      // The platform's Starter app, the one source of the scaffold's Starter
      // template (#40334): test/starter-field-consumers*.test.ts read its
      // objects and translations as the objects `npm create objectstack`
      // ships, and src/commands/migrate/meta.relevance-count.test.ts loads its
      // config as a stack with a knowledge source and no plugins.
      'examples/app-starter/objectstack.config.ts',
      'examples/app-starter/src/**',
      // The two faces test/lowered-body-face-enumeration.test.ts derives and
      // compares (#22837, the closing card of the "passes in-process, fails
      // once lowered" family): the members `HookContextSchema` declares for an
      // in-process hook handler, and the members `buildSandboxContext` hands a
      // lowered body. The pin READS both sources at test time, so a member
      // added to either one is exactly the change that must re-run this suite
      // -- undeclared, a spec- or runtime-only diff would hash
      // `@objectstack/cli#test` the same and replay a cached green over the
      // new, unclassified member the pin exists to catch. Single files, not
      // their trees: the pin reads nothing else from either package.
      'packages/spec/src/data/hook.zod.ts',
      'packages/runtime/src/sandbox/body-runner.ts',
      // The repo-root base every package extends. test/create-in-repo-scaffold-typechecks.test.ts
      // copies it into a sandbox laid out like this repo and type-checks an
      // `os create plugin --in-repo` scaffold under it, so a strictness or
      // `ignoreDeprecations` change in the base is exactly what must re-run
      // this suite. It is a turbo `globalDependencies` entry as well, which
      // this roster does not read.
      'tsconfig.base.json',
    ],
    heldBy: {
      // The parity pin joins each barrel path from `SCAFFOLD_WIRED_BARRELS`, a
      // roster the scan cannot fold, so no rostered path lands in this glob;
      // the witness keeps it attributed to the read that needs it.
      'packages/create-objectstack/src/templates/blank/src/**': [
        'packages/cli/test/create-objectstack-wiring-parity.test.ts',
      ],
      // `readSqlDriverSource` builds both from its argument and from the stubs'
      // text (#30147), so no literal names them; these pins read through it.
      'packages/drivers/driver-sql/src/sql-driver.ts': [
        'packages/cli/src/commands/generate-builtin-id-column.pin.test.ts',
        'packages/cli/src/commands/generate-field-type-vocabulary.pin.test.ts',
        'packages/cli/src/commands/generate-file-reference-width.pin.test.ts',
        'packages/cli/src/commands/generate-multiple-json-column.pin.test.ts',
        'packages/cli/src/commands/generate-string-family-width.pin.test.ts',
      ],
      // The `.d.mts` is resolved by the typecheck from the `.mjs` specifier,
      // never named.
      'scripts/sql-driver-split-source.d.mts': [
        'packages/cli/src/commands/generate-builtin-id-column.pin.test.ts',
        'packages/cli/src/commands/generate-field-type-vocabulary.pin.test.ts',
        'packages/cli/src/commands/generate-file-reference-width.pin.test.ts',
        'packages/cli/src/commands/generate-multiple-json-column.pin.test.ts',
        'packages/cli/src/commands/generate-string-family-width.pin.test.ts',
      ],
      'packages/drivers/driver-sql/src/sql-driver-*.ts': [
        'packages/cli/src/commands/generate-builtin-id-column.pin.test.ts',
        'packages/cli/src/commands/generate-field-type-vocabulary.pin.test.ts',
        'packages/cli/src/commands/generate-file-reference-width.pin.test.ts',
        'packages/cli/src/commands/generate-multiple-json-column.pin.test.ts',
        'packages/cli/src/commands/generate-string-family-width.pin.test.ts',
      ],
    },
  },
  '@objectstack/client': {
    // The first entry this gate DERIVED from import specifiers rather than from
    // a path-shaped read (#10452), and the reason that half was worth building:
    // six tests here import six sibling packages' route ledgers directly by
    // relative specifier, and nothing had ever declared any of them.
    //   src/client-url-conformance.test.ts and src/route-ledger-response-schema.test.ts
    //     import runtime, rest, service-storage, service-i18n and plugin-auth;
    //   src/route-ledger-coverage.test.ts imports runtime;
    //   src/rest-route-ledger-coverage.test.ts imports rest;
    //   src/service-route-ledger-coverage.test.ts imports the three services,
    //     service-datasource among them;
    //   src/auth-route-ledger-coverage.test.ts imports plugin-auth (#11359) —
    //     the sixth ledger's client half, added last and reading a file the
    //     five globs below already carried, so it widened no radius.
    // Each asserts this client's URL builders still agree with the ledger the
    // server side publishes, so a ledger edit changes the verdict by design.
    //
    // The graph does not carry it and cannot be made to: of the six, only
    // `@objectstack/runtime` appears in this package's manifest at all (a
    // devDependency) -- `@objectstack/rest`, the three services and
    // `plugin-auth` are not dependencies in any form, which is why
    // `turbo ls --affected` could not reach client from a ledger-only diff and
    // `client#test` hashed the same before and after one. #7802's shape exactly,
    // reached by the other spelling.
    //
    // Per-file rather than `packages/**/src/**`: a ledger is one file per
    // package and these tests read nothing else across the boundary, so the
    // radius stays the six files the imports name. The roster holds it -- an
    // import added outside them fails this gate by name.
    globs: [
      'packages/runtime/src/route-ledger.ts',
      'packages/rest/src/rest-route-ledger.ts',
      'packages/services/service-storage/src/storage-route-ledger.ts',
      'packages/services/service-i18n/src/i18n-route-ledger.ts',
      'packages/services/service-datasource/src/datasource-route-ledger.ts',
      'packages/plugins/plugin-auth/src/auth-route-ledger.ts',
      'packages/plugins/plugin-audit/src/comment-route-ledger.ts',
      // Below this line: paths these tests NAME in prose rather than read. Each
      // docblock cross-references the sibling conformance test it mirrors, or
      // the script that records the envelope shape, and the flat literal
      // collector takes quoted paths without parsing. Same designed trade as the
      // `check-nul-bytes.mjs` entry on `@objectstack/cli` -- over-collection can
      // only widen a radius, never narrow one, and declaring the file beats
      // rewording a comment to dodge a scanner. Not claimed as real inputs: a
      // sibling package's TEST file cannot change this package's verdict. The
      // six globs above are the ones the imports hold.
      'packages/runtime/src/route-ledger.conformance.test.ts',
      'packages/rest/src/rest-route-ledger.conformance.test.ts',
      'packages/services/service-storage/src/storage-route-ledger.conformance.test.ts',
      'packages/services/service-i18n/src/i18n-route-ledger.conformance.test.ts',
      'packages/services/service-datasource/src/datasource-route-ledger.conformance.test.ts',
      'packages/plugins/plugin-auth/src/auth-route-ledger.conformance.test.ts',
      'scripts/check-route-envelope.mjs',
      // [#13079] `envelope-caller-census.test.ts` IMPORTS the tree's one
      // code/prose separator to enumerate call sites without counting the
      // docblocks that name them. A real read, not a prose mention: the census
      // count changes if the mask does.
      'scripts/js-comment-mask.mjs',
      'scripts/js-comment-mask.d.mts',
      // [#15608] ⭐ THE WHOLE-REPO WALK, declared for the root the incident came
      // from. `envelope-caller-census.test.ts` resolves the workspace root and
      // walks EVERY `.ts` / `.tsx` / `.js` / `.mjs` / `.cjs` file in the tree at
      // module load, so its inputs are the repo -- but the two globs above name
      // only the mask it imports, and `turbo ls --affected` reaches this package
      // from the dependency graph alone. A diff under `scripts/` therefore
      // selected this package for NOTHING, and the census could not report until
      // the merge queue.
      //
      // Measured, not modelled: PR #13596 added a gate refusal MESSAGE containing
      // two `client.analytics.query(` call shapes. It masks comments and
      // leaves string literals intact by design (#13874, suspended and NOT
      // reopened here -- what it counts is unchanged), so it counted them:
      // `expected 21 to be 19`. That PR touched `scripts/` and nothing else, so
      // no PR-side run could have reddened; it reddened in the merge queue, where
      // speculative stacking ejected five PRs, four of them bystanders inheriting
      // the same count off the stacked tree.
      //
      // `scripts/**` and not the whole census radius, and the difference is a
      // PRICE, not an oversight. Layer B mirrors every glob here into
      // `@objectstack/client#test` inputs, so a declared `packages/**` would
      // re-run this suite on virtually every commit -- the bound that test's
      // header has recorded as declined since #13079, and this entry does not
      // buy it. `scripts/**` is the root where a QUOTED example lives (refusal
      // messages, usage banners, embedded fixtures) and the one the incident
      // came from; it also needs no ci.yml `crosspkg:` filter change, because
      // `@objectstack/spec` already declares it verbatim, so Layer C reaches it
      // today. What stays uncovered stays recorded in that test's header.
      'scripts/**',
      // The census's hand LEDGER names this file: a NOT_SDK row pins its five
      // producer reads of `analytics.query`. A real input, so a changed call
      // count re-runs this suite.
      'packages/rest/src/analytics-nested-relation-filter.test.ts',
      // [#46507] Its neighbour, declared by name for the same reason: the ledger
      // carries a NOT_SDK row for `@objectstack/rest`'s pin for a stored metadata
      // table reached through a reference field, which calls `analytics.query(`
      // once on the real AnalyticsService (receiver `service`).
      'packages/rest/src/analytics-stored-metadata-relation-filter.test.ts',
      // [#20897] Declared by name for the same reason: the census LEDGER
      // carries a row for driver-memory's `$exists` refusal suite, which calls
      // `analytics.query(` on its own `MemoryAnalyticsService` (receiver
      // `service`, verdict `NOT_SDK`). A call added to or removed from that file
      // moves the census verdict, so a change to it has to re-run this suite.
      // Per-file, not `packages/**`, for the price the `scripts/**` entry records.
      'packages/drivers/driver-memory/src/memory-exists-non-boolean-refusal.test.ts',
      // [#21441] Declared by name for the same reason: the census LEDGER
      // carries a NOT_SDK row for service-analytics' date-bucket echo pin,
      // which calls `analytics.query(` on the real AnalyticsService (receiver
      // `service`). A call added to or removed from that file moves the census
      // verdict, so a change to it has to re-run this suite.
      'packages/services/service-analytics/src/__tests__/objectql-echo-date-bucket.test.ts',
      // [#21647] Declared by name for the same reason: the census LEDGER
      // carries a NOT_SDK row for service-analytics' bucket echo enumeration
      // pin, which calls `analytics.query(` twice on the real AnalyticsService
      // (receiver `service`). A call added to or removed from that file moves
      // the census verdict, so a change to it has to re-run this suite.
      'packages/services/service-analytics/src/__tests__/objectql-echo-bucket-enumeration.test.ts',
      // [#28841] Declared by name for the same reason: the census LEDGER
      // carries a NOT_SDK row for service-analytics' dry-run parity pin, which
      // calls `analytics.query(` three times on the real AnalyticsService
      // (receiver `service`). A call added to or removed from that file moves
      // the census verdict, so a change to it has to re-run this suite.
      'packages/services/service-analytics/src/__tests__/objectql-echo-column-twice.test.ts',
      // [#28977] Declared by name for the same reason: the census LEDGER
      // carries a NOT_SDK row for service-analytics' dry-run parity pin for a
      // date bucket over a column that is not a date, which calls
      // `analytics.query(` twice on the real AnalyticsService (receiver
      // `service`).
      'packages/services/service-analytics/src/__tests__/objectql-echo-non-date-bucket.test.ts',
      // [#41875] Declared by name for the same reason: the census LEDGER
      // carries a NOT_SDK row for service-analytics' native-SQL MySQL
      // identifier-quote pin, which calls `analytics.query(` twice on the real
      // AnalyticsService (receiver `service`).
      'packages/services/service-analytics/src/__tests__/native-sql-mysql-identifier-quote.test.ts',
      // [#43343] And its next sibling: the ledger carries a NOT_SDK row for
      // service-analytics' pin for a rating compared with a decimal, which calls
      // `analytics.query(` once on the real AnalyticsService (receiver `service`).
      'packages/services/service-analytics/src/__tests__/native-sql-rating-fraction-43343.test.ts',
      // [#46609] And its next sibling: the ledger carries a NOT_SDK row for
      // service-analytics' default-zone pin, which calls `analytics.query(`
      // twice on the real AnalyticsService (receiver `service`).
      'packages/services/service-analytics/src/__tests__/analytics-query-default-zone.test.ts',
    ],
    heldBy: {
      // `scripts/**` is rostered TODAY through the census's own
      // `scripts/js-comment-mask.mjs` import, so this witness is not what makes
      // the glob held -- it is what keeps the glob attributed to the read that
      // actually needs it. The walk is seeded from a recognised expression and
      // then descends on a LOOP VARIABLE, so it resolves an escape verdict and
      // NO name (`pathExpression`): if the mask import ever moves, the roster
      // loses `scripts/` entirely while the whole-repo walk goes right on
      // reading it, and #10566's limb would name this glob rather than the read.
      // The witness is checked -- this test must still be one of this package's
      // escaping tests -- so it cannot rot into prose.
      'scripts/**': ['packages/client/src/envelope-caller-census.test.ts'],
    },
  },
  '@objectstack/lint': {
    // authoring-rule-wiring / validate-rule-compilability /
    // lint-startup-registry-verdict.corpus read each authoring rule's source
    // by repo-relative path, plus the CLI commands dir and the runtime gate.
    //
    // The `examples/` globs are the showcase modules two validator tests import
    // LIVE across the workspace boundary. Both assert the SHIPPED app is clean
    // rather than pinning a fixed shape -- #8515 lifted the pinned-shape cases
    // onto the frozen `showcase-shape.fixtures.ts` snapshot, so what survives
    // live are the cases that must keep resolving against the real app:
    //   src/validate-translatable-sections.test.ts imports `Contact`,
    //     `ContactViews` and `ShowcaseTranslationBundle`; a section introduced
    //     WITHOUT a name moves it, a correctly named one does not.
    //   src/validate-translation-references.test.ts imports `Contact` and
    //     `ContactViews` and asserts every translation key still resolves, so
    //     renaming or removing a Contact field, view, section or action moves
    //     it while adding one generally does not.
    // Per-file for the same reason as `@objectstack/cli` above: these modules
    // have no relative imports of their own, and a live import added outside
    // them fails `check:examples-live-imports` by name.
    globs: [
      'packages/cli/src/commands/**',
      'packages/metadata-protocol/src/**',
      'packages/objectql/src/validation/**',
      'packages/services/service-automation/src/**',
      //   src/platform-object-actions.test.ts (#43746) reads the actions every
      //     platform object declares and holds this package's list equal to
      //     them, so an action added to an object, or to a module that builds
      //     one for it, must re-run this package's suite.
      'packages/cloud-connection/src/**/*.object.ts',
      'packages/metadata-core/src/**/*.object.ts',
      'packages/platform-objects/src/**/*.object.ts',
      'packages/platform-objects/src/identity/*-action.ts',
      'packages/plugins/*/src/**/*.object.ts',
      'packages/services/*/src/**/*.object.ts',
      'examples/app-showcase/src/data/objects/contact.object.ts',
      'examples/app-showcase/src/system/translations/index.ts',
      'examples/app-showcase/src/ui/views/contact.view.ts',
      //   src/validate-jsx-pages.production-witness.test.ts (#12924) imports the
      //     three shipped html pages LIVE and holds the wired gate's run over
      //     them clean (the ratchet-to-zero ledger reached zero and was deleted), so
      //     an edit to any page — or to the repo-root manifest whose vocabulary
      //     judges them — must re-run this package's suite. The manifest is the
      //     checked-in producer artefact `resolveSduiManifest()` picks up from
      //     the repo root; regenerating it moves the census, so it is an input
      //     in exactly the #7802 sense.
      'examples/app-showcase/src/ui/pages/capability-map.page.ts',
      'examples/app-showcase/src/ui/pages/command-center-jsx.page.ts',
      'examples/app-showcase/src/ui/pages/start-here.page.ts',
      //   src/validate-page-visualization-bindings.test.ts (#14073) imports the
      //     seven shipped `showcase_task` interface pages, that object, and its
      //     view aggregate LIVE, and asserts each whitelisted visualization
      //     still derives a binding. The coupling runs in BOTH directions: a
      //     new whitelist entry on a page, a renamed or retyped field on the
      //     object (the date / select / image / location fields the derivation
      //     finds), or a `calendar:` / `map:` block moving on the view all
      //     change the rule's verdict, so each must re-run this package's suite.
      'examples/app-showcase/src/ui/pages/task-visualizations.pages.ts',
      'examples/app-showcase/src/data/objects/task.object.ts',
      'examples/app-showcase/src/ui/views/task.view.ts',
      //   src/runtime-gate.translation-apps-38649.test.ts (#38649) loads the
      //     showcase's objects, extensions, permission sets and app LIVE beside
      //     its translations (above) and holds the save door's verdict on the
      //     real bundle at zero findings, so an edit to any of them must re-run
      //     this package's suite.
      'examples/app-showcase/src/data/objects/index.ts',
      'examples/app-showcase/src/data/objects/external/index.ts',
      'examples/app-showcase/src/data/extensions/**',
      'examples/app-showcase/src/security/permission-sets.ts',
      'examples/app-showcase/src/ui/apps/index.ts',
      'sdui.manifest.json',
      //   src/authored-site-expression.test.ts (#32872) IMPORTS the tree's one
      //     code/prose separator to list the calls the gate's walk makes at a
      //     validation or formula site without counting the comments that name
      //     them. A real read: the enumeration changes if the mask does.
      'scripts/js-comment-mask.mjs',
      'scripts/js-comment-mask.d.mts',
      //   src/validate-action-body-capabilities.test.ts (#35143) READS the
      //     sandbox runner's source and pins the rule's write-method set to its
      //     `WRITE` list, so a method the runner starts gating on `api.write`
      //     turns this suite red instead of leaving the rule a method short.
      'packages/runtime/src/sandbox/quickjs-runner.ts',
      //   src/validate-seed-record-keys.test.ts (#35143) READS the engine's
      //     `PLATFORM_PROVISIONED_COLUMNS` and pins the rule's mirror of it, so
      //     a column the engine starts provisioning turns this suite red.
      'packages/objectql/src/declared-read-columns.ts',
    ],
    heldBy: {
      // `const commandsDir = join(repoRoot, 'packages/cli/src/commands')`
      // resolves, but every read off it is `readFileSync(join(commandsDir,
      // file))` with `file` a variable: the roster gets the DIRECTORY, which a
      // file-position read cannot put on it, and never one of the files.
      'packages/cli/src/commands/**': ['packages/lint/src/authoring-rule-wiring.test.ts'],
      // A directory walk and an import followed from its text: neither names a
      // file the roster could hold.
      'packages/cloud-connection/src/**/*.object.ts': ['packages/lint/src/platform-object-actions.test.ts'],
      'packages/metadata-core/src/**/*.object.ts': ['packages/lint/src/platform-object-actions.test.ts'],
      'packages/platform-objects/src/**/*.object.ts': ['packages/lint/src/platform-object-actions.test.ts'],
      'packages/platform-objects/src/identity/*-action.ts': ['packages/lint/src/platform-object-actions.test.ts'],
      'packages/plugins/*/src/**/*.object.ts': ['packages/lint/src/platform-object-actions.test.ts'],
      'packages/services/*/src/**/*.object.ts': ['packages/lint/src/platform-object-actions.test.ts'],
    },
  },
  '@objectstack/cloud-connection': {
    // src/marketplace-install-local-convert-forward.test.ts reads HotCRM 4.0.1's
    // published page shape from `@objectstack/objectql`'s fixture -- the ONE
    // copy of that artifact, which the registration door's own pin reads too --
    // to drive the marketplace install's ADR-0087 D2 conversion over the real
    // engine. A change to the fixture changes what this suite measures.
    //
    // src/canonical-expression-envelopes.test.ts (#12267) imports `maskComments`
    // from `js-comment-mask.mjs` to decide which text in this package's `src/` is
    // a comment and which is a `Page` declaration — the same conversion #9367
    // made for six gates. The coupling is real: that gate's POPULATION is a
    // function of the module's masking behaviour, so a change to it has to re-run
    // this package's suite. The `.d.mts` sibling is declared alongside it because
    // it is what gives `maskComments` its type, so this package's typecheck
    // verdict is a function of it too — the reason the `@objectstack/cli` entry
    // above declares the pair rather than the module alone.
    globs: [
      'packages/objectql/src/__fixtures__/hotcrm-4.0.1-published-pages.artifact.json',
      'scripts/js-comment-mask.mjs',
      'scripts/js-comment-mask.d.mts',
    ],
  },
  '@objectstack/plugin-email': {
    // src/transports/smtp-port-contract.test.ts (#12993) imports `maskComments`
    // from `js-comment-mask.mjs` to decide which text in this package's `src/` is
    // a comment and which is a DECLARATION of the SMTP port bound — the single
    // question that gate exists to answer, since the whole point of the card is
    // that `smtp.ts` still explains the range in prose while declaring it
    // nowhere. The coupling is real: that guard's zero, and the masking control
    // that makes the zero a measurement rather than a grep that ran, are both a
    // function of the module's masking behaviour, so a change to it has to
    // re-run this package's suite. The `.d.mts` sibling is declared alongside it
    // because it is what gives `maskComments` its type, so this package's
    // typecheck verdict is a function of it too — the reason the
    // `@objectstack/cli` entry above declares the pair rather than the module
    // alone.
    globs: [
      'scripts/js-comment-mask.mjs',
      'scripts/js-comment-mask.d.mts',
    ],
  },
  '@objectstack/platform-objects': {
    // src/managed-api-method-affordance-sweep.test.ts (#7934) imports every
    // `*.object.ts` in the monorepo and runs `validateManagedApiMethods` over
    // it — the population `os lint` never walks, because these objects ship as
    // code rather than in an authored stack.
    //
    // `js-comment-mask.mjs` and its `.d.mts` sibling are read by
    // src/pages/canonical-expression-envelopes.test.ts (#12267), which imports
    // `maskComments` to decide which text in this package's `src/` is a comment
    // and which is a `Page` declaration. Declared for both reasons the
    // `@objectstack/cli` entry above records: the import is a real coupling —
    // that gate's POPULATION is a function of the module's masking behaviour, so
    // a change to it has to re-run this package's suite — and the `.d.mts` is
    // what gives `maskComments` its type, so this package's `tsc --noEmit`
    // verdict is a function of it too.
    //
    // `page-envelope-audit.test.ts` and `cloud-connection-ui.ts` are named in
    // that same file's prose and read by nothing. The literal collector takes
    // quoted paths without parsing, so a mention forces a declaration; the
    // `check-nul-bytes.mjs` entry above settles that trade — declaring the file
    // beats rewording a comment to dodge a scanner, and over-collection can only
    // widen a radius, never narrow one.
    globs: [
      'packages/**/*.object.ts',
      'scripts/js-comment-mask.mjs',
      'scripts/js-comment-mask.d.mts',
      'packages/lint/src/page-envelope-audit.test.ts',
      'packages/cloud-connection/src/cloud-connection-ui.ts',
    ],
    heldBy: {
      // The sweep walks `packages/` from a joined root and imports each object
      // file it finds, so no literal names one; the witness is the walk.
      'packages/**/*.object.ts': ['packages/platform-objects/src/managed-api-method-affordance-sweep.test.ts'],
    },
  },
  '@objectstack/mcp': {
    // src/canonical-expression-envelopes.test.ts (#12269) imports `maskComments`
    // from `js-comment-mask.mjs` to decide which text in this package's `src/` is
    // a comment and which is a `Page` declaration — the third package to carry
    // this gate, and declared for the same two reasons the two entries above
    // record. The import is a real coupling: that gate's POPULATION is a
    // function of the module's masking behaviour, so a change to it has to
    // re-run this package's suite. The `.d.mts` sibling is what gives
    // `maskComments` its type, so this package's typecheck verdict is a
    // function of it too.
    //
    // src/skill-md.test.ts imports the Console's "Download skill" mirror from
    // source and pins it byte-identical to `renderSkillMarkdown`, the server's
    // half of the drift pin ui/apps/console/src/pages/developer/
    // objectstack-skill.test.ts carries (#31017). The Console's half runs only
    // when Test UI does, which a diff confined to this package never starts;
    // this half runs on every change to the render's inputs, and a change to
    // the mirror has to re-run it too.
    //
    // src/skill-single-source-34686.test.ts reads the published ask-data skill
    // and pins the data loop `GET /mcp/skill` serves (the generated
    // `ask-skill.generated.ts`, rendered by `renderSkillMarkdown`) byte-equal
    // to it: the skill is the one source, so an edit to it alone has to re-run
    // this suite, or the served copy drifts with the gate green. One file, not
    // `skills/**`: nothing else under the catalog is read. The same test names
    // `scripts/gen-mcp-ask-skill.mjs`, the generator that writes the module, in
    // its failure text: declared beside the skill, since the module's shape is
    // that script's output.
    globs: [
      'scripts/js-comment-mask.mjs',
      'scripts/js-comment-mask.d.mts',
      'ui/apps/console/src/pages/developer/objectstack-skill.ts',
      'skills/objectstack-ask/SKILL.md',
      'scripts/gen-mcp-ask-skill.mjs',
    ],
  },
  '@objectstack/metadata': {
    // src/metadata-route-ledger.conformance.test.ts (#12398) imports
    // `stripComments` from `js-comment-mask.mjs` to decide which text in this
    // package's `src/` is prose and which is a mount or a host-app reach — the
    // conversion off its own private scanner, whose row in
    // `check-comment-mask-adoption.mjs` was deleted in the same PR. The
    // coupling is real: every one of that guard's verdicts, including an
    // IDENTITY over the package's whole source population, is a function of the
    // module's stripping behaviour, so a change to it has to re-run this
    // package's suite. The `.d.mts` sibling is declared alongside it because it
    // is what gives `stripComments` its type, so this package's `tsc --noEmit`
    // verdict is a function of it too — the reason the `@objectstack/cli` entry
    // above declares the pair rather than the module alone.
    globs: [
      'scripts/js-comment-mask.mjs',
      'scripts/js-comment-mask.d.mts',
    ],
  },
  '@objectstack/service-settings': {
    // src/value-domains.shared-predicate.pin.test.ts (#15162) imports
    // `stripComments` from `js-comment-mask.mjs` to decide which text in this
    // package's `src/` is prose and which is code — the ratchet that keeps the
    // settings door answering from the ONE shared value-domain predicate
    // instead of re-acquiring a membership table of its own. The coupling is
    // real in both directions: the guard's verdicts are census over the whole
    // non-test source, and its banned tokens (`supportedValuesOf`,
    // `Intl.DateTimeFormat`) are named in the very TSDoc that explains why they
    // are banned — so a change in what the module counts as a comment changes
    // every verdict here. The `.d.mts` sibling is declared alongside it because
    // it is what types the import, so this package's `tsc --noEmit` verdict is
    // a function of it too.
    globs: [
      'scripts/js-comment-mask.mjs',
      'scripts/js-comment-mask.d.mts',
    ],
  },
  '@objectstack/trigger-api': {
    // src/trigger-api-route-ledger.conformance.test.ts (#12398) imports
    // `stripComments` from `js-comment-mask.mjs` for the same reason and in the
    // same conversion as the `@objectstack/metadata` entry above: the guard's
    // path-literal census and its host-app-reach IDENTITY are both functions of
    // the module's stripping behaviour, and the `.d.mts` is what types the
    // import for this package's typecheck.
    globs: [
      'scripts/js-comment-mask.mjs',
      'scripts/js-comment-mask.d.mts',
    ],
  },
  '@objectstack/plugin-auth': {
    // src/managed-extension-fields.test.ts walks every `*.object.ts`, and pins
    // core's api-key source alongside it.
    globs: [
      'packages/**/*.object.ts',
      'packages/core/src/security/**',
      // src/rate-limit-storage-isolation.test.ts (#6040) walks BOTH consumer
      // packages of the `./rate-limit-storage` subpath by directory, checking
      // that neither reaches the counter through the package ROOT — which would
      // silently reinstate the whole better-auth load for them. The diff that
      // breaks that invariant is a diff in one of these two directories, so
      // without them declared the affected-subset filter never adds plugin-auth
      // and turbo replays a cached green over the scan (#10029, the #7802
      // shape). Measured: before this entry, `@objectstack/plugin-auth#test`
      // hashed to `1bf3935543ab055b` both before and after a change under
      // `packages/runtime/src`, and the re-run was `>>> FULL TURBO` in 135ms
      // while the invariant was live-broken in the tree.
      'packages/runtime/src/**',
      'packages/services/service-sms/src/**',
      // The three below are NAMED in that test's prose rather than read by it —
      // the same shape as `check-nul-bytes.mjs` on the @objectstack/cli entry
      // above, and settled the same way: the literal collector takes quoted
      // paths without parsing, so a mention forces a declaration, and declaring
      // the file is cheaper than rewording prose to dodge the scanner. All
      // three are low-churn, so the added cache invalidation is nominal next to
      // the two directories above.
      'scripts/check-published-files.mjs',
      'scripts/check-cross-package-test-inputs.mjs',
      // [#18650] This module itself, NAMED the same way and settled the same
      // way: src/checklist-refusal-envelope-consistency.test.ts cites it in
      // prose as where its own escaping read is declared, and the collector
      // takes the quoted path without parsing. Low-churn like the two above.
      'scripts/cross-package-test-inputs.mjs',
      'packages/types/src/node-isolation.test.ts',
      // That same test imports `stripComments` from `js-comment-mask.mjs` to
      // separate code from prose in the 423 sources it walks -- the conversion
      // #12398 began. Unlike the three mentions above this is a real coupling
      // rather than a scanner artefact: the import refs the scan extracts, and
      // therefore its reachability verdict, are a function of the module's
      // scanning behaviour. The `.d.mts` sibling is declared alongside it
      // because it is what gives `stripComments` its type, so this package's
      // typecheck verdict is a function of it too.
      'scripts/js-comment-mask.mjs',
      'scripts/js-comment-mask.d.mts',
      // [#18650] src/checklist-refusal-envelope-consistency.test.ts holds the QA
      // platform checklist's statements about the anonymous `/get-session`
      // answer equal to this package's own refusal envelope
      // (`anonymous-session-refusal.ts`). The two halves can drift in OPPOSITE
      // directions, so the radius is declared for the one the graph cannot
      // reach: a diff HERE that moves the status or the code already puts this
      // package in the affected set, but a diff in the checklist that
      // re-introduces better-auth's retired `200 null` convention touches
      // nothing this package declares -- and that is the direction the drift
      // actually arrived from (the clauses sat inverted for five weeks after
      // #17881 landed, with every gate green). Area-file granularity rather
      // than the whole `docs/qa/platform-checklist/` tree: the scan reads
      // `areas/*.json` and nothing else, and `runs/` beside it churns once per
      // QA run.
      'docs/qa/platform-checklist/areas/*.json',
    ],
    heldBy: {
      // The pair #10566 was measured on. That test's walk of `PACKAGES_DIR`
      // descends on a loop variable, so no `*.object.ts` path reaches this
      // package's roster and this glob has no mechanical holder. Since #10161
      // gave plugin-auth a SECOND escaping test, losing the walk no longer
      // empties the package either -- the entry stays, the glob goes unheld,
      // and before this witness existed nothing reported it.
      'packages/**/*.object.ts': ['packages/plugins/plugin-auth/src/managed-extension-fields.test.ts'],
    },
  },
  '@objectstack/plugin-security': {
    // src/audience-anchor-set-claims.pin.test.ts pins against spec's
    // high-privilege table, and cross-checks spec's own delegatable pin.
    //
    // [#41796, ADR-0168 R1] src/position-granted-sets-sole-reader.arch.test.ts
    // walks the non-test sources of every package that reads the security
    // catalog for a raw read of a position's `permissionSets`: a new reader in
    // any of them must re-run it. [#41797, ADR-0168 R1] So does
    // src/permission-set-content-sole-reader.arch.test.ts, over the same roots,
    // for a registry read of a `permission` item's content.
    globs: [
      'packages/spec/src/security/**', 'packages/spec/src/identity/**',
      'packages/core/src/**', 'packages/rest/src/**', 'packages/runtime/src/**',
      'packages/metadata-protocol/src/**', 'packages/objectql/src/**', 'packages/plugins/*/src/**',
    ],
    heldBy: {
      'packages/objectql/src/**': ['packages/plugins/plugin-security/src/position-granted-sets-sole-reader.arch.test.ts'],
      // The architecture pin seeds each root with a recognised expression and
      // then descends with `readdirSync` on a LOOP VARIABLE, so the escape
      // verdict resolves and the NAME does not.
      'packages/rest/src/**': ['packages/plugins/plugin-security/src/position-granted-sets-sole-reader.arch.test.ts', 'packages/plugins/plugin-security/src/permission-set-content-sole-reader.arch.test.ts'],
      'packages/runtime/src/**': ['packages/plugins/plugin-security/src/position-granted-sets-sole-reader.arch.test.ts', 'packages/plugins/plugin-security/src/permission-set-content-sole-reader.arch.test.ts'],
      'packages/metadata-protocol/src/**': ['packages/plugins/plugin-security/src/position-granted-sets-sole-reader.arch.test.ts', 'packages/plugins/plugin-security/src/permission-set-content-sole-reader.arch.test.ts'],
      'packages/plugins/*/src/**': ['packages/plugins/plugin-security/src/position-granted-sets-sole-reader.arch.test.ts', 'packages/plugins/plugin-security/src/permission-set-content-sole-reader.arch.test.ts'],
    },
  },
  '@objectstack/trigger-record-change': {
    // [#11081] src/record-change-integration.test.ts imports
    // `@objectstack/runtime`'s shared expected-noise capture so its 84 expected
    // authz/organization read refusals are WITHHELD-AND-ASSERTED rather than
    // blanket-muted by `logger: { level: 'silent' }`.
    //
    // ONE file, not `packages/runtime/src/**` (which is the radius
    // `plugin-auth` and `dogfood` carry): the helper has no imports of its own,
    // so that single path IS the whole escaping read. The narrow radius keeps
    // this package's suite off every runtime diff while still moving the
    // `#test` hash when the predicate it depends on changes.
    //
    // The three below are NAMED in this package's prose rather than read by it
    // — `slot-lookup-baseline.json` and `kernel.ts` by comments that predate
    // this entry, `check-cross-package-test-inputs.mjs` by the import comment
    // added with it. Same shape as `check-nul-bytes.mjs` on the
    // `@objectstack/cli` entry above, and settled the same way: the literal
    // collector takes quoted paths without parsing, so a mention forces a
    // declaration, and declaring the file is cheaper than rewording prose to
    // dodge the scanner. (They were invisible until now only because a package
    // with NO escaping test is never rostered at all.)
    globs: [
      'packages/runtime/src/expected-read-refusal-noise.ts',
      'scripts/check-cross-package-test-inputs.mjs',
      'scripts/slot-lookup-baseline.json',
      'packages/core/src/kernel.ts',
    ],
  },
  '@objectstack/plugin-approvals': {
    // [#11081] src/status-mirror-cascade.integration.test.ts imports the same
    // capture for its 25 expected refusals (the six authz tables plus
    // `sys_approval_delegation`). Same one-file radius, same reason — plus this
    // gate's own path, named in that file's import comment (see the note on the
    // sibling entry above for why a mention is declared rather than reworded).
    //
    // [#11286] src/manager-org-screen-parity.contract.test.ts imports
    // `managerIsProvablyOutsideOrg` from plugin-sharing's `team-graph.ts` BY
    // RELATIVE SOURCE PATH — the only way in, since that screen is deliberately
    // not exported from plugin-sharing's index and the package publishes no
    // subpath. The test pins the two independent screens over
    // `sys_user.manager_id` to the same verdicts, so the sharing screen is a
    // real input to it: without this glob a change THERE would never re-run the
    // pin HERE, which is the exact blind spot this gate exists for. One file,
    // not `plugin-sharing/src/**` — nothing else in that package is read.
    globs: [
      'packages/runtime/src/expected-read-refusal-noise.ts',
      'scripts/check-cross-package-test-inputs.mjs',
      'packages/plugins/plugin-sharing/src/team-graph.ts',
    ],
  },
  '@objectstack/dogfood': {
    // test/*-conformance.test.ts read a fixed roster of probe files across
    // runtime, rest, plugins and services by repo-relative path. Narrow to the
    // roster rather than `packages/**/src/**`: the literal-coverage check below
    // fails the moment a probe is added outside these, so narrowing here cannot
    // quietly reopen the blind spot.
    globs: [
      'packages/client/src/**',
      'packages/mcp/src/**',
      'packages/plugins/plugin-hono-server/src/**',
      // test/upgrade-harness-fixture-as-of.test.ts IMPORTS sys_activity's
      // declaration from source and runs the real rotation with its policy over
      // the upgrade fixtures. Per-file, matching what the import names.
      'packages/plugins/plugin-audit/src/objects/sys-activity.object.ts',
      'packages/rest/src/**',
      'packages/runtime/src/**',
      'packages/services/service-print/src/**',
      // print-service-render.dogfood.test.ts runs only where the Console bundle is built.
      'packages/console/dist/index.html',
      'packages/services/service-realtime/src/**',
      'packages/services/service-cache/src/**',
      'packages/services/service-i18n/src/**',
      'packages/services/service-job/src/**',
      'packages/services/service-package/src/**',
      'packages/services/service-queue/src/**',
      'packages/services/service-settings/src/**',
      // The three ledgers test/route-ledger-live-mount-parity.dogfood.test.ts
      // IMPORTS, which no read named and nothing declared until #10452 taught
      // this gate specifiers. That test mounts the live app and asserts every
      // ledger entry is really routed, so each ledger is an input by
      // construction. Per-file, matching what the imports name: the rest of
      // these services' `src/**` is not read here.
      'packages/services/service-storage/src/storage-route-ledger.ts',
      'packages/services/service-i18n/src/i18n-route-ledger.ts',
      'packages/services/service-settings/src/settings-route-ledger.ts',
      'packages/services/service-messaging/src/messaging-route-ledger.ts',
      // [#29443] The personal-view door's ledger, imported the same way.
      'packages/plugins/plugin-auth/src/personal-view-route-ledger.ts',
      // [#39920] The calendar feed doors' ledger, imported the same way.
      'packages/plugins/plugin-auth/src/calendar-feed-route-ledger.ts',
      // [#30209] The shareable-objects door's ledger, imported the same way.
      'packages/plugins/plugin-sharing/src/sharing-route-ledger.ts',
      // [#33010] The attachment removal door's ledger, imported the same way.
      'packages/services/service-storage/src/attachment-removal-route-ledger.ts',
      // flow-trigger / validation conformance pin spec's zod schemas.
      'packages/spec/src/automation/**',
      'packages/spec/src/data/**',
      // showcase-declarative-*.dogfood.test.ts chdir into the showcase app and
      // compile it, so the app IS an input, and they assert on the artifact the
      // compile pipeline and the metadata plugin produce.
      'examples/app-showcase/**',
      'packages/cli/src/commands/**',
      // test/showcase-public-form-redirect.dogfood.test.ts IMPORTS the console
      // static plugin from source and mounts it on a real showcase boot, so the
      // plugin is the pin's subject. Per-file, matching what the import names:
      // the module imports nothing but Node built-ins.
      'packages/cli/src/utils/console.ts',
      'packages/metadata/src/**',
      // `realtime-protocol.mdx` is named in a comment rather than read, the
      // same shape as `check-nul-bytes.mjs` on the @objectstack/cli entry
      // above and settled the same way: a mention forces a declaration, and
      // declaring the file is cheaper than rewording prose to dodge the
      // scanner. Here the coupling is real on top of being cheap — that page
      // is what documents the PLANNED realtime transports (`/ws`, SSE
      // `/api/v1/stream`), and the #2992 transport tripwires in
      // authz-conformance.test.ts are only correct for as long as they cover
      // those spellings. A third transport added to the page is exactly the
      // change that reopens the #9084 blind spot, so it must re-run this test.
      'content/docs/protocol/kernel/realtime-protocol.mdx',
    ],
    heldBy: {
      // The render pin runs only where the Console bundle is built, and reads it
      // by its entry file. Where no bundle is built (this suite's CI job) the
      // path names nothing on disk, so the roster cannot hold the glob; this
      // test is what holds it.
      'packages/console/dist/index.html': ['packages/qa/dogfood/test/print-service-render.dogfood.test.ts'],
    },
  },
  '@objectstack/vitest-filter-preflight': {
    // test/config-wiring-sweep.test.ts is the anti-phantom sweep for the ONE
    // shared vitest filter preflight (#17978). Its population is DERIVED, not
    // listed: it walks `packages/` for package-root vitest configs, masks their
    // comments, and requires every config that declares `projects` to invoke the
    // preflight. So each package's own config, its manifest name and the exact
    // `include` ledger it hands the preflight are real inputs to this suite's
    // verdict — a ninth package declaring `projects` must re-run it, which is the
    // whole reason the population is derived.
    //
    // Scoped to `packages/` by the test itself (its `packageRoots` docblock
    // carries the trade): three globs under one already-declared root, rather
    // than opening `examples/` and `apps/` roots in ci.yml's `crosspkg` filter
    // for a config shape that exists in neither today. The residual is an
    // UNDER-report, which is the direction this card resolves uncertainty in.
    globs: [
      'packages/**/vitest.config.ts',
      'packages/**/vitest.repo-tests.json',
      'packages/**/package.json',
      // `maskComments` — the sweep reads config SOURCE, so a change to what
      // counts as a comment changes what it sees in code position.
      'scripts/js-comment-mask.mjs',
      // Named in the suite's prose rather than read: the config spellings it
      // accepts come from the console-intercept gate, and this very table is
      // cited for the radius trade. The literal collector takes quoted paths out
      // of comments without parsing them, so a mention forces a declaration —
      // and declaring a file under a root ci.yml's `crosspkg` filter already
      // carries is cheaper than rewording prose to dodge the scanner.
      'scripts/check-console-intercept-disarm.mjs',
      'scripts/cross-package-test-inputs.mjs',
      // test/shared-test-limits.test.ts runs real vitest children on it (#47099).
      'vitest.preset.mts',
    ],
    heldBy: {
      // Both are built by joining a LOOP VARIABLE (each swept package's own
      // directory) to a bare filename, so the escape verdict resolves and the
      // NAME does not — the trade `pathExpression` documents. The sweep reads
      // one of each per package in its population.
      'packages/**/vitest.repo-tests.json': [
        'packages/qa/vitest-filter-preflight/test/config-wiring-sweep.test.ts',
      ],
      'packages/**/package.json': [
        'packages/qa/vitest-filter-preflight/test/config-wiring-sweep.test.ts',
      ],
    },
  },
  '@objectstack/scenarios': {
    // test/library.test.ts loads every scenario card under docs/qa/scenarios/
    // and pins each question's computed truth, so a card edit changes this
    // suite's verdict while touching nothing in the package. The capability
    // area closed set is the basenames of the checklist's area files, read from
    // the tree by every suite here, so adding or renaming an area does too.
    //
    // `corpus.ts` is the CLI's golden `os lint --eval` corpus, imported by the
    // scorer's suites under test/score/ (#30291): the golden builds the
    // discrimination tests degrade are its fixtures, and scenario-cards.test.ts
    // holds each control card's `expect` equal to what that corpus derives, so
    // a corpus edit moves this suite's verdict.
    //
    // test/score/entry.test.ts reads ADR-0150 D1's bucket-1 and position rows,
    // the table the bare-name check restates, so an edit to that table does too.
    //
    // test/verified-builds.test.ts pins each verified build under
    // docs/qa/scenarios/builds/ to its provenance and to its card's sha256
    // (#34920), so a build, provenance or card edit moves its verdict.
    //
    // test/runner/background.test.ts loads every background card under
    // docs/qa/scenarios/background/ and pins its hand-worked gold answers
    // (#40918), and test/build/packed-tarball.test.ts holds the shipped copy
    // byte for byte to it, so a background card edit moves both verdicts.
    globs: [
      'docs/qa/scenarios/*.json',
      'docs/qa/scenarios/builds/*.json',
      'docs/qa/scenarios/background/*.json',
      'docs/qa/platform-checklist/areas/*.json',
      'packages/cli/src/lint/corpus.ts',
      'docs/adr/0150-behavioural-metadata-addressed-by-package-objects-keep-the-literal-prefix.md',
      'packages/create-objectstack/src/templates/blank/objectstack.config.ts',
    ],
    heldBy: {
      // The areas directory is listed (`readdirSync`) and its basenames taken,
      // so the roster holds the directory and no `*.json` name under it.
      'docs/qa/platform-checklist/areas/*.json': [
        'packages/qa/scenarios/test/library.test.ts',
        'packages/qa/scenarios/test/refusals.test.ts',
      ],
      // The builds directory is listed the same way, to pair each build with its card.
      'docs/qa/scenarios/builds/*.json': ['packages/qa/scenarios/test/verified-builds.test.ts'],
      // The background directory is listed the same way, to load every background card.
      'docs/qa/scenarios/background/*.json': ['packages/qa/scenarios/test/runner/background.test.ts'],
    },
  },
  '@objectstack/formula': {
    // src/rls-predicate.test.ts pins spec's RLS zod source against the
    // predicate compiler; src/skill-catalog-sync.test.ts pins the published
    // formula skill's stdlib table against the implementation.
    globs: ['packages/spec/src/security/rls.zod.ts', 'skills/objectstack-formula/**'],
  },
  '@objectstack/rest': {
    // src/meta-state-route-doc-spelling.test.ts asserts the published prose that
    // teaches the `meta.getLegalNextStates` route spells it the way this
    // package's REST_ROUTE_LEDGER row does, so the ledger row and the prose can
    // no longer drift apart in silence (#10178).
    //
    // The two per-file globs are the sites it reads BY NAME, and they are the
    // half this gate's roster can check: each is a `const` bound to one
    // relative literal, so a rename shows up here as an uncovered path rather
    // than as a quiet green.
    //
    // The three ROOTS are #14561, and they are a deliberate widening rather than
    // one inherited by accident. A hand-kept two-file list is the same defect
    // the test exists to catch -- it had already gone stale, with a third site
    // teaching the wire path outside it -- so the population is now DISCOVERED:
    // the test asks `git ls-files` for the authored-prose corpus under these
    // roots and judges every file that mentions the route. The radius is
    // therefore the roots, not the files that happen to match today, and
    // anything narrower would be a second hand-kept list standing in for the
    // same fact. Price, charged to every docs PR: a diff under these roots
    // schedules and re-runs this package's suite.
    //
    // ⛔ Do NOT re-narrow this to the matching files. That is the #7802 shape
    // ("a list you must remember to update") wearing the radius' clothes: the
    // next page to teach the route would land outside the declared globs, its
    // edit would not re-run this suite, and the gate would go on reporting
    // green over a corpus it no longer hashes.
    //
    // The two `packages/` files are #20919's move: the bulk-import runner went
    // to `@objectstack/core` and the error CLASSIFICATION half of
    // `error-response.ts` to `@objectstack/types`. The source-reading pins that
    // scanned them in this package (`rest-server-canonical-query-ast.test.ts`;
    // the three `error-response-*` arm-derivation tests) now read them there,
    // each bound to one relative literal.
    //
    // The two `examples/app-crm` files are ADR-0159 card ②'s byte-equal pin
    // (`public-form-app-crm-byte-equal.test.ts`): it boots the CRM's lead
    // object and its public Web-to-Lead `form` item (card ④ moved it out of
    // the lead views' `formViews`), and holds `GET /forms/contact-us` to the
    // answer taken before the `form` type. An edit to either file can move that answer.
    globs: [
      'content/docs/protocol/objectql/state-machine.mdx',
      'skills/objectstack-automation/SKILL.md',
      'packages/types/src/data-error-classification.ts',
      'packages/core/src/utils/import-runner.ts',
      'packages/core/src/utils/import-documents.ts',
      'examples/app-crm/src/objects/index.ts',
      'examples/app-crm/src/forms/lead.form.ts',
      'content/**',
      'docs/**',
      'skills/**',
    ],
    heldBy: {
      // The corpus is a `git ls-files` result read through a loop variable, so
      // the roster gets no name from it -- the trade `pathExpression`
      // documents. `content/**` and `skills/**` are held mechanically anyway by
      // the two named sites above; `docs/**` has no such holder and is held by
      // the scan itself.
      'docs/**': ['packages/rest/src/meta-state-route-doc-spelling.test.ts'],
    },
  },
  '@objectstack/service-package': {
    // src/hydration-convert-forward.test.ts reads HotCRM 4.0.1's published page
    // shape from `@objectstack/objectql`'s fixture -- the ONE copy of that
    // artifact -- to drive the `sys_packages` boot hydration's ADR-0087 D2
    // conversion over the real engine and driver.
    globs: ['packages/objectql/src/__fixtures__/hotcrm-4.0.1-published-pages.artifact.json'],
  },
  '@objectstack/service-automation': {
    // src/connector-pull.integration.test.ts (#20919) drives the connector sync
    // executor through the REAL `rest` provider, imported from
    // `connector-rest`'s source by relative path: that package already
    // dev-depends on this one, so a manifest edge back would close a cycle.
    // src/variable-key-reserved-segments.test.ts reads the spec's binding
    // positions from their package-internal module, to hold the registration
    // door's judged positions equal to them.
    globs: [
      'packages/connectors/connector-rest/src/**',
      'packages/spec/src/automation/flow-bound-variable-name.ts',
    ],
  },
  '@objectstack/metadata-protocol': {
    // src/sys-metadata-repository.draft-drain.test.ts reads the durability
    // log-level gate's own source to pin that the repository stays inside it.
    // [#25467 E1] The two by-path pins (protocol.read-verb-canonical-fold,
    // protocol.lookup-artifact-item-call-sites) blank comments through the
    // shared mask before they read the split's modules.
    globs: [
      'scripts/check-durability-degradation-log-level.mjs',
      'scripts/js-comment-mask.mjs',
    ],
  },
  '@objectstack/downstream-contract': {
    // test/source-resolution.pin.test.ts resolves every spec specifier a
    // downstream consumer can import, against spec's real source tree and the
    // `exports` map in its package.json.
    globs: ['packages/spec/src/**', 'packages/spec/package.json'],
    heldBy: {
      // `SPEC_SRC` resolves, but the files under it are reached as
      // `existsSync(target)` where `target` was computed out of the `exports`
      // map, so the roster holds `packages/spec/package.json` and nothing at
      // all under `src`.
      'packages/spec/src/**': ['packages/qa/downstream-contract/test/source-resolution.pin.test.ts'],
    },
  },
  '@objectstack/objectql': {
    // src/action-owner-key-single-source.test.ts carries the #14878 TREE-scoped
    // absence pin: `git grep` over `packages/` and `examples/` for the private
    // `ObjectQLPlugin` member #14667 deleted, so that the PR which writes a new
    // stale mention of it reddens at the moment it is written rather than
    // surfacing as a follow-up card weeks later. The two `.ts` globs ARE that
    // scan surface -- the pin spells the same two roots and the same extension
    // in `SCANNED_ROOTS` / `SCANNED_EXTENSION`, and its own header says the two
    // widen together or not at all.
    //
    // ⛔ `packages/` ONLY, and the `examples/` half is REFUSED rather than
    // forgotten. An examples-wide `.ts` glob here would be inherited as a watch
    // hint by every importer of this table -- `check-cross-package-test-inputs`
    // included -- and `scripts/pm/dispatch-gates.mjs`'s self-test pins that no
    // hint of that gate reaches a test file outside `packages/**`, which is the
    // whole reason it is listed there as a change-KIND instead of a path
    // derivation. Measured on c4d1354e3: all 41 tracked test files outside
    // `packages/` are under `examples/`, so that glob empties the NARROW class
    // the specimen case stands for -- test files outside `packages/**`, 41 to 0
    // -- and exactly one case reds: that specimen. It does NOT empty the residue
    // class the CLASS-LEVEL case guards, which counts every tracked test file no
    // hint of this gate reaches: that one goes 13 to 3 and stays GREEN, the
    // survivors being the three `.tsx` tests inside `packages/`. So the specimen
    // COULD be re-pointed at one of those three -- that is option B on #15097,
    // ruled OUT for now; ruling A accepts `packages/` as the radius, and the
    // pins' own headers carry what that costs meanwhile.
    //
    // `cross-package-test-inputs.mjs` is NAMED in that pin's header (it is where
    // the widening instruction points) and never read, the same shape as the
    // `check-nul-bytes.mjs` mentions elsewhere in this table: the literal
    // collector takes quoted paths out of comments, and declaring the file is
    // cheaper than rewording prose to dodge the scanner.
    globs: [
      'packages/**/*.ts',
      'scripts/cross-package-test-inputs.mjs',
    ],
  },
  '@objectstack/runtime': {
    // src/error-envelope.conformance.test.ts imports `stripComments` from
    // `js-comment-mask.mjs` to decide which text in the ten dispatcher modules
    // it scans is a comment and which emits an error body -- the conversion
    // #12398 began. The coupling is real: the four per-module counts that guard
    // reports are a function of the module's scanning behaviour, so a change to
    // it has to re-run this package's suite. The `.d.mts` sibling is declared
    // alongside it because it is what gives `stripComments` its type, so this
    // package's typecheck verdict is a function of it too.
    //
    // src/action-owner-key-single-source.test.ts also carries the #14878 TREE-scoped
    // absence pin: `git grep` over `packages/` and `examples/` for the private
    // `ObjectQLPlugin` member #14667 deleted, so that the PR which writes a new
    // stale mention of it reddens at the moment it is written rather than
    // surfacing as a follow-up card weeks later. The two `.ts` globs ARE that
    // scan surface -- the pin spells the same two roots and the same extension
    // in `SCANNED_ROOTS` / `SCANNED_EXTENSION`, and its own header says the two
    // widen together or not at all.
    //
    // ⛔ `packages/` ONLY, and the `examples/` half is REFUSED rather than
    // forgotten. An examples-wide `.ts` glob here would be inherited as a watch
    // hint by every importer of this table -- `check-cross-package-test-inputs`
    // included -- and `scripts/pm/dispatch-gates.mjs`'s self-test pins that no
    // hint of that gate reaches a test file outside `packages/**`, which is the
    // whole reason it is listed there as a change-KIND instead of a path
    // derivation. Measured on c4d1354e3: all 41 tracked test files outside
    // `packages/` are under `examples/`, so that glob empties the NARROW class
    // the specimen case stands for -- test files outside `packages/**`, 41 to 0
    // -- and exactly one case reds: that specimen. It does NOT empty the residue
    // class the CLASS-LEVEL case guards, which counts every tracked test file no
    // hint of this gate reaches: that one goes 13 to 3 and stays GREEN, the
    // survivors being the three `.tsx` tests inside `packages/`. So the specimen
    // COULD be re-pointed at one of those three -- that is option B on #15097,
    // ruled OUT for now; ruling A accepts `packages/` as the radius, and the
    // pins' own headers carry what that costs meanwhile.
    //
    // `cross-package-test-inputs.mjs` is NAMED in that pin's header (it is where
    // the widening instruction points) and never read, the same shape as the
    // `check-nul-bytes.mjs` mentions elsewhere in this table: the literal
    // collector takes quoted paths out of comments, and declaring the file is
    // cheaper than rewording prose to dodge the scanner.
    globs: [
      'scripts/js-comment-mask.mjs',
      'scripts/js-comment-mask.d.mts',
      'packages/**/*.ts',
      'scripts/cross-package-test-inputs.mjs',
    ],
    heldBy: {
      // src/metadata-registry-question-producers.test.ts (ADR-0144 D2 and D6,
      // amended) walks `packages/` with `readdirSync` for every request-carrying
      // `saveMetaItem(` / `promoteDraftForPublish(` call in a package's `.ts`
      // sources and holds the count per file to metadata-protocol's
      // `REGISTRY_QUESTION_PRODUCERS`; the walk names no path this scan can
      // put on the roster, so the glob is held by witness.
      'packages/**/*.ts': ['packages/runtime/src/metadata-registry-question-producers.test.ts'],
    },
  },
  '@objectstack/driver-sql': {
    // src/live-dialect-matrix.isolation.test.ts imports `stripComments` from
    // `js-comment-mask.mjs` to decide which text in this package's 152 test
    // sources is a comment and which is a direct `OS_TEST_*_URL` read -- the
    // conversion #12398 began. The coupling is real: that guard's offender set
    // is a function of the module's scanning behaviour, so a change to it has to
    // re-run this package's suite. The `.d.mts` sibling is declared alongside it
    // because it is what gives `stripComments` its type, so this package's
    // typecheck verdict is a function of it too.
    //
    // src/live-dialect-matrix.budget.test.ts reads `.github/workflows/ci.yml`
    // for real: the live cell budget is pinned BELOW the stall guard the live
    // job wraps this suite in, and the pin reads that `--stall-minutes N` off
    // the workflow rather than re-typing it. Moving the guard has to re-run
    // this package's suite or the derivation drifts in silence. One file, not
    // `.github/workflows/**`: the pin reads that workflow and no other, and a
    // narrower radius is the whole point of this table.
    //
    // ⚠️ That read was INVISIBLE here until #18871. It was seeded by a
    // hand-rolled `for (;;)` walk to `pnpm-workspace.yaml`, which this gate
    // does not recognise, so the file produced no escape and this entry could
    // stay silent about a repo-level input. The test now spells the seed
    // `findUp`; the class -- a future hand-rolled walk -- is recorded on that
    // card as closed by convention.
    globs: [
      'scripts/js-comment-mask.mjs',
      'scripts/js-comment-mask.d.mts',
      '.github/workflows/ci.yml',
    ],
  },
  '@objectstack/example-showcase': {
    // test/inert-wirings.test.ts imports `stripComments` from
    // `js-comment-mask.mjs` to decide which text under this app's `src/` is a
    // comment and which is an authored wiring -- the same conversion #12398
    // made for the route-ledger guards. The coupling is real: that guard's
    // offender set is a function of the module's scanning behaviour, so a
    // change to it has to re-run this package's suite. The `.d.mts` sibling is
    // declared alongside it because it is what gives `stripComments` its type,
    // so this package's typecheck verdict is a function of it too -- the reason
    // the `@objectstack/cli` entry above declares the pair rather than the
    // module alone.
    globs: [
      'scripts/js-comment-mask.mjs',
      'scripts/js-comment-mask.d.mts',
    ],
  },
  'create-objectstack': {
    // src/template-consistency.test.ts reads doc frontmatter by repo-relative
    // path to decide which templates are internal.
    //
    // `sync-template-versions.mjs` is a real cross-package READ. Since #9648,
    // src/template-version-stamps.test.ts loads the script by URL to assert its
    // declaration surface (`stampedPaths()`, `findTemplateDirs()`, the
    // `TEXT_STAMPS` table) and runs it with `execFileSync` over a two-template
    // fixture (#9554). It was a mention before that test existed, which is what
    // the rationale here used to say.
    //
    // The glob does not rest on that one test, so deleting it would not make
    // this declaration wrong — only smaller. The script STAMPS the three
    // per-template version surfaces (`package.json` @objectstack/* ranges,
    // `objectstack.config.ts` `engines.protocol`, `objectstack.manifest.json`
    // `specVersion`) that template-consistency.test.ts ratchets, so a change to
    // the stamper is exactly the change those ratchets exist to catch (#9264).
    //
    // What FORCES the glob is now the read itself. Both tests spell the path as
    // `join(repoRoot, 'scripts', 'sync-template-versions.mjs')`, which the flat
    // literal collector below cannot see — it only matches a whole repo-relative
    // path inside ONE quoted string — so until #9763 what actually held this
    // declaration was the quoted MENTION in each test's header comment, and
    // rewording either one into unquoted prose unforced a live radius.
    // Measured on 06f9848f9, before the fix: drop the glob and unquote both
    // mentions and the gate printed `OK ... exit 0`. Measured after: the same
    // ablation fails naming template-version-stamps.test.ts, the file that
    // really reads. The mentions are ordinary prose again — free to reword.
    //
    // `.github/workflows/scaffold-e2e.yml` is READ, not merely mentioned:
    // src/scaffold-e2e-boot-probe.test.ts extracts the three boot-and-probe
    // `run:` scripts out of that file and EXECUTES them, so the workflow is
    // literally the code under test. It is the workflow that gates this package
    // (its `paths:` filter is `packages/create-objectstack/**`), which is why
    // the test lives here rather than beside a shell script in spec (#9779).
    //
    // Three of the remaining four are NAMED in a test's header rather than
    // read, the same shape as `check-nul-bytes.mjs` above and settled the
    // same way: the literal collector takes quoted paths without parsing, so
    // a mention forces a declaration, and declaring a rarely-touched file is
    // cheaper than rewording prose to dodge a scanner. `serve.ts` earns it on
    // the merits too — its `flags.dev || NODE_ENV === 'development'`
    // port-shift gate is the single fact that decides which fix those
    // workflow blocks need, so a change to that branch is exactly the change
    // the test's premise would need re-measuring against. The two sibling
    // scripts are cited for the contrast that keeps the fixes from being
    // copied between them.
    //
    // `packages/cli/src/commands/init.ts` is the fourth of that shape (#10322):
    // scaffold-next-steps-pm.test.ts's header quotes it in backticks while
    // explaining that `init.ts`'s own "Next steps" output already threads its
    // detected `chosenPm` the same way this package's scaffolder now does —
    // it is cited for the contrast, never read. The test execs
    // `create-objectstack`'s own CLI via `tsx`, not `init.ts`.
    globs: [
      'content/**',
      'scripts/sync-template-versions.mjs',
      // The stamper's own import closure, and a live input for the same reason
      // the stamper is: template-version-stamps.test.ts copies the script into
      // a fixture and both IMPORTS and SPAWNS it there, so the copy needs every
      // relative import the script makes. That fixture derives the closure
      // rather than naming files, so this path appears in NO quoted string the
      // flat literal collector can see — but a change to it really does break
      // that test (measured: drop the closure walk and the same 3 cases fail
      // with ERR_MODULE_NOT_FOUND), which is exactly the trigger radius this
      // declaration exists to keep honest.
      'scripts/invoked-as.mjs',
      // The git-environment strip, IMPORTED by src/template-consistency.test.ts.
      // That file's skills-catalog block asks git two questions whose answers ARE
      // its verdict — `ls-files '*SKILL.md'` and a `git grep` over the
      // customer-facing surfaces — and both run against the REAL checkout, so a
      // `GIT_DIR` or `GIT_INDEX_FILE` inherited from a hook would make them answer
      // for a DIFFERENT repository while `cwd` still reads as this one. The test
      // used to spell a hand-maintained ten-name allowlist inline; `gitFreeEnv()`
      // replaces it, which is the #16644 convergence onto one spelling.
      //
      // FORCED rather than chosen, and the same shape as the `.d.mts` pair above:
      // the import is a relative ES-module specifier vitest RESOLVES AND LOADS at
      // run time, so the module is a live input to this package's verdict, and an
      // undeclared escaping import is a red gate by design. Measured on the
      // conversion commit before this line existed — the gate printed
      // `scripts/git-env.mjs   (named in packages/create-objectstack/src/template-consistency.test.ts)`
      // and exited 1.
      'scripts/git-env.mjs',
      '.github/workflows/scaffold-e2e.yml',
      'packages/cli/src/commands/serve.ts',
      'scripts/publish-smoke.sh',
      'packages/cli/src/commands/init.ts',
      // The platform's Starter app: the one source of the Starter template
      // (#40334). The scaffold copies its `src/` over the blank shell and
      // reads its config's namespace and package id (src/starter-compose.ts),
      // so src/starter-compose.test.ts and every test that scaffolds the
      // Starter read it. A Starter-only diff changes what they write, and
      // without this declaration `create-objectstack#test` would hash the
      // same across it and replay a cached green (#7802's Layer B).
      'examples/app-starter/src/**',
      'examples/app-starter/objectstack.config.ts',
    ],
    heldBy: {
      // Read through `git grep -- content/docs` and `git ls-files`, so the
      // paths are process OUTPUT rather than literals: the pathspec itself is
      // the only quoted thing, and a directory in file position never reaches
      // the roster.
      'content/**': ['packages/create-objectstack/src/template-consistency.test.ts'],
      // The glob whose own rationale above already states the shape this
      // witness records: the fixture derives the stamper's import closure
      // instead of naming it, so this path "appears in NO quoted string the
      // flat literal collector can see" while a change to it really does break
      // that test (measured there).
      'scripts/invoked-as.mjs': ['packages/create-objectstack/src/template-version-stamps.test.ts'],
      // A walked root: the compose test resolves `examples/app-starter` once
      // and walks its `src/`, so the paths it reads are built from a variable
      // this scan cannot fold — the witness names it.
      'examples/app-starter/src/**': ['packages/create-objectstack/src/starter-compose.test.ts'],
      // Its config's namespace, read by `readTemplateNamespace` from a joined
      // directory, as the scaffold reads it.
      'examples/app-starter/objectstack.config.ts': ['packages/create-objectstack/src/scaffold-namespace-extends-template.test.ts'],
    },
  },
};

/**
 * The one input entry that keeps a declared radius from being hashed over
 * `node_modules/` (#16555).
 *
 * ## The defect, and why the glob table alone cannot state it
 *
 * A `$TURBO_ROOT$` glob is resolved against the FILESYSTEM, not against git's
 * tracked set, so `packages/**` descends into every installed dependency tree
 * under `packages/`. The globs above are declared against what the escaping
 * tests WALK, and every walk in this repo skips `node_modules` -- the
 * declaration was simply wider than the walk, in the one direction a glob
 * cannot narrow by itself.
 *
 * What that costs is not a wasted read, it is a task that can never replay from
 * cache. vitest rewrites `node_modules/.vite/vitest/<hash>/results.json` on
 * every run, so on a runner that ran any vitest earlier the hash has already
 * moved before the task is hashed. Measured on the card's tree: 9,404 input
 * keys for `@objectstack/spec#test:repo`, exactly ONE changed hash between two
 * consecutive dry-runs, and that file was it -- while the package-local
 * `@objectstack/spec#test` (`$TURBO_DEFAULT$`, git-scoped) read HIT across the
 * same experiment.
 *
 * ## Why this spelling and not a negated `$TURBO_ROOT$` input
 *
 * Measured on turbo 2.10.10 against `@objectstack/spec#test:repo`, three
 * probe files planted under three packages' dependency trees (a real tracked
 * `.json` under `packages/` staying an input throughout, as the firing
 * control):
 *
 *   baseline                                     7307 keys, 3 under node_modules
 *   a negation carrying the root token           7307 keys, 3   -- INERT
 *   the same, `*` instead of `**`                7307 keys, 3   -- INERT
 *   the same, rooted at the repo instead         7307 keys, 3   -- INERT
 *   THIS spelling (package-relative)             7304 keys, 0
 *
 * ⇒ turbo drops a negation that carries the root token instead of applying it,
 * silently. The negation mechanism itself is live -- a package-relative
 * `"!LICENSE"` on the same task removed exactly that one key (7307 -> 7306) --
 * so the three zeros above are a reading about the ROOT TOKEN, not about
 * negation. ⛔ Do not "tidy" this entry into the `$TURBO_ROOT$` form the globs
 * beside it use: it reads as consistent and enforces nothing.
 *
 * Package-relative is also why it needs no per-package depth: `**` spans zero
 * or more segments, so this one string covers the task's own tree and the
 * `../<pkg>/...` keys a root-scoped glob contributes alike.
 *
 * `check-cross-package-test-inputs.mjs` requires it on the turbo task of every
 * package that declares a glob able to reach a `node_modules` path, so the next
 * root-scoped declaration cannot re-commit this silently.
 */
export const NODE_MODULES_EXCLUSION = '!**/node_modules/**';

/**
 * The path segment `NODE_MODULES_EXCLUSION` excludes, as the gate's rule needs
 * it: a name to test a declared glob's reach against, not a path.
 */
export const NODE_MODULES_SEGMENT = 'node_modules';
