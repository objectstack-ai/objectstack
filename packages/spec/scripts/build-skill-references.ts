// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Build Skill References
 *
 * Generates an `_index.md` file per skill that points to Zod schema source
 * files inside the consumer's `node_modules/@objectstack/spec/src/`.
 *
 * Skills do NOT bundle copies of the schemas — when a skill is installed
 * into a metadata-driven project (e.g. via skills.sh), `@objectstack/spec`
 * is always present as a dependency. Pointing at the published source files
 * keeps a single source of truth and stays version-aligned automatically.
 *
 * The script:
 * 1. Reads a declarative mapping of { skill → core zod files }
 * 2. Recursively resolves local `import … from` dependencies (so the index
 *    surfaces shared schemas an agent will need to follow)
 * 3. Writes `skills/{name}/references/_index.md` with pointers + one-line
 *    descriptions taken from each file's own MODULE doc block
 *
 * Usage:
 *   tsx scripts/build-skill-references.ts            # write
 *   tsx scripts/build-skill-references.ts --check    # verify in sync (CI); exit 1 on drift
 */

import fs from 'fs';
import path from 'path';
import { exportListDescription } from './lib/export-list';
import { findModuleDocBlock } from './lib/file-description';
import { createSink, type Owns } from './lib/generated-output';
import { PLATFORM_CATALOG_PATH, catalogProblems, renderPlatformCatalog } from './lib/platform-catalog';
import {
  SHARED_CORE_SCHEMAS,
  TRANSITIVE_ALLOWLIST,
  checkCoreEntryShape,
  checkSingleOwner,
  checkTransitiveAllowlist,
  publishedPointers,
  stripInternalIssueIds,
} from './lib/skill-map-guards';

// ── Paths ────────────────────────────────────────────────────────────────────

const REPO_ROOT = path.resolve(__dirname, '../../..');
const SPEC_SRC = path.resolve(__dirname, '../src');
const SKILLS_DIR = path.resolve(REPO_ROOT, 'skills');
const SPEC_PKG = '@objectstack/spec';

/**
 * ## The dispatch-gates declaration — the `ROOT_DIR_WATCH_HINTS` idiom (#12310)
 *
 * `scripts/pm/dispatch-gates.mjs` derives WHICH gates a card must run by matching the
 * path literals in each gate's source against the card's changed files. Every literal it
 * could recover from THIS file was an import specifier (`lib/export-list`,
 * `@objectstack/spec`, the `*.zod.ts` entries of SKILL_MAP) — none of them a repo path —
 * plus the emitted-surface string below, which reaches the 9 `_index.md` files this
 * generator writes and nothing else. `SKILLS_DIR` resolves to a bare single-segment word
 * that `hintCovers` REFUSES as too generic. So #12310 measured this gate as one no card
 * can name: the gate that keeps skill cross-references honest, scoring the same quiet
 * green for every card in the tree, `skills/**` cards included.
 *
 * ⚠️ Until #12300 there was nothing honest to write here. The real population —
 * every file inside each managed `references/` folder — collapsed to a double slash no
 * tree can hold (#12246), so the only spellable claim was the bare root. #12300 taught
 * `hintCovers` to MATCH a glob in a non-final segment instead of collapsing it, and the
 * spelling below is now live: measured at 12 of the 12 tracked reference files, 100%
 * precise and complete.
 *
 * ⛔ Only what this generator actually reads belongs here, and it reads the FOLDER, not
 * just its own output: `manageDir(refsDir, ownsReferenceEntry(refsDir))` enumerates each
 * `skills/<name>/references/` and prunes it wholesale, so hand-written notes and
 * `react-blocks.md` are inputs to the `--check` verdict too. Declaring only the
 * `_index.md` files would under-name it by three; declaring the bare `skills` root would
 * name this gate for every SKILL.md and every eval fixture it never opens — a fabricated
 * lead, which `hintCovers` prices above the silence it would cure.
 *
 * ⛔ It must be spelled as a LITERAL, not built from `SKILLS_DIR` — the hint extractor
 * reads source text, so a computed path would produce no hint and leave this gate exactly
 * as invisible. This generator carries no `--self-test` of its own, so the coupling is
 * held from the other side, in `scripts/pm/bare-root-worklist.mjs`: that file's recorded
 * verdict for this row carries a LIVENESS and PRECISION pin over the live corpus, and
 * reds if this declaration ever over-names or goes dead. A declaration that can drift
 * from the scan is worse than none — it replaces a silent gate with a lying one.
 */
