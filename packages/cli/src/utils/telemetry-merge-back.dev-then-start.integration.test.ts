// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 40 — spawns the real producer once per single-cause fixture: `os dev`, `os user set-password`, `os start`, `os start` over a planted legacy sibling, `os dev` again, and one refused `os start`, all on one project database; reading 27.7 s for the six spawns on a shared local box (no CI reading yet) x 1.25, rounded up to the next 10 s

/**
 * #40440 — audit, activity and notification rows written under `os dev` are
 * read under `os start` on the same project database, and a legacy telemetry
 * sibling is merged back once (ADR-0057 §3.6 amendment).
 *
 * ## The defect, measured on `main` `5c80f89120` through this same door
 *
 * `os dev` kept the lifecycle-classed objects in `objectstack.telemetry.db`;
 * `os start` on the same project kept them in `objectstack.db`. A record
 * created under dev had its audit row at `GET /api/v1/data/sys_audit_log`
 * under dev (11 rows) and not under start (3 rows, none for the record).
 *
 * ## What is pinned, through the audit read path (`GET /api/v1/data/sys_audit_log`)
 *
 *  1. a dev boot with no `OS_TELEMETRY_DB` leaves no sibling file, and the
 *     audit row of a record created under dev is read back under `os start`;
 *  2. a legacy sibling planted beside the database is merged by the next boot:
 *     its row is read back, the boot log names the file and says it is left on
 *     disk and no longer read, and the file is still there;
 *  3. the boot after that (a dev boot: the other direction) copies nothing and
 *     still reads every row;
 *  4. a legacy sibling that cannot be merged refuses the boot with the sentence
 *     that names the file and `OS_TELEMETRY_DB=<file>`.
 *
 * ## Why `bin/run.js` with `NODE_ENV` unset, and `.integration`
 *
 * `os start` is a production boot only when `NODE_ENV` is not `development`,
 * and the source entry (`bin/run-dev.js`) pins it. So both commands run from
 * the shipped entry, which reads `packages/cli/dist` (refused below when it is
 * not built). `src/` cannot import `test/helpers/serve-process.ts`, so the few
 * helpers are local.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const HERE = dirname(fileURLToPath(import.meta.url));
/** `bin/run.js` — the SHIPPED entrypoint. See the header for why this one. */
const CLI = resolve(HERE, '../../bin/run.js');
const BUILT_SERVE = resolve(HERE, '../../dist/commands/serve.js');
const READY = /Press Ctrl\+C to stop/;
const BOOT_TIMEOUT_MS = 180_000;
const ALL_BOOTS_TIMEOUT_MS = 600_000;

const EMAIL = 'admin@objectos.ai';
/** The development seed's password, and the one `os user set-password` gives the same user for the served boots. */
const DEV_PASSWORD = 'admin123';
const SERVED_PASSWORD = 'dts-served-password-40440';
const LEGACY_ROW = 'legacy-row-40440';

const CONFIG = [
  "import { defineStack } from '@objectstack/spec';",
  'export default defineStack({',
  "  manifest: { id: 'com.example.dts', namespace: 'dts', version: '1.0.0', type: 'app', name: 'Dts' },",
  "  objects: [{ name: 'dts_note', label: 'Note', pluralLabel: 'Notes', sharingModel: 'public_read_write', fields: { title: { type: 'text', label: 'Title' } } }],",
  '});',
  '',
].join('\n');

let dir: string;
let home: string;
let primary: string;
let legacy: string;
const groups: ChildProcess[] = [];

/** The child's environment: this process's, minus what would retarget the boot or mark it a test run. */
function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key === 'NODE_ENV' || key === 'TEST' || key === 'PORT' || key === 'DATABASE_URL') continue;
    if (key.startsWith('VITEST') || key.startsWith('OS_')) continue;
    env[key] = value;
  }
  return {
    ...env,
    NO_COLOR: '1',
    HOME: home,
    OS_CLOUD_URL: 'off',
    OS_DISABLE_CONSOLE: '1',
    OS_LOG_LEVEL: 'warn',
    OS_TRUSTED_ORIGINS: 'http://localhost:*',
    ...extra,
  };
}

interface Live {
  child: ChildProcess;
  base: string;
  output: () => string;
}

/** Boot until the banner, in its own process group (`os dev` runs `serve` as a child of its own). */
function boot(args: string[]): Promise<Live> {
  return new Promise((resolveBoot, rejectBoot) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: dir, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    groups.push(child);
    let out = '';
    let settled = false;
    const finish = (error: Error | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) return rejectBoot(error);
      const port = out.match(/localhost:(\d+)/)?.[1];
      if (!port) return rejectBoot(new Error(`os ${args[0]} printed no port\n${out.slice(-4000)}`));
      resolveBoot({ child, base: `http://localhost:${port}`, output: () => out });
    };
    const timer = setTimeout(() => finish(new Error(`os ${args[0]} was not ready in ${BOOT_TIMEOUT_MS} ms\n${out.slice(-4000)}`)), BOOT_TIMEOUT_MS);
    const onData = (d: unknown) => {
      out += String(d);
      if (READY.test(out)) finish(null);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('exit', (code) => finish(new Error(`os ${args[0]} exited ${String(code)} before the banner\n${out.slice(-4000)}`)));
  });
}

