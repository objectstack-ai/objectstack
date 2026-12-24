// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Build-time lint that closes the spec-liveness loop on the AUTHOR side.
 *
 * The liveness ledgers (`@objectstack/spec/liveness/<type>.json`) classify every
 * authorable metadata property as live / experimental / planned / dead /
 * live-elsewhere with evidence. The CI gate enforces that classification is
 * *complete*, but the ledger's knowledge never reached the person (very often an
 * AI) writing the metadata. This lint surfaces it: when an authored object/field
 * sets a property the ledger marks `dead`-and-misleading, `experimental`,
 * `planned`, or `live-elsewhere`, it emits an advisory WARNING with a
 * verdict-specific message and hint — `dead` says remove it,
 * `experimental`/`planned` say keep it (declared, just not enforced / not read
 * yet), `live-elsewhere` says keep it because a SIBLING REPO's gate enforces it
 * — under a verdict-specific rule id (`describe()` below is the one place that
 * mapping lives; #11384). It NEVER fails the build.
 *
 * Which rows warn is decided by the row's VERDICT, not by a per-row opt-in:
 * `dead`, `live-elsewhere` and `experimental` warn on their own, because the
 * verdict itself is the author-facing warning (#16094, decision batch #60,
 * option A). `planned` and `live` warn only when the row opts in via
 * `"authorWarn": true`. The hint is the row's `"authorHint"`; failing that, the
 * verdict's default hint (see `describe`). Never the row's ledger `note`, for
 * any row class: that text is written for the ledger's maintainers. Booleans warn
 * only when set truthy (so schema defaults like `enable.searchable` never trip
 * it); object/string/array props warn when present at all.
 */

import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { recordsOf } from './object-graph.js';
import { subjectCollection } from './subject-reads.js';

export interface LivenessLintFinding {
  where: string;
  message: string;
  hint: string;
  rule: string;
}

export const LIVENESS_DEAD_PROPERTY = 'liveness-dead-property';
export const LIVENESS_EXPERIMENTAL_PROPERTY = 'liveness-experimental-property';
export const LIVENESS_PLANNED_PROPERTY = 'liveness-planned-property';
export const LIVENESS_LIVE_ELSEWHERE_PROPERTY = 'liveness-live-elsewhere-property';

/**
 * `#19276`. The one finding this rule emits about ITSELF rather than about an
 * authored property: a per-type ledger could not be READ, so every author
 * warning for that metadata type is switched off and no other finding about
 * that type means anything. It is deliberately not a fifth verdict — the four
 * above grade a property the ledger DID classify; this one says the
 * classification never arrived.
 */
export const LIVENESS_LEDGER_UNREADABLE = 'liveness-ledger-unreadable';

type AnyRec = Record<string, unknown>;

export interface LedgerEntry {
  status?: string;
  authorWarn?: boolean;
  authorHint?: string;
  note?: string;
  children?: Record<string, LedgerEntry>;
}

/** Flattened, warn-only view of a type's ledger: propPath → entry (`a.b`, `a.b.c`, … for nested children). */
type WarnMap = Map<string, LedgerEntry>;

function isRecord(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Every row of a ledger's `props`, at EVERY depth of `children`, as
 * `[dotted path, entry]` — each row's descendants before the row itself, the
 * order the warn map has always been filled in.
 *
 * `#26146`. Both readers of a ledger's rows — {@link loadWarnMap} and the
 * vocabulary census {@link ledgerStatusesIn} — used to hand-roll the same
 * walk, and both stopped one `children` level down: a ledger documented as
 * that deep had since grown rows two and three levels down (the dashboard's
 * `widgets.chartConfig.*`, the app's `navigation.dataSource.read.*`), and none
 * of them reached the warn map or the census. One walk, shared, is what keeps
 * the two from disagreeing again about how deep a ledger goes.
 */
function* ledgerRows(rows: unknown, prefix = ''): Generator<[string, LedgerEntry]> {
  if (!isRecord(rows)) return;
  for (const [key, entry] of Object.entries(rows as Record<string, LedgerEntry>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isRecord(entry)) yield* ledgerRows(entry.children, path);
    yield [path, entry];
  }
}

/**
 * Locate `@objectstack/spec`'s shipped `liveness/` dir (workspace src or
 * published files).
 *
 * Exported as part of the package-internal walk seam (`#19268`, see the block
 * below `walkStack`): a test that drives the rule against a MODIFIED copy of
 * the shipped ledgers has to start from the same directory the rule itself
 * reads, resolved the same way, or it is testing a directory nothing uses.
 */
export function resolveLivenessDir(): string | null {
  try {
    const require = createRequire(import.meta.url);
    const pkgJson = require.resolve('@objectstack/spec/package.json');
    const dir = join(dirname(pkgJson), 'liveness');
    return existsSync(dir) ? dir : null;
  } catch {
    return null;
  }
}

/**
 * Why a type's warn map came back empty, when the reason is NOT the ordinary
 * one ("this type's ledger warns on nothing") — `#19276`.
 *
 * - `missing` — no `<type>.json` under the resolved liveness directory at all.
 * - `unreadable` — the file is there but does not parse as a ledger: broken
 *   JSON, or a document whose top level is not a record carrying a `props`
 *   record.
 */
export type LedgerFault = 'missing' | 'unreadable';

/**
 * One type's warn map, plus the reason it is empty when that reason is a
 * FAILED READ rather than a reading (`#19276`).
 *
 * The distinction is the whole point. An empty map is the most consequential
 * value in this module — it silences every author warning for that metadata
 * type — and it used to be returned identically for "the ledger classifies
 * nothing as warn-worthy" and for "there was no ledger to classify from". So
 * losing or corrupting ONE file under the shipped `liveness/` directory
 * switched a whole type's author-side enforcement off with nothing anywhere
 * saying so, indistinguishable from that type simply having no warnings.
 *
 * The contrast that makes it a defect rather than a design is one frame up:
 * the DIRECTORY-level failure (`resolveLivenessDir()` returning `null`) is
 * loud by construction — the whole rule returns `[]` and every test that
 * depends on it goes red. Loud by directory, silent by file. `fault` is what
 * closes that asymmetry; {@link lintLivenessProperties} reports it once.
 */
interface WarnMapLoad {
  map: WarnMap;
  /** Absent means the map is a READING; present means the ledger never arrived. */
  fault?: LedgerFault;
}

/** Build the warn-only lookup for one type, flattening every level of `children` ({@link ledgerRows}). */
function loadWarnMap(dir: string, type: string): WarnMapLoad {
  const map: WarnMap = new Map();
  const file = join(dir, `${type}.json`);
  if (!existsSync(file)) return { map, fault: 'missing' };
  let ledger: unknown;
  try {
    ledger = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { map, fault: 'unreadable' };
  }
  // A document that PARSES but is not a ledger is the same failed read, and
  // reading `.props` off a parsed `null` would throw — breaking this rule's
  // "never throws" contract through the one input an author cannot influence:
  // our own shipped data. Measured across all 39 shipped ledgers, every one
  // carries a `props` record, so this branch describes a corrupt file and
  // never a legitimately empty one (`{"props": {}}` is a reading, not a fault).
  if (!isRecord(ledger) || !isRecord(ledger.props)) return { map, fault: 'unreadable' };
  for (const [path, entry] of ledgerRows(ledger.props)) {
    if (shouldWarn(entry)) map.set(path, entry);
  }
  return { map };
}

/**
 * The verdicts that warn an author with no per-row opt-in (#16094, decision
 * batch #60, option A): a `dead` or `live-elsewhere` verdict IS the warning,
 * exactly as `experimental` always was. Until that ruling only `experimental`
 * was here, and both other rule ids were unreachable: across the shipped
 * ledgers not one `dead` or `live-elsewhere` row set `authorWarn`.
 *
 * `planned` is deliberately absent: a planned key is one the platform asks
 * authors to write, so it warns only where its row opts in.
 */
const RULED_VERDICTS: ReadonlySet<string> = new Set(['dead', 'live-elsewhere']);
const VERDICTS_THAT_WARN: ReadonlySet<string> = new Set([...RULED_VERDICTS, 'experimental']);

/** An entry warns when its verdict warns on its own, OR when the row explicitly opts in. */
function shouldWarn(entry: LedgerEntry | undefined): boolean {
  if (!entry) return false;
  return (typeof entry.status === 'string' && VERDICTS_THAT_WARN.has(entry.status)) || entry.authorWarn === true;
}

/** A value that signals authoring intent: booleans only when truthy; everything else when present. */
function isAuthored(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'boolean') return value === true;
  return true;
}

/**
 * `#11384`. The ledger ships four verdicts an author-facing finding can carry,
 * and they imply OPPOSITE actions: `dead` means remove the property (nothing
 * will ever read it), `planned` means keep it (a consumer is being built
 * against it, contract-first — it just does not have runtime effect YET),
 * `experimental` means keep it too but with the guarantee's status flagged,
 * and `live-elsewhere` (#13483) means keep it because it is genuinely
 * ENFORCED — just not here. Collapsing `planned` into the `dead` branch — the
 * bug this function fixes — told an author to delete metadata the platform had
 * asked them to write, while the row's own `authorHint`/`note` (when present)
 * said the opposite one sentence later on the SAME finding.
 *
 * `#14057` is the same defect class arriving through a different door, and the
 * reason the boundary below is a THROW rather than a fallthrough. #13483 added
 * the fifth status to the ledger vocabulary — `live-elsewhere`: dead HERE by
 * measurement, genuinely enforced in a sibling repo (a key with zero local
 * dispatch whose only enforcer is a gate in another repository, a marketplace
 * publish gate for instance, named by the ledger row's `evidence`) — without
 * teaching this function about it. No shipped row holds the verdict today;
 * the ledger README keeps the historical worked example. Falling into `dead`
 * would have said "Remove it" about a key whose enforcement is real and
 * remote, i.e. exactly the most wrong sentence available: deleting it tears
 * out a live gate's input. Such a row is not deletable, so `live-elsewhere`
 * gets its own branch and its own rule id, and its default hint points the
 * author at the ledger row's `evidence` — the enforcer's address — rather
 * than at a delete key.
 *
 * Each verdict below also carries its own DEFAULT hint (used when the ledger
 * entry has no `authorHint`; the row's `note` is never shown to an author, since
 * it is written for the ledger's maintainers): the `dead`
 * default says "Remove it"; `planned`'s and `live-elsewhere`'s must not,
 * because removing a planned or elsewhere-enforced property is exactly the
 * wrong author action.
 *
 * Unknown status: `LedgerEntry.status` is a plain `string` (see the interface
 * above) because the ledger's status vocabulary is DOCUMENTED, not
 * schema-enforced — `packages/spec/scripts/liveness/check-liveness.mts`'s own
 * header states "Statuses: live | experimental | planned | dead |
 * live-elsewhere" in a comment, and nothing in that gate (or anywhere else)
 * rejects a ledger JSON file that spells one wrong or ships a status this
 * function has never heard of; the gate only requires that a status be
 * PRESENT, not that it be one of the five. A comment is also all it is: there
 * is no importable enum to switch on, which is why the coverage pin in this
 * module's test derives the vocabulary from the SHIPPED LEDGER ROWS
 * ({@link shippedLedgerStatuses}) instead of from that prose.
 *
 * An entry only reaches `describe()` once `shouldWarn()` has already said yes
 * (a `dead` / `live-elsewhere` / `experimental` verdict, or `authorWarn: true`),
 * so `live` can in principle arrive here too (an entry marked `authorWarn: true`
 * on a `live` row would be a ledger authoring mistake, not a user error). Before this fix
 * every one of those unrecognised cases fell silently into the `dead` branch —
 * exactly the defect class #11384 reports, just with a different trigger — so
 * the boundary below is LOUD on purpose: a status this function does not
 * recognise is a bug in the shipped ledger, not something to guess about.
 * This is deliberately narrower than the file's general "never throws"
 * promise (see the `checkItem`/bundle-walk comments below): that promise
 * covers malformed STACK input from an untrusted author, while a ledger
 * status is OUR OWN shipped, framework-controlled data — failing loudly here
 * cannot be triggered by anything an app author writes.
 */
function describe(entry: LedgerEntry): { kind: string; rule: string; defaultHint: string } {
  if (entry.status === 'experimental') {
    return {
      kind: 'is experimental — declared but NOT enforced at runtime',
      rule: LIVENESS_EXPERIMENTAL_PROPERTY,
      // [#22161] The CLI prints `hint` as the `fix:` line, so it says what to
      // do; the fact it used to state alone is the reason.
      defaultHint:
        'Do not rely on it as a guarantee: it is declared in the spec as an experimental guarantee and ' +
        'not yet enforced at runtime.',
    };
  }
  if (entry.status === 'planned') {
    return {
      kind: 'is planned — declared, and a consumer is being built against it (not read YET)',
      rule: LIVENESS_PLANNED_PROPERTY,
      defaultHint: 'Keep it — a consumer is being built against this property; it has no runtime effect yet.',
    };
  }
  if (entry.status === 'dead') {
    return {
      kind: 'has no runtime effect (liveness: dead)',
      rule: LIVENESS_DEAD_PROPERTY,
      defaultHint: 'Remove it — it is declared in the spec but not consumed at runtime.',
    };
  }
  // Deliberately adjacent to `dead`, because the two are one measurement apart
  // and opposite in what they ask of the author: both are inert HERE, but a
  // `live-elsewhere` key is load-bearing for a gate in another repo, so the
  // `dead` branch's "Remove it" is the single most damaging sentence this
  // function could emit about it (#14057 / #13483).
  if (entry.status === 'live-elsewhere') {
    return {
      kind: 'is enforced in a sibling repo, not here (liveness: live-elsewhere)',
      rule: LIVENESS_LIVE_ELSEWHERE_PROPERTY,
      defaultHint:
        'Keep it — nothing reads it when the stack loads here, but a sibling repo enforces it ' +
        "(a marketplace publish gate, for instance); see the ledger row's " +
        'evidence for the enforcer.',
    };
  }
  // #14057 is the second time this sentinel's prediction came true, and the id
  // stays HERE rather than in the message: a runtime string reaches authors and
  // generated surfaces, and none of them can resolve a tracker id
  // (`check:doc-authoring`, maintainer ruling 2026-08-12).
  throw new Error(
    `lintLivenessProperties: ledger entry has unrecognised status ${JSON.stringify(entry.status)} — ` +
    "describe() only knows 'experimental' | 'planned' | 'dead' | 'live-elsewhere'. This is a " +
    'shipped-ledger integrity bug, not an authoring error: either the ledger JSON has a typo, or a ' +
    'new status was added to the vocabulary without teaching describe() in ' +
    'lint-liveness-properties.ts about it. An unrecognised status fails loudly here rather than being ' +
    'graded `dead`.',
  );
}

/**
 * ── Coverage seam (#14057). Package-internal: NOT part of the published surface,
 *    same posture as the test seam commit 2aca1bc4c added below `getNested` (exported from the MODULE
 *    only; `src/index.ts` re-exports neither, and this package's `exports` map
 *    publishes just `.` and `./runtime`). ────────────────────────────────────
 *
 * Every distinct `status` string the SHIPPED ledgers actually carry, walked the
 * way `loadWarnMap` walks them: {@link ledgerRows}, every depth of `children`
 * (`#26146`). Measured on `origin/main` `6390fe52`, the rows carrying a status
 * are 528 top-level, 419 child, 41 grandchild and 2 great-grandchild (the app's
 * `navigation.dataSource.read.url` / `.method`). Until `#26146` both walks
 * stopped at the child level and a docblock here called that the ledgers' full
 * depth; it had stopped being one, which is why the depth is no longer a
 * number this code assumes.
 *
 * WHY THIS EXISTS AND WHY IT DERIVES FROM ROWS. #14057 is #11384 repeating
 * itself through a different door: `describe()` fell behind the vocabulary when
 * #13483 shipped `live-elsewhere`, and nothing failed, because the gap is
 * invisible until some row with the new status also opts into `authorWarn` —
 * an event that had not happened yet and may not for months. A hand-written
 * list of statuses in the test would have gone stale in exactly the same way
 * and for exactly the same reason (nobody edits the list they did not know
 * existed), so the test walks the ledgers instead: the day a sixth status
 * appears in a shipped row, the coverage pin goes red naming it, rather than
 * waiting for an author to trip the sentinel throw.
 *
 * The vocabulary is prose, not an enum — `check-liveness.mts`'s header comment
 * — so the rows are the only machine-readable statement of it in this
 * package's reach. That makes this a slightly NARROWER population than the
 * documented vocabulary (a status documented with zero rows is not seen), and
 * deliberately so: a status no row carries cannot reach `describe()`, and the
 * moment one does, this returns it.
 *
 * Unreadable or absent ledger ⇒ the empty set — the same silent state
 * `authorWarnedProperties` returns, and the reason its caller in the test
 * carries an anti-vacuity guard.
 */
export function shippedLedgerStatuses(): ReadonlySet<string> {
  return ledgerStatusesIn(resolveLivenessDir());
}

/**
 * The census of {@link shippedLedgerStatuses}, against a ledger directory the
 * CALLER supplies — the same seam posture as
 * {@link lintLivenessPropertiesFromLedgerDir} (module export only). The
 * shipped ledgers carry no status at depth 2 or deeper that a shallower row
 * does not also carry, so only a planted copy can show that the census reaches
 * that depth at all (`#26146`).
 */
export function ledgerStatusesIn(dir: string | null): ReadonlySet<string> {
  const statuses = new Set<string>();
  if (!dir) return statuses;
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return statuses;
  }
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    let ledger: { props?: Record<string, LedgerEntry> };
    try {
      ledger = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    } catch {
      continue;
    }
    for (const [, entry] of ledgerRows(ledger?.props)) {
      if (typeof entry?.status === 'string') statuses.add(entry.status);
    }
  }
  return statuses;
}