export const ROOT_DIR_WATCH_HINTS = ['skills/*/references/**'];

const CHECK = process.argv.includes('--check');
const { emit, manageDir, flush } = createSink({ check: CHECK, repoRoot: REPO_ROOT });

// ── Skill → Zod file mapping ────────────────────────────────────────────────
// Paths are relative to packages/spec/src/ (category/file.zod.ts)

const SKILL_MAP: Record<string, string[]> = {
  'objectstack-data': [
    'data/field.zod.ts',
    'data/object.zod.ts',
    'data/validation.zod.ts',
    'data/hook.zod.ts',
    'data/datasource.zod.ts',
    'data/seed.zod.ts',
    'security/permission.zod.ts',
  ],
  'objectstack-query': [
    'data/query.zod.ts',
    'data/filter.zod.ts',
    'data/date-macros.zod.ts',
  ],
  'objectstack-ai': [
    'ai/agent.zod.ts',
    'ai/tool.zod.ts',
    'ai/skill.zod.ts',
    'ai/model-registry.zod.ts',
    'ai/knowledge-source.zod.ts',
    // The schema behind the `solution_design` built-in skill the body's
    // built-in-skills table names. Taught, never advertised until now.
    'ai/solution-blueprint.zod.ts',
    // `conversation`, `mcp`, `embedding`, `knowledge-document` and `usage`
    // left this list: the body teaches none of them, and three had zero
    // consumers outside packages/spec. An index entry is a POINTER, and
    // pointing at a schema the body cannot help with is the defect — the
    // schemas keep existing and stay importable. `embedding` is still
    // published here as a transitive dep, because `knowledge-source.zod.ts`
    // composes `EmbeddingModelSchema`: that pointer is reachable from the
    // authorable face, which is exactly the test the other four fail.
  ],
  'objectstack-api': [
    'api/endpoint.zod.ts',
    'api/auth.zod.ts',
    'api/realtime.zod.ts',
    // `api/rest-server.zod.ts` left this list: the SKILL.md never teaches it.
    // Nothing in the skill's authored markdown names the file, `RestServerConfig`
    // or any of its sub-configs, or the words "rest server", while every other
    // core entry here is reachable from the body by at least one exported name.
    // An index entry is a POINTER, and pointing at a schema the body cannot help
    // with sends an agent into `node_modules` for a lesson that does not exist.
    // The schema keeps existing and stays importable; only the false promise goes.
    'api/websocket.zod.ts',
    'api/errors.zod.ts',
    'api/batch.zod.ts',
    'api/versioning.zod.ts',
  ],
  'objectstack-automation': [
    'automation/flow.zod.ts',
    'automation/time-relative-trigger.zod.ts',
    'automation/approval.zod.ts',
    // `automation/state-machine.zod.ts` left this list: ADR-0020 retired that
    // shape AS A RECORD-LIFECYCLE DECLARATION (the top-level `workflow` type
    // and `object.stateMachines` are both gone), and a record's legal
    // transitions are now a `state_machine` VALIDATION RULE — `data/validation`
    // below, already the correct destination. The file's one surviving door
    // was `ai/agent.zod.ts`'s `lifecycle`, an objectstack-ai door that index
    // reached transitively; advertising it here pointed automation authors at a
    // shape the platform deliberately removed from their surface. That door
    // was tombstoned at #21320 and the file deleted with it, so neither index
    // names it now.
    'automation/execution.zod.ts',
    'automation/webhook.zod.ts',
    'automation/node-executor.zod.ts',
    // The per-node-type `config` shapes the body teaches and the index did not
    // name: screen `fields` and the ADR-0031 loop/parallel/try_catch containers
    // reach `builtin-node-config`, `NotifyConfigSchema` and the `http`
    // `timeoutMs` reach `io-node-config`.
    'automation/builtin-node-config.zod.ts',
    'automation/io-node-config.zod.ts',
    'data/validation.zod.ts',
  ],
  'objectstack-ui': [
    'ui/view.zod.ts',
    'ui/app.zod.ts',
    'ui/dashboard.zod.ts',
    'ui/chart.zod.ts',
    'ui/action.zod.ts',
    'ui/page.zod.ts',
    'ui/widget.zod.ts',
    'ui/component.zod.ts',
    'ui/report.zod.ts',
    // 'ui/theme.zod.ts' — retired whole at #10485 (ADR-0049).
    'ui/dataset.zod.ts',
  ],
  'objectstack-platform': [
    // project setup (was objectstack-quickstart)
    // The body's main subject: it teaches `defineStack()` and names
    // `ObjectStackDefinitionSchema`, `ObjectStackDefinition`,
    // `ObjectStackDefinitionInput` and `ObjectStack` in its own prose, while the
    // catalog had no pointer to the file that declares them. Taught, never
    // advertised -- the other direction of the same rule.
    'stack.zod.ts',
    'kernel/manifest.zod.ts',
    'data/datasource.zod.ts',
    'data/seed.zod.ts',
    // plugin development (was objectstack-plugin)
    'kernel/plugin.zod.ts',
    'kernel/context.zod.ts',
    'kernel/service-registry.zod.ts',
    // Lifecycle events: no Zod surface — the registry is the
    // IPluginLifecycleEvents interface (src/contracts/plugin-lifecycle-events.ts),
    // covered by the skill's hand-written references/plugin-hooks.md.
    'kernel/plugin-capability.zod.ts',
    'kernel/plugin-loading.zod.ts',
    'kernel/metadata-plugin.zod.ts',
  ],
  'objectstack-i18n': [
    'system/translation.zod.ts',
    'ui/i18n.zod.ts',
  ],
  'objectstack-formula': [
    'shared/expression.zod.ts',
    // `data/date-macros.zod.ts` left this list: it is objectstack-query's, and
    // both bodies say so — view list filters are not a CEL surface, and the
    // token list lives in objectstack-query's `rules/filters.md`. One schema
    // file, one owning package; see SHARED_CORE_SCHEMAS for the three the map
    // deliberately shares and why.
  ],
};

