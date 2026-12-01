#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The E0 offline recompute's command: reads an export directory, cuts each
 * question twice — `keywordTerms()` of `@objectstack/core` (the sliding
 * windows the knowledge stores cut today) and the segmenter service of
 * `@objectstack/service-segmenter` (platform defaults, no administrator
 * entries) — and prints the hit@1 / hit@3 / hit@8 table. Both packages are
 * loaded from their BUILT `dist`, so build them first (README.md). No
 * network, no database.
 *
 *   node packages/services/service-segmenter/bench/run.mjs --dir EXPORT_DIR [--out result.json]
 *        [--weights 0.33,0.25] [--top-k 8] [--first-round-factor 5] [--rrf-k 60]
 */

import { realpathSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { DEFAULTS, ExportError, formatTable, loadExport, recompute } from './recompute.mjs';

const USAGE = `usage: node packages/services/service-segmenter/bench/run.mjs --dir EXPORT_DIR [options]

  --dir DIR                  the export: questions, passages and vectors (.json or .jsonl); shape in README.md
  --out FILE                 also write the whole result as JSON, each question's terms and gold ranks included
  --weights W,W              keyword weights recomputed beside 0.5 (default ${DEFAULTS.keywordWeights.join(',')})
  --top-k N                  the search's topK (default ${DEFAULTS.topK})
  --first-round-factor N     the knowledge service's first-round factor (default ${DEFAULTS.firstRoundFactor})
  --rrf-k N                  the RRF constant (default ${DEFAULTS.rrfK})
`;

/** The package ids the cuts come from, resolved from this folder: the segmenter by its own name, core through its dependency link. */
const CORE = '@objectstack/core';
const SEGMENTER = '@objectstack/service-segmenter';

/**
 * The two cuts, from the built packages. Refuses when the segmenter answers
 * on its sliding-window fallback: that run would print the windows twice
 * under two names.
 */
export async function loadBuiltCuts() {
  let core;
  let segmenter;
  try {
    core = await import(CORE);
    segmenter = await import(SEGMENTER);
  } catch (e) {
    if (e?.code === 'ERR_MODULE_NOT_FOUND') {
      throw new Error(
        `${e.message}\nBuild the segmenter and what it imports first: pnpm --filter '${SEGMENTER}...' build`,
      );
    }
    throw e;
  }
  const service = await segmenter.createSegmenterService();
  const status = service.status();
  if (status.engine !== 'dictionary') {
    throw new Error(
      `The segmenter loaded no dictionary segmenter (${status.fallbackReason}: ${status.error}); its cut would be the ` +
        'sliding windows again. Install the workspace (pnpm install) so @node-rs/jieba and its platform binary are present.',
    );
  }
  return {
    cuts: [
      { name: 'windows', terms: (q) => core.keywordTerms(q) },
      { name: 'segmenter', terms: (q) => service.keywordTerms(q) },
    ],
    about: [`cuts: windows = ${CORE} keywordTerms(); segmenter = ${SEGMENTER}, ${status.segmenter} (${segmenter.JIEBA_CUT_MODE}), no entries`],
  };
}

function positiveInt(name, value, fallback) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new ExportError(`${name} must be a positive integer; got "${value}"`);
  return n;
}

/**
 * Run the command over `argv`; answers the exit code. `loadCuts` and `write`
 * are the self-test's seams: it hands in the cuts built from source and
 * reads what would be printed.
 */
export async function main(argv, { loadCuts = loadBuiltCuts, write = (text) => process.stdout.write(text) } = {}) {
  let args;
  try {
    ({ values: args } = parseArgs({
      args: argv,
      options: {
        dir: { type: 'string' },
        out: { type: 'string' },
        weights: { type: 'string' },
        'top-k': { type: 'string' },
        'first-round-factor': { type: 'string' },
        'rrf-k': { type: 'string' },
        help: { type: 'boolean' },
      },
      strict: true,
    }));
  } catch (e) {
    write(`${e.message}\n${USAGE}`);
    return 2;
  }
  if (args.help || args.dir === undefined) {
    write(USAGE);
    return args.help ? 0 : 2;
  }
  try {
    const options = {
      topK: positiveInt('--top-k', args['top-k'], DEFAULTS.topK),
      firstRoundFactor: positiveInt('--first-round-factor', args['first-round-factor'], DEFAULTS.firstRoundFactor),
      rrfK: positiveInt('--rrf-k', args['rrf-k'], DEFAULTS.rrfK),
      keywordWeights: args.weights === undefined ? DEFAULTS.keywordWeights : args.weights.split(',').map(Number),
    };
    const data = loadExport(args.dir);
    const { cuts, about } = await loadCuts();
    const result = recompute(data, cuts, options);
    write(formatTable(result, about));
    if (args.out !== undefined) writeFileSync(args.out, `${JSON.stringify({ about, ...result }, null, 2)}\n`);
    return 0;
  } catch (e) {
    write(`${e instanceof ExportError || e instanceof RangeError ? '' : 'error: '}${e.message}\n`);
    return 1;
  }
}

const invoked = process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (invoked) process.exitCode = await main(process.argv.slice(2));
