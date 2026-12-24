// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 60 — one sealing child, then the built CLI's os audit verify once per single-cause fixture: untouched, tampered, plugin removed (live, human and offline bundle) and a signer that cannot be resolved

/**
 * `os audit verify` over a sealed ledger that a PLUGIN of the host config
 * declares (#44794). The command booted the data stack alone, so such a
 * ledger was never registered: rows of it changed and deleted in the database
 * still answered "The sealed ledger verifies", exit 0.
 *
 * The real command, spawned from the shipped entry in a project whose
 * `objectstack.config.ts` lists the plugin. A child seals three rows with
 * plugin-audit's own sealer first. Pinned:
 *
 *   1. untouched, the plugin's ledger is checked beside `sys_audit_log`: exit 0;
 *   2. a row changed and a row deleted below every hook read `modified` and
 *      `missing`: exit 1;
 *   3. with the plugin out of the config, its stored checkpoints are reported
 *      as not checked and the run is not a pass: exit 2, live and offline;
 *   4. the checkpoint signer such a plugin registers is the one asked: when it
 *      cannot be resolved there is no verdict (exit 2), never one under the
 *      local key.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(HERE, '..', '..', '..');
/** The shipped entry, as `verify.integration.test.ts` spawns it: the command compiled in `dist/`. */
const CLI = resolve(HERE, '../../../bin/run.js');
const BUILT_COMMAND = resolve(HERE, '../../../dist/commands/audit/verify.js');

const HOOK_TIMEOUT_MS = 300_000;
const RUN_BUDGET_MS = 120_000;
const LEDGER = 'os44794_ledger';

/** Env that would point a boot somewhere other than the fixture. */
const OVERRIDING_ENV = ['OS_DATABASE_URL', 'DATABASE_URL', 'TURSO_DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME'] as const;

/** This process's environment for a child, minus the families `test/helpers/serve-process.ts` strips. */
function childEnv(overrides: Record<string, string | undefined>): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key === 'TEST' || key === 'VITEST' || key.startsWith('VITEST_') || key === 'NODE_PATH') continue;
    env[key] = value;
  }
  for (const key of OVERRIDING_ENV) env[key] = undefined;
  return { ...env, OS_SECRET_KEY: '4479'.repeat(16), OS_TELEMETRY_DB: '0', NO_COLOR: '1', NODE_ENV: undefined, ...overrides };
}

/** The host plugin: its `init()` declares the sealed ledger, and registers a signer when the run asks for one. */
const PLUGIN = `
export const ledgerPlugin = () => ({
  name: 'com.example.os44794.ledger',
  version: '0.0.0',
  type: 'standard',
  dependencies: ['com.objectstack.engine.objectql'],
  async init(ctx) {
    ctx.getService('manifest').register({
      id: 'com.example.os44794.ledger', name: 'Plugin ledger', version: '0.0.0', type: 'plugin', scope: 'system',
      objects: [{
        name: '${LEDGER}',
        label: 'Plugin ledger',
        systemFields: false,
        fields: {
          id: { type: 'text' },
          created_at: { type: 'datetime' },
          tenant_id: { type: 'text' },
          action: { type: 'text' },
          payload: { type: 'textarea' },
        },
        lifecycle: { class: 'audit', retention: { maxAge: '30d' }, seal: { valueFields: ['payload'] } },
      }],
    });
    if (process.env.FIXTURE_BROKEN_SIGNER) {
      ctx.registerServiceFactory('audit.checkpointSigner', () => { throw new Error('KMS client cannot start'); });
    }
  },
  async start() {},
});
`;

const SEAL_CHILD = `
const { ledgerPlugin } = await import(process.env.FIXTURE_PLUGIN);
const rt = await import('@objectstack/runtime');
const { PlatformObjectsPlugin } = await import('@objectstack/platform-objects/plugin');
const { AuditPlugin } = await import('@objectstack/plugin-audit');
const { LocalCryptoProvider } = await import('@objectstack/service-settings');
const stack = await rt.createStandaloneStack({
  projectRoot: process.env.FIXTURE_PROJECT,
  databaseUrl: 'file:' + process.env.FIXTURE_DB,
  skipSeedData: true,
});
const runtime = new rt.Runtime({ cluster: false });
const kernel = runtime.getKernel();
for (const plugin of stack.plugins) await kernel.use(plugin);
await kernel.use(new PlatformObjectsPlugin());
await kernel.use(ledgerPlugin());
const cryptoProvider = new LocalCryptoProvider({ mode: 'production', env: { ...process.env, OS_CRYPTO_AUTOKEY: undefined } });
const audit = new AuditPlugin({ cryptoProvider });
await kernel.use(audit);
await runtime.start();
await audit.sealer.stop(); // the pass runs here, not on the loop's clock
const H = 3600000;
const settled = Math.floor(Date.now() / H) * H - 3 * H;
const at = (minute) => new Date(settled + minute * 60000).toISOString();
await kernel.getService('objectql').getDriverForObject('${LEDGER}').knex('${LEDGER}').insert([
  { id: 'p1', created_at: at(1), tenant_id: 'org_p', action: 'ask', payload: 'one' },
  { id: 'p2', created_at: at(2), tenant_id: 'org_p', action: 'ask', payload: 'two' },
  { id: 'p3', created_at: at(3), tenant_id: 'org_p', action: 'ask', payload: 'three' },
]);
const checkpoints = await audit.sealer.runPass();
await kernel.shutdown();
process.stderr.write('[fixture] sealed ' + JSON.stringify({ checkpoints }) + '\\n');
process.exit(0);
`;

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