/**
 * The property paths of `type`'s ledger that warn an author for authoring them
 * — i.e. exactly the set {@link lintLivenessProperties} raises a finding on for
 * that type, exposed as a decision procedure.
 *
 * WHY THIS IS EXPORTED RATHER THAN RE-DERIVED. A second tool wanted the same
 * fact and the first attempt at it re-read the ledger itself, which is how the
 * two halves of one `os lint` run came to point in opposite directions: the
 * CLI's i18n coverage walker demanded `flows.*` translation keys for a group
 * whose ledger row is `planned` + `authorWarn`, so omitting the keys drew
 * `i18n/missing-flow` and authoring them drew `liveness-planned-property` — in
 * the SAME run, with no third option for the author. A demand side and a warn
 * side that disagree can only be kept honest by reading ONE verdict, so this
 * returns the very map `checkItem` iterates rather than a parallel reading of
 * the same JSON.
 *
 * Keys are the ledger's own property paths, `children` flattened at every depth
 * as `parent.child`, `parent.child.grandchild`, … — the shape `checkItem`
 * resolves. Unreadable or absent ledger
 * ⇒ the empty set, which is also the map `lintLivenessProperties` walks with:
 * the two sides still go quiet TOGETHER rather than one of them going quiet
 * alone, which is the invariant this export exists for.
 *
 * What changed with `#19276` is that the quiet is no longer unannounced. A
 * decision procedure returning a set cannot report a failed read, so this one
 * still answers "nothing warns" — but `lintLivenessProperties` now raises a
 * `liveness-ledger-unreadable` finding for the same ledger, and `os lint` runs
 * both in one pass, so the run says once that the ledger never arrived instead
 * of both halves agreeing in silence.
 *
 * Deliberately NOT memoized, for the same reason `lintLivenessProperties`
 * re-reads on every call: a cached verdict outlives the ledger edit that
 * changes it, and a stale "nothing warns here" is the silent state this whole
 * family exists to prevent.
 */
