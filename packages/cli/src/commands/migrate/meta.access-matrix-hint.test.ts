// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta` names the committed access matrix's drift and the step
 * that clears it (ADR-0090 D6 / D7).
 *
 * An 18.x app that commits `access-matrix.json` and grants View All or Modify
 * All gets `viewAllFields: true` from the protocol-19 hop, and `os build` then
 * stops on "Access matrix drift" — a gate the migration never mentioned.
 *
 * ## What is pinned
 *
 *  1. Dry run: the report lists every drift line, in `os build`'s own words,
 *     says the edits WOULD move the matrix, and prints the next step
 *     (`os build --update-access-matrix`, then review and commit the matrix
 *     diff). The exit code, the sources and the snapshot are untouched.
 *  2. `--json` adds `accessMatrixDrift` ({ path, changes, next }) and keeps
 *     every other key: the payload of a run with no snapshot is the same set
 *     of keys minus that one.
 *  3. `--write`: the written sources are what drifts, and the snapshot is not
 *     written (ADR-0090 D7: the migration names the drift, a person reviews
 *     the rewrite). Then PARITY: `os build --json` over the written sources
 *     fails with `changes` equal to what the dry run announced — one judge,
 *     measured, not assumed.
 *  4. `--write` that leaves the permission edit by hand: the subject is the
 *     migrated stack, and the step waits for the change to be made.
 *  5. Controls: no snapshot prints nothing (as `os build` gates nothing); a
 *     snapshot that already records the migrated matrix prints nothing.
 *  6. `accessMatrixDrift` reads the file as `os build` does: a corrupt
 *     snapshot is an empty matrix, so every entry is drift.
 *
 * In-process over the real commands (`MigrateMeta.run`, `Build.run`), against
 * temp projects that link the real `@objectstack/spec`.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import MigrateMeta from './meta.js';
import Build from '../build.js';
import { accessMatrixDrift, ACCESS_MATRIX_UPDATE_COMMAND } from '../../utils/migrate-access-matrix-drift.js';
// The packages the commands reach through dynamic imports, loaded at module top so the
// first load is paid during collection, never inside a clocked case (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/objectql/core';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/service-storage';

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');
const RUN_TIMEOUT = 120_000;

/** `packages/cli` depends on `@objectstack/spec`; resolved as a package, not a source path. */
const requireFromCli = createRequire(import.meta.url);
const SPEC_PACKAGE_ROOT = dirname(requireFromCli.resolve('@objectstack/spec/package.json'));

let root: string;
let specLink: string;
let caseSeq = 0;

/** Write a fresh project (relative path → text) under the temp root; returns its directory. */
function writeProject(files: Record<string, string>): string {
  const dir = join(root, `case-${++caseSeq}`);
  for (const [rel, text] of Object.entries(files)) {
    const path = join(dir, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return dir;
}

interface Run {
  stdout: string;
  stderr: string;
  exitCode: number | undefined;
}

/** Run a real command in-process, capturing both streams and any exit. */
async function runCommand(run: () => Promise<unknown>): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const priorExitCode = process.exitCode;
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
    out.push(String(chunk));
    const done = rest.find((r) => typeof r === 'function') as (() => void) | undefined;
    done?.();
    return true;
  }) as never);
  const log = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { out.push(a.join(' ')); });
  const warn = vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { err.push(a.join(' ')); });
  const error = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { err.push(a.join(' ')); });
  let exitCode: number | undefined;
  try {
    await run();
  } catch (e: any) {
    if (typeof e?.oclif?.exit !== 'number') throw e;
    exitCode = e.oclif.exit;
  } finally {
    write.mockRestore();
    log.mockRestore();
    warn.mockRestore();
    error.mockRestore();
    if (exitCode === undefined && typeof process.exitCode === 'number' && process.exitCode !== 0) {
      exitCode = process.exitCode;
    }
    process.exitCode = priorExitCode;
  }
  return {
    stdout: stripVTControlCharacters(out.join('\n')),
    stderr: stripVTControlCharacters(err.join('\n')),
    exitCode,
  };
}

const runMeta = (dir: string, flags: string[]) =>
  runCommand(() => MigrateMeta.run([join(dir, 'objectstack.config.ts'), '--from', '18', ...flags], { root: CLI_ROOT }));

const runBuild = (dir: string, flags: string[]) =>
  runCommand(() => Build.run(
    [join(dir, 'objectstack.config.ts'), '--output', join(dir, 'dist', 'objectstack.json'), ...flags],
    { root: CLI_ROOT },
  ));

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-migrate-meta-matrix-'));
  mkdirSync(join(root, 'node_modules', '@objectstack'), { recursive: true });
  specLink = join(root, 'node_modules', '@objectstack', 'spec');
  symlinkSync(SPEC_PACKAGE_ROOT, specLink, 'dir');
});

afterAll(() => {
  // Unlinked BEFORE the recursive remove, and named explicitly: this symlink
  // points at the real `packages/spec`, and a cleanup must never follow it.
  try { unlinkSync(specLink); } catch { /* already gone */ }
  try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
});

