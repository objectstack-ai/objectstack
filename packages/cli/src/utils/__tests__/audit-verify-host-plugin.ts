// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the two files over `os audit verify` and a host plugin's sealed ledger
 * share (#44794): the plugin, the child that seals its ledger with
 * plugin-audit's own sealer, the spawned command and the project folders.
 * `verify.host-plugin-44794.integration.test.ts` holds the plugins a config
 * lists; `verify.installed-plugin-44794.integration.test.ts` what is installed
 * into a deployment, and `--expect-signer`.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type Database from 'better-sqlite3';

export const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** The shipped entry, as `verify.integration.test.ts` spawns it: the command compiled in `dist/`. */
const CLI = join(CLI_ROOT, 'bin', 'run.js');
const BUILT_COMMAND = join(CLI_ROOT, 'dist', 'commands', 'audit', 'verify.js');

export const HOOK_TIMEOUT_MS = 300_000;
const RUN_BUDGET_MS = 120_000;
export const LEDGER = 'os44794_ledger';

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
export const PLUGIN = `
import { readFileSync, writeFileSync } from 'node:fs';
export const signInPlugin = () => ({
  name: 'com.example.os44794.sign-in',
  version: '0.0.0',
  type: 'standard',
  dependencies: ['com.objectstack.auth'],
  async init(ctx) { ctx.getService('auth'); },
  async start() {},
});
export const ledgerPlugin = (needs = []) => ({
  name: 'com.example.os44794.ledger',
  version: '0.0.0',
  type: 'standard',
  dependencies: ['com.objectstack.engine.objectql', ...needs],
  async init(ctx) {
    if (process.env.FIXTURE_BROKEN_INIT) throw new Error('the licence server did not answer');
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
    if (process.env.FIXTURE_SIGNER_PINS) {
      const { keys } = JSON.parse(readFileSync(process.env.FIXTURE_SIGNER_PINS, 'utf8'));
      ctx.registerService('audit.checkpointSigner', {
        trustedPublicKey: async (id) => keys.find((key) => key.fingerprint === id)?.public_key ?? null,
      });
    }
    if (process.env.FIXTURE_LATE_HOOK) ctx.hook('kernel:bootstrapped', async () => {});
    if (process.env.FIXTURE_WRITES) {
      ctx.hook('kernel:ready', async () => { await ctx.getService('objectql').getDriverForObject('${LEDGER}').delete('${LEDGER}', 'p1'); });
    }
  },
  async start() { if (process.env.FIXTURE_STARTED) writeFileSync(process.env.FIXTURE_STARTED, 'started'); },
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

export interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

export const run = (cwd: string, args: string[], env: Record<string, string | undefined> = {}): Promise<Run> =>
  cli(cwd, ['audit', 'verify', ...args], env);

export function cli(cwd: string, args: string[], env: Record<string, string | undefined>): Promise<Run> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [CLI, ...args], {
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
      rejectRun(new Error(`os ${args.join(' ')} did not finish within ${RUN_BUDGET_MS}ms`));
    }, RUN_BUDGET_MS);
    child.on('error', (err) => { clearTimeout(timer); rejectRun(err); });
    child.on('close', (code) => { clearTimeout(timer); resolveRun({ code, stdout, stderr }); });
  });
}

export const doc = (r: Run): any => {
  try {
    return JSON.parse(r.stdout);
  } catch {
    throw new Error(`no JSON document (exit ${r.code})\n${r.stdout.slice(0, 2000)}\n${r.stderr.slice(-2000)}`);
  }
};

const dirs: string[] = [];

export function project(config: string | null): string {
  const dir = mkdtempSync(join(tmpdir(), 'os-44794-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'ledger-plugin.mjs'), PLUGIN);
  if (config !== null) writeFileSync(join(dir, 'objectstack.config.ts'), config);
  return dir;
}

export function removeProjects(): void {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
}

/** A project whose config lists the ledger's plugin, its database holding three sealed rows, and what the sealing child said. */
export function sealedHost(): { host: string; db: string; sealed: string } {
  if (!existsSync(BUILT_COMMAND)) {
    throw new Error(`packages/cli is not built: ${BUILT_COMMAND} does not exist. Run: pnpm exec turbo run build --filter=@objectstack/cli`);
  }
  const host = project("import { ledgerPlugin } from './ledger-plugin.mjs';\nexport default { plugins: [ledgerPlugin()] };\n");
  const db = join(host, 'main.db');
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
  const sealed = String(child.stderr).split('\n').find((l) => l.startsWith('[fixture] sealed ')) ?? String(child.stderr).slice(-3000);
  return { host, db, sealed };
}

/** One sealed row changed and one deleted, below every hook. */
export function tamper(store: Database.Database): void {
  try {
    store.prepare(`UPDATE ${LEDGER} SET payload = 'changed' WHERE id = 'p1'`).run();
    store.prepare(`DELETE FROM ${LEDGER} WHERE id = 'p2'`).run();
  } finally {
    store.close();
  }
}
