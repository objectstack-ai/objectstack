// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The small supervisor `os start` is replaced with, run as the process it is:
 * the real file as the entry, over a stand-in for the CLI's `bin` that says how
 * it was called. What `os start` itself does with it, on the built CLI, is
 * `test/start-small-supervisor.integration.test.ts`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSmallSupervisorArgv, replaceWithSmallSupervisor, smallSupervisorArgv } from './start-supervisor.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const TSX_LOADER = resolve(HERE, '../../../../node_modules/tsx/dist/loader.mjs');

/** Prints its pid, arguments and one variable, then does what `$FAKE_SERVE` says. */
const FAKE_BIN = `
process.on('SIGTERM', () => process.exit(3));
process.on('SIGINT', () => process.exit(4));
process.stdout.write(JSON.stringify({ pid: process.pid, args: process.argv.slice(2), mark: process.env.MARK }) + '\\n');
if (process.env.FAKE_SERVE === 'exit') process.exit(7);
setInterval(() => {}, 1000);
`;

let running: ChildProcess | undefined;
let dir: string | undefined;

afterEach(() => {
  if (running?.pid !== undefined) {
    try { process.kill(-running.pid, 'SIGKILL'); } catch { /* group already gone */ }
  }
  if (dir) rmSync(dir, { recursive: true, force: true });
  running = dir = undefined;
});

/** Start the supervisor and resolve with what its child said of itself. */
async function supervise(fakeServe: 'exit' | 'stay') {
  dir = mkdtempSync(join(tmpdir(), 'os-small-supervisor-'));
  const bin = join(dir, 'os.mjs');
  writeFileSync(bin, FAKE_BIN);
  const child = spawn(
    process.execPath,
    ['--import', TSX_LOADER, ...smallSupervisorArgv([bin, 'start', '--port', '8080', '--', 'x'], ['/app/objectstack.config.ts', '--ui'])],
    { env: { ...process.env, FAKE_SERVE: fakeServe, MARK: 'kept' }, stdio: ['ignore', 'pipe', 'inherit'], detached: true },
  );
  running = child;
  const exited = new Promise<{ code: number | null; signal: string | null }>((settle) => {
    child.once('exit', (code, signal) => settle({ code, signal }));
  });
  const line = await new Promise<string>((settle, fail) => {
    let out = '';
    child.stdout!.on('data', (d) => {
      out += String(d);
      if (out.includes('\n')) settle(out);
    });
    void exited.then(() => fail(new Error(`the supervisor ended before its child spoke: ${out}`)));
  });
  return { pid: child.pid!, exited, serve: JSON.parse(line) as { pid: number; args: string[]; mark: string } };
}

describe('the small supervisor of `os start`', () => {
  it('spawns `serve` with the arguments and environment it was given, and exits with its code', async () => {
    const { exited, serve } = await supervise('exit');
    expect(serve).toMatchObject({ args: ['serve', '/app/objectstack.config.ts', '--ui'], mark: 'kept' });
    expect(await exited).toEqual({ code: 7, signal: null });
  });

  it('exits 137 when `serve` is killed with SIGKILL and nobody asked for a stop', async () => {
    const { exited, serve } = await supervise('stay');
    process.kill(serve.pid, 'SIGKILL');
    expect(await exited).toEqual({ code: 137, signal: null });
  });

  it.each([['SIGTERM', 3], ['SIGINT', 4]] as const)('hands %s on to `serve` and exits with its answer', async (signal, code) => {
    const { pid, exited } = await supervise('stay');
    process.kill(pid, signal);
    expect(await exited).toEqual({ code, signal: null });
  });

  it('keeps the operator’s command line in its own, whatever it holds', () => {
    const start = ['/usr/local/bin/os', 'start', '--port', '8080', '--', '-x'];
    const argv = smallSupervisorArgv(start, ['/app/objectstack.config.ts', '--no-ui']);
    expect(argv.slice(1, 1 + start.length)).toEqual(start);
    expect(readSmallSupervisorArgv(argv.slice(1))).toEqual({
      binPath: '/usr/local/bin/os',
      serveArgs: ['/app/objectstack.config.ts', '--no-ui'],
    });
  });

  it('leaves a process it cannot replace as it is', () => {
    // This one: a test worker, running the source file.
    expect(replaceWithSmallSupervisor(['/app/objectstack.config.ts'], {})).toBeUndefined();
  });
});
