// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 40 — spawns the real producer once per single-cause fixture: one `os start` boot (the supervisor and its `serve` child) with its requests, beside one refused `os serve` boot, both of the source entry; slowest of three local readings 24.7 s (no CI reading yet) x 1.25, rounded up to 40

/**
 * `os start --artifact <file>` in a directory with no project builds the mail,
 * push and analytics services from what the artifact declares.
 *
 * Measured before the fix, on one app: the boot from the project directory sent
 * as the app's own sender and answered its cube, the boot from the artifact sent
 * as `no-reply@objectstack.local` under the name "ObjectStack" and answered the
 * cube 404. With `push` required and no control plane it did not start at all,
 * although the artifact names the direct transport.
 *
 * One boot, each key read where a person meets it:
 *
 *   - `push`: the server starts. It requires `push` under `OS_CLOUD_URL=off`,
 *     where only the declared direct transport is accepted;
 *   - `email` and `appName`: the password-reset mail the server records;
 *   - `analyticsCubes`: the cube query.
 *
 * `sms` carries `retries` alone, which no request shows;
 * `default-host-service-settings.test.ts` in `packages/runtime` holds it.
 *
 * A second boot, through `OS_ARTIFACT_PATH`, requires `email` and names a
 * provider with no credential. That start used to run with the default provider
 * and deliver nothing; it must stop and name the variable.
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
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };

/** What `os build` writes for a stack that declares the keys. */
const ARTIFACT = {
  manifest: { id: 'com.example.mailer', namespace: 'mailer', version: '1.0.0', type: 'app', name: 'Mailer' },
  requires: ['push'],
  objects: [{
    name: 'mailer_note',
    label: 'Note',
    sharingModel: 'private',
    fields: { title: { type: 'text', label: 'Title' } },
  }],
  appName: 'Probe App',
  email: { provider: 'log', defaultFrom: { name: 'Probe', address: 'hello@probe.example' } },
  push: { transport: 'direct', fcm: { projectId: 'example-app', credentialRef: 'FCM_SERVICE_ACCOUNT' } },
  analyticsCubes: [{
    name: 'notes',
    title: 'Notes',
    sql: 'mailer_note',
    public: true,
    measures: { count: { label: 'Count', type: 'count', sql: '*' } },
    dimensions: { title: { label: 'Title', type: 'string', sql: 'title' } },
  }],
};

interface Answer { status: number; body: any }

let root = '';
let child: ChildProcess | undefined;
let output = '';
let base = '';
let mail: Record<string, any> | undefined;
let cubeQuery: Answer;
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

/** One request, as a browser on this server's own origin sends it. */
function ask(method: string, path: string, opts: { token?: string; body?: unknown } = {}): Promise<Answer> {
  return probeThroughChild(
    {
      child: child!,
      transcript: () => `\n--- child output ---\n${output.slice(-4000)}`,
      label: 'serve-artifact-service-settings',
      what: `${method} ${path}`,
    },
    async () => {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: {
          origin: base,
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
  root = mkdtempSync(join(tmpdir(), 'serve-artifact-services-'));
  const empty = join(root, 'empty');
  const home = join(root, 'home');
  const refusedDir = join(root, 'refused');
  for (const dir of [empty, home, refusedDir]) mkdirSync(dir);
  const artifactPath = join(root, 'objectstack.json');
  writeFileSync(artifactPath, JSON.stringify(ARTIFACT), 'utf8');
  const { push: _push, ...withoutPush } = ARTIFACT;
  const refusedArtifact = join(root, 'refused.json');
  writeFileSync(refusedArtifact, JSON.stringify({ ...withoutPush, requires: ['email'], email: { provider: 'resend' } }), 'utf8');

  [base, refused] = await Promise.all([
    start(artifactPath, empty, home),
    runServe(refusedDir, [], {
      waitFor: READY,
      env: {
        OS_CLOUD_URL: 'off',
        OS_ARTIFACT_URL: undefined,
        OS_ARTIFACT_PATH: refusedArtifact,
        OS_HOME: join(root, 'refused-home'),
        OS_EMAIL_PROVIDER: undefined,
        OS_EMAIL_API_KEY: undefined,
      },
    }),
  ]);

  const signIn = await ask('POST', '/api/v1/auth/sign-in/email', { body: ADMIN });
  if (signIn.status !== 200) throw new Error(`sign-in answered ${signIn.status}: ${JSON.stringify(signIn.body)}`);
  const { token } = signIn.body;
  cubeQuery = await ask('POST', '/api/v1/analytics/query', { token, body: { cube: 'notes', measures: ['notes.count'] } });

  const reset = await ask('POST', '/api/v1/auth/request-password-reset', { body: { email: ADMIN.email } });
  if (reset.status !== 200) throw new Error(`the reset request answered ${reset.status}: ${JSON.stringify(reset.body)}`);
  // The mail is sent after the answer.
  for (let i = 0; i < 40 && !mail; i++) {
    const listed = await ask('GET', '/api/v1/data/sys_identity_email', { token });
    if (listed.status !== 200) throw new Error(`sys_identity_email answered ${listed.status}: ${JSON.stringify(listed.body)}`);
    mail = (listed.body.data?.records ?? listed.body.records ?? [])[0];
    if (!mail) await new Promise((r) => setTimeout(r, 250));
  }
}, BOOT_TIMEOUT_MS + 60_000);

afterAll(async () => {
  await stop();
  if (root) rmSync(root, { recursive: true, force: true });
}, 30_000);

describe('a start from a built artifact alone builds the services from what it declares', () => {
  it('sends mail as the declared sender, under the declared app name', () => {
    expect(mail?.from_address).toContain('hello@probe.example');
    const text = JSON.stringify(mail);
    expect(text).toContain('Probe App');
    expect(text).not.toContain('ObjectStack');
  });

  it('answers the declared cube', () => {
    expect(cubeQuery.status).toBe(200);
    expect(cubeQuery.body.data.rows).toEqual([{ 'notes.count': 0 }]);
  });

  it('stops when a required mail provider has no credential, and names the variable', () => {
    const printed = refused.stdout + refused.stderr;
    expect(printed).toContain('OS_EMAIL_API_KEY');
    expect(printed).not.toMatch(READY);
    expect(refused.exitCode).toBe(1);
  });
});