export function authorWarnedProperties(type: string): ReadonlySet<string> {
  const dir = resolveLivenessDir();
  if (!dir) return new Set<string>();
  return new Set<string>(loadWarnMap(dir, type).map.keys());
}

/** Check one metadata item's set properties against its type's warn-map. */
function checkItem(
  type: string,
  item: AnyRec,
  whereBase: string,
  warnMap: WarnMap,
  findings: LivenessLintFinding[],
): void {
  for (const [path, entry] of warnMap) {
    const values = path.includes('.')
      ? getNested(item, path)
      : [item[path]];
    for (const value of values instanceof Array ? values : [values]) {
      if (!isAuthored(value)) continue;
      const { kind, rule, defaultHint } = describe(entry);
      // Author-facing text is `authorHint` or the verdict's default — never the
      // row's `note`, which is maintainer prose (audit evidence, tracker ids).
      const hint = entry.authorHint ?? defaultHint;
      findings.push({
        where: whereBase,
        message: `sets \`${path}\` but this ${type} property ${kind}.`,
        hint,
        rule,
      });
      break; // one finding per (item, path) even when the container is an array
    }
  }
}

/**
 * Resolve a dotted path one or more levels, treating a missing parent as
 * absent. A container level that is an ARRAY fans out over its elements
 * (e.g. `nodes.outputSchema` on a flow checks every node), returning the
 * list of resolved values.
 *
 * Exported as a test seam — see the block below `getNested` for why this one
 * property cannot stay ledger-driven.
 */
