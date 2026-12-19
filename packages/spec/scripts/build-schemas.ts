// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Force eager Zod construction so lazySchema() Proxies resolve immediately —
// JSON Schema generation walks `_def` recursively and needs real schemas, not
// lazy stubs. See packages/spec/src/shared/lazy-schema.ts.
process.env.OS_EAGER_SCHEMAS = '1';

import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { z } from 'zod';
import { schemaNameFromExportKey } from './lib/schema-name';
import {
  collapsedEmitCount,
  findDefKeyCollisions,
  findSelfAliasedDefKeys,
  formatDefKeyCollisions,
  type EmittedDef,
} from './lib/def-key-collisions';
import {
  RENAMED_DEFS,
  carryAuthorableKey,
  checkRenameBaselineCollisions,
  checkRenameTable,
} from './lib/renamed-defs';
// The Zod-graph walkers the authorable-surface reachability BFS runs on. Extracted
// at #5317 so the pipe-direction rule (#4488) is assertable without running the
// whole generator — see scripts/zod-graph.test.ts.
import { zodChildSchemas, zodShapeOf } from './lib/zod-graph';
// The never-published ratchet (#16431). Sibling of the disappearance ratchet
// below, and deliberately a different domain: that one guards "was published,
// stopped being published", this one guards "never was published". Its module
// header is the authority on why one cannot see the other.
import {
  UNEMITTED_BASELINE_FILE,
  checkUnemittedSchemas,
  countByCause,
  causeOf,
  hasUnemittedProblems,
  ledgerKey,
  readUnemittedBaseline,
  type UnemittedSkip,
} from './lib/unemitted-schemas';
import {
  UNPROJECTABLE_BRANCHES_KEY,
  auditUnprojectableBranchRecord,
  projectByPruningUnionBranches,
  type BranchProjection,
  type PrunedBranch,
} from './lib/union-branch-projection';
// The closed list of refinements this generator DOES publish (#18670 item 2).
// The ratchet below measures against this same override, so a rule the list
// emits leaves the ledger and a rule it does not emit stays in it — see the
// module header for why the two halves must not be read against each other.
import { projectPublishedJsonSchema } from './lib/refinement-projection';
// The dropped-refinement ratchet (#18670). The mirror image of the branch
// pruning above, and deliberately its own module for the same reason: the
// pruner guards a projection NARROWER than the Zod type, this one the direction
// nothing guarded at all — a projection WIDER than it, which is the direction an
// author's validator says yes in and the runtime says no.
import {
  DROPPED_REFINEMENTS_BASELINE_FILE,
  checkDroppedRefinements,
  collectDroppedRefinements,
  hasDroppedRefinementProblems,
  readDroppedRefinementsBaseline,
  type RefinementCensusEntry,
} from './lib/dropped-refinements';
// Who owns what under json-schema/. This generator shares that directory with
// gen:openapi, and used to clear it by deleting the directory itself (#5371).
import {
  FOREIGN_JSON_SCHEMA_ARTIFACTS,
  clearOwnedOutputs,
} from './lib/json-schema-out-dir';
// The ONE write point for `json-schema/`'s freshness stamp (#16175). Imported
// from the module that also READS it, because a digest written by one function
// and compared by another is a comparison that means nothing the day they drift.
import { recordSchemaStamp } from '../../../scripts/check-regen-pending.mjs';
import {
  AUTHORABLE_SURFACE_DIR_NAME,
  SCHEMA_MANIFEST_DIR_NAME,
  aggregateCategoryShards,
  authorableSurfaceShardTexts,
  describeGitFailure,
  readShardedKeysAtRev,
  schemaManifestShardTexts,
  serializeShard,
  writeShards,
  type GitRun,
  type ShardArrayField,
} from './lib/sharded-artifacts';
// The #4666 default-value ratchet: what an author gets when they OMIT a key.
// Its own module because the fingerprint's normalisation rules — and the
// direction-B boundary that keeps constraints out of them — are assertable
// without running the whole generator (scripts/authorable-defaults.test.ts).
import {
  AUTHORABLE_DEFAULTS_DIR_NAME,
  authorableDefaultsShardTexts,
  authorisingMajors,
  authoriseDefaultChanges,
  carryDefaultsThroughRenames,
  collectAuthorableDefaults,
  diffAuthorableDefaults,
  parseDefaultEntries,
  readProtocolMajorAtRev,
} from './lib/authorable-defaults';
import { DEFAULT_CHANGES_BY_MAJOR } from './lib/default-changes';
// The nested half of check (b2)'s question (#17969). Its own module because the
// nested view must stay reachable from nothing that EMITS — recursing the
// `currentKeys` walk three lines below would publish 14,376 nested keys into
// `authorable-surface/**` — and because a resolution rule is assertable without
// running the whole generator (scripts/nested-authorable-keys.test.ts).
import {
  isNestedAuthorableKey,
  isRetiredJsonSchemaNode,
  nestedAuthorableKeyState,
  type NestedAuthorableKeyState,
} from './lib/nested-authorable-keys';
import { RETIRED_DEFS_BY_MAJOR, RETIRED_KEYS_BY_MAJOR } from '../src/migrations/registry';
// Where a registration is WRITTEN, as distinct from where it is read above: the
// two tables are generated from one file per entry, and the generator's own
// naming rule is what every remedy below prints (see `entryFileOf`).
import { ENTRIES_DIR, KINDS, shardNameFor, type Kind } from './build-migration-registry';
import {
  getMetadataTypeSchema,
  listMetadataTypeSchemaTypes,
  listUnregisteredKindSchemaTypes,
} from '../src/kernel/metadata-type-schemas';
// Check (c) proof 4's evidence (#18301): the `guidance` / `guidanceSets` tables
// `strictObject` records at CONSTRUCTION, which is the only place a key removed
// from a shape still has its prescription written down. Read here rather than
// re-derived, because a second reading of the same tables is a second thing to
// keep in step — and `keySetMatches` is, by its own docblock, the one place set
// membership is decided.
import {
  strictObjectDeclarations,
  type StrictObjectDeclaration,
} from '../src/shared/strict-object';
import { keySetMatches } from '../src/shared/suggestions.zod';
import * as AI from '../src/ai';
import * as API from '../src/api';
// [#18576] `./api-assembled` is a SPLIT entry of the API protocol
// (`lib/split-entries.ts`): its declarations are `api` schemas published from
// another import path, so they are walked as part of `API` below and their
// JSON Schema ids stay `api/<Name>`.
import * as ApiAssembled from '../src/api-assembled';
import * as Automation from '../src/automation';
import * as Contracts from '../src/contracts';
import * as Data from '../src/data';
import * as Identity from '../src/identity';
import * as Integration from '../src/integration';
import * as Kernel from '../src/kernel';
import * as Marketplace from '../src/marketplace';
import * as QA from '../src/qa';
import * as Security from '../src/security';
import * as Shared from '../src/shared';
import * as Studio from '../src/studio';
import * as System from '../src/system';
import * as UI from '../src/ui';

// Root index no longer re-exports namespaces (removed for tree-shaking — see
// packages/spec/src/index.ts). Build subpath-by-subpath instead so every
// category folder under json-schema/ gets populated.
const Protocol: Record<string, Record<string, unknown>> = {
  AI, API: { ...API, ...ApiAssembled }, Automation, Contracts, Data, Identity, Integration,
  Kernel, Marketplace, QA, Security, Shared, Studio, System, UI,
};

/** The package root — every generated artifact below is resolved from here. */
const PKG_DIR = path.resolve(__dirname, '..');

const OUT_DIR = path.resolve(PKG_DIR, 'json-schema');
// Ratchet manifest: the committed record of every schema key this script has
// ever emitted. json-schema/ itself is a gitignored build artifact, so this
// directory is the durable "last time" — see the disappearance check below
// (#2978). Sharded by category since #5837: the ratchet reads the WHOLE
// directory as one set, so its semantics are byte-for-byte the old ones and only
// the merge surface changed. See scripts/lib/sharded-artifacts.ts.
const MANIFEST_DIR = path.resolve(__dirname, `../${SCHEMA_MANIFEST_DIR_NAME}`);
// Three modes, one code path:
//
//   (default)       `gen:schema` — regenerate json-schema/ and, when they are
//                   behind, the two committed PROJECTIONS of this source:
//                   json-schema.manifest/ and authorable-surface/.
//   `--check`       `check:authorable-surface` — verify both snapshots without
//                   rewriting either, so CI fails on an uncommitted ADDITION too
//                   (the write and check paths share the same code — same
//                   discipline as build-docs.ts). "Without rewriting" is
//                   load-bearing: a check that repairs what it detects can never
//                   report it, and it silently edits the tree of whoever ran it
//                   (#4711).
//   `--update-base` `gen:authorable-surface-base` — the ONLY mode that writes the
//                   deletion gate's in-tree ANCHOR, authorable-surface.base.json.
//                   See the flag's own comment below (#5358).
const CHECK = process.argv.includes('--check');
// `--update-base` re-anchors the in-tree baseline `authorable-surface.base.json`.
// It is a MODE OF ITS OWN, and nothing else writes that file — not `--check`, not
// a plain `gen:schema`, not the `pnpm build` that runs `gen:schema` as its first
// step (#5358).
//
// Why the anchor is different in kind from this script's other two artifacts.
// `json-schema.manifest/` and `authorable-surface/` are projections of
// the source being built: regenerating them is always right, and their diff is
// the change under review. The anchor is not a projection of anything local — it
// is a snapshot of an UPSTREAM commit, the baseline the #4650 deletion gate
// compares against precisely because the commit under test cannot rewrite it.
// Refreshing it on every build made that guarantee conditional on nobody ever
// running a build: three independent reports (#4990, #5155, #5660) each did a
// `pnpm --filter '<pkg>^...' build` for an unrelated package, found the anchor
// rewritten in `git status`, and caught it only by reading the diff by hand — one
// of them net −110 keys, exactly the batch #4988/#5321 had just retired. Anchored
// forward, the gate can no longer see that retirement, and BOTH states are green,
// so nothing anywhere reports it. A `git add -A` is all it takes.
//
// So the anchor moves only when a human types this flag, and the move is then the
// whole content of a reviewed diff rather than a rider on somebody else's PR.
// Staleness stays what it always was — not an error (see the anchor block near
// the end of this file): the gate proves the anchor AUTHENTIC, never current.
const UPDATE_BASE = process.argv.includes('--update-base');
if (CHECK && UPDATE_BASE) {
  console.error(
    `\n❌ --check and --update-base are mutually exclusive.\n\n` +
      `   --check is a verification: it reports and never writes (#4711). --update-base is the\n` +
      `   deliberate re-anchoring of authorable-surface.base.json (#5358). A run that did both\n` +
      `   would be a check that repairs what it detects, which can never report it.`,
  );
  process.exit(1);
}

/**
 * The ONE command that (re)writes the in-tree anchor (#5358). Every prescription
 * about that file names this and nothing else — a message that still said
 * `gen:schema` would send the reader to a command that no longer touches it.
 *
 * Declared up here, above the mode's own refusals, because the earliest of them
 * runs before this file has read a single schema (#5370).
 */
const REANCHOR_COMMAND = 'pnpm --filter @objectstack/spec gen:authorable-surface-base';

/**
 * The path git itself reports for `$GIT_DIR/MERGE_HEAD`, or null when this is not
 * a git repository at all (an image-build stage, an unpacked tarball).
 *
 * Asked of git rather than assembled by hand: in every linked worktree — which
 * AGENTS.md §11 requires every agent in this repo to work in — `.git` is a FILE,
 * and the real per-worktree MERGE_HEAD lives under `.git/worktrees/<name>/`. A
 * literal `.git/MERGE_HEAD` finds nothing there, so the hand-built path would
 * leave this guard dead in exactly the checkouts the repo tells people to use.
 */
function mergeHeadPath(cwd: string): string | null {
  const probe = spawnSync('git', ['rev-parse', '--git-path', 'MERGE_HEAD'], {
    cwd,
    encoding: 'utf-8',
    timeout: 60_000,
  });
  if (probe.status !== 0) return null;
  const reported = (probe.stdout ?? '').trim();
  // Relative to cwd inside a main worktree, absolute inside a linked one.
  return reported ? path.resolve(cwd, reported) : null;
}

// ── Re-anchoring mid-merge resolves the WRONG baseline (#5370) ────────
//
// `resolveSurfaceBase()` anchors on `merge-base(HEAD, origin/main)`. While a merge
// is stopped before its commit, HEAD is still the branch tip from BEFORE the
// merge, so that merge base is the branch's OLD fork point rather than the main
// tip being merged in. Re-anchoring there moves `baseRev` BACKWARDS.
//
// What makes this worth a refusal rather than a warning is that nothing else can
// catch it: the older rev is a genuine origin/main ancestor and the keys written
// are that commit's surface verbatim, so the anchor stays AUTHENTIC — the
// authenticity check, `check:authorable-surface` and the pre-commit os-regen
// guard all pass on the regressed file. The only trace is a reverse `baseRev`
// move in the diff, which is the #4650 attack shape, written by the generator
// itself. Observed on the #5312 sync relay: `baseRev` rolled from main's `1c3da1f`
// back to `5aae790`, returning the 109 keys #5321 had just retired.
//
// `scripts/regen-artifacts.mjs` states the same rule for the merge driver's side —
// "Re-anchor after the merge is committed, or not at all" — and keeps the driver
// from ever prescribing this command mid-merge. This is that sentence enforced for
// the human who types it anyway, and it refuses BEFORE the ~1600-schema
// generation, like the mutual-exclusion refusal above.
if (UPDATE_BASE) {
  const mergeHead = mergeHeadPath(path.resolve(__dirname, '..'));
  if (mergeHead && fs.existsSync(mergeHead)) {
    console.error(
      `\n❌ --update-base refuses to run mid-merge (#5370).\n\n` +
        `   MERGE_HEAD is present, so this merge has not been committed yet. The baseline this\n` +
        `   mode re-anchors on is \`merge-base(HEAD, origin/main)\`, and mid-merge HEAD is still\n` +
        `   the branch tip from before the merge — that merge base is the branch's OLD fork\n` +
        `   point, not the main tip being merged in. Re-anchoring here moves baseRev BACKWARDS,\n` +
        `   and nothing downstream reports it: the older rev is a real origin/main ancestor and\n` +
        `   its keys are that commit's surface verbatim, so the anchor stays AUTHENTIC while\n` +
        `   silently undoing whatever main had already anchored past — a retirement included.\n\n` +
        `   Commit the merge first, then re-anchor on the merged tree:\n\n` +
        `     git commit            # finish the merge\n` +
        `     ${REANCHOR_COMMAND}\n\n` +
        `   Re-anchor after the merge is committed, or not at all (scripts/regen-artifacts.mjs).`,
    );
    process.exit(1);
  }
}
const SPEC_VERSION = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf-8')).version;
const SCHEMA_BASE_URL = `https://schema.objectstack.io/v${SPEC_VERSION}`;

// Retry and delay configuration
const RETRY_DELAY_BASE_MS = 100; // Base delay in ms, multiplied by retry attempt number
const FS_SYNC_DELAY_MS = 50;     // Delay after rmSync to ensure filesystem consistency
const MAX_RETRIES = 3;            // Maximum number of retry attempts

/**
 * Synchronous sleep utility using a busy-wait loop
 * Only use for short delays in build scripts where blocking is acceptable
 * 
 * Note: This blocks the event loop and consumes CPU. For production code,
 * use async/await with setTimeout. For build scripts, this simple synchronous
 * approach is acceptable as we need to ensure filesystem operations complete
 * before proceeding.
 */
function sleepSync(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // Busy wait
  }
}

/**
 * Safely ensure directory exists with retry logic
 */
function ensureDir(dirPath: string, retries = MAX_RETRIES): void {
  for (let i = 0; i < retries; i++) {
    try {
      if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
      }
      // Verify the directory was created successfully
      if (fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory()) {
        return;
      }
    } catch (error) {
      if (i === retries - 1) {
        throw new Error(`Failed to create directory ${dirPath}: ${error}`);
      }
      // Wait a bit before retrying with exponential backoff
      const delay = RETRY_DELAY_BASE_MS * (i + 1);
      sleepSync(delay);
    }
  }
}

/**
 * Safely write file with retry logic
 */
function writeFileWithRetry(filePath: string, content: string, retries = MAX_RETRIES): void {
  for (let i = 0; i < retries; i++) {
    try {
      // Ensure the parent directory exists
      const dir = path.dirname(filePath);
      ensureDir(dir);
      
      fs.writeFileSync(filePath, content);
      return;
    } catch (error) {
      if (i === retries - 1) {
        throw new Error(`Failed to write file ${filePath}: ${error}`);
      }
      // Wait a bit before retrying with exponential backoff
      const delay = RETRY_DELAY_BASE_MS * (i + 1);
      sleepSync(delay);
    }
  }
}

// Clean THIS generator's outputs, so no stale file of ours remains — and only
// ours (#5371). `json-schema/` is shared with `gen:openapi`, which writes
// `openapi.json` there and is the last step of `pnpm build`; deleting the
// directory itself (what this block used to do) left every entry point that
// stops after `gen:schema` — `check:authorable-surface`, and therefore
// `check:generated` — with the artifact gone, and `@objectstack/rest`'s openapi
// route tests failing `expected 503 to be 200` in a package nobody had touched.
// The ownership registry and the deny-list reasoning live in
// scripts/lib/json-schema-out-dir.ts.
if (fs.existsSync(OUT_DIR)) {
  console.log(`Cleaning output directory: ${OUT_DIR}`);

  // Retries and back-off unchanged: filesystem races in CI are why they exist.
  const cleaned = clearOwnedOutputs(OUT_DIR, {
    maxAttempts: MAX_RETRIES * 2,
    retryDelayBaseMs: RETRY_DELAY_BASE_MS,
    sleep: sleepSync,
    onUnremovable: (entry, error) => {
      // Continue rather than abort — ensureDir/writeFileWithRetry will regenerate
      // over whatever is left, which is what this block did before #5371 too.
      console.warn(
        `Warning: Failed to fully clean ${entry} after ${MAX_RETRIES * 2} attempts:`,
        error,
      );
    },
  });

  // Say what was spared and who owns it. Silence here would make the exemption
  // indistinguishable from a clean that quietly missed a file.
  for (const entry of cleaned.preserved) {
    console.log(`  ↳ kept ${entry} — owned by ${FOREIGN_JSON_SCHEMA_ARTIFACTS.get(entry)} (#5371)`);
  }

  // Wait a bit to ensure file system has synced
  sleepSync(FS_SYNC_DELAY_MS);
}

// Ensure output directory exists
ensureDir(OUT_DIR);

console.log(`Generating JSON Schemas to ${OUT_DIR}...`);

let count = 0;
let inputModeCount = 0;
let skippedCount = 0;
let errorCount = 0;

// Track all generated schemas in memory so the bundled $defs can be assembled
// without re-reading the just-written JSON files (CI filesystems occasionally
// surface stale/ENOENT entries between write and immediate read).
const generatedSchemas = new Map<string, Record<string, unknown>>();

// The live Zod instance behind each emitted def, so the authorable-surface
// deletion check (#4650) can BFS the REAL schema graph from the metadata-type
// roots instead of approximating reachability from names or imports.
const zodByDefKey = new Map<string, z.ZodType>();

// Every export this run published, in encounter order, so the def-key collision
// guard below can see the writes `generatedSchemas` collapses. That map is
// keyed by def key and `set()` is unconditional, so by the time a duplicate is
// in it the loser is already gone — the record has to be kept alongside (#5832).
const emittedDefs: EmittedDef[] = [];

// Every export this build saw as a `z.ZodType`, emitted or not, and every one
// it could not project — the two inputs the never-published ratchet (#16431)
// adjudicates against its committed ledger near the end of this file. Collected
// here rather than re-derived later because this loop is the only place that
// sees an export the generator produced NOTHING for: `generatedSchemas`,
// `zodByDefKey` and `emittedDefs` are all keyed by a def key such an export
// never gets, which is precisely why nothing downstream could ever count them.
const exportedZodKeys = new Set<string>();
const unemittedSkips: UnemittedSkip[] = [];

// Every export that reached a published surface only because the projection
// dropped a union branch with no JSON form (#16431 (a)). Recorded here — and
// printed in the summary, and written onto the artifact itself as
// `x-unprojectable-branches` — because a schema that is NARROWER than its Zod
// type with nothing saying so is the same silence this card was filed about,
// one level down: the difference would otherwise live only in the two files
// nobody diffs against each other.
const branchPrunedProjections: Array<{
  readonly namespace: string;
  readonly exportKey: string;
  readonly pruned: readonly PrunedBranch[];
}> = [];

// Every published schema's refinement census (#18670) — the rules that reach
// the runtime and NOT the file. Collected inside the emit loop rather than
// re-derived afterwards because this loop is the only place that holds both the
// Zod value and the def key the artifact is written under, and a second walk
// keyed by something else is a second thing to keep in step.
const refinementCensus: RefinementCensusEntry[] = [];

// Every disagreement between an `x-unprojectable-branches` record and the
// artifact it was written onto (#17107). Collected rather than thrown because
// this loop's own catch reads a throw as "this export has no JSON Schema" and
// would file the export as an ordinary skip — the record being wrong is the
// opposite of that, and it is a build failure of its own kind, reported below.
const branchRecordDefects: string[] = [];

// Error messages for schema types that inherently cannot be represented in JSON Schema.
// These are expected warnings, not build-breaking errors.
const KNOWN_UNSUPPORTED_PATTERNS = [
  'cannot be represented in JSON Schema',
];

function isKnownUnsupported(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return KNOWN_UNSUPPORTED_PATTERNS.some((p) => msg.includes(p));
}

// Protocol now exports namespaces (Data, UI, System, AI, API)
// We need to iterate through each namespace
for (const [namespaceName, namespaceExports] of Object.entries(Protocol)) {
  if (typeof namespaceExports === 'object' && namespaceExports !== null) {
    // Create category subdirectory (e.g., data, ui, system, ai, api)
    const categoryDir = path.join(OUT_DIR, namespaceName.toLowerCase());
    
    try {
      ensureDir(categoryDir);
    } catch (error) {
      console.error(`Failed to create directory for namespace ${namespaceName}:`, error);
      errorCount++;
      continue;
    }

    console.log(`\n[${namespaceName}]`);
    
    // Iterate over all exports in each namespace
    for (const [key, value] of Object.entries(namespaceExports)) {
      // Check if it looks like a Zod Schema
      if (value instanceof z.ZodType) {
        // Suffix-only strip — shared with build-docs.ts; see lib/schema-name.ts (#4592).
        const schemaName = schemaNameFromExportKey(key);
        exportedZodKeys.add(`${namespaceName}.${key}`);

        try {
          // Convert to JSON Schema using Zod v4's built-in toJSONSchema().
          // Default is the output (post-parse) shape. When that fails because
          // the schema contains a `.transform` (e.g. ExpressionInputSchema's
          // string→envelope shorthand), fall back to the *input* shape: these
          // JSON Schemas describe what authors write, and the input side of a
          // transform pipe is plain data, so it IS representable. Without this
          // fallback, adding a transform anywhere silently unpublishes the
          // schema (that's how PageTabsProps vanished in #2967 — see #2978).
          let jsonSchema: Record<string, unknown>;
          let io: 'output' | 'input' = 'output';
          let prunedBranches: readonly PrunedBranch[] = [];
          let branchProjection: BranchProjection | null = null;
          try {
            jsonSchema = projectPublishedJsonSchema(value) as Record<string, unknown>;
          } catch (outputError) {
            if (!isKnownUnsupported(outputError)) throw outputError;
            io = 'input';
            try {
              jsonSchema = projectPublishedJsonSchema(value, { io: 'input' }) as Record<string, unknown>;
            } catch (inputError) {
              if (!isKnownUnsupported(inputError)) throw inputError;
              // THIRD attempt, #16431 (a): both directions above refuse the
              // WHOLE schema over one node, so try the projection that drops
              // union branches with no JSON form. `orderingComparandSchema` is
              // `number | Date | string | { $field }`; a JSON document can
              // carry three of those and no Date instance, so the union's set
              // of valid JSON documents is unchanged by the drop while the
              // reference section it was costing is not.
              //
              // ⛔ Returns null unless the projection is faithful — a marked
              // node outside a union position, or nothing to drop. The skip is
              // then re-thrown with the message Zod produced, so this attempt
              // can never change WHY an export is skipped, and so never the
              // `cause` recorded for it in unemitted-schemas.baseline.json.
              const projected = projectByPruningUnionBranches(value);
              if (!projected) throw inputError;
              jsonSchema = projected.schema;
              io = projected.io;
              prunedBranches = projected.pruned;
              branchProjection = projected;
            }
          }

          // Add $id URL and version metadata for IDE autocomplete and schema resolution
          const categorySlug = namespaceName.toLowerCase();
          jsonSchema['$id'] = `${SCHEMA_BASE_URL}/${categorySlug}/${schemaName}.json`;
          jsonSchema['x-spec-version'] = SPEC_VERSION;
          if (io === 'input') {
            // Flag that this schema describes the author-time (pre-parse)
            // shape — parse-time transforms/defaults are not applied in it.
            jsonSchema['x-io'] = 'input';
          }
          if (branchProjection && prunedBranches.length > 0) {
            // Say it on the artifact, not only in the build log (#16431 (a)).
            // A reader of this file — or of the reference page rendered from it
            // — can otherwise not tell that the Zod type carries a branch no
            // JSON document could ever satisfy, and the `.describe()` prose
            // above the union DOES name it (the ordering comparand's text says
            // "a number, a Date, a string, or a { $field } reference").
            jsonSchema[UNPROJECTABLE_BRANCHES_KEY] = prunedBranches.map((branch) => ({
              at: branch.at,
              type: branch.type,
            }));
            // ⭐ And READ it back, here, in the one place that still holds the
            // tree the record describes (#17107). A published record nothing
            // consumes is a claim no run can contradict: the guard below is
            // what makes `x-unprojectable-branches` a statement about this
            // artifact rather than a decoration on it. It reads the record
            // the way a consumer of the file would — off `jsonSchema`, by its
            // key — and checks it against the projection, so the two can never
            // agree merely by being computed from the same expression twice.
            for (const defect of auditUnprojectableBranchRecord(jsonSchema, branchProjection)) {
              branchRecordDefects.push(`${namespaceName}.${key}: ${defect}`);
            }
            branchPrunedProjections.push({ namespace: namespaceName, exportKey: key, pruned: prunedBranches });
          }

          // The refinements this projection STILL drops (#18670), named on the
          // artifact for the same reason `x-unprojectable-branches` is: a reader
          // of this file — an author, a reference page, an AI validating a
          // document against it — can otherwise not tell that the contract
          // underneath carries rules this file does not state. It is an
          // annotation and nothing more: `x-` keywords are ignored by every
          // validator, so the set of documents this schema ACCEPTS is unchanged
          // by it.
          //
          // What DID narrow (#18670 item 2) is the closed list in
          // `src/shared/refinement-projection.ts`, applied by the `override`
          // above: a refinement declared through it is emitted as real
          // keywords, so it never reaches `census.dropped` and never reaches
          // this annotation. ⛔ The two are exclusive by construction — a site
          // cannot be both stated and annotated as unstated.
          const census = collectDroppedRefinements(`${categorySlug}/${schemaName}`, value);
          refinementCensus.push(census);
          if (census.dropped.length > 0) {
            jsonSchema['x-dropped-refinements'] = census.dropped.map((site) => ({
              at: site.path,
              type: site.nodeType,
              count: site.count,
            }));
          }

          const fileName = `${schemaName}.json`;
          const filePath = path.join(categoryDir, fileName);

          writeFileWithRetry(filePath, JSON.stringify(jsonSchema, null, 2));
          generatedSchemas.set(`${categorySlug}/${schemaName}`, jsonSchema);
          zodByDefKey.set(`${categorySlug}/${schemaName}`, value);
          emittedDefs.push({ category: categorySlug, exportKey: key, schemaName, schema: value });
          console.log(`  ✓ ${namespaceName.toLowerCase()}/${fileName}${io === 'input' ? ' (input shape)' : ''}`);
          count++;
          if (io === 'input') inputModeCount++;
        } catch (error) {
          if (isKnownUnsupported(error)) {
            // Functions, Date types etc. have no JSON Schema representation in
            // either io direction — skip gracefully. The ratchet below still
            // fails the build if a skip makes a previously-published schema
            // disappear.
            const msg = error instanceof Error ? error.message : String(error);
            console.warn(`  ⊘ ${namespaceName}.${key}: ${msg} (skipped)`);
            skippedCount++;
            // The population the #16431 ratchet holds closed. This line used to
            // be the ONLY record that an export reached no published surface,
            // and it is a warn in a build that exits 0.
            unemittedSkips.push({ namespace: namespaceName, exportKey: key, message: msg });
          } else {
            console.error(`  ✗ Failed to generate schema for ${namespaceName}.${key}:`, error);
            errorCount++;
          }
        }
      }
    }
  }
}

