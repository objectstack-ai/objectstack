// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The README state table — the ledger's own index, reconciled against `GOVERNED`.
//
// WHY THIS EXISTS. `packages/spec/liveness/README.md` opens its last section with
// a heading of the form `## Current state — N governed types (complete registry
// coverage)` and one row per governed type. That heading is a COMPLETENESS CLAIM,
// and until this check landed nothing could falsify it: `N` was the count of ROWS,
// not the count of governed types, and the two agreed only by coincidence.
//
// They stopped agreeing. `api` (seeded 2026-08-04, #5271/#5206) and `capability`
// (seeded 2026-08-08, #5961/PR #6540) were both added to `GOVERNED`, both given
// ledgers, both counted by the gate — and neither got a row. The heading still
// said the registry coverage was complete, because the sentence was checked by
// nothing (#7257).
//
// That is the same failure shape this README spends 500 lines warning about, one
// level up. `dashboard.widgets` asserted in prose that its 22 child keys were
// "classified in the DashboardWidgetSchema subtree" — a subtree that never
// existed — and the claim survived a release because PROSE CANNOT FAIL A BUILD
// (#4956). Every other claim in that file eventually got turned into data the
// gate resolves: schema → ledger, ledger → schema, container → declared
// disposition, `GOVERNED` → the metadata-type registry in both directions. The
// file's own index was the last claim still riding on a human reading it.
//
// So the reconciliation is a FOURTH direction, and it fails rather than warns.
// The population is small and exact (one row per governed type), there is no debt
// to amortise once the two missing rows are back-filled, and a warning here would
// re-create the original defect one layer up: this README's own verdict is that a
// permanently-noisy check is a check nobody reads.
//
// WHAT IT DID NOT CHECK, and why that changed at #7377. The count COLUMNS were
// scoped out here on purpose: holding the numbers to the gate was a larger job
// than holding the ROW SET to `GOVERNED`, and conflating them would have made
// this check unlandable — 9 of 30 rows disagreed with `--json` at the time, and
// several Notes cells enumerate their own dead sets BY HAND, so regenerating the
// numbers without re-reading each Note would have left a row saying `dead 6` next
// to a sentence naming four. That is worse than the drift, because the prose is
// the part a reader believes.
//
// #7377 did that per-row reconciliation and then took the columns out of the README,
// because hand-maintained counts merge CLEAN AND WRONG. They became a generated file,
// and then one per governed type. Two changes to one type still met on its number
// line in GitHub's merge, which runs no custom merge driver: a conflict, or, when both
// wrote the same number, a wrong count that failed in the merge queue.
//
// So no count is committed. The gate computes them and prints them.
//
// WHERE THE AUTHOR'S CONFIRMATION IS. A count here moves in one of four ways, and the
// first three are a hand-written line in the change's own diff that the gate fails
// without:
//   - a property enters or leaves the schema: its `liveness/<type>.json` row
//     (UNCLASSIFIED without the row, an orphan with a row too many);
//   - a verdict changes: the `status` in that row;
//   - a child inherits its container's `childrenDefault`: its name in
//     `CHILDREN_DEFAULT_KEYS` (drill.mts);
//   - the property's `describe()` carries a planned/experimental marker, which is
//     hand-written too, or it is an ADR-0010 envelope field, which no author writes.
// Two changes to one type therefore merge as the rows they wrote, and the count
// follows from the merged rows.
//
// This module therefore serves two checks over one parse:
//
//   - `reconcileReadmeTable` — the row set against `GOVERNED` (#7257, unchanged);
//   - `findHandCounts` — a count column coming back into the README (#7377).
//
// STILL NOT CHECKED, and it must stay that way: the Notes cell's CONTENT. A
// manufactured Note is worse than a missing row.

/** One parsed row of the "Current state" table. */
export interface StateTableRow {
  /** The type named in the row's first cell. */
  type: string;
  /** 1-based line number in the README — so a failure can be opened, not hunted. */
  line: number;
  /**
   * Every cell of the row, trimmed, first cell included. Kept so the count-column
   * pin below can see a number coming back into the README without a second parse
   * of the same line (#7377).
   */
  cells: string[];
}

/** The "Current state" section, as data. */
export interface ParsedStateTable {
  /** 1-based line of the `## Current state — N governed types …` heading, or `null` if absent. */
  headingLine: number | null;
  /** `N` as the heading declares it, or `null` when the heading is absent / carries no count. */
  headingCount: number | null;
  /** The heading text verbatim, for the failure message. */
  headingText: string | null;
  /** Every row whose first cell is a type token, in file order. */
  rows: StateTableRow[];
  /**
   * Table lines inside the section that are neither the header, the separator, nor
   * a recognisable type row. Reported rather than skipped: a row this parser cannot
   * see is a row the reconciliation cannot govern, which is the #4956 shape again.
   */
  malformed: string[];
}