export function getNested(obj: AnyRec, path: string): unknown[] {
  let cur: unknown[] = [obj];
  for (const seg of path.split('.')) {
    const next: unknown[] = [];
    for (const c of cur) {
      if (c === null || typeof c !== 'object') continue;
      const v = Array.isArray(c) ? undefined : (c as AnyRec)[seg];
      if (Array.isArray(c)) {
        for (const el of c) {
          if (el && typeof el === 'object') next.push((el as AnyRec)[seg]);
        }
      } else {
        next.push(v);
      }
    }
    cur = next;
  }
  // Final level may itself contain arrays-of-values; flatten one step so a
  // trailing array container (e.g. `measures` → each measure) fans out too.
  return cur.flatMap((v) => (Array.isArray(v) ? v : [v]));
}

/**
 * ── Test seam (commit 2aca1bc4c). Package-internal: NOT part of the published surface ──
 *
 * `getNested` above and this wrapper are exported for
 * `lint-liveness-properties.test.ts` to drive the array fan-out against a
 * SYNTHETIC warn map. They are exported from the MODULE only — neither is
 * re-exported by `src/index.ts`, and this package's `exports` map publishes
 * exactly two subpaths (`.` → `dist/index.js`, `./runtime` → `dist/runtime.js`,
 * both bundled by tsup from those two entries). So no consumer can reach either
 * symbol and the built `.d.ts` surface is unchanged; the test reaches them the
 * way every other test in this package reaches its subject, by importing
 * `./lint-liveness-properties.js` directly.
 *
 * WHY the fan-out needs a seam when everything else in this file is (rightly)
 * ledger-driven: its subject is a ledger VERDICT, and verdicts are supposed to
 * move. A dotted warn-map path is the only thing that reaches `getNested` at
 * all — `checkItem` takes the `path.includes('.') ? getNested(item, path) :
 * [item[path]]` branch — and twice now a row correctly flipping to `live`
 * deleted the only test of the walk:
 *
 *   - #6774 flipped `dashboard.widgets.colorVariant` live → subject lost, filed
 *     as #7079;
 *   - #7079 was closed by re-subjecting to `app.…navigation.children.runAction`;
 *   - #10068 flipped THAT live → subject lost again, and measured across all 30
 *     shipped ledgers every remaining warned entry is top-level, so there is
 *     nothing left to re-subject to. This seam is commit 2aca1bc4c.
 *
 * A broken walk is invisible without it: a `getNested` that stopped at index 0
 * "still warns on every single-entry fixture, on every top-level warned key,
 * and on the first item of every real app", so nothing else in this file would
 * go red. The seam moves ONLY that one property to the walker's own level;
 * every other assertion in the test file stays a real contract test against the
 * shipped ledgers, including the #10068 silence pin and its anti-vacuity guard.
 */
