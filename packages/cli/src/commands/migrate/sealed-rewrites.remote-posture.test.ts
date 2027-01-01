// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47324] The runs that rewrite sealed rows, and `os audit verify`, on a
 * primary whose transport cannot hold schema DDL back (the Turso REMOTE
 * transport), pinned without a database. CI has no `sqld`, so the end-to-end
 * run (`sealed-rewrites.remote-face.integration.test.ts`) skips there. Held here:
 *
 *  1. **The posture.** Both modes of `sealedRewriteBoot`, and the check, ask for
 *     `deferredDdlUnsupported: 'skip-schema-sync'`. With it on `--apply` alone
 *     the dry run was refused at its boot and `--apply` wrote unseen.
 *  2. **The note.** A run on such a boot says so, in both faces.
 *  3. **The order.** The tables an `--apply` run writes are brought up to date
 *     under the seal lock, so a run the lock refuses has written nothing.
 *
 * `bootSchemaStack` is stubbed.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import type { Command } from '@oclif/core';
import { underAuditSealLock } from '../../utils/audit-seal-lock.js';
import { sealedRewriteBoot, skippedSyncOfSealedRewrite } from '../../utils/redaction-seal-boot.js';

// Paid at module load, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-audit';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/runtime';
import '@objectstack/service-datasource';
import '@objectstack/spec/system';

const boot = vi.hoisted(() => vi.fn(async (_opts: Record<string, unknown>): Promise<unknown> => {
  throw new Error('the database was opened');
}));
vi.mock('../../utils/schema-migrate.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/schema-migrate.js')>()),
  bootSchemaStack: boot,
}));
vi.mock('../../utils/migrate-occupancy-gate.js', () => ({
  OCCUPANCY_HINT: 'occupancy hint',
  probeMigrationTarget: vi.fn(async () => ({ status: 'not_applicable' })),
}));
/** The command ends its process: not this one. */
vi.mock('../../utils/one-shot-exit.js', () => ({ exitOneShotCommand: vi.fn(async () => {}) }));

type CommandClass = { run(argv: string[], opts: { root: string }): Promise<unknown> } & typeof Command;
const load = async (path: string): Promise<CommandClass> => ((await import(path)) as { default: CommandClass }).default;
const COMMANDS: Array<[string, () => Promise<CommandClass>]> = [
  ['os migrate audit-key-material', () => load('./audit-key-material.js')],
  ['os migrate audit-mail-bodies', () => load('./audit-mail-bodies.js')],
  ['os migrate audit-metadata-bodies', () => load('./audit-metadata-bodies.js')],
  ['os migrate audit-side-copies', () => load('./audit-side-copies.js')],
  ['os audit verify', () => load('../audit/verify.js')],
];
const RUNS: Array<[string, string, () => Promise<CommandClass>, string[]]> = COMMANDS.flatMap(([name, command]) => [
  [name, 'without --apply', command, []] as [string, string, () => Promise<CommandClass>, string[]],
  ...(name === 'os audit verify' ? [] : [[name, 'with --apply', command, ['--apply', '--yes', '--sealer-stopped']] as [string, string, () => Promise<CommandClass>, string[]]]),
]);

const CASE_TIMEOUT_MS = 60_000;
const CLI_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const POSTURE = { deferSchemaDdl: true, deferredDdlUnsupported: 'skip-schema-sync' };
/** The operator's home and data key: none of this machine's. */
const ENV = { OS_HOME: fileURLToPath(new URL('./os47324-no-home', import.meta.url)), OS_SECRET_KEY: '4732'.repeat(16) };
const savedEnv: Record<string, string | undefined> = {};

beforeAll(async () => {
  for (const [key, value] of Object.entries(ENV)) { savedEnv[key] = process.env[key]; process.env[key] = value; }
  for (const [, command] of COMMANDS) await command();
}, CASE_TIMEOUT_MS);

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

afterEach(() => {
  boot.mockReset();
  boot.mockImplementation(async () => {
    throw new Error('the database was opened');
  });
});

