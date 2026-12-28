#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * check-keyed-text-bounds (#12147, #43192) -- a text-family column that an
 * index keys on must declare a `maxLength`, and a plain key must fit in the
 * 3072 bytes MySQL allows. Both are asked of the indexes an object declares AND
 * of the ones the SQL driver adds on its own.
 *
 *   node scripts/check-keyed-text-bounds.mjs              # judge the tree
 *   node scripts/check-keyed-text-bounds.mjs --list       # the full sweep, per object
 *   node scripts/check-keyed-text-bounds.mjs --self-test  # prove the detector can go red
 *
 * ## The defect class, and why it is not a per-package pin's to hold
 *
 * `driver-sql` emits a keyed text-family column as `varchar(maxLength)` when
 * the field declares a bound the dialect can key on, and leaves it `TEXT`
 * otherwise. MySQL refuses a TEXT/BLOB column in a key without a prefix length
 * (`ER_BLOB_KEY_WITHOUT_LENGTH`), so an unbounded keyed text column means:
 * `CREATE TABLE` succeeds, `ALTER TABLE ... ADD [UNIQUE] INDEX` fails, and the
 * object lands REGISTERED-BUT-BROKEN with its declared index silently absent.
 * Measured live on MySQL 8.0.46 (#12058): 12 of 44 platform objects failed
 * schema-sync this way, `sys_session` and `sys_account` among them -- a MySQL
 * stack could not sign anyone in. The driver deliberately does not substitute a
 * prefix index (a prefix-UNIQUE index is stricter-and-different: measured
 * `ER_DUP_ENTRY` on a second, genuinely distinct token sharing 191 characters),
 * so the bound has to live in the field declaration. That is route A, the
 * maintainer's 2026-08-24 ruling on #11374.
 *
 * Enforcement then widened three times and stopped at a boundary each time:
 * `identity/` -> all of `platform-objects` (#12058) -> per-plugin pins in
 * `plugin-audit` / `plugin-security` (#12143). Every widening was triggered by
 * a column that ESCAPED the previous scope -- `sys_import_job.created_by` out
 * of `identity/`, then `sys_activity.record_id` and `sys_audit_log.record_id`
 * out of `platform-objects` when ADR-0029 K2 moved their objects into plugins.
 * A pin scoped to a package polices a package, not the defect class, and
 * objects keep moving across package boundaries.
 *
 * ## Why a SOURCE SCAN rather than one central importing pin
 *
 * Measured on PR #12143, not argued: a central pin cannot import the plugins'
 * objects. Each plugin's `package.json` declares only the `.` export and the
 * root barrel does not re-export `./objects`; making it importable would invert
 * the dependency graph, because `platform-objects` depends only on
 * `metadata-core` + `spec` while both plugins depend on `platform-objects`. A
 * pin there importing the plugins is a cycle. Two alternatives were measured
 * and disrecommended on that PR: exporting `./objects` from every plugin widens
 * published surfaces to serve a test, and a leaf conformance package grows a
 * dependency edge per plugin forever.
 *
 * So this reads source. It needs an install and no build: the driver's own
 * answers (below) are evaluated from its TypeScript, because the lint job has no
 * `dist/`.
 *
 * ## The price of a source scan, and the two things that pay it
 *
 * A source scan sees only the spellings it knows, and an unrecognised one
 * produces no finding -- SILENTLY. That is the same failure the pins it
 * replaces were written against, one layer down. Two mechanisms pay for it,
 * and both fail LOUD rather than empty:
 *
 *  1. **Refusal, not omission.** Every shape this file cannot classify is an
 *     `exit 2` refusal naming the file, the line and the shape -- an unknown
 *     `Field.<builder>`, a field whose `type` is not a string literal, a
 *     `maxLength` that is not a literal, an index entry that is not an object
 *     literal, an index keying a column the object does not declare. The
 *     refusals are only raised for columns an index actually KEYS, so
 *     an unrelated authoring style elsewhere in the object costs nothing.
 *     `--list` prints every unclassified-but-unkeyed field, so the population
 *     that is being tolerated is visible rather than assumed.
 *
 *  2. **Vacuity floors.** A sweep that finds nothing because it swept nothing
 *     reports exactly what a clean tree reports. Five counts have floors --
 *     object files walked, object declarations parsed, declared index entries
 *     read, indexes the driver adds, text-family fields seen -- and the sixth,
 *     the KEYED text columns, has the strictest one. Below any floor the gate
 *     refuses (`exit 2`) instead of passing.
 *
 * ## The provenance of a floor, and how to reproduce it
 *
 * `MEASURED` is a claim about ONE named tree, and never about `main`. It is the
 * census the floors under it were derived from, not a statement about the tree
 * you are running on.
 *
 * ⚠️ `MEASURED.ref` is the BASE of the PR that last wrote the record, and the
 * census is that PR's own tree: the base plus the PR's diff, which is the tree
 * of the commit that landed the record on `main`. A branch sha would not
 * survive a squash landing, so the base is the sha the branch can record. Two
 * consequences:
 *
 *   - Checking the ref out and running the gate there may fail with
 *     `MODULE_NOT_FOUND` (measured 2026-08-29, when the PR that wrote the first
 *     record also added this gate). Run TODAY's instrument AGAINST a tree
 *     instead; `sweep` is exported and takes a root for exactly this:
 *
 *       git worktree add --detach ../os-keyed-provenance "$TREE"
 *       node --input-type=module -e "import('./scripts/check-keyed-text-bounds.mjs')
 *         .then((m) => console.log(m.sweep('../os-keyed-provenance').counts))"
 *
 *   - Against the ref ALONE the instrument reads the base's census, which
 *     differs from the record by exactly what the writing PR changed. The record
 *     itself reproduces on the landing commit (or on the ref with that PR's diff
 *     applied).
 *
 * All six counts are source-only, so where the tree is available the
 * re-derivation is cheap: an install and no build. The current record was taken
 * when the indexes the driver adds joined the sweep (#43192), by a PR whose diff
 * declares no object, so it re-derives on the ref itself.
 *
 * ⚠️ A SHALLOW clone cannot do this at all -- `MEASURED.ref` predates the
 * default checkout window, so the commit is simply absent. That is why the
 * reconciliation below is a PRINTED comparison and not a computed assertion:
 * the ref's tree is not reliably on disk. And note what a computed assertion
 * would be worth even where it works -- a commit's tree is IMMUTABLE, so
 * re-deriving the record at its ref can never go red. The only thing that moves
 * is today's tree, and comparing today's tree to the record is the equality
 * ruled out below.
 *
 * ## Why no equality against the tree, and why no band either
 *
 * An equality reds on every legitimate move. This population shrinks for good
 * reasons as readily as it grows: retiring an object, folding two objects into
 * one, or dropping an index each decrement it with nothing wrong. A band around
 * the record is the next thing to reach for, and it fails a derivation rather
 * than a taste test. Two reasons, either one sufficient:
 *
 *   1. The band already exists and is called the FLOOR. `MIN_FILES` IS
 *      `MEASURED.files` minus the headroom this gate declared. A second,
 *      narrower band would be a second tolerance for one fact, and its width
 *      would be invented rather than measured.
 *   2. No width measures anything. Measured 2026-08-29, the three gates in
 *      `scripts/` carrying a record of this shape had drifted -5, -1 and +28
 *      from theirs, in both directions, within days of landing. A band narrow
 *      enough to notice this file's -1 reds on the +28 next door; one wide
 *      enough to survive the +28 cannot see a -1.
 *
 * So the repair is not enforcement. What was missing is that a GREEN run never
 * showed the reader the two censuses side by side, so the record could stop
 * describing the tree with nothing, anywhere, saying so. `provenanceLine`
 * prints both on every pass: the drift is a fact in the log, not a discovery.
 *
 * ## "text-family" is READ OFF THE EMITTER, not retyped here
 *
 * The three pins this gate supersedes each hard-coded
 * `TEXT_FAMILY = {text, textarea, html, markdown}`. That set has been WRONG
 * since #11794 and #11875: `driver-sql`'s own `varcharColumnChars` routes
 * `richtext`, `code`, `signature` and `qrcode` through `keyableTextLength` too,
 * so those four types have the identical MySQL failure and no pin in the tree
 * could see them. Retyping the set here would reproduce that drift a fourth
 * time, so it is EXTRACTED from `packages/drivers/driver-sql/src/sql-driver.ts`
 * -- the `case` labels that fall into the `keyed ? this.keyableTextLength(...)`
 * arm, with comments masked. `EXPECTED_TEXT_FAMILY` below is a witness, not the
 * source: when the two disagree the gate REFUSES and names both sets, so a type
 * joining or leaving the family is a decision someone makes here rather than a
 * silent widening of what goes unpoliced.
 *
 * ## The indexes the driver adds on its own
 *
 * Schema sync builds indexes no object declares: one per field-level `unique`,
 * one per single-valued reference column, `(created_at, id)`, and `(owner_id)`.
 * `sys_file.owner_id` was an unbounded text column under the last of them, and
 * MySQL built the table without the index while this gate passed (#43132). So
 * the gate asks the driver: `uniqueIndexesFromFields`, `normalizeDeclaredIndex`
 * and `implicitReferenceIndexes` are called, from the driver's own source
 * (`sql-driver-source-exports.mjs`), on the fields and indexes parsed here. The
 * list is not copied, so a rule the driver gains is judged the day it lands.
 *
 * Each object is asked twice, without and with an organization column, because
 * the two deployments get different sets, and the union is judged.
 *
 * ⚠️ A column the platform INJECTS (`owner_id`, `created_by` and the rest on
 * most objects) is not in the source, so its index is not seen. Those are
 * `varchar(255)` references, and one alone is far inside the limit.
 *
 * ## The length of a key
 *
 * MySQL allows 3072 bytes for ONE key, over all of its columns together, and
 * charges a `varchar(n)` its declared `n` at 4 bytes a character (utf8mb4). Every
 * column of `(sealed_object, chain_key, kind)` was bounded, and the key was
 * 255 + 259 + 255 characters: 3076 bytes, refused (#43132).
 *
 * The characters of a column are the driver's answer (`varcharColumnChars`). The
 * bytes of the columns that hold no text are in `FIXED_KEY_BYTES`, measured.
 *
 * Only a PLAIN index is judged on length. MySQL refuses a UNIQUE one just the
 * same, and the driver then carries it on a hash column (#11627), so it exists
 * and holds; the passing line counts those. A plain index has no such route: a
 * hash serves no lookup, so the table is left without it. For the same reason an
 * unbounded text column keyed only by its own field-level `unique` is named in
 * the passing line and not failed.
 *
 * ## The authoring shape: `ObjectSchema.create` is the one authorised spelling
 *
 * A `*.object.ts` declaration written as a plain annotated object literal --
 * `const x: Data.ServiceObject = { ... }` -- is REFUSED BY NAME, telling the
 * author to use `ObjectSchema.create`. It is the one shape this file will not
 * be taught, and the refusal says so, because the factory validates the
 * declaration against `ObjectSchema` at the moment the file is evaluated while
 * a typed literal defers every check to a build the author may never run.
 *
 * ⚠️ The enforcement half is not a preference: the literal shape is invisible
 * to the parser above, which finds declarations by `CREATE_CALL` and nothing
 * else. One backstop already existed -- a file yielding ZERO declarations and
 * zero refusals is refused -- but it is conditioned on `objects.length === 0`,
 * so a file holding a factory declaration AND a literal one was read as
 * complete and the literal one was judged by nothing at all. Measured on a
 * two-file control tree: a literal `ctrl_hidden` keying a UNIQUE index on an
 * unbounded `text` column -- the exact defect this gate exists to catch -- was
 * swept, parsed as 1 object, and reported clean.
 *
 * What it looks for, stated because a source scan sees only the spellings it
 * knows. A declaration is an object literal bound by a `const`/`let`/`var` or
 * default-exported, whose initializer is NOT `ObjectSchema.create(`, carrying
 * at least one of:
 *
 *   A. a type annotation naming `ServiceObject` (bare or namespaced) -- at any
 *      indentation, since the annotation is unambiguous wherever it stands;
 *   B. a `satisfies (<ns>.)?ServiceObject` after the literal -- likewise;
 *   C. it IS the default export of the file -- top level;
 *   D. the literal declares both a string-literal `name:` and a `fields:`, the
 *      same two keys the factory parser itself requires -- top level ONLY. The
 *      structural signal is what catches a literal carrying no annotation; it
 *      is held to column 0 so a helper literal built inside a function body,
 *      then handed to the factory, is not accused of being a declaration.
 *
 * ⛔ Do not "fix" a red here by teaching the parser the literal shape. The
 * conversion is mechanical and is the remedy the refusal prints: wrap the
 * literal in `ObjectSchema.create( ... )`.
 *
 * ## What a red means
 *
 * A plain key over 3072 bytes: shorten a column to what its producer writes, or
 * key fewer columns. There is no allowlist for it.
 *
 * Or a keyed text-family field arrived without a `maxLength`. Do not silence it:
 * derive a bound from the value's PRODUCER and declare it, naming the producer
 * in the declaration so it is vetoable in review. If the value genuinely cannot
 * be bounded, add an `ALLOWLIST` row naming why -- and read #11701 first, since
 * an unboundable column may only be keyed by a UNIQUE index.
 */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from './invoked-as.mjs';
import { blank, maskComments, maskCommentsAndLiterals, scanSource } from './js-comment-mask.mjs';
import { sourceExports } from './sql-driver-source-exports.mjs';
import { readSqlDriverSource } from './sql-driver-split-source.mjs';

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
  'the emitter-derived family': 6,
  "the driver's own answers": 8,
  'the indexes the driver adds': 10,
  'the length of a key': 13,
  'the detector FIRES': 15,
  'the detector STAYS SILENT': 8,
  'refusals: the shapes it will not guess at': 11,
  'the authoring shape: the factory is the one authorised declaration': 15,
  'the allowlist mechanism, driven on synthetic objects': 10,
  'the vacuity floors': 6,
  'provenance: the record must stay reproducible, and visibly so': 7,
  'the watch-hint declaration vs the repo-wide walk': 4,
  'package attribution, which the per-package allowlist rests on': 4,
});

// DELETING an entry silences that battery's floor exactly as effectively as
// zeroing it, so the roster's own size is pinned too.
const SELF_TEST_BATTERY_FLOOR = 13;

// The key an assertion is filed under when no battery is open. It is not a
// declared battery, so it reds by the same set difference rather than silently
// inflating whichever battery happened to run last.
const UNATTRIBUTED_BATTERY = '(no battery open)';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..');

// ---------------------------------------------------------------------------
// Declared vocabulary -- published here because a source scan that meets an
// unpublished spelling produces no finding, silently.

/**
 * `Field.<builder>` -> the `type` string the builder emits, read off
 * `packages/spec/src/data/field.zod.ts`. Every entry is `name === type` except
 * `masterDetail`, which emits `master_detail`.
 *
 * A builder NOT in this map, used on a column a declared index keys, is a
 * refusal -- never a pass. Extend it (and add a `--self-test` case) rather than
 * routing around it.
 */
const FIELD_BUILDER_TYPES = {
  address: 'address',
  autonumber: 'autonumber',
  avatar: 'avatar',
  boolean: 'boolean',
  code: 'code',
  color: 'color',
  currency: 'currency',
  date: 'date',
  datetime: 'datetime',
  email: 'email',
  file: 'file',
  formula: 'formula',
  html: 'html',
  image: 'image',
  json: 'json',
  location: 'location',
  lookup: 'lookup',
  markdown: 'markdown',
  masterDetail: 'master_detail',
  number: 'number',
  password: 'password',
  percent: 'percent',
  phone: 'phone',
  qrcode: 'qrcode',
  rating: 'rating',
  richtext: 'richtext',
  secret: 'secret',
  select: 'select',
  signature: 'signature',
  slider: 'slider',
  summary: 'summary',
  text: 'text',
  textarea: 'textarea',
  time: 'time',
  url: 'url',
  user: 'user',
  vector: 'vector',
};

/**
 * The text family, as a WITNESS. The authority is `driver-sql`'s own switch
 * (see `readTextFamilyFromEmitter`); this is what the extraction must agree
 * with, so a change on either side is reported rather than absorbed.
 */
const EXPECTED_TEXT_FAMILY = [
  'code', 'html', 'markdown', 'qrcode', 'richtext', 'signature', 'text', 'textarea',
];

/**
 * Where the emitter's answer is read from: `SqlDriver`, read as one text through
 * `sql-driver-split-source.mjs` (each codemod stub's body from the facet module
 * it moved to, #30147).
 */
const EMITTER_FILE = join('packages', 'drivers', 'driver-sql', 'src', 'sql-driver.ts');

/**
 * The anchor the extraction walks backwards from -- the arm of
 * `varcharColumnChars`'s switch that a KEYED text-family column reaches.
 */
const EMITTER_ANCHOR = 'keyed ? this.keyableTextLength(field) : null';

/**
 * Columns `driver-sql` creates itself, so an index may key them although the
 * object never declares them. None is text-family: `id` is a
 * `varchar(255)` primary key and the two timestamps are DATETIME columns
 * (`createTable`'s built-ins, the same three `initObjects` skips when iterating
 * `obj.fields`). An index naming anything else the object does not declare is a
 * refusal, not a silent skip.
 */
const BUILTIN_COLUMNS = new Set(['id', 'created_at', 'updated_at']);

/** What MySQL allows for one key, over all of its columns (InnoDB, DYNAMIC row format). */
const MAX_KEY_BYTES = 3072;

/** The bytes utf8mb4 charges a key for one character of a `varchar`. */
const BYTES_PER_CHAR = 4;

/**
 * The key bytes of the columns that hold no text, by the column the driver makes
 * of them. Measured on MySQL 8.0.46: the widest `varbinary` that still fits in a
 * key beside one such column, taken from 3072.
 */
const FIXED_KEY_BYTES = {
  boolean: 1, // tinyint(1)
  toggle: 1,
  date: 3,
  datetime: 7, // datetime(3)
  time: 5, // time(3)
  integer: 4, // int
  exact: 30, // decimal(65,30), the driver's exact numeric column
};

/** The type each driver built-in stands for: `id` is a `varchar(255)`, the timestamps are `datetime(3)`. */
const BUILTIN_FIELDS = { id: { type: 'string' }, created_at: { type: 'datetime' }, updated_at: { type: 'datetime' } };

/**
 * The per-package allowlist: keyed text-family columns this gate does not fail
 * on, each with its package, its disposition and its reason.
 *
 * Two dispositions, and they are NOT interchangeable:
 *
 *   `unboundable` -- no bound can be defended. The row must say what the value
 *       source is and why nothing admits it. ⚠️ Read #11701 first: an
 *       unboundable column may only be keyed by a UNIQUE index, because a
 *       UNIQUE index is the only kind #11627's hash shadow can carry.
 *   `pending` -- the column IS boundable and is not bounded yet. The row must
 *       cite the issue that will bound it. This is debt with a name on it, not
 *       an exemption.
 *
 * It is a ledger, not a wildcard, and it cannot rot in any direction. A row
 * whose column stopped being a keyed text column FAILS; a row whose column has
 * since been bounded FAILS; a row whose `pkg` does not match where the column
 * actually lives FAILS; a `pending` row with no issue FAILS. And a column that
 * is not enumerated here fails the gate outright -- so a NEW offender is caught
 * whatever the ledger holds, which is the property that makes it safe to land
 * with rows in it.
 *
 * The ledger is EMPTY today, and empty is a RESULT: every keyed text column in
 * the tree declares a bound (#12978 retired the 15 `pending` rows the sweep
 * landed with).
 *
 * @type {ReadonlyArray<{ pkg: string, column: string, kind: 'unboundable' | 'pending', why: string, issue?: string }>}
 */
const ALLOWLIST = [
];

const ALLOWLIST_KINDS = new Set(['unboundable', 'pending']);

// ---------------------------------------------------------------------------
// Vacuity floors, and the provenance of the census they were derived from --
// the header is the authority on how to reproduce it and on why it is recorded
// rather than enforced. Each floor sits just under its measured value, so a
// walk or a matcher that collapses REFUSES instead of reporting the empty
// finding set that success also looks like. The ref lives INSIDE the record, so
// a count and the tree it came from cannot be edited apart, and every site that
// quotes either interpolates from here instead of restating it. Re-measuring UP
// is free; LOWERING a floor to make a run pass is the move this block exists to
// make visible in a diff.

const MEASURED = Object.freeze({
  // The base of the PR that last wrote this census; the census is that base
  // plus the PR's diff -- see the header for the recipe that reproduces it.
  // Immutable, so the record stays reproducible forever even as `main` moves
  // away from it.
  // ⛔ Never repoint it without re-running all six counts against the new tree.
  ref: '998b98702d',
  files: 149,
  objects: 154,
  indexEntries: 302,
  addedIndexes: 217,
  textFields: 839,
  keyedTextColumns: 207,
});
const MIN_FILES = 140;
const MIN_OBJECTS = 145;
const MIN_INDEX_ENTRIES = 270;
const MIN_ADDED_INDEXES = 200;
const MIN_TEXT_FIELDS = 770;
const MIN_KEYED_TEXT_COLUMNS = 190;

const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', 'coverage', '.turbo', '.next', '.cache', '.changeset',
  'tmp',
]);

/** Where shipped object declarations are discovered. */
const OBJECT_FILE_SUFFIX = '.object.ts';

/**
 * The subtrees this gate's population lives in, declared so a dispatch brief
 * can NAME it. Without this the gate is reachable only by its own script path,
 * so a card editing an object file -- the population it judges -- would never
 * be told to run it: the invisible-population species
 * `scripts/pm/bare-root-worklist.mjs` exists to count. `hintCovers` refuses a
 * separator-less literal as too generic, so the glob form is the reachable one.
 *
 * ⚠️ These are a DECLARATION, not the walk. The walk is the whole repository
 * minus `SKIP_DIRS`, deliberately: a boundary-scoped sweep is the defect this
 * gate exists to close, so narrowing the WALK to these roots would rebuild that
 * hole one level up. `hintProblem` holds the two together from the other side
 * -- an object file discovered OUTSIDE every hint is a refusal naming this
 * constant -- so the declaration can never silently under-name the population
 * while the sweep quietly keeps covering it.
 */
const ROOT_DIR_WATCH_HINTS = ['packages/**', 'apps/**', 'examples/**'];

/** Object files the sweep found outside every declared watch hint. */
function unhintedFiles(relPaths) {
  const roots = ROOT_DIR_WATCH_HINTS.map((h) => h.replace(/\/\*+$/, ''));
  return relPaths.filter((p) => !roots.some((r) => p === r || p.startsWith(`${r}/`)));
}

// ---------------------------------------------------------------------------
// Source structure -- comments masked, string CONTENT blanked for structure

/**
 * Two projections of one source, both offset-preserving.
 *
 * `masked` has comment spans blanked and literals intact: it is what values are
 * READ from. `struct` additionally has literal CONTENT blanked, delimiters
 * kept: it is what brackets are COUNTED on, so a `{` inside a string cannot
 * move the parse.
 *
 * Both are `js-comment-mask.mjs`'s own exports (#15776) rather than a
 * composition re-derived here.
 */
function project(source) {
  const masked = maskComments(source);
  return { masked, struct: maskCommentsAndLiterals(source) };
}

const OPEN_TO_CLOSE = { '(': ')', '{': '}', '[': ']' };

/** Index of the bracket matching the one at `openIdx`, or -1. */
function matchBracket(struct, openIdx) {
  const open = struct[openIdx];
  const close = OPEN_TO_CLOSE[open];
  if (close === undefined) return -1;
  let depth = 0;
  for (let i = openIdx; i < struct.length; i += 1) {
    if (struct[i] === open) depth += 1;
    else if (struct[i] === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Index of the quote closing the one at `i`, or -1. Content is blanked in `struct`. */
function closingQuote(struct, i) {
  const q = struct[i];
  for (let k = i + 1; k < struct.length; k += 1) if (struct[k] === q) return k;
  return -1;
}

/** Index of the depth-0 comma at or after `from`, else `end`. */
function scanToComma(struct, from, end) {
  let depth = 0;
  for (let i = from; i < end; i += 1) {
    const c = struct[i];
    if (c === '{' || c === '[' || c === '(') depth += 1;
    else if (c === '}' || c === ']' || c === ')') depth -= 1;
    else if (c === ',' && depth === 0) return i;
  }
  return end;
}

/**
 * Top-level entries of the object literal whose braces are `open`/`close`.
 * An entry with no readable `key: value` shape (a spread, a shorthand, a
 * computed key, a method) comes back with `key: null` so the caller decides.
 */
function objectEntries(struct, masked, open, close) {
  const entries = [];
  let i = open + 1;
  while (i < close) {
    const ch = struct[i];
    if (ch === ',' || /\s/.test(ch)) { i += 1; continue; }

    let key = null;
    let after = i;
    if (ch === "'" || ch === '"') {
      const end = closingQuote(struct, i);
      if (end < 0 || end >= close) return entries;
      key = masked.slice(i + 1, end);
      after = end + 1;
    } else if (/[A-Za-z_$]/.test(ch)) {
      let k = i;
      while (k < close && /[\w$]/.test(struct[k])) k += 1;
      key = struct.slice(i, k);
      after = k;
    }

    let colon = after;
    while (colon < close && /\s/.test(struct[colon])) colon += 1;
    if (key === null || struct[colon] !== ':') {
      const stop = scanToComma(struct, i, close);
      entries.push({ key: null, start: i, end: stop });
      i = stop + 1;
      continue;
    }

    let v = colon + 1;
    while (v < close && /\s/.test(struct[v])) v += 1;
    const stop = scanToComma(struct, v, close);
    entries.push({ key, start: v, end: stop, keyAt: i });
    i = stop + 1;
  }
  return entries;
}

/** Top-level element spans of the array literal whose brackets are `open`/`close`. */
function arrayElements(struct, open, close) {
  const out = [];
  let i = open + 1;
  while (i < close) {
    const ch = struct[i];
    if (ch === ',' || /\s/.test(ch)) { i += 1; continue; }
    const stop = scanToComma(struct, i, close);
    out.push([i, stop]);
    i = stop + 1;
  }
  return out;
}

/** Trim whitespace off a `[start, end)` span, returning the tightened span. */
function trimSpan(struct, start, end) {
  let a = start;
  let b = end;
  while (a < b && /\s/.test(struct[a])) a += 1;
  while (b > a && /\s/.test(struct[b - 1])) b -= 1;
  return [a, b];
}

/** The value of a single string literal filling the span, else `null`. */
function stringValue(struct, masked, start, end) {
  const [a, b] = trimSpan(struct, start, end);
  if (b - a < 2) return null;
  const q = struct[a];
  if (q !== "'" && q !== '"') return null;
  if (closingQuote(struct, a) !== b - 1) return null;
  return masked.slice(a + 1, b - 1);
}

const INTEGER_LITERAL = /^[0-9][0-9_]*$/;
/** A literal whose value is decidable without evaluating anything. */
const SIMPLE_LITERAL = /^(?:-?[0-9][0-9_]*(?:\.[0-9]+)?|'\s*'|"\s*"|true|false|null|undefined)$/;

/**
 * How a declared `maxLength` reads.
 *   { kind: 'integer', value }  a positive integer literal -- a bound
 *   { kind: 'literal', text }   a literal that is NOT a positive integer
 *   { kind: 'opaque',  text }   an expression this file will not evaluate
 */
function readBound(struct, start, end) {
  const [a, b] = trimSpan(struct, start, end);
  const text = struct.slice(a, b);
  if (INTEGER_LITERAL.test(text)) {
    const value = Number(text.replace(/_/g, ''));
    return value > 0 ? { kind: 'integer', value } : { kind: 'literal', text };
  }
  if (SIMPLE_LITERAL.test(text)) return { kind: 'literal', text };
  return { kind: 'opaque', text };
}

/** `unique:` / `multiple:` as declared: a boolean, a string, `undefined` when absent, or `{ opaque }`. */
function readFlag(struct, masked, prop) {
  if (prop === undefined) return undefined;
  const [a, b] = trimSpan(struct, prop.start, prop.end);
  const text = struct.slice(a, b);
  if (text === 'true' || text === 'false') return text === 'true';
  return stringValue(struct, masked, a, b) ?? { opaque: text };
}

function lineStarts(source) {
  const starts = [0];
  for (let i = 0; i < source.length; i += 1) if (source[i] === '\n') starts.push(i + 1);
  return starts;
}

function lineAt(starts, offset) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

// ---------------------------------------------------------------------------
// The emitter's own text family

/**
 * The `case` labels that reach `varcharColumnChars`' keyed-text arm, read off
 * the driver with comments masked. Returns `{ family }` or `{ error }` -- an
 * extraction that cannot find its anchor is a refusal, never an empty set.
 */
export function readTextFamilyFromEmitter(root) {
  // `SqlDriver` as one text: the codemod moved `varcharColumnChars`' body to a
  // facet module and left a one-call stub here, so each stub's body is read
  // where it moved (#30147). A stub that reader cannot follow is a refusal.
  let source;
  try {
    source = readSqlDriverSource(join(root, dirname(EMITTER_FILE))).text;
  } catch (error) {
    if (error?.code === 'ENOENT' && !existsSync(join(root, EMITTER_FILE))) {
      return { error: `cannot read ${EMITTER_FILE} -- the emitter this gate reads its text family from.` };
    }
    return { error: `cannot read the emitter's text out of ${EMITTER_FILE}: ${error?.message ?? error}` };
  }
  const { struct, masked } = project(source);
  const anchor = struct.indexOf(EMITTER_ANCHOR);
  if (anchor < 0) {
    return {
      error: `could not find the keyed-text arm (\`${EMITTER_ANCHOR}\`) in ${EMITTER_FILE}.\n`
        + 'The emitter decides which types go TEXT unless keyed AND bounded; without it this\n'
        + 'gate would be judging a hand-retyped set, which is the drift it exists to prevent.',
    };
  }
  // Walk backwards over the consecutive `case '<t>':` labels that share the arm.
  const head = masked.slice(0, anchor);
  const labels = [];
  const re = /case\s*'([a-z_]+)'\s*:/g;
  let m;
  const spans = [];
  while ((m = re.exec(head)) !== null) spans.push({ type: m[1], start: m.index, end: re.lastIndex });
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const between = head.slice(spans[i].end, i + 1 < spans.length ? spans[i + 1].start : head.length);
    // The LAST label is separated from the anchor by the arm's own `return`;
    // between two labels of the SAME arm only whitespace may stand (comments
    // are masked to spaces, and the real switch carries several). Anything else
    // -- another `return`, a `break` -- means the previous arm already ended.
    const ok = i + 1 < spans.length ? between.trim() === '' : /^\s*return\s*$/.test(between);
    if (!ok) break;
    labels.push(spans[i].type);
  }
  if (labels.length === 0) return { error: `no \`case\` labels precede the keyed-text arm in ${EMITTER_FILE}.` };
  return { family: labels.sort() };
}

// ---------------------------------------------------------------------------
// The driver's own answers: the indexes it adds, and how wide a column is

const DRIVER_SRC = 'packages/drivers/driver-sql/src';

/**
 * The driver's rules, called from its source at `root`. A name that moved or a
 * module that cannot be read THROWS, on this call and not in the middle of a
 * sweep: a rule that quietly answered "no indexes" is the pass this gate must
 * not give.
 */
export function readDriverIndexRules(root) {
  const read = sourceExports(root);
  const { uniqueIndexesFromFields, normalizeDeclaredIndex, implicitReferenceIndexes } = read(`${DRIVER_SRC}/schema-drift.ts`);
  const { ColumnCreationFacet: facet } = read(`${DRIVER_SRC}/sql-driver-column-creation.ts`);
  const { numericColumnFor } = read('packages/spec/src/data/numeric-column-representation.ts');
  const organizationColumn = read('packages/spec/src/system/constants/system-names.ts').SystemFieldName.ORGANIZATION_ID;
  const host = {
    declaredVarcharLength: facet.declaredVarcharLength,
    keyableTextLength: facet.keyableTextLength,
    // A database built today keeps a file id, not a JSON envelope.
    mediaColumnIsJson: () => false,
  };

  /** Every index schema sync builds for one object, declared ones normalized, `added` on the rest. */
  const keysOf = (table, fields, declaredIndexes) => {
    const byKey = new Map();
    const put = (index, added) => {
      const id = `${index.unique}\0${index.columns.join('\0')}`;
      const known = byKey.get(id);
      if (known === undefined) byKey.set(id, { ...index, added });
      else if (!added) known.added = false;
    };
    for (const tenantField of [null, organizationColumn]) {
      for (const d of declaredIndexes) {
        const index = normalizeDeclaredIndex(table, d, tenantField);
        if (index !== null) put(index, false);
      }
      for (const index of uniqueIndexesFromFields(table, fields, tenantField)) put(index, true);
      for (const index of implicitReferenceIndexes({ table, fields, tenantField, declaredIndexes })) put(index, true);
    }
    return [...byKey.values()];
  };

  /**
   * `{ chars }` for a column that holds text, `{ bytes }` for one that does not,
   * `{ unbounded: true }` for a text column with no length, and `null` for a
   * column with no key width at all (JSON, virtual): MySQL refuses those in a
   * key for another reason, and this gate does not judge it.
   */
  const widthOf = (field) => {
    const chars = facet.varcharColumnChars.call(host, field, { unique: false });
    if (chars !== null) return { chars };
    // A declared bound no single key part can hold: the driver leaves the column TEXT.
    if (facet.varcharColumnChars.call({ ...host, keyableTextLength: (f) => f.maxLength ?? 0 }, field, { unique: false }) !== null) {
      return field.maxLength === undefined ? { unbounded: true } : { chars: field.maxLength };
    }
    const numeric = numericColumnFor(field.type)?.kind;
    const bytes = FIXED_KEY_BYTES[numeric ?? field.type];
    if (numeric !== undefined && bytes === undefined) throw new Error(`no key width is measured for a '${numeric}' numeric column (FIXED_KEY_BYTES)`);
    return bytes === undefined ? null : { bytes };
  };

  return { keysOf, widthOf, organizationColumn };
}

// ---------------------------------------------------------------------------
// The sweep

function walkObjectFiles(root) {
  const found = [];
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push(join(dir, e.name));
      } else if (e.isFile() && e.name.endsWith(OBJECT_FILE_SUFFIX)) {
        found.push(join(dir, e.name));
      }
    }
  }
  return found.sort();
}

const CREATE_CALL = /ObjectSchema\s*\.\s*create\s*\(/g;

// ── The authoring shape (ruling batch #122 item 1, #17418) ────────────────
//
// The factory is the one authorised spelling; a plain annotated literal is
// refused BY NAME rather than taught. The header is the authority on why and
// on the four signals below.

/** The declaration's own binder, at any indentation. `\n`-anchored, comments already masked. */
const BINDING_HEAD = /^([ \t]*)(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm;

/** A top-level `export default`. */
const DEFAULT_EXPORT_HEAD = /^[ \t]*export\s+default\s+/gm;

/** `ServiceObject`, bare or namespaced (`Data.ServiceObject`, `Spec . ServiceObject`). */
const SERVICE_OBJECT_TYPE = /(?:^|[^\w$.])(?:[A-Za-z_$][\w$]*\s*\.\s*)?ServiceObject(?![\w$])/;

/** The good shape, anchored at the start of an initializer. */
const CREATE_INITIALIZER = /^ObjectSchema\s*\.\s*create\s*\(/;

/**
 * The offset of the initializer's `=` for a declarator whose name ends at
 * `from`, or -1 when the declarator carries no initializer. Depth-aware, so a
 * generic argument's `=` or an annotation spanning lines cannot end the scan
 * early; a depth-0 `;` does.
 */
function initializerAssign(struct, from) {
  let depth = 0;
  for (let i = from; i < struct.length; i += 1) {
    const c = struct[i];
    if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') { if (depth === 0) return -1; depth -= 1; }
    else if (depth > 0) continue;
    else if (c === ';') return -1;
    else if (c === '=' && struct[i + 1] !== '=' && !'=!<>+-*/%&|^'.includes(struct[i - 1])) return i;
  }
  return -1;
}

/** First non-whitespace offset at or after `from`. */
function skipSpace(struct, from) {
  let i = from;
  while (i < struct.length && /\s/.test(struct[i])) i += 1;
  return i;
}

/**
 * Object-literal declarations written in a shape the factory parser cannot
 * read. Pure, and exported so `--self-test` drives it directly.
 *
 * @returns {Array<{ at: number, name: string, signal: string }>}
 */
export function literalShapeDeclarations(struct, masked) {
  const found = [];
  const seen = new Set();

  /** Judge one candidate initializer. */
  const consider = (open, name, annotation, topLevel, isDefault) => {
    if (struct[open] !== '{') return;
    if (seen.has(open)) return;
    const close = matchBracket(struct, open);
    if (close < 0) return;

    const signals = [];
    if (SERVICE_OBJECT_TYPE.test(annotation)) signals.push('a `ServiceObject` type annotation');
    // Read off `struct`, not `masked`: literal CONTENT is blanked there, so the
    // words `satisfies ServiceObject` sitting inside a string cannot fire this.
    const after = struct.slice(close + 1, close + 80);
    if (/^\s*satisfies\b/.test(after) && SERVICE_OBJECT_TYPE.test(after)) {
      signals.push('a `satisfies ServiceObject` assertion');
    }
    if (isDefault) signals.push("the file's default export");
    if (topLevel) {
      const entries = objectEntries(struct, masked, open, close);
      const nameEntry = entries.find((e) => e.key === 'name');
      const hasName = nameEntry !== undefined
        && stringValue(struct, masked, nameEntry.start, nameEntry.end) !== null;
      if (hasName && entries.some((e) => e.key === 'fields')) {
        signals.push('a literal `name:` beside a `fields:`, the two keys the factory parser requires');
      }
    }
    if (signals.length === 0) return;
    seen.add(open);
    found.push({ at: open, name, signal: signals.join(', and ') });
  };

  BINDING_HEAD.lastIndex = 0;
  let m;
  while ((m = BINDING_HEAD.exec(struct)) !== null) {
    const nameEnd = m.index + m[0].length;
    const eq = initializerAssign(struct, nameEnd);
    if (eq < 0) continue;
    const init = skipSpace(struct, eq + 1);
    if (CREATE_INITIALIZER.test(struct.slice(init, init + 40))) continue;
    consider(init, `\`${m[2]}\``, struct.slice(nameEnd, eq), m[1].length === 0, false);
  }

  DEFAULT_EXPORT_HEAD.lastIndex = 0;
  while ((m = DEFAULT_EXPORT_HEAD.exec(struct)) !== null) {
    const init = skipSpace(struct, m.index + m[0].length);
    if (CREATE_INITIALIZER.test(struct.slice(init, init + 40))) continue;
    consider(init, 'the default export', '', true, true);
  }

  return found.sort((a, b) => a.at - b.at);
}

/** The refusal text for one literal-shaped declaration. */
function literalShapeMessage(name, signal) {
  return `${name} is declared as a plain object literal — use \`ObjectSchema.create({ ... })\`.\n`
    + `    Recognised as a declaration by ${signal}.\n`
    + '    `ObjectSchema.create` is the one authorised shape for a `.object.ts` declaration: it parses\n'
    + '    the declaration against ObjectSchema when the file is evaluated, so an error surfaces where\n'
    + '    it was written. A typed literal defers every check to a build the author may never run — and\n'
    + '    this gate cannot read it at all, so every keyed text column in it goes unjudged.\n'
    + '    The conversion is mechanical: wrap the literal in `ObjectSchema.create( ... )`, and add\n'
    + "    `import { ObjectSchema } from '@objectstack/spec/data'` — the `os init` shape imports only\n"
    + '    `* as Data`, so the factory is not in scope yet.\n'
    + '    ⛔ Do not teach this scan the literal shape instead — the shape is refused, not unknown.';
}

/**
 * Parse every object declaration in one file.
 *
 * @returns {{ objects: Array, refusals: Array, shapeViolations: Array }}
 */
function parseObjectFile(absPath, relPath, source, textFamily, rules) {
  const { masked, struct } = project(source);
  const starts = lineStarts(source);
  const refusals = [];
  const objects = [];
  const refuse = (offset, message) => refusals.push({ file: relPath, line: lineAt(starts, offset), message });

  // The authoring-shape scan runs INDEPENDENTLY of the factory parse below,
  // deliberately: conditioning it on "the file yielded no declarations" is the
  // hole that let a mixed file hide a literal declaration behind a factory one.
  const shapeViolations = literalShapeDeclarations(struct, masked).map((d) => ({
    file: relPath,
    line: lineAt(starts, d.at),
    message: literalShapeMessage(d.name, d.signal),
  }));

  CREATE_CALL.lastIndex = 0;
  let call;
  while ((call = CREATE_CALL.exec(struct)) !== null) {
    const parenOpen = CREATE_CALL.lastIndex - 1;
    const parenClose = matchBracket(struct, parenOpen);
    if (parenClose < 0) { refuse(parenOpen, 'unbalanced `ObjectSchema.create(` argument list'); continue; }

    let braceOpen = parenOpen + 1;
    while (braceOpen < parenClose && /\s/.test(struct[braceOpen])) braceOpen += 1;
    if (struct[braceOpen] !== '{') {
      refuse(parenOpen, 'the `ObjectSchema.create(...)` argument is not an object literal, so its fields and indexes cannot be read');
      continue;
    }
    const braceClose = matchBracket(struct, braceOpen);
    if (braceClose < 0 || braceClose > parenClose) { refuse(braceOpen, 'unbalanced object literal in `ObjectSchema.create(...)`'); continue; }

    const decl = objectEntries(struct, masked, braceOpen, braceClose);
    const nameEntry = decl.find((e) => e.key === 'name');
    const fieldsEntry = decl.find((e) => e.key === 'fields');
    const indexesEntry = decl.find((e) => e.key === 'indexes');

    const name = nameEntry === undefined ? null : stringValue(struct, masked, nameEntry.start, nameEntry.end);
    if (name === null) {
      refuse(braceOpen, 'object declaration has no `name:` string literal, so nothing it declares can be attributed');
      continue;
    }

    // ── indexes ────────────────────────────────────────────────────────────
    /** @type {Array<{ columns: string[], unique: boolean | string | undefined, at: number }>} */
    const indexes = [];
    if (indexesEntry !== undefined) {
      const [ia, ib] = trimSpan(struct, indexesEntry.start, indexesEntry.end);
      if (struct[ia] !== '[') {
        refuse(ia, `\`${name}.indexes\` is not an array literal, so its keyed columns cannot be read`);
        continue;
      }
      const bracketClose = matchBracket(struct, ia);
      if (bracketClose < 0 || bracketClose >= ib) { refuse(ia, `unbalanced \`${name}.indexes\` array`); continue; }
      let broken = false;
      for (const [ea, eb] of arrayElements(struct, ia, bracketClose)) {
        const [ta, tb] = trimSpan(struct, ea, eb);
        if (struct[ta] !== '{') {
          refuse(ta, `an entry of \`${name}.indexes\` is not an object literal (${struct.slice(ta, Math.min(tb, ta + 40)).trim()})`);
          broken = true;
          break;
        }
        const entryClose = matchBracket(struct, ta);
        const props = objectEntries(struct, masked, ta, entryClose);
        const fieldsProp = props.find((p) => p.key === 'fields');
        if (fieldsProp === undefined) continue; // an index over nothing keys nothing
        const [fa] = trimSpan(struct, fieldsProp.start, fieldsProp.end);
        if (struct[fa] !== '[') {
          refuse(fa, `\`${name}.indexes[].fields\` is not an array literal, so its keyed columns cannot be read`);
          broken = true;
          break;
        }
        const fClose = matchBracket(struct, fa);
        const columns = [];
        for (const [ca, cb] of arrayElements(struct, fa, fClose)) {
          const col = stringValue(struct, masked, ca, cb);
          if (col === null) {
            refuse(ca, `\`${name}.indexes[].fields\` holds a non-literal column name (${struct.slice(ca, Math.min(cb, ca + 40)).trim()})`);
            broken = true;
            break;
          }
          columns.push(col);
        }
        if (broken) break;
        const uniqueProp = props.find((p) => p.key === 'unique');
        const unique = readFlag(struct, masked, uniqueProp);
        if (unique?.opaque !== undefined) {
          refuse(uniqueProp.start, `\`${name}.indexes[].unique\` is not a literal (${unique.opaque}), so whether the key's length is judged cannot be read`);
          broken = true;
          break;
        }
        indexes.push({ columns, unique, at: ta });
      }
      if (broken) continue;
    }

    /** column -> where to point when it cannot be read; the driver's own keys join below. */
    const keyed = new Map();
    for (const ix of indexes) for (const c of ix.columns) if (!keyed.has(c)) keyed.set(c, ix.at);

    // ── fields ─────────────────────────────────────────────────────────────
    if (fieldsEntry === undefined) {
      if (keyed.size > 0) {
        refuse(braceOpen, `\`${name}\` declares indexes but no readable \`fields:\`, so the keyed columns cannot be typed`);
      }
      objects.push({ name, file: relPath, fields: [], indexes, keys: [], keyedTextColumns: [], hashedTextColumns: [], unclassifiedUnkeyed: [] });
      continue;
    }
    const [fa2] = trimSpan(struct, fieldsEntry.start, fieldsEntry.end);
    if (struct[fa2] !== '{') {
      refuse(fa2, `\`${name}.fields\` is not an object literal, so its column types cannot be read`);
      continue;
    }
    const fieldsClose = matchBracket(struct, fa2);
    const fieldEntries = objectEntries(struct, masked, fa2, fieldsClose);

    const fields = [];
    const unclassified = [];
    let broken = false;
    for (const fe of fieldEntries) {
      if (fe.key === null) {
        // A spread or shorthand inside `fields:` hides columns entirely -- it is
        // not attributable to one column, so it is always a refusal.
        refuse(fe.start, `\`${name}.fields\` holds an entry this scan cannot attribute to a column (${struct.slice(fe.start, Math.min(fe.end, fe.start + 40)).trim()})`);
        broken = true;
        break;
      }
      const classified = classifyField(struct, masked, fe.start, fe.end);
      if (classified.error !== undefined) unclassified.push({ column: fe.key, why: classified.error, at: fe.keyAt });
      else fields.push({ column: fe.key, ...classified, at: fe.keyAt });
    }
    if (broken) continue;

    // ── the driver's own indexes ───────────────────────────────────────────
    // Asked of every column, one this scan cannot classify included (with no
    // type), so an unreadable `owner_id` is a refusal and not a column nobody saw.
    const driverFields = Object.fromEntries([
      ...unclassified.map((u) => [u.column, {}]),
      ...fields.map((f) => [f.column, driverField(f)]),
    ]);
    const keys = rules.keysOf(name, driverFields, indexes.map((ix) => ({ fields: ix.columns, unique: ix.unique })));
    const fieldAt = new Map([...fields, ...unclassified].map((f) => [f.column, f.at]));
    for (const k of keys) for (const c of k.columns) if (!keyed.has(c) && fieldAt.has(c)) keyed.set(c, fieldAt.get(c));

    const unreadable = unclassified.find((u) => keyed.has(u.column));
    if (unreadable !== undefined) {
      refuse(unreadable.at, `\`${name}.${unreadable.column}\` is keyed by an index and ${unreadable.why}`);
      continue;
    }
    const unclassifiedUnkeyed = unclassified.map((u) => ({ column: `${name}.${u.column}`, why: u.why }));

    const byName = new Map(fields.map((f) => [f.column, f]));
    for (const [col, at] of keyed) {
      if (byName.has(col) || BUILTIN_COLUMNS.has(col)) continue;
      refuse(at, `\`${name}\` keys an index on \`${col}\`, which the object does not declare and which is not a driver built-in (${[...BUILTIN_COLUMNS].join(', ')})`);
      broken = true;
      break;
    }
    if (broken) continue;

    // A column the object declares under a built-in's name is still the driver's
    // own column (`id` is a `varchar(255)` whatever the declaration says).
    const text = fields.filter((f) => textFamily.has(f.type) && !BUILTIN_COLUMNS.has(f.column));
    const asColumn = (f) => ({ column: `${name}.${f.column}`, type: f.type, bound: f.bound, line: lineAt(starts, f.at) });
    const judged = new Set([
      ...indexes.flatMap((ix) => ix.columns),
      ...keys.filter((k) => k.added && !k.unique).flatMap((k) => k.columns),
    ]);
    const keyedTextColumns = text.filter((f) => judged.has(f.column)).map(asColumn);
    const hashedTextColumns = text
      .filter((f) => keyed.has(f.column) && !judged.has(f.column) && f.bound.kind !== 'integer')
      .map(asColumn);

    const measuredKeys = keys.map((k) => {
      // An organization column the object does not declare is the injected reference.
      const columns = k.columns.map((column) => ({
        column,
        width: rules.widthOf(BUILTIN_FIELDS[column] ?? driverFields[column] ?? { type: 'lookup' }),
      }));
      // A scoped unique is the declared columns behind the organization column.
      const declaredAs = k.added ? undefined
        : indexes.find((ix) => k.columns.slice(-ix.columns.length).join() === ix.columns.join());
      const at = declaredAs?.at ?? fieldAt.get(k.columns[0]) ?? braceOpen;
      return { ...k, columns, line: lineAt(starts, at) };
    });

    objects.push({ name, file: relPath, fields, indexes, keys: measuredKeys, keyedTextColumns, hashedTextColumns, unclassifiedUnkeyed });
  }

  // The backstop for a file nothing read. It steps aside when the authoring-shape
  // scan already named the reason, so a literal-shaped file gets ONE finding that
  // prescribes the factory rather than a second one inviting the scan to be
  // extended — which is the opposite of what is ruled.
  if (objects.length === 0 && refusals.length === 0 && shapeViolations.length === 0) {
    refusals.push({
      file: relPath,
      line: 1,
      message: `no object declaration recognised in a \`${OBJECT_FILE_SUFFIX}\` file.\n`
        + '    Either the declaration uses a spelling this scan does not know (extend it, with a\n'
        + '    --self-test case), or the file should not carry that suffix. A silently empty parse\n'
        + '    is the failure this gate exists to prevent.',
    });
  }
  return { objects, refusals, shapeViolations };
}

/** One classified field as the driver reads it. */
function driverField(f) {
  return {
    type: f.type,
    ...(f.bound.kind === 'integer' ? { maxLength: f.bound.value } : {}),
    ...(f.unique === undefined ? {} : { unique: f.unique }),
    ...(f.multiple === undefined ? {} : { multiple: f.multiple }),
  };
}

/** The `unique` and `multiple` of one field's config, or `{ error }`: both decide which indexes the driver adds. */
function readKeyFlags(struct, masked, props) {
  const flags = {};
  for (const key of ['unique', 'multiple']) {
    const flag = readFlag(struct, masked, props.find((p) => p.key === key));
    if (flag?.opaque !== undefined) return { error: `declares \`${key}: ${flag.opaque}\`, which is not a literal this gate can read` };
    flags[key] = flag;
  }
  return flags;
}

/**
 * The `type`, declared `maxLength`, `unique` and `multiple` of one field declaration.
 * @returns {{ type: string, bound: object, unique?: boolean | string, multiple?: boolean | string } | { error: string }}
 */
function classifyField(struct, masked, start, end) {
  const [a, b] = trimSpan(struct, start, end);
  const head = struct.slice(a, Math.min(b, a + 64));

  const builder = /^Field\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/.exec(head);
  if (builder !== null) {
    const name = builder[1];
    const type = FIELD_BUILDER_TYPES[name];
    if (type === undefined) {
      return { error: `uses \`Field.${name}(...)\`, a builder this gate does not know (extend FIELD_BUILDER_TYPES)` };
    }
    const parenOpen = a + builder[0].length - 1;
    const parenClose = matchBracket(struct, parenOpen);
    if (parenClose < 0 || parenClose > b) return { error: `has an unbalanced \`Field.${name}(\` argument list` };
    // `maxLength` lives in whichever argument is the config object literal --
    // `Field.code(language, config)` and `Field.select(options, config)` put it
    // second, everything else first.
    const bounds = [];
    const config = [];
    for (const [ea, eb] of arrayElements(struct, parenOpen, parenClose)) {
      const [ta] = trimSpan(struct, ea, eb);
      if (struct[ta] !== '{') continue;
      const close = matchBracket(struct, ta);
      if (close < 0) continue;
      for (const p of objectEntries(struct, masked, ta, close)) {
        config.push(p);
        if (p.key === 'maxLength') bounds.push(readBound(struct, p.start, p.end));
      }
    }
    if (bounds.length > 1) return { error: 'declares `maxLength` more than once' };
    const bound = bounds[0] ?? { kind: 'absent' };
    if (bound.kind === 'opaque') return { error: `declares \`maxLength: ${bound.text}\`, which is not a literal this gate can read` };
    const flags = readKeyFlags(struct, masked, config);
    return flags.error === undefined ? { type, bound, ...flags } : flags;
  }

  if (struct[a] === '{') {
    const close = matchBracket(struct, a);
    if (close < 0 || close > b) return { error: 'has an unbalanced object literal' };
    const props = objectEntries(struct, masked, a, close);
    const typeProp = props.find((p) => p.key === 'type');
    if (typeProp === undefined) return { error: 'is an object literal with no `type:` key' };
    const type = stringValue(struct, masked, typeProp.start, typeProp.end);
    if (type === null) return { error: 'declares a `type:` that is not a string literal' };
    const maxProp = props.find((p) => p.key === 'maxLength');
    const bound = maxProp === undefined ? { kind: 'absent' } : readBound(struct, maxProp.start, maxProp.end);
    if (bound.kind === 'opaque') return { error: `declares \`maxLength: ${bound.text}\`, which is not a literal this gate can read` };
    const flags = readKeyFlags(struct, masked, props);
    return flags.error === undefined ? { type, bound, ...flags } : flags;
  }

  return { error: `is declared as \`${struct.slice(a, Math.min(b, a + 40)).trim()}\`, a shape this gate cannot classify` };
}

/**
 * Walk `root`, parse every object file, and return the whole reading.
 * Pure: no printing, no exits -- so `--self-test` can drive it over fixtures,
 * which carry no driver and pass the real one's `rules`.
 */
export function sweep(root, rules) {
  const emitter = readTextFamilyFromEmitter(root);
  if (emitter.error !== undefined) return { fatal: emitter.error };
  if (rules === undefined) {
    try {
      rules = readDriverIndexRules(root);
    } catch (error) {
      return { fatal: `cannot ask the driver which indexes it adds: ${error?.message ?? error}` };
    }
  }
  const textFamily = new Set(emitter.family);

  const files = walkObjectFiles(root);
  const objects = [];
  const refusals = [];
  const shapeViolations = [];
  const relFiles = [];
  for (const abs of files) {
    const rel = relative(root, abs).split(sep).join('/');
    relFiles.push(rel);
    const parsed = parseObjectFile(abs, rel, readFileSync(abs, 'utf8'), textFamily, rules);
    objects.push(...parsed.objects);
    refusals.push(...parsed.refusals);
    shapeViolations.push(...parsed.shapeViolations);
  }
  const unhinted = unhintedFiles(relFiles);

  const counts = {
    files: files.length,
    objects: objects.length,
    indexEntries: objects.reduce((n, o) => n + o.indexes.length, 0),
    addedIndexes: objects.reduce((n, o) => n + o.keys.filter((k) => k.added).length, 0),
    textFields: objects.reduce((n, o) => n + o.fields.filter((f) => textFamily.has(f.type)).length, 0),
    keyedTextColumns: objects.reduce((n, o) => n + o.keyedTextColumns.length, 0),
  };

  return { family: emitter.family, files, relFiles, unhinted, objects, refusals, shapeViolations, counts };
}

/**
 * The rule, as a pure function of (objects, allowlist) -- extracted rather than
 * inlined because `ALLOWLIST` is empty, so the excusing branch is never taken
 * against the real tree and would sit unexecuted and free to rot. The synthetic
 * control in `--self-test` drives both of its outcomes.
 */
export function unboundedKeyedColumns(objects, allowlist) {
  const excused = new Set(allowlist.map((r) => r.column));
  const offenders = [];
  for (const o of objects) {
    for (const c of o.keyedTextColumns) {
      if (excused.has(c.column)) continue;
      if (c.bound.kind === 'integer') continue;
      const declared = c.bound.kind === 'absent' ? 'no maxLength' : `maxLength: ${c.bound.text}`;
      offenders.push({ column: c.column, type: c.type, file: o.file, line: c.line, declared });
    }
  }
  return offenders;
}

/**
 * The keys over MySQL's limit, unique ones included and marked. A key with an
 * unbounded text column has no length to add up; `unboundedKeyedColumns` names
 * that column.
 */
export function overlongKeys(objects) {
  const found = [];
  for (const o of objects) {
    for (const k of o.keys) {
      if (k.columns.some((c) => c.width?.unbounded)) continue;
      const parts = k.columns.map((c) => ({
        column: c.column,
        chars: c.width?.chars,
        bytes: c.width?.chars === undefined ? (c.width?.bytes ?? 0) : c.width.chars * BYTES_PER_CHAR,
      }));
      const bytes = parts.reduce((n, p) => n + p.bytes, 0);
      if (bytes <= MAX_KEY_BYTES) continue;
      found.push({ object: o.name, file: o.file, line: k.line, added: k.added, unique: k.unique, parts, bytes });
    }
  }
  return found;
}

/** One over-long key, with the numbers per column. */
function describeKey(k) {
  const parts = k.parts.map((p) => `${p.column} ${p.chars === undefined ? '' : `${p.chars} x ${BYTES_PER_CHAR} = `}${p.bytes}`);
  return `${k.object} (${k.parts.map((p) => p.column).join(', ')})  ${k.bytes} bytes, limit ${MAX_KEY_BYTES}`
    + `${k.added ? '  [the driver adds this index]' : ''}\n      ${parts.join(' + ')}`;
}

/**
 * Allowlist rows that no longer describe a real, still-unbounded keyed column,
 * or whose own shape has rotted. Checked in every direction a row can go wrong:
 * the column disappeared, the column got bounded, the column moved package, the
 * disposition is unspelled, a `pending` row lost the issue that owns it, or the
 * reason is blank.
 */
export function staleAllowlistRows(objects, allowlist) {
  const real = new Map();
  for (const o of objects) for (const c of o.keyedTextColumns) real.set(c.column, { bound: c.bound, pkg: packageOf(o.file) });
  const stale = [];
  for (const row of allowlist) {
    const hit = real.get(row.column);
    if (hit === undefined) {
      stale.push({ row, why: 'is not a keyed text-family column any more -- remove the row' });
    } else if (hit.bound.kind === 'integer') {
      stale.push({ row, why: `now declares maxLength ${hit.bound.value} -- remove the row` });
    } else if (row.pkg !== hit.pkg) {
      stale.push({ row, why: `now lives in ${hit.pkg}, not ${row.pkg} -- a per-package row must name where the column is` });
    } else if (!ALLOWLIST_KINDS.has(row.kind)) {
      stale.push({ row, why: `declares kind '${row.kind}' -- must be one of ${[...ALLOWLIST_KINDS].join(', ')}` });
    } else if (row.kind === 'pending' && !/^#\d+$/.test(row.issue ?? '')) {
      stale.push({ row, why: "is 'pending' but cites no issue -- debt with no name on it is an exemption" });
    } else if (!row.why || row.why.trim() === '') {
      stale.push({ row, why: 'carries no stated reason' });
    }
  }
  return stale;
}

// ---------------------------------------------------------------------------
// Reporting

function refuse(message) {
  console.error(`check:keyed-text-bounds: ${message}`);
  return 2;
}

const FLOORS = [
  ['files', MIN_FILES, `*${OBJECT_FILE_SUFFIX} file(s)`,
    'The walk broke. A sweep over an empty population reports exactly what a clean tree reports.'],
  ['objects', MIN_OBJECTS, 'object declaration(s)',
    'The `ObjectSchema.create` matcher broke. Refusing to report clean over declarations nobody read.'],
  ['indexEntries', MIN_INDEX_ENTRIES, 'declared index entr(ies)',
    'The index reader broke. With no indexes read, NOTHING is keyed and every column passes.'],
  ['addedIndexes', MIN_ADDED_INDEXES, 'index(es) the driver adds',
    'The driver answers with fewer indexes than it builds, so the columns they key are not judged.'],
  ['textFields', MIN_TEXT_FIELDS, 'text-family field(s)',
    'The field classifier or the emitter-derived family broke. With no text fields seen, nothing is judged.'],
  ['keyedTextColumns', MIN_KEYED_TEXT_COLUMNS, 'keyed text-family column(s)',
    'This is the JUDGED population -- the intersection of the indexes with text-family fields.\n'
    + 'A dead intersection produces an empty finding set, and the empty set is what success looks like.'],
];

function floorProblem(counts) {
  for (const [key, min, what, why] of FLOORS) {
    const got = counts?.[key] ?? 0;
    if (got >= min) continue;
    return `discovered only ${got} ${what}, below the floor of ${min} (measured ${MEASURED[key]} on ${MEASURED.ref}).\n${why}`;
  }
  return null;
}

/**
 * The provenance footer for a PASSING run: the census this run read, the floors
 * it cleared, the census those floors were derived from, and the ref that
 * census belongs to -- side by side.
 *
 * This is the whole repair. The floors are inequalities on purpose, so no run
 * can ever contradict the record; without this line the record could stop
 * describing the tree and every green log would look identical either way. The
 * delta is reported as INFORMATION and never as a verdict: this population
 * moves in both directions for good reasons (see the header), and only the
 * floors decide anything.
 *
 * Pure, so `--self-test` drives it with no tree.
 *
 * @param {{files?: number, objects?: number, indexEntries?: number, addedIndexes?: number, textFields?: number, keyedTextColumns?: number}} counts
 * @returns {string}
 */
export function provenanceLine(counts) {
  const got = FLOORS.map(([key]) => counts?.[key] ?? 0);
  const rec = FLOORS.map(([key]) => MEASURED[key]);
  const floors = FLOORS.map(([, min]) => min);
  const delta = got.map((g, i) => (g === rec[i] ? '=' : `${g > rec[i] ? '+' : ''}${g - rec[i]}`));
  const names = FLOORS.map(([key]) => key).join('/');
  return `  provenance — ${names}: this run ${got.join('/')}`
    + ` · floors ${floors.join('/')} · derived from ${rec.join('/')} measured on ${MEASURED.ref}`
    + ` (${delta.join('/')} vs the record).\n`
    + '  ⚠ The delta is information, not a verdict — this population grows AND shrinks for good'
    + ' reasons, and only the floors decide. Reproduce the record: see this file\'s header.';
}

function familyProblem(family) {
  const got = [...family].sort().join(', ');
  const want = [...EXPECTED_TEXT_FAMILY].sort().join(', ');
  if (got === want) return null;
  return `the text family read off ${EMITTER_FILE} no longer matches this gate's witness.\n`
    + `  emitter: ${got}\n`
    + `  witness: ${want}\n`
    + 'A type joining or leaving the keyed-text arm changes which columns need a declared bound.\n'
    + 'Update EXPECTED_TEXT_FAMILY here, in the same PR that moved it, so the widening is a decision\n'
    + 'rather than a silent change in what goes unpoliced.';
}

function main() {
  const result = sweep(REPO_ROOT);
  if (result.fatal !== undefined) return refuse(result.fatal);

  const family = familyProblem(result.family);
  if (family !== null) return refuse(family);

  if (result.unhinted.length > 0) {
    return refuse(
      `${result.unhinted.length} object file(s) sit outside every declared watch hint `
      + `(${ROOT_DIR_WATCH_HINTS.join(', ')}):\n  ${result.unhinted.join('\n  ')}\n`
      + 'The SWEEP covers them -- it walks the whole repository -- but no dispatch brief can NAME\n'
      + 'this gate for a card that edits them, so the card is told to run everything except the one\n'
      + 'gate that judges its diff. Add the subtree to ROOT_DIR_WATCH_HINTS in the same PR.',
    );
  }

  if (result.shapeViolations.length > 0) {
    console.error(
      `check:keyed-text-bounds: ${result.shapeViolations.length} object declaration(s) not written with `
      + '`ObjectSchema.create`\n',
    );
    for (const v of result.shapeViolations) console.error(`  ${v.file}:${v.line}\n    ${v.message}`);
    console.error(
      '\n`ObjectSchema.create({ ... })` is the one authorised shape for a `*.object.ts` declaration.\n'
      + 'The factory parses the declaration against ObjectSchema at evaluation time, so an error surfaces\n'
      + 'where it was written; a typed literal defers every check to a build the author may never run, and\n'
      + 'this gate cannot read it at all — a literal declaration sitting beside a factory one was swept,\n'
      + 'counted as read, and judged by nothing.\n'
      + '⛔ The remedy is the conversion, never a wider parser: wrap the literal in `ObjectSchema.create( ... )`.',
    );
    return 2;
  }

  if (result.refusals.length > 0) {
    console.error(`check:keyed-text-bounds: ${result.refusals.length} declaration(s) this scan cannot classify\n`);
    for (const r of result.refusals) console.error(`  ${r.file}:${r.line}\n    ${r.message}`);
    console.error(
      '\nA source scan sees only the spellings it knows, and an unrecognised one produces no finding,\n'
      + 'silently -- which is the failure this gate exists to prevent. So an unclassifiable shape on a\n'
      + 'KEYED column is a refusal, not a pass. Teach the scan the spelling (FIELD_BUILDER_TYPES, or the\n'
      + 'parser) and add a --self-test case, or write the declaration in a shape it reads.',
    );
    return 2;
  }

  const floor = floorProblem(result.counts);
  if (floor !== null) return refuse(floor);

  const offenders = unboundedKeyedColumns(result.objects, ALLOWLIST);
  const stale = staleAllowlistRows(result.objects, ALLOWLIST);
  const overlong = overlongKeys(result.objects);
  const refusedKeys = overlong.filter((k) => !k.unique);

  if (stale.length > 0) {
    console.error(`✗ check:keyed-text-bounds: ${stale.length} stale ALLOWLIST row(s)\n`);
    for (const s of stale) console.error(`  • ${s.row.column} (${s.row.pkg}) ${s.why}`);
    console.error('');
  }

  if (offenders.length > 0) {
    console.error(`✗ check:keyed-text-bounds: ${offenders.length} unbounded keyed text-family column(s)\n`);
    for (const o of offenders) {
      console.error(`  • ${o.column}  [${o.type}]  ${o.declared}`);
      console.error(`      ${o.file}:${o.line}`);
    }
    console.error(
      '\nA text-family column an index keys on must declare a `maxLength` (route A, #11374). The index may\n'
      + 'be one no object declares: the driver adds some on its own, `(owner_id)` among them.\n'
      + 'Without one `driver-sql` emits it TEXT; MySQL then refuses `ALTER TABLE ... ADD INDEX` with\n'
      + 'ER_BLOB_KEY_WITHOUT_LENGTH, and the object lands REGISTERED-BUT-BROKEN with that index\n'
      + 'silently absent (measured live on MySQL 8.0.46, #12058).\n\n'
      + 'Fix it one of these ways, per column:\n'
      + '  1. declare a bound derived from the value PRODUCER, and name the producer in the declaration;\n'
      + '  2. if nothing reads the column as a predicate, remove the index and say so;\n'
      + '  3. if the column is boundable but sourcing the bound is its own piece of work, add a\n'
      + "     `pending` ALLOWLIST row citing the issue that owns it -- debt with a name on it;\n"
      + '  4. if the value genuinely cannot be bounded, add an `unboundable` ALLOWLIST row with its\n'
      + '     reason -- and read #11701 first: an unboundable column may only be keyed by a UNIQUE index.',
    );
  }

  if (refusedKeys.length > 0) {
    console.error(`✗ check:keyed-text-bounds: ${refusedKeys.length} plain key(s) longer than MySQL allows\n`);
    for (const k of refusedKeys) console.error(`  • ${describeKey(k)}\n      ${k.file}:${k.line}`);
    console.error(
      `\nMySQL allows ${MAX_KEY_BYTES} bytes for one key, over all of its columns together, and refuses the index with\n`
      + 'ER_TOO_LONG_KEY. The table lands without it, and every start logs the refusal.\n\n'
      + 'Fix it one of two ways:\n'
      + '  1. shorten a column to what its value PRODUCER writes, and name the producer in the declaration;\n'
      + '  2. key fewer columns: the leading ones carry the lookup.',
    );
  }

  if (offenders.length > 0 || stale.length > 0 || refusedKeys.length > 0) return 1;

  const unclassified = result.objects.reduce((n, o) => n + o.unclassifiedUnkeyed.length, 0);
  const pending = ALLOWLIST.filter((r) => r.kind === 'pending').length;
  const unboundable = ALLOWLIST.length - pending;
  console.log(
    `✓ check:keyed-text-bounds: ${result.counts.files} *${OBJECT_FILE_SUFFIX} files under `
    + `${ROOT_DIR_WATCH_HINTS.join(' + ')} (walk is repo-wide; 0 outside), `
    + `${result.counts.objects} object declarations, ${result.counts.indexEntries} declared index entries, `
    + `${result.counts.addedIndexes} more the driver adds, `
    + `${result.counts.textFields} text-family fields; ${result.counts.keyedTextColumns} keyed text-family `
    + `columns judged, ${result.counts.keyedTextColumns - ALLOWLIST.length} bounded. `
    + `Family read off the emitter: ${result.family.join(', ')}. `
    + `Allowlist: ${pending} pending, ${unboundable} unboundable, all rows still real. `
    + `${unclassified} unclassified field(s), none of them keyed. `
    + `Every plain key fits in ${MAX_KEY_BYTES} bytes; ${overlong.length} UNIQUE key(s) do not and are carried on a hash column. `
    // ⚠️ Reported as what was SCANNED, never as "every declaration is the factory".
    // The real tree holds no literal-shaped declaration, so this zero has no
    // floor under it and a dead detector prints the identical line — measured by
    // ablating the scan, which left this line claiming a clean tree while an
    // unbounded keyed text column sat in it unjudged. The liveness proof is the
    // `--self-test` battery's synthetic fixtures, not this number.
    + `Authoring shape: ${result.counts.files} file(s) scanned for a non-factory declaration, `
    + '0 found (this zero is not a floor — `--self-test` is what proves the scan can fire).',
  );
  const hashed = result.objects.flatMap((o) => o.hashedTextColumns);
  if (hashed.length > 0) {
    console.log(`  note — ${hashed.length} text column(s) with a field-level \`unique\` and no \`maxLength\`, which MySQL `
      + `carries on a hash column: ${hashed.map((c) => c.column).join(', ')}.`);
  }
  console.log(provenanceLine(result.counts));
  return 0;
}

function list() {
  const result = sweep(REPO_ROOT);
  if (result.fatal !== undefined) return refuse(result.fatal);
  console.log(`text family (read off ${EMITTER_FILE}): ${result.family.join(', ')}`);
  console.log(`files: ${result.counts.files}  objects: ${result.counts.objects}  index entries: ${result.counts.indexEntries}  `
    + `text-family fields: ${result.counts.textFields}  keyed text columns: ${result.counts.keyedTextColumns}\n`);

  const byPackage = new Map();
  for (const o of result.objects) {
    const pkg = packageOf(o.file);
    if (!byPackage.has(pkg)) byPackage.set(pkg, []);
    byPackage.get(pkg).push(o);
  }
  for (const pkg of [...byPackage.keys()].sort()) {
    const objects = byPackage.get(pkg);
    const columns = objects.flatMap((o) => o.keyedTextColumns);
    console.log(`${pkg}  (${objects.length} object(s), ${columns.length} keyed text column(s))`);
    for (const o of objects) {
      for (const c of o.keyedTextColumns) {
        const bound = c.bound.kind === 'integer' ? `maxLength: ${c.bound.value}`
          : c.bound.kind === 'absent' ? 'NO maxLength' : `maxLength: ${c.bound.text}`;
        console.log(`    ${c.column}  [${c.type}]  ${bound}   ${o.file}:${c.line}`);
      }
    }
  }
  const added = result.objects.flatMap((o) => o.keys.filter((k) => k.added).map((k) => ({ ...k, object: o.name })));
  console.log(`\nindexes the driver adds: ${added.length}`);
  for (const k of added) console.log(`    ${k.unique ? 'UNIQUE ' : ''}${k.object} (${k.columns.map((c) => c.column).join(', ')})`);
  const overlong = overlongKeys(result.objects);
  console.log(`\nkeys over ${MAX_KEY_BYTES} bytes: ${overlong.length}`);
  for (const k of overlong) console.log(`    ${k.unique ? 'UNIQUE, carried on a hash column' : 'PLAIN, refused by MySQL'}: ${describeKey(k)}   ${k.file}:${k.line}`);
  const unclassified = result.objects.flatMap((o) => o.unclassifiedUnkeyed.map((u) => ({ ...u, file: o.file })));
  console.log(`\nunclassified fields (none keyed, or the run would have refused): ${unclassified.length}`);
  for (const u of unclassified) console.log(`    ${u.column}  ${u.why}   ${u.file}`);
  if (result.shapeViolations.length > 0) {
    console.log(`\nauthoring-shape violations (not \`ObjectSchema.create\`): ${result.shapeViolations.length}`);
    for (const v of result.shapeViolations) console.log(`    ${v.file}:${v.line}  ${v.message}`);
  }
  if (result.refusals.length > 0) {
    console.log(`\nrefusals: ${result.refusals.length}`);
    for (const r of result.refusals) console.log(`    ${r.file}:${r.line}  ${r.message}`);
  }
  return 0;
}

/** The workspace package (or example) a repo-relative path belongs to. */
export function packageOf(relPath) {
  const parts = relPath.split('/');
  if (parts[0] === 'packages' && parts[1] === 'plugins') return parts.slice(0, 3).join('/');
  if (parts[0] === 'packages' && (parts[1] === 'services' || parts[1] === 'drivers' || parts[1] === 'qa')) {
    return parts.slice(0, 3).join('/');
  }
  return parts.slice(0, 2).join('/');
}

// ---------------------------------------------------------------------------
// Self-test
//
// The production run over a fixed tree is green by construction, so it cannot
// tell a working matcher from a dead one: weakening the rule can only SHRINK
// the finding set, and the empty set is what success looks like. Every case
// below supplies the adversarial input a clean tree does not contain, in BOTH
// directions -- the detector firing, and the detector staying silent on the
// shapes that are legitimately not findings.

const EMITTER_STUB = `
  protected varcharColumnChars(field: any, keyed?: { unique: boolean }): number | null {
    switch (type) {
      case 'string':
      case 'email':
        return this.declaredVarcharLength(field);
      case 'text':
      case 'textarea':
      case 'html':
      case 'markdown':
      case 'richtext':
      case 'code':
      case 'signature':
      case 'qrcode':
        return ${JSON.stringify(EMITTER_ANCHOR).slice(1, -1)};
      default:
        return 255;
    }
  }
`;

function fixture(root, rel, text) {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
}

function makeTree(root, files, { emitter = EMITTER_STUB } = {}) {
  fixture(root, EMITTER_FILE, emitter);
  for (const [rel, text] of Object.entries(files)) fixture(root, rel, text);
}

/** An object file with the given body, in a package path. */
function objectFile(body) {
  return `import { ObjectSchema, Field } from '@objectstack/spec/data';\n\nexport const X = ObjectSchema.create(${body});\n`;
}

// Set by `selfTest()` only after its verdict is printed, and read at the
// dispatch: a `return` that leaves the function above that line prints nothing
// and still exits 0 — a self-test that never finished, reported as one that
// passed (#13798). The self-test's own exit code stays load-bearing, so the
// handshake is a flag rather than a returned sentinel.
let selfTestReachedVerdict = false;

export function selfTest() {
  // The battery ledger this self-test's floor is evaluated against (#13489).
  // `battery()` opens a battery; every assertion below is attributed to the one
  // most recently opened, so a section that stops running stops registering and
  // names ITSELF at the floor rather than going quiet.
  const batterySeen = new Map();
  let openBattery = null;
  const battery = (name) => {
    openBattery = name;
  };
  const registerCase = () => {
    const b = openBattery ?? UNATTRIBUTED_BATTERY;
    batterySeen.set(b, (batterySeen.get(b) ?? 0) + 1);
  };

  let failures = 0;
  const t = (name, ok, detail) => {
    registerCase();
    if (ok) { console.log(`  ok    ${name}`); return; }
    failures += 1;
    console.error(`  FAIL  ${name}${detail === undefined ? '' : ` -- ${detail}`}`);
  };

  const tmp = mkdtempSync(join(tmpdir(), 'keyed-text-bounds-'));
  const rules = readDriverIndexRules(REPO_ROOT);
  const run = (files, opts) => {
    const root = mkdtempSync(join(tmp, 'case-'));
    makeTree(root, files, opts);
    return sweep(root, rules);
  };
  const oneObject = (body, opts) => run({ 'packages/p/src/a.object.ts': objectFile(body) }, opts);
  // Judged against an EMPTY allowlist: these fixtures are about the detector,
  // and the real ledger's rows are exercised against the real tree instead.
  const offendersOf = (r) => unboundedKeyedColumns(r.objects ?? [], []);

  try {
    // ── the emitter-derived family ────────────────────────────────────────
    battery('the emitter-derived family');
    const fam = oneObject(`{ name: 'o', fields: {}, indexes: [] }`);
    t('the text family is read off the emitter, and matches this gate\'s witness',
      familyProblem(fam.family) === null, JSON.stringify(fam.family));

    const noAnchor = oneObject(`{ name: 'o', fields: {}, indexes: [] }`, { emitter: 'class X {}' });
    t('an emitter with no keyed-text arm REFUSES rather than judging a retyped family',
      noAnchor.fatal !== undefined && /keyed-text arm/.test(noAnchor.fatal));

    const movedFamily = oneObject(`{ name: 'o', fields: {}, indexes: [] }`, {
      emitter: EMITTER_STUB.replace(`      case 'qrcode':\n`, ''),
    });
    t('a type LEAVING the emitter\'s keyed-text arm is reported, not absorbed',
      movedFamily.fatal === undefined && familyProblem(movedFamily.family) !== null,
      JSON.stringify(movedFamily.family));

    // The facade form (#30147): the codemod leaves `varcharColumnChars` on the
    // class as a one-call stub and moves its body to a facet module. The family
    // is read through the stub, and a stub that cannot be followed refuses.
    const facetRel = join(dirname(EMITTER_FILE), 'sql-driver-column-creation.ts');
    const splitHost = (ret) => 'export class SqlDriver {\n'
      + '  protected varcharColumnChars(field: any, keyed?: { unique: boolean }): number | null {\n'
      + '    // [#29520 codemod] The body moved to `sql-driver-column-creation.ts` (see `ColumnCreationHost`).\n'
      + `    ${ret}\n`
      + '  }\n}\n';
    const stubCall = 'return ColumnCreationFacet.varcharColumnChars.call(columnCreationHost.of(this), field, keyed);';
    const facetModule = (cls) => `export class ${cls} {\n`
      + EMITTER_STUB.replace('protected varcharColumnChars(', 'static varcharColumnChars(this: any, ') + '}\n';
    const object = { 'packages/p/src/a.object.ts': objectFile(`{ name: 'o', fields: {}, indexes: [] }`) };
    const split = run({ ...object, [facetRel]: facetModule('ColumnCreationFacet') }, { emitter: splitHost(stubCall) });
    t('the facade form: the family is read through the stub, from the facet module the body moved to',
      split.fatal === undefined && familyProblem(split.family) === null, JSON.stringify(split.fatal ?? split.family));
    const lostFacet = run({ ...object, [facetRel]: facetModule('OtherFacet') }, { emitter: splitHost(stubCall) });
    t('a stub naming a facet the module does not declare REFUSES rather than reading the stub',
      lostFacet.fatal !== undefined && /declares no class ColumnCreationFacet/.test(lostFacet.fatal), lostFacet.fatal);
    const oddStub = run({ ...object, [facetRel]: facetModule('ColumnCreationFacet') },
      { emitter: splitHost('return varcharColumnChars(field, keyed);') });
    t('a marked stub of any other shape REFUSES rather than reading the stub',
      oddStub.fatal !== undefined && /is not one `return <X>Facet\.<m>…` stub/.test(oddStub.fatal), oddStub.fatal);

    // ── the driver's own answers ──────────────────────────────────────────
    battery("the driver's own answers");
    const addedNames = (fields, declared = []) =>
      rules.keysOf('o', fields, declared).filter((k) => k.added).map((k) => `${k.unique ? 'unique ' : ''}${k.columns.join(',')}`).sort();
    t('the driver is asked, and says an object with no declared index still gets `(created_at, id)`',
      JSON.stringify(addedNames({})) === JSON.stringify(['created_at,id']), JSON.stringify(addedNames({})));
    t('a text column is as wide as its bound', rules.widthOf({ type: 'text', maxLength: 259 }).chars === 259);
    t('a text column with no bound has no width', rules.widthOf({ type: 'text' }).unbounded === true);
    t('a bound one key part cannot hold is still counted, though the driver leaves the column TEXT',
      rules.widthOf({ type: 'text', maxLength: 1024 }).chars === 1024);
    t('a reference and a select take the 255 the driver creates',
      rules.widthOf({ type: 'lookup' }).chars === 255 && rules.widthOf({ type: 'select' }).chars === 255);
    t('a number, a boolean and a datetime take the measured bytes',
      rules.widthOf({ type: 'number' }).bytes === 30 && rules.widthOf({ type: 'rating' }).bytes === 4
      && rules.widthOf({ type: 'boolean' }).bytes === 1 && rules.widthOf({ type: 'datetime' }).bytes === 7);
    t('a JSON column has no key width', rules.widthOf({ type: 'json' }) === null);
    let lostRule = null;
    try { sourceExports(REPO_ROOT)(`${DRIVER_SRC}/schema-drift.ts`).noSuchRule; } catch (error) { lostRule = String(error?.message); }
    t('a rule the driver no longer exports THROWS, and is never read as "adds nothing"',
      /exports no value named 'noSuchRule'/.test(lostRule ?? ''), lostRule);

    // ── the indexes the driver adds ───────────────────────────────────────
    battery('the indexes the driver adds');
    // `sys_file` as it was before #43132: no index names `owner_id`, the driver
    // adds `(owner_id)`, and MySQL built the table without it.
    const sysFileBefore = `{ name: 'sys_file', fields: {
      id: Field.text({ label: 'File ID', required: true, readonly: true }),
      key: Field.text({ label: 'Storage Key', required: true, maxLength: 512 }),
      status: Field.select(['pending', 'committed', 'deleted'], { label: 'Status' }),
      ref_object: Field.text({ label: 'Owning Object', maxLength: 255 }),
      ref_id: Field.text({ label: 'Owning Record', maxLength: 255 }),
      owner_id: Field.text({ label: 'Owner' }),
      created_at: Field.datetime({ label: 'Created At' }),
    }, indexes: [{ fields: ['key'], unique: true }, { fields: ['ref_object', 'ref_id'] }] }`;
    const fileBefore = oneObject(sysFileBefore);
    t('BEFORE #43132 -- `sys_file.owner_id`, unbounded and keyed only by the driver, is a finding',
      fileBefore.refusals.length === 0 && offendersOf(fileBefore).map((o) => o.column).join() === 'sys_file.owner_id',
      JSON.stringify({ found: offendersOf(fileBefore), refusals: fileBefore.refusals }));
    const fileAfter = oneObject(sysFileBefore.replace("{ label: 'Owner' }", "{ label: 'Owner', maxLength: 255 }"));
    t('AFTER #43132 -- the same object with `maxLength: 255` on it passes',
      fileAfter.refusals.length === 0 && offendersOf(fileAfter).length === 0 && overlongKeys(fileAfter.objects).length === 0,
      JSON.stringify(offendersOf(fileAfter)));
    t('a single-valued reference is keyed, a multi-valued one is not',
      addedNames({ parent: { type: 'lookup' }, many: { type: 'lookup', multiple: true } }).join('|') === 'created_at,id|parent');
    t('`multiple` is read off the source and reaches the driver',
      oneObject(`{ name: 'o', fields: { p: Field.lookup('x', { multiple: true }) } }`).objects[0].keys.every((k) => k.columns[0].column !== 'p')
      && oneObject(`{ name: 'o', fields: { p: Field.lookup('x', {}) } }`).objects[0].keys.some((k) => k.columns[0].column === 'p'));
    const fieldUnique = oneObject(`{ name: 'o', fields: { slug: Field.text({ unique: true }) } }`);
    t('an unbounded column under a field-level `unique` is named, not failed: the driver carries it on a hash column',
      offendersOf(fieldUnique).length === 0 && fieldUnique.objects[0].hashedTextColumns.map((c) => c.column).join() === 'o.slug',
      JSON.stringify(fieldUnique.refusals));
    t('a declared `id` with no length is the driver\'s own varchar(255), and not a finding',
      offendersOf(oneObject(`{ name: 'o', fields: { id: Field.text({}) }, indexes: [{ fields: ['id'] }] }`)).length === 0);
    t('an index the driver would add twice over a declared one is not counted as added',
      addedNames({ owner_id: { type: 'text' } }, [{ fields: ['owner_id'] }]).join('|') === 'created_at,id');
    t('both deployments are asked: an organization column adds a leading key part to a scoped unique',
      addedNames({ slug: { type: 'text', unique: true } }).join('|') === 'created_at,id|unique organization_id,slug|unique slug',
      addedNames({ slug: { type: 'text', unique: true } }).join('|'));
    const opaqueOwner = oneObject(`{ name: 'o', fields: { owner_id: SHARED_OWNER } }`);
    t('an `owner_id` this scan cannot classify REFUSES, though no declared index names it',
      opaqueOwner.refusals.length === 1 && /o\.owner_id.*is keyed by an index/.test(opaqueOwner.refusals[0].message),
      JSON.stringify(opaqueOwner.refusals));
    const opaqueUnique = oneObject(`{ name: 'o', fields: { c: Field.text({ maxLength: 5 }) }, indexes: [{ fields: ['c'], unique: IS_UNIQUE }] }`);
    t('an `unique` that is not a literal REFUSES: it decides whether the length is judged',
      opaqueUnique.refusals.length === 1 && /indexes\[\]\.unique/.test(opaqueUnique.refusals[0].message), JSON.stringify(opaqueUnique.refusals));

    // ── the length of a key ───────────────────────────────────────────────
    battery('the length of a key');
    const plainOverlong = (r) => overlongKeys(r.objects ?? []).filter((k) => !k.unique);
    // `sys_audit_amendment` as it was before #43132: every column bounded, the sum over the limit.
    const amendment = (index) => oneObject(`{ name: 'sys_audit_amendment', fields: {
      sealed_object: Field.text({ maxLength: 255 }), chain_key: Field.text({ maxLength: 259 }),
      kind: Field.select(['redaction', 'expiry'], { label: 'Kind' }),
    }, indexes: [{ fields: [${index}] }] }`);
    const amendmentBefore = plainOverlong(amendment("'sealed_object', 'chain_key', 'kind'"));
    t('BEFORE #43132 -- `sys_audit_amendment (sealed_object, chain_key, kind)` is a finding, at 3076 bytes',
      amendmentBefore.length === 1 && amendmentBefore[0].bytes === 3076, JSON.stringify(amendmentBefore));
    t('...with the numbers per column in its line',
      /sealed_object 255 x 4 = 1020 \+ chain_key 259 x 4 = 1036 \+ kind 255 x 4 = 1020/.test(describeKey(amendmentBefore[0])),
      describeKey(amendmentBefore[0]));
    t('...and the first rule does not see it: every column of it declares its length',
      offendersOf(amendment("'sealed_object', 'chain_key', 'kind'")).length === 0);
    t('AFTER #43132 -- `(sealed_object, chain_key)` passes', plainOverlong(amendment("'sealed_object', 'chain_key'")).length === 0);
    const pair = (a, b, extra = '') => oneObject(`{ name: 'o', fields: { a: Field.text({ maxLength: ${a} }), b: Field.text({ maxLength: ${b} }), n: Field.number({}), d: Field.datetime({}) }, indexes: [{ fields: ['a', 'b'${extra}] }] }`);
    t('3072 bytes exactly fits, as MySQL has it', plainOverlong(pair(500, 268)).length === 0);
    t('one character more does not', plainOverlong(pair(500, 269)).length === 1);
    t('a column that holds no text takes its bytes too: 3072 of text and a datetime is 3079',
      plainOverlong(pair(500, 268, ", 'd'"))[0]?.bytes === 3079);
    t('...and 3060 of text and a datetime fits (3067)', plainOverlong(pair(500, 265, ", 'd'")).length === 0);
    t('...but not with a number beside it (3097)', plainOverlong(pair(500, 265, ", 'd', 'n'"))[0]?.bytes === 3097);
    const wide = oneObject(`{ name: 'o', fields: { c: Field.text({ maxLength: 1024 }) }, indexes: [{ fields: ['c'] }] }`);
    t('one column over the limit by itself is a finding on a plain index', plainOverlong(wide).length === 1);
    const wideUnique = oneObject(`{ name: 'o', fields: { c: Field.text({ maxLength: 1024 }) }, indexes: [{ fields: ['c'], unique: 'global' }] }`);
    t('...and on a UNIQUE one it is counted, not failed: the driver carries it on a hash column',
      plainOverlong(wideUnique).length === 0 && overlongKeys(wideUnique.objects).length === 1);
    t('`unique: false` is a plain index', plainOverlong(
      oneObject(`{ name: 'o', fields: { c: Field.text({ maxLength: 1024 }) }, indexes: [{ fields: ['c'], unique: false }] }`)).length === 1);
    t('a key with an unbounded column is left to the first rule, and named once',
      overlongKeys(oneObject(`{ name: 'o', fields: { a: Field.text({ maxLength: 768 }), b: Field.text({}) }, indexes: [{ fields: ['a', 'b'] }] }`).objects).length === 0);

    // ── the detector FIRES ────────────────────────────────────────────────
    battery('the detector FIRES');
    for (const type of EXPECTED_TEXT_FAMILY) {
      const r = oneObject(`{ name: 'o', fields: { c: { type: '${type}' } }, indexes: [{ fields: ['c'] }] }`);
      const found = offendersOf(r);
      t(`an unbounded keyed \`${type}\` column is a finding`,
        r.refusals.length === 0 && found.length === 1 && found[0].column === 'o.c', JSON.stringify({ found, refusals: r.refusals }));
    }

    const viaBuilder = oneObject(`{ name: 'o', fields: { c: Field.text({ label: 'C' }) }, indexes: [{ fields: ['c'] }] }`);
    t('the builder spelling is read too -- `Field.text(...)` with no maxLength is a finding',
      offendersOf(viaBuilder).length === 1, JSON.stringify(viaBuilder.refusals));

    const unique = oneObject(`{ name: 'o', fields: { c: Field.text({}) }, indexes: [{ fields: ['c'], unique: true }] }`);
    t('a UNIQUE index keys just as an ordinary one does', offendersOf(unique).length === 1);

    const scoped = oneObject(`{ name: 'o', fields: { c: Field.text({}) }, indexes: [{ fields: ['c'], unique: 'organization' }] }`);
    t("an ADR-0120 scoped unique index keys too (`unique: 'organization'`)", offendersOf(scoped).length === 1);

    const composite = oneObject(`{ name: 'o', fields: { a: Field.text({ maxLength: 10 }), b: Field.text({}) }, indexes: [{ fields: ['a', 'b'] }] }`);
    const compositeFound = offendersOf(composite);
    t('every column of a COMPOSITE index is keyed -- the unbounded one is named, the bounded one is not',
      compositeFound.length === 1 && compositeFound[0].column === 'o.b', JSON.stringify(compositeFound));

    const secondIndex = oneObject(`{ name: 'o', fields: { c: Field.text({}) }, indexes: [{ fields: ['other'] }, { fields: ['c'] }], }`);
    t('a column keyed by the SECOND index is found (the reader does not stop at the first)',
      secondIndex.refusals.length === 1 && /does not declare/.test(secondIndex.refusals[0].message), JSON.stringify(secondIndex.refusals));

    const zero = oneObject(`{ name: 'o', fields: { c: Field.text({ maxLength: 0 }) }, indexes: [{ fields: ['c'] }] }`);
    t('`maxLength: 0` is a DECLARATION but not a bound -- the driver returns null for it',
      offendersOf(zero).length === 1);

    const codeSecondArg = oneObject(`{ name: 'o', fields: { c: Field.code('sql') }, indexes: [{ fields: ['c'] }] }`);
    t('`Field.code(language)` -- config is the SECOND argument, and its absence is a finding',
      offendersOf(codeSecondArg).length === 1, JSON.stringify(codeSecondArg.refusals));

    // ── the detector STAYS SILENT ─────────────────────────────────────────
    battery('the detector STAYS SILENT');
    const bounded = oneObject(`{ name: 'o', fields: { c: Field.text({ maxLength: 255 }) }, indexes: [{ fields: ['c'] }] }`);
    t('a bounded keyed text column is NOT a finding', offendersOf(bounded).length === 0);

    const boundedRaw = oneObject(`{ name: 'o', fields: { c: { type: 'text', maxLength: 2_000 } }, indexes: [{ fields: ['c'] }] }`);
    t('a numeric separator in the bound is still an integer bound', offendersOf(boundedRaw).length === 0);

    const unkeyed = oneObject(`{ name: 'o', fields: { c: Field.text({}) }, indexes: [{ fields: ['other'] }] , }`);
    t('an UNBOUNDED but UNKEYED text column is not a finding -- the control that must stay green',
      offendersOf(unkeyed).length === 0);

    const noIndexes = oneObject(`{ name: 'o', fields: { c: Field.text({}) } }`);
    t('an object with no `indexes:` at all keys nothing', offendersOf(noIndexes).length === 0 && noIndexes.refusals.length === 0);

    const nonText = oneObject(`{ name: 'o', fields: { c: Field.select(['a', 'b'], { label: 'C' }), d: Field.datetime({}), e: Field.lookup('sys_user', {}) }, indexes: [{ fields: ['c', 'd', 'e'] }] }`);
    t('keyed NON-text columns (select, datetime, lookup) are not findings',
      offendersOf(nonText).length === 0 && nonText.refusals.length === 0, JSON.stringify(nonText.refusals));

    const builtin = oneObject(`{ name: 'o', fields: { c: Field.text({ maxLength: 5 }) }, indexes: [{ fields: ['id', 'created_at'] }] }`);
    t('an index over the driver built-ins does not refuse', builtin.refusals.length === 0 && offendersOf(builtin).length === 0);

    const commented = oneObject(`{ name: 'o', fields: { /* c: Field.text({}) is commented out */ d: Field.text({ maxLength: 5 }) }, indexes: [{ fields: ['d'] }] }`);
    t('a commented-out field is prose, not a column -- the mask is load-bearing',
      commented.refusals.length === 0 && offendersOf(commented).length === 0, JSON.stringify(commented.refusals));

    const braceInString = oneObject(`{ name: 'o', fields: { c: Field.text({ maxLength: 5, description: 'a } brace and a /* opener in a string' }) }, indexes: [{ fields: ['c'] }] }`);
    t('a brace or comment opener inside a STRING does not move the parse',
      braceInString.refusals.length === 0 && offendersOf(braceInString).length === 0, JSON.stringify(braceInString.refusals));

    // ── refusals: the shapes it will not guess at ─────────────────────────
    battery('refusals: the shapes it will not guess at');
    const unknownBuilder = oneObject(`{ name: 'o', fields: { c: Field.mystery({}) }, indexes: [{ fields: ['c'] }] }`);
    t('an UNKNOWN `Field.<builder>` on a keyed column REFUSES rather than passing',
      unknownBuilder.refusals.length === 1 && /does not know/.test(unknownBuilder.refusals[0].message),
      JSON.stringify(unknownBuilder.refusals));

    const unknownBuilderUnkeyed = oneObject(`{ name: 'o', fields: { c: Field.mystery({}), d: Field.text({ maxLength: 5 }) }, indexes: [{ fields: ['d'] }] }`);
    t('...but the same unknown builder on an UNKEYED column costs nothing, and is counted',
      unknownBuilderUnkeyed.refusals.length === 0
      && unknownBuilderUnkeyed.objects[0].unclassifiedUnkeyed.length === 1,
      JSON.stringify(unknownBuilderUnkeyed.refusals));

    const opaqueBound = oneObject(`{ name: 'o', fields: { c: Field.text({ maxLength: MAX_ID }) }, indexes: [{ fields: ['c'] }] }`);
    t('a `maxLength` that is not a literal REFUSES -- it is not read as bounded, and not as unbounded',
      opaqueBound.refusals.length === 1 && /not a literal/.test(opaqueBound.refusals[0].message),
      JSON.stringify(opaqueBound.refusals));

    const opaqueType = oneObject(`{ name: 'o', fields: { c: { type: TEXT_TYPE } }, indexes: [{ fields: ['c'] }] }`);
    t('a `type` that is not a string literal REFUSES on a keyed column',
      opaqueType.refusals.length === 1 && /not a string literal/.test(opaqueType.refusals[0].message));

    const sharedField = oneObject(`{ name: 'o', fields: { c: SHARED_TEXT_FIELD }, indexes: [{ fields: ['c'] }] }`);
    t('a field declared by reference REFUSES on a keyed column', sharedField.refusals.length === 1);

    const spreadFields = oneObject(`{ name: 'o', fields: { ...COMMON, c: Field.text({ maxLength: 5 }) }, indexes: [{ fields: ['c'] }] }`);
    t('a SPREAD inside `fields:` always refuses -- it hides columns from the walk entirely',
      spreadFields.refusals.length === 1 && /cannot attribute/.test(spreadFields.refusals[0].message),
      JSON.stringify(spreadFields.refusals));

    const spreadIndexes = oneObject(`{ name: 'o', fields: { c: Field.text({ maxLength: 5 }) }, indexes: [...COMMON_INDEXES] }`);
    t('a SPREAD inside `indexes:` refuses -- an unread index keys nothing, and nothing is what green looks like',
      spreadIndexes.refusals.length === 1 && /not an object literal/.test(spreadIndexes.refusals[0].message),
      JSON.stringify(spreadIndexes.refusals));

    const computedIndexColumn = oneObject(`{ name: 'o', fields: { c: Field.text({}) }, indexes: [{ fields: [COL] }] }`);
    t('a non-literal column name inside `indexes[].fields` refuses', computedIndexColumn.refusals.length === 1);

    const noName = oneObject(`{ name: NAME, fields: { c: Field.text({}) }, indexes: [{ fields: ['c'] }] }`);
    t('an object with no literal `name:` refuses -- nothing it declares can be attributed',
      noName.refusals.length === 1 && /no \`name:\`/.test(noName.refusals[0].message));

    const emptyObjectFile = run({ 'packages/p/src/a.object.ts': 'export const NOT_AN_OBJECT = 1;\n' });
    t('a `.object.ts` file with NO recognised declaration refuses -- a silently empty parse is the defect',
      emptyObjectFile.refusals.length === 1 && /no object declaration recognised/.test(emptyObjectFile.refusals[0].message));

    const undeclaredKeyedColumn = oneObject(`{ name: 'o', fields: { c: Field.text({ maxLength: 5 }) }, indexes: [{ fields: ['ghost'] }] }`);
    t('an index keying a column the object does not declare refuses',
      undeclaredKeyedColumn.refusals.length === 1 && /does not declare/.test(undeclaredKeyedColumn.refusals[0].message));

    // ── the authoring shape: the factory is the one authorised declaration ─
    //
    // ⚠️ The regression this battery exists for is case "MIXED" below. The
    // whole-file case was already refused before the rule landed (by the
    // zero-declarations backstop), so a self-test built only out of whole-file
    // fixtures would pass identically with the detector deleted.
    battery('the authoring shape: the factory is the one authorised declaration');
    const shapesOf = (r) => r.shapeViolations ?? [];
    const literalFile = (body) => `import * as Data from '@objectstack/spec/data';\n\n${body}\n`;

    const emittedShape = run({
      'packages/p/src/a.object.ts': literalFile(
        "const myAppItem: Data.ServiceObject = {\n  name: 'my_app_item',\n  fields: { c: { type: 'text' } },\n};\n\nexport default myAppItem;",
      ),
    });
    t('the `os init` emitted shape — `const x: Data.ServiceObject = { ... }` — is a finding',
      shapesOf(emittedShape).length === 1, JSON.stringify(shapesOf(emittedShape)));
    t('...and the finding NAMES `ObjectSchema.create`, which is what the ruling requires',
      shapesOf(emittedShape).length === 1 && shapesOf(emittedShape)[0].message.includes('ObjectSchema.create'),
      JSON.stringify(shapesOf(emittedShape).map((v) => v.message)));
    t('...and it is the ONLY finding — the zero-declarations backstop steps aside rather than '
      + 'adding a second one that invites the scan to be widened',
      shapesOf(emittedShape).length === 1 && emittedShape.refusals.length === 0,
      JSON.stringify(emittedShape.refusals));

    const bareAnnotation = run({
      'packages/p/src/a.object.ts': "const o: ServiceObject = {\n  name: 'o',\n};\n",
    });
    t('a BARE `ServiceObject` annotation (no namespace) is a finding too',
      shapesOf(bareAnnotation).length === 1, JSON.stringify(shapesOf(bareAnnotation)));

    const satisfiesShape = run({
      'packages/p/src/a.object.ts': "const o = {\n  name: 'o',\n} satisfies Data.ServiceObject;\n",
    });
    t('a `satisfies Data.ServiceObject` assertion is a finding', shapesOf(satisfiesShape).length === 1,
      JSON.stringify(shapesOf(satisfiesShape)));

    const defaultLiteral = run({
      'packages/p/src/a.object.ts': "export default {\n  label: 'O',\n};\n",
    });
    t("a bare object literal as the file's DEFAULT EXPORT is a finding",
      shapesOf(defaultLiteral).length === 1, JSON.stringify(shapesOf(defaultLiteral)));

    const structural = run({
      'packages/p/src/a.object.ts': "export const o = {\n  name: 'o',\n  fields: { c: { type: 'text' } },\n};\n",
    });
    t('an UNANNOTATED top-level literal declaring `name:` and `fields:` is a finding — the '
      + 'structural signal, which does not depend on knowing the type spelling',
      shapesOf(structural).length === 1, JSON.stringify(shapesOf(structural)));

    // ── MIXED: the hole the rule was written to close ─────────────────────
    const mixed = run({
      'packages/p/src/a.object.ts':
        "import { ObjectSchema, Field } from '@objectstack/spec/data';\n"
        + "import type * as Data from '@objectstack/spec/data';\n\n"
        + "export const shown = ObjectSchema.create({ name: 'shown', fields: { t: Field.text({ maxLength: 5 }) }, indexes: [{ fields: ['t'] }] });\n\n"
        + "const hidden: Data.ServiceObject = {\n  name: 'hidden',\n  fields: { slug: { type: 'text' } },\n  indexes: [{ fields: ['slug'], unique: true }],\n};\n\nexport default hidden;\n",
    });
    t('MIXED — a literal declaration sitting BESIDE a factory one is named. Before this rule the '
      + 'file parsed as 1 object, the backstop never fired, and `hidden.slug` — an unbounded text '
      + 'column keyed by a UNIQUE index — was reported clean',
      shapesOf(mixed).length === 1 && /hidden/.test(shapesOf(mixed)[0].message),
      JSON.stringify(shapesOf(mixed)));
    t('MIXED — the factory declaration in that same file is STILL parsed, so the rule costs no '
      + 'coverage and no count',
      mixed.objects.length === 1 && mixed.objects[0].name === 'shown' && mixed.refusals.length === 0,
      JSON.stringify({ objects: mixed.objects.map((o) => o.name), refusals: mixed.refusals }));

    // ── and the shapes that must stay silent ──────────────────────────────
    const factoryOnly = oneObject(`{ name: 'o', fields: { c: Field.text({ maxLength: 5 }) }, indexes: [{ fields: ['c'] }] }`);
    t('an ordinary factory file has ZERO authoring-shape findings — the control that must stay green',
      shapesOf(factoryOnly).length === 0, JSON.stringify(shapesOf(factoryOnly)));
    t('...and the factory\'s OWN nested literals (`fields:`, `indexes[]`) are never accused',
      shapesOf(factoryOnly).length === 0 && factoryOnly.objects.length === 1);

    const defaultFactory = run({
      'packages/p/src/a.object.ts':
        "import { ObjectSchema } from '@objectstack/spec/data';\n\nexport default ObjectSchema.create({ name: 'o', fields: {}, indexes: [] });\n",
    });
    t('`export default ObjectSchema.create({...})` is the GOOD shape, not a finding',
      shapesOf(defaultFactory).length === 0 && defaultFactory.objects.length === 1,
      JSON.stringify(shapesOf(defaultFactory)));

    const helperLiteral = run({
      'packages/p/src/a.object.ts':
        "import { ObjectSchema } from '@objectstack/spec/data';\n\n"
        + "const COMMON = { label: 'Shared', description: 'x' };\n\n"
        + "export const o = ObjectSchema.create({ name: 'o', fields: {}, indexes: [] });\n",
    });
    t('a top-level HELPER literal carrying neither annotation nor `name:`+`fields:` is not accused',
      shapesOf(helperLiteral).length === 0, JSON.stringify(shapesOf(helperLiteral)));

    const insideFunction = run({
      'packages/p/src/a.object.ts':
        "import { ObjectSchema } from '@objectstack/spec/data';\n\n"
        + 'function build(n) {\n'
        + "  const base = { name: 'b', fields: { c: { type: 'text' } } };\n"
        + '  return ObjectSchema.create(base);\n'
        + '}\n\n'
        + "export const o = ObjectSchema.create({ name: 'o', fields: {}, indexes: [] });\n",
    });
    t('an INDENTED literal built inside a function and handed to the factory is not accused — the '
      + 'structural signal is held to column 0 on purpose',
      shapesOf(insideFunction).length === 0, JSON.stringify(shapesOf(insideFunction)));

    const maskedMentions = run({
      'packages/p/src/a.object.ts':
        "import { ObjectSchema } from '@objectstack/spec/data';\n\n"
        + '// const legacy: Data.ServiceObject = { name: 1 };\n'
        + "export const o = ObjectSchema.create({ name: 'o', fields: {}, indexes: [], description: 'satisfies ServiceObject, and Data.ServiceObject too' });\n",
    });
    t('`ServiceObject` inside a COMMENT or a STRING does not fire — the mask is load-bearing here too',
      shapesOf(maskedMentions).length === 0 && maskedMentions.objects.length === 1,
      JSON.stringify(shapesOf(maskedMentions)));

    // ── the allowlist mechanism, driven on synthetic objects ──────────────
    // ALLOWLIST is empty against the real tree, so the excusing branch is never
    // taken there and would rot unexecuted. Both outcomes are driven here.
    battery('the allowlist mechanism, driven on synthetic objects');
    const syntheticObjects = [{
      name: 'o',
      file: 'packages/p/src/a.object.ts',
      fields: [],
      indexes: [],
      keys: [],
      keyedTextColumns: [{ column: 'o.blob', type: 'text', bound: { kind: 'absent' }, line: 3 }],
      unclassifiedUnkeyed: [],
    }];
    const goodRow = { pkg: 'packages/p', column: 'o.blob', kind: 'unboundable', why: 'because' };
    const pendingRow = { pkg: 'packages/p', column: 'o.blob', kind: 'pending', issue: '#1', why: 'because' };
    t('the allowlist ACCUSES when the column is not named',
      unboundedKeyedColumns(syntheticObjects, []).length === 1);
    t('the allowlist EXCUSES when the column is named (`unboundable`)',
      unboundedKeyedColumns(syntheticObjects, [goodRow]).length === 0);
    t('the allowlist EXCUSES a `pending` row too -- named debt, not an exemption',
      unboundedKeyedColumns(syntheticObjects, [pendingRow]).length === 0);
    t('a well-formed row is not stale', staleAllowlistRows(syntheticObjects, [goodRow]).length === 0
      && staleAllowlistRows(syntheticObjects, [pendingRow]).length === 0);
    t('a row for a column that is not keyed text any more is STALE',
      staleAllowlistRows(syntheticObjects, [{ ...goodRow, column: 'o.gone' }]).length === 1);
    t('a row for a column that has SINCE been bounded is STALE',
      staleAllowlistRows(
        [{ ...syntheticObjects[0], keyedTextColumns: [{ column: 'o.blob', type: 'text', bound: { kind: 'integer', value: 5 }, line: 3 }] }],
        [goodRow],
      ).length === 1);
    t('a row naming the WRONG package is STALE -- the allowlist is per package',
      staleAllowlistRows(syntheticObjects, [{ ...goodRow, pkg: 'packages/elsewhere' }]).length === 1);
    t('a row with an unspelled disposition is STALE',
      staleAllowlistRows(syntheticObjects, [{ ...goodRow, kind: 'whatever' }]).length === 1);
    t('a `pending` row citing no issue is STALE -- debt with no name on it is an exemption',
      staleAllowlistRows(syntheticObjects, [{ ...pendingRow, issue: undefined }]).length === 1);
    t('a row with no stated reason is STALE',
      staleAllowlistRows(syntheticObjects, [{ ...goodRow, why: '  ' }]).length === 1);

    // ── the vacuity floors ────────────────────────────────────────────────
    battery('the vacuity floors');
    const empty = run({});
    t('an EMPTY tree trips a floor rather than reporting clean',
      floorProblem(empty.counts) !== null, JSON.stringify(empty.counts));
    t('a tree with objects but NO indexes read trips the index floor',
      floorProblem({ files: 999, objects: 999, indexEntries: 0, addedIndexes: 999, textFields: 999, keyedTextColumns: 999 }) !== null);
    t('a driver that answers with no index of its own trips its floor',
      /the driver adds/.test(floorProblem({ files: 999, objects: 999, indexEntries: 999, addedIndexes: 0, textFields: 999, keyedTextColumns: 999 }) ?? ''));
    t('a tree whose keyed-text INTERSECTION collapses trips its own floor',
      floorProblem({ files: 999, objects: 999, indexEntries: 999, addedIndexes: 999, textFields: 999, keyedTextColumns: 0 }) !== null);
    t('the floors pass at the values in the record', floorProblem(MEASURED) === null);
    t('every floor sits at or below the value it was measured from -- a floor ABOVE its own '
      + 'measurement reds every real run, the opposite failure and just as invisible in review',
      FLOORS.every(([key, min]) => min <= MEASURED[key]),
      JSON.stringify(FLOORS.map(([key, min]) => `${key}: ${min} vs ${MEASURED[key]}`)));

    // ── provenance: the record must stay reproducible, and visibly so ──────
    //
    // ⛔ None of these can red on a tree that legitimately moved -- that is the
    // point, and an equality here is the thing the header rules out. They red
    // when the RECORD stops being a self-contained, reproducible claim: a ref
    // that is not a ref, a quotation that restated the ref instead of reading
    // it, or a pass line that stopped showing the reader both censuses.
    battery('provenance: the record must stay reproducible, and visibly so');
    t('PROVENANCE — the record carries the ref it was measured on, inside the frozen record',
      typeof MEASURED.ref === 'string' && /^[0-9a-f]{7,40}$/.test(MEASURED.ref) && Object.isFrozen(MEASURED),
      JSON.stringify(MEASURED.ref));
    t('PROVENANCE — the refusal names the ref and the measurement',
      (floorProblem({ ...MEASURED, files: 0 }) ?? '').includes(MEASURED.ref),
      JSON.stringify(floorProblem({ ...MEASURED, files: 0 })));
    // ⚠️ The case above is NOT sufficient, and an ablation proved it: replacing
    // `${MEASURED.ref}` in the refusal with the same sha typed out by hand
    // leaves the OUTPUT identical, so an assertion over the output stays green
    // while the ref and the count have become editable apart -- which is the
    // whole defect this file was repaired for. The only thing separating
    // "interpolated from the record" from "restated and currently agreeing" is
    // that the literal occurs exactly ONCE in the CODE: inside the record.
    //
    // Comments are masked first, with this tree's own masker, because PROSE
    // naming the ref is fine and sometimes necessary -- the header explains how
    // to reproduce the census, and a sibling docblock may date a different
    // claim to the same commit. What may never happen twice is a ref the
    // MACHINE reads, because that is the pair that can drift apart.
    const ownSource = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    const ownCode = blank(ownSource, scanSource(ownSource).comment);
    t('PROVENANCE — the ref literal appears exactly ONCE in the CODE: inside the record. '
      + 'Every other site interpolates it, so a count and its tree cannot be edited apart',
      ownCode.split(MEASURED.ref).length - 1 === 1,
      `${ownCode.split(MEASURED.ref).length - 1} code occurrence(s) of the ref literal`);
    // A census just below the record, derived from it, so a re-measure moves it too.
    const drifted = {
      files: MEASURED.files - 1, objects: MEASURED.objects - 1, indexEntries: MEASURED.indexEntries - 4, addedIndexes: MEASURED.addedIndexes - 2,
      textFields: MEASURED.textFields - 5, keyedTextColumns: MEASURED.keyedTextColumns - 3,
    };
    const provDrifted = provenanceLine(drifted);
    t('PROVENANCE — a passing run shows the census it read AND the census the floors came from',
      provDrifted.includes(FLOORS.map(([key]) => drifted[key]).join('/'))
      && provDrifted.includes(FLOORS.map(([key]) => MEASURED[key]).join('/'))
      && provDrifted.includes(FLOORS.map(([, min]) => min).join('/'))
      && provDrifted.includes(MEASURED.ref), provDrifted);
    t('PROVENANCE — drift is reported in BOTH directions, and equality says so',
      provDrifted.includes('-1/-1/-4/-2/-5/-3')
      && provenanceLine(MEASURED).includes('=/=/=/=/=')
      && provenanceLine({ ...MEASURED, files: MEASURED.files + 28 }).includes('+28/'),
      provDrifted);
    t('PROVENANCE — the delta is marked as information, never as a verdict',
      /not a verdict/i.test(provDrifted) && !/✗|REFUS/.test(provDrifted), provDrifted);
    t('PROVENANCE — the PASS path actually prints it (a line nothing calls is the defect above)',
      readFileSync(fileURLToPath(import.meta.url), 'utf8').includes(`console.log(${'provenanceLine'}(result.counts))`),
      'the pass path in main() no longer calls provenanceLine — the record would stop being reconciled in the log');

    // ── the watch-hint declaration vs the repo-wide walk ─────────────────
    battery('the watch-hint declaration vs the repo-wide walk');
    const outsideHints = run({ 'tools/stray.object.ts': objectFile(`{ name: 'o', fields: { c: Field.text({ maxLength: 5 }) }, indexes: [{ fields: ['c'] }] }`) });
    t('an object file OUTSIDE every watch hint is still SWEPT -- the walk is repo-wide',
      outsideHints.relFiles.includes('tools/stray.object.ts') && outsideHints.objects.length === 1,
      JSON.stringify(outsideHints.relFiles));
    t('...and is REPORTED as unhinted, so the declaration cannot silently under-name the population',
      outsideHints.unhinted.length === 1 && outsideHints.unhinted[0] === 'tools/stray.object.ts');
    const insideHints = run({ 'packages/p/src/a.object.ts': objectFile(`{ name: 'o', fields: {}, indexes: [] }`) });
    t('an object file inside a declared hint is not reported as unhinted', insideHints.unhinted.length === 0);
    t('every declared watch hint is a reachable glob, never a separator-less bare word',
      ROOT_DIR_WATCH_HINTS.every((h) => h.includes('/')));

    // ── package attribution, which the per-package allowlist rests on ─────
    battery('package attribution, which the per-package allowlist rests on');
    t('packageOf attributes a plugin path to the plugin',
      packageOf('packages/plugins/plugin-audit/src/objects/x.object.ts') === 'packages/plugins/plugin-audit');
    t('packageOf attributes a service path to the service',
      packageOf('packages/services/service-messaging/src/objects/x.object.ts') === 'packages/services/service-messaging');
    t('packageOf attributes a plain package path to the package',
      packageOf('packages/platform-objects/src/identity/x.object.ts') === 'packages/platform-objects');
    t('packageOf attributes an example path to the example',
      packageOf('examples/app-crm/src/objects/x.object.ts') === 'examples/app-crm');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  // ── The floor: every declared battery RAN, and ran its cases (#13489) ───
  //
  // Evaluated after every battery has had its chance and BEFORE the verdict, so
  // the success line below can only be printed by a run in which the set of
  // batteries that registered assertions EQUALS the set declared. A set
  // difference names WHICH battery stopped; a count says only that something did.
  const floorFailure = (message) => {
    failures += 1;
      console.error(`  FAIL  ${message}`);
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
  for (const [name, count] of batterySeen) {
    if (declaredBatteries.includes(name)) continue;
    floorBreached = true;
    floorFailure(
      `self-test battery "${name}" registered ${count} case(s) but is not declared in ` +
        'SELF_TEST_BATTERIES — an assertion attributed to no declared battery is one nothing floors.',
    );
  }
  for (const name of declaredBatteries) {
    const count = batterySeen.get(name) ?? 0;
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

  console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'}  check-keyed-text-bounds --self-test (${failures} failure(s))`);
  selfTestReachedVerdict = true;
  return failures === 0 ? 0 : 1;
}

if (isEntrypoint(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
      const selfTestCode = selfTest();
      if (!selfTestReachedVerdict) {
          console.error(
              '\n✗ check-keyed-text-bounds self-test: selfTest() returned without reaching its verdict,\n'
                  + 'so no success line was printed. Exiting 0 here would report a self-test\n'
                  + 'that never finished as a self-test that passed.\n',
          );
          process.exit(1);
      }
      process.exit(selfTestCode);
  }
  process.exit(argv.includes('--list') ? list() : main());
}