export function checkItemAgainstWarnMap(
  type: string,
  item: AnyRec,
  whereBase: string,
  warnMap: Iterable<readonly [string, LedgerEntry]>,
): LivenessLintFinding[] {
  const findings: LivenessLintFinding[] = [];
  checkItem(type, item, whereBase, new Map(warnMap), findings);
  return findings;
}

/**
 * The compiled-stack collection each governed metadata type lives in.
 * `object`/`field` and `translation` keep their bespoke walks (fields nest
 * under objects; translation bundles nest under locale codes); everything else
 * is a flat top-level array of items whose TOP-LEVEL keys are the ledger's
 * props, which is what this loop's `checkItem(type, item, …)` assumes.
 */
const TYPE_COLLECTIONS: Array<{ type: string; key: string }> = [
  { type: 'flow', key: 'flows' },
  { type: 'action', key: 'actions' },
  { type: 'agent', key: 'agents' },
  { type: 'tool', key: 'tools' },
  { type: 'skill', key: 'skills' },
  { type: 'dataset', key: 'datasets' },
  { type: 'permission', key: 'permissions' },
  { type: 'hook', key: 'hooks' },
  { type: 'page', key: 'pages' },
  { type: 'view', key: 'views' },
  { type: 'webhook', key: 'webhooks' },
  // #4487. Note what adding a TYPE costs versus adding a warned property: the
  // doc below is right that coverage grows with the ledger's own verdicts (and
  // `authorWarn` opt-ins) — but only WITHIN a type already listed here. A newly governed type needs its
  // collection registered or its ledger warns nobody, which would leave the
  // ledger correct and silent: the exact shape this lint exists to prevent.
  { type: 'datasource', key: 'datasources' },
  // #4488 — the six newly governed types that carry `authorWarn` entries.
  // (doc / seed / validation are governed too but warn on nothing today, so
  // they are not listed; add them here the day one of their entries warns.)
  { type: 'app', key: 'apps' },
  { type: 'book', key: 'books' },
  { type: 'job', key: 'jobs' },
  { type: 'email_template', key: 'emailTemplates' },
  { type: 'mapping', key: 'mappings' },
  // `translation` is NOT here — see the bespoke bundle walk in
  // `lintLivenessProperties`. It was listed here until #11288, and being listed
  // is precisely what made it silent: an item of `stack.translations` is a
  // locale-keyed `TranslationBundle`, not a `TranslationItem`, so this loop's
  // flat `checkItem` read `bundle['flows']` and every warned lookup missed. Do
  // not re-add the row — registering the collection is only half the contract;
  // the walk has to match the collection's SHAPE.
  // #4956 — dashboard joins the list the moment its ledger first warns on
  // anything, which is exactly the rule the comment above states. Drilling
  // `widgets` produced five warned keys (`colorVariant`, `actionUrl`,
  // `actionType`, `actionIcon`, `aria`), all under `widgets[]`; `getNested`
  // fans a dotted path out over an array level, so `widgets.colorVariant`
  // checks every widget on the dashboard. Registering it here is not optional
  // bookkeeping: without it the ledger would be newly correct and newly
  // silent, which is the shape this lint exists to prevent.
  //
  // As of #6774 the dashboard ledger warns on NOTHING — four of those five were
  // retired in 17.0.0 (#5010) and `colorVariant` went `live` when objectui#3799
  // gave it a renderer. The type STAYS listed, the resolved state `webhook` and
  // `email_template` already sit in: a zero-warn entry costs one empty map
  // lookup, and it means a future regression that re-deadens a widget key warns
  // on its own instead of waiting for someone to notice this list again.
  { type: 'dashboard', key: 'dashboards' },
  // #26548 — `report` joins the day its ledger first warns: `dateRange` and
  // `exportOptions` are `planned` + `authorWarn` until the report renderer
  // reads them. A flat collection whose top-level keys are the ledger's props,
  // so the flat walk below is the right shape for it.
  { type: 'report', key: 'reports' },
  // `form` (ADR-0159) was governed — `form.json`, seven `dead` rows — and walked
  // by nobody: the silent-ledger shape the comment above names. Its shape was
  // read before the row was added, not assumed: a `FormSchema` item carries
  // `name` / `object` / `label`, then a form view's body spread at its TOP
  // level (`formItemBodyShape()`; no `config` wrapper, ruled question 5), and
  // every warned row in `form.json` is one of those top-level keys. So the flat
  // walk is the right shape, unlike `translation` above. All seven rows are
  // tombstones today, so a parsed stack never carries one; an unparsed one is
  // graded dead, the same posture as the dashboard's `refreshInterval`.
  { type: 'form', key: 'forms' },
];

