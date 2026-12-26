#!/usr/bin/env tsx
// Strictness-ledger gate — makes docs/audits/2026-07-unknown-key-strictness-ledger.md
// enforceable instead of merely descriptive.
//
// WHY THIS EXISTS. The ledger is the #4001 campaign's map: which `z.object` sites
// are authorable (the `.strict()` ratchet target), which are wire, which are
// deliberately open. Every step reads it to decide what to do next. Nothing kept it
// honest, and it went stale twice in one week:
//
//   - `hook.zod.ts` carried a blanket `authorable (p)` that verification disproved —
//     HookContextSchema in the same file is a runtime shape (#4207).
//   - It listed "build the unknown-key WARNING layer" as the next step months after
//     that layer shipped, sending the next reader off to rebuild it (#4218).
//
// A map that drifts is worse than no map: it is followed.
//
// ── WHAT CHANGED AT #5107, AND WHY THE GATE'S JOB INVERTED ───────────────────
//
// The ledger's numbers used to be hand-written and this gate compared them against
// the AST. That worked — it is why every count in the file is trustworthy — but it
// left the numbers in the merge path, and the numbers were the ledger's entire
// conflict surface: two batches each decrement a header by their own correct
// delta, git merges the ROWS cleanly (they do not overlap), and the subtotal, which
// conflicts with nothing, merges CLEAN AND WRONG. Seven cases in one day.
//
// So no count is committed. This gate computes every one of them, and proves two
// things:
//
//   A. every count this change MOVES was looked at by its author. The gate measures
//      the working tree against the base commit and reads the author's confirmation
//      from a changeset the change adds, one line per moved count. Moves add up, so
//      two confirmed changes stay confirmed when git merges them with no driver.
//      `lib/strictness-count-moves.ts` has the reasons;
//   B. the hand-written prose is CONSISTENT with the code: every row names a real
//      file with real sites, and every file with sites has a row.
//
// Both directions fail loudly, which is the property that matters:
//   - a count that moved with no confirmation, or by another distance → red;
//   - a base commit that cannot be read → red, never a pass;
//   - a hand row naming a file that is gone, or that has no sites left → red;
//   - a file with sites and no row → red (undeclared surface);
//   - a strip row whose file has reached ZERO strip sites → red (the reverse pin:
//     a worklist that can outlive its work will).
//
// What the hand-written counts bought and this must not lose: touching a schema
// forced you back through the ledger to confirm the `Class` verdict still covered
// it. It still does. This gate goes red, and the failure below says so in those
// words. The repair is `gen:` plus that read.
//
// WHAT IT STILL DOES NOT CHECK. The `Class` column's correctness — authorable vs
// wire vs open is a human judgement about who writes the input, and the campaign's
// rule is verify-before-tightening. The gate protects the ARITHMETIC and the
// COVERAGE so that judgement is always made against current code. It does now check
// the `Class` cell's FORM (that it is a declared verdict, and that a resolved
// `mixed`/`split` states its split), because the computed subtotal is arithmetic
// over that cell — an unparseable verdict would otherwise be printed as a
// confident number, which is this file's own subject matter.
//
// Usage:
//   tsx check-strictness-ledger.mts          # fail on drift
//   tsx check-strictness-ledger.mts --list   # print every count, per directory and file

import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

import { RETIRED_STRICTNESS_COUNTS, retiredCountErrors } from './lib/retired-count-files';
import {
  confirmationLines,
  measureCountMoves,
  readConfirmedMoves,
  resolveCountBase,
  unconfirmedMoves,
} from './lib/strictness-count-moves';
import { analyzeSites, countSites, countStripSites, listSchemaFiles } from './lib/strictness-ledger';
import {
  BUCKETS,
  GEN_COMMAND,
  LEDGER_PATH,
  VERDICTS,
  bucketize,
  formatGlobalCounts,
  loadLedger,
  parseClassCell,
} from './lib/strictness-ledger-doc';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const SPEC = path.resolve(HERE, '..');
const REPO = path.resolve(SPEC, '../..');
const SRC = path.join(SPEC, 'src');
const LIST = process.argv.includes('--list');

const { parsed, model, problems, ledgerText } = loadLedger(REPO, SRC);

if (LIST) {
  for (const t of model.triaged) {
    const posture = Object.entries(t.posture).map(([p, n]) => `${p} ${n}`).join(' · ');
    console.log(`${t.dir}/ — ${t.sites} sites: ${posture}`);
    for (const f of t.files) console.log(`  ${f.file}  sites=${f.sites} strip=${f.strip}`);
    for (const b of BUCKETS) if (t.buckets[b]) console.log(`  bucket ${b} = ${t.buckets[b]}`);
  }
  for (const o of model.other) console.log(`${o.dir}/ — ${o.sites} sites (untriaged: counted, not classified per file)`);
  process.exit(0);
}

const errors: string[] = [...problems];

/* ── A. every moved count is confirmed ─────────────────────────────────────── */

errors.push(...retiredCountErrors(RETIRED_STRICTNESS_COUNTS, (p) => fs.existsSync(path.join(REPO, p))));

