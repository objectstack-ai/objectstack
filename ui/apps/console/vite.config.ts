// `defineConfig` comes from `vitest/config`, not `vite` — this file carries a
// `test` block (consumed by `vitest.config.ts`, which merges this config), and
// `vite`'s own `UserConfigExport` has no `test` property. Importing it from
// `vite` left that whole block unchecked (objectui#3305).
import { defineConfig } from 'vitest/config';
import type { Plugin, Rollup } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
// Relative specifiers carry their real file extension, and `__dirname` is
// spelled `import.meta.dirname` throughout this file, so the config stays
// loadable by Vite's `configLoader: 'native'` — which imports this file with
// Node's own ESM loader. Node does no extension guessing and defines no
// `__dirname` in ESM, so the pre-Vite-8 spellings would fail outright the day
// `native` becomes the default loader (objectui#3384).
import { viteCryptoStub } from '../../scripts/vite-crypto-stub.ts';
import { viteMaplibreWorker } from '../../scripts/vite-maplibre-worker.ts';
import { vitePdfjsAssets } from '../../scripts/vite-pdfjs-assets.ts';
import { assertSingleZodInstance } from '../../scripts/vite-single-zod.ts';
import { viteIneffectiveDynamicImports } from '../../scripts/vite-ineffective-dynamic-imports.ts';
import {
  frameworkPackagesDir,
  objectuiPackagesDir,
  workspaceChunkTests,
  workspaceModuleMatcher,
} from '../../scripts/vite-objectstack-workspace.ts';
import { viteDeclaredLazyViews } from '../../scripts/vite-declared-lazy-views.ts';
import { viteTypesZodLazy } from '../../scripts/vite-types-zod-lazy.ts';
import { eagerPreload } from '../../scripts/vite-eager-preload.ts';
import { getServiceWorkerSource } from '../../packages/mobile/src/serviceWorkerSource.ts';
import { compression } from 'vite-plugin-compression2';
import { visualizer } from 'rollup-plugin-visualizer';

/**
 * Build-time guard: `@objectstack/lint` must stay OUT of the eager closure.
 *
 * `packages/app-shell/src/preview/capabilityLint.ts` reaches the linter through
 * a deliberate `await import('@objectstack/lint')` — it runs only when an
 * author publishes in the metadata designer. That laziness is worth ~89 KiB
 * gzipped on every console page load, and it is defeated silently: an
 * `advancedChunks` group whose `test` matches the linter overrides the
 * module's async-only reachability and folds it in beside the synchronously
 * reached `@objectstack/spec`, whose chunk the entry imports STATICALLY
 * (objectui#5266). Nothing about the source changes, no warning is emitted,
 * and the existing bundle budget cannot see it — that budget weighs the
 * `index-*.js` entry chunk alone, and these bytes land in a vendor chunk.
 *
 * So the invariant is asserted where it is decided, on the emitted graph, in
 * the spirit of `viteMaplibreWorker` above: a regression must fail the BUILD
 * rather than ship an extra half-megabyte only a profiler would find.
 *
 * The check is deliberately two-part. Asserting "no eager chunk holds the
 * linter" alone would also pass if the walk found nothing at all — a green
 * check with no subject. The counter-probe runs first and demands a KNOWN
 * eager `@objectstack/spec`, so the linter verdict is only ever read after the
 * closure walk has proven it can see the very chunk the linter used to hide in.
 *
 * That makes both module-id tests SUBJECTS of the check, not decoration, and
 * neither may be hardcoded here. A spec reached through a path with no
 * `@objectstack` segment — the monorepo's own `packages/spec/dist/…` — made a
 * private `/@objectstack[\\/+]spec/` match zero modules, so this counter-probe
 * correctly refused a verdict and took the build down with it (objectui#5388).
 * The spec test is therefore a PARAMETER, fed from the same
 * `workspaceChunkTests` producer the `vendor-objectstack` group reads: one
 * producer, both consumers, no second opinion about where the spec lives.
 *
 * `LINT` gets its own counter-probe for the same reason, because its failure
 * mode is the worse one. The spec test going blind fails LOUD (this build
 * stops). The lint test going blind fails SILENT: the assertion below is
 * negative, so zero matches reads exactly like a clean bundle and the guard is
 * green forever; if the linter's module ids ever change shape, this build says
 * so instead of quietly ceasing to guard anything.
 */
function assertLazyLinterStaysLazy(specTest: RegExp): Plugin {
  const LINT = WORKSPACE_CHUNK_TESTS.lint;

  return {
    name: 'assert-lazy-linter-stays-lazy',
    generateBundle(_options, bundle) {
      const chunks = new Map<string, Rollup.OutputChunk>();
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type === 'chunk') chunks.set(fileName, output);
      }

      // The eager closure: every chunk reachable from an entry chunk through
      // STATIC imports only. `dynamicImports` is deliberately not followed —
      // that edge is precisely the boundary the linter is meant to sit behind.
      const eager = new Set<string>();
      const queue = [...chunks.values()].filter((c) => c.isEntry).map((c) => c.fileName);
      while (queue.length > 0) {
        const fileName = queue.pop() as string;
        if (eager.has(fileName)) continue;
        eager.add(fileName);
        for (const imported of chunks.get(fileName)?.imports ?? []) {
          if (!eager.has(imported)) queue.push(imported);
        }
      }

      const chunksHolding = (test: RegExp): string[] =>
        [...chunks.values()]
          .filter((chunk) => Object.keys(chunk.modules).some((id) => test.test(id)))
          .map((chunk) => chunk.fileName);

      const eagerSpec = chunksHolding(specTest).filter((fileName) => eager.has(fileName));
      if (eagerSpec.length === 0) {
        this.error(
          `[assert-lazy-linter-stays-lazy] counter-probe failed: no eagerly loaded chunk ` +
            `contains an \`@objectstack/spec\` module. The spec is reached synchronously ` +
            `from the app entry, so it must be in the eager closure — its absence means ` +
            `this walk is reading the graph wrongly, not that the bundle improved. ` +
            `Fix the walk before trusting the linter assertion below. ` +
            `(spec test: ${specTest}; ` +
            `entry chunks: ${[...chunks.values()].filter((c) => c.isEntry).map((c) => c.fileName).join(', ') || 'NONE'}; ` +
            `eager chunks: ${eager.size}/${chunks.size})`,
        );
      }

      // The same refusal-to-guess, for the linter half — and it is needed MORE
      // here, not less. The assertion below is a NEGATIVE one, so a `LINT` that
      // has stopped matching the emitted ids is indistinguishable from a bundle
      // that keeps the linter properly lazy: the guard just goes green and stays
      // green. The linter is always in this bundle somewhere (app-shell's
      // `capabilityLint.ts` `await import`s it), so zero matches ANYWHERE —
      // eager or lazy — is a statement about this regex, never about the graph.
      const lintChunks = chunksHolding(LINT);
      if (lintChunks.length === 0) {
        this.error(
          `[assert-lazy-linter-stays-lazy] counter-probe failed: no chunk at all — eager or ` +
            `lazy — contains an \`@objectstack/lint\` module, so \`${LINT}\` matches nothing in ` +
            `this bundle and the assertion below can no longer fail. Two ways to get here. ` +
            `Either the lazy import in app-shell's \`capabilityLint.ts\` is gone, in which case ` +
            `retire this plugin deliberately rather than leaving a guard with no subject; or ` +
            `the linter's module ids changed shape (a path with no \`@objectstack\` segment). ` +
            `In that case give this test the new location, exactly as the spec test above is ` +
            `already parameterised (objectui#5388). (chunks: ${chunks.size})`,
        );
      }

      const eagerLint = lintChunks.filter((fileName) => eager.has(fileName));
      if (eagerLint.length > 0) {
        this.error(
          `[assert-lazy-linter-stays-lazy] \`@objectstack/lint\` is in the EAGER closure ` +
            `(${eagerLint.join(', ')}), so every console page load pays for it — ~89 KiB ` +
            `gzipped, measured in objectui#5266.\n\n` +
            `The linter is imported lazily on purpose (app-shell's capabilityLint.ts). It ` +
            `becomes eager when an \`advancedChunks\` group claims it, which overrides that ` +
            `laziness. Check \`VENDOR_OBJECTSTACK_TEST\`: under pnpm the module id is\n` +
            `  .../node_modules/.pnpm/@objectstack+lint@<v>/node_modules/@objectstack/lint/dist/index.js\n` +
            `— it matches BOTH of that regex's alternatives, so BOTH need the negative ` +
            `lookahead. Guarding one alternative alone leaves the other matching and looks ` +
            `like a fix while changing nothing.\n\n` +
            `Do NOT "fix" this by switching the import to \`@objectstack/lint/runtime\` — that ` +
            `subpath reaches 70 of the 72 modules the main entry does, is 93.6% of its size, ` +
            `and does not export \`validateCapabilityReferences\` at all (objectstack#9772).`,
        );
      }
    },
  };
}

/**
 * Emits the eager-closure size report the console performance budget weighs.
 *
 * The budget in `.github/workflows/performance-budget.yml` used to gzip one
 * file — the `index-*.js` entry chunk — and call the result "the console
 * performance budget". Measured on `77f846a8b` that chunk is 25.3 KB gzipped
 * against a 350 KB line, while the closure the browser must fetch and parse
 * before the app renders is 3,791 KB across 58 chunks. The gate therefore
 * passed on 0.67% of the payload it claimed to govern, and the 89 KiB
 * regression of objectui#5266 landed in `vendor-objectstack-*.js` where it was
 * structurally invisible (objectui#5324).
 *
 * What the page pays for is the EAGER CLOSURE: every chunk reachable from an
 * entry chunk through STATIC imports only. `dynamicImports` is deliberately not
 * followed — that edge is the lazy boundary, and following it would turn this
 * number into "the whole bundle", which no page load pays.
 *
 * This plugin only MEASURES. The ceiling and the verdict live in
 * `scripts/check-eager-closure-budget.mjs`, which the workflow runs against the
 * report written here. The split is deliberate: a size ceiling that fails
 * `vite build` would also fail every Vercel preview deploy and every local
 * build, which is how a budget gets switched off. The graph knowledge stays
 * here, where rolldown's own `chunk.imports` is authoritative; the policy stays
 * in a file with unit tests.
 *
 * The report is written INTO `dist` on purpose. A report that outlives its
 * build is worse than no report — `rm -rf dist` followed by a stale read is a
 * verdict about a bundle that no longer exists. Living in the output directory
 * makes the report and the bundle the same artifact. It carries only chunk file
 * names and byte counts, all of which are already observable in the deployed
 * bundle itself.
 *
 * Both counter-probes below refuse a verdict rather than report a number that
 * happens to be small, in the spirit of `assertLazyLinterStaysLazy` above:
 * an under-counting walk is the dangerous direction, because the budget's
 * failure mode is silent — a closure walk that finds nothing reads exactly like
 * a bundle that got smaller.
 */
function emitEagerClosureReport(reportFileName = 'eager-closure.json'): Plugin {
  // React is reached synchronously from the entry — nothing in the console
  // renders without it — and `advancedChunks` routes it to its own
  // `vendor-react` chunk, so it is a KNOWN member of the eager closure that is
  // NOT the entry chunk. If the walk cannot see it, the walk is wrong.
  const EAGER_COUNTER_PROBE = /[\\/]node_modules[\\/]react-dom[\\/]/;

  return {
    name: 'emit-eager-closure-report',
    writeBundle(options, bundle) {
      const outDir = options.dir ?? path.resolve(import.meta.dirname, 'dist');

      const chunks = new Map<string, Rollup.OutputChunk>();
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type === 'chunk') chunks.set(fileName, output);
      }

      const entries = [...chunks.values()].filter((c) => c.isEntry).map((c) => c.fileName);
      const eager = new Set<string>();
      const queue = [...entries];
      while (queue.length > 0) {
        const fileName = queue.pop() as string;
        if (eager.has(fileName)) continue;
        eager.add(fileName);
        for (const imported of chunks.get(fileName)?.imports ?? []) {
          if (!eager.has(imported)) queue.push(imported);
        }
      }

      // Counter-probe 1 — the walk must SEE something known to be eager.
      // Asserting only "the total is under the ceiling" would also pass on a
      // walk that returned the entry chunk alone, which is the very gauge this
      // report replaces.
      const probeChunks = [...chunks.values()]
        .filter((chunk) => Object.keys(chunk.modules).some((id) => EAGER_COUNTER_PROBE.test(id)))
        .map((chunk) => chunk.fileName);
      const eagerProbe = probeChunks.filter((fileName) => eager.has(fileName));
      if (eagerProbe.length === 0) {
        this.error(
          `[emit-eager-closure-report] counter-probe failed: no eagerly loaded chunk contains ` +
            `a \`react-dom\` module. React is reached synchronously from the app entry, so it ` +
            `must be in the eager closure — its absence means this walk is reading the graph ` +
            `wrongly, not that the bundle improved. Fix the walk before trusting the size ` +
            `below; a walk that finds too little produces a SMALL number, and a budget check ` +
            `reads a small number as good news. ` +
            `(probe: ${EAGER_COUNTER_PROBE}; chunks holding it: ${probeChunks.join(', ') || 'NONE'}; ` +
            `entry chunks: ${entries.join(', ') || 'NONE'}; eager: ${eager.size}/${chunks.size})`,
        );
      }

      // Counter-probe 2 — the other direction. If EVERY chunk is eager then
      // either this bundle has no lazy boundary at all or the walk is following
      // dynamic edges; in both cases the number is not "what a page load costs"
      // and must not be published under that name.
      if (eager.size === chunks.size) {
        this.error(
          `[emit-eager-closure-report] counter-probe failed: every one of the ${chunks.size} ` +
            `chunks is in the eager closure, so this walk is not distinguishing static from ` +
            `dynamic imports. Either \`imports\` has stopped excluding \`dynamicImports\`, or ` +
            `the console genuinely has no lazy boundary left — check which before reading the ` +
            `size as a page-load cost. (entry chunks: ${entries.join(', ') || 'NONE'})`,
        );
      }

      const files = [...eager].sort().map((fileName) => {
        const filePath = path.join(outDir, fileName);

        // A closure member with no file on disk is not a missing build output —
        // it is an UNRESOLVED BARE IMPORT that the walk above swept in. Rolldown
        // lists a chunk's EXTERNAL imports in `chunk.imports` beside the file
        // names of real chunks, and the walk follows that array without asking
        // whether the name is in `chunks`, so a specifier vite could not resolve
        // joins `eager` under its own name and is then read as a path. Left
        // unguarded that is a bare `ENOENT` from `node:fs`, several frames from
        // the cause and naming neither this plugin nor the import (objectui#5996).
        if (!fs.existsSync(filePath)) {
          const importers = [...chunks.values()]
            .filter((chunk) => (chunk.imports ?? []).includes(fileName))
            .map((chunk) => chunk.fileName);
          this.error(
            `[emit-eager-closure-report] eager-closure member \`${fileName}\` has no file in ` +
              `\`${outDir}\`, so its bytes cannot be weighed. It is almost certainly an ` +
              `UNRESOLVED BARE IMPORT, not a missing build output: rolldown lists a chunk's ` +
              `EXTERNAL imports in \`chunk.imports\` beside the file names of real chunks, and ` +
              `the walk above follows that array, so a specifier vite could not resolve enters ` +
              `the closure under its own name and is then read as a path. The name is the tell — ` +
              `a real chunk here is \`assets/<name>-<hash>.js\`, and this one is not a key of the ` +
              `output bundle map at all. (imported by: ${importers.join(', ') || 'NONE'}) ` +
              `Fix the import rather than skipping the member here: a bare specifier the browser ` +
              `cannot load is a broken bundle, not a measurement gap, and dropping it from the ` +
              `walk would make this report under-count — the one direction the counter-probes ` +
              `above exist to refuse. Read vite's own "could not be resolved" warnings earlier ` +
              `in this build.`,
          );
        }

        // The chunk's OWN name, as rolldown recorded it — the `advancedChunks`
        // group name for a grouped chunk, the entry's name for an entry. The
        // per-chunk ceilings in `scripts/check-eager-closure-budget.mjs` key on
        // this field (objectui#5490) instead of stripping the hash out of
        // `fileName` themselves: the group names are decided by `advancedChunks`
        // a few hundred lines below, and a budget that re-derives them from a
        // file name is a second opinion about the same fact — one that goes on
        // reading plausibly while it matches nothing.
        const name = chunks.get(fileName)?.name;
        if (typeof name !== 'string' || name === '') {
          this.error(
            `[emit-eager-closure-report] eager-closure member \`${fileName}\` carries no chunk ` +
              `\`name\` (${JSON.stringify(name)}), so a per-chunk ceiling has no way to find ` +
              `its subject. Refused rather than published: a budgeted chunk MISSING from this ` +
              `report is a budget with nothing to weigh, and a budget that weighs nothing ` +
              `passes — the silent direction every counter-probe in this plugin exists to ` +
              `refuse (objectui#5490).`,
          );
        }

        const raw = fs.readFileSync(filePath);
        // Level 6 — zlib's default, and the level `gzip -c` uses in the
        // workflow's entry-chunk check, so the two numbers in one PR comment
        // are measured the same way.
        return { fileName, name, bytes: raw.length, gzipBytes: zlib.gzipSync(raw).length };
      });

      const report = {
        // Bumped when the shape below changes; the checker refuses a report it
        // does not understand rather than reading absent fields as zero. v2
        // added `files[].name` for the per-chunk ceilings (objectui#5490) — a
        // v1 report reaching the v2 checker is therefore a REFUSAL, not a run
        // in which every budgeted chunk happens to be missing.
        reportVersion: 2,
        entryChunks: entries.sort(),
        eagerChunkCount: files.length,
        totalChunkCount: chunks.size,
        eagerGzipBytes: files.reduce((n, f) => n + f.gzipBytes, 0),
        eagerRawBytes: files.reduce((n, f) => n + f.bytes, 0),
        files,
      };

      fs.writeFileSync(path.join(outDir, reportFileName), `${JSON.stringify(report, null, 2)}\n`);
      const kb = (report.eagerGzipBytes / 1024).toFixed(1);
      this.info(
        `eager closure: ${report.eagerChunkCount}/${report.totalChunkCount} chunks, ` +
          `${report.eagerGzipBytes} bytes gzipped (${kb} KB) → ${reportFileName}`,
      );
    },
  };
}

