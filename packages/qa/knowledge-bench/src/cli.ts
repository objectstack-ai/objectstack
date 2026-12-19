// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `pnpm --filter @objectstack/knowledge-bench bench [--out FILE]`
 * `pnpm --filter @objectstack/knowledge-bench bench --rescore FILE`
 *
 * Runs the benchmark with the operator's embedder (`OS_AI_EMBEDDER_*`, see the
 * README) and prints the reading's summary; `--out` also writes the reading as
 * JSON. The exit codes are `bench.ts`'s table: no embedder is a valid
 * `not_measured` reading and exits 0.
 *
 * `--rescore FILE` scores a recorded reading again from its hits, offline.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { runBench } from './bench.js';
import { loadCorpus } from './corpus.js';
import { rescore, summarize, type BenchRecord } from './record.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  if (i === -1) return undefined;
  const v = process.argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Error(`${name} needs a file path`);
  return v;
}

function commitOf(): string | undefined {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
}

async function main(): Promise<number> {
  const rescoreFile = arg('--rescore');
  if (rescoreFile !== undefined) {
    const record = JSON.parse(readFileSync(rescoreFile, 'utf8')) as BenchRecord;
    const scores = rescore(loadCorpus(), record);
    const shown = scores === undefined || record.status !== 'measured' ? record : { ...record, scores };
    process.stdout.write(`${summarize(shown)}\n`);
    return 0;
  }
  const out = arg('--out');
  const { record, exit } = await runBench({
    env: process.env,
    commit: commitOf(),
    onServiceLine: (line) => process.stderr.write(`knowledge-bench: service said: ${line}\n`),
  });
  process.stdout.write(`${summarize(record)}\n`);
  if (out !== undefined) {
    writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
    process.stdout.write(`knowledge-bench: reading written to ${out}\n`);
  }
  return exit;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    process.stderr.write(`knowledge-bench: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  },
);