/**
 * An 18.x app: one set with View All on a private object, one with Modify All;
 * a declared protocol range of 18. `objectsOf` writes each set's `objects` map,
 * so a case can build one through a helper the codemod cannot trace.
 */
function config(opts: { helperBuilt?: boolean } = {}): string {
  const auditorObjects = opts.helperBuilt
    ? 'readEverything()'
    : "{ matrix_account: { allowRead: true, viewAllRecords: true }, matrix_invoice: { allowRead: true } }";
  return `import { defineStack } from '@objectstack/spec';
${opts.helperBuilt ? `
// The project's own helper: the codemod cannot trace an edit into its result.
function readEverything() {
  return { matrix_account: { allowRead: true, viewAllRecords: true }, matrix_invoice: { allowRead: true } };
}
` : ''}
export default defineStack({
  manifest: {
    id: 'com.example.matrix',
    namespace: 'matrix',
    version: '0.1.0',
    type: 'app',
    name: 'Matrix',
    engines: { protocol: '^18' },
  },
  objects: [
    { name: 'matrix_account', label: 'Account', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } },
    { name: 'matrix_invoice', label: 'Invoice', sharingModel: 'public_read', fields: { name: { type: 'text', label: 'Name' } } },
  ],
  permissions: [
    { name: 'auditor', label: 'Auditor', objects: ${auditorObjects} },
    {
      name: 'ops_admin',
      label: 'Ops Admin',
      objects: {
        matrix_invoice: { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true, modifyAllRecords: true },
      },
    },
  ],
});
`;
}

/** The snapshot an 18.x `os build --update-access-matrix` wrote for {@link config}: no `viewAllFields`. */
function snapshot(opts: { viewAllFields?: boolean } = {}): string {
  const vaf = opts.viewAllFields ? ', "viewAllFields": true' : '';
  return `{
  "version": 1,
  "entries": [
    { "permissionSet": "auditor", "object": "matrix_account", "create": false, "read": true, "edit": false, "delete": false, "viewAllRecords": true, "modifyAllRecords": false${vaf}, "sharingModel": "private" },
    { "permissionSet": "auditor", "object": "matrix_invoice", "create": false, "read": true, "edit": false, "delete": false, "viewAllRecords": false, "modifyAllRecords": false, "sharingModel": "public_read" },
    { "permissionSet": "ops_admin", "object": "matrix_invoice", "create": true, "read": true, "edit": true, "delete": true, "viewAllRecords": false, "modifyAllRecords": true${vaf}, "sharingModel": "public_read" }
  ]
}
`;
}

/** The two lines `os build` prints for this drift (`diffAccessMatrix`). */
const DRIFT = [
  "'auditor' gains View All Fields on 'matrix_account'",
  "'ops_admin' gains View All Fields on 'matrix_invoice'",
];

/** The block's lines: from its lead to its step, trimmed. */
function driftBlock(stdout: string): string[] {
  const lines = stdout.split('\n').map((l) => l.trim());
  const at = lines.findIndex((l) => l.includes('access-matrix.json: ') && l.includes('Access matrix drift'));
  expect(at, stdout).toBeGreaterThan(-1);
  const end = lines.findIndex((l, i) => i > at && l.startsWith('→'));
  expect(end, stdout).toBeGreaterThan(at);
  return lines.slice(at, end + 1);
}