/**
 * Emits `dist/chunk-membership.json` — which CHUNK each workspace package's
 * modules were written to, counted over EVERY chunk in the bundle.
 *
 * ## Why this exists (objectui#9345)
 *
 * `advancedChunks.groups` declares membership by regex, and a group can end up
 * holding modules no regex of its own matches: rolldown's
 * `includeDependenciesRecursively` lets a higher-priority group take a
 * lower-priority group's declared members along an import edge. When that
 * happened to `packages/core` the per-chunk ceilings above it went GREEN — the
 * bytes had moved to a chunk with no ceiling, while the browser went on
 * downloading every one of them. A budget that weighs named chunks is bypassed
 * by moving bytes between chunks, and nothing in this repository could see it.
 *
 * So the verdict this feeds (`evaluatePerChunkMembership` in
 * `scripts/check-eager-closure-budget.mjs`) asks a question no byte count can:
 * did each budgeted group's declared packages actually land where the config
 * says? ⛔ It is an EXACT claim, not a ratchet — a single stray module is a
 * finding, named.
 *
 * ## Why a separate file rather than a field of `eager-closure.json`
 *
 * That report's `reportVersion` is a contract with a SECOND reader —
 * `scripts/check-eager-locale-catalogues.mjs` pins the version it accepts, and
 * its own tests pin that a later version is REFUSED. Growing a new required
 * field there means bumping that version and revising a deliberate refusal in
 * a gate this card does not touch. A separate artifact with its own version
 * costs one file and bends no existing contract.
 *
 * ## What it counts, said in words
 *
 * The population is every module in every emitted chunk whose id lies under
 * objectui's own `packages/<name>/` — workspace source, not `node_modules`, not
 * the objectstack framework's `packages/` beside it in the monorepo, and not
 * limited to the eager closure: a budgeted package's module hiding in a LAZY
 * chunk is exactly as much a membership breach as one hiding in an eager
 * neighbour, and the eager-closure walk cannot see it.
 *
 * ## Why it counts DIRECTORIES as well as packages (objectui#10065)
 *
 * A package is not always one chunk's by design. `packages/types` is split on
 * purpose: its `src/zod/**` validators go to the lazy `types-zod` group and the
 * rest stays in `framework`. A per-package count can say "types landed in
 * `framework` and `types-zod`", and it cannot say WHICH modules — so the
 * failure that split was measured to produce (three shared `src/` neighbours
 * absorbed into `types-zod` along an import, every byte of it eager again)
 * reads exactly like the healthy split. `directories` keys the same counts by
 * each module's package-relative directory, which is the granularity a
 * declared carve-out is written at, so the checker can hold the split to the
 * module rather than to the package. ⛔ It records what landed, and nothing
 * about what was DECLARED — this plugin reads no declaration, so the artifact
 * cannot agree with a wrong one.
 *
 * ⚠️ This plugin only MEASURES — same split as `emitEagerClosureReport` above,
 * and for the same reason: a membership verdict that failed `vite build` would
 * fail every preview deploy too, which is how a gate gets switched off.
 */
function emitChunkMembershipReport(reportFileName = 'chunk-membership.json'): Plugin {
  // The module ids rolldown records are realpaths, so a workspace module reads
  // as `<repo>/packages/<name>/src/...` no matter which symlink resolved it —
  // the same assumption the `advancedChunks` group tests above are written on.
  // Anchored on objectui's OWN `packages/` directory: inside the objectstack
  // monorepo the framework's packages resolve to a second `packages/`
  // directory whose names overlap objectui's (`core`, `types`, ...), and an
  // unanchored segment attributed `@objectstack/core` to objectui's
  // `packages/core`. `workspaceModuleMatcher` says why in full.
  // The second capture is the rest of the id — the package-relative path the
  // `directories` table is keyed by (its directory, `/`-separated, any query
  // suffix dropped: `?inline` and friends are the same file).
  const WORKSPACE_MODULE = workspaceModuleMatcher(objectuiPackagesDir(import.meta.dirname));
  const directoryOf = (rest: string) => {
    const file = rest.split('?')[0].replace(/\\/g, '/');
    const slash = file.lastIndexOf('/');
    return slash === -1 ? '.' : file.slice(0, slash);
  };

  return {
    name: 'emit-chunk-membership-report',
    writeBundle(options, bundle) {
      const outDir = options.dir ?? path.resolve(import.meta.dirname, 'dist');

      /** package name -> chunk name -> how many of its modules landed there. */
      const packages: Record<string, Record<string, number>> = {};
      /** package name -> package-relative directory -> chunk name -> count. */
      const directories: Record<string, Record<string, Record<string, number>>> = {};
      let totalChunkCount = 0;
      let unnamedChunks = 0;

      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;
        totalChunkCount += 1;
        const chunkName = output.name;
        if (typeof chunkName !== 'string' || chunkName === '') {
          unnamedChunks += 1;
          continue;
        }
        for (const id of Object.keys(output.modules)) {
          const match = WORKSPACE_MODULE.exec(id);
          if (!match) continue;
          const pkg = match[1];
          (packages[pkg] ??= {})[chunkName] = (packages[pkg][chunkName] ?? 0) + 1;
          const byChunk = ((directories[pkg] ??= {})[directoryOf(match[2])] ??= {});
          byChunk[chunkName] = (byChunk[chunkName] ?? 0) + 1;
        }
      }

      // Counter-probe 1 — an unnamed chunk is a HOLE in this report, not a
      // cosmetic gap: a budgeted package's module sitting in one would be
      // counted nowhere, and "nowhere" reads to the checker exactly like "not
      // in a chunk it should not be in". Refused rather than published, in the
      // same direction as every probe in `emitEagerClosureReport` above.
      if (unnamedChunks > 0) {
        this.error(
          `[emit-chunk-membership-report] ${unnamedChunks} emitted chunk(s) carry no \`name\`, so ` +
            `any workspace module inside them would be attributed to NOTHING. A membership check ` +
            `reads an absent attribution as "no stray module", which is the silent direction: it ` +
            `would pass by measuring less, not by finding less. Fix the chunk naming before ` +
            `publishing this report.`,
        );
      }

      // Counter-probe 2 — the other direction, and the one that matters most
      // for a check whose green state is "nothing was found somewhere it should
      // not be". A report naming no workspace package at all makes every
      // membership claim vacuously true.
      const packageCount = Object.keys(packages).length;
      if (packageCount === 0) {
        this.error(
          `[emit-chunk-membership-report] not one emitted module id matched ` +
            `\`${WORKSPACE_MODULE}\`, so this report attributes NOTHING and every membership ` +
            `assertion built on it would agree with everything. Either the bundle contains no ` +
            `workspace source — which the console cannot be built without — or module ids have ` +
            `stopped being realpaths under \`packages/\` and this matcher needs rewriting.`,
        );
      }

      const report = {
        // Independent of `eager-closure.json`'s version on purpose; see the
        // docblock above. Bump when the shape below changes, so a stale report
        // is REFUSED rather than read for fields it does not carry. v2 added
        // `directories` (objectui#10065's split, see the docblock).
        membershipReportVersion: 2,
        totalChunkCount,
        packages,
        directories,
      };

      fs.writeFileSync(path.join(outDir, reportFileName), `${JSON.stringify(report, null, 2)}\n`);
      this.info(
        `chunk membership: ${packageCount} workspace packages attributed across the bundle ` +
          `→ ${reportFileName}`,
      );
    },
  };
}

/**
 * Dev-only Vite plugin: serves runtime branding assets at /runtime/assets/*.
 *
 * When the console dev server runs standalone (port 5180), the backend does
 * not proxy /runtime requests.  This plugin looks for assets in the host
 * project's `runtime/assets/` directory (four levels up from apps/console)
 * so URLs like /runtime/assets/logo.png resolve.
 *
 * Non-blocking — silently skips when the directory doesn't exist.
 */