function run(cwd: string, args: string[], env: Record<string, string | undefined> = {}): Promise<Run> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [CLI, 'audit', 'verify', ...args], {
      cwd,
      env: childEnv({ OS_ARTIFACT_PATH: join(cwd, 'dist', 'objectstack.json'), ...env }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += String(c); });
    child.stderr.on('data', (c) => { stderr += String(c); });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      rejectRun(new Error(`os audit verify did not finish within ${RUN_BUDGET_MS}ms`));
    }, RUN_BUDGET_MS);
    child.on('error', (err) => { clearTimeout(timer); rejectRun(err); });
    child.on('close', (code) => { clearTimeout(timer); resolveRun({ code, stdout, stderr }); });
  });
}

const doc = (r: Run): any => {
  try {
    return JSON.parse(r.stdout);
  } catch {
    throw new Error(`no JSON document (exit ${r.code})\n${r.stdout.slice(0, 2000)}\n${r.stderr.slice(-2000)}`);
  }
};

const dirs: string[] = [];
let sealed: string;
const runs = {} as Record<'untouched' | 'brokenSigner' | 'removed' | 'removedHuman' | 'removedOffline' | 'tampered', Run>;

function project(config: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'os-44794-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'ledger-plugin.mjs'), PLUGIN);
  writeFileSync(join(dir, 'objectstack.config.ts'), config);
  return dir;
}

beforeAll(async () => {
  if (!existsSync(BUILT_COMMAND)) {
    throw new Error(`packages/cli is not built: ${BUILT_COMMAND} does not exist. Run: pnpm exec turbo run build --filter=@objectstack/cli`);
  }
  const host = project("import { ledgerPlugin } from './ledger-plugin.mjs';\nexport default { plugins: [ledgerPlugin()] };\n");
  // The same deployment after the plugin left its config.
  const removed = project('export default { plugins: [] };\n');
  const db = join(host, 'main.db');
  const url = ['--database-url', `file:${db}`];

  const child = spawnSync(process.execPath, ['--input-type=module', '-e', SEAL_CHILD], {
    cwd: CLI_ROOT,
    env: childEnv({
      OS_ARTIFACT_PATH: join(host, 'dist', 'objectstack.json'),
      FIXTURE_PROJECT: host,
      FIXTURE_PLUGIN: join(host, 'ledger-plugin.mjs'),
      FIXTURE_DB: db,
    }),
    encoding: 'utf8',
    timeout: RUN_BUDGET_MS,
  });
  sealed = String(child.stderr).split('\n').find((l) => l.startsWith('[fixture] sealed ')) ?? String(child.stderr).slice(-3000);

  const bundle = join(removed, 'partial.proof.json');
  runs.untouched = await run(host, [...url, '--json']);
  runs.brokenSigner = await run(host, [...url, '--json'], { FIXTURE_BROKEN_SIGNER: '1' });
  runs.removed = await run(removed, [...url, '--json', '--out', bundle]);
  runs.removedHuman = await run(removed, url);
  runs.removedOffline = await run(removed, ['--bundle', bundle, '--trusted-key', 'f'.repeat(64), '--json']);

  const hot = new Database(db);
  try {
    hot.prepare(`UPDATE ${LEDGER} SET payload = 'changed' WHERE id = 'p1'`).run();
    hot.prepare(`DELETE FROM ${LEDGER} WHERE id = 'p2'`).run();
  } finally {
    hot.close();
  }
  runs.tampered = await run(host, [...url, '--json']);
}, HOOK_TIMEOUT_MS);

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe('os audit verify checks a sealed object a host plugin declares (#44794)', () => {
  it('0. the fixture: the sealer wrote the ledger\'s checkpoint', () => {
    expect(sealed).toBe('[fixture] sealed {"checkpoints":1}');
  });

  it('1. untouched: both sealed objects are checked, every row unmodified, exit 0', () => {
    expect(doc(runs.untouched).report).toMatchObject({ ok: true, objects: [LEDGER, 'sys_audit_log'], unchecked: [], faults: [], rows: [] });
    expect(doc(runs.untouched).report.totals.unmodified).toBe(3);
    expect(runs.untouched.code).toBe(0);
  });

  it('2. a changed row reads modified and a deleted row missing, exit 1', () => {
    const { report } = doc(runs.tampered);
    expect(report.ok).toBe(false);
    expect(report.rows.map((r: any) => [r.object, r.row, r.verdict])).toEqual([[LEDGER, 'p1', 'modified'], [LEDGER, 'p2', 'missing']]);
    expect(runs.tampered.code).toBe(1);
  });

  it('3. the plugin taken out of the config: its ledger is reported as not checked, exit 2', () => {
    expect(doc(runs.removed).report).toMatchObject({ ok: false, objects: ['sys_audit_log'], unchecked: [LEDGER], faults: [], rows: [] });
    expect(runs.removed.code).toBe(2);
    expect(runs.removedHuman.stdout).toContain(`NOT checked: ${LEDGER}.`);
    expect(runs.removedHuman.stdout).not.toContain('The sealed ledger verifies');
    expect(runs.removedHuman.stdout).not.toContain('does NOT verify');
    expect(runs.removedHuman.code).toBe(2);
  });

  it('4. the proof bundle of that run does not pass offline either', () => {
    expect(doc(runs.removedOffline).report).toMatchObject({ ok: false, unchecked: [LEDGER] });
    expect(runs.removedOffline.code).toBe(2);
  });

  it('5. a signer the plugin registers and that cannot be resolved: no verdict, the slot named, exit 2', () => {
    expect(doc(runs.brokenSigner)).toMatchObject({
      error: 'verify_failed',
      message: expect.stringContaining("Audit verify: the 'audit.checkpointSigner' service is registered but could not be resolved (KMS client cannot start)"),
    });
    expect(runs.brokenSigner.code).toBe(2);
  });
});