export interface ReadmeReconciliation {
  /** A `GOVERNED` type with no row — the #7257 defect itself. */
  missingRows: string[];
  /** A row for a type `GOVERNED` does not contain — the mirror, an orphan row. */
  orphanRows: string[];
  /** The same type claimed by two rows; the row count would then over-state coverage. */
  duplicateRows: string[];
  /** The heading is missing, unparseable, or its `N` disagrees with the row count / `GOVERNED`. */
  headingErrors: string[];
  /** Passed through from the parse so the caller reports one population, not two. */
  malformed: string[];
}

const HEADING_RE = /^##\s+Current state\b/;
const HEADING_COUNT_RE = /(\d+)\s+governed types/;
const SEPARATOR_CELL_RE = /^:?-{3,}:?$/;
const TYPE_CELL_RE = /^[a-z][a-z0-9_]*$/;

/**
 * Parse the README's "Current state" section.
 *
 * The section runs from its own `##` heading to the next `##` heading or EOF, and
 * fenced code blocks inside it are skipped — the documented regeneration snippet
 * contains a `print(f"| {t} | …")` line that is a template for rows, not a row.
 */
export function parseStateTable(markdown: string): ParsedStateTable {
  const lines = markdown.split('\n');
  const result: ParsedStateTable = {
    headingLine: null,
    headingCount: null,
    headingText: null,
    rows: [],
    malformed: [],
  };

  let inSection = false;
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trim();

    if (!inSection) {
      if (HEADING_RE.test(line)) {
        inSection = true;
        result.headingLine = i + 1;
        result.headingText = line;
        result.headingCount = Number(line.match(HEADING_COUNT_RE)?.[1] ?? NaN);
        if (Number.isNaN(result.headingCount)) result.headingCount = null;
      }
      continue;
    }

    if (line.startsWith('```')) { inFence = !inFence; continue; }
    if (inFence) continue;
    if (line.startsWith('## ')) break; // the section ended
    if (!line.startsWith('|')) continue;

    const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    const first = cells[0];
    if (first === 'Type') continue;                 // the header row
    if (SEPARATOR_CELL_RE.test(first)) continue;    // the `|---|` rule
    if (TYPE_CELL_RE.test(first)) { result.rows.push({ type: first, line: i + 1, cells }); continue; }
    result.malformed.push(`line ${i + 1}: ${line.slice(0, 80)}`);
  }

  return result;
}

/**
 * Reconcile the parsed table against `GOVERNED`.
 *
 * Three-way on the heading, and all three legs matter for a different reason:
 * `headingCount === rows.length` is the arithmetic a reader checks by eye and
 * never does; `rows.length === governed.length` is the coverage claim; and
 * `headingCount === governed.length` is the sentence itself. Two of the three
 * agreeing is exactly the state #7257 found — the heading matched the rows, and
 * both were short of the registry.
 */
export function reconcileReadmeTable({
  governed,
  table,
}: {
  governed: readonly string[];
  table: ParsedStateTable;
}): ReadmeReconciliation {
  const rowTypes = table.rows.map((r) => r.type);
  const rowSet = new Set(rowTypes);
  const governedSet = new Set(governed);

  const seen = new Set<string>();
  const duplicateRows: string[] = [];
  for (const r of table.rows) {
    if (seen.has(r.type)) duplicateRows.push(`${r.type} (line ${r.line})`);
    seen.add(r.type);
  }

  const headingErrors: string[] = [];
  if (table.headingLine === null) {
    headingErrors.push(
      'the "## Current state — N governed types" heading is gone — the table this ' +
      'gate reconciles is identified by it',
    );
  } else if (table.headingCount === null) {
    headingErrors.push(
      `the heading carries no "N governed types" count: ${table.headingText}`,
    );
  } else {
    if (table.headingCount !== rowTypes.length) {
      headingErrors.push(
        `heading says ${table.headingCount} governed types, the table has ${rowTypes.length} row(s)`,
      );
    }
    if (table.headingCount !== governed.length) {
      headingErrors.push(
        `heading says ${table.headingCount} governed types, GOVERNED has ${governed.length}`,
      );
    }
  }

  return {
    missingRows: governed.filter((t) => !rowSet.has(t)),
    orphanRows: rowTypes.filter((t) => !governedSet.has(t)).sort(),
    duplicateRows,
    headingErrors,
    malformed: table.malformed,
  };
}

/**
 * The prescription printed under a missing-row failure. It names the ONE thing a
 * script cannot do for you, because that is the whole reason the two rows this
 * check was written for were filed rather than back-filled (#7257).
 */
