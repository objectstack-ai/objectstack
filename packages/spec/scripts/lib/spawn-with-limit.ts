// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Run one TypeScript script of a test's sandbox to its end, or stop it (#47727).
//
// `spawnSync` blocks the test worker, so vitest's own time limit cannot fire
// while the child runs. On 2027-01-01 a child that never ended held `Test Core`
// for ten minutes, until the stall guard ended the whole job without naming the
// test. So the limit belongs to the child.
//
// Why such a child exists: on Node 24, `process.exit()` can wait for ever for a
// background thread of V8 that itself waits for a garbage collection
// (nodejs/node#64274). The script has done its work and printed its verdict by
// then, and only the exit never comes.
//
// So the child also runs without those threads: `--single-threaded` (#48355).
// Node 26.15.1 repairs the wait and no release of Node 24 does yet. `NODE_OPTIONS`
// refuses the flag, so it can only stand on a command line, and for the scripts
// of these tests that is this one. It takes away the cause for every way a script
// ends, a red `process.exit(1)` in its middle included.

import { spawnSync, type SpawnSyncOptionsWithStringEncoding, type SpawnSyncReturns } from 'node:child_process';

/**
 * How long one child may run.
 *
 * Measured on 2027-01-01 over eleven green queue runs: the slowest case with one
 * child (`check-skill-examples.ts` on a fresh dist) took 8.4 s, its sandbox
 * included. Two children that both reach this limit still end inside the 60 s
 * limit of a test.
 */
export const CHILD_LIMIT_MS = 25_000;

export interface SpawnScriptOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  limitMs?: number;
}

/**
 * Run `script` with tsx and return its result. A child that is still running
 * after `limitMs` is killed with everything it started, and this throws an
 * Error with the script, its arguments, the limit and what it had printed.
 *
 * - `--single-threaded`: see the head of this file. It costs most scripts less
 *   than a second, and the largest, `build-schemas.ts`, one to four.
 * - `node --import tsx` and not `.bin/tsx`: that is a wrapper which starts the
 *   script as a second process, and `timeout` kills only the direct child.
 * - SIGKILL: a process whose event loop is blocked never runs a SIGTERM handler.
 * - `detached` makes the child lead its own process group, so a compiler that
 *   the script itself had started is killed too. `spawnSync` honours the option,
 *   but its types do not list it.
 */
export function spawnScript(
  script: string,
  args: readonly string[],
  { cwd, env = process.env, limitMs = CHILD_LIMIT_MS }: SpawnScriptOptions,
): SpawnSyncReturns<string> {
  const options: SpawnSyncOptionsWithStringEncoding & { detached: boolean } = {
    cwd,
    env,
    encoding: 'utf8',
    timeout: limitMs,
    killSignal: 'SIGKILL',
    detached: process.platform !== 'win32',
  };
  const run = spawnSync(process.execPath, ['--single-threaded', '--import', 'tsx', script, ...args], options);
  if ((run.error as NodeJS.ErrnoException | undefined)?.code !== 'ETIMEDOUT') return run;

  try {
    process.kill(-run.pid, 'SIGKILL');
  } catch {
    // The group is empty: the script had started nothing that outlived it.
  }
  throw new Error(
    `${[script, ...args].join(' ')} had not ended after ${limitMs} ms and was killed.\n` +
      `stdout until then:\n${run.stdout || '(nothing)'}\n` +
      `stderr until then:\n${run.stderr || '(nothing)'}`,
  );
}
