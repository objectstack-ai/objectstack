// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Once the server is up, `os start` keeps little memory beside `serve`, and
 * replacing its process on the way there loses nothing (#46896).
 *
 * `start` used to supervise from the process that had loaded the whole CLI:
 * some 450 MB resident next to `serve`, for the life of the server. It is now
 * replaced, under the same pid, by `utils/start-supervisor.ts`. The signals and
 * exit codes of that process are pinned beside the module and by
 * `start-sigterm-process-group.integration.test.ts`; this file pins what only
 * the real command can show. On one boot, stopped by a SIGTERM to `start`:
 *
 *   1. the memory of the `start` pid while the server is up. Control: `serve`,
 *      read by the same probe, does hold the CLI;
 *   2. what `start` printed before it was replaced still reached the reader;
 *   3. the output pipe is handed back blocking. The replaced process never
 *      exits, so nothing of Node's restores it, and a shell that writes to the
 *      same pipe afterwards would lose lines.
 *
 * On a second boot, `serve` is killed with SIGKILL, as the system does when
 * memory runs out: `os start` exits 137, not 0 (#47018).
 *
 * The built entry only: the source entry keeps its process, because the emitted
 * file is what it would be replaced with. Linux only: both probes read `/proc`.
 */

import { afterEach, expect, it } from 'vitest';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv, KERNEL_ASSIGNED_PORT, requireBuiltCli, RUN_JS_RESOLVES_FROM_DIST } from './helpers/serve-process.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = resolve(HERE, '../bin/run.js');
const READY = /Press Ctrl\+C to stop/;
const BOOT_TIMEOUT_MS = 180_000;
const EXIT_TIMEOUT_MS = 60_000;

/** Between a bare Node process (about 45 MB) and one that loaded the CLI (about 450 MB). */
const SMALL_MB = 150;
const O_NONBLOCK = 0o4000;

/**
 * Runs `os start`, then reports its exit code and the flags of the pipe they
 * shared. Read through fd 3: inside the substitution, fd 1 is another pipe.
 */
const SHELL = 'exec 3>&1; "$@" 3>&-; echo "after: $? $(grep flags: /proc/self/fdinfo/3)"';

const residentMb = (pid: number): number =>
  Number(/^VmRSS:\s+(\d+) kB$/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1]) / 1024;

/** The children of `ppid`, as `[pid, command line]`. */
function childrenOf(ppid: number): Array<[number, string]> {
  return execFileSync('ps', ['-A', '-ww', '-o', 'pid=,ppid=,args='], { encoding: 'utf8', env: childEnv() })
    .split('\n')
    .map((row) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(row))
    .filter((row): row is RegExpExecArray => row !== null && Number(row[2]) === ppid)
    .map((row) => [Number(row[1]), row[3]]);
}

let running: ChildProcess | undefined;
let dir: string | undefined;

afterEach(() => {
  if (running?.pid !== undefined) {
    try { process.kill(-running.pid, 'SIGKILL'); } catch { /* group already gone */ }
  }
  if (dir) rmSync(dir, { recursive: true, force: true });
  running = dir = undefined;
});

/** Boot the built `os start` under {@link SHELL}, and find the two processes. */
async function bootStart() {
  requireBuiltCli(RUN_JS_RESOLVES_FROM_DIST);
  dir = mkdtempSync(join(tmpdir(), 'os-start-small-'));
  const command = [process.execPath, CLI, 'start', '--port', KERNEL_ASSIGNED_PORT, '--no-ui'];
  const shell = spawn('sh', ['-c', SHELL, 'sh', ...command], {
    cwd: dir,
    env: childEnv({
      NO_COLOR: '1',
      OS_HOME: join(dir, '.home'),
      OS_CLOUD_URL: 'off',
      OS_DATABASE_URL: undefined,
      OS_ARTIFACT_URL: undefined,
      OS_ARTIFACT_PATH: undefined,
      NODE_ENV: undefined,
      OS_PORT: undefined,
      PORT: undefined,
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  running = shell;

  let output = '';
  const until = (pattern: RegExp, ms: number) => new Promise<RegExpExecArray>((settle, fail) => {
    const timer = setTimeout(() => fail(new Error(`no ${pattern} within ${ms}ms:\n${output.slice(-4000)}`)), ms);
    const look = () => {
      const hit = pattern.exec(output);
      if (!hit) return;
      clearTimeout(timer);
      settle(hit);
    };
    shell.stdout!.on('data', look);
    shell.stderr!.on('data', look);
    shell.once('close', () => { clearTimeout(timer); fail(new Error(`ended before ${pattern}:\n${output.slice(-4000)}`)); });
  });
  shell.stdout!.on('data', (d) => { output += String(d); });
  shell.stderr!.on('data', (d) => { output += String(d); });
  await until(READY, BOOT_TIMEOUT_MS);

  const [[start, startArgs]] = childrenOf(shell.pid!);
  const serve = childrenOf(start).filter(([, args]) => args.includes(`${CLI} serve `));
  expect(serve, `the probe does not see one serve child of:\n${startArgs}`).toHaveLength(1);
  expect(startArgs, 'the process list no longer shows the command as it was typed').toContain(command.slice(1).join(' '));
  return { start, startArgs, serve: serve[0][0], output: () => output, until };
}

const itBuilt = it.skipIf(process.platform !== 'linux' || typeof process.execve !== 'function');

itBuilt(
  '`os start` is small beside `serve`, and loses no output on the way',
  async () => {
    const { start, startArgs, serve, output, until } = await bootStart();

    expect(residentMb(serve), 'the control: serve holds the CLI').toBeGreaterThan(SMALL_MB);
    expect(residentMb(start), `os start is not small beside serve:\n${startArgs}`).toBeLessThan(SMALL_MB);
    expect(output()).toContain('Starting server...');

    process.kill(start, 'SIGTERM');
    const [, code, flags] = await until(/after: (\d+) flags:\s+(\d+)/, EXIT_TIMEOUT_MS);
    expect(Number(code)).toBe(0);
    expect(parseInt(flags, 8) & O_NONBLOCK, `the shared pipe was left non-blocking (flags ${flags})`).toBe(0);
  },
  BOOT_TIMEOUT_MS + EXIT_TIMEOUT_MS + 30_000,
);

itBuilt(
  '`os start` exits 137 when `serve` is killed with SIGKILL',
  async () => {
    const { serve, until } = await bootStart();
    process.kill(serve, 'SIGKILL');
    const [, code] = await until(/after: (\d+) /, EXIT_TIMEOUT_MS);
    expect(Number(code)).toBe(137);
  },
  BOOT_TIMEOUT_MS + EXIT_TIMEOUT_MS + 30_000,
);
