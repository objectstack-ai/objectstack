// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47293 — `os login` in a terminal, on a server whose browser
 * sign-in for the CLI is off (`features.deviceAuthorization: false`, the
 * default), asks for the email and the password instead of ending in
 * "Device request failed (404): Not Found".
 *
 * Each run is the real command in a real child process on a pseudo-terminal
 * (`script(1)`), because the browser flow is taken only where stdin is a TTY.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv } from './helpers/serve-process.js';

const CLI = resolve(fileURLToPath(import.meta.url), '../../bin/run-dev.js');
const DEVICE_REFUSED = 'Device request failed (404): Not Found';

interface Run {
  code: number;
  /** All that the terminal showed. */
  screen: string;
  /** Every request the server got, as `METHOD path`. */
  asked: string[];
  /** The bodies `sign-in/email` got. */
  signIns: Array<{ email?: string; password?: string }>;
  /** The stored sign-in, `null` when none was written. */
  stored: Record<string, unknown> | null;
}

/** One `os login` in a terminal against a server that refuses the device request and answers `/auth/config` with `config`. */
async function loginInTerminal(config: { status: number; body: string }, args = ''): Promise<Run> {
  const dir = mkdtempSync(join(tmpdir(), 'os-login-47293-'));
  const home = join(dir, 'home');
  const asked: string[] = [];
  const signIns: Run['signIns'] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const { pathname } = new URL(req.url ?? '/', 'http://placeholder');
      asked.push(`${req.method} ${pathname}`);
      if (pathname === '/api/v1/auth/config') {
        res.writeHead(config.status, { 'Content-Type': 'application/json' });
        return res.end(config.body);
      }
      if (pathname === '/api/v1/auth/sign-in/email') {
        signIns.push(JSON.parse(body || '{}') as Run['signIns'][number]);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ token: 'TOKEN-47293', user: { id: 'usr_47293', email: 'dev@example.com' } }));
      }
      res.writeHead(404);
      res.end();
    });
  });
  const port = await new Promise<number>((done) => {
    server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port));
  });

  try {
    let screen = '';
    const code = await new Promise<number>((done, fail) => {
      const child = spawn(
        'script',
        // -q quiet, -e propagate the child's exit status, -c the command.
        ['-qec', `'${process.execPath}' '${CLI}' login --no-browser --url 'http://127.0.0.1:${port}' ${args}`, '/dev/null'],
        { stdio: ['pipe', 'pipe', 'pipe'], env: childEnv({ HOME: home, NO_COLOR: '1' }) },
      );
      child.on('error', fail);
      const answers = [
        { when: 'Email: ', send: 'dev@example.com\r' },
        { when: 'Password: ', send: 'secret\r' },
      ];
      child.stdout.on('data', (b: Buffer) => {
        screen += b.toString();
        while (answers.length > 0 && screen.includes(answers[0]!.when)) child.stdin.write(answers.shift()!.send);
      });
      child.on('close', (exit) => done(exit ?? -1));
    });
    const file = join(home, '.objectstack', 'credentials.json');
    const stored = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf-8')) as Record<string, unknown>) : null;
    return { code, screen, asked, signIns, stored };
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
    rmSync(dir, { recursive: true, force: true });
  }
}

const configOf = (deviceAuthorization: boolean, passwordSignIn = true) => ({
  status: 200,
  body: JSON.stringify({ success: true, data: { emailPassword: { enabled: passwordSignIn }, features: { deviceAuthorization } } }),
});

describe('os login in a terminal, on a server that refuses the device request (objectstack#47293)', () => {
  let off: Run;
  let offJson: Run;
  let offNoPassword: Run;
  let on: Run;
  let stranger: Run;

  beforeAll(async () => {
    // Together: each run owns its port and its HOME, and none is timed.
    [off, offJson, offNoPassword, on, stranger] = await Promise.all([
      loginInTerminal(configOf(false)),
      loginInTerminal(configOf(false), '--json'),
      loginInTerminal(configOf(false, false)),
      loginInTerminal(configOf(true)),
      loginInTerminal({ status: 200, body: '<!doctype html><title>Some other site</title>' }),
    ]);
  }, 300_000);

  it('says that the server has no browser sign-in, asks for both credentials, and signs in', () => {
    expect(off.code, off.screen).toBe(0);
    expect(off.screen).toContain('This server does not offer sign-in through the browser. Enter your email and password.');
    expect(off.screen).not.toContain('Device request failed');
    expect(off.signIns).toEqual([expect.objectContaining({ email: 'dev@example.com', password: 'secret' })]);
    expect(off.screen).not.toContain('secret');
    expect(off.stored).toMatchObject({ token: 'TOKEN-47293', email: 'dev@example.com', userId: 'usr_47293' });
  });

  it('--json asks nothing: one record that names the two flags, exit 1', () => {
    expect(offJson.code, offJson.screen).toBe(1);
    const lines = offJson.screen.split(/\r?\n/).filter((line) => line.length > 0);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual({
      success: false,
      error: 'This server does not offer sign-in through the browser. Pass --email and --password.',
    });
    expect(offJson.signIns).toEqual([]);
  });

  it('asks for no password where the server takes none', () => {
    expect(offNoPassword.code, offNoPassword.screen).toBe(1);
    expect(offNoPassword.screen).toContain('are both off');
    expect(offNoPassword.screen).not.toContain('Password: ');
    expect(offNoPassword.signIns).toEqual([]);
  });

  it.each([
    ['a server that has the device flow and refused this request', () => on],
    ['an address that is no ObjectStack server', () => stranger],
  ])('%s: the refusal is shown as before, and no password is asked for', (_name, run) => {
    expect(run().code, run().screen).toBe(1);
    expect(run().screen).toContain(DEVICE_REFUSED);
    expect(run().screen).not.toContain('Email: ');
    expect(run().asked).toEqual(['POST /api/v1/auth/device/code', 'GET /api/v1/auth/config']);
  });
});
