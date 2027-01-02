// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { spawnScript } from './spawn-with-limit';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BLOCK = 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);';

/** Whether `pid` still runs. A killed orphan can stay a zombie until init collects it. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return !/^State:\s+Z/m.test(fs.readFileSync(`/proc/${pid}/status`, 'utf8'));
  } catch (err) {
    // No signal target: gone. No /proc (macOS): the signal had found it.
    return (err as NodeJS.ErrnoException).code === 'ENOENT' && !fs.existsSync('/proc/self');
  }
}

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'os-spawn-limit-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function script(name: string, lines: string[]): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  return file;
}

describe('spawnScript (#47727)', () => {
  it('returns the result of a child that ends, whatever its exit code', () => {
    const file = script('ends.ts', [
      "const word: string = process.argv[2] ?? '';",
      'console.log(`out ${word}`);',
      'console.error(`err ${word}`);',
      'process.exit(3);',
    ]);
    const run = spawnScript(file, ['one'], { cwd: PKG });
    expect(run.status).toBe(3);
    expect(run.stdout).toBe('out one\n');
    expect(run.stderr).toBe('err one\n');
  });

  it('runs the child without the threads that `process.exit()` can wait for for ever (#48355)', () => {
    const file = script('flags.ts', ['console.log(JSON.stringify(process.execArgv));', 'process.exit(0);']);
    const run = spawnScript(file, [], { cwd: PKG });
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toContain('--single-threaded');
  });

  it('stops a blocked child, says what it had printed, and leaves no process behind', async () => {
    // The child starts a second process that blocks as well, as
    // `check-skill-examples.ts` does with the compiler, and then blocks for ever.
    const file = script('blocks.ts', [
      "import { spawn } from 'node:child_process';",
      `const second = spawn(process.execPath, ['-e', ${JSON.stringify(BLOCK)}], { stdio: 'ignore' });`,
      'console.log(`pids ${process.pid} ${second.pid}`);',
      "console.error('about to block');",
      BLOCK,
    ]);

    const startedAt = Date.now();
    let message = '';
    try {
      spawnScript(file, ['--self-test'], { cwd: PKG, limitMs: 5_000 });
    } catch (err) {
      message = (err as Error).message;
    }

    expect(message).toContain(`${file} --self-test had not ended after 5000 ms`);
    expect(message).toContain('about to block');
    const pids = /pids (\d+) (\d+)/.exec(message)?.slice(1).map(Number) ?? [];
    expect(pids).toHaveLength(2);
    expect(Date.now() - startedAt).toBeLessThan(20_000);
    await expect.poll(() => pids.filter(isRunning)).toEqual([]);
  });
});