export const README_TABLE_GUIDANCE = [
  'Every type in GOVERNED needs a row in the README\'s "Current state" table. The',
  'table is the ledger\'s index — it is what a human or an AI reads first to learn',
  'what this ledger covers — and its heading claims complete registry coverage.',
  '',
  'Paste the skeleton row printed above, and write no count into it: the gate',
  'computes and prints the counts.',
  '',
  'Then write the Notes cell BY MEASUREMENT, never from a guess. It records how',
  'this type got where it is — the seeding PR, what that PR actually measured,',
  'which keys are dead and why. Do NOT infer one from the counts or from the',
  'type\'s name, and do not write one for somebody else\'s change: a manufactured',
  'Notes cell is the drill section\'s own prohibition ("do not drill by fanning a',
  'parent\'s status out over its children; that manufactures verdicts, which is',
  'worse than the gap") applied to this table. If a Note cannot be honestly',
  'sourced, write the measured counts plus a pointer to the seeding PR and stop.',
];

/** The prescription for the mirror direction — a row no `GOVERNED` entry backs. */
export const README_ORPHAN_ROW_GUIDANCE = [
  'A row for a type that is not in GOVERNED is the same rot as an orphan ledger',
  'row, one level up: it claims coverage of something this gate does not govern,',
  'and it inflates the row count the heading is checked against. Either govern the',
  'type (add it to GOVERNED and seed its ledger) or delete the row.',
];

/* ══════════════════════════════════════════════════════════════════════════
 * The counts, computed by the gate and committed nowhere
 * ══════════════════════════════════════════════════════════════════════════ */

/**
 * The status vocabulary, in the order the gate prints it.
 * `live-elsewhere` is the deliberate fifth (#13483): dead here by measurement,
 * genuinely enforced in a sibling repo — a verdict that must read as NOT
 * deletable, for a key whose load side belongs to this repo's loader, which
 * does not enforce it. The gate does not refuse `live` on cloud-only evidence
 * (the boundary pin in check-liveness.test.ts); this status's own executable
 * criteria live in elsewhere.mts. Widening this list means
 * naming the new column in `StateCountsRow`, `foldStateCounts` and `sumStateCounts`
 * in the same edit.
 */
export const STATUS_COLUMNS = ['live', 'experimental', 'live-elsewhere', 'dead', 'planned'] as const;
export type StatusColumn = (typeof STATUS_COLUMNS)[number];

/** One governed type's counts, exactly as `types.<type>.byStatus` reports them. */
export interface StateCountsRow {
  type: string;
  live: number;
  experimental: number;
  'live-elsewhere': number;
  dead: number;
  planned: number;
}

/**
 * Fold the gate's `types.<type>.byStatus` into one row per governed type, in
 * `GOVERNED` order.
 *
 * A type the report does not carry becomes a row of zeroes rather than being
 * skipped: a missing row would make the total silently cover fewer types than
 * `GOVERNED`, and "not measured" and "measured as nothing" must not read the
 * same. The row-set reconciliation above is what catches the governance gap; this
 * function must not also hide it.
 */
export function foldStateCounts(
  governed: readonly string[],
  byStatus: Readonly<Record<string, Readonly<Record<string, number>> | undefined>>,
): StateCountsRow[] {
  return governed.map((type) => {
    const b = byStatus[type] ?? {};
    return {
      type,
      live: b.live ?? 0,
      experimental: b.experimental ?? 0,
      'live-elsewhere': b['live-elsewhere'] ?? 0,
      dead: b.dead ?? 0,
      planned: b.planned ?? 0,
    };
  });
}

/**
 * The fold's own blind spot, made ARITHMETIC (#13083).
 *
 * `foldStateCounts` above reads the published names and nothing else, so a `byStatus`
 * bucket it cannot name — a ledger row written `"status": "planed"` — is dropped
 * on the floor. The printed total is then smaller than the ledger by exactly the
 * typo'd population and nothing in the gate can say so — a reading that cannot come
 * back wrong because the thing it reads is invisible to it.
 *
 * The fix is a SECOND, INDEPENDENT source for that number. `cat.classified` is
 * counted by its own `++` in the walk, one per classified property, never
 * through the `byStatus` map — so binding the fold's total to it is the one
 * comparison in this file whose two sides cannot be the same measurement twice.
 *
 * Two failures reach here and only one of them is a typo:
 *   • a bucket outside `STATUS_COLUMNS` — the #13083 case, named row by row;
 *   • a status ADDED to `STATUS_COLUMNS` without a matching field on
 *     `StateCountsRow` — accepted by the data-side guard in check-liveness.mts
 *     precisely because it IS published vocabulary, and dropped here anyway.
 *     Nothing else in either file catches that one.
 *
 * A `byStatus` key that is not a governed TYPE is not this leg's population: the
 * row set is reconciled against `GOVERNED` separately (#7257), and both callers
 * build `governed` from the same report they build `byStatus` from, so the case
 * cannot arise here without arising there first. One population per heading.
 */
