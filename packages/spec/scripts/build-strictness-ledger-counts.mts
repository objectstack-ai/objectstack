#!/usr/bin/env tsx
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Confirms the strictness counts this change moves, and clears the count files the
 * repository no longer commits.
 *
 * `check:strictness-ledger` computes every count. When a change moves one, its
 * author reads the ledger's verdict again and records that with this command: it
 * writes one line per moved count into the changeset the change adds. The lines are
 * rewritten whole on every run, so run it again when the counts move again.
 *
 * The verdicts stay hand-written in the ledger, and this script never writes there.
 *
 * Usage:
 *   tsx build-strictness-ledger-counts.mts
 */

import path from 'node:path';
import url from 'node:url';

import { removeRetiredCounts } from './lib/retired-count-files';
import {
  confirmationLines,
  measureCountMoves,
  resolveCountBase,
  writeConfirmation,
} from './lib/strictness-count-moves';
import { LEDGER_PATH, loadLedger } from './lib/strictness-ledger-doc';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const SPEC = path.resolve(HERE, '..');
const REPO = path.resolve(SPEC, '../..');
const SRC = path.join(SPEC, 'src');

for (const p of removeRetiredCounts(REPO)) console.log(`✓ deleted ${p}: no count is committed any more.`);

const { parsed } = loadLedger(REPO, SRC);
const base = resolveCountBase(REPO);
const { moves, files } = measureCountMoves(REPO, base, parsed.triagedDirs);
const { file, owed } = writeConfirmation(REPO, base, moves);

if (!moves.size) {
  console.log(`✓ no strictness count moved against ${base.slice(0, 12)}, so there is nothing to confirm.`);
} else if (!owed.size) {
  console.log(`✓ the changesets this change edits already confirm every count it moved against ${base.slice(0, 12)}.`);
} else if (file) {
  console.log(`✓ ${file} confirms ${owed.size} moved count(s) against ${base.slice(0, 12)}:`);
  for (const [unit, from] of files) if (owed.has(unit)) console.log(`    ${unit}: ${from.join(', ')}`);
  console.log(`  Now READ those directories' rows in ${LEDGER_PATH}:`);
  console.log('  the line says the `Class` verdict still covers what moved. Fix the row if it does not.');
} else {
  console.error(`✗ ${owed.size} strictness count(s) moved, and this change adds no changeset to confirm them in.`);
  console.error('  Write the changeset of this change, then run this command again. It adds:\n');
  for (const line of confirmationLines(owed)) console.error(`    ${line}`);
  process.exit(1);
}