let confirmedMoves = '';
try {
  const base = resolveCountBase(REPO);
  const { moves, files } = measureCountMoves(REPO, base, parsed.triagedDirs);
  const confirmed = readConfirmedMoves(REPO, base);
  for (const line of confirmed.malformed) {
    errors.push(`${line}\n    → not a line this gate can read. ${GEN_COMMAND}`);
  }
  for (const { unit, moved, confirmed: said } of unconfirmedMoves(moves, confirmed)) {
    const from = files.get(unit);
    errors.push(
      `${unit}: the count moved by ${moved} against ${base.slice(0, 12)}, and this change's changesets confirm ${said}.\n` +
        (from ? `    moved by: ${from.join(', ')}\n` : '') +
        `    A schema was added, removed or re-postured under a \`Class\` verdict nobody re-examined.\n` +
        `    → Read that directory's rows in ${LEDGER_PATH}\n` +
        `      and confirm the verdict still covers it. That read is what this gate asks for.\n` +
        `    → Then record it: ${GEN_COMMAND}\n` +
        `      It writes the moved counts into the changeset your change adds, and you commit that.`,
    );
  }
  confirmedMoves = moves.size
    ? `${moves.size} count(s) moved against ${base.slice(0, 12)}, each confirmed in a changeset: ${confirmationLines(moves).join(' ')}`
    : `no count moved against ${base.slice(0, 12)}`;
} catch (e) {
  errors.push(`NOT MEASURED — which counts this change moves: ${(e as Error).message}`);
}

/* ── B. the hand-written prose is consistent with the code ─────────────────── */