/**
 * The walk itself: every governed metadata type checked against whatever warn
 * map `warnMapOf` answers with, findings appended in walk order.
 *
 * Split out from ledger RESOLUTION so the walk can be driven from ledgers the
 * caller controls (`#19268` — see the seam block below). Every governed type is
 * asked for exactly once per call whatever the stack holds, which is also what
 * lets the seam report a fault for a type whose collection the stack never
 * carries.
 */
function walkStack(stack: AnyRec, warnMapOf: (type: string) => WarnMap): LivenessLintFinding[] {
  const findings: LivenessLintFinding[] = [];

  const objectWarn = warnMapOf('object');
  const fieldWarn = warnMapOf('field');
  for (const obj of recordsOf(subjectCollection(stack, 'objects'))) {
    // Malformed collection item — same "never throws" contract as the flat
    // TYPE_COLLECTIONS loop and the translation bundle walk below (#11385).
    if (!isRecord(obj)) continue;
    const objName = typeof obj.name === 'string' ? obj.name : '(unnamed object)';
    if (objectWarn.size > 0) checkItem('object', obj, `object '${objName}'`, objectWarn, findings);
    if (fieldWarn.size > 0) {
      for (const field of recordsOf(obj.fields)) {
        if (!isRecord(field)) continue;
        const fieldName = typeof field.name === 'string' ? field.name : '(unnamed field)';
        checkItem('field', field, `object '${objName}' · field '${fieldName}'`, fieldWarn, findings);
      }
    }
  }

  // `translation` walks one level deeper than every other collection. An item of
  // `stack.translations` is a `TranslationBundle` — `z.record(LocaleSchema,
  // TranslationDataSchema)` (`packages/spec/src/stack.zod.ts:275`) — so the
  // ledger's groups (`flows`, `objects`, `messages`, …) live under each locale
  // code, not on the item. Walked flat (as it was until #11288) every warned
  // lookup read `bundle['flows']`, which a bundle has at no depth reachable that
  // way, and the whole translation ledger warned nobody for file-authored
  // bundles — the only way apps author translations today. Measured on a real
  // app as a zero-delta ablation: an injected `flows:` section produced no new
  // findings at all.
  //
  // The ledger's own subject is `TranslationItemSchema`, the RUNTIME metadata
  // door, which does carry the groups at its top level. That door is reached by
  // no walk here and cannot be: no stack collection carries those items, and
  // this rule is `surfaces: CLI_ONLY` (`authoring-rules.ts`), so it never runs
  // at the runtime publish gate either. The two doors share the group
  // vocabulary, not the container; only the file-authored one is lintable.
  const translationWarn = warnMapOf('translation');
  if (translationWarn.size > 0) {
    const bundles = recordsOf(subjectCollection(stack, 'translations'));
    for (let i = 0; i < bundles.length; i++) {
      const bundle = bundles[i];
      if (!isRecord(bundle)) continue;
      for (const [locale, data] of Object.entries(bundle)) {
        // Only a locale entry holds `TranslationData`. Anything else is either a
        // malformed bundle or the `name` key `recordsOf` injects for a map-shaped
        // collection — skipping both keeps the "never throws" contract.
        if (!isRecord(data)) continue;
        checkItem('translation', data, `translation bundle #${i} · locale '${locale}'`, translationWarn, findings);
      }
    }
  }

  for (const { type, key } of TYPE_COLLECTIONS) {
    const warnMap = warnMapOf(type);
    if (warnMap.size === 0) continue;
    for (const item of recordsOf(subjectCollection(stack, key))) {
      // Malformed collection item — "never throws" contract (#11385).
      if (!isRecord(item)) continue;
      // view containers bind via `object`, not `name`
      const name = typeof item.name === 'string' ? item.name
        : typeof item.object === 'string' ? item.object
        : `(unnamed ${type})`;
      checkItem(type, item, `${type} '${name}'`, warnMap, findings);
    }
  }

  return findings;
}

