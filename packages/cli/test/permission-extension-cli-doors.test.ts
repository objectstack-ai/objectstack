// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41797, ADR-0168 D3 / D3.3] The CLI's doors for a customer's
 * `permission_extension`.
 *
 * ## Acceptance 8 — only an app's pair carries `permissionExtensions`
 *
 * `os validate`, run for real on a stack whose package is NOT a `.custom` pair
 * and carries `permissionExtensions`, exits 1 with the issue located at the
 * key; the registration door (`ObjectQL.registerApp`, what an install and a
 * boot call) refuses the same body. A pair's entry naming a package other
 * than its base is refused at `os validate` too, at `.package`. CONTROL: the
 * pair carrying an ordinary entry validates clean.
 *
 * ## Acceptance 9 — a `permission_extension` row is no security catalog overlay
 *
 * `os migrate security-catalog-overlays` lists the environment-wide rows the
 * cold boot refuses (`listSecurityCatalogOverlayRows`). A stored
 * `permission_extension` row under an app set's name is not one of them;
 * CONTROL: a `permission` row under the same name is.
 *
 * Integration tier: it spawns the source CLI and constructs `new ObjectQL(`
 * (`packages/cli/vitest-tiers.ts`).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ObjectQL } from '@objectstack/objectql';
import { childEnv } from './helpers/serve-process.js';
import { writeDefineStackConfig } from './helpers/define-stack-fixture.js';
import '@objectstack/metadata-protocol';
import { listSecurityCatalogOverlayRows } from '../src/utils/security-catalog-overlays.js';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const CLI = resolve(HERE, '../bin/run-dev.js');
const SPAWN_TIMEOUT_MS = 180_000;

const CRM = 'com.example.crm';
const PAIR = `${CRM}.custom`;
const ROW = { extend: 'crm_sales_user', package: CRM, basedOn: '1.0.0', objects: { crm_account: { allowExport: false } } };

const manifest = (id: string, namespace: string) => ({
  id, namespace, name: id, version: '1.0.0', type: 'app', engines: { protocol: '^19' },
});

const FIXTURES = {
  /** An app package (not a pair) carrying an adjustment. */
  notPair: { manifest: manifest(CRM, 'crm'), permissionExtensions: [ROW] },
  /** The pair's entry naming a package that is not its base. */
  otherBase: { manifest: manifest(PAIR, 'crm_custom'), permissionExtensions: [{ ...ROW, package: 'com.example.showcase' }] },
  /** CONTROL: the pair carrying an ordinary entry. */
  pair: { manifest: manifest(PAIR, 'crm_custom'), permissionExtensions: [ROW] },
} as const;

interface Run { code: number; stdout: string; stderr: string }

function runCli(args: string[], cwd: string): Promise<Run> {
  return new Promise((resolvePromise) => {
    execFile(process.execPath, [CLI, ...args], { cwd, maxBuffer: 16 * 1024 * 1024, env: childEnv({ NO_COLOR: '1' }) },
      (err, stdout, stderr) => {
        resolvePromise({
          code: err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : 1) : 0,
          stdout: String(stdout),
          stderr: String(stderr),
        });
      });
  });
}

const errorsOf = (stdout: string): Array<{ code?: string; path?: unknown[] }> =>
  (JSON.parse(stdout) as { errors?: Array<{ code?: string; path?: unknown[] }> }).errors ?? [];

const dirs = new Map<keyof typeof FIXTURES, string>();

beforeAll(() => {
  for (const [kind, stack] of Object.entries(FIXTURES) as Array<[keyof typeof FIXTURES, unknown]>) {
    const dir = mkdtempSync(join(tmpdir(), `os-permission-extension-${kind}-`));
    writeDefineStackConfig(dir, stack, { strict: false });
    dirs.set(kind, dir);
  }
});

afterAll(() => {
  for (const dir of dirs.values()) rmSync(dir, { recursive: true, force: true });
});

describe('acceptance 8 — `permissionExtensions` outside an app\'s pair', () => {
  it('os validate exits 1 at `permissionExtensions`; the registration door refuses the same body', async () => {
    const run = await runCli(['validate', '--json'], dirs.get('notPair')!);
    expect(run.code, `expected exit 1:\n${run.stdout}\n${run.stderr}`).toBe(1);
    expect(errorsOf(run.stdout).map((e) => (e.path ?? []).join('.'))).toContain('permissionExtensions');

    let refused: any;
    try {
      new ObjectQL().registerApp({ ...FIXTURES.notPair.manifest, permissionExtensions: [ROW] } as any);
    } catch (e) {
      refused = e;
    }
    expect(refused).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
  }, SPAWN_TIMEOUT_MS);

  it('os validate refuses a pair\'s entry naming a package other than its base, at `.package`', async () => {
    const run = await runCli(['validate', '--json'], dirs.get('otherBase')!);
    expect(run.code, `expected exit 1:\n${run.stdout}\n${run.stderr}`).toBe(1);
    expect(errorsOf(run.stdout).map((e) => (e.path ?? []).join('.'))).toEqual(['permissionExtensions.0.package']);
  }, SPAWN_TIMEOUT_MS);

  it('CONTROL: the pair carrying an ordinary entry validates clean', async () => {
    const run = await runCli(['validate', '--json'], dirs.get('pair')!);
    expect(run.code, `expected exit 0:\n${run.stdout}\n${run.stderr}`).toBe(0);
  }, SPAWN_TIMEOUT_MS);
});

/** The stored `sys_metadata` rows the step reads: the pair's adjustment, and a `permission` row over the same name (control). */
const STORED_ROWS = [
  { id: 'r_ext', type: 'permission_extension', name: 'crm_sales_user', state: 'active', package_id: PAIR, checksum: null },
  { id: 'r_set', type: 'permission', name: 'crm_sales_user', state: 'active', package_id: null, checksum: null },
];

/** The engine's `find` over {@link STORED_ROWS}: filtered by `where.type`, then bounded by the caller's `limit`. */
async function findStoredRows(_object: string, query?: { where?: { type?: string }; limit?: number }) {
  const matched = STORED_ROWS.filter((r) => r.type === query?.where?.type);
  return typeof query?.limit === 'number' ? matched.slice(0, query.limit) : matched;
}

describe('acceptance 9 — `os migrate security-catalog-overlays` does not list a permission_extension row', () => {
  it('lists the `permission` row over the app\'s set name, never the pair\'s `permission_extension` row', async () => {
    const engine = new ObjectQL();
    (engine.registry as { logLevel?: string }).logLevel = 'silent';
    engine.registerApp({
      ...manifest(CRM, 'crm'),
      permissions: [{ name: 'crm_sales_user', label: 'CRM sales user', objects: {} }],
    } as any);
    const engineLike = {
      registry: engine.registry,
      find: findStoredRows,
      getDriverForObject: () => undefined,
    };
    const listed = await listSecurityCatalogOverlayRows({ getService: () => engineLike });
    expect(listed.map((r) => [r.id, r.storedType])).toEqual([['r_set', 'permission']]);
  });
});