// B1. Triage rows — every declared file must exist AND still have sites.
//
// The second half is the reverse pin the per-file count used to provide for free:
// a row over a file with nothing left to classify is a verdict about nothing, and
// it reads to the next batch as surface that was triaged.
const ledgerLines = ledgerText.split('\n');
const declaredByDir = new Map<string, Set<string>>();
for (const row of parsed.triage) {
  const declared = declaredByDir.get(row.dir) ?? new Set<string>();
  declaredByDir.set(row.dir, declared);

  for (const file of row.files) {
    declared.add(file);
    const abs = path.join(SRC, row.dir, file);
    if (!fs.existsSync(abs)) {
      errors.push(
        `ledger:${row.line} — lists \`${row.dir}/${file}\`, which does not exist.\n` +
          `    → the file moved or was deleted; update or drop the row.`,
      );
      continue;
    }
    if (countSites(abs) === 0) {
      errors.push(
        `ledger:${row.line} — \`${row.dir}/${file}\` has NO object sites, but still has a triage row.\n` +
          `    → this ledger classifies SITES and this file has none left to classify (a pure\n` +
          `      enum/token module is deliberately never declared). Drop the row — and check\n` +
          `      whether the sites moved to a file that now needs one.`,
      );
    }
  }

  // B2. The "strict as of" claim, read from the row's own line. Deliberately weak:
  // it proves the claim is not fiction, not that every site in the file is strict.
  if (!/strict as of/i.test(ledgerLines[row.line - 1] ?? '')) continue;
  const anyStrict = row.files.some((f) => {
    const abs = path.join(SRC, row.dir, f);
    if (!fs.existsSync(abs)) return false;
    // `strictObject(` counts as strictness, same as a literal `.strict()` — the
    // helper applies it. Matching only `.strict()` made a converted file read as
    // NOT strict, so this check once called a true claim a lie.
    return /\.strict\(\)|(?<![A-Za-z0-9_])strictObject\(/.test(fs.readFileSync(abs, 'utf-8'));
  });
  if (!anyStrict) {
    errors.push(
      `ledger:${row.line} — row claims "strict as of" but no listed file contains \`.strict()\`:\n` +
        `    ${row.files.map((f) => `${row.dir}/${f}`).join(', ')}\n` +
        `    → the claim is stale; the ratchet was reverted or the schema moved.`,
    );
  }
}

// B3. Triage coverage ratchet — a new .zod.ts in a triaged directory is undeclared
// surface. The walk is RECURSIVE; see lib/strictness-ledger.ts for why that is
// load-bearing (`data/driver/` sat outside the map behind a one-level walk while
// this gate printed "no undeclared schema files").
for (const [d, declared] of declaredByDir) {
  const dirPath = path.join(SRC, d);
  if (!fs.existsSync(dirPath)) continue;
  // Zero-site files carry nothing to classify. They become reportable the moment
  // they grow a `z.object(`.
  const missing = listSchemaFiles(dirPath).filter((f) => !declared.has(f) && countSites(path.join(dirPath, f)) > 0);
  if (missing.length) {
    errors.push(
      `\`${d}/\` has ${missing.length} undeclared schema file(s) with sites: ` +
        `${missing.map((f) => `${f} (${countSites(path.join(dirPath, f))})`).join(', ')}\n` +
        `    → add a row to the ${d}/ triage table with a Class verdict (authorable / wire /\n` +
        `      open / no door / no gate — see the classification rule at the top of the ledger).\n` +
        `      The site COUNT is computed; do not write one into the row.`,
    );
  }
}

// B4. The remaining-strip map, gated in BOTH directions.
//
//   forward — a file with strip sites must have a row;
//   reverse — a row whose file has reached zero strip sites FAILS.
//
// The reverse pin is the important half. A worklist that can outlive its work
// will: this ledger has already had to record that it once listed a shipped
// feature as a TODO, and the ADR-0010 debt list needed the same pin for the same
// reason. A row that cannot survive its own completion cannot rot.
const stripDeclared = new Map<string, Set<string>>();
for (const row of parsed.strip) {
  const perDir = stripDeclared.get(row.dir) ?? new Set<string>();
  stripDeclared.set(row.dir, perDir);
  perDir.add(row.file);

  const abs = path.join(SRC, row.dir, row.file);
  if (!fs.existsSync(abs)) {
    errors.push(
      `ledger:${row.line} — remaining-strip map lists \`${row.dir}/${row.file}\`, which does not exist.\n` +
        `    → the file moved or was deleted; drop the row.`,
    );
    continue;
  }
  const strip = analyzeSites(abs).filter((s) => s.posture === 'strip').length;
  if (strip === 0) {
    errors.push(
      `ledger:${row.line} — \`${row.dir}/${row.file}\` has NO strip sites left, but still has a row in the\n` +
        `    remaining-strip map.\n` +
        `    → the file is CLOSED: delete the row. The subtotals are computed and will\n` +
        `      follow — no number is written by hand.\n` +
        `      This table is a worklist; a row that outlives its work is how this ledger rotted before.`,
    );
    continue;
  }

  // The Class cell is a machine-readable input to the computed subtotal, so its
  // FORM is gated here (never its verdict).
  const parsedClass = parseClassCell(row.classCell);
  if (!parsedClass) {
    errors.push(
      `ledger:${row.line} — \`${row.dir}/${row.file}\`'s Class cell "${row.classCell}" is not a verdict.\n` +
        `    → one of: ${VERDICTS.join(', ')}; optionally \` (p)\`; optionally a split\n` +
        `      (\`mixed · 6 authorable, 2 wire\`). The subtotal is computed from this cell.`,
    );
  } else {
    const res = bucketize(parsedClass, strip);
    if ('error' in res) errors.push(`ledger:${row.line} — \`${row.dir}/${row.file}\` ${res.error}`);
  }
}

for (const [d, perDir] of stripDeclared) {
  const dirPath = path.join(SRC, d);
  if (!fs.existsSync(dirPath)) continue;
  const missing = listSchemaFiles(dirPath).filter(
    (f) => !perDir.has(f) && countStripSites(path.join(dirPath, f)) > 0,
  );
  if (missing.length) {
    errors.push(
      `\`${d}/\` has ${missing.length} file(s) with strip sites missing from the remaining-strip map: ` +
        `${missing.map((f) => `${f} (${countStripSites(path.join(dirPath, f))})`).join(', ')}\n` +
        `    → add a row under \`#### \\\`${d}/\\\` — remaining strip sites\` with a per-schema Class\n` +
        `      verdict. The strip/site COUNTS are computed; do not write them into the row.`,
    );
  }
}

// B5. A triaged directory with open files must carry a remaining-strip section.
// Without this the whole section could vanish and the forward pin above would
// never run for it — "0 strip" and "nobody looked" must not read the same.
for (const dir of parsed.triagedDirs) {
  const t = model.triaged.find((x) => x.dir === dir);
  if (t && t.openFiles.length > 0 && !parsed.stripDirs.includes(dir)) {
    errors.push(
      `\`${dir}/\` has ${t.openFiles.length} file(s) with strip sites but no remaining-strip section.\n` +
        `    → add \`#### \\\`${dir}/\\\` — remaining strip sites\` with a row per open file.`,
    );
  }
}

/* ── report ───────────────────────────────────────────────────────────────── */

if (errors.length) {
  console.error(`\n✗ strictness ledger: ${errors.length} drift(s)\n`);
  for (const e of errors) console.error(`  ${e}\n`);
  console.error(`  The ledger is ${LEDGER_PATH} (prose — hand-written).`);
  console.error(`  Every count is computed: check:strictness-ledger --list prints them.\n`);
  process.exit(1);
}

const triageFiles = parsed.triage.reduce((a, r) => a + r.files.length, 0);
console.log(
  `✓ strictness ledger: ${triageFiles} file(s) across ${parsed.triagedDirs.length} triaged director(ies) — ` +
    `every row names a live sited file, no undeclared schema files.`,
);
console.log(
  `✓ remaining-strip map: ${parsed.strip.length} open file(s) / ${model.global.strip} strip site(s) across ` +
    `${parsed.stripDirs.length} director(ies) — no file with strip sites is missing a row, ` +
    `no closed file still carries one, every Class cell resolves.`,
);
console.log(`✓ ${confirmedMoves}.`);
console.log('  the counts, computed here and committed nowhere (--list prints each one):');
for (const line of formatGlobalCounts(model)) console.log(`    ${line}`);
