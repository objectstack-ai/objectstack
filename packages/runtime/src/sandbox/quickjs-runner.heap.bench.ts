// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Per-run fixed cost of one sandboxed hook, under a loaded host heap.
 *
 * Every invocation instantiates a fresh WebAssembly module in a memory no other
 * running body reaches (ADR-0102 D2 invariant). A memory allocated per run makes
 * V8 collect garbage, and a collection over a few hundred MB of live server heap
 * costs far more than one over a small test process; that is why the runner keeps
 * memories for later runs (`sandbox-memory.ts`). A benchmark with an empty heap
 * does not see the difference, so this one keeps a fixed ballast of live objects
 * alive while it measures (#41727): the three sizes should read alike.
 *
 * Run: `pnpm --filter @objectstack/runtime exec vitest bench --run src/sandbox/quickjs-runner.heap.bench.ts`
 *
 * The ballast is added on top of what the bench worker already holds (the
 * runner's own imports), and the setup line prints `heapUsed` for each size.
 * Read the trend across the three sizes, not one absolute value: the box the
 * numbers come from is shared.
 */

import { bench, describe } from 'vitest';
import { QuickJSScriptRunner } from './quickjs-runner.js';

// About 117 bytes of live heap per ballast object (measured with the card's
// script: 800k objects ~ 95 MB, 3.2M ~ 373 MB). Counted, not read from
// `heapUsed`, so garbage left by the previous size cannot under-fill the next.
const OBJECTS_PER_MB = 8_500;
let ballast: Array<{ a: number; b: { c: number }; d: string }> = [];

const runner = new QuickJSScriptRunner({ hookTimeoutMs: 10_000 });
const runHook = async (): Promise<void> => {
  await runner.runScript(
    { language: 'js', source: 'const o = {}; for (let i = 0; i < 200; i++) o["k" + i] = i; return { n: Object.keys(o).length };', capabilities: [] },
    { input: { n: 1 } },
    { origin: { kind: 'hook', name: 'heap_bench' } },
  );
};

// Laid in the benchmark's own setup hook, which tinybench calls before warm-up
// and again before the run, so each size is in place while it is measured (a
// describe-level `beforeAll` did not put it there in bench mode).
function layBallast(mb: number): void {
  if (ballast.length === mb * OBJECTS_PER_MB && mb > 0) return;
  ballast = [];
  for (let i = 0; i < mb * OBJECTS_PER_MB; i++) ballast.push({ a: i, b: { c: i }, d: 'x' + i });
  process.stderr.write(`[heap bench] ${ballast.length} ballast objects, heapUsed ${Math.round(process.memoryUsage().heapUsed / 1e6)} MB\n`);
}

for (const mb of [0, 100, 400]) {
  describe(`one sandboxed hook run, +${mb} MB of live ballast on the host heap`, () => {
    bench('fresh module, memory from the runner', runHook, {
      time: 3_000,
      warmupIterations: 10,
      setup: () => layBallast(mb),
    });
  });
}