console.log(`\n─── Summary ───`);
console.log(`  Generated: ${count}${inputModeCount > 0 ? ` (${inputModeCount} as input shape)` : ''}`);
if (skippedCount > 0) {
  // The cause list is DERIVED from this build's own skips (#16431 (a)). It was
  // a hard-coded `function, date, bigint, custom` — a fixed list that had
  // stopped describing the tree: `bigint` was in it and is not a cause here,
  // `undefined` is a cause here and was not in it. A summary line that names
  // the wrong families is worse than a bare count, because it reads as a
  // measurement.
  const causeList = [...countByCause(unemittedSkips).keys()].join(', ');
  console.log(`  Skipped:   ${skippedCount} (unsupported types: ${causeList})`);
}
if (branchPrunedProjections.length > 0) {
  // Never a silent widening: every entry here published ONLY the branches that
  // have a JSON form, and each dropped branch is named on the artifact too.
  const droppedCount = branchPrunedProjections.reduce((sum, p) => sum + p.pruned.length, 0);
  console.log(
    `  Projected: ${branchPrunedProjections.length} export(s) after dropping ` +
      `${droppedCount} union branch(es) with no JSON form (#16431):`,
  );
  for (const projection of branchPrunedProjections) {
    const types = [...new Set(projection.pruned.map((b) => b.type))].sort().join(', ');
    console.log(
      `     ⤷ ${projection.namespace}.${projection.exportKey} — dropped ${projection.pruned.length} (${types})`,
    );
  }
}

if (errorCount > 0) {
  console.error(`  Errors:    ${errorCount}`);
  console.error(`\n❌ Build failed with ${errorCount} unexpected error(s).`);
  process.exit(1);
}

// ─── Guard: one def key, one schema (#5832) ──────────────────────────
// `generatedSchemas.set()` above is an unconditional overwrite, so two exports
// of one namespace that strip to the same schema name publish ONE file and the
// loser vanishes without a word — which is how `shared/HttpMethod` shipped the
// five-value view subset while `api/*` routes were declared with the seven-value
// enum of the same name. Runs BEFORE both ratchets: neither can see this (they
// measure def keys, and a collision produces exactly one), and neither should
// adjudicate a build whose output already depends on export iteration order.
// See lib/def-key-collisions.ts for why a self-alias is exempt.
// ─── Guard: the branch record describes the artifact it rides on (#17107) ───
// `x-unprojectable-branches` is published — `files[]` ships `json-schema/` — and
// until this guard it had one writer and no reader at all, so nothing in the
// repo could tell a faithful record from one naming branches this projection
// never dropped. Fatal, not a warning: the record is the only statement on the
// file that the Zod type behind it accepts a shape the file does not.
if (branchRecordDefects.length > 0) {
  console.error(
    `\n❌ ${branchRecordDefects.length} \`${UNPROJECTABLE_BRANCHES_KEY}\` record(s) disagree with the ` +
      `schema they annotate:`,
  );
  for (const defect of branchRecordDefects) console.error(`     ⤷ ${defect}`);
  process.exit(1);
}

const defKeyCollisions = findDefKeyCollisions(emittedDefs);
if (defKeyCollisions.length > 0) {
  console.error(`\n❌ ${formatDefKeyCollisions(defKeyCollisions)}`);
  process.exit(1);
}

// ─── Report: the writes the guard above exempted (#12588) ─────────────
// Reaching here means every def key written twice is a self-alias, because the
// guard exits on any that is not. Those writes still collapse — `count` is one
// per EMIT while `generatedSchemas` is keyed by def key — so the emit total is
// higher than the number of definitions this build publishes. That difference
// used to be visible only as a subtraction between two summary lines, and it
// leaked into the published bundle as an `x-schema-count` nobody could reconcile
// with the `$defs` beside it. Name the population instead of implying it.
// A report, not a gate: there is no threshold here and no exit path.
const selfAliasedDefKeys = findSelfAliasedDefKeys(emittedDefs);
const collapsedEmits = collapsedEmitCount(selfAliasedDefKeys);
if (collapsedEmits > 0) {
  console.log(
    `\nℹ️  ${collapsedEmits} emit(s) collapsed into ${selfAliasedDefKeys.length} existing def key(s) ` +
      `— all self-aliases (one schema object reached by two export names), so ${count} emits publish ` +
      `${generatedSchemas.size} definitions:`,
  );
  for (const alias of selfAliasedDefKeys) {
    console.log(`     json-schema/${alias.defKey}.json  <-  ${alias.exportKeys.join(', ')}`);
  }
}

// ─── Ratchet: a published schema must never silently disappear ────────
// json-schema/ is a public contract surface (IDE validation, gen:docs input,
// $id URLs under schema.objectstack.io). The manifest is the committed record
// of every schema key ever emitted; a key present there but absent from this
// run means a code change unpublished a schema — fail loudly instead of
// letting gen:docs quietly delete its reference docs (#2978). Deliberate
// removals must delete the key from the manifest in the same PR.
// The manifest's and the authorable surface's shard descriptions used to be
// re-exported through here. #5837 moved both to scripts/lib/sharded-artifacts.ts,
// beside the writer that stamps them into every shard, and nothing in this file
// has read them since — the import and the `MANIFEST_DESCRIPTION` alias were
// residue no checker could see (#5475).

/**
 * Every def key recorded across `json-schema.manifest/`, or null when the whole
 * directory is absent (first run — bootstrap below).
 *
 * The read is of the DIRECTORY, never of "the shards this build would write":
 * a shard nobody regenerates still answers for its keys, so a hand-deleted
 * shard file is exactly as visible to the disappearance ratchet as the
 * hand-deleted lines it replaced.
 */
