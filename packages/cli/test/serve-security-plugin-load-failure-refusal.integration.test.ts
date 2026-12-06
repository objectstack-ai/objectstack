// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 20 — spawns the real producer once per single-cause fixture: three boots of the built CLI (a config SecurityPlugin's constructor refuses, in production and under `--dev`, and a valid config in production), each differing only in the input under test; budget mirrors the sibling plugin-auth load-failure pin, no CI reading yet

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  childEnv,
  E2E_SECRET_KEY,
  KERNEL_ASSIGNED_PORT,
  requireBuiltCli,
  RUN_JS_RESOLVES_FROM_DIST,
} from './helpers/serve-process.js';

/**
 * On the `auth` tier `os serve` composes SecurityPlugin with AuthPlugin. Once
 * AuthPlugin has mounted, callers can authenticate, so a SecurityPlugin that
 * cannot be imported, constructed or registered refuses the boot — non-zero
 * exit, the plugin and its own error named, before the database is opened —
 * in every posture.
 *
 * The construction failure is real, not stubbed: a stack whose `isDefault`
 * permission set carries an MCP agent ceiling name is refused by
 * SecurityPlugin's constructor (the baseline every signed-in person holds never
 * names an agent ceiling set). The control leg is what makes that config the
 * cause: the same boot with an ordinary `isDefault` set reaches ready with
 * Security among the mounted plugins.
 *
 * Spawned through `bin/run.js` with `NODE_ENV` unset, the only shape that
 * reaches production posture (see `serve-no-auth-secret-refusal`'s header).
 */

const READY_BANNER_TAIL = /Press Ctrl\+C to stop/;
const HERE = resolve(fileURLToPath(import.meta.url), '..');
const CLI = resolve(HERE, '../bin/run.js');

const stackWithDefaultSet = (name: string) =>
  'export default {\n'
  + `  permissions: [{ name: '${name}', label: 'Default profile', isDefault: true, objects: {} }],\n`
  + '};\n';

const REFUSAL_TEXT = 'SecurityPlugin (@objectstack/plugin-security) is composed with AuthPlugin';
/** SecurityPlugin's own sentence for the refused baseline — the framework writes none of it. */
const CONSTRUCT_CAUSE = "The SecurityPlugin option `fallbackPermissionSet`: 'mcp_agent_restricted' is the permission ceiling";
const SECRET = 'os-security-plugin-load-failure-leg-secret-not-a-real-credential';

type BootChild = ChildProcessByStdio<null, Readable, Readable>;

const children: BootChild[] = [];
let root: string;

interface Outcome {
  output: string;
  exitCode: number | null;
}

interface Leg {
  fixtureDir: string;
  databaseFile: string;
  args?: string[];
}

/** Boot until the ready banner (returns `exitCode: null`) or until the process exits. */
async function boot({ fixtureDir, databaseFile, args = [] }: Leg): Promise<Outcome> {
  const child = spawn(
    process.execPath,
    [CLI, 'serve', 'objectstack.config.ts', '--port', KERNEL_ASSIGNED_PORT, ...args],
    {
      cwd: fixtureDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      // `childEnv`, never a bare `...process.env` — see its header (commit 1ddda1d00).
      env: childEnv({
        NO_COLOR: '1',
        OS_DATABASE_URL: `file:${databaseFile}`,
        OS_LOG_LEVEL: '',
        OS_DISABLE_CONSOLE: '1',
        OS_SECRET_KEY: E2E_SECRET_KEY,
        // Every leg has the secret, so AuthPlugin is composed and mounts.
        OS_AUTH_SECRET: SECRET,
        AUTH_SECRET: undefined,
        BETTER_AUTH_SECRET: undefined,
        OS_MIGRATE_AND_EXIT: undefined,
        // Production posture — see the header. The `--dev` leg reaches
        // development through the flag.
        NODE_ENV: undefined,
      }),
    },
  ) as BootChild;
  children.push(child);

  let output = '';
  return new Promise<Outcome>((done, fail) => {
    const timer = setTimeout(() => {
      fail(new Error(`serve neither refused nor reached ready\n${output}`));
    }, 150_000);
    const onData = (d: unknown) => {
      output += String(d);
      if (READY_BANNER_TAIL.test(output)) {
        clearTimeout(timer);
        done({ output, exitCode: null });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => {
      clearTimeout(timer);
      done({ output, exitCode: code });
    });
  });
}

/** A refused leg: non-zero exit, no banner, the plugin and its error named, nothing written. */
async function expectRefused(leg: Leg): Promise<void> {
  const { output, exitCode } = await boot(leg);
  expect(exitCode, `the boot was not refused\n${output}`).not.toBeNull();
  expect(exitCode).not.toBe(0);
  expect(output).not.toMatch(READY_BANNER_TAIL);
  expect(output).toContain(REFUSAL_TEXT);
  expect(output).toContain('The SecurityPlugin error: ');
  expect(output).toContain(CONSTRUCT_CAUSE);
  expect(existsSync(leg.databaseFile), `the refused boot opened its database\n${output}`).toBe(false);
}

function fixture(name: string, config: string): string {
  const dir = join(root, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'objectstack.config.ts'), config, 'utf8');
  return dir;
}

let refusedDir: string;
let validDir: string;

beforeAll(() => {
  requireBuiltCli(RUN_JS_RESOLVES_FROM_DIST);
  root = mkdtempSync(join(tmpdir(), 'os-security-plugin-load-failure-'));
  refusedDir = fixture('agent-ceiling-default', stackWithDefaultSet('mcp_agent_restricted'));
  validDir = fixture('ordinary-default', stackWithDefaultSet('app_member_profile'));
});

afterAll(() => {
  for (const child of children) {
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
  }
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('os serve — on the auth tier, a SecurityPlugin that fails to construct refuses the boot', () => {
  it('refuses a production boot before the kernel starts, naming the plugin and its error', async () => {
    await expectRefused({ fixtureDir: refusedDir, databaseFile: join(root, 'refused-prod.db'), args: ['--no-server'] });
  }, 240_000);

  it('refuses a --dev boot the same way — the pair is required in every posture', async () => {
    await expectRefused({ fixtureDir: refusedDir, databaseFile: join(root, 'refused-dev.db'), args: ['--dev', '--no-server'] });
  }, 240_000);

  it('control: an ordinary isDefault permission set boots with Security mounted', async () => {
    const leg = { fixtureDir: validDir, databaseFile: join(root, 'valid-prod.db'), args: ['--no-server'] };
    const { output, exitCode } = await boot(leg);
    expect(exitCode, `the control leg exited\n${output}`).toBeNull();
    expect(output).not.toContain(REFUSAL_TEXT);
    // The banner's mounted-plugin list (`trackPlugin`), comma-separated.
    expect(output).toMatch(/(?:^|\s|, )Security(?:,|\s*$)/m);
    expect(existsSync(leg.databaseFile), `the control leg never opened its database\n${output}`).toBe(true);
  }, 240_000);
});
