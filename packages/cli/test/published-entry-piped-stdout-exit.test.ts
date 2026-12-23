// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 70 — spawns the real producer once per single-cause fixture: nine runs of the built CLI, each a distinct (command, ending, reader) triple, two of which must outlast the entry's own 10 s bound; local card-container reading 53.93 s (no CI reading yet)

/**
 * A command delivers its whole report to a pipe, however it ends.
 *
 * A write to a pipe is asynchronous, so whatever the pipe had not taken when
 * the process exits is dropped, and nothing says the report was cut. Three ways
 * to end, each with a real report of several hundred KB from `console.log`:
 *
 *   - `os validate` over broken objects throws `this.exit(1)`, which oclif's
 *     `handle()` turns into `process.exit()`;
 *   - `os lint` in text mode over the same objects calls `process.exit(1)`
 *     itself, inside a `try` whose `catch` prints;
 *   - `os lint` over objects that only draw suggestions succeeds, and used to
 *     have 10 seconds in TOTAL to be read, not since the last progress.
 *
 * The same run with stdout on a FILE, which Node writes synchronously, is what
 * "every byte" is compared to.
 *
 * ## What the reader's hold does, and why a loaded runner cannot redden it
 *
 * The pipe case leaves the report unread until the child has exited or
 * `HOLD_MS` has passed. An entry that drops its queue exits inside the hold and
 * leaves at most one pipe buffer behind, whatever the speed of the box. An entry
 * that delivers is waiting, and gets read. Load can only make the hold too short
 * to catch the defect; it cannot fail a correct entry, because the entry's own
 * bound is a reader that takes nothing for many times longer than the hold. The
 * same holds between two reads of the slow success: `SLOW_GAP_MS`, against 10 s.
 */

import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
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

/** The slow success: a total past the 10 s it used to be cut at, one pipe buffer per gap. */
const SLOW_TOTAL_MS = 12_000;
const SLOW_GAP_MS = 500;
/** More than a reader at that pace and the pipe can take in that total. */
const LONG_NAME = 'x'.repeat(5_000);
const SUGGESTED_OBJECTS = 400;

/** One schema error each: several pipe buffers of report, and past a 256 KiB one. */
const BROKEN_OBJECTS = 900;
const LARGEST_EXPECTED_PIPE_BUFFER = 262_144;

let dir: string;
let config: string;
/** A project `os lint` passes, with one long suggestion per object. */
let soundConfig: string;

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

async function readSlowly(stream: Readable, gap: () => number = () => READ_GAP_MS): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk as Buffer);
    await sleep(gap());
  }
  return Buffer.concat(chunks).toString('utf8');
}

interface Whole {
  text: string;
  ending: Ending;
}

let validated: Whole;
let linted: Whole;
let sound: Whole;
let closedEnding: Ending;
let closedStderr: string;

/** The run every piped one is compared to. */
async function runToFile(argv: string[], name: string): Promise<Whole> {
  const file = join(dir, name);
  const fd = openSync(file, 'w');
  const ending = await start(argv, fd).ended;
  closeSync(fd);
  return { text: readFileSync(file, 'utf8'), ending };
}

/** Lengths first: a cut report says how much arrived, not a 500 KB text diff. */
function expectWhole(report: string, whole: Whole): void {
  expect(withoutTimings(report).length).toBe(withoutTimings(whole.text).length);
  expect(withoutTimings(report)).toBe(withoutTimings(whole.text));
}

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

  mkdirSync(join(dir, 'sound'));
  soundConfig = writeDefineStackConfig(join(dir, 'sound'), {
    objects: Object.fromEntries(
      Array.from({ length: SUGGESTED_OBJECTS }, (_, i) => `obj_${i}_${LONG_NAME}`).map((name) => [
        name,
        { name, label: 'O', sharingModel: 'private', fields: { f: { type: 'text', label: 'F' } } },
      ]),
    ),
  }, { strict: false });

  // Side by side: each is a whole CLI boot, and none is timed.
  [validated, linted, sound] = await Promise.all([
    runToFile(['validate', config], 'validated.txt'),
    runToFile(['lint', config], 'linted.txt'),
    runToFile(['lint', soundConfig], 'sound.txt'),
    runWithReaderThatCloses(),
  ]);
}, HARD_CAP_MS + 10_000);

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the published entry point, a finished command and a pipe', () => {
  it.each([
    ['throws its exit', 'validate', () => validated],
    ['calls process.exit() itself', 'lint', () => linted],
  ])('delivers every byte to a slow reader when the command %s', async (_how, command, expected) => {
    const whole = expected();
    // The premise: a failed run whose report no pipe buffer can hold.
    expect(whole.ending).toEqual({ code: 1, signal: null });
    expect(Buffer.byteLength(whole.text)).toBeGreaterThan(LARGEST_EXPECTED_PIPE_BUFFER);

    const run = start([command, config], 'pipe');
    // Hold from the first byte, not from the spawn: the boot is not the subject.
    await new Promise((ready) => run.stdout!.once('readable', ready));
    await Promise.race([run.ended, sleep(HOLD_MS)]);
    const report = await readSlowly(run.stdout!);

    expectWhole(report, whole);
    expect(await run.ended).toEqual({ code: 1, signal: null });
  }, HARD_CAP_MS + 10_000);

  // Side by side: both wait out more than 10 seconds and use next to no CPU.
  it.concurrent('delivers every byte of a success to a reader that takes longer than 10 seconds', async () => {
    expect(sound.ending).toEqual({ code: 0, signal: null });

    const run = start(['lint', soundConfig], 'pipe');
    await new Promise((ready) => run.stdout!.once('readable', ready));
    const slowUntil = performance.now() + SLOW_TOTAL_MS;
    const report = await readSlowly(run.stdout!, () => (performance.now() < slowUntil ? SLOW_GAP_MS : 0));

    expectWhole(report, sound);
    expect(await run.ended).toEqual({ code: 0, signal: null });
    expect(run.stderr()).toBe('');
  }, HARD_CAP_MS + 10_000);

  it.concurrent('gives up on a reader that takes nothing', async () => {
    // Nothing reads: only the entry's own bound can end these before the cap,
    // whose SIGKILL would show as a signal.
    const runs = [start(['lint', config], 'pipe'), start(['lint', soundConfig], 'pipe')];
    const [exitedItself, succeeded] = await Promise.all(runs.map((run) => run.ended));

    expect(exitedItself).toEqual({ code: 1, signal: null });
    // Not a success: the output did not arrive, and stderr says so.
    expect(succeeded).toEqual({ code: 1, signal: null });
    expect(runs[1]!.stderr()).not.toBe('');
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