/** The cause half of a ledger-fault message, per {@link LedgerFault}. */
const LEDGER_FAULT_CAUSE: Record<LedgerFault, string> = {
  missing: 'no ledger file was found for it',
  unreadable: 'its ledger file does not parse as a ledger',
};

/**
 * One finding per type whose ledger never arrived (`#19276`) — reported ONCE
 * per run, not once per authored item: the subject is the ledger, and an
 * unreadable ledger is one fact however many objects the stack carries.
 */
function ledgerFaultFindings(faults: ReadonlyMap<string, LedgerFault>): LivenessLintFinding[] {
  return [...faults].map(([type, fault]) => ({
    where: `liveness ledger '${type}'`,
    message:
      `every author warning for \`${type}\` metadata is switched off: ${LEDGER_FAULT_CAUSE[fault]} ` +
      `(expected \`${type}.json\` beside the other liveness ledgers \`@objectstack/spec\` ships).`,
    // [#22161] One remedy line; that this is a platform packaging fault and
    // what the rule's silence means until it is fixed is
    // `os explain liveness-ledger-unreadable`.
    hint: 'Reinstall or repair `@objectstack/spec` so its `liveness/` directory ships intact.',
    rule: LIVENESS_LEDGER_UNREADABLE,
  }));
}

/**
 * ── Walk seam (#19268 / #19276). Package-internal: NOT part of the published
 *    surface, the same posture as the test seam below `getNested` — exported
 *    from the MODULE only. `src/index.ts` re-exports neither this nor
 *    `resolveLivenessDir`, and this package's `exports` map publishes exactly
 *    two subpaths (`.` → `dist/index.js`, `./runtime` → `dist/runtime.js`, both
 *    bundled by tsup from those two entries), so no consumer can reach either
 *    symbol and neither appears in the built `.d.ts`. That is scoped to these
 *    two symbols on purpose: this change DOES add one published name, the
 *    `LIVENESS_LEDGER_UNREADABLE` rule id, which the barrel re-exports
 *    deliberately (#5648 — a rule id no barrel carries is unreachable).
 *
 * The whole rule, against a ledger directory the CALLER supplies.
 *
 * WHY THE SEAM IS A DIRECTORY AND NOT A READY-MADE WARN MAP. Two defects in
 * this file share one shape — an empty warn map silently kills a walk — and
 * they need fixtures a warn-map seam cannot both give:
 *
 *   - `#19268`: the field walk sits behind `if (fieldWarn.size > 0)`, so when
 *     `field.json`'s last `authorWarn` row correctly flipped `live` (#19187)
 *     the loop stopped executing altogether and the `if (!isRecord(field))
 *     continue` guard #11385 was filed for became unreachable THROUGH THE
 *     PUBLIC FUNCTION — with nothing to re-subject it to, because the field
 *     walk reads `field.json` and nothing else. That is the third time a
 *     correct ledger flip deleted this file's coverage (#7079, the array
 *     fan-out seam above, now this), so the cure is that seam's: give the walk a
 *     subject no verdict can move. `checkItemAgainstWarnMap` cannot be that
 *     subject here — it takes one ITEM, and what #11385 guards is the walk
 *     that finds the items.
 *   - `#19276`: a missing or corrupt per-type ledger must produce one loud
 *     report. That fault is born inside `loadWarnMap`, so a seam accepting
 *     ready-made warn maps would bypass the code under test. A directory is
 *     what a ledger file can be missing FROM.
 *
 * Both are driven the same way: copy the shipped ledger directory, change ONE
 * file in the copy, run the real rule against it. The cost is honest and
 * bounded, exactly as for the array fan-out seam above: assertions made through it
 * say nothing about what the SHIPPED ledgers classify — that stays the job of
 * every ledger-driven assertion in the test file.
 */