let manifestSchemas: string[] | null = null;
let manifestTexts: Map<string, string> | null = null;
try {
  const read = aggregateCategoryShards(MANIFEST_DIR, 'schemas');
  if (read) {
    manifestSchemas = read.entries;
    manifestTexts = new Map(read.shards.map((s) => [s.name, s.raw]));
  }
} catch (error) {
  console.error(`\n❌ Failed to read ${SCHEMA_MANIFEST_DIR_NAME}/: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}

const generatedKeys = new Set(generatedSchemas.keys());

/** The protocol major this build is: the major any retirement it makes belongs to. */
const CURRENT_MAJOR = Number.parseInt(SPEC_VERSION, 10);

/**
 * A tombstone may be deleted once it is this many majors old: one, since the
 * 2026-10-26 ruling on #25767 (D2 = A) — a retirement kit lives through the
 * protocol major AFTER the one it retired in, and leaves when the next major is
 * cut. At major 18 that keeps the 17.x and 18.x kits and removes everything
 * retired at or below 16.x; major 19 repeats the move one major on. Two sources
 * date a deleted `[RETIRED]` line, read in this order by check (c)'s proof 1
 * (the deletion gate further down):
 *
 *   - the registry: an EXACT `${defKey}:${name}` row in RETIRED_KEYS_BY_MAJOR,
 *     whose major is the one the retirement happened in (the row's region);
 *   - the previous major's release tag (`@objectstack/spec@<CURRENT_MAJOR - 1>.0.0`):
 *     a line that was ALREADY `[RETIRED]` on the authorable surface the day that
 *     major was cut predates the cut, so its kit has lived its one major. The
 *     tag is immutable and lives on origin, so neither the registry row a PR can
 *     write nor the one it can delete moves this clock — which is also why the
 *     tombstones that predate the table (46 of the 61 lines #25767 deleted) are
 *     datable without a backfill.
 */
const TOMBSTONE_AGE_MAJORS = 1;

/**
 * The release tag whose surface dates a tombstone the registry no longer names.
 * `TOMBSTONE_AGE_MAJORS` behind the current major, at its `.0.0` cut — the
 * commit where every retirement of the previous major's kit was already marked.
 */
const TOMBSTONE_DATING_TAG = `@objectstack/spec@${CURRENT_MAJOR - TOMBSTONE_AGE_MAJORS}.0.0`;

// ─── Where a registration is WRITTEN ──────────────────────────────────
// RETIRED_KEYS_BY_MAJOR, RETIRED_DEFS_BY_MAJOR and every step's `semantic`
// list are GENERATED into src/migrations/registry.ts from one file per entry
// under src/migrations/entries/. So every remedy in this file that asks for a
// registration — or for one to be undone — names the entry FILE and the
// generator command, never the table: registry.ts is generated whole and
// git-ignored (#22554), so an entry typed into it is never committed and the
// next `gen:migration-registry` run overwrites it. The file name comes from the
// generator's own `shardNameFor`, the one naming rule entries/README.md
// documents, so a gate never prints a name the generator would refuse.

const MIGRATION_ENTRIES_README = `packages/spec/${ENTRIES_DIR}/README.md`;
const MIGRATION_REGISTRY_COMMAND = 'pnpm --filter @objectstack/spec gen:migration-registry';

/**
 * The major a NEW entry file is named under: `PROTOCOL_MAJOR`, the value
 * `scripts/check-adr-0087-registration.mjs` refuses an added entry below — not
 * this package's `CURRENT_MAJOR`. The two may differ (`protocol-version.ts`: in
 * Changesets pre mode the protocol may already name the major the pending
 * release publishes), and a remedy that names the package major there prints a
 * file name the gate refuses.
 */
const REGISTRATION_MAJOR = Kernel.PROTOCOL_MAJOR;

/** The repo-relative directory one kind of entry file lives in, with its trailing slash. */
function entryDirOf(kind: Kind): string {
  const { dir } = KINDS.find((k) => k.kind === kind)!;
  return `packages/spec/${ENTRIES_DIR}/${dir}/`;
}

/** The repo-relative file that registers `id` under `major`, named as the generator names it. */
function entryFileOf(kind: Kind, major: number, id: string): string {
  return entryDirOf(kind) + shardNameFor(major, id);
}

/**
 * The entry files to ADD for ids this build retires: each file under
 * `REGISTRATION_MAJOR`, and the one declaration it carries.
 */
function renderNewEntryFiles(kind: 'retired-key' | 'retired-def', ids: readonly string[]): string {
  return ids
    .map((id) => `        ${entryFileOf(kind, REGISTRATION_MAJOR, id)}\n          export const entry = '${id}';\n`)
    .join('');
}

/**
 * The entry files that register `key` in RETIRED_KEYS_BY_MAJOR — named from each
 * entry's OWN id and major, so a key carried through a declared def rename
 * (`carryAuthorableKey`) still names the file that is actually on disk, and a
 * key registered under two majors names both.
 */
function retiredKeyEntryFiles(key: string): string[] {
  return Object.entries(RETIRED_KEYS_BY_MAJOR).flatMap(([major, ids]) =>
    ids.filter((id) => carryAuthorableKey(id) === key).map((id) => entryFileOf('retired-key', Number(major), id)),
  );
}

/** The entry files that register `def` in RETIRED_DEFS_BY_MAJOR (no rename carry, as there). */
function retiredDefEntryFiles(def: string): string[] {
  return Object.entries(RETIRED_DEFS_BY_MAJOR).flatMap(([major, ids]) =>
    ids.filter((id) => id === def).map((id) => entryFileOf('retired-def', Number(major), id)),
  );
}

// ─── Declared def renames must describe THIS build ────────────────────
// Both ratchets below consult RENAMED_DEFS, so an entry that no longer matches
// reality (target never emitted, or source still emitted alongside it) would
// weaken them silently. Fail before either one runs. See lib/renamed-defs.ts.
const renameProblems = checkRenameTable(generatedKeys);
if (renameProblems.length > 0) {
  console.error(`\n❌ ${renameProblems.length} problem(s) in RENAMED_DEFS (scripts/lib/renamed-defs.ts):`);
  for (const p of renameProblems) console.error(`     - ${p}`);
  process.exit(1);
}

const missing = (manifestSchemas ?? []).filter(
  // A def listed as renamed is not missing — it is published under the new
  // name, which `checkRenameTable` just proved this build emits. The manifest
  // rewrite below drops the old key, so the entry self-clears on regeneration.
  (key) => !generatedKeys.has(key) && !(key in RENAMED_DEFS),
);
if (missing.length > 0) {
  console.error(`\n❌ ${missing.length} previously published schema(s) disappeared from this build:`);
  for (const key of missing) {
    console.error(`     - json-schema/${key}.json`);
  }
  console.error(
    `\n   A schema listed in ${SCHEMA_MANIFEST_DIR_NAME}/ was not emitted. This usually means a\n` +
    `   Zod change made it unrepresentable (e.g. an added .transform in "output" AND "input"\n` +
    `   io modes) or an export was renamed/removed. Fix the schema, or — if the removal is\n` +
    `   deliberate — delete the key(s) from packages/spec/${SCHEMA_MANIFEST_DIR_NAME}/<category>.json\n` +
    `   in the same PR AND register each removal in RETIRED_DEFS_BY_MAJOR, which the manifest\n` +
    `   deletion gate below requires (#4725). That table is generated: add one entry file per\n` +
    `   def (named per ${MIGRATION_ENTRIES_README}; these names are the generator's own) —\n\n` +
    renderNewEntryFiles('retired-def', missing) +
    `\n   — then run \`${MIGRATION_REGISTRY_COMMAND}\`. ⛔ Never type an entry into the\n` +
    `   generated table by hand. Deleting the line alone used to be the whole procedure, and\n` +
    `   nothing checked it. Silently unpublishing a schema deletes its reference docs on the\n` +
    `   next gen:docs run (see #2978).`,
  );
  process.exit(1);
}

const manifestRecorded = new Set(manifestSchemas ?? []);
const added = [...generatedKeys].filter((key) => !manifestRecorded.has(key));
// A renamed-away source key must be dropped from the manifest even in the (rare)
// case where the new name adds nothing — e.g. a rename onto a def that already
// existed. Without this the stale key would sit in the manifest forever, kept
// alive only by its RENAMED_DEFS entry.
const renamedAway = (manifestSchemas ?? []).filter((key) => key in RENAMED_DEFS);
// The canonical shard bytes this build would write. Comparing BYTES rather than
// key sets is what keeps the shards' own description part of the artifact —
// #4725 changed the deletion procedure from "do it deliberately" to "declare it
// in RETIRED_DEFS_BY_MAJOR", and a generated file that documents a superseded
// procedure is read by exactly the person the gate exists for. Sharding made the
// comparison stricter for free: hand-formatting inside a shard is now caught the
// same way #4662 catches it in the authorable surface.
const canonicalManifestTexts = schemaManifestShardTexts([...generatedKeys].sort());
const staleManifestShards = [...canonicalManifestTexts]
  .filter(([name, text]) => manifestTexts?.get(name) !== text)
  .map(([name]) => name);
const orphanManifestShards = [...(manifestTexts?.keys() ?? [])]
  .filter((name) => !canonicalManifestTexts.has(name));
const manifestChanged =
  manifestTexts === null ||
  added.length > 0 ||
  renamedAway.length > 0 ||
  staleManifestShards.length > 0 ||
  orphanManifestShards.length > 0;
if (manifestChanged && CHECK) {
  // Removals already exited above; reaching here in check mode means the manifest
  // is behind on ADDITIONS (or still lists a def that RENAMED_DEFS moved away).
  // Report it — never write. `--check` is what `check:authorable-surface` (and so
  // `check:generated`) runs, and a check that edits a tracked file is wrong twice
  // over: it makes `git stash` / `git worktree` / merge-conflict work fail for
  // reasons nobody traces back to a gate, and it makes this branch the one
  // generated artifact of eight that can never go red in CI — "stale ⇒ rewrite it
  // for you" instead of "stale ⇒ run the generator" (#4711). Same split as the
  // authorable-surface ratchet below.
  const onlyBytes = manifestTexts && added.length === 0 && renamedAway.length === 0;
  console.error(
    !manifestTexts
      ? `\n❌ ${SCHEMA_MANIFEST_DIR_NAME}/ is missing (${generatedKeys.size} schema(s) unrecorded).`
      : onlyBytes
        ? `\n❌ ${SCHEMA_MANIFEST_DIR_NAME}/ does not match its generated form (the key set is current).`
        : `\n❌ ${SCHEMA_MANIFEST_DIR_NAME}/ is out of date (${added.length} schema(s) not recorded` +
            `${renamedAway.length > 0 ? `, ${renamedAway.length} renamed-away key(s) still listed` : ''}).`,
  );
  for (const key of added.slice(0, 20)) console.error(`     + json-schema/${key}.json`);
  if (added.length > 20) console.error(`     … and ${added.length - 20} more`);
  for (const key of renamedAway) console.error(`     - json-schema/${key}.json  (renamed away)`);
  for (const name of staleManifestShards) {
    console.error(`     ~ ${SCHEMA_MANIFEST_DIR_NAME}/${name}.json  (stale)`);
  }
  for (const name of orphanManifestShards) {
    console.error(`     - ${SCHEMA_MANIFEST_DIR_NAME}/${name}.json  (no schema in this category)`);
  }
  console.error(
    `\n   Run \`pnpm --filter @objectstack/spec gen:schema\` and commit the result. A schema\n` +
    `   absent from the manifest is one this ratchet can never report as disappeared later,\n` +
    `   because it was never in the baseline (#2978).`,
  );
  process.exit(1);
}
if (manifestChanged && !CHECK) {
  const { written, removed } = writeShards(MANIFEST_DIR, canonicalManifestTexts);
  const what = !manifestTexts
    ? `created (${generatedKeys.size} schemas in ${canonicalManifestTexts.size} shard(s))`
    : added.length > 0 || renamedAway.length > 0
      ? `updated (+${added.length} schema(s) across ${written.length} shard(s))`
      : `rewritten (${written.length} shard(s); key set unchanged)`;
  console.log(
    `\n📒 ${SCHEMA_MANIFEST_DIR_NAME}/ ${what} — commit it.` +
      (written.length > 0 ? `\n     touched: ${written.map((n) => `${n}.json`).join(', ')}` : '') +
      (removed.length > 0 ? `\n     removed: ${removed.map((n) => `${n}.json`).join(', ')}` : ''),
  );
}

// ─── Authorable-surface ratchet (#3855 follow-up) ────────────────────
//
// The sibling manifest above ratchets whole SCHEMAS. Nothing ratchets the KEYS
// inside them — and for a metadata-driven platform those keys ARE the
// third-party API: what an author (very often an AI, ADR-0033) may write.
//
// Both existing witnesses look elsewhere. `api-surface/` records exported
// `name (kind)`, and `api-surface-signatures.json` hashes each `defineX`
// factory's type as TypeScript PRINTS it — a reference (`z.input<typeof
// ActionSchema>`), never structurally expanded, so member-level narrowing does
// not reach the hash. `spec-changes.json` inherits the same blind spot: its
// added/removed arrays are a diff of `api-surface/`. So #3883 removed three
// authorable keys with all three witnesses green, and #3733 did the same by
// ACCIDENT — `dataQuality` / `cached` outlived their keys and were silently
// stripped. ADR-0059 §5 deferred this gate "until a narrowing actually slips
// both"; it has, twice.
//
// Three states, distinguishable because a tombstoned key (`retiredKey()`,
// `shared/retired-key.ts`) is `z.never()`, which Zod emits as `{ not: {} }`:
//
//   live     — a normal property. The author may write it.
//   retired  — present but unwritable, carrying its own upgrade prescription.
//   absent   — gone from the contract with nothing left to say. This is the
//              state that must never be reached silently, because none of these
//              schemas is `.strict()`: Zod STRIPS an unknown key, so the setting
//              vanishes and the metadata still parses clean.
const AUTHORABLE_SURFACE_DIR = path.resolve(__dirname, `../${AUTHORABLE_SURFACE_DIR_NAME}`);
// The in-tree anchor the deletion gate falls back to when this build environment
// cannot reach GitHub (#5235). See resolveSurfaceBase() below for the full story.
//
// It stays ONE file while its subject is sharded (#5837), and that is a
// deliberate asymmetry rather than an oversight. The three sharded artifacts are
// rewritten by every spec PR, which is what made them the merge-queue's
// serialization point; this one is written by nothing but a human typing
// `--update-base` (#5358), so it is not on the churn path and sharding it would
// buy no conflict relief. What it WOULD cost is the authenticity criterion:
// `baseRev` is one commit for the whole surface, and a per-shard copy of it
// invites a tree where different shards mirror different revs — a state no
// upstream commit ever had. So the anchor keeps its single `baseRev` + aggregate
// `keys`, and the comparison it feeds reads the baseline commit's shards and
// aggregates them. The criterion is unchanged in both halves: `baseRev` is an
// origin/main ancestor, and its keys ARE that commit's surface.
const AUTHORABLE_SURFACE_BASE_PATH = path.resolve(__dirname, '../authorable-surface.base.json');
/** How the messages below name the sharded surface — a directory, not a file. */
const SURFACE_FILE_NAME = `${AUTHORABLE_SURFACE_DIR_NAME}/`;
const SURFACE_BASE_FILE_NAME = path.basename(AUTHORABLE_SURFACE_BASE_PATH);
// `REANCHOR_COMMAND` — the ONE command that writes this file — is declared near
// the top of this script, next to the `--update-base` flag it names: the merge
// refusal there quotes it, and that refusal runs before anything here (#5370).
const RETIRED_MARK = ' [RETIRED]';

/** The aggregated authorable surface — every shard's keys, as one sorted set. */
interface AuthorableSurface { keys: string[] }

/**
 * The committed mirror of the authorable surface as it stood at an UPSTREAM
 * commit (`baseRev`) — the deletion gate's anchor in a build that cannot reach
 * GitHub (#5235).
 */
interface AuthorableSurfaceBase { description: string; baseRev: string; keys: string[] }

/** `retiredKey()` is `z.never()`, which Zod renders as `{ "not": {} }`. */
const isRetired = isRetiredJsonSchemaNode;

/**
 * Every authorable key the ADR-0087 registries declare as tombstoned, by exact
 * `${defKey}:${name}` — carried through declared def renames so an entry
 * written under the old def name still resolves (same discipline as the
 * baseline snapshot below).
 */
function registeredRetiredKeys(): Map<string, number> {
  const out = new Map<string, number>(); // key -> earliest major that registered it
  for (const [major, keys] of Object.entries(RETIRED_KEYS_BY_MAJOR)) {
    for (const key of keys) {
      const carried = carryAuthorableKey(key);
      const prev = out.get(carried);
      if (prev === undefined || Number(major) < prev) out.set(carried, Number(major));
    }
  }
  return out;
}

const currentKeys = new Map<string, boolean>(); // key -> isRetired
for (const [defKey, schema] of generatedSchemas) {
  const props = (schema as { properties?: Record<string, unknown> }).properties;
  if (!props || typeof props !== 'object') continue;
  for (const [name, prop] of Object.entries(props)) {
    currentKeys.set(`${defKey}:${name}`, isRetired(prop));
  }
}
const currentEntries = [...currentKeys.entries()]
  .map(([k, retired]) => (retired ? k + RETIRED_MARK : k))
  .sort();

// The committed surface, aggregated across every shard PRESENT ON DISK — never
// across "the shards this build would write". That distinction is the whole
// reason sharding is semantics-preserving: a deleted shard file drops its keys
// into checks (a)/(c) exactly as deleted lines did (#5837).
let surfaceTexts: Map<string, string> | null = null;
let surfaceDoc: AuthorableSurface | null = null;
try {
  const read = aggregateCategoryShards(AUTHORABLE_SURFACE_DIR, 'keys');
  if (read) {
    surfaceTexts = new Map(read.shards.map((s) => [s.name, s.raw]));
    surfaceDoc = { keys: read.entries };
  }
} catch (error) {
  console.error(`\n❌ Failed to read ${SURFACE_FILE_NAME}: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}

/**
 * Refuse a declared rename that would COLLAPSE two of a baseline's own keys
 * (#17383). Every carry below is a plain `Map.set` keyed by the carried key, so
 * a rename whose source and target both hold the same property name in this
 * baseline loses one of the two recorded facts — its retired state and its
 * default — before any comparison runs. `checkRenameTable` cannot see this: it
 * validates the table against the defs this build EMITS, and the damage lives
 * in the baseline. Called once per baseline this script carries, because the
 * in-tree snapshot and the upstream anchor are different documents and a
 * collision can exist in either alone.
 */
function assertNoRenameBaselineCollisions(label: string, baselineKeys: Iterable<string>): void {
  const problems = checkRenameBaselineCollisions(baselineKeys);
  if (problems.length === 0) return;
  console.error(
    `\n❌ ${problems.length} declared def rename(s) would COLLAPSE keys of the ${label}:`,
  );
  for (const p of problems) console.error(`     - ${p}`);
  console.error(
    `\n   A rename may MOVE keys; it may never merge two of them onto one name. The carry\n` +
    `   runs before every ratchet below, so a collapsed key makes the diff they report a\n` +
    `   diff against input this script already corrupted — in both directions: a real\n` +
    `   default change on the merged key can read as no change, and a key whose default\n` +
    `   never moved can read as changed. See scripts/lib/renamed-defs.ts (#4684, #17383).`,
  );
  process.exit(1);
}

if (surfaceDoc) {
  const snapshot = new Map<string, boolean>(
    surfaceDoc.keys.map((e) => [e.replace(RETIRED_MARK, ''), e.endsWith(RETIRED_MARK)]),
  );

  assertNoRenameBaselineCollisions(`committed ${SURFACE_FILE_NAME}`, snapshot.keys());

  // Carry the snapshot through any declared def rename FIRST, so every check
  // below compares like with like. A rename moves keys between defs; it must
  // never be able to drop one, and it must never launder a retirement past
  // check (b) either — which is why the carried key keeps the OLD key's
  // retired state. See scripts/lib/renamed-defs.ts (#4684).
  const prev = new Map<string, boolean>();
  const carriedFrom = new Map<string, string>(); // new key -> old key
  for (const [key, retired] of snapshot) {
    const carried = carryAuthorableKey(key);
    if (carried !== key) carriedFrom.set(carried, key);
    prev.set(carried, retired);
  }

  // (a0) A declared rename that did not carry one of its keys. Reported apart
  //      from (a) because the remedy is the opposite one: the key did not leave
  //      the contract by accident of a deletion, it failed to arrive under the
  //      new def — restore it there, or stop calling this a rename.
  const notCarried = [...carriedFrom.entries()].filter(([to]) => !currentKeys.has(to));
  if (notCarried.length > 0) {
    console.error(
      `\n❌ ${notCarried.length} authorable key(s) were lost by a declared def rename:`,
    );
    for (const [to, from] of notCarried) console.error(`     - ${from}  →  ${to}  (absent)`);
    console.error(
      `\n   RENAMED_DEFS (scripts/lib/renamed-defs.ts) declares that these defs were renamed,\n` +
      `   and a rename must carry EVERY key: the author-facing contract is unchanged, only\n` +
      `   an internal schema name moved. A key missing under the new name is a real removal\n` +
      `   wearing a rename's clothes — and these schemas are NOT .strict(), so Zod would\n` +
      `   silently strip whatever the author kept writing (#3733, ADR-0104).\n\n` +
      `   Either re-add the key under the new def, or — if it is genuinely being retired —\n` +
      `   tombstone it there with \`retiredKey()\` plus its registered D2 conversion, exactly\n` +
      `   as a retirement without a rename would require.`,
    );
    process.exit(1);
  }

  // (a) A key that vanished outright. The silent-strip class — always fatal.
  const vanished = [...prev.keys()].filter((k) => !currentKeys.has(k));
  if (vanished.length > 0) {
    console.error(`\n❌ ${vanished.length} authorable key(s) disappeared from the contract:`);
    for (const k of vanished) console.error(`     - ${k}`);
    console.error(
      `\n   These schemas are NOT .strict(), so Zod silently STRIPS an unknown key: an author\n` +
      `   who keeps writing one gets a clean parse and a setting that never takes effect —\n` +
      `   no error, nothing to grep, nothing pointing at the changelog (#3733, ADR-0104).\n\n` +
      `   You are seeing this because the BUILD stopped emitting the key while the committed\n` +
      `   baseline still records it — a bare deletion, which is the one shape none of the\n` +
      `   retirement routes has. Which route you owe turns on a single question:\n\n` +
      `     Does anything still PARSE this def — can an author keep writing this key?\n\n` +
      `   YES — the def survives and keeps emitting; only the key is leaving. There is a\n` +
      `   reader to warn, so tombstone the key instead of deleting it:\n` +
      `     1. \`retiredKey('<key> was removed in ... — use <replacement>. ...')\` in the schema\n` +
      `        (or an UNKNOWN_KEY_GUIDANCE entry for an object top-level key), so the\n` +
      `        rejection carries the fix;\n` +
      `     2. a D2 conversion (and D3 chain step) so the rename reaches spec-changes.json\n` +
      `        and \`os migrate meta\` can rewrite consumer sources;\n` +
      `     3. a \`major\` changeset carrying the FROM → TO mapping.\n\n` +
      `   NO — the def is not reachable from the metadata-type roots (no metadata document is\n` +
      `   ever parsed by it), or the whole def is leaving this build. Then there is no author\n` +
      `   to tombstone for, and a prescription nobody can receive is not worth its cost: let\n` +
      `   the baseline line go WITH the key, in the same commit —\n` +
      `   \`pnpm --filter @objectstack/spec gen:schema\`. You are not taken at your word on\n` +
      `   that answer: check (c) below recomputes it from this build's own Zod graph and from\n` +
      `   the manifest deletion gate, and refuses the deletion unless it holds (#4650 proofs\n` +
      `   2 and 3). ⚠️ It waives THIS file's tombstone requirement only — plugin manifests,\n` +
      `   connector configs and other non-metadata authoring go through their own gates.\n\n` +
      `   Separately, a tombstone that has aged out (one major, #25767) may have its line deleted\n` +
      `   too — check (c) proof 1, which requires the exact key be declared in\n` +
      `   RETIRED_KEYS_BY_MAJOR or already [RETIRED] at ${TOMBSTONE_DATING_TAG}. Do it in the\n` +
      `   same PR, deliberately.\n\n` +
      `   The routes and their preconditions are the spec-property-retirement playbook's\n` +
      `   (.claude/skills/); ADR-0104 and #4650 are the decisions behind them.`,
    );
    process.exit(1);
  }

  // (b) live → retired: a removal. It must be registered, or the change never
  //     reaches the upgrade guide / `spec_changes` / `migrate meta`.
  //
  //     Registration means EXACT set membership in RETIRED_KEYS_BY_MAJOR
  //     (src/migrations/registry.ts) — the literal `${defKey}:${name}`. Until
  //     #4659 this check matched the key's LEAF against every conversion
  //     `surface` in the ADR-0087 registries (`endsWith('.' + name)`, all
  //     majors, def ignored), so any unrelated registration ending in the same
  //     leaf registered a tombstone for free: #4658 measured
  //     `automation/Event:type` passing silently on protocol 11's
  //     `flow.node.type`, and #5509 widened the vocabulary to `.description`.
  //     A conversion `surface` is prose addressed to authors
  //     (`flow.nodes[].outputSchema`) and cannot be mapped back onto a def key,
  //     so the machine fact moved to its own table instead of being encoded
  //     into the prose. The conversion is still the PRESCRIPTION consumers
  //     follow — the message below asks for both.
  const registeredRetired = registeredRetiredKeys();
  const newlyRetired = [...currentKeys.entries()]
    .filter(([k, retired]) => retired && prev.get(k) === false)
    .map(([k]) => k);
  if (newlyRetired.length > 0) {
    const unregistered = newlyRetired.filter((k) => !registeredRetired.has(k));
    if (unregistered.length > 0) {
      console.error(`\n❌ ${unregistered.length} key(s) were tombstoned with no registered retirement:`);
      for (const k of unregistered) console.error(`     - ${k}`);
      console.error(
        `\n   The tombstone makes the removal audible to whoever hits it, but the change\n` +
        `   documentation is the primary channel and it is still empty: spec-changes.json\n` +
        `   (ADR-0087 D4) is a projection of the conversion + migration registries, and the\n` +
        `   generated upgrade guide and the \`spec_changes\` MCP tool are projections of that.\n` +
        `   Without an entry a consumer only learns of this by failing.\n\n` +
        `   1. Register each retirement by its EXACT key in RETIRED_KEYS_BY_MAJOR. That table\n` +
        `      is generated: add one entry file per key (named per\n` +
        `      ${MIGRATION_ENTRIES_README}; these names are the generator's own) —\n\n` +
        renderNewEntryFiles('retired-key', unregistered) +
        `\n      — with a \`//\` comment above the \`export\` saying why the key was retired (it\n` +
        `      lands above the entry in the table), then run\n` +
        `      \`${MIGRATION_REGISTRY_COMMAND}\`. ⛔ Never type an entry into the\n` +
        `      generated table by hand: the registry is generated whole and never committed,\n` +
        `      so the edit is lost. Nothing is inferred here: a leaf name matched against unrelated\n` +
        `      conversion surfaces is what let tombstones register themselves by coincidence\n` +
        `      (#4659).\n\n` +
        `   2. Add a D2 conversion naming the surface, as one module under\n` +
        `      src/conversions/entries/<toMajor>/ plus its import and array line in\n` +
        `      src/conversions/registry.ts (and a D3 chain step referencing it) so\n` +
        `      \`os migrate meta\` rewrites their source.`,
      );
      process.exit(1);
    }
  }

  // The nested half of the two checks below (#17969). `currentKeys` is built
  // from `schema.properties` ONE LEVEL DEEP, so a dotted row —
  // `system/SchemaLevelIsolationStrategy:performance.schemaCacheTTL`, 48 of them
  // on this tree — matches nothing in it and was IGNORED rather than judged:
  // measured by ablation, a fabricated nested row passed this gate at exit 0
  // with zero ❌ against a lit control (a live top-level key) refused at exit 1.
  // Resolved here against the schemas this build emitted, for the REGISTERED
  // ROWS ONLY — never materialised as a map, because the map three lines above
  // is also `currentEntries`, the PUBLISHED baseline, and recursing it in place
  // measures at +14,376 lines across all 14 shards. ./lib/nested-authorable-keys
  // is the authority on the resolution rules and on what they cannot see.
  //
  // A dot in the name half does NOT by itself mean nested: `@odata.context` and
  // the SCIM extension URN are TOP-LEVEL property names that carry one (4 such
  // keys on the shipped baseline, all live). So a row whose exact key this build
  // emits as a top-level property is judged as one, and only what is left over
  // is read as a path — the routing record is this map's own membership.
  const nestedStates = new Map<string, NestedAuthorableKeyState>(
    [...registeredRetired.keys()]
      .filter((k) => !currentKeys.has(k) && isNestedAuthorableKey(k))
      .map((k) => [k, nestedAuthorableKeyState(k, generatedSchemas)]),
  );

  // (b2) The other direction: an entry that registers a key this build still
  //      emits as LIVE. Nothing consumed that registration — it pre-approves a
  //      retirement that has not happened, and check (b) would then wave the
  //      real one through without anyone writing it down. An entry naming a key
  //      the build no longer emits at all is NOT an error: that is the expected
  //      steady state once a tombstone ages out and check (c) lets its baseline
  //      line go (see RETIRED_KEYS_BY_MAJOR's "Lifecycle").
  const liveButRegistered = [...registeredRetired.entries()].filter(([k]) =>
    nestedStates.has(k) ? nestedStates.get(k) === 'live' : currentKeys.get(k) === false,
  );
  if (liveButRegistered.length > 0) {
    console.error(
      `\n❌ ${liveButRegistered.length} RETIRED_KEYS_BY_MAJOR entr(ies) name a key that is still LIVE:`,
    );
    for (const [k, major] of liveButRegistered) {
      console.error(`     - ${k}  (registered at major ${major})`);
      for (const file of retiredKeyEntryFiles(k)) console.error(`         ${file}`);
    }
    console.error(
      `\n   RETIRED_KEYS_BY_MAJOR records keys that ARE tombstoned — \`retiredKey()\`, which Zod\n` +
      `   emits as \`{ "not": {} }\`. These are still writable, so the entry registers a\n` +
      `   retirement nobody performed, and check (b) above would accept the real tombstone\n` +
      `   later without it ever being declared.\n\n` +
      `   Either tombstone the key in its schema (\`retiredKey('<key> was removed in … — use\n` +
      `   <replacement>. …')\`), or delete the entry file named under it above and run\n` +
      `   \`${MIGRATION_REGISTRY_COMMAND}\` — the table is generated from\n` +
      `   those files, so ⛔ never delete its line by hand.`,
    );
    process.exit(1);
  }

  // (b3) A nested entry whose path this build does not emit at all. For a
  //      TOP-LEVEL key that state is the aged-out steady state (b2) exempts
  //      above — the tombstone carried `[RETIRED]` in `authorable-surface/`,
  //      aged one major (#25767), and check (c) let the line go, with evidence
  //      at every step. A nested key reaches NONE of that: it has no baseline line (0
  //      dotted entries on the shipped surface), so checks (a0)/(a)/(b)/(c) are
  //      structurally blind to it and no gated route can produce a registered
  //      nested row whose path is absent. The one origin left is that the row is
  //      wrong — a typo'd def, a typo'd path, a stale key name — which until
  //      #17969 registered silently and stayed registered, feeding the ADR-0087
  //      conversions a fact nothing had checked.
  //
  //      A row whose DEF this build does not emit is deliberately NOT here: that
  //      is the whole-def removal steady state, registered in
  //      RETIRED_DEFS_BY_MAJOR and adjudicated by the json-schema.manifest/
  //      ratchet, which subsumes the key entries under it (3 of the 48 nested
  //      rows on this tree).
  const unresolvableNested = [...registeredRetired.entries()].filter(
    ([k]) => nestedStates.get(k) === 'unresolvable',
  );
  if (unresolvableNested.length > 0) {
    console.error(
      `\n❌ ${unresolvableNested.length} RETIRED_KEYS_BY_MAJOR entr(ies) name a NESTED key this build does not emit:`,
    );
    for (const [k, major] of unresolvableNested) {
      console.error(`     - ${k}  (registered at major ${major})`);
      for (const file of retiredKeyEntryFiles(k)) console.error(`         ${file}`);
    }
    console.error(
      `\n   The def IS emitted; the dotted path is not in it. Unlike a top-level key, a\n` +
      `   nested one never reaches ${SURFACE_FILE_NAME} — checks (a0)/(a)/(b)/(c) never see\n` +
      `   it, and there is no aging clock that could have let it go. So this is not the\n` +
      `   aged-out steady state: the row names a path this build has no property for.\n\n` +
      `   Fix the spelling against the emitted schema (json-schema/<category>/<Def>.json —\n` +
      `   an array member is spelled without its \`[]\`, as \`steps.estimatedMinutes\`), or\n` +
      `   delete the entry. Either is an edit to the entry file named under the row above —\n` +
      `   a respelled id renames that file, and the generator names the name it expects —\n` +
      `   then run \`${MIGRATION_REGISTRY_COMMAND}\`; the table is generated\n` +
      `   from those files, so ⛔ never edit its line by hand.\n\n` +
      `   Two legitimate shapes this check cannot yet tell apart from a wrong row, both\n` +
      `   unreached on this tree — if yours is the first, teach this check the shape,\n` +
      `   ⛔ do not delete a row that is telling the truth:\n` +
      `     - a key retired by REMOVAL from a \`strictObject\` shape with a \`guidance\`\n` +
      `       prescription (check (c) proof 4) is absent from the emitted schema on\n` +
      `       purpose; that proof has no nested form, and 0 of this tree's nested rows\n` +
      `       take that route;\n` +
      `     - a TOP-LEVEL key whose own name carries a dot (\`@odata.context\`, a SCIM\n` +
      `       extension URN — 4 on this tree, all live) that has aged out and stopped\n` +
      `       being emitted: the row then reads as a path, and the aged-out steady state\n` +
      `       (b2) exempts would land here instead.`,
    );
    process.exit(1);
  }
}

// ─── (c) A deleted baseline line must prove itself (#4650) ─────────────
//
// Checks (a0)/(a)/(b) read authorable-surface/ from THIS commit — files
// the same commit can freely edit. Deleting a baseline line therefore deleted
// the very evidence check (a) runs on: #4638 and #4643 both removed authorable
// keys with zero registered conversions and a green gate, and #4662 later
// proved the file had been hand-edited. So deletions are ratcheted here
// against a baseline the PR cannot rewrite: the file at the merge base with
// origin/main. (Comparing against `HEAD:` would be vacuous exactly where it
// matters — in CI, HEAD IS the PR's own commit, so both sides always match
// and the check never fires.)
//
// A deletion is legitimate on exactly one of FOUR proofs, each computed
// inside this gate — never argued in a PR description:
//
//   1. aged-out tombstone — the base entry carried `[RETIRED]` AND either its
//      EXACT `${defKey}:${name}` is declared in RETIRED_KEYS_BY_MAJOR at a major
//      ≥ TOMBSTONE_AGE_MAJORS behind the current one (one major since the
//      2026-10-26 ruling on #25767; "~two majors" before it), or the line was
//      already `[RETIRED]` on the authorable surface at the previous major's
//      release tag (TOMBSTONE_DATING_TAG above), which dates the retirement
//      before that cut without a registry row. Since #5898 the registry half
//      reads the same exact-key table check (b) reads, not a leaf-name match
//      against the conversion registry — see TOMBSTONE_AGE_MAJORS above and the
//      note below it for the two false positives that matching produced; the tag half is what dates
//      the tombstones that table never named (#25767);
//   2. the def is not reachable from the metadata-type roots (2026-08-02
//      ruling on #4650): no metadata document is ever parsed by it, so its
//      entry was over-collection and there is no author to tombstone for.
//      This waives ONLY this file's tombstone requirement — it is NOT a
//      license to change the schema (plugin manifests, connector configs and
//      other non-metadata authoring go through their own gates);
//   3. the whole def is no longer emitted — whole-schema removals are
//      adjudicated by the json-schema.manifest/ ratchet (#2978), not by
//      this per-key ratchet. Until #4725 that deferral was to nothing: the
//      ratchet's `missing` set was computed from the same-commit manifest, so
//      deleting the line deleted the evidence, exactly as hand-editing this
//      file did before #4650. The manifest deletion gate below now anchors that
//      comparison on the merge base and demands a declared removal, and it runs
//      BEFORE this check so the deferral resolves to a real verdict;
//   4. the guidance route (#18301) — the base entry was NOT `[RETIRED]`, and
//      writing the key at this build's own instance for the def is REFUSED as an
//      unrecognized key carrying the prescription its `strictObject` `guidance`
//      table (or an enumerated `guidanceSets` entry) declares for it, so an
//      author who keeps writing it is answered with the upgrade prescription
//      instead of a silent parse. This is the retirement route that deletes the
//      key from the shape
//      rather than tombstoning it in place, so it never earns the `[RETIRED]`
//      mark proof 1 starts from — proof 1 cannot apply to it at all, which is
//      why it needed a proof of its own rather than a relaxation of that clock.
//      The un-marked half is load-bearing: it keeps the two DISJOINT, so a key
//      that IS tombstoned stays on proof 1's aging clock and a `guidance` line
//      written beside it cannot shorten that. `computeGuidanceRoutes()` below is
//      the authority on what is proved and on the two deliberate narrowings.
//
// Proofs 2 and 4 are asymmetric on purpose and must stay so: proof 2 waives
// because nobody could be authoring the key, proof 4 because everybody who does
// is told what to write instead. Widening either one into the other's territory
// — "reachable enough", "prescribed enough" — waives a deletion silently, and
// this gate's whole history (#4638, #4643, #4662) is that direction of error.

/**
 * The authorable keys that were `[RETIRED]` at {@link TOMBSTONE_DATING_TAG},
 * carried through declared def renames, or null when the tag cannot be read
 * here (an offline container, or a checkout whose remote does not carry the
 * tag). Resolved at most once per run and only when a deleted line asks for it,
 * so a build that deletes nothing never pays the probe — and in a shallow
 * checkout the fetch is `--depth=1` of the one tag, guarded by the probe,
 * exactly as `resolveSurfaceBase()` fetches origin/main (#6359): it buys the
 * ability to NAME the tag and nothing else.
 *
 * Null is not a pass. The caller falls back to the registry alone and refuses
 * what the registry cannot date, so an environment that cannot see the tag can
 * only be STRICTER than one that can.
 */
let tombstoneDatingSurface: { rev: string; retired: Set<string> } | null | undefined;
function retiredAtTombstoneDatingTag(git: GitRun): { rev: string; retired: Set<string> } | null {
  if (tombstoneDatingSurface !== undefined) return tombstoneDatingSurface;
  const ref = `refs/tags/${TOMBSTONE_DATING_TAG}`;
  let probe = git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
  if (probe.status !== 0) {
    git('fetch', '--quiet', '--depth=1', 'origin', `+${ref}:${ref}`);
    probe = git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
  }
  if (probe.status !== 0) {
    console.log(
      `ℹ️  authorable-surface deletion check (#4650): release tag ${TOMBSTONE_DATING_TAG} is not\n` +
        `   readable in this checkout and could not be fetched, so deleted tombstone lines are dated\n` +
        `   by RETIRED_KEYS_BY_MAJOR alone here (#25767). That can only refuse more, never less.`,
    );
    tombstoneDatingSurface = null;
    return null;
  }
  const rev = probe.stdout.trim();
  const surface = readSurfaceKeysAtRev(
    git,
    rev,
    AUTHORABLE_SURFACE_DIR_NAME,
    'keys',
    `authorable-surface deletion check (#4650) — tombstone dating at ${TOMBSTONE_DATING_TAG} (#25767)`,
  );
  if (!surface) {
    console.log(
      `ℹ️  authorable-surface deletion check (#4650): no ${SURFACE_FILE_NAME} at ${TOMBSTONE_DATING_TAG}\n` +
        `   (${rev.slice(0, 12)}), so deleted tombstone lines are dated by RETIRED_KEYS_BY_MAJOR alone here.`,
    );
    tombstoneDatingSurface = null;
    return null;
  }
  const retired = new Set<string>();
  for (const entry of surface.entries) {
    if (!entry.endsWith(RETIRED_MARK)) continue;
    retired.add(carryAuthorableKey(entry.replace(RETIRED_MARK, '')));
  }
  tombstoneDatingSurface = { rev, retired };
  return tombstoneDatingSurface;
}

// The aging clock reads RETIRED_KEYS_BY_MAJOR — `registeredRetiredKeys()` above,
// the same exact-key map check (b) reads. There is no leaf-name matching left in
// this file (#5898).
//
// Until #5898 check (c) dated a tombstone by matching the key's LEAF against
// every ' / ' clause of every major in CONVERSIONS_BY_MAJOR / MIGRATIONS_BY_MAJOR
// and taking `Math.min` — structurally the matcher #4659 had just removed from
// check (b), and permissive in both of its halves: an unrelated clause ending in
// the same leaf proved "this was registered at all", and `Math.min` then started
// the clock at the EARLIEST such coincidence. Both of the two rows it let through
// on the real baseline were false positives, by two different mechanisms:
//
//   - `data/Index:type` (#5898's specimen) matched protocol 11's
//     `flow.node.type` — a flow node's type, nothing to do with index types — so
//     its clock started at 11 while its own honest clause `object.indexes[].type`
//     is major 17. At major 17 the row was deletable one major after its
//     retirement became visible.
//   - `api/RestApiConfig:requireAuth` matched protocol 12's `api.requireAuth`,
//     which is `rest-requireauth-default-flip`: a secure-DEFAULT flip whose own
//     step says "No metadata shape changed". Its retirement is the protocol 17
//     conversion `stack.api.requireAuth` (#3963). The clock was started from a
//     different KIND of change to the same surface.
//
// Why the historical mapping is not backfilled, and what dates it instead: a
// tombstone with no entry in RETIRED_KEYS_BY_MAJOR is dated by the previous
// major's release tag — `[RETIRED]` on the surface at `@objectstack/spec@17.0.0`
// means retired at or before the 17 cut, i.e. a ≤16.x kit, which at major 18 has
// lived its one major (#25767). Leaf-matching the conversion registry is the
// very inference #4659 removed, and this file's own git history begins at
// 17.0.0-rc.0, so it dates every pre-existing tombstone at major 17 — an
// artifact of the baseline's birth, not archaeology; the tag reads the SAME
// artifact but asks a different question of it, "was it already marked when
// the major was cut", which the birth of the file cannot fake. A tombstone the
// registry does not name AND the tag does not carry stays: fail-closed by
// construction rather than by estimate. Deleting such a line is a deliberate,
// reviewable act: declare its exact key under its true major in the table, and
// check (b2) verifies the entry still names a key this build tombstones.

interface SurfaceReachability {
  /** The metadata-type roots the BFS started from. */
  rootTypes: string[];
  /** How a def is reachable, or null when it is not. */
  reachableVia(defKey: string): 'root-graph' | 'derived-clone' | null;
}

/**
 * The type names this gate starts its BFS from — deliberately NOT the same set
 * as `listMetadataTypeSchemaTypes()`, and the difference is the whole of #17356.
 *
 * Two different questions wear the same words here, and conflating them produced
 * a false "unreachable" in the tree:
 *
 *   - **"is this a REGISTERED metadata type?"** — `listMetadataTypeSchemaTypes()`,
 *     which unions BUILTIN_METADATA_TYPE_SCHEMAS with the
 *     EXTRA_METADATA_TYPE_SCHEMAS overlay and, per **#6245**, pointedly does not
 *     enumerate UNREGISTERED_KIND_SCHEMAS: enrolling those entries there "would
 *     claim a status this change is careful not to grant" (a `MetadataTypeSchema`
 *     enum member, a DEFAULT_METADATA_TYPE_REGISTRY entry, a create seed, a place
 *     in the #4001 campaign count). That function answers its own question
 *     correctly and this file does not touch it.
 *   - **"is there an AUTHOR who could be authoring against this def?"** — the only
 *     question a REACHABILITY root set is asking, because the sole consequence of
 *     `reachableVia() === null` is waiving a tombstone on the grounds that nobody
 *     can receive the prescription. For THAT question the unregistered kinds are
 *     authored documents too: `PUT /api/v1/meta/connector/:name` and a
 *     `defineStack({ connectors: [...] })` manifest both parse a metadata document
 *     against `UNREGISTERED_KIND_SCHEMAS['connector']` (#6245 bound them there for
 *     exactly that reason), and `getMetadataTypeSchema()` resolves them as its
 *     third fallback.
 *
 * Measured on #17356: with the registered set alone the BFS starts from 26 roots,
 * closes over 5420 nodes, and misses `integration/DataSyncConfig` — two hops from
 * the `connector` root, through `syncConfig` unwrapped once through `optional` to
 * the very instance the module exports. A bare deletion of one of its baseline
 * lines was therefore waived by check (c) proof 2 as "over-collection, never parsed
 * against a metadata document", while `stack.connectors[]` parses it on every boot.
 *
 * ⛔ So do NOT "simplify" these two back into one call. They differ on purpose, in
 * the direction #6245 fixed and the direction #4650's docblock promises: one shared
 * entry marks a def reachable, because a false "reachable" demands a tombstone too
 * many while a false "unreachable" would waive one silently.
 *
 * `listUnregisteredKindSchemaTypes()` exists (#6931) so a check can ENUMERATE that
 * map and for nothing else, and being listed by it grants nothing — which is the
 * whole reason it, and not a new kind registration, is what this gate reads.
 */
function reachabilityRootTypes(): string[] {
  const types = new Set<string>(listMetadataTypeSchemaTypes());
  for (const kind of listUnregisteredKindSchemaTypes()) types.add(kind);
  return [...types].sort();
}

/**
 * Reachability of every emitted def from the metadata-type roots —
 * BUILTIN_METADATA_TYPE_SCHEMAS plus the EXTRA_METADATA_TYPE_SCHEMAS overlay
 * plus the UNREGISTERED_KIND_SCHEMAS bindings (all three behind
 * `reachabilityRootTypes()` / getMetadataTypeSchema), i.e. the schemas a metadata
 * document is actually parsed against. That union is this gate's own, and the
 * docblock on `reachabilityRootTypes()` above is the authority on why it is not
 * `listMetadataTypeSchemaTypes()`. Computed by BFS over
 * THIS build's in-memory Zod graph, per the 2026-08-02 ruling on #4650 — a
 * static import/regex approximation misses alias imports, runtime
 * registration and casts, so it is deliberately not used here.
 *
 * 'root-graph': the def's own instance is in the BFS closure.
 * 'derived-clone': the closure holds a derived copy of it — `.extend()` /
 * `.strip()` clones share no identity with (and no `_zod.parent` link to) the
 * original, but they DO share its per-property schema instances, so a def
 * whose shape entry (same name, same instance) appears in any visited object
 * node is authorable through that clone. Judged conservatively: one shared
 * entry marks the whole def reachable — a false "reachable" demands a
 * tombstone too many, a false "unreachable" would waive one silently.
 */
function computeSurfaceReachability(): SurfaceReachability {
  const rootTypes: string[] = [];
  const roots: z.ZodType[] = [];
  for (const type of reachabilityRootTypes()) {
    const schema = getMetadataTypeSchema(type);
    if (schema) {
      rootTypes.push(type);
      roots.push(schema);
    }
  }
  const visited = new Set<z.ZodType>();
  const queue = [...roots];
  while (queue.length > 0) {
    const node = queue.pop()!;
    if (visited.has(node)) continue;
    visited.add(node);
    for (const child of zodChildSchemas(node)) queue.push(child);
  }
  // (propName → propSchemaInstance) pairs of every visited object node — the
  // bridge that recognises derived clones of a def the closure never names.
  const bridged = new Map<unknown, Set<string>>();
  for (const node of visited) {
    const shape = zodShapeOf(node);
    if (!shape) continue;
    for (const [name, prop] of Object.entries(shape)) {
      if (!(prop instanceof z.ZodType)) continue;
      let names = bridged.get(prop);
      if (!names) {
        names = new Set<string>();
        bridged.set(prop, names);
      }
      names.add(name);
    }
  }
  return {
    rootTypes,
    reachableVia(defKey: string): 'root-graph' | 'derived-clone' | null {
      const schema = zodByDefKey.get(defKey);
      if (!schema) return null;
      if (visited.has(schema)) return 'root-graph';
      const shape = zodShapeOf(schema);
      if (!shape) {
        // Emitted with authorable keys but no derivable object shape: nothing
        // to bridge on, so fail closed — demand the tombstone route rather
        // than silently widening the exception.
        //
        // #5317 narrowed WHO lands here rather than changing what happens once
        // you do. Until then `zodShapeOf` read a `z.preprocess` node's IN side —
        // the transform — so every preprocess node arrived shapeless and got
        // this answer by accident rather than by measurement. One def actually
        // did: `ui/InlineAction` (a `z.preprocess` with an object OUT) read
        // 'root-graph' here, while its sole holder `ui/ElementButtonProps` — and
        // its eight `ui/Element*Props` siblings — already read null. With the
        // direction corrected it resolves its real 12-key shape, finds no bridge,
        // and answers null like the rest of that family. Fail-closed is still the
        // rule; it is just no longer the walker's default report.
        return 'root-graph';
      }
      for (const [name, prop] of Object.entries(shape)) {
        if (prop instanceof z.ZodType && bridged.get(prop)?.has(name)) return 'derived-clone';
      }
      return null;
    },
  };
}

/** Check (c) proof 4's reading: what a def really does with a key it no longer declares. */
type GuidanceVerdict =
  /** The def REFUSES the key as unrecognized, and the refusal carries the exact
   *  prescription its `strictObject` declaration owes it. */
  | 'prescribed'
  /** A declaration promises a prescription for the key and this def does not
   *  deliver it — an open door, or an error map that is not the one holding
   *  that table. The promise is the only part that was ever checkable from the
   *  registry alone, and it is not the part an author meets. */
  | 'declared-but-silent'
  /** Nothing this gate can read prescribes for this key on this def. */
  | 'none';

/** Check (c) proof 4's lookup: which keys a def answers with a prescription. */
interface GuidanceRoutes {
  /**
   * What an author who keeps writing `leaf` on `defKey` actually gets.
   *
   * THREE answers rather than a boolean, because "nothing prescribes for this
   * key" and "something prescribes for it and the author never hears it" are
   * different facts about the tree — the second is a declaration that is not
   * being kept, and a verdict that folded it into the first would report the
   * deletion in words that send its author looking for a `guidance` entry they
   * have already written.
   */
  verdictFor(defKey: string, leaf: string): GuidanceVerdict;
}

/**
 * Check (c) proof 4 (#18301): the retirement route that leaves NO tombstone.
 *
 * Proof 1 dates a retirement by its `[RETIRED]` tombstone — `retiredKey()`, which
 * keeps the key DECLARED (as `z.never()`) so it stays in the shape, stays in
 * `authorable-surface/`, and carries its own `[REMOVED]` prescription. A key
 * retired the other legal way — deleted from the shape outright, its prescription
 * moved into the closed shape's `guidance` table (`data/object.zod.ts`'s
 * `UNKNOWN_KEY_GUIDANCE` is the founding spelling; `strictObject`'s `guidance` /
 * `guidanceSets` options are the general one) — is never marked `[RETIRED]`,
 * because there is nothing left in the shape to mark. Proof 1 therefore cannot
 * apply to it, EVER: not "has not aged yet" but "has no clock".
 *
 * Until #17356 that gap was invisible, because proof 2 was answering for these
 * defs: the BFS root set omitted the four unregistered kinds, so whole families
 * read as unreachable and every deletion under them was waived as
 * over-collection. #18131 repaired the root set, and the repair is what exposes
 * the class — a guidance-route retirement on a REACHABLE def had, at that point,
 * no proof shape at all.
 *
 * ## What is proved, and from where
 *
 * What proof 4 waives a deletion on is a claim about the AUTHOR: someone who
 * keeps writing the key is answered with the upgrade prescription instead of
 * having the value dropped in silence. So it is established the way the author
 * meets it — by writing the key at this build's own instance for the def and
 * reading what comes back. Two halves, both required:
 *
 *   - **A declaration promises the prescription.** The def resolves to exactly
 *     one {@link StrictObjectDeclaration}, and that declaration's `guidance`
 *     names the exact key, or one of its `guidanceSets` ENUMERATES it. This half
 *     says which text is owed, and it is read from the tree.
 *   - **The def keeps that promise.** `safeParse` of `{ [key]: … }` against the
 *     schema `zodByDefKey` holds raises an `unrecognized_keys` issue naming the
 *     key, and that issue's message carries the declared text verbatim.
 *
 * ## ⚠️ Two things that look like door tests and are not
 *
 * Both of these were load-bearing in the first cut of this proof, and the repo's
 * own measurements say neither separates a closed door from a silent strip:
 *
 *   - **`additionalProperties: false` on the emitted artifact.** This generator
 *     converts with the default `io: 'output'`, and in output mode zod emits
 *     `additionalProperties: false` for a `.strip()` object too — the post-parse
 *     shape genuinely has no extra keys, whether they were refused or dropped.
 *     Measured and written down in
 *     `docs/audits/2026-07-unknown-key-strictness-ledger.md` ("strictness does
 *     not change the published JSON Schema", verified there by regenerating both
 *     ways to a byte-identical artifact). A condition that answers the same for
 *     both cases cannot be the thing that excludes one of them, so the artifact
 *     read is GONE from this proof rather than restated more carefully.
 *   - **Shape identity against the declaration registry.** `strictObjectError()`
 *     registers a declaration WITHOUT closing the shape (`view.zod.ts`'s
 *     `FormFieldBaseSchema` is the shipped case), and `Strict.strip()` /
 *     `z.object(Strict.shape)` build a clone that shares every shape ENTRY with a
 *     closed declaration while leaving the door open. Either one satisfies the
 *     identity match while the author's write is dropped in silence — the one
 *     direction this gate must not err in. The match stays, because it is how the
 *     owed text is found; what it is no longer asked to prove is closure.
 *
 * ## Why the probe reads `unrecognized_keys`, and why it reads the message
 *
 * `unrecognized_keys` is the ONLY issue code a `guidance` table is ever consulted
 * from — `strictUnknownKeyError` returns undefined for every other code — and the
 * prescription is appended to that message verbatim, one bullet per key. So the
 * issue's presence is exactly "the door refused this write", and the declared
 * text appearing in its message is exactly "the map this def parses through is
 * the one holding that table" — which shape identity alone cannot tell, since a
 * clone can share a shape without sharing an error map. ⛔ No message WORDING is
 * pinned by this: the needle is read out of the tree, from the very declaration
 * the first half matched, so a rewritten prescription moves both sides together.
 *
 * ## Why `strictObjectDeclarations()` and not the built schema
 *
 * A `guidance` table is consumed inside a closure (`strictObjectError`'s deferred
 * error map) and leaves no mark on the instance — and any mark it did leave would
 * not survive the `.extend()` / `.superRefine()` clones, which is the very trap
 * `strict-object.ts` records for the audit registry. The registry is the one
 * handle, and it is recorded at construction, which by this point in the run has
 * happened for every emitted def: the JSON-Schema pass above walked all of them.
 *
 * ## The two narrowings, both deliberate, both fail-closed
 *
 *   - **Exactly one matching declaration.** A declaration is matched to a def by
 *     shape IDENTITY — same key set, and every entry the same Zod instance —
 *     because `z.object(shape)` copies the shape object while sharing its entries
 *     (`.strict()` clones again). An EMPTY shape is excluded outright: it matches
 *     every other empty shape, and on the shipped graph that alone was 6 defs
 *     answering to 9 declarations each. Where two declarations still answer, this
 *     returns "no evidence" rather than unioning them — a wrong table here waives
 *     a deletion silently, which is the one direction this gate must not err in.
 *   - **A `guidanceSets` PATTERN does not count.** `keySetMatches` decides
 *     membership for both forms, but only an enumerated `keys: [...]` list NAMES
 *     the key; a `RegExp` claims a family whose members were never written down,
 *     so it cannot distinguish "this key was retired with a prescription" from
 *     "this key happens to be spelled like a wrong-layer pointer". The pattern
 *     sets prove nothing here and still prescribe to authors exactly as before.
 *
 * Everything else fails closed by construction: a def with no shape, an empty
 * shape, an ambiguous match, a probe that throws, a parse that SUCCEEDS with the
 * key in it, a union or pipe the probe cannot drive to a single door, or a refusal
 * whose message does not carry the declared text — all read as "no evidence",
 * never as "proved". ⛔ And the verdict for the second half says only THAT the
 * prescription did not arrive, never WHY: at `88aa326deb` that state held 9 keys
 * on 4 defs, 3 of those 4 defs unions carrying 7 of the 9 keys — for a union
 * "the door is open" would be a guess this gate has not measured, the mistake
 * this proof's first cut made about `additionalProperties` and must not repeat
 * one layer down.
 *
 * Every count above is a reading of ONE tree — objectstack-ai/objectstack
 * `88aa326deb`, where #18579 re-took all of them with THIS instrument — and each
 * is written beside the population it counts: of the 1527 emitted defs, 258
 * resolve to exactly one declaration, and 147 of those 258 name a key the def
 * does not declare; those 147 defs promise 779 keys, of which 770 are delivered
 * and the 9 above are not. Which defs sit in that last group is a fact about the
 * graph at that commit and not a property of this proof — closing an open door
 * moves it — so a later reader RE-MEASURES rather than re-dates these, and ⛔
 * derives none of them from the #18301 PR body, whose census row gives the 147
 * population the 258 count: a count wearing another population's label is the
 * defect this docblock was corrected for.
 * `integration/DataSyncConfig` has NO route (its shape is not a `strictObject`
 * and nothing prescribes for `schedule`), so this proof does not reach the
 * 2026-09-10 ruling that withheld that tombstone.
 */
function computeGuidanceRoutes(): GuidanceRoutes {
  const shapeSignature = (shape: Record<string, unknown>): string =>
    JSON.stringify(Object.keys(shape).sort());
  const bySignature = new Map<string, StrictObjectDeclaration[]>();
  for (const decl of strictObjectDeclarations()) {
    // See "the two narrowings" above: an empty shape carries no identity.
    if (Object.keys(decl.shape).length === 0) continue;
    const signature = shapeSignature(decl.shape);
    const list = bySignature.get(signature);
    if (list) list.push(decl);
    else bySignature.set(signature, [decl]);
  }
  /** defKey -> key -> the prescription its declaration OWES for that key. */
  const promised = new Map<string, ReadonlyMap<string, string> | null>();
  const verdicts = new Map<string, GuidanceVerdict>();

  const promisesFor = (defKey: string): ReadonlyMap<string, string> | null => {
    if (promised.has(defKey)) return promised.get(defKey) ?? null;
    const computed = ((): ReadonlyMap<string, string> | null => {
      const schema = zodByDefKey.get(defKey);
      if (!schema) return null;
      const shape = zodShapeOf(schema);
      if (!shape || Object.keys(shape).length === 0) return null;
      const matched = (bySignature.get(shapeSignature(shape)) ?? []).filter((decl) =>
        Object.entries(decl.shape).every(([name, prop]) => shape[name] === prop));
      if (matched.length !== 1) return null;
      const { options } = matched[0]!;
      const owed = new Map<string, string>();
      // `name in shape` drops an entry filed under a key the shape DECLARES. Such an
      // entry is a false claim about its own schema — `guidance` is consulted only
      // from the `unrecognized_keys` path, which a declared key never reaches — so
      // it prescribes about a door no author arrives at and must prove nothing
      // here. The `alias-integrity` audit says the same from the other side; this
      // gate computes it rather than importing the guarantee. (What keeps proof 4
      // disjoint from proof 1 is the un-marked gate at the CALL SITE, not this
      // line: a tombstone is in the shape at HEAD but its baseline entry is what
      // check (c) reads, and the two can disagree.)
      for (const [name, prescription] of Object.entries(options.guidance ?? {})) {
        if (!(name in shape)) owed.set(name, prescription);
      }
      // Precedence, as `strictUnknownKeyError` resolves it: an exact `guidance`
      // entry wins over every set, and among sets the first declared one answers.
      // Read the same way here so the text this gate expects is the text that
      // surface really emits.
      for (const set of options.guidanceSets ?? []) {
        if (set.keys instanceof RegExp) continue;
        for (const name of set.keys) {
          if (!(name in shape) && !owed.has(name) && keySetMatches(set, name)) {
            owed.set(name, set.prescription);
          }
        }
      }
      return owed;
    })();
    promised.set(defKey, computed);
    return computed;
  };

  /**
   * Write the key at the def and read the answer.
   *
   * The value is irrelevant and never parsed — a key the shape does not declare
   * is rejected before its value is looked at — so `null` is used rather than
   * anything that could accidentally satisfy a declared key if the shape ever
   * regains one.
   *
   * A throw is an answer too, and it is "no evidence": a def whose parse cannot
   * be driven from here has not been shown to refuse anything.
   */
  const delivers = (defKey: string, key: string, prescription: string): boolean => {
    const schema = zodByDefKey.get(defKey);
    if (!schema) return false;
    try {
      const result = schema.safeParse({ [key]: null });
      if (result.success) return false;
      const issue = result.error.issues.find(
        (candidate) =>
          candidate.code === 'unrecognized_keys' &&
          ((candidate as { keys?: readonly string[] }).keys ?? []).includes(key),
      );
      return issue !== undefined && issue.message.includes(prescription);
    } catch {
      return false;
    }
  };

  return {
    verdictFor(defKey: string, leaf: string): GuidanceVerdict {
      const cacheKey = `${defKey}:${leaf}`;
      const cached = verdicts.get(cacheKey);
      if (cached !== undefined) return cached;
      const prescription = promisesFor(defKey)?.get(leaf);
      const verdict: GuidanceVerdict =
        prescription === undefined
          ? 'none'
          : delivers(defKey, leaf, prescription)
            ? 'prescribed'
            : 'declared-but-silent';
      verdicts.set(cacheKey, verdict);
      return verdict;
    },
  };
}

/**
 * ⚠️ Every byte of this string is part of the anchor file's canonical form —
 * `readCommittedSurfaceBase` compares the committed file against
 * `serializeSurfaceBase()` and treats any difference as a hand-edit, fatally.
 * So changing this text is not a comment edit: changed HERE ALONE it leaves the
 * committed anchor non-canonical in every checkout, which is the deliberate act
 * #5358 made explicit, read as an accident.
 *
 * It is nevertheless changeable WITHOUT re-anchoring, and #14612 measured that:
 * the canonical form is `serializeSurfaceBase(committed.baseRev, committed.keys)`,
 * so a diff that rewrites this constant AND `authorable-surface.base.json`'s
 * `description` to the same bytes leaves `baseRev` and `keys` untouched and
 * `check:authorable-surface` green. Both halves in one reviewed diff, or neither —
 * a one-sided edit is the fatal case above, and `build-schemas-check-mode.*.test.ts`
 * are what say so, because they seed their fixtures with the description read off the
 * committed file and run THIS generator against them.
 *
 * "Written only by `gen:schema`" still UNDER-states the rule rather than
 * contradicting it: the writer is still this generator (`scripts/build-schemas.ts`),
 * but only in its `--update-base` mode (`gen:authorable-surface-base`), never on a
 * plain build. Narrowing in the safe direction. Whoever next re-anchors should
 * bring the sentence with them, in that same reviewed diff.
 */
const SURFACE_BASE_DESCRIPTION =
  '⛔ NOT the live surface — a pinned anchor for the deletion gate; the live surface is ' +
  '`authorable-surface/*.json`. ⛔ Never answer "is this key authorable today?" from this file: ' +
  'it is a snapshot at `baseRev`, so every key authored since is missing from it, and reading it ' +
  'alone yields false negatives that grow with the lag (`check:authorable-surface` prints the ' +
  'current delta on every run — ⛔ never hard-code that number). Ask the live ratchet instead, or ' +
  'read the UNION of ratchet and anchor where no key may be dropped: ' +
  '`scripts/docs-audit/affected-docs.mjs` is the reference consumer for that union read, and its ' +
  '`--self-test` pins both halves — that a key added after `baseRev` is still authorable, and that ' +
  'the `[RETIRED]` tombstone annotation the ratchet carries is stripped rather than matched. What ' +
  'this file IS, and the only question it answers: in-tree anchor for the authorable-surface ' +
  'deletion gate (#4650, #5235) — a verbatim copy of the keys in authorable-surface/ as they stood ' +
  'at `baseRev`, a commit on origin/main. A build that CAN reach origin/main anchors on the merge ' +
  'base instead, and re-verifies this file against `baseRev` — so a PR that edits it to hide a ' +
  'deletion goes red wherever the network exists. A build that CANNOT reach GitHub (image-build ' +
  'stages, air-gapped, fork, historical-tag reproduction) anchors here instead of failing. Written ' +
  'only by `gen:schema`, only from a git-resolved baseline — never from the build that is being ' +
  'checked. See #5235; #14612 for why the negative leads.';

/** Canonical bytes of the in-tree anchor — the one form the generator writes. */
function serializeSurfaceBase(baseRev: string, keys: string[]): string {
  const doc: AuthorableSurfaceBase = { description: SURFACE_BASE_DESCRIPTION, baseRev, keys };
  return serializeShard(doc);
}

/**
 * The authorable surface at an upstream revision, from whichever layout that
 * revision carried (#5837).
 *
 * Every caller below is a gate reading a baseline out of GIT — an already-merged
 * commit, immutable by construction. Revisions from before the sharding
 * migration hold the single `authorable-surface.json`; they always will, and no
 * producer exists that could be fixed instead. The tree's OWN surface is read by
 * `aggregateCategoryShards`, which knows the sharded layout and nothing else, so
 * this is not a tolerant read of anything a PR can write.
 *
 * `context` names the gate in the failure so a baseline problem does not read as
 * a problem with the commit under test.
 */
function readSurfaceKeysAtRev(
  git: GitRun,
  rev: string,
  dirName: string,
  // `ShardArrayField`, not a re-spelled copy of it. This parameter used to read
  // `'keys' | 'schemas'` — a hand-written narrowing of the exported union that
  // `readShardedKeysAtRev` below actually takes. When #4666 added `'defaults'`
  // to `ShardArrayField` and a call site passing it, the copy here was left
  // behind and no type checker existed to say so (#5475). Harmless at runtime,
  // since the value is only forwarded, but it is the drift this program is for.
  field: ShardArrayField,
  context: string,
): { entries: string[] } | null {
  const read = readShardedKeysAtRev(git, rev, dirName, field);
  if (read === null) return null;
  if ('error' in read) {
    console.error(`\n❌ ${context}: ${read.error}`);
    process.exit(1);
  }
  if (read.layout === 'legacy') {
    console.log(
      `ℹ️  ${context}: ${rev.slice(0, 12)} predates the ${dirName}/ split, so its baseline was read\n` +
        `   from the retired single file. Same keys, same verdict (#5837).`,
    );
  }
  return { entries: read.entries };
}

/**
 * The committed in-tree anchor, or null when the file is absent.
 *
 * Malformed or non-canonical bytes are fatal in BOTH modes, deliberately: this
 * file exists to be the baseline a commit cannot rewrite, so a hand-edit here is
 * the #4650 attack itself, not a formatting slip to repair silently (#4662 made
 * the same call for the authorable surface). Regenerating it needs origin/main,
 * which is exactly the environment where that hand-edit is also detectable.
 */
function readCommittedSurfaceBase(): { raw: string; doc: AuthorableSurfaceBase } | null {
  if (!fs.existsSync(AUTHORABLE_SURFACE_BASE_PATH)) return null;
  const raw = fs.readFileSync(AUTHORABLE_SURFACE_BASE_PATH, 'utf-8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    console.error(`\n❌ ${SURFACE_BASE_FILE_NAME} is not valid JSON (#5235): ${error}`);
    process.exit(1);
  }
  const doc = parsed as AuthorableSurfaceBase;
  if (!/^[0-9a-f]{40}$/.test(doc?.baseRev ?? '') || !Array.isArray(doc?.keys)) {
    console.error(
      `\n❌ ${SURFACE_BASE_FILE_NAME} is malformed (#5235): it must carry a 40-hex \`baseRev\` and a\n` +
        `   \`keys\` array — the ${SURFACE_FILE_NAME} content at that commit.\n\n` +
        `   Restore it (\`git checkout -- packages/spec/${SURFACE_BASE_FILE_NAME}\`), or delete it and\n` +
        `   run \`${REANCHOR_COMMAND}\` in a checkout that can reach origin/main.`,
    );
    process.exit(1);
  }
  if (raw !== serializeSurfaceBase(doc.baseRev, doc.keys)) {
    console.error(
      `\n❌ ${SURFACE_BASE_FILE_NAME} does not match its generated form (#5235).\n\n` +
        `   This file is the deletion gate's anchor — the baseline a commit is not supposed to be\n` +
        `   able to rewrite. Every byte in it must come from the generator, so a hand-edit is fatal\n` +
        `   here rather than repaired (the same call #4662 made for ${SURFACE_FILE_NAME}).\n\n` +
        `   Restore it (\`git checkout -- packages/spec/${SURFACE_BASE_FILE_NAME}\`), or delete it and\n` +
        `   run \`${REANCHOR_COMMAND}\` in a checkout that can reach origin/main.`,
    );
    process.exit(1);
  }
  return { raw, doc };
}

/**
 * Git, run in the package directory — the one runner every check below shares
 * (`resolveSurfaceBase()` used to hold a private copy of it; the anchor's
 * monotonicity guard needs the same one, at a different point in the script).
 */
const GIT_IN_PACKAGE_TIMEOUT_MS = 60_000;
const gitInPackage: GitRun = (...args: string[]) => ({
  // A network-less environment that BLACKHOLES rather than refuses (proxied
  // air gaps do) would otherwise hang the whole build in the self-heal fetch.
  ...spawnSync('git', args, {
    cwd: PKG_DIR,
    encoding: 'utf-8' as const,
    timeout: GIT_IN_PACKAGE_TIMEOUT_MS,
  }),
  // Carried on the result so a killed call's message can name the limit
  // (`describeGitFailure`): spawnSync reports the timeout, not its length.
  timeoutMs: GIT_IN_PACKAGE_TIMEOUT_MS,
});

/**
 * Make one commit READABLE in this checkout, fetching it when the tree does not
 * hold it yet (#5235, factored out for #6452's second caller).
 *
 * `--depth=1` is the whole point rather than a compromise: the commit is wanted
 * for its TREE — the shards under it — never for a walk, and every consumer here
 * already treats a truncated walk as "no answer" rather than as a verdict. A
 * deeper fetch would be a bounded workaround for the truncation instead of a read
 * of the one commit the gate names, which #6452 rejected in as many words ("把
 * 「永远走不通」换成「偶尔走不通」,更难诊断").
 *
 * False means neither the checkout nor the remote can produce it: an offline
 * container, or a rev nothing upstream advertises. Callers decide what that
 * costs them; none of them may treat it as a pass.
 */
function ensureCommitPresent(git: GitRun, rev: string): boolean {
  if (git('cat-file', '-e', `${rev}^{commit}`).status === 0) return true;
  // Shallow checkout (CI's typecheck job): ask the remote for that one commit.
  git('fetch', '--quiet', '--depth=1', 'origin', rev);
  return git('cat-file', '-e', `${rev}^{commit}`).status === 0;
}

/**
 * The in-tree anchor must be an authentic copy of an UPSTREAM commit's baseline,
 * and this is the environment that can prove it (#5235).
 *
 * Two facts, both checked against origin/main rather than against anything the
 * commit under test controls:
 *
 *   1. `baseRev` is an ancestor of origin/main — a PR cannot point it at one of
 *      its own commits, because its own commits are not upstream. Decidable only
 *      where history is walkable, so a shallow checkout says so and skips it;
 *   2. the recorded keys ARE that commit's authorable-surface keys, aggregated
 *      across its shards. This
 *      one holds everywhere the object can be read, shallow included.
 *
 * Together those make hand-editing the anchor pointless: the only way to shed a
 * line from it is to shed the line from an already-merged upstream commit, which
 * a PR cannot do. A shallow clone may not hold the object at all; the run then
 * says so and continues, because in that environment the merge-base anchor — not
 * this file — is what the deletion check ran on anyway.
 */
function verifyCommittedSurfaceBase(
  git: GitRun,
  tip: string,
  resolved: { rev: string; keys: string[] },
  committed: AuthorableSurfaceBase,
): void {
  const rev = committed.baseRev;
  const short = rev.slice(0, 12);
  const fix =
    `   Run \`${REANCHOR_COMMAND}\` and commit the result — that mode writes\n` +
    `   this file from the git-resolved baseline, which is the only thing it may come from.`;

  // Fast path, and the common one right after a refresh: the anchor names the
  // very rev this run resolved out of git, so the baseline to compare against is
  // already in hand — no object lookup, and no ancestry question either.
  //
  // What makes it sound is a property of `resolved`, not of the equality: those
  // keys were READ OUT OF GIT at that rev, never out of this file. Every producer
  // of a `SurfaceBaseResolution.gitAnchor` goes through `readSurfaceKeysAtRev`,
  // including the shallow re-anchor added by #6452 — which is the one caller that
  // can make `rev === resolved.rev` true by CONSTRUCTION rather than by
  // coincidence, and would therefore be exactly where a file-validating-file
  // comparison could hide. Keeping the keys git-sourced is what stops it; the pin
  // is behavioural (a key shed from this file is still caught under `.git/shallow`
  // — see build-schemas-check-mode.git-topology.test.ts) rather than a comment asserting it.
  //
  // The ancestry half is NOT established by that caller, and cannot be: a
  // truncated history cannot show the rev is upstream. It is the rev the tree
  // under test records — always, since #24359 — so the verdict is a function of
  // that commit; that the rev is upstream is proved by the arm below wherever
  // history is walkable, which is the path this repository's own PR gate runs
  // (see `resolveBaselineWithoutMergeBase`).
  if (rev === resolved.rev) {
    compareAnchorKeys(resolved.keys, committed, short, fix);
    return;
  }

  if (!ensureCommitPresent(git, rev)) {
    console.log(
      `ℹ️  ${SURFACE_BASE_FILE_NAME}: commit ${short} is not in this checkout and could not be\n` +
        `   fetched, so its authenticity is unverifiable here. This run anchored on the merge base\n` +
        `   regardless (#5235).`,
    );
    return;
  }
  // Ancestry is only decidable where history is WALKABLE. CI checks out shallow
  // (depth 1) and the fetch above grafts `rev` as its own shallow root, so
  // `merge-base --is-ancestor` answers "not an ancestor" for a commit that
  // demonstrably is one — the same truncation the merge-base fallback above
  // already accounts for, and it fails the whole build if trusted (caught on this
  // change's own first CI run). Ask whether the answer can mean anything first —
  // through `probeAncestry`, the ONE reading of those exit codes this file has
  // (#5370/#5847). It used to be open-coded here, which also meant git DECLINING
  // to answer (exit 128, the cloud#1116 trap) was read as a verdict of "not an
  // ancestor" and failed the build; the shared reading tells the two apart.
  const ancestry = probeAncestry(git, rev, tip);
  if (ancestry.answer === 'unknown') {
    console.log(
      ancestry.reason === 'shallow'
        ? `ℹ️  ${SURFACE_BASE_FILE_NAME}: shallow checkout — cannot walk history to confirm ${short} is\n` +
            `   on origin/main, so only its recorded keys are verified here (#5235). A full clone checks both.`
        : `ℹ️  ${SURFACE_BASE_FILE_NAME}: \`git merge-base --is-ancestor\` did not answer about ${short}\n` +
            `   (exit ${ancestry.status}): ${ancestry.stderr} — so only its recorded keys are verified here (#5235).`,
    );
  } else if (ancestry.answer === 'no') {
    console.error(
      `\n❌ ${SURFACE_BASE_FILE_NAME} names a baseRev (${short}) that is NOT an ancestor of\n` +
        `   origin/main (#5235).\n\n` +
        `   The anchor for the #4650 deletion gate has to be a baseline this commit cannot rewrite,\n` +
        `   so it may only mirror an already-merged upstream commit. A rev off origin/main is either\n` +
        `   a local commit (which the PR does control) or a rewritten history.\n\n${fix}`,
    );
    process.exit(1);
  }
  const upstream = readSurfaceKeysAtRev(
    git,
    rev,
    AUTHORABLE_SURFACE_DIR_NAME,
    'keys',
    `${SURFACE_BASE_FILE_NAME} anchor verification (#5235)`,
  );
  if (!upstream) {
    console.error(
      `\n❌ ${SURFACE_BASE_FILE_NAME} names baseRev ${short}, which has no ${SURFACE_FILE_NAME}\n` +
        `   to mirror (#5235).\n${fix}`,
    );
    process.exit(1);
  }
  compareAnchorKeys(upstream.entries, committed, short, fix);
}

/** The anchor's keys must BE the upstream baseline it names — in both directions. */
function compareAnchorKeys(
  upstreamKeys: string[],
  committed: AuthorableSurfaceBase,
  short: string,
  fix: string,
): void {
  const recorded = new Set(committed.keys);
  const upstream = new Set(upstreamKeys);
  const shed = upstreamKeys.filter((k) => !recorded.has(k));
  const invented = committed.keys.filter((k) => !upstream.has(k));
  if (shed.length === 0 && invented.length === 0) return;
  console.error(
    `\n❌ ${SURFACE_BASE_FILE_NAME} is not the baseline it claims to be (#4650, #5235):\n` +
      `   it says it mirrors ${SURFACE_FILE_NAME} at ${short}, but ${shed.length} line(s) are missing\n` +
      `   from it and ${invented.length} line(s) are not in that commit at all.`,
  );
  for (const k of shed.slice(0, 10)) console.error(`     - ${k}  (at ${short}, absent here)`);
  for (const k of invented.slice(0, 10)) console.error(`     + ${k}  (here, absent at ${short})`);
  if (shed.length + invented.length > 20) console.error(`     … and ${shed.length + invented.length - 20} more`);
  console.error(
    `\n   A build that cannot reach GitHub anchors the deletion gate on this file, so shedding a\n` +
      `   line here is the #4650 bypass moved one file over. It is caught in every environment that\n` +
      `   CAN reach origin/main, which is every dev checkout and every CI run.\n\n${fix}`,
  );
  process.exit(1);
}

/**
 * `merge-base --is-ancestor`, read as the THREE answers it gives (#5370).
 *
 * Extracted so the two places that need this direction — the re-anchor guard
 * below and the drift notice further down (#5847) — decide it ONCE, with one
 * reading of the exit codes. Two independent determinations of one direction is
 * how the two answers drift apart later, and this file already paid for the
 * drift: the notice used to infer direction from a key subtraction and printed
 * the opposite of what the guard said about the very same pair of revs.
 *
 * 0 is "ancestor", 1 is "not an ancestor", and anything else (128 with a
 * `fatal:`, or `null` from the timeout) is git declining to answer. Folded into
 * a `&&`/`||` chain the third collapses into the second and an ERROR becomes a
 * verdict — the trap cloud#1116 paid for.
 *
 * Shallow history makes a FOURTH reading necessary, and it is asymmetric. A
 * truncated walk can only ever LOSE reachability, never invent it, so exit 0 is
 * proof wherever it appears — while exit 1 in a shallow checkout means nothing at
 * all (#5358's own first CI run was failed by exactly that answer, about a commit
 * that plainly was an ancestor; the same false 1 is reproducible today in any
 * agent container, where the anchor's `baseRev` sits in `.git/shallow` as its own
 * grafted root). So shallowness is consulted only to decide whether a NEGATIVE
 * counts — never to discard a positive, which would refuse re-anchors that are
 * demonstrably fine.
 *
 * What each caller DOES with `unknown` is the caller's own disposition, and the
 * two differ on purpose: the guard fails closed (refuses the write), the notice
 * simply declines to name a direction. Neither may turn it into a verdict.
 */
type Ancestry =
  | { answer: 'yes' }
  | { answer: 'no' }
  | { answer: 'unknown'; reason: 'git-declined'; status: number | null; stderr: string }
  | { answer: 'unknown'; reason: 'shallow' };

function probeAncestry(git: GitRun, ancestor: string, descendant: string): Ancestry {
  const probe = git('merge-base', '--is-ancestor', ancestor, descendant);
  // Reachability was demonstrated. Truncation cannot fake that, so this is the
  // one answer that stands in every checkout, shallow included.
  if (probe.status === 0) return { answer: 'yes' };
  if (probe.status !== 1) {
    return {
      answer: 'unknown',
      reason: 'git-declined',
      status: probe.status,
      stderr: describeGitFailure(probe).split('\n')[0],
    };
  }
  // A negative, on the other hand, is only meaningful where history is WALKABLE —
  // the same truncation `verifyCommittedSurfaceBase` accounts for. There it SKIPS
  // a verification, which is safe; for the guard below it would BLESS a write,
  // which is not, and for the notice it would print a direction backwards.
  if (git('rev-parse', '--is-shallow-repository').stdout.trim() === 'true') {
    return { answer: 'unknown', reason: 'shallow' };
  }
  return { answer: 'no' };
}

/**
 * Where the committed anchor sits relative to the baseline THIS build resolved
 * (#5847) — the question the drift notice has to answer before it can word
 * itself, decided on `probeAncestry` above rather than on a key subtraction.
 *
 * `unordered` is not a failure and not a fallback: it is the honest answer in a
 * shallow checkout (CI's own typecheck job is one), when git declines, and in
 * the genuinely unordered case where two authentic origin/main ancestors sit on
 * different branches of a merge. Naming a direction there would be exactly the
 * defect this exists to remove, one state over.
 */
type AnchorRelation = { kind: 'behind' } | { kind: 'ahead' } | { kind: 'unordered'; why: string };

function relateAnchorToBaseline(git: GitRun, committedRev: string, resolvedRev: string): AnchorRelation {
  const forward = probeAncestry(git, committedRev, resolvedRev);
  if (forward.answer === 'yes') return { kind: 'behind' };
  const backward = probeAncestry(git, resolvedRev, committedRev);
  if (backward.answer === 'yes') return { kind: 'ahead' };
  // Only a definitive negative BOTH ways is a real fork; anything else is an
  // answer nobody has, and the two are told apart because their remedies differ.
  const unusable = forward.answer === 'unknown' ? forward : backward.answer === 'unknown' ? backward : null;
  if (!unusable) {
    return {
      kind: 'unordered',
      why: 'neither commit is an ancestor of the other — they sit on different branches of a merge',
    };
  }
  return {
    kind: 'unordered',
    why:
      unusable.reason === 'shallow'
        ? 'shallow checkout — a "not an ancestor" answer is not usable about a truncated history'
        : `\`git merge-base --is-ancestor\` did not answer (exit ${unusable.status}): ${unusable.stderr}`,
  };
}

/**
 * The anchor moves FORWARD, or it does not move (#5370).
 *
 * Called immediately before the only write, so a re-anchor may replace `baseRev`
 * only with a commit the committed `baseRev` is an ancestor of. Everything the
 * gate normally proves is *about a single rev* — that it is on origin/main and
 * that its keys are that commit's surface — and a rev the branch merely forked
 * from earlier passes both. So a backwards move is invisible to every other
 * check: `verifyCommittedSurfaceBase` is green before and after, and so is
 * `check:authorable-surface`. The loss is real anyway. The anchor main advanced
 * is replaced by an older one, so a retirement main had already anchored past
 * comes back, the deletion gate stops seeing it, and the offline consumers of
 * #5235 get a baseline older than the published one.
 *
 * The three-plus-one readings of `merge-base --is-ancestor` live in
 * `probeAncestry` above, shared with the drift notice (#5847). What is decided
 * HERE is the disposition on `unknown`, and it is to fail CLOSED: an ancestry
 * nobody could establish refuses the write rather than defaulting to one of the
 * two answers.
 */
function assertAnchorMovesForward(git: GitRun, committedRev: string, resolvedRev: string): void {
  if (committedRev === resolvedRev) return;
  const from = committedRev.slice(0, 12);
  const to = resolvedRev.slice(0, 12);
  const refuseIndeterminate = (why: string): never => {
    console.error(
      `\n❌ --update-base cannot establish which way ${SURFACE_BASE_FILE_NAME} would move (#5370).\n\n` +
        `   committed baseRev: ${from}\n` +
        `   resolved baseline: ${to}   (merge base of HEAD with origin/main)\n\n` +
        `   ${why}\n\n` +
        `   The anchor may only ever move forward, so an ancestry that could not be established\n` +
        `   refuses the write instead of defaulting to one of the two answers. Re-anchor from a\n` +
        `   checkout with walkable history (\`git fetch --unshallow origin\`, or a full clone) and\n` +
        `   run \`${REANCHOR_COMMAND}\` there.`,
    );
    process.exit(1);
  };

  const probe = probeAncestry(git, committedRev, resolvedRev);
  if (probe.answer === 'yes') return;
  if (probe.answer === 'unknown') {
    return refuseIndeterminate(
      probe.reason === 'git-declined'
        ? `\`git merge-base --is-ancestor ${from} ${to}\` did not answer (exit ${probe.status}):\n` +
            `   ${probe.stderr}`
        : 'This is a shallow checkout: history is truncated, so `merge-base --is-ancestor` reports\n' +
            `   "not an ancestor" about commits that plainly are one — ${from} is very likely one of\n` +
            '   them (a `--depth=1` fetch grafts it in as its own root, unreachable from origin/main).',
    );
  }
  console.error(
    `\n❌ --update-base would move ${SURFACE_BASE_FILE_NAME} BACKWARDS (#5370).\n\n` +
      `   committed baseRev: ${from}\n` +
      `   resolved baseline: ${to}   (merge base of HEAD with origin/main)\n\n` +
      `   ${to} is not a descendant of ${from}, so re-anchoring here would replace an anchor main\n` +
      `   has already advanced with an older one. Both are authentic — ${to} is a real origin/main\n` +
      `   ancestor and its keys are that commit's surface verbatim — which is exactly why no other\n` +
      `   gate objects: this file's authenticity check passes, check:authorable-surface passes, and\n` +
      `   the only trace left is a reverse baseRev move in the diff, indistinguishable at a glance\n` +
      `   from the #4650 attack shape. What it silently drops is whatever main anchored past in\n` +
      `   between, a retirement included.\n\n` +
      `   HEAD's merge base with origin/main is behind the committed anchor. Bring HEAD up to date\n` +
      `   and COMMIT that first — \`git fetch origin main\` then merge or rebase — and re-anchor on\n` +
      `   the result: \`${REANCHOR_COMMAND}\`.`,
  );
  process.exit(1);
}

/**
 * The baseline anchor for a checkout where `merge-base HEAD origin/main` cannot
 * answer — a shallow one, which is every CI job that does not ask for
 * `fetch-depth: 0`, every agent container, and every hermetic rebuild of a
 * pinned commit (a sibling repository's CI fetching one commit at `--depth=1`,
 * a bisect step, a release re-cut).
 *
 * ── The rule: the commit under test is judged against what IT records ───────
 * The rev is the `baseRev` of THIS tree's `authorable-surface.base.json`, and
 * nothing else. Its keys, its manifest and its defaults are then read out of
 * git AT that rev (never out of the file), and `verifyCommittedSurfaceBase`
 * compares the file's keys against them, so the file still cannot vouch for
 * itself. What the rev is never taken from is origin/main — not its tip, and not
 * the rev origin/main's own copy of the anchor names — because either one makes
 * the verdict about this commit a function of wherever main happens to point
 * when the build runs (#24359). Measured on the commit
 * `@objectstack/spec@18.0.0-next.3` was released from, rebuilt in a `--depth=1` clone: green while
 * the anchor commit was fetchable and main still named the same anchor, red
 * (`3 schema(s) left the published set`, every one of them added on main AFTER
 * that release) once the build fell back to main's tip, and red the same way
 * under a main that had re-anchored past the release. The schemas a commit is
 * judged against must be schemas that commit could have known about.
 *
 * ── Why the tip was never the right answer ──────────────────────────────────
 * Under a TIP anchor, "main added a key after this commit forked" and "this
 * commit deleted a key" are the SAME fact, and the gate reports the first as the
 * second: #6359 measured PR #6356, which touched no packages/spec file at all,
 * being told it had deleted `ui/BulkActionDef:requiredPermissions` — a key main
 * had just ADDED. The rev origin/main's anchor names has the same flaw one step
 * removed: it is upstream, but it may be NEWER than the commit under test, which
 * narrows the false-positive window without closing it.
 *
 * ── What this trades, and where the trade is paid back ──────────────────────
 * A truncated history cannot prove that `baseRev` is UPSTREAM: `merge-base
 * --is-ancestor` answers "not an ancestor" about a commit that plainly is one,
 * so a tree whose `baseRev` names one of its own commits is not refutable here.
 * That half of the anchor's authenticity is proved where history is walkable —
 * the merge-base path above it, whose `verifyCommittedSurfaceBase` refuses a
 * `baseRev` that is not an ancestor of origin/main — and that is the path this
 * repository's own PR and merge-queue gate runs (its checkout asks for
 * `fetch-depth: 0` precisely so `merge-base` answers). So the ratchet's teeth on
 * a PR are where they were; what a shallow job stops doing is overriding the
 * commit's own anchor with main's.
 *
 * ── With no anchor to read, the run refuses ─────────────────────────────────
 * No `authorable-surface.base.json` in the tree, or a `baseRev` this checkout
 * cannot read and the remote will not serve: there is no baseline that belongs
 * to this commit, and the old answer — anchor on the tip and warn — was a verdict
 * about main, not about the commit. A refusal names what is missing instead of
 * accusing the commit of a deletion it never made. ⛔ Never a skip: "the
 * comparison could not run" must not read as "nothing was removed".
 */
function resolveBaselineWithoutMergeBase(
  git: GitRun,
  committed: AuthorableSurfaceBase | null,
): { rev: string; why: string } | { refusal: string } {
  const remedy =
    `   A checkout with walkable history anchors on the merge base instead: in CI, run the\n` +
    `   step \`Fetch this commit's history and the base branch\` before this build (ci.yml), or\n` +
    `   give the checkout \`fetch-depth: 0\` (lint.yml); locally, \`git fetch --unshallow origin\`.`;
  if (!committed) {
    return {
      refusal:
        `\n❌ No baseline to anchor the deletion checks on: this history is truncated, so\n` +
        `   \`merge-base HEAD origin/main\` cannot answer, and this tree carries no\n` +
        `   ${SURFACE_BASE_FILE_NAME} — the one record of which upstream commit it is to be\n` +
        `   judged against. origin/main's tip is not that commit: it may hold schemas and keys\n` +
        `   published after this tree was written, and judging the tree against them reports\n` +
        `   main's additions as this tree's deletions.\n\n` +
        `   Fix: restore packages/spec/${SURFACE_BASE_FILE_NAME} (it is a committed artifact), or\n` +
        `   build from walkable history.\n${remedy}`,
    };
  }
  const own = committed.baseRev;
  if (!ensureCommitPresent(git, own)) {
    return {
      refusal:
        `\n❌ The deletion checks' anchor ${own.slice(0, 12)} — the commit this tree's\n` +
        `   ${SURFACE_BASE_FILE_NAME} records — is not in this checkout, and the remote did not\n` +
        `   serve it:\n\n` +
        `     git fetch --depth=1 origin ${own}\n\n` +
        `   With truncated history there is no merge base to use either, and origin/main's tip is no\n` +
        `   baseline for this tree: it may hold schemas and keys published after this tree was\n` +
        `   written. So this run refuses, rather than judge the tree against main or skip the checks.\n\n` +
        `   Fix: re-run where that fetch succeeds, or build from walkable history.\n${remedy}`,
    };
  }
  return {
    rev: own,
    why:
      `it is the rev this tree's ${SURFACE_BASE_FILE_NAME} records, so the verdict depends on this\n` +
      `   commit alone, never on where origin/main points. That the rev is upstream is proved where\n` +
      `   history is walkable (\`fetch-depth: 0\`), which is this repository's own PR gate`,
  };
}

/**
 * What `resolveSurfaceBase()` resolved: the baseline itself, plus — only when
 * the GIT path produced it — the anchor that path is allowed to write.
 *
 * `gitAnchor` is a returned field rather than the module-level assignment it
 * used to be, and that is a type-checking fix, not a style one (#5475). The old
 * shape declared `let gitResolvedAnchor: {...} | null = null` here and assigned
 * it from INSIDE this function. TypeScript's control-flow analysis does not
 * follow an assignment made in a function body, so at every top-level read below
 * the variable was still narrowed to `null` — which made `if (gitResolvedAnchor)`
 * a block whose body is typed `never`, i.e. the entire in-tree anchor writer
 * (#5235/#5358/#5370/#5847, ~100 lines) was invisible to tsc while reading as
 * ordinary checked code. Returning the value puts the assignment in the caller's
 * own flow, where CFA can see it. Runtime behaviour is unchanged: the git path
 * sets it, the in-tree path leaves it null, exactly as before.
 */
type SurfaceBaseResolution = {
  rev: string;
  doc: AuthorableSurface;
  /**
   * Set when THIS run resolved the baseline from git. It is the ONLY input
   * `--update-base` may write the in-tree anchor from: an offline build must
   * never be able to advance the anchor to its own state (#5235). The second
   * half of that discipline is #5358 — no build writes it at all, only the
   * explicit mode.
   */
  gitAnchor: { rev: string; keys: string[] } | null;
};

/**
 * The committed authorable surface this PR started from: its content at
 * the merge base of HEAD and origin/main. Returns null (with a note) only
 * when no baseline existed there at all; failure to ANCHOR the base is fatal —
 * a deletion check that silently skips is the #4650 bypass with extra steps.
 *
 * Three anchors, in strict preference order (#5235, #6452):
 *
 *   `merge-base` — origin/main is reachable (every dev checkout, every CI run).
 *      Unchanged from #4650: the baseline is read out of git at the merge base,
 *      and the in-tree anchor is additionally VERIFIED against it here, which is
 *      what makes that file trustworthy in the environments that cannot check.
 *   `re-anchor`  — origin/main resolves but its history is TRUNCATED, so
 *      `merge-base` has nothing to walk. The rev is then the one THIS tree's
 *      in-tree anchor records, and the keys are read out of git at it — see
 *      `resolveBaselineWithoutMergeBase` for why neither origin/main's tip nor
 *      origin/main's own anchor is eligible (#6452, #24359). Nothing is skipped
 *      and nothing is waived: with no readable anchor of its own the run
 *      refuses. Only `--update-base` still reads the tip there, and its write
 *      refuses in that state.
 *   `in-tree`  — origin/main is not resolvable and no fetch can make it so. That
 *      is not a developer who forgot to fetch; it is a build environment with no
 *      route to GitHub: cloud's buildx image stages (framework is COPYed into the
 *      Docker stage and built there), air-gapped builds, forks, and historical
 *      tag reproductions. Those trees are immutable and already merged — there is
 *      no "what did this PR delete relative to main" question to ask — so the
 *      gate anchors on the committed baseline and the build proceeds.
 *
 * What is NOT offered is an env-var skip: that is precisely the bypass #4650
 * closes. With no anchor of either kind this still exits 1.
 */
function resolveSurfaceBase(): SurfaceBaseResolution | null {
  const git = gitInPackage;
  const committed = readCommittedSurfaceBase();

  // A checkout with no branch refs (any `fetch-depth: 1` job) cannot name
  // origin/main at all, so fetch the one ref this check needs before giving up.
  //
  // This fetch is GUARDED by the probe above and that is load-bearing (#6359):
  // where the ref already resolves — every full clone, and every CI job that
  // checks out `fetch-depth: 0` — it does not run, so it cannot undo the depth
  // its job asked for. Where it does run, it is `--depth=1` because the only
  // thing it is trying to buy is the ability to NAME origin/main; deepening it
  // here would silently make every shallow build pay for a full history it was
  // configured not to want. The job that needs walkable ancestry declares that
  // in its checkout step, which is where the cost is visible.
  let tipProbe = git('rev-parse', '--verify', '--quiet', 'origin/main^{commit}');
  if (tipProbe.status !== 0) {
    git('fetch', '--quiet', '--depth=1', 'origin', '+refs/heads/main:refs/remotes/origin/main');
    tipProbe = git('rev-parse', '--verify', '--quiet', 'origin/main^{commit}');
  }

  if (tipProbe.status === 0) {
    const tip = tipProbe.stdout.trim();
    // Merge base, so a branch behind origin/main is compared against what it
    // FORKED from (keys added on main since then are not "deleted" here). In a
    // shallow clone there is no walkable ancestry, and the old fallback used the
    // TIP — which the parenthetical here used to justify as "on a PR's synthetic
    // merge commit that is the merge base anyway". It is not: the merge ref is
    // built when the PR is opened or updated and goes stale as main advances,
    // while the `--depth=1` fetch above always brings back main's CURRENT tip.
    // #6359 measured the two apart and the gate called main's addition this
    // branch's deletion. Re-anchor instead of re-judging (#6452) — on the anchor
    // the commit under test records, so the verdict cannot move with main (#24359).
    const mergeBase = git('merge-base', 'HEAD', tip);
    let rev = mergeBase.status === 0 ? mergeBase.stdout.trim() : tip;
    if (mergeBase.status !== 0 && UPDATE_BASE) {
      // `--update-base` is the one mode that keeps the tip, and it is not a
      // verdict about this commit: its job is to resolve a NEW baseline out of
      // git and write it down, so anchoring it on the committed anchor would be
      // circular — the run would report "nothing to re-anchor" instead of the
      // #5370 refusal a truncated history owes it (`assertAnchorMovesForward`
      // fails closed there, and that refusal is the correct answer).
      console.log(
        `   (shallow history — no merge base is walkable here, and --update-base resolves a NEW\n` +
          `    baseline out of git, so this run reads origin/main's TIP ${tip.slice(0, 12)}.\n` +
          `    ⚠️  Under a tip anchor a key that main ADDED after this branch forked is\n` +
          `    indistinguishable from a key this branch DELETED, and moving an existing anchor refuses\n` +
          `    where history is truncated. Re-anchor from walkable history: \`fetch-depth: 0\` in CI,\n` +
          `    \`git fetch --unshallow origin\` locally.)`,
      );
    } else if (mergeBase.status !== 0) {
      // Every other run is a verdict about THIS commit, so it is judged against
      // the anchor this commit records — never against origin/main's tip or the
      // anchor origin/main records, either of which makes the verdict a function
      // of where main points today (#24359). See `resolveBaselineWithoutMergeBase`.
      const own = resolveBaselineWithoutMergeBase(git, committed?.doc ?? null);
      if ('refusal' in own) {
        console.error(own.refusal);
        process.exit(1);
      }
      rev = own.rev;
      console.log(
        `ℹ️  shallow history — \`merge-base HEAD origin/main\` cannot answer here, so the\n` +
          `   authorable-surface deletion check (#4650) anchors on ${rev.slice(0, 12)} rather than on\n` +
          `   origin/main's tip ${tip.slice(0, 12)}: ${own.why}.\n` +
          `   The same anchor serves the schema removal and default-change checks. Under a tip anchor\n` +
          `   "main added a key after this commit was written" and "this commit deleted a key" are the\n` +
          `   same fact. The baseline's keys are read from git at that commit, never from\n` +
          `   ${SURFACE_BASE_FILE_NAME} itself.`,
      );
    }
    const baseline = readSurfaceKeysAtRev(
      git,
      rev,
      AUTHORABLE_SURFACE_DIR_NAME,
      'keys',
      `authorable-surface deletion check (#4650)`,
    );
    if (!baseline) {
      console.log(
        `ℹ️  authorable-surface deletion check: no ${SURFACE_FILE_NAME} at base ${rev.slice(0, 12)} — nothing to compare.`,
      );
      return null;
    }
    const doc: AuthorableSurface = { keys: baseline.entries };
    const gitAnchor = { rev, keys: doc.keys };
    // The environment that CAN police the in-tree anchor is the one that must.
    if (committed) verifyCommittedSurfaceBase(git, tip, gitAnchor, committed.doc);
    return { rev, doc, gitAnchor };
  }

  if (committed) {
    console.log(
      `\nℹ️  origin/main is not resolvable in this build environment — anchoring the authorable-surface\n` +
        `   deletion check (#4650) on the committed ${SURFACE_BASE_FILE_NAME}: ${SURFACE_FILE_NAME}\n` +
        `   as of ${committed.doc.baseRev.slice(0, 12)}, verified upstream when it landed (#5235).`,
    );
    return {
      rev: committed.doc.baseRev,
      doc: { keys: committed.doc.keys },
      // Offline: this run did not resolve an anchor from git, so it has nothing
      // it is entitled to write one from (#5235).
      gitAnchor: null,
    };
  }

  console.error(
    `\n❌ No baseline to anchor the authorable-surface deletion check on (#4650, #5235).\n\n` +
      `   Deleted baseline lines are validated against ${SURFACE_FILE_NAME} at the merge base with\n` +
      `   origin/main, and — where origin/main is out of reach — against the committed\n` +
      `   ${SURFACE_BASE_FILE_NAME}. Neither is available here: origin/main does not resolve and\n` +
      `   ${SURFACE_BASE_FILE_NAME} is missing from the tree. Without an anchor the tombstone gate\n` +
      `   can be bypassed by hand-editing the file, so this build fails instead of silently\n` +
      `   skipping the check.\n\n` +
      `   Fix: restore packages/spec/${SURFACE_BASE_FILE_NAME} (it is a committed artifact), or\n` +
      `   \`git fetch origin main\` (or point refs/remotes/origin/main at your upstream main).`,
  );
  process.exit(1);
}

// ─── The manifest deletion gate (#4725) ───────────────────────────────
//
// #4650 closed the hand-edit shortcut one level down, for authorable KEYS. It
// left the whole-def case to the #2978 manifest ratchet, and route 3 of check
// (c) still says so in as many words: "whole-schema removals are adjudicated by
// json-schema.manifest". They were not. That ratchet's `missing` set is
// `manifest − emitted` with the manifest read from THIS commit — the same
// same-commit-evidence defect #4650 exists for — so a PR that deleted the
// export, the manifest line and the baseline lines together produced an empty
// `missing`, a check (c) that waived every key under the now-gone def, and an
// `api-surface` diff that a regeneration turns green. Three gates, nothing said.
//
// Measured on #4725, by deleting ONE barrel re-export (`export * from
// './validation.zod'` in src/data/index.ts, whose defs ObjectSchema imports
// directly and therefore keeps parsing metadata with): 7 defs and 116 authorable
// keys left the published contract with `gen:schema`, `check:authorable-surface`
// and `check:api-surface` all exiting 0.
//
// So the removal is re-anchored the way #4650 re-anchored key deletions: against
// json-schema.manifest/ at the merge base with origin/main, which the commit
// under test cannot rewrite. The proof demanded there is a DECLARATION —
// RETIRED_DEFS_BY_MAJOR — and deliberately not reachability, which #4650 uses
// per key. Reachability is keyed by `zodByDefKey`, populated only for defs this
// build EMITS, so `reachableVia()` answers `null` ("unreachable", i.e. waived)
// for every def that just stopped being emitted — a green light aimed exactly at
// the removals this gate is for. That is not a bug to fix by widening the BFS:
// the def is gone from the source, so there is no schema left to walk.

/** The manifest, by name — what every message here points the reader at. */
const MANIFEST_FILE_NAME = `${SCHEMA_MANIFEST_DIR_NAME}/`;

/**
 * Every def the ADR-0087 registries declare as unpublished, by exact
 * `${category}/${SchemaName}`, mapped to the earliest major that declared it.
 *
 * No rename carry (cf. `carryAuthorableKey` above): a renamed def is not
 * retired, and `RENAMED_DEFS` is consulted separately by the gate. A def cannot
 * be in both tables — `checkRenameTable` rejects a rename whose target this
 * build no longer emits.
 */
function registeredRetiredDefs(): Map<string, number> {
  const out = new Map<string, number>();
  for (const [major, defs] of Object.entries(RETIRED_DEFS_BY_MAJOR)) {
    for (const def of defs) {
      const prev = out.get(def);
      if (prev === undefined || Number(major) < prev) out.set(def, Number(major));
    }
  }
  return out;
}

/**
 * Adjudicate whole-schema removals against the merge-base manifest.
 *
 * `baseRev` is the git-resolved baseline — the same rev the #4650 key gate
 * anchors on — or null when this build could not resolve origin/main at all.
 *
 * Offline posture, following #5235 rather than inventing a third one: the
 * REGISTRATION MIRROR below is git-free and always runs, while the removal
 * comparison is a verification that has no baseline offline and therefore says
 * so and skips — the same call `verifyCommittedSurfaceBase` makes when it cannot
 * fetch the commit it would check. It is not a bypass a PR can reach for: the
 * environments without a route to GitHub are immutable already-merged trees
 * (image-build stages, air-gapped builds, forks, historical tags), where "what
 * did this PR delete relative to main" is not a question that exists. Unlike the
 * key gate, no in-tree anchor is needed to keep them building, because a skipped
 * comparison fails nothing.
 */
function checkManifestRemovals(git: GitRun, baseRev: string | null): void {
  const registered = registeredRetiredDefs();

  // The (b2) mirror, one level up: an entry that pre-approves a removal nobody
  // performed. Left unchecked it would let the real removal land later, in
  // someone else's PR, with this gate already satisfied and nothing written down
  // at the time it happened.
  const stillPublished = [...registered.entries()].filter(([def]) => generatedKeys.has(def));
  if (stillPublished.length > 0) {
    console.error(
      `\n❌ ${stillPublished.length} RETIRED_DEFS_BY_MAJOR entr(ies) name a schema this build still publishes:`,
    );
    for (const [def, major] of stillPublished) {
      console.error(`     - ${def}  (registered at major ${major})`);
      for (const file of retiredDefEntryFiles(def)) console.error(`         ${file}`);
    }
    console.error(
      `\n   RETIRED_DEFS_BY_MAJOR records defs that HAVE left the published set — no\n` +
        `   json-schema/<def>.json, no line in ${MANIFEST_FILE_NAME}. These are still emitted,\n` +
        `   so the entry registers a removal nobody performed, and the gate below would accept\n` +
        `   the real one later without it ever being declared.\n\n` +
        `   Either remove the export (and its ${MANIFEST_FILE_NAME} line) in this PR, or delete\n` +
        `   the entry file named under it above and run\n` +
        `   \`${MIGRATION_REGISTRY_COMMAND}\` — the table is generated from\n` +
        `   those files, so ⛔ never delete its line by hand.`,
    );
    process.exit(1);
  }

  if (baseRev === null) {
    console.log(
      `ℹ️  ${MANIFEST_FILE_NAME} removal check: no git-resolved baseline in this build\n` +
        `   environment, so whole-schema removals are not compared here (#4725, offline posture\n` +
        `   of #5235). Every environment that can reach origin/main runs it.`,
    );
    return;
  }

  const short = baseRev.slice(0, 12);
  const baseline = readSurfaceKeysAtRev(
    git,
    baseRev,
    SCHEMA_MANIFEST_DIR_NAME,
    'schemas',
    `${MANIFEST_FILE_NAME} removal check (#4725)`,
  );
  if (!baseline) {
    console.log(
      `ℹ️  ${MANIFEST_FILE_NAME} removal check: no ${MANIFEST_FILE_NAME} at base ${short} — nothing to compare.`,
    );
    return;
  }
  const baseSchemas = baseline.entries;

  // Measured against what this build EMITS, never against the manifest file in
  // the tree: the file is what the PR can rewrite, and rewriting it is the
  // bypass. A base key still listed in the tree's manifest but no longer emitted
  // has already exited above, in the disappearance ratchet.
  const removed = baseSchemas.filter((key) => !generatedKeys.has(key) && !(key in RENAMED_DEFS));
  const unregistered = removed.filter((key) => !registered.has(key));
  const declared = removed.filter((key) => registered.has(key));
  if (declared.length > 0) {
    console.log(`\nℹ️  ${declared.length} schema(s) left the published set since ${short}, each declared (#4725):`);
    for (const def of declared) {
      console.log(`     - json-schema/${def}.json — RETIRED_DEFS_BY_MAJOR, major ${registered.get(def)}.`);
    }
  }
  if (unregistered.length === 0) return;

  console.error(
    `\n❌ ${unregistered.length} schema(s) left the published set with no registered removal (#4725):`,
  );
  for (const def of unregistered) console.error(`     - json-schema/${def}.json`);
  console.error(
    `\n   ${MANIFEST_FILE_NAME} is the committed record of every schema this repo has ever\n` +
      `   published — the \`$id\` URLs under schema.objectstack.io, IDE validation, gen:docs\n` +
      `   input. Its disappearance ratchet reads that file from THIS commit, so deleting the\n` +
      `   export and the manifest line in one PR left nothing to detect, and the #4650 key gate\n` +
      `   waived every baseline line under the vanished def on the grounds that this file would\n` +
      `   adjudicate it. Removals are therefore compared against ${MANIFEST_FILE_NAME} at the\n` +
      `   merge base ${short} with origin/main, which this commit cannot rewrite.\n\n` +
      `   1. Register each removal by its EXACT def key in RETIRED_DEFS_BY_MAJOR. That table\n` +
      `      is generated: add one entry file per def (named per\n` +
      `      ${MIGRATION_ENTRIES_README}; these names are the generator's own) —\n\n` +
      renderNewEntryFiles('retired-def', unregistered) +
      `\n      — then run \`${MIGRATION_REGISTRY_COMMAND}\`. ⛔ Never type an\n` +
      `      entry into the generated table by hand: the registry is generated whole and\n` +
      `      never committed, so the edit is lost.\n\n` +
      `   2. Add a D2 conversion naming the surface, as one module under\n` +
      `      src/conversions/entries/<toMajor>/ plus its import and array line in\n` +
      `      src/conversions/registry.ts (and a D3 chain step referencing it), plus a\n` +
      `      \`major\` changeset, so the removal reaches\n` +
      `      spec-changes.json, the upgrade guide and \`os migrate meta\` — the table is the\n` +
      `      proof it was declared, the conversion is the prescription a consumer follows.\n\n` +
      `   If the schema was not meant to disappear at all, this is not the fix: an added\n` +
      `   \`.transform\` can make a schema unrepresentable in BOTH io modes and silently\n` +
      `   unpublish it (#2967). And a def published under a NEW name is a rename — declare it\n` +
      `   in RENAMED_DEFS (scripts/lib/renamed-defs.ts), which carries its authorable keys\n` +
      `   across; an entry here would falsely claim the contract shrank.`,
  );
  process.exit(1);
}

/**
 * The baseline this run resolved, kept for the default-value ratchet further
 * down (#4666), which needs the same two facts check (c) needs: which upstream
 * rev the comparison is anchored on, and which keys were AUTHORABLE there. It
 * is one resolution, shared — a second `resolveSurfaceBase()` call would ask git
 * the same question twice and could answer it differently.
 */
let resolvedSurfaceBase: SurfaceBaseResolution | null = null;

/**
 * The git-resolved anchor of this run, hoisted out of the block below because
 * the in-tree anchor writer further down is a separate top-level block.
 * Assigned HERE, in the module's own control flow, which is what keeps it typed
 * as the union it is declared as — see `SurfaceBaseResolution.gitAnchor`.
 */
let gitResolvedAnchor: { rev: string; keys: string[] } | null = null;

{
  const base = resolveSurfaceBase();
  resolvedSurfaceBase = base;
  gitResolvedAnchor = base?.gitAnchor ?? null;
  // Whole defs first: check (c) below waives every baseline line under a def this
  // build stopped emitting, on the grounds that this gate adjudicates it. Running
  // it first is what makes that deferral true rather than circular.
  checkManifestRemovals(gitInPackage, gitResolvedAnchor?.rev ?? null);
  if (base) {
    // Carry base keys through declared def renames first — same discipline as
    // the snapshot carry above — so a rename is never misread as a deletion.
    assertNoRenameBaselineCollisions(
      `upstream baseline ${base.rev.slice(0, 12)}`,
      (base.doc.keys ?? []).map((entry) => entry.replace(RETIRED_MARK, '')),
    );
    const baseSnapshot = new Map<string, boolean>();
    for (const entry of base.doc.keys ?? []) {
      const key = entry.replace(RETIRED_MARK, '');
      baseSnapshot.set(carryAuthorableKey(key), entry.endsWith(RETIRED_MARK));
    }
    const deletedKeys = [...baseSnapshot.keys()].filter((k) => !currentKeys.has(k));
    if (deletedKeys.length > 0) {
      const baseRev = base.rev.slice(0, 12);
      const declaredRetired = registeredRetiredKeys();
      const reachability = computeSurfaceReachability();
      const guidanceRoutes = computeGuidanceRoutes();
      /** How a def is reachable, in the words every verdict below reuses. */
      const describeReach = (via: 'root-graph' | 'derived-clone'): string =>
        via === 'root-graph'
          ? 'reachable from the metadata-type roots'
          : 'authorable through a derived clone of a root-reachable schema';
      const allowed: string[] = [];
      const violations: string[] = [];
      const goneDefs = new Map<string, number>(); // def no longer emitted -> deleted key count
      for (const key of deletedKeys) {
        // Both halves are read. The def half routes proofs 2 and 3; the leaf half
        // is what proof 4 looks up in the def's `guidance` table (#18301). It is
        // NOT the leaf-NAME match #5898 removed from proof 1 — that one matched a
        // leaf against ADR-0087 clauses belonging to OTHER defs, which is how a
        // flow node's `.type` dated an index type's tombstone. This lookup is
        // scoped to the one def the key belongs to and never leaves it.
        const separator = key.indexOf(':');
        const defKey = key.slice(0, separator);
        const leaf = key.slice(separator + 1);
        if (!generatedSchemas.has(defKey)) {
          goneDefs.set(defKey, (goneDefs.get(defKey) ?? 0) + 1);
          continue;
        }
        const via = reachability.reachableVia(defKey);
        if (via === null) {
          allowed.push(
            `${key} — def not reachable from the ${reachability.rootTypes.length} metadata-type roots\n` +
              `       (BUILTIN_METADATA_TYPE_SCHEMAS + EXTRA_METADATA_TYPE_SCHEMAS overlay +\n` +
              `       UNREGISTERED_KIND_SCHEMAS, this gate's own union — #17356; BFS over this\n` +
              `       build's in-memory Zod graph): an over-collected entry, never parsed against a\n` +
              `       metadata document. This waives ONLY the tombstone requirement of this file — it is\n` +
              `       not a license to change the schema (#4650).`,
          );
          continue;
        }
        const wasRetired = baseSnapshot.get(key) === true;
        const how = describeReach(via);
        if (!wasRetired) {
          // Proof 4 (#18301) lives on THIS branch and only on it. A guidance-route
          // retirement deletes the key from the shape instead of leaving a
          // `retiredKey()` in it, so it never earned the `[RETIRED]` mark — "the
          // entry at baseRev was LIVE" is the true description of every member of
          // the class, and it is the verdict they were all getting.
          //
          // The un-marked gate is what makes the two proofs DISJOINT rather than
          // merely different, and it is not a formality: `data/Object:compactLayout`
          // is both #5898's aged-tombstone fixture and a real `guidance` key, so a
          // proof 4 placed AHEAD of this branch took that deletion off proof 1's
          // aging clock — measured, in the two #5898 cases that reddened. A key that
          // WAS marked is a tombstone; it stays on the clock, and a `guidance` line
          // written beside it may not shorten that.
          const verdict = guidanceRoutes.verdictFor(defKey, leaf);
          if (verdict === 'prescribed') {
            allowed.push(
              `${key} — def ${how}; writing '${leaf}' on it is REFUSED as an unrecognized key\n` +
                `       and the refusal carries the prescription its \`strictObject\` declaration owes\n` +
                `       it (\`guidance\` / \`guidanceSets\`, probed against this build's own instance):\n` +
                `       an author who keeps writing the key gets the upgrade prescription, not a\n` +
                `       silent parse, so the retirement is audible without a \`retiredKey()\`\n` +
                `       tombstone to age out (#18301).`,
            );
            continue;
          }
          if (verdict === 'declared-but-silent') {
            // A declaration that is not being kept. Reported apart from the plain
            // "was LIVE" verdict because the two send their reader to different
            // places: this one's `guidance` entry already exists, and what is
            // missing is the door it was written for.
            violations.push(
              `${key} — def ${how}; a \`strictObject\` declaration NAMES '${leaf}', but writing it\n` +
                `       on this def does NOT raise that prescription — probed at this build's own\n` +
                `       instance for the def. WHICH of the reasons applies is not established here\n` +
                `       and this gate does not guess: the key may be dropped in silence (an open\n` +
                `       door), answered by a different error map, or sit behind a union or pipe this\n` +
                `       probe cannot drive. Either way the retirement is not audible THROUGH THIS\n` +
                `       DEF, so proof 4 has nothing to waive on; the entry at ${baseRev} was LIVE\n` +
                `       (never tombstoned) (#18301).`,
            );
            continue;
          }
          violations.push(`${key} — def ${how}; the entry at ${baseRev} was LIVE (never tombstoned).`);
          continue;
        }
        const registeredAt = declaredRetired.get(key);
        if (registeredAt === undefined) {
          // The second dating source (#25767): a line that was already marked
          // when the previous major was cut belongs to the kit that major
          // retired, and that kit has lived its one major. Read lazily — only a
          // deleted tombstone the registry does not name asks for the tag.
          const dated = retiredAtTombstoneDatingTag(gitInPackage);
          if (dated !== null && dated.retired.has(key)) {
            allowed.push(
              `${key} — [RETIRED] at ${baseRev} and already [RETIRED] at release tag ` +
                `${TOMBSTONE_DATING_TAG} (${dated.rev.slice(0, 12)}; current major ${CURRENT_MAJOR}): ` +
                `tombstone aged out (#25767).`,
            );
            continue;
          }
          const tagVerdict =
            dated === null
              ? `and release tag ${TOMBSTONE_DATING_TAG} could not be read here to date it`
              : `and it was not [RETIRED] at release tag ${TOMBSTONE_DATING_TAG} (${dated.rev.slice(0, 12)})`;
          violations.push(
            `${key} — def ${how}; tombstoned, but no entry in RETIRED_KEYS_BY_MAJOR names this\n` +
              `       EXACT key, ${tagVerdict}, so there is\n` +
              `       nothing that dates the retirement and its aging clock has no start. Until\n` +
              `       #5898 a leaf-name match against unrelated ADR-0087 clauses supplied one by\n` +
              `       coincidence (a flow node's '.type' dated an index type's tombstone) — always\n` +
              `       erring early, since it took the Math.min.`,
          );
          continue;
        }
        if (CURRENT_MAJOR - registeredAt < TOMBSTONE_AGE_MAJORS) {
          violations.push(
            `${key} — def ${how}; tombstone registered at major ${registeredAt}, current major is\n` +
              `       ${CURRENT_MAJOR} — a tombstone must age ≥ ${TOMBSTONE_AGE_MAJORS} major before its line is deleted (#25767).`,
          );
          continue;
        }
        allowed.push(
          `${key} — [RETIRED] at ${baseRev} and registered at major ${registeredAt} ` +
            `(current ${CURRENT_MAJOR}): tombstone aged out.`,
        );
      }
      for (const [defKey, keyCount] of goneDefs) {
        allowed.push(
          `${defKey}:* (${keyCount} line(s)) — def no longer emitted by this build; whole-schema\n` +
            `       removals are adjudicated by json-schema.manifest/ (#2978) — since #4725 by the\n` +
            `       manifest deletion gate that ran above, which required a declared removal for it\n` +
            `       (until then this deferral pointed at a ratchet that said nothing).`,
        );
      }
      if (allowed.length > 0) {
        console.log(`\nℹ️  ${allowed.length} baseline deletion(s) since ${baseRev} carry their own proof (#4650):`);
        for (const line of allowed) console.log(`     - ${line}`);
      }
      if (violations.length > 0) {
        console.error(`\n❌ ${violations.length} authorable baseline line(s) were deleted without proof (#4650):`);
        for (const line of violations) console.error(`     - ${line}`);
        console.error(
          `\n   authorable-surface/ is generated evidence, not an editable list: deleting a\n` +
            `   line deletes exactly what check (a) above needs to see — #4638 and #4643 both\n` +
            `   removed authorable keys that way with a green gate. Deletions are therefore\n` +
            `   compared against the baseline at merge base ${baseRev} with origin/main,\n` +
            `   which this commit cannot rewrite.\n\n` +
            `   A line may only leave this file when:\n` +
            `     1. its key was tombstoned (\`retiredKey()\` → "[RETIRED]") AND either that key is\n` +
            `        declared — EXACTLY, as '\${defKey}:\${name}' — in RETIRED_KEYS_BY_MAJOR\n` +
            `        under a major ≥ ${TOMBSTONE_AGE_MAJORS} behind this one (≤ v${CURRENT_MAJOR - TOMBSTONE_AGE_MAJORS}), or its line was\n` +
            `        already [RETIRED] on the authorable surface at release tag\n` +
            `        ${TOMBSTONE_DATING_TAG} — retired before that cut, so its kit has lived the one\n` +
            `        major it is owed (#25767). A tombstone that neither source dates is NOT\n` +
            `        deletable until someone establishes the true major and writes it down\n` +
            `        (#5898) — as one entry file under ${entryDirOf('retired-key')}, named for\n` +
            `        that major per ${MIGRATION_ENTRIES_README}, then\n` +
            `        \`${MIGRATION_REGISTRY_COMMAND}\`; the table is generated, ⛔ never typed. The\n` +
            `        D2 conversion naming the surface (a module under src/conversions/entries/,\n` +
            `        imported and listed in src/conversions/registry.ts) stays\n` +
            `        required — it is the prescription consumers follow — but it is no longer\n` +
            `        what dates the clock; or\n` +
            `     2. its def is not reachable from the metadata-type roots — this gate computes\n` +
            `        that itself (it would have said so above); or\n` +
            `     3. its whole def stopped being emitted — adjudicated by the manifest deletion\n` +
            `        gate above (#4725), which demands the removal be declared in\n` +
            `        RETIRED_DEFS_BY_MAJOR — an entry file under ${entryDirOf('retired-def')},\n` +
            `        whose name that gate prints; or\n` +
            `     4. its baseline entry was NOT \`[RETIRED]\`, and writing the key on its def is\n` +
            `        REFUSED as an unrecognized key carrying the prescription its\n` +
            `        \`strictObject\` \`guidance\` table declares for it — an enumerated\n` +
            `        \`guidanceSets\` entry counts, a RegExp one does not. Both halves are\n` +
            `        probed against this build's own instance, because neither the published\n` +
            `        \`additionalProperties: false\` nor the declaration registry can tell a\n` +
            `        closed door from a shape that merely STRIPS the key: in \`io: 'output'\`\n` +
            `        zod emits \`false\` for a stripping shape too, and a \`.strip()\` clone\n` +
            `        shares its source's shape entries. That is the retirement route that\n` +
            `        removes the key from the shape rather than leaving a \`retiredKey()\`\n` +
            `        tombstone in it, and it is the only one of the four with no \`[RETIRED]\`\n` +
            `        mark to age (#18301). A key that IS marked is a tombstone and stays on\n` +
            `        route 1's clock. This gate computes all of that too (it would have said\n` +
            `        so above).\n\n` +
            `   Restore the line(s) — \`pnpm --filter @objectstack/spec gen:schema\` regenerates\n` +
            `   the file — or complete the retirement route (#4650, ADR-0104, and the\n` +
            `   spec-property-retirement skill in .claude/skills/).`,
        );
        process.exit(1);
      }
    }
  }
}

// ─── The in-tree baseline anchor (#5235, #5358) ──────────────────────
//
// Written here, AFTER the deletion gate above has adjudicated this build — order
// is load-bearing: a run that exits on an unproven deletion never reaches this
// line, so the anchor can never be advanced past a deletion it did not bless. And
// it is written only from `gitResolvedAnchor`, never from `currentEntries`: an
// anchor computed from the tree being checked is an anchor that tree can rewrite,
// which is the whole defect #4650 exists for.
//
// Content therefore lags main by at most the last surface-changing PR — the
// baseline at the merge base, not this branch's own state. That lag is what
// makes the file worth committing: offline, it still holds keys this build would
// have to account for. Staleness is NOT an error (on `main` itself the merge base
// IS HEAD, so the file necessarily trails its own surface by one PR); only
// inauthenticity is, and `verifyCommittedSurfaceBase` above is what proves it.
//
// #5358 adds the third property, the one that makes the other two mean anything
// outside CI: the write happens ONLY under `--update-base`. Until then this block
// ran on every `gen:schema`, so every `pnpm build` in the repo — including builds
// of packages that merely have `@objectstack/spec` in their dependency closure —
// silently advanced the deletion gate's own baseline in the developer's worktree,
// where the next `git add -A` swept it into a PR about something else. Lag is
// harmless (it only ever asks a build to account for MORE keys); an unnoticed
// advance is not (it asks for fewer, and forgets a retirement in the process).
{
  const committed = readCommittedSurfaceBase();
  if (gitResolvedAnchor) {
    const anchor = gitResolvedAnchor;
    const drifted = !committed || JSON.stringify(committed.doc.keys) !== JSON.stringify(anchor.keys);
    if (!committed && CHECK) {
      console.error(
        `\n❌ ${SURFACE_BASE_FILE_NAME} is missing (#5235).\n\n` +
          `   It is a committed artifact: builds that cannot reach GitHub (image-build stages,\n` +
          `   air-gapped, fork, historical tag) anchor the #4650 deletion gate on it, and without it\n` +
          `   they have nothing to anchor on and fail.\n\n` +
          `   Run \`${REANCHOR_COMMAND}\` and commit the result.`,
      );
      process.exit(1);
    }
    if (UPDATE_BASE) {
      if (drifted) {
        // Direction first: the anchor moves forward or not at all (#5370). Asked
        // HERE rather than up front because this is where the rev that would be
        // written is finally known — and because it is the write, not the run,
        // that has to be refused: a `--update-base` with nothing to write is not
        // turned into a failure by a rev comparison. A creating run (no committed
        // anchor) has no direction to check.
        if (committed) assertAnchorMovesForward(gitInPackage, committed.doc.baseRev, anchor.rev);
        fs.writeFileSync(AUTHORABLE_SURFACE_BASE_PATH, serializeSurfaceBase(anchor.rev, anchor.keys));
        console.log(
          `\n⚓ ${SURFACE_BASE_FILE_NAME} ${committed ? 'refreshed to' : 'created at'} ` +
            `${anchor.rev.slice(0, 12)} (${anchor.keys.length} keys) — commit it, on its own.`,
        );
      } else {
        console.log(
          `\n⚓ ${SURFACE_BASE_FILE_NAME} is already the baseline at ${anchor.rev.slice(0, 12)} ` +
            `(${anchor.keys.length} keys) — nothing to re-anchor.`,
        );
      }
    } else if (!committed) {
      // Not fatal outside `--check`: this is a build, and the gate that must go
      // red about a missing committed artifact already does, above. Loud, though —
      // silently recreating it is what #5358 removed.
      console.warn(
        `\n⚠️  ${SURFACE_BASE_FILE_NAME} is missing, and a build no longer creates it (#5358).\n` +
          `   It is a committed artifact the #4650 deletion gate anchors on where origin/main is out\n` +
          `   of reach. Restore it (\`git checkout -- packages/spec/${SURFACE_BASE_FILE_NAME}\`) or\n` +
          `   re-anchor deliberately: \`${REANCHOR_COMMAND}\`.`,
      );
    } else if (drifted) {
      // Reported, never fatal, and never repaired here: see the notes above on
      // `main`'s own merge base and on #5358.
      //
      // The DIRECTION is asked, not assumed (#5847). This used to print one fixed
      // sentence — "trails the baseline at <rev> by <n> key(s)" — with `n` counted
      // as `resolved keys ∖ anchor keys`. In the state where the committed anchor
      // is NEWER than the baseline this build resolved, the resolved keys are a
      // subset of the anchor's, so that count is 0 and the line degrades to
      // "trails the baseline at <rev> by 0 key(s)": the direction backwards, and
      // the one number that could have contradicted it zeroed out. That state is
      // ordinary, not a corner — a build during an uncommitted merge, or a branch
      // that forked before the anchor advanced and then took a newer anchor
      // (#5370 catalogues both) — and since #5370 `--update-base` REFUSES there
      // and explains the direction correctly, so the two were describing one
      // situation in contradictory language.
      //
      // Both key deltas are reported now, because either can be the empty one and
      // the pair is what makes the sentence say something. Only the wording and
      // the counts change here: this arm still writes nothing, exits nothing, and
      // decides nothing.
      const recorded = new Set(committed.doc.keys);
      const resolvedKeys = new Set(anchor.keys);
      const onlyBaseline = anchor.keys.filter((k) => !recorded.has(k)).length;
      const onlyAnchor = committed.doc.keys.filter((k) => !resolvedKeys.has(k)).length;
      const anchorShort = committed.doc.baseRev.slice(0, 12);
      const baseShort = anchor.rev.slice(0, 12);
      const delta =
        onlyBaseline > 0 && onlyAnchor > 0
          ? `${onlyBaseline} key(s) only that baseline has, ${onlyAnchor} only the anchor has`
          : onlyBaseline > 0
            ? `${onlyBaseline} key(s) only that baseline has`
            : onlyAnchor > 0
              ? `${onlyAnchor} key(s) only the anchor has`
              : 'the same keys in a different order';
      const reanchor =
        `   Re-anchoring is a deliberate act with its own reviewed diff — \`${REANCHOR_COMMAND}\`\n` +
        `   — never a side effect of this build (#5358).`;
      const relation = relateAnchorToBaseline(gitInPackage, committed.doc.baseRev, anchor.rev);
      if (relation.kind === 'behind') {
        console.log(
          `ℹ️  ${SURFACE_BASE_FILE_NAME} trails the baseline at ${baseShort}: it mirrors the older\n` +
            `   ${anchorShort}, and they differ by ${delta}\n` +
            `   — expected, and not an error: the anchor is a snapshot of an upstream commit, proved\n` +
            `   AUTHENTIC rather than current.\n${reanchor}`,
        );
      } else if (relation.kind === 'ahead') {
        console.log(
          `ℹ️  ${SURFACE_BASE_FILE_NAME} is AHEAD of the baseline this build resolved: it mirrors\n` +
            `   ${anchorShort}, a DESCENDANT of the merge base ${baseShort} that HEAD resolves to, and\n` +
            `   they differ by ${delta}\n` +
            `   — not an error, and not something to re-anchor: the anchor only ever moves forward, so\n` +
            `   what closes this gap is bringing HEAD up to date with origin/main (and committing it),\n` +
            `   never a re-anchor onto the older baseline.\n${reanchor}`,
        );
      } else {
        console.log(
          `ℹ️  ${SURFACE_BASE_FILE_NAME} differs from the baseline this build resolved: it mirrors\n` +
            `   ${anchorShort}, that baseline is at ${baseShort}, and they differ by ${delta}\n` +
            `   — which of the two is newer could not be established here, so this run names no\n` +
            `   direction: ${relation.why}.\n` +
            `   Not an error either way.\n${reanchor}`,
        );
      }
    }
  }
}

// Every shard is compared against its canonical serialization BYTE FOR BYTE, not
// just on its key array. #4662 caught a hand-normalized description dash the
// keys-only comparison could never see — proof the file's content was not this
// script's output. Any non-generated byte is a hand-edit (or a stale writer), and
// hand-edits are exactly how deletions hid from check (a) (#4650, comment 2).
// Sharding does not soften this: the comparison is now per shard, and a shard
// nobody regenerates is reported as stale rather than skipped.
const canonicalSurfaceTexts = authorableSurfaceShardTexts(currentEntries);
const staleSurfaceShards = [...canonicalSurfaceTexts]
  .filter(([name, text]) => surfaceTexts?.get(name) !== text)
  .map(([name]) => name);
const orphanSurfaceShards = [...(surfaceTexts?.keys() ?? [])]
  .filter((name) => !canonicalSurfaceTexts.has(name));
const surfaceChanged =
  surfaceTexts === null || staleSurfaceShards.length > 0 || orphanSurfaceShards.length > 0;
if (surfaceChanged && CHECK) {
  // Removals already exited above; reaching here in check mode means the snapshot
  // is behind on ADDITIONS, or differs without any key change at all — a hand-edit.
  const before = new Set(surfaceDoc?.keys ?? []);
  const addedKeys = currentEntries.filter((k) => !before.has(k));
  if (addedKeys.length > 0) {
    console.error(
      `\n❌ ${SURFACE_FILE_NAME} is out of date (${addedKeys.length} key(s) not recorded).`,
    );
    for (const k of addedKeys.slice(0, 20)) console.error(`     + ${k}`);
    if (addedKeys.length > 20) console.error(`     … and ${addedKeys.length - 20} more`);
    console.error(
      `\n   Run \`pnpm --filter @objectstack/spec gen:schema\` and commit the result. An\n` +
      `   unrecorded key is invisible to this ratchet forever after — it can only detect\n` +
      `   the disappearance of something it once saw.`,
    );
  } else {
    console.error(
      `\n❌ ${SURFACE_FILE_NAME} does not match its generated form (key set unchanged).`,
    );
    for (const name of staleSurfaceShards) {
      console.error(`     ~ ${AUTHORABLE_SURFACE_DIR_NAME}/${name}.json  (stale)`);
    }
    for (const name of orphanSurfaceShards) {
      console.error(`     - ${AUTHORABLE_SURFACE_DIR_NAME}/${name}.json  (no key in this category)`);
    }
    console.error(
      `\n   The recorded keys are current, but the bytes are not what gen:schema\n` +
      `   writes — a hand-edit or stale formatting (#4662 found a manually normalized\n` +
      `   description dash exactly this way; see #4650). These files are generated evidence:\n` +
      `   every difference must come from the generator.\n\n` +
      `   Run \`pnpm --filter @objectstack/spec gen:schema\` and commit the result.`,
    );
  }
  process.exit(1);
}
if (surfaceChanged && !CHECK) {
  const { written, removed } = writeShards(AUTHORABLE_SURFACE_DIR, canonicalSurfaceTexts);
  console.log(
    `\n🔑 ${SURFACE_FILE_NAME} ${surfaceTexts ? 'updated' : 'created'} (${currentEntries.length} keys) — commit it.` +
      // The locality claim, printed: a PR that touched one category names one
      // shard here, which is the same fact as "two such PRs do not conflict in
      // the merge queue" (#5837).
      (written.length > 0 ? `\n     touched: ${written.map((n) => `${n}.json`).join(', ')}` : '') +
      (removed.length > 0 ? `\n     removed: ${removed.map((n) => `${n}.json`).join(', ')}` : ''),
  );
}

// ─── The default-value ratchet (#4666) ───────────────────────────────
//
// The three ratchets above all measure the SHAPE of the contract: which schemas
// are published, which keys they carry, whether a key is live or tombstoned.
// None of them can see what a key MEANS WHEN THE AUTHOR OMITS IT — and that is
// the one change in this file's whole subject matter that alters the behaviour
// of already-deployed metadata with no error, no warning and no diff on the
// author's side.
//
// Measured, not theorised: on #4661's branch, moving `retryPolicyShape()`'s
// `maxRetries` default from 0 to 3 — one character — left this entire script
// green ("✅ Successfully generated 1703 schemas."). The only thing that caught
// it was a runtime pin an author had remembered to hand-write. Every recording
// channel missed it for a different reason: the authorable-surface comparison
// reads key NAMES, `retiredKey()` tombstones fire on live → retired, and
// spec-changes.json is a projection of the ADR-0087 registries, which a default
// change need not touch at all.
//
// Why defaults specifically, and why now: omitting optional keys is the normal
// mode of AI-authored metadata (ADR-0033), so a default covers far more live
// behaviour than it did in the hand-written era. `maxRetries`, `enabled`,
// `required`, any `allow*` — flipping one of those is a reliability or security
// event, and a silent one.
//
// ⛔ CONSTRAINTS ARE DELIBERATELY NOT RECORDED HERE (maintainer ruling on #4666,
// direction B). The asymmetry that decided it: tightening `.max()` REJECTS an
// existing document — loud, diagnosable, discovered from CI — while a default
// flip rejects nothing and is discovered from a customer incident. Recording
// both (direction A) covers more but makes this ratchet markedly noisier, and
// #4535 §1 is already complaining that the authorable surface over-collects.
// The exclusion is structural rather than a matter of discipline: the
// fingerprint reads exactly one field of the emitted schema, `default`, so a
// bound or a `.describe()` cannot move it even by accident.
const AUTHORABLE_DEFAULTS_DIR = path.resolve(__dirname, `../${AUTHORABLE_DEFAULTS_DIR_NAME}`);
const DEFAULTS_DIR_LABEL = `${AUTHORABLE_DEFAULTS_DIR_NAME}/`;

const currentDefaults = collectAuthorableDefaults(generatedSchemas);

let defaultsTexts: Map<string, string> | null = null;
let committedDefaults: Map<string, string> | null = null;
try {
  const read = aggregateCategoryShards(AUTHORABLE_DEFAULTS_DIR, 'defaults');
  if (read) {
    defaultsTexts = new Map(read.shards.map((s) => [s.name, s.raw]));
    committedDefaults = parseDefaultEntries(read.entries);
  }
} catch (error) {
  console.error(`\n❌ Failed to read ${DEFAULTS_DIR_LABEL}: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}

// The baseline, in strict preference order. Both halves of a baseline — the
// recorded defaults AND the authorable keys they belong to — always come from
// the SAME anchor, or "this key is new" would be decided against one commit
// while its default was read from another.
//
//   `upstream` — authorable-defaults/ at the merge base with origin/main, the
//      commit under test cannot rewrite it. This is the anchor that matters, and
//      it is the one every run gets once this ratchet exists upstream.
//   `in-tree`  — the committed authorable-defaults/ in THIS tree. Weaker: the
//      commit under test owns these bytes. Used only where the upstream read has
//      nothing to return — a merge base that predates this ratchet (every branch
//      in flight when it lands), and the offline builds #5235 describes, which
//      are immutable already-merged trees with no "what did this PR change
//      relative to main" question to ask. It is strictly additive: it can only
//      ADD findings, never remove one the upstream anchor would have made.
//
// With NEITHER available the comparison is skipped — and that skip is not the
// #4690 hole, because it is not reachable by deleting anything: the artifact's
// staleness check below runs unconditionally, so a tree with no
// authorable-defaults/ fails there in `--check` mode whatever this block
// decided. Which anchor was used is PRINTED, every run.
//
// Each baseline also carries the protocol MAJOR of the tree it was read from:
// that major, not this build's, is where the authorising window of
// DEFAULT_CHANGES_BY_MAJOR starts (`authorisingMajors`, #23113). The upstream
// major is read out of git at the same rev as its defaults; the in-tree
// baseline IS this tree, so its major is this build's.
let defaultsBaseline: {
  defaults: Map<string, string>;
  keys: Map<string, boolean>;
  label: string;
  major: number;
} | null = null;
if (resolvedSurfaceBase) {
  const upstream = readSurfaceKeysAtRev(
    gitInPackage,
    resolvedSurfaceBase.rev,
    AUTHORABLE_DEFAULTS_DIR_NAME,
    'defaults',
    `authorable-defaults change check (#4666)`,
  );
  if (upstream) {
    // BOTH halves of the baseline are carried through RENAMED_DEFS — the keys
    // here and the defaults below. Carrying only the keys charged a declared
    // rename with `(none) → <value> (added)` for every default it moved
    // (#16325: 22 of them on the cloud → marketplace category move).
    const keys = new Map<string, boolean>();
    for (const entry of resolvedSurfaceBase.doc.keys ?? []) {
      keys.set(carryAuthorableKey(entry.replace(RETIRED_MARK, '')), entry.endsWith(RETIRED_MARK));
    }
    const upstreamMajor = readProtocolMajorAtRev(gitInPackage, resolvedSurfaceBase.rev);
    if (upstreamMajor === null) {
      console.log(
        `ℹ️  ${DEFAULTS_DIR_LABEL}: no protocol major is readable from package.json at ${resolvedSurfaceBase.rev.slice(0, 12)},\n` +
          `   so only DEFAULT_CHANGES_BY_MAJOR rows at this build's major ${CURRENT_MAJOR} authorise this run —\n` +
          `   the narrowest window; it can refuse a declared change, never bless an undeclared one.`,
      );
    }
    defaultsBaseline = {
      defaults: carryDefaultsThroughRenames(parseDefaultEntries(upstream.entries)),
      keys,
      label: `upstream ${resolvedSurfaceBase.rev.slice(0, 12)}`,
      major: upstreamMajor ?? CURRENT_MAJOR,
    };
  }
}
if (!defaultsBaseline && committedDefaults && surfaceDoc) {
  const keys = new Map<string, boolean>();
  for (const entry of surfaceDoc.keys) {
    keys.set(carryAuthorableKey(entry.replace(RETIRED_MARK, '')), entry.endsWith(RETIRED_MARK));
  }
  defaultsBaseline = {
    defaults: carryDefaultsThroughRenames(committedDefaults),
    keys,
    label: 'in-tree (this commit owns these bytes — no upstream baseline was reachable)',
    major: CURRENT_MAJOR,
  };
}

if (!defaultsBaseline) {
  console.log(
    `\nℹ️  ${DEFAULTS_DIR_LABEL} has no baseline to compare against — neither the merge base nor\n` +
      `   this tree carries one, so this run RECORDS the defaults rather than adjudicating them\n` +
      `   (#4666). The artifact check below still runs: a tree missing ${DEFAULTS_DIR_LABEL} fails\n` +
      `   \`check:authorable-surface\` regardless of what this block decided.`,
  );
} else {
  const majors = { baseline: defaultsBaseline.major, current: CURRENT_MAJOR };
  const authorising = authorisingMajors(majors);
  const windowLabel =
    authorising.length === 1
      ? `major ${authorising[0]}`
      : `majors ${authorising[0]}–${authorising[authorising.length - 1]}`;
  if (authorising.length > 1) {
    // Printed whenever the window is wider than this build's own major, so a
    // row from an earlier major that authorises below never does so unannounced.
    console.log(
      `\nℹ️  ${DEFAULTS_DIR_LABEL} baseline (${defaultsBaseline.label}) was read at protocol major ${defaultsBaseline.major},\n` +
        `   and this build is major ${CURRENT_MAJOR}, so DEFAULT_CHANGES_BY_MAJOR rows at ${windowLabel} authorise:\n` +
        `   a change that landed after the baseline was declared under the major it landed in, and\n` +
        `   this baseline does not carry it yet. Rows older than major ${authorising[0]} stay the historical record.`,
    );
  }
  const changes = diffAuthorableDefaults({
    baseline: defaultsBaseline.defaults,
    current: currentDefaults,
    baselineKeys: defaultsBaseline.keys,
    currentKeys,
  });
  const { authorised, unauthorised, stale } = authoriseDefaultChanges(
    changes,
    DEFAULT_CHANGES_BY_MAJOR,
    majors,
    currentDefaults,
    currentKeys,
  );

  // A stale declaration is judged whether or not anything changed today: it is
  // the property that stops this table decaying into an allowlist. Reported
  // FIRST, because a chain that no longer describes reality also explains why a
  // change below looks unauthorised.
  if (stale.length > 0) {
    console.error(
      `\n❌ ${stale.length} DEFAULT_CHANGES_BY_MAJOR declaration(s) at ${windowLabel} no longer describe reality:`,
    );
    for (const s of stale) {
      console.error(
        s.why === 'chain-tip-mismatch'
          ? `     - ${s.key}: declared to end at ${s.claims}, but this build emits ${s.emits}`
          : `     - ${s.key}: declared hops do not meet (${s.claims})`,
      );
    }
    console.error(
      `\n   A declared default change is a claim about a value this build EMITS, re-checked on\n` +
        `   every run — that is what keeps it from becoming an allowlist nobody re-reads. The\n` +
        `   default moved again (or was reverted) and the declaration was left behind, so it now\n` +
        `   pre-approves a value nobody wrote down.\n\n` +
        `   Append the new hop to the key's chain in scripts/lib/default-changes.ts (the chain\n` +
        `   must be contiguous: each hop's \`from\` is the previous hop's \`to\`), or — if the\n` +
        `   default should not have moved at all — restore it in the schema.`,
    );
    process.exit(1);
  }

  if (authorised.length > 0) {
    // Printed in full, every run. An acknowledged flip that passes in silence is
    // the failure #4690 names; this is the exit announcing itself.
    console.log(`\n📌 ${authorised.length} declared default change(s) accepted (#4666):`);
    for (const { change, declared } of authorised) {
      console.log(`     - ${change.key}: ${change.from} → ${change.to}`);
      for (const hop of declared) console.log(`       ${hop.reason}`);
    }
  }

  if (unauthorised.length > 0) {
    console.error(
      `\n❌ ${unauthorised.length} authorable key(s) changed the DEFAULT they apply when the author omits them:`,
    );
    for (const c of unauthorised) console.error(`     - ${c.key}: ${c.from} → ${c.to}  (${c.kind})`);
    console.error(
      `\n   Baseline: ${defaultsBaseline.label}\n\n` +
        `   A default decides what already-deployed metadata does when it does NOT write the key,\n` +
        `   and omitting optional keys is the normal mode of AI-authored metadata (ADR-0033). So\n` +
        `   this change reaches every document that stayed silent about ${unauthorised.length === 1 ? 'this key' : 'these keys'} — with no\n` +
        `   parse error, no warning, and nothing in the author's diff. Unlike a tightened\n` +
        `   constraint, which rejects the document loudly, there is no moment where anyone finds\n` +
        `   out (#4666, measured on #4661).\n\n` +
        `   If the change is intended, declare it — exactly, by \`\${defKey}:\${name}\` — in\n` +
        `   DEFAULT_CHANGES_BY_MAJOR (scripts/lib/default-changes.ts), under \`${CURRENT_MAJOR}: [ … ]\`:\n\n` +
        unauthorised
          .map(
            (c) =>
              `        {\n` +
              `          key: '${c.key}',\n` +
              `          from: '${c.from}',\n` +
              `          to: '${c.to}',\n` +
              `          reason: '…what changes for a consumer who relied on ${c.from}, and what they should write to keep it…',\n` +
              `        },\n`,
          )
          .join('') +
        `\n   \`reason\` is printed by every build that accepts the change, so write it for the\n` +
        `   consumer who is about to be surprised. Both endpoints are re-checked on every run\n` +
        `   against sources you do not control — \`from\` against the baseline, \`to\` against what\n` +
        `   the build emits — so the declaration dies the moment it stops being true.\n\n` +
        `   If the default was NOT meant to move, restore it in the schema. And if the value\n` +
        `   genuinely has to change for existing documents too, add a \`semantic\` entry for major\n` +
        `   ${REGISTRATION_MAJOR} — one entry file under ${entryDirOf('semantic')}, named per\n` +
        `   ${MIGRATION_ENTRIES_README}, then \`${MIGRATION_REGISTRY_COMMAND}\`\n` +
        `   (the step's list is generated, ⛔ never typed) — so it reaches spec-changes.json,\n` +
        `   the upgrade guide and \`os migrate meta\`.`,
    );
    process.exit(1);
  }

  if (changes.length === 0) {
    console.log(
      `\n🔒 ${DEFAULTS_DIR_LABEL} verified against ${defaultsBaseline.label} — ` +
        `${currentDefaults.size} default(s) unchanged (#4666).`,
    );
  }
}

// The artifact itself, on the same byte-for-byte terms as its two siblings: a
// generated file whose every difference must come from the generator (#4662).
// Reached only after the adjudication above, so `gen:schema` can never absorb an
// undeclared change into the record it is supposed to be evidence for.
const canonicalDefaultsTexts = authorableDefaultsShardTexts(currentDefaults);
const staleDefaultsShards = [...canonicalDefaultsTexts]
  .filter(([name, text]) => defaultsTexts?.get(name) !== text)
  .map(([name]) => name);
const orphanDefaultsShards = [...(defaultsTexts?.keys() ?? [])].filter(
  (name) => !canonicalDefaultsTexts.has(name),
);
const defaultsChanged =
  defaultsTexts === null || staleDefaultsShards.length > 0 || orphanDefaultsShards.length > 0;
if (defaultsChanged && CHECK) {
  console.error(`\n❌ ${DEFAULTS_DIR_LABEL} is out of date or hand-edited (#4666).`);
  for (const name of staleDefaultsShards) {
    console.error(`     ~ ${AUTHORABLE_DEFAULTS_DIR_NAME}/${name}.json  (stale)`);
  }
  for (const name of orphanDefaultsShards) {
    console.error(`     - ${AUTHORABLE_DEFAULTS_DIR_NAME}/${name}.json  (no default in this category)`);
  }
  console.error(
    `\n   Any CHANGE to an existing key's default already exited above, so reaching here means\n` +
      `   the record is behind on a NEW key's default, or its bytes are not what the generator\n` +
      `   writes. Run \`pnpm --filter @objectstack/spec gen:schema\` and commit the result.`,
  );
  process.exit(1);
}
if (defaultsChanged && !CHECK) {
  const { written, removed } = writeShards(AUTHORABLE_DEFAULTS_DIR, canonicalDefaultsTexts);
  console.log(
    `\n🎚️  ${DEFAULTS_DIR_LABEL} ${defaultsTexts ? 'updated' : 'created'} (${currentDefaults.size} defaults) — commit it.` +
      (written.length > 0 ? `\n     touched: ${written.map((n) => `${n}.json`).join(', ')}` : '') +
      (removed.length > 0 ? `\n     removed: ${removed.map((n) => `${n}.json`).join(', ')}` : ''),
  );
}

// ─── Ratchet: an export that was NEVER published (#16431) ────────────
//
// The disappearance ratchet above guards one direction — a def key the manifest
// records that this build no longer emits. It cannot see the other: an export
// that produced no JSON Schema on its FIRST build never entered the manifest,
// so there is no baseline entry for it to go missing from. Until this block,
// the whole record of such an export was the `⊘ … (skipped)` warn printed
// during the loop, in a build that exits 0 — which made "this contract is
// deliberately not a published JSON-Schema surface" and "this contract's
// `.describe()` prose reaches no reference page at all" the same colour on
// every instrument this repo had.
//
// Measured on the tree that landed this: 23 exports, across six namespaces,
// four distinct causes. So the criterion here is structural — an exported
// `z.ZodType` with no emitted JSON Schema, whatever the reason — never a test
// for one unrepresentable type. Growth is refused; the recorded population is
// printed in full on every run, the same way an authorised default change is
// (#4666), because a population that passes in silence is the failure #4690
// names.
//
// This runs LAST of the ratchets, deliberately. Every red the file could
// already produce keeps its exact wording and precedence — an export that
// STOPS emitting is adjudicated above, by the ratchet whose remedy
// (RETIRED_DEFS_BY_MAJOR + the manifest deletion) is the right one for it, and
// never by this block's "declare it in the ledger", which would be wrong advice
// for a schema that was published yesterday.
const unemittedBaseline = readUnemittedBaseline(PKG_DIR);
if (!unemittedBaseline) {
  console.error(`\n❌ ${UNEMITTED_BASELINE_FILE} is missing — it is a committed, hand-edited ledger (#16431).`);
  console.error(
    `\n   ${unemittedSkips.length} export(s) in this build produce no JSON Schema. Without the ledger\n` +
      `   there is nothing to hold that population closed, and the 24th member arrives as a\n` +
      `   \`console.warn\` in a build that exits 0 — the exact state #16431 measured. Restore\n` +
      `   packages/spec/${UNEMITTED_BASELINE_FILE} from git rather than regenerating it: it has\n` +
      `   no generator on purpose (see scripts/lib/unemitted-schemas.ts).`,
  );
  process.exit(1);
}

const unemittedProblems = checkUnemittedSchemas({
  skips: unemittedSkips,
  exportedZodKeys,
  baseline: unemittedBaseline,
});

if (hasUnemittedProblems(unemittedProblems)) {
  const { undeclared, repaired, vanished, miscaused, unreasoned } = unemittedProblems;

  if (undeclared.length > 0) {
    console.error(
      `\n❌ ${undeclared.length} exported schema(s) emit NO JSON Schema and are not declared in ${UNEMITTED_BASELINE_FILE}:`,
    );
    for (const skip of undeclared) {
      console.error(`     + ${ledgerKey(skip)}  (${causeOf(skip.message)}) — ${skip.message}`);
    }
    console.error(
      `\n   Such an export publishes nothing: no file under json-schema/, no entry in\n` +
        `   json-schema.manifest/, and — because content/docs/references/** renders from that\n` +
        `   directory — no reference section. Its \`.describe()\` prose reaches no reader, and\n` +
        `   the disappearance ratchet can never report it later, because it was never in the\n` +
        `   baseline (#2978, #16431).\n\n` +
        `   Preferred remedy: make it emit — narrow the unrepresentable member, or move the\n` +
        `   non-serialisable part out of the exported schema.\n\n` +
        `   If the export genuinely does not belong on a published JSON-Schema surface (a React\n` +
        `   props contract, a driver interface of \`z.function()\` members), admit it DELIBERATELY\n` +
        `   by adding it to packages/spec/${UNEMITTED_BASELINE_FILE}:\n\n` +
        undeclared
          .map(
            (skip) =>
              `        "${ledgerKey(skip)}": {\n` +
              `          "cause": "${causeOf(skip.message)}",\n` +
              `          "reason": "…what this export is, why no reader loses anything by its absence from content/docs/references/**…"\n` +
              `        },\n`,
          )
          .join('') +
        `\n   \`reason\` is required and is printed by every build that accepts the population, so\n` +
        `   write it for the author who goes looking for this schema's reference page.`,
    );
  }

  if (repaired.length > 0) {
    console.error(`\n❌ ${repaired.length} ledger entry(ies) in ${UNEMITTED_BASELINE_FILE} now EMIT a JSON Schema:`);
    for (const key of repaired) console.error(`     - ${key}`);
    console.error(
      `\n   Good news, and the line has to go with it — in this same PR. A ledger that keeps an\n` +
        `   entry after its export was repaired has stopped describing the tree and started\n` +
        `   covering for it: the next un-emitted export can then arrive under a name that is\n` +
        `   already spoken for, and nobody can see which member was replaced.`,
    );
  }

  if (vanished.length > 0) {
    console.error(`\n❌ ${vanished.length} ledger entry(ies) in ${UNEMITTED_BASELINE_FILE} name no exported schema:`);
    for (const key of vanished) console.error(`     - ${key}`);
    console.error(
      `\n   The export was removed or renamed. Delete the line (a rename gets a new line under\n` +
        `   the new name, carrying the same reason), so the ledger keeps naming exactly the\n` +
        `   population this build measures.`,
    );
  }

  if (miscaused.length > 0) {
    console.error(`\n❌ ${miscaused.length} ledger entry(ies) record a cause this build does not observe:`);
    for (const m of miscaused) {
      console.error(`     ~ ${m.key}: recorded "${m.recorded}", this build sees "${m.observed}" — ${m.message}`);
    }
    console.error(
      `\n   The recorded \`cause\` is re-checked on every run for the same reason a declared\n` +
        `   default change re-checks both its endpoints (#4666): a \`reason\` written about a\n` +
        `   \`z.date()\` that is now a \`z.function()\` describes a repair that never happened, and\n` +
        `   would keep reading as current forever. Re-read the entry and rewrite BOTH fields —\n` +
        `   or, if a Zod upgrade re-worded the message, extend CAUSE_PATTERNS in\n` +
        `   scripts/lib/unemitted-schemas.ts so the family survives the rewording.`,
    );
  }

  if (unreasoned.length > 0) {
    console.error(`\n❌ ${unreasoned.length} ledger entry(ies) carry an empty \`reason\`:`);
    for (const key of unreasoned) console.error(`     - ${key}`);
    console.error(
      `\n   A baseline that records only that a member EXISTS is a count wearing a ledger's\n` +
        `   shape. The reason is the whole instrument: it is what tells the next reader whether\n` +
        `   this export is fine unpublished or is a reference page somebody is still missing.`,
    );
  }

  process.exit(1);
}

// The accepted population, printed in full on every run — see the #4666 block
// above for the same discipline. This is the report #16431 exists to produce:
// before it, the only way to learn the size of this population was to read
// 1600 lines of build output looking for `⊘`.
if (unemittedSkips.length > 0) {
  const byCause = [...countByCause(unemittedSkips)].map(([cause, n]) => `${n} ${cause}`).join(', ');
  console.log(
    `\n🕳️  ${unemittedSkips.length} exported schema(s) emit no JSON Schema — all declared in ` +
      `${UNEMITTED_BASELINE_FILE} (${byCause}) (#16431):`,
  );
  for (const skip of unemittedSkips) {
    console.log(`     ${ledgerKey(skip)}  (${causeOf(skip.message)})`);
    console.log(`       ${unemittedBaseline.entries[ledgerKey(skip)].reason}`);
  }
}

// ─── The dropped-refinement ratchet (#18670) ─────────────────────────
//
// Runs after the never-published ratchet above, and the two populations are
// DISJOINT by construction: that one adjudicates exports this build published
// NOTHING for, this one adjudicates what it DID publish. So neither can mask
// the other, and an export that stops emitting still gets the remedy the
// ratchet above prescribes rather than this block's.
//
// What it holds closed: a rule written as `.refine()` reaches the runtime and
// not the file. `z.toJSONSchema()` has no arm for a `custom` check, so the
// published JSON Schema is WIDER than the Zod type it was generated from — the
// direction in which an author's validator says yes and the platform then says
// no. Measured on this tree at the change that added this block: 682 refinement
// sites across 237 published schemas, zero of which projected anything.
//
// ⛔ This ratchet still narrows nothing by itself and touches no refinement —
// the runtime rule is correct. It makes the remaining population declared, so
// the next gap arrives as a line in a diff instead of as nothing at all.
//
// The narrowing is the CLOSED list in `src/shared/refinement-projection.ts`
// (#18670 item 2), emitted by the `override` this generator passes to every
// projection. It and this ratchet compose in one direction: a site the list
// emits is `projected` and its ledger row is deleted in the same PR; every
// other site is `dropped` and stays declared. So the ledger is shrink-only in
// the strong sense — a repair is the only thing that shortens it.
const droppedRefinementsBaseline = readDroppedRefinementsBaseline(PKG_DIR);
if (!droppedRefinementsBaseline) {
  console.error(`\n❌ ${DROPPED_REFINEMENTS_BASELINE_FILE} is missing — it is a committed, hand-edited ledger (#18670).`);
  console.error(
    `\n   Without it nothing holds the dropped-refinement population closed, and a rule that\n` +
      `   reaches the runtime but not packages/spec/json-schema/** arrives in total silence —\n` +
      `   the state #18670 measured. Restore packages/spec/${DROPPED_REFINEMENTS_BASELINE_FILE}\n` +
      `   from git rather than regenerating it: it has no generator on purpose (see\n` +
      `   scripts/lib/dropped-refinements.ts).`,
  );
  process.exit(1);
}

const droppedRefinementProblems = checkDroppedRefinements({
  census: refinementCensus,
  publishedKeys: new Set(generatedSchemas.keys()),
  baseline: droppedRefinementsBaseline,
});

if (hasDroppedRefinementProblems(droppedRefinementProblems)) {
  const { undeclared, miscounted, repaired, vanished, unreasoned } = droppedRefinementProblems;

  if (undeclared.length > 0) {
    console.error(
      `\n❌ ${undeclared.length} published schema(s) drop a refinement and are not declared in ${DROPPED_REFINEMENTS_BASELINE_FILE}:`,
    );
    for (const entry of undeclared) {
      console.error(`     + ${entry.defKey}  (${entry.dropped.length} site(s))`);
      for (const site of entry.dropped) {
        console.error(`         ${site.path || '<root>'}  (${site.nodeType}${site.aborting ? ', aborting' : ''})`);
      }
    }
    console.error(
      `\n   The rule is enforced by the runtime and absent from the published file: a document\n` +
        `   the file ACCEPTS can be refused at parse time, and the author — or the AI — that\n` +
        `   validated against json-schema/** finds out a release later. The refinement itself is\n` +
        `   correct; ⛔ do not delete or weaken it to make this line go away.\n\n` +
        `   Declare it by adding to packages/spec/${DROPPED_REFINEMENTS_BASELINE_FILE}:\n\n` +
        undeclared
          .map(
            (entry) =>
              `        "${entry.defKey}": {\n` +
              `          "sites": [${entry.dropped.map((s) => `"${s.path}"`).join(', ')}]\n` +
              `        },\n`,
          )
          .join(''),
    );
  }

  if (miscounted.length > 0) {
    console.error(`\n❌ ${miscounted.length} ledger entry(ies) in ${DROPPED_REFINEMENTS_BASELINE_FILE} name a different set of sites:`);
    for (const m of miscounted) {
      console.error(`     ~ ${m.defKey}:`);
      for (const site of m.added) console.error(`         + ${site || '<root>'}`);
      for (const site of m.removed) console.error(`         - ${site || '<root>'}`);
    }
    console.error(
      `\n   A \`+\` is a new gap: a rule that now reaches the runtime and not the file. A \`-\` is a\n` +
        `   gap that closed or a path that moved — good news either way, and the line has to move\n` +
        `   with it in the same PR. A ledger that keeps naming sites the build no longer sees has\n` +
        `   stopped describing the tree and started covering for it, and the next gap then arrives\n` +
        `   inside a list nobody re-read.\n\n` +
        `   The corrected entries, in full:\n\n` +
        miscounted
          .map(
            (m) =>
              `        "${m.defKey}": {\n` +
              `          "sites": [${m.observedSites.map((s) => `"${s}"`).join(', ')}]\n` +
              `        },\n`,
          )
          .join(''),
    );
  }

  if (repaired.length > 0) {
    console.error(`\n❌ ${repaired.length} ledger entry(ies) in ${DROPPED_REFINEMENTS_BASELINE_FILE} drop NOTHING now:`);
    for (const defKey of repaired) console.error(`     - ${defKey}`);
    console.error(
      `\n   Good news, and the line goes with it — in this same PR. Either the refinement was\n` +
        `   removed, or the projection learned to emit what it constrains. Say which in the PR:\n` +
        `   the second is the repair this ledger exists to become unnecessary for.`,
    );
  }

  if (vanished.length > 0) {
    console.error(`\n❌ ${vanished.length} ledger entry(ies) in ${DROPPED_REFINEMENTS_BASELINE_FILE} name no published schema:`);
    for (const defKey of vanished) console.error(`     - ${defKey}`);
    console.error(
      `\n   The schema was removed, renamed, or stopped being published altogether. Delete the\n` +
        `   line (a rename gets a new line under the new key), so the ledger keeps naming exactly\n` +
        `   the population this build measures.`,
    );
  }

  if (unreasoned.length > 0) {
    console.error(`\n❌ ${unreasoned.length} ledger entry(ies) carry an empty \`sites\` list:`);
    for (const defKey of unreasoned) console.error(`     - ${defKey}`);
    console.error(
      `\n   An entry that records only that a schema IS in the population is a count wearing a\n` +
        `   ledger's shape. The site paths are the whole instrument: they are what makes a new\n` +
        `   gap legible as a line in a diff instead of a number going up by one.`,
    );
  }

  process.exit(1);
}

// ⭐ #18670 item 2 — the ratchet's OWN blind spot, held at zero.
//
// A site reaches this census only from the successful-emit path above, so every
// entry here describes a PUBLISHED file. An `undecidable` site is therefore a
// node that is published and whose rule the comparison could not read: it holds
// no ledger row, it is named in no `x-dropped-refinements`, and no repair of it
// could ever delete a row. That is strictly worse than a declared gap — the gap
// is real and the instrument built to count it cannot see it — so it is refused
// rather than reported, on the same principle as every ratchet above: growth is
// a reviewed line in a diff, never a number that moved.
//
// This population was NINE sites when the item was ruled, all of them nodes the
// published file reaches through `projectByPruningUnionBranches` while the
// detector's ladder stopped at the two strict rungs. Giving the detector the
// generator's own third rung took it to ZERO and turned those nine into
// ordinary `dropped` rows, which is the reading this check now pins.
const undecidableEntries = refinementCensus.filter((entry) => entry.undecidable.length > 0);
if (undecidableEntries.length > 0) {
  const undecidableTotal = undecidableEntries.reduce((sum, entry) => sum + entry.undecidable.length, 0);
  console.error(
    `\n❌ ${undecidableTotal} PUBLISHED refinement site(s) across ${undecidableEntries.length} schema(s) ` +
      `carry a rule this build could not adjudicate (#18670 item 2):`,
  );
  for (const entry of undecidableEntries) {
    console.error(`     + ${entry.defKey}  (${entry.undecidable.length} site(s))`);
    for (const site of entry.undecidable) {
      console.error(`         ${site.path === '' ? '<the export itself>' : site.path}  (${site.nodeType})`);
    }
  }
  console.error(
    `\n   These files ARE published, so the rule is enforced by the runtime and the file says\n` +
      `   nothing about it — the same gap ${DROPPED_REFINEMENTS_BASELINE_FILE} exists to hold. What is\n` +
      `   different, and worse, is that an undecidable site holds NO ledger row: it is invisible to\n` +
      `   the ratchet, absent from \`x-dropped-refinements\`, and no repair of it can delete a row.\n` +
      `   ⛔ Leaving it uncounted is the one outcome this check exists to refuse.\n\n` +
      `   Two remedies, in order of preference:\n\n` +
      `     1. TEACH THE LADDER. \`projectOrNull\` in scripts/lib/dropped-refinements.ts must project\n` +
      `        the way THIS generator does, or it answers a question about a file nobody publishes.\n` +
      `        It carries three rungs — output, input, and the branch-pruning pass — because those\n` +
      `        are the three attempts the emit loop above makes. If your export reaches its file by\n` +
      `        a fourth route, the ladder owes that route too, and the site becomes an ordinary\n` +
      `        \`dropped\` row you declare in the ledger.\n` +
      `     2. GIVE THE LEDGER AN \`undecidable\` ROW SHAPE. If a site genuinely cannot be judged,\n` +
      `        the population stops being empty and needs recording rather than refusing — an entry\n` +
      `        shape of its own, ratcheted in both directions like \`sites\`. That is a decision about\n` +
      `        what the ledger counts, ⛔ not a refactor: take it, don't assume it.\n\n` +
      `   ⛔ Do not delete or weaken the refinement to clear this line, and ⛔ do not stop\n` +
      `   publishing the export — the rule is correct and the file is wanted.`,
  );
  process.exit(1);
}

// The accepted population, reported in full on every run — the same discipline
// as the never-published ledger above, and for the same reason: a population
// that passes in silence is the silence this ratchet was built to end.
const droppedSiteTotal = refinementCensus.reduce((sum, entry) => sum + entry.dropped.length, 0);
const droppedFiles = refinementCensus.filter((entry) => entry.dropped.length > 0);
const projectedSiteTotal = refinementCensus.reduce((sum, entry) => sum + entry.projected.length, 0);
const undecidableSiteTotal = refinementCensus.reduce((sum, entry) => sum + entry.undecidable.length, 0);
if (droppedSiteTotal > 0) {
  console.log(
    `\n🔇 ${droppedSiteTotal} refinement site(s) across ${droppedFiles.length} published schema(s) reach the ` +
      `RUNTIME and not the published JSON Schema — all declared in ${DROPPED_REFINEMENTS_BASELINE_FILE} (#18670).`,
  );
  console.log(
    `     Those files are therefore still WIDER than the Zod types they are generated from:\n` +
      `     a document one of them accepts can be refused at parse time. Each affected file names\n` +
      `     its own remaining sites as \`x-dropped-refinements\`. Closing one means teaching the\n` +
      `     CLOSED list in src/shared/refinement-projection.ts a NAMED pattern — ⛔ never deleting\n` +
      `     the refinement, and ⛔ never an open-ended translator over the whole population.`,
  );
  console.log(
    `     Also measured this run: ${projectedSiteTotal} refinement site(s) DID reach the file, and ` +
      `${undecidableSiteTotal} published site(s) could not be adjudicated — a population the check\n` +
      `     above holds at zero, so this figure is a reading of it and not a tolerance.`,
  );
}

// Which projected sites got there through which arm of the closed list (#18670
// item 2). Printed per pattern rather than as one total, for the reason the
// ledger records sites rather than a count: a total cannot tell "one arm stopped
// emitting" from "somebody deleted a refinement", and the two have opposite
// remedies. A site that projects with NO declared pattern is reported on its own
// line — it means zod started emitting something by itself, which is news.
if (projectedSiteTotal > 0) {
  const byPattern = new Map<string, number>();
  for (const entry of refinementCensus) {
    for (const site of entry.projected) {
      const key = site.declaredPatterns.length > 0
        ? site.declaredPatterns.join('+')
        : 'UNDECLARED — zod projected this on its own';
      byPattern.set(key, (byPattern.get(key) ?? 0) + 1);
    }
  }
  console.log(
    `\n📣 ${projectedSiteTotal} refinement site(s) DO reach the published JSON Schema, by declared pattern:`,
  );
  for (const [pattern, n] of [...byPattern].sort((a, b) => b[1] - a[1])) {
    console.log(`     ${String(n).padStart(4)}  ${pattern}`);
  }
}

// Nodes whose projection MOVED and which are still counted as dropped — the
// reading the per-node differential cannot express as a verdict (#18670 third
// arm). Two shapes reach this line and both are news:
//
//   - a node carrying a DECLARED arm beside a rule the closed list does not
//     cover, so part of it is stated in the file and part of it is not. It is
//     ledgered and annotated conservatively, which is what the ruling's 「A
//     refinement that is not one of these named patterns stays dropped and
//     annotated」 requires — before the verdict was per-check-aware such a node
//     read `projected` outright and its undeclared rule was recorded nowhere;
//   - zod having started to project a `custom` check on its own, which is the
//     upgrade this whole instrument is waiting for and must not swallow.
//
// Printed rather than fatal: the site is already held by the ledger as a drop,
// so a NEW one fails the ratchet above on its own. What this line adds is WHICH
// of the declared population is only half-stated, which no count can say.
const partiallyStated = refinementCensus.flatMap((entry) =>
  entry.dropped
    .filter((site) => site.projectionMoved)
    .map((site) => ({ defKey: entry.defKey, site })),
);
if (partiallyStated.length > 0) {
  console.log(
    `\n🪢 ${partiallyStated.length} refinement site(s) are PARTIALLY stated by the published file — ` +
      `the projection moved, yet not every \`custom\` check on the node is one the closed list declares, ` +
      `so the node stays dropped and annotated (#18670).`,
  );
  for (const { defKey, site } of partiallyStated) {
    const declared = site.declaredPatterns.length > 0
      ? site.declaredPatterns.join('+')
      : 'nothing declared — zod projected this on its own';
    console.log(`     ${defKey} at "${site.path}": ${site.count} check(s), declared: ${declared}`);
  }
}

// ─── Generate Bundled Schema ─────────────────────────────────────────
// Single-file bundled schema containing all generated schemas for IDE autocomplete

// Assemble bundled $defs from the in-memory map populated during generation.
// (Avoid re-reading the json-schema/ tree to dodge CI filesystem races.)
//
// Assembled BEFORE the envelope, so `x-schema-count` below is taken from what
// this bundle actually carries (#12588). It used to be `count`, the per-EMIT
// counter, while `$defs` is keyed by def key — so every self-aliased key
// reported above widened the gap, and the published artifact declared 1596
// definitions while shipping 1585. A self-describing artifact counts what it
// contains; the emit total is a property of the build, not of the file, and is
// still reported on the summary line at the end of this script.
const defs: Record<string, unknown> = {};
for (const [defKey, schema] of generatedSchemas) {
  defs[defKey] = schema;
}

const bundledSchema: Record<string, unknown> = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: `${SCHEMA_BASE_URL}/objectstack.json`,
  title: 'ObjectStack Protocol',
  description: `ObjectStack Protocol v${SPEC_VERSION} — Complete bundled JSON Schema for IDE autocomplete`,
  'x-spec-version': SPEC_VERSION,
  'x-schema-count': Object.keys(defs).length,
  $defs: defs,
};

const bundledPath = path.join(OUT_DIR, 'objectstack.json');
writeFileWithRetry(bundledPath, JSON.stringify(bundledSchema, null, 2));
console.log(`\n✅ Generated bundled schema: objectstack.json (${Object.keys(defs).length} definitions)`);

console.log(`\n✅ Successfully generated ${count} schemas.`);

// ─── The generation stamp (#16175) ───────────────────────────────────────────
//
// The LAST thing this script does, and that position is the whole argument.
// `schemaTreeIsStale` in scripts/check-regen-pending.mjs asks whether
// `json-schema/` may be believed, and answered it from mtimes alone: a `git
// merge`, `git checkout` or `git worktree add` re-checks-out a source file with
// IDENTICAL bytes, bumps its mtime, and the build that follows correctly does
// not run (turbo's cache hashes content) — so the rule refused a tree that was
// exactly current, and `check:docs` cost a full regeneration for nothing.
//
// Nothing recorded which sources this tree came from, so the rule had no
// evidence of any kind to answer with. This is that evidence, and it is written
// HERE rather than by the build for two reasons this file is the proof of:
//
//   - this script rebuilds the WHOLE tree unconditionally, before the `--check`
//     / `--update-base` fork, so one write point covers `gen:schema`,
//     `check:authorable-surface` and `gen:authorable-surface-base` alike;
//   - every ratchet above exits 1 on refusal, and the clean at the top removes
//     the previous stamp with the rest of this generator's outputs. So a stamp
//     exists only for a run that emitted the tree beside it AND reached this
//     line — a generation that died halfway leaves none, which is no evidence,
//     which leaves the refusal standing.
//
// ⛔ It may only ever ACQUIT a tree the mtime rule has already accused. A failure
// to write it is therefore reported and never thrown: no stamp is the
// conservative state, and killing a successful generation over a missing
// performance stamp would trade a slow gate for a broken build.
const schemaStampDigest = recordSchemaStamp(PKG_DIR);
if (schemaStampDigest) {
  console.log(`✓ json-schema/.build-input-hash-schema ← ${schemaStampDigest.slice(0, 16)}…`);
} else {
  console.warn(
    `⚠ json-schema/.build-input-hash-schema could not be written — the tree is generated and correct,\n` +
      `  but nothing records which sources from, so the mtime freshness rule will keep refusing it\n` +
      `  until the next build. Gates stay conservative; nothing here is wrong, only slower.`,
  );
}

