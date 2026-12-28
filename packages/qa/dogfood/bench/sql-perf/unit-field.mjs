#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What an update pays, on an object with a business unit field, for the unit, the
 * object's lock and the read of the rules (ADR-0172 D2), where no rule names the
 * field: when it carries the field, and when it leaves it alone. The hooks are stand-ins: `unit-field/measure.ts` says what they send.
 *
 *   node packages/qa/dogfood/bench/sql-perf/unit-field.mjs --db-url postgres://postgres@127.0.0.1:5432/bench
 *
 * It starts `os dev` on `./unit-field` over the database given, an EMPTY one that it
 * leaves behind with its tables (default: a SQLite file of its own, removed after).
 * `--parts` names what to measure, one start for each: `one` (default), `bulk`,
 * `lists`, `batch`, `insert`, `many`, and on PostgreSQL `held`. `bulk`, `batch` and
 * `held` take minutes. Every result goes to `--work-dir` as JSON.
 */

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
  options: {
    'db-url': { type: 'string' },
    parts: { type: 'string', default: 'one' },
    port: { type: 'string', default: '39511' },
    audit: { type: 'boolean', default: false },
    'work-dir': { type: 'string', default: path.join(tmpdir(), 'os-sql-perf-bench', 'unit-field') },
    'timeout-ms': { type: 'string', default: '1200000' },
  },
});
mkdirSync(args['work-dir'], { recursive: true });

async function measure(part) {
  const own = args['db-url'] ? undefined : mkdtempSync(path.join(tmpdir(), 'os-sql-perf-unit-field-'));
  const url = args['db-url'] ?? `file:${path.join(own, 'bench.db')}`;
  const out = path.join(args['work-dir'], `${/^postgres/.test(url) ? 'pg' : 'sqlite'}-${part}.json`);
  const server = spawn(path.join(HERE, '../../node_modules/.bin/os'), ['dev', '--no-watch', '-p', args.port], {
    cwd: path.join(HERE, 'unit-field'),
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, OS_DATABASE_URL: url, OS_LOG_LEVEL: 'warn', OS_TEST_BENCH_PORT: args.port, OS_TEST_BENCH_OUT: out,
      OS_TEST_BENCH_PARTS: part, OS_TEST_BENCH_AUDIT: args.audit ? '1' : '0',
    },
  });
  let log = '';
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`part ${part} took longer than ${args['timeout-ms']} ms`)), Number(args['timeout-ms']));
      const read = (chunk) => {
        log = (log + chunk).slice(-20_000);
        for (const line of String(chunk).split('\n')) if (line.includes('BENCH ')) console.log(line.slice(line.indexOf('BENCH ') + 6));
        if (log.includes('BENCH-DONE')) { clearTimeout(timer); resolve(); }
        if (log.includes('BENCH-FAILED')) { clearTimeout(timer); setTimeout(() => reject(new Error(log.slice(log.indexOf('BENCH-FAILED')))), 500); }
      };
      server.stdout.on('data', read);
      server.stderr.on('data', read);
      server.on('exit', (code) => { clearTimeout(timer); reject(new Error(`the server ended (${code})\n${log.slice(-3000)}`)); });
    });
  } finally {
    server.removeAllListeners('exit');
    const gone = server.exitCode === null ? new Promise((resolve) => { server.on('exit', resolve); }) : undefined;
    try { process.kill(-server.pid, 'SIGTERM'); } catch { /* it has ended */ }
    await gone;
    if (own) rmSync(own, { recursive: true, force: true });
  }
  console.log(`written: ${out}`);
}

for (const part of args.parts.split(',')) await measure(part);