// ── Import resolver ──────────────────────────────────────────────────────────

function extractLocalImports(filePath: string): string[] {
  const content = fs.readFileSync(filePath, 'utf-8');
  const imports: string[] = [];
  const dir = path.dirname(filePath);
  // Match `import … from '<relative>'`, tolerating a multi-line import clause.
  // The clause between `import` and `from` never contains a `;`, quote, or `(`,
  // so excluding those keeps the non-greedy span from bridging across a
  // statement boundary, a side-effect import (`import './x'`), or a dynamic
  // `import(...)` into the wrong specifier. A plain `.` (the old pattern) does
  // not cross newlines, so multi-line named imports were silently dropped.
  const re = /^import\b[^;'"()]*?\bfrom\s*['"](\.[^'"]+)['"]/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    const importSpec = match[1];
    let resolved = path.resolve(dir, importSpec);
    // ESM specifiers may carry a `.js` extension that maps to a `.ts` source
    // (`./types.js` → `./types.ts`); otherwise append `.ts` for an
    // extensionless local specifier. Blindly appending `.ts` turned `.js`
    // imports into a non-existent `foo.js.ts` that was then dropped.
    if (resolved.endsWith('.js')) resolved = resolved.slice(0, -3) + '.ts';
    else if (!resolved.endsWith('.ts')) resolved += '.ts';
    if (fs.existsSync(resolved)) {
      imports.push(path.relative(SPEC_SRC, resolved));
    }
  }
  return imports;
}

