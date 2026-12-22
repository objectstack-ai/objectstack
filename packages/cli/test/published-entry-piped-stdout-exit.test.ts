// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A command that FAILS delivers its whole report to a pipe.
 *
 * `bin/run.js` ends every failed command through oclif's `handle()`, which
 * calls `process.exit()`. A write to a pipe is asynchronous, so whatever the
 * pipe had not taken by then was dropped, and nothing said the report was cut.
 *
 * The report is a real one: `os validate` over a config with one schema error
 * per object prints several hundred KB through `console.log` and ends in
 * `this.exit(1)`. The same run with stdout on a FILE, which Node writes
 * synchronously, is what "every byte" is compared to.
 *
 * ## What the reader's hold does, and why a loaded runner cannot redden it
 *
 * The pipe case leaves the report unread until the child has exited or
 * `HOLD_MS` has passed. An entry that drops its queue exits inside the hold and
 * leaves at most one pipe buffer behind, whatever the speed of the box. An entry
 * that delivers is waiting, and gets read. Load can only make the hold too short
 * to catch the defect; it cannot fail a correct entry, because the entry's own
 * bound is a reader that takes nothing for many times longer than the hold.
 */

import { spawn } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { writeDefineStackConfig } from './helpers/define-stack-fixture.js';
import { childEnv, requireBuiltCli, RUN_JS_RESOLVES_FROM_DIST } from './helpers/serve-process.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RUN_JS = resolve(HERE, '../bin/run.js');

/** Ends a child that would never end by itself. No case asserts how long a run took. */
const HARD_CAP_MS = 90_000;
const HOLD_MS = 1_500;
/** Between two reads, so the report crosses the pipe one buffer at a time. */
const READ_GAP_MS = 25;

/** One schema error each: several pipe buffers of report, and past a 256 KiB one. */
const BROKEN_OBJECTS = 900;
const LARGEST_EXPECTED_PIPE_BUFFER = 262_144;

let dir: string;
let config: string;

interface Ending {
  code: number | null;
  signal: NodeJS.Signals | null;
}

function start(argv: string[], stdout: 'pipe' | number) {
  const child = spawn(process.execPath, [RUN_JS, ...argv], {
    cwd: dir,
    env: childEnv({ NO_COLOR: '1', NODE_ENV: undefined }),
    stdio: ['ignore', stdout, 'pipe'],
  });
  let stderr = '';
  child.stderr!.setEncoding('utf8').on('data', (text: string) => {
    stderr += text;
  });
  // Node resumes, and so discards, a piped stdout nobody listens to once the
  // child exits. Listening keeps what did arrive, so a cut report is counted.
  child.stdout?.on('readable', () => {});
  const cap = setTimeout(() => child.kill('SIGKILL'), HARD_CAP_MS);
  const ended = new Promise<Ending>((done) => {
    child.once('close', () => clearTimeout(cap));
    child.once('exit', (code, signal) => done({ code, signal }));
  });
  return { stdout: child.stdout, ended, stderr: () => stderr };
}

/** The one line that differs between two runs of the same command. */
const withoutTimings = (report: string): string => report.replace(/\d+(\.\d+)?ms\b/g, 'N ms');

async function readSlowly(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk as Buffer);
    await sleep(READ_GAP_MS);
  }
  return Buffer.concat(chunks).toString('utf8');
}

let whole: string;
let wholeEnding: Ending;
let closedEnding: Ending;
let closedStderr: string;

/** `| head -1`: take something, then close the read end on the rest. */
async function runWithReaderThatCloses(): Promise<void> {
  const run = start(['validate', config], 'pipe');
  await new Promise((ready) => run.stdout!.once('readable', ready));
  run.stdout!.read(1);
  run.stdout!.destroy();
  closedEnding = await run.ended;
  closedStderr = run.stderr();
}

beforeAll(async () => {
  requireBuiltCli(RUN_JS_RESOLVES_FROM_DIST);
  dir = mkdtempSync(join(tmpdir(), 'os-piped-stdout-exit-'));
  const objects = Object.fromEntries(
    Array.from({ length: BROKEN_OBJECTS }, (_, i) => [`obj_${i}`, { name: `obj_${i}`, fields: { f: { type: 12345 } } }]),
  );
  config = writeDefineStackConfig(dir, { objects }, { strict: false });

  const file = join(dir, 'whole.txt');
  const fd = openSync(file, 'w');
  // Side by side: each is a whole CLI boot, and neither is timed.
  [wholeEnding] = await Promise.all([start(['validate', config], fd).ended, runWithReaderThatCloses()]);
  closeSync(fd);
  whole = readFileSync(file, 'utf8');
}, HARD_CAP_MS + 10_000);

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the published entry point, a failing command and a pipe', () => {
  it('delivers every byte of a report larger than the pipe to a slow reader', async () => {
    // The premise: a failed run whose report no pipe buffer can hold.
    expect(wholeEnding).toEqual({ code: 1, signal: null });
    expect(Buffer.byteLength(whole)).toBeGreaterThan(LARGEST_EXPECTED_PIPE_BUFFER);

    const run = start(['validate', config], 'pipe');
    // Hold from the first byte, not from the spawn: the boot is not the subject.
    await new Promise((ready) => run.stdout!.once('readable', ready));
    await Promise.race([run.ended, sleep(HOLD_MS)]);
    const report = await readSlowly(run.stdout!);

    // Lengths first: a cut report says how much arrived, not a 500 KB text diff.
    expect(withoutTimings(report).length).toBe(withoutTimings(whole).length);
    expect(withoutTimings(report)).toBe(withoutTimings(whole));
    expect(await run.ended).toEqual({ code: 1, signal: null });
  }, HARD_CAP_MS + 10_000);

  it('ends with the same exit code when the reader closes the pipe early', () => {
    // `signal: null` is the "never hangs" half: a hung child is killed at the cap.
    expect(closedEnding).toEqual({ code: 1, signal: null });
    expect(closedStderr).not.toContain('EPIPE');
  });

  it("keeps oclif's own exit code, and its message, when the error is the entry's to print", async () => {
    // 2, not 1: a status this CLI's commands never pick, so it can only have come through `handle()`.
    const run = start(['no-such-command'], 'pipe');
    run.stdout!.resume();
    expect(await run.ended).toEqual({ code: 2, signal: null });
    expect(run.stderr()).toContain('no-such-command not found');
  }, HARD_CAP_MS + 10_000);
});
