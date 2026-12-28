// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 90 — spawns the real producer once per single-cause fixture: one serving provision-and-exit boot with the full platform, and three spawns of os migrate plan over it (--json on the healthy store, --json and the human face once the declarations are gone), every one a distinct state or face; slowest CI reading 64.79 s (scheduled run 51657945118) x 1.25, rounded up; the 60 before named no CI reading

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * [#43090] `os migrate plan` names a UNIQUE index that was declared under its own
 * name and no longer is, through the public door: `serve`'s provision-and-exit,
 * then the command, from the source entry, in a process of its own.
 *
 * What is pinned:
 *
 *  - a healthy database of a full platform boot lists nothing (`indexes: []`,
 *    read, not unreadable), so none of the platform's own indexes is reported;
 *  - with the extension gone, the index over a platform field and the one over a
 *    field that went with it are both listed, in `--json` and in the text;
 *  - ⭐ it is not drift: no change names either index, the generated-name drops
 *    are offered as before, and the exit code is 0.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(HERE, '..', '..', '..');
const RUN_DEV = resolve(CLI_ROOT, 'bin', 'run-dev.js');
const CASE_TIMEOUT_MS = 300_000;

const config = (extension: boolean): string => [
  'export default {',
  "  manifest: { id: 'com.example.os43090', name: 'os43090', version: '0.0.0', type: 'app' },",
  "  requires: ['auth'],",
  "  objects: [{ name: 'os43090_task', fields: { title: { type: 'text' } } }],",
  ...(extension
    ? [
        "  objectExtensions: [{ extend: 'sys_user',",
        "    fields: { qa_x: { type: 'text', label: 'X' } },",
        '    indexes: [',
        "      { name: 'qa_ix_col', fields: ['qa_x'], unique: 'global' },",
        "      { name: 'qa_ix_role', fields: ['role', 'email'], unique: 'global' },",
        "      { name: 'qa_ix_plain', fields: ['role'] },",
        "      { fields: ['email', 'banned'], unique: 'global' },",
        '    ] }],',
      ]
    : []),
  '};',
  '',
].join('\n');

const dir = mkdtempSync(join(tmpdir(), 'os-43090-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function os(args: string[], extra: NodeJS.ProcessEnv = {}): { exit: number | null; stdout: string; text: string } {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of [
    'OS_DATABASE_URL', 'DATABASE_URL', 'TURSO_DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME',
    'OS_TELEMETRY_DB', 'AUTH_SECRET', 'BETTER_AUTH_SECRET', 'NO_COLOR',
  ]) delete env[key];
  const run = spawnSync(process.execPath, [RUN_DEV, ...args], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 240_000,
    env: {
      ...env,
      OS_DATABASE_URL: `file:${join(dir, 'boot.db')}`,
      OS_ARTIFACT_PATH: join(dir, 'dist', 'objectstack.json'),
      OS_CLOUD_URL: 'off',
      OS_TELEMETRY_DISABLED: '1',
      OS_TELEMETRY_DB: '0',
      OS_AUTH_SECRET: 'os43090-secret-at-least-32-characters-long',
      OS_LOG_LEVEL: 'warn',
      NO_COLOR: '1',
      ...extra,
    },
  });
  return { exit: run.status, stdout: run.stdout, text: `${run.stdout}\n${run.stderr}` };
}

describe('os migrate plan names a leftover UNIQUE index (#43090)', () => {
  it('lists none on a healthy platform database, and both leftover ones once their declarations are gone', () => {
    mkdirSync(join(dir, 'dist'), { recursive: true });
    writeFileSync(join(dir, 'objectstack.config.ts'), config(true));
    const boot = os(['serve', '--no-server', '--no-ui', '--no-console', '--port', '0'], { OS_MIGRATE_AND_EXIT: '1' });
    expect(boot.exit, boot.text.slice(-6000)).toBe(0);

    const healthy = os(['migrate', 'plan', '--json']);
    expect(healthy.exit, healthy.text.slice(-2000)).toBe(0);
    expect(JSON.parse(healthy.stdout).undeclaredUniqueIndexes).toEqual({ status: 'read', indexes: [] });

    writeFileSync(join(dir, 'objectstack.config.ts'), config(false));
    const left = os(['migrate', 'plan', '--json']);
    expect(left.exit, left.text.slice(-2000)).toBe(0);
    const document = JSON.parse(left.stdout);
    expect(document.undeclaredUniqueIndexes).toEqual({
      status: 'read',
      indexes: [
        { table: 'sys_user', indexName: 'qa_ix_col', columns: ['qa_x'], definition: 'UNIQUE (qa_x)', dropStatement: 'DROP INDEX "qa_ix_col";' },
        { table: 'sys_user', indexName: 'qa_ix_role', columns: ['role', 'email'], definition: 'UNIQUE (role, email)', dropStatement: 'DROP INDEX "qa_ix_role";' },
      ],
    });
    // ⭐ Not drift: the changes are the ones the plan always offered.
    expect(document.total).toBe(document.changes.length);
    expect(JSON.stringify(document.changes)).not.toContain('qa_ix_');
    expect(document.changes.map((c: any) => c.op.indexName ?? c.op.column).sort()).toEqual(['qa_x', 'uniq_sys_user_email_banned']);

    const human = os(['migrate', 'plan']);
    expect(human.exit).toBe(0);
    expect(human.text).toContain('2 UNIQUE index(es) in the database are declared by no metadata');
    expect(human.text).toContain('sys_user [qa_ix_role] UNIQUE (role, email)');
    expect(human.text).toContain('DROP INDEX "qa_ix_role";');
    expect(human.text).not.toContain('qa_ix_plain');
  }, CASE_TIMEOUT_MS);
});