/**
 * Transitive closure of a skill's core files.
 *
 * Only SKILL_MAP entries can be `missing` — `extractLocalImports` resolves
 * against disk, so a dep that doesn't exist is never queued. A dangling entry
 * is therefore an authoring bug in SKILL_MAP, not a spec change to absorb, and
 * the caller fails on it: silently dropping the pointer is how the skill ends
 * up advertising a schema it no longer references (`data/dataset.zod.ts`
 * lingered here for a year after #1620 renamed it to `data/seed.zod.ts`).
 */
function resolveAll(entryFiles: string[]): { files: string[]; missing: string[] } {
  const visited = new Set<string>();
  const missing: string[] = [];
  const queue = [...entryFiles];
  while (queue.length > 0) {
    const rel = queue.shift()!;
    if (visited.has(rel)) continue;
    const abs = path.resolve(SPEC_SRC, rel);
    if (!fs.existsSync(abs)) {
      missing.push(rel);
      continue;
    }
    visited.add(rel);
    for (const dep of extractLocalImports(abs)) {
      if (!visited.has(dep)) queue.push(dep);
    }
  }
  // Skill pointers name `src/**/*.zod.ts` sources only. The published package's
  // `files` allowlist ships every one of them plus a short, file-by-file list of
  // zod-free neighbours they import (the #40029 enum twins and helper modules),
  // and nothing else of src/ — a pointer to any other src file 404s in a
  // consumer's node_modules (#skills-review: lazy-schema.ts, visibility.ts,
  // public-auth-features.ts all leaked through transitive imports). A neighbour
  // is reached by following its `*.zod.ts` file's import, so it is never listed
  // either. Traverse through non-pointer files (they may import shipping ones)
  // but never list them.
  const shipped = [...visited].filter((rel) => rel.endsWith('.zod.ts'));
  return { files: shipped.sort(), missing };
}

// ── Module description extractor ─────────────────────────────────────────────

/**
 * The pointer row's one-line description: the first sentence of the module's
 * OWN doc block, or `Exports: …` when the module has none.
 *
 * WHICH block that is comes from the shared `findModuleDocBlock()` — the same
 * selector `build-docs.ts` uses, imported rather than restated so one rule
 * serves both surfaces. This generator used to take the first doc block
 * anywhere in the file: a rule about ORDERING, not about descriptions, so
 * whichever declaration sat nearest the top donated its comment to a
 * customer-facing page (`system/translation.zod.ts` published the comment on
 * its private `TRANSLATION_HISTORY` const). `check:skill-refs` cannot see that
 * — it compares the artifact against the generator, which reproduced the wrong
 * block faithfully.
 *
 * A module with no doc block of its own falls through to the export list
 * rather than refusing: that line states a true fact about the file, where the
 * wrong block asserted a false one about its subject.
 *
 * WHICH exports that line may name is `exportListDescription()`'s rule, and it
 * lives beside this one in `lib/` for the same reason (#12201): the list used
 * to rank by source order with no notion of authorable surface, so three rows
 * headlined `DEPRECATED_APPROVER_TYPES`, `CORE_PLUGIN_TYPES` and friends —
 * machine vocabulary, published to a surface whose job is to teach an agent
 * what it may author. `check:skill-refs` could not see that either; it compares
 * the artifact against this generator, which ranked faithfully.
 */