export function reconcileStateCountTotals({
  governed,
  byStatus,
  classified,
}: {
  /** The governed type list the fold renders, in its order. */
  governed: readonly string[];
  /** The gate's `types.<type>.byStatus`, exactly as the fold reads it. */
  byStatus: Readonly<Record<string, Readonly<Record<string, number>> | undefined>>;
  /** The gate's `types.<type>.classified` — the walk's own counter, not derived from `byStatus`. */
  classified: Readonly<Record<string, number | undefined>>;
}): string[] {
  const named = new Set<string>(STATUS_COLUMNS);
  const errors: string[] = [];

  for (const row of foldStateCounts(governed, byStatus)) {
    const columnSum = STATUS_COLUMNS.reduce((a, c) => a + row[c], 0);
    const walked = classified[row.type] ?? 0;
    if (columnSum === walked) continue;

    const unnamed = Object.entries(byStatus[row.type] ?? {}).filter(([s]) => !named.has(s));
    errors.push(
      `${row.type} — the status columns add up to ${columnSum} classified, ` +
        `the walk counted ${walked}` +
        (unnamed.length
          ? `; ${unnamed.map(([s, n]) => `${n} in \`${s}\``).join(', ')} — not one of ${STATUS_COLUMNS.join(' / ')}`
          : '; no unnamed status accounts for the gap — the fold and the walk have come apart for another reason'),
    );
  }

  return errors;
}

/** The prescription printed under a total that does not reconcile. */
export const STATE_COUNTS_TOTALS_GUIDANCE = [
  `The count columns are a FOLD of the ${STATUS_COLUMNS.length} published status names, and this is the`,
  'arithmetic that says the fold dropped something (#13083).',
  '',
  'Read the buckets named above:',
  '',
  `  • a MISSPELLED status in a ledger — the ordinary case. Fix the value in`,
  '    packages/spec/liveness/<type>.json; the unrecognized-status failure above names',
  '    the offending row. Never add the misspelling to STATUS_COLUMNS to get green.',
  '',
  '  • a status DELIBERATELY added to STATUS_COLUMNS — then the vocabulary grew and',
  '    the fold did not. `StateCountsRow`, `foldStateCounts` and `sumStateCounts` all',
  '    name every column by hand: move them together, deliberately.',
  '    `live-elsewhere` (#13483) is the precedent to copy.',
];

/** A type's classified count: its status columns, summed. */
function classifiedOf(row: Omit<StateCountsRow, 'type'>): number {
  return STATUS_COLUMNS.reduce((a, c) => a + row[c], 0);
}

/** The total over every governed type. No file carries it. */
export interface StateCountsTotal {
  live: number;
  experimental: number;
  'live-elsewhere': number;
  dead: number;
  planned: number;
  classified: number;
}

export function sumStateCounts(rows: readonly StateCountsRow[]): StateCountsTotal {
  const total: StateCountsTotal = { live: 0, experimental: 0, 'live-elsewhere': 0, dead: 0, planned: 0, classified: 0 };
  for (const row of rows) {
    for (const c of STATUS_COLUMNS) total[c] += row[c];
    total.classified += classifiedOf(row);
  }
  return total;
}

/** `940 live · 5 experimental · … = 1103 classified` — one line, column order. */
export function formatStateCountsTotal(total: StateCountsTotal): string {
  return `${STATUS_COLUMNS.map((c) => `${total[c]} ${c}`).join(' · ')} = ${total.classified} classified`;
}

/** A cell that is a bare count, or the `–` this table used for "none of these". */
const COUNT_CELL_RE = /^(\d+|[–—-])$/;

/**
 * README rows whose cells beyond the type name include a bare number. A count in that
 * file is back in the merge path, where two changes to different rows merge clean and
 * publish a state nobody measured (#7377).
 */
export function findHandCounts(table: ParsedStateTable): string[] {
  const out: string[] = [];
  for (const row of table.rows) {
    const counts = row.cells.slice(1).filter((c) => COUNT_CELL_RE.test(c));
    if (counts.length) out.push(`line ${row.line} (${row.type}) — ${counts.length} count cell(s): ${counts.join(', ')}`);
  }
  return out;
}

/** The row to paste for a governed type the table does not have. It never guesses the Note. */
export function skeletonRow(type: string): string {
  return `| ${type} | **NO ROW YET — write this Notes cell from the seeding PR's measurement, never from a guess** |`;
}

/** Printed wherever a property enters or leaves a type: the count moved, so the Note may be false now. */
export const REREAD_NOTE_GUIDANCE =
  "Then re-read that type's Notes cell in packages/spec/liveness/README.md: it may describe a set of keys it no longer has.";
