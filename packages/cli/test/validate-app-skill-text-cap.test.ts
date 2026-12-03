// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [cloud ADR-0118 D5] `os validate` and `os build` refuse an app whose skills
 * on the `ask` surface add up to more than `PACKAGE_SKILL_TEXT_CAP`, and the
 * row names the app's total and the cap; `os build` writes nothing. A stack
 * at the cap validates.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKAGE_SKILL_TEXT_CAP, packageSkillTextLength } from '@objectstack/spec/ai';
import { childEnv } from './helpers/serve-process.js';
import { defineStackSource, linkSpec } from './helpers/define-stack-fixture.js';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const CLI = resolve(HERE, '../bin/run-dev.js');
/** A cold spawn of the CLI source entry runs well past vitest's 5 s default. */
const SPAWN_TIMEOUT_MS = 120_000;
const ARTIFACT = join('dist', 'objectstack.json');
const APP = 'com.example.skill-cap';

interface Run { code: number; stdout: string; stderr: string }

function runCli(args: string[], cwd: string): Promise<Run> {
  return new Promise((done) => {
    execFile(process.execPath, [CLI, ...args], { cwd, maxBuffer: 16 * 1024 * 1024, env: childEnv({ NO_COLOR: '1' }) },
      (err, stdout, stderr) => done({
        code: err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : 1) : 0,
        stdout: String(stdout),
        stderr: String(stderr),
      }));
  });
}

function payloadOf(run: Run, label: string): Record<string, any> {
  try {
    return JSON.parse(run.stdout) as Record<string, any>;
  } catch {
    throw new Error(`${label}: stdout was not one JSON document (exit ${run.code})\n${run.stdout}\n${run.stderr}`);
  }
}

/** A skill whose composed section is `size` characters long. */
function skillOf(name: string, size: number) {
  const base = { name, label: 'Skill', tools: [] as string[] };
  return { ...base, instructions: 'x'.repeat(size - packageSkillTextLength(base) - 1) };
}

const stackOf = (sizes: number[]) => ({
  manifest: { id: APP, name: 'skill_cap', version: '1.0.0', type: 'app' },
  skills: sizes.map((size, i) => skillOf(`cap_skill_${i}`, size)),
});

const dirs: Record<string, string> = {};
let root = '';

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-validate-skill-text-cap-'));
  const make = (label: string, s: Record<string, unknown>) => {
    const dir = join(root, label);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'objectstack.config.ts'), defineStackSource(s));
    linkSpec(dir);
    dirs[label] = dir;
  };
  make('over-validate', stackOf([5000, 3520]));
  make('over-build', stackOf([5000, 3520]));
  make('at-cap', stackOf([5000, 3000]));
});

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('app skill text cap — os validate and os build', () => {
  it('os validate --json exits 1 with one row naming the app, its total and the cap', async () => {
    const run = await runCli(['validate', '--json'], dirs['over-validate']);
    const payload = payloadOf(run, 'validate --json');
    expect(run.code).toBe(1);
    expect(payload.valid).toBe(false);
    expect(payload.errors.map((r: any) => [r.packageId, r.code, r.total, r.cap]))
      .toEqual([[APP, 'INVALID_METADATA', 8520, PACKAGE_SKILL_TEXT_CAP]]);
    expect(payload.errors[0].message).toContain('(8,520 / 8,000)');
  }, SPAWN_TIMEOUT_MS);

  it('os validate (text) names the total and the cap', async () => {
    const run = await runCli(['validate'], dirs['over-validate']);
    expect(run.code).toBe(1);
    expect(`${run.stdout}${run.stderr}`).toContain('binds 8,520 characters of skill text on the ask surface; the cap is 8,000');
  }, SPAWN_TIMEOUT_MS);

  it('os build --json exits 1 with the same row and writes no artifact', async () => {
    const dir = dirs['over-build'];
    const run = await runCli(['build', '--json'], dir);
    const payload = payloadOf(run, 'build --json');
    expect(run.code).toBe(1);
    expect(payload.success).toBe(false);
    expect(payload.errors.map((r: any) => [r.packageId, r.code, r.total])).toEqual([[APP, 'INVALID_METADATA', 8520]]);
    expect(existsSync(join(dir, ARTIFACT)), 'os build wrote an artifact over the cap').toBe(false);
  }, SPAWN_TIMEOUT_MS);

  it('CONTROL — an app exactly at the cap validates', async () => {
    const run = await runCli(['validate', '--json'], dirs['at-cap']);
    const payload = payloadOf(run, 'at-cap --json');
    expect(payload.valid, JSON.stringify(payload.errors)).toBe(true);
    expect(run.code).toBe(0);
  }, SPAWN_TIMEOUT_MS);
});