function extractDescription(filePath: string): string {
  const content = fs.readFileSync(filePath, 'utf-8');
  const moduleBlock = findModuleDocBlock(content);
  if (moduleBlock !== null) {
    const lines = moduleBlock
      .split('\n')
      .map((line) => line.replace(/^\s*\*\s?/, '').trim())
      .filter((line) => line && !line.startsWith('@') && !line.startsWith('```'));
    const firstLine = lines[0];
    if (firstLine && firstLine.length > 5) {
      const clean = firstLine.replace(/^#+\s*/, '');
      const sentence = stripInternalIssueIds(clean.split(/\.\s/)[0]);
      return sentence.length > 120 ? sentence.slice(0, 117) + '...' : sentence;
    }
  }
  return stripInternalIssueIds(exportListDescription(content) ?? '');
}

// ── Index generator ──────────────────────────────────────────────────────────

function pointerPath(rel: string): string {
  return `node_modules/${SPEC_PKG}/src/${rel}`;
}

function generateIndex(skillName: string, coreFiles: string[], allFiles: string[]): string {
  const coreSet = new Set(coreFiles);
  const lines: string[] = [
    `# ${skillName} — Schema References`,
    '',
    '> **Auto-generated** — do not edit. Maintainers regenerate this in the',
    `> framework repo with \`pnpm --filter ${SPEC_PKG} run gen:skill-refs\``,
    '> (not runnable in an installed app).',
    '',
    `Schemas live in the published \`${SPEC_PKG}\` package. Read them directly`,
    'from `node_modules` — there is no local copy in the skill bundle.',
    '',
    '## Core schemas',
    '',
  ];

  for (const f of allFiles.filter((f) => coreSet.has(f))) {
    const desc = extractDescription(path.resolve(SPEC_SRC, f));
    lines.push(`- \`${pointerPath(f)}\`${desc ? ` — ${desc}` : ''}`);
  }

  const deps = allFiles.filter((f) => !coreSet.has(f));
  if (deps.length > 0) {
    lines.push('', '## Transitive dependencies', '');
    for (const f of deps) {
      const desc = extractDescription(path.resolve(SPEC_SRC, f));
      lines.push(`- \`${pointerPath(f)}\`${desc ? ` — ${desc}` : ''}`);
    }
  }

  lines.push(
    '',
    '## How to read these',
    '',
    `1. The schemas are runtime Zod definitions. Use \`Read\` on the absolute`,
    `   path under \`node_modules/${SPEC_PKG}/src/\` to inspect field shapes,`,
    `   \`.describe()\` text, enums, and refinements.`,
    `2. TypeScript types: \`import type { … } from '${SPEC_PKG}'\` (or the`,
    '   matching subpath export).',
    '3. Runtime values: import from the **matching subpath** shown in the',
    `   schema's directory (\`'${SPEC_PKG}/data'\`, \`'${SPEC_PKG}/ai'\`, …).`,
    '   The root barrel re-exports the common factories, but not every symbol —',
    '   when in doubt, use the subpath.',
    '',
  );

  return lines.join('\n');
}

// ── Managed scope ────────────────────────────────────────────────────────────

/**
 * Which paths under a skill's `references/` folder this generator owns — i.e.
 * would delete and rewrite on a real run, and must therefore flag as stale
 * under `--check`.
 *
 * The folder is only *partially* ours: `react-blocks.md` is written by
 * build-react-blocks-contract.ts and hand-written notes are allowed, so both
 * are left alone. Subfolders and loose `*.zod.ts` are leftovers from the
 * retired bundled-schema layout (skills used to carry copies of the schemas);
 * we still sweep them so an old checkout converges.
 */
function ownsReferenceEntry(refsDir: string): Owns {
  return (abs) => {
    const rel = path.relative(refsDir, abs);
    if (!rel || rel.startsWith('..')) return false;
    if (rel.includes(path.sep)) return true; // inside a subfolder → wiped wholesale
    return rel === '_index.md' || rel.endsWith('.zod.ts');
  };
}

// ── Main ─────────────────────────────────────────────────────────────────────

function main() {
  console.log('🔗 Building skill schema reference indexes...\n');
  // Map-level guards run before any file is read: they ask questions of the
  // authored config that the artifact-vs-generator comparison structurally
  // cannot (see lib/skill-map-guards.ts).
  const problems: string[] = [
    ...checkCoreEntryShape(SKILL_MAP),
    ...checkSingleOwner(SKILL_MAP, SHARED_CORE_SCHEMAS),
  ];
  let totalSkills = 0;

  // The allowlist guard asks whether each declared row exists on disk, never
  // whether the closure reaches it — see TRANSITIVE_ALLOWLIST for why a row is
  // a declaration and not a filter.
  const existsInSpecSrc = (rel: string): boolean => fs.existsSync(path.resolve(SPEC_SRC, rel));
  problems.push(...checkTransitiveAllowlist(SKILL_MAP, TRANSITIVE_ALLOWLIST, existsInSpecSrc));

  for (const [skillName, coreFiles] of Object.entries(SKILL_MAP)) {
    const skillDir = path.resolve(SKILLS_DIR, skillName);
    if (!fs.existsSync(skillDir)) {
      problems.push(`${skillName} → no such skill directory under skills/`);
      continue;
    }

    console.log(`📦 ${skillName}`);
    const { files: resolved, missing } = resolveAll(coreFiles);
    for (const m of missing) problems.push(`${skillName} → ${m} (no such file under packages/spec/src)`);

    // A package that declares a transitive allowlist publishes its core files
    // plus exactly those declared pointers, each on existence rather than on
    // reachability; one that declares none publishes the whole closure, as
    // before. See TRANSITIVE_ALLOWLIST for why the constraint is a hand-authored
    // list and not a rule over the import graph.
    const allFiles = publishedPointers(coreFiles, resolved, TRANSITIVE_ALLOWLIST[skillName], existsInSpecSrc);
    console.log(`   ${coreFiles.length} core + ${allFiles.length - coreFiles.length} deps`);

    const refsDir = path.resolve(skillDir, 'references');
    manageDir(refsDir, ownsReferenceEntry(refsDir));
    emit(path.resolve(refsDir, '_index.md'), generateIndex(skillName, coreFiles, allFiles));
    totalSkills += 1;
  }

  // The platform catalog (lib/platform-catalog.ts): the one page that tells a
  // metadata-app project what the platform already ships. Its skill,
  // objectstack-project, has no SKILL_MAP entry (it teaches process, not a
  // schema), so its `references/` folder is managed for this ONE file and
  // nothing else — a hand-written note beside it is left alone, and no
  // `_index.md` is claimed there. The names on the page come from the
  // contract package; the hand-written rows are refused before emit when one
  // names an object, token or domain the package does not declare.
  const catalogProblemList = catalogProblems();
  const catalogAbs = path.resolve(REPO_ROOT, PLATFORM_CATALOG_PATH);
  manageDir(path.dirname(catalogAbs), (abs) => path.resolve(abs) === catalogAbs);
  if (catalogProblemList.length === 0) emit(catalogAbs, renderPlatformCatalog());

  flush({
    surface: 'skills/*/references/_index.md and the platform catalog',
    regenerate: '  pnpm --filter @objectstack/spec gen:skill-refs\n  git add skills',
    guard: () => {
      // A dangling SKILL_MAP entry drops a schema pointer from a shipped skill.
      // Dropping it quietly is what this generator used to do; fail instead, in
      // both modes — the map is authored config, so this is always a bug in it.
      if (problems.length) {
        return (
          `SKILL_MAP is out of sync with packages/spec/src:\n\n` +
          problems.map((p) => `  - ${p}`).join('\n') +
          `\n\n  Fix the mapping in ${path.relative(REPO_ROOT, __filename)} — point it at the\n` +
          `  schema's current path, or drop the entry if the concept is gone.`
        );
      }
      if (catalogProblemList.length) {
        return (
          `The platform catalog's hand-written rows disagree with packages/spec/src:\n\n` +
          catalogProblemList.map((p) => `  - ${p}`).join('\n') +
          `\n\n  Fix the rows in packages/spec/scripts/lib/platform-catalog.ts — a row names only\n` +
          `  what the contract package declares.`
        );
      }
      // Nothing emitted means nothing compared; "no drift" would read as green.
      if (totalSkills === 0) return `No skills found under ${path.relative(REPO_ROOT, SKILLS_DIR)} — nothing to generate.`;
      return null;
    },
  });
}

main();
