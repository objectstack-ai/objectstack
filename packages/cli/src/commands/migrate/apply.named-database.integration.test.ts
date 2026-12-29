// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 50 — spawns the real producer once per single-cause fixture: three spawns of the source CLI (os build, os migrate apply to provision the declared datasource, os migrate apply --allow-destructive at another database); 39.5 s, one local run on a shared container, x 1.25, no CI reading yet

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

/**
 * [#46604] `os migrate apply --allow-destructive --database-url OTHER` drops
 * columns in OTHER, the database it names, and in no other one.
 *
 * On a project whose `datasourceMapping` default rule names a declared
 * datasource, it named OTHER in its output and dropped the columns of the
 * declared one. Both databases hold the same staged drift here, so the one
 * that lost its column is the one the command wrote to.
 *
 * Pinned with it: an object mapped to a datasource by NAME stays there, the
 * run says once which of the two databases it took, on stderr (`--json` keeps
 * stdout one document).
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(HERE, '..', '..', '..');
/** Spawned by this process's own `node`; see `plan.declared-default-datasource.integration.test.ts`. */
const RUN_DEV = resolve(CLI_ROOT, 'bin', 'run-dev.js');
const CASE_TIMEOUT_MS = 600_000;
const SPAWN_TIMEOUT_MS = 240_000;

const THING = 'fx46604_thing';
const SIDE = 'fx46604_side_note';

let dir: string;

/** The config, in the one shape `os build` accepts (`defineStack`). */
function writeConfig(fields: Record<string, unknown>): void {
  const stack = {
    manifest: { id: 'com.example.fx46604', name: 'fx46604', version: '0.0.0', type: 'app', engines: { protocol: '^19' } },
    datasources: ['qa_home', 'qa_side'].map((name) => ({ name, driver: 'sqlite', config: { filename: `./data/${name}.db` } })),
    datasourceMapping: [{ objectPattern: 'fx46604_side*', datasource: 'qa_side' }, { default: true, datasource: 'qa_home' }],
    objects: [THING, SIDE].map((name) => ({ name, sharingModel: 'private', fields })),
  };
  writeFileSync(
    join(dir, 'objectstack.config.ts'),
    `import { defineStack } from '@objectstack/spec';\n\nexport default defineStack(${JSON.stringify(stack, null, 2)});\n`,
  );
}

/**
 * The child's environment: this process's, minus the families
 * `test/helpers/serve-process.ts` `childEnv()` strips (its header says why),
 * and nothing that names a database, a home, an artifact or a telemetry sibling.
 */
function env(extra: Record<string, string> = {}): Record<string, string | undefined> {
  const inherited: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key === 'TEST' || key === 'VITEST' || key.startsWith('VITEST_') || key === 'NODE_PATH') continue;
    inherited[key] = value;
  }
  return {
    ...inherited,
    OS_DATABASE_URL: undefined,
    DATABASE_URL: undefined,
    TURSO_DATABASE_URL: undefined,
    OS_DATABASE_DRIVER: undefined,
    OS_HOME: undefined,
    OS_ARTIFACT_PATH: undefined,
    OS_TELEMETRY_DB: '0',
    OS_CLOUD_URL: 'off',
    OS_TELEMETRY_DISABLED: '1',
    OS_AUTH_SECRET: 'os46604-named-database-secret-at-least-32-characters',
    NO_COLOR: '1',
    ...extra,
  };
}

function os(args: string[]): { stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [RUN_DEV, ...args], { cwd: dir, env: env(), encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS });
  expect(r.status, `os ${args.join(' ')} failed:\n${`${r.stdout}\n${r.stderr}`.slice(-1500)}`).toBe(0);
  return r;
}

function columns(file: string, table: string): string[] {
  const db = new Database(join(dir, 'data', file), { readonly: true });
  try {
    return (db.pragma(`table_info(${table})`) as Array<{ name: string }>).map((c) => c.name);
  } finally {
    db.close();
  }
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'os-46604-named-database-'));
  const specRoot = dirname(createRequire(import.meta.url).resolve('@objectstack/spec/package.json'));
  mkdirSync(join(dir, 'node_modules', '@objectstack'), { recursive: true });
  mkdirSync(join(dir, 'data'));
  symlinkSync(specRoot, join(dir, 'node_modules', '@objectstack', 'spec'), 'dir');
});

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('os migrate apply --database-url beside a declared default datasource (#46604)', () => {
  it('drops the columns of the database it names, and leaves the declared one alone', () => {
    // Provision the declared datasource, then copy it: two databases, one shape.
    writeConfig({ title: { type: 'text' } });
    os(['build']);
    os(['migrate', 'apply', '--yes', '--json']);
    copyFileSync(join(dir, 'data', 'qa_home.db'), join(dir, 'data', 'other.db'));
    for (const [file, table] of [['qa_home.db', THING], ['other.db', THING], ['qa_side.db', SIDE]] as const) {
      const db = new Database(join(dir, 'data', file));
      try { db.exec(`ALTER TABLE ${table} ADD COLUMN fx_legacy TEXT`); } finally { db.close(); }
    }

    const { stdout, stderr } = os([
      'migrate', 'apply', '--allow-destructive', '--yes', '--json', '--database-url', `file:${join(dir, 'data', 'other.db')}`,
    ]);
    const report = JSON.parse(stdout);
    expect(report.database).toContain('other.db');
    expect((report.applied as Array<{ table: string; column?: string }>).map((c) => `${c.table}.${c.column}`).sort())
      .toEqual([`${SIDE}.fx_legacy`, `${THING}.fx_legacy`]);

    expect(columns('other.db', THING), 'the named database kept the column').not.toContain('fx_legacy');
    expect(columns('qa_home.db', THING), 'the declared datasource lost a column').toContain('fx_legacy');
    // Mapped by name: it stays in its own datasource, whatever URL is named.
    expect(columns('qa_side.db', SIDE)).not.toContain('fx_legacy');
    expect(columns('other.db', SIDE)).toEqual([]);

    expect(stderr.match(/in place of the project's declared default datasource 'qa_home'/g)).toHaveLength(1);
  }, CASE_TIMEOUT_MS);
});
