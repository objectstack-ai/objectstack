// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 30 — spawns the real producer once per single-cause fixture: one `os start` boot (the supervisor and its `serve` child) with its requests, beside one refused `os serve` boot, both of the source entry; slowest of three local readings 23.0 s (no CI reading yet) x 1.25, rounded up

/**
 * `os start --artifact <file>` in a directory with no project puts the
 * artifact's `server` block in force.
 *
 * Measured before the fix, same artifact and same request: the boot from the
 * project directory judged the forwarded client address, the boot from an
 * empty directory judged `127.0.0.1` (the proxy), and no request was ever
 * metered, whatever `server.security.rateLimit` said. Nothing in the log named
 * the block. So everybody behind the proxy shared one sign-in limit, and the
 * IP allow-list and the login audit read the proxy's address.
 *
 * One boot, both keys, each read at its own consumer:
 *
 *   - `trustProxy` at the auth plugin, through the address the server answers
 *     an administrator with (`GET /auth/admin/client-address`);
 *   - `security.rateLimit` at the dispatcher, through an anonymous caller that
 *     spends its budget, and a second address behind the same proxy that keeps
 *     its own. That second half is `trustProxy` at the dispatcher.
 *
 * A second boot reads the same door with a block the platform refuses: the bare
 * `trustProxy: true` names no proxy, so that start must stop and say so. It was
 * ignored while the block was not read.
 *
 * The test is the proxy: it connects from the loopback address and sets
 * `X-Forwarded-For`. The supervisor and its `serve` child are the source
 * entry, whose development posture seeds the administrator.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CLI,
  childEnv,
  E2E_SECRET_KEY,
  KERNEL_ASSIGNED_PORT,
  probeThroughChild,
  readKernelAssignedPort,
  runServe,
  type ServeRun,
} from './helpers/serve-process.js';

const READY = /Press Ctrl\+C to stop/;
const BOOT_TIMEOUT_MS = 180_000;
/** Requests one caller may send; the window is longer than the test, so nothing refills. */
const BUDGET = 20;

const ADMIN_ADDRESS = '10.77.0.5';
const SPENT_ADDRESS = '10.77.0.6';
const FRESH_ADDRESS = '10.77.0.7';

/** What `os build` writes for a stack that declares the block. */
const ARTIFACT = {
  manifest: { id: 'com.example.proxied', namespace: 'proxied', version: '1.0.0', type: 'app', name: 'Proxied' },
  objects: [{
    name: 'proxied_note',
    label: 'Note',
    sharingModel: 'private',
    fields: { title: { type: 'text', label: 'Title' } },
  }],
  server: {
    trustProxy: { networks: ['127.0.0.1', '::1'], header: 'x-forwarded-for' },
    security: { rateLimit: { enabled: true, windowMs: 3_600_000, maxRequests: BUDGET } },
  },
};

interface Answer { status: number; body: any }

let root = '';
let child: ChildProcess | undefined;
let output = '';
let base = '';
let address: Answer;
let spent: number[] = [];
let fresh: Answer;
let refused: ServeRun;

