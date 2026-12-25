// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 20 — spawns the real producer once per single-cause fixture: two `os verify` spawns at the same time in one beforeAll, one per fixture (an app without a fault, the same app with a refusal nobody declared); local reading 13.61 s (vitest tests time) on a shared 4-vCPU container, no CI reading yet, x 1.25, rounded up

/**
 * PIN — `os verify` runs an app whose objects live only in `packages[]`, with
 * no top-level `manifest` (#45221).
 *
 * The boot took such an app for an empty environment, so every create answered
 * 404 "Object … is not registered" and the run always ended with exit 1.
 *
 *  - **sound** — two packages, one object each. The run passes, and both
 *    objects are verified.
 *  - **faulty** — the same app, and a hook of the second package that refuses
 *    a create with nothing declared. The run fails, for that object alone.
 *
 * What the boot loads, and which package names the app, is pinned in
 * `@objectstack/runtime` (`app-plugin.packages-without-manifest.test.ts`).
 * Spawned here rather than run in-process: the exit status is the contract a
 * CI gate reads.
 */

import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLI, childEnv } from './helpers/serve-process.js';
import { writeDefineStackConfig } from './helpers/define-stack-fixture.js';

const CONFIG = 'objectstack.config.mjs';

const entry = (id: string, type: string, object: string, more: Record<string, unknown> = {}) => ({
  manifest: {
    id, name: id, namespace: 'vpo', version: '1.0.0', type, engines: { protocol: '^19' },
    objects: [{
      name: object, label: object, pluralLabel: object, sharingModel: 'public_read_write',
      fields: { title: { type: 'text', label: 'Title', required: true } },
    }],
    ...more,
  },
});

const APP = entry('com.example.vpo.app', 'app', 'vpo_account');
const SOUND = { packages: [APP, entry('com.example.vpo.orders', 'module', 'vpo_order')] };
const FAULTY = {
  packages: [APP, entry('com.example.vpo.orders', 'module', 'vpo_order', {
    hooks: [{
      name: 'vpo_order_gate', label: 'Order gate', object: 'vpo_order', events: ['beforeInsert'],
      body: { language: 'js', source: "throw new Error('no');", capabilities: [] },
    }],
  })],
};

type Run = { status: number | null; report: any; output: string };

function verify(appDir: string): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, 'verify', '--app', join(appDir, CONFIG), '--json'], {
      cwd: appDir,
      env: childEnv({ NO_COLOR: '1' }),
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (status) => {
      const output = `${stdout}\n${stderr}`;
      try {
        resolve({ status, report: JSON.parse(stdout), output });
      } catch {
        reject(new Error(`os verify --json printed no JSON document (exit ${status}):\n${output}`));
      }
    });
  });
}

const statuses = (run: Run) => Object.fromEntries(run.report.crud.results.map((r: any) => [r.object, r.status]));

describe('os verify runs an app whose objects live only in packages[] (#45221)', () => {
  const dirs: string[] = [];
  let sound: Run;
  let faulty: Run;

  beforeAll(async () => {
    for (const stack of [SOUND, FAULTY]) {
      const dir = mkdtempSync(join(tmpdir(), 'os-verify-packages-only-'));
      dirs.push(dir);
      writeDefineStackConfig(dir, stack, { file: CONFIG });
    }
    [sound, faulty] = await Promise.all(dirs.map(verify)) as [Run, Run];
  }, 360_000);

  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('sound: exit 0, with the object of each package verified', () => {
    expect(sound.status, sound.output).toBe(0);
    expect(statuses(sound)).toEqual({ vpo_account: 'verified', vpo_order: 'verified' });
    expect(sound.report.hardFailures).toBe(0);
  });

  it('faulty: exit 1, for the one refusal nobody declared', () => {
    expect(faulty.status, faulty.output).toBe(1);
    expect(statuses(faulty)).toEqual({ vpo_account: 'verified', vpo_order: 'create-failed' });
    expect(faulty.report.hardFailures).toBe(1);
  });
});