/** The real command: its stdout under `--json`, and what it printed beside. */
async function run(command: CommandClass, argv: string[]): Promise<{ payload: Record<string, unknown> | null; printed: string }> {
  const chunks: string[] = [];
  const swallow = (into?: string[]) => ((chunk: unknown, ...rest: unknown[]) => {
    into?.push(String(chunk));
    const cb = rest.find((a) => typeof a === 'function') as (() => void) | undefined;
    if (cb) cb();
    return true;
  }) as typeof process.stdout.write;
  vi.spyOn(process.stdout, 'write').mockImplementation(swallow(chunks));
  vi.spyOn(process.stderr, 'write').mockImplementation(swallow());
  const said: string[] = [];
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => { said.push(parts.map(String).join(' ')); });
  }
  const savedExit = process.exitCode;
  try {
    await command.run(argv, { root: CLI_ROOT });
  } catch (error) {
    if ((error as { oclif?: unknown }).oclif === undefined) throw error;
  } finally {
    process.exitCode = savedExit;
    vi.restoreAllMocks();
  }
  return { payload: argv.includes('--json') ? JSON.parse(chunks.join('').trim()) as Record<string, unknown> : null, printed: said.join('\n') };
}

/** A booted stack with no engine: the command ends with an error right after its boot. */
const stackWith = (schemaSync: 'skipped' | 'deferred') => ({
  schemaSync,
  tableAbsent: () => false,
  kernel: { getService: () => ({ getConfigs: () => ({}) }) },
  composition: { plugins: [], hostConfigPath: null, hostConfigLoaded: false, hostConfigError: null, notes: [] },
  shutdown: async () => {},
});

describe('the dry run, the check and --apply boot with one posture', () => {
  it('sealedRewriteBoot asks to skip the schema sync in both modes, and only the dry run is read-only', () => {
    expect(sealedRewriteBoot(true)).toMatchObject(POSTURE);
    expect(sealedRewriteBoot(true)).not.toHaveProperty('readOnlyProbe');
    expect(sealedRewriteBoot(false)).toEqual({ ...sealedRewriteBoot(true), readOnlyProbe: true });
  });

  it.each(RUNS)('%s %s', async (_name, _mode, command, argv) => {
    await run(await command(), ['--json', ...argv]);
    expect(boot).toHaveBeenCalledTimes(1);
    expect(boot.mock.calls[0]![0]).toMatchObject(argv.includes('--apply') ? POSTURE : { ...POSTURE, readOnlyProbe: true });
  }, CASE_TIMEOUT_MS);
});

describe('a run whose boot skipped the schema sync says so', () => {
  it.each(RUNS)('%s %s: in both faces, and only then', async (_name, _mode, command, argv) => {
    for (const [schemaSync, says] of [['skipped', true], ['deferred', false]] as const) {
      boot.mockImplementation(async () => stackWith(schemaSync));
      const { payload } = await run(await command(), ['--json', ...argv]);
      expect(payload).toHaveProperty('error');
      expect(payload!.schemaSync).toBe(says ? 'skipped' : undefined);
    }
  }, CASE_TIMEOUT_MS);

  it('the note names the work of --apply that no dry run counts, and is silent on any other boot', () => {
    expect(skippedSyncOfSealedRewrite({ schemaSync: 'skipped' }, false)).toContain('This dry run writes nothing');
    expect(skippedSyncOfSealedRewrite({ schemaSync: 'skipped' }, true, ['app_log'])).toContain('app_log');
    for (const schemaSync of ['deferred', 'performed']) expect(skippedSyncOfSealedRewrite({ schemaSync }, true)).toBeNull();
  });
});

describe('the tables an --apply run writes are brought up to date under the seal lock', () => {
  /** An engine on a driver without a session lock, as SQLite and Turso are; `log` records what reaches it. */
  function engineOf(log: string[]) {
    return {
      registry: { getAllObjects: () => [{ name: 'app_log', lifecycle: { seal: {} } }] },
      getDriverForObject: () => ({}),
      syncObjectSchema: async (object: string) => { log.push(`sync ${object}`); },
    };
  }
  const options = { objects: ['app_log'], warn: () => {} };

  it('a run the lock refuses has not synced: it changed nothing, as it says', async () => {
    const log: string[] = [];
    const refused = underAuditSealLock(engineOf(log), { ...options, apply: true, sealerStopped: false }, async () => { log.push('rewrite'); });
    await expect(refused).rejects.toThrow(/--sealer-stopped/);
    expect(log).toEqual([]);
  });

  it('a run that holds it syncs, then rewrites', async () => {
    const log: string[] = [];
    await underAuditSealLock(engineOf(log), { ...options, apply: true, sealerStopped: true }, async () => { log.push('rewrite'); });
    expect(log).toEqual(['sync app_log', 'sync sys_audit_amendment', 'rewrite']);
  });

  it('a dry run syncs nothing', async () => {
    const log: string[] = [];
    await underAuditSealLock(engineOf(log), { ...options, apply: false, sealerStopped: false }, async () => { log.push('rewrite'); });
    expect(log).toEqual(['rewrite']);
  });
});
