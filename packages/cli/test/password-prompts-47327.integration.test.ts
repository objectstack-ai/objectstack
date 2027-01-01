// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47327 — `os register` and `os cloud login` on a real
 * pseudo-terminal (`script(1)`): a password pasted with its Enter signs in.
 * The stand-in terminal of `prompt-password-47327.test.ts` holds the details.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv } from './helpers/serve-process.js';

const CLI = resolve(fileURLToPath(import.meta.url), '../../bin/run-dev.js');
const SAMPLE = 'sample-words';

interface Run {
  code: number;
  screen: string;
  passwords: unknown[];
}

/** One command in a terminal; the paste is one write, made as soon as the prompt shows. */
async function pasteInto(args: string): Promise<Run> {
  const home = mkdtempSync(join(tmpdir(), 'os-prompts-47327-'));
  const passwords: unknown[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      passwords.push((JSON.parse(body || '{}') as { password?: string }).password);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ token: 'TOKEN-47327', user: { id: 'usr_47327', email: 'dev@example.com' } }));
    });
  });
  const port = await new Promise<number>((done) => {
    server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port));
  });
  try {
    let screen = '';
    let pasted = false;
    const code = await new Promise<number>((done, fail) => {
      const child = spawn(
        'script',
        ['-qec', `'${process.execPath}' '${CLI}' ${args} --url 'http://127.0.0.1:${port}'`, '/dev/null'],
        { stdio: ['pipe', 'pipe', 'pipe'], env: childEnv({ HOME: home, NO_COLOR: '1' }) },
      );
      let waiting: NodeJS.Timeout | undefined;
      child.on('error', fail);
      child.stdout.on('data', (b: Buffer) => {
        screen += b.toString();
        if (pasted || !screen.includes('Password: ')) return;
        pasted = true;
        child.stdin.write(`${SAMPLE}\r`);
        // A prompt that missed the Enter waits for ever: end it, and fail on the exit code.
        waiting = setTimeout(() => child.stdin.write('\u0003'), 30_000);
      });
      child.on('close', (exit) => {
        clearTimeout(waiting);
        done(exit ?? -1);
      });
    });
    return { code, screen, passwords };
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
    rmSync(home, { recursive: true, force: true });
  }
}

describe('a password pasted with its Enter, in a terminal (objectstack#47327)', () => {
  const runs: Record<string, Run> = {};

  beforeAll(async () => {
    // Together: each run owns its port and its HOME, and none is timed.
    [runs['os register'], runs['os cloud login']] = await Promise.all([
      pasteInto('register --email dev@example.com --name Dev'),
      pasteInto('cloud login --email dev@example.com'),
    ]);
  }, 180_000);

  it.each(['os register', 'os cloud login'])('%s takes it at once and never shows it', (name) => {
    const run = runs[name]!;
    expect(run.code, run.screen).toBe(0);
    expect(run.passwords).toEqual([SAMPLE]);
    expect(run.screen).toContain(`Password: ${'*'.repeat(SAMPLE.length)}`);
    expect(run.screen).not.toContain(SAMPLE);
  });
});
