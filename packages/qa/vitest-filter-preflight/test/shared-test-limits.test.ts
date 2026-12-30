// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The shared time limits and the `[slow-wait]` report of `vitest.preset.mts`
 * (#47099), read off real vitest runs.
 *
 * `scripts/check-console-intercept-disarm.mjs` holds that every package config
 * under `packages/` takes them. This file holds that taking them does something:
 * a case past vitest's own 5 s passes and prints one line, a fast one prints none,
 * and a case that never ends still fails at the limit in force.
 *
 * The probes under `fixtures/shared-test-limits/` are no `*.test.ts`, so this
 * package's own run does not collect them. Both children are spawned once, at
 * module top and side by side: the slow probe waits 5.3 s, and no case here is
 * clocked for it.
 */

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SHARED_TEST_LIMITS, withSharedTestLimits } from '../../../../vitest.preset.mjs';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'shared-test-limits');
const VITEST_ENTRY = resolve(dirname(createRequire(import.meta.url).resolve('vitest/package.json')), 'vitest.mjs');

/** Kills a child that hangs; not a budget for a healthy one (about 7 s). */
const CHILD_LIVENESS_TIMEOUT_MS = 120_000;

function runVitest(config: string): Promise<{ status: number | null; output: string }> {
  // The runner's own state must not reach a nested vitest: see `childEnv` in
  // `config-wiring-sweep.test.ts`. Nor GitHub's: under it the run that fails on
  // purpose would write itself into the job summary. No colour, for plain text.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key !== 'TEST' && key !== 'VITEST' && !/^(VITEST|GITHUB)_/.test(key)),
  );
  return new Promise((done) => {
    const child = spawn(process.execPath, [VITEST_ENTRY, 'run', '--config', config], {
      cwd: FIXTURES,
      env: { ...env, NO_COLOR: '1', FORCE_COLOR: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: CHILD_LIVENESS_TIMEOUT_MS,
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', (error) => done({ status: null, output: String(error) }));
    child.on('close', (status) => done({ status, output }));
  });
}

const slowWaitLines = (output: string) => output.split('\n').filter((line) => line.startsWith('[slow-wait]'));
const ONE_LINE = /^\[slow-wait\] vitest-test \d+ms \(old limit 5000ms\): slow\.probe\.ts > slow case outlives the 5 s vitest allows by itself$/;

const [plain, projects] = await Promise.all([runVitest('plain.config.ts'), runVitest('projects.config.ts')]);

describe('a package config with no limit of its own', () => {
  it('passes a case that takes longer than 5 s, and prints one line that names file and case', () => {
    expect(plain.status, plain.output).toBe(0);
    expect(slowWaitLines(plain.output)).toEqual([expect.stringMatching(ONE_LINE)]);
  });
});

describe('a config with inline projects', () => {
  it('gives the shared limits to a project that inherits nothing, and still prints one line', () => {
    expect(projects.output).toMatch(/2 passed/);
    expect(slowWaitLines(projects.output)).toEqual([expect.stringMatching(ONE_LINE)]);
  });

  it('keeps the lower limit the root chose for a project that extends it: a case that never ends fails there', () => {
    expect(projects.status, projects.output).toBe(1);
    expect(projects.output).toMatch(/1 failed/);
    expect(projects.output).toContain('Test timed out in 300ms');
  });
});

describe('withSharedTestLimits', () => {
  type Wrapped = { test: { testTimeout: number; hookTimeout: number }; plugins: { configureVitest(ctx: unknown): void }[] };
  const wrap = (test: object) => withSharedTestLimits({ test }) as unknown as Wrapped;

  it('keeps a limit the config sets, also a lower one, and fills in the other', () => {
    expect(wrap({ testTimeout: 10_000 }).test).toEqual({ testTimeout: 10_000, hookTimeout: SHARED_TEST_LIMITS.hookTimeout });
    expect(wrap({ hookTimeout: 1 }).test).toEqual({ testTimeout: SHARED_TEST_LIMITS.testTimeout, hookTimeout: 1 });
  });

  it('refuses a project entry whose settings it cannot see', () => {
    for (const entry of ['./packages/*', () => ({}), { extends: './other.config.ts', test: {} }]) {
      expect(() => wrap({ projects: [entry] })).toThrow(/must be an inline object/);
    }
  });

  it('reports the hooks of a file past 10 s, once per run however many projects add the reporter', () => {
    type FileReporter = { onTestModuleEnd(module: unknown): void };
    const reporters: FileReporter[] = [];
    const lines: string[] = [];
    const durations = new Map([
      ['file', { result: { duration: 10_900 } }],
      ['case', { result: { duration: 200 } }],
      ['quick-file', { result: { duration: 9_000 } }],
    ]);
    const vitest = { config: { reporters }, logger: { log: (line: string) => lines.push(line) }, state: { idMap: durations } };
    for (const { plugins } of [wrap({}), wrap({})]) plugins[0].configureVitest({ vitest });

    expect(reporters).toHaveLength(1);
    reporters[0].onTestModuleEnd({ id: 'file', relativeModuleId: 'a.test.ts', children: [{ id: 'case' }] });
    reporters[0].onTestModuleEnd({ id: 'quick-file', relativeModuleId: 'b.test.ts', children: [] });
    expect(lines).toEqual(['[slow-wait] vitest-hooks 10700ms (old limit 10000ms): a.test.ts > (file-level hooks)']);
  });
});
