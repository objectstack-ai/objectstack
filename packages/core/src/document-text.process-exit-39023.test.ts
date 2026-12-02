// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = resolve(HERE, 'document-text.process-exit-39023.fixture.ts');
const MARKER = 'document-text-39023-worker-said';

/**
 * How long the spawned process may live: a generous bound (it is done in a
 * second or two), there only so a process that never exits fails the pin
 * instead of hanging the suite. The pin is on HOW it ended (on its own, exit
 * code 0, versus killed at the bound), never on how fast.
 */
const EXIT_BOUND_MS = 15_000;

/**
 * [#39023] A short-lived process (a CLI command, a batch script) that reads
 * one document through `@objectstack/core/document-text` exits on its own
 * once it is done, though the worker that read the document stays idle in the
 * pool; and what that worker prints still reaches the process's stderr, never
 * its stdout (the protocol stream on a stdio transport).
 *
 * The pool used to pipe each worker's stdout to stderr, and a worker stdout
 * the parent reads holds the worker's internal message port referenced until
 * the worker exits, past `worker.unref()`: the process never exited. Only a
 * real process shows that, so this spawns one
 * (`document-text.process-exit-39023.fixture.ts`).
 */
describe('a process that reads one document through the extractor exits on its own', () => {
  let run: SpawnSyncReturns<string>;
  beforeAll(() => {
    run = spawnSync(
      process.execPath,
      ['--import', pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href, FIXTURE, MARKER],
      { cwd: HERE, encoding: 'utf8', timeout: EXIT_BOUND_MS },
    );
  }, EXIT_BOUND_MS + 15_000);

  it('the process ends by itself with exit code 0, not killed at the bound', () => {
    expect({ status: run.status, signal: run.signal, stderr: run.stderr }).toMatchObject({ status: 0, signal: null });
  });

  it('it read the document on a worker, which was idle in the pool when the process ended', () => {
    const lines = run.stdout.trim().split('\n');
    expect(JSON.parse(lines[lines.length - 1])).toEqual({
      result: { kind: 'text', format: 'application/pdf', text: 'One document', truncated: false },
      pool: { started: 1, idle: 1 },
    });
  });

  it("what the worker printed on its stdout reached the process's stderr, and nothing of it its stdout", () => {
    expect(run.stderr).toContain(`${MARKER} console.log\n`);
    expect(run.stderr).toContain(`${MARKER} stdout.write\n`);
    expect(run.stdout).not.toContain(MARKER);
  });
});
