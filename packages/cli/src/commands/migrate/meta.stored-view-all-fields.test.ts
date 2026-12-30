// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --stored` — the review list of stored permission sets whose
 * View All / Modify All lost their field reach in protocol 19 (maintainer
 * ruling option A on #36055).
 *
 * A stored set keeps the 19 meaning (the bits widen records only), and the
 * upgrade text owes operators a one-step check of which stored sets are
 * affected. The pass names each `objects` entry carrying `viewAllRecords` or
 * `modifyAllRecords` and no `viewAllFields` under `viewAllFieldsReview`; this
 * file pins what the COMMAND prints and emits for it: the list and its fix in
 * the terminal, beside the on-protocol verdict, read-only (exit 0), and the
 * key on `--json`, including the report the command builds itself when
 * `sys_metadata` does not exist yet.
 *
 * The boot is replaced, so no database is opened; the command's own parse,
 * control flow and the real report renderer run.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import MigrateMeta from './meta.js';
// The packages the command reaches through dynamic imports, loaded at module top so the
// first load is paid during collection, never inside a clocked case (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/service-storage';

const boot = vi.hoisted(() => vi.fn());
vi.mock('../../utils/schema-migrate.js', () => ({ bootSchemaStack: boot }));
vi.mock('../../utils/migrate-occupancy-gate.js', () => ({
  OCCUPANCY_HINT: 'occupancy hint',
  probeMigrationTarget: vi.fn(async () => ({ status: 'free' })),
}));
vi.mock('../../utils/data-migration-plugins.js', () => ({ buildDataMigrationPlugins: vi.fn(async () => []) }));

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(HERE, '..', '..', '..');
/** oclif builds its whole command table on the first `run()` in a process. */
const RUN_TIMEOUT = 60_000;

const SCOPE = { id: 'r_1', name: 'ops_auditor', organizationId: null, packageId: null, state: 'active' as const };

/** An on-protocol run that names two entries of one stored set for review. */
const REPORT = {
  apply: false,
  protocol: '19.0.0',
  scanned: 1,
  canonical: 1,
  pending: 0,
  rewritten: 0,
  skipped: 0,
  failed: 0,
  rows: [],
  decisionModeReview: [],
  viewAllFieldsReview: [
    { ...SCOPE, object: 'ops_ticket', bits: ['viewAllRecords'] },
    { ...SCOPE, object: '*', bits: ['viewAllRecords', 'modifyAllRecords'] },
  ],
};

const migrateStoredMetadata = vi.fn();
let tableAbsent: (name: string) => boolean;
let written: string[];
let printed: string[];
let stdout: ReturnType<typeof vi.spyOn>;
let stderr: ReturnType<typeof vi.spyOn>;
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  migrateStoredMetadata.mockReset();
  migrateStoredMetadata.mockResolvedValue(REPORT);
  tableAbsent = () => false;
  boot.mockReset();
  boot.mockResolvedValue({
    kernel: { getService: (name: string) => (name === 'protocol' ? { migrateStoredMetadata } : undefined) },
    dbLabel: 'file:test.db',
    tableAbsent: (name: string) => tableAbsent(name),
    shutdown: vi.fn(async () => {}),
  });
  written = [];
  printed = [];
  // `emitJson` awaits the write's DRAIN callback, so the double invokes it.
  stdout = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, enc?: unknown, cb?: unknown) => {
    written.push(String(chunk));
    const done = typeof enc === 'function' ? enc : cb;
    if (typeof done === 'function') done();
    return true;
  }) as typeof process.stdout.write);
  stderr = vi.spyOn(process.stderr, 'write').mockImplementation((() => true) as typeof process.stderr.write);
  log = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    printed.push(args.map(String).join(' '));
  });
});
afterEach(() => {
  stdout.mockRestore();
  stderr.mockRestore();
  log.mockRestore();
  vi.unstubAllEnvs();
});

describe('os migrate meta --stored — the stored permission sets View All / Modify All no longer open fields for (ruling A on #36055)', () => {
  it('prints each listed entry and the `viewAllFields: true` fix, beside the on-protocol verdict', async () => {
    await MigrateMeta.run(['--stored'], { root: CLI_ROOT });

    const text = printed.join('\n');
    expect(text).toMatch(/2 object entry\(ies\) in 1 stored permission set row\(s\) hold View All or Modify All/);
    expect(text).toContain("permission/ops_auditor [env-wide] — objects entry 'ops_ticket' (viewAllRecords)");
    expect(text).toContain("permission/ops_auditor [env-wide] — objects entry '*' (viewAllRecords, modifyAllRecords)");
    expect(text).toContain('add `viewAllFields: true` to the entry through the metadata API');
    expect(text).toMatch(/already on protocol/);
    // Read-only: the list asks nothing of the pass, so the preview asks for no write.
    expect(migrateStoredMetadata.mock.calls[0][0].apply).toBe(false);
  }, RUN_TIMEOUT);

  it('--json carries the list under `viewAllFieldsReview`, and the run stays clean', async () => {
    await MigrateMeta.run(['--stored', '--json'], { root: CLI_ROOT });

    const out = JSON.parse(written.join(''));
    expect(out.viewAllFieldsReview.map((r: { object: string }) => r.object)).toEqual(['ops_ticket', '*']);
    expect(out.clean).toBe(true);
  }, RUN_TIMEOUT);

  it('a database with no `sys_metadata` yet answers an empty list, not a missing key', async () => {
    // With build output: any file that exists, as the boot that reads it is
    // replaced. Without it the command refuses such a database.
    vi.stubEnv('OS_ARTIFACT_PATH', resolve(CLI_ROOT, 'package.json'));
    tableAbsent = (name) => name === 'sys_metadata';

    await MigrateMeta.run(['--stored', '--json'], { root: CLI_ROOT });

    expect(migrateStoredMetadata).not.toHaveBeenCalled();
    const out = JSON.parse(written.join(''));
    expect(out).toMatchObject({ scanned: 0, decisionModeReview: [], viewAllFieldsReview: [] });
  }, RUN_TIMEOUT);
});