export function lintLivenessPropertiesFromLedgerDir(dir: string, stack: AnyRec): LivenessLintFinding[] {
  const maps = new Map<string, WarnMap>();
  const faults = new Map<string, LedgerFault>();
  const warnMapOf = (type: string): WarnMap => {
    const cached = maps.get(type);
    if (cached) return cached;
    const { map, fault } = loadWarnMap(dir, type);
    maps.set(type, map);
    if (fault) faults.set(type, fault);
    return map;
  };
  const findings = walkStack(stack, warnMapOf);
  // Faults first. They state why the rest of the list may be short, so a reader
  // who stops after one line has read the load-bearing one.
  return [...ledgerFaultFindings(faults), ...findings];
}

/**
 * Lint the compiled stack for authored properties the liveness ledger flags as
 * misleading. Advisory only — returns findings, never throws. Covers every
 * governed metadata type: objects (incl. `enable.*`) and their fields walk
 * bespoke nesting, and translation bundles walk their locale entries (#11288);
 * the remaining types are flat stack collections. Container properties fan out
 * over arrays (each flow node, each dataset measure). The
 * mechanism stays ledger-driven — coverage grows with the ledger's verdicts
 * (`dead` / `live-elsewhere` / `experimental`) and its `authorWarn` opt-ins
 * rather than with edits to this code, within the types the walk visits.
 *
 * One finding it raises is not about the metadata at all: if a per-type ledger
 * is missing or unparseable, that type's warnings are all switched off, and
 * `liveness-ledger-unreadable` says so once (`#19276`) instead of leaving the
 * silence to look like a clean bill of health.
 */
export function lintLivenessProperties(stack: AnyRec): LivenessLintFinding[] {
  const dir = resolveLivenessDir();
  if (!dir) return [];
  return lintLivenessPropertiesFromLedgerDir(dir, stack);
}