async function stopGroup(child: ChildProcess): Promise<void> {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((done) => {
    const give = setTimeout(() => {
      try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* group already gone */ }
      done();
    }, 15_000);
    child.once('exit', () => { clearTimeout(give); done(); });
    try { process.kill(-child.pid!, 'SIGTERM'); } catch { clearTimeout(give); done(); }
  });
}

async function http(live: Live, method: string, path: string, token = '', body?: unknown): Promise<{ status: number; body: any }> {
  const response = await fetch(`${live.base}${path}`, {
    method,
    headers: {
      origin: live.base,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  try { return { status: response.status, body: JSON.parse(text) }; } catch { return { status: response.status, body: text }; }
}

async function signIn(live: Live, password: string): Promise<string> {
  const r = await http(live, 'POST', '/api/v1/auth/sign-in/email', '', { email: EMAIL, password });
  if (r.status !== 200 || !r.body?.token) throw new Error(`sign-in answered ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`);
  return r.body.token;
}

/** The audit rows the served API returns: the read path a user's audit page takes. */
async function auditRows(live: Live, token: string): Promise<Array<{ id: string; object_name?: string; record_id?: string; action?: string }>> {
  const r = await http(live, 'GET', '/api/v1/data/sys_audit_log?limit=500', token);
  const rows = r.body?.data?.records ?? r.body?.records ?? r.body?.data;
  if (r.status !== 200 || !Array.isArray(rows)) throw new Error(`GET sys_audit_log answered ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`);
  return rows;
}

/** One boot's reading: sign in, read the audit rows, stop the boot. */
async function readUnder(args: string[], password: string): Promise<{ rows: Awaited<ReturnType<typeof auditRows>>; output: string }> {
  const live = await boot(args);
  try {
    const rows = await auditRows(live, await signIn(live, password));
    return { rows, output: live.output() };
  } finally {
    await stopGroup(live.child);
  }
}

/**
 * Plant what an earlier CLI's development boot left: `objectstack.telemetry.db`
 * holding `sys_audit_log` in the primary's own shape, with one row the primary
 * does not have (a copy of a real row under a new id).
 */
function plantLegacySibling(): void {
  const db = new Database(primary);
  try {
    const ddl = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sys_audit_log'").get() as { sql: string }).sql;
    db.prepare('ATTACH DATABASE ? AS planted').run(legacy);
    db.exec(ddl.replace(/^(create table\s+)/i, '$1planted.'));
    const columns = (db.prepare("SELECT name FROM pragma_table_info('sys_audit_log')").all() as Array<{ name: string }>).map((c) => c.name);
    const select = columns.map((c) => (c === 'id' ? `'${LEGACY_ROW}'` : `"${c}"`)).join(', ');
    db.exec(`INSERT INTO planted.sys_audit_log (${columns.map((c) => `"${c}"`).join(', ')}) SELECT ${select} FROM main.sys_audit_log LIMIT 1`);
  } finally {
    db.close();
  }
}

const START = ['start', '--artifact', './dist/objectstack.json', '--port', '0'];
const DEV = ['dev', '--no-watch', '--no-restart', '-p', '0'];

interface Reading {
  noteId: string;
  siblingAfterDev: boolean;
  underDev: string[];
  underStart: string[];
  merged: { ids: string[]; output: string; fileExists: boolean };
  again: { ids: string[]; output: string; copiesOfLegacyRow: number };
  refused: { status: number | null; output: string };
}
let reading: Reading | Error;

function recorded(): Reading {
  if (reading instanceof Error) throw reading;
  return reading;
}

beforeAll(async () => {
  if (!existsSync(BUILT_SERVE)) {
    throw new Error(
      `packages/cli is not built: ${BUILT_SERVE} does not exist. This file spawns bin/run.js with NODE_ENV unset, ` +
        'which reads the command from dist/. Run `pnpm --filter @objectstack/cli build` first.',
    );
  }
  dir = mkdtempSync(join(tmpdir(), 'os-40440-dts-'));
  home = join(dir, 'home');
  mkdirSync(home, { recursive: true });
  mkdirSync(join(dir, 'dist'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'dts-host', private: true }));
  writeFileSync(join(dir, 'objectstack.config.ts'), CONFIG);
  // The config imports `defineStack`: give the project the workspace's own spec.
  const specRoot = dirname(createRequire(resolve(HERE, '../../package.json')).resolve('@objectstack/spec/package.json'));
  mkdirSync(join(dir, 'node_modules', '@objectstack'), { recursive: true });
  symlinkSync(specRoot, join(dir, 'node_modules', '@objectstack', 'spec'), 'dir');
  primary = join(dir, '.objectstack', 'data', 'objectstack.db');
  legacy = join(dir, '.objectstack', 'data', 'objectstack.telemetry.db');

  try {
    // 1. `os dev`: create a record, read its audit row back.
    const dev = await boot(DEV);
    let noteId: string;
    let underDev: string[];
    try {
      const token = await signIn(dev, DEV_PASSWORD);
      const created = await http(dev, 'POST', '/api/v1/data/dts_note', token, { title: 'written under dev' });
      noteId = created.body?.data?.id ?? created.body?.id ?? created.body?.data?.record?.id;
      if (created.status !== 201 || !noteId) throw new Error(`POST dts_note answered ${created.status}: ${JSON.stringify(created.body).slice(0, 400)}`);
      underDev = (await auditRows(dev, token)).filter((r) => r.object_name === 'dts_note').map((r) => `${r.action}:${r.record_id}`);
    } finally {
      await stopGroup(dev.child);
    }
    const siblingAfterDev = existsSync(legacy);

    // 2. The same user under a served boot, then `os start` on the same database.
    const setPassword = spawnSync(process.execPath, [CLI, 'user', 'set-password', EMAIL, '--password-stdin'], {
      cwd: dir, env: childEnv(), input: SERVED_PASSWORD, encoding: 'utf8', timeout: BOOT_TIMEOUT_MS,
    });
    if (setPassword.status !== 0) throw new Error(`os user set-password exited ${setPassword.status}\n${setPassword.stdout}${setPassword.stderr}`);
    const start = await readUnder(START, SERVED_PASSWORD);
    const underStart = start.rows.filter((r) => r.object_name === 'dts_note').map((r) => `${r.action}:${r.record_id}`);

    // 3. A legacy sibling appears; the next boot merges it.
    plantLegacySibling();
    const merge = await readUnder(START, SERVED_PASSWORD);
    const merged = { ids: merge.rows.map((r) => r.id), output: merge.output, fileExists: existsSync(legacy) };

    // 4. The boot after that, in the other direction: nothing left to copy.
    const second = await readUnder(DEV, SERVED_PASSWORD);
    const count = new Database(primary, { readonly: true });
    let copiesOfLegacyRow: number;
    try {
      copiesOfLegacyRow = (count.prepare('SELECT count(*) AS n FROM sys_audit_log WHERE id = ?').get(LEGACY_ROW) as { n: number }).n;
    } finally {
      count.close();
    }
    const again = { ids: second.rows.map((r) => r.id), output: second.output, copiesOfLegacyRow };

    // 5. A legacy sibling that cannot be merged: not a database at all.
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${legacy}${suffix}`, { force: true });
    writeFileSync(legacy, 'this is not a SQLite database, and it is long enough to be read as a header page '.repeat(4));
    const refusedRun = spawnSync(process.execPath, [CLI, ...START], { cwd: dir, env: childEnv(), encoding: 'utf8', timeout: BOOT_TIMEOUT_MS });
    const refused = { status: refusedRun.status, output: `${refusedRun.stdout}${refusedRun.stderr}` };

    reading = { noteId, siblingAfterDev, underDev, underStart, merged, again, refused };
  } catch (error) {
    reading = error instanceof Error ? error : new Error(String(error));
  }
}, ALL_BOOTS_TIMEOUT_MS);

afterAll(async () => {
  for (const child of groups) await stopGroup(child);
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort */ }
});

describe('#40440 — `os dev` and `os start` keep lifecycle rows in the one project database', () => {
  it('a dev boot with no OS_TELEMETRY_DB leaves no telemetry sibling beside the database', () => {
    const r = recorded();
    expect(r.underDev).toEqual([`create:${r.noteId}`]);
    expect(r.siblingAfterDev, 'os dev created objectstack.telemetry.db').toBe(false);
  });

  it('the audit row of a record created under `os dev` is read back under `os start`', () => {
    const r = recorded();
    expect(r.underStart).toEqual([`create:${r.noteId}`]);
  });

  it('a legacy sibling is merged by the next boot: its row is read back, the boot log names the file, and the file stays', () => {
    const r = recorded();
    expect(r.merged.ids).toContain(LEGACY_ROW);
    const line = r.merged.output.split('\n').find((l) => l.includes('telemetry: merged'));
    expect(line, r.merged.output.slice(-2000)).toBeDefined();
    expect(line).toContain(legacy);
    expect(line).toContain('merged 1 ');
    expect(line).toContain('left on disk');
    expect(line).toContain('no longer read');
    expect(r.merged.fileExists).toBe(true);
  });

  it('the boot after that copies nothing, and still reads the merged row', () => {
    const r = recorded();
    expect(r.again.output).not.toContain('telemetry: merged');
    expect(r.again.ids).toContain(LEGACY_ROW);
    expect(r.again.copiesOfLegacyRow).toBe(1);
  });

  it('a legacy sibling that cannot be merged refuses the boot, naming the file and OS_TELEMETRY_DB=<file>', () => {
    const r = recorded();
    expect(r.refused.status, r.refused.output.slice(-2000)).not.toBe(0);
    expect(r.refused.output).toContain(legacy);
    expect(r.refused.output).toContain(`OS_TELEMETRY_DB=${legacy}`);
    expect(r.refused.output).not.toMatch(READY);
  });
});