function serveRuntimeAssets(): Plugin {
  const ASSETS_DIR = path.resolve(import.meta.dirname, '../../../../runtime/assets');
  const MIME: Record<string, string> = {
    '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.webp': 'image/webp',
  };

  return {
    name: 'serve-runtime-assets',
    apply: 'serve', // dev-only — prod builds include assets in the bundle
    configureServer(server) {
      if (!fs.existsSync(ASSETS_DIR)) return;
      server.middlewares.use('/runtime/assets', (req, res, next) => {
        const filename = (req.url || '').replace(/^\/+/, '').replace(/[?#].*$/, '');
        if (!filename) { next(); return; }
        const filePath = path.join(ASSETS_DIR, filename);
        if (!filePath.startsWith(ASSETS_DIR)) { next(); return; } // path traversal guard
        try {
          const content = fs.readFileSync(filePath);
          res.setHeader('Content-Type', MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream');
          res.statusCode = 200;
          res.end(content);
        } catch {
          next();
        }
      });
    },
  };
}

// Base path for SPA deployment.
//
// Default: './' (relative) — makes the build path-agnostic, so the same
// dist/ works under any mount point (/_console/, /console/, /foo/bar/).
// This is required for the package to be embeddable in arbitrary
// ObjectStack servers.
//
// Demo / standalone deployments can pin an absolute base via
// VITE_BASE_PATH (e.g. '/console/') so static asset caching keys are
// stable across HTML revisions.
const basePath = process.env.VITE_BASE_PATH || './';

// One reading of the eager closure, shared by `build.modulePreload` and its guard.
const consolePreload = eagerPreload();

// The console's build identity (objectui#12970): `VITE_APP_VERSION` from the
// build's environment when it is set (a CI or Docker build passes the objectui
// commit), else the short sha of `HEAD` read from git right here, so a local
// build names its commit too. Baked as `import.meta.env.VITE_APP_VERSION` — the
// one spelling `@object-ui/app-shell`'s `buildIdentity.ts` reads for both the
// help menu's About dialog and Sentry's release fallback. With neither (a build
// context without `.git`), nothing is baked and the dialog says the build is
// unknown. `rev-parse` answers in a shallow clone and on a detached HEAD alike.
function readGitShortSha(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: import.meta.dirname,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}
const consoleBuild = process.env.VITE_APP_VERSION?.trim() || readGitShortSha();

// On Vercel/CI we skip the compression and visualizer plugins because the
// Vercel CDN handles gzip/brotli automatically and bundle analysis is not
// needed during CI builds.  This reduces peak memory by ~1.5 GB.
//
// Workspace src/ aliases are kept in ALL environments (dev + CI) so that
// plugin side-effect imports (ComponentRegistry.register) resolve correctly.
// Without them, Vite would import pre-built dist/ bundles where the
// singleton ComponentRegistry can get duplicated across chunks, causing
// "Unknown component type" errors at runtime.
const isCI = !!(process.env.VERCEL || process.env.CI);

// Workspace src/ aliases — gives instant HMR in dev and ensures correct
// side-effect resolution (plugin registrations) in production builds.
const workspaceAliases: Record<string, string> = {
  '@object-ui/components': path.resolve(import.meta.dirname, '../../packages/components/src'),
  '@object-ui/core': path.resolve(import.meta.dirname, '../../packages/core/src'),
  '@object-ui/react-runtime': path.resolve(import.meta.dirname, '../../packages/react-runtime/src'),
  '@objectstack/sdui-parser': path.resolve(import.meta.dirname, '../../../packages/sdui-parser/src'),
  '@object-ui/fields': path.resolve(import.meta.dirname, '../../packages/fields/src'),
  '@object-ui/layout': path.resolve(import.meta.dirname, '../../packages/layout/src'),
  '@object-ui/plugin-dashboard': path.resolve(import.meta.dirname, '../../packages/plugin-dashboard/src'),
  '@object-ui/plugin-report': path.resolve(import.meta.dirname, '../../packages/plugin-report/src'),
  '@object-ui/plugin-form/core': path.resolve(import.meta.dirname, '../../packages/plugin-form/src/core.ts'),
  '@object-ui/plugin-form': path.resolve(import.meta.dirname, '../../packages/plugin-form/src'),
  '@object-ui/plugin-grid/core': path.resolve(import.meta.dirname, '../../packages/plugin-grid/src/core.ts'),
  '@object-ui/plugin-grid': path.resolve(import.meta.dirname, '../../packages/plugin-grid/src'),
  '@object-ui/react': path.resolve(import.meta.dirname, '../../packages/react/src'),
  // The `/zod` subpath must be aliased BEFORE the bare package: a vite string
  // alias matches by PREFIX, so `@object-ui/types/zod` would otherwise resolve to
  // the `src/zod` DIRECTORY, which has no `index.ts` (the barrel is
  // `index.zod.ts`) — UNLOADABLE_DEPENDENCY at build time. Mirrors the pairing
  // in the root `vitest.config.mts`.
  '@object-ui/types/zod': path.resolve(import.meta.dirname, '../../packages/types/src/zod/index.zod.ts'),
  '@object-ui/types': path.resolve(import.meta.dirname, '../../packages/types/src'),
  '@object-ui/data-objectstack': path.resolve(import.meta.dirname, '../../packages/data-objectstack/src'),
  '@object-ui/auth': path.resolve(import.meta.dirname, '../../packages/auth/src'),
  '@object-ui/permissions': path.resolve(import.meta.dirname, '../../packages/permissions/src'),
  '@object-ui/collaboration': path.resolve(import.meta.dirname, '../../packages/collaboration/src'),
  '@object-ui/i18n': path.resolve(import.meta.dirname, '../../packages/i18n/src'),
  '@object-ui/mobile': path.resolve(import.meta.dirname, '../../packages/mobile/src'),
  '@object-ui/app-shell': path.resolve(import.meta.dirname, '../../packages/app-shell/src'),

  // Plugin Aliases
  '@object-ui/plugin-calendar': path.resolve(import.meta.dirname, '../../packages/plugin-calendar/src'),
  '@object-ui/plugin-charts': path.resolve(import.meta.dirname, '../../packages/plugin-charts/src'),
  // `/core` before the bare package, for the prefix-match reason given on
  // `@object-ui/types/zod` above (objectui#13410).
  '@object-ui/plugin-chatbot/core': path.resolve(import.meta.dirname, '../../packages/plugin-chatbot/src/core.ts'),
  '@object-ui/plugin-chatbot': path.resolve(import.meta.dirname, '../../packages/plugin-chatbot/src'),
  '@object-ui/plugin-detail/core': path.resolve(import.meta.dirname, '../../packages/plugin-detail/src/core.ts'),
  '@object-ui/plugin-detail': path.resolve(import.meta.dirname, '../../packages/plugin-detail/src'),
  '@object-ui/plugin-editor': path.resolve(import.meta.dirname, '../../packages/plugin-editor/src'),
  '@object-ui/plugin-gantt': path.resolve(import.meta.dirname, '../../packages/plugin-gantt/src'),
  '@object-ui/plugin-kanban': path.resolve(import.meta.dirname, '../../packages/plugin-kanban/src'),
  '@object-ui/plugin-list': path.resolve(import.meta.dirname, '../../packages/plugin-list/src'),
  '@object-ui/plugin-map': path.resolve(import.meta.dirname, '../../packages/plugin-map/src'),
  '@object-ui/plugin-markdown': path.resolve(import.meta.dirname, '../../packages/plugin-markdown/src'),
  '@object-ui/plugin-timeline': path.resolve(import.meta.dirname, '../../packages/plugin-timeline/src'),
  '@object-ui/plugin-timesheet': path.resolve(import.meta.dirname, '../../packages/plugin-timesheet/src'),
  '@object-ui/plugin-tree': path.resolve(import.meta.dirname, '../../packages/plugin-tree/src'),
  '@object-ui/plugin-view/core': path.resolve(import.meta.dirname, '../../packages/plugin-view/src/core.ts'),
  '@object-ui/plugin-view': path.resolve(import.meta.dirname, '../../packages/plugin-view/src'),
  '@object-ui/plugin-designer': path.resolve(import.meta.dirname, '../../packages/plugin-designer/src'),
};

// Deps pre-bundled for the dev server. Build-time pre-bundling was removed in
// Vite 5.1, so this list is read by `pnpm dev` only, never by `vite build` —
// which is why no build or E2E job can see a bad entry here.
//
// Vite resolves every entry from THIS directory (the dev root), under the dev
// conditions, before the server listens (objectui#10865). An entry naming a
// subpath the installed package does not export aborts the start: a bare
// `react-map-gl` did, since react-map-gl 8 exports no `.`. An entry naming a
// package this app does not depend on is skipped with a warning and pre-bundles
// nothing: `maplibre-gl` was one, and needs no entry of its own, because the
// `react-map-gl/maplibre` pre-bundle already carries it. The console-config
// case in `scripts/__tests__/console-optimize-deps.test.ts` resolves every
// entry the way the dev server does.
const OPTIMIZE_DEPS_INCLUDE = [
  '@objectstack/spec',
  // The zod-free entry most first-load spec readers import (#40029).
  '@objectstack/spec/browser-safe',
  '@objectstack/spec/data',
  '@objectstack/spec/system',
  '@objectstack/spec/ui',
  'react-map-gl/maplibre'
];

// Baseline `vendor-objectstack` grouping: the installed spec/client, reached
// either through `node_modules/@objectstack/` or through pnpm's flattened
// `@objectstack+<pkg>` store path.
//
// `@objectstack/lint` is excluded. It is reached from exactly one place —
// `packages/app-shell/src/preview/capabilityLint.ts`, through a deliberate
// `await import('@objectstack/lint')` that runs only when an author publishes
// in the metadata designer. Without the exclusion this group overrides that
// async-only reachability and folds the linter in beside `@objectstack/spec`
// and `@objectstack/client`, which the app entry reaches synchronously — so
// the group's chunk is a STATIC import of the entry and every console page
// load downloads and parses the whole linter (objectui#5266).
//
// BOTH alternatives need the guard, and that is not redundancy: under pnpm a
// dependency resolves through the store, so the module's id is
//   .../node_modules/.pnpm/@objectstack+lint@<v>/node_modules/@objectstack/lint/dist/index.js
// — one path containing BOTH `/@objectstack+` and `/node_modules/@objectstack/`.
// Guarding either alternative alone leaves the other one matching, and the
// linter stays in the eager chunk with no visible symptom.
//
// The lookaheads are deliberately tight: `lint[\\/]` and `lint@` match the
// `lint` package only, so a future `@objectstack/lint-*` sibling still groups
// here rather than silently scattering into its importers' chunks.
//
// objectstack ruling D1: inside the objectstack monorepo (objectui as `ui/`)
// the framework packages are workspace links, so Vite sees their REAL paths
// (`<monorepo root>/packages/<name>/dist/...`), never a node_modules spelling.
// The monorepo's own `packages/` directory therefore joins this test, the
// spec counter-probe and the lazy-linter guard below as one more alternative;
// standalone that directory does not exist and the alternative matches
// nothing. The three tests are built in `scripts/vite-objectstack-workspace.ts`
// so a unit test can read them -- its header carries the measurement.
const WORKSPACE_CHUNK_TESTS = workspaceChunkTests(frameworkPackagesDir(import.meta.dirname));
const VENDOR_OBJECTSTACK_TEST = WORKSPACE_CHUNK_TESTS.vendor;

/** A package's lazily loaded spec schema module, `packages/<pkg>/src/spec*Schemas.ts` (objectstack#40029). */
const SPEC_SCHEMAS_MODULE_RE = /[\\/]packages[\\/]([a-z-]+)[\\/]src[\\/](spec[A-Za-z]*Schemas)\.ts$/;

// "This module id IS `@objectstack/spec`" — the subject of the counter-probe in
// `assertLazyLinterStaysLazy` above, kept separate from the group test on
// purpose. `VENDOR_OBJECTSTACK_TEST` is the whole vendor scope minus the linter,
// so an eager `@objectstack/client` would satisfy it without proving the walk
// can see the SPEC chunk the counter-probe exists to find — reusing it there
// would keep the build green by lowering the bar, which is the one outcome
// objectui#5388 must not produce. Both spellings are covered: a plain install
// (`/node_modules/@objectstack/spec/…`) and pnpm's store (`/@objectstack+spec@…`),
// plus the monorepo's workspace path (see `WORKSPACE_CHUNK_TESTS` above).
const SPEC_MODULE_TEST = WORKSPACE_CHUNK_TESTS.spec;

// A lucide icon module, captured by its file name (`circle-arrow-up`). Read by
// the `vendor-icons-shell` group below.
const LUCIDE_ICON_MODULE = /[\\/]node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]([a-z0-9-]+)\.mjs$/;

// Icons that rolldown tags `$initial` and the bundle still loads lazily, so
// `vendor-icons-shell` must not claim them. Why, and how the list was taken:
// the note on that group (objectui#12187).
const LAZY_ONLY_INITIAL_ICONS: ReadonlySet<string> = new Set([
  'circle-arrow-up',
  'folder-tree',
  'webhook',
]);

/**
 * Emits the Console's Service Worker, `service-worker.js`, at the root of the
 * build beside `index.html` (objectstack#29155). Served from the base path, it
 * is scoped to the Console (`/_console/`), never the site root.
 *
 * It is `@object-ui/mobile`'s `'app-shell'` worker: API requests network-only,
 * the HTML entry network-first, hashed assets cache-first, push and
 * notification-click handlers. Its cache is named after this build, so the
 * next deploy's worker deletes this one's cache when it activates.
 *
 * Precache: the entry chunk, its static-import closure and their CSS (Vite's
 * emitted entry assets). Lazy chunks are cached on fetch, and the page posts
 * the files it loaded before the worker controlled it.
 *
 * Build identity: the console build name (`VITE_APP_VERSION` or the git sha)
 * plus a digest of every emitted file name and the HTML entry. Hashed names
 * change with their bytes, so any changed chunk gives a new worker.
 */
function emitServiceWorker(buildName: string): Plugin {
  return {
    name: 'emit-console-service-worker',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const fileNames = Object.keys(bundle).sort();
      const digest = createHash('sha256');
      for (const fileName of fileNames) {
        digest.update(fileName).update('\0');
        const output = bundle[fileName];
        if (output.type === 'asset' && fileName.endsWith('.html')) digest.update(output.source);
      }
      const build = `${buildName || 'local'}-${digest.digest('hex').slice(0, 12)}`;

      const chunks = new Map<string, Rollup.OutputChunk>();
      for (const output of Object.values(bundle)) {
        if (output.type === 'chunk') chunks.set(output.fileName, output);
      }
      const precache = new Set<string>();
      const queue = [...chunks.values()].filter((c) => c.isEntry).map((c) => c.fileName);
      if (queue.length === 0) this.error('[emit-console-service-worker] the bundle has no entry chunk to precache.');
      while (queue.length > 0) {
        const chunk = chunks.get(queue.pop() as string);
        // `imports` also lists unresolved bare specifiers; only real chunks count.
        if (!chunk || precache.has(chunk.fileName)) continue;
        precache.add(chunk.fileName);
        for (const css of chunk.viteMetadata?.importedCss ?? []) precache.add(css);
        queue.push(...chunk.imports);
      }

      this.emitFile({
        type: 'asset',
        fileName: 'service-worker.js',
        source: getServiceWorkerSource({
          strategy: 'app-shell',
          build,
          cacheName: 'objectui-console',
          precache: [...precache].sort().map((fileName) => `./${fileName}`),
          apiPrefix: '/api/',
          notifications: true,
        }),
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  base: basePath,
  define: {
    'process.env': {},
    'process.platform': '"browser"',
    'process.version': '"0.0.0"',
    ...(consoleBuild ? { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(consoleBuild) } : {}),
  },

  plugins: [
    viteCryptoStub(),
    react(),
    // Fails the build when a chunk a page load needs is found only after the
    // chunk that imports it has arrived: an eager file without a
    // modulepreload tag in `index.html`, or a dynamic import whose static
    // closure is not preloaded beside it (objectstack#35455).
    consolePreload.plugin,
    // Fails the build if the lazily-imported linter is folded back into an
    // eagerly-loaded chunk. Runs on CI/Vercel too — it costs microseconds and
    // the regression it catches is invisible in every other signal.
    assertLazyLinterStaysLazy(SPEC_MODULE_TEST),
    // In EVERY build: fail when the emitted chunks carry more than one zod
    // instance, or none at all (the counter-probe), objectui#11327. Measures the
    // outcome rather than trusting a mechanism, because the first mechanism
    // tried for this (`resolve.dedupe`, see below) was a silent no-op.
    assertSingleZodInstance(),
    // The same refusal one directory over: fails the build if the
    // `@object-ui/types/zod` validators rejoin the eager closure, AND if they
    // stop being reachable from `@object-ui/plugin-map` at all (objectui#10065).
    // The second half is the one no byte ceiling can supply — validators DELETED
    // from the graph and validators DEFERRED behind the map view's lazy boundary
    // produce the same smaller, greener number, and only one of them still
    // renders an object map.
    viteTypesZodLazy(),
    // Writes `dist/eager-closure.json` — the size of everything a page load
    // pays for before the app renders. `.github/workflows/performance-budget.yml`
    // weighs THAT against the budget; weighing the entry chunk alone measured
    // 0.67% of it (objectui#5324). Measurement only: the verdict is the
    // workflow's, so a size regression never blocks a preview deploy.
    emitEagerClosureReport(),
    // Writes `dist/chunk-membership.json` — which chunk each workspace
    // package's modules were written to. The per-chunk ceilings weigh BYTES,
    // and bytes can be moved off a budgeted line without shrinking by one
    // (objectui#9345); this is the artifact that lets the same gate assert
    // WHERE a budgeted group's declared packages landed. Measurement only,
    // same as above.
    emitChunkMembershipReport(),
    // Rolldown's `INEFFECTIVE_DYNAMIC_IMPORT` warnings, pinned to a ledger
    // instead of scrolling past 43 at a time (objectui#5325). The pinned ones
    // are replaced by one summary line; an UNPINNED one keeps rolldown's own
    // warning text AND fails the build, and so does a pinned one that stops
    // firing — the counter-probe, because a build that dies before chunk
    // assignment reports zero of these and that reads exactly like "fixed".
    viteIneffectiveDynamicImports(),
    // Keeps `AppContent`'s `lazy()` view declarations and the eager closure in
    // agreement (objectui#6535). Two halves, one parsed list: it declares the
    // pure route-view modules `moduleSideEffects: false` — without which the
    // `@object-ui/app-shell` barrel's named re-exports hold five of them in the
    // eager closure, since that package publishes no `sideEffects` field — and
    // it then FAILS the build if a declared-lazy view is eager anyway and not
    // pinned, or if a pinned one has quietly become lazy. Runs before
    // `emitEagerClosureReport` reads the same graph.
    viteDeclaredLazyViews(),
    // maplibre-gl loads its worker as a sibling of its own chunk URL — an
    // edge no bundler can see — so the worker (and the shared module it
    // imports) must be copied into assets/ or every map page 404s
    // (objectui#3297). Asserts on drift; never silently skips.
    viteMaplibreWorker(),
    // pdf.js fetches character maps, stand-in fonts and image decoders by URL
    // while a PDF is open; without them some PDFs open blank (objectstack#46128).
    vitePdfjsAssets(path.resolve(import.meta.dirname, '../../packages/fields/package.json')),
    // The Console's Service Worker (objectstack#29155), named after this build.
    emitServiceWorker(consoleBuild),
    // Dev-only plugin: serve runtime assets (product logo/favicon) from the
    // host project's runtime/assets directory so branding URLs configured
    // via OS_LOGO_URL / OS_FAVICON_URL resolve without a fragile symlink.
    serveRuntimeAssets(),
    // Gzip/Brotli compression & bundle visualizer are skipped on Vercel/CI to
    // reduce memory usage — Vercel's CDN compresses assets automatically.
    ...(!isCI ? [
      // `algorithms` (plural, an array) is the key vite-plugin-compression2
      // declares. The singular `algorithm` used here before was never read: it
      // fell through to the plugin's default, which is BOTH
      // `['gzip', 'brotliCompress']` — so each of these two instances was
      // compressing every asset twice, and the `.gz`/`.br` pair that made the
      // build look correct came from the default, not from these options
      // (objectui#3305).
      compression({
        algorithms: ['gzip'],
        exclude: [/\.(br)$/, /\.(gz)$/],
        threshold: 1024,
      }),
      compression({
        algorithms: ['brotliCompress'],
        exclude: [/\.(br)$/, /\.(gz)$/],
        threshold: 1024,
      }),
      visualizer({
        filename: 'dist/stats.html',
        gzipSize: true,
        brotliSize: true,
        open: false,
      }),
    ] : []),
  ],
  resolve: {
    extensions: ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'],
    alias: workspaceAliases,
    // Force a SINGLE copy of these libraries. The monorepo resolves slightly
    // different React patch versions (19.2.6 vs 19.2.7) across packages, which
    // duplicates `react`/`react-dom` and, downstream, `sonner` — so
    // plugin-form's `toast()` and the console's `<Toaster>` ended up bound to
    // different sonner instances and toasts never rendered (the "click does
    // nothing — no feedback" bug). Deduping keeps one instance so context,
    // hooks, and the sonner observer all line up.
    //
    // ⛔ `zod` is deliberately NOT listed. Dedupe resolves a listed package from
    // the Vite root, and this root (`apps/console`) declares no `zod`: the
    // lookup finds nothing and Vite falls back to each importer's own copy
    // without a warning. Measured on objectui#11327 — adding `zod` here emitted
    // the same two zod copies, byte-identical. The one-zod rule is checked by
    // `assertSingleZodInstance` in the plugin list above.
    dedupe: ['react', 'react-dom', 'sonner'],
  },
  optimizeDeps: {
    include: OPTIMIZE_DEPS_INCLUDE
  },
  build: {
    target: 'esnext',
    sourcemap: false,
    cssCodeSplit: true,
    // Every chunk a load needs is requested in ONE wave (objectstack#35455):
    // `index.html` preloads the entry's whole static closure, and an
    // `import()` preloads the imported chunk's static closure beside it.
    // Moves no byte — the HTML host's deps are the eager closure, which the
    // `$initial`-tagged groups keep free of lazy-only modules, and an
    // `import()`'s deps are files its chunk imports anyway, minus the eager
    // ones; only WHEN they are requested changes. `polyfill: false`: without
    // native modulepreload a browser just loads them later.
    // `consolePreload.plugin` above enforces it.
    modulePreload: { polyfill: false, resolveDependencies: consolePreload.resolveDependencies },
    commonjsOptions: {
      include: [/node_modules/, /packages/],
      transformMixedEsModules: true
    },
    rollupOptions: {
      output: {
        // Use rolldown's `advancedChunks.groups` instead of legacy
        // `manualChunks`. Rolldown's manualChunks function is unreliable for
        // shared modules — it often merges them into the first importer's
        // chunk regardless of the function's return value. The `groups` API
        // explicitly partitions modules with priority/test/name semantics.
        advancedChunks: {
          groups: [
            //
            // ## `use-sync-external-store` is React glue, so `vendor-react` names it (objectui#11798)
            //
            // Recharts reaches the page only through `import()` (the lazy
            // `chart` / `object-chart` registrations in `register-plugins.ts`,
            // and the lazy `ChartRenderer` in app-shell's dataset preview), so
            // `vendor-charts` is meant to load with the first chart. It loaded
            // with EVERY page instead. A group captures its `test` matches AND,
            // by rolldown's default `includeDependenciesRecursively: true`,
            // everything they import, and recharts imports
            // `use-sync-external-store/shim` through `react-redux`. Unnamed by
            // any group, that shim went to `vendor-charts`, which won the
            // priority-90 tie for it against `vendor-i18n` (listed below it).
            // `react-i18next`'s `useTranslation` imports the same shim
            // statically, so the eager `vendor-i18n` chunk imported
            // `vendor-charts`, and the whole chart engine (recharts and d3) rode
            // into the eager closure on a few hundred bytes of React glue. No
            // chart module was statically reachable from the entry: the chunk
            // rule alone made them eager, the objectui#5266 mechanism one group
            // over.
            //
            // The repair names the shim's owner. This group outranks every
            // other, so it claims `use-sync-external-store` first, and rolldown
            // removes a module a higher-priority group claimed from the groups
            // below it. `vendor-charts` keeps its default recursive capture and
            // its own members; it just no longer holds a module an eager chunk
            // needs. Whether a `vendor-charts` file is in the closure is what
            // `apps/console/dist/eager-closure.json` answers after a build, and
            // `pnpm check:eager-closure` weighs it.
            //
            // ⛔ Not `includeDependenciesRecursively: false` on `vendor-charts`,
            // the other way to stop that capture. Measured on the console build
            // of `8cc10b9` (a historical reading, ⛔ not re-derived by anything):
            // recharts' other dependencies then fell to the recursive
            // `plugin-charts` group, `plugin-charts` and `vendor-charts` imported
            // each other, and a `chart` node rendered "Failed to load plugin: A
            // is not a function" instead of a chart. That is the invalid-chunk
            // risk rolldown documents for the flag, which the `data-adapter`
            // note below says a new group taking it must re-check.
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|react-router|scheduler|use-sync-external-store)[\\/]/,
              priority: 100,
            },
            { name: 'vendor-radix', test: /[\\/]node_modules[\\/]@radix-ui[\\/]/, priority: 95 },
            //
            // ## `tags: ['$initial']` — this group claims only what the first screen runs (objectui#11101)
            //
            // A group claims by module ID, not by reachability, and this group's
            // chunk is a static import of the entry. So every `@objectstack/*`
            // module it claims is downloaded and parsed on every page load —
            // including one the source reaches only through `import()`. That is
            // how `@objectstack/lint` went eager in objectui#5266, and the
            // lookaheads in `VENDOR_OBJECTSTACK_TEST` exclude that one package
            // and nothing else. The tag closes the class: rolldown's built-in
            // `$initial` tag marks a module statically reachable from an entry,
            // so a vendor module that sits only behind an `import()` is no
            // longer claimed here and follows its importer into a lazy chunk.
            //
            // What it moved, on objectui#11101's two builds of one tree that
            // differ only in this tag: `@objectstack/spec`'s `/ai` and
            // `/integration` entries, which the metadata designers' client
            // validation (`views/metadata-admin/clientValidation.ts`) reaches
            // only through `await import()`; `/contracts`, reached by lazy
            // console pages and the linter; and `@objectstack/sdui-parser`,
            // reached by the linter alone. The bytes are recorded once, on
            // `BASELINE` in `scripts/check-eager-closure-budget.mjs`, ⛔ not here.
            //
            // ⛔ It moves nothing the first paint needs: `$initial` IS the static
            // closure of the entry, so every module the first screen executes is
            // still claimed by this group, into the same chunk. The linter's
            // lookaheads stay — `assertLazyLinterStaysLazy` names them in its
            // diagnostic. Dropping the tag puts the four modules back on every
            // page load, and the lowered ceiling in
            // `scripts/check-eager-closure-budget.mjs` is what reds on it.
            { name: 'vendor-objectstack', test: VENDOR_OBJECTSTACK_TEST, priority: 95, tags: ['$initial'] },
            { name: 'vendor-icons-core', test: /[\\/]node_modules[\\/]lucide-react[\\/]dist[\\/](lucide-react|esm[\\/](Icon|createLucideIcon|defaultAttributes|shared))/, priority: 90 },
            //
            // ## The icons the eager shell imports by name share ONE chunk (objectui#12187)
            //
            // The per-icon group below gives every icon a chunk of its own, so
            // each icon that eagerly loaded code imports by name cost every page
            // load one request before its content. On the console build of
            // `54159d3`, 223 of the 291 chunks in the eager closure were
            // single-icon `vendor-icon-*` chunks (a historical reading, ⛔ not
            // re-derived by anything).
            //
            // This group claims those icons first and writes them to one chunk.
            // ⛔ It is not the aggregate objectui#9251 refused: `$initial` admits
            // an icon only when a static import chain from the entry reaches
            // it, so every member is already eager, and a lazily-used icon still
            // gets its own chunk from the group below. No byte moves into the
            // eager closure. The closure gets SMALLER, because one gzip stream
            // over the set weighs less than one stream per icon; what
            // `pnpm check:eager-closure` prints is the figure.
            //
            // ⚠️ Rolldown decides `$initial` on the import graph BEFORE
            // tree-shaking. An icon that only a shaken-out module imports counts
            // as `$initial` and is not eager: the package barrel re-exports
            // `MarketplacePackagePage`, which `viteDeclaredLazyViews` declares
            // side-effect-free and the bundle drops from the eager path, and
            // that page and its `PluginDisclosure` import the three icons in
            // `LAZY_ONLY_INITIAL_ICONS`. They are kept out by name so they stay
            // lazy. ⛔ Nothing re-derives that list: an icon that joins that
            // class later lands in this chunk (its bytes eager), and one that
            // leaves it gets an eager chunk of its own (one request more). It was
            // measured by comparing this chunk's members with the eager
            // `vendor-icon-*` chunks of a build without this group.
            //
            // Listed after `vendor-icons-core` at the same priority, so that
            // group claims the lucide runtime first. On the same build that chunk
            // held the same 12 modules with and without this group (a historical
            // reading).
            {
              name: 'vendor-icons-shell',
              test: (id: string) => {
                const icon = LUCIDE_ICON_MODULE.exec(id);
                return icon !== null && !LAZY_ONLY_INITIAL_ICONS.has(icon[1]);
              },
              priority: 90,
              tags: ['$initial'],
            },
            //
            // ## ONE CHUNK PER ICON — and ⛔ why this is not the regroup objectui#9251 forbids
            //
            // ⚠️ Read this before reading the group below as the shape that
            // card refused. The refused shape is *an aggregate*: one
            // `vendor-icons-*` chunk holding lucide's ~1,781 per-icon modules,
            // which would move them off the `ui-components` line and change the
            // page load by nothing, because one eagerly-imported member makes
            // the whole chunk eager — the same mechanism spelled out for the
            // i18n catalogues below. In that shape the budget row goes green
            // and the browser downloads exactly what it downloaded before.
            //
            // This group cannot do that. Its `name` is a FUNCTION of the module
            // id, so it emits one single-module chunk per icon: an eager icon is
            // eager alone and a lazy one stays lazy. It aggregates nothing, and
            // it is the per-catalogue remedy of objectui#7479 applied to the
            // same defect one library over.
            //
            // ## What it is actually for, measured
            //
            // Once objectui#9251 took the `icons` record off the eager path,
            // the ~125 icons that first-party code still imports BY NAME became
            // shared modules — reachable statically from a workspace chunk and
            // dynamically from lucide's import map. With no group claiming them,
            // rolldown parked them inside whichever chunk it liked, and three of
            // those chunks were LAZY plugin chunks:
            //
            //   | plugin-dashboard | 21 icons parked, incl. `arrow-up-right` |
            //   | plugin-gantt     | 62 icons parked, incl. `file-down`      |
            //   | plugin-report    |  1 icon  parked, `table-2`              |
            //
            // The eager `index-*.js` chunk then held a STATIC
            // `import{i as ri}from"./plugin-dashboard-*.js"` for one of those
            // icons — and a static import of a chunk is the whole chunk. All
            // three plugins were dragged into the eager closure: 326,305 raw /
            // 96,133 gzipped bytes of lazily-loaded plugin code on every page
            // load, for three icons.
            //
            // ⛔ That is the opposite of a regroup that moves no bytes: those
            // bytes are REAL and they are removed by this line. The reading is
            // on objectui#9251's pull request, taken on two console builds in
            // one container.
            {
              name: (id: string) => {
                const icon = /[\\/]node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]([a-z0-9-]+)\.mjs$/.exec(id);
                return icon ? `vendor-icon-${icon[1]}` : null;
              },
              test: /[\\/]node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]/,
              priority: 90,
            },
            { name: 'vendor-ui-utils', test: /[\\/]node_modules[\\/](class-variance-authority|clsx|tailwind-merge|sonner)[\\/]/, priority: 90 },
            { name: 'vendor-zod', test: /[\\/]node_modules[\\/]zod[\\/]/, priority: 90 },
            // `vendor-charts` stays out of the eager closure because `vendor-react`
            // claims `use-sync-external-store`; see the note on that group
            // (objectui#11798).
            { name: 'vendor-charts', test: /[\\/]node_modules[\\/](recharts|d3-|victory-)/, priority: 90 },
            { name: 'vendor-dndkit', test: /[\\/]node_modules[\\/]@dnd-kit[\\/]/, priority: 90 },
            { name: 'vendor-i18n', test: /[\\/]node_modules[\\/](i18next|react-i18next)[\\/]/, priority: 90 },
            // Workspace packages — match by realpath, since pnpm may resolve
            // through node_modules/@object-ui/<pkg> symlinks to packages/<pkg>.
            //
            // ## Why two tiers and not one (objectui#7399)
            //
            // These five groups were ALL `priority: 80` with `framework` written
            // first, and that tie was NOT benign. Measured on `e307c9896`, the
            // emitted `framework` chunk held 166 modules and only 145 of them
            // came from `core|react|types` — its own test:
            //
            //   | packages/i18n             |  16 mod | 78.7% of the chunk's bytes |
            //   | packages/core             |  67 mod |  9.6% |
            //   | packages/react            |  63 mod |  4.7% |
            //   | packages/data-objectstack |   5 mod |  4.6% |
            //   | packages/types            |  15 mod |  2.3% |
            //
            // `framework`'s regex does not match EITHER of the two intruders, and
            // `data-adapter` — declared below since objectui#5490 — emitted no
            // chunk at all. On a tie the subgraph reached through
            // `@object-ui/react` was absorbed by the group listed first, so
            // `PER_CHUNK_GZIP_CEILINGS['framework']` was in operation a budget on
            // the TRANSLATION CATALOGUE: 523,959 gzipped bytes against a 524,000
            // ceiling, 41 bytes of headroom for the whole repository, and a gate
            // whose message ("don't grow core|react|types") pointed away from its
            // own cause. Five PRs adding ruled user-facing copy were parked on it.
            //
            // So the two groups the tie was swallowing are lifted one tier ABOVE
            // it, and `i18n` leaves `infrastructure`'s alternation because a
            // dedicated group now owns it (a dead alternative in a live regex is
            // the next silent drift). Tier 84 sits above the general workspace
            // groups and below the vendor tier at 85+; its two members' tests are
            // disjoint from each other and from every vendor test, so lifting
            // them introduces no new tie.
            //
            // ⛔ This moves NO MODULE BYTES. The eager closure holds the same
            // module set before and after; what changes is which file each
            // module is written to. Measured cost of the extra chunk
            // boundaries: eager closure 3,255,233 -> 3,256,012 gzipped, +779 B
            // (+0.024%), raw +837 B — all of it `import` bookkeeping in the
            // chunks that now name two files where they named one. Nothing here
            // may be read as headroom that was earned.
            //
            // ⚠️ This paragraph used to disclose that `data-adapter` ALSO held a
            // handful of `core`/`types` modules reached only through
            // `data-objectstack` — "rolldown's behaviour, not a choice available
            // here". ⛔ The second half of that was wrong, and objectui#9345 is
            // what it cost: the same pull-in grew from a handful to the whole of
            // `packages/core` on a tree-shaking change made in another package,
            // and the budgeted line stopped being able to see its own members.
            // There WAS a choice available — `includeDependenciesRecursively`,
            // read out in full at the `data-adapter` group below, which now
            // declares it `false`. The escape the paragraph correctly refused
            // (lifting `framework` above these two) is still refused, for the
            // reason it gave.
            //
            // ## Why there is one i18n group PER CATALOGUE and not one (objectui#7479)
            //
            // objectui#7399 gave the catalogues one `i18n-locales` chunk so the
            // `framework` ceiling stopped budgeting them. That chunk held all
            // ten, and all ten were EAGER because `packages/i18n`'s entry
            // re-exported every pack statically. objectui#7479 made nine of
            // them `import()`ed on demand — and a single group would have
            // silently undone that: `advancedChunks` groups by MODULE, not by
            // reachability, so ten catalogues sharing one group are one chunk,
            // and one eager member makes that whole chunk eager. The laziness
            // would be real in the source and absent in the bundle, which is
            // the failure mode this whole card exists to avoid.
            //
            // So: one group per catalogue — one per tag of the platform locale
            // table (`PLATFORM_LOCALES` in `@objectstack/spec/system`; the file
            // is named for its tag, objectstack#30511), each a single-module
            // chunk — plus a group for the i18n RUNTIME (provider, hooks, formatters) which
            // stays eager and is a hundredth of the size. The names are the
            // gate's handle — `scripts/check-eager-locale-catalogues.mjs` reads
            // `i18n-locale-<code>` out of the BUILT `eager-closure.json` and
            // fails if any code but the active one is eager.
            //
            // ⛔ Spelled out, one literal per line, for the same reason the
            // marketplace co-tenants below are: each entry is a measured fact,
            // and a computed table would also defeat the parse in
            // `scripts/__tests__/check-eager-closure-budget.test.ts` that pins
            // this attribution.
            { name: 'i18n-locale-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]locales[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-locale-zh-Hans', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]locales[\\/]zh-Hans\.ts$/, priority: 84 },
            { name: 'i18n-locale-zh-Hant', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]locales[\\/]zh-Hant\.ts$/, priority: 84 },
            { name: 'i18n-locale-es', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]locales[\\/]es\.ts$/, priority: 84 },
            { name: 'i18n-locale-ar', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]locales[\\/]ar\.ts$/, priority: 84 },
            { name: 'i18n-locale-fr', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]locales[\\/]fr\.ts$/, priority: 84 },
            { name: 'i18n-locale-pt-BR', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]locales[\\/]pt-BR\.ts$/, priority: 84 },
            { name: 'i18n-locale-ru', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]locales[\\/]ru\.ts$/, priority: 84 },
            { name: 'i18n-locale-de', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]locales[\\/]de\.ts$/, priority: 84 },
            { name: 'i18n-locale-ja', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]locales[\\/]ja\.ts$/, priority: 84 },
            { name: 'i18n-locale-ko', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]locales[\\/]ko\.ts$/, priority: 84 },
            //
            // The Studio designer's `studio` namespace (objectstack#25922): the
            // same one-group-per-catalogue rule, for the same reason. Its `zh`
            // catalogue is `import()`ed on demand by
            // `packages/i18n/src/namespaces/studio/index.ts`; without a group of
            // its own it would fall to `i18n-runtime` below, which is eager, and
            // the laziness would be real in the source and absent in the bundle.
            // `en` is the namespace's resident fallback and gets its own chunk so
            // its bytes are named in `eager-closure.json` instead of hiding in
            // the runtime's.
            //
            // The loader module (`index.ts`, which imports `en` statically: the
            // synchronous fallback, objectstack#25922) gets a group too, for the
            // marketplace loader's reason below: without one it falls to the
            // eager `i18n-runtime` group, and its static `en` edge put the 64 KB
            // `en` catalogue on every console route, though only the Studio
            // and Setup screens that import `metadata-admin/i18n.ts` read it
            // (objectstack#33582). `includeDependenciesRecursively: false` for
            // the same measured reason as the marketplace loader's.
            { name: 'i18n-ns-studio', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]studio[\\/]index\.ts$/, priority: 84, includeDependenciesRecursively: false },
            { name: 'i18n-ns-studio-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]studio[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-ns-studio-zh', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]studio[\\/]zh\.ts$/, priority: 84 },
            //
            // The `marketplace` namespace (objectstack#30588): the pack group the
            // two marketplace pages read, moved out of the packs so the eager
            // `i18n-locale-en` chunk stops carrying it. Every catalogue (one per
            // platform locale table tag, as the packs above)
            // is `import()`ed by `packages/i18n/src/namespaces/marketplace/index.ts`
            // when a marketplace page mounts, none is resident, so one group per
            // catalogue for the rule above. The loader module gets a group too:
            // without one it would fall to `i18n-runtime` below and be eager,
            // while its only reader is the marketplace pages' frame.
            //
            // ⛔ Both the loader's group and the frame's (`marketplace-namespace-gate`,
            // app-shell's `MarketplaceNamespaceGate.tsx`, the one module that
            // imports the loader) take `includeDependenciesRecursively: false`,
            // and the frame needs its group at all, for two measured reasons
            // (console build of objectstack#30588, eager closure read from
            // `eager-closure.json`):
            //   - with rolldown's default the loader's group followed its imports
            //     and took `locales/registry.ts` out of `i18n-runtime` and the
            //     dynamic-import preload helper out of `framework`; both are
            //     eager, so the group became an eager 2,374 B gz chunk;
            //   - without a group of its own the frame, shared by the two lazy
            //     marketplace pages, landed in the chunk those pages share with
            //     the eager Studio packages page (`MarketplaceRowActions.tsx` and
            //     the refusal readers), which is EAGER by that co-tenancy, and
            //     pulled the loader into the eager closure with it (+1,281 B gz).
            // With both, the loader, the frame and the catalogues are lazy,
            // the shared chunk is the one the base build emits, and the only
            // change to the eager closure is `i18n-locale-en`'s.
            { name: 'i18n-ns-marketplace', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]marketplace[\\/]index\.ts$/, priority: 84, includeDependenciesRecursively: false },
            { name: 'i18n-ns-marketplace-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]marketplace[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-ns-marketplace-zh-Hans', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]marketplace[\\/]zh-Hans\.ts$/, priority: 84 },
            { name: 'i18n-ns-marketplace-zh-Hant', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]marketplace[\\/]zh-Hant\.ts$/, priority: 84 },
            { name: 'i18n-ns-marketplace-es', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]marketplace[\\/]es\.ts$/, priority: 84 },
            { name: 'i18n-ns-marketplace-ar', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]marketplace[\\/]ar\.ts$/, priority: 84 },
            { name: 'i18n-ns-marketplace-fr', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]marketplace[\\/]fr\.ts$/, priority: 84 },
            { name: 'i18n-ns-marketplace-pt-BR', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]marketplace[\\/]pt-BR\.ts$/, priority: 84 },
            { name: 'i18n-ns-marketplace-ru', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]marketplace[\\/]ru\.ts$/, priority: 84 },
            { name: 'i18n-ns-marketplace-de', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]marketplace[\\/]de\.ts$/, priority: 84 },
            { name: 'i18n-ns-marketplace-ja', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]marketplace[\\/]ja\.ts$/, priority: 84 },
            { name: 'i18n-ns-marketplace-ko', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]marketplace[\\/]ko\.ts$/, priority: 84 },
            { name: 'marketplace-namespace-gate', test: /[\\/]packages[\\/]app-shell[\\/]src[\\/]console[\\/]marketplace[\\/](?:MarketplaceNamespaceGate\.tsx|marketplaceFrameHolding\.ts)$/, priority: 84, includeDependenciesRecursively: false },
            //
            // The `developer` namespace (objectstack#32225): `console.developer.*` and
            // `connectAgent.*`, moved out of the packs for the same reason. Every
            // catalogue is `import()`ed by `packages/i18n/src/namespaces/developer/index.ts`
            // when a surface that reads them mounts, so one group per catalogue for
            // the rule above. The loader module takes no group of its own: its one
            // importer is app-shell's `DeveloperNamespaceGate`, which the two
            // `console/connect/` widgets render and app-shell registers eagerly, so
            // the loader (with `../packNamespace.ts`) is honestly eager and sits in
            // `i18n-runtime` below; only the catalogues are lazy.
            { name: 'i18n-ns-developer-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]developer[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-ns-developer-zh-Hans', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]developer[\\/]zh-Hans\.ts$/, priority: 84 },
            { name: 'i18n-ns-developer-zh-Hant', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]developer[\\/]zh-Hant\.ts$/, priority: 84 },
            { name: 'i18n-ns-developer-es', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]developer[\\/]es\.ts$/, priority: 84 },
            { name: 'i18n-ns-developer-ar', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]developer[\\/]ar\.ts$/, priority: 84 },
            { name: 'i18n-ns-developer-fr', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]developer[\\/]fr\.ts$/, priority: 84 },
            { name: 'i18n-ns-developer-pt-BR', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]developer[\\/]pt-BR\.ts$/, priority: 84 },
            { name: 'i18n-ns-developer-ru', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]developer[\\/]ru\.ts$/, priority: 84 },
            { name: 'i18n-ns-developer-de', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]developer[\\/]de\.ts$/, priority: 84 },
            { name: 'i18n-ns-developer-ja', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]developer[\\/]ja\.ts$/, priority: 84 },
            { name: 'i18n-ns-developer-ko', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]developer[\\/]ko\.ts$/, priority: 84 },
            //
            // The `timesheet` namespace: `timesheet.*`, the timesheet list view's strings,
            // never in the packs. Every catalogue is `import()`ed by
            // `packages/i18n/src/namespaces/timesheet/index.ts` when a timesheet view
            // mounts, one group per catalogue; the loader rides `plugin-timesheet`'s lazy chunk.
            { name: 'i18n-ns-timesheet-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]timesheet[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-ns-timesheet-zh-Hans', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]timesheet[\\/]zh-Hans\.ts$/, priority: 84 },
            { name: 'i18n-ns-timesheet-zh-Hant', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]timesheet[\\/]zh-Hant\.ts$/, priority: 84 },
            { name: 'i18n-ns-timesheet-es', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]timesheet[\\/]es\.ts$/, priority: 84 },
            { name: 'i18n-ns-timesheet-ar', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]timesheet[\\/]ar\.ts$/, priority: 84 },
            { name: 'i18n-ns-timesheet-fr', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]timesheet[\\/]fr\.ts$/, priority: 84 },
            { name: 'i18n-ns-timesheet-pt-BR', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]timesheet[\\/]pt-BR\.ts$/, priority: 84 },
            { name: 'i18n-ns-timesheet-ru', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]timesheet[\\/]ru\.ts$/, priority: 84 },
            { name: 'i18n-ns-timesheet-de', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]timesheet[\\/]de\.ts$/, priority: 84 },
            { name: 'i18n-ns-timesheet-ja', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]timesheet[\\/]ja\.ts$/, priority: 84 },
            { name: 'i18n-ns-timesheet-ko', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]timesheet[\\/]ko\.ts$/, priority: 84 },
            //
            // The `organization` namespace (objectstack#42238): the organization
            // management pages' part of `organization.*` (one organization's
            // Members / Invitations / Settings and the invitation page), moved out
            // of the packs for the same reason. Every catalogue is `import()`ed by
            // `packages/i18n/src/namespaces/organization/index.ts` when one of those
            // pages mounts, so one group per catalogue for the rule above. The
            // loader module takes no group of its own, as `developer`'s does not:
            // its importers are app-shell's organization management pages, which the
            // console's routes import statically, so the loader is eager and sits
            // in `i18n-runtime` below; only the catalogues are lazy.
            { name: 'i18n-ns-organization-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]organization[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-ns-organization-zh-Hans', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]organization[\\/]zh-Hans\.ts$/, priority: 84 },
            { name: 'i18n-ns-organization-zh-Hant', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]organization[\\/]zh-Hant\.ts$/, priority: 84 },
            { name: 'i18n-ns-organization-es', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]organization[\\/]es\.ts$/, priority: 84 },
            { name: 'i18n-ns-organization-ar', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]organization[\\/]ar\.ts$/, priority: 84 },
            { name: 'i18n-ns-organization-fr', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]organization[\\/]fr\.ts$/, priority: 84 },
            { name: 'i18n-ns-organization-pt-BR', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]organization[\\/]pt-BR\.ts$/, priority: 84 },
            { name: 'i18n-ns-organization-ru', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]organization[\\/]ru\.ts$/, priority: 84 },
            { name: 'i18n-ns-organization-de', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]organization[\\/]de\.ts$/, priority: 84 },
            { name: 'i18n-ns-organization-ja', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]organization[\\/]ja\.ts$/, priority: 84 },
            { name: 'i18n-ns-organization-ko', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]organization[\\/]ko\.ts$/, priority: 84 },
            // The `calendarSubscription` namespace: the calendar subscription dialog's
            // strings (#39920), never in the packs. Every catalogue is `import()`ed by
            // `packages/i18n/src/namespaces/calendar-subscription/index.ts` when the
            // dialog opens, one group per catalogue.
            { name: 'i18n-ns-calendar-subscription-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]calendar-subscription[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-ns-calendar-subscription-zh-Hans', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]calendar-subscription[\\/]zh-Hans\.ts$/, priority: 84 },
            { name: 'i18n-ns-calendar-subscription-zh-Hant', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]calendar-subscription[\\/]zh-Hant\.ts$/, priority: 84 },
            { name: 'i18n-ns-calendar-subscription-es', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]calendar-subscription[\\/]es\.ts$/, priority: 84 },
            { name: 'i18n-ns-calendar-subscription-ar', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]calendar-subscription[\\/]ar\.ts$/, priority: 84 },
            { name: 'i18n-ns-calendar-subscription-fr', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]calendar-subscription[\\/]fr\.ts$/, priority: 84 },
            { name: 'i18n-ns-calendar-subscription-pt-BR', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]calendar-subscription[\\/]pt-BR\.ts$/, priority: 84 },
            { name: 'i18n-ns-calendar-subscription-ru', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]calendar-subscription[\\/]ru\.ts$/, priority: 84 },
            { name: 'i18n-ns-calendar-subscription-de', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]calendar-subscription[\\/]de\.ts$/, priority: 84 },
            { name: 'i18n-ns-calendar-subscription-ja', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]calendar-subscription[\\/]ja\.ts$/, priority: 84 },
            { name: 'i18n-ns-calendar-subscription-ko', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]calendar-subscription[\\/]ko\.ts$/, priority: 84 },
            //
            // The `grid-import` namespace: `grid.import.*` and `console.identityImport.*`,
            // the import wizard's strings, moved out of the packs. Every catalogue is `import()`ed by
            // `packages/i18n/src/namespaces/grid-import/index.ts` when the wizard opens,
            // one group per catalogue. The loader module takes no group of its own, as
            // `organization`'s does not: it is eager and sits in `i18n-runtime` below.
            { name: 'i18n-ns-grid-import-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-import[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-import-zh-Hans', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-import[\\/]zh-Hans\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-import-zh-Hant', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-import[\\/]zh-Hant\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-import-es', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-import[\\/]es\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-import-ar', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-import[\\/]ar\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-import-fr', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-import[\\/]fr\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-import-pt-BR', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-import[\\/]pt-BR\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-import-ru', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-import[\\/]ru\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-import-de', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-import[\\/]de\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-import-ja', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-import[\\/]ja\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-import-ko', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-import[\\/]ko\.ts$/, priority: 84 },
            //
            // The `grid-range` namespace: `grid.range.*`, what a list says of a paste
            // or a clear, fetched by `packages/i18n/src/namespaces/grid-range/index.ts`
            // once a list's cells can be selected. Its loader is eager as well.
            { name: 'i18n-ns-grid-range-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-range[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-range-zh-Hans', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-range[\\/]zh-Hans\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-range-zh-Hant', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-range[\\/]zh-Hant\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-range-es', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-range[\\/]es\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-range-ar', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-range[\\/]ar\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-range-fr', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-range[\\/]fr\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-range-pt-BR', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-range[\\/]pt-BR\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-range-ru', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-range[\\/]ru\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-range-de', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-range[\\/]de\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-range-ja', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-range[\\/]ja\.ts$/, priority: 84 },
            { name: 'i18n-ns-grid-range-ko', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]grid-range[\\/]ko\.ts$/, priority: 84 },
            //
            // The `capability-words` namespace: `capability.description.*`, what each
            // platform capability permits, moved out of the packs. Fetched by
            // `packages/i18n/src/namespaces/capability-words/index.ts` when a surface that
            // describes capabilities mounts. Its loader is eager as well.
            { name: 'i18n-ns-capability-words-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]capability-words[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-ns-capability-words-zh-Hans', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]capability-words[\\/]zh-Hans\.ts$/, priority: 84 },
            { name: 'i18n-ns-capability-words-zh-Hant', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]capability-words[\\/]zh-Hant\.ts$/, priority: 84 },
            { name: 'i18n-ns-capability-words-es', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]capability-words[\\/]es\.ts$/, priority: 84 },
            { name: 'i18n-ns-capability-words-ar', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]capability-words[\\/]ar\.ts$/, priority: 84 },
            { name: 'i18n-ns-capability-words-fr', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]capability-words[\\/]fr\.ts$/, priority: 84 },
            { name: 'i18n-ns-capability-words-pt-BR', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]capability-words[\\/]pt-BR\.ts$/, priority: 84 },
            { name: 'i18n-ns-capability-words-ru', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]capability-words[\\/]ru\.ts$/, priority: 84 },
            { name: 'i18n-ns-capability-words-de', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]capability-words[\\/]de\.ts$/, priority: 84 },
            { name: 'i18n-ns-capability-words-ja', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]capability-words[\\/]ja\.ts$/, priority: 84 },
            { name: 'i18n-ns-capability-words-ko', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]capability-words[\\/]ko\.ts$/, priority: 84 },
            //
            // The `list-fields` namespace: `list.newField.*`, what a list says while an
            // administrator creates a field on it, fetched by
            // `packages/i18n/src/namespaces/list-fields/index.ts` when a list that offers
            // it mounts. Its loader is eager as well.
            { name: 'i18n-ns-list-fields-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]list-fields[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-ns-list-fields-zh-Hans', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]list-fields[\\/]zh-Hans\.ts$/, priority: 84 },
            { name: 'i18n-ns-list-fields-zh-Hant', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]list-fields[\\/]zh-Hant\.ts$/, priority: 84 },
            { name: 'i18n-ns-list-fields-es', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]list-fields[\\/]es\.ts$/, priority: 84 },
            { name: 'i18n-ns-list-fields-ar', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]list-fields[\\/]ar\.ts$/, priority: 84 },
            { name: 'i18n-ns-list-fields-fr', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]list-fields[\\/]fr\.ts$/, priority: 84 },
            { name: 'i18n-ns-list-fields-pt-BR', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]list-fields[\\/]pt-BR\.ts$/, priority: 84 },
            { name: 'i18n-ns-list-fields-ru', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]list-fields[\\/]ru\.ts$/, priority: 84 },
            { name: 'i18n-ns-list-fields-de', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]list-fields[\\/]de\.ts$/, priority: 84 },
            { name: 'i18n-ns-list-fields-ja', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]list-fields[\\/]ja\.ts$/, priority: 84 },
            { name: 'i18n-ns-list-fields-ko', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]list-fields[\\/]ko\.ts$/, priority: 84 },
            //
            // The `settings-pages` namespace (objectstack#43743): the pack groups single settings
            // pages read (`SETTINGS_PAGES_NAMESPACE_GROUPS` names them),
            // moved out of the packs for the same reason. Every catalogue is
            // `import()`ed by `packages/i18n/src/namespaces/settings-pages/index.ts`
            // when one of those pages mounts, one group per catalogue. The loader
            // module gets a group too, for the marketplace loader's reason above:
            // its only importers are those pages, all loaded by route
            // (app-shell's `services/builtinComponents.tsx`), so it stays lazy with
            // them instead of falling to the eager `i18n-runtime`.
            { name: 'i18n-ns-settings-pages', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]settings-pages[\\/]index\.ts$/, priority: 84, includeDependenciesRecursively: false },
            { name: 'i18n-ns-settings-pages-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]settings-pages[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-ns-settings-pages-zh-Hans', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]settings-pages[\\/]zh-Hans\.ts$/, priority: 84 },
            { name: 'i18n-ns-settings-pages-zh-Hant', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]settings-pages[\\/]zh-Hant\.ts$/, priority: 84 },
            { name: 'i18n-ns-settings-pages-es', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]settings-pages[\\/]es\.ts$/, priority: 84 },
            { name: 'i18n-ns-settings-pages-ar', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]settings-pages[\\/]ar\.ts$/, priority: 84 },
            { name: 'i18n-ns-settings-pages-fr', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]settings-pages[\\/]fr\.ts$/, priority: 84 },
            { name: 'i18n-ns-settings-pages-pt-BR', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]settings-pages[\\/]pt-BR\.ts$/, priority: 84 },
            { name: 'i18n-ns-settings-pages-ru', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]settings-pages[\\/]ru\.ts$/, priority: 84 },
            { name: 'i18n-ns-settings-pages-de', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]settings-pages[\\/]de\.ts$/, priority: 84 },
            { name: 'i18n-ns-settings-pages-ja', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]settings-pages[\\/]ja\.ts$/, priority: 84 },
            { name: 'i18n-ns-settings-pages-ko', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]settings-pages[\\/]ko\.ts$/, priority: 84 },
            //
            // The `setup-access` namespace (objectstack#44832): the words of Setup's
            // access pages, one group per catalogue, `import()`ed by
            // `packages/i18n/src/namespaces/setup-access/index.ts` when one of those
            // pages mounts. `en` and `zh-Hans` are also static imports of the reader
            // (app-shell's `views/setup/positions/setupAccessWords.tsx`), whose
            // importers are all lazy, so they load with those chunks. The loader
            // module gets a group for the reason above.
            { name: 'i18n-ns-setup-access', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]setup-access[\\/]index\.ts$/, priority: 84, includeDependenciesRecursively: false },
            { name: 'i18n-ns-setup-access-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]setup-access[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-ns-setup-access-zh-Hans', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]setup-access[\\/]zh-Hans\.ts$/, priority: 84 },
            { name: 'i18n-ns-setup-access-zh-Hant', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]setup-access[\\/]zh-Hant\.ts$/, priority: 84 },
            { name: 'i18n-ns-setup-access-es', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]setup-access[\\/]es\.ts$/, priority: 84 },
            { name: 'i18n-ns-setup-access-ar', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]setup-access[\\/]ar\.ts$/, priority: 84 },
            { name: 'i18n-ns-setup-access-fr', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]setup-access[\\/]fr\.ts$/, priority: 84 },
            { name: 'i18n-ns-setup-access-pt-BR', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]setup-access[\\/]pt-BR\.ts$/, priority: 84 },
            { name: 'i18n-ns-setup-access-ru', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]setup-access[\\/]ru\.ts$/, priority: 84 },
            { name: 'i18n-ns-setup-access-de', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]setup-access[\\/]de\.ts$/, priority: 84 },
            { name: 'i18n-ns-setup-access-ja', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]setup-access[\\/]ja\.ts$/, priority: 84 },
            { name: 'i18n-ns-setup-access-ko', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]setup-access[\\/]ko\.ts$/, priority: 84 },
            //
            // The `chart-notes` namespace (objectstack#44828): what a chart says
            // when it cannot draw all it was given, one group per catalogue,
            // `import()`ed by `packages/i18n/src/namespaces/chart-notes/index.ts`
            // when a chart has such a note. The loader module gets a group for the
            // reason above.
            { name: 'i18n-ns-chart-notes', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]chart-notes[\\/]index\.ts$/, priority: 84, includeDependenciesRecursively: false },
            { name: 'i18n-ns-chart-notes-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]chart-notes[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-ns-chart-notes-zh-Hans', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]chart-notes[\\/]zh-Hans\.ts$/, priority: 84 },
            { name: 'i18n-ns-chart-notes-zh-Hant', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]chart-notes[\\/]zh-Hant\.ts$/, priority: 84 },
            { name: 'i18n-ns-chart-notes-es', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]chart-notes[\\/]es\.ts$/, priority: 84 },
            { name: 'i18n-ns-chart-notes-ar', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]chart-notes[\\/]ar\.ts$/, priority: 84 },
            { name: 'i18n-ns-chart-notes-fr', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]chart-notes[\\/]fr\.ts$/, priority: 84 },
            { name: 'i18n-ns-chart-notes-pt-BR', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]chart-notes[\\/]pt-BR\.ts$/, priority: 84 },
            { name: 'i18n-ns-chart-notes-ru', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]chart-notes[\\/]ru\.ts$/, priority: 84 },
            { name: 'i18n-ns-chart-notes-de', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]chart-notes[\\/]de\.ts$/, priority: 84 },
            { name: 'i18n-ns-chart-notes-ja', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]chart-notes[\\/]ja\.ts$/, priority: 84 },
            { name: 'i18n-ns-chart-notes-ko', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]chart-notes[\\/]ko\.ts$/, priority: 84 },
            //
            // The `block-words` namespace (objectstack#44828): what the assistant,
            // the create and edit app pages, the embeddable form and the attachments
            // panel's version dialogs say, one group per catalogue, `import()`ed by
            // `packages/i18n/src/namespaces/block-words/index.ts` when one of them is
            // on the page. The loader module gets a group for the reason above.
            { name: 'i18n-ns-block-words', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]block-words[\\/]index\.ts$/, priority: 84, includeDependenciesRecursively: false },
            { name: 'i18n-ns-block-words-en', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]block-words[\\/]en\.ts$/, priority: 84 },
            { name: 'i18n-ns-block-words-zh-Hans', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]block-words[\\/]zh-Hans\.ts$/, priority: 84 },
            { name: 'i18n-ns-block-words-zh-Hant', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]block-words[\\/]zh-Hant\.ts$/, priority: 84 },
            { name: 'i18n-ns-block-words-es', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]block-words[\\/]es\.ts$/, priority: 84 },
            { name: 'i18n-ns-block-words-ar', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]block-words[\\/]ar\.ts$/, priority: 84 },
            { name: 'i18n-ns-block-words-fr', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]block-words[\\/]fr\.ts$/, priority: 84 },
            { name: 'i18n-ns-block-words-pt-BR', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]block-words[\\/]pt-BR\.ts$/, priority: 84 },
            { name: 'i18n-ns-block-words-ru', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]block-words[\\/]ru\.ts$/, priority: 84 },
            { name: 'i18n-ns-block-words-de', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]block-words[\\/]de\.ts$/, priority: 84 },
            { name: 'i18n-ns-block-words-ja', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]block-words[\\/]ja\.ts$/, priority: 84 },
            { name: 'i18n-ns-block-words-ko', test: /[\\/]packages[\\/]i18n[\\/]src[\\/]namespaces[\\/]block-words[\\/]ko\.ts$/, priority: 84 },
            //
            // ⛔ `i18n-runtime` takes `includeDependenciesRecursively: false`
            // for the reason `data-adapter` below does (objectui#9345, read out
            // there in full): it outranks `framework` (83 over 80), and since
            // objectui#10866 `packages/i18n` imports `@object-ui/core` at
            // runtime (its date helpers read a value through `toDisplayDate`).
            // With rolldown's default the group followed that import and took
            // `framework`'s declared members. Measured on the console build of
            // `8559187c4`, before the flag: 54 of `packages/core`'s 81 modules
            // and 2 of `packages/types/src` written into `i18n-runtime`, and the
            // membership half of `scripts/check-eager-closure-budget.mjs` red.
            // With the flag the group holds what its `test` matches, and that
            // half is green on the same tree.
            //
            // The circular-chunk caveat the `data-adapter` paragraph asks a new
            // taker to re-check, re-checked on those builds rather than
            // inherited (historical readings, ⛔ not re-derived by anything):
            //   - the flag adds no cycle. `framework` and `i18n-runtime` import
            //     each other with or without it; the cycle came with the new
            //     import (`@object-ui/react` imports the i18n runtime, which now
            //     imports `@object-ui/core`), and it is the shape `data-adapter`
            //     and `framework` already had on `9f0c84a44`, where
            //     `i18n-runtime` imported no `framework` chunk;
            //   - the build emits the same chunk population as `9f0c84a44`;
            //   - the `i18n-runtime` chunk reads its one `framework` binding
            //     inside a function body, never at module evaluation, and this
            //     build and the `9f0c84a44` one each loaded the console's sign-in
            //     page in Chromium with no page error.
            // ⚠️ That last property is what keeps the cycle harmless, and
            // nothing re-derives it: a `packages/i18n` module that reads a
            // `core` value at module scope would need the order re-checked.
            { name: 'i18n-runtime', test: /[\\/]packages[\\/]i18n[\\/]/, priority: 83, includeDependenciesRecursively: false },
            //
            // ## `includeDependenciesRecursively: false` — the rule that decides
            // ## membership here, named (objectui#9345)
            //
            // ⭐ This flag is rolldown's `CodeSplittingGroup.includeDependenciesRecursively`
            // and its DEFAULT IS `true`. With it on, a group captures the modules
            // its `test` matches AND, transitively, everything those modules
            // import — and the priority doc for the same option states the other
            // half: "when converting the group to a chunk, modules of that group
            // will be removed from other groups". So a group can take modules
            // that its own regex does not match, out of a lower-priority group
            // whose regex does.
            //
            // That is what happened here. `packages/data-objectstack` imports
            // `@object-ui/core`, this group outranks `framework` (84 over 80), and
            // so the recursive half of this rule handed `framework`'s declared
            // members to a group whose regex never mentioned them. The size of
            // the transfer tracks TREE-SHAKING, which is why it moved without any
            // edit here: while `@object-ui/core` was only ever imported by name,
            // the retained slice reachable through `data-objectstack` was 5
            // modules (the disclosure below, written when it was 5). objectui#9185
            // added an `import('@object-ui/core')` of the BARREL in
            // `packages/app-shell`, every export of core became live, and the same
            // recursive walk then reached all 92 of them. Measured on the console
            // build of `ff1d5ea8d1`: `packages/core` contributed 92 modules to
            // `data-adapter` and 0 to `framework`, and `packages/types` split 3/19
            // across the two.
            //
            // ⛔ The repair is NOT a priority change. Lifting `framework` above 84
            // would re-run objectui#7399 exactly: `@object-ui/react` depends on
            // both `@object-ui/i18n` and `@object-ui/data-objectstack`, so a
            // recursive `framework` sitting above them would swallow the locale
            // catalogues and this group in one move — the defect the two-tier
            // layout above exists to prevent. Turning the recursive half OFF for
            // this group leaves every priority untouched and makes this group's
            // membership exactly what its `test` declares.
            //
            // Measured across the repair on `ff1d5ea8d1` — a historical reading
            // anchored to that tree, ⛔ not re-derived by anything: `data-adapter`
            // 78,110 -> 18,537 gzipped and holding only `packages/data-objectstack`;
            // `framework` 45,278 -> 104,636 and holding core|react|types; the
            // whole eager closure moved by -461 bytes. ⚠️ Those bytes were ALWAYS
            // downloaded — `data-adapter` is in the eager closure — so this is a
            // re-attribution and ⛔ must not be read as a payload change in either
            // direction. `framework` sat over its ceiling at that reading: the
            // repair made a pre-existing overage VISIBLE rather than causing it,
            // and ⛔ no constant moved to absorb it. It was closed later by moving
            // bytes, not lines (objectui#10065 below takes the zod validators off
            // this chunk); the figure in force is the one
            // `scripts/check-eager-closure-budget.mjs` prints on every run.
            //
            // The membership half of that gate pins the result: `framework`'s
            // declared packages land in `framework`, with ONE declared carve-out
            // — `packages/types/src/zod/**` in `types-zod`, exactly — and nowhere
            // else (`PER_CHUNK_MEMBERSHIP` and `PER_CHUNK_MEMBERSHIP_CARVE_OUTS`
            // there, judged against this build's `chunk-membership.json`).
            //
            // ⚠️ Rolldown documents a cost for turning this off: recursive capture
            // "reduces the chance of generating circular chunks", and the same
            // paragraph recommends `preserveEntrySignatures: false` and
            // `strictExecutionOrder: true` alongside disabling it. Neither is set
            // here, and neither was needed: the build emits the same chunk
            // population as before, with the ONE group narrowed. A future group
            // taking this flag should re-check that rather than inherit the
            // reading.
            //
            // ## The api answer schemas stay off `data-adapter` (objectstack#40029)
            //
            // `data-objectstack/src/specApiSchemas.ts` is reached ONLY through
            // `import()` (the metadata client loads the `@objectstack/spec/api`
            // answer schemas when an answer arrives). A group claims by module
            // ID, not by reachability, so the `data-adapter` test below would
            // put that module in the eager `data-adapter` chunk. The `import()`
            // then resolves to a chunk already loaded, and the chunk's static
            // import of the schemas pulls the zod-built api schemas, and the
            // lazy chunk they share, onto the first load. Measured with the
            // spec, formula and client cuts taken (the counterfactual harness of
            // #40029): 1,923,290 gzipped bytes with the module in `data-adapter`.
            // This group, one tier above, gives the module a chunk of its own,
            // so the `import()` stays a real load.
            //
            // It covers every `packages/<pkg>/src/spec*Schemas.ts`, the name each
            // package gives its one lazily loaded schema module, because the same
            // thing happened to the others one layer down (objectstack#42813):
            // `plugins-views` claimed `plugin-detail/src/specApiSchemas.ts` by its
            // directory, so every list page loaded the api schemas (137 KB,
            // brotli) before it drew. Each module gets its own chunk: one shared
            // chunk would load every package's schemas for any one of them.
            {
              name: (id: string) => {
                const m = SPEC_SCHEMAS_MODULE_RE.exec(id);
                return m ? `spec-schemas-${m[1]}-${m[2]}` : null;
              },
              test: SPEC_SCHEMAS_MODULE_RE,
              priority: 85,
              includeDependenciesRecursively: false,
            },
            { name: 'data-adapter', test: /[\\/]packages[\\/]data-objectstack[\\/]/, priority: 84, includeDependenciesRecursively: false },
            //
            // ## The zod validators leave the eager line (objectui#10065)
            //
            // `framework`'s test claims every `packages/types/` module WHEREVER
            // IT IS REACHED FROM, and `framework` is eager because `core` and
            // `react` are reached from the entry. That is membership decided
            // without reference to reachability — the same defect the two tiers
            // above were lifted out of, one directory over.
            //
            // Measured on `0c2eb5eee` from the console build's own visualizer,
            // with `pnpm check:eager-closure` weighing the same build: the nine
            // `packages/types/src/zod/**` modules rolldown emits were 140,541
            // rendered bytes of a 372,430-byte `framework` chunk, led by
            // `objectql.zod.ts`, `data-display.zod.ts` and `complex.zod.ts`.
            // Their ONE live consumer in this bundle is
            // `packages/plugin-map/src/ObjectMap.tsx`, which imports
            // `ObjectMapConfigSchema` from `@object-ui/types/zod` — and the
            // `plugin-map` chunk is NOT in the eager closure. So every page load
            // fetched validators only the object-map view ever reads.
            //
            // ⭐ The bytes LEAVE the eager closure rather than moving to another
            // eager line, which is what separates this from the regroup
            // objectui#9251 forbids: the new chunk is reached ONLY through
            // `plugin-map`'s own dynamic boundary, so nothing statically imports
            // it and the closure walk never enters it. The object-map view pays
            // one extra fetch when it opens; every other page load stops paying.
            //
            // The `@object-ui/types` main barrel deliberately does not re-export
            // the validators (its own comment on the main entry says so), and
            // the only two modules outside this directory that name them —
            // `objectql.ts`'s `import type` / `export type` pair — are erased,
            // so no eager module reaches in. ⚠️ That is the property the whole
            // saving rests on, and nothing about a regex re-derives it: the
            // guard `scripts/vite-types-zod-lazy.ts` weighs the emitted chunks
            // and fails this build in BOTH directions — if the chunk rejoins the
            // eager closure, and if it stops being reachable from `plugin-map`
            // at all (bytes dropped rather than deferred, which reads as an even
            // better saving and breaks the map view).
            //
            // ⛔ `src` only, with no `dist` alternative beside it. The console
            // aliases `@object-ui/types` to `packages/types/src`, so `src` is
            // what rolldown matches here; a `dist` arm would be a dead
            // alternative in a live regex, which is the drift the `i18n` note
            // above was written about.
            // ⛔ `includeDependenciesRecursively: false`, and the default is `true`.
            // Measured on `0c2eb5eee` with the default left in place: the group
            // captured the nine zod modules AND recursively absorbed
            // `packages/types/src/data-display.ts`, `complex.ts` and
            // `designer.ts` — three shared modules whose runtime values the
            // EAGER `plugin-grid` chunk reads (`ObjectGrid.tsx` imports
            // `normalizeTableColumnType` and `isSystemManagedField` from
            // `@object-ui/types`). Rolldown's own rule is that a higher-priority
            // group's modules are removed from the lower-priority ones, so
            // `framework` never got them back, `plugin-grid` had to import the
            // new chunk statically, and the whole 140,541 bytes stayed eager —
            // a saving of exactly nothing, dressed as a new chunk name. The
            // guard below refused that build; this option is the repair.
            //
            // Scoping the capture to the directory is also what the group MEANS:
            // the validators are what has no eager reader, not everything they
            // happen to import. Their non-zod dependencies fall back to
            // `framework` when the first screen reaches them, and to
            // `framework-lazy` when it does not (objectstack#40109, see that
            // group below): a framework chunk either way, never a plugin's.
            {
              name: 'types-zod',
              test: /[\\/]packages[\\/]types[\\/]src[\\/]zod[\\/]/,
              priority: 82,
              includeDependenciesRecursively: false,
            },
            //
            // ## `framework`, `ui-components` and `infrastructure` claim only what the first screen runs (objectstack#39937)
            //
            // These three groups are static imports of the entry, and a group
            // claims by module ID. So every module of `core`, `react`, `types`,
            // `components`, `fields`, `auth`, `permissions` and `tenant` was
            // downloaded on every page load, including one the source reaches
            // only through `import()`. `fields`' `MarkdownContent` is one: its
            // only readers are a `recoverableLazy` and an `import()`, yet it sat
            // in `ui-components`, and its static import of `react-markdown`
            // made the whole `vendor-react-markdown` chunk eager. The
            // `$initial` tag is the repair `vendor-objectstack` got in
            // objectui#11101. Each group now claims only modules statically
            // reachable from the entry, and a lazily used module goes to the
            // group's lazy tail (`framework-lazy`, `ui-components-lazy`,
            // `infrastructure-lazy`, below `infrastructure`).
            //
            // ⛔ The tag moves nothing the first paint needs, because `$initial`
            // IS the entry's static closure. The bytes are recorded once, on
            // `MAX_EAGER_CLOSURE_GZIP_BYTES` in
            // `scripts/check-eager-closure-budget.mjs`, ⛔ not here. A module of
            // these packages that now lands in a lazy chunk is no membership
            // stray: `evaluatePerChunkMembership` judges the eager landings,
            // and that is where a ceiling can be dodged.
            { name: 'framework', test: /[\\/]packages[\\/](core|react|types)[\\/]/, priority: 80, tags: ['$initial'] },
            //
            // ## The record-form date picker leaves the eager line (objectui#12622)
            //
            // `ui-components` claims every `packages/fields/` module wherever it
            // is reached from, so the picker's `import()` in `FORM_FACE_LOADERS`
            // had no effect on chunking: the picker would have been fetched on
            // every page load, including pages with no record form. This group
            // takes the `widgets/date-picker/` directory only. The picker's
            // imports from the rest of `packages/fields` (`DateField`,
            // `nativeDateValue`, `useFieldTranslation`, ...) stay in
            // `ui-components`. The new chunk is reached only through that
            // `import()`, so the closure walk never enters it.
            // `PER_CHUNK_MEMBERSHIP_CARVE_OUTS` in
            // `scripts/check-eager-closure-budget.mjs` declares this split and
            // checks it module by module. That check errors if this chunk ever
            // joins the eager closure.
            //
            // `includeDependenciesRecursively: false` for the reason `types-zod`
            // below gives: with the default left on, the group would pull the
            // shared `widgets/` neighbours along an import, and `ui-components`
            // would then import this chunk statically.
            {
              name: 'fields-date-picker',
              test: /[\\/]packages[\\/]fields[\\/]src[\\/]widgets[\\/]date-picker[\\/]/,
              priority: 82,
              includeDependenciesRecursively: false,
            },
            //
            // ## The line-item grid leaves the eager line (objectstack#36102)
            //
            // The same mechanism as the date picker above, one widget over. The
            // grid's body is `packages/fields/src/widgets/grid-field/`, and
            // nothing reaches it but `loadGridFieldWidget`'s `import()` in
            // `widgets/GridField.ts`: the `GridField` / `LineItemsField` the
            // package exports by name are the small lazy face in that file, so
            // the entry's named export no longer makes the body a static
            // dependency of the eager graph. Without this group `ui-components`
            // would still claim the directory by path. Its pure helpers, which
            // the entry also exports, stay in `ui-components`. The record forms
            // that draw line items preload it on mount.
            // `PER_CHUNK_MEMBERSHIP_CARVE_OUTS` in
            // `scripts/check-eager-closure-budget.mjs` holds the split to the
            // module, and errors if this chunk ever joins the eager closure.
            // `includeDependenciesRecursively: false` for the reason given on
            // `fields-date-picker`.
            {
              name: 'fields-grid',
              test: /[\\/]packages[\\/]fields[\\/]src[\\/]widgets[\\/]grid-field[\\/]/,
              priority: 82,
              includeDependenciesRecursively: false,
            },
            //
            // ## The rich text editor leaves the eager line (objectstack#40012)
            //
            // The `richtext` field's formatted editor (TipTap on ProseMirror)
            // is reached only through `RichTextField`'s `import()` of
            // `widgets/rich-text-editor/RichTextEditor`. The directory alone is
            // not enough here, unlike the date picker and the grid above: that
            // directory also matches `ui-components`' test, whose default
            // recursive capture takes the editor's npm dependencies with it,
            // and they stayed in `ui-components` after the directory moved
            // (measured: +125 KB gzip eager). So this group also names the
            // editor's own packages: `@tiptap/*`, the `prosemirror-*` packages
            // `@tiptap/pm` re-exports and their dependencies (`orderedmap`,
            // `rope-sequence`, `w3c-keyname`), `linkifyjs` (the link mark) and
            // `fast-equals` (`@tiptap/react`'s state selector; the copy
            // `vendor-charts` reaches stays there, priority 90).
            // `PER_CHUNK_MEMBERSHIP_CARVE_OUTS` in
            // `scripts/check-eager-closure-budget.mjs` holds the directory to
            // this chunk and errors if the chunk joins the eager closure.
            // `includeDependenciesRecursively: false` for the reason given on
            // `fields-date-picker`.
            {
              name: 'fields-rich-editor',
              test: /[\\/](?:packages[\\/]fields[\\/]src[\\/]widgets[\\/]rich-text-editor[\\/]|node_modules[\\/](?:@tiptap[\\/]|prosemirror-[a-z-]+[\\/]|orderedmap[\\/]|rope-sequence[\\/]|w3c-keyname[\\/]|linkifyjs[\\/]|fast-equals[\\/]))/,
              priority: 82,
              includeDependenciesRecursively: false,
            },
            //
            // ## The code surface's highlighter leaves the eager line (objectstack#40010)
            //
            // `code` and `json` fields edit and read through `CodeSurface`,
            // which sits in `ui-components` with the rest of `packages/fields`.
            // Its highlighter, `lowlight` with nine `highlight.js` grammars, is
            // reached only through `CodeSurface`'s `import()` of
            // `widgets/code-highlight/highlightCode`. As with the rich text
            // editor above, the directory alone would leave its npm
            // dependencies in `ui-components` through that group's recursive
            // capture, so this group names `lowlight` and `highlight.js` too.
            // Not `devlop` (lowlight's assertion helper): the eager
            // `vendor-markdown` family reaches it through `micromark`, and
            // claiming it here would make this chunk eager. `plugin-markdown`'s
            // `rehype-highlight` reaches the same packages and now imports them
            // from this chunk; both importers are lazy.
            // `PER_CHUNK_MEMBERSHIP_CARVE_OUTS` in
            // `scripts/check-eager-closure-budget.mjs` holds the directory to
            // this chunk and errors if the chunk joins the eager closure.
            // `includeDependenciesRecursively: false` for the reason given on
            // `fields-date-picker`.
            {
              name: 'fields-code-highlight',
              test: /[\\/](?:packages[\\/]fields[\\/]src[\\/]widgets[\\/]code-highlight[\\/]|node_modules[\\/](?:lowlight|highlight\.js)[\\/])/,
              priority: 82,
              includeDependenciesRecursively: false,
            },
            // `$initial`: see the note on `framework` above (objectstack#39937).
            { name: 'ui-components', test: /[\\/]packages[\\/](components|fields)[\\/]/, priority: 80, tags: ['$initial'] },
            { name: 'ui-layout', test: /[\\/]packages[\\/]layout[\\/]/, priority: 80 },
            { name: 'infrastructure', test: /[\\/]packages[\\/](auth|permissions|tenant)[\\/]/, priority: 80, tags: ['$initial'] },
            //
            // ## The lazy tails: a foundation module never lands in a plugin chunk (objectstack#40109)
            //
            // The three `$initial` groups above leave every module the first
            // screen does not reach statically unclaimed. Unclaimed, such a
            // module is taken by the recursive capture of the first lower group
            // that imports it, which is a `plugin-*` group (priority 70). That
            // inverts the layering: `packages/types/src/complex.ts` went to
            // `plugin-dashboard`, the `types-zod` validators import it, and
            // `plugin-dashboard` imports the validators. Two lazy chunks then
            // import each other, and which body runs first depends on which
            // importer the page loads first: entered through `plugin-charts`,
            // `types-zod` read the dashboard widget list before
            // `plugin-dashboard` had defined it and threw, so no chart drew,
            // while a page entering the pair the other way round rendered.
            //
            // These groups give the remainder of each package set a chunk on
            // its own layer. Priority 79 sits under the `$initial` groups, so
            // they claim only what those leave, and over every `plugin-*`
            // group, so a plugin's capture cannot take a foundation module.
            // A foundation package imports no plugin, so a tail chunk imports
            // only chunks below it, and no lazy chunk pair can close a loop
            // through one. They load only behind an `import()`, so the eager
            // closure is what the three tagged groups leave it.
            //
            // ⛔ Keep the default recursive capture here, for the reason given
            // on `vendor-react` above: with `includeDependenciesRecursively:
            // false` a tail module's own npm dependencies fall back to a
            // `plugin-*` group's capture, and the cycle returns one layer down.
            //
            // ## The protocol packages have a lazy tail too (objectstack#42813)
            //
            // `vendor-objectstack` is tagged `$initial`, so a schema the first
            // screen does not reach is unclaimed as well. While that chunk held
            // the whole schema graph nothing was left over; once objectstack#40029
            // took the graph off the first load, the recursive capture of the
            // groups below picked it up, whole, by whichever of its modules each
            // reached: 366 KB (brotli) of schemas in `framework-lazy` and 175 KB
            // in `ui-components-lazy`, two chunks every list and record page
            // loads before it draws.
            //
            // `vendor-objectstack-lazy` claims those modules first (priority 81,
            // over every lazy tail), and `entriesAware` splits them by the
            // `import()`s that reach them, so a page loads the schemas its own
            // code reaches and no others. `framework-lazy` is split the same way,
            // because one of its modules (`types/src/spec-report.ts`) imports a
            // report schema, and as one chunk it handed that to every page.
            //
            // ⛔ No `entriesAwareMergeThreshold`: merging the small pieces by size
            // (40,000) put a module the entry chunk imports beside one that
            // imports the entry chunk, a new chunk cycle.
            { name: 'vendor-objectstack-lazy', test: VENDOR_OBJECTSTACK_TEST, priority: 81, entriesAware: true },
            { name: 'framework-lazy', test: /[\\/]packages[\\/](core|react|types)[\\/]/, priority: 79, entriesAware: true },
            { name: 'ui-components-lazy', test: /[\\/]packages[\\/](components|fields)[\\/]/, priority: 79 },
            { name: 'infrastructure-lazy', test: /[\\/]packages[\\/](auth|permissions|tenant)[\\/]/, priority: 79 },
            // Plugins — one chunk per plugin so dynamic imports cleave cleanly.
            { name: 'plugin-grid', test: /[\\/]packages[\\/]plugin-grid[\\/]/, priority: 70 },
            { name: 'plugin-form', test: /[\\/]packages[\\/]plugin-form[\\/]/, priority: 70 },
            { name: 'plugin-view', test: /[\\/]packages[\\/]plugin-view[\\/]/, priority: 70 },
            { name: 'plugins-views', test: /[\\/]packages[\\/]plugin-(detail|list)[\\/]/, priority: 70 },
            { name: 'plugin-dashboard', test: /[\\/]packages[\\/]plugin-dashboard[\\/]/, priority: 70 },
            { name: 'plugin-report', test: /[\\/]packages[\\/]plugin-report[\\/]/, priority: 70 },
            { name: 'plugin-map', test: /[\\/]packages[\\/]plugin-map[\\/]/, priority: 70 },
            { name: 'plugin-charts', test: /[\\/]packages[\\/]plugin-charts[\\/]/, priority: 70 },
            { name: 'plugin-gantt', test: /[\\/]packages[\\/]plugin-gantt[\\/]/, priority: 70 },
            { name: 'plugin-markdown', test: /[\\/]packages[\\/]plugin-markdown[\\/]/, priority: 70 },
            { name: 'plugin-timeline', test: /[\\/]packages[\\/]plugin-timeline[\\/]/, priority: 70 },
            { name: 'plugin-tree', test: /[\\/]packages[\\/]plugin-tree[\\/]/, priority: 70 },
            { name: 'plugin-timesheet', test: /[\\/]packages[\\/]plugin-timesheet[\\/]/, priority: 70 },
            { name: 'plugin-calendar', test: /[\\/]packages[\\/]plugin-calendar[\\/]/, priority: 70 },
            { name: 'plugin-kanban', test: /[\\/]packages[\\/]plugin-kanban[\\/]/, priority: 70 },
            //
            // ## The form and view helpers stay out of their plugin chunks
            //
            // The console shell is eager and imports pure helpers through
            // `@object-ui/plugin-form/core`, `@object-ui/plugin-view/core` and
            // `@object-ui/plugin-detail/core`.
            // Left to the `plugin-form` / `plugin-view` groups above, those
            // modules would be co-tenants of the renderers and pull each whole
            // chunk back into every first load, the mechanism the chatbot group
            // below names. Each group takes exactly the modules its `core.ts`
            // reaches inside its package, for the reason `types-zod` above gives
            // for `includeDependenciesRecursively: false`. ⛔ A module added to a
            // `core.ts` closure belongs in its list.
            {
              name: 'plugin-form-core',
              test: /[\\/]packages[\\/]plugin-form[\\/]src[\\/](core|autoLayout|sanitize|deriveMasterDetail|schemaDefaults|sectionGroups|fieldGroups|initialFieldFocus|formOwnerLineContext|formCompanyFieldContext|formSaveQuestionContext|createKeepsField|fieldWriteGate|stateMachineOptions|recordFormStamp|requiredRecordId|recordPointerPair|occSave)\.tsx?$/,
              priority: 71,
              includeDependenciesRecursively: false,
            },
            {
              name: 'plugin-view-core',
              test: /[\\/]packages[\\/]plugin-view[\\/]src[\\/](core|recordSurface|config[\\/]view-config-utils)\.tsx?$/,
              priority: 71,
              includeDependenciesRecursively: false,
            },
            {
              name: 'plugin-detail-core',
              test: /[\\/]packages[\\/]plugin-detail[\\/]src[\\/](core|autoLayout|relatedListCompact|relatedListSort|relatedParentScope|queueClaim|ConcurrentUpdateDialog|useDetailTranslation|recordFieldAccess|useRecordEditable|useRelatedCounts|fieldChangeText|companyChange|comments[\\/]recordCounts|renderers[\\/](recordActivityFeed|connectedAppActor|fieldValuePlainText)|synth[\\/](relatedListEntry|relatedArrangement|buildDefaultPageSchema))\.tsx?$/,
              priority: 71,
              includeDependenciesRecursively: false,
            },
            // The grid's `/core` (objectstack#36820): the design mode's
            // staged-arrangement provider, which `ConsoleLayout` mounts around
            // every page. Same reason as the three above; without this group
            // the two modules ride in `plugin-grid` and pull the whole grid
            // into every first load. The compact row classes the eager
            // `row-table` block reads (objectstack#41645) ride here too.
            {
              name: 'plugin-grid-core',
              test: /[\\/]packages[\\/]plugin-grid[\\/]src[\\/](core|stagedActionLayout|objectGridCompactRow)\.tsx?$/,
              priority: 71,
              includeDependenciesRecursively: false,
            },
            //
            // ## The chatbot's side-effect-free half stays out of its chunk (objectui#13410)
            //
            // The console shell is eager and imports the agent catalog hook and a
            // few pure parsers through `@object-ui/plugin-chatbot/core`. Left to
            // the `plugin-chatbot` group below, those modules would be co-tenants
            // of the chat UI and pull the whole chunk back into every first load,
            // the co-tenancy mechanism objectui#6680 records further down. This
            // group takes exactly the modules `src/core.ts` re-exports from, so
            // `plugin-chatbot` is reached only through the lazy chat surfaces.
            // `includeDependenciesRecursively: false` for the reason `types-zod`
            // above gives. ⛔ A module added to `core.ts` belongs in this list.
            // `hitlContinuation` and `chat/questionSkip` were re-exported without
            // being listed, and that put `plugin-chatbot` and `plugin-markdown`
            // back into every first load (objectstack#37572). The eager-closure
            // gate now fails when either chunk is eager
            // (`evaluateLazyChatChunks` in `scripts/check-eager-closure-budget.mjs`).
            {
              name: 'plugin-chatbot-core',
              test: /[\\/]packages[\\/]plugin-chatbot[\\/]src[\\/](core|useAgents|agentAliases|aiUsageEvents|publishHealth|toolResultParsers|hitlContinuation|chat[\\/]questionSkip|chat[\\/]userTurn|chat[\\/]composerAttachments|chat[\\/]composerNotices|tool-display)\.tsx?$/,
              priority: 71,
              includeDependenciesRecursively: false,
            },
            { name: 'plugin-chatbot', test: /[\\/]packages[\\/]plugin-chatbot[\\/]/, priority: 70 },
            //
            // ## `vendor-markdown` claims only what the first load reaches (objectui#11854)
            //
            // The remark / rehype / micromark family. The chatbot's message
            // renderer (`streamdown`, imported statically by `plugin-chatbot`)
            // reaches most of it on every page, so this chunk is eager. Without
            // the tag the group also claimed the family members that only
            // `plugin-markdown` reaches — `rehype-highlight` with `lowlight` and
            // `highlight.js`, `rehype-slug`, `rehype-autolink-headings`,
            // `remark-github-blockquote-alert` and their helpers — and one eager
            // member made all of them eager: the objectui#11798 capture
            // mechanism, one group over. `tags: ['$initial']` is the same option,
            // for the same reason, as on `vendor-objectstack` above
            // (objectui#11101): the group claims a family member only when a
            // static import from the entry reaches it, and the rest follows its
            // importer, `plugin-markdown`'s own group, behind that plugin's lazy
            // registration and the docs reader's lazy route. The bytes are
            // recorded once, on `BASELINE` in
            // `scripts/check-eager-closure-budget.mjs`, ⛔ not here.
            //
            // ⛔ Not `includeDependenciesRecursively: false`, the flag
            // objectui#11798 measured into a chunk cycle on `vendor-charts`; the
            // tag narrows what the group claims and leaves its capture alone.
            //
            // `react-markdown` is the one member with no static path from the
            // entry that the first load still needs. `MarkdownContent` in
            // `packages/fields` imports it statically, and that widget sits in
            // the EAGER `ui-components` chunk although it is only reached through
            // `React.lazy` — the co-tenancy recorded in
            // `scripts/vite-ineffective-dynamic-imports.ts` (objectui#5325). Left
            // unclaimed, `ui-components` (priority 80) would take it by its own
            // capture, onto a budgeted line; claimed by the tagged group it
            // cannot be. So it gets a group of its own here, and its chunk loads
            // with whichever importer loads first.
            { name: 'vendor-markdown', test: /[\\/]node_modules[\\/](remark-|rehype-|micromark|mdast-|hast-|unified|unist-|vfile|bail|trough|character-entities|decode-named-character-reference|devlop|estree-|comma-separated-tokens|space-separated-tokens|property-information|html-url-attributes|zwitch)/, priority: 85, tags: ['$initial'] },
            { name: 'vendor-react-markdown', test: /[\\/]node_modules[\\/]react-markdown[\\/]/, priority: 84 },
            // Sentry — only fetched when the RUNTIME serves a DSN on
            // /api/v1/runtime/config (objectstack#12681); a deployment that
            // configured none never requests this chunk at all.
            { name: 'vendor-sentry', test: /[\\/]node_modules[\\/]@sentry[\\/]/, priority: 85 },
            // The eagerly-reached app-shell leaves that were holding declared-lazy
            // route chunks in the eager closure by CHUNK CO-TENANCY (objectui#6680).
            //
            // Measured on `b98352a15` from the emitted chunks' own module lists —
            // never from a source-level search, which cannot see this at all
            // (objectui#6681):
            //
            //   assets/MarketplacePackagePage-*.js   7,647 B gz, EAGER
            //     holds `components/SuggestedBindingsPanel.tsx` (+ its
            //     `services/suggestedBindingsApi.ts`), which
            //     `views/studio-design/StudioDesignSurface.tsx` — a barrel export the
            //     console reaches eagerly — imports STATICALLY.
            //   the Installed Apps page's chunk      1,836 B gz, EAGER
            //     held the SDUI widget module `packages/app-shell/src/index.ts`
            //     BARE-imported for its registration, which the package's
            //     `sideEffects` array named. objectui#12733 retired that page and
            //     that widget together, so the widget left this group with them.
            //
            // In both, the page itself had NO static importer: only the co-tenant
            // did, and the page's bytes rode along on every console page load while
            // `AppContent` declared it `lazy()`. `MarketplacePage.tsx` had no eager
            // co-tenant and was already lazy — the control that makes the mechanism
            // legible rather than a story about these two files.
            //
            // Isolating the co-tenants lets all three pages chunk by their own
            // (dynamic-only) reachability: eager closure 3180.2 KB -> 3171.5 KB
            // gzipped, -8,888 bytes, 48 -> 45 eager chunks, with the three per-chunk
            // ceilings unmoved.
            //
            // ⚠️ Group the CO-TENANTS, not the pages. The opposite grouping was
            // measured first: a `marketplace-routes` group over the three
            // declared-lazy pages swept the bare-imported widget module in with
            // them, so the barrel's bare import made the GROUP eager and it became an
            // attractor for 47 modules — `runtime-config.ts`,
            // `providers/MetadataProvider.tsx` and `@object-ui/plugin-form` among
            // them — emitting a 44 KB eager chunk for a net of -1,697 bytes and
            // three destroyed lazy boundaries. A group decides co-tenancy; it is
            // not a laziness declaration, and `assertLazyLinterStaysLazy` above is
            // the other half of that same lesson.
            //
            // The membership is EXPLICIT rather than a directory glob because each
            // entry is a measured fact about one module's importers, and a glob
            // would quietly enrol modules nobody weighed.
            // `scripts/vite-declared-lazy-views.ts` fails this build in BOTH
            // directions if the result drifts.
            {
              name: 'app-shell-eager-leaves',
              test: /[\\/]packages[\\/]app-shell[\\/]src[\\/](?:components[\\/]SuggestedBindingsPanel\.tsx|services[\\/]suggestedBindingsApi\.ts)$/,
              priority: 75,
            },
          ],
        },
      }
    }
  },
  test: {
    globals: true,
    environment: 'happy-dom',
    setupFiles: ['../../vitest.setup.tsx'],
    server: {
      deps: {
        inline: [/@objectstack/],
      },
    },
  },
  server: {
    port: 5180,
    proxy: {
      '/api': { target: process.env.DEV_PROXY_TARGET || 'http://localhost:3000', changeOrigin: true },
    },
  },
});
