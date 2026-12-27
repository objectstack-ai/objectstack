// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Wait for a child's end under a limit, and when the limit runs out say what
 * the child was doing (#45844). A test's own timeout only names the test.
 */

import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

export interface BoundedChildRun {
  stdout: string;
  stderr: string;
  /** 1 for a child that a signal ended. */
  code: number;
}

function read(path: string): string {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    return '';
  }
}

function listThreads(pid: number): string[] {
  try {
    return readdirSync(`/proc/${pid}/task`);
  } catch {
    return [];
  }
}

/**
 * What a process and its children wait on, one line for each process; empty
 * where there is no `/proc`. The case it is written for is Node 24's hang at
 * exit: the main thread joins a thread that never ends. glibc joins by waiting
 * on a futex that holds the thread's id, and the id is the third argument in
 * `/proc/PID/syscall`.
 */
function waitingOn(pid: number): string[] {
  const threads = listThreads(pid);
  if (threads.length === 0) return [];
  const comm = (tid: number | string) => read(`/proc/${pid}/task/${tid}/comm`);
  const expected = Number(read(`/proc/${pid}/syscall`).split(' ')[3]);
  const others = threads.filter((tid) => Number(tid) !== pid);
  const state = others.includes(String(expected))
    ? `waits for its own thread ${expected} (${comm(expected)}) to end`
    : `is in ${read(`/proc/${pid}/wchan`) || 'an unknown state'}`;
  const children = threads.flatMap((tid) => read(`/proc/${pid}/task/${tid}/children`).split(' ').filter(Boolean));
  return [
    `process ${pid}: main thread ${state}; other threads: ${others.map(comm).join(', ') || 'none'}`,
    ...children.flatMap((child) => waitingOn(Number(child))),
  ];
}

/**
 * The caller starts the child, with its environment stated there, and
 * `detached`: that gives it a process group of its own. `tsx` runs a file in a
 * second process, and killing only the first would leave that one behind.
 *
 * `limitMs` stays a little under the test's own limit, or the test ends first.
 */
export function endOfChild(child: ChildProcessWithoutNullStreams, limitMs: number): Promise<BoundedChildRun> {
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
  return new Promise((done, fail) => {
    const limit = setTimeout(() => {
      const state = child.exitCode === null && child.signalCode === null
        ? 'it was still running'
        : `it had exited (code ${child.exitCode}, signal ${child.signalCode}), but its output pipes were still open`;
      const waits = waitingOn(child.pid!);
      try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* group already gone */ }
      fail(new Error([
        `the child did not end within ${limitMs} ms: ${state}. stdout: ${stdout.length} characters. stderr: ${stderr || '(empty)'}`,
        ...waits,
      ].join('\n')));
    }, limitMs);
    child.on('error', (err) => { clearTimeout(limit); fail(err); });
    child.on('close', (code) => { clearTimeout(limit); done({ stdout, stderr, code: code ?? 1 }); });
  });
}