describe('os migrate meta --from 18 over an app that commits access-matrix.json', () => {
  it('dry run: names every drift line and the next step, and changes no file and no exit code', async () => {
    const dir = writeProject({ 'objectstack.config.ts': config(), 'access-matrix.json': snapshot() });
    const before = { config: readFileSync(join(dir, 'objectstack.config.ts'), 'utf8'), matrix: snapshot() };

    const run = await runMeta(dir, []);
    expect(run.exitCode, run.stdout + run.stderr).toBeUndefined();
    const block = driftBlock(run.stdout);
    expect(block[0]).toMatch(/^⚠ With these edits written, the stack would no longer match the committed .*access-matrix\.json: 2 access-matrix changes/);
    expect(block.slice(1, -1)).toEqual(DRIFT.map((d) => `• ${d}`));
    expect(block.at(-1)).toBe(`→ Next, once the edits are written: ${ACCESS_MATRIX_UPDATE_COMMAND}, then review and commit the matrix diff.`);
    // After the write group, before the data-migration advice that closes the report.
    expect(run.stdout.indexOf(block[0]!)).toBeGreaterThan(run.stdout.indexOf('Would apply 2 mechanical change(s)'));

    expect(readFileSync(join(dir, 'objectstack.config.ts'), 'utf8')).toBe(before.config);
    expect(readFileSync(join(dir, 'access-matrix.json'), 'utf8')).toBe(before.matrix);
  }, RUN_TIMEOUT);

  it('--json: adds accessMatrixDrift and keeps every other key', async () => {
    const dir = writeProject({ 'objectstack.config.ts': config(), 'access-matrix.json': snapshot() });
    const bare = writeProject({ 'objectstack.config.ts': config() });

    const run = await runMeta(dir, ['--json']);
    const control = await runMeta(bare, ['--json']);
    expect(run.exitCode, run.stdout).toBeUndefined();
    const payload = JSON.parse(run.stdout);
    const controlPayload = JSON.parse(control.stdout);

    expect(payload.accessMatrixDrift).toEqual({
      path: join(dir, 'access-matrix.json'),
      changes: DRIFT,
      next: ACCESS_MATRIX_UPDATE_COMMAND,
    });
    expect('accessMatrixDrift' in controlPayload).toBe(false);
    expect(Object.keys(payload).sort()).toEqual([...Object.keys(controlPayload), 'accessMatrixDrift'].sort());
  }, RUN_TIMEOUT);

  it('--write: the written sources drift, the snapshot is not written, and `os build` reports the same changes', async () => {
    const dir = writeProject({ 'objectstack.config.ts': config(), 'access-matrix.json': snapshot() });

    const dry = JSON.parse((await runMeta(dir, ['--json'])).stdout);
    const run = await runMeta(dir, ['--write']);
    expect(run.exitCode, run.stdout + run.stderr).toBeUndefined();
    const block = driftBlock(run.stdout);
    expect(block[0]).toMatch(/^⚠ The written sources no longer match the committed .*access-matrix\.json: 2 access-matrix changes/);
    expect(block.slice(1, -1)).toEqual(DRIFT.map((d) => `• ${d}`));
    expect(block.at(-1)).toBe(`→ Next: ${ACCESS_MATRIX_UPDATE_COMMAND}, then review and commit the matrix diff.`);

    // ADR-0090 D7: named, never written.
    expect(readFileSync(join(dir, 'access-matrix.json'), 'utf8')).toBe(snapshot());
    expect(readFileSync(join(dir, 'objectstack.config.ts'), 'utf8')).toContain('viewAllRecords: true, viewAllFields: true');

    // One judge: the build over the written sources fails on exactly what the dry run announced.
    const build = await runBuild(dir, ['--json']);
    expect(build.exitCode, build.stdout + build.stderr).toBe(1);
    const verdict = JSON.parse(build.stdout);
    expect(verdict.error).toBe('access matrix drift');
    expect(verdict.changes).toEqual(dry.accessMatrixDrift.changes);
  }, RUN_TIMEOUT);

  it('--write that leaves the permission edit by hand: the subject is the migrated stack', async () => {
    const dir = writeProject({ 'objectstack.config.ts': config({ helperBuilt: true }), 'access-matrix.json': snapshot() });

    const run = await runMeta(dir, ['--write']);
    // The run fails for the change it left (the command's own rule), not for the matrix.
    expect(run.exitCode, run.stdout + run.stderr).toBe(1);
    const block = driftBlock(run.stdout);
    expect(block[0]).toMatch(/^⚠ The migrated stack \(every change above, the ones not written included\) no longer matches the committed .*access-matrix\.json: 2 access-matrix changes/);
    expect(block.slice(1, -1)).toEqual(DRIFT.map((d) => `• ${d}`));
    expect(block.at(-1)).toBe(`→ Next, once every change above is in the sources: ${ACCESS_MATRIX_UPDATE_COMMAND}, then review and commit the matrix diff.`);
    expect(readFileSync(join(dir, 'access-matrix.json'), 'utf8')).toBe(snapshot());
  }, RUN_TIMEOUT);

  it('control: no snapshot, or a snapshot that already records the migrated matrix, prints nothing', async () => {
    const none = writeProject({ 'objectstack.config.ts': config() });
    const current = writeProject({ 'objectstack.config.ts': config(), 'access-matrix.json': snapshot({ viewAllFields: true }) });

    for (const dir of [none, current]) {
      const run = await runMeta(dir, []);
      expect(run.exitCode, run.stdout + run.stderr).toBeUndefined();
      // The edits are still there to make: the silence is about the matrix alone.
      expect(run.stdout).toContain('Would apply 2 mechanical change(s)');
      expect(run.stdout).not.toContain('access-matrix');
      expect(run.stdout).not.toContain(ACCESS_MATRIX_UPDATE_COMMAND);
    }
  }, RUN_TIMEOUT);
});

describe('accessMatrixDrift — the file read as `os build` reads it', () => {
  const stack = {
    objects: [{ name: 'm_a', sharingModel: 'private' }],
    permissions: [{ name: 'p', objects: { m_a: { allowRead: true } } }],
  };

  it('no file is no drift; a corrupt file is an empty matrix', () => {
    const dir = writeProject({ 'objectstack.config.ts': '' });
    const configPath = join(dir, 'objectstack.config.ts');
    expect(accessMatrixDrift(configPath, stack)).toBeUndefined();

    writeFileSync(join(dir, 'access-matrix.json'), '{ not json');
    expect(accessMatrixDrift(configPath, stack)).toEqual({
      path: join(dir, 'access-matrix.json'),
      changes: ["'p' gains access to 'm_a' (read)"],
    });
  });
});