function start(artifactPath: string, cwd: string, home: string): Promise<string> {
  return new Promise((done, fail) => {
    const proc = spawn(process.execPath, [CLI, 'start', '-p', KERNEL_ASSIGNED_PORT, '--artifact', artifactPath], {
      cwd,
      env: childEnv({
        NO_COLOR: '1',
        OS_CLOUD_URL: 'off',
        OS_LOG_LEVEL: 'warn',
        OS_SECRET_KEY: E2E_SECRET_KEY,
        OS_DISABLE_CONSOLE: '1',
        OS_DATABASE_URL: ':memory:',
        OS_HOME: home,
        OS_ARTIFACT_URL: undefined,
        OS_ARTIFACT_PATH: undefined,
        NODE_ENV: undefined,
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
      // Own process group: the supervisor runs a `serve` grandchild.
      detached: true,
    });
    child = proc;
    const timer = setTimeout(() => fail(new Error(`os start never printed ${READY}\n${output.slice(-4000)}`)), BOOT_TIMEOUT_MS);
    const onData = (chunk: unknown) => {
      output += String(chunk);
      if (!READY.test(output)) return;
      clearTimeout(timer);
      const port = readKernelAssignedPort(output, 'os start');
      if (port instanceof Error) fail(port);
      else done(`http://localhost:${port}`);
    };
    proc.stdout?.on('data', onData);
    proc.stderr?.on('data', onData);
    proc.on('exit', (code) => {
      clearTimeout(timer);
      fail(new Error(`os start exited ${String(code)} before ${READY}\n${output.slice(-4000)}`));
    });
  });
}

async function stop(): Promise<void> {
  const proc = child;
  if (!proc || proc.pid === undefined || proc.exitCode !== null || proc.signalCode !== null) return;
  await new Promise<void>((done) => {
    const force = setTimeout(() => {
      try { process.kill(-proc.pid!, 'SIGKILL'); } catch { /* group already gone */ }
      done();
    }, 15_000);
    proc.once('exit', () => { clearTimeout(force); done(); });
    try { process.kill(-proc.pid!, 'SIGTERM'); } catch { clearTimeout(force); done(); }
  });
}

/** One request as the proxy sends it: from loopback, the client's address in `X-Forwarded-For`. */
function forwarded(client: string, method: string, path: string, opts: { token?: string; body?: unknown } = {}): Promise<Answer> {
  return probeThroughChild(
    {
      child: child!,
      transcript: () => `\n--- child output ---\n${output.slice(-4000)}`,
      label: 'serve-artifact-server-block',
      what: `${method} ${path}`,
    },
    async () => {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: {
          origin: base,
          'x-forwarded-for': client,
          ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        },
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      });
      const text = await res.text();
      let body: unknown = text;
      try { body = JSON.parse(text); } catch { /* keep the text */ }
      return { status: res.status, body };
    },
  );
}

// The boot and every exchange run here; a clocked case only reads what it recorded.
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'serve-artifact-server-'));
  const empty = join(root, 'empty');
  const home = join(root, 'home');
  mkdirSync(empty);
  mkdirSync(home);
  const artifactPath = join(root, 'objectstack.json');
  writeFileSync(artifactPath, JSON.stringify(ARTIFACT), 'utf8');

  const refusedDir = join(root, 'refused');
  mkdirSync(refusedDir);
  const refusedArtifact = join(root, 'refused.json');
  writeFileSync(refusedArtifact, JSON.stringify({ ...ARTIFACT, server: { trustProxy: true } }), 'utf8');

  [base, refused] = await Promise.all([
    start(artifactPath, empty, home),
    runServe(refusedDir, [], {
      waitFor: READY,
      env: { OS_CLOUD_URL: 'off', OS_ARTIFACT_URL: undefined, OS_ARTIFACT_PATH: refusedArtifact, OS_HOME: join(root, 'refused-home') },
    }),
  ]);

  const signIn = await forwarded(ADMIN_ADDRESS, 'POST', '/api/v1/auth/sign-in/email', {
    body: { email: 'admin@objectos.ai', password: 'admin123' },
  });
  if (signIn.status !== 200) throw new Error(`sign-in answered ${signIn.status}: ${JSON.stringify(signIn.body)}`);
  address = await forwarded(ADMIN_ADDRESS, 'GET', '/api/v1/auth/admin/client-address', { token: signIn.body.token });

  for (let i = 0; i < BUDGET + 1; i++) {
    spent.push((await forwarded(SPENT_ADDRESS, 'GET', '/api/v1/discovery')).status);
  }
  fresh = await forwarded(FRESH_ADDRESS, 'GET', '/api/v1/discovery');
}, BOOT_TIMEOUT_MS + 60_000);

afterAll(async () => {
  await stop();
  if (root) rmSync(root, { recursive: true, force: true });
}, 30_000);

describe('`os start --artifact` with no project puts the artifact\'s `server` block in force', () => {
  it('judges a caller by the address its declared proxy forwards', () => {
    expect(address.status).toBe(200);
    expect(address.body.data).toEqual({ clientAddress: ADMIN_ADDRESS, trustProxy: true });
  });

  it('arms the declared inbound budget', () => {
    expect(spent).toEqual([...Array<number>(BUDGET).fill(200), 429]);
  });

  it('meters each client behind the proxy on its own', () => {
    expect(fresh.status).toBe(200);
  });

  it('stops the start on a `trustProxy` that names no proxy, and says what to write', () => {
    const printed = refused.stdout + refused.stderr;
    expect(printed).toContain('[server.trustProxy] `true` is refused');
    expect(printed).toContain('{ networks: [');
    expect(printed).not.toMatch(READY);
    expect(refused.exitCode).toBe(1);
  });
});
